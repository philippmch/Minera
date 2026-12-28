#include "minera/active_event_source.hpp"
#include "event_table_stream_check.hpp"
#include "minera/cancellation.hpp"
#include "minera/dataframe_columns.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <atomic>
#include <array>
#include <bit>
#include <cstdint>
#include <exception>
#include <cmath>
#include <future>
#include <iomanip>
#include <limits>
#include <locale>
#include <map>
#include <mutex>
#include <numeric>
#include <set>
#include <string_view>
#include <cstdio>
#include <cstdlib>
#include <sstream>
#include <stdexcept>
#include <system_error>
#include <thread>
#include <type_traits>
#include <utility>
#include <vector>

#include "minera/dataframe_format_json.hpp"
#include "minera/graph_alignment_workbench_json.hpp"
#include "minera/workflow_discovery_input_json.hpp"

namespace minera {
namespace {

enum class SourceOrigin { kTable, kCsv, kLog };

struct OriginalSource {
  ActiveSourceFile file;
  ActiveSourceSelectors selectors;
  LogConversionOptions options;
  SourceOrigin origin = SourceOrigin::kTable;
  std::string table_origin;
  std::optional<EventTable> table;
  std::optional<EventLog> log;
  std::string log_error;
  std::string table_error;
  ActiveEventSource::RepresentativeRows representatives;
  // The canonical flat record of each source row, needed only to project a
  // filtered log back onto source rows (with_filters). It is a full copy of
  // the rows, so it is built on first use rather than kept for every source;
  // construction still builds it once to report the same errors.
  mutable std::once_flag native_rows_once;
  mutable std::vector<std::optional<EventRecord>> native_rows;
  // The provenance-prefixed keys the table and log hold, collected on the
  // first filter (round LR: every filtered re-mine walked each key of the
  // table and the log, twice for an unfiltered source, a second on Road
  // Traffic Fines). The table and log never change once built.
  mutable std::once_flag marker_keys_once;
  mutable std::set<std::string> marker_keys;
};

// The keys a provenance marker must avoid. Only a key that starts with the
// marker prefix can equal a candidate, so only those are kept: collecting
// every key of every event into a set cost about a second per filtered
// BPIC 2012 re-mine (262,200 events, round KY) for the same answer.
constexpr std::string_view kMarkerPrefix = "__minera_private_source_row_";
class MarkerKeySet {
 public:
  void insert(const std::string& key) {
    if (key.starts_with(kMarkerPrefix)) keys_.insert(key);
  }
  template <typename It>
  void insert(It first, It last) {
    for (; first != last; ++first) insert(*first);
  }
  [[nodiscard]] bool contains(const std::string& key) const { return keys_.contains(key); }
  [[nodiscard]] std::set<std::string> take() && { return std::move(keys_); }
  void merge(const std::set<std::string>& keys) { keys_.insert(keys.begin(), keys.end()); }

 private:
  std::set<std::string> keys_;
};

void collect_keys(const EventAttribute& attribute, MarkerKeySet& keys) {
  keys.insert(attribute.key);
  keys.insert(attribute.first_class_source_key);
  for (const auto& child : attribute.children) collect_keys(child, keys);
}

void collect_attributes(AttributeView attributes,
                        MarkerKeySet& keys) {
  for (const auto& attribute : attributes) collect_keys(attribute, keys);
}

void collect_metadata(const EventDataMetadata& metadata,
                      MarkerKeySet& keys) {
  collect_attributes(metadata.trace_globals, keys);
  collect_attributes(metadata.event_globals, keys);
  collect_attributes(metadata.properties, keys);
  for (const auto& global : metadata.globals)
    collect_attributes(global.attributes, keys);
  for (const auto& classifier : metadata.classifiers)
    for (const auto& key : classifier.keys) keys.insert(key);
}

void collect_index(const EventTableIndexLabel& label,
                   MarkerKeySet& keys) {
  if (const auto* scalar = std::get_if<EventAttribute>(&label.value))
    collect_keys(*scalar, keys);
  else
    for (const auto& child : std::get<std::vector<EventTableIndexLabel>>(label.value))
      collect_index(child, keys);
}

// The keys of the source's selectors, table and log (see marker_key).
void collect_source_keys(const OriginalSource& source, MarkerKeySet& keys);
void collect_log_keys(const EventLog& log, MarkerKeySet& keys);
void collect_trace_keys(const Trace& trace, MarkerKeySet& keys);
// The same keys, the table's rows and the log's traces read in parts on up to
// four threads (defined below in_parallel_parts).
void collect_source_keys_in_parts(const OriginalSource& source, MarkerKeySet& keys);

// A provenance key outside every key of the source and `current`. With
// `cached`, the source's own keys are collected once and kept on it (only
// once its table and log are final: a filter's source).
std::string marker_key(const OriginalSource& source, const EventLog* current,
                       const std::vector<std::string>& referenced_keys, bool cached = false) {
  MarkerKeySet keys;
  keys.insert(referenced_keys.begin(), referenced_keys.end());
  if (cached) {
    std::call_once(source.marker_keys_once, [&] {
      MarkerKeySet own;
      collect_source_keys_in_parts(source, own);
      source.marker_keys = std::move(own).take();
    });
    keys.merge(source.marker_keys);
  } else {
    collect_source_keys(source, keys);
  }
  if (current) collect_log_keys(*current, keys);
  for (std::size_t suffix = 0;; ++suffix) {
    const auto candidate = std::string(kMarkerPrefix) + std::to_string(suffix);
    if (!keys.contains(candidate)) return candidate;
    if (suffix == std::numeric_limits<std::size_t>::max())
      throw std::length_error("active source: no provenance attribute key available");
  }
}

void collect_source_keys(const OriginalSource& source, MarkerKeySet& keys) {
  for (const auto* key : {&source.selectors.case_id_key,
                          &source.selectors.activity_key,
                          &source.selectors.timestamp_key,
                          &source.selectors.resource_key,
                          &source.selectors.lifecycle_key})
    keys.insert(*key);
  if (source.table) {
    const auto& table = *source.table;
    keys.insert(table.columns.begin(), table.columns.end());
    collect_attributes(table.attributes, keys);
    collect_metadata(table.metadata, keys);
    for (const auto& row : table.rows)
      for (const auto& cell : row)
        if (cell) collect_keys(*cell, keys);
    if (table.index)
      for (const auto& label : table.index->labels) collect_index(label, keys);
    for (const auto& category : table.categorical_dtypes)
      if (category) collect_attributes(category->categories, keys);
  }
  if (source.log) collect_log_keys(*source.log, keys);
}

void collect_log_keys(const EventLog& log, MarkerKeySet& keys) {
  collect_attributes(log.attributes, keys);
  collect_metadata(log.metadata, keys);
  for (const auto& trace : log.traces) collect_trace_keys(trace, keys);
}

void collect_trace_keys(const Trace& trace, MarkerKeySet& keys) {
  keys.insert(trace.case_id_source_key);
  if (trace.case_id_attribute) collect_keys(*trace.case_id_attribute, keys);
  collect_attributes(trace.attributes, keys);
  collect_attributes(trace.properties, keys);
  // Round NV: the steps of a case mostly share their cells, whose keys are read once then.
  const Event* before = nullptr;
  for (const auto& event : trace.events) {
    for (const auto* key : {&event.case_id_source_key,
                            &event.activity_source_key,
                            &event.timestamp_source_key,
                            &event.resource_source_key,
                            &event.lifecycle_source_key})
      keys.insert(*key);
    for (const auto* selected : {&event.activity_attribute,
                                 &event.timestamp_attribute,
                                 &event.resource_attribute,
                                 &event.lifecycle_attribute})
      if (*selected) collect_keys(**selected, keys);
    const auto& cells = event.attributes.cells();
    for (std::size_t at = 0; at < cells.size(); ++at)
      if (!before || at >= before->attributes.size() || !cells[at].shares(before->attributes.cells()[at]))
        collect_keys(*cells[at], keys);
    before = &event;
  }
}

// Calls part(begin, end) over [0, count) in contiguous parts, on up to four
// threads when there are many items; the first part's error (in item order)
// is thrown once every part is done.
template <typename Part>
void in_parallel_parts(std::size_t count, const Part& part, std::size_t items_per_thread = 16384) {
  const std::size_t hardware = std::max(1U, std::thread::hardware_concurrency());
  const std::size_t threads = std::min<std::size_t>({4, hardware, std::max<std::size_t>(1, count / std::max<std::size_t>(1, items_per_thread))});
  if (threads <= 1) {
    part(0, count);
    return;
  }
  const std::size_t size = (count + threads - 1) / threads;
  std::vector<std::exception_ptr> failures(threads);
  const auto run = [&](std::size_t t) {
    try {
      part(std::min(count, t * size), std::min(count, (t + 1) * size));
    } catch (...) {
      failures[t] = std::current_exception();
    }
  };
  std::vector<std::thread> workers;
  for (std::size_t t = 1; t < threads; ++t) workers.emplace_back(run, t);
  run(0);
  for (auto& worker : workers) worker.join();
  for (const auto& failure : failures)
    if (failure) std::rethrow_exception(failure);
}

// Round LM-C35: a source's own keys were read on one thread the first time
// it was filtered (0.64 s of a Keep on a million events and eight columns);
// the rows and traces are read in parts now, the sets joined (the same keys).
void collect_source_keys_in_parts(const OriginalSource& source, MarkerKeySet& keys) {
  std::mutex joined;
  const auto join = [&](MarkerKeySet&& part) {
    const auto found = std::move(part).take();
    std::lock_guard<std::mutex> lock(joined);
    keys.merge(found);
  };
  for (const auto* key : {&source.selectors.case_id_key,
                          &source.selectors.activity_key,
                          &source.selectors.timestamp_key,
                          &source.selectors.resource_key,
                          &source.selectors.lifecycle_key})
    keys.insert(*key);
  if (source.table) {
    const auto& table = *source.table;
    keys.insert(table.columns.begin(), table.columns.end());
    collect_attributes(table.attributes, keys);
    collect_metadata(table.metadata, keys);
    in_parallel_parts(table.rows.size(), [&](std::size_t begin, std::size_t end) {
      MarkerKeySet part;
      for (std::size_t row = begin; row < end; ++row) {
        const auto& cells = table.rows[row];
        for (std::size_t at = 0; at < cells.size(); ++at) {
          const bool read = row > begin && at < table.rows[row - 1].size() && cells[at].shares(table.rows[row - 1][at]);
          if (cells[at] && !read) collect_keys(*cells[at], part);
        }
      }
      join(std::move(part));
    });
    if (table.index)
      for (const auto& label : table.index->labels) collect_index(label, keys);
    for (const auto& category : table.categorical_dtypes)
      if (category) collect_attributes(category->categories, keys);
  }
  if (source.log) {
    const auto& log = *source.log;
    collect_attributes(log.attributes, keys);
    collect_metadata(log.metadata, keys);
    in_parallel_parts(log.traces.size(), [&](std::size_t begin, std::size_t end) {
      MarkerKeySet part;
      for (std::size_t trace = begin; trace < end; ++trace) collect_trace_keys(log.traces[trace], part);
      join(std::move(part));
    });
  }
}

EventAttribute ordinal_attribute(const std::string& key, std::size_t ordinal) {
  EventAttribute result{key, std::to_string(ordinal), AttributeKind::kInt};
  result.typed_value = static_cast<std::uint64_t>(ordinal);
  return result;
}

std::optional<std::size_t> remove_marker(Event& event, const std::string& key,
                                        std::size_t bound) {
  std::optional<std::size_t> ordinal;
  std::size_t matches = 0;
  for (const auto& attribute : std::as_const(event.attributes)) {
    if (attribute.key != key) continue;
    ++matches;
    const auto* value = std::get_if<std::uint64_t>(&attribute.typed_value);
    if (value && *value < bound && attribute.value == std::to_string(*value) &&
        attribute.kind == AttributeKind::kInt && !attribute.is_null &&
        attribute.container == AttributeContainerKind::kScalar &&
        attribute.children.empty() && !attribute.scalar_wrapper &&
        !attribute.scalar_children_list &&
        attribute.first_class_role == FirstClassAttributeRole::kNone)
      ordinal = static_cast<std::size_t>(*value);
  }
  erase_if(event.attributes,
           [&](const auto& attribute) { return attribute.key == key; });
  return matches == 1 ? ordinal : std::nullopt;
}

LogConversionOptions preparation_options(const ActiveSourceSelectors& selectors) {
  LogConversionOptions options;
  options.case_id_key = selectors.case_id_key;
  options.include_case_attributes = false;
  return options;
}

EventStream selected_stream(const EventTable& table,
                            const ActiveSourceSelectors& selectors,
                            const LogConversionOptions& options) {
  auto stream = event_table_to_event_stream(table, options);
  CancellationCheck poll(options.cancelled, "event data conversion was cancelled", 4096);
  // to_dict("records") of a str column gives its missing cells back as float
  // NaN (round JD: mark_xes_text_column_nans' null "NaN" float cells).
  for (auto& record : stream.events)
    record.fields.change_where(
        [](const EventAttribute& field) {
          return field.is_null && field.kind == AttributeKind::kFloat && field.value == "NaN";
        },
        [](EventAttribute& field) {
          field.is_null = false;
          field.typed_value = std::numeric_limits<double>::quiet_NaN();
        });
  const std::array<std::pair<FirstClassAttributeRole, const std::string*>, 5> roles{{
      {FirstClassAttributeRole::kCaseId, &selectors.case_id_key},
      {FirstClassAttributeRole::kActivity, &selectors.activity_key},
      {FirstClassAttributeRole::kTimestamp, &selectors.timestamp_key},
      {FirstClassAttributeRole::kResource, &selectors.resource_key},
      {FirstClassAttributeRole::kLifecycle, &selectors.lifecycle_key}}};
  for (auto& record : stream.events) {
    poll();
    // A cell without a role that no selector names keeps its state.
    const auto selected = [&](const EventAttribute& field) {
      return field.first_class_role != FirstClassAttributeRole::kNone ||
             field.first_class_state != FirstClassAttributeState::kMissing ||
             !field.first_class_source_key.empty() ||
             std::any_of(roles.begin(), roles.end(), [&](const auto& role) { return field.key == *role.second; });
    };
    record.fields.change_where(selected, [&](EventAttribute& field) {
      const auto source_role = field.first_class_role;
      const auto source_state = field.first_class_state;
      const auto source_key = field.first_class_source_key;
      field.first_class_role = FirstClassAttributeRole::kNone;
      field.first_class_state = FirstClassAttributeState::kMissing;
      field.first_class_source_key.clear();
      for (const auto& [role, key] : roles) {
        if (field.key != *key) continue;
        // A single physical cell has one native role. Keep the native role
        // priority when selectors name the same column; do not add columns.
        field.first_class_role = role;
        field.first_class_state = source_role == role
                                      ? source_state
                                      : (field.is_null ? FirstClassAttributeState::kNull
                                                       : FirstClassAttributeState::kPresent);
        field.first_class_source_key = source_role == role ? source_key.str() : *key;
        break;
      }
    });
  }
  return stream;
}

EventStream canonical_stream(const EventLog& log,
                             const LogConversionOptions& preparation) {
  auto options = preparation;
  options.include_case_attributes = true;
  auto stream = event_log_to_event_stream(log, options);
  // Missing/null traces receive an adapter-only trace-index grouping value.
  // Its renumbering after selection is not a mutation of a source cell.
  std::size_t encounter = 0;
  for (const auto& trace : log.traces) {
    for (std::size_t event = 0; event < trace.events.size(); ++event) {
      if (trace.case_id_state != FirstClassAttributeState::kPresent && trace.case_id.empty())
        stream.events.at(encounter).fields.change_where(
            [](const EventAttribute& field) { return field.first_class_role == FirstClassAttributeRole::kCaseId; },
            [](EventAttribute& field) { field.value.clear(); });
      ++encounter;
    }
  }
  return stream;
}

std::vector<std::optional<EventRecord>> build_native_rows(
    const OriginalSource& source, const std::function<bool()>& cancelled = {}) {
  std::vector<std::optional<EventRecord>> native_rows;
  if (!source.log || !source.table) return native_rows;
  native_rows.resize(source.table->rows.size());
  auto options = source.options;
  options.cancelled = cancelled;
  const auto flat = canonical_stream(*source.log, options);
  std::size_t encounter = 0;
  for (const auto& rows : source.representatives) {
    for (const auto row : rows) {
      if (row && *row < native_rows.size())
        native_rows[*row] = flat.events.at(encounter);
      ++encounter;
    }
  }
  return native_rows;
}

// Builds the rows once to raise any error at construction, as before, and
// drops them; native_rows() rebuilds them (deterministically) when needed.
// `cancelled` (the source build's hook) is polled while they are built.
void retain_native_rows(OriginalSource& source, const std::function<bool()>& cancelled = {}) {
  // The same checks as build_native_rows, without converting a row: the
  // event-by-event conversion it runs throws only for invalid options (the
  // fields of an event and its trace are copied, never checked), so an empty
  // log raises those. Converting the whole log here once cost about 0.9 s of
  // opening BPIC 2012 (262,200 events) and found nothing more (round KY).
  if (!source.log || !source.table) return;
  auto options = source.options;
  options.include_case_attributes = true;  // as canonical_stream converts
  (void)event_log_to_event_stream(EventLog{}, options);
  if (cancelled && cancelled()) throw OperationCancelled("event data conversion was cancelled");
  const auto& log = *source.log;
  // build_native_rows reads flat.events.at(encounter) for each listed row.
  const std::vector<char> flat_events(log.event_count());
  const auto rows_count = source.table->rows.size();
  std::size_t encounter = 0;
  for (const auto& rows : source.representatives) {
    for (const auto row : rows) {
      if (row && *row < rows_count) (void)flat_events.at(encounter);
      ++encounter;
    }
  }
}

const std::vector<std::optional<EventRecord>>& native_rows(const OriginalSource& source) {
  std::call_once(source.native_rows_once, [&] {source.native_rows = build_native_rows(source);});
  return source.native_rows;
}

bool equal_attribute(const EventAttribute& left, const EventAttribute& right) {
  if (left.key != right.key || left.value != right.value ||
      left.kind != right.kind || left.is_null != right.is_null ||
      left.container != right.container || left.scalar_wrapper != right.scalar_wrapper ||
      left.scalar_children_list != right.scalar_children_list ||
      left.first_class_role != right.first_class_role ||
      left.first_class_state != right.first_class_state ||
      left.first_class_source_key != right.first_class_source_key ||
      left.typed_value.index() != right.typed_value.index() ||
      left.children.size() != right.children.size()) return false;
  if (const auto* value = std::get_if<double>(&left.typed_value)) {
    if (std::bit_cast<std::uint64_t>(*value) !=
        std::bit_cast<std::uint64_t>(std::get<double>(right.typed_value))) return false;
  } else if (const auto* value = std::get_if<NativeDate>(&left.typed_value)) {
    const auto& other = std::get<NativeDate>(right.typed_value);
    if (value->value != other.value || value->resolution != other.resolution ||
        value->timezone != other.timezone) return false;
  } else if (!(left.typed_value == right.typed_value)) {
    return false;
  }
  for (std::size_t index = 0; index < left.children.size(); ++index)
    if (!equal_attribute(left.children[index], right.children[index])) return false;
  return true;
}

// The cells of a row that are not its source row's; none: the cell is gone.
using CellChanges = std::vector<std::pair<CompactString, EventTable::Row::value_type>>;

struct ProjectedOccurrence {
  std::size_t source_row;
  CellChanges changes;
};

CellChanges record_changes(const EventRecord& before, const EventRecord& after) {
  CellChanges changes;
  std::set<std::string> keys;
  for (const auto* record : {&before, &after})
    for (const auto& field : record->fields) keys.insert(field.key);
  for (const auto& key : keys) {
    const auto* old_value = before.field(key);
    const auto* new_value = after.field(key);
    if (old_value && new_value && equal_attribute(*old_value, *new_value)) continue;
    if (!old_value && !new_value) continue;
    changes.emplace_back(key, new_value ? EventTable::Row::value_type(*new_value) : EventTable::Row::value_type());
  }
  return changes;
}

// The occurrences of a filtered log beside the source log's events at their
// rows; nullopt as soon as a row is not the source's. An event that is its
// source's unchanged (and its case too), as a filter that only selects leaves
// them, converts to its source row's record exactly (the conversion reads
// only the event, its trace and the options; a case without a present id is
// left to the full comparison, whose adapter value depends on the trace's
// place), so no cell changed and no row needs converting: converting both
// logs cost about 2 s of each filtered BPIC 2012 re-mine (round KY). Round
// OA: of a renamed step or value only the events that differ are converted
// (one renamed step converted all 943,141 events twice, and the source kept
// a record of each of its rows from then on).
bool same_cell(const EventAttribute& left, const EventAttribute& right) {
  return left == right && equal_attribute(left, right);
}

bool same_cells(AttributeView left, AttributeView right) {
  if (left.size() != right.size()) return false;
  for (std::size_t index = 0; index < left.size(); ++index)
    if (!same_cell(left[index], right[index])) return false;
  return true;
}

bool same_cell(const std::optional<EventAttribute>& left, const std::optional<EventAttribute>& right) {
  return left.has_value() == right.has_value() && (!left || same_cell(*left, *right));
}

// Everything of two events but their attributes.
bool same_event_itself(const Event& left, const Event& right) {
  return left.case_id == right.case_id && left.activity == right.activity &&
         left.timestamp == right.timestamp && left.resource == right.resource &&
         left.input_order == right.input_order && left.lifecycle == right.lifecycle &&
         left.case_id_state == right.case_id_state && left.activity_state == right.activity_state &&
         left.timestamp_state == right.timestamp_state && left.resource_state == right.resource_state &&
         left.lifecycle_state == right.lifecycle_state &&
         left.case_id_source_key == right.case_id_source_key &&
         left.activity_source_key == right.activity_source_key &&
         left.timestamp_source_key == right.timestamp_source_key &&
         left.resource_source_key == right.resource_source_key &&
         left.lifecycle_source_key == right.lifecycle_source_key &&
         same_cell(left.activity_attribute, right.activity_attribute) &&
         same_cell(left.timestamp_attribute, right.timestamp_attribute) &&
         same_cell(left.resource_attribute, right.resource_attribute) &&
         same_cell(left.lifecycle_attribute, right.lifecycle_attribute) &&
         left.first_class_source_positions == right.first_class_source_positions &&
         left.case_row_attributes == right.case_row_attributes;
}

bool same_event(const Event& left, const Event& right) {
  if (&left == &right) return true;  // a case both logs hold once (round PH)
  return same_event_itself(left, right) && same_cells(left.attributes, right.attributes);
}

// Round LM-C244: whether an event is its source with attributes added behind
// its own, of names nothing else of it has (columns of the reader's own for
// each step).
bool same_event_and_more(const Event& left, const Event& right) {
  const AttributeView cells = left.attributes, source = right.attributes;
  if (cells.size() <= source.size()) return false;
  for (std::size_t index = 0; index < source.size(); ++index)
    if (!same_cell(cells[index], source[index])) return false;
  for (std::size_t added = source.size(); added < cells.size(); ++added) {
    const auto& key = cells[added].key;
    if (key.str().starts_with("case:") || key == left.case_id_source_key || key == left.activity_source_key ||
        key == left.timestamp_source_key || key == left.resource_source_key || key == left.lifecycle_source_key) return false;
    for (std::size_t index = 0; index < added; ++index)
      if (cells[index].key == key) return false;
  }
  return same_event_itself(left, right);
}

bool same_case(const Trace& left, const Trace& right) {
  return left.case_id == right.case_id && left.case_id_state == right.case_id_state &&
         left.case_id_source_key == right.case_id_source_key &&
         left.case_id_source_position == right.case_id_source_position &&
         same_cell(left.case_id_attribute, right.case_id_attribute) &&
         same_cells(left.attributes, right.attributes) && same_cells(left.properties, right.properties);
}

// Round LM-C235: whether a case is its source with attributes added behind its
// own (columns of the reader's own).
bool same_case_and_more(const Trace& left, const Trace& right) {
  const AttributeView cells = left.attributes, source = right.attributes;
  if (cells.size() <= source.size()) return false;
  for (std::size_t index = 0; index < source.size(); ++index)
    if (!same_cell(cells[index], source[index])) return false;
  return left.case_id == right.case_id && left.case_id_state == right.case_id_state &&
         left.case_id_source_key == right.case_id_source_key &&
         left.case_id_source_position == right.case_id_source_position &&
         same_cell(left.case_id_attribute, right.case_id_attribute) && same_cells(left.properties, right.properties);
}

// Whether an event has a field that a case attribute could be named like.
bool holds_case_field(const Event& event) {
  const AttributeView cells = event.attributes;
  for (std::size_t index = 0; index < cells.size(); ++index)
    if (cells[index].key.str().starts_with("case:")) return true;
  return false;
}

bool case_id_present(const Trace& trace) {
  return trace.case_id_state == FirstClassAttributeState::kPresent ||
         (trace.case_id_state == FirstClassAttributeState::kMissing && !trace.case_id.empty());
}

// The cells in which `events` of a filtered case differ from the source's:
// both converted as a log of these events alone.
struct ChangedEvents {
  const Trace* source = nullptr;
  std::vector<std::pair<const Event*, const Event*>> events;  // source's, filtered log's
  std::vector<ProjectedOccurrence*> occurrences;
  // Round LM-C235: the events that differ by the attributes added to their
  // case alone, all in the same cells: one of them is converted.
  std::optional<std::size_t> pattern;
  std::vector<ProjectedOccurrence*> alike;
  // Round LM-C244: the events that differ by attributes added to each of them,
  // of the same names in the same order. The first is converted; where its
  // cells came out as the attributes themselves, so do those of the others.
  struct Added {
    std::size_t first;      // in `events`
    std::size_t from;       // where the added attributes of the first begin
    std::vector<std::pair<ProjectedOccurrence*, std::pair<const Event*, const Event*>>> others;
  };
  std::vector<Added> added;
  // The names and kinds of such attributes that came out as they are in a case
  // like its source's, and the order their cells are listed in: kept from case
  // to case, so that a million events do not convert one of each case.
  struct Plain {
    std::vector<std::pair<CompactString, AttributeKind>> attributes;
    std::vector<std::size_t> order;
  };
  std::vector<Plain> plain;
  // How many attributes the compared case has beyond its source's.
  std::size_t of_case = 0;

  static bool named_like(const AttributeView& cells, const CompactString& key) {
    for (std::size_t index = 0; index < cells.size(); ++index)
      if (cells[index].key == key) return true;
    return false;
  }

  // Lists an event with such attributes: behind the first of its kind, or as one.
  void add(const Event& before, const Event& after, ProjectedOccurrence& occurrence) {
    const AttributeView cells = after.attributes;
    const std::size_t from = before.attributes.size(), more = cells.size() - from;
    if (of_case == 0)
      for (const auto& known : plain) {
        if (known.attributes.size() != more) continue;
        bool same = true;
        for (std::size_t index = 0; same && index < more; ++index) {
          const auto& cell = cells[from + index];
          same = known.attributes[index].first == cell.key && known.attributes[index].second == cell.kind && plainly_written(cell) &&
                 !named_like(source->attributes, cell.key) && !named_like(source->properties, cell.key);
        }
        if (!same) continue;
        occurrence.changes.reserve(more);
        for (const auto index : known.order) occurrence.changes.emplace_back(cells[from + index].key, EventTable::Row::value_type(cells[from + index]));
        return;
      }
    for (auto& kind : added) {
      const AttributeView own = events[kind.first].second->attributes;
      if (own.size() - kind.from != more) continue;
      bool alike_names = true;
      for (std::size_t index = 0; alike_names && index < more; ++index)
        alike_names = own[kind.from + index].key == cells[from + index].key && own[kind.from + index].kind == cells[from + index].kind &&
                      plainly_written(own[kind.from + index]) && plainly_written(cells[from + index]);
      if (!alike_names) continue;
      kind.others.push_back({&occurrence, {&before, &after}});
      return;
    }
    added.push_back({events.size(), from, {}});
    events.emplace_back(&before, &after);
    occurrences.push_back(&occurrence);
  }

  static bool plainly_written(const EventAttribute& cell) {
    return !cell.is_null && cell.children.empty() && cell.first_class_role == FirstClassAttributeRole::kNone;
  }

  // Gives the others of each kind their cells; false: one of them needs converting.
  bool shared_cells() {
    std::vector<std::pair<ProjectedOccurrence*, std::pair<const Event*, const Event*>>> rest;
    for (auto& kind : added) {
      const auto& changes = occurrences[kind.first]->changes;
      const AttributeView own = events[kind.first].second->attributes;
      const std::size_t more = own.size() - kind.from;
      // Which attribute each cell is; those that are none are the case's.
      std::vector<std::optional<std::size_t>> which(changes.size());
      std::size_t told = 0;
      for (std::size_t cell = 0; cell < changes.size(); ++cell)
        for (std::size_t index = 0; index < more; ++index)
          if (changes[cell].first == own[kind.from + index].key && changes[cell].second && equal_attribute(*changes[cell].second, own[kind.from + index])) {
            which[cell] = index;
            ++told;
            break;
          }
      if (told != more || changes.size() != more + of_case) {
        rest.insert(rest.end(), kind.others.begin(), kind.others.end());
        continue;
      }
      if (of_case == 0) {
        Plain known;
        bool keep = true;
        for (std::size_t index = 0; index < more; ++index) {
          const auto& cell = own[kind.from + index];
          known.attributes.emplace_back(cell.key, cell.kind);
          keep = keep && plainly_written(cell) && !named_like(source->attributes, cell.key) && !named_like(source->properties, cell.key);
        }
        for (const auto& index : which) known.order.push_back(*index);
        if (keep && plain.size() < 8) plain.push_back(std::move(known));
      }
      for (auto& [occurrence, pair] : kind.others) {
        const AttributeView cells = pair.second->attributes;
        occurrence->changes.reserve(changes.size());
        for (std::size_t cell = 0; cell < changes.size(); ++cell)
          occurrence->changes.emplace_back(changes[cell].first, which[cell] ? EventTable::Row::value_type(cells[pair.first->attributes.size() + *which[cell]]) : changes[cell].second);
      }
    }
    added.clear();
    events.clear();
    occurrences.clear();
    for (auto& [occurrence, pair] : rest) {
      events.push_back(pair);
      occurrences.push_back(occurrence);
    }
    return rest.empty();
  }

  void convert(const Trace& filtered, const LogConversionOptions& options) {
    if (events.empty()) return;
    const auto records = [&](const Trace& trace, const auto& event_of) {
      EventLog log;
      auto& alone = log.traces.emplace_back();
      alone.case_id = trace.case_id;
      alone.case_id_state = trace.case_id_state;
      alone.case_id_source_key = trace.case_id_source_key;
      alone.case_id_source_position = trace.case_id_source_position;
      alone.case_id_attribute = trace.case_id_attribute;
      alone.attributes = trace.attributes;
      alone.properties = trace.properties;
      alone.events.reserve(events.size());
      for (const auto& pair : events) alone.events.push_back(*event_of(pair));
      return canonical_stream(log, options);
    };
    const auto before = records(*source, [](const auto& pair) { return pair.first; });
    const auto after = records(filtered, [](const auto& pair) { return pair.second; });
    for (std::size_t i = 0; i < occurrences.size(); ++i)
      occurrences[i]->changes = record_changes(before.events.at(i), after.events.at(i));
    for (auto* occurrence : alike) occurrence->changes = occurrences[*pattern]->changes;
    pattern.reset();
    alike.clear();
    if (!shared_cells()) convert(filtered, options);
  }
};

std::optional<std::vector<ProjectedOccurrence>> compared_occurrences(
    const OriginalSource& source, const EventLog& log,
    const ActiveEventSource::RepresentativeRows& representatives) {
  if (!source.log || !source.table || representatives.size() != log.traces.size()) return std::nullopt;
  const auto& original = *source.log;
  const auto rows_count = source.table->rows.size();
  // Where each source row's record came from (the last event listing it, as
  // build_native_rows keeps the last).
  constexpr auto kNone = std::numeric_limits<std::uint32_t>::max();
  std::vector<std::pair<std::uint32_t, std::uint32_t>> origin(rows_count, {kNone, kNone});
  if (source.representatives.size() != original.traces.size()) return std::nullopt;
  for (std::size_t trace = 0; trace < original.traces.size(); ++trace) {
    if (source.representatives[trace].size() != original.traces[trace].events.size()) return std::nullopt;
    for (std::size_t event = 0; event < original.traces[trace].events.size(); ++event)
      if (const auto row = source.representatives[trace][event]; row && *row < rows_count)
        origin[*row] = {static_cast<std::uint32_t>(trace), static_cast<std::uint32_t>(event)};
  }
  std::vector<std::size_t> first(log.traces.size() + 1, 0);
  for (std::size_t trace = 0; trace < log.traces.size(); ++trace)
    first[trace + 1] = first[trace] + log.traces[trace].events.size();
  // Round MW: the kept events are compared a part of the cases per thread
  // (0.35 s of every filter of half a million events on one).
  std::vector<ProjectedOccurrence> occurrences(first.back());
  std::atomic<bool> comparable{true};
  in_parallel_parts(log.traces.size(), [&](std::size_t begin, std::size_t end) {
    const auto refuse = [&] { comparable.store(false, std::memory_order_relaxed); };
    ChangedEvents changed;
    for (std::size_t trace = begin; trace < end && comparable.load(std::memory_order_relaxed); ++trace) {
      const auto& filtered = log.traces[trace];
      if (representatives[trace].size() != filtered.events.size() || !case_id_present(filtered)) return refuse();
      const Trace* compared_case = nullptr;
      bool case_same = true, case_more = false;
      for (std::size_t event = 0; event < filtered.events.size(); ++event) {
        const auto row = representatives[trace][event];
        if (!row || *row >= rows_count || origin[*row].first == kNone) return refuse();
        const auto& source_trace = original.traces[origin[*row].first];
        if (&source_trace != compared_case) {
          if (!case_id_present(source_trace)) return refuse();
          changed.convert(filtered, source.options);
          case_same = same_case(filtered, source_trace);
          case_more = !case_same && same_case_and_more(filtered, source_trace);
          changed.of_case = case_more ? AttributeView(filtered.attributes).size() - AttributeView(source_trace.attributes).size() : 0;
          compared_case = changed.source = &source_trace;
        }
        auto& occurrence = occurrences[first[trace] + event];
        occurrence.source_row = *row;
        const auto& before = source_trace.events[origin[*row].second];
        if (case_same && same_event(filtered.events[event], before)) continue;
        if (case_more && same_event(filtered.events[event], before) && !holds_case_field(before)) {
          if (changed.pattern) {
            changed.alike.push_back(&occurrence);
            continue;
          }
          changed.pattern = changed.events.size();
        }
        if ((case_same || (case_more && !holds_case_field(before))) && same_event_and_more(filtered.events[event], before)) {
          changed.add(before, filtered.events[event], occurrence);
          continue;
        }
        changed.events.emplace_back(&before, &filtered.events[event]);
        changed.occurrences.push_back(&occurrence);
      }
      changed.convert(filtered, source.options);
    }
  }, std::max<std::size_t>(1, 16384 * std::max<std::size_t>(1, log.traces.size()) / std::max<std::size_t>(1, first.back())));
  if (!comparable.load()) return std::nullopt;
  return occurrences;
}

// A cell of a projected table that is not its source row's (round OA).
struct ChangedCell {
  std::size_t checked_row = 0;
  std::size_t column = 0;
  EventTable::Row::value_type value;
};

// The source row `source_row` as the projected table's row `checked_row`:
// with the cells changed there, whose list (in row order) `cell` walks.
EventTable::Row projected_row(const EventTable& source, std::size_t source_row, std::size_t columns,
                              std::size_t checked_row, const std::vector<ChangedCell>& changed, std::size_t& cell) {
  auto row = source.rows[source_row];
  row.resize(columns);
  for (; cell < changed.size() && changed[cell].checked_row == checked_row; ++cell)
    row[changed[cell].column] = changed[cell].value;
  return row;
}

std::size_t first_changed_cell(const std::vector<ChangedCell>& changed, std::size_t checked_row) {
  return static_cast<std::size_t>(
      std::lower_bound(changed.begin(), changed.end(), checked_row,
                       [](const ChangedCell& cell, std::size_t row) { return cell.checked_row < row; }) -
      changed.begin());
}

// The label of a source table's row in a selection of its rows (round PG).
EventTableIndexLabel row_label(const EventTable& source, std::size_t row) {
  if (source.index) return source.index->labels[row];
  EventAttribute label{"", std::to_string(row), AttributeKind::kInt};
  label.typed_value = static_cast<std::int64_t>(row);
  return {std::move(label)};
}

// Which events of a case a filter keeps; without a test, all of them.
using KeepsEvent = std::function<bool(const Trace&, const Event&)>;

// The rows of the events kept of a case, of `rows`, those of all its events.
std::vector<std::optional<std::size_t>> rows_kept(const Trace& trace, const std::vector<std::optional<std::size_t>>& rows,
                                                  const KeepsEvent& keeps_event) {
  if (!keeps_event) return rows;
  std::vector<std::optional<std::size_t>> kept;
  for (std::size_t event = 0; event < trace.events.size(); ++event)
    if (keeps_event(trace, trace.events[event])) kept.push_back(event < rows.size() ? rows[event] : std::nullopt);
  return kept;
}

// The source rows of the cases `kept` of the source's own log, of the events
// `keeps_event` keeps, in the table's order (round PH): what project_table
// finds for events kept as they are, without comparing each with itself.
// nullopt where a row is not one event's alone, which is for the full
// comparison to settle.
std::optional<std::vector<std::size_t>> rows_of_cases(const OriginalSource& source, const std::vector<std::size_t>& kept,
                                                       const KeepsEvent& keeps_event) {
  if (!source.log || !source.table || source.representatives.size() != source.log->traces.size()) return std::nullopt;
  const auto& traces = source.log->traces;
  std::vector<char> row_state(source.table->rows.size(), 0);  // 1: a row of the log, 2: of an event kept
  std::size_t next = 0, events = 0;
  for (std::size_t trace = 0; trace < traces.size(); ++trace) {
    const bool wanted = next < kept.size() && kept[next] == trace;
    const auto& rows = source.representatives[trace];
    if (rows.size() != traces[trace].events.size() || (wanted && !case_id_present(traces[trace]))) return std::nullopt;
    for (std::size_t event = 0; event < rows.size(); ++event) {
      const auto& row = rows[event];
      const bool stays = wanted && (!keeps_event || keeps_event(traces[trace], traces[trace].events[event]));
      if (!row || *row >= row_state.size() || std::exchange(row_state[*row], stays ? char{2} : char{1}) != 0) return std::nullopt;
      if (stays) ++events;
    }
    if (wanted) ++next;
  }
  std::vector<std::size_t> ordinals;
  ordinals.reserve(events);
  for (std::size_t row = 0; row < row_state.size(); ++row)
    if (row_state[row] == 2) ordinals.push_back(row);
  return ordinals;
}

// Everything of a table but its rows and index (copying the source rows only
// to clear them cost a quarter second on BPIC 2012).
EventTable without_rows(const EventTable& table) {
  EventTable copy;
  copy.columns = table.columns;
  copy.attributes = table.attributes;
  copy.metadata = table.metadata;
  copy.dtypes = table.dtypes;
  copy.categorical_dtypes = table.categorical_dtypes;
  return copy;
}

// The index of a projected table without its labels: with none of its own, the
// source's rows are numbered as long as all are there in turn (`identity`).
void project_index(const OriginalSource& source, bool identity, EventTable& result) {
  result.index = source.table->index;
  if (!result.index && !identity) result.index = EventTableIndex{};
  if (result.index) {
    if (!identity && result.index->kind == "RangeIndex") result.index->kind = "Index";
    result.index->labels.clear();
  }
}

// A CSV source's rows are its table's (project_csv_event_table's cells
// were cleared here anyway: round LR, it copied the whole table first, 2.4
// GB and 5 s of every filtered re-mine of Road Traffic Fines); only its
// provenance check stays.
void check_csv_rows(const OriginalSource& source, const EventLog& log) {
  if (source.origin != SourceOrigin::kCsv) return;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events)
      if (event.input_order >= source.table->rows.size())
        throw std::invalid_argument(
            "CSV table projection event provenance is outside the source "
            "table");
}

// With `changed` set, the rows are left out and the cells that are not the
// source's listed there instead: the table's rows are then the source rows
// at `ordinals` with these cells (ActiveEventSource::State::table_view
// builds them on first use).
EventTable project_table(const OriginalSource& source, const EventLog& log,
                         const ActiveEventSource::RepresentativeRows& representatives,
                         std::vector<std::size_t>& ordinals,
                         std::vector<ActiveSourceCellChange>& changes,
                         std::vector<ChangedCell>* changed = nullptr) {
  if (!source.table)
    throw std::invalid_argument(source.table_error.empty()
                                    ? "active source: original table is unavailable"
                                    : source.table_error);
  bool transformed = false;
  std::vector<char> seen(source.table->rows.size(), 0);
  const auto seen_before = [&seen](std::size_t row) { return std::exchange(seen[row], char{1}) != 0; };
  auto fast = compared_occurrences(source, log, representatives);
  std::vector<ProjectedOccurrence> occurrences;
  if (fast) {
    occurrences = std::move(*fast);
    for (const auto& occurrence : occurrences)
      if (!occurrence.changes.empty() || seen_before(occurrence.source_row)) {transformed = true; break;}
  } else {
  const auto flat = canonical_stream(log, source.options);
  const auto& source_rows = native_rows(source);
  occurrences.reserve(flat.events.size());
  std::size_t encounter = 0;
  for (const auto& trace_rows : representatives) {
    for (const auto row : trace_rows) {
      if (!row || *row >= source.table->rows.size() ||
          *row >= source_rows.size() || !source_rows[*row])
        throw std::invalid_argument(
            "active source: filtered event has no source-row representative; checked flat projection is unavailable");
      auto mutations = record_changes(*source_rows[*row], flat.events.at(encounter));
      transformed = transformed || !mutations.empty() || seen_before(*row);
      occurrences.push_back({*row, std::move(mutations)});
      ++encounter;
    }
  }
  if (encounter != flat.events.size())
    throw std::invalid_argument("active source: filtered event provenance width is inconsistent");
  }
  // A pure selection keeps physical source order. Mutations or repeated
  // occurrences retain deterministic native filtered trace/event order.
  if (!transformed)
    std::stable_sort(occurrences.begin(), occurrences.end(), [](const auto& left, const auto& right) {
      return left.source_row < right.source_row;
    });

  check_csv_rows(source, log);
  EventTable result = without_rows(*source.table);
  result.rows.clear();
  result.columns = source.table->columns;
  result.dtypes = source.table->dtypes;
  result.categorical_dtypes = source.table->categorical_dtypes;
  // An added field is a new projection column. Existing declarations remain
  // source declarations; the new field uses the generic object declaration.
  for (const auto& occurrence : occurrences) {
    for (const auto& [key, value] : occurrence.changes) {
      if (!value || std::find(result.columns.begin(), result.columns.end(), key) != result.columns.end()) continue;
      result.columns.push_back(key);
      if (!result.dtypes.empty()) result.dtypes.push_back("object");
      if (!result.categorical_dtypes.empty()) result.categorical_dtypes.push_back(std::nullopt);
    }
  }
  bool identity = occurrences.size() == source.table->rows.size();
  for (std::size_t index = 0; identity && index < occurrences.size(); ++index)
    identity = occurrences[index].source_row == index;
  project_index(source, identity, result);
  // Round PG: neither are the labels of rows left out: each is an attribute of
  // its own, and they were kept twice (270 bytes an event of a filtered log).
  // The rows (and index labels) are copied a part per thread (round LR: 2.5
  // s of a filtered re-mine of Road Traffic Fines on one core); the changes
  // and ordinals are listed in row order.
  ordinals.reserve(ordinals.size() + occurrences.size());
  for (std::size_t checked_row = 0; checked_row < occurrences.size(); ++checked_row) {
    const auto& occurrence = occurrences[checked_row];
    for (const auto& [key, value] : occurrence.changes) {
      const auto found = std::find(result.columns.begin(), result.columns.end(), key);
      if (found == result.columns.end()) continue;
      changes.push_back({checked_row, occurrence.source_row, key.str(), !value});
      if (changed)
        changed->push_back({checked_row, static_cast<std::size_t>(found - result.columns.begin()), value});
    }
    ordinals.push_back(occurrence.source_row);
  }
  const bool rows_left_out = changed != nullptr;
  if (!rows_left_out) {
    result.rows.resize(occurrences.size());
    if (result.index) result.index->labels.resize(occurrences.size());
    in_parallel_parts(occurrences.size(), [&](std::size_t begin, std::size_t end) {
      for (std::size_t checked_row = begin; checked_row < end; ++checked_row) {
        const auto& occurrence = occurrences[checked_row];
        auto& row = result.rows[checked_row];
        row = source.table->rows[occurrence.source_row];
        row.resize(result.columns.size());
        for (const auto& [key, value] : occurrence.changes) {
          const auto found = std::find(result.columns.begin(), result.columns.end(), key);
          if (found == result.columns.end()) continue;
          row[static_cast<std::size_t>(found - result.columns.begin())] = value;
        }
        if (result.index) result.index->labels[checked_row] = row_label(*source.table, occurrence.source_row);
      }
    });
  }
  if (!rows_left_out) result.validate();
  else if (!changed->empty()) {
    // What a table with these columns and rows is refused for (columns added
    // by a change), without its rows.
    EventTable header = without_rows(result);
    header.validate();
  }
  return result;
}

std::vector<std::string> filter_keys(const LogFilterOptions& options) {
  std::vector<std::string> keys{options.attribute_key, options.case_attribute_key};
  if (options.numeric_attribute) keys.push_back(options.numeric_attribute->attribute_key);
  if (options.top_activities) keys.push_back(options.top_activities->attribute_key);
  if (options.relative_attribute_occurrence) keys.push_back(options.relative_attribute_occurrence->attribute_key);
  if (options.attribute_occurrence_threshold) keys.push_back(options.attribute_occurrence_threshold->attribute_key);
  if (options.attribute_value_repetition) keys.push_back(options.attribute_value_repetition->attribute_key);
  if (options.consecutive_activity_grouping) keys.push_back(options.consecutive_activity_grouping->activity_key);
  if (options.timestamp_case_grouping) {
    keys.push_back(options.timestamp_case_grouping->activity_key);
    keys.push_back(options.timestamp_case_grouping->timestamp_key);
  }
  return keys;
}

std::string quote(const std::string& value) {
  const auto array = serialize_alignment_trace_words_json({value});
  return array.substr(1, array.size() - 2);
}

std::string safe_legacy_json(std::string value) {
  constexpr char hex[] = "0123456789abcdef";
  for (std::size_t offset = 0; offset + 2 < value.size(); ++offset) {
    const auto first = static_cast<unsigned char>(value[offset]);
    const auto second = static_cast<unsigned char>(value[offset + 1]);
    const auto third = static_cast<unsigned char>(value[offset + 2]);
    if (first != 0xed || second < 0xa0 || second > 0xbf || third < 0x80 || third > 0xbf) continue;
    const unsigned codepoint = ((first & 15u) << 12) | ((second & 63u) << 6) | (third & 63u);
    std::string escaped = "\\u0000";
    for (unsigned digit = 0; digit < 4; ++digit)
      escaped[2 + digit] = hex[(codepoint >> (12 - 4 * digit)) & 15u];
    value.replace(offset, 3, escaped);
    offset += 5;
  }
  return value;
}

std::string attribute_state_json(const EventAttribute& value) {
  std::string result = "{\"key\":" + quote(value.key) + ",\"value\":" + quote(value.value) +
      ",\"null\":" + std::string(value.is_null ? "true" : "false") +
      ",\"scalar_wrapper\":" + std::string(value.scalar_wrapper ? "true" : "false") +
      ",\"scalar_children_list\":" + std::string(value.scalar_children_list ? "true" : "false") +
      ",\"kind_index\":" + std::to_string(static_cast<int>(value.kind)) +
      ",\"container_index\":" + std::to_string(static_cast<int>(value.container)) +
      ",\"first_class_role_index\":" + std::to_string(static_cast<int>(value.first_class_role)) +
      ",\"first_class_state_index\":" + std::to_string(static_cast<int>(value.first_class_state)) +
      ",\"first_class_source_key\":" + quote(value.first_class_source_key) +
      ",\"typed_value_index\":" + std::to_string(value.typed_value.index()) + ",\"typed_value\":";
  result += std::visit([](const auto& payload) -> std::string {
    using T = std::decay_t<decltype(payload)>;
    if constexpr (std::is_same_v<T, std::monostate>)
      return "{\"type\":\"null\",\"value\":null}";
    else if constexpr (std::is_same_v<T, NativeDate>)
      return "{\"type\":\"date\",\"value\":{\"value\":" + quote(payload.value) +
          ",\"resolution_index\":" + std::to_string(static_cast<int>(payload.resolution)) +
          ",\"timezone\":" + (payload.timezone ? quote(*payload.timezone) : "null") + "}}";
    else if constexpr (std::is_same_v<T, NativeNA>)
      return "{\"type\":\"native_na\",\"value\":\"NA\"}";
    else
      return serialize_workflow_structured_value_json(HeuristicStructuredValue{payload});
  }, static_cast<const NativeAttributeValue::Base&>(value.typed_value));
  result += ",\"children\":[";
  for (std::size_t index = 0; index < value.children.size(); ++index) {
    if (index) result += ',';
    result += attribute_state_json(value.children[index]);
  }
  return result + "]}";
}

std::string attributes_json(AttributeView attributes) {
  EventTable carrier;
  carrier.attributes = attributes.to_vector();
  std::string result = "{\"carrier\":";
  try {
    result += serialize_event_table_input_json(carrier);
  } catch (const std::exception& error) {
    // Raw EventAttribute storage has wider domains than the table INPUT
    // grammar (for example a retained source key on a role-none attribute).
    // Always retain the complete raw output even if no table carrier exists.
    result += "null,\"carrier_error\":" + quote(error.what());
  }
  result += ",\"native_state\":[";
  for (std::size_t index = 0; index < attributes.size(); ++index) {
    if (index) result += ',';
    result += attribute_state_json(attributes[index]);
  }
  return result + "]}";
}

std::string optional_attribute_json(const std::optional<EventAttribute>& attribute) {
  return attribute ? attributes_json(std::vector<EventAttribute>{*attribute}) : "null";
}

std::string metadata_json(const EventDataMetadata& metadata) {
  EventTable carrier;
  carrier.metadata = metadata;
  std::string result = "{\"carrier\":";
  try {
    result += serialize_event_table_input_json(carrier);
  } catch (const std::exception& error) {
    result += "null,\"carrier_error\":" + quote(error.what());
  }
  result += ",\"extensions\":[";
  for (std::size_t index = 0; index < metadata.extensions.size(); ++index) {
    if (index) result += ',';
    const auto& extension = metadata.extensions[index];
    result += "{\"name\":" + quote(extension.name) + ",\"prefix\":" + quote(extension.prefix) +
        ",\"uri\":" + quote(extension.uri) + '}';
  }
  result += "],\"classifiers\":[";
  for (std::size_t index = 0; index < metadata.classifiers.size(); ++index) {
    if (index) result += ',';
    result += "{\"name\":" + quote(metadata.classifiers[index].name) +
        ",\"keys\":" + serialize_alignment_trace_words_json(metadata.classifiers[index].keys) + '}';
  }
  result += "],\"trace_globals\":" + attributes_json(metadata.trace_globals) +
      ",\"event_globals\":" + attributes_json(metadata.event_globals) +
      ",\"properties\":" + attributes_json(metadata.properties) + ",\"globals\":[";
  const auto append_globals = [&](const std::vector<LogGlobal>& globals, std::string& output) {
    for (std::size_t index = 0; index < globals.size(); ++index) {
      if (index) output += ',';
      output += "{\"scope\":" + quote(globals[index].scope) +
          ",\"attributes\":" + attributes_json(globals[index].attributes) + '}';
    }
  };
  append_globals(metadata.globals, result);
  result += "],\"compatibility_snapshot_valid\":" + std::string(metadata.compatibility_snapshot_valid ? "true" : "false") +
      ",\"compatibility_globals_snapshot\":[";
  append_globals(metadata.compatibility_globals_snapshot, result);
  result += "],\"compatibility_trace_globals_snapshot\":" + attributes_json(metadata.compatibility_trace_globals_snapshot) +
      ",\"compatibility_event_globals_snapshot\":" + attributes_json(metadata.compatibility_event_globals_snapshot) + '}';
  return result;
}

std::string event_state_json(const Event& event) {
  std::string result = "{\"input_order\":" + std::to_string(event.input_order) +
      ",\"attributes\":" + attributes_json(event.attributes);
  const auto field = [&](const std::string& name, const std::string& value,
                         FirstClassAttributeState state, const std::string& source_key) {
    result += ',' + quote(name) + ':' + quote(value) + ',' + quote(name + "_state_index") + ':' +
        std::to_string(static_cast<int>(state)) + ',' + quote(name + "_source_key") + ':' + quote(source_key);
  };
  field("case_id", event.case_id, event.case_id_state, event.case_id_source_key);
  field("activity", event.activity, event.activity_state, event.activity_source_key);
  field("timestamp", event.timestamp, event.timestamp_state, event.timestamp_source_key);
  field("resource", event.resource, event.resource_state, event.resource_source_key);
  field("lifecycle", event.lifecycle, event.lifecycle_state, event.lifecycle_source_key);
  return result + ",\"activity_attribute\":" + optional_attribute_json(event.activity_attribute) +
      ",\"timestamp_attribute\":" + optional_attribute_json(event.timestamp_attribute) +
      ",\"resource_attribute\":" + optional_attribute_json(event.resource_attribute) +
      ",\"lifecycle_attribute\":" + optional_attribute_json(event.lifecycle_attribute) + '}';
}

std::string object_json(const std::vector<std::pair<std::string, std::string>>& fields) {
  std::string result = "{";
  for (std::size_t index = 0; index < fields.size(); ++index) {
    if (index) result += ',';
    result += quote(fields[index].first) + ':' + fields[index].second;
  }
  return result + '}';
}

template <class Range, class Writer>
std::string array_json(const Range& values, Writer writer) {
  std::string result = "[";
  bool first = true;
  for (const auto& value : values) {
    if (!first) result += ',';
    first = false;
    result += writer(value);
  }
  return result + ']';
}

std::string boolean_json(bool value) { return value ? "true" : "false"; }

std::string real_json(double value) {
  if (!std::isfinite(value))
    return serialize_workflow_structured_value_json(HeuristicStructuredValue{value});
  std::ostringstream result;
  result.imbue(std::locale::classic());
  result << std::setprecision(std::numeric_limits<double>::max_digits10) << value;
  return result.str();
}

template <class Range>
std::string integers_json(const Range& values) {
  return array_json(values, [](auto value) { return std::to_string(value); });
}

// A missing activity (kLogSkeletonNullActivity, round FZ) shows as null.
// Labels printed alike named apart with trailing U+001F (round JF) show as
// printed.
std::string skeleton_label_json(const std::string& label) {
  if (label == kLogSkeletonNullActivity) return "null";
  const auto end = label.find_last_not_of('\x1f');
  return quote(end == std::string::npos ? label : label.substr(0, end + 1));
}

std::string relation_json(const LogSkeletonPair& relation) {
  return object_json({{"source", skeleton_label_json(relation.source)}, {"target", skeleton_label_json(relation.target)}});
}

std::string skeleton_conformance_json(const LogSkeletonConformance& result) {
  return object_json({{"deviations", array_json(result.deviations, [](const auto& deviation) {
    return object_json({{"constraint", quote(deviation.constraint)}, {"relation", relation_json(deviation.relation)},
        {"activity", skeleton_label_json(deviation.activity)}, {"observed_frequency", std::to_string(deviation.observed_frequency)},
        {"allowed_frequencies", integers_json(deviation.allowed_frequencies)}});
  })}, {"no_dev_total", std::to_string(result.no_dev_total)},
      {"no_constr_total", std::to_string(result.no_constr_total)}, {"dev_fitness", real_json(result.dev_fitness)},
      {"is_fit", boolean_json(result.is_fit)}});
}

std::string declare_constraint_json(const DeclareConstraint& constraint) {
  return object_json({{"first", quote(constraint.first)}, {"second", quote(constraint.second)},
      {"binary", boolean_json(constraint.binary)}, {"support", std::to_string(constraint.support)},
      {"confidence", std::to_string(constraint.confidence)}});
}

std::string transition_direction_json(TransitionDirection direction) {
  switch (direction) {
    case TransitionDirection::kForward: return quote("forward");
    case TransitionDirection::kBackward: return quote("backward");
  }
  return quote("UNKNOWN");
}

std::string transition_view_json(TransitionView view) {
  switch (view) {
    case TransitionView::kSequence: return quote("sequence");
    case TransitionView::kSet: return quote("set");
    case TransitionView::kMultiset: return quote("multiset");
  }
  return quote("UNKNOWN");
}

std::string transition_payload_json(const TransitionPayload& values) {
  return array_json(values, [](const auto& raw) {
    const auto value = transition_activity_shown(raw);
    return value ? quote(*value) : "null";
  });
}

std::string occurrence_json(const TransitionOccurrence& value) {
  return object_json({{"trace_index", std::to_string(value.trace_index)}, {"event_index", std::to_string(value.event_index)}});
}

std::string correlation_variant_json(CorrelationVariant variant) {
  switch (variant) {
    case CorrelationVariant::kClassic: return quote("CLASSIC");
    case CorrelationVariant::kClassicSplit: return quote("CLASSIC_SPLIT");
    case CorrelationVariant::kTraceBased: return quote("TRACE_BASED");
  }
  return quote("UNKNOWN");
}

template <class Map, class Writer>
std::string pair_map_json(const Map& values, Writer writer, const std::string& field) {
  return array_json(values, [&](const auto& entry) {
    return object_json({{"source", quote(entry.first.first)}, {"target", quote(entry.first.second)},
                        {field, writer(entry.second)}});
  });
}

std::string spectrum_variant_json(PerformanceSpectrumVariant variant) {
  switch (variant) {
    case PerformanceSpectrumVariant::kConnected: return quote("CONNECTED");
    case PerformanceSpectrumVariant::kDisconnected: return quote("DISCONNECTED");
    case PerformanceSpectrumVariant::kDataframe: return quote("DATAFRAME");
    case PerformanceSpectrumVariant::kLog: return quote("LOG");
    case PerformanceSpectrumVariant::kDataframeDisconnected: return quote("DATAFRAME_DISCONNECTED");
    case PerformanceSpectrumVariant::kLogDisconnected: return quote("LOG_DISCONNECTED");
    case PerformanceSpectrumVariant::kLazyframe: return quote("LAZYFRAME");
    case PerformanceSpectrumVariant::kLazyframeDisconnected: return quote("LAZYFRAME_DISCONNECTED");
  }
  return quote("UNKNOWN");
}

std::string batch_variant_json(BatchDiscoveryVariant variant) {
  switch (variant) {
    case BatchDiscoveryVariant::kLog: return quote("LOG");
    case BatchDiscoveryVariant::kPandas: return quote("PANDAS");
    case BatchDiscoveryVariant::kPolars: return quote("POLARS");
  }
  return quote("UNKNOWN");
}

std::string batch_type_json(BatchType type) {
  switch (type) {
    case BatchType::kSimultaneous: return quote("simultaneous");
    case BatchType::kBatchingOnStart: return quote("batching_on_start");
    case BatchType::kBatchingOnEnd: return quote("batching_on_end");
    case BatchType::kSequential: return quote("sequential");
    case BatchType::kConcurrent: return quote("concurrent");
  }
  return quote("UNKNOWN");
}

}  // namespace

std::string serialize_active_source_log_json(const EventLog& log) {
  LogConversionResult legacy;
  legacy.log = log;
  std::string result = "{\"legacy_view\":" + safe_legacy_json(log_conversion_json(legacy)) +
      ",\"native_state\":{\"attributes\":" + attributes_json(log.attributes) +
      ",\"metadata\":" + metadata_json(log.metadata) + ",\"traces\":[";
  for (std::size_t trace_index = 0; trace_index < log.traces.size(); ++trace_index) {
    if (trace_index) result += ',';
    const auto& trace = log.traces[trace_index];
    result += "{\"case_id\":" + quote(trace.case_id) +
        ",\"case_id_state_index\":" + std::to_string(static_cast<int>(trace.case_id_state)) +
        ",\"case_id_source_key\":" + quote(trace.case_id_source_key) +
        ",\"case_id_attribute\":" + optional_attribute_json(trace.case_id_attribute) +
        ",\"attributes\":" + attributes_json(trace.attributes) +
        ",\"properties\":" + attributes_json(trace.properties) + ",\"events\":[";
    for (std::size_t event = 0; event < trace.events.size(); ++event) {
      if (event) result += ',';
      result += event_state_json(trace.events[event]);
    }
    result += "]}";
  }
  return result + "]}}";
}

namespace {

// One event's native_state fields, in event_state_json's order and with its
// exact values, as (key, JSON) pairs.
std::vector<std::pair<std::string, std::string>> event_state_fields(const Event& event) {
  std::vector<std::pair<std::string, std::string>> fields;
  fields.reserve(20);
  fields.emplace_back("input_order", std::to_string(event.input_order));
  fields.emplace_back("attributes", attributes_json(event.attributes));
  const auto field = [&](const std::string& name, const std::string& value,
                         FirstClassAttributeState state, const std::string& source_key) {
    fields.emplace_back(name, quote(value));
    fields.emplace_back(name + "_state_index", std::to_string(static_cast<int>(state)));
    fields.emplace_back(name + "_source_key", quote(source_key));
  };
  field("case_id", event.case_id, event.case_id_state, event.case_id_source_key);
  field("activity", event.activity, event.activity_state, event.activity_source_key);
  field("timestamp", event.timestamp, event.timestamp_state, event.timestamp_source_key);
  field("resource", event.resource, event.resource_state, event.resource_source_key);
  field("lifecycle", event.lifecycle, event.lifecycle_state, event.lifecycle_source_key);
  fields.emplace_back("activity_attribute", optional_attribute_json(event.activity_attribute));
  fields.emplace_back("timestamp_attribute", optional_attribute_json(event.timestamp_attribute));
  fields.emplace_back("resource_attribute", optional_attribute_json(event.resource_attribute));
  fields.emplace_back("lifecycle_attribute", optional_attribute_json(event.lifecycle_attribute));
  return fields;
}

std::vector<std::pair<std::string, std::string>> trace_state_fields(const Trace& trace) {
  return {{"case_id_state_index", std::to_string(static_cast<int>(trace.case_id_state))},
          {"case_id_source_key", quote(trace.case_id_source_key)},
          {"case_id_attribute", optional_attribute_json(trace.case_id_attribute)},
          {"attributes", attributes_json(trace.attributes)},
          {"properties", attributes_json(trace.properties)}};
}

std::string fields_object_json(const std::vector<std::pair<std::string, std::string>>& fields) {
  std::string result = "{";
  for (const auto& [key, value] : fields) {
    if (result.size() > 1) result += ',';
    result += quote(key) + ':' + value;
  }
  return result + '}';
}

}  // namespace

std::string serialize_active_source_log_compact_json(const EventLog& log) {
  // Defaults are the first trace's and first event's own fields: a generated
  // log repeats them on every trace and event, so each one then writes only its
  // case id, input order, activity reference, timestamp and what differs.
  std::vector<std::pair<std::string, std::string>> trace_defaults, event_defaults;
  for (const auto& trace : log.traces) {
    if (trace_defaults.empty()) trace_defaults = trace_state_fields(trace);
    if (!trace.events.empty()) {event_defaults = event_state_fields(trace.events.front()); break;}
  }
  std::string traces = "[", activities = "[";
  std::map<std::string, std::size_t> activity_index;
  for (std::size_t trace_index = 0; trace_index < log.traces.size(); ++trace_index) {
    const auto& trace = log.traces[trace_index];
    if (trace_index) traces += ',';
    const auto trace_case = quote(trace.case_id);
    traces += "{\"case_id\":" + trace_case;
    const auto trace_fields = trace_state_fields(trace);
    for (std::size_t index = 0; index < trace_fields.size(); ++index)
      if (trace_fields[index].second != trace_defaults[index].second)
        traces += ',' + quote(trace_fields[index].first) + ':' + trace_fields[index].second;
    traces += ",\"events\":[";
    for (std::size_t event_index = 0; event_index < trace.events.size(); ++event_index) {
      const auto& event = trace.events[event_index];
      if (event_index) traces += ',';
      auto [found, added] = activity_index.try_emplace(event.activity, activity_index.size());
      if (added) {
        if (activities.size() > 1) activities += ',';
        activities += quote(event.activity);
      }
      const auto fields = event_state_fields(event);
      std::string item = "{";
      for (std::size_t index = 0; index < fields.size(); ++index) {
        const auto& [key, value] = fields[index];
        if (key == "activity") {
          if (item.size() > 1) item += ',';
          item += "\"activity_ref\":" + std::to_string(found->second);
          continue;
        }
        if (key == "case_id" ? value == trace_case : value == event_defaults[index].second) continue;
        if (item.size() > 1) item += ',';
        item += quote(key) + ':' + value;
      }
      traces += item + '}';
    }
    traces += "]}";
  }
  return "{\"legacy_view\":null,\"native_state\":{\"encoding\":\"minera-compact-log-1\",\"attributes\":" +
      attributes_json(log.attributes) + ",\"metadata\":" + metadata_json(log.metadata) +
      ",\"defaults\":{\"trace\":" + fields_object_json(trace_defaults) +
      ",\"event\":" + fields_object_json(event_defaults) + "},\"activity_table\":" + activities +
      "],\"traces\":" + traces + "]}}";
}

std::string serialize_active_source_stream_json(const EventStream& stream) {
  LogConversionResult legacy;
  legacy.variant = LogConversionVariant::kToEventStream;
  legacy.stream = stream;
  std::string result = "{\"legacy_view\":" + safe_legacy_json(log_conversion_json(legacy)) +
      ",\"native_state\":{\"attributes\":" + attributes_json(stream.attributes) +
      ",\"metadata\":" + metadata_json(stream.metadata) + ",\"events\":[";
  for (std::size_t event = 0; event < stream.events.size(); ++event) {
    if (event) result += ',';
    result += "{\"fields\":" + attributes_json(stream.events[event].fields) + '}';
  }
  return result + "]}}";
}

std::string serialize_active_source_skeleton_json(
    const LogSkeletonModel& model, const std::vector<LogSkeletonConformance>* conformance) {
  std::vector<std::pair<std::string, std::string>> frequency;
  std::optional<std::string> null_frequency;
  for (const auto& [activity, counts] : model.activ_freq) {
    if (activity == kLogSkeletonNullActivity) null_frequency = integers_json(counts);
    else frequency.emplace_back(activity, integers_json(counts));
  }
  const auto relations = [](const auto& values) { return array_json(values, relation_json); };
  std::vector<std::pair<std::string, std::string>> fields{{"equivalence", relations(model.equivalence)},
      {"always_after", relations(model.always_after)}, {"always_before", relations(model.always_before)},
      {"never_together", relations(model.never_together)}, {"directly_follows", relations(model.directly_follows)},
      {"activ_freq", object_json(frequency)}};
  // A JSON object has no null key: the missing activity's counts apart.
  if (null_frequency) fields.emplace_back("null_activ_freq", *null_frequency);
  return object_json({{"model", object_json(fields)},
      {"conformance", conformance ? array_json(*conformance, skeleton_conformance_json) : "null"}});
}

std::string serialize_active_source_declare_json(
    const DeclareModel& model, const std::vector<DeclareConformance>* conformance) {
  std::vector<std::pair<std::string, std::string>> rules;
  for (const auto& [family, constraints] : model.rules)
    rules.emplace_back(family, array_json(constraints, declare_constraint_json));
  return object_json({{"model", object_json({{"rules", object_json(rules)}})},
      {"conformance", conformance ? array_json(*conformance, [](const auto& result) {
    return object_json({{"deviations", array_json(result.deviations, [](const auto& deviation) {
      return object_json({{"template_name", quote(deviation.template_name)}, {"first", quote(deviation.first)},
          {"second", quote(deviation.second)}, {"binary", boolean_json(deviation.binary)}});
    })}, {"no_constr_total", std::to_string(result.no_constr_total)}, {"no_dev_total", std::to_string(result.no_dev_total)},
        {"dev_fitness", real_json(result.dev_fitness)}, {"is_fit", boolean_json(result.is_fit)}});
  }) : "null"}});
}

std::string serialize_active_source_transition_json(const TransitionSystem& result) {
  const auto& options = result.options();
  return object_json({{"options", object_json({{"direction", transition_direction_json(options.direction)},
      {"direction_index", std::to_string(static_cast<int>(options.direction))}, {"view", transition_view_json(options.view)},
      {"view_index", std::to_string(static_cast<int>(options.view))}, {"window", std::to_string(options.window)},
      {"include_data", boolean_json(options.include_data)}, {"activity_key", quote(options.activity_key)},
      {"case_id_key", quote(options.case_id_key)}, {"activity_attribute", quote(options.activity_attribute)},
      {"case_id_attribute", quote(options.case_id_attribute)}})},
      {"states", array_json(result.states(), [](const auto& state) {
    return object_json({{"id", std::to_string(state.id)}, {"payload", transition_payload_json(state.payload)},
        {"start_count", std::to_string(state.start_count)}, {"end_count", std::to_string(state.end_count)},
        {"incoming_occurrences", array_json(state.incoming_occurrences, occurrence_json)},
        {"outgoing_occurrences", array_json(state.outgoing_occurrences, occurrence_json)},
        {"in_root", boolean_json(state.in_root)}, {"name_order", transition_payload_json(state.name_order)},
        {"incoming", integers_json(state.incoming)}, {"outgoing", integers_json(state.outgoing)}});
  })}, {"transitions", array_json(result.transitions(), [](const auto& transition) {
    return object_json({{"source", std::to_string(transition.source)}, {"target", std::to_string(transition.target)},
        {"label", transition_activity_shown(transition.label) ? quote(*transition_activity_shown(transition.label)) : "null"},
        {"count", std::to_string(transition.count)},
        {"occurrences", array_json(transition.occurrences, occurrence_json)}});
  })}});
}

std::string serialize_active_source_distances_json(const MinimumSelfDistances& result) {
  return array_json(result, [](const auto& distance) {
    return object_json({{"activity", quote(distance.activity)}, {"distance", std::to_string(distance.distance)},
        {"witnesses", serialize_alignment_trace_words_json(distance.witnesses)},
        {"activity_is_null", boolean_json(distance.activity_is_null)},
        {"witnesses_include_null", boolean_json(distance.witnesses_include_null)}});
  });
}

std::string serialize_active_source_correlation_json(const CorrelationVariantsAnalysis& result) {
  return object_json({{"variants", array_json(result.variants, [](const auto& named) {
    const auto& analysis = named.analysis;
    std::vector<std::pair<std::string, std::string>> counts;
    for (const auto& [activity, count] : analysis.activity_counts) counts.emplace_back(activity, std::to_string(count));
    return object_json({{"name", quote(named.name)}, {"analysis", object_json({
        {"variant", correlation_variant_json(analysis.variant)}, {"variant_index", std::to_string(static_cast<int>(analysis.variant))},
        {"activity_counts", object_json(counts)},
        {"frequency_dfg", pair_map_json(analysis.frequency_dfg, [](auto value) { return std::to_string(value); }, "count")},
        {"performance_dfg", pair_map_json(analysis.performance_dfg, real_json, "value")},
        {"precede_succeed_probability", pair_map_json(analysis.precede_succeed_probability, real_json, "value")},
        {"duration_matrix", pair_map_json(analysis.duration_matrix, real_json, "value")}})}});
  })}});
}

std::string serialize_active_source_spectrum_json(const PerformanceSpectrum& result) {
  return object_json({{"activities", serialize_alignment_trace_words_json(result.activities)},
      {"observations", array_json(result.observations, [](const auto& observation) {
    return object_json({{"case_id", quote(observation.case_id)}, {"instants", array_json(observation.instants, real_json)},
        {"activities", serialize_alignment_trace_words_json(observation.activities)},
        {"pattern_offset", std::to_string(observation.pattern_offset)}});
  })}, {"variant", spectrum_variant_json(result.variant)}, {"variant_index", std::to_string(static_cast<int>(result.variant))},
      {"activity_attribute", quote(result.activity_attribute)}, {"timestamp_attribute", quote(result.timestamp_attribute)},
      {"case_id_attribute", quote(result.case_id_attribute)}});
}

std::string serialize_active_source_batches_json(const BatchDiscovery& result) {
  const auto& options = result.options;
  return object_json({{"options", object_json({{"variant", batch_variant_json(options.variant)},
      {"variant_index", std::to_string(static_cast<int>(options.variant))},
      {"merge_distance_seconds", real_json(options.merge_distance_seconds)}, {"min_batch_size", std::to_string(options.min_batch_size)},
      {"start_timestamp_attribute", quote(options.start_timestamp_attribute)}, {"activity_attribute", quote(options.activity_attribute)},
      {"resource_attribute", quote(options.resource_attribute)}, {"timestamp_attribute", quote(options.timestamp_attribute)},
      {"case_id_attribute", quote(options.case_id_attribute)}, {"event_id_attribute", quote(options.event_id_attribute)}})},
      {"variant", batch_variant_json(result.variant)}, {"variant_index", std::to_string(static_cast<int>(result.variant))},
      {"groups", array_json(result.groups, [](const auto& group) {
    return object_json({{"activity", quote(group.activity)}, {"resource", group.resource_is_null ? std::string("null") : quote(group.resource)},
        {"batch_count", std::to_string(group.batch_count)}, {"event_count", std::to_string(group.event_count)},
        {"batches", array_json(group.batches, [](const auto& batch) {
      return object_json({{"type", batch_type_json(batch.type)}, {"type_index", std::to_string(static_cast<int>(batch.type))},
          {"start", real_json(batch.start)}, {"complete", real_json(batch.complete)},
          {"events", array_json(batch.events, [](const auto& event) {
        return object_json({{"start", real_json(event.start)}, {"complete", real_json(event.complete)},
            {"case_id", quote(event.case_id)}, {"trace_index", std::to_string(event.trace_index)},
            {"event_index", std::to_string(event.event_index)}, {"event_id", quote(event.event_id)}});
      })}});
    })}});
  })}});
}

std::string serialize_active_source_temporal_profile_json(const TemporalProfile& result) {
  return object_json({{"entries", array_json(result.entries, [](const auto& entry) {
    return object_json({{"source", quote(entry.source)}, {"target", quote(entry.target)},
        {"count", std::to_string(entry.count)}, {"mean_seconds", real_json(entry.mean_seconds)},
        {"standard_deviation_seconds", real_json(entry.standard_deviation_seconds)}});
  })}});
}

std::string serialize_active_source_temporal_conformance_json(const TemporalConformanceResult& result) {
  return array_json(result, [](const auto& bucket) {
    return array_json(bucket, [](const auto& deviation) {
      return object_json({{"case_id", quote(deviation.case_id)}, {"source", quote(deviation.source)},
          {"target", quote(deviation.target)}, {"elapsed_seconds", real_json(deviation.elapsed_seconds)},
          {"standard_deviation_distance", deviation.zero_variance_sentinel ? std::string("9223372036854775807") : real_json(deviation.standard_deviation_distance)}});
    });
  });
}

// The message of a source build stopped by its `cancelled` hook.
constexpr const char* kSourceBuildCancelled = "building the event source was cancelled";

struct ActiveEventSource::State {
  std::shared_ptr<const OriginalSource> original;
  EventDataKind selected = EventDataKind::kEventTable;
  // An unfiltered source views the original's table and log (aliasing
  // pointers that keep the original alive) instead of copying them; a
  // filtered source owns its own.
  std::shared_ptr<const EventTable> table;
  std::shared_ptr<const EventLog> log;
  // The lazy table scans the shared table in place. The stream is a full
  // copy of the events, so it is built when a route first asks for it;
  // prepare_flat builds it once up front only to report the same errors.
  std::optional<LazyEventTable> lazy;
  bool stream_available = false;
  mutable std::once_flag stream_once;
  mutable std::optional<EventStream> stream;
  std::string log_error;
  std::string flat_error;
  std::string table_origin;
  std::vector<std::size_t> ordinals;
  // Round PH: an unfiltered source's are the original's (they were a second
  // copy, 16 bytes an event); a selection of whole cases lists its cases'
  // places in `kept_cases` and gathers theirs once a view asks for them.
  std::shared_ptr<const RepresentativeRows> representatives;
  std::vector<std::size_t> kept_cases;
  KeepsEvent keeps_event;  // of those cases, where the filter left steps out
  mutable std::once_flag kept_rows_once;
  mutable RepresentativeRows kept_rows;
  std::vector<ActiveSourceCellChange> changes;
  // Round LS: a filtered source whose rows are source rows unchanged (most
  // filters only drop cases or events), or but for the cells listed in
  // `changed_cells` (a renamed step, round OA), keeps the table without rows
  // (`selection_header`; `table` stays null) and builds the rows from the
  // original's at `ordinals` on first use (table_view). The mine and the
  // views that read the log never build them: a filtered Road Traffic Fines
  // session held a 2 GB near-copy of the original rows. The lazy view scans
  // the original's rows in place.
  std::optional<EventTable> selection_header;
  std::shared_ptr<const std::vector<ChangedCell>> changed_cells;
  mutable std::once_flag selection_once;
  mutable std::shared_ptr<const EventTable> selection_table;
  mutable std::once_flag selection_lazy_once;
  mutable std::optional<LazyEventTable> selection_lazy;

  // The source row of each event, by case.
  const RepresentativeRows& case_rows() const {
    if (representatives) return *representatives;
    std::call_once(kept_rows_once, [this] {
      kept_rows.reserve(kept_cases.size());
      for (const auto trace : kept_cases)
        kept_rows.push_back(rows_kept(original->log->traces[trace], original->representatives[trace], keeps_event));
    });
    return kept_rows;
  }

  State() = default;
  State(const State&) = delete;
  State& operator=(const State&) = delete;

  // The checked table: the shared or owned one, or a selection's rows built
  // now (once; a failure to build them is thrown, every time).
  const EventTable* table_view() const {
    if (table) return table.get();
    if (!selection_header) return nullptr;
    std::call_once(selection_once, [this] {
      // MINERA_STAGE_LOG=1 names each build on stderr (which routes still
      // need the rows; see mine_progress.hpp).
      static const bool log_builds = std::getenv("MINERA_STAGE_LOG") != nullptr;
      if (log_builds)
        std::fprintf(stderr, "[source] building a filtered table's %zu rows\n", ordinals.size());
      auto built = std::make_shared<EventTable>(*selection_header);
      built->index = selection_index(ordinals.size());
      built->rows.resize(ordinals.size());
      in_parallel_parts(ordinals.size(), [&](std::size_t begin, std::size_t end) {
        auto cell = first_changed_cell(*changed_cells, begin);
        for (std::size_t row = begin; row < end; ++row)
          built->rows[row] = projected_row(*original->table, ordinals[row], built->columns.size(), row, *changed_cells, cell);
      });
      built->validate();
      selection_table = std::move(built);
    });
    return selection_table.get();
  }
  // The index of a selection's first `rows` rows: its header has no labels.
  std::optional<EventTableIndex> selection_index(std::size_t rows) const {
    auto index = selection_header->index;
    if (!index) return index;
    index->labels.resize(rows);
    in_parallel_parts(rows, [&](std::size_t begin, std::size_t end) {
      for (std::size_t row = begin; row < end; ++row) index->labels[row] = row_label(*original->table, ordinals[row]);
    });
    return index;
  }
  // The selection's flat views, as prepare_flat makes them for a table: the
  // source passed the same check on the same columns (those a change added
  // are checked in project_table), metadata and options
  // (check_event_table_to_event_stream reads no cell), so only the lazy
  // view is made, over the original's rows, once it is asked for (round PG).
  void prepare_selection() {
    stream.reset();
    lazy.reset();
    stream_available = true;
  }
  const std::optional<LazyEventTable>& lazy_table() const {
    if (selection_header) std::call_once(selection_lazy_once, [this] { selection_lazy = selection_lazy_view(); });
    return selection_header ? selection_lazy : lazy;
  }
  LazyEventTable selection_lazy_view() const {
    const auto& header = *selection_header;
    auto rows = std::make_shared<const std::vector<std::size_t>>(ordinals);
    auto source = original;
    return LazyEventTable(
        header.columns,
        [source, rows, changed = changed_cells, columns = header.columns.size()](const LazyEventTable::RowConsumer& consumer) {
          if (changed->empty()) {
            for (const auto row : *rows) consumer(source->table->rows[row]);
            return;
          }
          std::size_t cell = 0;
          for (std::size_t row = 0; row < rows->size(); ++row)
            consumer(projected_row(*source->table, (*rows)[row], columns, row, *changed, cell));
        },
        header.attributes, header.metadata, rows->size(), header.dtypes, selection_index(rows->size()),
        header.categorical_dtypes);
  }
  void view_original() {
    if (original->table) table = std::shared_ptr<const EventTable>(original, &*original->table);
    if (original->log) log = std::shared_ptr<const EventLog>(original, &*original->log);
    representatives = std::shared_ptr<const RepresentativeRows>(original, &original->representatives);
  }
  static LazyEventTable lazy_view(const std::shared_ptr<const EventTable>& source) {
    // As LazyEventTable::from_table, without copying the rows.
    source->validate();
    return LazyEventTable(
        source->columns,
        [source](const LazyEventTable::RowConsumer& consumer) {
          for (const auto& row : source->rows) consumer(row);
        },
        source->attributes, source->metadata, source->rows.size(), source->dtypes,
        source->index, source->categorical_dtypes);
  }
  // `cancelled` (the source build's hook) is polled while the check runs; a
  // cancel propagates instead of reading as a flat-projection error.
  void prepare_flat(const std::function<bool()>& cancelled = {}) {
    stream.reset();
    stream_available = false;
    lazy.reset();
    if (!table) return;
    try {
      auto options = original->options;
      options.cancelled = cancelled;
      // The stream is built on first use (stream_if_available); here only
      // what building it could refuse is checked (round KT: building and
      // dropping it was the open's memory peak, 0.9 GB on a 194k-event log).
      check_event_table_to_event_stream(*table, options);
      stream_available = true;
      lazy = lazy_view(table);
    } catch (const OperationCancelled&) {
      throw;
    } catch (const std::exception& error) {
      flat_error = error.what();
    }
  }
  const EventStream* stream_if_available() const noexcept {
    if (!stream_available || (!table && !selection_header)) return nullptr;
    try {
      std::call_once(stream_once, [this] {
        stream.emplace(selected_stream(*table_view(), original->selectors, original->options));
      });
    } catch (...) {
      return nullptr;
    }
    return stream ? &*stream : nullptr;
  }
};

ActiveEventSource::ActiveEventSource(std::shared_ptr<const State> state)
    : state_(std::move(state)) {}

ActiveEventSource ActiveEventSource::from_table(EventTable table, ActiveSourceFile file,
                                               ActiveSourceSelectors selectors,
                                               EventDataKind selected) {
  table.validate();
  auto original = std::make_shared<OriginalSource>();
  original->file = std::move(file);
  original->selectors = std::move(selectors);
  original->options = minera::preparation_options(original->selectors);
  original->table_origin = "original_declared_table";
  original->table = std::move(table);
  try {
    auto stream = selected_stream(*original->table, original->selectors, original->options);
    const auto marker = marker_key(*original, nullptr, {});
    for (std::size_t row = 0; row < stream.events.size(); ++row)
      stream.events[row].fields.push_back(ordinal_attribute(marker, row));
    original->log = event_stream_to_event_log(stream, original->options);
    for (auto& trace : original->log->traces) {
      std::vector<std::optional<std::size_t>> rows;
      for (auto& event : trace.events) {
        auto row = remove_marker(event, marker, original->table->rows.size());
        if (!row) throw std::invalid_argument("active source: table conversion lost source-row provenance");
        rows.push_back(row);
      }
      original->representatives.push_back(std::move(rows));
    }
    retain_native_rows(*original);
  } catch (const std::exception& error) {
    original->log.reset();
    original->representatives.clear();
    original->native_rows.clear();
    original->log_error = error.what();
  }
  auto state = std::make_shared<State>();
  state->original = original;
  state->selected = selected;
  state->view_original();
  state->log_error = original->log_error;
  state->table_origin = original->table_origin;
  state->ordinals.resize(original->table->rows.size());
  std::iota(state->ordinals.begin(), state->ordinals.end(), std::size_t{0});
  state->prepare_flat();
  return ActiveEventSource(std::move(state));
}

ActiveEventSource ActiveEventSource::from_csv(CsvEventData data, ActiveSourceFile file,
                                             ActiveSourceSelectors selectors,
                                             EventDataKind selected,
                                             const std::function<bool()>& cancelled) {
  data.table.validate();
  auto original = std::make_shared<OriginalSource>();
  original->file = std::move(file);
  original->selectors = std::move(selectors);
  original->options = minera::preparation_options(original->selectors);
  original->origin = SourceOrigin::kCsv;
  original->table_origin = "paired_csv_import";
  original->table = std::move(data.table);
  original->log = std::move(data.log);
  CancellationCheck poll(cancelled, kSourceBuildCancelled, 1024);
  poll();
  // Round NU: on several threads (3.1 million events: 0.25 s on one).
  original->representatives.resize(original->log->traces.size());
  in_parallel_parts(original->log->traces.size(), [&](std::size_t first, std::size_t last) {
    for (std::size_t t = first; t < last; ++t) {
      auto& rows = original->representatives[t];
      const auto& events = original->log->traces[t].events;
      rows.reserve(events.size());
      for (const auto& event : events)
        rows.push_back(event.input_order < original->table->rows.size()
                           ? std::optional<std::size_t>(event.input_order) : std::nullopt);
    }
  });
  retain_native_rows(*original, cancelled);
  auto state = std::make_shared<State>();
  state->original = original;
  state->selected = selected;
  state->view_original();
  state->table_origin = original->table_origin;
  state->ordinals.resize(original->table->rows.size());
  std::iota(state->ordinals.begin(), state->ordinals.end(), std::size_t{0});
  throw_if_cancelled(cancelled, kSourceBuildCancelled);
  state->prepare_flat(cancelled);
  return ActiveEventSource(std::move(state));
}

ActiveEventSource ActiveEventSource::from_log(EventLog log, ActiveSourceFile file,
                                             ActiveSourceSelectors selectors,
                                             EventDataKind selected) {
  auto original = std::make_shared<OriginalSource>();
  original->file = std::move(file);
  original->selectors = std::move(selectors);
  original->options = minera::preparation_options(original->selectors);
  original->origin = SourceOrigin::kLog;
  original->table_origin = "native_log_to_table";
  original->log = std::move(log);
  std::size_t ordinal = 0;
  for (const auto& trace : original->log->traces) {
    std::vector<std::optional<std::size_t>> rows;
    for (std::size_t event = 0; event < trace.events.size(); ++event) rows.push_back(ordinal++);
    original->representatives.push_back(std::move(rows));
  }
  try {
    auto options = original->options;
    options.include_case_attributes = true;
    original->table = event_log_to_table(*original->log, options);
    retain_native_rows(*original);
  } catch (const std::exception& error) {
    original->table.reset();
    original->table_error = error.what();
  }
  auto state = std::make_shared<State>();
  state->original = original;
  state->selected = selected;
  state->view_original();
  state->flat_error = original->table_error;
  state->table_origin = original->table_origin;
  if (original->table) {
    state->ordinals.resize(original->table->rows.size());
    std::iota(state->ordinals.begin(), state->ordinals.end(), std::size_t{0});
  }
  state->prepare_flat();
  return ActiveEventSource(std::move(state));
}

namespace {
// Round JD (observed black-box): read_xes types a column of texts beside
// explicit float NaN values (and gaps) as str, where each NaN is a missing
// value: the frame's table holds those cells as null.
// Each column is marked for itself, a large table's several at a time.
void mark_xes_text_column_nans(EventTable& table) {
  const auto columns = table.columns.size();
  detail::in_parallel_parts(columns, table.rows.size() < 50'000 ? columns + 1 : 1, [&](std::size_t first, std::size_t last) {
    for (std::size_t column = first; column < last; ++column) {
      bool text = false, other = false;
      std::vector<std::size_t> nans;
      for (std::size_t r = 0; r < table.rows.size() && !other; ++r) {
        const auto& row = table.rows[r];
        if (column >= row.size() || !row[column] || row[column]->is_null) continue;
        const auto& cell = *row[column];
        if (cell.container != AttributeContainerKind::kScalar || cell.scalar_wrapper || cell.scalar_children_list ||
            !cell.children.empty()) {
          other = true;
        } else if (cell.kind == AttributeKind::kString || cell.kind == AttributeKind::kId) {
          text = true;
        } else if (const auto* number = std::get_if<double>(&cell.typed_value);
                   cell.kind == AttributeKind::kFloat && number && std::isnan(*number)) {
          nans.push_back(r);
        } else {
          other = true;
        }
      }
      if (!text || other) continue;
      // A null cell carries no typed value (the frame's JSON form refuses one).
      for (const auto r : nans) {
        auto& cell = *table.rows[r][column];
        cell.is_null = true;
        cell.value = "NaN";
        cell.typed_value = {};
      }
    }
  });
}
}  // namespace

ActiveEventSource ActiveEventSource::from_xes_frame(EventLog frame, ActiveSourceFile file,
                                                   ActiveSourceSelectors selectors,
                                                   EventDataKind selected,
                                                   const std::function<bool()>& cancelled) {
  auto original = std::make_shared<OriginalSource>();
  original->file = std::move(file);
  original->selectors = std::move(selectors);
  original->options = minera::preparation_options(original->selectors);
  original->origin = SourceOrigin::kLog;
  original->table_origin = "native_log_to_table";
  // The frame's rows are the imported events in file order, each with its own
  // trace's cells; the log is the frame's cases.
  std::optional<EventTable> rows_table;
  std::string rows_error;
  try {
    auto options = original->options;
    options.include_case_attributes = true;
    options.cancelled = cancelled;
    rows_table = event_log_to_table(frame, options);
  } catch (const OperationCancelled&) {
    throw;
  } catch (const std::exception& error) {
    rows_error = error.what();
  }
  throw_if_cancelled(cancelled, kSourceBuildCancelled);
  std::vector<std::vector<std::size_t>> frame_rows;
  merge_dataframe_cases(frame, &frame_rows);
  if (rows_table && rows_table->rows.size() != frame.event_count()) rows_table.reset();
  // The rows' missing texts are marked beside the reading of the columns
  // (round NZ); without a thread to be had, where they are waited for.
  std::future<void> marked;
  if (rows_table) {
    const auto mark = [&rows_table] { mark_xes_text_column_nans(*rows_table); };
    try {
      marked = std::async(rows_table->rows.size() < 50'000 ? std::launch::deferred : std::launch::async, mark);
    } catch (const std::system_error&) {
      marked = std::async(std::launch::deferred, mark);
    }
  }
  // The frame's event columns and dtypes, for consumers that read the log as
  // convert_to_event_log gives it (root cause).
  frame.dataframe_columns = std::make_shared<DataFrameColumns>(xes_dataframe_columns(frame));
  throw_if_cancelled(cancelled, kSourceBuildCancelled);
  original->log = std::move(frame);
  if (rows_table) {
    for (auto& rows : frame_rows)
      original->representatives.emplace_back(rows.begin(), rows.end());
  } else {
    std::size_t ordinal = 0;
    for (const auto& trace : original->log->traces) {
      std::vector<std::optional<std::size_t>> rows;
      for (std::size_t event = 0; event < trace.events.size(); ++event) rows.push_back(ordinal++);
      original->representatives.push_back(std::move(rows));
    }
  }
  try {
    if (rows_table) {
      marked.get();
      original->table = std::move(*rows_table);
    } else {
      if (!rows_error.empty()) throw std::invalid_argument(rows_error);
      auto options = original->options;
      options.include_case_attributes = true;
      options.cancelled = cancelled;
      original->table = event_log_to_table(*original->log, options);
    }
    retain_native_rows(*original, cancelled);
  } catch (const OperationCancelled&) {
    throw;
  } catch (const std::exception& error) {
    original->table.reset();
    original->table_error = error.what();
  }
  auto state = std::make_shared<State>();
  state->original = original;
  state->selected = selected;
  state->view_original();
  state->flat_error = original->table_error;
  state->table_origin = original->table_origin;
  if (original->table) {
    state->ordinals.resize(original->table->rows.size());
    std::iota(state->ordinals.begin(), state->ordinals.end(), std::size_t{0});
  }
  throw_if_cancelled(cancelled, kSourceBuildCancelled);
  state->prepare_flat(cancelled);
  return ActiveEventSource(std::move(state));
}

const ActiveSourceFile& ActiveEventSource::file() const noexcept { return state_->original->file; }
const ActiveSourceSelectors& ActiveEventSource::selectors() const noexcept { return state_->original->selectors; }
EventDataKind ActiveEventSource::selected_kind() const noexcept { return state_->selected; }
const LogConversionOptions& ActiveEventSource::preparation_options() const noexcept { return state_->original->options; }
const std::string& ActiveEventSource::original_table_origin() const noexcept { return state_->original->table_origin; }
const std::string& ActiveEventSource::checked_table_origin() const noexcept { return state_->table_origin; }
const EventTable* ActiveEventSource::original_table_if_available() const noexcept { return state_->original->table ? &*state_->original->table : nullptr; }
const EventLog* ActiveEventSource::original_log_if_available() const noexcept { return state_->original->log ? &*state_->original->log : nullptr; }
const EventTable* ActiveEventSource::checked_table_if_available() const noexcept {
  try {
    return state_->table_view();
  } catch (...) {
    return nullptr;
  }
}
const EventLog* ActiveEventSource::checked_log_if_available() const noexcept { return state_->log ? &*state_->log : nullptr; }
const EventStream* ActiveEventSource::checked_stream_if_available() const noexcept { return state_->stream_if_available(); }
const LazyEventTable* ActiveEventSource::checked_lazy_if_available() const noexcept {
  const auto& lazy = state_->lazy_table();
  return lazy ? &*lazy : nullptr;
}
const std::string& ActiveEventSource::checked_log_preparation_error() const noexcept { return state_->log_error; }
const std::string& ActiveEventSource::checked_flat_projection_error() const noexcept { return state_->flat_error; }
const std::vector<std::size_t>& ActiveEventSource::source_row_ordinals() const noexcept { return state_->ordinals; }
const ActiveEventSource::RepresentativeRows& ActiveEventSource::representative_row_ordinals() const { return state_->case_rows(); }
const std::vector<ActiveSourceCellChange>& ActiveEventSource::projection_changes() const noexcept { return state_->changes; }

const EventTable& ActiveEventSource::original_table() const {
  if (!state_->original->table) throw std::invalid_argument(state_->original->table_error);
  return *state_->original->table;
}
const EventLog& ActiveEventSource::original_log() const {
  if (!state_->original->log) throw std::invalid_argument(state_->original->log_error);
  return *state_->original->log;
}
const EventTable& ActiveEventSource::checked_table() const {
  const auto* table = state_->table_view();
  if (!table) throw std::invalid_argument(state_->flat_error);
  return *table;
}
const std::vector<std::string>& ActiveEventSource::checked_table_columns() const {
  if (state_->table) return state_->table->columns;
  if (state_->selection_header) return state_->selection_header->columns;
  throw std::invalid_argument(state_->flat_error);
}
std::size_t ActiveEventSource::checked_table_row_count() const {
  if (state_->table) return state_->table->rows.size();
  if (state_->selection_header) return state_->ordinals.size();
  throw std::invalid_argument(state_->flat_error);
}
const EventLog& ActiveEventSource::checked_log() const {
  if (!state_->log) throw std::invalid_argument(state_->log_error);
  return *state_->log;
}
EventTable ActiveEventSource::checked_table_head(std::size_t rows) const {
  const auto& state = *state_;
  const EventTable* whole = state.table ? state.table.get() : nullptr;
  if (!whole && !state.selection_header) throw std::invalid_argument(state.flat_error);
  // The header (a selection's has no rows), then the first rows: a
  // selection's straight from the original's.
  const EventTable& header = whole ? *whole : *state.selection_header;
  EventTable head;
  head.columns = header.columns;
  head.attributes = header.attributes;
  head.metadata = header.metadata;
  head.dtypes = header.dtypes;
  head.categorical_dtypes = header.categorical_dtypes;
  const std::size_t total = whole ? whole->rows.size() : state.ordinals.size();
  const std::size_t shown = std::min(rows, total);
  head.rows.reserve(shown);
  std::size_t cell = 0;
  for (std::size_t row = 0; row < shown; ++row)
    head.rows.push_back(whole ? whole->rows[row]
                              : projected_row(*state.original->table, state.ordinals[row], header.columns.size(), row,
                                              *state.changed_cells, cell));
  if (!whole) {
    head.index = state.selection_index(shown);
  } else if (header.index) {
    head.index = EventTableIndex{header.index->kind, header.index->dtype, header.index->names, {}};
    const auto labels = std::min(shown, header.index->labels.size());
    head.index->labels.assign(header.index->labels.begin(),
                              header.index->labels.begin() + static_cast<std::ptrdiff_t>(labels));
  }
  return head;
}

std::optional<EventStream> ActiveEventSource::checked_stream_head(std::size_t rows) const {
  const auto& state = *state_;
  if (!state.stream_available || (!state.table && !state.selection_header)) return std::nullopt;
  // Each stream record is its table row's (selected_stream reads no other
  // row), so the head's stream is the stream's head.
  try {
    return selected_stream(checked_table_head(rows), state.original->selectors, state.original->options);
  } catch (...) {
    return std::nullopt;
  }
}

const EventStream& ActiveEventSource::checked_stream() const {
  const auto* stream = state_->stream_if_available();
  if (!stream) throw std::invalid_argument(state_->flat_error);
  return *stream;
}
const LazyEventTable& ActiveEventSource::checked_lazy() const {
  const auto& lazy = state_->lazy_table();
  if (!lazy) throw std::invalid_argument(state_->flat_error);
  return *lazy;
}
EventDataView ActiveEventSource::view(EventDataKind kind) const {
  switch (kind) {
    case EventDataKind::kEventLog: return EventDataView(checked_log());
    case EventDataKind::kEventStream: return EventDataView(checked_stream());
    case EventDataKind::kEventTable: return EventDataView(checked_table());
    case EventDataKind::kLazyEventTable: return EventDataView(checked_lazy());
  }
  throw std::invalid_argument("active source: invalid input shape");
}
EventDataView ActiveEventSource::selected_view() const { return view(state_->selected); }
EventTable ActiveEventSource::mutable_table_copy() const { return checked_table(); }

ActiveEventSource ActiveEventSource::with_filters(const LogFilterOptions& options) const {
  return with_filters([&](EventLog&& log) { return filter_event_log(std::move(log), options); }, filter_keys(options));
}

ActiveEventSource ActiveEventSource::with_filters(
    const NativeFilterPipeline& pipeline,
    const std::vector<std::string>& referenced_attribute_keys,
    const std::function<bool(const Trace&)>& keeps_case,
    const std::function<void(const EventLog&, std::vector<char>&)>& narrow_cases,
    const std::function<bool(std::size_t)>& as_they_stand, const StepSelection& steps) const {
  if (!pipeline) throw std::invalid_argument("active source: native filter pipeline is empty");
  const auto& checked = checked_log();
  // An unfiltered source's log is the original's, whose keys the cached set
  // already holds.
  const bool original_log = state_->original->log && state_->log.get() == &*state_->original->log;
  // The log tagged with each event's ordinal, copied a part of the cases per
  // thread (round LR: copying, tagging and dropping the copy took 2.5 s of a
  // filtered re-mine of Road Traffic Fines on one core).
  std::vector<std::size_t> first_ordinal(checked.traces.size() + 1, 0);
  for (std::size_t trace = 0; trace < checked.traces.size(); ++trace)
    first_ordinal[trace + 1] = first_ordinal[trace] + checked.traces[trace].events.size();
#if defined(__GLIBCXX__) && defined(__x86_64__)
  static_assert(sizeof(EventLog) == 288, "copy the new EventLog field into the tagged log below");
#endif
  // Round MH: cases are parts by their events (BPIC 2017's 15,930 cases of
  // 1.2 million events were copied, let go and mapped on one thread, under
  // the 16,384 items a thread asks for).
  const std::size_t traces_per_thread = std::max<std::size_t>(
      1, 16384 * std::max<std::size_t>(1, checked.traces.size()) / std::max<std::size_t>(1, first_ordinal.back()));
  // Round LM-C35: the cases the pipeline's whole-case test drops at once are
  // left out of the copy (its answer is the same without them).
  std::vector<std::size_t> copied;
  if (keeps_case || narrow_cases) {
    std::vector<char> kept(checked.traces.size(), 1);
    if (keeps_case)
      in_parallel_parts(checked.traces.size(), [&](std::size_t begin, std::size_t end) {
        for (std::size_t trace = begin; trace < end; ++trace) kept[trace] = keeps_case(checked.traces[trace]) ? 1 : 0;
      }, traces_per_thread);
    if (narrow_cases) narrow_cases(checked, kept);
    for (std::size_t trace = 0; trace < kept.size(); ++trace)
      if (kept[trace]) copied.push_back(trace);
  } else {
    copied.resize(checked.traces.size());
    for (std::size_t trace = 0; trace < copied.size(); ++trace) copied[trace] = trace;
  }
  // Round PH: of a filter that leaves steps out, the number of events each
  // case keeps; a case left without any goes.
  const auto& keeps_event = steps.keeps_event;
  std::vector<std::size_t> left;
  if (keeps_event) {
    left.resize(copied.size());
    in_parallel_parts(copied.size(), [&](std::size_t begin, std::size_t end) {
      for (std::size_t part = begin; part < end; ++part) {
        const auto& trace = checked.traces[copied[part]];
        left[part] = static_cast<std::size_t>(std::count_if(trace.events.begin(), trace.events.end(),
                                                            [&](const Event& event) { return keeps_event(trace, event); }));
      }
    }, traces_per_thread);
    std::size_t next = 0, shared = 0, own = 0;
    for (std::size_t part = 0; part < copied.size(); ++part) {
      if (left[part] == 0) continue;
      (left[part] == checked.traces[copied[part]].events.size() ? shared : own) += left[part];
      copied[next] = copied[part];
      left[next++] = left[part];
    }
    copied.resize(next);
    left.resize(next);
    if (steps.before_copy) steps.before_copy(shared, own);
  }
  bool unchanged = static_cast<bool>(keeps_event);
  if (as_they_stand && !unchanged) {
    std::size_t events = 0;
    for (const auto trace : copied) events += checked.traces[trace].events.size();
    unchanged = as_they_stand(events);
  }
  const auto marker = unchanged ? std::string()
      : marker_key(*state_->original, original_log ? nullptr : &checked, referenced_attribute_keys, true);
  std::vector<std::optional<std::size_t>> rows(unchanged ? 0 : first_ordinal.back());
  EventLog tagged;
  tagged.attributes = checked.attributes;
  tagged.metadata = checked.metadata;
  tagged.dataframe_columns = checked.dataframe_columns;
  tagged.traces.resize(copied.size());
  const auto& case_rows = unchanged && original_log ? state_->original->representatives : state_->case_rows();
  in_parallel_parts(copied.size(), [&](std::size_t begin, std::size_t end) {
    for (std::size_t part = begin; part < end; ++part) {
      const auto trace = copied[part];
      if (unchanged) {
        // Round PH: the cases kept as they stand hold their events with the
        // log they come from.
        const auto& whole = checked.traces[trace];
        copy_trace_context(whole, tagged.traces[part]);
        auto& events = tagged.traces[part].events;
        if (!keeps_event || left[part] == whole.events.size()) {
          events.share(whole.events);
          continue;
        }
        events.reserve(left[part]);
        for (const auto& event : whole.events)
          if (keeps_event(whole, event)) events.push_back(event);
        continue;
      }
      tagged.traces[part] = checked.traces[trace];
      auto& events = tagged.traces[part].events;
      for (std::size_t event = 0; event < events.size(); ++event) {
        const auto ordinal = first_ordinal[trace] + event;
        // Exactly one more slot (a push_back would double the list, and
        // the filter now keeps these lists: round LS).
        auto& attributes = events[event].attributes;
        attributes.reserve(attributes.size() + 1);
        attributes.push_back(ordinal_attribute(marker, ordinal));
        rows[ordinal] = trace < case_rows.size() && event < case_rows[trace].size()
                            ? case_rows[trace][event] : std::nullopt;
      }
    }
  }, traces_per_thread);
  auto filtered = unchanged ? std::move(tagged) : pipeline(std::move(tagged));
  // What the pipeline left of the tagged copy is done with: let it go before
  // the filtered table is built beside the filtered log (round LR: 1.5 GB of
  // Road Traffic Fines' filtered re-mine peak).
  in_parallel_parts(tagged.traces.size(), [&](std::size_t begin, std::size_t end) {
    for (std::size_t trace = begin; trace < end; ++trace) tagged.traces[trace] = Trace{};
  }, traces_per_thread);
  tagged = EventLog{};
  auto output = std::make_shared<State>();
  output->original = state_->original;
  output->selected = state_->selected;
  output->table_origin = "source_rows_with_native_filtered_field_overlays";
  if (unchanged && original_log && state_->stream_available) {
    if (auto ordinals = rows_of_cases(*output->original, copied, keeps_event)) {
      output->log = std::make_shared<const EventLog>(std::move(filtered));
      output->kept_cases = std::move(copied);
      output->keeps_event = keeps_event;
      output->ordinals = std::move(*ordinals);
      output->changed_cells = std::make_shared<const std::vector<ChangedCell>>();
      try {
        const auto& table = *output->original->table;
        check_csv_rows(*output->original, *output->log);
        auto header = without_rows(table);
        // In the table's order, so all its rows are there in turn when none is left out.
        project_index(*output->original, output->ordinals.size() == table.rows.size(), header);
        output->selection_header = std::move(header);
        output->prepare_selection();
      } catch (const std::exception& error) {
        output->selection_header.reset();
        output->stream_available = false;
        output->ordinals.clear();
        output->flat_error = error.what();
      }
      return ActiveEventSource(std::move(output));
    }
  }
  RepresentativeRows filtered_rows(filtered.traces.size());
  in_parallel_parts(filtered.traces.size(), [&](std::size_t begin, std::size_t end) {
    for (std::size_t trace = begin; trace < end; ++trace) {
      auto& representatives = filtered_rows[trace];
      if (unchanged) {
        if (copied[trace] < case_rows.size())
          representatives = rows_kept(checked.traces[copied[trace]], case_rows[copied[trace]], keeps_event);
        representatives.resize(filtered.traces[trace].events.size());
        continue;
      }
      representatives.reserve(filtered.traces[trace].events.size());
      for (auto& event : filtered.traces[trace].events) {
        const auto ordinal = remove_marker(event, marker, rows.size());
        representatives.push_back(ordinal ? rows[*ordinal] : std::nullopt);
      }
    }
  }, traces_per_thread);
  output->representatives = std::make_shared<const RepresentativeRows>(std::move(filtered_rows));
  output->log = std::make_shared<const EventLog>(std::move(filtered));
  try {
    // A selection of this source's rows passes its flat check when this
    // source's table did.
    std::vector<ChangedCell> changed;
    auto table = project_table(*output->original, *output->log, *output->representatives,
                               output->ordinals, output->changes,
                               state_->stream_available ? &changed : nullptr);
    if (state_->stream_available) {
      output->changed_cells = std::make_shared<const std::vector<ChangedCell>>(std::move(changed));
      output->selection_header = std::move(table);
      output->prepare_selection();
    } else {
      output->table = std::make_shared<const EventTable>(std::move(table));
      output->prepare_flat();
    }
  } catch (const std::exception& error) {
    output->selection_header.reset();
    output->table.reset();
    output->stream.reset();
    output->stream_available = false;
    output->lazy.reset();
    output->ordinals.clear();
    output->changes.clear();
    output->flat_error = error.what();
  }
  return ActiveEventSource(std::move(output));
}

}  // namespace minera
