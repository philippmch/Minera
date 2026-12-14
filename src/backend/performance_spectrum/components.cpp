#include "minera/activity_alias.hpp"
#include "components.hpp"

#include <algorithm>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

#include "minera/timestamp.hpp"
#include "../frame_times.hpp"
#include "../xes_frame_case_keys.hpp"
#include "../xes_frame_shifted_case.hpp"
#include "../xes_stream_cases.hpp"
#include "../xes_frame_typed.hpp"
#include "../python_scalar.hpp"
#include "../polars_missing_column.hpp"

#include <cmath>

namespace minera::performance_spectrum_detail {
namespace {

struct TimedEvent {
  std::string case_id;
  std::string activity;
  double instant = 0.0;
  std::size_t source_order = 0;
  // The DataFrame and LazyFrame variants' instant of a table cell (round
  // BP, frame_instant), when it parses exactly; else instant * scale.
  std::optional<double> frame_instant{};
  // The exact instant the events sort by (seconds, nanoseconds): pandas and
  // Polars sort a datetime column, and pm4py a log's Timestamps, at their
  // full resolution, which a double of epoch seconds does not hold (two
  // instants tens of nanoseconds apart are one double; round BQ).
  std::pair<std::int64_t, std::int64_t> order{};
  // The event's row in the (sorted or unsorted) frame the variant scans:
  // the order its matches leave in before the final sort (round FU).
  std::size_t position = 0;
  // An XES upload's frame (round IG, xes_frame_shifted_case.hpp): `run_key`
  // groups the rows instead of case_id (pandas: the case once shifted, a gap
  // a key of its own; Polars: the copy's case, the gaps one null case),
  // `case_rank` sorts them, and a missing timestamp (NaT, a null) sorts last
  // in pandas and first in Polars.
  bool keyed = false;
  std::string run_key{};
  std::optional<std::size_t> case_rank{};
  bool missing_time = false;
};

const std::string& run_key(const TimedEvent& event) { return event.keyed ? event.run_key : event.case_id; }

// The exact sort key of a timestamp cell; a cell that parse_timestamp reads
// but parse_timestamp_exact does not keeps its double's nanoseconds.
std::pair<std::int64_t, std::int64_t> order_key(std::string_view text, double instant) {
  if (const auto exact = parse_timestamp_exact(text)) return {exact->seconds, exact->nanoseconds};
  const double whole = std::floor(instant);
  return {static_cast<std::int64_t>(whole), static_cast<std::int64_t>(std::llround((instant - whole) * 1e9))};
}

// A log event's instant as pm4py's log variants read it, Timestamp.timestamp():
// a nanosecond cell (a CSV frame's log keeps the digits) rounded to the
// microsecond (round BQ, observed black-box; declared in round BP).
double log_instant(std::string_view text, double instant) {
  if (const auto exact = parse_timestamp_exact(text); exact && exact->nanoseconds % 1000 != 0)
    return frame_times::epoch_seconds(*exact);
  return instant;
}

// pandas' DataFrame spectrum reads a datetime column as its int64 units
// divided by 1e9 (numpy's true division of the int64 by an int): a
// microsecond column (pandas 3's default, an XES frame's too) gives seconds
// scaled down by 1e3, a nanosecond one (a CSV column with digits below the
// microsecond) the seconds themselves (round BP, observed black-box). A
// finer cell than the unit is truncated, as a datetime64 of that unit holds
// it.
std::int64_t pandas_units_per_second(const EventTable& table, std::size_t column) {
  if (column >= table.dtypes.size()) return 1000000;
  const std::string_view dtype = table.dtypes[column];
  if (dtype.starts_with("datetime64[ns")) return 1000000000;
  if (dtype.starts_with("datetime64[ms")) return 1000;
  if (dtype.starts_with("datetime64[s")) return 1;
  return 1000000;
}

// The cell's int64 units of `units_per_second` over `divisor`.
std::optional<double> datetime_units_instant(std::string_view text, std::int64_t units_per_second,
                                             double divisor) {
  const auto exact = parse_timestamp_exact(text);
  if (!exact) return std::nullopt;
  constexpr std::int64_t kBillion = 1000000000;
  if (exact->seconds > std::numeric_limits<std::int64_t>::max() / units_per_second - 1 ||
      exact->seconds < std::numeric_limits<std::int64_t>::min() / units_per_second + 1)
    return std::nullopt;
  const auto units = exact->seconds * units_per_second +
                     static_cast<std::int64_t>(exact->nanoseconds) / (kBillion / units_per_second);
  return static_cast<double>(units) / divisor;
}

// A table cell's instant as the component reads it: pandas' units over 1e9
// (above); Polars' epoch microseconds over 1e6, a nanosecond cell truncated
// (round BP, observed black-box); nullopt for the log components.
std::optional<double> frame_instant(std::string_view text, Component component,
                                    std::int64_t units_per_second) {
  switch (component) {
    case Component::kDataframe:
    case Component::kDataframeDisconnected:
      return datetime_units_instant(text, units_per_second, 1e9);
    case Component::kLazyframe:
    case Component::kLazyframeDisconnected:
      return datetime_units_instant(text, 1000000, 1e6);
    default:
      return std::nullopt;
  }
}

double scaled_instant(const TimedEvent& event, double scale) {
  if (event.frame_instant) return *event.frame_instant;
  return event.instant * scale;
}

using CaseEvents = std::vector<TimedEvent>;
using Cases = std::vector<CaseEvents>;

enum class SamplePolicy { kMidpointWithExtremes, kTable, kPrefix };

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

const std::string* event_attribute(const Event& event, std::string_view key) {
  if (key.empty() || activity_alias_key(key) || key == "concept:name" ||
      matches_source(event.activity_source_key, key)) {
    if (const auto* value =
            first_class_value(event.activity, event.activity_state))
      return value;
    if (event.activity_state != FirstClassAttributeState::kNull &&
        event.activity_attribute && !event.activity_attribute->is_null &&
        (key.empty() || key == event.activity_attribute->key ||
         matches_source(event.activity_source_key, key)))
      return &event.activity_attribute->value;
  }
  if (key == "timestamp" || key == "time:timestamp" ||
      matches_source(event.timestamp_source_key, key)) {
    if (const auto* value =
            first_class_value(event.timestamp, event.timestamp_state))
      return value;
    if (event.timestamp_state != FirstClassAttributeState::kNull &&
        event.timestamp_attribute && !event.timestamp_attribute->is_null &&
        (key == event.timestamp_attribute->key ||
         matches_source(event.timestamp_source_key, key)))
      return &event.timestamp_attribute->value;
  }
  if (key == "resource" || key == "org:resource" ||
      matches_source(event.resource_source_key, key)) {
    if (const auto* value =
            first_class_value(event.resource, event.resource_state))
      return value;
    if (event.resource_state != FirstClassAttributeState::kNull &&
        event.resource_attribute && !event.resource_attribute->is_null)
      return &event.resource_attribute->value;
  }
  if (key == "lifecycle" || key == "lifecycle:transition" ||
      matches_source(event.lifecycle_source_key, key)) {
    if (const auto* value =
            first_class_value(event.lifecycle, event.lifecycle_state))
      return value;
    if (event.lifecycle_state != FirstClassAttributeState::kNull &&
        event.lifecycle_attribute && !event.lifecycle_attribute->is_null)
      return &event.lifecycle_attribute->value;
  }
  return event.attribute(key);
}

const std::string* trace_attribute(const Trace& trace, std::string_view key) {
  if (key == "case_id" || key == "concept:name" ||
      key == "case:concept:name" || key == "case" ||
      matches_source(trace.case_id_source_key, key)) {
    if (const auto* value =
            first_class_value(trace.case_id, trace.case_id_state))
      return value;
    if (trace.case_id_state != FirstClassAttributeState::kNull &&
        trace.case_id_attribute && !trace.case_id_attribute->is_null)
      return &trace.case_id_attribute->value;
  }
  return trace.attribute(key);
}

const std::string* event_case_attribute(const Event& event,
                                        std::string_view key) {
  if (key == "case" || key == "case_id" || key == "case:id" ||
      key == "case:concept:name" || key == "concept:name" ||
      matches_source(event.case_id_source_key, key)) {
    if (const auto* value =
            first_class_value(event.case_id, event.case_id_state))
      return value;
  }
  return event.attribute(key);
}

bool is_requested(const std::set<std::string>& requested,
                  const std::string* activity) {
  return activity != nullptr && requested.contains(*activity);
}

// pm4py's KeyError for an event without the timestamp key (round IG).
std::string missing_timestamp_error(std::string_view selector) {
  const std::string key = selector.empty() || selector == "timestamp" ? std::string("time:timestamp")
                                                                      : std::string(selector);
  return "KeyError: '" + key + "'";
}

double selected_timestamp(const Event& event, std::string_view selector) {
  const auto* text = event_attribute(event, selector);
  if (text == nullptr || text->empty()) throw std::invalid_argument(missing_timestamp_error(selector));
  const auto parsed = parse_timestamp(*text);
  if (!parsed) {
    throw std::invalid_argument(
        "performance spectrum: selected event has an invalid timestamp");
  }
  return *parsed;
}

std::string selected_case(const Trace& trace, const Event& event,
                          std::string_view selector) {
  const bool canonical = selector.empty() || selector == "case" ||
                         selector == "case_id" || selector == "case:id" ||
                         selector == "case:concept:name" ||
                         selector == "concept:name";
  const auto* value = canonical ? trace_attribute(trace, selector)
                                : event_case_attribute(event, selector);
  if (value == nullptr && !canonical) value = trace_attribute(trace, selector);
  return value == nullptr ? std::string{} : *value;
}

void sort_case_events(CaseEvents& events) {
  std::stable_sort(events.begin(), events.end(),
                   [](const TimedEvent& left, const TimedEvent& right) {
                     return std::tie(left.order, left.source_order) <
                            std::tie(right.order, right.source_order);
                   });
}

// pm4py's log variants on an XES upload's legacy log (round IN, observed
// black-box): filter_log_events_attr turns the log into a stream (each
// event holding its trace's attributes as case:<key>), keeps the events
// whose activity object is in the list (`x[key]`: KeyError for an event
// without it; only a str equals the requested texts, so typed values never
// match), and glues the kept events back by case:concept:name (cases in
// first-appearance order; KeyError for a kept event of an unnamed trace).
// The glue moves every case: key to the trace, so a case: activity key
// raises KeyError at the first window read. On a stream session the
// EventStream is glued first (KeyError for any event without
// case:concept:name), each case's case: keys those of its first event.
// nullopt outside the model.
std::optional<Cases> project_xes_legacy(const EventLog& log, const std::set<std::string>& requested,
                                        const PerformanceSpectrumOptions& options, std::size_t pattern_size) {
  if (!detail::xes_upload_frame(log)) return std::nullopt;
  const auto& akey_option = options.activity_attribute;
  const std::string akey = akey_option.empty() || activity_alias_key(akey_option) ? std::string("concept:name") : akey_option;
  static const std::string kCase = "case:concept:name";
  const auto rows = frame_rows(log);
  std::vector<std::size_t> order, owner(rows.size());
  if (detail::xes_stream_glue()) {
    const auto glued = detail::xes_stream_log(log);
    if (!glued) return std::nullopt;
    for (const auto& members : glued->cases)
      for (const auto r : members) {
        order.push_back(r);
        owner[r] = members.front();
      }
  } else {
    for (std::size_t r = 0; r < rows.size(); ++r) {
      order.push_back(r);
      owner[r] = r;
    }
  }
  std::vector<std::size_t> kept;
  for (const auto r : order) {
    const auto cell = detail::xes_batch_legacy_cell(rows[akey.starts_with("case:") ? owner[r] : r], akey);
    using State = LegacyDeclareCell::State;
    if (cell.state == State::kAbsent) throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr(akey));
    if (cell.state != State::kValue) return std::nullopt;
    if (cell.value.kind == python::Scalar::Kind::kText && requested.contains(cell.value.text)) kept.push_back(r);
  }
  std::vector<std::vector<std::size_t>> groups;
  std::unordered_map<std::string, std::size_t> index;
  for (const auto r : kept) {
    const auto cell = detail::xes_batch_legacy_cell(rows[owner[r]], kCase);
    if (cell.state == LegacyDeclareCell::State::kAbsent) throw std::invalid_argument("KeyError: 'case:concept:name'");
    if (cell.state != LegacyDeclareCell::State::kValue) return std::nullopt;
    const auto [it, fresh] = index.try_emplace(detail::xes_stream_object_key(cell.value, &rows[owner[r]].trace), groups.size());
    if (fresh) groups.emplace_back();
    groups[it->second].push_back(r);
  }
  Cases cases;
  for (std::size_t g = 0; g < groups.size(); ++g) {
    CaseEvents events;
    for (std::size_t position = 0; position < groups[g].size(); ++position) {
      const auto r = groups[g][position];
      const auto& event = rows[r].event;
      const auto cell = detail::xes_batch_legacy_cell(rows[r], akey.starts_with("case:") ? kCase : akey);
      const std::string activity = akey.starts_with("case:")
          ? *requested.begin()
          : cell.value.text;
      // The case id the native result names: the group's first kept event's.
      const auto& first = rows[groups[g].front()];
      const std::string case_id = selected_case(first.trace, first.event, options.case_id_attribute);
      const auto* stamp = event_attribute(event, options.timestamp_attribute);
      if ((stamp == nullptr || stamp->empty()) && !options.sort_log) {
        TimedEvent missing{case_id, activity, std::numeric_limits<double>::quiet_NaN(), position};
        missing.missing_time = true;
        events.push_back(std::move(missing));
        continue;
      }
      const double instant = selected_timestamp(event, options.timestamp_attribute);
      const auto& text = *event_attribute(event, options.timestamp_attribute);
      events.push_back({case_id, activity, log_instant(text, instant), position, std::nullopt, order_key(text, instant)});
    }
    if (options.sort_log) sort_case_events(events);
    cases.push_back(std::move(events));
  }
  if (akey.starts_with("case:"))
    for (const auto& events : cases)
      if (events.size() >= pattern_size) throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr(akey));
  return cases;
}

Cases project_log(const EventLog& log, const std::set<std::string>& requested,
                  const PerformanceSpectrumOptions& options, std::size_t pattern_size) {
  if (detail::xes_frame_case_typing())
    if (auto xes = project_xes_legacy(log, requested, options, pattern_size)) return std::move(*xes);
  Cases cases;
  cases.reserve(log.traces.size());
  // An XES upload's legacy log (round IG, observed black-box): the log
  // variants filter the requested events into a stream and glue it back by
  // case:concept:name, so a kept event of a trace without the key raises
  // KeyError before any timestamp is read (a valueless key is None, glued).
  if (detail::xes_frame_case_typing())
    for (const auto& trace : log.traces) {
      if (trace.case_id_attribute || trace.case_id_state != FirstClassAttributeState::kMissing || !trace.case_id.empty())
        continue;
      for (const auto& event : trace.events)
        if (is_requested(requested, event_attribute(event, options.activity_attribute)))
          throw std::invalid_argument("KeyError: 'case:concept:name'");
    }
  for (const auto& trace : log.traces) {
    CaseEvents events;
    events.reserve(trace.events.size());
    // input_order is the event's import position (0 for the first CSV row);
    // a trace whose events all carry 0 never recorded it, and then the
    // position in the trace stands in for it.
    const bool ordered = std::any_of(trace.events.begin(), trace.events.end(),
                                     [](const Event& event) { return event.input_order != 0; });
    for (std::size_t position = 0; position < trace.events.size(); ++position) {
      const auto& event = trace.events[position];
      const auto* activity = event_attribute(event, options.activity_attribute);
      if (!is_requested(requested, activity)) continue;
      const std::size_t source_order = ordered ? event.input_order : position;
      // pm4py's log variants read event[timestamp_key]: the sort reads every
      // kept event's, an unsorted log only a match's (round IG: KeyError).
      const auto* stamp = event_attribute(event, options.timestamp_attribute);
      if ((stamp == nullptr || stamp->empty()) && !options.sort_log) {
        TimedEvent missing{selected_case(trace, event, options.case_id_attribute), *activity,
                           std::numeric_limits<double>::quiet_NaN(), source_order};
        missing.missing_time = true;
        events.push_back(std::move(missing));
        continue;
      }
      const double instant =
          selected_timestamp(event, options.timestamp_attribute);
      const auto& text = *event_attribute(event, options.timestamp_attribute);
      events.push_back(
          {selected_case(trace, event, options.case_id_attribute), *activity,
           log_instant(text, instant), source_order, std::nullopt, order_key(text, instant)});
    }
    if (options.sort_log) sort_case_events(events);
    if (!events.empty()) cases.push_back(std::move(events));
  }
  return cases;
}

std::optional<std::size_t> exact_table_column(const EventTable& table,
                                              std::string_view name) {
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  return static_cast<std::size_t>(found - table.columns.begin());
}

std::optional<std::size_t> role_table_column(
    const EventTable& table, FirstClassAttributeRole role) {
  for (std::size_t index = 0; index < table.columns.size(); ++index) {
    for (const auto& row : table.rows) {
      if (index < row.size() && row[index] &&
          row[index]->first_class_role == role) {
        return index;
      }
    }
  }
  return std::nullopt;
}

std::optional<std::size_t> resolve_table_column(const EventTable& table,
                                                std::string_view selector,
                                                FirstClassAttributeRole role) {
  if (const auto exact = exact_table_column(table, selector)) return exact;

  // Converted imported logs retain the original selected header as metadata
  // even when a transport uses a canonical column name.
  for (std::size_t index = 0; index < table.columns.size(); ++index) {
    for (const auto& row : table.rows) {
      if (index < row.size() && row[index] &&
          row[index]->first_class_role == role &&
          row[index]->first_class_source_key == selector) {
        return index;
      }
    }
  }

  const std::vector<std::string_view> aliases = [&] {
    switch (role) {
      case FirstClassAttributeRole::kCaseId:
        return std::vector<std::string_view>{"case_id", "case:concept:name",
                                             "concept:name"};
      case FirstClassAttributeRole::kActivity:
        return std::vector<std::string_view>{"activity", "concept:name"};
      case FirstClassAttributeRole::kTimestamp:
        return std::vector<std::string_view>{"timestamp", "time:timestamp"};
      case FirstClassAttributeRole::kResource:
        return std::vector<std::string_view>{"resource", "org:resource"};
      case FirstClassAttributeRole::kLifecycle:
        return std::vector<std::string_view>{"lifecycle",
                                             "lifecycle:transition"};
      case FirstClassAttributeRole::kNone:
        return std::vector<std::string_view>{};
    }
    return std::vector<std::string_view>{};
  }();
  if (std::find(aliases.begin(), aliases.end(), selector) == aliases.end()) {
    return std::nullopt;
  }
  for (const auto alias : aliases) {
    if (const auto found = exact_table_column(table, alias)) return found;
  }
  return role_table_column(table, role);
}

std::string table_cell_text(const EventTable::Row& row, std::size_t column) {
  if (column >= row.size() || !row[column] || row[column]->is_null) {
    return {};
  }
  const auto& cell = *row[column];
  if (!cell.value.empty()) return cell.value;
  if (const auto* date = std::get_if<NativeDate>(&cell.typed_value)) {
    return date->value;
  }
  return cell.value;
}

struct TableColumns {
  std::size_t case_id = 0;
  std::size_t activity = 0;
  std::size_t timestamp = 0;
};

TableColumns table_columns(const EventTable& table,
                           const PerformanceSpectrumOptions& options) {
  table.validate();
  const auto resolve = [&](std::string_view selector,
                           FirstClassAttributeRole role,
                           std::string_view description) {
    const auto found = resolve_table_column(table, selector, role);
    if (!found) {
      throw std::invalid_argument("performance spectrum: selected " +
                                  std::string(description) +
                                  " column is missing");
    }
    return *found;
  };
  return {resolve(options.case_id_attribute, FirstClassAttributeRole::kCaseId,
                   "case-id"),
          resolve(options.activity_attribute,
                  FirstClassAttributeRole::kActivity, "activity"),
          resolve(options.timestamp_attribute,
                  FirstClassAttributeRole::kTimestamp, "timestamp")};
}

// Polars' `shift(-i).over(case)` windows group every row of a case, also
// rows that an unsorted frame keeps apart (an XES upload repeating a trace
// name), in frame order; pandas' shifted frame with its case equality check
// only joins neighbouring rows (round FU, observed black-box).
Cases split_runs(std::vector<TimedEvent> events, bool sorted, bool group_all = false) {
  if (events.empty()) return {};
  if (sorted) {
    std::stable_sort(events.begin(), events.end(),
                     [group_all](const TimedEvent& left, const TimedEvent& right) {
                       if (left.case_rank && right.case_rank) {
                         if (*left.case_rank != *right.case_rank) return *left.case_rank < *right.case_rank;
                       } else if (run_key(left) != run_key(right)) {
                         return run_key(left) < run_key(right);
                       }
                       if (left.missing_time != right.missing_time)
                         return group_all ? left.missing_time : right.missing_time;
                       return std::tie(left.order, left.source_order) <
                              std::tie(right.order, right.source_order);
                     });
  }
  for (std::size_t index = 0; index < events.size(); ++index) events[index].position = index;
  Cases cases;
  if (group_all) {
    std::map<std::string, std::size_t> groups;
    for (auto& event : events) {
      const auto [found, inserted] = groups.emplace(run_key(event), cases.size());
      if (inserted) cases.push_back({});
      cases[found->second].push_back(std::move(event));
    }
    return cases;
  }
  for (auto& event : events) {
    if (cases.empty() || run_key(cases.back().front()) != run_key(event)) {
      cases.push_back({});
    }
    cases.back().push_back(std::move(event));
  }
  return cases;
}

// The activity labels of read_xes' typed activity column as a frame variant
// matches them (round IN, observed black-box): the pandas variant casts the
// column with astype("string") (str() of each value: ints of a float64
// column as '0.0', dates as Timestamp text), the disconnected one keeps the
// raw objects, so only text cells equal the requested texts; the Polars
// variant casts its copy to Utf8 (Boolean 'true', floats with Polars'
// exponent, Datetime with six fractional digits). nullopt for a text column
// or outside the model; a gap is no label.
std::optional<std::vector<std::optional<std::string>>> xes_typed_activity_labels(const EventTable& table,
                                                                                std::size_t column,
                                                                                Component component) {
  if (!detail::xes_frame_case_typing()) return std::nullopt;
  const bool polars = component == Component::kLazyframe || component == Component::kLazyframeDisconnected;
  const bool disconnected = component == Component::kDataframeDisconnected;
  if (component == Component::kLazyframeDisconnected) return std::nullopt;  // is_in's plan error: declared
  detail::XesFrameDtype dtype = detail::XesFrameDtype::kString;
  const auto cells = detail::xes_frame_cells(table, column, polars, &dtype, true);
  if (!cells || dtype == detail::XesFrameDtype::kString) return std::nullopt;
  const auto utc = [](std::int64_t micros, bool six) {
    ParsedExactTimestamp date;
    date.seconds = micros >= 0 ? micros / 1000000 : -((-micros + 999999) / 1000000);
    date.nanoseconds = static_cast<std::uint32_t>((micros - date.seconds * 1000000) * 1000);
    date.timezone_aware = true;
    auto text = python::timestamp_str(date);
    if (six && date.nanoseconds == 0) text.insert(19, ".000000");
    return text;
  };
  std::vector<std::optional<std::string>> labels(cells->size());
  for (std::size_t r = 0; r < cells->size(); ++r) {
    const auto& cell = (*cells)[r];
    using K = detail::PlusCellKind;
    if (cell.kind == detail::kPlusDictCell) return std::nullopt;
    if (disconnected) {
      if (cell.kind == K::kText) labels[r] = cell.text;
      continue;
    }
    switch (cell.kind) {
      case K::kText: labels[r] = cell.text; break;
      case K::kInt: labels[r] = cell.text.empty() ? std::to_string(cell.micros) : cell.text; break;
      case K::kBool: labels[r] = polars ? (cell.micros ? "true" : "false") : (cell.micros ? "True" : "False"); break;
      case K::kFloat: {
        if (std::isnan(cell.number)) break;
        auto text = python::float_repr(cell.number);
        if (polars)
          if (const auto e = text.find("e-0"); e != std::string::npos) text.erase(e + 2, 1);
        labels[r] = std::move(text);
        break;
      }
      case K::kTimestamp: labels[r] = utc(cell.micros, polars); break;
      case K::kDatetime:
        if (polars && dtype == detail::XesFrameDtype::kDatetime) labels[r] = utc(cell.micros, true);
        else if (!cell.text.empty()) labels[r] = detail::plus_python_datetime_str(cell.text);
        else return std::nullopt;
        break;
      default: break;
    }
  }
  return labels;
}

// pandas' frame variants select [case, activity, timestamp]: an activity key
// naming the case or timestamp column duplicates it (round IN).
void check_xes_duplicate_selection(const TableColumns& columns, Component component) {
  if (!detail::xes_frame_case_typing()) return;
  if (component != Component::kDataframe && component != Component::kDataframeDisconnected) return;
  if (columns.activity == columns.case_id || columns.activity == columns.timestamp)
    throw std::invalid_argument("ValueError: cannot reindex on an axis with duplicate labels");
}

Cases project_table(const EventTable& table,
                    const std::set<std::string>& requested,
                    const PerformanceSpectrumOptions& options, Component component) {
  const auto columns = table_columns(table, options);
  check_xes_duplicate_selection(columns, component);
  const auto typed_labels = xes_typed_activity_labels(table, columns.activity, component);
  const auto units_per_second = pandas_units_per_second(table, columns.timestamp);
  const bool typed = detail::xes_frame_case_typing();
  std::optional<detail::ShiftedCaseColumn> case_column;
  if (typed) case_column = detail::shifted_case_column(table, columns.case_id);
  std::vector<TimedEvent> events;
  std::vector<std::size_t> event_rows;
  events.reserve(table.rows.size());
  for (std::size_t row_index = 0; row_index < table.rows.size(); ++row_index) {
    const auto& row = table.rows[row_index];
    if (typed_labels && !(*typed_labels)[row_index]) continue;
    const auto activity = typed_labels ? *(*typed_labels)[row_index] : table_cell_text(row, columns.activity);
    if (!requested.contains(activity)) continue;
    const auto timestamp = table_cell_text(row, columns.timestamp);
    if (typed) {
      // read_xes' frame: NaT reads as int64's minimum over 1e9 and sorts
      // last; ints compare as floats once shifted (round IG).
      TimedEvent event;
      event.case_id = table_cell_text(row, columns.case_id);
      event.activity = activity;
      event.source_order = row_index;
      event.keyed = true;
      const auto& key = case_column->shifted[row_index];
      event.run_key = key ? "K" + *key : "G" + std::to_string(row_index);
      if (timestamp.empty()) {
        event.missing_time = true;
        event.instant = event.frame_instant.emplace(static_cast<double>(std::numeric_limits<std::int64_t>::min()) / 1e9);
      } else {
        const auto instant = parse_timestamp(timestamp);
        if (!instant)
          throw std::invalid_argument("performance spectrum: selected event has an invalid timestamp");
        event.instant = *instant;
        event.frame_instant = frame_instant(timestamp, component, units_per_second);
        event.order = order_key(timestamp, *instant);
      }
      events.push_back(std::move(event));
      event_rows.push_back(row_index);
      continue;
    }
    if (timestamp.empty()) {
      throw std::invalid_argument(
          "performance spectrum: selected event has a missing timestamp");
    }
    const auto instant = parse_timestamp(timestamp);
    if (!instant) {
      throw std::invalid_argument(
          "performance spectrum: selected event has an invalid timestamp");
    }
    events.push_back({table_cell_text(row, columns.case_id), activity, *instant,
                      row_index, frame_instant(timestamp, component, units_per_second),
                      order_key(timestamp, *instant)});
  }
  if (typed && options.sort_log) {
    // The sort codes the filtered frame's case column (a mix pandas cannot
    // order raises).
    const auto ranks = detail::shifted_case_ranks(*case_column, event_rows);
    for (std::size_t i = 0; i < events.size(); ++i) events[i].case_rank = ranks[i];
  }
  return split_runs(std::move(events), options.sort_log);
}

// The Polars variants' plan errors on read_xes' frame copy (round IN,
// observed black-box): an activity key naming the case or timestamp column
// duplicates the select's output (DuplicateError, resolving the select, or
// the filter for the disconnected variant); the disconnected variant's
// is_in(list of texts) on a column the copy does not hold as String.
std::string polars_spectrum_frame_line(const std::vector<std::string>& columns) {
  std::string frame = "DF [";
  for (std::size_t i = 0; i < columns.size() && i < 4; ++i) frame += (i ? ", " : "") + detail::polars_frame_quoted(columns[i]);
  if (columns.size() > 4) frame += ", ...";
  return frame + "]; PROJECT */" + std::to_string(columns.size()) + " COLUMNS";
}

std::string polars_spectrum_stack(std::vector<std::string> entries) {
  std::string out = "\n\nThis error occurred with the following context stack:\n";
  for (std::size_t i = 0; i < entries.size(); ++i) out += "\t[" + std::to_string(i + 1) + "] " + entries[i] + "\n";
  return out;
}

void check_xes_polars_selection(const LazyEventTable& table, const TableColumns& columns,
                                const std::vector<std::string>& activities, Component component, bool sort) {
  if (!detail::xes_frame_case_typing()) return;
  const bool disconnected = component == Component::kLazyframeDisconnected;
  const auto names = table.columns();
  if (columns.activity >= names.size() || columns.case_id >= names.size() || columns.timestamp >= names.size()) return;
  if (columns.activity == columns.case_id || columns.activity == columns.timestamp) {
    std::vector<std::string> stack = {"'select'", "'filter'", "row_index"};
    if (sort) stack.emplace_back("'select'");
    // One with_columns per pattern step plus one (the disconnected variant: two).
    const std::size_t steps = disconnected ? 2 : activities.size() + 1;
    for (std::size_t i = 0; i < steps; ++i) stack.emplace_back("'with_columns'");
    for (const auto* entry : {"'filter'", "'with_columns'", "'filter'"}) stack.emplace_back(entry);
    if (!disconnected) stack.emplace_back("'select'");
    throw std::invalid_argument(
        "projections contained duplicate output name '" + names[columns.activity] +
        "'. It's possible that multiple expressions are returning the same default column name. If this is the case, "
        "try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names.\n\nResolved plan until "
        "failure:\n\n\t---> FAILED HERE RESOLVING '" + std::string(disconnected ? "filter" : "select") + "' <---\n" +
        polars_spectrum_frame_line(names) + polars_spectrum_stack(stack));
  }
  if (!disconnected) return;
  const auto frame = table.materialize();
  detail::XesFrameDtype dtype = detail::XesFrameDtype::kString;
  const auto cells = detail::xes_frame_cells(frame, columns.activity, false, &dtype, true);
  if (!cells) return;
  std::string polars_dtype;
  switch (dtype) {
    case detail::XesFrameDtype::kInt:
      polars_dtype = "Int64";
      for (const auto& cell : *cells)
        if (cell.kind == detail::PlusCellKind::kInt && !cell.text.empty()) polars_dtype = "UInt64";
      break;
    case detail::XesFrameDtype::kFloat:
    case detail::XesFrameDtype::kNaNFloat: polars_dtype = "Float64"; break;
    case detail::XesFrameDtype::kBool: polars_dtype = "Boolean"; break;
    case detail::XesFrameDtype::kDatetime: polars_dtype = "Datetime('\xce\xbcs', 'UTC')"; break;
    default: return;
  }
  std::string items;
  for (std::size_t i = 0; i < activities.size(); ++i) items += (i ? ", " : "") + detail::polars_frame_quoted(activities[i]);
  std::vector<std::string> stack = {"'filter' failed", "row_index"};
  if (sort) stack.emplace_back("'select'");
  for (const auto* entry : {"'with_columns'", "'with_columns'", "'filter'", "'with_columns'", "'filter'"}) stack.emplace_back(entry);
  const auto col = [&](std::size_t at) { return "col(" + detail::polars_frame_quoted(names[at]) + ")"; };
  throw std::invalid_argument("'is_in' cannot check for List(String) values in " + polars_dtype +
                              " data\n\nResolved plan until failure:\n\n\t---> FAILED HERE RESOLVING 'filter' <---\nFILTER " +
                              col(columns.activity) + ".is_in([[" + items + "]])\nFROM\n  SELECT [" + col(columns.case_id) +
                              ", " + col(columns.activity) + ", " + col(columns.timestamp) + "]\n    " +
                              polars_spectrum_frame_line(names) + polars_spectrum_stack(stack));
}

Cases project_lazy_table(const LazyEventTable& table,
                         const std::set<std::string>& requested,
                         const PerformanceSpectrumOptions& options, Component component,
                         const std::vector<std::string>& activities) {
  EventTable pending;
  pending.columns = table.columns();
  pending.validate();

  // A lazy schema carries column names but not the per-cell first-class role
  // metadata used by converted logs. Resolve immediately when names suffice;
  // otherwise buffer only until a scanned row exposes every selected role.
  std::optional<TableColumns> columns;
  try {
    columns = table_columns(pending, options);
  } catch (const std::invalid_argument&) {
    // Resolution is retried below as role-bearing rows arrive. If no row can
    // satisfy the selectors, the final call preserves the normal error.
  }

  std::vector<TimedEvent> events;
  if (table.row_count()) events.reserve(*table.row_count());
  std::size_t row_index = 0;

  const bool typed = detail::xes_frame_case_typing();
  std::vector<std::size_t> event_rows;
  // Round IN: read_xes' typed activity column through the copy's Utf8 cast.
  std::optional<std::vector<std::optional<std::string>>> typed_labels;
  if (typed && columns) {
    check_xes_polars_selection(table, *columns, activities, component, options.sort_log);
    const auto frame = table.materialize();
    typed_labels = xes_typed_activity_labels(frame, columns->activity, component);
  }
  const auto append_row = [&](const LazyEventTable::Row& row,
                              const TableColumns& selected,
                              std::size_t source_order) {
    if (typed_labels && (source_order >= typed_labels->size() || !(*typed_labels)[source_order])) return;
    const auto activity = typed_labels ? *(*typed_labels)[source_order] : table_cell_text(row, selected.activity);
    if (!requested.contains(activity)) return;
    const auto timestamp = table_cell_text(row, selected.timestamp);
    if (typed) {
      // The Polars copy of read_xes' frame: a null timestamp sorts first and
      // fails a match's division (run_cases); the case groups by the copy's
      // value (round IG).
      TimedEvent event;
      event.case_id = table_cell_text(row, selected.case_id);
      event.activity = activity;
      event.source_order = source_order;
      event.keyed = true;
      if (timestamp.empty()) {
        event.missing_time = true;
        event.instant = std::numeric_limits<double>::quiet_NaN();
        event.frame_instant = event.instant;
      } else {
        const auto instant = parse_timestamp(timestamp);
        if (!instant)
          throw std::invalid_argument("performance spectrum: selected event has an invalid timestamp");
        event.instant = *instant;
        event.frame_instant = frame_instant(timestamp, component, 1000000);
        event.order = order_key(timestamp, *instant);
      }
      events.push_back(std::move(event));
      event_rows.push_back(source_order);
      return;
    }
    if (timestamp.empty()) {
      throw std::invalid_argument(
          "performance spectrum: selected event has a missing timestamp");
    }
    const auto instant = parse_timestamp(timestamp);
    if (!instant) {
      throw std::invalid_argument(
          "performance spectrum: selected event has an invalid timestamp");
    }
    events.push_back({table_cell_text(row, selected.case_id), activity,
                      *instant, source_order, frame_instant(timestamp, component, 1000000),
                      order_key(timestamp, *instant)});
  };

  table.scan([&](const LazyEventTable::Row& row) {
    if (columns) {
      append_row(row, *columns, row_index);
    } else {
      pending.rows.push_back(row);
      try {
        columns = table_columns(pending, options);
      } catch (const std::invalid_argument&) {
        ++row_index;
        return;
      }
      const auto first_pending_index = row_index + 1 - pending.rows.size();
      for (std::size_t index = 0; index < pending.rows.size(); ++index) {
        append_row(pending.rows[index], *columns, first_pending_index + index);
      }
      pending.rows.clear();
    }
    ++row_index;
  });
  if (!columns) {
    // Produce the same selected-column diagnostic as the eager table path.
    (void)table_columns(pending, options);
  }
  if (typed && !events.empty()) {
    const auto frame = table.materialize();
    const auto keys = detail::xes_frame_case_keys(frame, columns->case_id, detail::XesFrameCaseKeyMode::kPolars);
    const auto column = detail::shifted_case_column(frame, columns->case_id);
    const auto ranks = detail::frame_key_polars_ranks(column.column);
    for (std::size_t i = 0; i < events.size(); ++i) {
      const auto row = event_rows[i];
      events[i].run_key = row < keys.size() && keys[row] ? *keys[row] : std::string(detail::kXesFrameNullCase);
      if (options.sort_log && row < ranks.size()) events[i].case_rank = ranks[row];
    }
  }
  return split_runs(std::move(events), options.sort_log, true);
}

EventTable stream_table(const EventStream& stream) {
  EventTable table;
  table.attributes = stream.attributes;
  table.metadata = stream.metadata;
  for (const auto& record : stream.events) {
    for (const auto& field : record.fields) {
      if (field.key.empty()) {
        throw std::invalid_argument(
            "performance spectrum: event stream field has no name");
      }
      if (!exact_table_column(table, field.key)) {
        table.columns.push_back(field.key);
      }
    }
  }
  table.rows.reserve(stream.events.size());
  for (const auto& record : stream.events) {
    EventTable::Row row(table.columns.size());
    for (const auto& field : record.fields) {
      const auto column = exact_table_column(table, field.key);
      if (column) row[*column] = field;
    }
    table.rows.push_back(std::move(row));
  }
  table.validate();
  return table;
}

std::vector<SpectrumObservation> sample_midpoint(
    std::vector<SpectrumObservation> points, std::size_t sample_size) {
  if (points.size() <= sample_size) return points;
  const std::size_t n = points.size();
  std::vector<std::size_t> indexes;
  indexes.reserve(sample_size + 2);
  if (sample_size != 0) {
    for (std::size_t i = 0; i < sample_size; ++i) {
      indexes.push_back(i * n / sample_size + n / (2 * sample_size));
    }
  }
  indexes.insert(indexes.begin(), 0);
  indexes.push_back(n - 1);
  std::vector<SpectrumObservation> result;
  result.reserve(indexes.size());
  std::size_t previous = n;
  for (const auto index : indexes) {
    if (index == previous) continue;
    result.push_back(points[index]);
    previous = index;
  }
  return result;
}

std::vector<SpectrumObservation> sample_table(
    std::vector<SpectrumObservation> points, std::size_t sample_size) {
  if (points.size() <= sample_size) return points;
  if (sample_size == 0) return {};
  const std::size_t n = points.size();
  if (sample_size == 1) {
    return {points.front()};
  }

  // Keep the table adapter's bounded result stable across runs. The modular
  // rank gives interior rows a deterministic spread while retaining both
  // extrema, and avoids depending on allocator or hash iteration order.
  std::vector<std::size_t> candidates;
  candidates.reserve(n > 2 ? n - 2 : 0);
  for (std::size_t index = 1; index + 1 < n; ++index) {
    candidates.push_back(index);
  }
  std::stable_sort(candidates.begin(), candidates.end(), [n](std::size_t left,
                                                              std::size_t right) {
    const auto left_rank = (left * 2) % n;
    const auto right_rank = (right * 2) % n;
    return std::tie(left_rank, left) < std::tie(right_rank, right);
  });
  const std::size_t interior_count = std::min(sample_size - 2, candidates.size());
  std::vector<std::size_t> indexes{0};
  indexes.reserve(sample_size);
  for (std::size_t i = 0; i < interior_count; ++i) {
    indexes.push_back(candidates[i]);
  }
  indexes.push_back(n - 1);
  std::sort(indexes.begin(), indexes.end());
  indexes.erase(std::unique(indexes.begin(), indexes.end()), indexes.end());

  std::vector<SpectrumObservation> result;
  result.reserve(indexes.size());
  for (const auto index : indexes) result.push_back(points[index]);
  return result;
}

std::vector<SpectrumObservation> sample_prefix(
    std::vector<SpectrumObservation> points, std::size_t sample_size) {
  if (points.size() > sample_size) points.resize(sample_size);
  return points;
}

PerformanceSpectrum make_spectrum(const std::vector<std::string>& activities,
                                  const PerformanceSpectrumOptions& options) {
  if (activities.size() < 2) {
    throw std::invalid_argument(
        "performance spectrum: the pattern needs at least two activities");
  }
  if (options.activity_attribute.empty() || options.timestamp_attribute.empty() ||
      options.case_id_attribute.empty()) {
    throw std::invalid_argument(
        "performance spectrum: activity, timestamp, and case-id attributes must not be empty");
  }
  PerformanceSpectrum spectrum;
  spectrum.activities = activities;
  spectrum.variant = options.variant;
  spectrum.activity_attribute = options.activity_attribute;
  spectrum.timestamp_attribute = options.timestamp_attribute;
  spectrum.case_id_attribute = options.case_id_attribute;
  return spectrum;
}

bool full_disconnected(Component component) {
  return component == Component::kDataframeDisconnected ||
         component == Component::kLazyframeDisconnected ||
         component == Component::kCompatibilityDisconnected;
}

bool pair_only_disconnected(Component component) {
  return component == Component::kLogDisconnected;
}

double instant_scale(Component component) {
  return component == Component::kDataframe ||
                 component == Component::kDataframeDisconnected
             ? 1.0 / 1000.0
             : 1.0;
}

SamplePolicy sample_policy(Component component) {
  if (component == Component::kDataframe) return SamplePolicy::kTable;
  if (component == Component::kLazyframe) return SamplePolicy::kPrefix;
  return SamplePolicy::kMidpointWithExtremes;
}

bool pattern_window_matches(const std::vector<std::string>& pattern,
                            const CaseEvents& events, std::size_t start,
                            std::size_t offset, std::size_t length,
                            bool concatenate) {
  if (concatenate) {
    std::string observed;
    std::string expected;
    for (std::size_t index = 0; index < length; ++index) {
      observed += events[start + index].activity;
      expected += pattern[offset + index];
    }
    return observed == expected;
  }
  for (std::size_t index = 0; index < length; ++index) {
    if (events[start + index].activity != pattern[offset + index]) {
      return false;
    }
  }
  return true;
}

std::size_t first_pattern_offset(const std::vector<std::string>& pattern,
                                 const CaseEvents& events,
                                 std::size_t start, std::size_t length,
                                 bool concatenate) {
  for (std::size_t offset = 0; offset + length <= pattern.size(); ++offset) {
    if (pattern_window_matches(pattern, events, start, offset, length,
                               concatenate)) {
      return offset;
    }
  }
  return pattern.size();
}

std::vector<SpectrumObservation> connected_points(
    const Cases& cases, const std::vector<std::string>& pattern,
    double scale, bool concatenate, std::vector<std::size_t>& positions) {
  std::vector<SpectrumObservation> points;
  for (const auto& events : cases) {
    if (events.size() < pattern.size()) continue;
    for (std::size_t start = 0; start + pattern.size() <= events.size(); ++start) {
      if (!pattern_window_matches(pattern, events, start, 0, pattern.size(),
                                  concatenate)) {
        continue;
      }
      SpectrumObservation point;
      point.case_id = events[start].case_id;
      point.activities = pattern;
      point.instants.reserve(pattern.size());
      for (std::size_t offset = 0; offset < pattern.size(); ++offset) {
        point.instants.push_back(scaled_instant(events[start + offset], scale));
      }
      points.push_back(std::move(point));
      positions.push_back(events[start].position);
    }
  }
  return points;
}

// The reference's LOG_DISCONNECTED collects each trace's matches as a Python
// set of (i, i + 1) position tuples and walks the set, so equally timed pairs
// leave in CPython's set iteration order: the tuple hash (xxHash-style lanes
// over the two small ints), open addressing with nine linear probes and
// perturbed jumps, and growth to four times the used slots.
std::uint64_t python_index_pair_hash(std::size_t first) {
  constexpr std::uint64_t kPrime1 = 11400714785074694791ULL;
  constexpr std::uint64_t kPrime2 = 14029467366897019727ULL;
  constexpr std::uint64_t kPrime5 = 2870177450012600261ULL;
  std::uint64_t acc = kPrime5;
  for (const std::uint64_t lane : {static_cast<std::uint64_t>(first),
                                   static_cast<std::uint64_t>(first) + 1}) {
    acc += lane * kPrime2;
    acc = std::rotl(acc, 31);
    acc *= kPrime1;
  }
  acc += 2 ^ (kPrime5 ^ 3527539ULL);
  return acc == UINT64_MAX ? 1546275796ULL : acc;
}

std::vector<std::size_t> python_index_pair_set_order(
    const std::vector<std::size_t>& starts) {
  struct Entry { std::size_t start; std::uint64_t hash; };
  const auto insert = [](const Entry& entry, std::vector<std::optional<Entry>>& table) {
    const std::size_t mask = table.size() - 1;
    std::size_t index = static_cast<std::size_t>(entry.hash) & mask;
    std::uint64_t perturb = entry.hash;
    for (;;) {
      const std::size_t probes = index + 9 <= mask ? 9 : 0;
      for (std::size_t offset = 0; offset <= probes; ++offset) {
        auto& slot = table[index + offset];
        if (!slot) {
          slot = entry;
          return;
        }
      }
      perturb >>= 5;
      index = (index * 5 + 1 + static_cast<std::size_t>(perturb)) & mask;
    }
  };
  std::vector<std::optional<Entry>> table(8);
  std::size_t used = 0;
  for (const auto start : starts) {
    insert({start, python_index_pair_hash(start)}, table);
    ++used;
    if (used * 5 >= (table.size() - 1) * 3) {
      const std::size_t minimum = used > 50000 ? used * 2 : used * 4;
      std::size_t size = 8;
      while (size <= minimum) size *= 2;
      auto old = std::move(table);
      table = std::vector<std::optional<Entry>>(size);
      for (const auto& slot : old)
        if (slot) insert(*slot, table);
    }
  }
  std::vector<std::size_t> ordered;
  ordered.reserve(used);
  for (const auto& slot : table)
    if (slot) ordered.push_back(slot->start);
  return ordered;
}

std::vector<SpectrumObservation> pair_disconnected_points(
    const Cases& cases, const std::vector<std::string>& pattern,
    double scale) {
  std::set<std::pair<std::string, std::string>> pairs;
  for (std::size_t i = 0; i + 1 < pattern.size(); ++i) {
    pairs.emplace(pattern[i], pattern[i + 1]);
  }

  std::vector<SpectrumObservation> points;
  for (const auto& events : cases) {
    std::vector<std::size_t> starts;
    for (std::size_t start = 0; start + 1 < events.size(); ++start) {
      if (pairs.contains({events[start].activity, events[start + 1].activity}))
        starts.push_back(start);
    }
    for (const auto start : python_index_pair_set_order(starts)) {
      SpectrumObservation point;
      point.case_id = events[start].case_id;
      point.activities = {events[start].activity, events[start + 1].activity};
      point.instants = {scaled_instant(events[start], scale),
                        scaled_instant(events[start + 1], scale)};
      for (std::size_t offset = 0; offset + 1 < pattern.size(); ++offset) {
        if (pattern[offset] == point.activities[0] &&
            pattern[offset + 1] == point.activities[1]) {
          point.pattern_offset = offset;
          break;
        }
      }
      points.push_back(std::move(point));
    }
  }
  return points;
}

std::vector<SpectrumObservation> full_disconnected_points(
    const Cases& cases, const std::vector<std::string>& pattern,
    double scale, bool concatenate, std::vector<std::size_t>& positions) {
  std::vector<SpectrumObservation> points;
  for (const auto& source_events : cases) {
    if (source_events.size() < 2) continue;
    CaseEvents events = source_events;
    std::vector<bool> removed(events.size(), false);
    for (std::size_t length = pattern.size(); length >= 2; --length) {
      std::vector<std::size_t> active;
      active.reserve(events.size());
      for (std::size_t index = 0; index < events.size(); ++index) {
        if (!removed[index]) active.push_back(index);
      }
      struct Match {
        std::size_t start = 0;
        std::size_t offset = 0;
      };
      std::vector<Match> matches;
      for (std::size_t start = 0; start + length <= active.size(); ++start) {
        CaseEvents projected;
        projected.reserve(length);
        for (std::size_t index = 0; index < length; ++index) {
          projected.push_back(events[active[start + index]]);
        }
        const auto offset =
            first_pattern_offset(pattern, projected, 0, length, concatenate);
        if (offset != pattern.size()) matches.push_back({start, offset});
      }
      for (const auto match : matches) {
        SpectrumObservation point;
        point.case_id = events[active[match.start]].case_id;
        point.pattern_offset = match.offset;
        point.activities.assign(pattern.begin() + match.offset,
                                pattern.begin() + match.offset + length);
        point.instants.reserve(length);
        for (std::size_t index = 0; index < length; ++index) {
          point.instants.push_back(
              scaled_instant(events[active[match.start + index]], scale));
        }
        points.push_back(std::move(point));
        positions.push_back(events[active[match.start]].position);
      }
      for (const auto match : matches) {
        for (std::size_t index = 0; index + 1 < length; ++index) {
          removed[active[match.start + index]] = true;
        }
      }
      if (length == 2) break;
    }
  }
  return points;
}

// Stable by first instant, or (min_key) by the earliest instant of the
// observation: pm4py's disconnected variants sort with
// `min(points, key=timestamp)`, which an unsorted log or frame tells apart
// from the first point (round FU, observed black-box).
void stable_sort_points(std::vector<SpectrumObservation>& points, bool min_key = false) {
  const auto key = [min_key](const SpectrumObservation& point) {
    if (point.instants.empty()) return std::numeric_limits<double>::infinity();
    return min_key ? *std::min_element(point.instants.begin(), point.instants.end())
                   : point.instants.front();
  };
  std::vector<std::pair<double, std::size_t>> keys;
  keys.reserve(points.size());
  for (std::size_t index = 0; index < points.size(); ++index) keys.emplace_back(key(points[index]), index);
  std::stable_sort(keys.begin(), keys.end(), [](const auto& left, const auto& right) {
    return left.first < right.first;
  });
  std::vector<SpectrumObservation> sorted;
  sorted.reserve(points.size());
  for (const auto& entry : keys) sorted.push_back(std::move(points[entry.second]));
  points = std::move(sorted);
}

// Puts the observations in the order the frame variants collect them:
// pandas' and Polars' DATAFRAME/LAZYFRAME_DISCONNECTED gather every case's
// matches of the longest subpattern before the shorter ones (by_length), and
// each length's matches in the order of their first row in the scanned
// frame; Polars' LAZYFRAME emits its matches in that row order too (round
// FU, observed black-box).
void order_by_frame_rows(std::vector<SpectrumObservation>& points,
                         const std::vector<std::size_t>& positions, bool by_length) {
  std::vector<std::size_t> order(points.size());
  for (std::size_t index = 0; index < order.size(); ++index) order[index] = index;
  std::stable_sort(order.begin(), order.end(), [&](std::size_t left, std::size_t right) {
    if (by_length && points[left].instants.size() != points[right].instants.size())
      return points[left].instants.size() > points[right].instants.size();
    return positions[left] < positions[right];
  });
  std::vector<SpectrumObservation> sorted;
  sorted.reserve(points.size());
  for (const auto index : order) sorted.push_back(std::move(points[index]));
  points = std::move(sorted);
}

// The reference LOG variants sort the log first: events by time within each
// trace, and the traces by their first (pattern) event, ties in log order.
void sort_cases_by_first_instant(Cases& cases) {
  std::stable_sort(cases.begin(), cases.end(),
                   [](const CaseEvents& left, const CaseEvents& right) {
                     // Empty cases last; else by the exact first instant.
                     if (left.empty() || right.empty()) return !left.empty() && right.empty();
                     return left.front().order < right.front().order;
                   });
}

PerformanceSpectrum run_cases(
    Cases cases, std::vector<std::string> activities,
    PerformanceSpectrumOptions options, Component component) {
  auto spectrum = make_spectrum(activities, options);
  std::vector<SpectrumObservation> points;
  const double scale = instant_scale(component);
  const bool concatenate = component == Component::kDataframe ||
                           component == Component::kDataframeDisconnected ||
                           component == Component::kLazyframe ||
                           component == Component::kLazyframeDisconnected;
  if (options.sort_log && (component == Component::kLog ||
                           component == Component::kLogDisconnected))
    sort_cases_by_first_instant(cases);
  if (component == Component::kDataframeDisconnected) {
    std::size_t rows = 0;
    for (const auto& events : cases) rows += events.size();
    // The reference builds one shifted column per pattern step from the
    // pattern rows; with fewer rows than steps pandas refuses the frame.
    // pandas' own message (round IG).
    if (rows + 1 < activities.size())
      throw std::invalid_argument("ValueError: all arrays must be same length");
  }
  std::vector<std::size_t> positions;
  if (pair_only_disconnected(component)) {
    points = pair_disconnected_points(cases, activities, scale);
  } else if (full_disconnected(component)) {
    points = full_disconnected_points(cases, activities, scale, concatenate, positions);
  } else {
    points = connected_points(cases, activities, scale, concatenate, positions);
  }
  // The Polars variants divide each matched timestamp: a null one fails
  // (round IG, an XES upload's frame with a missing time:timestamp); an
  // unsorted log's match reads the event's key.
  for (const auto& point : points)
    for (const auto instant : point.instants)
      if (std::isnan(instant)) {
        if (component == Component::kLazyframe || component == Component::kLazyframeDisconnected)
          throw std::invalid_argument("TypeError: unsupported operand type(s) for /: 'NoneType' and 'int'");
        throw std::invalid_argument(missing_timestamp_error(options.timestamp_attribute));
      }
  const bool frame_disconnected = component == Component::kDataframeDisconnected ||
                                  component == Component::kLazyframeDisconnected;
  if (frame_disconnected || component == Component::kLazyframe)
    order_by_frame_rows(points, positions, frame_disconnected);
  stable_sort_points(points, frame_disconnected || component == Component::kLogDisconnected);
  switch (sample_policy(component)) {
    case SamplePolicy::kMidpointWithExtremes:
      spectrum.observations =
          sample_midpoint(std::move(points), options.sample_size);
      break;
    case SamplePolicy::kTable:
      spectrum.observations =
          sample_table(std::move(points), options.sample_size);
      break;
    case SamplePolicy::kPrefix:
      spectrum.observations =
          sample_prefix(std::move(points), options.sample_size);
      break;
  }
  return spectrum;
}

}  // namespace

PerformanceSpectrum run_component(
    const EventLog& log, std::vector<std::string> activities,
    PerformanceSpectrumOptions options, Component component) {
  std::set<std::string> requested(activities.begin(), activities.end());
  // The disconnected log variant reads every adjacent pair (round IN).
  auto cases = project_log(log, requested, options,
                           component == Component::kLogDisconnected ? std::size_t{2} : activities.size());
  return run_cases(std::move(cases), std::move(activities), std::move(options),
                   component);
}

PerformanceSpectrum run_component(
    const EventTable& table, std::vector<std::string> activities,
    PerformanceSpectrumOptions options, Component component) {
  std::set<std::string> requested(activities.begin(), activities.end());
  auto cases = project_table(table, requested, options, component);
  return run_cases(std::move(cases), std::move(activities), std::move(options),
                   component);
}

PerformanceSpectrum run_component(
    const EventStream& stream, std::vector<std::string> activities,
    PerformanceSpectrumOptions options, Component component) {
  auto table = stream_table(stream);
  return run_component(table, std::move(activities), std::move(options),
                       component);
}

PerformanceSpectrum run_component(
    const LazyEventTable& table, std::vector<std::string> activities,
    PerformanceSpectrumOptions options, Component component) {
  std::set<std::string> requested(activities.begin(), activities.end());
  auto cases = project_lazy_table(table, requested, options, component, activities);
  return run_cases(std::move(cases), std::move(activities), std::move(options),
                   component);
}

}  // namespace minera::performance_spectrum_detail
