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
#include <numeric>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>

namespace minera::detail {

// The detector's Python TypeErrors as pm4py raises them on the frame's
// objects (pandas Timestamps keep their name; round IL).
template <typename Run>
BatchDiscovery csv_batch_type_errors(Run&& run) {
  try {
    return run();
  } catch (const std::invalid_argument& error) {
    const std::string message = error.what();
    constexpr std::string_view prefix = "batches: ";
    if (message.starts_with(prefix) && message.find("not supported between instances") != std::string::npos)
      throw std::invalid_argument("TypeError: " + message.substr(prefix.size()));
    throw;
  }
}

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
  // A datetime64[.., UTC] column's cell is an aware Timestamp, the
  // time:timestamp column's too (round IL).
  if (value.kind == python::Scalar::Kind::kDate && !value.date.timezone_aware &&
      csv_batch_dtype_name(table, column).find("UTC") != std::string::npos) {
    value.date.timezone_aware = true;
    value.date.offset_minutes = 0;
  }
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

// The log variant on convert_to_event_log of the frame, read as an event
// stream (round IL, observed black-box): every `case:` column becomes a
// trace attribute named without its "case:" (each occurrence removed, a
// later column winning) holding the cell of the case's first row, then each
// event carries it back as "case:" + that name; the other columns stay the
// event's own. The traces come in the order their first row comes, each
// with its rows in the frame's order. A key naming neither raises KeyError.
struct CsvLogStreamKey {
  std::size_t column = 0;
  bool trace = false;  // a trace attribute (the case's first row's cell)
};

inline std::optional<CsvLogStreamKey> csv_log_stream_key(const EventTable& table, const std::string& key) {
  const auto strip = [](std::string name) {
    for (std::size_t at; (at = name.find("case:")) != std::string::npos;) name.erase(at, 5);
    return name;
  };
  std::optional<CsvLogStreamKey> found;
  for (std::size_t at = 0; at < table.columns.size(); ++at) {
    const auto& name = table.columns[at];
    if (name.starts_with("case:")) {
      if (key.starts_with("case:") && "case:" + strip(name) == key) found = CsvLogStreamKey{at, true};
    } else if (name == key && !key.starts_with("case:")) {
      found = CsvLogStreamKey{at, false};
    }
  }
  return found;
}

inline std::optional<BatchDiscovery> csv_log_batches(const EventTable& table, const BatchDiscoveryOptions& options,
                                                     const std::string& selected_resource,
                                                     const EventLog* log = nullptr) {
  if (!options.event_id_attribute.empty()) return std::nullopt;
  const auto keys = csv_batch_keys(table, options, selected_resource);
  if (!keys) return std::nullopt;
  const std::string start_key =
      options.start_timestamp_attribute.empty() ? std::string("time:timestamp") : options.start_timestamp_attribute;
  const auto glue_at = csv_batch_column_index(table, "case:concept:name");
  if (!glue_at) return std::nullopt;
  // The traces in the order their first row comes, each row's trace and
  // the trace's first row.
  std::vector<std::size_t> first_rows;
  std::vector<std::size_t> row_trace(table.rows.size());
  std::vector<std::vector<std::size_t>> trace_rows;
  {
    std::unordered_map<std::string, std::size_t> traces;
    for (std::size_t row = 0; row < table.rows.size(); ++row) {
      const auto cell = csv_batch_cell(table, row, *glue_at);
      const auto glue = cell ? python::identity(*cell) : std::string("<gap>");
      const auto [it, added] = traces.try_emplace(glue, first_rows.size());
      if (added) {
        first_rows.push_back(row);
        trace_rows.emplace_back();
      }
      row_trace[row] = it->second;
      trace_rows[it->second].push_back(row);
    }
  }
  const auto resolve = [&](const std::string& key) {
    const auto found = csv_log_stream_key(table, key);
    if (!found) throw std::invalid_argument(xes_batch_key_error(key));
    return *found;
  };
  // Each trace's place in the session's log (its events in the frame's
  // order), which the batches' event references name.
  std::vector<std::size_t> log_trace(trace_rows.size());
  std::iota(log_trace.begin(), log_trace.end(), std::size_t{0});
  if (log) {
    std::unordered_map<std::string, std::size_t> by_case;
    for (std::size_t at = 0; at < log->traces.size(); ++at) by_case.try_emplace(log->traces[at].case_id, at);
    for (std::size_t trace = 0; trace < trace_rows.size(); ++trace) {
      const auto cell = csv_batch_cell(table, first_rows[trace], *glue_at);
      if (!cell) continue;
      if (const auto found = by_case.find(python::str(*cell)); found != by_case.end()) log_trace[trace] = found->second;
    }
  }
  std::vector<BatchTypedEvent> events;
  events.reserve(table.rows.size());
  for (std::size_t trace = 0; trace < trace_rows.size(); ++trace) {
    std::size_t ordinal = 0;
    for (const auto row : trace_rows[trace]) {
      const auto source_row = [&](const CsvLogStreamKey& key) { return key.trace ? first_rows[trace] : row; };
      // A gap: NaN (shared outside float64 columns; a trace attribute's
      // float one object per trace) or NaT in a date column.
      struct Read {
        python::Scalar value;
        bool shared = false, nat = false;
        std::optional<std::size_t> nan_trace;
      };
      const auto value = [&](const CsvLogStreamKey& key) {
        Read out;
        auto cell = csv_batch_cell(table, source_row(key), key.column);
        if (cell) {
          out.value = std::move(*cell);
          return out;
        }
        const auto dtype = csv_batch_dtype(table, key.column);
        out.shared = dtype != FrameKeyDtype::kFloat64;
        out.nat = dtype == FrameKeyDtype::kDatetime;
        if (!out.shared && key.trace) out.nan_trace = trace;
        out.value = python::real(std::numeric_limits<double>::quiet_NaN());
        return out;
      };
      const auto instant = [&](const CsvLogStreamKey& key) {
        const auto cell = csv_batch_cell(table, source_row(key), key.column);
        const bool date = csv_batch_dtype(table, key.column) == FrameKeyDtype::kDatetime;
        if (!cell && date) throw std::invalid_argument("ValueError: NaTType does not support timestamp");
        if (!cell) throw std::invalid_argument("AttributeError: 'float' object has no attribute 'timestamp'");
        if (cell->kind != python::Scalar::Kind::kDate)
          throw std::invalid_argument("AttributeError: '" + python::type_name(*cell) +
                                      "' object has no attribute 'timestamp'");
        const auto units = csv_batch_date_units(table, key.column);
        return csv_batch_round6(static_cast<double>(csv_batch_date_value(*cell, units)) / static_cast<double>(units));
      };
      BatchTypedEvent event;
      auto case_read = value(resolve(keys->case_key));
      auto activity = value(resolve(keys->activity_key));
      auto resource = value(resolve(keys->resource_key));
      event.start = instant(resolve(start_key));
      event.complete = instant(resolve(keys->timestamp_key));
      event.activity = std::move(activity.value);
      event.activity_shared_nan = activity.shared;
      event.activity_nat = activity.nat;
      event.activity_nan_trace = activity.nan_trace;
      event.resource = std::move(resource.value);
      event.resource_shared_nan = resource.shared;
      event.resource_nat = resource.nat;
      event.resource_nan_trace = resource.nan_trace;
      if (python::is_missing(case_read.value)) {
        event.case_nan = true;
        event.case_shared_nan = case_read.shared;
        event.case_nat = case_read.nat;
        event.case_nan_trace = case_read.nan_trace;
      } else {
        event.case_value = std::move(case_read.value);
      }
      event.trace_index = log_trace[trace];
      event.event_index = ordinal++;
      events.push_back(std::move(event));
    }
  }
  auto selected = options;
  selected.variant = BatchDiscoveryVariant::kLog;
  return csv_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected)); });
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
      event.case_nat = cases.dtype == FrameKeyDtype::kDatetime;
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
  return csv_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected), grouped_error); });
}

// The Polars variant on the frame's Polars copy (`copy`: typed_csv_frame_table
// with polars set, a gap null and an object column str() of each cell), after
// the server's column checks (round IL, observed black-box): its rows in the
// frame's order, a null resource a group of its own, each instant its epoch
// nanoseconds times 1e-9, the event id the copy's cell (a null None).
// nullopt where the older path answers (a resource column the copy lacks,
// one column as activity and resource, a cell the checks refuse).
inline std::optional<BatchDiscovery> csv_polars_batches(const EventTable& copy, const BatchDiscoveryOptions& options,
                                                        const std::string& selected_resource) {
  const auto keys = csv_batch_keys(copy, options, selected_resource);
  if (!keys) return std::nullopt;
  const auto& start_key = options.start_timestamp_attribute;
  const auto at = [&](const std::string& key) { return csv_batch_column_index(copy, key); };
  const auto case_at = at(keys->case_key), activity_at = at(keys->activity_key), resource_at = at(keys->resource_key),
             complete_at = at(keys->timestamp_key);
  const auto start_at = start_key.empty() ? complete_at : at(start_key);
  if (!case_at || !activity_at || !resource_at || !complete_at || !start_at) return std::nullopt;
  // A case key naming the activity or resource column reads that column
  // (its group key, aggregated per row).
  if (keys->activity_key == keys->resource_key) return std::nullopt;
  for (const auto column : {*complete_at, *start_at})
    if (csv_batch_dtype(copy, column) != FrameKeyDtype::kDatetime) return std::nullopt;
  const auto id_at = options.event_id_attribute.empty() ? at("@@index") : at(options.event_id_attribute);
  const auto instant = [&](std::size_t row, std::size_t column) -> std::optional<double> {
    const auto cell = csv_batch_cell(copy, row, column);
    if (!cell || cell->kind != python::Scalar::Kind::kDate) return std::nullopt;
    return static_cast<double>(csv_batch_date_value(*cell, 1000000000)) * 1e-9;
  };
  std::vector<BatchTypedEvent> events;
  events.reserve(copy.rows.size());
  for (std::size_t row = 0; row < copy.rows.size(); ++row) {
    auto case_value = csv_batch_cell(copy, row, *case_at);
    auto activity = csv_batch_cell(copy, row, *activity_at);
    const auto complete = instant(row, *complete_at);
    const auto start = instant(row, *start_at);
    if (!case_value || !activity || !complete || !start) return std::nullopt;
    BatchTypedEvent event;
    event.case_value = std::move(*case_value);
    event.activity = std::move(*activity);
    if (auto resource = csv_batch_cell(copy, row, *resource_at)) event.resource = std::move(*resource);
    else event.resource_null = true;
    event.complete = *complete;
    event.start = *start;
    if (id_at) {
      auto id = csv_batch_cell(copy, row, *id_at);
      event.event_id = id ? std::move(*id) : python::none();
    }
    event.trace_index = 0;
    event.event_index = row;
    events.push_back(std::move(event));
  }
  auto selected = options;
  selected.variant = BatchDiscoveryVariant::kPolars;
  // Polars hands its dates to Python as datetime.datetime.
  return xes_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected)); });
}

// Whether the keys need the frame's typed objects (round IL): a key of any
// role (the event id too) naming a frame column that is no text column or a
// text column with a gap, or a case: or @@ key (the log variant's trace attributes, the frame's index
// columns).
inline bool csv_batch_frame_keys(const EventTable& table, const BatchDiscoveryOptions& options,
                                 const std::string& selected_resource) {
  const auto keys = csv_batch_keys(table, options, selected_resource);
  if (!keys) return false;
  // The completion and start keys take the frame models for a column that
  // is no gapless date column (round IK, csv_batch_typed_time_column).
  const std::string* timed[] = {&keys->timestamp_key, &options.start_timestamp_attribute};
  const std::string* named[] = {&keys->case_key, &keys->activity_key, &keys->resource_key,
                                &options.event_id_attribute, timed[0], timed[1]};
  // Keys sharing a column with the groupby's activity or resource (pandas
  // leaves those out of each group).
  for (const auto* key : {&keys->case_key, &options.event_id_attribute, timed[1]})
    if (!key->empty() && (*key == keys->activity_key || *key == keys->resource_key)) return true;
  for (const auto* key : named) {
    if (key->empty()) continue;
    if (key->starts_with("@@") || (key->starts_with("case:") && *key != "case:concept:name")) return true;
    if (*key == "case:concept:name" && key != &keys->case_key) return true;
    if (key == timed[0] || key == timed[1]) continue;
    const auto column = csv_batch_column_index(table, *key);
    if (!column) continue;
    const auto dtype = csv_batch_dtype_name(table, *column);
    if (dtype != "str" && dtype != "string") return true;
    // A text column with a gap (NaN beside texts).
    for (std::size_t row = 0; row < table.rows.size(); ++row)
      if (!csv_batch_cell(table, row, *column)) return true;
  }
  return false;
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
