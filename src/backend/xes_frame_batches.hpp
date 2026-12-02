#pragma once

// Batch discovery on an XES upload (round II, observed black-box against
// pm4py 2.7.22 and pandas 3.0.5). pm4py's batch variants read the upload as
// read_xes gives it, not as Minera's merged log:
//
// - the log variant reads read_xes' legacy log object as an event stream:
//   every <trace> on its own, in file order (a case whose traces repeat its
//   name apart from each other is not merged), each event read in the order
//   case, activity, resource, start, completion; a key the event lacks
//   raises KeyError there (a trace without a name lacks
//   case:concept:name). The objects are the legacy ones (an int case id an
//   int, a boolean True/False, a date a datetime.datetime with its wall
//   clock kept, a valueless attribute None, a NaN trace attribute one
//   object per <trace>), the instants datetime's timestamp().
// - the pandas variant reads read_xes' frame in its file order, its columns
//   typed as read_xes types them (frame_key_column). It selects its columns
//   first from a set of its keys (pandas' KeyError lists the missing ones in
//   that set's CPython order, inserted as activity, resource, completion,
//   start, case), drops the rows whose activity or
//   resource is missing and reads each datetime64[us] column as its integer
//   microseconds over 1e9 (NaT the smallest int64 over 1e9). A missing case
//   is NaN (a float of its own row in a float64 column, the one np.nan of a
//   str or object column), a valueless one None. pandas 3's groupby leaves
//   the activity and resource columns out of each group, so a start,
//   completion or case key naming one of them raises KeyError (when a row is
//   left).
//
// - the Polars variant runs pm4py's column checks on the frame's Polars copy
//   (the server does), then reads the copy in file order: an object column
//   holds str() of each cell, a gap is null (a float NaN too); a null
//   resource is a group of its own, a resource column the copy lacks raises
//   Polars' ColumnNotFoundError at the group_by, and each instant is its
//   epoch nanoseconds times 1e-9.
//
// nullopt where
// the model does not apply (another source, an event id, a timestamp
// column that is not dates, a key holding a dict): the older path runs.

#include "batches_typed.hpp"
#include "frame_cells.hpp"
#include "frame_key_column.hpp"
#include "frame_times.hpp"
#include "polars_missing_column.hpp"
#include "python_scalar.hpp"
#include "python_str_set.hpp"
#include "xes_frame_route_stats.hpp"
#include "xes_legacy_cell.hpp"

#include <cmath>
#include <cstdint>
#include <limits>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

namespace minera::detail {

inline std::string xes_batch_key(const std::string& key, const char* alias, const char* standard) {
  return key.empty() || key == alias ? std::string(standard) : key;
}

inline std::string xes_batch_key_error(const std::string& key) {
  return "KeyError: " + frame_python_str_repr(key);
}

// The legacy event stream's value of `key` for one row: a case: key reads
// the trace's attribute (the row's own when Minera merged traces of one
// name), any other key the event's.
inline LegacyDeclareCell xes_batch_legacy_cell(const FrameRow& row, const std::string& key) {
  using State = LegacyDeclareCell::State;
  if (key.starts_with("case:")) {
    const auto bare = key.substr(5);
    LegacyDeclareCell absent;
    absent.state = State::kAbsent;
    if (bare == "concept:name") {
      const auto& trace = row.trace;
      for (const auto& attribute : row.event.case_row_attributes)
        if (attribute.key == bare) return legacy_declare_attribute(attribute);
      if (trace.case_id_attribute) return legacy_declare_attribute(*trace.case_id_attribute);
      if (trace.case_id_state == FirstClassAttributeState::kMissing && trace.case_id.empty()) return absent;
      LegacyDeclareCell out;
      out.value = python::text(trace.case_id);
      out.type = "str";
      return out;
    }
    if (!row.event.case_row_attributes.empty()) {
      for (const auto& attribute : row.event.case_row_attributes)
        if (attribute.key == bare) return legacy_declare_attribute(attribute);
      return absent;
    }
    for (const auto& attribute : row.trace.attributes)
      if (attribute.key == bare) return legacy_declare_attribute(attribute);
    return absent;
  }
  return legacy_declare_cell(row.event, key);
}

inline std::pair<std::size_t, std::size_t> xes_batch_indices(const EventLog& log, const FrameRow& row) {
  const auto trace = static_cast<std::size_t>(&row.trace - log.traces.data());
  const auto event = static_cast<std::size_t>(&row.event - row.trace.events.data());
  return {trace, event};
}

// The detector's Python TypeErrors as pm4py raises them: TypeError, an XES
// date a datetime.datetime.
template <typename Run>
BatchDiscovery xes_batch_type_errors(Run&& run) {
  try {
    return run();
  } catch (const std::invalid_argument& error) {
    const std::string message = error.what();
    constexpr std::string_view prefix = "batches: ";
    if (message.starts_with(prefix) && message.find("not supported between instances") != std::string::npos)
      xes_frame_route_type_error(message.substr(prefix.size()));
    throw;
  }
}

// datetime.timestamp() of a legacy date: its total microseconds over 1e6.
inline std::optional<double> xes_batch_legacy_instant(const python::Scalar& value) {
  if (value.kind != python::Scalar::Kind::kDate) return std::nullopt;
  const auto micros = value.date.seconds * 1000000 + static_cast<std::int64_t>(value.date.nanoseconds / 1000);
  return static_cast<double>(micros) / 1e6;
}

// The log variant on read_xes' legacy objects. `row_traces`: the <trace> of
// each frame row (xes_record_traces' count), else the merged trace stands in.
inline std::optional<BatchDiscovery> xes_log_batches(const EventLog& log, const BatchDiscoveryOptions& options,
                                                     const std::vector<std::size_t>* row_traces = nullptr) {
  if (!xes_upload_frame(log) || !options.event_id_attribute.empty()) return std::nullopt;
  const auto case_key = xes_batch_key(options.case_id_attribute, "case_id", "case:concept:name");
  const auto activity_key = xes_batch_key(options.activity_attribute, "activity", "concept:name");
  const auto resource_key = xes_batch_key(options.resource_attribute, "resource", "org:resource");
  const auto timestamp_key = xes_batch_key(options.timestamp_attribute, "timestamp", "time:timestamp");
  const auto& start_key = options.start_timestamp_attribute;
  using State = LegacyDeclareCell::State;
  const auto rows = frame_rows(log);
  if (row_traces && row_traces->size() != rows.size()) row_traces = nullptr;
  std::vector<BatchTypedEvent> events;
  events.reserve(rows.size());
  for (std::size_t at = 0; at < rows.size(); ++at) {
    const auto& row = rows[at];
    const auto read = [&](const std::string& key) -> std::optional<python::Scalar> {
      const auto cell = xes_batch_legacy_cell(row, key);
      if (cell.state == State::kAbsent) throw std::invalid_argument(xes_batch_key_error(key));
      if (cell.state != State::kValue) return std::nullopt;
      return cell.value;
    };
    BatchTypedEvent event;
    const auto case_value = read(case_key);
    const auto activity = read(activity_key);
    const auto resource = read(resource_key);
    const auto start = start_key.empty() ? std::optional<python::Scalar>() : read(start_key);
    const auto complete = read(timestamp_key);
    if (!case_value || !activity || !resource || !complete || (!start_key.empty() && !start)) return std::nullopt;
    const auto complete_at = xes_batch_legacy_instant(*complete);
    const auto start_at = start_key.empty() ? complete_at : xes_batch_legacy_instant(*start);
    if (!complete_at || !start_at) return std::nullopt;
    event.case_value = *case_value;
    event.activity = *activity;
    event.resource = *resource;
    event.complete = *complete_at;
    event.start = *start_at;
    std::tie(event.trace_index, event.event_index) = xes_batch_indices(log, row);
    const auto trace_nan = [&](const std::string& key, const python::Scalar& value) -> std::optional<std::size_t> {
      if (!key.starts_with("case:") || value.kind != python::Scalar::Kind::kFloat || !std::isnan(value.real))
        return std::nullopt;
      return row_traces ? (*row_traces)[at] : event.trace_index;
    };
    event.activity_nan_trace = trace_nan(activity_key, event.activity);
    event.resource_nan_trace = trace_nan(resource_key, event.resource);
    events.push_back(std::move(event));
  }
  auto selected = options;
  selected.variant = BatchDiscoveryVariant::kLog;
  return xes_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected)); });
}

// The pandas variant on read_xes' frame.
inline std::optional<BatchDiscovery> xes_pandas_batches(const EventLog& log, const BatchDiscoveryOptions& options) {
  if (!xes_upload_frame(log) || !options.event_id_attribute.empty()) return std::nullopt;
  const frame_times::Frame frame(log);
  const auto case_key = xes_batch_key(options.case_id_attribute, "case_id", "case:concept:name");
  const auto activity_key = xes_batch_key(options.activity_attribute, "activity", "concept:name");
  const auto resource_key = xes_batch_key(options.resource_attribute, "resource", "org:resource");
  const auto timestamp_key = xes_batch_key(options.timestamp_attribute, "timestamp", "time:timestamp");
  const auto& start_key = options.start_timestamp_attribute;
  // pandas' column selection: list(set(...)) of the keys inserted as
  // activity, resource, completion, start, case (CPython's set order under
  // PYTHONHASHSEED=0).
  std::vector<std::string> inserted{activity_key, resource_key, timestamp_key};
  if (!start_key.empty()) inserted.push_back(start_key);
  inserted.push_back(case_key);
  const auto selection = python_str_set_order(inserted);
  std::vector<std::string> missing;
  for (const auto& key : selection)
    if (!frame.has(key)) missing.push_back(key);
  const auto quoted = [](const std::vector<std::string>& names) {
    std::string out;
    for (std::size_t i = 0; i < names.size(); ++i) out += (i ? ", " : "") + frame_python_str_repr(names[i]);
    return out;
  };
  if (!missing.empty() && missing.size() == selection.size())
    throw std::invalid_argument("KeyError: \"None of [Index([" + quoted(selection) +
                                "], dtype='str')] are in the [columns]\"");
  if (!missing.empty()) throw std::invalid_argument("KeyError: \"[" + quoted(missing) + "] not in index\"");
  for (const auto& key : {timestamp_key, start_key})
    if (!key.empty() && frame.dtype(key) != DataFrameColumnType::kDate) return std::nullopt;
  const auto cases = xes_frame_route_column(frame, case_key);
  const auto activities = xes_frame_route_column(frame, activity_key);
  const auto resources = xes_frame_route_column(frame, resource_key);
  const auto rows = frame_rows(log);
  if (cases.cells.size() != rows.size() || activities.cells.size() != rows.size() ||
      resources.cells.size() != rows.size())
    return std::nullopt;
  constexpr double kNaT = static_cast<double>(std::numeric_limits<std::int64_t>::min()) / 1e9;
  const auto instant = [&](const FrameRow& row, const std::string& key) {
    const auto date = frame.date(row.trace, row.event, key);
    if (!date) return kNaT;
    return static_cast<double>(date->seconds * 1000000 + static_cast<std::int64_t>(date->nanoseconds / 1000)) / 1e9;
  };
  const auto gap = [](const XesFrameRouteColumn& column, std::size_t at) {
    return python::is_missing(column.cells[at]) && !column.none_object[at];
  };
  std::vector<BatchTypedEvent> events;
  events.reserve(rows.size());
  for (std::size_t at = 0; at < rows.size(); ++at) {
    // dropna over the activity and resource (None too).
    if (python::is_missing(activities.cells[at]) || python::is_missing(resources.cells[at])) continue;
    const auto& row = rows[at];
    BatchTypedEvent event;
    if (gap(cases, at)) {
      event.case_nan = true;
      event.case_shared_nan = cases.dtype != FrameKeyDtype::kFloat64;
    } else {
      event.case_value = cases.cells[at];
    }
    event.activity = activities.cells[at];
    event.resource = resources.cells[at];
    event.complete = instant(row, timestamp_key);
    event.start = start_key.empty() ? event.complete : instant(row, start_key);
    std::tie(event.trace_index, event.event_index) = xes_batch_indices(log, row);
    events.push_back(std::move(event));
  }
  // pandas 3's groupby over (activity, resource) leaves those columns out of
  // each group, which then reads the start, completion and case columns.
  std::string grouped_error;
  for (const auto* key : {&start_key, &timestamp_key, &case_key})
    if (grouped_error.empty() && !key->empty() && (*key == activity_key || *key == resource_key))
      grouped_error = xes_batch_key_error(*key);
  auto selected = options;
  selected.variant = BatchDiscoveryVariant::kPandas;
  return xes_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected), grouped_error); });
}

// The Polars variant on the frame's Polars copy (`columns`: its columns in
// read_xes' order), after the server's column checks.
inline std::optional<BatchDiscovery> xes_polars_batches(const EventLog& log, const BatchDiscoveryOptions& options,
                                                        const std::vector<std::string>& columns) {
  if (!xes_upload_frame(log) || !options.event_id_attribute.empty()) return std::nullopt;
  const frame_times::Frame frame(log);
  const auto case_key = xes_batch_key(options.case_id_attribute, "case_id", "case:concept:name");
  const auto activity_key = xes_batch_key(options.activity_attribute, "activity", "concept:name");
  const auto resource_key = xes_batch_key(options.resource_attribute, "resource", "org:resource");
  const auto timestamp_key = xes_batch_key(options.timestamp_attribute, "timestamp", "time:timestamp");
  const auto& start_key = options.start_timestamp_attribute;
  for (const auto& key : {case_key, activity_key, timestamp_key, start_key})
    if (!key.empty() && !frame.has(key)) return std::nullopt;  // the checks raised
  if (!frame.has(resource_key)) {
    if (columns.empty()) return std::nullopt;
    throw std::invalid_argument(polars_df_missing_column_error(resource_key, columns, {"select", "with_columns"}) +
                                "\t[3] row_index\n\t[4] 'group_by'\n");
  }
  for (const auto& key : {timestamp_key, start_key})
    if (!key.empty() && frame.dtype(key) != DataFrameColumnType::kDate) return std::nullopt;
  const auto cases = xes_frame_route_column(frame, case_key);
  const auto activities = xes_frame_route_column(frame, activity_key);
  const auto resources = xes_frame_route_column(frame, resource_key);
  const auto rows = frame_rows(log);
  if (cases.cells.size() != rows.size() || activities.cells.size() != rows.size() ||
      resources.cells.size() != rows.size())
    return std::nullopt;
  // The copy's cell: null for a gap, str() in a text or object column.
  const auto copy = [](const XesFrameRouteColumn& column, std::size_t at) -> std::optional<python::Scalar> {
    const auto& cell = column.cells[at];
    if (python::is_missing(cell)) return std::nullopt;
    if (column.dtype == FrameKeyDtype::kObject || column.dtype == FrameKeyDtype::kStr) return python::text(python::str(cell));
    return cell;
  };
  const auto instant = [&](const FrameRow& row, const std::string& key) -> std::optional<double> {
    const auto date = frame.date(row.trace, row.event, key);
    if (!date) return std::nullopt;
    const auto nanos = date->seconds * 1000000000 + static_cast<std::int64_t>(date->nanoseconds / 1000) * 1000;
    return static_cast<double>(nanos) * 1e-9;
  };
  std::vector<BatchTypedEvent> events;
  events.reserve(rows.size());
  for (std::size_t at = 0; at < rows.size(); ++at) {
    const auto& row = rows[at];
    const auto case_value = copy(cases, at);
    const auto activity = copy(activities, at);
    const auto complete = instant(row, timestamp_key);
    const auto start = start_key.empty() ? complete : instant(row, start_key);
    // The checks refuse a null case, activity or instant.
    if (!case_value || !activity || !complete || !start) return std::nullopt;
    BatchTypedEvent event;
    event.case_value = *case_value;
    event.activity = *activity;
    if (const auto resource = copy(resources, at)) event.resource = *resource;
    else event.resource_null = true;
    event.complete = *complete;
    event.start = *start;
    std::tie(event.trace_index, event.event_index) = xes_batch_indices(log, row);
    events.push_back(std::move(event));
  }
  auto selected = options;
  selected.variant = BatchDiscoveryVariant::kPolars;
  return xes_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected)); });
}

}  // namespace minera::detail
