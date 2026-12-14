#include "minera/activity_alias.hpp"
#include "minera/dfg_variants.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <limits>
#include <numeric>
#include <optional>
#include <set>
#include <stdexcept>
#include <string_view>
#include <unordered_map>

#include "minera/frame_dfg.hpp"
#include "minera/frame_keys.hpp"
#include "minera/timestamp.hpp"

#include "business_hours.hpp"
#include "dfg_legacy_objects.hpp"
#include "xes_frame_shifted_case.hpp"
#include "xes_legacy_cell.hpp"
#include "python_scalar.hpp"
#include "performance_arithmetic.hpp"
#include "frame_key_column.hpp"
#include "frame_cells.hpp"
#include "polars_missing_column.hpp"

namespace minera {
namespace {

double required_timestamp(std::string_view text,
                          std::string_view description) {
  const auto parsed = parse_timestamp(text);
  if (!parsed) {
    throw std::invalid_argument("DFG discovery: invalid " +
                                std::string(description) + " timestamp");
  }
  return *parsed;
}

std::string_view start_timestamp(const Event& event,
                                 const DfgStatisticalOptions& options) {
  if (!options.start_timestamp_attribute.empty()) {
    if (const auto* value = dfg_event_field_value(
            event, options.start_timestamp_attribute)) {
      return *value;
    }
    // pm4py's EventLog variant reads trace[i][start_timestamp_key] (round
    // IT, observed black-box).
    throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr(options.start_timestamp_attribute));
  }
  const auto selector = options.timestamp_attribute.empty()
                            ? std::string_view("time:timestamp")
                            : std::string_view(options.timestamp_attribute);
  if (const auto* value = dfg_event_field_value(event, selector))
    return *value;
  throw std::invalid_argument("DFG discovery: event is missing timestamp attribute '" +
                              options.timestamp_attribute + "'");
}

const std::string& activity_value(const Event& event,
                                  const DfgStatisticalOptions& options) {
  if (const auto* value =
          dfg_event_field_value(event, options.activity_attribute)) {
    return *value;
  }
  throw std::invalid_argument(
      "DFG discovery: event is missing activity attribute '" +
      options.activity_attribute + "'");
}

const std::string& timestamp_value(const Event& event,
                                   const DfgStatisticalOptions& options) {
  const auto selector = options.timestamp_attribute.empty()
                            ? std::string_view("time:timestamp")
                            : std::string_view(options.timestamp_attribute);
  if (const auto* value = dfg_event_field_value(event, selector)) {
    return *value;
  }
  throw std::invalid_argument(
      "DFG discovery: event is missing timestamp attribute '" +
      options.timestamp_attribute + "'");
}

DfgPerformanceSummary summarize(const std::vector<double>& values,
                                bool dataframe) {
  DfgPerformanceSummary result;
  result.count = static_cast<std::uint64_t>(values.size());
  if (values.empty()) return result;
  const auto aggregates = detail::aggregate_performance(values, dataframe);
  result.sum = aggregates.sum;
  result.mean = aggregates.mean;
  result.median = aggregates.median;
  result.minimum = aggregates.minimum;
  result.maximum = aggregates.maximum;
  result.standard_deviation = aggregates.stdev;
  return result;
}

DfgPerformanceValue selected_performance_value(
    const DfgPerformanceSummary& summary, const std::vector<double>& values,
    DfgPerformanceAggregation aggregation) {
  switch (aggregation) {
    case DfgPerformanceAggregation::kMedian:
      return summary.median;
    case DfgPerformanceAggregation::kMinimum:
      return summary.minimum;
    case DfgPerformanceAggregation::kMaximum:
      return summary.maximum;
    case DfgPerformanceAggregation::kStandardDeviation:
      return summary.standard_deviation;
    case DfgPerformanceAggregation::kSum:
      return summary.sum;
    case DfgPerformanceAggregation::kRawValues:
      return values;
    case DfgPerformanceAggregation::kAll:
      return summary;
    case DfgPerformanceAggregation::kMean:
    default:
      return summary.mean;
  }
}

struct TimedEventRef {
  const Event* event = nullptr;
  double timestamp = 0.0;
  std::size_t position = 0;
};

std::vector<TimedEventRef> sorted_strict_events(
    const Trace& trace, const DfgStatisticalOptions& options) {
  std::vector<TimedEventRef> events;
  events.reserve(trace.events.size());
  for (std::size_t i = 0; i < trace.events.size(); ++i) {
    events.push_back({&trace.events[i],
                      required_timestamp(timestamp_value(trace.events[i], options),
                                         "event"),
                      i});
  }
  std::stable_sort(events.begin(), events.end(), [](const auto& lhs,
                                                     const auto& rhs) {
    if (lhs.timestamp != rhs.timestamp) return lhs.timestamp < rhs.timestamp;
    if (lhs.event->input_order != rhs.event->input_order) {
      return lhs.event->input_order < rhs.event->input_order;
    }
    return lhs.position < rhs.position;
  });
  return events;
}

std::optional<std::string> case_attribute_value(const Trace& trace,
                                                const std::string& name) {
  if (name == "concept:name" || name == "case_id") return trace.case_id;
  if (const auto* value = trace.attribute(name)) return *value;
  return std::nullopt;
}

}  // namespace

const std::string* dfg_event_field_value(const Event& event,
                                         std::string_view selector) {
  const auto first_class = [](const std::string& value,
                              FirstClassAttributeState state)
      -> const std::string* {
    if (state == FirstClassAttributeState::kNull) return nullptr;
    if (state != FirstClassAttributeState::kMissing || !value.empty()) {
      return &value;
    }
    return static_cast<const std::string*>(nullptr);
  };
  const auto matches_source = [&](std::string_view source_key,
                                  std::string_view selected) {
    return !source_key.empty() && source_key == selected;
  };

  // An explicitly selected first-class source key has precedence over the
  // generic attribute list.  This matters when a flat adapter stores a
  // custom activity/timestamp key in the corresponding projection metadata.
  if (selector.empty() || selector == "concept:name" ||
      activity_alias_key(selector) ||
      matches_source(event.activity_source_key, selector)) {
    if (const auto* value = first_class(event.activity, event.activity_state))
      return value;
    if (selector.empty() || selector == "concept:name" ||
        activity_alias_key(selector) ||
        matches_source(event.activity_source_key, selector)) {
      if (event.activity_attribute &&
          !event.activity_attribute->is_null &&
          event.activity_attribute->first_class_state !=
              FirstClassAttributeState::kNull &&
          (selector.empty() || selector == event.activity_attribute->key ||
           matches_source(event.activity_source_key, selector))) {
        return &event.activity_attribute->value;
      }
    }
  }
  // Some adapters retain the selected activity cell only in its typed
  // projection metadata. Honor its own key/source spelling before consulting
  // potentially stale generic attributes.
  if (event.activity_attribute &&
      (event.activity_attribute->key == selector ||
       event.activity_attribute->first_class_source_key == selector)) {
    if (event.activity_attribute->is_null ||
        event.activity_attribute->first_class_state ==
            FirstClassAttributeState::kNull)
      return nullptr;
    return &event.activity_attribute->value;
  }

  if (selector == "time:timestamp" || selector == "timestamp" ||
      matches_source(event.timestamp_source_key, selector)) {
    if (const auto* value =
            first_class(event.timestamp, event.timestamp_state))
      return value;
    if (event.timestamp_attribute && !event.timestamp_attribute->is_null &&
        event.timestamp_attribute->first_class_state !=
            FirstClassAttributeState::kNull)
      return &event.timestamp_attribute->value;
  }
  if (event.timestamp_attribute &&
      (event.timestamp_attribute->key == selector ||
       event.timestamp_attribute->first_class_source_key == selector)) {
    if (event.timestamp_attribute->is_null ||
        event.timestamp_attribute->first_class_state ==
            FirstClassAttributeState::kNull)
      return nullptr;
    return &event.timestamp_attribute->value;
  }
  if (selector == "org:resource" || selector == "resource" ||
      matches_source(event.resource_source_key, selector)) {
    if (const auto* value = first_class(event.resource, event.resource_state))
      return value;
    if (event.resource_attribute && !event.resource_attribute->is_null &&
        event.resource_attribute->first_class_state !=
            FirstClassAttributeState::kNull)
      return &event.resource_attribute->value;
  }
  if (event.resource_attribute &&
      (event.resource_attribute->key == selector ||
       event.resource_attribute->first_class_source_key == selector)) {
    if (event.resource_attribute->is_null ||
        event.resource_attribute->first_class_state ==
            FirstClassAttributeState::kNull)
      return nullptr;
    return &event.resource_attribute->value;
  }
  if (selector == "lifecycle:transition" || selector == "lifecycle" ||
      matches_source(event.lifecycle_source_key, selector)) {
    if (const auto* value =
            first_class(event.lifecycle, event.lifecycle_state))
      return value;
    if (event.lifecycle_attribute && !event.lifecycle_attribute->is_null &&
        event.lifecycle_attribute->first_class_state !=
            FirstClassAttributeState::kNull)
      return &event.lifecycle_attribute->value;
  }
  if (event.lifecycle_attribute &&
      (event.lifecycle_attribute->key == selector ||
       event.lifecycle_attribute->first_class_source_key == selector)) {
    if (event.lifecycle_attribute->is_null ||
        event.lifecycle_attribute->first_class_state ==
            FirstClassAttributeState::kNull)
      return nullptr;
    return &event.lifecycle_attribute->value;
  }
  if (selector == "case:concept:name" || selector == "case_id" ||
      selector == "case:id" || selector == "case" ||
      matches_source(event.case_id_source_key, selector)) {
    if (const auto* value = first_class(event.case_id, event.case_id_state))
      return value;
  }

  for (const auto& attribute : event.attributes) {
    if (attribute.key == selector) {
      return attribute.is_null ? nullptr : &attribute.value;
    }
  }
  return nullptr;
}

namespace {

// pm4py's DFG variants keyed by a column of an upload's frame read that
// column's cells as Python objects (round BT, observed black-box): a number,
// a date or a missing cell names its activity str() of the cell ("7" for
// "007", "2.0", "2021-05-01 00:00:00+00:00", "nan", "NaT"). The frame-keyed
// log holds those labels under concept:name; nullopt when every cell is text
// (the log's own lookup reads the same) or the log has no frame.
std::optional<FrameKeyedActivities> dfg_frame_keyed(const EventLog& log,
                                                    const DfgStatisticalOptions& options) {
  auto keyed = frame_keyed_activities(log, options.activity_attribute);
  if (!keyed || !keyed->non_text) return std::nullopt;
  return keyed;
}

DfgStatisticalOptions dfg_concept_name(DfgStatisticalOptions options) {
  options.activity_attribute = "concept:name";
  return options;
}

}  // namespace

DfgFrequency discover_frequency_dfg(const EventLog& log,
                                    const DfgStatisticalOptions& options) {
  DfgFrequency result;
  for (const auto& trace : log.traces) {
    if (options.window >= trace.events.size() && options.window != 0) continue;
    if (options.keep_once_per_case) {
      std::set<DfgActivityPair> observed;
      for (std::size_t i = options.window; i < trace.events.size(); ++i) {
        observed.emplace(
            activity_value(trace.events[i - options.window], options),
            activity_value(trace.events[i], options));
      }
      for (const auto& pair : observed) ++result[pair];
    } else {
      for (std::size_t i = options.window; i < trace.events.size(); ++i) {
        ++result[{activity_value(trace.events[i - options.window], options),
                  activity_value(trace.events[i], options)}];
      }
    }
  }
  return result;
}

DfgTripleFrequency discover_frequency_triples(
    const EventLog& log, const DfgStatisticalOptions& options) {
  DfgTripleFrequency result;
  for (const auto& trace : log.traces) {
    for (std::size_t i = 2; i < trace.events.size(); ++i) {
      ++result[{activity_value(trace.events[i - 2], options),
                activity_value(trace.events[i - 1], options),
                activity_value(trace.events[i], options)}];
    }
  }
  return result;
}

DfgPerformance discover_performance_dfg(
    const EventLog& log, const DfgStatisticalOptions& options) {
  std::map<DfgActivityPair, std::vector<double>> observations;
  const bool dataframe = options.dataframe_arithmetic;
  const auto slots = options.use_business_hours
                         ? detail::normalize_business_hour_slots(
                               options.business_hour_slots,
                               options.business_hour_slots_explicit,
                               "DFG discovery")
                         : std::vector<BusinessHourSlot>{};
  // Round IT (observed black-box): an explicit start key naming a date
  // column of an upload's frame reads convert_to_event_log of the frame,
  // where a missing cell is NaT: the duration is NaN, kept as 0 by the
  // variant's max, and business hours fail its conversion to int.
  bool nat_starts = false;
  if (dataframe && !options.start_timestamp_attribute.empty() && log.dataframe_columns)
    for (const auto& column : log.dataframe_columns->columns)
      if (column.key == options.start_timestamp_attribute && column.type == DataFrameColumnType::kDate)
        nat_starts = true;
  for (const auto* trace_pointer :
       detail::traces_in_aggregation_order(log, dataframe)) {
    const auto& trace = *trace_pointer;
    for (std::size_t i = 1; i < trace.events.size(); ++i) {
      const auto& previous = trace.events[i - 1];
      const auto& current = trace.events[i];
      const auto previous_complete_text = timestamp_value(previous, options);
      const double previous_complete =
          required_timestamp(previous_complete_text, "completion");
      if (nat_starts && !dfg_event_field_value(current, options.start_timestamp_attribute)) {
        if (options.use_business_hours)
          throw std::invalid_argument("ValueError: cannot convert float NaN to integer");
        observations[{activity_value(previous, options), activity_value(current, options)}].push_back(0.0);
        continue;
      }
      const auto current_start_text = start_timestamp(current, options);
      const double current_start =
          required_timestamp(current_start_text, "start");
      // Gaps come from the exact instants: epoch doubles would lose the
      // sub-second part (one microsecond in 2026 reads 9.5e-7).
      const auto gap = detail::exact_gap(previous_complete_text, current_start_text);
      double elapsed = gap ? detail::gap_seconds(*gap, dataframe)
                           : current_start - previous_complete;
      if (options.use_business_hours) {
        // The DataFrame path counts business time on the UTC clock (a CSV
        // offset is converted; an XES import already holds wall-clock UTC);
        // an EventLog uses each timestamp's own wall clock.
        const bool utc_clock = dataframe || options.business_hours_utc_clock;
        const auto previous_wall =
            utc_clock ? parse_timestamp_microseconds(previous_complete_text)
                      : detail::local_wall_timestamp_microseconds(
                            previous_complete_text);
        const auto current_wall =
            utc_clock ? parse_timestamp_microseconds(current_start_text)
                      : detail::local_wall_timestamp_microseconds(
                            current_start_text);
        if (!previous_wall || !current_wall) {
          throw std::invalid_argument(
              "DFG discovery: invalid business-hours timestamp");
        }
        elapsed = detail::business_elapsed_microseconds(*previous_wall,
                                                        *current_wall, slots);
      }
      observations[{activity_value(previous, options),
                    activity_value(current, options)}].push_back(
          std::max(0.0, elapsed));
    }
  }

  DfgPerformance result;
  for (auto& [pair, values] : observations) {
    const auto summary = summarize(values, dataframe);
    result.emplace(pair,
                   DfgPerformanceStatistics{
                       summary, values,
                       selected_performance_value(
                           summary, values, options.performance_aggregation)});
  }
  return result;
}

DfgCaseAttributeAnalysis discover_case_attribute_dfg(
    const EventLog& log, const DfgStatisticalOptions& options) {
  DfgCaseAttributeAnalysis result;
  const std::set<std::string> requested(options.case_attributes.begin(),
                                        options.case_attributes.end());
  // Round IS: the glued EventLog of a stream session's legacy objects
  // (dfg_legacy_objects.hpp) prints each trace attribute's object: None for
  // a valueless one, values equal as dict keys under the first one's str(),
  // each NaN its own key (trailing \x1f, stripped when written).
  const bool legacy = detail::dfg_legacy_objects();
  std::unordered_map<std::string, std::string> label_of;
  std::unordered_map<std::string, std::size_t> printed;
  std::size_t fresh = 0;
  const auto legacy_value = [&](const Trace& trace, const std::string& attribute) -> std::optional<std::string> {
    const EventAttribute* cell = nullptr;
    if (attribute == "concept:name" && trace.case_id_attribute) {
      cell = &*trace.case_id_attribute;
    } else {
      for (const auto& entry : trace.attributes)
        if (entry.key == attribute) cell = &entry;
    }
    if (!cell) return case_attribute_value(trace, attribute);
    const auto object = legacy_declare_attribute(*cell);
    if (object.state != LegacyDeclareCell::State::kValue) return case_attribute_value(trace, attribute);
    const bool nan = object.value.kind == python::Scalar::Kind::kFloat && std::isnan(object.value.real);
    const auto id = nan ? "nan#" + std::to_string(fresh++) : python::identity(object.value);
    auto at = label_of.find(id);
    if (at == label_of.end()) {
      const auto shown = python::str(object.value);
      at = label_of.emplace(id, shown + std::string(printed[shown]++, '\x1f')).first;
    }
    return at->second;
  };
  for (const auto& trace : log.traces) {
    for (const auto& attribute : requested) {
      const auto value = legacy ? legacy_value(trace, attribute) : case_attribute_value(trace, attribute);
      if (!value) continue;
      for (std::size_t i = 1; i < trace.events.size(); ++i) {
        ++result.edges[{activity_value(trace.events[i - 1], options),
                        activity_value(trace.events[i], options)}][attribute][*value];
      }
      if (options.return_node_attributes) {
        for (const auto& event : trace.events) {
          ++result.nodes[activity_value(event, options)][attribute][*value];
        }
      }
    }
  }
  return result;
}

DfgCleanAnalysis discover_clean_dfg(
    const EventLog& log, const DfgStatisticalOptions& options) {
  DfgCleanAnalysis result;
  for (const auto& trace : log.traces) {
    const auto events = sorted_strict_events(trace, options);
    if (events.empty()) continue;
    ++result.start_activities[activity_value(*events.front().event, options)];
    ++result.end_activities[activity_value(*events.back().event, options)];
    // Intentional CLEAN oddity: the first event never owns an edge and
    // the last event cannot own one. A length-three case keeps middle->last.
    for (std::size_t i = 1; i + 1 < events.size(); ++i) {
      ++result.graph[{activity_value(*events[i].event, options),
                      activity_value(*events[i + 1].event, options)}];
    }
  }
  return result;
}

DfgCleanAnalysis discover_clean_polars_dfg(
    const EventLog& log, const DfgStatisticalOptions& options) {
  // The lazy-frame form works on one globally sorted table. Reconstruct that
  // table from the native trace representation so case boundaries are handled
  // exactly once, including the first event of the next case.
  struct Row {
    std::string case_id;
    std::string activity;
    double timestamp = 0.0;
    std::size_t input_order = 0;
    std::size_t trace_position = 0;
  };

  std::vector<Row> rows;
  for (std::size_t trace_index = 0; trace_index < log.traces.size();
       ++trace_index) {
    const auto& trace = log.traces[trace_index];
    std::vector<TimedEventRef> events = sorted_strict_events(trace, options);
    for (const auto& item : events) {
      rows.push_back({trace.case_id,
                      activity_value(*item.event, options),
                      item.timestamp,
                      item.event->input_order,
                      trace_index});
    }
  }
  std::stable_sort(rows.begin(), rows.end(), [](const Row& lhs, const Row& rhs) {
    return std::tie(lhs.case_id, lhs.timestamp, lhs.input_order,
                    lhs.trace_position) <
           std::tie(rhs.case_id, rhs.timestamp, rhs.input_order,
                    rhs.trace_position);
  });

  DfgCleanAnalysis result;
  if (rows.empty()) return result;
  const auto first_activity = rows.front().activity;
  for (std::size_t i = 0; i < rows.size(); ++i) {
    const auto next = i + 1 < rows.size() ? &rows[i + 1] : nullptr;
    if (next != nullptr && rows[i].case_id == next->case_id) {
      ++result.graph[{rows[i].activity, next->activity}];
      continue;
    }

    ++result.end_activities[rows[i].activity];
    // A boundary row contributes the first activity of the following case.
    // The columnar implementation also compensates for a first activity that
    // matches the first row of the globally sorted table; retain that
    // observable edge behavior for parity.
    if (next != nullptr) {
      ++result.start_activities[next->activity];
      if (next->activity == first_activity)
        ++result.start_activities[next->activity];
    }
  }
  return result;
}

DfgCleanTime discover_clean_time_dfg(
    const EventLog& log, const DfgStatisticalOptions& options) {
  // pandas' groupby means of the frame's datetime64 and timedelta64 values
  // (round BT, observed black-box): each value a float64 of its int64 count
  // of units, a Kahan-compensated sum, the quotient truncated to a whole
  // unit. The per-case activity mean instant less the case's first instant
  // is that case's offset; the result is the mean of an activity's offsets.
  // The frame's unit is the microsecond unless a timestamp has digits below.
  struct Instant {
    const std::string* activity;
    std::int64_t seconds;
    std::uint32_t nanoseconds;
  };
  std::vector<std::vector<Instant>> cases;
  bool nanoseconds = false;
  for (const auto& trace : log.traces) {
    const auto events = sorted_strict_events(trace, options);
    if (events.empty()) continue;
    auto& rows = cases.emplace_back();
    for (const auto& item : events) {
      const auto exact = parse_timestamp_exact(timestamp_value(*item.event, options));
      if (!exact) throw std::invalid_argument("DFG discovery: invalid event timestamp");
      nanoseconds |= exact->nanoseconds % 1000 != 0;
      rows.push_back({&activity_value(*item.event, options), exact->seconds, exact->nanoseconds});
    }
  }
  // datetime64[ns] spans the years 1677-2262 only (outside them the frame
  // keeps microseconds).
  for (const auto& rows : cases)
    for (const auto& row : rows)
      if (row.seconds < -9'223'372'035 || row.seconds > 9'223'372'035) nanoseconds = false;
  const std::int64_t per_second = nanoseconds ? 1'000'000'000 : 1'000'000;
  // int64 counts of the unit.
  const auto ticks = [&](const Instant& instant) {
    return instant.seconds * per_second +
           static_cast<std::int64_t>(nanoseconds ? instant.nanoseconds : instant.nanoseconds / 1000);
  };
  struct KahanMean {
    double sum = 0.0;
    double compensation = 0.0;
    std::size_t count = 0;
    void add(double value) {
      const double y = value - compensation;
      const double t = sum + y;
      compensation = t - sum - y;
      if (compensation != compensation) compensation = 0.0;
      sum = t;
      ++count;
    }
    // astype(int64) of the float mean: truncation toward zero.
    [[nodiscard]] double truncated() const {
      return std::trunc(sum / static_cast<double>(count));
    }
  };
  std::map<std::string, KahanMean> offsets;
  for (const auto& rows : cases) {
    std::map<std::string, KahanMean> instants;
    for (const auto& row : rows)
      instants[*row.activity].add(static_cast<double>(ticks(row)));
    // The mean instant and the case's first are int64 datetimes; their
    // difference is exact before it becomes a float again.
    const auto start = ticks(rows.front());
    for (const auto& [activity, mean] : instants)
      offsets[activity].add(static_cast<double>(static_cast<std::int64_t>(mean.truncated()) - start));
  }
  DfgCleanTime result;
  for (const auto& [activity, mean] : offsets)
    result[activity] = mean.truncated() / static_cast<double>(per_second);
  return result;
}

namespace {

// Round IS (observed black-box): pm4py's CLEAN and CLEAN_TIME modules on an
// XES upload's frame sort it by [case, timestamp] and group the rows by the
// typed case column (read_xes types it from its values,
// xes_frame_shifted_case.hpp): traces whose ids the column holds alike (a
// float64 column's rounded ints, an object column's equal objects) are one
// case, their rows merged by timestamp in frame order; a row whose id is
// missing belongs to no group (CLEAN: its shifted neighbours are NaN, so it
// starts and ends a case alone; CLEAN_TIME: get_group of the missing id
// raises KeyError). Cases follow pandas' sort of the ids (CLEAN_TIME sums
// the offsets in that order); a mix the sort cannot order raises.
struct XesFrameCases {
  std::vector<std::vector<std::pair<std::size_t, std::size_t>>> cases;  // (trace, event) rows
  std::vector<bool> missing_case;                                        // per case: a missing id's row
  std::string missing_error;  // CLEAN_TIME's KeyError, empty when every row has an id
};

std::optional<XesFrameCases> xes_frame_cases(const EventLog& log) {
  if (!log.dataframe_columns || log.dataframe_columns->csv_text) return std::nullopt;
  std::vector<python::Scalar> raw;
  std::vector<std::pair<std::size_t, std::size_t>> rows;
  bool any_none = false;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& trace = log.traces[t];
    // The trace's own attribute: a null one is a valueless key (None).
    python::Scalar cell;
    if (trace.case_id_attribute) cell = detail::frame_key_cell(&*trace.case_id_attribute, "");
    else if (trace.case_id_state == FirstClassAttributeState::kMissing && trace.case_id.empty()) cell = python::none();
    else cell = python::text(trace.case_id);
    for (std::size_t e = 0; e < trace.events.size(); ++e) {
      if (cell.kind == python::Scalar::Kind::kNone) any_none = true;
      raw.push_back(cell);
      rows.emplace_back(t, e);
    }
  }
  if (rows.empty()) return std::nullopt;
  const auto column = detail::shifted_case_column(std::move(raw));
  std::vector<std::size_t> all(rows.size());
  std::iota(all.begin(), all.end(), std::size_t{0});
  const auto ranks = detail::shifted_case_ranks(column, all);
  XesFrameCases out;
  std::map<std::string, std::size_t> group_of;
  std::vector<std::size_t> group_rank;
  std::vector<std::pair<std::size_t, std::size_t>> missing;
  for (std::size_t r = 0; r < rows.size(); ++r) {
    if (!column.held[r]) {
      missing.push_back(rows[r]);
      continue;
    }
    const auto [it, inserted] = group_of.try_emplace(*column.held[r], out.cases.size());
    if (inserted) {
      out.cases.emplace_back();
      group_rank.push_back(ranks[r]);
    }
    out.cases[it->second].push_back(rows[r]);
  }
  std::vector<std::size_t> order(out.cases.size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  std::stable_sort(order.begin(), order.end(),
                   [&](std::size_t a, std::size_t b) { return group_rank[a] < group_rank[b]; });
  XesFrameCases sorted;
  for (const auto at : order) sorted.cases.push_back(std::move(out.cases[at]));
  sorted.missing_case.assign(sorted.cases.size(), false);
  for (const auto& row : missing) {
    sorted.cases.push_back({row});
    sorted.missing_case.push_back(true);
  }
  if (!missing.empty())
    sorted.missing_error = std::string("KeyError: ") +
                           (column.column.dtype == detail::FrameKeyDtype::kFloat64 ? "np.float64(nan)"
                            : any_none                                             ? "None"
                                                                                   : "nan");
  return sorted;
}

// `log` regrouped into those cases (each event's input order its frame row,
// so equal timestamps keep the frame's order); `missing`, when given, the
// per-event flags regrouped alike.
EventLog xes_frame_case_log(const EventLog& log, const XesFrameCases& cases,
                            std::vector<std::vector<bool>>* missing = nullptr) {
  EventLog out = log;
  out.traces.clear();
  out.traces.reserve(cases.cases.size());
  std::vector<std::vector<bool>> regrouped;
  std::size_t order = 0;
  for (const auto& rows : cases.cases) {
    Trace trace;
    copy_trace_context(log.traces[rows.front().first], trace);
    auto& flags = regrouped.emplace_back();
    for (const auto& [t, e] : rows) {
      auto event = log.traces[t].events[e];
      event.input_order = order++;
      trace.events.push_back(std::move(event));
      if (missing) flags.push_back((*missing)[t][e]);
    }
    out.traces.push_back(std::move(trace));
  }
  if (missing) *missing = std::move(regrouped);
  return out;
}

// pm4py's CLEAN variant on the frame keyed by a typed column (round BT,
// observed black-box): a missing cell is no row of the case, and the rows on
// either side of it are separate runs, each with its own start, end and
// boundary rule. An int64 column's next-row labels pass through a float
// column ("7.0").
using FrameCells = std::vector<std::vector<std::optional<python::Scalar>>>;

// The key's cells of an XES upload's object column as pandas holds them
// (nullopt for a missing cell), per trace and event of `log`; nullopt for
// any other column.
std::optional<FrameCells> object_frame_cells(const EventLog& log, const FrameKeyedActivities& keyed,
                                             const std::string& key) {
  if (!log.dataframe_columns || log.dataframe_columns->csv_text || keyed.column != DataFrameColumnType::kObject)
    return std::nullopt;
  const auto frame = dataframe_frame_event_log(log);
  if (frame.traces.size() != log.traces.size()) return std::nullopt;
  FrameCells cells(frame.traces.size());
  for (std::size_t t = 0; t < frame.traces.size(); ++t) {
    const auto& trace = frame.traces[t];
    if (trace.events.size() != log.traces[t].events.size()) return std::nullopt;
    for (const auto& event : trace.events) {
      auto cell = frame_scalar(frame, trace, event, key, FrameKeyScope::kEventLog);
      if (cell && python::is_missing(*cell)) cell.reset();
      cells[t].push_back(std::move(cell));
    }
  }
  return cells;
}

// pandas' safe_sort of a groupby level's distinct objects (in row order): a
// number beside a date of an object column raises numpy's TypeError, its
// Timestamps named datetime.datetime.
void sort_object_level(const std::vector<python::Scalar>& values) {
  std::vector<python::Scalar> uniques;
  std::set<std::string> seen;
  for (const auto& value : values)
    if (seen.insert(python::identity(value)).second) uniques.push_back(value);
  try {
    (void)python::safe_sort_order(uniques);
  } catch (const python::TypeError& error) {
    std::string message = error.what();
    for (std::size_t at; (at = message.find("'Timestamp'")) != std::string::npos;)
      message.replace(at, 11, "'datetime.datetime'");
    throw std::invalid_argument("TypeError: " + message);
  }
}

DfgCleanAnalysis frame_keyed_clean_dfg(const FrameKeyedActivities& keyed,
                                       const DfgStatisticalOptions& options,
                                       const FrameCells* cells = nullptr) {
  const bool float_targets = keyed.column == DataFrameColumnType::kInt64;
  const auto target_label = [&](const std::string& label) {
    if (!float_targets) return label;
    return python::float_repr(std::strtod(label.c_str(), nullptr));
  };
  // Round JH (observed black-box): the variant groups its connection rows
  // (a row with a previous and a next row of its case) by (activity, next
  // activity), then its first rows and its last rows by activity; each
  // groupby sorts a level's distinct objects (safe_sort), so an object
  // column's number beside a date raises there, in that order. A missing
  // cell is no neighbour (the shifted NaN becomes the start or end marker).
  if (cells) {
    std::vector<python::Scalar> sources, targets, starts, ends;
    for (std::size_t t = 0; t < keyed.log.traces.size() && t < cells->size(); ++t) {
      const auto events = sorted_strict_events(keyed.log.traces[t], options);
      const auto& row = (*cells)[t];
      for (std::size_t i = 0; i < events.size(); ++i) {
        const auto& cell = row[events[i].position];
        const bool first = i == 0 || !row[events[i - 1].position];
        const bool last = i + 1 == events.size() || !row[events[i + 1].position];
        if (!first && !last) {
          if (cell) sources.push_back(*cell);
          targets.push_back(*row[events[i + 1].position]);
        }
        if (cell && first) starts.push_back(*cell);
        if (cell && last) ends.push_back(*cell);
      }
    }
    if (!sources.empty() || !targets.empty()) {
      sort_object_level(sources);
      sort_object_level(targets);
    }
    sort_object_level(starts);
    sort_object_level(ends);
  }
  DfgCleanAnalysis result;
  for (std::size_t t = 0; t < keyed.log.traces.size(); ++t) {
    const auto events = sorted_strict_events(keyed.log.traces[t], options);
    std::vector<const std::string*> run;
    const auto close_run = [&] {
      if (run.empty()) return;
      ++result.start_activities[*run.front()];
      ++result.end_activities[*run.back()];
      for (std::size_t i = 1; i + 1 < run.size(); ++i)
        ++result.graph[{*run[i], target_label(*run[i + 1])}];
      run.clear();
    };
    for (const auto& item : events) {
      if (keyed.missing[t][item.position]) {
        close_run();
        continue;
      }
      run.push_back(&item.event->activity);
    }
    close_run();
  }
  return result;
}

// pm4py's frame performance DFG on an upload's frame with a
// start_timestamp column (round GU, frame_dfg.hpp), for the DataFrame path
// without an explicit start key: `log` holds the frame, `labels` the
// activities (the same traces and events, keyed by another column). With
// business hours a duration is the business time from the earlier event's
// timestamp to the later one's start on the UTC clock, clamped at 0, and a
// NaT start fails the conversion to int. The aggregates skip NaN; the raw
// values keep it.
std::optional<DfgPerformance> frame_start_performance_dfg(const EventLog& log, const EventLog& labels,
                                                          const DfgStatisticalOptions& options) {
  if (!options.dataframe_arithmetic || !options.start_timestamp_attribute.empty()) return std::nullopt;
  if (!options.timestamp_attribute.empty() && options.timestamp_attribute != "time:timestamp") return std::nullopt;
  const auto order = frame_dfg_start_order(log, options.polars_frame,
                                           options.polars_frame_columns.empty() ? nullptr
                                                                                : &options.polars_frame_columns,
                                           false, options.xes_frame_order);
  if (!order) {
    // Polars' business-time UDF runs over (timestamp, start) pairs without
    // a start column too, each event starting at its timestamp: its Float64
    // Series refuses the first Python int in the sorted rows' order.
    if (options.polars_frame && options.use_business_hours)
      if (const auto own = frame_dfg_start_order(log, true, nullptr, true)) {
        const auto slots = detail::normalize_business_hour_slots(options.business_hour_slots,
                                                                 options.business_hour_slots_explicit,
                                                                 "DFG discovery");
        for (const auto& pair : frame_dfg_pairs(log, *own)) {
          if (!pair.previous_timestamp || !pair.current_start) continue;
          const auto from = pair.previous_timestamp->seconds * 1000000LL +
                            static_cast<std::int64_t>(pair.previous_timestamp->nanoseconds / 1000U);
          const auto to = pair.current_start->seconds * 1000000LL +
                          static_cast<std::int64_t>(pair.current_start->nanoseconds / 1000U);
          if (detail::polars_business_int(from, to, slots))
            throw std::invalid_argument(detail::polars_business_schema_error(
                "time:timestamp", "start_timestamp",
                std::max(0.0, detail::business_elapsed_microseconds(from, to, slots))));
        }
      }
    return std::nullopt;
  }
  if (const auto& error = options.use_business_hours ? order->business_hours_error : order->subtraction_error;
      !error.empty())
    throw std::invalid_argument(error);
  const auto slots = options.use_business_hours
                         ? detail::normalize_business_hour_slots(options.business_hour_slots,
                                                                 options.business_hour_slots_explicit,
                                                                 "DFG discovery")
                         : std::vector<BusinessHourSlot>{};
  const auto micro = [](const ParsedExactTimestamp& instant) {
    return instant.seconds * 1000000LL + static_cast<std::int64_t>(instant.nanoseconds / 1000U);
  };
  std::map<DfgActivityPair, std::vector<double>> observations;
  for (const auto& pair : frame_dfg_pairs(log, *order)) {
    double elapsed = pair.seconds;
    if (options.use_business_hours && order->polars) {
      // Polars: the business time up to max_horizontal(start, timestamp); a
      // null start 0. The UDF's Float64 Series refuses the first Python int
      // in the sorted rows' order (detail::polars_business_int).
      elapsed = 0.0;
      if (pair.previous_timestamp && pair.current_start) {
        const auto from = micro(*pair.previous_timestamp), to = micro(*pair.current_start);
        elapsed = std::max(0.0, detail::business_elapsed_microseconds(from, to, slots));
        if (detail::polars_business_int(from, to, slots))
          throw std::invalid_argument(
              detail::polars_business_schema_error("time:timestamp", "start_timestamp", elapsed));
      }
    } else if (options.use_business_hours) {
      if (!pair.previous_timestamp || !pair.current_start)
        throw std::invalid_argument("ValueError: cannot convert float NaN to integer");
      elapsed = std::max(0.0, detail::business_elapsed_microseconds(micro(*pair.previous_timestamp),
                                                                    micro(*pair.current_start), slots));
    }
    const auto& events = labels.traces[pair.trace].events;
    observations[{activity_value(events[pair.previous], options), activity_value(events[pair.current], options)}]
        .push_back(elapsed);
  }
  DfgPerformance result;
  for (auto& [pair, values] : observations) {
    std::vector<double> present;
    for (const double value : values)
      if (!std::isnan(value)) present.push_back(value);
    auto summary = summarize(present, true);
    summary.count = present.size();
    if (present.empty())
      summary.mean = summary.median = summary.minimum = summary.maximum = summary.standard_deviation =
          std::numeric_limits<double>::quiet_NaN();
    result.emplace(pair, DfgPerformanceStatistics{summary, values,
                                                  selected_performance_value(summary, values,
                                                                             options.performance_aggregation)});
  }
  return result;
}

DfgStatisticalAnalysis frame_keyed_dfg_statistics(const FrameKeyedActivities& keyed,
                                                  const DfgStatisticalOptions& options,
                                                  const EventLog* frame_log) {
  const auto projected = dfg_concept_name(options);
  DfgStatisticalAnalysis result;
  result.variant = options.variant;
  switch (options.variant) {
    case DfgStatisticalVariant::kPerformance:
      // The DataFrame path (pm4py.discover_performance_dfg on the upload's
      // frame) checks the key column first: a typed column is no str
      // column, and a str or object column must have no gap.
      if (options.dataframe_arithmetic && !options.frame_check_error.empty())
        throw std::invalid_argument(options.frame_check_error);
      if (options.dataframe_arithmetic)
        if (const auto error = frame_activity_column_error(keyed); !error.empty())
          throw std::invalid_argument(error);
      if (frame_log)
        if (auto frame = frame_start_performance_dfg(*frame_log, keyed.log, projected)) {
          result.performance_dfg = std::move(*frame);
          return result;
        }
      result.performance_dfg = discover_performance_dfg(keyed.log, projected);
      return result;
    case DfgStatisticalVariant::kClean: {
      auto cells = frame_log ? object_frame_cells(*frame_log, keyed, options.activity_attribute) : std::nullopt;
      if (const auto cases = xes_frame_cases(keyed.log)) {
        auto grouped = keyed;
        grouped.log = xes_frame_case_log(keyed.log, *cases, &grouped.missing);
        if (cells) {
          FrameCells regrouped;
          for (const auto& rows : cases->cases) {
            auto& out = regrouped.emplace_back();
            for (const auto& [t, e] : rows) out.push_back((*cells)[t][e]);
          }
          cells = std::move(regrouped);
        }
        result.clean = frame_keyed_clean_dfg(grouped, projected, cells ? &*cells : nullptr);
      } else {
        result.clean = frame_keyed_clean_dfg(keyed, projected, cells ? &*cells : nullptr);
      }
      result.frequency_dfg = result.clean.graph;
      return result;
    }
    case DfgStatisticalVariant::kCleanTime:
      // The CLEAN_TIME variant selects the key and timestamp columns, so the
      // timestamp column as the key is a duplicate label; it fails on a key
      // column with a missing cell (the message names these dtypes whatever
      // the timestamps' unit).
      if (const auto& timestamp = options.timestamp_attribute.empty() ? std::string("time:timestamp")
                                                                       : options.timestamp_attribute;
          options.activity_attribute == timestamp)
        throw std::invalid_argument("ValueError: The column label '" + timestamp + "' is not unique.");
      if (const auto cases = xes_frame_cases(keyed.log)) {
        if (!cases->missing_error.empty()) throw std::invalid_argument(cases->missing_error);
        if (keyed.any_missing)
          throw std::invalid_argument("TypeError: dtype datetime64[s] cannot be converted to timedelta64[ns]");
        result.clean_time = discover_clean_time_dfg(xes_frame_case_log(keyed.log, *cases), projected);
        return result;
      }
      if (keyed.any_missing)
        throw std::invalid_argument("TypeError: dtype datetime64[s] cannot be converted to timedelta64[ns]");
      result.clean_time = discover_clean_time_dfg(keyed.log, projected);
      return result;
    case DfgStatisticalVariant::kCleanPolars:
      // Not swept: the Polars frame keeps its own cells.
      result.clean = discover_clean_polars_dfg(keyed.log, projected);
      result.frequency_dfg = result.clean.graph;
      return result;
    default:
      return discover_dfg_statistics(keyed.log, projected);
  }
}

}  // namespace

namespace detail {
double dfg_extra_aggregate(const std::vector<double>& values, const DfgPerformanceSummary& summary,
                           const std::string& key, bool polars);
}  // namespace detail

namespace {

// Round IR (observed black-box): pm4py.discover_performance_dfg on a frame
// hands the aggregation name to get_dfg_graph, whose eager adapter calls the
// pandas groupby method of that name after computing the durations and whose
// lazy adapter checks the name against pl.Expr before planning (stdev and
// raw_values are names neither backend has as such).
void check_polars_frame_aggregation(const DfgStatisticalOptions& options) {
  if (options.variant != DfgStatisticalVariant::kPerformance ||
      options.frame_backend != DfgStatisticalOptions::FrameBackend::kPolars)
    return;
  if (options.dataframe_arithmetic && !options.frame_check_error.empty())
    throw std::invalid_argument(options.frame_check_error);
  // Round IT: an explicit start key runs pm4py's EventLog variant on
  // convert_to_event_log of the frame, which takes any aggregation name.
  if (!options.start_timestamp_attribute.empty()) return;
  static const std::set<std::string> polars_keys = {"std", "var", "count", "len", "first", "last",
                                                     "n_unique", "product", "skew", "null_count"};
  if (!options.aggregation_key.empty()) {
    if (!polars_keys.contains(options.aggregation_key))
      throw std::invalid_argument("ValueError: Unsupported aggregation key: " + options.aggregation_key);
    return;
  }
  if (options.performance_aggregation == DfgPerformanceAggregation::kStandardDeviation)
    throw std::invalid_argument("ValueError: Unsupported aggregation key: stdev");
  if (options.performance_aggregation == DfgPerformanceAggregation::kRawValues)
    throw std::invalid_argument("TypeError: 'ExprListNameSpace' object is not callable");
}

// The selected value of each edge as the session's object answers it: the
// EventLog path takes the mean for a name it does not know; pandas' and
// Polars' groupby give a single observation a null deviation (also in
// "all") and compute the further names over the edge's durations (pandas
// keeps NaN durations in the group, Polars drops them).
void select_frame_aggregation(DfgPerformance& performance, const DfgStatisticalOptions& options) {
  using Backend = DfgStatisticalOptions::FrameBackend;
  if (options.frame_backend == Backend::kNone) {
    if (!options.aggregation_key.empty())
      for (auto& [pair, statistics] : performance) statistics.value = statistics.summary.mean;
    return;
  }
  const bool polars = options.frame_backend == Backend::kPolars;
  static const std::set<std::string> pandas_keys = {"std", "var", "count", "size", "first", "last",
                                                     "nunique", "prod", "sem", "skew"};
  if (!polars) {
    if (!options.aggregation_key.empty() && !pandas_keys.contains(options.aggregation_key))
      throw std::invalid_argument("AttributeError: 'SeriesGroupBy' object has no attribute '" +
                                  options.aggregation_key + "'");
    if (options.aggregation_key.empty() &&
        options.performance_aggregation == DfgPerformanceAggregation::kStandardDeviation)
      throw std::invalid_argument("AttributeError: 'SeriesGroupBy' object has no attribute 'stdev'");
  }
  const double nan = std::numeric_limits<double>::quiet_NaN();
  for (auto& [pair, statistics] : performance) {
    std::vector<double> values;
    for (const double value : statistics.raw_values)
      if (!polars || !std::isnan(value)) values.push_back(value);
    const auto present = static_cast<std::size_t>(
        std::count_if(values.begin(), values.end(), [](double value) { return !std::isnan(value); }));
    auto summary = statistics.summary;
    if (present < 2) summary.standard_deviation = nan;
    if (!options.aggregation_key.empty())
      statistics.value = detail::dfg_extra_aggregate(values, summary, options.aggregation_key, polars);
    else if (options.performance_aggregation == DfgPerformanceAggregation::kAll)
      statistics.value = summary;
  }
}

// Round IT (observed black-box): the performance variant with an explicit
// start key on an upload's frame reads convert_to_event_log of the frame
// (pm4py's EventLog variant): a start column of no dates gives each event the
// frame's object (an int of a float64 column its float, a gap NaN, a
// valueless key of an XES object column None), and the first successive
// event of the first trace with two subtracts the previous completion from it
// (business hours: replace(tzinfo=None) on it). No such event: no edge.
// nullopt outside that case; an empty string for the empty result.
std::optional<std::string> typed_start_performance_error(const EventLog& log, const DfgStatisticalOptions& options) {
  if (!options.dataframe_arithmetic || options.start_timestamp_attribute.empty() || !log.dataframe_columns)
    return std::nullopt;
  const auto& key = options.start_timestamp_attribute;
  if (key == "concept:name" || activity_alias_key(key) || key == options.timestamp_attribute ||
      (options.timestamp_attribute.empty() && key == "time:timestamp"))
    return std::nullopt;
  const auto keyed = frame_keyed_activities(log, key);
  if (!keyed || keyed->column == DataFrameColumnType::kDate) return std::nullopt;
  const bool xes = !log.dataframe_columns->csv_text;
  for (std::size_t t = 0; t < keyed->log.traces.size() && t < log.traces.size(); ++t) {
    if (keyed->log.traces[t].events.size() < 2) continue;
    std::string type = keyed->types[t][1];
    if (type.empty()) type = "str";
    if (keyed->missing[t][1]) {
      type = "float";
      if (xes && keyed->column == DataFrameColumnType::kObject) {
        const EventAttribute* field = nullptr;
        for (const auto& attribute : log.traces[t].events[1].attributes)
          if (attribute.key == key) field = &attribute;
        if (field && detail::frame_key_is_valueless(detail::frame_key_cell(field, key))) type = "NoneType";
      }
    } else if (type == "int" && keyed->column == DataFrameColumnType::kFloat64) {
      type = "float";
    }
    if (options.use_business_hours)
      return type == "str" ? std::string("TypeError: str.replace() takes no keyword arguments")
                           : "AttributeError: '" + type + "' object has no attribute 'replace'";
    return "TypeError: unsupported operand type(s) for -: '" + type + "' and 'Timestamp'";
  }
  return std::string();
}

DfgStatisticalAnalysis discover_dfg_statistics_unselected(
    const EventLog& log, const DfgStatisticalOptions& options);

}  // namespace

DfgStatisticalAnalysis discover_dfg_statistics(
    const EventLog& log, const DfgStatisticalOptions& options) {
  if (options.variant != DfgStatisticalVariant::kPerformance)
    return discover_dfg_statistics_unselected(log, options);
  // Round IY (observed black-box): discover_performance_dfg checks the
  // frame's columns before the lazy adapter checks the aggregation name, so
  // a typed (or gapped) activity column of the Polars copy raises its
  // check_pandas_dataframe_columns message first.
  if (options.frame_backend == DfgStatisticalOptions::FrameBackend::kPolars && options.dataframe_arithmetic &&
      options.frame_check_error.empty())
    if (const auto keyed = frame_keyed_activities(log, options.activity_attribute))
      if (const auto error = frame_activity_column_error(*keyed); !error.empty())
        throw std::invalid_argument(error);
  check_polars_frame_aggregation(options);
  auto result = discover_dfg_statistics_unselected(log, options);
  if (!options.start_timestamp_attribute.empty()) {
    // Round IT: the EventLog variant's selection (convert_to_event_log of
    // the frame for an explicit start key, see check_polars_frame_aggregation).
    auto event_log = options;
    event_log.frame_backend = DfgStatisticalOptions::FrameBackend::kNone;
    select_frame_aggregation(result.performance_dfg, event_log);
    return result;
  }
  select_frame_aggregation(result.performance_dfg, options);
  return result;
}

namespace {

// Round IS (observed black-box): the CLEAN and CLEAN_TIME modules select
// the key's column from an upload's frame, so a key no event holds (no
// column of the frame) raises pandas' KeyError there.
void check_frame_key_column(const EventLog& log, const DfgStatisticalOptions& options) {
  const auto& key = options.activity_attribute;
  if (!log.dataframe_columns || key.empty() || key == "concept:name" || activity_alias_key(key)) return;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) {
      if (dfg_event_field_value(event, key)) return;
      for (const auto& attribute : event.attributes)
        if (attribute.key == key) return;
    }
  throw std::invalid_argument("KeyError: \"['" + key + "'] not in index\"");
}

// Whether pm4py's EventLog variant reads an event of `keyed.absent` (the
// pairs at the window, the triples, a case attribute's pairs and nodes of a
// trace holding one of the attributes).
bool legacy_reads_absent(const FrameKeyedActivities& keyed, const EventLog& log,
                         const DfgStatisticalOptions& options) {
  for (std::size_t t = 0; t < keyed.absent.size(); ++t) {
    const auto& absent = keyed.absent[t];
    const auto size = absent.size();
    std::vector<bool> read(size, false);
    const auto pairs = [&](std::size_t window) {
      for (std::size_t i = window; i < size; ++i) read[i - window] = read[i] = true;
    };
    switch (options.variant) {
      case DfgStatisticalVariant::kNative: pairs(options.window); break;
      case DfgStatisticalVariant::kPerformance: pairs(1); break;
      case DfgStatisticalVariant::kFrequencyTriples:
        if (size >= 3) read.assign(size, true);
        break;
      case DfgStatisticalVariant::kCaseAttributes: {
        const auto& trace = log.traces[t];
        bool holds = false;
        for (const auto& name : options.case_attributes) {
          if (name == "concept:name" && (trace.case_id_attribute || trace.has_case_id())) holds = true;
          for (const auto& entry : trace.attributes) holds = holds || entry.key == name;
        }
        if (!holds) break;
        if (options.return_node_attributes) read.assign(size, true);
        else pairs(1);
        break;
      }
      default: break;
    }
    for (std::size_t e = 0; e < size; ++e)
      if (absent[e] && read[e]) return true;
  }
  return false;
}

// Round JH (observed black-box): convert_to_event_log of an XES upload's
// frame and the frame's groupby key the activities by the objects, so
// classes printed alike (str '1' beside int 1) stay apart: a later class (in
// log order) takes trailing U+001F, which the route's JSON drops.
// `own` marks the events whose object is a class of its own.
void separate_printed_classes(FrameKeyedActivities& keyed, const std::vector<std::vector<bool>>& own) {
  std::unordered_map<std::string, std::string> label_of;
  std::set<std::string> taken;
  std::size_t fresh_objects = 0;
  for (std::size_t t = 0; t < keyed.log.traces.size(); ++t)
    for (std::size_t e = 0; e < keyed.log.traces[t].events.size(); ++e) {
      auto& activity = keyed.log.traces[t].events[e].activity;
      const bool alone = t < own.size() && e < own[t].size() && own[t][e];
      const char kind = alone ? 'O' : keyed.missing[t][e] ? 'M' : keyed.types[t][e].empty() ? 'T' : 'N';
      const auto [it, fresh] = label_of.try_emplace(
          kind + std::string(1, '\0') + (alone ? std::to_string(fresh_objects++) : activity), activity);
      if (fresh)
        while (!taken.insert(it->second).second) it->second += '\x1f';
      activity = it->second;
    }
}

// Round JH (observed black-box): an XES upload's log and frame shapes read
// convert_to_event_log of read_xes' frame; a key no column holds is absent
// from every event, so the EventLog variants raise KeyError where they read
// an event (legacy_reads_absent), and give empty models otherwise.
std::optional<FrameKeyedActivities> absent_xes_frame_key(const EventLog& log, const DfgStatisticalOptions& options) {
  const auto& key = options.activity_attribute;
  if (!log.dataframe_columns || log.dataframe_columns->csv_text || key.empty() || key == "concept:name" ||
      activity_alias_key(key))
    return std::nullopt;
  if (options.variant != DfgStatisticalVariant::kNative && options.variant != DfgStatisticalVariant::kFrequencyTriples &&
      options.variant != DfgStatisticalVariant::kCaseAttributes)
    return std::nullopt;
  FrameKeyedActivities keyed;
  for (const auto& trace : log.traces) {
    for (const auto& event : trace.events) {
      if (dfg_event_field_value(event, key)) return std::nullopt;
      for (const auto& attribute : event.attributes)
        if (attribute.key == key) return std::nullopt;
    }
    keyed.absent.emplace_back(trace.events.size(), true);
  }
  keyed.any_absent = true;
  return keyed;
}

DfgStatisticalAnalysis discover_dfg_statistics_unselected(
    const EventLog& log, const DfgStatisticalOptions& options) {
  if (const auto absent = absent_xes_frame_key(log, options)) {
    if (legacy_reads_absent(*absent, log, options))
      throw std::invalid_argument("KeyError: '" + options.activity_attribute + "'");
    DfgStatisticalAnalysis empty;
    empty.variant = options.variant;
    return empty;
  }
  // Round IS: a stream session's glued EventLog reads the key's legacy
  // objects (dfg_legacy_objects.hpp; an event without the key or with a
  // dict there keeps the older path).
  if (detail::dfg_legacy_objects())
    if (auto keyed = legacy_keyed_activities(log, options.activity_attribute); keyed && !keyed->any_dict) {
      // trace[i][key] of an event without the key raises KeyError where the
      // variant reads that event (round IS, observed black-box).
      if (keyed->any_absent && legacy_reads_absent(*keyed, log, options))
        throw std::invalid_argument("KeyError: '" + options.activity_attribute + "'");
      if (keyed->non_text) return frame_keyed_dfg_statistics(*keyed, options, &log);
    }
  // pm4py's EventLog variants keyed by a typed column of an upload's frame
  // read its cells as Python objects (round BT).
  if (auto keyed = dfg_frame_keyed(log, options)) {
    const bool event_log_counter = options.variant == DfgStatisticalVariant::kNative ||
                                   options.variant == DfgStatisticalVariant::kFrequencyTriples ||
                                   options.variant == DfgStatisticalVariant::kCaseAttributes;
    if (log.dataframe_columns && !log.dataframe_columns->csv_text &&
        options.frame_backend != DfgStatisticalOptions::FrameBackend::kPolars &&
        options.variant != DfgStatisticalVariant::kPerformance &&
        options.variant != DfgStatisticalVariant::kCleanPolars) {
      // An object column's explicit NaN values are floats of their own
      // (each its own activity of the EventLog counters); its gaps are
      // numpy's one NaN object.
      std::vector<std::vector<bool>> own(keyed->log.traces.size());
      if (event_log_counter && keyed->column == DataFrameColumnType::kObject)
        for (std::size_t t = 0; t < own.size() && t < log.traces.size(); ++t) {
          own[t].assign(keyed->log.traces[t].events.size(), false);
          for (std::size_t e = 0; e < own[t].size() && e < log.traces[t].events.size(); ++e) {
            if (!keyed->missing[t][e]) continue;
            for (const auto& attribute : log.traces[t].events[e].attributes)
              if (attribute.key == options.activity_attribute && !attribute.is_null) {
                const auto cell = python::from_attribute(attribute);
                own[t][e] = cell.kind == python::Scalar::Kind::kFloat && std::isnan(cell.real);
              }
          }
        }
      separate_printed_classes(*keyed, own);
    }
    // convert_to_event_log gives each gap of an upload's float64 column
    // its own NaN object, so pm4py's EventLog counters (native, triples,
    // case attributes) key one node per gap; the frame variants group the
    // column's values (round GT).
    // Round IT (observed black-box): an XES upload's log and frame shapes
    // read convert_to_event_log of read_xes' frame alike.
    if (event_log_counter && log.dataframe_columns) distinct_float_gap_labels(*keyed);
    // A valueless key of an XES upload's object column is None there, one
    // activity apart from the column's NaN gaps.
    if (event_log_counter && log.dataframe_columns && !log.dataframe_columns->csv_text &&
        keyed->column == DataFrameColumnType::kObject)
      for (std::size_t t = 0; t < keyed->log.traces.size() && t < log.traces.size(); ++t)
        for (std::size_t e = 0; e < keyed->log.traces[t].events.size() && e < log.traces[t].events.size(); ++e) {
          if (!keyed->missing[t][e]) continue;
          const EventAttribute* field = nullptr;
          for (const auto& attribute : log.traces[t].events[e].attributes)
            if (attribute.key == options.activity_attribute) field = &attribute;
          if (field && detail::frame_key_is_valueless(detail::frame_key_cell(field, options.activity_attribute)))
            keyed->log.traces[t].events[e].activity = "None";
        }
    return frame_keyed_dfg_statistics(*keyed, options, &log);
  }
  DfgStatisticalAnalysis result;
  result.variant = options.variant;
  if (options.variant == DfgStatisticalVariant::kNative) {
    result.frequency_dfg = discover_frequency_dfg(log, options);
  } else if (options.variant == DfgStatisticalVariant::kFrequencyTriples) {
    result.frequency_triples = discover_frequency_triples(log, options);
  } else if (options.variant == DfgStatisticalVariant::kPerformance) {
    if (options.dataframe_arithmetic && !options.frame_check_error.empty())
      throw std::invalid_argument(options.frame_check_error);
    if (auto error = typed_start_performance_error(log, options)) {
      if (!error->empty()) throw std::invalid_argument(*error);
      return result;
    }
    if (auto frame = frame_start_performance_dfg(log, log, options))
      result.performance_dfg = std::move(*frame);
    else
      result.performance_dfg = discover_performance_dfg(log, options);
  } else if (options.variant == DfgStatisticalVariant::kCaseAttributes) {
    result.case_attributes = discover_case_attribute_dfg(log, options);
  } else if (options.variant == DfgStatisticalVariant::kClean) {
    check_frame_key_column(log, options);
    if (const auto cases = xes_frame_cases(log))
      result.clean = discover_clean_dfg(xes_frame_case_log(log, *cases), options);
    else
      result.clean = discover_clean_dfg(log, options);
    result.frequency_dfg = result.clean.graph;
  } else if (options.variant == DfgStatisticalVariant::kCleanPolars) {
    result.clean = discover_clean_polars_dfg(log, options);
    result.frequency_dfg = result.clean.graph;
  } else if (options.variant == DfgStatisticalVariant::kCleanTime) {
    check_frame_key_column(log, options);
    if (const auto cases = xes_frame_cases(log)) {
      if (!cases->missing_error.empty()) throw std::invalid_argument(cases->missing_error);
      result.clean_time = discover_clean_time_dfg(xes_frame_case_log(log, *cases), options);
    } else {
      result.clean_time = discover_clean_time_dfg(log, options);
    }
  }
  return result;
}

}  // namespace

std::vector<std::string> dfg_variant_activities(const DfgVariantsAnalysis& analysis) {
  std::vector<std::string> out;
  std::set<std::string> seen;
  const auto add = [&](const std::string& activity) {
    if (seen.insert(activity).second) out.push_back(activity);
  };
  const auto add_pair = [&](const DfgActivityPair& pair) {
    add(pair.first);
    add(pair.second);
  };
  for (const auto& named : analysis.statistical) {
    const auto& a = named.analysis;
    for (const auto& [pair, count] : a.frequency_dfg) add_pair(pair);
    for (const auto& [triple, count] : a.frequency_triples) {
      add(std::get<0>(triple));
      add(std::get<1>(triple));
      add(std::get<2>(triple));
    }
    for (const auto& [pair, statistics] : a.performance_dfg) add_pair(pair);
    for (const auto& [pair, attributes] : a.case_attributes.edges) add_pair(pair);
    for (const auto& [activity, attributes] : a.case_attributes.nodes) add(activity);
    for (const auto& [pair, count] : a.clean.graph) add_pair(pair);
    for (const auto& [activity, count] : a.clean.start_activities) add(activity);
    for (const auto& [activity, count] : a.clean.end_activities) add(activity);
    for (const auto& [activity, value] : a.clean_time) add(activity);
  }
  for (const auto& named : analysis.causal)
    for (const auto& [pair, value] : named.analysis.relations) add_pair(pair);
  return out;
}

DfgCausalAnalysis discover_dfg_causality(const DfgFrequency& dfg,
                                          DfgCausalVariant variant) {
  if (variant != DfgCausalVariant::kAlpha &&
      variant != DfgCausalVariant::kHeuristic) {
    throw std::invalid_argument("DFG causal variant is unsupported");
  }
  DfgCausalAnalysis result;
  result.variant = variant;
  if (variant == DfgCausalVariant::kAlpha) {
    for (const auto& [pair, frequency] : dfg) {
      if (frequency == 0) continue;
      const auto reverse = dfg.find({pair.second, pair.first});
      if (reverse == dfg.end() || reverse->second == 0) {
        result.relations[pair] = 1.0;
      }
    }
    return result;
  }

  const auto causal_strength = [](std::uint64_t frequency,
                                  std::uint64_t reverse_frequency) {
    // Keep the arithmetic in the integer domain until the final conversion.
    // In particular, converting two adjacent values near 2^64 to double
    // first would erase their one-count difference.
    const bool negative = frequency < reverse_frequency;
    const std::uint64_t difference =
        negative ? reverse_frequency - frequency
                 : frequency - reverse_frequency;

    // The denominator is frequency + reverse_frequency + 1. It can need 65
    // bits, so retain the carry separately instead of allowing uint64_t wrap.
    const auto maximum = std::numeric_limits<std::uint64_t>::max();
    const bool sum_carry = frequency > maximum - reverse_frequency;
    const std::uint64_t sum_low = frequency + reverse_frequency;
    const std::uint64_t denominator_low = sum_low + 1;
    const bool denominator_carry = sum_carry || denominator_low == 0;
    const double denominator = denominator_carry
                                   ? std::ldexp(
                                         1.0 +
                                             std::ldexp(
                                                 static_cast<double>(
                                                     denominator_low),
                                                 -64),
                                         64)
                                   : static_cast<double>(denominator_low);
    const double magnitude = static_cast<double>(difference) / denominator;
    return negative ? -magnitude : magnitude;
  };

  for (const auto& [pair, frequency] : dfg) {
    if (result.relations.contains(pair)) continue;
    const auto reverse_pair = DfgActivityPair{pair.second, pair.first};
    const auto reverse = dfg.find(reverse_pair);
    const std::uint64_t reverse_frequency =
        reverse == dfg.end() ? 0 : reverse->second;
    const double strength = causal_strength(frequency, reverse_frequency);
    result.relations[pair] = strength;
    // For self-pairs this intentionally overwrites the same dictionary key,
    // matching Python assignment behavior (the value remains negative zero).
    result.relations[reverse_pair] = -strength;
  }
  return result;
}

}  // namespace minera
