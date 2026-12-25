#include "minera/transition_system.hpp"
#include "minera/activity_alias.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <initializer_list>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <string>
#include <stdexcept>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "distinct_sequences.hpp"
#include "log_reads.hpp"
#include "polars_missing_column.hpp"
#include "python_object_set.hpp"
#include "python_str_set.hpp"
#include "python_scalar.hpp"
#include "pandas_diagnostics_frame.hpp"
#include "frame_typed_activities.hpp"
#include "xes_frame_columns.hpp"
#include "frame_key_column.hpp"

namespace minera {
namespace {

using Payload = TransitionPayload;

struct TraceSequence {
  std::size_t occurrence_trace_index = 0;
  TransitionPayload activities;
  std::vector<std::size_t> event_indices;
  // A typed column's own str() of each cell when `activities` holds the
  // name of its value's first label (empty otherwise).
  TransitionPayload shown;
  // Round HO: repr() and hash() of each event's object (empty, or nullopt
  // for an object outside the model).
  std::vector<std::optional<std::string>> reprs;
  std::vector<std::optional<std::uint64_t>> hashes;
};

// repr() and hash() of a Python str under PYTHONHASHSEED=0; nullopt for text
// holding a code point Python's repr may escape beyond ASCII's controls.
std::optional<std::string> python_text_repr(std::string_view text) {
  for (std::size_t i = 0; i < text.size(); ++i) {
    const auto byte = static_cast<unsigned char>(text[i]);
    if (byte < 0x80) continue;
    // U+0080..U+00A0 and U+00AD (C2 80..A0, C2 AD), and the general
    // punctuation/format blocks (E2 80 80..E2 81 AF), U+3000, U+FEFF and
    // anything past the BMP.
    if (byte == 0xc2 && i + 1 < text.size()) {
      const auto next = static_cast<unsigned char>(text[i + 1]);
      if (next <= 0xa0 || next == 0xad) return std::nullopt;
    }
    if (byte == 0xe2 && i + 1 < text.size() && (static_cast<unsigned char>(text[i + 1]) == 0x80 ||
                                                static_cast<unsigned char>(text[i + 1]) == 0x81))
      return std::nullopt;
    if (byte == 0xe3 && i + 2 < text.size() && static_cast<unsigned char>(text[i + 1]) == 0x80 &&
        static_cast<unsigned char>(text[i + 2]) == 0x80)
      return std::nullopt;
    if (byte == 0xef && i + 2 < text.size() && static_cast<unsigned char>(text[i + 1]) == 0xbb &&
        static_cast<unsigned char>(text[i + 2]) == 0xbf)
      return std::nullopt;
    if (byte >= 0xf0) return std::nullopt;
  }
  return detail::frame_python_str_repr(text);
}

// The objects of plain text activities (an upload's str labels): nothing for
// a sequence holding a missing or a typed label. With `missing_nan` a missing
// label is a text column's shared NaN (a pandas frame's object column): repr
// nan, its hash an address.
void plain_text_objects(TraceSequence& sequence, bool missing_nan = false) {
  sequence.reprs.clear();
  sequence.hashes.clear();
  for (const auto& activity : sequence.activities) {
    if (!activity && missing_nan) {
      sequence.reprs.push_back(std::string("nan"));
      sequence.hashes.push_back(std::nullopt);
      continue;
    }
    if (!activity || (!activity->empty() && (activity->front() == '\x1e' || activity->front() == '\x1d' ||
                                             activity->front() == '\x1c' || activity->back() == '\x1f'))) {
      sequence.reprs.assign(sequence.activities.size(), std::nullopt);
      sequence.hashes.assign(sequence.activities.size(), std::nullopt);
      return;
    }
    sequence.reprs.push_back(python_text_repr(*activity));
    sequence.hashes.push_back(detail::python_str_hash_seed0(*activity));
  }
}

// CPython 3.11's set table as elements are added (each new to the set): the
// slot that holds each, whose order is the set's iteration order (open
// addressing with 9 linear probes, perturbation, growth past 3/5 full).
class PythonSetSlots {
 public:
  void add(std::size_t id, std::uint64_t hash) {
    if (slot_of_.size() <= id) slot_of_.resize(id + 1, kNone);
    place(table_, id, hash);
    if (++fill_ * 5 < (table_.size() - 1) * 3) return;
    std::size_t size = 8;
    while (size <= fill_ * 4) size <<= 1;
    std::vector<Slot> grown(size);
    for (const auto& old : table_)
      if (old.used) place(grown, old.id, old.hash);
    table_ = std::move(grown);
  }
  [[nodiscard]] std::size_t position(std::size_t id) const {
    return id < slot_of_.size() ? slot_of_[id] : kNone;
  }

 private:
  struct Slot {
    std::size_t id = 0;
    std::uint64_t hash = 0;
    bool used = false;
  };
  static constexpr std::size_t kNone = std::numeric_limits<std::size_t>::max();
  void place(std::vector<Slot>& slots, std::size_t id, std::uint64_t hash) {
    const std::size_t mask = slots.size() - 1;
    std::uint64_t perturb = hash;
    std::size_t i = static_cast<std::size_t>(hash) & mask;
    while (true) {
      const std::size_t probes = i + 9 <= mask ? 9 : 0;
      for (std::size_t j = i; j <= i + probes; ++j)
        if (!slots[j].used) {
          slots[j] = {id, hash, true};
          slot_of_[id] = j;
          return;
        }
      perturb >>= 5;
      i = (i * 5 + 1 + static_cast<std::size_t>(perturb)) & mask;
    }
  }
  std::vector<Slot> table_ = std::vector<Slot>(8);
  std::vector<std::size_t> slot_of_;
  std::size_t fill_ = 0;
};

Payload make_payload(const TransitionPayload& activities,
                     std::size_t begin, std::size_t end,
                     TransitionView view) {
  Payload payload(activities.begin() + static_cast<std::ptrdiff_t>(begin),
                  activities.begin() + static_cast<std::ptrdiff_t>(end));
  if (view == TransitionView::kSequence) return payload;
  std::sort(payload.begin(), payload.end());
  if (view == TransitionView::kSet) {
    payload.erase(std::unique(payload.begin(), payload.end()), payload.end());
  }
  return payload;
}

struct StateKey {
  Payload payload;
  Payload representation_order;

  friend bool operator<(const StateKey& left, const StateKey& right) {
    if (left.payload != right.payload) return left.payload < right.payload;
    return left.representation_order < right.representation_order;
  }
};

// pm4py looks a step's transition up among its source state's outgoing
// transitions by label and target value (round HO, observed black-box): two
// states of one value (written apart) keep transitions of their own.
struct EdgeKey {
  std::size_t source = 0;
  Payload target;
  TransitionActivity label;

  friend bool operator<(const EdgeKey& left, const EdgeKey& right) {
    if (left.source < right.source) return true;
    if (right.source < left.source) return false;
    if (left.target < right.target) return true;
    if (right.target < left.target) return false;
    return left.label < right.label;
  }
};

const std::string* first_class_value(
    const std::string& value, FirstClassAttributeState state) {
  if (state == FirstClassAttributeState::kNull) return nullptr;
  if (state != FirstClassAttributeState::kMissing || !value.empty())
    return &value;
  return nullptr;
}

bool matches_source(std::string_view source_key, std::string_view selector) {
  return !source_key.empty() && source_key == selector;
}

const std::string* selected_event_value(const Event& event,
                                        std::string_view key,
                                        std::string_view role) {
  if (role == "activity" &&
      (key.empty() || activity_alias_key(key) || key == "concept:name" ||
       matches_source(event.activity_source_key, key))) {
    if (const auto* value =
            first_class_value(event.activity, event.activity_state))
      return value;
    if (event.activity_state != FirstClassAttributeState::kNull &&
        event.activity_attribute && !event.activity_attribute->is_null &&
        (key.empty() || key == event.activity_attribute->key ||
         matches_source(event.activity_source_key, key)))
      return &event.activity_attribute->value;
  }
  if (role == "resource" &&
      (key == "resource" || key == "org:resource" ||
       matches_source(event.resource_source_key, key))) {
    if (const auto* value =
            first_class_value(event.resource, event.resource_state))
      return value;
    if (event.resource_state != FirstClassAttributeState::kNull &&
        event.resource_attribute && !event.resource_attribute->is_null)
      return &event.resource_attribute->value;
  }
  if (role == "lifecycle" &&
      (key == "lifecycle" || key == "lifecycle:transition" ||
       matches_source(event.lifecycle_source_key, key))) {
    if (const auto* value =
            first_class_value(event.lifecycle, event.lifecycle_state))
      return value;
    if (event.lifecycle_state != FirstClassAttributeState::kNull &&
        event.lifecycle_attribute && !event.lifecycle_attribute->is_null)
      return &event.lifecycle_attribute->value;
  }
  return event.attribute(key);
}

// The value an event holds under the activity key, in place; null when missing.
const std::string* selected_activity_text(const Event& event, std::string_view key) {
  const auto role_is_null = [&](FirstClassAttributeState state,
                                std::string_view source,
                                std::initializer_list<std::string_view> aliases) {
    return state == FirstClassAttributeState::kNull &&
           (matches_source(source, key) ||
            (std::find(aliases.begin(), aliases.end(), key) != aliases.end() &&
             (key != "activity" || activity_alias_key(key))));
  };
  if (role_is_null(event.activity_state, event.activity_source_key,
                   {"activity", "concept:name"}) ||
      role_is_null(event.resource_state, event.resource_source_key,
                   {"resource", "org:resource"}) ||
      role_is_null(event.lifecycle_state, event.lifecycle_source_key,
                   {"lifecycle", "lifecycle:transition"}))
    return nullptr;
  if (const auto* value = selected_event_value(event, key, "activity"))
    return value;
  if (const auto* value = selected_event_value(event, key, "resource"))
    return value;
  if (const auto* value = selected_event_value(event, key, "lifecycle"))
    return value;
  for (const auto& attribute : event.attributes) {
    if (attribute.key != key) continue;
    return attribute.is_null ? nullptr : &attribute.value;
  }
  throw std::invalid_argument("'" + std::string(key) + "'");
}

TransitionActivity selected_activity(const Event& event, std::string_view key) {
  const auto* value = selected_activity_text(event, key);
  return value ? TransitionActivity{*value} : TransitionActivity{};
}

const EventAttribute* find_stream_field(
    const EventRecord& record, std::string_view key,
    FirstClassAttributeRole role,
    std::initializer_list<std::string_view> aliases) {
  if (!key.empty()) {
    if (const auto* exact = record.field(key)) return exact;
    for (const auto& field : record.fields) {
      if (field.first_class_role == role &&
          field.first_class_source_key == key)
        return &field;
    }
  }
  // Round KC: `activity` taken literally names no alias.
  const auto is_alias = std::any_of(
      aliases.begin(), aliases.end(),
      [&](std::string_view alias) { return alias == key; }) &&
                        (key != "activity" || activity_alias_key(key));
  if (key.empty() || is_alias) {
    for (const auto& field : record.fields) {
      if (field.first_class_role == role) return &field;
    }
  }
  if (key.empty() || is_alias) {
    for (const auto alias : aliases) {
      if (const auto* exact = record.field(alias)) return exact;
    }
  }
  return nullptr;
}

const EventAttribute* find_table_field(
    const EventTable& table, const EventTable::Row& row, std::string_view key,
    FirstClassAttributeRole role,
    std::initializer_list<std::string_view> aliases) {
  auto find_column = [&](std::string_view name) -> const EventAttribute* {
    const auto found = std::find(table.columns.begin(), table.columns.end(),
                                 name);
    if (found == table.columns.end()) return nullptr;
    const auto index = static_cast<std::size_t>(
        std::distance(table.columns.begin(), found));
    if (!row[index]) return nullptr;
    return &*row[index];
  };
  if (!key.empty()) {
    if (const auto* exact = find_column(key)) return exact;
    for (std::size_t index = 0; index < table.columns.size(); ++index) {
      if (!row[index] || row[index]->first_class_role != role) continue;
      if (row[index]->first_class_source_key == key) return &*row[index];
    }
  }
  // Round KC: `activity` taken literally names no alias.
  const auto is_alias = std::any_of(
      aliases.begin(), aliases.end(),
      [&](std::string_view alias) { return alias == key; }) &&
                        (key != "activity" || activity_alias_key(key));
  if (key.empty() || is_alias) {
    for (std::size_t index = 0; index < table.columns.size(); ++index) {
      if (!row[index]) continue;
      if (row[index]->first_class_role == role) return &*row[index];
    }
  }
  if (key.empty() || is_alias) {
    for (const auto alias : aliases) {
      if (const auto* exact = find_column(alias)) return exact;
    }
  }
  return nullptr;
}

const EventAttribute& required_flat_field(const EventAttribute* field,
                                          std::string_view kind,
                                          std::string_view key) {
  if (field == nullptr || field->is_null ||
      field->first_class_state == FirstClassAttributeState::kNull) {
    throw std::invalid_argument("transition system event is missing " +
                                std::string(kind) + " attribute '" +
                                std::string(key) + "'");
  }
  return *field;
}

std::string effective_activity_key(const TransitionSystemOptions& options) {
  const auto& key = options.activity_attribute.empty()
                        ? options.activity_key
                        : options.activity_attribute;
  if (key.empty())
    throw std::invalid_argument(
        "transition system activity selector must not be empty");
  return key;
}

std::string effective_case_id_key(const TransitionSystemOptions& options) {
  const auto& key = options.case_id_attribute.empty()
                        ? options.case_id_key
                        : options.case_id_attribute;
  if (key.empty())
    throw std::invalid_argument(
        "transition system case-id selector must not be empty");
  return key;
}

bool canonical_case_selector(std::string_view key) {
  return key.empty() || key == "case_id" || key == "case:id" ||
         key == "case:concept:name" || key == "concept:name" ||
         key == "case";
}

const std::string* selected_event_case(const Event& event,
                                       std::string_view key) {
  if (key.empty() || key == "case" || key == "case_id" ||
      key == "case:id" || key == "case:concept:name" ||
      key == "concept:name" || matches_source(event.case_id_source_key, key))
    if (const auto* value =
            first_class_value(event.case_id, event.case_id_state))
      return value;
  return event.attribute(key);
}

const std::string* selected_trace_case(const Trace& trace,
                                       std::string_view key) {
  if (key.empty() || key == "case" || key == "case_id" ||
      key == "case:id" || key == "case:concept:name" ||
      key == "concept:name" || matches_source(trace.case_id_source_key, key)) {
    if (const auto* value =
            first_class_value(trace.case_id, trace.case_id_state))
      return value;
    if (trace.case_id_state != FirstClassAttributeState::kNull &&
        trace.case_id_attribute && !trace.case_id_attribute->is_null)
      return &trace.case_id_attribute->value;
  }
  return trace.attribute(key);
}

std::string selected_case_id(const Trace& trace, const Event& event,
                             std::string_view key) {
  if (canonical_case_selector(key)) {
    if (const auto* value = selected_trace_case(trace, key)) return *value;
  } else {
    if (const auto* value = selected_event_case(event, key)) return *value;
    if (const auto* value = selected_trace_case(trace, key)) return *value;
  }
  if (key.rfind("case:", 0) == 0) {
    if (const auto* value = trace.attribute(key.substr(5))) return *value;
  } else if (const auto* value =
                 trace.attribute("case:" + std::string(key))) {
    return *value;
  }
  throw std::invalid_argument(
      "transition system trace is missing case-id attribute '" +
      std::string(key) + "'");
}

std::vector<TraceSequence> event_log_sequences(
    const EventLog& log, const TransitionSystemOptions& options) {
  const auto activity_key = effective_activity_key(options);
  const auto case_id_key = effective_case_id_key(options);
  std::vector<TraceSequence> sequences;
  sequences.reserve(log.traces.size());
  for (std::size_t trace_index = 0; trace_index < log.traces.size();
       ++trace_index) {
    const auto& trace = log.traces[trace_index];
    if (canonical_case_selector(case_id_key)) {
      TraceSequence sequence;
      sequence.occurrence_trace_index = trace_index;
      sequence.activities.reserve(trace.events.size());
      sequence.event_indices.reserve(trace.events.size());
      for (std::size_t event_index = 0; event_index < trace.events.size();
           ++event_index) {
        sequence.activities.push_back(
            selected_activity(trace.events[event_index], activity_key));
        sequence.event_indices.push_back(event_index);
      }
      sequences.push_back(std::move(sequence));
      continue;
    }

    // A custom case selector is useful for legacy trace objects that contain
    // several logical cases. The built-in selector above intentionally keeps
    // the enclosing trace as the boundary.
    std::map<std::string, std::size_t> local_groups;
    for (std::size_t event_index = 0; event_index < trace.events.size();
         ++event_index) {
      const auto& event = trace.events[event_index];
      const auto case_id = selected_case_id(trace, event, case_id_key);
      const auto [found, inserted] = local_groups.emplace(
          case_id, sequences.size());
      if (inserted) {
        TraceSequence sequence;
        sequence.occurrence_trace_index = trace_index;
        sequences.push_back(std::move(sequence));
      }
      auto& sequence = sequences[found->second];
      sequence.activities.push_back(selected_activity(event, activity_key));
      sequence.event_indices.push_back(event_index);
    }
  }
  return sequences;
}

// A trace holding one of the log's distinct sequences.
struct TraceVisit {
  std::size_t sequence = 0;
  std::size_t trace = 0;
};
struct DistinctSequences {
  std::vector<TraceSequence> sequences;
  std::vector<TraceVisit> visits;
};

DistinctSequences distinct_event_log_sequences(const EventLog& log, std::string_view activity_key) {
  if (const auto reads = detail::log_reads(log); reads && reads->selects_plain_activities(activity_key)) {
    DistinctSequences result;
    result.sequences.reserve(reads->variants().size());
    for (const auto& way : reads->variants()) {
      auto& sequence = result.sequences.emplace_back();
      sequence.occurrence_trace_index = way.first_trace;
      for (auto at = reads->begin(way.first_trace); at < reads->end(way.first_trace); ++at) {
        sequence.event_indices.push_back(sequence.activities.size());
        sequence.activities.emplace_back(reads->names()[reads->steps()[at]]);
      }
    }
    result.visits.reserve(log.traces.size());
    for (std::size_t trace = 0; trace < log.traces.size(); ++trace)
      result.visits.push_back({reads->variant_of()[trace], trace});
    return result;
  }
  const auto distinct = detail::distinct_value_sequences(
      log, [&](const Event& event) { return selected_activity_text(event, activity_key); });
  DistinctSequences result;
  result.sequences.reserve(distinct.sequences.size());
  for (const auto& [first_trace, values] : distinct.sequences) {
    auto& sequence = result.sequences.emplace_back();
    sequence.occurrence_trace_index = first_trace;
    sequence.activities.reserve(values.size());
    sequence.event_indices.reserve(values.size());
    for (const auto* value : values) {
      sequence.event_indices.push_back(sequence.activities.size());
      sequence.activities.push_back(value ? TransitionActivity{*value} : TransitionActivity{});
    }
  }
  result.visits.reserve(log.traces.size());
  for (std::size_t trace = 0; trace < distinct.of_trace.size(); ++trace)
    result.visits.push_back({distinct.of_trace[trace], trace});
  return result;
}

template <typename RowReader>
std::vector<TraceSequence> flat_sequences(std::string_view activity_key,
                                           std::string_view case_id_key,
                                           RowReader&& read_rows) {
  if (activity_key.empty() || case_id_key.empty())
    throw std::invalid_argument(
        "transition system selectors must not be empty");
  std::vector<TraceSequence> sequences;
  std::map<std::string, std::size_t> groups;
  std::size_t row_index = 0;
  read_rows([&](const EventAttribute* activity,
                const EventAttribute* case_id) {
    const auto& selected_activity_field =
        required_flat_field(activity, "activity", activity_key);
    const auto& selected_case_field =
        required_flat_field(case_id, "case-id", case_id_key);
    const auto [found, inserted] = groups.emplace(selected_case_field.value,
                                                   sequences.size());
    if (inserted) {
      TraceSequence sequence;
      sequence.occurrence_trace_index = sequences.size();
      sequences.push_back(std::move(sequence));
    }
    auto& sequence = sequences[found->second];
    sequence.activities.push_back(selected_activity_field.value);
    sequence.event_indices.push_back(row_index++);
  });
  return sequences;
}

std::vector<TraceSequence> stream_sequences(
    const EventStream& stream, const TransitionSystemOptions& options) {
  const auto activity_key = effective_activity_key(options);
  const auto case_id_key = effective_case_id_key(options);
  return flat_sequences(activity_key, case_id_key,
                        [&](const auto& consume) {
                          for (const auto& record : stream.events) {
                            consume(find_stream_field(
                                        record, activity_key,
                                        FirstClassAttributeRole::kActivity,
                                        {"activity", "concept:name"}),
                                    find_stream_field(
                                        record, case_id_key,
                                        FirstClassAttributeRole::kCaseId,
                                        {"case_id", "case:id",
                                         "case:concept:name"}));
                          }
                        });
}

std::vector<TraceSequence> table_sequences(
    const EventTable& table, const TransitionSystemOptions& options) {
  table.validate();
  const auto activity_key = effective_activity_key(options);
  const auto case_id_key = effective_case_id_key(options);
  return flat_sequences(activity_key, case_id_key,
                        [&](const auto& consume) {
                          for (const auto& row : table.rows) {
                            consume(find_table_field(
                                        table, row, activity_key,
                                        FirstClassAttributeRole::kActivity,
                                        {"activity", "concept:name"}),
                                    find_table_field(
                                        table, row, case_id_key,
                                        FirstClassAttributeRole::kCaseId,
                                        {"case_id", "case:id",
                                         "case:concept:name"}));
                          }
                        });
}

std::pair<std::size_t, std::size_t> window_bounds(
    std::size_t index, std::size_t size, const TransitionSystemOptions& options) {
  if (options.window >= 0) {
    const auto width = static_cast<std::uint64_t>(options.window);
    if (options.direction == TransitionDirection::kForward)
      return {index, index + static_cast<std::size_t>(std::min<std::uint64_t>(width, size - index))};
    return {width > index ? 0 : index - static_cast<std::size_t>(width), index};
  }
  const auto magnitude = static_cast<std::uint64_t>(-(options.window + 1)) + 1;
  if (options.direction == TransitionDirection::kBackward) return {index, index};
  // Python slice endpoints below zero are relative to the trace end.
  const auto end = magnitude > index
      ? (magnitude - index > size ? 0 : size - static_cast<std::size_t>(magnitude - index))
      : index - static_cast<std::size_t>(magnitude);
  return {index, std::max(index, end)};
}

std::pair<StateKey, TransitionSystemState> window_state(
    const TransitionPayload& activities, std::size_t index,
    const TransitionSystemOptions& options) {
  const auto [begin, end] = window_bounds(index, activities.size(), options);
  TransitionSystemState state;
  state.payload = make_payload(activities, begin, end, options.view);
  if (options.view == TransitionView::kSequence) {
    state.name_order = state.payload;
  } else if (options.view == TransitionView::kSet) {
    state.name_order = state.payload;
  } else {
    for (auto position = begin; position < end; ++position) {
      if (std::find(state.name_order.begin(), state.name_order.end(), activities[position]) == state.name_order.end())
        state.name_order.push_back(activities[position]);
    }
  }
  auto representation_order = state.name_order;
  if (options.view == TransitionView::kMultiset) {
    std::map<TransitionActivity, std::size_t> counts;
    for (const auto& value : state.payload) ++counts[value];
    std::stable_sort(representation_order.begin(), representation_order.end(),
                     [&](const auto& left, const auto& right) { return counts.at(left) > counts.at(right); });
  }
  return {StateKey{state.payload, std::move(representation_order)}, std::move(state)};
}

template <typename Builder>
TransitionSystem build_transition_system(
    const std::vector<TraceSequence>& sequences,
    const TransitionSystemOptions& options, Builder&& occurrence_builder,
    bool distinct_missing_labels = false, bool typed_labels = false,
    const std::vector<TraceVisit>* visits = nullptr) {
  // With `visits` the sequences are a log's distinct ones, and each visit is
  // a trace holding one of them, in log order.
  if (options.direction != TransitionDirection::kForward &&
      options.direction != TransitionDirection::kBackward) {
    throw std::invalid_argument("transition-system direction is invalid");
  }
  if (options.view != TransitionView::kSequence &&
      options.view != TransitionView::kSet &&
      options.view != TransitionView::kMultiset) {
    throw std::invalid_argument("transition-system view is invalid");
  }
  // Root membership follows the state's own representation (two equal
  // multisets written in a different order are both kept when they are
  // created in the same step), while a lookup matches any root state by
  // value. pm4py's set of states hashes a state by str() of its name and a
  // lookup keeps the last equal state the set iterates (round HO, observed
  // black-box); without the objects' repr (printed_model below) the first
  // one registered.
  std::map<StateKey, std::size_t> roots;
  std::map<Payload, std::size_t> roots_by_value;
  // Whether two root states share a value: a lookup of it then depends on
  // the set's order, which changes as the set grows.
  bool shared_values = false;
  PythonSetSlots root_slots;
  std::map<EdgeKey, std::size_t> edges;
  std::vector<TransitionSystemState> result_states;
  std::vector<StateKey> state_keys;
  std::vector<TransitionSystemTransition> result_transitions;
  // The step that created each state and transition.
  struct Origin {
    std::size_t sequence = 0;
    std::size_t index = 0;
  };
  std::vector<Origin> state_origins;
  std::vector<Origin> edge_origins;
  // str() of each window's state name, from its objects' repr (round HO):
  // a list for a sequence, a Counter (most_common order) for a multiset, a
  // set (its elements' hash order) for a set.
  const auto printed_window = [&](const TraceSequence& sequence, std::size_t index) -> std::optional<std::string> {
    const auto [begin, end] = window_bounds(index, sequence.activities.size(), options);
    if (sequence.reprs.size() != sequence.activities.size() || sequence.hashes.size() != sequence.activities.size())
      return std::nullopt;
    const auto& labels = sequence.activities;
    std::string out;
    if (options.view == TransitionView::kSequence) {
      out = "[";
      for (auto position = begin; position < end; ++position) {
        if (!sequence.reprs[position]) return std::nullopt;
        out += (position == begin ? "" : ", ") + *sequence.reprs[position];
      }
      return out + "]";
    }
    // Each class's first object in the window, in window order.
    std::vector<std::size_t> firsts;
    std::vector<std::size_t> counts;
    for (auto position = begin; position < end; ++position) {
      std::size_t k = 0;
      while (k < firsts.size() && labels[firsts[k]] != labels[position]) ++k;
      if (k == firsts.size()) {
        firsts.push_back(position);
        counts.push_back(0);
      }
      ++counts[k];
    }
    if (firsts.empty()) return options.view == TransitionView::kMultiset ? "Counter()" : "set()";
    std::vector<std::size_t> order(firsts.size());
    std::iota(order.begin(), order.end(), 0);
    if (options.view == TransitionView::kMultiset) {
      std::stable_sort(order.begin(), order.end(), [&](auto a, auto b) { return counts[a] > counts[b]; });
      out = "Counter({";
      for (std::size_t k = 0; k < order.size(); ++k) {
        const auto& repr = sequence.reprs[firsts[order[k]]];
        if (!repr) return std::nullopt;
        out += (k ? ", " : "") + *repr + ": " + std::to_string(counts[order[k]]);
      }
      return out + "})";
    }
    std::vector<std::uint64_t> hashes;
    std::vector<std::string> identities;
    for (const auto first : firsts) {
      if (!sequence.reprs[first]) return std::nullopt;
      // A NaN hashes by its address: a stand-in fixed per label keeps
      // every set of one content in one order (declared).
      const auto hash = sequence.hashes[first]
          ? sequence.hashes[first]
          : detail::python_str_hash_seed0("\x1enan:" + labels[first].value_or(std::string()));
      if (!hash) return std::nullopt;
      hashes.push_back(*hash);
      identities.push_back(std::to_string(identities.size()));
    }
    out = "{";
    const auto set_order = detail::python_hash_set_order(hashes, identities);
    for (std::size_t k = 0; k < set_order.size(); ++k) out += (k ? ", " : "") + *sequence.reprs[firsts[set_order[k]]];
    return out + "}";
  };
  // Round NA: the windows are known by numbers. A log's steps meet the same
  // few windows over and over, and a payload, a printed name and three maps
  // keyed by them for each step were 1-2 s of an open in which no other core
  // had work (463,000 events in cases of an order of their own). Windows of
  // the same objects in the same order share a WindowKey: `value` numbers the
  // payload, `key` the payload with its printed name (a root state's place).
  // Empty unless every window has a printed name.
  struct WindowKey {
    std::uint32_t value = 0;
    std::uint32_t key = 0;
  };
  std::vector<std::vector<WindowKey>> windows;
  std::vector<std::vector<std::uint32_t>> labels;  // each event's label by number
  std::vector<std::string> names;                  // the printed name of each key
  std::vector<Payload> values;                     // the payload of each value
  bool printed_model = !sequences.empty();
  {
    std::unordered_map<std::string, std::uint32_t> label_ids, object_ids;
    std::map<Payload, std::uint32_t> value_ids;
    std::map<std::pair<std::uint32_t, std::string>, std::uint32_t> key_ids;
    std::unordered_map<std::string, WindowKey> known;
    std::vector<std::uint32_t> objects;
    std::string text;
    const auto number = [](auto& ids, const std::string& name) {
      return ids.try_emplace(name, static_cast<std::uint32_t>(ids.size())).first->second;
    };
    const auto add_number = [&](std::uint64_t value) {
      text.append(reinterpret_cast<const char*>(&value), sizeof(value));
    };
    if (printed_model) windows.reserve(sequences.size());
    for (const auto& sequence : sequences) {
      const auto size = sequence.activities.size();
      if (sequence.reprs.size() != size || sequence.hashes.size() != size) printed_model = false;
      if (!printed_model) break;
      // An object is its label with its repr and hash (1 and True share one).
      objects.clear();
      auto& row_labels = labels.emplace_back();
      row_labels.reserve(size);
      for (std::size_t index = 0; index < size; ++index) {
        text.assign(1, sequence.activities[index] ? '1' : '0');
        if (sequence.activities[index]) text += *sequence.activities[index];
        row_labels.push_back(number(label_ids, text));
        text.clear();
        add_number(row_labels.back());
        add_number(sequence.hashes[index].value_or(0));
        text += sequence.hashes[index] ? '1' : '0';
        if (sequence.reprs[index]) text += '1' + *sequence.reprs[index];
        objects.push_back(number(object_ids, text));
      }
      auto& row = windows.emplace_back();
      row.reserve(size + 1);
      for (std::size_t index = 0; index <= size; ++index) {
        const auto [begin, end] = window_bounds(index, size, options);
        text.assign(reinterpret_cast<const char*>(objects.data() + begin), (end - begin) * sizeof(std::uint32_t));
        auto found = known.find(text);
        if (found == known.end()) {
          auto name = printed_window(sequence, index);
          if (!name || !detail::python_str_hash_seed0(*name)) {
            printed_model = false;
            break;
          }
          auto payload = make_payload(sequence.activities, begin, end, options.view);
          WindowKey window;
          const auto value = value_ids.try_emplace(payload, static_cast<std::uint32_t>(values.size()));
          if (value.second) values.push_back(std::move(payload));
          window.value = value.first->second;
          const auto key = key_ids.try_emplace({window.value, *name}, static_cast<std::uint32_t>(names.size()));
          if (key.second) names.push_back(std::move(*name));
          window.key = key.first->second;
          found = known.emplace(text, window).first;
        }
        row.push_back(found->second);
      }
    }
    if (!printed_model) {
      windows.clear();
      labels.clear();
    }
  }
  constexpr auto kNoState = std::numeric_limits<std::size_t>::max();
  std::vector<std::size_t> root_of_key(printed_model ? names.size() : 0, kNoState);
  std::vector<std::vector<std::size_t>> roots_with_value(printed_model ? values.size() : 0);
  std::vector<WindowKey> state_windows;  // each state's, beside state_keys
  struct EdgeNumbers {
    std::size_t source;
    std::uint32_t target, label;
    bool operator==(const EdgeNumbers&) const = default;
  };
  struct EdgeNumbersHash {
    std::size_t operator()(const EdgeNumbers& edge) const noexcept {
      auto mixed = (static_cast<std::uint64_t>(edge.source) << 32) ^ (static_cast<std::uint64_t>(edge.target) << 16) ^ edge.label;
      mixed = (mixed ^ (mixed >> 33)) * 0xff51afd7ed558ccdull;
      return static_cast<std::size_t>(mixed ^ (mixed >> 33));
    }
  };
  std::unordered_map<EdgeNumbers, std::size_t, EdgeNumbersHash> edges_by_number;
  // A step meets a root state of its window's value, or else one of its own
  // is made (round MD: most steps meet known states).
  const auto add_state = [&](StateKey key, TransitionSystemState state, Origin origin) {
    const auto identity = result_states.size();
    state.in_root = false;
    state.id = identity;
    result_states.push_back(std::move(state));
    state_keys.push_back(std::move(key));
    state_origins.push_back(origin);
    return identity;
  };
  const auto lookup_state = [&](const StateKey& key, TransitionSystemState& state, Origin origin) {
    if (const auto found = roots_by_value.find(key.payload); found != roots_by_value.end()) return found->second;
    return add_state(key, std::move(state), origin);
  };
  const auto lookup_window = [&](const WindowKey& window, const Payload& activities, Origin origin) {
    if (const auto& found = roots_with_value[window.value]; !found.empty()) {
      auto best = found.front();
      for (const auto candidate : found)
        if (root_slots.position(candidate) > root_slots.position(best)) best = candidate;
      return best;
    }
    state_windows.push_back(window);
    return add_state(StateKey{values[window.value], {names[window.key]}},
                     window_state(activities, origin.index, options).second, origin);
  };
  // A typed column's own objects of a window, in the order of `values` (the
  // window's position for a sequence, a value's first cell for a set or
  // multiset): its repr, which places a state in the root set.
  const auto shown_order = [&](const TraceSequence& sequence, std::size_t index, const Payload& values) {
    const auto [begin, end] = window_bounds(index, sequence.activities.size(), options);
    Payload out;
    if (options.view == TransitionView::kSequence) {
      for (auto position = begin; position < end; ++position) out.push_back(sequence.shown[position]);
      return out;
    }
    for (const auto& value : values) {
      auto shown = value;
      for (auto position = begin; position < end; ++position)
        if (sequence.activities[position] == value) {
          shown = sequence.shown[position];
          break;
        }
      out.push_back(std::move(shown));
    }
    return out;
  };
  // Round MN: once a sequence has been walked twice every window of it is a
  // root state, so while no two root states share a value a third walk meets
  // the states and transitions of the second, which are kept.
  struct Step {
    std::size_t source = 0, target = 0, edge = 0;
  };
  struct Walked {
    std::size_t times = 0;
    std::vector<Step> steps;
  };
  std::vector<Walked> walked(visits ? sequences.size() : 0);
  const auto visit_count = visits ? visits->size() : sequences.size();
  for (std::size_t visit = 0; visit < visit_count; ++visit) {
    const auto sequence_index = visits ? (*visits)[visit].sequence : visit;
    const auto& sequence = sequences[sequence_index];
    const auto& activities = sequence.activities;
    const bool shown = sequence.shown.size() == activities.size();
    const auto add_occurrence = [&](const Step& step, std::size_t index) {
      auto& edge = result_transitions[step.edge];
      ++edge.count;
      if (!options.include_data) return;
      auto occurrence = occurrence_builder(sequence, index);
      if (visits) occurrence.trace_index = (*visits)[visit].trace;
      result_states[step.source].outgoing_occurrences.push_back(occurrence);
      result_states[step.target].incoming_occurrences.push_back(occurrence);
      edge.occurrences.push_back(occurrence);
    };
    Walked* walk = visits ? &walked[sequence_index] : nullptr;
    if (walk && walk->times >= 2 && walk->steps.size() == activities.size() && !shared_values) {
      if (activities.empty()) continue;
      ++result_states[walk->steps.front().source].start_count;
      ++result_states[walk->steps.back().target].end_count;
      for (std::size_t index = 0; index < activities.size(); ++index) add_occurrence(walk->steps[index], index);
      continue;
    }
    if (walk) ++walk->times;
    for (std::size_t index = 0; index < activities.size(); ++index) {
      std::size_t source = 0, target = 0;
      Payload target_payload;
      // Both lookups precede registration. A new equal-valued target remains
      // a distinct endpoint object when the source takes the root-set slot.
      if (printed_model) {
        const auto& row = windows[sequence_index];
        source = lookup_window(row[index], activities, Origin{sequence_index, index});
        target = lookup_window(row[index + 1], activities, Origin{sequence_index, index + 1});
      } else {
        auto [source_key, source_state] = window_state(activities, index, options);
        auto [target_key, target_state] = window_state(activities, index + 1, options);
        if (shown) {
          source_key.representation_order = shown_order(sequence, index, source_key.representation_order);
          target_key.representation_order = shown_order(sequence, index + 1, target_key.representation_order);
        }
        source = lookup_state(source_key, source_state, Origin{sequence_index, index});
        target = lookup_state(target_key, target_state, Origin{sequence_index, index + 1});
        target_payload = std::move(target_key.payload);
      }
      const auto register_root = [&](std::size_t identity) {
        if (printed_model) {
          const auto& window = state_windows[identity];
          if (root_of_key[window.key] != kNoState) return;
          root_of_key[window.key] = identity;
          result_states[identity].in_root = true;
          auto& equal = roots_with_value[window.value];
          if (!equal.empty()) shared_values = true;
          equal.push_back(identity);
          root_slots.add(identity, *detail::python_str_hash_seed0(names[window.key]));
          return;
        }
        if (!roots.try_emplace(state_keys[identity], identity).second) return;
        result_states[identity].in_root = true;
        if (!roots_by_value.emplace(state_keys[identity].payload, identity).second) shared_values = true;
      };
      register_root(source);
      register_root(target);
      if (index == 0) ++result_states[source].start_count;
      if (index + 1 == activities.size()) ++result_states[target].end_count;
      // A missing activity of a pandas frame is NaN, which equals no label
      // (not even itself), so each step it labels is a transition of its own.
      std::size_t edge_index = result_transitions.size();
      bool inserted = true;
      // A typed column's NaN and NaT equal no label either (round GQ).
      const auto& label = activities[index];
      const bool never_equal = typed_labels ? label && !label->empty() && (label->front() == '\x1e' || label->front() == '\x1d')
                                            : distinct_missing_labels && !label;
      if (!never_equal && printed_model) {
        const auto found = edges_by_number.try_emplace(
            EdgeNumbers{source, windows[sequence_index][index + 1].value, labels[sequence_index][index]}, edge_index);
        edge_index = found.first->second;
        inserted = found.second;
      } else if (!never_equal) {
        const auto found = edges.try_emplace(EdgeKey{source, std::move(target_payload), label}, edge_index);
        edge_index = found.first->second;
        inserted = found.second;
      }
      if (inserted) {
        TransitionSystemTransition edge;
        edge.source = source;
        edge.target = target;
        edge.label = activities[index];
        result_transitions.push_back(std::move(edge));
        edge_origins.push_back(Origin{sequence_index, index});
      }
      add_occurrence({source, target, edge_index}, index);
      // A step whose label equals no label is never the same one again.
      if (walk && walk->times == 2 && !never_equal) walk->steps.push_back({source, target, edge_index});
    }
  }
  // A typed column's equal values (1 and True, 0 and False, 1 and 1.0) share
  // a node, named after the object that created it: a state shows the window
  // of its first step, a transition the activity of its first step, as
  // Python's dict and set keep the first of equal keys (round GT, observed
  // black-box).
  for (std::size_t identity = 0; identity < result_states.size(); ++identity) {
    const auto& origin = state_origins[identity];
    const auto& sequence = sequences[origin.sequence];
    if (sequence.shown.size() != sequence.activities.size()) continue;
    const auto [begin, end] = window_bounds(origin.index, sequence.activities.size(), options);
    auto& state = result_states[identity];
    if (options.view == TransitionView::kSequence) {
      for (std::size_t k = 0; k < state.payload.size() && begin + k < end; ++k)
        state.payload[k] = sequence.shown[begin + k];
      state.name_order = state.payload;
      continue;
    }
    // A class printed alike as another keeps its label's trailing \x1f, so
    // the payload stays sorted and a set's unique (round HO).
    const auto own = [&](const TransitionActivity& value) -> TransitionActivity {
      for (auto position = begin; position < end; ++position)
        if (sequence.activities[position] == value) {
          const auto& shown = sequence.shown[position];
          if (!shown || !value || shown == value) return shown;
          const auto last = value->find_last_not_of('\x1f');
          return *shown + value->substr(last == std::string::npos ? 0 : last + 1);
        }
      return value;
    };
    for (auto& value : state.payload) value = own(value);
    for (auto& value : state.name_order) value = own(value);
    std::sort(state.payload.begin(), state.payload.end());
    if (options.view == TransitionView::kSet)
      for (std::size_t k = 1; k < state.payload.size(); ++k)
        if (state.payload[k] && state.payload[k] == state.payload[k - 1]) {
          // Two classes shown alike: the later one marked apart.
          *state.payload[k] += '\x1f';
          std::sort(state.payload.begin(), state.payload.end());
          k = 0;
        }
    if (options.view == TransitionView::kSet) state.name_order = state.payload;
  }
  for (std::size_t index = 0; index < result_transitions.size(); ++index) {
    const auto& origin = edge_origins[index];
    const auto& sequence = sequences[origin.sequence];
    if (sequence.shown.size() == sequence.activities.size() && origin.index < sequence.shown.size())
      result_transitions[index].label = sequence.shown[origin.index];
  }
  std::vector<std::size_t> order(result_states.size());
  std::iota(order.begin(), order.end(), 0);
  std::stable_sort(order.begin(), order.end(), [&](auto left, auto right) {
    if (state_keys[left] < state_keys[right]) return true;
    if (state_keys[right] < state_keys[left]) return false;
    return result_states[left].in_root && !result_states[right].in_root;
  });
  std::vector<std::size_t> remap(order.size());
  std::vector<TransitionSystemState> ordered_states;
  ordered_states.reserve(order.size());
  for (const auto previous : order) {
    remap[previous] = ordered_states.size();
    result_states[previous].id = ordered_states.size();
    ordered_states.push_back(std::move(result_states[previous]));
  }
  for (auto& edge : result_transitions) {
    edge.source = remap[edge.source];
    edge.target = remap[edge.target];
  }
  std::stable_sort(result_transitions.begin(), result_transitions.end(), [](const auto& left, const auto& right) {
    if (left.source != right.source) return left.source < right.source;
    if (left.target != right.target) return left.target < right.target;
    return left.label < right.label;
  });
  for (std::size_t index = 0; index < result_transitions.size(); ++index) {
    const auto& edge = result_transitions[index];
    ordered_states[edge.source].outgoing.push_back(index);
    ordered_states[edge.target].incoming.push_back(index);
  }
  return TransitionSystem(options, std::move(ordered_states), std::move(result_transitions));
}

TransitionSystem build_event_log_system(
    const EventLog& log, const TransitionSystemOptions& options,
    const TransitionSystemEventObjects* objects = nullptr) {
  std::vector<TraceSequence> sequences;
  std::vector<TraceVisit> visits;
  const auto activity_key = effective_activity_key(options);
  if (!objects && canonical_case_selector(effective_case_id_key(options))) {
    auto distinct = distinct_event_log_sequences(log, activity_key);
    sequences = std::move(distinct.sequences);
    visits = std::move(distinct.visits);
  } else {
    sequences = event_log_sequences(log, options);
  }
  // A CSV log keyed by a column with gaps labels a NaN "\x1e" and a NaT
  // "\x1d" (round GR, the server's csv_keyed_family_log): they equal no
  // label, as on an XES frame (round GQ).
  bool typed_labels = false;
  for (const auto& sequence : sequences)
    for (const auto& activity : sequence.activities)
      if (activity && !activity->empty() && (activity->front() == '\x1e' || activity->front() == '\x1d'))
        typed_labels = true;
  // The events' own objects (round HO): one sequence per trace.
  const bool per_trace = sequences.size() == log.traces.size() &&
                         std::all_of(sequences.begin(), sequences.end(), [&](const TraceSequence& sequence) {
                           return sequence.activities.size() == log.traces[sequence.occurrence_trace_index].events.size();
                         });
  if (objects && per_trace && objects->size() == log.traces.size()) {
    for (auto& sequence : sequences) {
      const auto& row = (*objects)[sequence.occurrence_trace_index];
      if (row.size() != sequence.activities.size()) continue;
      sequence.shown.clear();
      for (const auto& object : row) {
        sequence.shown.push_back(object.shown);
        sequence.reprs.push_back(object.repr);
        sequence.hashes.push_back(object.hash);
      }
    }
  } else if (!objects && !typed_labels) {
    for (auto& sequence : sequences) plain_text_objects(sequence);
  }
  return build_transition_system(
      sequences, options, [](const TraceSequence& sequence,
                             std::size_t event_index) {
        const auto source_index = event_index < sequence.event_indices.size()
                                      ? sequence.event_indices[event_index]
                                      : event_index;
        return TransitionOccurrence{sequence.occurrence_trace_index,
                                    source_index};
      }, false, typed_labels, visits.empty() ? nullptr : &visits);
}

TransitionSystem build_flat_system(
    std::vector<TraceSequence> sequences,
    const TransitionSystemOptions& options) {
  // Plain text activities: their repr (round HO).
  for (auto& sequence : sequences) plain_text_objects(sequence);
  return build_transition_system(
      sequences, options, [](const TraceSequence& sequence,
                             std::size_t event_index) {
        const auto source_index = event_index < sequence.event_indices.size()
                                      ? sequence.event_indices[event_index]
                                      : event_index;
        return TransitionOccurrence{sequence.occurrence_trace_index,
                                    source_index};
      });
}

// repr() and hash() of a pandas frame cell (round HO): nullopt for a NaN's
// hash (its address), a datetime.datetime or another kind outside the model.
std::pair<std::optional<std::string>, std::optional<std::uint64_t>> frame_cell_object(const FrameActivityCell& value) {
  if (value.type == "str") return {python_text_repr(value.label), detail::python_str_hash_seed0(value.label)};
  if (value.type == "float") {
    if (value.nan || value.missing) return {std::string("nan"), std::nullopt};
    return {value.label, python::numeric_hash(python::real(static_cast<double>(value.number)))};
  }
  if (value.type == "int") {
    const auto literal = python::integer_literal(value.label);
    if (!literal) return {std::nullopt, std::nullopt};
    return {value.label, python::numeric_hash(*literal)};
  }
  if (value.type == "bool") return {value.label, std::uint64_t(value.label == "True" ? 1 : 0)};
  if (value.type == "NoneType") return {std::string("None"), detail::kPythonNoneHash};
  if (value.type == "NaTType") return {std::string("NaT"), std::uint64_t(1) << 63};
  if (value.type == "Timestamp") {
    // str() with the offset written +0000 for UTC; naive as it prints.
    std::optional<std::string> repr;
    const bool aware = value.label.size() > 6 && value.label.compare(value.label.size() - 6, 6, "+00:00") == 0;
    if (aware) repr = "Timestamp('" + value.label.substr(0, value.label.size() - 3) + "00', tz='UTC')";
    else if (value.label.find('+') == std::string::npos && value.label.rfind('-') <= 7) repr = "Timestamp('" + value.label + "')";
    ParsedExactTimestamp date;
    date.seconds = value.micros >= 0 ? value.micros / 1000000 : -((-value.micros + 999999) / 1000000);
    date.nanoseconds = static_cast<std::uint32_t>((value.micros - date.seconds * 1000000) * 1000);
    date.timezone_aware = aware;
    if (!repr) return {std::nullopt, std::nullopt};
    return {repr, detail::python_timestamp_hash(date)};
  }
  return {std::nullopt, std::nullopt};
}

// A date beside other values in a pandas object column is a
// datetime.datetime (read_xes), so numpy's TypeError names it so (round HW,
// as frame_case_groups' HR2 message).
std::vector<python::Group> groupby_object_dates(const std::vector<std::vector<python::Scalar>>& keys) {
  try {
    return python::groupby(keys);
  } catch (const python::TypeError& error) {
    bool date = false, other = false;
    for (const auto& key : keys)
      for (const auto& value : key) {
        if (value.kind == python::Scalar::Kind::kDate) date = true;
        else if (value.kind != python::Scalar::Kind::kFloat || !std::isnan(value.real)) other = true;
      }
    std::string message = error.what();
    if (date && other) {
      const std::string from = "'Timestamp'", to = "'datetime.datetime'";
      for (auto found = message.find(from); found != std::string::npos; found = message.find(from, found + to.size()))
        message.replace(found, from.size(), to);
    }
    throw python::TypeError(message);
  }
}


// pm4py's view-based transition system on the frame of an XES upload
// (round FY, observed black-box). It reads each case's activities with a
// groupby over the case column: on pandas groupby(case)[activity] (sorted
// cases, rows without a case id left out; KeyError for a missing case
// column, then "Column not found" for a missing activity column), on Polars
// select(case, activity).group_by(case, maintain_order=True) (cases in the
// order of their first row, the rows without a case id one case of their
// own; a missing column fails the plan). A missing activity is a label
// (NaN, or None on Polars); NaN equals no label, so on pandas every step it
// labels is a transition of its own, while a state's name compares its list
// by identity and so matches.
std::vector<TraceSequence> xes_frame_sequences(const EventTable& source, bool polars,
                                               const TransitionSystemOptions& options, bool* typed_labels) {
  const auto activity_key = effective_activity_key(options);
  const auto case_id_key = effective_case_id_key(options);
  std::optional<EventTable> storage;
  const auto& table = detail::xes_frame_present_columns(source, storage, polars);
  const auto column_of = [&](const std::string& name) -> std::optional<std::size_t> {
    const auto found = std::find(table.columns.begin(), table.columns.end(), name);
    if (found == table.columns.end()) return std::nullopt;
    return static_cast<std::size_t>(found - table.columns.begin());
  };
  const auto case_at = column_of(case_id_key);
  const auto activity_at = column_of(activity_key);
  if (polars) {
    for (const auto& key : {case_id_key, activity_key})
      if (!column_of(key))
        throw std::invalid_argument(detail::polars_df_missing_column_error(key, table.columns, {"select", "group_by"}));
    // select(case, activity) of one column twice: the group_by's
    // resolution raises DuplicateError (round GQ, observed black-box).
    if (case_id_key == activity_key) {
      std::string frame = "DF [";
      for (std::size_t i = 0; i < table.columns.size() && i < 4; ++i)
        frame += (i ? ", " : "") + detail::polars_frame_quoted(table.columns[i]);
      if (table.columns.size() > 4) frame += ", ...";
      frame += "]; PROJECT */" + std::to_string(table.columns.size()) + " COLUMNS";
      throw std::invalid_argument(
          "projections contained duplicate output name '" + case_id_key +
          "'. It's possible that multiple expressions are returning the same default column name. If this is the "
          "case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names.\n\n"
          "Resolved plan until failure:\n\n\t---> FAILED HERE RESOLVING 'group_by' <---\n" + frame +
          "\n\nThis error occurred with the following context stack:\n\t[1] 'select'\n\t[2] 'group_by'\n");
    }
  } else {
    if (!case_at) throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr(case_id_key));
    if (!activity_at)
      throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr("Column not found: " + activity_key));
  }
  const auto cell = [](const EventTable::Row& row, std::size_t at) -> const EventAttribute* {
    if (at >= row.size() || !row[at] || row[at]->is_null) return nullptr;
    return &*row[at];
  };
  std::vector<std::vector<std::size_t>> groups;
  if (polars) {
    // Round HX: the Polars copy's case cells (pl.from_pandas' nan_to_null:
    // a NaN case id is null, one case with the rows without an id; an
    // object column holds str() of each value), as the log skeleton's (HW2).
    std::vector<EventTable::Row> case_rows;
    case_rows.reserve(table.rows.size());
    for (const auto& row : table.rows)
      case_rows.push_back({*case_at < row.size() ? row[*case_at] : SharedCell{}});
    auto copied = detail::diagnostics_records({case_id_key}, case_rows);
    detail::pandas_frame_records(copied);
    detail::polars_copy_records(copied);
    std::map<std::optional<std::string>, std::size_t> index;
    // Round IN (observed black-box): a float64 column (ints beside a gap,
    // past uint64 too once a None came first) keeps each int's float, so
    // 2**64 and 2**64 + 1 are one case.
    const bool float_cases = detail::frame_key_dtype(table, *case_at) == detail::FrameKeyDtype::kFloat64;
    for (std::size_t row = 0; row < table.rows.size(); ++row) {
      auto value = python::from_attribute(copied[row][0]);
      if (float_cases && !python::is_missing(value)) {
        const auto& source = table.rows[row];
        const auto at = *case_at;
        if (at < source.size() && source[at] && !source[at]->is_null)
          value = detail::frame_key_object(python::from_attribute(*source[at]), detail::FrameKeyDtype::kFloat64);
      }
      const auto [it, added] = index.emplace(
          python::is_missing(value) ? std::nullopt : std::optional<std::string>(python::identity(value)),
          groups.size());
      if (added) groups.emplace_back();
      groups[it->second].push_back(row);
    }
  } else {
    std::vector<std::vector<python::Scalar>> keys;
    keys.reserve(table.rows.size());
    for (const auto& row : table.rows) {
      const auto* id = cell(row, *case_at);
      keys.push_back({id ? python::from_attribute(*id) : python::real(std::numeric_limits<double>::quiet_NaN())});
    }
    // Round IE: an int of a float64 case column is its float.
    const auto case_dtype = detail::frame_key_dtype(table, *case_at);
    for (auto& key : keys) key[0] = detail::frame_key_object(key[0], case_dtype);
    for (auto& group : groupby_object_dates(keys)) groups.push_back(std::move(group.rows));
  }
  // A column of other kinds than text reads each cell's Python object (round
  // GQ, observed black-box): str() names it, Python's == matches labels
  // (int 1 and float 1.0 alike, a NaN or NaT never), a state's list or set
  // matches a NaN by the object (each cell of a float64 column its own) and
  // NaT always; pandas' set and multiset views hash a dict cell, which
  // raises. Polars' copy holds a gap as None.
  const auto typed = frame_typed_activities(table, *activity_at, polars);
  if (typed) *typed_labels = true;
  std::vector<TraceSequence> sequences;
  sequences.reserve(groups.size());
  for (const auto& rows : groups) {
    TraceSequence sequence;
    sequence.occurrence_trace_index = sequences.size();
    for (const auto row : rows) {
      if (typed) {
        const auto& value = typed->cells[row];
        const auto& name = typed->names[row];
        if (!polars && value.type == "dict" && options.view != TransitionView::kSequence)
          throw std::invalid_argument("TypeError: unhashable type: 'dict'");
        if (value.type == "NoneType")
          sequence.activities.push_back(polars ? TransitionActivity{} : TransitionActivity("\x1c" + name));
        else if (value.nan && !polars)
          sequence.activities.push_back("\x1e" + name);
        else if (value.type == "NaTType" && !polars)
          sequence.activities.push_back("\x1d" + name);
        else
          sequence.activities.push_back(name);
        // pandas' cells keep their own objects, and so do the Python
        // values of Polars' lists: 0.0 and -0.0 are one label printed apart
        // (round HP, observed black-box).
        sequence.shown.push_back(!value.missing && !value.nan && value.type != "NaTType" &&
                                         value.type != "NoneType"
                                     ? TransitionActivity(value.label)
                                     : sequence.activities.back());
        // The cell's repr and hash (round HO; Polars' too since HP).
        const auto [repr, hash] = frame_cell_object(value);
        sequence.reprs.push_back(repr);
        sequence.hashes.push_back(hash);
      } else {
        const auto* activity = cell(table.rows[row], *activity_at);
        sequence.activities.push_back(activity ? TransitionActivity(activity->value) : std::nullopt);
      }
      sequence.event_indices.push_back(row);
    }
    if (!typed) plain_text_objects(sequence, /*missing_nan=*/!polars);
    sequences.push_back(std::move(sequence));
  }
  return sequences;
}

}  // namespace

TransitionSystem discover_transition_system_xes_frame(const EventDataView& data,
                                                      const TransitionSystemOptions& options) {
  if (data.kind() != EventDataKind::kEventTable && data.kind() != EventDataKind::kLazyEventTable)
    return discover_transition_system(data, options);
  const bool polars = data.kind() == EventDataKind::kLazyEventTable;
  if (polars && !data.lazy_table()->valid())
    throw std::invalid_argument("transition system lazy table is invalid");
  bool typed_labels = false;
  const auto sequences = polars ? xes_frame_sequences(data.lazy_table()->materialize(), true, options, &typed_labels)
                                : xes_frame_sequences(*data.table(), false, options, &typed_labels);
  return build_transition_system(
      sequences, options,
      [](const TraceSequence& sequence, std::size_t event_index) {
        const auto source_index = event_index < sequence.event_indices.size()
                                      ? sequence.event_indices[event_index]
                                      : event_index;
        return TransitionOccurrence{sequence.occurrence_trace_index, source_index};
      },
      /*distinct_missing_labels=*/!polars, typed_labels);
}

TransitionActivity transition_activity_shown(const TransitionActivity& activity) {
  if (!activity || activity->empty()) return activity;
  std::string_view shown(*activity);
  if (shown.front() == '\x1e' || shown.front() == '\x1c') return std::nullopt;
  if (shown.front() == '\x1d') shown.remove_prefix(1);
  const auto end = shown.find_last_not_of('\x1f');
  return std::string(end == std::string_view::npos ? shown : shown.substr(0, end + 1));
}

TransitionActivity transition_system_event_activity(
    const Event& event, std::string_view activity_key) {
  return selected_activity(event, activity_key);
}

TransitionSystem discover_transition_system(
    const EventLog& event_log, const TransitionSystemOptions& options) {
  return build_event_log_system(event_log, options);
}

TransitionSystem discover_transition_system(const EventLog& event_log, const TransitionSystemOptions& options,
                                            const TransitionSystemEventObjects& objects) {
  return build_event_log_system(event_log, options, &objects);
}

std::optional<std::string> transition_text_repr(std::string_view text) { return python_text_repr(text); }

TransitionSystem discover_transition_system(
    const EventStream& event_stream, const TransitionSystemOptions& options) {
  return build_flat_system(stream_sequences(event_stream, options), options);
}

TransitionSystem discover_transition_system(
    const EventTable& event_table, const TransitionSystemOptions& options) {
  return build_flat_system(table_sequences(event_table, options), options);
}

TransitionSystem discover_transition_system(
    const LazyEventTable& event_table, const TransitionSystemOptions& options) {
  if (!event_table.valid())
    throw std::invalid_argument("transition system lazy table is invalid");
  return build_flat_system(table_sequences(event_table.materialize(), options),
                           options);
}

TransitionSystem discover_transition_system(
    const EventDataView& data, const TransitionSystemOptions& options) {
  switch (data.kind()) {
    case EventDataKind::kEventLog:
      return discover_transition_system(*data.log(), options);
    case EventDataKind::kEventStream:
      return discover_transition_system(*data.stream(), options);
    case EventDataKind::kEventTable:
      return discover_transition_system(*data.table(), options);
    case EventDataKind::kLazyEventTable:
      return discover_transition_system(*data.lazy_table(), options);
  }
  throw std::invalid_argument("event data: invalid input kind");
}

TransitionSystem discover_transition_system(
    const EventLog& event_log, TransitionDirection direction,
    std::int64_t window, TransitionView view, bool include_data) {
  TransitionSystemOptions options;
  options.direction = direction;
  options.view = view;
  options.window = window;
  options.include_data = include_data;
  return discover_transition_system(event_log, options);
}

const std::vector<TransitionSystemSelectorDescriptor>&
TransitionSystemSelectorRegistry::all() {
  static const std::vector<TransitionSystemSelectorDescriptor> selectors = {
      {TransitionSystemVariant::kViewBased, "VIEW_BASED"}};
  return selectors;
}

bool TransitionSystemSelectorRegistry::supports(
    TransitionSystemVariant selector) noexcept {
  return selector == TransitionSystemVariant::kViewBased;
}

std::optional<TransitionSystemVariant> TransitionSystemSelectorRegistry::parse(
    std::string_view name) {
  if (name == "VIEW_BASED" || name == "view_based" ||
      name == "view-based" || name == "view")
    return TransitionSystemVariant::kViewBased;
  return std::nullopt;
}

TransitionSystem TransitionSystemSelectorRegistry::dispatch(
    const EventLog& event_log, TransitionSystemVariant selector,
    const TransitionSystemOptions& options) {
  if (!supports(selector))
    throw std::invalid_argument("transition system: unsupported selector");
  return ViewBasedTransitionSystemDiscovery::apply(event_log, options);
}

TransitionSystem TransitionSystemSelectorRegistry::dispatch(
    const EventStream& event_stream, TransitionSystemVariant selector,
    const TransitionSystemOptions& options) {
  if (!supports(selector))
    throw std::invalid_argument("transition system: unsupported selector");
  return ViewBasedTransitionSystemDiscovery::apply(event_stream, options);
}

TransitionSystem TransitionSystemSelectorRegistry::dispatch(
    const EventTable& event_table, TransitionSystemVariant selector,
    const TransitionSystemOptions& options) {
  if (!supports(selector))
    throw std::invalid_argument("transition system: unsupported selector");
  return ViewBasedTransitionSystemDiscovery::apply(event_table, options);
}

TransitionSystem TransitionSystemSelectorRegistry::dispatch(
    const LazyEventTable& event_table, TransitionSystemVariant selector,
    const TransitionSystemOptions& options) {
  if (!supports(selector))
    throw std::invalid_argument("transition system: unsupported selector");
  return ViewBasedTransitionSystemDiscovery::apply(event_table, options);
}

TransitionSystem TransitionSystemSelectorRegistry::dispatch(
    const EventDataView& data, TransitionSystemVariant selector,
    const TransitionSystemOptions& options) {
  if (!supports(selector))
    throw std::invalid_argument("transition system: unsupported selector");
  return ViewBasedTransitionSystemDiscovery::apply(data, options);
}

std::string_view transition_system_variant_name(
    TransitionSystemVariant selector) {
  if (selector == TransitionSystemVariant::kViewBased) return "VIEW_BASED";
  throw std::invalid_argument("transition system: invalid selector");
}

TransitionSystemVariant parse_transition_system_variant(std::string_view name) {
  const auto parsed = TransitionSystemSelectorRegistry::parse(name);
  if (!parsed)
    throw std::invalid_argument("transition system: unsupported selector");
  return *parsed;
}

}  // namespace minera
