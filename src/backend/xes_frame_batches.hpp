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
// Round IJ (observed black-box): the pandas selection set is inserted as
// activity, resource, start, completion, case and then the event id when the
// frame has that column; the completion column and then the start column
// (one column read once) become seconds before the dropna: a date column its
// microseconds over 1e9, an int64 (a uint64 one wrapped) or float64 column
// numpy's astype(int64) (truncated; NaN, inf and out of range the smallest
// int64) over 1e9, a bool column 0 or 1e-09, an object or str column int()
// of each cell over 1e9 when every cell converts, else `column / 10**9`: an
// object column cell by cell (an int exactly rounded, a NaN gap NaN, a
// valueless None, a text or a date raising TypeError), a str column the
// TypeError. The log variant raises AttributeError for a start or
// completion that is no date, the start first, event by event; its start
// without a start key is time:timestamp. An event id
// column the frame lacks is ignored by both frame variants; otherwise each
// event tuple carries the row's id: pandas reads the converted column when
// the id is the start or completion key and raises KeyError when it is the
// activity or resource (the groupby left it out), Polars reads its copy.
//
// nullopt where the model does not apply (another source, a key holding a
// dict, the log variant given an event id): the older path runs.

#include "minera/activity_alias.hpp"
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
#include <cstdlib>
#include <limits>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace minera::detail {

inline std::string xes_batch_key(const std::string& key, const char* alias, const char* standard) {
  return key.empty() || (key == alias && (std::string_view(alias) != "activity" || activity_alias_key(key))) ? std::string(standard) : key;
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

// numpy's astype(int64) of a float64 cell on x86: truncated toward zero;
// NaN, an infinity or a value outside int64 the smallest int64.
inline std::int64_t xes_batch_float_int64(double value) {
  constexpr double kLimit = 9223372036854775808.0;
  if (std::isnan(value) || value >= kLimit || value < -kLimit) return std::numeric_limits<std::int64_t>::min();
  return static_cast<std::int64_t>(value);
}

// An int64 or uint64 column's cell as astype(int64) holds it (a uint64 past
// int64 wraps).
inline std::int64_t xes_batch_int_int64(const python::Scalar& cell) {
  const auto magnitude = std::strtoull(cell.digits.c_str(), nullptr, 10);
  if (cell.negative) return static_cast<std::int64_t>(0ULL - magnitude);
  return static_cast<std::int64_t>(magnitude);
}

// Python's int / 10**9: the exact quotient rounded once (its decimal digits
// with the point moved nine places, read by strtod).
inline double xes_batch_int_seconds(const python::Scalar& cell) {
  std::string digits = cell.digits;
  if (digits.size() <= 9) digits.insert(0, 10 - digits.size(), '0');
  digits.insert(digits.size() - 9, ".");
  const auto value = std::strtod(digits.c_str(), nullptr);
  return cell.negative ? -value : value;
}

// Python's int() of a cell as numpy's astype(int64) of an object or str
// column calls it, when the result fits int64; nullopt where it raises (a
// float truncated unless NaN, infinite or out of range; a bool 0 or 1; a text
// an optionally signed decimal literal with single underscores between
// digits and surrounding whitespace; anything else raises).
inline std::optional<std::int64_t> xes_batch_python_int64(const python::Scalar& cell) {
  using Kind = python::Scalar::Kind;
  const auto fits = [](bool negative, const std::string& digits) -> std::optional<std::int64_t> {
    std::string_view limit = negative ? "9223372036854775808" : "9223372036854775807";
    std::size_t first = 0;
    while (first + 1 < digits.size() && digits[first] == '0') ++first;
    const std::string_view magnitude(digits.data() + first, digits.size() - first);
    if (magnitude.size() > limit.size() || (magnitude.size() == limit.size() && magnitude > limit)) return std::nullopt;
    const auto value = std::strtoull(std::string(magnitude).c_str(), nullptr, 10);
    return negative ? static_cast<std::int64_t>(0ULL - value) : static_cast<std::int64_t>(value);
  };
  switch (cell.kind) {
    case Kind::kInt: return fits(cell.negative, cell.digits);
    case Kind::kBool: return cell.boolean ? 1 : 0;
    case Kind::kFloat: {
      constexpr double kLimit = 9223372036854775808.0;
      if (!std::isfinite(cell.real) || cell.real >= kLimit || cell.real < -kLimit) return std::nullopt;
      return static_cast<std::int64_t>(cell.real);
    }
    case Kind::kText: {
      const auto& text = cell.text;
      const auto space = [](unsigned char c) { return c == ' ' || (c >= 0x09 && c <= 0x0d) || (c >= 0x1c && c <= 0x1f); };
      std::size_t from = 0, to = text.size();
      while (from < to && space(static_cast<unsigned char>(text[from]))) ++from;
      while (to > from && space(static_cast<unsigned char>(text[to - 1]))) --to;
      bool negative = false;
      if (from < to && (text[from] == '+' || text[from] == '-')) negative = text[from++] == '-';
      std::string digits;
      bool underscore = false;
      for (std::size_t at = from; at < to; ++at) {
        const char c = text[at];
        if (c >= '0' && c <= '9') { digits += c; underscore = false; continue; }
        if (c == '_' && !digits.empty() && !underscore) { underscore = true; continue; }
        return std::nullopt;
      }
      if (digits.empty() || underscore) return std::nullopt;
      return fits(negative, digits);
    }
    default: return std::nullopt;
  }
}

[[noreturn]] inline void xes_batch_division_error(const std::string& type) {
  throw std::invalid_argument("TypeError: unsupported operand type(s) for /: '" + type + "' and 'int'");
}

// read_xes keeps a column whose every cell is a NaN float (no valueless
// key) float64, where the typing from values alone (gaps only) says object.
inline void xes_batch_nan_column(XesFrameRouteColumn& column) {
  if (column.dtype != FrameKeyDtype::kObject || column.cells.empty()) return;
  for (std::size_t at = 0; at < column.cells.size(); ++at)
    if (!python::is_missing(column.cells[at]) || column.none_object[at]) return;
  column.dtype = FrameKeyDtype::kFloat64;
}

// The pandas variant's seconds of a column that is no datetime64 column, per
// frame row (see above).
// `column`: the frame's column (a CSV frame's too, round IK).
inline std::vector<double> batch_pandas_numeric_seconds(const XesFrameRouteColumn& column) {
  using Kind = python::Scalar::Kind;
  std::vector<double> out;
  out.reserve(column.cells.size());
  // An object or str column: int() of every cell first; one that raises
  // sends the whole column to `column / 10**9` (round IJ, observed).
  if (column.dtype == FrameKeyDtype::kStr || column.dtype == FrameKeyDtype::kObject) {
    bool all = true;
    for (const auto& cell : column.cells) {
      const auto value = python::is_missing(cell) ? std::nullopt : xes_batch_python_int64(cell);
      if (!value) { all = false; break; }
      out.push_back(static_cast<double>(*value) / 1e9);
    }
    if (all) return out;
    out.clear();
  }
  if (column.dtype == FrameKeyDtype::kStr) xes_batch_division_error("str");
  for (std::size_t at = 0; at < column.cells.size(); ++at) {
    const auto& cell = column.cells[at];
    const bool gap = python::is_missing(cell);
    switch (column.dtype) {
      case FrameKeyDtype::kInt64:
        out.push_back(gap ? std::numeric_limits<double>::quiet_NaN()
                          : static_cast<double>(xes_batch_int_int64(cell)) / 1e9);
        break;
      case FrameKeyDtype::kFloat64: {
        const double value = gap ? std::numeric_limits<double>::quiet_NaN()
                             : cell.kind == Kind::kInt ? (cell.negative ? -1.0 : 1.0) * std::strtod(cell.digits.c_str(), nullptr) : cell.real;
        out.push_back(static_cast<double>(xes_batch_float_int64(value)) / 1e9);
        break;
      }
      case FrameKeyDtype::kBool:
        out.push_back(!gap && cell.boolean ? 1e-09 : 0.0);
        break;
      case FrameKeyDtype::kDatetime:
        if (gap) out.push_back(static_cast<double>(std::numeric_limits<std::int64_t>::min()) / 1e9);
        else out.push_back(static_cast<double>(cell.date.seconds * 1000000 +
                                               static_cast<std::int64_t>(cell.date.nanoseconds / 1000)) / 1e9);
        break;
      default:
        if (gap) {
          if (column.none_object[at]) xes_batch_division_error("NoneType");
          out.push_back(std::numeric_limits<double>::quiet_NaN());
        } else if (cell.kind == Kind::kInt) out.push_back(xes_batch_int_seconds(cell));
        else if (cell.kind == Kind::kFloat) out.push_back(cell.real / 1e9);
        else if (cell.kind == Kind::kBool) out.push_back(cell.boolean ? 1e-09 : 0.0);
        else if (cell.kind == Kind::kDate) xes_batch_division_error("datetime.datetime");
        else if (cell.kind == Kind::kText) xes_batch_division_error("str");
        else xes_batch_division_error(python::type_name(cell));
    }
  }
  return out;
}

inline std::vector<double> xes_batch_pandas_numeric_seconds(const frame_times::Frame& frame, const std::string& key) {
  auto column = xes_frame_route_column(frame, key);
  xes_batch_nan_column(column);
  return batch_pandas_numeric_seconds(column);
}

// A frame variant's event id cells, per frame row; nullopt when the frame
// lacks the column (the variants then read no id). `polars`: the copy's
// cells (str() of a text or object cell, a gap null).
struct XesBatchIds {
  std::vector<python::Scalar> cells;
  std::vector<std::string> texts;
  std::vector<bool> shared_nan;
};

inline std::optional<XesBatchIds> xes_batch_ids(const frame_times::Frame& frame, const std::string& key, bool polars) {
  if (key.empty() || !frame.has(key)) return std::nullopt;
  auto column = xes_frame_route_column(frame, key);
  xes_batch_nan_column(column);
  XesBatchIds ids;
  const auto n = column.cells.size();
  ids.texts.assign(n, {});
  ids.shared_nan.assign(n, false);
  ids.cells.reserve(n);
  for (std::size_t at = 0; at < n; ++at) {
    const auto& cell = column.cells[at];
    if (python::is_missing(cell)) {
      if (polars || column.none_object[at]) {
        ids.cells.push_back(python::none());
      } else if (column.dtype == FrameKeyDtype::kDatetime) {
        ids.cells.push_back(python::none());  // NaT: one object
        ids.texts[at] = "NaT";
      } else {
        ids.cells.push_back(python::real(std::numeric_limits<double>::quiet_NaN()));
        ids.shared_nan[at] = column.dtype == FrameKeyDtype::kStr || column.dtype == FrameKeyDtype::kObject;
      }
      continue;
    }
    if (polars && (column.dtype == FrameKeyDtype::kObject || column.dtype == FrameKeyDtype::kStr))
      ids.cells.push_back(python::text(python::str(cell)));
    else
      ids.cells.push_back(cell);
  }
  return ids;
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
  // Without a start key the log variant's start is time:timestamp, whatever
  // the completion key (round IJ, observed black-box; the frame variants
  // take the completion column).
  const std::string start_key =
      options.start_timestamp_attribute.empty() ? std::string("time:timestamp") : options.start_timestamp_attribute;
  using State = LegacyDeclareCell::State;
  const auto rows = frame_rows(log);
  if (row_traces && row_traces->size() != rows.size()) row_traces = nullptr;
  std::vector<BatchTypedEvent> events;
  events.reserve(rows.size());
  for (std::size_t at = 0; at < rows.size(); ++at) {
    const auto& row = rows[at];
    const auto read = [&](const std::string& key) -> std::optional<LegacyDeclareCell> {
      auto cell = xes_batch_legacy_cell(row, key);
      if (cell.state == State::kAbsent) throw std::invalid_argument(xes_batch_key_error(key));
      if (cell.state != State::kValue) return std::nullopt;
      return cell;
    };
    BatchTypedEvent event;
    const auto case_value = read(case_key);
    const auto activity = read(activity_key);
    const auto resource = read(resource_key);
    if (!case_value || !activity || !resource) return std::nullopt;
    // datetime's timestamp() of the start, read and converted before the
    // completion is read (round IJ): anything else has no such attribute.
    const auto instant = [](const LegacyDeclareCell& cell) {
      if (const auto at = xes_batch_legacy_instant(cell.value)) return *at;
      throw std::invalid_argument("AttributeError: '" + cell.type + "' object has no attribute 'timestamp'");
    };
    const auto start = read(start_key);
    if (!start) return std::nullopt;
    const auto start_at = instant(*start);
    const auto complete = read(timestamp_key);
    if (!complete) return std::nullopt;
    const auto complete_at = instant(*complete);
    event.case_value = case_value->value;
    event.activity = activity->value;
    event.resource = resource->value;
    event.complete = complete_at;
    event.start = start_at;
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
  if (!xes_upload_frame(log)) return std::nullopt;
  const frame_times::Frame frame(log);
  const auto case_key = xes_batch_key(options.case_id_attribute, "case_id", "case:concept:name");
  const auto activity_key = xes_batch_key(options.activity_attribute, "activity", "concept:name");
  const auto resource_key = xes_batch_key(options.resource_attribute, "resource", "org:resource");
  const auto timestamp_key = xes_batch_key(options.timestamp_attribute, "timestamp", "time:timestamp");
  const auto& start_key = options.start_timestamp_attribute;
  const auto& id_key = options.event_id_attribute;
  // pandas' column selection: list(set(...)) of the keys inserted as
  // activity, resource, start, completion, case and the event id when the
  // frame has it (CPython's set order under PYTHONHASHSEED=0; round IJ).
  std::vector<std::string> inserted{activity_key, resource_key};
  if (!start_key.empty()) inserted.push_back(start_key);
  inserted.push_back(timestamp_key);
  inserted.push_back(case_key);
  if (!id_key.empty() && frame.has(id_key)) inserted.push_back(id_key);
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
  const auto cases = xes_frame_route_column(frame, case_key);
  const auto activities = xes_frame_route_column(frame, activity_key);
  const auto resources = xes_frame_route_column(frame, resource_key);
  const auto rows = frame_rows(log);
  if (cases.cells.size() != rows.size() || activities.cells.size() != rows.size() ||
      resources.cells.size() != rows.size())
    return std::nullopt;
  constexpr double kNaT = static_cast<double>(std::numeric_limits<std::int64_t>::min()) / 1e9;
  // The completion column, then the start column, as seconds per row over
  // every row (before the dropna).
  const auto seconds = [&](const std::string& key) {
    if (frame.dtype(key) != DataFrameColumnType::kDate) return xes_batch_pandas_numeric_seconds(frame, key);
    std::vector<double> out;
    out.reserve(rows.size());
    for (const auto& row : rows) {
      const auto date = frame.date(row.trace, row.event, key);
      out.push_back(!date ? kNaT
                          : static_cast<double>(date->seconds * 1000000 +
                                                static_cast<std::int64_t>(date->nanoseconds / 1000)) / 1e9);
    }
    return out;
  };
  const auto completions = seconds(timestamp_key);
  const auto starts = start_key.empty() || start_key == timestamp_key ? completions : seconds(start_key);
  if (completions.size() != rows.size() || starts.size() != rows.size()) return std::nullopt;
  // The event id: the converted column when it names the completion or the
  // start column.
  auto ids = id_key == timestamp_key || (!start_key.empty() && id_key == start_key)
                 ? std::optional<XesBatchIds>()
                 : xes_batch_ids(frame, id_key, false);
  const bool converted_ids = !id_key.empty() && frame.has(id_key) && !ids;
  if (ids && ids->cells.size() != rows.size()) return std::nullopt;
  const auto gap = [](const XesFrameRouteColumn& column, std::size_t at) {
    return python::is_missing(column.cells[at]) && !column.none_object[at];
  };
  std::vector<BatchTypedEvent> events;
  events.reserve(rows.size());
  for (std::size_t at = 0; at < rows.size(); ++at) {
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
    const auto& row = rows[at];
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
      event.event_id = ids->cells[at];
      event.event_id_text = ids->texts[at];
      event.event_id_shared_nan = ids->shared_nan[at];
    }
    std::tie(event.trace_index, event.event_index) = xes_batch_indices(log, row);
    events.push_back(std::move(event));
  }
  // pandas 3's groupby over (activity, resource) leaves those columns out of
  // each group, which then reads the start, completion, case and event id
  // columns.
  std::string grouped_error;
  const std::string present_id = !id_key.empty() && frame.has(id_key) ? id_key : std::string();
  for (const auto* key : {&start_key, &timestamp_key, &case_key, &present_id})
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
  if (!xes_upload_frame(log)) return std::nullopt;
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
  const auto ids = xes_batch_ids(frame, options.event_id_attribute, true);
  if (ids && ids->cells.size() != rows.size()) return std::nullopt;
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
    if (ids) event.event_id = ids->cells[at];
    std::tie(event.trace_index, event.event_index) = xes_batch_indices(log, row);
    events.push_back(std::move(event));
  }
  auto selected = options;
  selected.variant = BatchDiscoveryVariant::kPolars;
  return xes_batch_type_errors([&] { return discover_batches_typed(std::move(events), std::move(selected)); });
}

}  // namespace minera::detail
