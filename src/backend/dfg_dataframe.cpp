#include "minera/dfg_dataframe.hpp"
#include "xes_frame_shifted_case.hpp"
#include "xes_frame_activity.hpp"
#include "xes_frame_checks.hpp"
#include "python_str_set.hpp"

#include <algorithm>
#include <bit>
#include <charconv>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <initializer_list>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <regex>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <utility>

#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"
#include "frame_cells.hpp"
#include "python_scalar.hpp"
#include "minera/timestamp.hpp"
#include "business_hours.hpp"
#include "frame_times.hpp"
#include "full_double.hpp"
#include "numpy_object_sort.hpp"
#include "performance_arithmetic.hpp"
#include "frame_key_column.hpp"
#include "polars_frame_dfg_error.hpp"
#include "polars_sort.hpp"
#include "pandas_to_datetime.hpp"

namespace minera {
namespace {

constexpr double kDaySeconds = 86400.0;
constexpr double kWeekSeconds = 7.0 * kDaySeconds;

enum class SelectorRole {
  kCase,
  kActivity,
  kTimestamp,
  kResource,
  kLifecycle,
  kGeneric,
};

struct Selector {
  std::string name;
  std::optional<std::size_t> column;
  SelectorRole role = SelectorRole::kGeneric;
};

struct TableRow {
  // The table's row, which outlives this one (round PL: a copy of each, and
  // room for texts few calls have, were most of what a graph of 6.8 million
  // events took).
  const EventTable::Row* cells = nullptr;
  std::size_t original_position = 0;
  // The row as an event, for the pairs of the partial order and the
  // concurrency alone (round PK: the graph never looked at it, and 1.4
  // million rows of 15 columns took 7 GB more, most of it these).
  HeapOptional<Event> event;
  std::optional<std::string> case_value;
  std::optional<std::string> activity_value;
  std::optional<std::string> target_activity_value;
  std::optional<std::string> completion_text;
  std::optional<std::string> start_text;
  HeapOptional<std::string> cost_text;
  HeapOptional<std::string> index_text;
  HeapOptional<EventAttribute> index_attribute;
  bool index_is_generated = true;
  std::optional<double> completion;
  std::optional<double> start;
  // Exact instants: ordering and Polars durations must not collapse
  // neighbouring nanoseconds through a double.
  std::optional<ParsedExactTimestamp> completion_exact;
  std::optional<ParsedExactTimestamp> start_exact;
  // The start cell's rank in a sort of a start column of no dates (round GV).
  std::optional<std::size_t> start_rank;
  // An XES upload's typed case column (round IG, xes_frame_shifted_case.hpp):
  // the case's rank in pandas' sort and the key it compares by once shifted.
  std::optional<std::size_t> case_rank;
  HeapOptional<std::string> shifted_case;
  bool typed_case = false;
  std::optional<double> cost;
  // This is assigned after adapter sorting. It is the fallback index used by
  // both pair-producing adapters when no source index column is available.
  std::size_t generated_index = 0;
};

std::string selector_error(std::string_view what, std::string_view selector) {
  return "DFG table discovery: missing or invalid " + std::string(what) +
         " selector '" + std::string(selector) + "'";
}

bool is_alias(std::string_view value,
              std::initializer_list<std::string_view> aliases) {
  return std::find(aliases.begin(), aliases.end(), value) != aliases.end();
}

std::optional<SelectorRole> role_for_selector(std::string_view selector) {
  if (is_alias(selector, {"case:concept:name", "case_id", "case"}))
    return SelectorRole::kCase;
  if (is_alias(selector, {"concept:name", "activity"}))
    return SelectorRole::kActivity;
  if (is_alias(selector, {"time:timestamp", "timestamp"}))
    return SelectorRole::kTimestamp;
  if (is_alias(selector, {"org:resource", "resource"}))
    return SelectorRole::kResource;
  if (is_alias(selector, {"lifecycle:transition", "lifecycle"}))
    return SelectorRole::kLifecycle;
  return std::nullopt;
}

FirstClassAttributeRole first_class_role_for_column(std::string_view column) {
  if (is_alias(column, {"case:concept:name", "case_id", "case"}))
    return FirstClassAttributeRole::kCaseId;
  if (is_alias(column, {"concept:name", "activity"}))
    return FirstClassAttributeRole::kActivity;
  if (is_alias(column, {"time:timestamp", "timestamp"}))
    return FirstClassAttributeRole::kTimestamp;
  if (is_alias(column, {"org:resource", "resource"}))
    return FirstClassAttributeRole::kResource;
  if (is_alias(column, {"lifecycle:transition", "lifecycle"}))
    return FirstClassAttributeRole::kLifecycle;
  return FirstClassAttributeRole::kNone;
}

std::optional<std::size_t> exact_column(const EventTable& table,
                                        std::string_view name) {
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  return static_cast<std::size_t>(found - table.columns.begin());
}

std::optional<std::size_t> alias_column(const EventTable& table,
                                        std::string_view selector,
                                        SelectorRole role) {
  if (const auto exact = exact_column(table, selector)) return exact;
  // A caller-provided custom name is not interchangeable with a standard
  // alias.  Only empty selectors and recognized first-class spellings may
  // fall through to the alias set; this keeps invalid selectors observable.
  if (!selector.empty() && !role_for_selector(selector)) return std::nullopt;
  std::vector<std::string_view> aliases;
  switch (role) {
    case SelectorRole::kCase:
      aliases = {"case:concept:name", "case_id", "case"};
      break;
    case SelectorRole::kActivity:
      aliases = {"concept:name", "activity"};
      break;
    case SelectorRole::kTimestamp:
      aliases = {"time:timestamp", "timestamp"};
      break;
    case SelectorRole::kResource:
      aliases = {"org:resource", "resource"};
      break;
    case SelectorRole::kLifecycle:
      aliases = {"lifecycle:transition", "lifecycle"};
      break;
    case SelectorRole::kGeneric:
      break;
  }
  for (const auto alias : aliases) {
    if (const auto found = exact_column(table, alias)) return found;
  }
  return std::nullopt;
}

const EventAttribute* row_cell(const EventTable::Row& row,
                               const EventTable& table,
                               const Selector& selector,
                               FirstClassAttributeRole first_class_role) {
  if (selector.column) {
    if (*selector.column >= row.size() || !row[*selector.column]) return nullptr;
    const auto& value = *row[*selector.column];
    return value.is_null ? nullptr : &value;
  }
  for (std::size_t i = 0; i < row.size(); ++i) {
    if (!row[i]) continue;
    const auto& value = *row[i];
    if (value.is_null) continue;
    // A standard selector (or an omitted natural selector) may resolve by
    // first-class role.  A caller-provided custom name must match its source
    // key/column exactly; otherwise a missing selector would silently pick a
    // different timestamp, activity, or other role.
    const auto selected_role = role_for_selector(selector.name);
    const bool role_alias = selector.name.empty() ||
                            (selected_role && *selected_role ==
                                                    [&] {
                                                      switch (first_class_role) {
                                                        case FirstClassAttributeRole::kCaseId:
                                                          return SelectorRole::kCase;
                                                        case FirstClassAttributeRole::kActivity:
                                                          return SelectorRole::kActivity;
                                                        case FirstClassAttributeRole::kTimestamp:
                                                          return SelectorRole::kTimestamp;
                                                        case FirstClassAttributeRole::kResource:
                                                          return SelectorRole::kResource;
                                                        case FirstClassAttributeRole::kLifecycle:
                                                          return SelectorRole::kLifecycle;
                                                        case FirstClassAttributeRole::kNone:
                                                          return SelectorRole::kGeneric;
                                                      }
                                                      return SelectorRole::kGeneric;
                                                    }());
    if (role_alias && value.first_class_role == first_class_role &&
        first_class_role != FirstClassAttributeRole::kNone)
      return &value;
    if (!selector.name.empty() &&
        (value.first_class_source_key == selector.name ||
         value.key == selector.name))
      return &value;
    if (i < table.columns.size() && table.columns[i] == selector.name)
      return &value;
  }
  return nullptr;
}

bool selector_present_in_rows(const EventTable& table, const Selector& selector,
                              FirstClassAttributeRole first_class_role) {
  for (const auto& row : table.rows) {
    if (row_cell(row, table, selector, first_class_role) != nullptr) return true;
  }
  return false;
}

Selector required_selector(const EventTable& table, std::string name,
                           SelectorRole role, std::string_view description) {
  const auto semantic_role = role_for_selector(name);
  Selector result{std::move(name), std::nullopt,
                  semantic_role.value_or(role)};
  if (const auto found = alias_column(table, result.name, result.role)) {
    result.column = found;
    return result;
  }
  const auto first_class = [&] {
    switch (result.role) {
      case SelectorRole::kCase: return FirstClassAttributeRole::kCaseId;
      case SelectorRole::kActivity: return FirstClassAttributeRole::kActivity;
      case SelectorRole::kTimestamp: return FirstClassAttributeRole::kTimestamp;
      case SelectorRole::kResource: return FirstClassAttributeRole::kResource;
      case SelectorRole::kLifecycle:
        return FirstClassAttributeRole::kLifecycle;
      case SelectorRole::kGeneric: return FirstClassAttributeRole::kNone;
    }
    return FirstClassAttributeRole::kNone;
  }();
  if (first_class != FirstClassAttributeRole::kNone &&
      selector_present_in_rows(table, result, first_class)) {
    return result;
  }
  throw std::invalid_argument(selector_error(description, result.name));
}

Selector optional_selector(const EventTable& table, std::string name,
                           SelectorRole role) {
  const auto semantic_role = role_for_selector(name);
  Selector result{std::move(name), std::nullopt,
                  semantic_role.value_or(role)};
  if (const auto found = alias_column(table, result.name, result.role))
    result.column = found;
  return result;
}

const EventAttribute* selected_cell(const TableRow& row, const EventTable& table,
                                    const Selector& selector,
                                    FirstClassAttributeRole role) {
  const auto selected_role = [&] {
    switch (selector.role) {
      case SelectorRole::kCase: return FirstClassAttributeRole::kCaseId;
      case SelectorRole::kActivity: return FirstClassAttributeRole::kActivity;
      case SelectorRole::kTimestamp: return FirstClassAttributeRole::kTimestamp;
      case SelectorRole::kResource: return FirstClassAttributeRole::kResource;
      case SelectorRole::kLifecycle:
        return FirstClassAttributeRole::kLifecycle;
      case SelectorRole::kGeneric: return role;
    }
    return role;
  }();
  return row_cell(*row.cells, table, selector, selected_role);
}

std::optional<std::string> cell_text(const TableRow& row,
                                     const EventTable& table,
                                     const Selector& selector,
                                     FirstClassAttributeRole role) {
  const auto* cell = selected_cell(row, table, selector, role);
  if (!cell) return std::nullopt;
  if (!cell->value.empty()) return cell->value;
  if (const auto* date = std::get_if<NativeDate>(&cell->typed_value))
    return date->value;
  if (const auto* unsigned_integer =
          std::get_if<std::uint64_t>(&cell->typed_value))
    return std::to_string(*unsigned_integer);
  return cell->value;
}

std::optional<double> parse_time(const std::optional<std::string>& value,
                                 std::string_view description) {
  // pandas reads an empty cell (a blank CSV start, say) as NaT (round BM,
  // observed black-box).
  if (!value || value->empty()) return std::nullopt;
  const auto parsed = parse_timestamp(*value);
  if (!parsed)
    throw std::invalid_argument("DFG table discovery: invalid " +
                                std::string(description) + " timestamp");
  return parsed;
}

std::optional<double> parse_number(const std::optional<std::string>& value) {
  if (!value || value->empty()) return std::nullopt;
  try {
    std::size_t consumed = 0;
    const double result = ::minera::detail::stod(*value, &consumed);
    if (consumed != value->size() || !std::isfinite(result)) {
      throw std::invalid_argument(
          "DFG table discovery: cost values must be finite numbers");
    }
    return result;
  } catch (const std::exception&) {
    throw std::invalid_argument(
        "DFG table discovery: cost values must be finite numbers");
  }
}

void set_event_projection(Event& event, const EventAttribute& source,
                          std::string_view column,
                          FirstClassAttributeRole role) {
  auto state = source.is_null ? FirstClassAttributeState::kNull
                              : FirstClassAttributeState::kPresent;
  switch (role) {
    case FirstClassAttributeRole::kCaseId:
      event.case_id = source.value;
      event.case_id_state = state;
      event.case_id_source_key = source.key.empty() ? std::string(column)
                                                     : source.key.str();
      break;
    case FirstClassAttributeRole::kActivity:
      event.activity = source.value;
      event.activity_state = state;
      event.activity_source_key = source.key.empty() ? std::string(column)
                                                      : source.key.str();
      event.activity_attribute = source;
      break;
    case FirstClassAttributeRole::kTimestamp:
      event.timestamp = source.value;
      event.timestamp_state = state;
      event.timestamp_source_key = source.key.empty() ? std::string(column)
                                                       : source.key.str();
      event.timestamp_attribute = source;
      break;
    case FirstClassAttributeRole::kResource:
      event.resource = source.value;
      event.resource_state = state;
      event.resource_source_key = source.key.empty() ? std::string(column)
                                                      : source.key.str();
      event.resource_attribute = source;
      break;
    case FirstClassAttributeRole::kLifecycle:
      event.lifecycle = source.value;
      event.lifecycle_state = state;
      event.lifecycle_source_key = source.key.empty() ? std::string(column)
                                                       : source.key.str();
      event.lifecycle_attribute = source;
      break;
    case FirstClassAttributeRole::kNone:
      break;
  }
}

Event event_from_row(const EventTable::Row& row, const EventTable& table,
                     std::size_t original_position,
                     const Selector& case_selector,
                     const Selector& activity_selector,
                     const Selector& timestamp_selector) {
  Event result;
  result.input_order = original_position;
  for (std::size_t i = 0; i < row.size(); ++i) {
    if (!row[i]) continue;
    auto copy = *row[i];
    if (copy.key.empty()) copy.key = table.columns[i];
    result.attributes.push_back(copy);
    const auto role = copy.first_class_role != FirstClassAttributeRole::kNone
                          ? copy.first_class_role
                          : first_class_role_for_column(table.columns[i]);
    set_event_projection(result, copy, table.columns[i], role);
  }
  // One named row for every selector lookup: selected_cell returns a pointer
  // into the row, so it must outlive each dereference below.
  const TableRow wrapped{&row};
  const auto case_value = cell_text(
      wrapped, table, case_selector, FirstClassAttributeRole::kCaseId);
  if (case_value) {
    result.case_id = *case_value;
    result.case_id_state = FirstClassAttributeState::kPresent;
    result.case_id_source_key = case_selector.name;
  }
  const auto activity_value = cell_text(
      wrapped, table, activity_selector,
      FirstClassAttributeRole::kActivity);
  if (activity_value) {
    result.activity = *activity_value;
    result.activity_state = FirstClassAttributeState::kPresent;
    result.activity_source_key = activity_selector.name;
    if (const auto* selected = selected_cell(
            wrapped, table, activity_selector,
            FirstClassAttributeRole::kActivity))
      result.activity_attribute = *selected;
  }
  const auto timestamp_value = cell_text(
      wrapped, table, timestamp_selector,
      FirstClassAttributeRole::kTimestamp);
  if (timestamp_value) {
    result.timestamp = *timestamp_value;
    result.timestamp_state = FirstClassAttributeState::kPresent;
    result.timestamp_source_key = timestamp_selector.name;
    if (const auto* selected = selected_cell(
            wrapped, table, timestamp_selector,
            FirstClassAttributeRole::kTimestamp))
      result.timestamp_attribute = *selected;
  }
  return result;
}

// The CSV frame whose labels discover_pandas_dfg's frame overload reads.
thread_local const EventLog* g_csv_frame = nullptr;
// The frame's start column of no dates, which the default start key reads.
thread_local const DfgFrameStartRanks* g_frame_start = nullptr;
// Round IO: set while discover_table_dfg reruns itself on substituted keys.
thread_local bool g_dfg_keys_checked = false;

// Whether the rows read the default start key from a frame column of no
// dates (g_frame_start): pandas without an explicit start key, the table
// holding the conventional column.
bool ranked_frame_start(const EventTable& table, const DfgTableOptions& options,
                        DfgTableBackend backend, bool overwrite_omitted_start) {
  return g_frame_start && backend == DfgTableBackend::kPandas && !overwrite_omitted_start &&
         (!options.start_timestamp_attribute || options.start_timestamp_attribute->empty()) &&
         exact_column(table, "start_timestamp").has_value();
}

// Round IP (observed black-box): the Polars copy of a frame (an XES
// upload's, or a CSV upload's format_dataframe frame) whose start column
// holds no dates. get_dfg_graph sorts by [case, start, timestamp] over the
// column's own values (nulls first, String by its bytes); the performance
// measures fail resolving max_horizontal(start_2, timestamp). The start
// column is the explicit start key when the frame holds it, else
// start_timestamp; nullopt for a date column, an aliased start (the
// timestamps) or outside the typed frame paths.
struct PolarsTypedStart {
  std::string name;
  std::vector<std::size_t> ranks;  // per table row
  std::string dtype;               // the copy's: bool, i64, u64, f64, str
};

std::optional<PolarsTypedStart> polars_typed_start(const EventTable& table, const DfgTableOptions& options) {
  if (!detail::g_xes_frame_labels || g_csv_frame) return std::nullopt;
  const bool explicit_start = options.start_timestamp_attribute && !options.start_timestamp_attribute->empty();
  const std::string name = explicit_start ? *options.start_timestamp_attribute : std::string("start_timestamp");
  if (name == options.timestamp_attribute) return std::nullopt;
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(found - table.columns.begin());
  std::vector<python::Scalar> cells;
  cells.reserve(table.rows.size());
  // Round IT (observed black-box): on an XES upload's frame a column of
  // valueless keys alone is an object column of None, a String copy.
  const bool xes_frame = detail::g_xes_frame_labels == 2;
  for (const auto& row : table.rows) {
    if (xes_frame) {
      cells.push_back(detail::frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, name));
      continue;
    }
    const EventAttribute* cell = at < row.size() && row[at] && !row[at]->is_null ? &*row[at] : nullptr;
    cells.push_back(detail::frame_key_cell(cell));
  }
  auto column = detail::frame_key_column(std::move(cells));
  if (column.dtype == detail::FrameKeyDtype::kDatetime) return std::nullopt;
  PolarsTypedStart result;
  result.name = name;
  const bool empty = std::all_of(column.cells.begin(), column.cells.end(), detail::frame_key_missing);
  result.dtype = empty && !(xes_frame && column.dtype == detail::FrameKeyDtype::kObject)
                     ? "f64" : detail::frame_key_polars_dtype(column.dtype);
  if (column.dtype == detail::FrameKeyDtype::kInt64 &&
      std::any_of(column.cells.begin(), column.cells.end(), [](const python::Scalar& cell) {
        return cell.kind == python::Scalar::Kind::kInt && !cell.negative &&
               (cell.digits.size() > 19 || (cell.digits.size() == 19 && cell.digits > "9223372036854775807"));
      }))
    result.dtype = "u64";
  result.ranks = detail::frame_key_polars_ranks(column);
  return result;
}

// Round IP (observed black-box): pandas' get_dfg_graph on a CSV upload's
// frame with an explicit start key (not the timestamp key) naming a column
// of no dates (int, float, bool, str or object). sort_values([case, start,
// timestamp]) orders the rows by the column's own values (Categorical codes,
// the gaps last; a mix it cannot order raises); the performance measures
// clamp np.maximum(start_2, timestamp) over the shifted column's objects (an
// int column shifts to floats, a gap is a float NaN), which compares the
// first successive row's pair with >= and raises its TypeError. nullopt
// outside a CSV frame or for a date column.
struct PandasTypedStart {
  std::string name;
  std::vector<std::size_t> ranks;          // per table row
  std::vector<std::string> shifted_types;  // per table row: the Python type of its shifted object
};

std::optional<PandasTypedStart> pandas_typed_start(const EventTable& table, const DfgTableOptions& options) {
  if (!g_csv_frame && !detail::g_xes_frame_labels) return std::nullopt;
  if (!options.start_timestamp_attribute || options.start_timestamp_attribute->empty()) return std::nullopt;
  const auto& name = *options.start_timestamp_attribute;
  if (name == options.timestamp_attribute) return std::nullopt;
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  if (!g_csv_frame) {
    // Round IT (observed black-box): an XES upload's frame, its column typed
    // as read_xes types it. The shift makes an int64 column float64; a gap
    // shifts as NaN, a valueless None of an object column as None.
    const auto at = static_cast<std::size_t>(found - table.columns.begin());
    std::vector<python::Scalar> cells;
    cells.reserve(table.rows.size());
    for (const auto& row : table.rows)
      cells.push_back(detail::frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, name));
    auto column = detail::frame_key_column(std::move(cells));
    if (column.dtype == detail::FrameKeyDtype::kDatetime) return std::nullopt;
    PandasTypedStart result;
    result.name = name;
    for (auto& cell : column.cells) {
      const char* shifted = "float";
      if (detail::frame_key_is_valueless(cell) && column.dtype == detail::FrameKeyDtype::kObject) shifted = "NoneType";
      else if (!python::is_missing(cell))
        switch (cell.kind) {
          case python::Scalar::Kind::kInt: shifted = column.dtype == detail::FrameKeyDtype::kObject ? "int" : "float"; break;
          case python::Scalar::Kind::kBool: shifted = "bool"; break;
          case python::Scalar::Kind::kText: shifted = "str"; break;
          case python::Scalar::Kind::kDate: shifted = "datetime"; break;
          default: break;
        }
      result.shifted_types.push_back(shifted);
      cell = detail::frame_key_object(cell, column.dtype);
      if (python::is_missing(cell)) cell = python::none();
    }
    result.ranks = detail::frame_key_pandas_ranks(column);
    return result;
  }
  const auto type = frame_column_type(*g_csv_frame, name);
  if (!type || *type == DataFrameColumnType::kDate) return std::nullopt;
  const auto at = static_cast<std::size_t>(found - table.columns.begin());
  DataFrameColumn column;
  column.key = name;
  column.type = *type;
  std::vector<python::Scalar> cells;
  PandasTypedStart result;
  result.name = name;
  // A column read_csv keeps as written holds '' cells (round IV).
  const bool literal = literal_text_column(g_csv_frame->dataframe_columns.get(), name);
  for (const auto& row : table.rows) {
    const EventAttribute* cell = at < row.size() && row[at] ? &*row[at] : nullptr;
    if (!cell || cell->is_null || (cell->value.empty() && !literal)) {
      cells.push_back(python::none());
      result.shifted_types.push_back("float");
      continue;
    }
    auto scalar = python::from_attribute(csv_dataframe_cell(column, cell->value));
    // read_csv's object column of booleans beside a gap holds Python bools.
    if (*type == DataFrameColumnType::kObject && scalar.kind == python::Scalar::Kind::kText) {
      std::string lower = scalar.text;
      for (auto& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
      if (lower == "true" || lower == "false") scalar = python::boolean(lower == "true");
    }
    if (python::is_missing(scalar)) {
      cells.push_back(python::none());
      result.shifted_types.push_back("float");
      continue;
    }
    const char* shifted = "str";
    switch (scalar.kind) {
      case python::Scalar::Kind::kInt:
        shifted = *type == DataFrameColumnType::kObject ? "int" : "float";
        break;
      case python::Scalar::Kind::kFloat: shifted = "float"; break;
      case python::Scalar::Kind::kBool: shifted = "bool"; break;
      case python::Scalar::Kind::kDate: shifted = "Timestamp"; break;
      default: break;
    }
    result.shifted_types.push_back(shifted);
    cells.push_back(std::move(scalar));
  }
  result.ranks = detail::frame_key_pandas_ranks(detail::frame_key_column(std::move(cells)));
  return result;
}

// Round JH: set while the partial order or concurrency reads an XES
// upload's frame without the activity key's column (pandas without column
// reduction, Polars, whose selection keeps the columns the frame has): the
// rows carry no activity.
thread_local bool g_absent_activity_column = false;

std::vector<TableRow> read_rows(const EventTable& table,
                                const DfgTableOptions& options,
                                DfgTableBackend backend,
                                bool need_completion, bool need_start,
                                bool need_index, bool need_cost,
                                bool overwrite_omitted_start = false,
                                bool require_explicit_start = false,
                                bool require_completion = true,
                                bool with_events = false) {
  table.validate();
  const auto case_selector = required_selector(
      table, options.case_id_attribute, SelectorRole::kCase, "case");
  const auto activity_selector =
      g_absent_activity_column
          ? optional_selector(table, options.activity_attribute, SelectorRole::kActivity)
          : required_selector(table, options.activity_attribute, SelectorRole::kActivity, "activity");
  const auto target_selector = options.target_activity_attribute.empty()
                                   ? activity_selector
                                   : required_selector(
                                         table, options.target_activity_attribute,
                                         SelectorRole::kActivity, "target activity");
  const auto timestamp_selector = need_completion && require_completion
                                      ? required_selector(
                                            table, options.timestamp_attribute,
                                            SelectorRole::kTimestamp,
                                            "completion")
                                      : optional_selector(
                                            table, options.timestamp_attribute,
                                            SelectorRole::kTimestamp);

  Selector start_selector;
  bool start_uses_completion = true;
  if (need_start) {
    if (options.start_timestamp_attribute &&
        !options.start_timestamp_attribute->empty()) {
      start_selector = optional_selector(table,
                                         *options.start_timestamp_attribute,
                                         SelectorRole::kTimestamp);
      const bool start_available =
          start_selector.column.has_value() ||
          selector_present_in_rows(table, start_selector,
                                   FirstClassAttributeRole::kTimestamp);
      if (!start_available && require_explicit_start &&
          backend == DfgTableBackend::kPandas) {
        // Round IR (observed black-box): pandas' concurrency on an XES
        // upload's frame selects the missing column.
        if (detail::g_xes_frame_event_labels)
          throw std::invalid_argument("KeyError: '" + *options.start_timestamp_attribute + "'");
        throw std::invalid_argument(
            selector_error("start timestamp",
                           *options.start_timestamp_attribute));
      }
      start_uses_completion = !start_available;
      if (start_uses_completion) start_selector = timestamp_selector;
    } else {
      const auto conventional = exact_column(table, "start_timestamp");
      if (conventional && !overwrite_omitted_start) {
        start_selector = Selector{"start_timestamp", conventional,
                                  SelectorRole::kTimestamp};
        start_uses_completion = false;
      } else {
        start_selector = timestamp_selector;
        start_uses_completion = true;
      }
    }
  }

  Selector cost_selector;
  if (need_cost && options.cost_attribute && !options.cost_attribute->empty()) {
    cost_selector = required_selector(table, *options.cost_attribute,
                                      SelectorRole::kGeneric, "cost");
  }
  Selector index_selector;
  bool index_selector_available = false;
  if (need_index) {
    index_selector = optional_selector(table, options.event_index_attribute,
                                      SelectorRole::kGeneric);
    index_selector_available =
        index_selector.column.has_value() ||
        selector_present_in_rows(table, index_selector,
                                 FirstClassAttributeRole::kNone);
  }

  // pandas' labels of a typed key column of a CSV upload's frame.
  std::optional<DataFrameColumnType> activity_type, target_type;
  if (g_csv_frame && backend == DfgTableBackend::kPandas) {
    // A key the selector resolved to another column (concept:name to the
    // activity column under its own header) reads format_dataframe's text
    // copy (round IX, observed black-box).
    const auto& target_key =
        options.target_activity_attribute.empty() ? options.activity_attribute : options.target_activity_attribute;
    if (options.activity_attribute == activity_selector.name)
      activity_type = csv_frame_label_type(*g_csv_frame, activity_selector.name);
    if (target_key == target_selector.name)
      target_type = csv_frame_label_type(*g_csv_frame, target_selector.name);
  }
  const auto frame_label = [](std::optional<std::string>& value, const std::optional<DataFrameColumnType>& type,
                              const std::string& key, bool shifted) {
    if (!value || !type) return;
    if (auto label = csv_frame_cell_label(*type, key, *value, shifted)) value = std::move(*label);
  };
  // Round IO: an XES upload's typed activity columns.
  std::optional<std::vector<std::optional<std::string>>> xes_activity_labels, xes_target_labels;
  if (detail::g_xes_frame_labels && !g_csv_frame) {
    const bool polars = backend == DfgTableBackend::kPolars;
    xes_activity_labels = detail::xes_frame_row_labels(table, activity_selector.name, polars, false);
    xes_target_labels = detail::xes_frame_row_labels(table, target_selector.name, polars,
                                                     !polars && detail::g_xes_frame_labels == 2);
  }
  const bool ranked_start =
      need_start && !start_uses_completion && ranked_frame_start(table, options, backend, overwrite_omitted_start);
  const auto typed_start = need_start && !start_uses_completion && backend == DfgTableBackend::kPolars
                               ? polars_typed_start(table, options)
                               : std::nullopt;
  const auto pandas_start = need_start && !start_uses_completion && backend == DfgTableBackend::kPandas
                                ? pandas_typed_start(table, options)
                                : std::nullopt;
  std::vector<TableRow> rows;
  rows.reserve(table.rows.size());
  for (std::size_t i = 0; i < table.rows.size(); ++i) {
    TableRow result;
    result.cells = &table.rows[i];
    result.original_position = i;
    result.case_value = cell_text(result, table, case_selector,
                                  FirstClassAttributeRole::kCaseId);
    result.activity_value = cell_text(result, table, activity_selector,
                                      FirstClassAttributeRole::kActivity);
    result.target_activity_value = cell_text(
        result, table, target_selector, FirstClassAttributeRole::kActivity);
    frame_label(result.activity_value, activity_type, activity_selector.name, false);
    frame_label(result.target_activity_value, target_type, target_selector.name, true);
    if (xes_activity_labels && i < xes_activity_labels->size()) result.activity_value = (*xes_activity_labels)[i];
    if (xes_target_labels && i < xes_target_labels->size()) result.target_activity_value = (*xes_target_labels)[i];
    if (need_completion) {
      result.completion_text = cell_text(
          result, table, timestamp_selector,
          FirstClassAttributeRole::kTimestamp);
    }
    if (need_start) {
      result.start_text = start_uses_completion
                              ? result.completion_text
                              : cell_text(result, table, start_selector,
                                          FirstClassAttributeRole::kTimestamp);
    }
    if (need_cost && options.cost_attribute && !options.cost_attribute->empty())
      result.cost_text = cell_text(result, table, cost_selector,
                                   FirstClassAttributeRole::kNone);
    if (need_index) {
      result.index_is_generated = !index_selector_available;
      if (index_selector_available) {
        if (const auto* selected = selected_cell(
                result, table, index_selector, FirstClassAttributeRole::kNone)) {
          result.index_attribute = *selected;
          result.index_text = cell_text(result, table, index_selector,
                                        FirstClassAttributeRole::kNone);
        }
      }
    }
    result.completion = need_completion
                            ? parse_time(result.completion_text, "completion")
                            : std::nullopt;
    if (ranked_start) {
      // A start column of no dates sorts by its own values (round GV).
      result.start_rank = i < g_frame_start->ranks.size() ? g_frame_start->ranks[i]
                                                          : std::numeric_limits<std::size_t>::max();
      result.start_text.reset();
    }
    if (typed_start) {
      result.start_rank = i < typed_start->ranks.size() ? typed_start->ranks[i] : 0;
      result.start_text.reset();
    }
    if (pandas_start) {
      result.start_rank = i < pandas_start->ranks.size() ? pandas_start->ranks[i] : 0;
      result.start_text.reset();
    }
    result.start = need_start ? parse_time(result.start_text, "start")
                              : std::nullopt;
    if (result.completion) result.completion_exact = parse_timestamp_exact(*result.completion_text);
    if (result.start) result.start_exact = parse_timestamp_exact(*result.start_text);
    result.cost = parse_number(result.cost_text);
    if (with_events)
      result.event = event_from_row(*result.cells, table, i, case_selector,
                                    activity_selector, timestamp_selector);
    rows.push_back(std::move(result));
  }
  return rows;
}

// Rows sort by start, then completion, comparing exact instants. A null cell
// in an explicit start column is a missing start (it does not borrow the
// completion time); missing values sort last, except that Polars sorts them
// first.
//
// The eager (pandas) adapter sorts a missing case last (na_position), and by
// the case alone with nargsort's default quicksort: numpy's introsort over
// the frame's order, which does not keep the order of a case's rows (round
// BM, observed black-box).
void sort_rows(std::vector<TableRow>& rows, const DfgTableOptions& options,
               bool nulls_first = false, bool pandas = false,
               bool polars_unstable = false) {
  if (!options.sort_caseid_required) return;
  if (pandas && !options.sort_timestamp_along_case_id) {
    std::vector<std::size_t> present, missing;
    for (std::size_t i = 0; i < rows.size(); ++i) (rows[i].case_value ? present : missing).push_back(i);
    const auto order = detail::numpy_object_quick_argsort(present.size(), [&](std::size_t a, std::size_t b) {
      const auto& x = *rows[present[a]].case_value;
      const auto& y = *rows[present[b]].case_value;
      return x < y ? -1 : (y < x ? 1 : 0);
    });
    std::vector<TableRow> sorted;
    sorted.reserve(rows.size());
    for (const auto i : order) sorted.push_back(std::move(rows[present[i]]));
    for (const auto i : missing) sorted.push_back(std::move(rows[i]));
    rows = std::move(sorted);
    for (std::size_t i = 0; i < rows.size(); ++i) rows[i].generated_index = i;
    return;
  }
  // -1: lhs first, 1: rhs first, 0: tie.
  const auto compare = [&](const std::optional<ParsedExactTimestamp>& lhs,
                           const std::optional<ParsedExactTimestamp>& rhs) {
    if (!lhs || !rhs) {
      if (!lhs && !rhs) return 0;
      return (!lhs) == nulls_first ? -1 : 1;
    }
    if (lhs->seconds != rhs->seconds) return lhs->seconds < rhs->seconds ? -1 : 1;
    if (lhs->nanoseconds != rhs->nanoseconds) return lhs->nanoseconds < rhs->nanoseconds ? -1 : 1;
    return 0;
  };
  // Polars' sort by case and timestamps is unstable: tied rows leave their
  // input order the way its parallel pdqsort moves them, which shows on an
  // XES upload's frame (trace order) with more than 20 rows (round FT,
  // observed black-box).
  if (polars_unstable && options.sort_timestamp_along_case_id) {
    std::vector<std::size_t> order(rows.size());
    std::iota(order.begin(), order.end(), std::size_t{0});
    polars_sort::sort_unstable(order, [&](std::size_t a, std::size_t b) {
      const auto& lhs = rows[a];
      const auto& rhs = rows[b];
      if (lhs.case_value != rhs.case_value) return lhs.case_value < rhs.case_value;
      if (lhs.start_rank && rhs.start_rank) {
        if (*lhs.start_rank != *rhs.start_rank) return *lhs.start_rank < *rhs.start_rank;
      } else if (const int by = compare(lhs.start_exact, rhs.start_exact)) {
        return by < 0;
      }
      return compare(lhs.completion_exact, rhs.completion_exact) < 0;
    });
    std::vector<TableRow> sorted;
    sorted.reserve(rows.size());
    for (const auto i : order) sorted.push_back(std::move(rows[i]));
    rows = std::move(sorted);
    for (std::size_t i = 0; i < rows.size(); ++i) rows[i].generated_index = i;
    return;
  }
  std::stable_sort(rows.begin(), rows.end(), [&](const TableRow& lhs,
                                                 const TableRow& rhs) {
    if (lhs.case_rank && rhs.case_rank) {
      if (*lhs.case_rank != *rhs.case_rank) return *lhs.case_rank < *rhs.case_rank;
    } else if (lhs.case_value != rhs.case_value) {
      if (pandas && (!lhs.case_value || !rhs.case_value)) return !rhs.case_value;
      return lhs.case_value < rhs.case_value;
    }
    if (options.sort_timestamp_along_case_id) {
      if (lhs.start_rank && rhs.start_rank) {
        if (*lhs.start_rank != *rhs.start_rank) return *lhs.start_rank < *rhs.start_rank;
      } else if (const int order = compare(lhs.start_exact, rhs.start_exact)) {
        return order < 0;
      }
      if (const int order = compare(lhs.completion_exact, rhs.completion_exact)) return order < 0;
    }
    return lhs.original_position < rhs.original_position;
  });
  for (std::size_t i = 0; i < rows.size(); ++i) rows[i].generated_index = i;
}

void assign_generated_indices(std::vector<TableRow>& rows) {
  for (std::size_t i = 0; i < rows.size(); ++i) rows[i].generated_index = i;
}

std::optional<double> numeric_index(const TableRow& row) {
  if (!row.index_text || row.index_text->empty()) return std::nullopt;
  try {
    std::size_t used = 0;
    const auto result = ::minera::detail::stod(*row.index_text, &used);
    if (used != row.index_text->size()) return std::nullopt;
    if (!std::isfinite(result)) return std::nullopt;
    return result;
  } catch (const std::exception&) {
    return std::nullopt;
  }
}

bool numeric_index_kind(const EventAttribute& attribute) {
  return attribute.kind == AttributeKind::kInt ||
         attribute.kind == AttributeKind::kFloat ||
         std::holds_alternative<std::int64_t>(attribute.typed_value) ||
         std::holds_alternative<std::uint64_t>(attribute.typed_value) ||
         std::holds_alternative<double>(attribute.typed_value);
}

using ComparableNumber = std::variant<std::int64_t, std::uint64_t, double>;

std::optional<ComparableNumber> comparable_number(
    const EventAttribute& attribute) {
  if (const auto* value = std::get_if<std::int64_t>(&attribute.typed_value))
    return *value;
  if (const auto* value = std::get_if<std::uint64_t>(&attribute.typed_value))
    return *value;
  if (const auto* value = std::get_if<double>(&attribute.typed_value)) {
    if (std::isfinite(*value)) return *value;
    return std::nullopt;
  }
  if (attribute.kind == AttributeKind::kInt) {
    std::string_view text = attribute.value;
    if (text.starts_with('+')) text.remove_prefix(1);
    std::int64_t signed_value = 0;
    const auto signed_result = std::from_chars(
        text.data(), text.data() + text.size(), signed_value, 10);
    if (signed_result.ec == std::errc{} &&
        signed_result.ptr == text.data() + text.size())
      return signed_value;
    std::uint64_t unsigned_value = 0;
    const auto unsigned_result = std::from_chars(
        text.data(), text.data() + text.size(), unsigned_value, 10);
    if (unsigned_result.ec == std::errc{} &&
        unsigned_result.ptr == text.data() + text.size())
      return unsigned_value;
    return std::nullopt;
  }
  try {
    std::size_t consumed = 0;
    const auto value = ::minera::detail::stod(attribute.value, &consumed);
    if (consumed == attribute.value.size() && std::isfinite(value)) return value;
  } catch (const std::exception&) {
  }
  return std::nullopt;
}

int compare_signed_real(std::int64_t integer, double real) {
  if (std::isnan(real)) return -1;
  if (real >= 0x1p63) return -1;
  if (real < -0x1p63) return 1;
  const auto truncated = static_cast<std::int64_t>(real);
  if (integer < truncated) return -1;
  if (integer > truncated) return 1;
  const auto whole = std::trunc(real);
  return real > whole ? -1 : real < whole ? 1 : 0;
}

int compare_unsigned_real(std::uint64_t integer, double real) {
  if (std::isnan(real)) return -1;
  if (real < 0) return 1;
  if (real >= 0x1p64) return -1;
  const auto truncated = static_cast<std::uint64_t>(real);
  if (integer < truncated) return -1;
  if (integer > truncated) return 1;
  const auto whole = std::trunc(real);
  return real > whole ? -1 : real < whole ? 1 : 0;
}

int compare_numbers(const ComparableNumber& left,
                     const ComparableNumber& right) {
  if (const auto* left_signed = std::get_if<std::int64_t>(&left)) {
    if (const auto* right_signed = std::get_if<std::int64_t>(&right))
      return *left_signed < *right_signed ? -1 : *left_signed > *right_signed;
    if (const auto* right_unsigned = std::get_if<std::uint64_t>(&right)) {
      if (*left_signed < 0) return -1;
      const auto converted = static_cast<std::uint64_t>(*left_signed);
      return converted < *right_unsigned ? -1 : converted > *right_unsigned;
    }
    return compare_signed_real(*left_signed, std::get<double>(right));
  }
  if (const auto* left_unsigned = std::get_if<std::uint64_t>(&left)) {
    if (const auto* right_unsigned = std::get_if<std::uint64_t>(&right))
      return *left_unsigned < *right_unsigned ? -1 : *left_unsigned > *right_unsigned;
    if (const auto* right_signed = std::get_if<std::int64_t>(&right)) {
      if (*right_signed < 0) return 1;
      const auto converted = static_cast<std::uint64_t>(*right_signed);
      return *left_unsigned < converted ? -1 : *left_unsigned > converted;
    }
    return compare_unsigned_real(*left_unsigned, std::get<double>(right));
  }
  const double left_real = std::get<double>(left);
  if (const auto* right_real = std::get_if<double>(&right))
    return left_real < *right_real ? -1 : left_real > *right_real;
  if (const auto* right_signed = std::get_if<std::int64_t>(&right))
    return -compare_signed_real(*right_signed, left_real);
  return -compare_unsigned_real(std::get<std::uint64_t>(right), left_real);
}

bool index_less(const TableRow& lhs, const TableRow& rhs) {
  if (lhs.index_is_generated || rhs.index_is_generated) {
    return lhs.index_is_generated && rhs.index_is_generated &&
           lhs.generated_index < rhs.generated_index;
  }
  if (!lhs.index_attribute || !rhs.index_attribute ||
      lhs.index_attribute->is_null || rhs.index_attribute->is_null ||
      !lhs.index_text || !rhs.index_text)
    return false;
  const bool lhs_numeric = numeric_index_kind(*lhs.index_attribute);
  const bool rhs_numeric = numeric_index_kind(*rhs.index_attribute);
  if (lhs_numeric != rhs_numeric) return false;
  if (lhs_numeric) {
    const auto left = comparable_number(*lhs.index_attribute);
    const auto right = comparable_number(*rhs.index_attribute);
    return left && right && compare_numbers(*left, *right) < 0;
  }
  return *lhs.index_text < *rhs.index_text;
}

double output_index(const TableRow& row) {
  // DFG pair results expose both this legacy double projection and the
  // source index text. Keep the latter exact for uint64 identifiers; this
  // floating projection is only the established numeric API.
  return numeric_index(row).value_or(static_cast<double>(row.generated_index));
}

std::string output_index_text(const TableRow& row) {
  return row.index_is_generated
             ? std::to_string(row.generated_index)
             : row.index_text.value_or("");
}

// pandas' dropna(): a missing cell, also an explicit NaN value of an XES
// upload's float key (round JH, observed black-box: a NaN-only column).
bool row_has_no_nulls(const TableRow& row) {
  return std::all_of(row.cells->begin(), row.cells->end(), [](const auto& cell) {
    if (!cell || cell->is_null) return false;
    const auto* number = std::get_if<double>(&cell->typed_value);
    return !(number && std::isnan(*number));
  });
}

std::vector<BusinessHourSlot> normalized_slots(const DfgTableOptions& options) {
  std::vector<BusinessHourSlot> slots;
  if (!options.business_hour_slots) {
    slots.reserve(5);
    for (int day = 0; day < 5; ++day) {
      const double begin = day * kDaySeconds + 7.0 * 3600.0;
      slots.push_back({begin, begin + 10.0 * 3600.0});
    }
  } else {
    slots = *options.business_hour_slots;
  }
  for (const auto& slot : slots) {
    if (!std::isfinite(slot.start_seconds) ||
        !std::isfinite(slot.end_seconds) || slot.start_seconds < 0.0 ||
        slot.start_seconds >= slot.end_seconds || slot.end_seconds > kWeekSeconds) {
      throw std::invalid_argument(
          "DFG table discovery: business-hour slots must satisfy 0 <= start < end <= 604800");
    }
  }
  std::sort(slots.begin(), slots.end(), [](const auto& lhs, const auto& rhs) {
    return std::tie(lhs.start_seconds, lhs.end_seconds) <
           std::tie(rhs.start_seconds, rhs.end_seconds);
  });
  std::vector<BusinessHourSlot> merged;
  for (const auto& slot : slots) {
    if (!merged.empty() && merged.back().end_seconds >= slot.start_seconds - 1.0) {
      merged.back().end_seconds =
          std::max(merged.back().end_seconds, slot.end_seconds);
    } else {
      merged.push_back(slot);
    }
  }
  return merged;
}

// Round FN: pm4py's Polars adapter refuses a Python int business duration
// (detail::polars_business_int); which int the message names follows Polars'
// evaluation order, which varies between runs.
bool polars_business_int(std::int64_t start, std::int64_t end,
                         const std::vector<BusinessHourSlot>& slots) {
  return detail::polars_business_int(start, end, slots);
}

std::string polars_business_schema_error(const DfgTableOptions& options, double seconds) {
  const auto start = options.start_timestamp_attribute && !options.start_timestamp_attribute->empty()
                         ? *options.start_timestamp_attribute
                         : std::string("start_timestamp");
  return detail::polars_business_schema_error(options.timestamp_attribute, start, seconds);
}


// Polars measures a flow in whole seconds: Duration.total_seconds() truncates
// the exact nanosecond difference toward zero.
double polars_whole_seconds(const ParsedExactTimestamp& from, const ParsedExactTimestamp& to) {
  auto seconds = to.seconds - from.seconds;
  const auto nanoseconds =
      static_cast<std::int64_t>(to.nanoseconds) - static_cast<std::int64_t>(from.nanoseconds);
  if (seconds > 0 && nanoseconds < 0) --seconds;
  else if (seconds < 0 && nanoseconds > 0) ++seconds;
  return static_cast<double>(seconds);
}

// Whether a timestamp's text has digits below the microsecond: pandas then
// reads its column as datetime64[ns], else datetime64[us].
bool sub_microsecond(const std::optional<std::string>& text) {
  if (!text) return false;
  const auto colon = text->find(':');
  const auto dot = text->find('.', colon == std::string::npos ? 0 : colon);
  if (dot == std::string::npos) return false;
  std::size_t digits = 0;
  for (std::size_t i = dot + 1; i < text->size() && std::isdigit(static_cast<unsigned char>((*text)[i])); ++i)
    ++digits;
  return digits > 6;
}

// Whether two rows share a case; with `missing_matches` (pandas' merge on
// the case column) two rows without a case do too.
// Whether the frame has a start column of its own (not the completion's):
// pandas types it by its cells, so one blank in every row is a float column,
// while a start read from the completion column is a datetime column even on
// an empty frame (round BM, observed black-box).
std::string start_column_name(const DfgTableOptions& options) {
  return options.start_timestamp_attribute && !options.start_timestamp_attribute->empty()
             ? *options.start_timestamp_attribute
             : std::string("start_timestamp");
}

bool own_start_column(const EventTable& table, const DfgTableOptions& options) {
  const std::string name = start_column_name(options);
  return name != options.timestamp_attribute &&
         std::find(table.columns.begin(), table.columns.end(), name) != table.columns.end();
}

// The unit of a column the table declares a UTC datetime column (true for
// nanoseconds), nullopt when it declares none. A CSV upload's frame declares
// the dtypes format_dataframe gives its date columns before it drops the rows
// without a case, activity or timestamp, so a start column is a datetime
// column even when only dropped rows have a start, and the unit counts the
// dropped rows' digits (round BN, observed black-box).
std::optional<bool> declared_datetime_unit(const EventTable& table, const std::string& name) {
  if (table.dtypes.size() != table.columns.size()) return std::nullopt;
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  const auto& dtype = table.dtypes[static_cast<std::size_t>(found - table.columns.begin())];
  if (dtype.rfind("datetime64[ns", 0) == 0) return true;
  if (dtype.rfind("datetime64[us", 0) == 0) return false;
  return std::nullopt;
}

bool same_case(const TableRow& left, const TableRow& right, bool missing_matches) {
  if (!left.case_value || !right.case_value)
    return missing_matches && !left.case_value && !right.case_value;
  return *left.case_value == *right.case_value;
}

// a < b, on the exact instants when both parse (pandas compares datetime64
// values, finer than epoch doubles; round BM, observed black-box), else on
// the epoch doubles.
bool instant_less(double a, const std::optional<ParsedExactTimestamp>& a_exact, double b,
                  const std::optional<ParsedExactTimestamp>& b_exact) {
  if (a_exact && b_exact)
    return std::tie(a_exact->seconds, a_exact->nanoseconds) < std::tie(b_exact->seconds, b_exact->nanoseconds);
  return a < b;
}

// Whether a Polars frame's start and completion columns have different units
// (datetime64[us] beside datetime64[ns] in the pandas frame): Polars then
// casts both to Datetime(us) before it compares or subtracts them (round FR).
bool polars_mixed_units(const EventTable& table, const std::vector<TableRow>& rows,
                        const DfgTableOptions& options) {
  const auto unit = [&](const std::string& name, bool start) -> bool {
    if (const auto declared = declared_datetime_unit(table, name)) return *declared;
    return std::any_of(rows.begin(), rows.end(), [&](const TableRow& row) {
      return sub_microsecond(start ? row.start_text : row.completion_text);
    });
  };
  return unit(start_column_name(options), true) != unit(options.timestamp_attribute, false);
}

// An instant as such a Polars frame holds it: truncated to the microsecond
// when its units differ.
std::optional<ParsedExactTimestamp> polars_instant(std::optional<ParsedExactTimestamp> exact,
                                                   bool microseconds) {
  if (exact && microseconds) exact->nanoseconds -= exact->nanoseconds % 1000;
  return exact;
}

// `polars_microseconds`: the Polars frame's start and completion columns
// have different units (datetime64[us] beside datetime64[ns] in the pandas
// frame), so Polars casts both to their supertype Datetime(us), truncating
// the nanosecond one, before the clamp and the subtraction (round FR,
// observed black-box: a start at 00:49:40 after a completion at
// 00:49:00.000000001 is 40 seconds, not 39).
double flow_time(const TableRow& source, const TableRow& target,
                 const DfgTableOptions& options, bool clamp_start, bool polars = false,
                 bool polars_microseconds = false) {
  if (!source.completion || !target.start) return 0.0;
  if (polars && polars_microseconds && !options.business_hours &&
      ((source.completion_exact && source.completion_exact->nanoseconds % 1000 != 0) ||
       (target.start_exact && target.start_exact->nanoseconds % 1000 != 0))) {
    const auto truncate = [](TableRow row) {
      for (auto* exact : {&row.completion_exact, &row.start_exact})
        if (*exact) (*exact)->nanoseconds -= (*exact)->nanoseconds % 1000;
      return row;
    };
    return flow_time(truncate(source), truncate(target), options, clamp_start, polars, false);
  }
  double target_start = *target.start;
  std::optional<std::string> target_start_text = target.start_text;
  auto target_start_exact = target.start_exact;
  if (clamp_start && instant_less(target_start, target_start_exact, *source.completion, source.completion_exact)) {
    target_start = *source.completion;
    target_start_text = source.completion_text;
    target_start_exact = source.completion_exact;
  }
  if (!options.business_hours) {
    if (polars && source.completion_exact && target_start_exact)
      return polars_whole_seconds(*source.completion_exact, *target_start_exact);
    // pandas: Timedelta.total_seconds of the exact gap; epoch doubles would
    // lose the sub-second part.
    if (source.completion_exact && target_start_exact)
      if (const auto gap = detail::exact_gap(*source.completion_exact, *target_start_exact))
        return detail::dataframe_gap_seconds(*gap);
    return target_start - *source.completion;
  }
  // pandas holds UTC timestamps (a CSV offset is converted), so business
  // time runs on the UTC clock, from exact microseconds. Round FN: so does
  // the Polars frame (pl.from_pandas of that frame: a UTC Datetime column,
  // which map_elements hands over as datetimes truncated to the microsecond).
  const auto source_utc = source.completion_text
                              ? parse_timestamp_microseconds(*source.completion_text)
                              : std::nullopt;
  const auto target_utc = target_start_text
                              ? parse_timestamp_microseconds(*target_start_text)
                              : std::nullopt;
  if (!source_utc || !target_utc)
    throw std::invalid_argument(
        "DFG table discovery: invalid business-hours timestamp");
  const auto slots = normalized_slots(options);
  const double seconds = detail::business_elapsed_microseconds(*source_utc, *target_utc, slots);
  if (polars && polars_business_int(*source_utc, *target_utc, slots))
    throw std::invalid_argument(polars_business_schema_error(options, seconds));
  return seconds;
}

DfgPerformanceSummary summarize_values(const std::vector<double>& values,
                                       bool polars) {
  DfgPerformanceSummary result;
  result.count = static_cast<std::uint64_t>(values.size());
  if (values.empty()) return result;
  if (!polars) {
    // pandas groupby: Kahan sum, sum / count mean, Welford deviation (NaN
    // for one observation). The aggregates skip a NaN flow (an unclamped NaT
    // start); an edge of only NaN flows sums to 0 and is NaN otherwise
    // (round GU, observed black-box).
    std::vector<double> present;
    for (const double value : values)
      if (!std::isnan(value)) present.push_back(value);
    if (present.size() != values.size()) {
      const double nan = std::numeric_limits<double>::quiet_NaN();
      if (present.empty()) return {0, nan, nan, nan, nan, nan, 0.0};
      auto summary = summarize_values(present, false);
      return summary;
    }
    const auto aggregates = detail::aggregate_performance(values, true);
    result.sum = aggregates.sum;
    result.mean = aggregates.mean;
    result.median = aggregates.median;
    result.minimum = aggregates.minimum;
    result.maximum = aggregates.maximum;
    result.standard_deviation = values.size() > 1
        ? aggregates.stdev : std::numeric_limits<double>::quiet_NaN();
    return result;
  }
  result.sum = std::accumulate(values.begin(), values.end(), 0.0);
  result.mean = result.sum / static_cast<double>(values.size());
  const auto [minimum, maximum] =
      std::minmax_element(values.begin(), values.end());
  result.minimum = *minimum;
  result.maximum = *maximum;
  auto ordered = values;
  std::sort(ordered.begin(), ordered.end());
  const auto middle = ordered.size() / 2;
  // Round FN: Polars' median is the linear quantile, lower + (upper -
  // lower) * 0.5 (an ulp off (a + b) / 2 in about 2% of even groups).
  result.median = ordered.size() % 2 == 0
                      ? ordered[middle - 1] + (ordered[middle] - ordered[middle - 1]) * 0.5
                      : ordered[middle];
  if (values.size() > 1) {
    // Round FN: Polars' group-by std is Welford's running variance in row
    // order (observed black-box on Polars 1.44.1; a two-pass sum of squares
    // was an ulp off in about a fifth of the groups).
    double weight = 0.0, running_mean = 0.0, square_sum = 0.0;
    for (const auto value : values) {
      weight += 1.0;
      const double delta = value - running_mean;
      running_mean += delta / weight;
      square_sum += delta * (value - running_mean);
    }
    result.standard_deviation =
        std::sqrt(square_sum / static_cast<double>(values.size() - 1));
  }
  return result;
}

DfgPerformanceValue select_value(const DfgPerformanceSummary& summary,
                                 const std::vector<double>& values,
                                 const DfgTableOptions& options) {
  if (options.custom_aggregation) return options.custom_aggregation(values);
  switch (options.performance_aggregation) {
    case DfgPerformanceAggregation::kMedian: return summary.median;
    case DfgPerformanceAggregation::kMinimum: return summary.minimum;
    case DfgPerformanceAggregation::kMaximum: return summary.maximum;
    case DfgPerformanceAggregation::kStandardDeviation:
      return summary.standard_deviation;
    case DfgPerformanceAggregation::kSum: return summary.sum;
    case DfgPerformanceAggregation::kRawValues: return values;
    case DfgPerformanceAggregation::kAll: return summary;
    case DfgPerformanceAggregation::kMean: return summary.mean;
  }
  throw std::invalid_argument("DFG table discovery: unsupported aggregation");
}

// Round IQ (observed black-box): an aggregation name get_dfg_graph hands to
// the backend's groupby as it is. pandas' values hold NaN for a NaN flow
// (count, first, last, nunique and the moments skip it, size counts it);
// Polars' hold its non-null values. var and the moments follow the
// groupby's running (Welford) updates; pandas' skew is bias-corrected (NaN
// below three values, 0 for equal ones), Polars' the biased ratio of the
// same moments.
double extra_aggregate(const std::vector<double>& values, const DfgPerformanceSummary& summary,
                       const std::string& key, bool polars) {
  const double nan = std::numeric_limits<double>::quiet_NaN();
  std::vector<double> present;
  for (const double value : values)
    if (!std::isnan(value)) present.push_back(value);
  const auto n = static_cast<double>(present.size());
  if (key == "std") return summary.standard_deviation;
  if (key == "count") return n;
  if (key == "size" || key == "len") return static_cast<double>(values.size());
  if (key == "null_count") return 0.0;
  if (key == "first") return polars ? (values.empty() ? nan : values.front()) : (present.empty() ? nan : present.front());
  if (key == "last") return polars ? (values.empty() ? nan : values.back()) : (present.empty() ? nan : present.back());
  if (key == "nunique" || key == "n_unique") {
    std::set<double> distinct(present.begin(), present.end());
    return static_cast<double>(distinct.size()) + (polars && present.size() != values.size() ? 1.0 : 0.0);
  }
  if (key == "prod" || key == "product") {
    double product = 1.0;
    for (const double value : present) product *= value;
    return product;
  }
  double mean = 0.0, m2 = 0.0, m3 = 0.0, count = 0.0;
  for (const double value : present) {
    count += 1.0;
    const double delta = value - mean;
    const double delta_n = delta / count;
    const double term = delta * delta_n * (count - 1.0);
    m3 += term * delta_n * (count - 2.0) - 3.0 * delta_n * m2;
    m2 += term;
    mean += delta_n;
  }
  if (key == "var") return present.size() < 2 ? nan : m2 / (n - 1.0);
  if (key == "sem") return present.size() < 2 ? nan : std::sqrt(m2 / (n - 1.0)) / std::sqrt(n);
  if (key == "skew") {
    // Polars' group-by skew: the same running moments, biased.
    if (polars) return m2 == 0.0 ? nan : std::sqrt(n) * m3 / std::pow(m2, 1.5);
    if (present.size() < 3) return nan;
    if (m2 == 0.0) return 0.0;
    return (n * std::sqrt(n - 1.0) / (n - 2.0)) * (m3 / std::pow(m2, 1.5));
  }
  throw std::invalid_argument("DFG table discovery: unsupported aggregation");
}

DfgPerformanceStatistics performance_statistics(
    const std::vector<double>& observations, const DfgTableOptions& options,
    bool polars) {
  auto summary = summarize_values(observations, polars);
  // Polars aggregates skip null durations and give null (NaN here) for an
  // edge with none left (except sum, which is 0), and a null sample
  // deviation for one observation.
  const double nan = std::numeric_limits<double>::quiet_NaN();
  if (polars && observations.empty())
    summary = {0, nan, nan, nan, nan, nan, 0.0};
  if (polars && observations.size() == 1) summary.standard_deviation = nan;
  if (!options.aggregation_key.empty() && !options.custom_aggregation)
    return {summary, observations, extra_aggregate(observations, summary, options.aggregation_key, polars)};
  return {summary, observations, select_value(summary, observations, options)};
}

template <typename Key>
void finish_performance(const std::map<Key, std::vector<double>>& values,
                        const DfgTableOptions& options, bool polars,
                        std::map<Key, DfgPerformanceStatistics>& output) {
  for (const auto& [key, observations] : values)
    output.emplace(key, performance_statistics(observations, options, polars));
}

using PairPositions = std::vector<std::pair<std::size_t, std::size_t>>;

PairPositions graph_pairs(const std::vector<TableRow>& rows,
                          const DfgTableOptions& options,
                          DfgTableBackend backend) {
  PairPositions pairs;
  if (backend == DfgTableBackend::kPandas) {
    if (options.window > rows.size()) return pairs;
    for (std::size_t i = 0; i + options.window < rows.size() + 1; ++i) {
      const auto target = i + options.window;
      if (target >= rows.size()) break;
      const auto& source = rows[i].typed_case ? rows[i].shifted_case.as_optional() : rows[i].case_value;
      const auto& next = rows[target].typed_case ? rows[target].shifted_case.as_optional() : rows[target].case_value;
      if (source && next && *source == *next) pairs.emplace_back(i, target);
    }
    return pairs;
  }
  std::map<std::string, std::vector<std::size_t>> by_case;
  for (std::size_t i = 0; i < rows.size(); ++i) {
    if (rows[i].case_value) by_case[*rows[i].case_value].push_back(i);
  }
  for (const auto& [case_id, positions] : by_case) {
    (void)case_id;
    if (options.window > positions.size()) continue;
    for (std::size_t i = 0; i + options.window < positions.size() + 1; ++i) {
      const auto target = i + options.window;
      if (target >= positions.size()) break;
      pairs.emplace_back(positions[i], positions[target]);
    }
  }
  std::sort(pairs.begin(), pairs.end());
  return pairs;
}

// pandas' get_dfg_graph on an XES upload's frame (round IG, observed
// black-box): the rows sort by the typed case column (a mix pandas cannot
// order raises), and each row pairs with the next one whose case equals its
// own after the shift: an int64 or uint64 column compares as float64 there,
// so neighbouring ids that round to one float pair across their cases; a
// float64 column merges them; a gap pairs with no row.
void type_xes_frame_cases(const EventTable& table, const DfgTableOptions& options,
                          std::vector<TableRow>& rows) {
  const auto at = alias_column(table, options.case_id_attribute, SelectorRole::kCase);
  if (!at) return;
  const auto column = detail::shifted_case_column(table, *at);
  std::vector<std::size_t> all(table.rows.size());
  std::iota(all.begin(), all.end(), std::size_t{0});
  std::vector<std::size_t> ranks;
  if (options.sort_caseid_required && options.sort_timestamp_along_case_id)
    ranks = detail::shifted_case_ranks(column, all);
  for (auto& row : rows) {
    const auto position = row.original_position;
    if (position >= table.rows.size()) continue;
    row.typed_case = true;
    row.case_value = column.held[position];
    row.shifted_case = column.shifted[position];
    if (!ranks.empty()) row.case_rank = ranks[position];
  }
}

// Round IO (observed black-box): Polars' copy of read_xes' frame holds the
// case column as Int64, UInt64, Float64 (pandas' float64: ints that round to
// one float are one case, a NaN null), Boolean or String; the sort orders
// the values numerically (nulls first) and the pairs compare them with ==
// (a null pairs with nothing). Each row's case becomes an order-preserving
// key of its value.
void type_polars_xes_frame_cases(const EventTable& table, const DfgTableOptions& options,
                                 std::vector<TableRow>& rows) {
  const auto found = std::find(table.columns.begin(), table.columns.end(), options.case_id_attribute);
  if (found == table.columns.end()) return;
  const auto column = detail::xes_typed_column(table, options.case_id_attribute, true, true);
  if (!column) return;
  const auto hex = [](std::uint64_t value) {
    char buffer[17];
    std::snprintf(buffer, sizeof(buffer), "%016llx", static_cast<unsigned long long>(value));
    return std::string(buffer);
  };
  std::vector<std::optional<std::string>> keys(column->cells.size());
  for (std::size_t r = 0; r < column->cells.size(); ++r) {
    const auto& cell = column->cells[r];
    switch (cell.kind) {
      case detail::PlusCellKind::kFloat: {
        double value = cell.number;
        if (std::isnan(value)) break;
        if (value == 0.0) value = 0.0;
        auto bits = std::bit_cast<std::uint64_t>(value);
        bits = (bits >> 63) ? ~bits : (bits | (std::uint64_t{1} << 63));
        keys[r] = hex(bits);
        break;
      }
      case detail::PlusCellKind::kInt:
        if (!cell.text.empty()) {
          if (cell.text[0] == '-') return;  // an object column outside the model
          keys[r] = hex(std::strtoull(cell.text.c_str(), nullptr, 10));
        } else if (column->dtype == detail::XesFrameDtype::kInt && cell.micros >= 0 &&
                   std::any_of(column->cells.begin(), column->cells.end(),
                               [](const detail::PlusCell& c) { return c.kind == detail::PlusCellKind::kInt && !c.text.empty(); })) {
          keys[r] = hex(static_cast<std::uint64_t>(cell.micros));
        } else {
          keys[r] = hex(static_cast<std::uint64_t>(cell.micros) ^ (std::uint64_t{1} << 63));
        }
        break;
      case detail::PlusCellKind::kBool: keys[r] = cell.micros ? "1" : "0"; break;
      case detail::PlusCellKind::kText: keys[r] = cell.text; break;
      case detail::PlusCellKind::kNaN:
      case detail::PlusCellKind::kNone:
      case detail::PlusCellKind::kNaT: break;
      default: return;
    }
  }
  for (auto& row : rows)
    if (row.original_position < keys.size()) row.case_value = keys[row.original_position];
}

// Round IQ (observed black-box): get_dfg_graph's cost measure over a typed
// cost column of a frame (a CSV upload's format_dataframe frame, an XES
// upload's read_xes frame, or their Polars copies). pandas fills the gaps
// with fillna(0) (an int 0 in an object or text column, 0.0 in a float one)
// and aggregates the shifted objects; Polars fills them with fill_null(0)
// ("0" in a String column; a Datetime column fails resolving it).
struct TypedCost {
  bool polars = false;
  // pandas: int, float, bool, object, str, date; Polars: i64, u64, f64,
  // bool, str, datetime.
  std::string dtype;
  bool gaps = false;  // a missing cell anywhere in the column
  bool nanoseconds = false;  // a datetime column's unit
  // Round JE (observed black-box): read_xes' object column holds its dates
  // as datetime.datetime (Python's own TypeErrors name them so).
  bool object_dates = false;
  struct Cell {
    char kind = 'z';  // 'n' a number, 's' text, 'd' a date, 'z' a gap (filled)
    char python = 'i';  // a number's Python type: 'i' int, 'f' float, 'b' bool
    double number = 0.0;
    std::optional<std::int64_t> integer;  // an int within int64, exactly
    std::optional<std::uint64_t> bits;  // an int within uint64 magnitude, mod 2^64
    std::string text;
  };
  std::vector<Cell> cells;  // per table row
};

std::optional<TypedCost> typed_cost(const EventTable& table, const DfgTableOptions& options, DfgTableBackend backend) {
  if (options.measure != DfgTableMeasure::kCost || !options.cost_attribute || options.cost_attribute->empty())
    return std::nullopt;
  const bool polars = backend == DfgTableBackend::kPolars;
  const bool csv_pandas = !polars && g_csv_frame;
  const bool typed_frame = detail::g_xes_frame_labels && !g_csv_frame;
  if (!csv_pandas && !typed_frame) return std::nullopt;
  const auto& name = *options.cost_attribute;
  TypedCost result;
  result.polars = polars;
  // Round JZ (observed black-box): format_dataframe's case:concept:name
  // and concept:name copies are pandas StringDtype columns ("string"), the
  // str of each case or activity cell, without gaps (it drops such rows).
  if (csv_pandas && (name == "concept:name" || name == "case:concept:name") &&
      std::find(table.columns.begin(), table.columns.end(), name) == table.columns.end()) {
    const auto selector = optional_selector(table, name, SelectorRole::kGeneric);
    const auto role = name == "concept:name" ? FirstClassAttributeRole::kActivity : FirstClassAttributeRole::kCaseId;
    result.dtype = "string";
    for (const auto& row : table.rows) {
      TypedCost::Cell cell;
      const auto* field = row_cell(row, table, selector, role);
      if (!field || field->is_null) {
        result.gaps = true;
      } else {
        cell.kind = 's';
        cell.text = field->value;
      }
      result.cells.push_back(std::move(cell));
    }
    return result;
  }
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(found - table.columns.begin());
  const auto set_cell = [&](TypedCost::Cell& cell, const python::Scalar& scalar) {
    switch (scalar.kind) {
      case python::Scalar::Kind::kInt: {
        cell.kind = 'n';
        cell.number = std::stod(scalar.digits) * (scalar.negative ? -1.0 : 1.0);
        std::uint64_t magnitude = 0;
        const auto parsed = std::from_chars(scalar.digits.data(), scalar.digits.data() + scalar.digits.size(), magnitude);
        if (parsed.ec == std::errc() && magnitude <= (scalar.negative ? 9223372036854775808ULL : 9223372036854775807ULL))
          cell.integer = scalar.negative ? static_cast<std::int64_t>(0 - magnitude) : static_cast<std::int64_t>(magnitude);
        if (parsed.ec == std::errc()) cell.bits = scalar.negative ? 0 - magnitude : magnitude;
        break;
      }
      case python::Scalar::Kind::kFloat: cell.kind = 'n'; cell.python = 'f'; cell.number = scalar.real; break;
      case python::Scalar::Kind::kBool: cell.kind = 'n'; cell.python = 'b'; cell.number = scalar.boolean ? 1.0 : 0.0; break;
      case python::Scalar::Kind::kText: cell.kind = 's'; cell.text = scalar.text; break;
      case python::Scalar::Kind::kDate: cell.kind = 'd'; cell.text = scalar.text; break;
      default: cell.kind = 'z'; result.gaps = true; break;
    }
  };
  if (csv_pandas) {
    const auto type = frame_column_type(*g_csv_frame, name);
    if (!type) return std::nullopt;
    DataFrameColumn column;
    column.key = name;
    column.type = *type;
    switch (*type) {
      case DataFrameColumnType::kInt64: result.dtype = "int"; break;
      case DataFrameColumnType::kFloat64: result.dtype = "float"; break;
      case DataFrameColumnType::kBool: result.dtype = "bool"; break;
      case DataFrameColumnType::kString: result.dtype = "str"; break;
      case DataFrameColumnType::kObject: result.dtype = "object"; break;
      case DataFrameColumnType::kDate: result.dtype = "date"; break;
    }
    // A column read_csv keeps as written holds '' cells (round IV).
    const bool literal = literal_text_column(g_csv_frame->dataframe_columns.get(), name);
    for (const auto& row : table.rows) {
      TypedCost::Cell cell;
      const EventAttribute* field = at < row.size() && row[at] ? &*row[at] : nullptr;
      if (!field || field->is_null || (field->value.empty() && !literal)) {
        result.gaps = true;
      } else {
        auto scalar = python::from_attribute(csv_dataframe_cell(column, field->value));
        // read_csv's object column of booleans beside a gap holds Python bools.
        if (*type == DataFrameColumnType::kObject && scalar.kind == python::Scalar::Kind::kText) {
          std::string lower = scalar.text;
          for (auto& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
          if (lower == "true" || lower == "false") scalar = python::boolean(lower == "true");
        }
        if (python::is_missing(scalar)) result.gaps = true;
        else set_cell(cell, scalar);
      }
      result.cells.push_back(std::move(cell));
    }
  } else {
    std::vector<python::Scalar> scalars;
    // Round KA (observed black-box): a valueless value is read_xes' None,
    // which stops pandas' int range check ([0, None, -2**63, 2**64-1] is
    // float64, its Polars copy Float64).
    for (const auto& row : table.rows)
      scalars.push_back(detail::frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, name));
    auto column = detail::frame_key_column(std::move(scalars));
    const bool empty = std::all_of(column.cells.begin(), column.cells.end(), detail::frame_key_missing);
    if (polars) {
      result.dtype = empty ? "f64" : column.dtype == detail::FrameKeyDtype::kDatetime ? "datetime"
                                                                                       : detail::frame_key_polars_dtype(column.dtype);
      // An int column past int64 (read_xes' uint64) copies to UInt64.
      if (column.dtype == detail::FrameKeyDtype::kInt64 &&
          std::any_of(column.cells.begin(), column.cells.end(), [](const python::Scalar& cell) {
            return cell.kind == python::Scalar::Kind::kInt && !cell.negative &&
                   (cell.digits.size() > 19 || (cell.digits.size() == 19 && cell.digits > "9223372036854775807"));
          }))
        result.dtype = "u64";
    } else {
      switch (column.dtype) {
        case detail::FrameKeyDtype::kInt64: result.dtype = "int"; break;
        case detail::FrameKeyDtype::kFloat64: result.dtype = "float"; break;
        case detail::FrameKeyDtype::kBool: result.dtype = "bool"; break;
        case detail::FrameKeyDtype::kStr: result.dtype = "str"; break;
        case detail::FrameKeyDtype::kObject: result.dtype = "object"; break;
        case detail::FrameKeyDtype::kDatetime: result.dtype = "date"; break;
      }
      if (empty) result.dtype = "float";
      result.object_dates = result.dtype == "object";
    }
    for (const auto& scalar : column.cells) {
      TypedCost::Cell cell;
      if (python::is_missing(scalar)) result.gaps = true;
      else if (polars && result.dtype == "str") { cell.kind = 's'; cell.text = python::str(scalar); }
      else set_cell(cell, detail::frame_key_object(scalar, column.dtype));
      result.cells.push_back(std::move(cell));
    }
  }
  if (result.dtype == "datetime" || result.dtype == "date") {
    const auto declared = declared_datetime_unit(table, name);
    result.nanoseconds = declared.value_or(false);
    if (!declared)
      for (const auto& row : table.rows)
        if (at < row.size() && row[at] && sub_microsecond(row[at]->value)) result.nanoseconds = true;
  }
  // Polars' fill_null(0) on a String column writes "0".
  if (polars && result.dtype == "str")
    for (auto& cell : result.cells)
      if (cell.kind == 'z') { cell.kind = 's'; cell.text = "0"; }
  return result;
}

// Python's float() of a text: the number, or nullopt where it raises.
std::optional<double> python_float_text(const std::string& text) {
  static const std::regex number(
      R"(\s*[+-]?((\d(_?\d)*)(\.(\d(_?\d)*)?)?|\.\d(_?\d)*)([eE][+-]?\d(_?\d)*)?\s*)");
  static const std::regex word(R"(\s*[+-]?(inf|infinity|nan)\s*)", std::regex::icase);
  if (std::regex_match(text, number)) {
    std::string digits;
    for (const char c : text)
      if (c != '_' && !std::isspace(static_cast<unsigned char>(c))) digits.push_back(c);
    return std::strtod(digits.c_str(), nullptr);
  }
  if (std::regex_match(text, word)) {
    std::string lower;
    for (const char c : text)
      if (!std::isspace(static_cast<unsigned char>(c))) lower.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
    const bool negative = lower[0] == '-';
    if (lower.find("nan") != std::string::npos) return std::numeric_limits<double>::quiet_NaN();
    return negative ? -std::numeric_limits<double>::infinity() : std::numeric_limits<double>::infinity();
  }
  return std::nullopt;
}

// Python's repr of a text (single quotes unless it holds one and no double).
std::string python_text_repr(const std::string& text) {
  const bool double_quotes = text.find('\'') != std::string::npos && text.find('"') == std::string::npos;
  const char quote = double_quotes ? '"' : '\'';
  std::string out(1, quote);
  for (const char c : text) {
    if (c == '\\') out += "\\\\";
    else if (c == quote) out += std::string("\\") + quote;
    else if (c == '\n') out += "\\n";
    else if (c == '\t') out += "\\t";
    else out.push_back(c);
  }
  return out + quote;
}

// The Polars plan get_dfg_graph's cost measure resolves (round IQ): the
// flow-time node, the start clamp when the frame holds the start column,
// keep_once_per_case's UNIQUE, the shifted and filtered pairs, the sort,
// fill_null, the selected columns and the start alias.
std::string polars_cost_plan(const EventTable& table, const DfgTableOptions& options, const std::string& fill) {
  const auto q = [](const std::string& name) { return "col(" + detail::polars_frame_quoted(name) + ")"; };
  const auto& case_key = options.case_id_attribute;
  const auto& activity_key = options.activity_attribute;
  const auto& target = options.target_activity_attribute.empty() ? activity_key : options.target_activity_attribute;
  const auto& timestamp_key = options.timestamp_attribute;
  const auto& cost_key = *options.cost_attribute;
  const std::string start_key = options.start_timestamp_attribute && !options.start_timestamp_attribute->empty()
                                    ? *options.start_timestamp_attribute : std::string("start_timestamp");
  const bool aliased = std::find(table.columns.begin(), table.columns.end(), start_key) == table.columns.end();
  std::vector<std::string> selected;
  for (const auto& name : table.columns)
    if (name == case_key || name == activity_key || name == target || name == timestamp_key || name == start_key ||
        name == cost_key)
      selected.push_back(name);
  if (aliased) selected.push_back(start_key);
  const auto shift = [&](const std::string& name) {
    return q(name) + ".shift([dyn int: -" + std::to_string(options.window) + "]).over([" + q(case_key) + "]).alias(" +
           detail::polars_frame_quoted(name + "_2") + ")";
  };
  const auto spaces = [](std::size_t n) { return std::string(n, ' '); };
  std::string out = " WITH_COLUMNS:\n [" +
                    (options.business_hours
                         ? q(timestamp_key) + ".as_struct([" + q(start_key + "_2") + "]).python_udf()"
                         : "((" + q(start_key + "_2") + " - " + q(timestamp_key) + ")).dt.total_seconds()") +
                    ".alias(\"@@flow_time\")] \n";
  std::size_t pad = 2;
  if (!aliased && start_key != timestamp_key) {
    out += spaces(3) + "WITH_COLUMNS:\n" + spaces(3) + "[" + q(start_key + "_2") + ".max_horizontal([" +
           q(timestamp_key) + "])] \n";
    pad = 4;
  }
  if (options.keep_once_per_case) {
    out += spaces(pad) + "UNIQUE[maintain_order: false, keep_strategy: First] BY Some([" +
           detail::polars_frame_quoted(case_key) + ", " + detail::polars_frame_quoted(activity_key) + ", " +
           detail::polars_frame_quoted(target + "_2") + "])\n";
    pad += 2;
  }
  out += spaces(pad) + "FILTER " + q(target + "_2") + ".is_not_null()\n" + spaces(pad) + "FROM\n" + spaces(pad + 2) +
         "FILTER " + q(case_key + "_2") + ".is_not_null()\n" + spaces(pad + 2) + "FROM\n" + spaces(pad + 5) +
         "WITH_COLUMNS:\n" + spaces(pad + 5) + "[" + shift(case_key) + ", " + shift(target) + ", " + shift(start_key) +
         ", " + shift(timestamp_key) + ", " + shift(cost_key) + "] \n" + spaces(pad + 6) + "SORT BY [" + q(case_key) +
         ", " + q(start_key) + ", " + q(timestamp_key) + "]\n" + spaces(pad + 9) + "WITH_COLUMNS:\n" + spaces(pad + 9) +
         "[" + q(cost_key) + ".fill_null([" + fill + "])] \n";
  const std::size_t select = pad + 10;
  out += spaces(select) + "SELECT " + detail::polars_plan_cols(selected) + "\n";
  if (aliased)
    out += spaces(select + 3) + "WITH_COLUMNS:\n" + spaces(select + 3) + "[" + q(timestamp_key) + ".alias(" +
           detail::polars_frame_quoted(start_key) + ")] \n" + spaces(select + 4) + detail::polars_df_node(table.columns) + "\n";
  else
    out += spaces(select + 2) + detail::polars_df_node(table.columns) + "\n";
  return out;
}

// Polars fails fill_null(0) on a Datetime cost column while resolving it,
// before any other step of the cost measure (round IQ).
void check_polars_datetime_cost(const EventTable& table, const DfgTableOptions& options, const TypedCost& cost) {
  if (!cost.polars || cost.dtype != "datetime") return;
  const auto q = [](const std::string& name) { return "col(" + detail::polars_frame_quoted(name) + ")"; };
  const auto& cost_key = *options.cost_attribute;
  const std::string start_key = options.start_timestamp_attribute && !options.start_timestamp_attribute->empty()
                                    ? *options.start_timestamp_attribute : std::string("start_timestamp");
  const bool aliased = std::find(table.columns.begin(), table.columns.end(), start_key) == table.columns.end();
  const auto& target = options.target_activity_attribute.empty() ? options.activity_attribute
                                                                 : options.target_activity_attribute;
  std::vector<std::string> selected;
  for (const auto& name : table.columns)
    if (name == options.case_id_attribute || name == options.activity_attribute || name == target ||
        name == options.timestamp_attribute || name == start_key || name == cost_key)
      selected.push_back(name);
  if (aliased) selected.push_back(start_key);
  const std::string datetime = cost.nanoseconds ? "datetime[ns, UTC]" : "datetime[\xce\xbcs, UTC]";
  std::string text = "InvalidOperationError: got invalid or ambiguous dtypes: '[" + datetime +
                     ", dyn int]' in expression 'fill_null'\n\nConsider explicitly casting your input types to resolve "
                     "potential ambiguity.\n\nResolved plan until failure:\n\n\t---> FAILED HERE RESOLVING 'with_columns' "
                     "failed <---\n WITH_COLUMNS:\n [" + q(cost_key) + ".fill_null([dyn int: 0])] \n  SELECT " +
                     detail::polars_plan_cols(selected) + "\n";
  if (aliased)
    text += "     WITH_COLUMNS:\n     [" + q(options.timestamp_attribute) + ".alias(" +
            detail::polars_frame_quoted(start_key) + ")] \n      " + detail::polars_df_node(table.columns) + "\n";
  else
    text += "    " + detail::polars_df_node(table.columns) + "\n";
  throw std::invalid_argument(text + "\nThis error occurred with the following context stack:\n\t[1] 'with_columns' failed\n");
}

// The aggregation's name as the backend calls it.
std::string cost_aggregation_name(const DfgTableOptions& options) {
  if (!options.aggregation_key.empty()) return options.aggregation_key;
  switch (options.performance_aggregation) {
    case DfgPerformanceAggregation::kMean: return "mean";
    case DfgPerformanceAggregation::kMedian: return "median";
    case DfgPerformanceAggregation::kMinimum: return "min";
    case DfgPerformanceAggregation::kMaximum: return "max";
    case DfgPerformanceAggregation::kStandardDeviation: return "stdev";
    case DfgPerformanceAggregation::kSum: return "sum";
    case DfgPerformanceAggregation::kRawValues: return "raw_values";
    case DfgPerformanceAggregation::kAll: return "all";
  }
  return "mean";
}

// The cost measure's outcome over the typed cells of each group (in the
// groupby's key order, each in the sorted frame's row order): throws the
// backend's error, or the route's own where pm4py answers objects the JSON
// does not carry (texts, Timestamps); returns per-group values that replace
// the numeric aggregate (counts over texts, NaN for Polars' text moments,
// pandas' std over float() of an object column's texts), or nothing when
// every value is a number.
using CostGroups = std::map<std::pair<std::string, std::string>, std::vector<std::size_t>>;
std::optional<std::map<std::pair<std::string, std::string>, double>> typed_cost_outcome(
    const EventTable& table, const DfgTableOptions& options, const TypedCost& cost, const CostGroups& groups,
    const std::vector<std::size_t>& kept_order) {
  bool text = false, date = false;
  for (const auto& [key, positions] : groups)
    for (const auto position : positions) {
      text = text || cost.cells[position].kind == 's';
      date = date || cost.cells[position].kind == 'd';
    }
  const auto agg = cost_aggregation_name(options);
  const std::string date_name = cost.object_dates ? "datetime.datetime" : "Timestamp";
  const auto declared = [] {
    return std::invalid_argument("DFG table discovery: cost values must be finite numbers");
  };
  std::map<std::pair<std::string, std::string>, double> values;
  const auto python_key = [&](const TypedCost::Cell& cell) {
    if (cell.kind == 's') return "s" + cell.text;
    if (cell.kind == 'd') return "d" + cell.text;
    const double number = cell.kind == 'z' ? 0.0 : cell.number;
    char buffer[40];
    std::snprintf(buffer, sizeof buffer, "%.17g", number == 0.0 ? 0.0 : number);
    return "n" + std::string(buffer);
  };
  const auto counts = [&](bool distinct) {
    for (const auto& [key, positions] : groups) {
      std::set<std::string> seen;
      for (const auto position : positions) seen.insert(python_key(cost.cells[position]));
      values[key] = static_cast<double>(distinct ? seen.size() : positions.size());
    }
    return values;
  };
  if (cost.polars) {
    // An Int64 or UInt64 column sums and multiplies in its own dtype,
    // wrapping around.
    if ((cost.dtype == "i64" || cost.dtype == "u64") && (agg == "sum" || agg == "all" || agg == "product")) {
      const bool product = agg == "product";
      for (const auto& [key, positions] : groups) {
        std::uint64_t total = product ? 1 : 0;
        for (const auto position : positions) {
          const auto& cell = cost.cells[position];
          const std::uint64_t bits = cell.kind == 'n' ? cell.bits.value_or(0) : 0;  // a gap is filled with 0
          total = product ? total * bits : total + bits;
        }
        values[key] = cost.dtype == "u64" ? static_cast<double>(total) : static_cast<double>(static_cast<std::int64_t>(total));
      }
      return values;
    }
    if (cost.dtype != "str") return std::nullopt;  // datetime failed earlier
    if (agg == "count" || agg == "len") return counts(false);
    if (agg == "n_unique") return counts(true);
    if (agg == "null_count") {
      for (const auto& [key, positions] : groups) values[key] = 0.0;
      return values;
    }
    if (agg == "mean" || agg == "median" || agg == "std" || agg == "var") {
      for (const auto& [key, positions] : groups) values[key] = std::numeric_limits<double>::quiet_NaN();
      return values;
    }
    if (agg == "sum" || agg == "all")
      throw std::invalid_argument("InvalidOperationError: `sum` operation not supported for dtype `str`\n\nResolved plan "
                                  "until failure:\n\n\t---> FAILED HERE RESOLVING 'group_by' <---\n" +
                                  polars_cost_plan(table, options, "\"0\"") +
                                  "\nThis error occurred with the following context stack:\n\t[1] 'group_by'\n");
    const auto q = [](const std::string& name) { return "col(" + detail::polars_frame_quoted(name) + ")"; };
    const auto shifted = q(*options.cost_attribute + "_2");
    if (agg == "product")
      throw std::invalid_argument("InvalidOperationError: `product` operation not supported for dtype `str`\n\nThis "
                                  "error occurred in the following expression:\n\t" + shifted + ".product()\n");
    if (agg == "skew") {
      std::vector<std::string> failing;
      for (const auto position : kept_order) {
        const auto& cell = cost.cells[position];
        if (!python_float_text(cell.text)) failing.push_back("\"" + cell.text + "\"");
      }
      if (!failing.empty()) {
        std::string list;
        if (failing.size() <= 3) {
          for (std::size_t i = 0; i < failing.size(); ++i) list += (i ? ", " : "") + failing[i];
        } else {
          list = failing[0] + ", " + failing[1] + ", \xe2\x80\xa6 " + failing[std::min<std::size_t>(failing.size(), 10) - 1];
        }
        throw std::invalid_argument("InvalidOperationError: conversion from `str` to `f64` failed in column '" +
                                    *options.cost_attribute + "_2' for " + std::to_string(failing.size()) + " out of " +
                                    std::to_string(kept_order.size()) + " values: [" + list + "]" +
                                    (failing.size() > 10 ? "\n\nDid not show all failed cases as there were too many." : "") +
                                    "\n\nThis error occurred in the following expression:\n\t" + shifted +
                                    ".strict_cast(Float64)\nwhile evaluating this larger expression:\n\t" + shifted +
                                    ".strict_cast(Float64).skew()\n");
      }
    }
    throw declared();
  }
  // pandas. A text column without gaps keeps pandas' str dtype, a date
  // column without gaps its datetime64 dtype: both refuse the arithmetic
  // aggregations by their dtype, kept rows or not.
  const bool str_dtype = (cost.dtype == "str" || cost.dtype == "string") && !cost.gaps;
  const bool date_dtype = cost.dtype == "date" && !cost.gaps;
  if (str_dtype) {
    if (agg == "count" || agg == "size") return counts(false);
    if (agg == "nunique") return counts(true);
    if (agg == "mean" || agg == "median" || agg == "std" || agg == "var" || agg == "sem" || agg == "skew" ||
        agg == "prod" || agg == "all")
      throw std::invalid_argument("TypeError: dtype '" + cost.dtype + "' does not support operation '" +
                                  (agg == "all" ? std::string("mean") : agg) + "'");
    throw declared();
  }
  if (date_dtype) {
    if (agg == "count" || agg == "size") return counts(false);
    if (agg == "nunique") return counts(true);
    if (agg == "sum" || agg == "all" || agg == "prod" || agg == "var" || agg == "skew")
      throw std::invalid_argument("TypeError: datetime64 type does not support operation '" +
                                  (agg == "all" ? std::string("sum") : agg) + "'");
    throw declared();
  }
  if (!text && !date) return std::nullopt;
  if (agg == "count" || agg == "size") return counts(false);
  if (agg == "nunique") return counts(true);
  // An object column (the gaps filled with 0): the groupby falls back to
  // Python, wrapping a failure with the dtype the kept values infer (str for
  // texts alone, datetime64 for Timestamps alone, else object).
  bool all_text = true, all_dates = true;
  for (const auto position : kept_order) {
    all_text = all_text && cost.cells[position].kind == 's';
    all_dates = all_dates && cost.cells[position].kind == 'd';
  }
  const std::string inferred = all_text ? "str"
                               : all_dates ? (cost.nanoseconds ? "datetime64[ns, UTC]" : "datetime64[us, UTC]")
                                           : "object";
  const auto kinds = [&](const std::vector<std::size_t>& positions) {
    bool s = false, d = false, n = false;
    for (const auto position : positions) {
      const char kind = cost.cells[position].kind;
      s = s || kind == 's';
      d = d || kind == 'd';
      n = n || kind == 'n' || kind == 'z';
    }
    return std::make_tuple(s, d, n);
  };
  const auto failed = [&](const std::string& how) {
    return std::invalid_argument("TypeError: agg function failed [how->" + how + ",dtype->" + inferred + "]");
  };
  if (agg == "var") throw failed("var");
  // median converts each edge's objects to floats (texts of numbers beside
  // numbers average); an edge of texts alone infers pandas' str dtype and
  // fails, and so does an edge with Timestamps.
  if (agg == "median" && !all_dates) {
    for (const auto& [key, positions] : groups) {
      const auto [s, d, n] = kinds(positions);
      if ((s && !n) || d) throw failed("median");
      // Round JE (observed black-box): each edge's objects convert to
      // numbers only where lib.infer_dtype finds them convertible: any int
      // (a filled gap is the int 0) makes them "mixed-integer"; without one,
      // two of bools, floats and texts are "mixed" and fail.
      bool has_int = false, has_bool = false, has_float = false;
      for (const auto position : positions) {
        const auto& cell = cost.cells[position];
        if (cell.kind == 'z' || (cell.kind == 'n' && cell.python == 'i')) has_int = true;
        else if (cell.kind == 'n' && cell.python == 'b') has_bool = true;
        else if (cell.kind == 'n') has_float = true;
      }
      if (!has_int && int(has_bool) + int(has_float) + int(s) > 1) throw failed("median");
      for (const auto position : positions) {
        const auto& cell = cost.cells[position];
        if (cell.kind == 's' && !python_float_text(cell.text)) throw failed("median");
      }
    }
    for (const auto& [key, positions] : groups) {
      std::vector<double> numbers;
      for (const auto position : positions) {
        const auto& cell = cost.cells[position];
        numbers.push_back(cell.kind == 's' ? *python_float_text(cell.text) : cell.kind == 'z' ? 0.0 : cell.number);
      }
      std::sort(numbers.begin(), numbers.end());
      const auto middle = numbers.size() / 2;
      values[key] = numbers.empty() ? std::numeric_limits<double>::quiet_NaN()
                    : numbers.size() % 2 ? numbers[middle] : (numbers[middle - 1] + numbers[middle]) / 2.0;
    }
    return values;
  }
  if (agg == "mean" || agg == "median" || agg == "all") {
    if (!all_dates) throw failed(agg == "all" ? "mean" : agg);
    if (agg == "all") {
      for (const auto& [key, positions] : groups) {
        std::size_t stamps = 0;
        for (const auto position : positions) stamps += cost.cells[position].kind == 'd';
        if (stamps >= 2)
          throw std::invalid_argument("TypeError: unsupported operand type(s) for +: '" + date_name + "' and '" +
                                      date_name + "'");
      }
      throw std::invalid_argument("TypeError: float() argument must be a string or a real number, not '" + date_name +
                                  "'");
    }
    throw declared();
  }
  if (agg == "prod" && (all_text || all_dates)) throw failed("prod");
  if (agg == "sum") {
    // Each edge's running Python sum over the kept rows in the frame's
    // order, starting from its first object.
    std::map<std::pair<std::string, std::string>, char> running;  // 'i', 'f', 'b', 's', 'd'
    std::map<std::size_t, std::pair<std::string, std::string>> group_of;
    for (const auto& [key, positions] : groups)
      for (const auto position : positions) group_of[position] = key;
    const auto name = [&](char type) -> std::string {
      switch (type) {
        case 'f': return "float";
        case 'b': return "bool";
        case 's': return "str";
        case 'd': return date_name;
        default: return "int";
      }
    };
    for (const auto position : kept_order) {
      const auto& cell = cost.cells[position];
      const char type = cell.kind == 's' ? 's' : cell.kind == 'd' ? 'd' : cell.kind == 'z' ? 'i' : cell.python;
      const auto found = group_of.find(position);
      if (found == group_of.end()) continue;
      auto [slot, first] = running.emplace(found->second, type);
      if (first) continue;
      const char held = slot->second;
      const bool held_number = held != 's' && held != 'd', number = type != 's' && type != 'd';
      if (held_number && number) {
        slot->second = held == 'f' || type == 'f' ? 'f' : 'i';
      } else if (held == 's' && type == 's') {
      } else if (held == 's') {
        throw std::invalid_argument("TypeError: can only concatenate str (not \"" + name(type) + "\") to str");
      } else if (!cost.object_dates && ((held == 'd' && number) || (held_number && type == 'd'))) {
        throw std::invalid_argument("TypeError: Addition/subtraction of integers and integer-arrays with Timestamp is no "
                                    "longer supported.  Instead of adding/subtracting `n`, use `n * obj.freq`");
      } else {
        throw std::invalid_argument("TypeError: unsupported operand type(s) for +: '" + name(held) + "' and '" +
                                    name(type) + "'");
      }
    }
    for (const auto& [key, type] : running)
      if (type == 's' || type == 'd') throw declared();
    return std::nullopt;
  }
  if (agg == "min" || agg == "max") {
    for (const auto& [key, positions] : groups) {
      const auto [s, d, n] = kinds(positions);
      // Round JE (observed black-box): any two kinds that Python does not
      // order (a text beside a date too).
      if (int(s) + int(d) + int(n) > 1)
        throw std::invalid_argument("TypeError: agg function failed [how->" + agg + ",dtype->object]");
    }
    throw declared();
  }
  if (agg == "std" || agg == "sem" || agg == "skew") {
    // float() of each kept value in the frame's order, then the moments.
    std::map<std::size_t, double> converted;
    for (const auto position : kept_order) {
      const auto& cell = cost.cells[position];
      if (cell.kind == 'd')
        throw std::invalid_argument("TypeError: float() argument must be a string or a real number, not '" + date_name +
                                    "'");
      if (cell.kind == 's') {
        const auto number = python_float_text(cell.text);
        if (!number)
          throw std::invalid_argument("ValueError: could not convert string to float: " + python_text_repr(cell.text));
        converted[position] = *number;
      } else {
        converted[position] = cell.kind == 'z' ? 0.0 : cell.number;
      }
    }
    for (const auto& [key, positions] : groups) {
      std::vector<double> numbers;
      for (const auto position : positions) numbers.push_back(converted[position]);
      DfgPerformanceSummary summary;
      double mean = 0.0, m2 = 0.0, count = 0.0;
      for (const double value : numbers) {
        count += 1.0;
        const double delta = value - mean;
        mean += delta / count;
        m2 += delta * (value - mean);
      }
      summary.standard_deviation = numbers.size() < 2 ? std::numeric_limits<double>::quiet_NaN() : std::sqrt(m2 / (count - 1.0));
      values[key] = extra_aggregate(numbers, summary, agg, false);
    }
    return values;
  }
  throw declared();
}

// Round JF (observed black-box): the Polars adapter fills a cost column's
// nulls before its sort (col(cost).fill_null([0]) for ints, [0.0] for
// floats, ["0"] for text, a strict Int32 cast first for booleans). "" when
// no fill node applies (pandas, another measure, a missing cost column);
// nullopt when the column's dtype is not one of those (dates fail their own
// way).
std::optional<std::string> polars_cost_fill(const EventTable& table, const DfgTableOptions& options,
                                            DfgTableBackend backend, const TypedCost* model) {
  if (options.measure != DfgTableMeasure::kCost || !options.cost_attribute || options.cost_attribute->empty() ||
      backend != DfgTableBackend::kPolars ||
      std::find(table.columns.begin(), table.columns.end(), *options.cost_attribute) == table.columns.end())
    return std::string();
  std::string dtype;
  if (model) {
    dtype = model->dtype;
  } else if (g_csv_frame) {
    const auto type = frame_column_type(*g_csv_frame, *options.cost_attribute);
    if (!type) return std::nullopt;
    switch (*type) {
      case DataFrameColumnType::kInt64: dtype = "i64"; break;
      case DataFrameColumnType::kFloat64: dtype = "f64"; break;
      case DataFrameColumnType::kBool: dtype = "bool"; break;
      case DataFrameColumnType::kString: dtype = "str"; break;
      default: return std::nullopt;
    }
  }
  if (dtype == "i64" || dtype == "u64") return std::string(".fill_null([0])");
  if (dtype == "f64") return std::string(".fill_null([0.0])");
  if (dtype == "str") return std::string(".fill_null([\"0\"])");
  if (dtype == "bool") return std::string(".strict_cast(Int32).fill_null([0])");
  return std::nullopt;
}

DfgTableResult discover_table_dfg(const EventTable& table,
                                  const DfgTableOptions& options,
                                  DfgTableBackend backend) {
  if (options.measure != DfgTableMeasure::kFrequency &&
      options.measure != DfgTableMeasure::kPerformance &&
      options.measure != DfgTableMeasure::kBoth &&
      options.measure != DfgTableMeasure::kCost)
    throw std::invalid_argument("DFG table discovery: unsupported measure");
  if (options.measure == DfgTableMeasure::kCost &&
      (!options.cost_attribute || options.cost_attribute->empty())) {
    throw std::invalid_argument(
        "DFG table discovery: cost measure requires a cost selector");
  }
  const bool timestamp_sort_requested = options.sort_timestamp_along_case_id;
  const bool computes_duration =
      options.measure == DfgTableMeasure::kPerformance ||
      options.measure == DfgTableMeasure::kBoth;
  const bool reads_timestamps = computes_duration || timestamp_sort_requested;
  const bool requires_completion =
      computes_duration ||
      (backend == DfgTableBackend::kPandas && timestamp_sort_requested);
  const bool polars = backend == DfgTableBackend::kPolars;
  // Round IQ: a typed cost column of a frame (typed_cost).
  const auto cost_model = typed_cost(table, options, backend);
  // Round JF (observed black-box): the lazy frame resolves its plan (the key
  // columns, the cost column's fill_null) before naming the aggregation.
  const auto check_aggregation = [&] {
  if (polars && (computes_duration || options.measure == DfgTableMeasure::kCost) &&
      !options.custom_aggregation) {
    // The lazy adapter names its aggregations differently from the eager one.
    if (options.performance_aggregation == DfgPerformanceAggregation::kStandardDeviation && options.aggregation_key.empty())
      throw std::invalid_argument("Unsupported aggregation key: stdev");
    if (options.performance_aggregation == DfgPerformanceAggregation::kRawValues && options.aggregation_key.empty())
      throw std::invalid_argument("'ExprListNameSpace' object is not callable");
    // Round IQ: pm4py checks hasattr(pl.Expr, key) before collecting.
    static const std::set<std::string> polars_keys = {"std", "var", "count", "len", "first", "last",
                                                       "n_unique", "product", "skew", "null_count"};
    if (!options.aggregation_key.empty() && !polars_keys.contains(options.aggregation_key))
      throw std::invalid_argument("ValueError: Unsupported aggregation key: " + options.aggregation_key);
  }
  };
  // Round IO (observed black-box): pm4py's get_dfg_graph on an XES upload's
  // frame (reduce_columns) selects the case, activity, target activity,
  // timestamp and start columns. pandas: a missing timestamp column raises
  // KeyError of its name; other missing columns KeyError "[...] not in
  // index", listed in the set order of the selection. Polars resolves its
  // plan: a missing timestamp fails the start alias (with_columns), a
  // missing case the sort, a missing target or activity the group_by; and it
  // shifts the case, target activity, start and timestamp columns into
  // "<key>_2" copies in one with_columns, so a target naming the case,
  // start or timestamp column (or a start key naming the timestamp column)
  // names one copy twice (a ComputeError). Each error carries the plan
  // resolved so far.
  // Round IP: a CSV upload's pandas frame (g_csv_frame) the same.
  // Round JF: the cost measure too (its cost column joins the selection).
  const auto cost_fill = polars_cost_fill(table, options, backend, cost_model ? &*cost_model : nullptr);
  // Round JF (observed black-box): a column the group_by resolves (activity,
  // target, flow times) fails after the aggregation is named (but before it
  // for the measure both, whose frequency resolves the plan first); the
  // columns the lazy frame's earlier steps resolve fail before it.
  try {
  if ((detail::g_xes_frame_labels || g_csv_frame) && options.reduce_columns && !g_dfg_keys_checked) {
    const auto& source = options.activity_attribute;
    const auto& target = options.target_activity_attribute.empty() ? source : options.target_activity_attribute;
    const auto& cases = options.case_id_attribute;
    const auto& timestamp = options.timestamp_attribute;
    const bool explicit_start = options.start_timestamp_attribute && !options.start_timestamp_attribute->empty();
    // A CSV frame's table names format_dataframe's copies by the selected
    // columns: the frame holds case:concept:name, concept:name and
    // time:timestamp whatever the header.
    const auto held = [&](const std::string& name) {
      if (g_csv_frame && (name == "case:concept:name" || name == "concept:name" || name == "time:timestamp")) return true;
      return std::find(table.columns.begin(), table.columns.end(), name) != table.columns.end();
    };
    if (!polars) {
      // Without a start column (and no start key given) pandas adds
      // start_timestamp as a copy of the timestamps first: a missing
      // timestamp column fails there (round JF: only then).
      if (!held(timestamp) && !explicit_start && !held("start_timestamp"))
        throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr(timestamp));
      const std::string start = explicit_start ? *options.start_timestamp_attribute : std::string("start_timestamp");
      // Round JF (observed black-box, 2,100 random key sets): the selection
      // is list(set([case, activity, target]) | set([start, timestamp])),
      // and the cost measure then adds its cost column (set.add).
      const auto present = [&](const std::string& name) {
        return held(name) || (!explicit_start && name == "start_timestamp");
      };
      const bool cost = options.measure == DfgTableMeasure::kCost;
      std::vector<std::string> missing;
      const auto order = detail::python_str_set_union_order(
          {cases, source, target}, {start, timestamp},
          cost ? std::vector<std::string>{*options.cost_attribute} : std::vector<std::string>{});
      std::vector<std::string> plain{cases, source, target, start, timestamp};
      if (cost) plain.push_back(*options.cost_attribute);
      for (const auto& name : order ? *order : plain)
        if (!present(name) && std::find(missing.begin(), missing.end(), name) == missing.end()) missing.push_back(name);
      if (!missing.empty()) {
        std::string list = "[";
        for (std::size_t i = 0; i < missing.size(); ++i) list += (i ? ", " : "") + detail::frame_python_str_repr(missing[i]);
        throw std::invalid_argument("KeyError: \"" + list + "] not in index\"");
      }
    } else {
      const std::string start = explicit_start ? *options.start_timestamp_attribute : std::string("start_timestamp");
      const bool aliased = !held(start);
      {
        std::vector<std::string> selected;
        // Round JF: the cost measure selects its cost column too, fills its
        // nulls before the sort and shifts it beside the others; its flow
        // times make the plan the performance measure's.
        const bool cost = options.measure == DfgTableMeasure::kCost;
        const std::string cost_name = cost ? *options.cost_attribute : std::string();
        const bool flows = computes_duration || cost;
        const std::string fill_node =
            cost && cost_fill ? "col(" + detail::polars_frame_quoted(cost_name) + ")" + *cost_fill : std::string();
        for (const auto& column : table.columns)
          if (column == source || column == target || column == timestamp || column == cases || column == start ||
              (cost && column == cost_name))
            selected.push_back(column);
        if (aliased) selected.push_back(start);
        std::vector<std::string> tail{"with_columns", "filter", "filter"};
        if (options.keep_once_per_case) tail.push_back("unique");
        if (flows) {
          tail.push_back("with_columns");
          if (!aliased && start != timestamp) tail.push_back("with_columns");
        }
        tail.push_back("group_by");
        std::optional<std::string> missing;
        std::vector<std::string> sort_by{cases, start, timestamp};
        std::vector<std::string> stack = tail;
        if (!held(timestamp) && aliased) {
          std::string message = "unable to find column " + detail::polars_frame_quoted(timestamp) + "; valid columns: [";
          for (std::size_t i = 0; i < table.columns.size(); ++i)
            message += (i ? ", " : "") + detail::polars_frame_quoted(table.columns[i]);
          message += "]";
          if (const auto hint = detail::polars_column_hint(timestamp, table.columns))
            message += "\n\nDid you mean " + detail::polars_frame_quoted(*hint) + "?";
          throw std::invalid_argument(message + "\n\nResolved plan until failure:\n\n\t---> FAILED HERE RESOLVING "
                                      "'with_columns' <---\n" + detail::polars_df_node(table.columns) +
                                      "\n\nThis error occurred with the following context stack:\n\t[1] "
                                      "'with_columns'\n");
        }
        // A cost column of another dtype (dates) fails its fill_null its own
        // way, past the timestamp alias.
        if (cost && !cost_fill) goto checked;
        // The fill_null of a missing cost column fails before the sort.
        if (cost && !held(cost_name))
          throw std::invalid_argument(detail::polars_select_plan_missing_column(
              cost_name, table.columns, selected, timestamp, start, {}, "with_columns", {"with_columns"}, aliased));
        // Round JF (observed black-box): a missing timestamp column beside a
        // held start column resolves until the flow times (the frequency
        // measure resolves whole): the sort and the shifts take the held
        // columns only.
        const bool stamped = held(timestamp);
        if (!stamped) std::erase(sort_by, timestamp);
        std::vector<std::string> shifted{cases, target, start};
        if (stamped) shifted.push_back(timestamp);
        if (cost) shifted.push_back(cost_name);
        const auto col = [](const std::string& name) { return "col(" + detail::polars_frame_quoted(name) + ")"; };
        // The plan from the shifted copies' filters down to the frame, with
        // keep_once_per_case's UNIQUE node over them when `unique`.
        const auto shifted_plan = [&](std::string& message, std::size_t& level, bool unique) {
          const auto pad = [&](std::size_t at) { return std::string(2 * at, ' '); };
          const auto with_columns = [&](const std::string& exprs) {
            message += pad(level) + " WITH_COLUMNS:\n" + pad(level) + " [" + exprs + "] \n";
            ++level;
          };
          if (unique)
            message += pad(level++) + "UNIQUE[maintain_order: false, keep_strategy: First] BY Some([" +
                       detail::polars_frame_quoted(cases) + ", " + detail::polars_frame_quoted(source) + ", " +
                       detail::polars_frame_quoted(target + "_2") + "])\n";
          for (const auto& name : {target + "_2", cases + "_2"}) {
            message += pad(level) + "FILTER " + col(name) + ".is_not_null()\n" + pad(level) + "FROM\n";
            ++level;
          }
          std::string exprs;
          for (std::size_t i = 0; i < shifted.size(); ++i)
            exprs += (i ? ", " : "") + col(shifted[i]) + ".shift([dyn int: -" + std::to_string(options.window) +
                     "]).over([" + col(cases) + "]).alias(" + detail::polars_frame_quoted(shifted[i] + "_2") + ")";
          with_columns(exprs);
          message += pad(level++) + "SORT BY " + detail::polars_plan_cols(sort_by) + "\n";
          if (cost) with_columns(fill_node);
          message += pad(level++) + "SELECT " + detail::polars_plan_cols(selected) + "\n";
          if (aliased) with_columns(col(timestamp) + ".alias(" + detail::polars_frame_quoted(start) + ")");
          message += pad(level) + detail::polars_df_node(table.columns);
        };
        const auto unfound = [&](const std::string& name, std::vector<std::string> valid) {
          std::string message = "unable to find column " + detail::polars_frame_quoted(name) + "; valid columns: [";
          for (std::size_t i = 0; i < valid.size(); ++i) message += (i ? ", " : "") + detail::polars_frame_quoted(valid[i]);
          message += "]";
          if (const auto hint = detail::polars_column_hint(name, valid))
            message += "\n\nDid you mean " + detail::polars_frame_quoted(*hint) + "?";
          return message + "\n\nResolved plan until failure:\n\n\t---> FAILED HERE RESOLVING 'group_by' <---\n";
        };
        if (stamped || !aliased) {
          if (!held(cases)) {
            missing = cases;
            sort_by.clear();
            stack.insert(stack.begin(), "sort");
          } else if (!held(target) && target != start) {
            missing = target;
          } else if (!held(source) && source != start) {
            if (target == source) {
              missing = source;
            } else if (target != cases && target != start && target != timestamp && start != timestamp &&
                       (stamped || !flows || options.keep_once_per_case)) {
              // A source missing beside a held target fails later, at the
              // group_by over the shifted and filtered plan.
              std::vector<std::string> valid = selected;
              for (const auto& name : shifted) valid.push_back(name + "_2");
              // keep_once_per_case's unique (a group_by) resolves first,
              // over the filters: the flow columns come after it, as
              // context frames (round IP, observed black-box).
              const bool once = options.keep_once_per_case;
              if (flows && !once) valid.push_back("@@flow_time");
              std::string message = unfound(source, valid);
              std::size_t level = 0;
              const auto pad = [&](std::size_t at) { return std::string(2 * at, ' '); };
              const auto with_columns = [&](const std::string& exprs) {
                message += pad(level) + " WITH_COLUMNS:\n" + pad(level) + " [" + exprs + "] \n";
                ++level;
              };
              if (flows && !once) {
                with_columns("((" + col(start + "_2") + " - " + col(timestamp) + ")).dt.total_seconds().alias(\"@@flow_time\")");
                if (!aliased) with_columns(col(start + "_2") + ".max_horizontal([" + col(timestamp) + "])");
              }
              shifted_plan(message, level, false);
              std::vector<std::string> frames;
              if (once && flows) frames.assign(aliased ? 1 : 2, "with_columns");
              frames.push_back("group_by");
              message += "\n\nThis error occurred with the following context stack:\n";
              for (std::size_t i = 0; i < frames.size(); ++i)
                message += "\t[" + std::to_string(i + 1) + "] '" + frames[i] + "'\n";
              throw std::invalid_argument(message);
            }
          }
        }
        if (missing)
          throw std::invalid_argument(detail::polars_select_plan_missing_column(
              *missing, table.columns, selected, timestamp, start, sort_by, "group_by", stack, aliased, nullptr,
              cost ? &fill_node : nullptr));
        std::optional<std::string> duplicate;
        if (target == cases || target == start || target == timestamp) duplicate = target + "_2";
        else if (start == timestamp) duplicate = timestamp + "_2";
        // Round JF (observed black-box): the cost column's shifted copy comes
        // last.
        else if (cost && (cost_name == cases || cost_name == target || cost_name == start || cost_name == timestamp))
          duplicate = cost_name + "_2";
        // The duplicate fails before a missing source beside a held target.
        if (duplicate && (stamped || !aliased) && held(cases) && (held(target) || target == start) &&
            (held(source) || source == start || target != source)) {
          const auto head = detail::polars_duplicate_column_head(*duplicate);
          throw std::invalid_argument(detail::polars_select_plan_missing_column(
              *duplicate, table.columns, selected, timestamp, start, sort_by, "group_by", stack, aliased, &head,
              cost ? &fill_node : nullptr));
        }
        // The flow times then name the missing timestamp column, over the
        // shifted plan (keep_once_per_case's UNIQUE node resolved first).
        if (!stamped && !aliased && flows && held(cases) && (held(target) || target == start)) {
          std::vector<std::string> valid = selected;
          for (const auto& name : shifted) valid.push_back(name + "_2");
          std::string message = unfound(timestamp, valid);
          std::size_t level = 0;
          shifted_plan(message, level, options.keep_once_per_case);
          throw std::invalid_argument(message + "\n\nThis error occurred with the following context stack:\n\t[1] "
                                      "'with_columns'\n\t[2] 'with_columns'\n\t[3] 'group_by'\n");
        }
      }
    checked:;
    }
  }
  } catch (const std::invalid_argument& error) {
    // measure both: the frequency's group_by resolves the plan first.
    if (polars && options.measure != DfgTableMeasure::kBoth &&
        std::string_view(error.what()).find("'group_by'") != std::string_view::npos)
      check_aggregation();
    throw;
  }
  // Round JF (observed black-box): a missing timestamp column fails the start
  // alias before a date cost column's fill_null.
  if (cost_model) check_polars_datetime_cost(table, options, *cost_model);
  check_aggregation();
  // Round IO: without a start column (and no start key given) pandas adds
  // start_timestamp as a copy of the timestamp column; Polars aliases its
  // start key (start_timestamp or the one given) to the timestamp column when
  // the frame lacks it. An activity or target activity key naming that added
  // column reads the timestamps (round IP: on CSV frames too).
  const bool given_start = options.start_timestamp_attribute && !options.start_timestamp_attribute->empty();
  const std::string added_start = given_start ? *options.start_timestamp_attribute : std::string("start_timestamp");
  if ((detail::g_xes_frame_labels || g_csv_frame) && !g_dfg_keys_checked && (polars || !given_start) &&
      (options.activity_attribute == added_start || options.target_activity_attribute == added_start) &&
      std::find(table.columns.begin(), table.columns.end(), added_start) == table.columns.end() &&
      ((g_csv_frame && options.timestamp_attribute == "time:timestamp") ||
       std::find(table.columns.begin(), table.columns.end(), options.timestamp_attribute) != table.columns.end())) {
    auto substituted = options;
    if (substituted.activity_attribute == added_start) substituted.activity_attribute = options.timestamp_attribute;
    if (substituted.target_activity_attribute == added_start)
      substituted.target_activity_attribute = options.timestamp_attribute;
    g_dfg_keys_checked = true;
    struct Reset { ~Reset() { g_dfg_keys_checked = false; } } reset;
    return discover_table_dfg(table, substituted, backend);
  }
  // Round IP: Polars' plan over a start column of no dates (polars_typed_start).
  // Polars computes the flow times for the cost measure too (round IQ).
  const bool polars_flow = polars && (computes_duration || options.measure == DfgTableMeasure::kCost);
  std::optional<PolarsTypedStart> typed_start;
  if (polars_flow && (typed_start = polars_typed_start(table, options))) {
    const bool numeric = typed_start->dtype == "i64" || typed_start->dtype == "u64" || typed_start->dtype == "f64";
    // With business hours a numeric start resolves (max_horizontal casts the
    // timestamp to its dtype) and the business-time UDF fails at the first
    // pair (checked below, once the pairs are known).
    if (!(options.business_hours && numeric)) {
      const auto declared = declared_datetime_unit(table, options.timestamp_attribute);
      bool nanoseconds = declared.value_or(false);
      if (!declared) {
        const auto at = std::find(table.columns.begin(), table.columns.end(), options.timestamp_attribute);
        if (at != table.columns.end()) {
          const auto column = static_cast<std::size_t>(at - table.columns.begin());
          for (const auto& row : table.rows)
            if (column < row.size() && row[column] && sub_microsecond(row[column]->value)) nanoseconds = true;
        }
      }
      const auto& target = options.target_activity_attribute.empty() ? options.activity_attribute
                                                                     : options.target_activity_attribute;
      // The cost column as fill_null resolves it.
      std::string fill;
      if (cost_model) {
        if (cost_model->dtype == "bool") fill = ".strict_cast(Int32).fill_null([0])";
        else if (cost_model->dtype == "f64") fill = ".fill_null([0.0])";
        else if (cost_model->dtype == "str") fill = ".fill_null([\"0\"])";
        else fill = ".fill_null([0])";
      }
      throw std::invalid_argument(detail::polars_frame_dfg_error(typed_start->dtype, nanoseconds, table.columns,
                                                                 options.case_id_attribute, options.activity_attribute,
                                                                 options.timestamp_attribute, typed_start->name, &target,
                                                                 options.window, options.keep_once_per_case,
                                                                 cost_model ? &*options.cost_attribute : nullptr, fill));
    }
  }
  auto rows = read_rows(table, options, backend, reads_timestamps,
                        reads_timestamps,
                        false, options.measure == DfgTableMeasure::kCost && !cost_model, false,
                        backend == DfgTableBackend::kPandas,
                        requires_completion);
  if (cost_model)
    for (auto& row : rows) {
      const auto& cell = cost_model->cells[row.original_position];
      row.cost = cell.kind == 'n' ? cell.number : cell.kind == 'z' ? 0.0 : std::numeric_limits<double>::quiet_NaN();
    }
  if (!polars && detail::xes_frame_case_typing()) type_xes_frame_cases(table, options, rows);
  if (polars && detail::xes_frame_case_typing()) type_polars_xes_frame_cases(table, options, rows);
  sort_rows(rows, options, polars, !polars, polars);
  assign_generated_indices(rows);
  auto pairs = graph_pairs(rows, options, backend);
  // pandas' keep_once_per_case keeps a case's first successive row per
  // source activity and target, before the clamp, the business-time
  // conversion and the clamp's renaming of a target naming the start column
  // (a missing activity or a NaT is a key of its own: such rows stay and
  // still raise) (round IP, observed black-box).
  bool once_picked = false;
  if (!polars && options.keep_once_per_case) {
    std::set<std::tuple<std::string, std::string, std::string>> first;
    PairPositions once;
    for (const auto& pair : pairs) {
      const auto& source = rows[pair.first];
      const auto& target = rows[pair.second];
      if (!source.case_value) continue;
      const auto activity = source.activity_value ? "v" + *source.activity_value : std::string("n");
      const auto key = target.target_activity_value ? "v" + *target.target_activity_value : std::string("n");
      if (first.emplace(*source.case_value, activity, key).second) once.push_back(pair);
    }
    pairs = std::move(once);
    once_picked = true;
  }
  // Polars' business-time UDF over the filtered pairs (a non-null target
  // activity and case), in the sorted frame's order: its first argument, a
  // null timestamp, fails replace() ('NoneType'); a numeric start (the
  // timestamp cast to its dtype by max_horizontal) fails the same way at the
  // first pair. A UInt64 start fails its strict cast to Int64 before, listing
  // the values past Int64 (round IP, observed black-box).
  if (polars_flow && options.business_hours) {
    std::vector<std::pair<std::size_t, std::size_t>> kept;
    for (const auto pair : pairs)
      if (rows[pair.second].target_activity_value && rows[pair.first].case_value) kept.push_back(pair);
    const std::string start_name = typed_start ? typed_start->name
                                   : options.start_timestamp_attribute && !options.start_timestamp_attribute->empty()
                                       ? *options.start_timestamp_attribute
                                       : std::string("start_timestamp");
    const auto udf_error = [&](const std::string& type) {
      return "AttributeError: '" + type + "' object has no attribute 'replace'\n\nThis error occurred in the following "
             "expression:\n\tas_struct(" + detail::polars_frame_quoted(options.timestamp_attribute) + ", " +
             detail::polars_frame_quoted(start_name + "_2") + ").python_udf()\n";
    };
    if (typed_start && typed_start->dtype == "u64") {
      const auto column = std::find(table.columns.begin(), table.columns.end(), typed_start->name);
      const auto at = static_cast<std::size_t>(column - table.columns.begin());
      std::vector<std::string> failing;
      for (const auto& [source_position, target_position] : kept) {
        (void)source_position;
        const auto& cells = *rows[target_position].cells;
        if (at >= cells.size() || !cells[at] || cells[at]->is_null) continue;
        std::string text = cells[at]->value;
        if (const auto* big = std::get_if<std::uint64_t>(&cells[at]->typed_value)) text = std::to_string(*big);
        const bool past = text.size() > 19 || (text.size() == 19 && text > "9223372036854775807");
        if (past && text.find_first_not_of("0123456789") == std::string::npos) failing.push_back(text);
      }
      if (!failing.empty()) {
        // Polars keeps the first ten failing values and prints the first
        // two and the last kept past three.
        std::string list;
        if (failing.size() <= 3) {
          for (std::size_t i = 0; i < failing.size(); ++i) list += (i ? ", " : "") + failing[i];
        } else {
          list = failing[0] + ", " + failing[1] + ", \xe2\x80\xa6 " + failing[std::min<std::size_t>(failing.size(), 10) - 1];
        }
        const auto q = [](const std::string& name) { return "col(" + detail::polars_frame_quoted(name) + ")"; };
        throw std::invalid_argument("InvalidOperationError: conversion from `u64` to `i64` failed in column '" +
                                    typed_start->name + "_2' for " + std::to_string(failing.size()) + " out of " +
                                    std::to_string(kept.size()) + " values: [" + list + "]" +
                                    (failing.size() > 10 ? "\n\nDid not show all failed cases as there were too many." : "") +
                                    "\n\nThis error occurred in the following expression:\n\t" +
                                    q(typed_start->name + "_2") + ".strict_cast(Int64)\nwhile evaluating this larger "
                                    "expression:\n\t" + q(typed_start->name + "_2") + ".strict_cast(Int64).max_horizontal([" +
                                    q(options.timestamp_attribute) + ".strict_cast(Int64)])\n");
      }
    }
    for (const auto& [source_position, target_position] : kept) {
      (void)target_position;
      if (!rows[source_position].completion) throw std::invalid_argument(udf_error("NoneType"));
      if (typed_start) throw std::invalid_argument(udf_error(typed_start->dtype == "f64" ? "float" : "int"));
    }
  }
  // Round IO: equal objects of an XES upload's typed activity column (0.0
  // and -0.0) group in pandas as one key named by its first object in the
  // pairs' order (the sorted frame's), each column apart.
  // Polars groups them as one key too, each (source, target) group named by
  // its first pair (round KA, below).
  // Round JD (observed black-box): read_xes types a column of explicit float
  // NaN values alone as float64 NaN (Polars' copy null): no pair holds one.
  if (detail::g_xes_frame_labels && !g_csv_frame) {
    const auto clear_missing = [&](const std::string& key, bool target) {
      const auto column = detail::xes_frame_activity_column(table, key, polars);
      if (!column || column->typed) return;
      for (const auto& [source_position, target_position] : pairs) {
        auto& row = rows[target ? target_position : source_position];
        auto& value = target ? row.target_activity_value : row.activity_value;
        if (value && row.original_position < column->cells.size() && column->cells[row.original_position].missing)
          value.reset();
      }
    };
    const auto source_key = required_selector(table, options.activity_attribute, SelectorRole::kActivity, "activity").name;
    clear_missing(source_key, false);
    clear_missing(options.target_activity_attribute.empty()
                      ? source_key
                      : required_selector(table, options.target_activity_attribute, SelectorRole::kActivity,
                                          "target activity").name,
                  true);
  }
  std::optional<std::string> group_sort_error;
  if (detail::g_xes_frame_labels && !g_csv_frame && !polars) {
    const auto source_name = required_selector(table, options.activity_attribute, SelectorRole::kActivity, "activity").name;
    const auto target_name = options.target_activity_attribute.empty()
                                 ? source_name
                                 : required_selector(table, options.target_activity_attribute, SelectorRole::kActivity,
                                                     "target activity").name;
    // pandas' performance measure overwrites the shifted start column by
    // np.maximum(start_2, timestamp) before grouping: a target activity
    // naming that start column groups and is named by the clamped instants.
    const bool explicit_start = options.start_timestamp_attribute && !options.start_timestamp_attribute->empty();
    const std::string start_key = explicit_start ? *options.start_timestamp_attribute : std::string("start_timestamp");
    const bool clamp_target = (options.measure == DfgTableMeasure::kPerformance || options.measure == DfgTableMeasure::kBoth) && target_name == start_key &&
                              start_key != options.timestamp_attribute &&
                              std::find(table.columns.begin(), table.columns.end(), start_key) != table.columns.end();
    const auto timestamp_column =
        clamp_target ? detail::xes_frame_activity_column(table, options.timestamp_attribute, polars) : std::nullopt;
    // Round JF: classes printed alike ('1' beside 1) stay apart, one name per
    // class in each level ('\x1f' suffix, dropped when written).
    // Named once both levels are read: pandas sorts a level of numbers beside
    // strings numbers first, so a non-string class takes the plain name.
    struct Pending {
      std::optional<std::string>* value;
      std::string identity;
    };
    std::vector<Pending> pending;
    struct Class {
      std::string label;
      python::Scalar object;  // the first of the class's equal objects
    };
    std::unordered_map<std::string, Class> classes;
    std::vector<std::string> class_order;
    const auto relabel = [&](const std::string& name, bool target) {
      const auto column = detail::xes_frame_activity_column(table, name, polars);
      if (!column || !column->typed) return;
      // Round JD: groupby factorizes each level's distinct objects (in the
      // successive rows' order, a row whose other cell is missing included)
      // and sorts them with safe_sort: in an object column a date beside a
      // number raises the TypeError of numpy's first comparison, when the
      // grouping runs (observed black-box).
      std::vector<python::Scalar> uniques;
      std::set<std::string> seen;
      const bool object_level = column->dtype == detail::XesFrameDtype::kObject;
      for (const auto& [source_position, target_position] : pairs) {
        auto& row = rows[target ? target_position : source_position];
        auto& value = target ? row.target_activity_value : row.activity_value;
        if (!value || row.original_position >= column->cells.size()) continue;
        const auto& held = column->cells[row.original_position];
        auto cell = target && !polars && detail::g_xes_frame_labels == 2
                        ? detail::xes_frame_activity_shifted(*column, held)
                        : held;
        if (cell.missing) continue;
        if (target && clamp_target && timestamp_column && source_position < rows.size()) {
          const auto earlier = rows[source_position].original_position;
          if (earlier < timestamp_column->cells.size()) {
            const auto& completion = timestamp_column->cells[earlier];
            if (!completion.missing && completion.value.kind == python::Scalar::Kind::kDate &&
                cell.value.kind == python::Scalar::Kind::kDate &&
                completion.value.date.timezone_aware == cell.value.date.timezone_aware &&
                python::less(cell.value, completion.value))
              cell = completion;
          }
        }
        auto identity = (target ? "T" : "S") + detail::xes_frame_activity_identity(cell);
        if (classes.try_emplace(identity, Class{detail::xes_frame_activity_label(cell), cell.value}).second)
          class_order.push_back(identity);
        pending.push_back({&value, std::move(identity)});
        if (object_level && seen.insert(python::identity(cell.value)).second) uniques.push_back(cell.value);
      }
      if (!object_level || group_sort_error) return;
      try {
        (void)python::safe_sort_order(uniques);
      } catch (const python::TypeError& error) {
        std::string message = error.what();
        for (std::size_t at; (at = message.find("'Timestamp'")) != std::string::npos;)
          message.replace(at, 11, "'datetime.datetime'");
        group_sort_error = "TypeError: " + message;
      }
    };
    relabel(source_name, false);
    relabel(target_name, true);
    // A level of ints beside floats alone is a float64 index: its int-named
    // classes print as the float's str (as round JE's temporal profile).
    for (const char level : {'S', 'T'}) {
      std::vector<python::Scalar> objects;
      for (const auto& identity : class_order)
        if (identity.front() == level) objects.push_back(classes.at(identity).object);
      if (!python::float_level(objects)) continue;
      for (const auto& identity : class_order)
        if (auto& entry = classes.at(identity); identity.front() == level && entry.object.kind == python::Scalar::Kind::kInt)
          entry.label = python::str(python::real(std::strtod(python::str(entry.object).c_str(), nullptr)));
    }
    std::stable_partition(class_order.begin(), class_order.end(), [&](const std::string& identity) {
      return classes.at(identity).object.kind != python::Scalar::Kind::kText;
    });
    std::set<std::string> taken;  // per level, as each level is named by its own objects
    for (const auto& identity : class_order) {
      auto& label = classes.at(identity).label;
      while (!taken.insert(identity.front() + label).second) label += '\x1f';
    }
    for (const auto& entry : pending) *entry.value = classes.at(entry.identity).label;
  }

  // Round KA (observed black-box): Polars' group_by holds a Float64 column's
  // 0.0 and -0.0 as one key, and names each (source, target) group by its
  // first pair's values in the sorted frame's order (round IO's "apart" held
  // for no measure: (-0.0, 0.0) and (0.0, 0.0) are one edge named (-0.0, 0.0)).
  if (detail::g_xes_frame_labels && !g_csv_frame && polars) {
    const auto source_name = required_selector(table, options.activity_attribute, SelectorRole::kActivity, "activity").name;
    const auto target_name = options.target_activity_attribute.empty()
                                 ? source_name
                                 : required_selector(table, options.target_activity_attribute, SelectorRole::kActivity,
                                                     "target activity").name;
    const auto float_column = [&](const std::string& name) {
      const auto column = detail::xes_frame_activity_column(table, name, true);
      return column && column->typed && column->dtype == detail::XesFrameDtype::kFloat;
    };
    const bool source_float = float_column(source_name), target_float = float_column(target_name);
    if (source_float || target_float) {
      const auto norm = [](const std::optional<std::string>& value, bool real) {
        if (!value) return std::string("\0none", 5);
        return real && *value == "-0.0" ? std::string("0.0") : *value;
      };
      std::map<std::pair<std::string, std::string>, std::pair<std::optional<std::string>, std::optional<std::string>>> first;
      for (const auto& [source_position, target_position] : pairs) {
        auto& source_value = rows[source_position].activity_value;
        auto& target_value = rows[target_position].target_activity_value;
        if (!target_value || !rows[source_position].case_value) continue;
        const auto [found, inserted] = first.try_emplace({norm(source_value, source_float), norm(target_value, target_float)},
                                                         source_value, target_value);
        if (inserted) continue;
        source_value = found->second.first;
        target_value = found->second.second;
      }
    }
  }

  // Round IP (observed black-box): on a CSV upload's frame the same clamp
  // overwrites the shifted start column a target activity key naming the
  // (date) start column reads: each pair's target is named by the later of
  // its start and the earlier row's timestamp (a NaT timestamp leaves NaT,
  // which groups nowhere; a NaT start the timestamp).
  if (g_csv_frame && !polars && computes_duration && options.start_timestamp_attribute &&
      !options.start_timestamp_attribute->empty() && *options.start_timestamp_attribute != options.timestamp_attribute) {
    const auto& start_key = *options.start_timestamp_attribute;
    const auto target_name = options.target_activity_attribute.empty() ? options.activity_attribute
                                                                       : options.target_activity_attribute;
    if (target_name == start_key && frame_column_type(*g_csv_frame, start_key) == DataFrameColumnType::kDate) {
      for (const auto& [source_position, target_position] : pairs) {
        const auto& source = rows[source_position];
        auto& target = rows[target_position];
        if (!source.completion_exact) {
          target.target_activity_value.reset();
          continue;
        }
        const bool later = !target.start_exact || target.start_exact->seconds < source.completion_exact->seconds ||
                           (target.start_exact->seconds == source.completion_exact->seconds &&
                            target.start_exact->nanoseconds < source.completion_exact->nanoseconds);
        if (later && source.completion_text)
          if (auto label = csv_frame_cell_label(DataFrameColumnType::kDate, options.timestamp_attribute,
                                                *source.completion_text, false))
            target.target_activity_value = std::move(*label);
      }
    }
  }

  DfgTableResult result;
  result.backend = backend;
  result.measure = options.measure;
  std::map<DfgActivityPair, std::vector<double>> performance_values;
  std::set<std::tuple<std::string, std::string, std::string>> kept;
  const bool calculate_performance =
      options.measure == DfgTableMeasure::kPerformance ||
      options.measure == DfgTableMeasure::kBoth ||
      options.measure == DfgTableMeasure::kCost;
  const auto timestamp_column =
      alias_column(table, options.timestamp_attribute, SelectorRole::kTimestamp);
  const auto conventional_start_column = exact_column(table, "start_timestamp");
  bool explicit_start_available = false;
  if (options.start_timestamp_attribute &&
      !options.start_timestamp_attribute->empty()) {
    const auto selector = optional_selector(
        table, *options.start_timestamp_attribute, SelectorRole::kTimestamp);
    explicit_start_available =
        selector.column.has_value() ||
        selector_present_in_rows(table, selector,
                                 FirstClassAttributeRole::kTimestamp);
  }
  const bool clamp_start =
      (options.start_timestamp_attribute &&
       !options.start_timestamp_attribute->empty() &&
       explicit_start_available &&
       options.start_timestamp_attribute.value() != options.timestamp_attribute) ||
      (backend == DfgTableBackend::kPolars &&
       !options.start_timestamp_attribute && conventional_start_column &&
       timestamp_column && *conventional_start_column != *timestamp_column);
  // With a start column and no row followed by another of its case, the
  // eager adapter's empty shifted frame holds the start as objects and its
  // flow subtraction raises, before any aggregation (round BM, observed
  // black-box).
  // Round IP: with business hours the .dt accessor of that object column
  // raises first. A start column of no dates (pandas_typed_start) clamps the
  // first successive row's objects with >= and raises its TypeError.
  const auto pandas_start = !polars && computes_duration ? pandas_typed_start(table, options) : std::nullopt;
  if (!polars && computes_duration && (clamp_start || pandas_start) && pairs.empty())
    throw std::invalid_argument(options.business_hours ? "AttributeError: Can only use .dt accessor with datetimelike values"
                                                       : "cannot subtract DatetimeArray from ndarray[object]");
  if (pandas_start) {
    const auto& [source_position, target_position] = pairs.front();
    const auto at = rows[target_position].original_position;
    const auto& start_type = at < pandas_start->shifted_types.size() ? pandas_start->shifted_types[at] : std::string("float");
    throw std::invalid_argument("TypeError: '>=' not supported between instances of '" + start_type + "' and '" +
                                (rows[source_position].completion ? "Timestamp" : "NaTType") + "'");
  }
  // np.maximum of the clamp gives naive NaT seconds when every successive
  // row's timestamp is NaT: the subtraction from the UTC timestamps raises
  // (round IP, observed black-box).
  if (!polars && computes_duration && clamp_start && !options.business_hours && !pairs.empty() &&
      std::all_of(pairs.begin(), pairs.end(), [&](const auto& pair) { return !rows[pair.first].completion; }))
    throw std::invalid_argument("TypeError: Cannot subtract tz-naive and tz-aware datetime-like objects.");
  // pandas computes every successive row's business time before grouping: a
  // NaT timestamp (the clamp keeps it) or, unclamped, a NaT start fails the
  // conversion, whatever the rows' activities (round IP, observed black-box).
  if (!polars && computes_duration && options.business_hours && !ranked_frame_start(table, options, backend, false))
    for (const auto& [source_position, target_position] : pairs)
      if (!rows[source_position].completion || (!clamp_start && !rows[target_position].start))
        throw std::invalid_argument("ValueError: cannot convert float NaN to integer");
  // pandas subtracts the frame's start column of no dates from the
  // timestamps, pairs or not (round GV, observed black-box).
  if (computes_duration && ranked_frame_start(table, options, backend, false))
    throw std::invalid_argument(options.business_hours ? g_frame_start->business_hours_error
                                                       : g_frame_start->error);
  // A start column blank in every row is a float column there, which the
  // clamp compares with the completions (round BM, observed black-box);
  // not a column the frame declares a datetime column (its values sat in
  // rows format_dataframe dropped; round BN).
  if (!polars && computes_duration && clamp_start &&
      !declared_datetime_unit(table, start_column_name(options)) &&
      std::none_of(rows.begin(), rows.end(), [](const TableRow& row) { return row.start.has_value(); }))
    throw std::invalid_argument("'>=' not supported between instances of 'float' and 'Timestamp'");
  // The frequency's pivot_table groups before the performance aggregation
  // looks its key up; that aggregation groups after the lookup.
  if (group_sort_error && (options.measure == DfgTableMeasure::kFrequency || options.measure == DfgTableMeasure::kBoth))
    throw std::invalid_argument(*group_sort_error);
  if (!polars && (computes_duration || options.measure == DfgTableMeasure::kCost) &&
      !options.custom_aggregation &&
      options.performance_aggregation == DfgPerformanceAggregation::kStandardDeviation && options.aggregation_key.empty())
    // The eager adapter calls a groupby method named after the key, and
    // pandas has no SeriesGroupBy.stdev.
    throw std::invalid_argument("'SeriesGroupBy' object has no attribute 'stdev'");
  // Round IQ: nor n_unique, product, len or null_count.
  static const std::set<std::string> pandas_keys = {"std", "var", "count", "size", "first", "last",
                                                     "nunique", "prod", "sem", "skew"};
  if (!polars && (computes_duration || options.measure == DfgTableMeasure::kCost) && !options.custom_aggregation &&
      !options.aggregation_key.empty() && !pandas_keys.contains(options.aggregation_key))
    throw std::invalid_argument("AttributeError: 'SeriesGroupBy' object has no attribute '" + options.aggregation_key + "'");
  if (group_sort_error) throw std::invalid_argument(*group_sort_error);
  // Polars subtracts a start and a completion column of different units in
  // microseconds (flow_time).
  const bool polars_microseconds =
      polars && computes_duration && clamp_start && polars_mixed_units(table, rows, options);
  // Polars keeps an edge whose duration is null and one whose source activity
  // is null in the performance result, but neither counts in frequency.
  std::map<std::string, std::vector<double>> null_source_values;
  std::set<std::pair<std::string, std::string>> kept_null_source;
  CostGroups cost_groups;               // round IQ: the typed cost cells per edge
  CostGroups null_cost_groups;          // round KA: those of a null source, by target
  static const std::string kNullSourceKey("\0null-source", 12);
  std::vector<std::size_t> cost_order;  // and in the sorted frame's order
  for (const auto [source_position, target_position] : pairs) {
    const auto& source = rows[source_position];
    const auto& target = rows[target_position];
    if (!target.target_activity_value || !source.case_value) continue;
    if (!source.activity_value) {
      if (!polars || !calculate_performance) continue;
      if (options.keep_once_per_case &&
          !kept_null_source.emplace(*source.case_value, *target.target_activity_value).second)
        continue;
      auto& values = null_source_values[*target.target_activity_value];
      if (options.measure == DfgTableMeasure::kCost) {
        values.push_back(target.cost.value_or(0.0));
        // Round KA: its typed cost cells aggregate as any edge's do.
        null_cost_groups[{kNullSourceKey, *target.target_activity_value}].push_back(target.original_position);
        cost_order.push_back(target.original_position);
      }
      else if (source.completion && target.start)
        values.push_back(flow_time(source, target, options, clamp_start, polars, polars_microseconds));
      else if (source.completion && clamp_start)
        values.push_back(0.0);
      continue;
    }
    const DfgActivityPair pair{*source.activity_value,
                               *target.target_activity_value};
    if (options.keep_once_per_case && !once_picked) {
      const auto key = std::make_tuple(*source.case_value, pair.first, pair.second);
      if (!kept.insert(key).second) continue;
    }
    if (options.measure == DfgTableMeasure::kFrequency ||
        options.measure == DfgTableMeasure::kBoth)
      ++result.frequency[pair];
    if (!calculate_performance) continue;
    if (options.measure == DfgTableMeasure::kCost) {
      performance_values[pair].push_back(target.cost.value_or(0.0));
      cost_groups[pair].push_back(target.original_position);
      cost_order.push_back(target.original_position);
    } else {
      if (!source.completion || !target.start) {
        // Polars clamps the start with max_horizontal(start, completion),
        // which ignores a null start: the flow is then zero seconds. pandas
        // clamps a NaN flow (a NaT start) to zero too (round BM, observed
        // black-box).
        if (clamp_start && source.completion)
          performance_values[pair].push_back(0.0);
        else if (polars)
          (void)performance_values[pair];
        else if (clamp_start)
          // np.maximum keeps a NaT timestamp: the flow is NaN and the edge
          // stays (round IP, observed black-box).
          performance_values[pair].push_back(std::numeric_limits<double>::quiet_NaN());
        else if (!clamp_start) {
          // Unclamped (the frame's own start_timestamp column, which pm4py
          // takes as is) the flow is NaN, and the edge stays; business
          // hours fail converting it (round GU, observed black-box).
          if (options.business_hours)
            throw std::invalid_argument("ValueError: cannot convert float NaN to integer");
          performance_values[pair].push_back(std::numeric_limits<double>::quiet_NaN());
        }
        continue;
      }
      performance_values[pair].push_back(
          flow_time(source, target, options, clamp_start, polars, polars_microseconds));
    }
  }
  std::optional<std::map<std::pair<std::string, std::string>, double>> cost_values;
  if (cost_model) cost_values = typed_cost_outcome(table, options, *cost_model, cost_groups, cost_order);
  finish_performance(performance_values, options, polars, result.performance);
  finish_performance(null_source_values, options, polars,
                     result.null_source_performance);
  if (cost_values)
    for (const auto& [pair, value] : *cost_values)
      if (const auto found = result.performance.find(pair); found != result.performance.end()) {
        // "all" keeps its summary with the replaced sum (Polars' Int64 sum).
        if (auto* summary = std::get_if<DfgPerformanceSummary>(&found->second.value)) summary->sum = value;
        else found->second.value = value;
      }
  if (cost_model && !null_cost_groups.empty())
    if (const auto null_values = typed_cost_outcome(table, options, *cost_model, null_cost_groups, cost_order))
      for (const auto& [pair, value] : *null_values)
        if (const auto found = result.null_source_performance.find(pair.second);
            found != result.null_source_performance.end()) {
          if (auto* summary = std::get_if<DfgPerformanceSummary>(&found->second.value)) summary->sum = value;
          else found->second.value = value;
        }
  return result;
}

}  // namespace

namespace detail {
// Round IR: the same groupby aggregations for the DFG performance variant on
// a frame (pm4py.discover_performance_dfg hands the name to get_dfg_graph).
double dfg_extra_aggregate(const std::vector<double>& values, const DfgPerformanceSummary& summary,
                           const std::string& key, bool polars) {
  return extra_aggregate(values, summary, key, polars);
}
}  // namespace detail

DfgTableResult discover_pandas_dfg(const EventTable& table,
                                   const DfgTableOptions& options) {
  return discover_table_dfg(table, options, DfgTableBackend::kPandas);
}

DfgTableResult discover_pandas_dfg(const EventTable& table, const DfgTableOptions& options,
                                   const EventLog* csv_frame) {
  struct Scope {
    const EventLog* previous;
    ~Scope() { g_csv_frame = previous; }
  } scope{g_csv_frame};
  g_csv_frame = csv_frame;
  return discover_table_dfg(table, options, DfgTableBackend::kPandas);
}

DfgTableResult discover_pandas_dfg(const EventTable& table, const DfgTableOptions& options,
                                   const EventLog* csv_frame, const DfgFrameStartRanks* frame_start) {
  struct Scope {
    const DfgFrameStartRanks* previous;
    ~Scope() { g_frame_start = previous; }
  } scope{g_frame_start};
  g_frame_start = frame_start;
  return discover_pandas_dfg(table, options, csv_frame);
}

DfgTableResult discover_polars_dfg(const LazyEventTable& table,
                                   const DfgTableOptions& options) {
  return discover_table_dfg(table.materialize(), options,
                            DfgTableBackend::kPolars);
}

namespace {

DfgTripleTable discover_triples_table(const EventTable& table,
                                      const DfgTableOptions& options,
                                      DfgTableBackend backend) {
  const bool needs_completion = options.sort_caseid_required &&
                                options.sort_timestamp_along_case_id;
  auto rows = read_rows(table, options, backend, needs_completion, false,
                        false, false);
  sort_rows(rows, options, backend == DfgTableBackend::kPolars,
            backend == DfgTableBackend::kPandas);
  assign_generated_indices(rows);
  DfgTripleTable table_result;
  auto& result = table_result.triples;
  if (backend == DfgTableBackend::kPandas) {
    for (std::size_t i = 0; i + 2 < rows.size(); ++i) {
      const auto& first = rows[i];
      const auto& second = rows[i + 1];
      const auto& third = rows[i + 2];
      if (!first.case_value || !second.case_value || !third.case_value ||
          *first.case_value != *second.case_value ||
          *first.case_value != *third.case_value || !first.activity_value ||
          !second.activity_value || !third.activity_value)
        continue;
      ++result[{*first.activity_value, *second.activity_value,
                *third.activity_value}];
    }
    return table_result;
  }
  // Polars groups the null case id as one more case.
  std::map<std::optional<std::string>, std::vector<const TableRow*>> by_case;
  for (const auto& row : rows) by_case[row.case_value].push_back(&row);
  for (const auto& [case_id, events] : by_case) {
    (void)case_id;
    for (std::size_t i = 0; i + 2 < events.size(); ++i) {
      if (!events[i + 1]->activity_value || !events[i + 2]->activity_value)
        continue;
      if (!events[i]->activity_value) {
        ++table_result.null_first[{*events[i + 1]->activity_value,
                                   *events[i + 2]->activity_value}];
        continue;
      }
      ++result[{*events[i]->activity_value, *events[i + 1]->activity_value,
                *events[i + 2]->activity_value}];
    }
  }
  return table_result;
}

// Round IR: each event of an upload's activity column named by the str() of
// its own object, a missing one 'nan' (pandas) or 'None' (Polars)
// (XesFrameEventLabels). Returns the rows (by original position) whose
// activity is missing.
std::set<std::size_t> label_frame_events(std::vector<TableRow>& rows, const EventTable& table,
                                         const DfgTableOptions& options, DfgTableBackend backend) {
  std::set<std::size_t> missing;
  if (!detail::g_xes_frame_event_labels) return missing;
  const bool polars = backend == DfgTableBackend::kPolars;
  // Round IS: a CSV upload's frame names a typed cell by str() of its
  // object and a gap as its column prints it.
  if (const auto* csv = detail::g_csv_frame_event_labels) {
    const auto& key = options.activity_attribute.empty() ? std::string("concept:name") : options.activity_attribute;
    const auto type = csv_frame_label_type(*csv, key);
    const bool dates = frame_column_type(*csv, key) == DataFrameColumnType::kDate;
    for (auto& row : rows) {
      std::optional<std::string> label = row.activity_value;
      if (label && type)
        if (auto printed = csv_frame_cell_label(*type, key, *label, false)) label = std::move(printed);
      if (!label) missing.insert(row.original_position);
      row.event->activity = label ? *label : std::string(polars ? "None" : dates ? "NaT" : "nan");
      if (!label) row.activity_value.reset();
    }
    return missing;
  }
  // Round IS: a missing cell prints as its object does (pandas: NaN 'nan',
  // a valueless None 'None', NaT 'NaT').
  const auto labels = g_csv_frame ? std::nullopt
                                  : detail::xes_frame_row_printed_labels(table, options.activity_attribute, polars);
  for (auto& row : rows) {
    std::optional<std::string> label = row.activity_value;
    std::string shown = polars ? "None" : "nan";
    if (labels) {
      label.reset();
      if (row.original_position < labels->size()) {
        const auto& [printed, absent] = (*labels)[row.original_position];
        if (absent) shown = printed;
        else label = printed;
      }
    }
    if (!label) missing.insert(row.original_position);
    row.event->activity = label ? *label : shown;
    // pandas' concurrency drops a pair whose activity is NaN (observed
    // black-box), as for any other missing activity.
    if (!label) row.activity_value.reset();
  }
  return missing;
}

// Whether the frame's activity column is an object column (a CSV upload's
// booleans beside a gap or mixed kinds, an XES upload's mixed objects).
bool object_activity_column(const EventTable& table, const DfgTableOptions& options, bool polars) {
  const auto& key = options.activity_attribute.empty() ? std::string("concept:name") : options.activity_attribute;
  if (const auto* csv = detail::g_csv_frame_event_labels) return frame_column_type(*csv, key) == DataFrameColumnType::kObject;
  if (!detail::g_xes_frame_event_labels || g_csv_frame) return false;
  const auto column = detail::xes_frame_activity_column(table, key, polars);
  return column && column->dtype == detail::XesFrameDtype::kObject;
}

// Round IS (observed black-box): a CSV upload's explicit start key naming
// an int64 or float64 column of format_dataframe's frame (a start of no
// dates). pandas' partial order compares it with the completions and raises;
// pandas' concurrency takes Timestamp.timestamp() of the larger start of a
// joined pair (int or float); Polars subtracts the columns while planning.
struct CsvNumericStart {
  std::string python;  // int, float
  std::string polars;  // i64, f64
  std::size_t column = 0;
};

std::optional<CsvNumericStart> csv_numeric_start(const EventTable& table, const DfgTableOptions& options) {
  const auto* csv = detail::g_csv_frame_event_labels;
  if (!csv || !options.start_timestamp_attribute || options.start_timestamp_attribute->empty()) return std::nullopt;
  const auto& name = *options.start_timestamp_attribute;
  if (name == options.timestamp_attribute) return std::nullopt;
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  const auto type = frame_column_type(*csv, name);
  if (type != DataFrameColumnType::kInt64 && type != DataFrameColumnType::kFloat64) return std::nullopt;
  CsvNumericStart out;
  out.python = type == DataFrameColumnType::kInt64 ? "int" : "float";
  out.polars = type == DataFrameColumnType::kInt64 ? "i64" : "f64";
  out.column = static_cast<std::size_t>(found - table.columns.begin());
  return out;
}

std::string polars_datetime_name(const EventTable& table, const DfgTableOptions& options) {
  return std::string("datetime[") +
         (declared_datetime_unit(table, options.timestamp_attribute).value_or(false) ? "ns" : "\u03bcs") + ", UTC]";
}

// The error with the plan Polars resolved until it (the default sorts and
// column reduction without business hours; else its first paragraph).
// `dtype` is the copy's start dtype (i64, u64, f64, bool, or str for a
// String column); round IT: an XES upload's frame (its own columns, no
// @@index, so both operations insert the row index).
std::string polars_start_plan_error(const EventTable& table, const DfgTableOptions& options, const std::string& dtype,
                                    bool concurrent, bool xes_frame) {
  const auto& start = *options.start_timestamp_attribute;
  const auto& ts = options.timestamp_attribute;
  const auto& cases = options.case_id_attribute;
  const auto& activity = options.activity_attribute;
  const bool string = dtype == "str";
  std::string message =
      string ? std::string("InvalidOperationError: cannot compare 'date/datetime/time' to a string value (create "
                           "native python { 'date', 'datetime', 'time' } or compare to a temporal column)")
             : "InvalidOperationError: - not allowed on " +
                   (concurrent ? polars_datetime_name(table, options) + " and " + dtype
                               : dtype + " and " + polars_datetime_name(table, options));
  // Round IT (observed black-box): business hours keep the plan of a String
  // start (the comparison fails resolving); a numeric one evaluates eagerly
  // (xes_typed_start_polars_business).
  if (options.business_hours && !(xes_frame && string)) return message;
  const auto col = [](const std::string& name) { return "col(" + detail::polars_frame_quoted(name) + ")"; };
  std::vector<std::string> columns;
  if (xes_frame) {
    columns = table.columns;
  } else {
    // format_dataframe's frame: the upload's columns, the standard copies it
    // adds, then its index columns (the table keeps the copies apart).
    for (const auto& column : table.columns)
      if (column != "@@index" && column != "@@case_index") columns.push_back(column);
    for (const char* name : {"case:concept:name", "concept:name", "time:timestamp"})
      if (std::find(columns.begin(), columns.end(), name) == columns.end()) columns.emplace_back(name);
    columns.emplace_back("@@index");
    columns.emplace_back("@@case_index");
  }
  std::vector<std::string> selected;
  for (const auto& column : columns)
    if (column == cases || column == activity || column == start || column == ts ||
        (!concurrent && column == "@@index"))
      selected.push_back(column);
  const bool clamps = concurrent && !string;
  const std::string base = clamps ? "  " : "";
  const auto pad = [&](std::size_t level) { return base + std::string(2 * level, ' '); };
  const bool unique = !concurrent && options.keep_first_following;
  message += "\n\nResolved plan until failure:\n\n\t---> FAILED HERE RESOLVING '" +
             std::string(concurrent ? "select" : unique ? "unique" : "with_columns") + "' <---\n";
  if (clamps)
    message += " WITH_COLUMNS:\n [" + col(start) + ".max_horizontal([" + col(start + "_2") +
               "]).alias(\"@@max_start_column\"), " + col(ts) + ".min_horizontal([" + col(ts + "_2") +
               "]).alias(\"@@min_complete_column\")] \n";
  const std::string left_cast = dtype == "i64" || dtype == "u64" ? ".cast(Int64)" : dtype == "f64" ? ".cast(Float64)" : "";
  const std::string right_cast = dtype == "u64" ? ".cast(Int64)" : "";
  message += pad(0) + "FILTER " + col(ts) + left_cast + " <= " + col(start + "_2") + right_cast + "\n" + pad(0) +
             "FROM\n";
  message += pad(1) + "FILTER col(\"@@index\") < col(\"@@index_2\")\n" + pad(1) + "FROM\n";
  message += pad(2) + "INNER JOIN:\n";
  for (const char* side : {"LEFT", "RIGHT"}) {
    std::size_t level = 3;
    message += pad(2) + side + " PLAN ON: [" + col(cases) + "]\n";
    // The row index is inserted unless the (reduced) frame holds @@index
    // (round IT: a CSV frame's concurrency without the reduction keeps it).
    const auto& kept_columns = options.reduce_columns ? selected : columns;
    if (std::find(kept_columns.begin(), kept_columns.end(), "@@index") == kept_columns.end())
      message += pad(level++) + "ROW INDEX name: @@index, offset: 0\n";
    // Round IT: the sort and the column reduction as the options ask.
    if (options.sort_caseid_required)
      message += pad(level++) + "SORT BY " +
                 detail::polars_plan_cols(options.sort_timestamp_along_case_id ? std::vector<std::string>{cases, start, ts}
                                                                               : std::vector<std::string>{cases}) +
                 "\n";
    if (options.reduce_columns) message += pad(level++) + "SELECT " + detail::polars_plan_cols(selected) + "\n";
    message += pad(level) + detail::polars_df_node(columns) + "\n";
  }
  message += pad(2) + "END INNER JOIN\n\nThis error occurred with the following context stack:\n";
  if (string) {
    message += "\t[1] 'filter' failed\n\t[2] 'with_columns'\n";
    if (concurrent) message += "\t[3] 'with_columns'\n\t[4] 'filter'\n\t[5] 'select'\n";
    else if (unique) message += "\t[3] 'select'\n\t[4] 'unique'\n";
    return message;
  }
  message += "\t[1] 'with_columns'\n";
  if (concurrent) message += "\t[2] 'filter'\n\t[3] 'select'\n";
  else if (unique) message += "\t[2] 'select'\n\t[3] 'unique'\n";
  return message;
}

std::string polars_numeric_start_error(const EventTable& table, const DfgTableOptions& options,
                                       const CsvNumericStart& numeric, bool concurrent) {
  return polars_start_plan_error(table, options, numeric.polars, concurrent, false);
}

// Round IT (observed black-box): an XES upload's explicit start key (not the
// timestamp key) naming a column of read_xes' frame that holds no dates
// (int64, uint64, float64, bool, str or object). The cells as pandas holds
// them (an int of a float64 column its float, a gap None) and the Polars
// copy's dtype (i64, u64, f64, bool; str for a String column, object columns
// included).
struct XesTypedStart {
  detail::FrameKeyColumn column;
  std::string polars;
};

std::optional<XesTypedStart> xes_typed_start(const EventTable& table, const DfgTableOptions& options) {
  if (!detail::g_xes_frame_event_labels || detail::g_csv_frame_event_labels || g_csv_frame) return std::nullopt;
  if (!options.start_timestamp_attribute || options.start_timestamp_attribute->empty()) return std::nullopt;
  const auto& name = *options.start_timestamp_attribute;
  if (name == options.timestamp_attribute) return std::nullopt;
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(found - table.columns.begin());
  std::vector<python::Scalar> cells;
  cells.reserve(table.rows.size());
  for (const auto& row : table.rows)
    cells.push_back(detail::frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, name));
  auto column = detail::frame_key_column(std::move(cells));
  if (column.dtype == detail::FrameKeyDtype::kDatetime) return std::nullopt;
  XesTypedStart out;
  switch (column.dtype) {
    case detail::FrameKeyDtype::kInt64:
      out.polars = std::any_of(column.cells.begin(), column.cells.end(),
                               [](const python::Scalar& cell) {
                                 return cell.kind == python::Scalar::Kind::kInt && !cell.negative &&
                                        (cell.digits.size() > 19 ||
                                         (cell.digits.size() == 19 && cell.digits > "9223372036854775807"));
                               })
                       ? "u64"
                       : "i64";
      break;
    case detail::FrameKeyDtype::kFloat64: out.polars = "f64"; break;
    case detail::FrameKeyDtype::kBool: out.polars = "bool"; break;
    default: out.polars = "str"; break;
  }
  for (auto& cell : column.cells) {
    cell = detail::frame_key_object(cell, column.dtype);
    if (python::is_missing(cell)) cell = python::none();
  }
  out.column = std::move(column);
  return out;
}

// The rows of pandas' sort_values([case, start, timestamp]) over the typed
// start column (its Categorical codes, the gaps last; a mix it cannot order
// raises).
std::vector<TableRow> xes_typed_start_rows(const EventTable& table, const DfgTableOptions& options,
                                           const XesTypedStart& start, bool need_index) {
  auto plain = options;
  plain.start_timestamp_attribute.reset();
  auto rows = read_rows(table, plain, DfgTableBackend::kPandas, true, false, need_index, false);
  const auto ranks = detail::frame_key_pandas_ranks(start.column);
  for (auto& row : rows) {
    row.start_rank = row.original_position < ranks.size() ? ranks[row.original_position] : 0;
    row.start.reset();
    row.start_exact.reset();
  }
  sort_rows(rows, options, false, true, false);
  return rows;
}

// Whether pandas reads the text as a date when a datetime64 column compares
// with it (each text on its own; empty and NaT spellings are NaT).
bool pandas_compared_text_is_date(const std::string& text) {
  if (text == "now" || text == "today") return true;
  pandas_to_datetime::Cell cell;
  cell.kind = pandas_to_datetime::Cell::Kind::kText;
  cell.text = text;
  try {
    return pandas_to_datetime::to_datetime_utc_mixed({cell}).has_value();
  } catch (const std::invalid_argument&) {
    return false;
  }
}

// pandas' get_partial_order_dataframe: the join of each case's rows with
// the later ones, then `timestamp <= start_2`. A numeric or bool start
// column is no comparison operand; a str column's texts must all read as
// dates (else StringArray is none); an object column's values are read as
// dates when all are texts, else compared one by one, the first present
// value raising. Once compared, the flow time subtracts the completions from
// the column, which pandas refuses.
[[noreturn]] void xes_typed_start_pandas_partial(const EventTable& table, const DfgTableOptions& options,
                                                 const XesTypedStart& start) {
  const auto rows = xes_typed_start_rows(table, options, start, true);
  const std::string unit =
      declared_datetime_unit(table, options.timestamp_attribute).value_or(false) ? "ns" : "us";
  const std::string invalid = "TypeError: Invalid comparison between dtype=datetime64[" + unit + ", UTC] and ";
  const auto dtype = start.column.dtype;
  if (detail::frame_key_numeric(dtype)) throw std::invalid_argument(invalid + "ndarray");
  std::vector<const python::Scalar*> compared;
  for (std::size_t i = 0; i < rows.size(); ++i)
    for (std::size_t j = i + 1; j < rows.size(); ++j)
      if (same_case(rows[i], rows[j], true)) {
        const auto position = rows[j].original_position;
        if (position < start.column.cells.size() && !python::is_missing(start.column.cells[position]))
          compared.push_back(&start.column.cells[position]);
      }
  const bool texts = std::all_of(compared.begin(), compared.end(),
                                 [](const python::Scalar* cell) { return cell->kind == python::Scalar::Kind::kText; });
  const bool dates = texts && std::all_of(compared.begin(), compared.end(), [](const python::Scalar* cell) {
                       return pandas_compared_text_is_date(cell->text);
                     });
  if (!dates) {
    if (dtype == detail::FrameKeyDtype::kStr) throw std::invalid_argument(invalid + "StringArray");
    throw std::invalid_argument("TypeError: '<=' not supported between instances of 'Timestamp' and '" +
                                python::type_name(*compared.front()) + "'");
  }
  if (!options.business_hours) throw std::invalid_argument("TypeError: cannot subtract DatetimeArray from ndarray[object]");
  // Business hours measure each kept pair from its completion to the text
  // (which has no replace(tzinfo=...)); no kept pair assigns the empty frame
  // apply() gives to the flow column.
  for (std::size_t i = 0; i < rows.size(); ++i)
    for (std::size_t j = i + 1; j < rows.size(); ++j) {
      if (!same_case(rows[i], rows[j], true) || !rows[i].completion_exact) continue;
      const auto position = rows[j].original_position;
      if (position >= start.column.cells.size() || python::is_missing(start.column.cells[position])) continue;
      const auto& text = start.column.cells[position].text;
      bool kept = text == "now" || text == "today";
      if (!kept) {
        pandas_to_datetime::Cell cell;
        cell.kind = pandas_to_datetime::Cell::Kind::kText;
        cell.text = text;
        const auto read = pandas_to_datetime::to_datetime_utc_mixed({cell});
        if (read && !read->empty() && read->front()) {
          const auto& at = *read->front();
          const auto& done = *rows[i].completion_exact;
          kept = std::pair(done.seconds, done.nanoseconds) <= std::pair(at.seconds, at.nanoseconds);
        }
      }
      if (kept) throw std::invalid_argument("TypeError: str.replace() takes no keyword arguments");
    }
  throw std::invalid_argument("ValueError: Cannot set a DataFrame with multiple columns to the single column " +
                              std::string("@@flow_time"));
}

// Polars' partial order with business hours collects the joined frame: a
// Boolean start fails the comparison while evaluating it; a numeric one
// compares the completions cast to the column's dtype, and a kept pair fails
// the business-hours measure on the start's number (no replace()); no kept
// pair is an empty frame.
void polars_numeric_start_business(const EventTable& table, const DfgTableOptions& options,
                                   const std::vector<python::Scalar>& cells, const std::string& dtype,
                                   bool frame_index) {
  const auto& ts = options.timestamp_attribute;
  const auto& key = *options.start_timestamp_attribute;
  const auto col = [](const std::string& name) { return "(col(" + detail::polars_frame_quoted(name) + "))"; };
  const bool nanoseconds = declared_datetime_unit(table, ts).value_or(false);
  if (dtype == "bool")
    throw std::invalid_argument(
        "SchemaError: could not evaluate '<=' comparison between series '" + ts +
        "' of dtype: Datetime('" + std::string(nanoseconds ? "ns" : "\u03bcs") + "', 'UTC') and series '" +
        key + "_2'" +
        " of dtype: Boolean\n\nThis error occurred in the following expression:\n\t[" + col(ts) + " <= " +
        col(key + "_2") + "]\nwhile evaluating this larger expression:\n\t[([(col(\"@@index\")) < "
        "(col(\"@@index_2\"))]) & ([" + col(ts) + " <= " + col(key + "_2") + "])]\n");
  auto plain = options;
  plain.start_timestamp_attribute.reset();
  auto rows = read_rows(table, plain, DfgTableBackend::kPolars, true, false, true, false);
  // The pairs order by the frame's own @@index (a CSV upload's), else by the
  // row index inserted after the sort.
  std::vector<double> order(table.rows.size(), 0.0);
  if (frame_index) {
    for (const auto& row : rows) {
      const auto index = numeric_index(row);
      if (row.original_position < order.size())
        order[row.original_position] = index ? *index : static_cast<double>(row.original_position);
    }
  } else {
    detail::FrameKeyColumn column;
    column.cells = cells;
    column.dtype = dtype == "f64" ? detail::FrameKeyDtype::kFloat64 : detail::FrameKeyDtype::kInt64;
    const auto ranks = detail::frame_key_polars_ranks(column);
    for (auto& row : rows) {
      row.start_rank = row.original_position < ranks.size() ? ranks[row.original_position] : 0;
      row.start.reset();
      row.start_exact.reset();
    }
    sort_rows(rows, options, true, false, true);
    for (std::size_t i = 0; i < rows.size(); ++i)
      if (rows[i].original_position < order.size()) order[rows[i].original_position] = static_cast<double>(i);
  }
  for (const auto& source : rows)
    for (const auto& target : rows) {
      if (!same_case(source, target, false) || !source.completion_exact) continue;
      if (!(order[source.original_position] < order[target.original_position])) continue;
      const auto position = target.original_position;
      if (position >= cells.size() || python::is_missing(cells[position])) continue;
      const auto& done = *source.completion_exact;
      const std::int64_t count = done.seconds * (nanoseconds ? 1000000000LL : 1000000LL) +
                                 (nanoseconds ? done.nanoseconds : done.nanoseconds / 1000);
      const auto completion = dtype == "f64" ? python::real(static_cast<double>(count)) : python::integer(count);
      if (python::compare(completion, cells[position]) <= 0)
        throw std::invalid_argument(std::string("AttributeError: '") + (dtype == "f64" ? "float" : "int") +
                                    "' object has no attribute 'replace'\n\nThis error occurred in the following "
                                    "expression:\n\tas_struct(" + detail::polars_frame_quoted(ts) + ", " +
                                    detail::polars_frame_quoted(key + "_2") + ").python_udf()\n");
    }
}

// pandas' get_concurrent_events_dataframe: the join of each case's rows with
// the later ones, keeping rows without a gap, then the larger start of each
// pair (an object column compares the pair's values with >= and raises the
// first TypeError), whose Timestamp.timestamp() the first pair's value lacks.
// No pair: an empty frame.
std::optional<std::string> xes_typed_start_pandas_concurrent(const EventTable& table, const DfgTableOptions& options,
                                                             const XesTypedStart& start) {
  const auto rows = xes_typed_start_rows(table, options, start, false);
  std::vector<std::size_t> kept;
  for (std::size_t i = 0; i < rows.size(); ++i) {
    const auto& row = rows[i];
    const auto position = row.original_position;
    if (position >= start.column.cells.size() || python::is_missing(start.column.cells[position])) continue;
    if (!row.completion) continue;
    if (options.reduce_columns ? !row.activity_value : !row_has_no_nulls(row)) continue;
    kept.push_back(i);
  }
  const auto value = [&](std::size_t at) -> const python::Scalar& {
    return start.column.cells[rows[at].original_position];
  };
  std::optional<std::string> first;
  for (std::size_t a = 0; a < kept.size(); ++a)
    for (std::size_t b = a + 1; b < kept.size(); ++b) {
      if (!same_case(rows[kept[a]], rows[kept[b]], true)) continue;
      const auto& left = value(kept[a]);
      const auto& right = value(kept[b]);
      std::string type;
      switch (start.column.dtype) {
        case detail::FrameKeyDtype::kInt64: type = "int"; break;
        case detail::FrameKeyDtype::kFloat64: type = "float"; break;
        case detail::FrameKeyDtype::kBool: type = "bool"; break;
        case detail::FrameKeyDtype::kStr: type = "str"; break;
        default: {
          int order = 0;
          try {
            order = python::compare(left, right);
          } catch (const python::TypeError&) {
            throw std::invalid_argument("TypeError: '>=' not supported between instances of '" +
                                        python::type_name(left) + "' and '" + python::type_name(right) + "'");
          }
          type = python::type_name(order >= 0 ? left : right);
        }
      }
      if (!first) first = type;
    }
  if (first) return "AttributeError: '" + *first + "' object has no attribute 'timestamp'";
  return std::nullopt;
}

// Round IT (observed black-box): an explicit start key naming no column of
// an upload's frame, which the activity key names too. pandas' partial order
// adds the start column as a copy of the timestamps and Polars aliases it, so
// the activities read the timestamps; pandas' concurrency sorts by the
// missing column first.
std::optional<DfgTableOptions> added_start_activity(const EventTable& table, const DfgTableOptions& options,
                                                    bool concurrent, DfgTableBackend backend) {
  if (!detail::g_xes_frame_event_labels) return std::nullopt;
  if (!options.start_timestamp_attribute || options.start_timestamp_attribute->empty()) return std::nullopt;
  const auto& start = *options.start_timestamp_attribute;
  if (options.activity_attribute != start || start == options.timestamp_attribute) return std::nullopt;
  if (std::find(table.columns.begin(), table.columns.end(), start) != table.columns.end()) return std::nullopt;
  if (std::find(table.columns.begin(), table.columns.end(), options.timestamp_attribute) == table.columns.end())
    return std::nullopt;
  if (concurrent && backend == DfgTableBackend::kPandas) throw std::invalid_argument("KeyError: '" + start + "'");
  auto substituted = options;
  substituted.activity_attribute = options.timestamp_attribute;
  return substituted;
}

// Round JH (observed black-box): pandas' partial order and concurrency on
// an XES upload's frame select their columns by name. The partial order
// first copies the timestamps into a start column the frame lacks (a
// missing timestamp column: KeyError), then reduces to list(set([case,
// activity, start, timestamp])); the concurrency copies them only without a
// start key, sorts by [case, start, timestamp] (or the case alone) and then
// reduces to [case, activity, start, timestamp]. A missing column of the
// reduction is listed in that order ("[...] not in index"), one of the sort
// is the KeyError of the first. Without the reduction, and in Polars (whose
// selection keeps only the columns the frame has), the activity column is
// never read: returns whether it is absent then.
bool xes_frame_absent_activity(const EventTable& table, const DfgTableOptions& options, DfgTableBackend backend,
                               bool concurrent) {
  if (!detail::g_xes_frame_event_labels || g_csv_frame || detail::g_csv_frame_event_labels) return false;
  const auto held = [&](const std::string& name) {
    return std::find(table.columns.begin(), table.columns.end(), name) != table.columns.end();
  };
  const auto& activity = options.activity_attribute;
  const bool absent = !activity.empty() && !held(activity) &&
                      !selector_present_in_rows(table, optional_selector(table, activity, SelectorRole::kActivity),
                                                FirstClassAttributeRole::kActivity);
  if (backend != DfgTableBackend::kPandas) return absent;
  const auto& cases = options.case_id_attribute;
  const auto& timestamp = options.timestamp_attribute;
  const bool explicit_start = options.start_timestamp_attribute && !options.start_timestamp_attribute->empty();
  const std::string start = explicit_start ? *options.start_timestamp_attribute : std::string("start_timestamp");
  // Only where a selected column is missing (the other paths model the
  // frames that hold them).
  if (!absent && held(cases) && held(timestamp) && (!explicit_start || held(start))) return false;
  const auto key_error = [](const std::string& name) {
    return std::invalid_argument("KeyError: " + detail::frame_python_str_repr(name));
  };
  const auto not_in_index = [&](const std::vector<std::string>& selection, const std::set<std::string>& present) {
    std::vector<std::string> missing;
    for (const auto& name : selection)
      if (!present.contains(name) && std::find(missing.begin(), missing.end(), name) == missing.end())
        missing.push_back(name);
    if (missing.empty()) return;
    std::string list = "[";
    for (std::size_t i = 0; i < missing.size(); ++i) list += (i ? ", " : "") + detail::frame_python_str_repr(missing[i]);
    throw std::invalid_argument("KeyError: \"" + list + "] not in index\"");
  };
  std::set<std::string> present;
  for (const auto& name : {cases, start, timestamp})
    if (held(name)) present.insert(name);
  if (!absent) present.insert(activity);
  if (!concurrent) {
    if (!present.contains(start)) {
      if (!present.contains(timestamp)) throw key_error(timestamp);
      present.insert(start);
    }
    if (options.reduce_columns) {
      std::vector<std::string> needed{cases, activity, start, timestamp};
      if (held(options.event_index_attribute)) needed.push_back(options.event_index_attribute);
      not_in_index(detail::python_str_set_order(needed), present);
    }
    return absent;
  }
  if (!explicit_start) {
    if (!present.contains(timestamp)) throw key_error(timestamp);
    present.insert(start);
  }
  if (options.sort_caseid_required) {
    const std::vector<std::string> keys = options.sort_timestamp_along_case_id
                                              ? std::vector<std::string>{cases, start, timestamp}
                                              : std::vector<std::string>{cases};
    for (const auto& name : keys)
      if (!present.contains(name)) throw key_error(name);
  }
  if (options.reduce_columns) not_in_index({cases, activity, start, timestamp}, present);
  return absent;
}

// The rows of an absent activity column name no activity.
void clear_absent_activities(std::vector<TableRow>& rows) {
  for (auto& row : rows) {
    row.activity_value.reset();
    row.event->activity.clear();
    row.event->activity_state = FirstClassAttributeState::kMissing;
    row.event->activity_source_key.clear();
    row.event->activity_attribute.reset();
  }
}

class AbsentActivityColumn {
 public:
  explicit AbsentActivityColumn(bool on) : previous_(g_absent_activity_column) { g_absent_activity_column = on; }
  ~AbsentActivityColumn() { g_absent_activity_column = previous_; }
  AbsentActivityColumn(const AbsentActivityColumn&) = delete;
  AbsentActivityColumn& operator=(const AbsentActivityColumn&) = delete;

 private:
  bool previous_;
};

DfgPartialOrderResult discover_partial_table(const EventTable& table,
                                             const DfgTableOptions& options,
                                             DfgTableBackend backend) {
  // The eager adapter's final reduction is hard-coded to the conventional
  // index column instead of the caller's event-index selector. Preserve that
  // observable failure for custom indices so callers can detect it rather
  // than receiving a silently different reduction.
  if (backend == DfgTableBackend::kPandas && options.keep_first_following &&
      options.event_index_attribute != "@@index") {
    throw std::out_of_range(
        "DFG table discovery: eager first-following reduction requires @@index");
  }
  const bool absent_activity = xes_frame_absent_activity(table, options, backend, false);
  const AbsentActivityColumn absent_scope(absent_activity);
  if (const auto substituted = added_start_activity(table, options, false, backend))
    return discover_partial_table(table, *substituted, backend);
  if (const auto typed = xes_typed_start(table, options)) {
    if (backend == DfgTableBackend::kPandas) xes_typed_start_pandas_partial(table, options, *typed);
    if (!options.business_hours || typed->polars == "str")
      throw std::invalid_argument(polars_start_plan_error(table, options, typed->polars, false, true));
    polars_numeric_start_business(table, options, typed->column.cells, typed->polars, false);
    DfgPartialOrderResult empty;
    empty.backend = backend;
    return empty;
  }
  if (const auto numeric = csv_numeric_start(table, options)) {
    if (backend == DfgTableBackend::kPandas)
      throw std::invalid_argument(std::string("Invalid comparison between dtype=datetime64[") +
                                  (declared_datetime_unit(table, options.timestamp_attribute).value_or(false) ? "ns"
                                                                                                              : "us") +
                                  ", UTC] and ndarray");
    if (!options.business_hours) throw std::invalid_argument(polars_numeric_start_error(table, options, *numeric, false));
    std::vector<python::Scalar> cells;
    cells.reserve(table.rows.size());
    for (const auto& row : table.rows) {
      const EventAttribute* cell = numeric->column < row.size() && row[numeric->column] ? &*row[numeric->column] : nullptr;
      if (!cell || cell->is_null || cell->value.empty()) {
        cells.push_back(python::none());
        continue;
      }
      if (numeric->polars == "f64") {
        cells.push_back(python::real(std::strtod(cell->value.c_str(), nullptr)));
      } else {
        auto parsed = python::integer_literal(cell->value);
        cells.push_back(parsed ? *parsed : python::real(std::strtod(cell->value.c_str(), nullptr)));
      }
    }
    polars_numeric_start_business(table, options, cells, numeric->polars, true);
    DfgPartialOrderResult empty;
    empty.backend = backend;
    return empty;
  }
  auto rows = read_rows(table, options, backend, true, true, true, false,
                        false, false, true, true);
  auto missing_activities = label_frame_events(rows, table, options, backend);
  if (absent_activity) {
    clear_absent_activities(rows);
    missing_activities.clear();
  }
  // A start column blank in every row (a CSV's) is a float column there,
  // which the eager adapter compares with the completions (round BM,
  // observed black-box).
  const auto declared_start = own_start_column(table, options)
                                  ? declared_datetime_unit(table, start_column_name(options))
                                  : std::nullopt;
  if (backend == DfgTableBackend::kPandas && !declared_start &&
      std::none_of(rows.begin(), rows.end(), [](const TableRow& row) { return row.start.has_value(); }) &&
      (own_start_column(table, options) ||
       std::any_of(rows.begin(), rows.end(), [](const TableRow& row) { return row.completion.has_value(); }))) {
    const auto declared = declared_datetime_unit(table, options.timestamp_attribute);
    const bool nanoseconds = declared ? *declared : std::any_of(rows.begin(), rows.end(), [](const TableRow& row) {
      return sub_microsecond(row.completion_text);
    });
    throw std::invalid_argument(std::string("Invalid comparison between dtype=datetime64[") +
                                (nanoseconds ? "ns" : "us") + ", UTC] and ndarray");
  }
  // Polars sorts a missing start first, and its sort is unstable (round FT,
  // observed black-box).
  sort_rows(rows, options, backend == DfgTableBackend::kPolars,
            backend == DfgTableBackend::kPandas, backend == DfgTableBackend::kPolars);
  assign_generated_indices(rows);
  if (options.business_hours) (void)normalized_slots(options);

  DfgPartialOrderResult result;
  result.backend = backend;
  // Polars measures a flow in whole seconds, in microseconds when the start
  // and completion units differ (round FS, observed black-box).
  const bool polars = backend == DfgTableBackend::kPolars;
  const bool polars_microseconds = polars && polars_mixed_units(table, rows, options);
  std::vector<DfgPartialOrderPair> pairs;
  for (std::size_t i = 0; i < rows.size(); ++i) {
    for (std::size_t j = 0; j < rows.size(); ++j) {
      const auto& source = rows[i];
      const auto& target = rows[j];
      // pandas merges the frame with itself on the case column, where a
      // missing case meets every other missing one (an XES trace without a
      // name; round BM, observed black-box).
      if (!same_case(source, target, backend == DfgTableBackend::kPandas) || !index_less(source, target))
        continue;
      // Polars compares the instants as its frame holds them (round FS).
      if (!source.completion || !target.start ||
          instant_less(*target.start, polars_instant(target.start_exact, polars_microseconds),
                       *source.completion, polars_instant(source.completion_exact, polars_microseconds)))
        continue;
      DfgPartialOrderPair pair;
      pair.source = *source.event;
      pair.target = *target.event;
      pair.source_index = output_index(source);
      pair.target_index = output_index(target);
      pair.source_index_value = output_index_text(source);
      pair.target_index_value = output_index_text(target);
      pair.flow_time_seconds = flow_time(source, target, options, false, polars, polars_microseconds);
      pairs.push_back(std::move(pair));
    }
  }
  // Round IT (observed black-box): pandas measures business hours with
  // apply(axis=1), which gives an empty frame no pair kept; assigning it to
  // the flow column raises.
  if (backend == DfgTableBackend::kPandas && options.business_hours && pairs.empty())
    throw std::invalid_argument("ValueError: Cannot set a DataFrame with multiple columns to the single column " +
                                std::string("@@flow_time"));
  if (options.keep_first_following) {
    if (backend == DfgTableBackend::kPolars) {
      std::stable_sort(pairs.begin(), pairs.end(), [](const auto& lhs,
                                                      const auto& rhs) {
        return std::tie(lhs.source.case_id, lhs.source_index,
                        lhs.source_index_value, lhs.target_index,
                        lhs.target_index_value) <
               std::tie(rhs.source.case_id, rhs.source_index,
                        rhs.source_index_value, rhs.target_index,
                        rhs.target_index_value);
      });
    }
    // Both adapters reduce on the source index alone. Existing duplicate
    // indices across cases therefore share one retained pair.
    // Round IR (observed black-box): pandas' groupby first() takes each
    // column's first non-null value in the group, so a kept pair whose
    // target activity is missing names the next pair's present one.
    const bool fill_target = backend == DfgTableBackend::kPandas && !missing_activities.empty();
    std::set<std::string> missing_targets;
    if (fill_target)
      for (const auto& row : rows)
        if (missing_activities.contains(row.original_position)) missing_targets.insert(output_index_text(row));
    std::map<std::string, std::size_t> kept;
    std::vector<DfgPartialOrderPair> first;
    std::set<std::string> filled;
    for (auto& pair : pairs) {
      const auto [it, fresh] = kept.try_emplace(pair.source_index_value, first.size());
      if (fresh) {
        first.push_back(std::move(pair));
        continue;
      }
      if (!fill_target || filled.contains(pair.source_index_value)) continue;
      auto& held = first[it->second];
      if (!missing_targets.contains(held.target_index_value)) continue;
      if (missing_targets.contains(pair.target_index_value)) continue;
      held.target.activity = pair.target.activity;
      filled.insert(pair.source_index_value);
    }
    // Round IS (observed black-box): an object column's group without any
    // value takes None there (a float64 column NaN, a dates column NaT).
    if (fill_target && object_activity_column(table, options, false)) {
      std::set<std::string> missing_sources;
      for (const auto& row : rows)
        if (missing_activities.contains(row.original_position)) missing_sources.insert(output_index_text(row));
      for (auto& held : first) {
        if (missing_sources.contains(held.source_index_value)) held.source.activity = "None";
        if (missing_targets.contains(held.target_index_value) && !filled.contains(held.source_index_value))
          held.target.activity = "None";
      }
    }
    pairs = std::move(first);
  }
  result.pairs = std::move(pairs);
  return result;
}

DfgConcurrentResult discover_concurrent_table(const EventTable& table,
                                               const DfgTableOptions& options,
                                               DfgTableBackend backend) {
  const bool pandas = backend == DfgTableBackend::kPandas;
  auto effective_options = options;
  // The concurrency adapters use their conventional generated index; unlike
  // partial-order discovery this operation has no custom index parameter.
  effective_options.event_index_attribute = "@@index";
  const bool absent_activity = xes_frame_absent_activity(table, options, backend, true);
  const AbsentActivityColumn absent_scope(absent_activity);
  if (const auto substituted = added_start_activity(table, options, true, backend))
    return discover_concurrent_table(table, *substituted, backend);
  if (const auto typed = xes_typed_start(table, options)) {
    if (!pandas) throw std::invalid_argument(polars_start_plan_error(table, options, typed->polars, true, true));
    if (const auto error = xes_typed_start_pandas_concurrent(table, effective_options, *typed))
      throw std::invalid_argument(*error);
    DfgConcurrentResult empty;
    empty.backend = backend;
    empty.max_start_column = options.max_start_column;
    empty.min_complete_column = options.min_complete_column;
    empty.overlap_column = options.overlap_column;
    return empty;
  }
  if (const auto numeric = csv_numeric_start(table, options)) {
    if (!pandas)
      throw std::invalid_argument(polars_numeric_start_error(table, options, *numeric, true));
    // The join keeps the pairs of a case's rows without a gap in the
    // reduced columns; the first raises on its start.
    auto plain = effective_options;
    plain.start_timestamp_attribute.reset();
    const auto plain_rows = read_rows(table, plain, backend, true, true, true, false, pandas, pandas);
    std::map<std::optional<std::string>, std::size_t> complete_rows;
    for (const auto& row : plain_rows) {
      const auto& cells = *row.cells;
      const bool start = numeric->column < cells.size() && cells[numeric->column] &&
                         !cells[numeric->column]->is_null && !cells[numeric->column]->value.empty();
      if (!start || !row.completion) continue;
      if (options.reduce_columns ? !row.activity_value : !row_has_no_nulls(row)) continue;
      if (++complete_rows[row.case_value] > 1)
        throw std::invalid_argument("AttributeError: '" + numeric->python + "' object has no attribute 'timestamp'");
    }
    DfgConcurrentResult empty;
    empty.backend = backend;
    empty.max_start_column = options.max_start_column;
    empty.min_complete_column = options.min_complete_column;
    empty.overlap_column = options.overlap_column;
    return empty;
  }
  auto rows = read_rows(table, effective_options, backend, true, true, true,
                        false, pandas, pandas, true, true);
  label_frame_events(rows, table, effective_options, backend);
  if (absent_activity) clear_absent_activities(rows);
  if (pandas) {
    // The eager adapter always regenerates its conventional index before the
    // self-join, even when an input column with that name already exists.
    for (auto& row : rows) {
      row.index_text.reset();
      row.index_attribute.reset();
      row.index_is_generated = true;
    }
  }
  sort_rows(rows, options, !pandas, pandas, !pandas);
  assign_generated_indices(rows);
  if (options.business_hours) (void)normalized_slots(options);

  if (pandas) {
    // The eager adapter compares its overlap column with 0, which on an
    // empty self-join (no two rows of a case that both have a start and a
    // completion) is still a timedelta column (round BM, observed
    // black-box); its unit is the frame's: nanoseconds when a timestamp has
    // digits below the microsecond.
    bool candidate = false, nanoseconds = false;
    std::map<std::optional<std::string>, std::size_t> complete_rows;
    for (const auto& row : rows) {
      if (!row.start || !row.completion) continue;
      if (options.reduce_columns ? !row.activity_value : !row_has_no_nulls(row)) continue;
      if (++complete_rows[row.case_value] > 1) candidate = true;
    }
    // A start column blank in every row is a float column there: the empty
    // join compares floats and returns no pair (own_start_column).
    const bool any_start = std::any_of(rows.begin(), rows.end(), [](const TableRow& row) {
      return row.start.has_value();
    });
    const auto declared_start = own_start_column(table, options)
                                    ? declared_datetime_unit(table, start_column_name(options))
                                    : std::nullopt;
    if (!candidate && (any_start || declared_start || !own_start_column(table, options))) {
      const auto declared_completion = declared_datetime_unit(table, options.timestamp_attribute);
      if (declared_completion && (declared_start || !own_start_column(table, options)))
        nanoseconds = *declared_completion || declared_start.value_or(false);
      else
        for (const auto& row : rows)
          nanoseconds = nanoseconds || sub_microsecond(row.start_text) || sub_microsecond(row.completion_text);
      throw std::invalid_argument(std::string("Invalid comparison between dtype=timedelta64[") +
                                  (nanoseconds ? "ns" : "us") + "] and int");
    }
  }
  DfgConcurrentResult result;
  result.backend = backend;
  const bool polars_microseconds = !pandas && polars_mixed_units(table, rows, options);
  result.max_start_column = options.max_start_column;
  result.min_complete_column = options.min_complete_column;
  result.overlap_column = options.overlap_column;
  for (std::size_t i = 0; i < rows.size(); ++i) {
    for (std::size_t j = 0; j < rows.size(); ++j) {
      if (i == j || (pandas && j <= i)) continue;
      const auto& left = rows[i];
      const auto& right = rows[j];
      if (backend == DfgTableBackend::kPandas && !options.reduce_columns &&
          (!row_has_no_nulls(left) || !row_has_no_nulls(right)))
        continue;
      if (pandas && options.reduce_columns &&
          (!left.activity_value || !right.activity_value))
        continue;
      if (backend == DfgTableBackend::kPolars && !index_less(left, right))
        continue;
      // Polars takes the latest start and the earliest completion with
      // max_horizontal and min_horizontal, which skip a missing value: only
      // the prefilter's right start and left completion are required (round
      // FT, observed black-box).
      if (!same_case(left, right, pandas) || !left.completion || !right.start ||
          (pandas && (!left.start || !right.completion)))
        continue;
      // Only the lazy adapter applies this one-sided prefilter before it
      // calculates interval overlap.
      // On the instants as Polars holds them (round FS).
      if (!pandas && instant_less(*right.start, polars_instant(right.start_exact, polars_microseconds),
                                  *left.completion, polars_instant(left.completion_exact, polars_microseconds)))
        continue;
      double maximum_start = left.start ? std::max(*left.start, *right.start) : *right.start;
      double minimum_completion =
          right.completion ? std::min(*left.completion, *right.completion) : *left.completion;
      // pandas takes each instant's Timestamp.timestamp() (a float rounded
      // to the microsecond) and compares their difference (round BM,
      // observed black-box).
      if (pandas && left.start_exact && right.start_exact && left.completion_exact &&
          right.completion_exact) {
        maximum_start = std::max(frame_times::epoch_seconds(*left.start_exact),
                                 frame_times::epoch_seconds(*right.start_exact));
        minimum_completion = std::min(frame_times::epoch_seconds(*left.completion_exact),
                                      frame_times::epoch_seconds(*right.completion_exact));
      }
      double overlap = minimum_completion - maximum_start;
      // Polars measures the overlap in whole seconds, truncated toward zero,
      // and compares that with 0 (round FS, observed black-box: an overlap
      // of -0.7 seconds is 0, so concurrent unless strict).
      if (!pandas && right.start_exact && left.completion_exact &&
          (left.start_exact || !left.start) && (right.completion_exact || !right.completion)) {
        const auto right_start = *polars_instant(right.start_exact, polars_microseconds);
        const auto left_completion = *polars_instant(left.completion_exact, polars_microseconds);
        auto latest_start = right_start;
        if (left.start) {
          const auto left_start = *polars_instant(left.start_exact, polars_microseconds);
          if (!instant_less(0.0, left_start, 0.0, right_start)) latest_start = left_start;
        }
        auto earliest_completion = left_completion;
        if (right.completion) {
          const auto right_completion = *polars_instant(right.completion_exact, polars_microseconds);
          if (instant_less(0.0, right_completion, 0.0, left_completion)) earliest_completion = right_completion;
        }
        overlap = polars_whole_seconds(latest_start, earliest_completion);
      }
      if (options.strict ? overlap <= 0.0 : overlap < 0.0) continue;
      DfgConcurrentPair pair;
      pair.left = *left.event;
      pair.right = *right.event;
      pair.left_index = output_index(left);
      pair.right_index = output_index(right);
      pair.left_index_value = output_index_text(left);
      pair.right_index_value = output_index_text(right);
      pair.max_start_seconds = maximum_start;
      pair.min_complete_seconds = minimum_completion;
      pair.overlap_seconds = overlap;
      result.pairs.push_back(std::move(pair));
    }
  }
  return result;
}

}  // namespace

DfgPartialOrderResult discover_pandas_partial_order(
    const EventTable& table, const DfgTableOptions& options) {
  return discover_partial_table(table, options, DfgTableBackend::kPandas);
}

DfgPartialOrderResult discover_polars_partial_order(
    const LazyEventTable& table, const DfgTableOptions& options) {
  return discover_partial_table(table.materialize(), options,
                                DfgTableBackend::kPolars);
}

DfgConcurrentResult discover_pandas_concurrent_events(
    const EventTable& table, const DfgTableOptions& options) {
  return discover_concurrent_table(table, options, DfgTableBackend::kPandas);
}

DfgConcurrentResult discover_polars_concurrent_events(
    const LazyEventTable& table, const DfgTableOptions& options) {
  return discover_concurrent_table(table.materialize(), options,
                                   DfgTableBackend::kPolars);
}

DfgTripleFrequency discover_pandas_frequency_triples(
    const EventTable& table, const DfgTableOptions& options) {
  return discover_triples_table(table, options, DfgTableBackend::kPandas).triples;
}

DfgTripleFrequency discover_polars_frequency_triples(
    const LazyEventTable& table, const DfgTableOptions& options) {
  return discover_polars_frequency_triple_table(table, options).triples;
}

DfgTripleTable discover_polars_frequency_triple_table(
    const LazyEventTable& table, const DfgTableOptions& options) {
  return discover_triples_table(table.materialize(), options,
                                DfgTableBackend::kPolars);
}

}  // namespace minera
