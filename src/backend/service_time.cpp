#include "minera/activity_alias.hpp"
#include "minera/service_time.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <numeric>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <tuple>

#include "business_hours.hpp"
#include "frame_cells.hpp"
#include "frame_times.hpp"
#include "xes_frame_route_stats.hpp"
#include "xes_stream_cases.hpp"
#include "xes_stream_statistics.hpp"
#include "performance_arithmetic.hpp"
#include "minera/timestamp.hpp"

#include <limits>
#include <map>

namespace minera {
namespace {

constexpr double kDaySeconds = 86400.0;
constexpr double kWeekSeconds = 7.0 * kDaySeconds;

bool builtin_activity_key(std::string_view key) {
  return key.empty() || activity_alias_key(key) || key == "concept:name";
}

bool builtin_timestamp_key(std::string_view key) {
  return key.empty() || key == "timestamp" || key == "time:timestamp";
}

std::string required_activity(const Event& event, std::string_view key) {
  if (builtin_activity_key(key)) return event.activity;
  if (key == "resource") return event.resource;
  if (const auto* value = event.attribute(key)) return *value;
  throw std::invalid_argument("service time: event is missing activity attribute '" +
                              std::string(key) + "'");
}

double required_timestamp(const Event& event, std::string_view key,
                          std::string_view label) {
  std::string value;
  if (builtin_timestamp_key(key)) {
    value = event.timestamp;
  } else if (const auto* attribute = event.attribute(key)) {
    value = *attribute;
  } else {
    throw std::invalid_argument("service time: event is missing " +
                                std::string(label) + " attribute '" +
                                std::string(key) + "'");
  }
  // Round FN: Timestamp.timestamp(), round(ns / 1e9, 6), so nanosecond
  // texts give pm4py's EventLog seconds, not the nearest double of the instant.
  const auto exact = parse_timestamp_exact(value);
  const auto parsed = exact ? std::optional<double>{frame_times::epoch_seconds(*exact)} : std::nullopt;
  if (!parsed || !std::isfinite(*parsed))
    throw std::invalid_argument("service time: invalid " + std::string(label) +
                                " timestamp");
  return *parsed;
}

std::vector<BusinessHourSlot> normalized_slots(
    const ServiceTimeOptions& options) {
  auto slots = options.business_hour_slots;
  if (slots.empty()) {
    for (int day = 0; day < 5; ++day) {
      const double start = day * kDaySeconds + 7.0 * 3600.0;
      slots.push_back({start, start + 10.0 * 3600.0});
    }
  }
  for (const auto& slot : slots) {
    if (!std::isfinite(slot.start_seconds) ||
        !std::isfinite(slot.end_seconds) || slot.start_seconds < 0.0 ||
        slot.start_seconds >= slot.end_seconds ||
        slot.end_seconds > kWeekSeconds) {
      throw std::invalid_argument(
          "service time: business-hour slots must satisfy 0 <= start < end <= 604800");
    }
  }
  std::sort(slots.begin(), slots.end(), [](const auto& left, const auto& right) {
    return std::tie(left.start_seconds, left.end_seconds) <
           std::tie(right.start_seconds, right.end_seconds);
  });
  std::vector<BusinessHourSlot> merged;
  for (const auto& slot : slots) {
    if (!merged.empty() && merged.back().end_seconds >= slot.start_seconds - 1.0)
      merged.back().end_seconds =
          std::max(merged.back().end_seconds, slot.end_seconds);
    else
      merged.push_back(slot);
  }
  return merged;
}

std::optional<double> local_wall_timestamp(std::string_view text) {
  // Round FL: the wall clock in whole microseconds, floored, as pm4py's
  // BusinessHours reads a Timestamp with nanoseconds (a CSV or XES time
  // with more than six fraction digits; rounding the epoch double moved
  // .1234567 up to .123457).
  const auto micros = detail::local_wall_timestamp_microseconds(text);
  if (!micros) return std::nullopt;
  return detail::epoch_seconds_from_microseconds(*micros);
}

// pm4py's BusinessHours on microsecond wall clocks
// (detail::business_elapsed_seconds_microseconds); an epoch double holds its
// microsecond exactly enough for rounding to recover it (review AY1).
double business_elapsed(double start, double end,
                        const std::vector<BusinessHourSlot>& slots) {
  return detail::business_elapsed_seconds_microseconds(std::llround(start * 1e6),
                                                       std::llround(end * 1e6), slots);
}

bool scalar_aggregation(DfgPerformanceAggregation aggregation) {
  return aggregation == DfgPerformanceAggregation::kMean ||
         aggregation == DfgPerformanceAggregation::kMedian ||
         aggregation == DfgPerformanceAggregation::kMinimum ||
         aggregation == DfgPerformanceAggregation::kMaximum ||
         aggregation == DfgPerformanceAggregation::kSum;
}

// pandas' groupby sum and mean: a Kahan-compensated sum in row order.
double kahan_sum(const std::vector<double>& values) {
  double sum = 0.0, compensation = 0.0;
  for (const double value : values) {
    const double y = value - compensation;
    const double t = sum + y;
    compensation = t - sum - y;
    sum = t;
  }
  return sum;
}

double aggregate(std::vector<double> values,
                 DfgPerformanceAggregation aggregation, bool frame = false) {
  if (frame) {
    // pandas skips NaN durations; a group of NaN only sums to 0 and has no
    // other aggregate.
    std::erase_if(values, [](double value) { return std::isnan(value); });
    if (values.empty())
      return aggregation == DfgPerformanceAggregation::kSum ? 0.0 : std::numeric_limits<double>::quiet_NaN();
  }
  if (values.empty()) return 0.0;
  // The DataFrame path aggregates with pandas' groupby (observed black-box).
  if (frame && aggregation == DfgPerformanceAggregation::kSum) return kahan_sum(values);
  if (frame && aggregation == DfgPerformanceAggregation::kMean)
    return kahan_sum(values) / static_cast<double>(values.size());
  if (aggregation == DfgPerformanceAggregation::kSum)
    return std::accumulate(values.begin(), values.end(), 0.0);
  if (aggregation == DfgPerformanceAggregation::kMinimum)
    return *std::min_element(values.begin(), values.end());
  if (aggregation == DfgPerformanceAggregation::kMaximum)
    return *std::max_element(values.begin(), values.end());
  std::sort(values.begin(), values.end());
  if (aggregation == DfgPerformanceAggregation::kMedian) {
    const auto middle = values.size() / 2;
    return values.size() % 2 == 0
               ? (values[middle - 1] + values[middle]) / 2.0
               : values[middle];
  }
  // The EventLog path's statistics.mean: the exact sum over the count,
  // rounded once (round FN).
  return detail::exact_mean(values);
}

// pm4py's DataFrame service time (service_time.pandas.get.apply) on an
// upload's frame, observed black-box: the timestamp and the start column are
// read (KeyError), each row's duration is the timestamp less the start as
// pandas subtracts the two columns (its TypeError for columns that are no
// dates, the .dt accessor's AttributeError for numbers) or, with business
// hours, row by row (each start's and timestamp's replace(), then the
// business seconds; a NaT cell raises ValueError there), then the rows are
// grouped by the activity column (KeyError; a missing activity drops the
// row; values equal in Python are one key, named by the first one met). A
// NaT cell elsewhere gives the row a NaN duration, which the aggregation
// skips.
std::map<std::string, std::vector<double>> frame_service_durations(
    const EventLog& log, const ServiceTimeOptions& options,
    const std::vector<BusinessHourSlot>& slots) {
  const frame_times::Frame frame(log);
  const auto activity_key = frame_times::activity_column(options.activity_key);
  const auto timestamp_key = frame_times::timestamp_column(options.timestamp_key);
  const auto start_key = frame_times::timestamp_column(options.start_timestamp_key);
  const auto fail = [](const std::string& message) { throw std::invalid_argument(message); };
  for (const auto* key : {&timestamp_key, &start_key})
    if (!frame.has(*key)) fail("KeyError: '" + *key + "'");
  // read_xes types an XES upload's columns from their values (round IH:
  // dates beside valueless gaps are a datetime64 column).
  const bool xes = detail::xes_upload_frame(log);
  const auto column_type = [&](const std::string& key) -> std::optional<DataFrameColumnType> {
    if (!xes || key == "time:timestamp") return frame.dtype(key);
    switch (detail::xes_frame_route_column(frame, key).dtype) {
      case detail::FrameKeyDtype::kDatetime: return DataFrameColumnType::kDate;
      case detail::FrameKeyDtype::kInt64: return DataFrameColumnType::kInt64;
      case detail::FrameKeyDtype::kFloat64: return DataFrameColumnType::kFloat64;
      case detail::FrameKeyDtype::kBool: return DataFrameColumnType::kBool;
      case detail::FrameKeyDtype::kStr: return DataFrameColumnType::kString;
      case detail::FrameKeyDtype::kObject: return DataFrameColumnType::kObject;
    }
    return frame.dtype(key);
  };
  const auto end_type = column_type(timestamp_key);
  const auto start_type = column_type(start_key);
  const auto is = [](std::optional<DataFrameColumnType> type, DataFrameColumnType wanted) { return type == wanted; };
  const auto no_accessor = [&] { fail("AttributeError: Can only use .dt accessor with datetimelike values"); };
  // In the frame's row order (an XES upload's file order; round BG).
  const auto frame_order = frame_rows(frame.log());
  if (slots.empty()) {
    // The column difference (frame_times::column_subtraction), then its .dt.
    std::vector<std::optional<python::Scalar>> ends, starts;
    for (const auto& row : frame_order) {
      ends.push_back(frame.cell(row.trace, row.event, timestamp_key));
      starts.push_back(frame.cell(row.trace, row.event, start_key));
    }
    // An XES object column keeps a valueless key's None (round IH).
    if (xes)
      for (auto* side : {&ends, &starts}) {
        const auto& key = side == &ends ? timestamp_key : start_key;
        if (key == "time:timestamp") continue;
        const auto column = detail::xes_frame_route_column(frame, key);
        for (std::size_t row = 0; row < side->size() && row < column.none_object.size(); ++row)
          if (column.none_object[row]) (*side)[row] = python::none();
      }
    const auto difference = frame_times::column_subtraction(end_type, ends, start_type, starts);
    if (difference.error) fail("TypeError: " + *difference.error);
    if (!difference.timedelta) no_accessor();
  }
  struct Row {
    const Trace* trace;
    const Event* event;
    double duration;
  };
  std::vector<Row> rows;
  for (const auto& frame_row : frame_order) {
    const auto& trace = frame_row.trace;
    const auto& event = frame_row.event;
    if (slots.empty()) {
      const auto start = frame.date(trace, event, start_key);
      const auto finish = frame.date(trace, event, timestamp_key);
      rows.push_back({&trace, &event,
                      start && finish ? frame_times::total_seconds(*start, *finish)
                                      : std::numeric_limits<double>::quiet_NaN()});
      continue;
    }
    std::optional<ParsedExactTimestamp> ends[2];
    int index = 0;
    for (const auto* key : {&start_key, &timestamp_key}) {
      const auto cell = frame.cell(trace, event, *key);
      if (cell && cell->kind == python::Scalar::Kind::kText) fail("TypeError: str.replace() takes no keyword arguments");
      if (cell ? cell->kind != python::Scalar::Kind::kDate : !is(frame.dtype(*key), DataFrameColumnType::kDate))
        fail("AttributeError: '" + frame.cell_type(trace, event, *key) + "' object has no attribute 'replace'");
      ends[index++] = frame.date(trace, event, *key);
    }
    if (!ends[0] || !ends[1]) fail("ValueError: cannot convert float NaN to integer");
    // The UTC wall clock's business seconds, the week offsets taken from
    // the exact microseconds (epoch-second doubles lose sub-microsecond
    // precision, observed on XES uploads).
    const auto micros = [](const ParsedExactTimestamp& date) {
      return date.seconds * 1000000LL + static_cast<std::int64_t>(date.nanoseconds / 1000);
    };
    rows.push_back(
        {&trace, &event, detail::business_elapsed_microseconds(micros(*ends[0]), micros(*ends[1]), slots)});
  }
  if (!frame.has(activity_key)) fail("KeyError: '" + activity_key + "'");
  std::map<std::string, std::vector<double>> durations;
  // An XES upload's activity column as read_xes types it, grouped by
  // pandas' sorted groupby (round IH: ids that round to one float are one
  // key, a column Python cannot order raises).
  if (xes) {
    const auto activities = detail::xes_frame_route_column(frame, activity_key);
    std::vector<std::vector<python::Scalar>> keys;
    for (const auto& cell : activities.cells) keys.push_back({cell});
    for (const auto& group : detail::xes_frame_route_groupby(keys)) {
      auto& target = durations[python::str(group.labels.front())];
      for (const auto row : group.rows) target.push_back(rows[row].duration);
    }
    return durations;
  }
  std::map<std::string, std::string> names;
  for (const auto& row : rows) {
    const auto activity = frame.cell(*row.trace, *row.event, activity_key);
    if (!activity) continue;
    const auto& name = names.emplace(python::identity(*activity), python::str(*activity)).first->second;
    durations[name].push_back(row.duration);
  }
  return durations;
}

}  // namespace

const char* service_time_aggregation_name(
    DfgPerformanceAggregation aggregation) {
  switch (aggregation) {
    case DfgPerformanceAggregation::kMean: return "MEAN";
    case DfgPerformanceAggregation::kMedian: return "MEDIAN";
    case DfgPerformanceAggregation::kMinimum: return "MIN";
    case DfgPerformanceAggregation::kMaximum: return "MAX";
    case DfgPerformanceAggregation::kSum: return "SUM";
    default: break;
  }
  throw std::invalid_argument("service time: unsupported aggregation");
}

ServiceTimeResult discover_service_time(const EventLog& log,
                                        const ServiceTimeOptions& options) {
  // Round FN: both pm4py variants test the measure against "median", "min",
  // "max" and "sum" and take the mean otherwise, so a stdev, raw-values or
  // all request is answered with the mean (and reported as MEAN).
  const auto aggregation =
      scalar_aggregation(options.aggregation) ? options.aggregation : DfgPerformanceAggregation::kMean;
  const auto slots = options.use_business_hours
                         ? normalized_slots(options)
                         : std::vector<BusinessHourSlot>{};
  std::map<std::string, std::vector<double>> durations;
  if (log.dataframe_columns) {
    durations = frame_service_durations(log, options, slots);
  } else {
    for (const auto& trace : log.traces) {
      for (const auto& event : trace.events) {
        const auto activity = required_activity(event, options.activity_key);
        const double start =
            required_timestamp(event, options.start_timestamp_key, "start");
        const double finish =
            required_timestamp(event, options.timestamp_key, "completion");
        double duration = finish - start;
        if (!slots.empty()) {
          const auto start_value = builtin_timestamp_key(options.start_timestamp_key)
                                       ? event.timestamp
                                       : *event.attribute(options.start_timestamp_key);
          const auto finish_value = builtin_timestamp_key(options.timestamp_key)
                                        ? event.timestamp
                                        : *event.attribute(options.timestamp_key);
          const auto clock = [&](std::string_view text) {
            if (!options.dataframe) return local_wall_timestamp(text);
            // Round FL: the UTC clock in whole microseconds, floored, too.
            const auto micros = parse_timestamp_microseconds(text);
            return micros ? std::optional<double>{detail::epoch_seconds_from_microseconds(*micros)}
                          : std::nullopt;
          };
          const auto local_start = clock(start_value);
          const auto local_finish = clock(finish_value);
          if (!local_start || !local_finish)
            throw std::invalid_argument("service time: invalid business-hours timestamp");
          duration = business_elapsed(*local_start, *local_finish, slots);
        }
        durations[activity].push_back(duration);
      }
    }
  }
  ServiceTimeResult result;
  result.aggregation = aggregation;
  for (auto& [activity, values] : durations)
    result.values.emplace(activity, aggregate(std::move(values), aggregation,
                                              log.dataframe_columns != nullptr));
  return result;
}

// pm4py's get_service_time (service_time.log) on an XES upload's EventStream
// (round IM): every event's activity is read first (KeyError), then event by
// event the start and the completion, each read (KeyError) and converted by
// datetime's timestamp() (AttributeError for anything else), the start
// first; durations are grouped by the activity object (named by the first
// one) and aggregated as the EventLog path does. Business hours count the
// legacy datetimes' wall clocks.
std::optional<ServiceTimeResult> discover_service_time_xes_stream(const EventLog& log,
                                                                  const ServiceTimeOptions& options) {
  const auto stream = detail::xes_stream_log(log);
  if (!stream) return std::nullopt;
  const auto activity_key = detail::xes_stream_key(options.activity_key, "activity", "concept:name");
  const auto timestamp_key = detail::xes_stream_key(options.timestamp_key, "timestamp", "time:timestamp");
  const auto start_key = detail::xes_stream_key(options.start_timestamp_key, "timestamp", "time:timestamp");
  const auto aggregation =
      scalar_aggregation(options.aggregation) ? options.aggregation : DfgPerformanceAggregation::kMean;
  const auto slots = options.use_business_hours ? normalized_slots(options) : std::vector<BusinessHourSlot>{};
  using State = LegacyDeclareCell::State;
  const auto read = [&](const FrameRow& row, const std::string& key) -> std::optional<LegacyDeclareCell> {
    auto cell = detail::xes_stream_event_cell(row, key);
    if (cell.state == State::kAbsent) throw std::invalid_argument(detail::xes_batch_key_error(key));
    if (cell.state != State::kValue) return std::nullopt;
    return cell;
  };
  std::vector<std::pair<std::size_t, LegacyDeclareCell>> activities;
  activities.reserve(stream->rows.size());
  for (const auto& rows : stream->cases)
    for (const auto at : rows) {
      auto cell = read(stream->rows[at], activity_key);
      if (!cell) return std::nullopt;
      activities.emplace_back(at, std::move(*cell));
    }
  const auto micros = [](const LegacyDeclareCell& cell) -> std::int64_t {
    if (cell.value.kind != python::Scalar::Kind::kDate)
      throw std::invalid_argument("AttributeError: '" + cell.type + "' object has no attribute 'timestamp'");
    return cell.value.date.seconds * 1000000 + static_cast<std::int64_t>(cell.value.date.nanoseconds / 1000);
  };
  detail::XesStreamDict<std::vector<double>> durations;
  for (const auto& [at, activity] : activities) {
    const auto& row = stream->rows[at];
    const auto start = read(row, start_key);
    if (!start) return std::nullopt;
    const auto start_us = micros(*start);
    const auto complete = read(row, timestamp_key);
    if (!complete) return std::nullopt;
    const auto complete_us = micros(*complete);
    const double duration = slots.empty()
        ? static_cast<double>(complete_us) / 1e6 - static_cast<double>(start_us) / 1e6
        : detail::business_elapsed_seconds_microseconds(start_us, complete_us, slots);
    durations.at(detail::xes_stream_object_key(activity.value, &row.event), activity.value).push_back(duration);
  }
  ServiceTimeResult result;
  result.aggregation = aggregation;
  for (std::size_t i = 0; i < durations.values.size(); ++i) {
    // str() names that collide in JSON keep the first group (declared).
    if (result.values.contains(durations.names[i])) continue;
    result.values.emplace(durations.names[i], aggregate(std::move(durations.values[i]), aggregation, false));
  }
  return result;
}

}  // namespace minera
