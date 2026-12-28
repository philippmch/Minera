#include "minera/dataframe_columns.hpp"
#include "minera/blank_starts.hpp"
#include "dataframe_frame_in_place.hpp"
#include "key_places.hpp"
#include "parallel_parts.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/timestamp.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

namespace minera {

namespace {
thread_local bool g_blank_starts_at_end = false;
}  // namespace

BlankStartsAtEndScope::BlankStartsAtEndScope() : previous_(g_blank_starts_at_end) { g_blank_starts_at_end = true; }
BlankStartsAtEndScope::~BlankStartsAtEndScope() { g_blank_starts_at_end = previous_; }
bool blank_starts_at_end() { return g_blank_starts_at_end; }

namespace {

// The Python type a typed (XES) value has in the frame.
enum class CellType { kInt, kFloat, kBool, kString, kDate, kOther };

CellType cell_type(const EventAttribute& value) {
  if (value.is_null || value.container != AttributeContainerKind::kScalar ||
      !value.children.empty() || value.scalar_wrapper || value.scalar_children_list)
    return CellType::kOther;
  if (std::holds_alternative<std::int64_t>(value.typed_value) ||
      std::holds_alternative<std::uint64_t>(value.typed_value))
    return CellType::kInt;
  if (std::holds_alternative<double>(value.typed_value)) return CellType::kFloat;
  if (std::holds_alternative<bool>(value.typed_value)) return CellType::kBool;
  if (std::holds_alternative<NativeDate>(value.typed_value)) return CellType::kDate;
  switch (value.kind) {
    case AttributeKind::kInt: return CellType::kInt;
    case AttributeKind::kFloat: return CellType::kFloat;
    case AttributeKind::kBoolean: return CellType::kBool;
    case AttributeKind::kDate: return CellType::kDate;
    case AttributeKind::kString:
    case AttributeKind::kId: return CellType::kString;
    default: return CellType::kOther;
  }
}

// The first-class fields an XES event keeps out of its attribute list (the
// selected key's original attribute and its state).
struct Selected {
  const std::optional<EventAttribute>* attribute;
  FirstClassAttributeState state;
};

std::array<Selected, 2> optional_fields(const Event& event) {
  return {Selected{&event.resource_attribute.as_optional(), event.resource_state},
          Selected{&event.lifecycle_attribute.as_optional(), event.lifecycle_state}};
}

// The value an event holds for `key` in the frame: its last attribute of
// that key (a dict keeps the last), else a selected first-class field.
// `found` is that attribute, or null.
std::optional<EventAttribute> xes_value(const Event& event, const std::string& key, const EventAttribute* found) {
  std::optional<EventAttribute> result;
  if (found) {
    result = *found;
  } else {
    for (const auto& field : optional_fields(event)) {
      if (!*field.attribute || (*field.attribute)->key != key ||
          field.state == FirstClassAttributeState::kMissing)
        continue;
      result = **field.attribute;
      if (field.state == FirstClassAttributeState::kNull) result->is_null = true;
    }
  }
  if (!result) return std::nullopt;
  if (result->first_class_role != FirstClassAttributeRole::kNone &&
      result->first_class_state == FirstClassAttributeState::kMissing)
    return std::nullopt;
  if (result->first_class_state == FirstClassAttributeState::kNull) result->is_null = true;
  result->key = key;
  result->first_class_role = FirstClassAttributeRole::kNone;
  result->first_class_state = FirstClassAttributeState::kMissing;
  result->first_class_source_key.clear();
  return result;
}

std::optional<EventAttribute> xes_value(const Event& event, const std::string& key) {
  const EventAttribute* found = nullptr;
  for (const auto& attribute : event.attributes)
    if (attribute.key == key && attribute.first_class_role != FirstClassAttributeRole::kCaseId)
      found = &attribute;
  return xes_value(event, key, found);
}

EventAttribute float_cell(const std::string& key, double value) {
  EventAttribute cell{key, reference_csv_float_text(value), AttributeKind::kFloat};
  cell.typed_value = value;
  return cell;
}

// A missing cell: NaN (a float), or NaT in a date column. NaT is neither a
// string nor a number to the default feature selection (pm4py leaves a date
// column with gaps out), and its category is "NaT".
EventAttribute missing_cell(const DataFrameColumn& column) {
  if (column.type == DataFrameColumnType::kDate)
    return EventAttribute{column.key, "NaT", AttributeKind::kDate};
  // NaN's text written once (round LU: once a gap, a tenth of framing a
  // sparse log).
  static const EventAttribute nan_cell = float_cell("", std::numeric_limits<double>::quiet_NaN());
  EventAttribute cell = nan_cell;
  cell.key = column.key;
  return cell;
}

}  // namespace

// A CSV timestamp as format_dataframe's to_datetime(utc=True) holds it: the
// UTC instant, printed with "+00:00" (nullopt when the text is no instant).
std::optional<EventAttribute> csv_utc_date_cell(const std::string& key, const std::string& text) {
  const auto exact = parse_timestamp_exact(text);
  if (!exact) return std::nullopt;
  std::int64_t days = exact->seconds / 86400;
  std::int64_t rest = exact->seconds % 86400;
  if (rest < 0) {
    rest += 86400;
    --days;
  }
  // Civil date from days since 1970-01-01 (H. Hinnant's algorithm).
  const std::int64_t z = days + 719468;
  const std::int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const std::int64_t doe = z - era * 146097;
  const std::int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const std::int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const std::int64_t mp = (5 * doy + 2) / 153;
  const std::int64_t day = doy - (153 * mp + 2) / 5 + 1;
  const std::int64_t month = mp < 10 ? mp + 3 : mp - 9;
  const std::int64_t year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  if (year < 1 || year > 9999) return std::nullopt;
  // Written digit by digit (round LU: snprintf was a fifth of framing a
  // date column).
  char buffer[48];
  std::size_t size = 0;
  const auto digits = [&](std::uint64_t number, int width) {
    for (int i = width - 1; i >= 0; --i) {
      buffer[size + static_cast<std::size_t>(i)] = static_cast<char>('0' + number % 10);
      number /= 10;
    }
    size += static_cast<std::size_t>(width);
  };
  const auto put = [&](char c) { buffer[size++] = c; };
  digits(static_cast<std::uint64_t>(year), 4);
  put('-');
  digits(static_cast<std::uint64_t>(month), 2);
  put('-');
  digits(static_cast<std::uint64_t>(day), 2);
  put('T');
  digits(static_cast<std::uint64_t>(rest / 3600), 2);
  put(':');
  digits(static_cast<std::uint64_t>(rest / 60 % 60), 2);
  put(':');
  digits(static_cast<std::uint64_t>(rest % 60), 2);
  if (exact->nanoseconds != 0) {
    put('.');
    if (exact->nanoseconds % 1000 == 0) digits(exact->nanoseconds / 1000, 6);
    else digits(exact->nanoseconds, 9);
  }
  for (const char c : std::string_view("+00:00")) put(c);
  std::string value(buffer, size);
  EventAttribute cell{key, value, AttributeKind::kDate};
  cell.typed_value = NativeDate{value};
  return cell;
}

namespace {

// A CSV event's cell in `column`; `text` is what its attributes hold there (the
// last filled one of the column's key), read by a column without a role only.
std::optional<EventAttribute> csv_value(const Event& event, const DataFrameColumn& column, const std::string* text) {
  if (column.role == FirstClassAttributeRole::kCaseId)
    return event.has_case_id() && event.case_id_state != FirstClassAttributeState::kNull
               ? std::optional(csv_dataframe_cell(column, event.case_id))
               : std::nullopt;
  if (column.role == FirstClassAttributeRole::kTimestamp) {
    if (!event.has_timestamp() || event.timestamp_state == FirstClassAttributeState::kNull)
      return std::nullopt;
    return csv_utc_date_cell(column.key, event.timestamp);
  }
  if (column.role != FirstClassAttributeRole::kNone) text = nullptr;
  if (column.role == FirstClassAttributeRole::kResource) {
    if (event.resource_state == FirstClassAttributeState::kPresent && !event.resource.empty())
      text = &event.resource;
  } else if (column.role == FirstClassAttributeRole::kLifecycle) {
    if (event.lifecycle_state == FirstClassAttributeState::kPresent && !event.lifecycle.empty())
      text = &event.lifecycle;
  }
  if (!text) return std::nullopt;
  return csv_dataframe_cell(column, *text);
}

}  // namespace

namespace {

// The cells one frame column holds, for pandas' dtype inference.
struct SeenColumn {
  std::size_t order = 0;
  std::size_t count = 0;
  bool types[6] = {};
  // Ints above INT64_MAX and below zero: pandas keeps such a column of
  // Python ints as objects, with or without gaps or floats (observed).
  bool above_int64 = false;
  bool negative = false;
  bool nan = false;  // a float NaN cell (no kind of its own)
  std::size_t none = 0;  // valueless cells (None)
  // Round IS (observed black-box): pandas' object inference reads the rows
  // in order and gives up on ints once it has met one below zero and one
  // above INT64_MAX, unless a None cell came first (neither a NaN nor a
  // row without the key counts): then the column is float64.
  bool missing_seen = false;
  bool mixed_decided = false;
  bool mixed_float = false;
};

void note_mixed_ints(SeenColumn& entry) {
  if (!entry.mixed_decided && entry.above_int64 && entry.negative) {
    entry.mixed_decided = true;
    entry.mixed_float = entry.missing_seen;
  }
}

void note_cell(SeenColumn& entry, const EventAttribute& value, std::size_t row) {
  (void)row;  // rows without the key are filled in after the inference
  // A float NaN cell (pm4py writes a frame's NaN as <float value="nan">) is
  // a missing value to pandas' inference: text with NaN is a str column,
  // dates with NaN a datetime column (observed on read_xes).
  if (const auto* real = std::get_if<double>(&value.typed_value);
      real && std::isnan(*real) && cell_type(value) == CellType::kFloat) {
    entry.nan = true;
    return;
  }
  // Round IS (observed black-box): a valueless value (None) is a missing
  // value to pandas' inference as well: ints beside it are a float64 column,
  // text a str column, dates a datetime column, booleans objects; a column
  // of None alone stays objects.
  if (value.is_null && value.container == AttributeContainerKind::kScalar && value.children.empty() &&
      !value.scalar_wrapper && !value.scalar_children_list) {
    ++entry.none;
    entry.missing_seen = true;
    return;
  }
  ++entry.count;
  entry.types[static_cast<int>(cell_type(value))] = true;
  if (const auto* natural = std::get_if<std::uint64_t>(&value.typed_value))
    if (*natural > static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max()))
      entry.above_int64 = true;
  if (const auto* integer = std::get_if<std::int64_t>(&value.typed_value))
    if (*integer < 0) entry.negative = true;
  note_mixed_ints(entry);
}

// The columns in first-seen order, each typed as pandas types its cells over
// `rows` rows (a row without the key holds NaN).
std::vector<DataFrameColumn> typed_columns(const std::map<std::string, SeenColumn>& seen,
                                           std::size_t rows) {
  std::vector<std::pair<std::size_t, DataFrameColumn>> ordered;
  for (const auto& [key, entry] : seen) {
    const bool missing = entry.count < rows;
    const auto has = [&](CellType type) { return entry.types[static_cast<int>(type)]; };
    int kinds = 0;
    for (const bool present : entry.types) kinds += present ? 1 : 0;
    DataFrameColumn column;
    column.key = key;
    if (kinds == 0)  // NaN only (None alone objects)
      column.type = entry.none > 0 && !entry.nan && entry.none >= rows ? DataFrameColumnType::kObject
                                                                       : DataFrameColumnType::kFloat64;
    else if (entry.above_int64 && entry.negative && !(entry.mixed_float && kinds == 1 && has(CellType::kInt)))
      column.type = DataFrameColumnType::kObject;
    else if (kinds == 1 && has(CellType::kInt) && !missing) column.type = DataFrameColumnType::kInt64;
    else if ((has(CellType::kInt) || has(CellType::kFloat)) &&
             kinds == (has(CellType::kInt) ? 1 : 0) + (has(CellType::kFloat) ? 1 : 0))
      column.type = DataFrameColumnType::kFloat64;
    else if (kinds == 1 && has(CellType::kBool) && !missing) column.type = DataFrameColumnType::kBool;
    else if (kinds == 1 && has(CellType::kString)) column.type = DataFrameColumnType::kString;
    else if (kinds == 1 && has(CellType::kDate)) column.type = DataFrameColumnType::kDate;
    else column.type = DataFrameColumnType::kObject;
    ordered.emplace_back(entry.order, std::move(column));
  }
  std::sort(ordered.begin(), ordered.end(),
            [](const auto& left, const auto& right) { return left.first < right.first; });
  std::vector<DataFrameColumn> columns;
  for (auto& [order, column] : ordered) columns.push_back(std::move(column));
  return columns;
}

// Whether a trace attribute is the case id (the frame's case:concept:name).
bool trace_case_id_attribute(const Trace& trace, const EventAttribute& attribute) {
  return attribute.key == "concept:name" ||
         attribute.first_class_role == FirstClassAttributeRole::kCaseId ||
         (!trace.case_id_source_key.empty() && attribute.key == trace.case_id_source_key);
}

// A typed XES cell as its column holds it: a float64 column holds its ints
// as floats.
EventAttribute xes_column_cell(const DataFrameColumn& column, EventAttribute cell) {
  if (column.type == DataFrameColumnType::kFloat64 && !cell.is_null) {
    if (const auto* integer = std::get_if<std::int64_t>(&cell.typed_value))
      return float_cell(column.key, static_cast<double>(*integer));
    if (const auto* natural = std::get_if<std::uint64_t>(&cell.typed_value))
      return float_cell(column.key, static_cast<double>(*natural));
  }
  return cell;
}

}  // namespace

namespace {

// The columns the rows of an XES frame name, one after another (round MX: each
// row's attributes were searched once for every one of them, and copied; an
// XES log of 220 attributes an event spent half of its opening here).
class SeenColumns {
 public:
  // The column of a row's attribute at `place`, whose last value counts.
  void add(std::size_t place, const EventAttribute& attribute) {
    const auto column = places_.at(place, attribute.key, [this](const std::string& key) { return index_of(key); });
    if (!last_[column]) touched_.push_back(column);
    last_[column] = &attribute;
  }
  [[nodiscard]] bool has(const std::string& key) const {
    const auto found = index_.find(key);
    return found != index_.end() && last_[found->second];
  }
  // Notes the row: value_of(key, attribute) gives the cell of each column
  // added, `more` the cells beside them.
  template <class ValueOf>
  void end_row(std::size_t row, const ValueOf& value_of,
               const std::vector<std::pair<std::string, EventAttribute>>& more = {}) {
    fresh_.clear();
    const auto note = [&](std::size_t column, const EventAttribute& value) {
      if (!noted_[column]) {
        noted_[column] = 1;
        fresh_.push_back(column);
      }
      note_cell(seen_[column], value, row);
    };
    for (const auto column : touched_) {
      const auto& attribute = *std::exchange(last_[column], nullptr);
      if (plain_cell(attribute)) note(column, attribute);
      else if (const auto value = value_of(*keys_[column], attribute)) note(column, *value);
    }
    touched_.clear();
    for (const auto& [key, value] : more) note(index_of(key), value);
    // Columns first seen in one row stand in the order of their names.
    std::sort(fresh_.begin(), fresh_.end(), [&](std::size_t a, std::size_t b) { return *keys_[a] < *keys_[b]; });
    for (const auto column : fresh_) seen_[column].order = ++orders_;
  }
  [[nodiscard]] std::map<std::string, SeenColumn> columns() const {
    std::map<std::string, SeenColumn> out;
    for (const auto& [key, column] : index_)
      if (noted_[column]) out.emplace(key, seen_[column]);
    return out;
  }
  // An attribute that is its cell as it stands.
  static bool plain_cell(const EventAttribute& attribute) {
    return attribute.first_class_role == FirstClassAttributeRole::kNone &&
           attribute.first_class_state == FirstClassAttributeState::kMissing &&
           attribute.first_class_source_key.empty();
  }

 private:
  std::size_t index_of(const std::string& key) {
    const auto [found, added] = index_.emplace(key, seen_.size());
    if (added) {
      keys_.push_back(&found->first);
      seen_.emplace_back();
      last_.push_back(nullptr);
      noted_.push_back(0);
    }
    return found->second;
  }
  detail::KeyPlaces<std::size_t> places_;
  std::unordered_map<std::string, std::size_t> index_;
  std::vector<const std::string*> keys_;
  std::vector<SeenColumn> seen_;
  std::vector<const EventAttribute*> last_;
  std::vector<char> noted_;
  std::vector<std::size_t> touched_, fresh_;
  std::size_t orders_ = 0;
};

}  // namespace

DataFrameColumns xes_dataframe_columns(const EventLog& log) {
  SeenColumns seen, trace_seen;
  std::size_t events = 0;
  std::size_t traces = 0;
  std::vector<std::pair<std::string, EventAttribute>> selected;
  for (const auto& trace : log.traces) {
    // read_xes's frame has rows only for events: a trace without events is
    // not in it, and its attributes type nothing.
    if (!trace.events.empty()) {
      ++traces;
      std::size_t place = 0;
      for (const auto& attribute : trace.attributes) {
        if (!trace_case_id_attribute(trace, attribute)) trace_seen.add(place, attribute);
        ++place;
      }
      trace_seen.end_row(traces - 1, [](const std::string&, const EventAttribute& attribute) {
        return std::optional<EventAttribute>(attribute);
      });
    }
    for (const auto& event : trace.events) {
      ++events;
      // One cell per key and event.
      std::size_t place = 0;
      for (const auto& attribute : event.attributes) {
        const auto at = place++;
        if (attribute.first_class_role == FirstClassAttributeRole::kCaseId) continue;
        if (event.activity_attribute && attribute.key == event.activity_attribute->key) continue;
        if (event.timestamp_attribute && attribute.key == event.timestamp_attribute->key) continue;
        seen.add(at, attribute);
      }
      selected.clear();
      for (const auto& field : optional_fields(event))
        if (*field.attribute && !seen.has((*field.attribute)->key) &&
            std::none_of(selected.begin(), selected.end(),
                         [&](const auto& cell) { return cell.first == (*field.attribute)->key.str(); }))
          if (auto value = xes_value(event, (*field.attribute)->key))
            selected.emplace_back((*field.attribute)->key, std::move(*value));
      seen.end_row(events - 1, [&](const std::string& key, const EventAttribute& attribute) {
        return xes_value(event, key, &attribute);
      }, selected);
    }
  }
  DataFrameColumns result;
  result.csv_text = false;
  result.blank_starts_at_end = blank_starts_at_end();
  result.columns = typed_columns(seen.columns(), events);
  result.trace_columns = typed_columns(trace_seen.columns(), traces);
  return result;
}

std::optional<EventAttribute> dataframe_event_cell(const DataFrameColumns& frame,
                                                  const DataFrameColumn& column,
                                                  const Event& event) {
  if (frame.csv_text) {
    const std::string* text = nullptr;
    for (const auto& attribute : event.attributes)
      if (!attribute.is_null && attribute.key == column.key) text = &attribute.value;
    return csv_value(event, column, text);
  }
  auto cell = xes_value(event, column.key);
  if (!cell) return std::nullopt;
  return xes_column_cell(column, std::move(*cell));
}

namespace {

// frame_event_log_in_place, with `event_keys` set only the event cells of
// those keys.
// With `source`, each trace is first copied from source's trace of the same
// index, on the thread that frames it (round LT).
// An event's fields but its attribute list (the frame view builds the list
// from the source event's cells instead of copying it first; round LU).
Event copy_event_without_attributes(const Event& event) {
#if defined(__GLIBCXX__) && defined(__x86_64__)
  // A field added to Event must be copied here too.
  static_assert(sizeof(Event) == 320, "copy every Event field below");
#endif
  Event copy;
  copy.case_id = event.case_id;
  copy.activity = event.activity;
  copy.timestamp = event.timestamp;
  copy.resource = event.resource;
  copy.input_order = event.input_order;
  copy.lifecycle = event.lifecycle;
  copy.case_id_state = event.case_id_state;
  copy.activity_state = event.activity_state;
  copy.timestamp_state = event.timestamp_state;
  copy.resource_state = event.resource_state;
  copy.lifecycle_state = event.lifecycle_state;
  copy.case_id_source_key = event.case_id_source_key;
  copy.activity_source_key = event.activity_source_key;
  copy.timestamp_source_key = event.timestamp_source_key;
  copy.resource_source_key = event.resource_source_key;
  copy.lifecycle_source_key = event.lifecycle_source_key;
  copy.activity_attribute = event.activity_attribute;
  copy.timestamp_attribute = event.timestamp_attribute;
  copy.resource_attribute = event.resource_attribute;
  copy.lifecycle_attribute = event.lifecycle_attribute;
  copy.first_class_source_positions = event.first_class_source_positions;
  copy.case_row_attributes = event.case_row_attributes;
  return copy;
}

// The cells a thread framed last, by the source's cell (round MX): a table's
// repeated values share one cell in memory (SharedCell, round ML), and so do
// theirs in the frame, which were a new one each: 200,000 rows of 100 columns
// took 3.4 GB. Holding the source's cell keeps its address its own.
class FramedCells {
 public:
  explicit FramedCells(std::size_t columns) : seen_(columns), missing_(columns) {}
  template <class Frame>
  SharedCell framed(std::size_t column, const SharedCell& source, const Frame& frame) {
    auto& slots = seen_[column];
    if (slots.empty()) slots.resize(kSlots);
    auto& slot = slots[(reinterpret_cast<std::uintptr_t>(&source.read()) >> 5) % kSlots];
    if (!slot.first.shares(source)) slot = {source, SharedCell(frame())};
    return slot.second;
  }
  SharedCell missing(std::size_t index, const DataFrameColumn& column) {
    if (!missing_[index]) missing_[index] = missing_cell(column);
    return missing_[index];
  }

 private:
  static constexpr std::size_t kSlots = 61;
  std::vector<std::vector<std::pair<SharedCell, SharedCell>>> seen_;
  std::vector<SharedCell> missing_;
};

// `first_source`: the source's trace that result's first one is; `most_events`
// the most of each trace's events that are copied from the source; `all_but`:
// event_keys are the keys left out (round NQ).
void frame_in_place(EventLog& result, const std::set<std::string>* event_keys, const EventLog* source = nullptr,
                    std::size_t first_source = 0,
                    std::size_t most_events = std::numeric_limits<std::size_t>::max(), bool all_but = false) {
  if (!result.dataframe_columns) return;
  const auto wanted = [event_keys, all_but](const std::string& key) {
    return !event_keys || event_keys->contains(key) != all_but;
  };
  const bool index_wanted = wanted("@@index"), case_index_wanted = wanted("@@case_index");
  const auto columns_holder = result.dataframe_columns;
  const auto& frame = *columns_holder;
  // Each event's list holds one cell per wanted column, the CSV index cells
  // (or an XES event's activity and time), and rarely more: reserving room
  // for every column besides the event's own attributes held 5 KB an event
  // when three of 16 columns were wanted (the handover network on Road
  // Traffic Fines: 2.1 of its 2.4 GB; round LU).
  std::vector<std::size_t> wanted_columns;
  // Round MX: every attribute of an event is asked once which column it
  // belongs to (each column searched all of them by name before).
  constexpr std::size_t kLeftOut = static_cast<std::size_t>(-1), kExtra = kLeftOut - 1;
  std::unordered_map<std::string_view, std::size_t> column_of;
  for (std::size_t c = 0; c < frame.columns.size(); ++c) {
    const bool taken = wanted(frame.columns[c].key);
    if (taken) wanted_columns.push_back(c);
    column_of.emplace(frame.columns[c].key, taken ? c : kLeftOut);
  }
  // The column of an attribute's key, or whether the event keeps it beside
  // the columns.
  const auto place_of = [&](const std::string& key) {
    const auto found = column_of.find(key);
    return found != column_of.end() ? found->second : wanted(key) ? kExtra : kLeftOut;
  };
  std::unordered_map<std::string_view, std::size_t> trace_column_of;
  for (std::size_t c = 0; c < frame.trace_columns.size(); ++c) trace_column_of.emplace(frame.trace_columns[c].key, c);
  const auto trace_place_of = [&](const std::string& key) {
    const auto found = trace_column_of.find(key);
    return found != trace_column_of.end() ? found->second : kLeftOut;
  };
  // Each trace is framed on its own: up to four threads share the traces
  // (round LT; Road Traffic Fines' 150,000 cases took 2 s on one).
  detail::in_parallel_parts(result.traces.size(), 4096, [&](std::size_t first_trace, std::size_t last_trace) {
  detail::KeyPlaces<std::size_t> places;
  FramedCells cells(frame.columns.size());
  // The event's last attribute in each column, and the attributes beside them.
  std::vector<std::size_t> last(frame.columns.size(), kLeftOut), extra;
  // The same for a trace's own attributes.
  detail::KeyPlaces<std::size_t> trace_places;
  std::vector<std::size_t> trace_column, trace_last(frame.trace_columns.size(), kLeftOut);
  for (std::size_t trace_index = first_trace; trace_index < last_trace; ++trace_index) {
    auto& trace = result.traces[trace_index];
    // From a source, the trace's context is copied and each event's fields
    // but its attributes; the cells are read from the source's event.
    const Trace* from_trace = source ? &source->traces[first_source + trace_index] : nullptr;
    if (from_trace) {
      copy_trace_context(*from_trace, trace);
      const auto count = std::min(most_events, from_trace->events.size());
      trace.events.reserve(count);
      for (std::size_t e = 0; e < count; ++e)
        trace.events.push_back(copy_event_without_attributes(from_trace->events[e]));
    }
    // A trace holds every case: column too (typed by the column, a missing
    // one NaN or NaT), in place of its own attribute of that key.
    if (!frame.trace_columns.empty() || frame.csv_text) {
      std::vector<EventAttribute> attributes;
      attributes.reserve(std::max(trace.attributes.size(), frame.trace_columns.size()));
      std::vector<char> done(frame.trace_columns.size(), 0);
      // Each attribute's column, and the value the frame holds in it: a dict
      // keeps the last (an XES frame's case id is a column of its own).
      trace_column.clear();
      for (const auto& attribute : trace.attributes) {
        const auto at = trace_column.size();
        trace_column.push_back(trace_places.at(at, attribute.key, trace_place_of));
        if (trace_column[at] != kLeftOut && (frame.csv_text || !trace_case_id_attribute(trace, attribute)))
          trace_last[trace_column[at]] = at;
      }
      for (std::size_t at = 0; at < trace.attributes.size(); ++at) {
        const auto& attribute = trace.attributes[at];
        // A CSV trace's concept:name is the case id (format_dataframe's
        // copy replaces a case:concept:name column beside another case
        // column).
        if (frame.csv_text && attribute.key == "concept:name") continue;
        const auto* column = trace_column[at] == kLeftOut ? nullptr : &frame.trace_columns[trace_column[at]];
        if (column && column->role == FirstClassAttributeRole::kCaseId)
          continue;  // the case id under its own header, added below
        if (!column || trace_case_id_attribute(trace, attribute)) {
          attributes.push_back(attribute);
          continue;
        }
        auto& emitted = done[trace_column[at]];
        if (emitted) continue;
        emitted = 1;
        if (!frame.csv_text) {
          attributes.push_back(xes_column_cell(*column, trace.attributes[trace_last[trace_column[at]]]));
          continue;
        }
        const auto& kept = trace.attributes[trace_last[trace_column[at]]];
        attributes.push_back(kept.is_null ? missing_cell(*column) : csv_dataframe_cell(*column, kept.value));
      }
      for (std::size_t i = 0; i < frame.trace_columns.size(); ++i) {
        if (done[i]) continue;
        const auto& column = frame.trace_columns[i];
        attributes.push_back(column.role == FirstClassAttributeRole::kCaseId && trace.has_case_id() &&
                                     trace.case_id_state != FirstClassAttributeState::kNull
                                 ? csv_dataframe_cell(column, trace.case_id)
                                 : missing_cell(column));
      }
      trace.attributes = std::move(attributes);
    }
    for (std::size_t event_index = 0; event_index < trace.events.size(); ++event_index) {
      auto& event = trace.events[event_index];
      // The event whose cells are read: the source's, or this one.
      const Event& from = from_trace ? from_trace->events[event_index] : event;
      AttributeList attributes;
      attributes.reserve(wanted_columns.size() + 2);
      const auto& from_cells = from.attributes.cells();
      extra.clear();
      for (std::size_t i = 0; i < from_cells.size(); ++i) {
        const auto& attribute = from_cells[i].read();
        const auto column = places.at(i, attribute.key, place_of);
        if (column == kLeftOut) continue;
        if (column == kExtra) extra.push_back(i);
        else if (frame.csv_text ? !attribute.is_null : attribute.first_class_role != FirstClassAttributeRole::kCaseId)
          last[column] = i;
      }
      for (const auto c : wanted_columns) {
        const auto& column = frame.columns[c];
        const auto at = std::exchange(last[c], kLeftOut);
        const EventAttribute* found = at == kLeftOut ? nullptr : &from_cells[at].read();
        std::optional<EventAttribute> cell;
        if (frame.csv_text) {
          if (found && column.role == FirstClassAttributeRole::kNone) {
            attributes.push_back_cell(
                cells.framed(c, from_cells[at], [&] { return csv_dataframe_cell(column, found->value); }));
            continue;
          }
          cell = csv_value(from, column, nullptr);
        } else {
          // A cell that is the frame's as it stands is shared, not copied
          // (round MX); one a float64 column holds as a float is not.
          if (found && SeenColumns::plain_cell(*found) &&
              (column.type != DataFrameColumnType::kFloat64 || std::holds_alternative<double>(found->typed_value))) {
            attributes.push_back_cell(from_cells[at]);
            continue;
          }
          cell = xes_value(from, column.key, found);
          if (cell) cell = xes_column_cell(column, std::move(*cell));
        }
        if (cell) attributes.push_back(std::move(*cell));
        else attributes.push_back_cell(cells.missing(c, column));
      }
      if (frame.csv_text) {
        const auto index_cell = [&](const char* key, const std::vector<std::int64_t>& values, bool taken) {
          if (from.input_order >= values.size() || !taken) return;
          EventAttribute cell{key, std::to_string(values[from.input_order]), AttributeKind::kInt};
          cell.typed_value = values[from.input_order];
          attributes.push_back(std::move(cell));
        };
        index_cell("@@index", frame.row_index, index_wanted);
        index_cell("@@case_index", frame.case_index, case_index_wanted);
        // format_dataframe overwrites a concept:name column with the
        // activity column's copy.
        if (from.activity_source_key != "concept:name")
          std::erase_if(extra, [&](std::size_t i) { return from_cells[i].read().key == "concept:name"; });
        // The resource and lifecycle columns keep their headers: there is no
        // org:resource (or lifecycle:transition) unless that is the header.
        event.resource.clear();
        event.resource_state = FirstClassAttributeState::kMissing;
        event.resource_attribute.reset();
        event.resource_source_key.clear();
        event.lifecycle.clear();
        event.lifecycle_state = FirstClassAttributeState::kMissing;
        event.lifecycle_attribute.reset();
        event.lifecycle_source_key.clear();
      }
      for (const auto i : extra) {
        if (from_trace) attributes.push_back_cell(from_cells[i]);
        else attributes.push_back_cell(event.attributes.take_cell(i));
      }
      event.attributes = std::move(attributes);
    }
  }
  });
}

}  // namespace

EventLog dataframe_frame_event_log(const EventLog& log) {
  if (!log.dataframe_columns) return log;
  EventLog result;
  copy_event_log_context(log, result);
  // The traces are copied on the threads that frame them.
  result.traces.resize(log.traces.size());
  frame_in_place(result, nullptr, &log);
  return result;
}

EventLog dataframe_frame_event_log(const EventLog& log, const std::set<std::string>& event_keys) {
  if (!log.dataframe_columns) return log;
  EventLog result;
  copy_event_log_context(log, result);
  // The traces are built on the threads that frame them, each event from
  // the cells of the wanted keys (round LU: each event was copied whole,
  // then cut down).
  result.traces.resize(log.traces.size());
  frame_in_place(result, &event_keys, &log);
  return result;
}

EventLog dataframe_frame_part(const EventLog& log, std::size_t first, std::size_t last,
                              const std::set<std::string>* event_keys, std::size_t most_events, bool all_but) {
  EventLog result;
  copy_event_log_context(log, result);
  result.traces.resize(last - first);
  frame_in_place(result, event_keys, &log, first, most_events, all_but);
  return result;
}

void frame_event_log_in_place(EventLog& result) { frame_in_place(result, nullptr); }

}  // namespace minera
