#include "minera/performance.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <stdexcept>
#include <deque>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

#include "minera/frame_dfg.hpp"
#include "minera/timestamp.hpp"
#include "parallel_parts.hpp"
#include "performance_arithmetic.hpp"

namespace minera {
namespace {

// Case-insensitive lifecycle comparison: the XES standard spells the
// transitions lowercase, but real logs (e.g. BPI 2012) ship them uppercase.
bool lifecycle_is(std::string_view value, std::string_view expected) {
  if (value.size() != expected.size()) return false;
  for (std::size_t i = 0; i < value.size(); ++i) {
    if (std::tolower(static_cast<unsigned char>(value[i])) != expected[i]) {
      return false;
    }
  }
  return true;
}

std::uint64_t edge_key(std::size_t source, std::size_t target) {
  return (static_cast<std::uint64_t>(source) << 32U) |
         static_cast<std::uint64_t>(target);
}

}  // namespace

// Sorts a local copy to take the median; an even count averages the two middle
// values.
DurationStats summarize_durations(std::vector<double> durations) {
  DurationStats stats;
  if (durations.empty()) {
    return stats;
  }
  std::sort(durations.begin(), durations.end());
  stats.count = durations.size();
  stats.min = durations.front();
  stats.max = durations.back();
  double total = 0.0;
  for (const double value : durations) {
    total += value;
  }
  stats.total = total;
  stats.mean = total / static_cast<double>(durations.size());
  const std::size_t mid = durations.size() / 2;
  stats.median = durations.size() % 2 == 0
                     ? (durations[mid - 1] + durations[mid]) / 2.0
                     : durations[mid];
  return stats;
}

namespace {

// summarize_durations with the reference performance-DFG arithmetic.
DurationStats summarize_gaps(const std::vector<double>& durations,
                             bool dataframe) {
  DurationStats stats;
  if (durations.empty()) return stats;
  const auto aggregates = detail::aggregate_performance(durations, dataframe);
  stats.count = durations.size();
  stats.total = aggregates.sum;
  stats.mean = aggregates.mean;
  stats.median = aggregates.median;
  stats.min = aggregates.minimum;
  stats.max = aggregates.maximum;
  return stats;
}

// A frame DFG edge's durations: NaN (a NaT start) skipped, as pandas'
// aggregations skip it; only NaN leaves the sum 0 and the rest NaN.
DurationStats summarize_frame_gaps(const std::vector<double>& durations) {
  std::vector<double> present;
  present.reserve(durations.size());
  for (const double value : durations)
    if (!std::isnan(value)) present.push_back(value);
  if (present.empty()) {
    DurationStats stats;
    stats.mean = stats.median = stats.min = stats.max = std::numeric_limits<double>::quiet_NaN();
    return stats;
  }
  return summarize_gaps(present, true);
}

}  // namespace

PerformanceMetrics compute_performance_metrics(
    const EventLog& log,
    const DirectlyFollowsGraph& graph,
    bool dataframe_arithmetic) {
  return compute_performance_metrics(log, graph, dataframe_arithmetic, nullptr);
}

PerformanceMetrics compute_performance_metrics(
    const EventLog& log,
    const DirectlyFollowsGraph& graph,
    bool dataframe_arithmetic,
    const FrameDfgStartOrder* frame_order) {
  // What is measured of some cases in a row. Round OA: a big log's cases are
  // measured in parts on several threads; the aggregates read each list in the
  // cases' order (a sum's last bits hang on it), so the parts' lists are put
  // one after the other.
  struct Measured {
    std::unordered_map<std::uint64_t, std::vector<double>> edge_durations;
    std::map<std::size_t, std::vector<double>> service_durations;
    std::vector<double> case_durations;
    std::vector<ParsedExactTimestamp> case_starts;
  };
  const auto append = [](auto& list, auto& more) {
    if (list.empty()) list = std::move(more);
    else list.insert(list.end(), more.begin(), more.end());
  };
  // Measures `count` items by `measure(measured, begin, end)`, adding to `into`.
  const auto in_parts = [&](Measured& into, std::size_t count, std::size_t per_part, const auto& measure) {
    const std::size_t parts = std::clamp<std::size_t>(count / per_part, 1, 4);
    std::vector<Measured> measured(parts);
    detail::in_parallel_parts(parts, 1, [&](std::size_t first, std::size_t last) {
      for (auto part = first; part < last; ++part)
        measure(measured[part], count * part / parts, count * (part + 1) / parts);
    });
    for (auto& part : measured) {
      for (auto& [edge, durations] : part.edge_durations) append(into.edge_durations[edge], durations);
      for (auto& [activity, durations] : part.service_durations) append(into.service_durations[activity], durations);
      append(into.case_durations, part.case_durations);
      append(into.case_starts, part.case_starts);
    }
  };
  Measured all;
  auto& [edge_durations, service_durations, case_durations, case_starts] = all;
  const auto seconds_between = [&](const ParsedExactTimestamp& start,
                                   const ParsedExactTimestamp& end) {
    // The gap is bounded, not each instant: any two calendar instants (year
    // 1 to 9999) have an exact gap; beyond that, epoch doubles.
    if (const auto gap = detail::exact_gap(start, end))
      return detail::gap_seconds(*gap, dataframe_arithmetic);
    return static_cast<double>(end.seconds) - static_cast<double>(start.seconds) +
           (static_cast<double>(end.nanoseconds) - static_cast<double>(start.nanoseconds)) * 1e-9;
  };

  const auto traces = detail::traces_in_aggregation_order(log, dataframe_arithmetic);
  in_parts(all, traces.size(), 4096, [&](Measured& part, std::size_t begin, std::size_t end) {
    for (std::size_t at = begin; at < end; ++at) {
      const auto& trace = *traces[at];
      std::optional<ParsedExactTimestamp> previous;
      std::size_t previous_activity = 0;
      std::optional<ParsedExactTimestamp> first;
      std::optional<ParsedExactTimestamp> last;
      // Unmatched lifecycle starts per activity, paired first-in-first-out with
      // the activity's next complete (events are time-ordered within a trace).
      std::unordered_map<std::size_t, std::deque<ParsedExactTimestamp>> pending_starts;

      for (const auto& event : trace.events) {
        const auto instant = parse_timestamp_exact(event.timestamp);
        const auto activity = graph.activity_id(event.activity);

        if (instant && activity) {
          if (!first) {
            first = *instant;
          }
          last = *instant;

          if (previous && !frame_order) {
            // Like the reference performance DFG, a backwards step (the trace is
            // not sorted by time) counts as a zero-second gap, max(0, delta).
            const double duration =
                std::max(0.0, seconds_between(*previous, *instant));
            part.edge_durations[edge_key(previous_activity, *activity)].push_back(
                duration);
          }
          previous = *instant;
          previous_activity = *activity;

          if (lifecycle_is(event.lifecycle, "start")) {
            pending_starts[*activity].push_back(*instant);
          } else if (lifecycle_is(event.lifecycle, "complete")) {
            // A complete without a pending start is an atomic observation and
            // contributes no service time, like an untimed event elsewhere.
            auto it = pending_starts.find(*activity);
            if (it != pending_starts.end() && !it->second.empty()) {
              const double duration = seconds_between(it->second.front(), *instant);
              it->second.pop_front();
              if (duration >= 0.0) {
                part.service_durations[*activity].push_back(duration);
              }
            }
          }
        }
      }

      if (first && last) {
        part.case_durations.push_back(seconds_between(*first, *last));
      }
      if (first) {
        part.case_starts.push_back(*first);
      }
    }
  });

  // A start column of no dates fails pm4py's subtraction: no edge timings.
  if (frame_order && frame_order->subtraction_error.empty()) {
    const auto pairs = frame_dfg_pairs(log, *frame_order);
    in_parts(all, pairs.size(), 32'768, [&](Measured& part, std::size_t begin, std::size_t end) {
      for (std::size_t at = begin; at < end; ++at) {
        const auto& pair = pairs[at];
        const auto& events = log.traces[pair.trace].events;
        const auto source = graph.activity_id(events[pair.previous].activity);
        const auto target = graph.activity_id(events[pair.current].activity);
        if (source && target) part.edge_durations[edge_key(*source, *target)].push_back(pair.seconds);
      }
    });
  }

  PerformanceMetrics metrics;
  if (frame_order) metrics.edges_error = frame_order->subtraction_error;
  metrics.timed_traces = case_durations.size();
  metrics.case_duration = summarize_gaps(case_durations, dataframe_arithmetic);

  // Case arrival rate: order the cases by start instant and summarize the
  // gaps between consecutive arrivals.
  std::stable_sort(case_starts.begin(), case_starts.end(),
                   [](const auto& lhs, const auto& rhs) {
                     return lhs.seconds != rhs.seconds
                                ? lhs.seconds < rhs.seconds
                                : lhs.nanoseconds < rhs.nanoseconds;
                   });
  std::vector<double> arrival_gaps;
  if (case_starts.size() > 1) {
    arrival_gaps.reserve(case_starts.size() - 1);
    for (std::size_t i = 1; i < case_starts.size(); ++i) {
      arrival_gaps.push_back(seconds_between(case_starts[i - 1], case_starts[i]));
    }
  }
  metrics.case_arrival = summarize_gaps(arrival_gaps, dataframe_arithmetic);

  // Emit edge timings in the graph's edge order so the two line up by index.
  metrics.edges.reserve(graph.edges().size());
  for (const auto& edge : graph.edges()) {
    EdgePerformance performance;
    performance.source = edge.source;
    performance.target = edge.target;
    const auto it = edge_durations.find(edge_key(edge.source, edge.target));
    if (it != edge_durations.end()) {
      performance.stats = frame_order ? summarize_frame_gaps(it->second)
                                      : summarize_gaps(it->second, dataframe_arithmetic);
    }
    metrics.edges.push_back(std::move(performance));
  }

  // Activity service times, sparse and in activity-id order (the map is
  // ordered): only activities with at least one paired start/complete appear.
  for (auto& [activity, durations] : service_durations) {
    ActivityPerformance performance;
    performance.activity = activity;
    performance.stats = summarize_gaps(durations, dataframe_arithmetic);
    metrics.activity_service.push_back(std::move(performance));
  }

  return metrics;
}

std::vector<DurationStats> compute_variant_durations(
    const EventLog& log,
    const DirectlyFollowsGraph& graph) {
  // Group case throughput times by the trace's activity sequence — the same
  // grouping the directly-follows graph uses for its variants. A sequence is
  // spelled by the numbers of its steps (round OA: a case's names were copied
  // and compared one by one), numbered over the graph's variants: a case with
  // any other step is of no variant.
  std::unordered_map<std::string_view, std::uint32_t> numbers;
  const auto spell = [](std::string& key, std::uint32_t number) {
    for (int byte = 0; byte < 4; ++byte, number >>= 8U) key.push_back(static_cast<char>(number & 0xFFU));
  };
  std::unordered_map<std::string, std::size_t> groups;
  std::vector<std::size_t> group_of;  // per variant of the graph
  group_of.reserve(graph.variants().size());
  std::string key;
  for (const auto& variant : graph.variants()) {
    key.clear();
    for (const auto& activity : variant.activities)
      spell(key, numbers.try_emplace(activity, static_cast<std::uint32_t>(numbers.size())).first->second);
    group_of.push_back(groups.try_emplace(key, groups.size()).first->second);
  }

  // The cases in parts on several threads, each part's durations in the cases'
  // order and put one after the other.
  constexpr std::size_t kNone = std::numeric_limits<std::size_t>::max();
  std::vector<std::size_t> group(log.traces.size(), kNone);
  std::vector<double> duration(log.traces.size());
  detail::in_parallel_parts(log.traces.size(), 4096, [&](std::size_t begin, std::size_t end) {
    std::string sequence;
    for (std::size_t t = begin; t < end; ++t) {
      const auto& events = log.traces[t].events;
      if (events.empty()) continue;
      sequence.clear();
      bool known = true;
      for (const auto& event : events) {
        const auto number = numbers.find(event.activity);
        if (!(known = number != numbers.end())) break;
        spell(sequence, number->second);
      }
      if (!known) continue;
      const auto found = groups.find(sequence);
      if (found == groups.end()) continue;
      // From the first event with a time to the last one with a time.
      std::optional<double> first, last;
      for (std::size_t e = 0; e < events.size() && !first; ++e) first = parse_timestamp(events[e].timestamp);
      if (!first) continue;
      for (std::size_t e = events.size(); e-- > 0 && !last;) last = parse_timestamp(events[e].timestamp);
      group[t] = found->second;
      duration[t] = *last - *first;
    }
  });
  std::vector<std::vector<double>> durations(groups.size());
  for (std::size_t t = 0; t < group.size(); ++t)
    if (group[t] != kNone) durations[group[t]].push_back(duration[t]);

  // Emit aligned to the graph's variant order so a caller can zip the two.
  std::vector<DurationStats> result;
  result.reserve(graph.variants().size());
  for (const auto of : group_of) result.push_back(summarize_durations(durations[of]));
  return result;
}

}  // namespace minera
