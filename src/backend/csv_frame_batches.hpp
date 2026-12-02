#pragma once

// Batch discovery on a CSV upload keyed by a typed completion or start
// column (round IK, observed black-box against pm4py 2.7.22 and pandas
// 3.0.5). pm4py's variants read format_dataframe's frame (`table`: the
// formatted frame, formatted_csv_frame_table, in the frame's row order):
//
// - the log variant reads convert_to_event_log of the frame as an event
//   stream: the rows in the frame's order (the frame is sorted by case, so
//   grouping by case keeps it), each dict holding every column's cell (a
//   gap NaN: one shared np.nan in a text or object column, a float of its
//   own row in a float64 column; NaT in a date column), read in the order
//   case, activity, resource, start, completion. The start and completion
//   are each Timestamp.timestamp() (round(value / units per second, 6)): a
//   NaT raises "ValueError: NaTType does not support timestamp", anything
//   else that is no date AttributeError; without a start key the start is
//   time:timestamp, whatever the completion key.
// - the pandas variant reads the frame as on an XES upload's frame
//   (xes_frame_batches.hpp, rounds II-IJ) with the frame's "@@index" as its
//   default event id: the set-ordered column selection, the completion and
//   start columns converted to seconds over every row before the dropna (a
//   date column its integer units over 1e9, NaT the smallest int64 over
//   1e9; any other column as round IJ converts it), the rows without an
//   activity or resource dropped and pandas 3's groupby key collisions.
// - the Polars variant's column checks on the frame's Polars copy refuse a
//   completion or start column that is no gapless datetime column (the
//   older path reads one that passes).
//
// nullopt where the model does not apply (a key the frame lacks in the log
// variant's dicts, a case: or @@ key, the log variant given an event id):
// the older path runs.

#include "batches_typed.hpp"
#include "minera/event_data.hpp"
#include "polars_missing_column.hpp"
#include "python_scalar.hpp"
#include "python_str_set.hpp"
#include "xes_frame_batches.hpp"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace minera::detail {

inline std::optional<std::size_t> csv_batch_column_index(const EventTable& table, const std::string& key) {
  for (std::size_t at = 0; at < table.columns.size(); ++at)
    if (table.columns[at] == key) return at;
  return std::nullopt;
}

inline std::string csv_batch_dtype_name(const EventTable& table, std::size_t column) {
  return column < table.dtypes.size() ? table.dtypes[column] : std::string();
}

inline FrameKeyDtype csv_batch_dtype(const EventTable& table, std::size_t column) {
  const auto name = csv_batch_dtype_name(table, column);
  if (name.starts_with("datetime64")) return FrameKeyDtype::kDatetime;
  if (name == "int64" || name == "uint64") return FrameKeyDtype::kInt64;
  if (name == "float64") return FrameKeyDtype::kFloat64;
  if (name == "bool") return FrameKeyDtype::kBool;
  if (name == "object") return FrameKeyDtype::kObject;
  return FrameKeyDtype::kStr;
}

// A date column's units per second (datetime64[ns] or [us]).
inline std::int64_t csv_batch_date_units(const EventTable& table, std::size_t column) {
  return csv_batch_dtype_name(table, column).starts_with("datetime64[ns") ? 1000000000 : 1000000;
}

// The frame cell as pandas holds it (nullopt: NaN, NaT or a missing cell).
inline std::optional<python::Scalar> csv_batch_cell(const EventTable& table, std::size_t row, std::size_t column) {
  const auto& cells = table.rows[row];
  if (column >= cells.size() || !cells[column] || cells[column]->is_null) return std::nullopt;
  auto value = python::from_attribute(*cells[column]);
  if (python::is_missing(value)) return std::nullopt;
  return value;
}

// The column as the XES frame helpers read it (a gap None, no valueless
// cells in a CSV frame).
inline XesFrameRouteColumn csv_batch_route_column(const EventTable& table, std::size_t column) {
  XesFrameRouteColumn out;
  out.dtype = csv_batch_dtype(table, column);
  out.cells.reserve(table.rows.size());
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    auto cell = csv_batch_cell(table, row, column);
    out.cells.push_back(cell ? std::move(*cell) : python::none());
  }
  out.none_object.assign(out.cells.size(), false);
  return out;
}

// A date cell's integer units since the epoch.
inline std::int64_t csv_batch_date_value(const python::Scalar& cell, std::int64_t units) {
  if (units == 1000000000) return cell.date.seconds * 1000000000 + static_cast<std::int64_t>(cell.date.nanoseconds);
  return cell.date.seconds * 1000000 + static_cast<std::int64_t>(cell.date.nanoseconds / 1000);
}

// Python's round(x, 6) (correctly rounded decimal, ties to even on the exact
// binary value, as glibc's printf rounds).
inline double csv_batch_round6(double value) {
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.6f", value);
  return std::strtod(buffer, nullptr);
}

// The role keys as the variants name them: Minera's aliases the frame has
// no column of name format_dataframe's copies (the resource the upload's
// selected column); nullopt when no resource column is selected.
struct CsvBatchKeys {
  std::string case_key, activity_key, resource_key, timestamp_key;
};

inline std::optional<CsvBatchKeys> csv_batch_keys(const EventTable& table, const BatchDiscoveryOptions& options,
                                                  const std::string& selected_resource) {
  const auto has = [&](const std::string& key) { return csv_batch_column_index(table, key).has_value(); };
  const auto pick = [&](const std::string& key, std::initializer_list<const char*> aliases,
                        const std::string& standard) -> std::optional<std::string> {
    if (key.empty()) return standard;
    if (has(key)) return key;
    for (const auto* alias : aliases)
      if (key == alias) return standard;
    return key;
  };
  CsvBatchKeys keys;
  keys.case_key = *pick(options.case_id_attribute, {"case_id", "case:concept:name"}, "case:concept:name");
  keys.activity_key = *pick(options.activity_attribute, {"activity", "concept:name"}, "concept:name");
  keys.timestamp_key = *pick(options.timestamp_attribute, {"timestamp", "time:timestamp"}, "time:timestamp");
  const auto resource = pick(options.resource_attribute, {"resource", "org:resource"}, selected_resource);
  if (!resource || resource->empty() || (!has(*resource) && (options.resource_attribute.empty() ||
                                                             options.resource_attribute == "resource" ||
                                                             options.resource_attribute == "org:resource")))
    return std::nullopt;
  keys.resource_key = *resource;
  return keys;
}

// The log variant on convert_to_event_log of the frame.
inline std::optional<BatchDiscovery> csv_log_batches(const EventTable& table, const BatchDiscoveryOptions& options,
                                                     const std::string& selected_resource) {
  if (!options.event_id_attribute.empty()) return std::nullopt;
  const auto keys = csv_batch_keys(table, options, selected_resource);
  if (!keys) return std::nullopt;
  const std::string start_key =
      options.start_timestamp_attribute.empty() ? std::string("time:timestamp") : options.start_timestamp_attribute;
  for (const auto* key : {&keys->case_key, &keys->activity_key, &keys->resource_key, &keys->timestamp_key, &start_key})
    if (key->starts_with("@@") || (key->starts_with("case:") && *key != "case:concept:name")) return std::nullopt;
  const auto index = [&](const std::string& key) { return csv_batch_column_index(table, key); };
  const auto case_at = index(keys->case_key), activity_at = index(keys->activity_key),
             resource_at = index(keys->resource_key), start_at = index(start_key),
             complete_at = index(keys->timestamp_key);
  std::vector<BatchTypedEvent> events;
  events.reserve(table.rows.size());
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    const auto read = [&](const std::optional<std::size_t>& at, const std::string& key) -> std::size_t {
      if (!at) throw std::invalid_argument(xes_batch_key_error(key));
      return *at;
    };
    // A gap: NaN (shared outside float64 columns) or NaT in a date column.
    const auto value = [&](std::size_t column, bool& shared) {
      auto cell = csv_batch_cell(table, row, column);
      if (cell) return std::move(*cell);
      shared = csv_batch_dtype(table, column) != FrameKeyDtype::kFloat64;
      return python::real(std::numeric_limits<double>::quiet_NaN());
    };
    const auto instant = [&](std::size_t column) {
      const auto cell = csv_batch_cell(table, row, column);
      const bool date = csv_batch_dtype(table, column) == FrameKeyDtype::kDatetime;
      if (!cell && date) throw std::invalid_argument("ValueError: NaTType does not support timestamp");
      if (!cell) throw std::invalid_argument("AttributeError: 'float' object has no attribute 'timestamp'");
      if (cell->kind != python::Scalar::Kind::kDate)
        throw std::invalid_argument("AttributeError: '" + python::type_name(*cell) +
                                    "' object has no attribute 'timestamp'");
      const auto units = csv_batch_date_units(table, column);
      return csv_batch_round6(static_cast<double>(csv_batch_date_value(*cell, units)) / static_cast<double>(units));
    };
    BatchTypedEvent event;
    bool unused = false;
    const auto case_column = read(case_at, keys->case_key);
    auto case_value = value(case_column, unused);
    const auto activity_column = read(activity_at, keys->activity_key);
    event.activity = value(activity_column, event.activity_shared_nan);
    const auto resource_column = read(resource_at, keys->resource_key);
    event.resource = value(resource_column, event.resource_shared_nan);
    event.start = instant(read(start_at, start_key));
    event.complete = instant(read(complete_at, keys->timestamp_key));
    if (python::is_missing(case_value)) {
      event.case_nan = true;
      event.case_shared_nan = unused;
    } else {
      event.case_value = std::move(case_value);
    }
    event.trace_index = 0;
    event.event_index = row;
    events.push_back(std::move(event));
  }
  auto selected = options;
  selected.variant = BatchDiscoveryVariant::kLog;
  return xes_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected)); });
}

// The pandas variant on the frame (its "@@index" the default event id).
inline std::optional<BatchDiscovery> csv_pandas_batches(const EventTable& table, const BatchDiscoveryOptions& options,
                                                        const std::string& selected_resource) {
  const auto keys = csv_batch_keys(table, options, selected_resource);
  if (!keys) return std::nullopt;
  const auto& case_key = keys->case_key;
  const auto& activity_key = keys->activity_key;
  const auto& resource_key = keys->resource_key;
  const auto& timestamp_key = keys->timestamp_key;
  const auto& start_key = options.start_timestamp_attribute;
  const auto has = [&](const std::string& key) { return csv_batch_column_index(table, key).has_value(); };
  const std::string id_key = options.event_id_attribute.empty() ? std::string("@@index") : options.event_id_attribute;
  std::vector<std::string> inserted{activity_key, resource_key};
  if (!start_key.empty()) inserted.push_back(start_key);
  inserted.push_back(timestamp_key);
  inserted.push_back(case_key);
  if (has(id_key)) inserted.push_back(id_key);
  const auto selection = python_str_set_order(inserted);
  std::vector<std::string> missing;
  for (const auto& key : selection)
    if (!has(key)) missing.push_back(key);
  const auto quoted = [](const std::vector<std::string>& names) {
    std::string out;
    for (std::size_t i = 0; i < names.size(); ++i) out += (i ? ", " : "") + frame_python_str_repr(names[i]);
    return out;
  };
  if (!missing.empty() && missing.size() == selection.size())
    throw std::invalid_argument("KeyError: \"None of [Index([" + quoted(selection) +
                                "], dtype='str')] are in the [columns]\"");
  if (!missing.empty()) throw std::invalid_argument("KeyError: \"[" + quoted(missing) + "] not in index\"");
  const auto column = [&](const std::string& key) { return *csv_batch_column_index(table, key); };
  const auto cases = csv_batch_route_column(table, column(case_key));
  const auto activities = csv_batch_route_column(table, column(activity_key));
  const auto resources = csv_batch_route_column(table, column(resource_key));
  const auto rows = table.rows.size();
  constexpr double kNaT = static_cast<double>(std::numeric_limits<std::int64_t>::min()) / 1e9;
  // The completion column, then the start column, as seconds per row over
  // every row (before the dropna).
  const auto seconds = [&](const std::string& key) {
    const auto at = column(key);
    if (csv_batch_dtype(table, at) != FrameKeyDtype::kDatetime)
      return batch_pandas_numeric_seconds(csv_batch_route_column(table, at));
    const auto units = csv_batch_date_units(table, at);
    std::vector<double> out;
    out.reserve(rows);
    for (std::size_t row = 0; row < rows; ++row) {
      const auto cell = csv_batch_cell(table, row, at);
      out.push_back(!cell || cell->kind != python::Scalar::Kind::kDate
                        ? kNaT
                        : static_cast<double>(csv_batch_date_value(*cell, units)) / 1e9);
    }
    return out;
  };
  const auto completions = seconds(timestamp_key);
  const auto starts = start_key.empty() || start_key == timestamp_key ? completions : seconds(start_key);
  // The event id: the converted column when it names the completion or the
  // start column.
  const bool id_present = has(id_key);
  const bool converted_ids = id_present && (id_key == timestamp_key || (!start_key.empty() && id_key == start_key));
  std::optional<XesFrameRouteColumn> ids;
  if (id_present && !converted_ids) ids = csv_batch_route_column(table, column(id_key));
  const auto gap = [](const XesFrameRouteColumn& route, std::size_t at) { return python::is_missing(route.cells[at]); };
  std::vector<BatchTypedEvent> events;
  events.reserve(rows);
  for (std::size_t at = 0; at < rows; ++at) {
    // groupby's dropna over the activity and resource (None too), a key
    // naming the completion or start column read converted (round IK).
    const auto converted = [&](const std::string& key) -> std::optional<double> {
      if (key == timestamp_key) return completions[at];
      if (!start_key.empty() && key == start_key) return starts[at];
      return std::nullopt;
    };
    const auto key_cell = [&](const std::string& key, const XesFrameRouteColumn& column) {
      if (const auto seconds = converted(key)) return python::real(*seconds);
      return column.cells[at];
    };
    const auto activity_cell = key_cell(activity_key, activities);
    const auto resource_cell = key_cell(resource_key, resources);
    if (python::is_missing(activity_cell) || python::is_missing(resource_cell)) continue;
    BatchTypedEvent event;
    if (const auto seconds = converted(case_key)) {
      if (std::isnan(*seconds)) event.case_nan = true;
      else event.case_value = python::real(*seconds);
    } else if (gap(cases, at)) {
      event.case_nan = true;
      event.case_shared_nan = cases.dtype != FrameKeyDtype::kFloat64;
    } else {
      event.case_value = cases.cells[at];
    }
    event.activity = activity_cell;
    event.resource = resource_cell;
    event.complete = completions[at];
    event.start = start_key.empty() ? event.complete : starts[at];
    if (converted_ids) {
      event.event_id = python::real(id_key == timestamp_key ? completions[at] : starts[at]);
    } else if (ids) {
      if (gap(*ids, at)) {
        if (ids->dtype == FrameKeyDtype::kDatetime) {
          event.event_id = python::none();  // NaT: one object
          event.event_id_text = "NaT";
        } else {
          event.event_id = python::real(std::numeric_limits<double>::quiet_NaN());
          event.event_id_shared_nan = ids->dtype != FrameKeyDtype::kFloat64;
        }
      } else {
        event.event_id = ids->cells[at];
      }
    }
    event.trace_index = 0;
    event.event_index = at;
    events.push_back(std::move(event));
  }
  // pandas 3's groupby over (activity, resource) leaves those columns out of
  // each group, which then reads the start, completion, case and event id
  // columns.
  std::string grouped_error;
  const std::string present_id = id_present ? id_key : std::string();
  for (const auto* key : {&start_key, &timestamp_key, &case_key, &present_id})
    if (grouped_error.empty() && !key->empty() && (*key == activity_key || *key == resource_key))
      grouped_error = xes_batch_key_error(*key);
  auto selected = options;
  selected.variant = BatchDiscoveryVariant::kPandas;
  return xes_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected), grouped_error); });
}

// Whether `key` names a frame column that is no gapless datetime column.
inline bool csv_batch_typed_time_column(const EventTable& table, const std::string& key) {
  const auto at = csv_batch_column_index(table, key);
  if (!at) return false;
  if (csv_batch_dtype(table, *at) != FrameKeyDtype::kDatetime) return true;
  for (std::size_t row = 0; row < table.rows.size(); ++row)
    if (!csv_batch_cell(table, row, *at)) return true;
  return false;
}

}  // namespace minera::detail
