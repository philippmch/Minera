#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "minera/event_log.hpp"

namespace minera {

// Select traces containing (or, when positive is false, not containing) an
// adjacent predecessor/successor pair.  When either elapsed-time bound is
// supplied, the pair's elapsed time is measured as successor minus
// predecessor in seconds and compared inclusively with the bounds.
//
// Leaving both bounds unset gives the ordinary, non-performance adjacent-path
// predicate.  Bounds are optional so zero is a meaningful lower or upper
// bound.  A matching pair must have two parseable timestamps when a bound is
// active; malformed timestamps are reported rather than silently ignored.
struct AdjacentPathFilterOptions {
  std::string predecessor;
  std::string successor;
  // Empty, "activity", and "concept:name" use Event::activity. Any other
  // key is looked up only among generic event attributes.
  std::string activity_attribute;
  // Empty, "timestamp", and "time:timestamp" use Event::timestamp. Any
  // other key is looked up only among generic event attributes.
  std::string timestamp_attribute;
  std::optional<double> min_elapsed_seconds;
  std::optional<double> max_elapsed_seconds;
  // Round LM-C11: weekly working slots (seconds from Monday 00:00, start <
  // end <= 604800) the elapsed-time bounds count in, each timestamp read on
  // its own written offset ("waits over 1 working day"). Empty: calendar time.
  std::vector<std::pair<double, double>> working_slots;
  // Round LM-C42: the step-start column the elapsed-time bounds count to: the
  // wait runs from the predecessor's end to the successor's start (a start
  // that reads as no time or lies after its own end counts as that end; a
  // start before the predecessor's end waits 0), as Timing and the Process
  // map measure waits on a log with a start column. Empty: end to end.
  std::string successor_start_key;
  bool start_day_first = false;
  bool positive = true;
  // Round LM-C128: days off within the slots (see working_seconds_between).
  std::vector<std::int64_t> working_days_off;
};

using PathFilterOptions = AdjacentPathFilterOptions;
using AdjacentPathPerformanceFilterOptions = AdjacentPathFilterOptions;

// Filters a log by an adjacent path, preserving log/trace/event attributes and
// input order.  Traces remain in their original order, as do events in each
// retained trace.
[[nodiscard]] EventLog filter_adjacent_path(
    const EventLog& event_log, const AdjacentPathFilterOptions& options);

[[nodiscard]] EventLog filter_adjacent_path_event_log(
    const EventLog& event_log, const AdjacentPathFilterOptions& options);

[[nodiscard]] EventLog filter_adjacent_path_performance(
    const EventLog& event_log, const AdjacentPathFilterOptions& options);

[[nodiscard]] EventLog filter_adjacent_path_performance_event_log(
    const EventLog& event_log, const AdjacentPathFilterOptions& options);

// Compatibility noun-first aliases.
[[nodiscard]] inline EventLog adjacent_path_filter(
    const EventLog& event_log, const AdjacentPathFilterOptions& options) {
  return filter_adjacent_path(event_log, options);
}

[[nodiscard]] inline EventLog path_filter(
    const EventLog& event_log, const AdjacentPathFilterOptions& options) {
  return filter_adjacent_path(event_log, options);
}

}  // namespace minera
