#include "minera/network_analysis.hpp"

#include <algorithm>
#include <charconv>
#include <cctype>
#include <cmath>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <stdexcept>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <variant>

#include "business_hours.hpp"
#include "coded_columns.hpp"
#include "frame_cells.hpp"
#include "frame_times.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"
#include "minera/timestamp.hpp"
#include "numpy_object_sort.hpp"
#include "python_scalar.hpp"
#include "reference_activity_selector.hpp"

namespace minera {
namespace {

// Which of the links in their order are kept under the bound: the first ones,
// or those with the most events, the first of equals first.
std::vector<char> kept_links(const std::vector<std::uint64_t>& counts, const NetworkAnalysisOptions& o) {
  std::vector<char> kept(counts.size(), 0);
  if (!o.keep_busiest || counts.size() <= o.max_rows) {
    std::fill_n(kept.begin(), std::min(counts.size(), o.max_rows), char{1});
    return kept;
  }
  std::vector<std::size_t> order(counts.size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  std::ranges::nth_element(order, order.begin() + static_cast<std::ptrdiff_t>(o.max_rows), [&](std::size_t a, std::size_t b) {
    return std::tie(counts[b], a) < std::tie(counts[a], b);
  });
  for (std::size_t i = 0; i < o.max_rows; ++i) kept[order[i]] = 1;
  return kept;
}

// What an answer without every link says.
std::string cut_message(std::size_t links, const NetworkAnalysisOptions& o) {
  if (!o.keep_busiest || links <= o.max_rows) return "output safety bound applied";
  return "the " + std::to_string(o.max_rows) + " busiest of " + std::to_string(links) + " links are listed";
}


constexpr double kWeekSeconds = 7.0 * 86400.0;

std::vector<BusinessHourSlot> normalized_slots(const NetworkAnalysisOptions& o) {
  auto slots = o.business_hour_slots;
  if (slots.empty()) {
    for (int day = 0; day < 5; ++day) {
      const double start = day * 86400.0 + 7.0 * 3600.0;
      slots.push_back({start, start + 10.0 * 3600.0});
    }
  }
  for (const auto& s : slots) {
    if (!std::isfinite(s.start_seconds) || !std::isfinite(s.end_seconds) ||
        s.start_seconds < 0.0 || s.end_seconds > kWeekSeconds ||
        s.end_seconds <= s.start_seconds)
      throw std::invalid_argument("network analysis: business-hour slots must satisfy 0 <= start < end <= 604800");
  }
  std::sort(slots.begin(), slots.end(), [](const auto& a, const auto& b) {
    return std::tie(a.start_seconds, a.end_seconds) < std::tie(b.start_seconds, b.end_seconds);
  });
  std::vector<BusinessHourSlot> merged;
  for (const auto& s : slots) {
    if (!merged.empty() && merged.back().end_seconds >= s.start_seconds - 1.0)
      merged.back().end_seconds = std::max(merged.back().end_seconds, s.end_seconds);
    else merged.push_back(s);
  }
  return merged;
}

// First-class fields count only when present: an explicitly present empty
// value is a value, a missing or null one is not (pandas drops NaN keys).
const std::string* present(FirstClassAttributeState state, const std::string& text) {
  if (state == FirstClassAttributeState::kPresent ||
      (state == FirstClassAttributeState::kMissing && !text.empty()))
    return &text;
  return nullptr;
}

// The literal cell a selector names: the event attribute, then (for "case:"
// keys) the trace attribute. nullptr when there is no such literal cell.
const EventAttribute* literal_cell(const Event& e, const Trace* trace, std::string_view selector) {
  for (const auto& attribute : e.attributes)
    if (attribute.key == selector) return &attribute;
  if (trace && selector.rfind("case:", 0) == 0) {
    const auto key = selector.substr(5);
    for (const auto& attribute : trace->attributes)
      if (attribute.key == key) return &attribute;
    for (const auto& attribute : trace->attributes)
      if (attribute.key == selector) return &attribute;
  }
  return nullptr;
}

// Whether a selector names the case column. A flat adapter's case column
// keeps its header name and, as format_dataframe copies the chosen column to
// case:concept:name, is also that canonical column (as its activity, time and
// resource columns are concept:name, time:timestamp and org:resource). An
// XES trace attribute (a trace with a selected case cell) is a dataframe
// column only under its "case:" prefix, so its bare key is not a column (the
// bare "concept:name" is the activity).
bool case_selector(const Event& e, const Trace* trace, std::string_view selector) {
  if (e.case_id_source_key.empty())
    return selector == "case:concept:name" || selector == "case:id" || selector == "case_id";
  if (selector == "case:" + e.case_id_source_key) return true;
  const bool flat = !(trace && trace->case_id_attribute);
  return flat && (selector == e.case_id_source_key || selector == "case:concept:name");
}

// The first-class projection a selector names on this event, with its
// presence: a projection answers only for the field it was read from (J1).
const std::string* projection(const Event& e, const Trace* trace, std::string_view selector) {
  using detail::projection_names;
  if (projection_names(e.activity_source_key, e.activity_attribute, "concept:name", selector))
    return present(e.activity_state, e.activity);
  if (projection_names(e.timestamp_source_key, e.timestamp_attribute, "time:timestamp", selector))
    return present(e.timestamp_state, e.timestamp);
  if (projection_names(e.resource_source_key, e.resource_attribute, "org:resource", selector))
    return present(e.resource_state, e.resource);
  if (projection_names(e.lifecycle_source_key, e.lifecycle_attribute, "lifecycle:transition", selector))
    return present(e.lifecycle_state, e.lifecycle);
  if (case_selector(e, trace, selector)) return present(e.case_id_state, e.case_id);
  return nullptr;
}

// Whether the event's dataframe row has the named column at all (a present
// null still is a column).
bool has_column(const Event& e, const Trace* trace, std::string_view selector) {
  if (literal_cell(e, trace, selector)) return true;
  using detail::projection_names;
  const auto owns = [&](const std::string& source, const std::optional<EventAttribute>& cell,
                        std::string_view canonical, FirstClassAttributeState state, const std::string& text) {
    return projection_names(source, cell, canonical, selector) &&
           (state != FirstClassAttributeState::kMissing || !text.empty());
  };
  if (owns(e.activity_source_key, e.activity_attribute, "concept:name", e.activity_state, e.activity)) return true;
  if (owns(e.timestamp_source_key, e.timestamp_attribute, "time:timestamp", e.timestamp_state, e.timestamp)) return true;
  if (owns(e.resource_source_key, e.resource_attribute, "org:resource", e.resource_state, e.resource)) return true;
  if (owns(e.lifecycle_source_key, e.lifecycle_attribute, "lifecycle:transition", e.lifecycle_state, e.lifecycle)) return true;
  if (case_selector(e, trace, selector) && (e.case_id_state != FirstClassAttributeState::kMissing || !e.case_id.empty() ||
                                     (trace && trace->has_case_id())))
    return true;
  return false;
}

// The typed cell an adapter kept for the projection a selector names (the
// XES value an int, float or boolean concept:name was read from), if any.
const EventAttribute* projection_cell(const Event& e, const Trace* trace, std::string_view selector) {
  using detail::projection_names;
  const auto kept = [](const std::optional<EventAttribute>& cell) { return cell ? &*cell : nullptr; };
  if (projection_names(e.activity_source_key, e.activity_attribute, "concept:name", selector)) return kept(e.activity_attribute);
  if (projection_names(e.timestamp_source_key, e.timestamp_attribute, "time:timestamp", selector)) return kept(e.timestamp_attribute);
  if (projection_names(e.resource_source_key, e.resource_attribute, "org:resource", selector)) return kept(e.resource_attribute);
  if (projection_names(e.lifecycle_source_key, e.lifecycle_attribute, "lifecycle:transition", selector)) return kept(e.lifecycle_attribute);
  if (case_selector(e, trace, selector) && trace) return kept(trace->case_id_attribute);
  return nullptr;
}

// The Python object the selector names on this event: a literal cell as it
// is typed, else the projection's typed cell, else its text (a timestamp
// projection is a Timestamp). An empty selector is a column name like any
// other. nullopt when the value is missing (None, NaN, pd.NA, absent).
std::optional<python::Scalar> native_typed_value(const Event& e, const Trace* trace, std::string_view selector) {
  if (const auto* cell = literal_cell(e, trace, selector)) {
    auto scalar = python::from_attribute(*cell);
    if (python::is_missing(scalar)) return std::nullopt;
    return scalar;
  }
  const auto* text = projection(e, trace, selector);
  if (!text) return std::nullopt;
  if (const auto* cell = projection_cell(e, trace, selector)) {
    auto scalar = python::from_attribute(*cell);
    if (python::is_missing(scalar)) return std::nullopt;
    if (scalar.kind != python::Scalar::Kind::kText) return scalar;
  }
  if (detail::projection_names(e.timestamp_source_key, e.timestamp_attribute, "time:timestamp", selector))
    if (auto date = python::date_literal(*text)) return date;
  return python::text(*text);
}

// Reads a selector's typed cell: on the DataFrame path (CSV and XES uploads)
// the frame's column of that name (frame_cells.hpp), else the native
// selector rules above.
struct Reader {
  const EventLog* frame = nullptr;
  // The columns the frame holds cells of (round LU: the analysis reads the
  // options' columns only); a read of another throws.
  const std::set<std::string>* framed = nullptr;
  std::optional<python::Scalar> typed(const Event& e, const Trace* trace, std::string_view selector) const {
    if (frame) {
      const std::string key(selector);
      if (framed && !framed->contains(key))
        throw std::logic_error("network analysis: column '" + key + "' was not framed");
      return frame_row_scalar(*frame, *trace, e, key);
    }
    return native_typed_value(e, trace, selector);
  }
};

// The selected value as timestamp text: a Timestamp keeps the spelling it
// was read from.
std::optional<std::string> value(const Reader& reader, const Event& e, const Trace* trace, std::string_view selector) {
  const auto typed = reader.typed(e, trace, selector);
  if (!typed) return std::nullopt;
  if (typed->kind == python::Scalar::Kind::kDate) return typed->text;
  return python::str(*typed);
}

// Sort keys compare like the pandas column they come from: numbers (bool,
// int, uint, float) by exact value, datetimes by exact instant, strings
// lexically (a date-looking string is still a string), and missing values
// (None, NaN, pd.NA, an absent column value) last. Numbers and strings in one
// column cannot be ordered (Python raises TypeError).
struct SortKey {
  enum class Kind { kMissing, kNumber, kDate, kText } kind = Kind::kMissing;
  python::Scalar value;
};

SortKey sort_key(const Reader& reader, const Event& e, const Trace* trace, std::string_view selector) {
  SortKey key;
  auto typed = reader.typed(e, trace, selector);
  if (!typed) return key;
  if (python::is_number(*typed)) key.kind = SortKey::Kind::kNumber;
  else if (typed->kind == python::Scalar::Kind::kDate) key.kind = SortKey::Kind::kDate;
  else key.kind = SortKey::Kind::kText;
  key.value = std::move(*typed);
  return key;
}

std::optional<double> instant(const Reader& reader, const Event& e, const Trace* trace,
                              std::string_view selector) {
  const auto v = value(reader, e, trace, selector);
  if (!v) return std::nullopt;
  return parse_timestamp(*v);
}

// The wall clock of a timestamp text in microseconds, its offset dropped
// (the event-log path: the converted frame keeps each event's own zone).
std::optional<std::int64_t> local_wall_micros(std::string_view text) {
  const auto parsed = parse_timestamp_exact(text);
  if (!parsed) return std::nullopt;
  const std::int64_t wall = parsed->seconds + std::int64_t{parsed->offset_minutes} * 60;
  return wall * 1000000 + parsed->nanoseconds / 1000;
}

struct Ref {
  const Event* event;
  const Trace* trace;
  std::size_t index;
  SortKey sort;
};

// The column pm4py's conversion of an EventLog to a frame gives a timestamp
// key (round FO, observed black-box): Timestamps of one time zone (all naive,
// or all with one offset, "Z" and "+00:00" alike) make a date column whose
// missing cells are NaT; zones that differ make an object column whose
// missing cells are NaN floats. kOther: a key with no cell, or a cell that
// is no timestamp (the earlier rules apply).
enum class EventLogDates { kOther, kDate, kObject };

EventLogDates eventlog_dates(const EventLog& log, const Reader& reader, const std::string& key) {
  std::optional<std::pair<bool, std::int32_t>> zone;
  bool mixed = false;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) {
      const auto text = value(reader, event, &trace, key);
      if (!text) continue;
      const auto exact = parse_timestamp_exact(*text);
      if (!exact) return EventLogDates::kOther;
      const std::pair<bool, std::int32_t> own{exact->timezone_aware,
                                              exact->timezone_aware ? exact->offset_minutes : 0};
      if (!zone) zone = own;
      else if (*zone != own) mixed = true;
    }
  if (!zone) return EventLogDates::kOther;
  return mixed ? EventLogDates::kObject : EventLogDates::kDate;
}

// The relation value pandas merges on: equal keys of any numeric type join
// (1, 1.0 and True), a number and its text do not, and null-like keys (None,
// NaN, pd.NA or an absent value) join each other, unlike in grouping.
std::string relation_key(const Reader& reader, const Event& e, const Trace* trace, std::string_view selector) {
  if (const auto v = reader.typed(e, trace, selector)) return python::identity(*v);
  return std::string(1, '\0');
}

// df[[columns]] on the selected columns: every one must exist in some row
// (on the DataFrame path: be a column of the frame, `frame_keys`).
void require_columns(const EventLog& log, const NetworkAnalysisOptions& o,
                     const std::set<std::string>* frame_columns = nullptr) {
  if (log.event_count() == 0) return;
  const std::vector<std::string> selected{o.out_relation_attribute, o.in_relation_attribute,
                                          o.source_node_attribute, o.target_node_attribute,
                                          o.edge_attribute, o.sorting_attribute, o.timestamp_attribute};
  std::vector<std::string> distinct, absent;
  for (const auto& name : selected) {
    if (std::find(distinct.begin(), distinct.end(), name) != distinct.end()) continue;
    distinct.push_back(name);
    bool found = frame_columns && frame_columns->contains(name);
    for (const auto& tr : log.traces) {
      if (found || frame_columns) break;
      for (const auto& e : tr.events)
        if (has_column(e, &tr, name)) { found = true; break; }
    }
    if (!found) absent.push_back(name);
  }
  if (absent.empty()) return;
  const auto list = [](const std::vector<std::string>& names) {
    std::string out = "[";
    for (std::size_t i = 0; i < names.size(); ++i) out += (i ? ", '" : "'") + names[i] + "'";
    return out + "]";
  };
  // The reference lists the absent names in set order; native lists them in
  // selector order.
  if (absent.size() == distinct.size())
    throw std::invalid_argument("network analysis: KeyError: \"None of [Index(" + list(absent) +
                                ", dtype='str')] are in the [columns]\"");
  throw std::invalid_argument("network analysis: KeyError: \"" + list(absent) + " not in index\"");
}

// A frame column's pandas dtype as merge sees it: its name, its kind, and
// for object columns lib.infer_dtype(skipna=False) of its cells.
struct FrameDtype {
  enum class Kind { kNumber, kBool, kText, kObject, kDate } kind = Kind::kText;
  std::string name;
  std::string inferred;
};

FrameDtype frame_dtype(const EventLog& frame, const std::string& key) {
  const auto& columns = *frame.dataframe_columns;
  const bool csv = columns.csv_text;
  const auto of_type = [&](DataFrameColumnType type) {
    switch (type) {
      case DataFrameColumnType::kInt64: return FrameDtype{FrameDtype::Kind::kNumber, "int64", "integer"};
      case DataFrameColumnType::kFloat64: return FrameDtype{FrameDtype::Kind::kNumber, "float64", "floating"};
      case DataFrameColumnType::kBool: return FrameDtype{FrameDtype::Kind::kBool, "bool", "boolean"};
      case DataFrameColumnType::kString: return FrameDtype{FrameDtype::Kind::kText, "str", "string"};
      case DataFrameColumnType::kDate: return FrameDtype{FrameDtype::Kind::kDate, "datetime64[us, UTC]", "datetime64"};
      case DataFrameColumnType::kObject: return FrameDtype{FrameDtype::Kind::kObject, "object", ""};
    }
    return FrameDtype{};
  };
  FrameDtype dtype;
  bool found = false;
  if (key == "concept:name" || key == "case:concept:name") {
    dtype = {FrameDtype::Kind::kText, csv ? "string" : "str", "string"};
    found = true;
  } else if (key == "@@index" || key == "@@case_index") {
    dtype = of_type(DataFrameColumnType::kInt64);
    found = true;
  } else if (key == "time:timestamp" && !csv) {
    dtype = of_type(DataFrameColumnType::kDate);
    found = true;
  }
  for (const auto& column : columns.columns)
    if (!found && column.key == key) {
      dtype = of_type(column.type);
      found = true;
    }
  if (!found && key.starts_with("case:"))
    for (const auto& column : columns.trace_columns)
      if (!found && "case:" + column.key == key) {
        dtype = of_type(column.type);
        found = true;
      }
  if (!found && csv) dtype = of_type(columns.activity_type);  // the activity under its own header
  else if (!found) dtype = {FrameDtype::Kind::kText, "str", "string"};
  // read_csv keeps a bool column with a missing cell as objects.
  if (dtype.kind == FrameDtype::Kind::kBool)
    for (const auto& trace : frame.traces)
      for (const auto& event : trace.events)
        if (!frame_row_scalar(frame, trace, event, key)) dtype = of_type(DataFrameColumnType::kObject);
  if (dtype.kind != FrameDtype::Kind::kObject) return dtype;
  bool ints = false, floats = false, other = false, bools = false, texts = false, missing = false;
  std::size_t rows = 0;
  for (const auto& trace : frame.traces)
    for (const auto& event : trace.events) {
      ++rows;
      const auto value = frame_row_scalar(frame, trace, event, key);
      if (!value) missing = true;
      else if (value->kind == python::Scalar::Kind::kInt) ints = true;
      else if (value->kind == python::Scalar::Kind::kFloat) floats = true;
      else if (value->kind == python::Scalar::Kind::kBool) bools = true;
      else if (value->kind == python::Scalar::Kind::kText) texts = true;
      else other = true;
    }
  if (rows == 0) dtype.inferred = "empty";
  else if (ints) dtype.inferred = (bools || texts || other) ? "mixed-integer"
                                  : floats ? "mixed-integer-float"
                                  : missing ? "integer-na" : "integer";
  else if (bools && !floats && !texts && !other && !missing) dtype.inferred = "boolean";
  else if (texts && !floats && !bools && !other && !missing) dtype.inferred = "string";
  else if (!bools && !texts && !other) dtype.inferred = "floating";
  else dtype.inferred = "mixed";
  return dtype;
}

// pandas' merge check of the relation columns (left the out column, right
// the in column; observed black-box): datetimes merge only with datetimes,
// numbers with numbers and bools, bools with anything else but datetimes,
// text and objects with each other, and a number with text or an object
// only when neither infers as string-like.
void require_mergeable(const EventLog& frame, const std::string& out, const std::string& in) {
  const auto left = frame_dtype(frame, out);
  const auto right = frame_dtype(frame, in);
  using Kind = FrameDtype::Kind;
  const auto raise = [&] {
    throw std::invalid_argument("network analysis: ValueError: You are trying to merge on " + left.name +
                                " and " + right.name + " columns for key '" + out +
                                "'. If you wish to proceed you should use pd.concat");
  };
  if (left.name == right.name) return;
  const bool left_number = left.kind == Kind::kNumber || left.kind == Kind::kBool;
  const bool right_number = right.kind == Kind::kNumber || right.kind == Kind::kBool;
  const bool left_object = left.kind == Kind::kText || left.kind == Kind::kObject;
  const bool right_object = right.kind == Kind::kText || right.kind == Kind::kObject;
  if (left_number && right_number) return;
  if ((left_object && right.kind == Kind::kBool) || (left.kind == Kind::kBool && right_object)) return;
  if ((left_object && right_number) || (left_number && right_object)) {
    const auto in_list = [](const std::string& inferred, std::initializer_list<const char*> list) {
      for (const auto* item : list)
        if (inferred == item) return true;
      return false;
    };
    const auto boolish = [&](const std::string& t) { return in_list(t, {"integer", "mixed-integer", "boolean", "empty"}); };
    const auto stringish = [&](const std::string& t) { return in_list(t, {"string", "unicode", "mixed", "bytes", "empty"}); };
    if (boolish(left.inferred) && boolish(right.inferred)) return;
    if (stringish(left.inferred) != stringish(right.inferred)) raise();
    return;
  }
  if ((left.kind == Kind::kDate) != (right.kind == Kind::kDate)) raise();
}

// The durations pandas takes from the joined frame's timestamp columns
// (target minus source) whatever the performance flag, observed black-box:
// a bool column cannot be subtracted; a text or object column subtracts cell
// by cell where both cells are present, so the first such pair Python cannot
// subtract is the error; and a result of no dates has no .dt accessor.
void require_timestamp_column(const EventLog& frame, const Reader& reader, const std::string& key,
                              const std::vector<Ref>& refs, const std::vector<const Ref*>& successors) {
  const auto dtype = frame_dtype(frame, key);
  if (dtype.kind == FrameDtype::Kind::kDate) return;
  if (dtype.kind == FrameDtype::Kind::kBool)
    throw std::invalid_argument(
        "network analysis: TypeError: numpy boolean subtract, the `-` operator, is not supported, use the "
        "bitwise_xor, the `^` operator, or the logical_xor function instead.");
  if (dtype.kind == FrameDtype::Kind::kText || dtype.kind == FrameDtype::Kind::kObject)
    for (std::size_t i = 0; i < refs.size(); ++i) {
      if (!successors[i]) continue;
      const auto source = reader.typed(*refs[i].event, refs[i].trace, key);
      const auto target = reader.typed(*successors[i]->event, successors[i]->trace, key);
      if (!source || !target || python::is_missing(*source) || python::is_missing(*target)) continue;
      using Kind = python::Scalar::Kind;
      if (python::is_number(*target) && python::is_number(*source)) continue;
      if (target->kind == Kind::kDate && source->kind == Kind::kDate) continue;
      if (target->kind == Kind::kDate && source->kind == Kind::kInt)
        throw std::invalid_argument(
            "network analysis: TypeError: Addition/subtraction of integers and integer-arrays with Timestamp is "
            "no longer supported.  Instead of adding/subtracting `n`, use `n * obj.freq`");
      throw std::invalid_argument("network analysis: TypeError: unsupported operand type(s) for -: '" +
                                  python::type_name(*target) + "' and '" + python::type_name(*source) + "'");
    }
  throw std::invalid_argument("network analysis: AttributeError: Can only use .dt accessor with datetimelike values");
}

// The business-hour durations of the joined rows (observed black-box). On
// the DataFrame path pandas applies, row by row in the joined order, the
// source cell's .replace(tzinfo=None) and then the target's: a str fails
// ("takes no keyword arguments"), any other non-date has no attribute
// 'replace', and a NaT fails in BusinessHours afterwards. The wall clocks
// are the frame's (UTC) dates truncated to microseconds. On the event-log
// path each timestamp keeps its own wall clock and a pair without two
// readable timestamps has no duration. Either way a join of no rows cannot
// take the applied (empty) frame as its column, performance or not.
std::vector<std::optional<double>> business_durations(const EventLog& log, const Reader& reader, const std::string& key,
                                                      const std::vector<Ref>& refs,
                                                      const std::vector<const Ref*>& successors,
                                                      const std::vector<BusinessHourSlot>& slots) {
  if (std::none_of(successors.begin(), successors.end(), [](const Ref* ref) { return ref != nullptr; }))
    throw std::invalid_argument(
        "network analysis: ValueError: Cannot set a DataFrame with multiple columns to the single column "
        "@@timestamp_diff");
  std::vector<std::optional<double>> durations(refs.size());
  if (!reader.frame) {
    // Round FO: pm4py converts the EventLog to a frame first, so a missing
    // timestamp is a NaT in a date column (BusinessHours then fails on it)
    // and a NaN float in an object column (no .replace), in the joined order.
    const auto dates = eventlog_dates(log, reader, key);
    const auto wall = [&](const Ref& ref) -> std::optional<std::int64_t> {
      const auto text = value(reader, *ref.event, ref.trace, key);
      if (!text && dates == EventLogDates::kObject)
        throw std::invalid_argument("network analysis: AttributeError: 'float' object has no attribute 'replace'");
      return text ? local_wall_micros(*text) : std::nullopt;
    };
    for (std::size_t i = 0; i < refs.size(); ++i) {
      if (!successors[i]) continue;
      const auto from = wall(refs[i]);
      const auto to = wall(*successors[i]);
      if ((!from || !to) && dates != EventLogDates::kOther)
        throw std::invalid_argument("network analysis: ValueError: cannot convert float NaN to integer");
      if (from && to) durations[i] = detail::business_elapsed_seconds_microseconds(*from, *to, slots);
    }
    return durations;
  }
  const bool date_column = frame_dtype(log, key).kind == FrameDtype::Kind::kDate;
  const auto wall = [&](const Ref& ref) -> std::optional<std::int64_t> {
    using Kind = python::Scalar::Kind;
    const auto cell = reader.typed(*ref.event, ref.trace, key);
    if (!cell || python::is_missing(*cell)) {
      if (date_column) return std::nullopt;  // NaT
      throw std::invalid_argument("network analysis: AttributeError: '" +
                                  std::string(cell ? python::type_name(*cell) : "float") +
                                  "' object has no attribute 'replace'");
    }
    if (cell->kind == Kind::kDate)
      return (cell->date.seconds + std::int64_t{cell->date.offset_minutes} * 60) * 1000000 +
             cell->date.nanoseconds / 1000;
    if (cell->kind == Kind::kText)
      throw std::invalid_argument("network analysis: TypeError: str.replace() takes no keyword arguments");
    throw std::invalid_argument("network analysis: AttributeError: '" + python::type_name(*cell) +
                                "' object has no attribute 'replace'");
  };
  for (std::size_t i = 0; i < refs.size(); ++i) {
    if (!successors[i]) continue;
    const auto from = wall(refs[i]);
    const auto to = wall(*successors[i]);
    if (!from || !to) throw std::invalid_argument("network analysis: ValueError: cannot convert float NaN to integer");
    durations[i] = detail::business_elapsed_seconds_microseconds(*from, *to, slots);
  }
  return durations;
}

// The analysis on the frame's columns as numbers (coded_columns.hpp, round
// PM): the frame took 700 bytes an event, and the analysis two rows of keys and
// a reference beside each, so 6.8 million events were refused. nullopt where
// the columns are not plain enough (several relations, no times, values Python
// cannot put in order): the frame is read then, as before.
std::optional<NetworkAnalysisResult> coded_network_analysis(const EventLog& log, const NetworkAnalysisOptions& o,
                                                            const std::set<std::string>& selected,
                                                            const std::vector<BusinessHourSlot>& slots) {
  using detail::CodedColumn;
  if (log.event_count() == 0 || o.out_relation_attribute != o.in_relation_attribute) return std::nullopt;
  const auto coded = detail::coded_columns(log, selected);
  if (!coded) return std::nullopt;
  const auto& relation = coded->at(o.out_relation_attribute);
  const auto& times = coded->at(o.timestamp_attribute);
  const auto& sorting = coded->at(o.sorting_attribute);
  const CodedColumn* const group_columns[] = {&coded->at(o.source_node_attribute), &coded->at(o.target_node_attribute),
                                              &coded->at(o.edge_attribute)};
  if (relation.times || !times.times || !sorting.one_kind || sorting.cases) return std::nullopt;
  for (const auto* column : group_columns)
    if (column->times || column->cases) return std::nullopt;

  NetworkAnalysisResult result;
  result.variant = o.variant;
  result.diagnostics.trace_count = log.trace_count();
  result.diagnostics.event_count = coded->rows;
  const auto rows = detail::sorted_rows(*coded, sorting);
  // Each row's successor: the next one of its relation, a missing relation
  // being one of its own (relation_key).
  constexpr auto kNone = std::numeric_limits<std::uint32_t>::max();
  std::vector<std::uint32_t> successors(rows.size(), kNone);  // by place in the order, a row
  bool linked = false;
  {
    const std::size_t relations = relation.cases ? coded->case_rows.size() : relation.values.size() + 1;
    std::vector<std::uint32_t> next(relations, kNone);
    for (std::size_t i = rows.size(); i-- > 0;) {
      const auto code = relation.codes[rows[i]];
      auto& following = next[code == CodedColumn::kMissing ? relations - 1 : code];
      successors[i] = following;
      linked = linked || following != kNone;
      following = rows[i];
    }
  }
  if (o.business_hours) {
    // As business_durations: a join of no rows, then a missing time on one.
    if (!linked)
      throw std::invalid_argument(
          "network analysis: ValueError: Cannot set a DataFrame with multiple columns to the single column "
          "@@timestamp_diff");
    if (times.missing)
      for (std::size_t i = 0; i < rows.size(); ++i)
        if (successors[i] != kNone && (times.instants[rows[i]] == CodedColumn::kNoTime ||
                                       times.instants[successors[i]] == CodedColumn::kNoTime))
          throw std::invalid_argument("network analysis: ValueError: cannot convert float NaN to integer");
  }
  const auto duration = [&](std::uint32_t from, std::uint32_t to) {
    const auto start = times.instants[from], end = times.instants[to];
    if (start == CodedColumn::kNoTime || end == CodedColumn::kNoTime) return std::numeric_limits<double>::quiet_NaN();
    const auto a = detail::coded_instant(start), b = detail::coded_instant(end);
    if (!o.business_hours) return frame_times::total_seconds(a, b);
    const auto wall = [](const ParsedExactTimestamp& date) {
      return date.seconds * 1000000 + static_cast<std::int64_t>(date.nanoseconds) / 1000;
    };
    return detail::business_elapsed_seconds_microseconds(wall(a), wall(b), slots);
  };
  // The links by source, target and edge, in the order they first come.
  struct Edge {
    std::uint32_t source, target, activity;
    std::uint64_t count = 0;
    std::vector<double> performance;
  };
  std::vector<Edge> edges;
  std::unordered_map<std::uint64_t, std::unordered_map<std::uint32_t, std::uint32_t>> places;
  for (std::size_t i = 0; i < rows.size(); ++i) {
    if (successors[i] == kNone) continue;
    const auto from = rows[i], to = successors[i];
    const auto source = group_columns[0]->codes[from], target = group_columns[1]->codes[to];
    const auto activity = group_columns[2]->codes[o.edge_reference == NetworkAnalysisEdgeReference::kOut ? from : to];
    if (source == CodedColumn::kMissing || target == CodedColumn::kMissing || activity == CodedColumn::kMissing) continue;
    ++result.diagnostics.link_count;
    const auto [at, added] = places[std::uint64_t{source} << 32 | target].try_emplace(
        activity, static_cast<std::uint32_t>(edges.size()));
    if (added) edges.push_back({source, target, activity, 0, {}});
    auto& edge = edges[at->second];
    ++edge.count;
    if (!o.include_performance) continue;
    if (result.diagnostics.performance_value_count >= o.max_values) {
      result.diagnostics.output_truncated = true;
      continue;
    }
    edge.performance.push_back(duration(from, to));
    ++result.diagnostics.performance_value_count;
  }
  // pandas' groupby over the different links, each standing for all alike it.
  // Where every column has values of one kind, their order is the groups'.
  std::vector<std::uint32_t> order(edges.size());
  std::iota(order.begin(), order.end(), std::uint32_t{0});
  if (std::ranges::all_of(group_columns, [](const auto* column) { return column->one_kind; })) {
    const auto source = group_columns[0]->ranks(), target = group_columns[1]->ranks(), activity = group_columns[2]->ranks();
    std::ranges::sort(order, {}, [&](std::uint32_t i) {
      return std::tuple{source[edges[i].source], target[edges[i].target], activity[edges[i].activity]};
    });
  } else {
    std::vector<std::vector<python::Scalar>> keys;
    keys.reserve(edges.size());
    for (const auto& edge : edges)
      keys.push_back({group_columns[0]->values[edge.source], group_columns[1]->values[edge.target],
                      group_columns[2]->values[edge.activity]});
    std::vector<python::Group> groups;
    try {
      groups = python::groupby(keys);
    } catch (const python::TypeError&) {
      return std::nullopt;
    }
    order.clear();
    for (const auto& group : groups) {
      if (group.rows.size() != 1) return std::nullopt;
      order.push_back(static_cast<std::uint32_t>(group.rows.front()));
    }
  }
  std::vector<std::uint64_t> counts;
  for (const auto i : order) counts.push_back(edges[i].count);
  const auto kept = kept_links(counts, o);
  if (order.size() > o.max_rows) result.diagnostics.output_truncated = true;
  for (std::size_t at = 0; at < order.size(); ++at) {
    if (!kept[at]) continue;
    const auto i = order[at];
    auto& edge = edges[i];
    result.edges.push_back({python::str(group_columns[0]->values[edge.source]),
                            python::str(group_columns[1]->values[edge.target]),
                            python::str(group_columns[2]->values[edge.activity]), edge.count, std::move(edge.performance)});
  }
  result.diagnostics.row_count = result.edges.size();
  result.diagnostics.computed = true;
  result.diagnostics.message = result.diagnostics.output_truncated ? cut_message(edges.size(), o)
                               : result.edges.empty()              ? "no links"
                                                                   : "ok";
  return result;
}

}  // namespace

NetworkAnalysisResult discover_network_analysis(const EventLog& input, const NetworkAnalysisOptions& o) {
  if (o.variant != NetworkAnalysisVariant::kDataframe)
    throw std::invalid_argument("network_analysis_variant must be dataframe");
  if (o.edge_reference != NetworkAnalysisEdgeReference::kOut &&
      o.edge_reference != NetworkAnalysisEdgeReference::kIn)
    throw std::invalid_argument("network analysis edge_reference must be _out or _in");
  if (o.max_rows == 0 || o.max_rows > 1000000) throw std::invalid_argument("network analysis max_rows safety bound exceeded");
  if (o.max_values == 0 || o.max_values > 10000000) throw std::invalid_argument("network analysis max_values safety bound exceeded");
  // A log read on the DataFrame path (CSV and XES uploads) is read as pm4py
  // reads its frame: selectors are column names (no org:resource alias),
  // cells are typed (dates in UTC), and pandas' merge and duration rules
  // apply to the columns' dtypes.
  std::optional<EventLog> frame_storage;
  std::set<std::string> frame_columns;
  // Only the columns the options name are framed (Road Traffic Fines' whole
  // frame took 4.4 s and 2.9 GB; round LU).
  const std::set<std::string> framed{o.sorting_attribute,     o.timestamp_attribute,
                                     o.source_node_attribute, o.target_node_attribute,
                                     o.edge_attribute,        o.out_relation_attribute,
                                     o.in_relation_attribute};
  Reader reader;
  if (input.dataframe_columns) {
    frame_columns = detail::frame_keys_of_log(input);
    require_columns(input, o, &frame_columns);
    const auto slots = o.business_hours ? normalized_slots(o) : std::vector<BusinessHourSlot>{};
    if (auto coded = coded_network_analysis(input, o, framed, slots)) return std::move(*coded);
    frame_storage = dataframe_frame_event_log(input, framed);
    reader.frame = &*frame_storage;
    reader.framed = &framed;
  }
  const EventLog& log = reader.frame ? *reader.frame : input;
  if (!reader.frame) require_columns(log, o, nullptr);
  const auto slots = o.business_hours ? normalized_slots(o) : std::vector<BusinessHourSlot>{};
  NetworkAnalysisResult result;
  result.variant = o.variant;
  result.diagnostics.trace_count = log.trace_count();
  result.diagnostics.event_count = log.event_count();
  std::vector<Ref> refs;
  refs.reserve(log.event_count());
  std::size_t position = 0;
  // The frame's rows in its row order (an XES upload's file order, round BF).
  for (const auto& row : frame_rows(log))
    refs.push_back({&row.event, &row.trace, position++, sort_key(reader, row.event, &row.trace, o.sorting_attribute)});
  // sort_values on the object column (pandas' nargsort): numpy's default
  // quicksort argsorts the non-missing values, so equal keys come out in its
  // partition order (from 17 values on, not input order), then the missing
  // ones follow in input order. The first pair it cannot compare is the
  // error.
  std::vector<std::size_t> present, missing;
  for (std::size_t i = 0; i < refs.size(); ++i)
    (refs[i].sort.kind == SortKey::Kind::kMissing ? missing : present).push_back(i);
  std::vector<std::size_t> order;
  try {
    order = detail::numpy_object_quick_argsort(present.size(), [&](std::size_t a, std::size_t b) {
      return python::compare(refs[present[a]].sort.value, refs[present[b]].sort.value);
    });
  } catch (const python::TypeError& error) {
    // An XES object column names its dates datetime.datetime (round BC).
    throw std::invalid_argument(
        "network analysis: TypeError: " +
        column_type_error(error.what(), reader.frame ? frame_column_type(log, o.sorting_attribute) : std::nullopt));
  }
  std::vector<Ref> sorted;
  sorted.reserve(refs.size());
  for (const auto i : order) sorted.push_back(std::move(refs[present[i]]));
  for (const auto i : missing) sorted.push_back(std::move(refs[i]));
  refs = std::move(sorted);
  for (std::size_t i = 0; i < refs.size(); ++i) refs[i].index = i;
  // The merge checks follow the sort: a sorting column pandas cannot order
  // fails first (review AY1-2).
  if (reader.frame && log.event_count() != 0) {
    // format_dataframe's @@index is a second column of that name beside
    // the one the merge adds.
    for (const auto* relation : {&o.out_relation_attribute, &o.in_relation_attribute})
      if (*relation == "@@index" && log.dataframe_columns->csv_text)
        throw std::invalid_argument("network analysis: ValueError: The column label '@@index' is not unique.");
    require_mergeable(log, o.out_relation_attribute, o.in_relation_attribute);
  }
  std::vector<const Ref*> successors(refs.size(), nullptr);
  std::map<std::string, const Ref*> next_by_relation;
  for (std::size_t i = refs.size(); i-- > 0;) {
    const auto out = relation_key(reader, *refs[i].event, refs[i].trace, o.out_relation_attribute);
    const auto target = next_by_relation.find(out);
    if (target != next_by_relation.end()) successors[i] = target->second;
    next_by_relation[relation_key(reader, *refs[i].event, refs[i].trace, o.in_relation_attribute)] = &refs[i];
  }
  const auto business = o.business_hours
      ? business_durations(log, reader, o.timestamp_attribute, refs, successors, slots)
      : std::vector<std::optional<double>>{};
  // Each link is a row of the joined frame; the edges are its groupby over
  // (source, target, edge), with pandas' typed key identity and labels.
  struct Link {
    std::optional<double> duration;
  };
  std::vector<std::vector<python::Scalar>> keys;
  std::vector<Link> links;
  // The analysis numbers the sorted rows in its own @@index column, which on
  // a CSV upload replaces format_dataframe's (observed black-box).
  const bool own_index = reader.frame && log.dataframe_columns->csv_text;
  const auto typed = [&](const Ref& ref, const std::string& selector) -> std::optional<python::Scalar> {
    if (own_index && selector == "@@index") return python::integer(static_cast<std::int64_t>(ref.index));
    return reader.typed(*ref.event, ref.trace, selector);
  };
  for (std::size_t source_index = 0; source_index < refs.size(); ++source_index) {
    const auto& source = refs[source_index];
    const auto source_node = typed(source, o.source_node_attribute);
    if (!source_node) continue;
    const Ref* target = successors[source_index];
    if (!target) continue;
    const auto target_node = typed(*target, o.target_node_attribute);
    const auto& edge_event = o.edge_reference == NetworkAnalysisEdgeReference::kOut ? source : *target;
    const auto edge_value = typed(edge_event, o.edge_attribute);
    if (!target_node || !edge_value) continue;
    keys.push_back({*source_node, *target_node, *edge_value});
    Link link;
    ++result.diagnostics.link_count;
    if (o.include_performance) {
      std::optional<double> duration;
      if (o.business_hours) {
        duration = business[source_index];
      } else {
        const auto st = instant(reader, *source.event, source.trace, o.timestamp_attribute);
        const auto tt = instant(reader, *target->event, target->trace, o.timestamp_attribute);
        // A NaT on either side of the joined row is pandas' NaN difference,
        // which stays in the edge's list (review AY1-3).
        duration = st && tt ? *tt - *st : std::numeric_limits<double>::quiet_NaN();
        // The frame's dates subtract exactly, as Timedelta.total_seconds.
        if (duration && reader.frame) {
          const auto from = reader.typed(*source.event, source.trace, o.timestamp_attribute);
          const auto to = reader.typed(*target->event, target->trace, o.timestamp_attribute);
          if (from && to && from->kind == python::Scalar::Kind::kDate && to->kind == python::Scalar::Kind::kDate)
            duration = frame_times::total_seconds(from->date, to->date);
        } else if (duration && std::isfinite(*duration)) {
          // Round FO: so do the dates of the frame pm4py converts an
          // EventLog to (the exact instants, not their nearest doubles).
          const auto from_text = value(reader, *source.event, source.trace, o.timestamp_attribute);
          const auto to_text = value(reader, *target->event, target->trace, o.timestamp_attribute);
          const auto from = from_text ? parse_timestamp_exact(*from_text) : std::nullopt;
          const auto to = to_text ? parse_timestamp_exact(*to_text) : std::nullopt;
          if (from && to) duration = frame_times::total_seconds(*from, *to);
        }
      }
      if (duration) {
        if (result.diagnostics.performance_value_count < o.max_values) {
          link.duration = *duration;
          ++result.diagnostics.performance_value_count;
        } else if (result.diagnostics.performance_value_count >= o.max_values) result.diagnostics.output_truncated = true;
      }
    }
    links.push_back(link);
  }
  if (reader.frame && log.event_count() != 0 && !o.business_hours)
    require_timestamp_column(log, reader, o.timestamp_attribute, refs, successors);
  // Round FO: an EventLog whose timestamps differ in time zone converts to
  // an object column, whose differences have no .dt accessor either.
  if (!reader.frame && !o.business_hours &&
      eventlog_dates(log, reader, o.timestamp_attribute) == EventLogDates::kObject)
    throw std::invalid_argument("network analysis: AttributeError: Can only use .dt accessor with datetimelike values");
  std::vector<python::Group> groups;
  try {
    groups = python::groupby(keys);
  } catch (const python::TypeError& error) {
    // Only an object column mixes dates with other cells, and an XES one
    // holds them as datetime.datetime (round BC, observed black-box).
    std::optional<DataFrameColumnType> type;
    if (reader.frame)
      for (const auto* key : {&o.source_node_attribute, &o.target_node_attribute, &o.edge_attribute})
        if (frame_column_type(log, *key) == DataFrameColumnType::kObject) type = DataFrameColumnType::kObject;
    throw std::invalid_argument("network analysis: TypeError: " + column_type_error(error.what(), type));
  }
  std::vector<std::uint64_t> counts;
  for (const auto& group : groups) counts.push_back(group.rows.size());
  const auto kept = kept_links(counts, o);
  if (groups.size() > o.max_rows) result.diagnostics.output_truncated = true;
  for (std::size_t at = 0; at < groups.size(); ++at) {
    if (!kept[at]) continue;
    const auto& group = groups[at];
    NetworkAnalysisEdge edge{python::str(group.labels[0]), python::str(group.labels[1]), python::str(group.labels[2]), 0, {}};
    for (const auto row : group.rows) {
      ++edge.count;
      if (links[row].duration) edge.performance.push_back(*links[row].duration);
    }
    result.edges.push_back(std::move(edge));
  }
  result.diagnostics.row_count = result.edges.size();
  result.diagnostics.computed = true;
  result.diagnostics.message = result.diagnostics.output_truncated ? cut_message(groups.size(), o) : (result.edges.empty() ? "no links" : "ok");
  return result;
}

}  // namespace minera
