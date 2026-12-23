#pragma once

#include <cstdint>
#include <optional>
#include <vector>

#include "minera/footprints.hpp"

namespace minera {

// prepare_footprints_event_log without the traces' and events' attribute
// lists: the projected activities and cases footprints and the DFG read, at
// a fraction of a big log's size (round KT).
[[nodiscard]] EventLog prepare_footprints_activity_log(const EventLog& log, const FootprintsDiscoveryOptions& options);

// Round NB: a log's distinct paths, each the first trace that takes it, with
// how many traces do. A trace's footprints follow from its path alone, so
// those of 110,000 cases that take a few thousand paths are made once a path.
struct DistinctFootprintsLog {
  EventLog log;
  std::vector<std::uint64_t> counts;
};

// Of the log prepare_footprints_activity_log would give. Empty where that log
// is needed: another activity key or a case key of its own, an event without
// an activity (that log's pass raises its error), or hardly a path taken twice.
[[nodiscard]] std::optional<DistinctFootprintsLog> prepare_distinct_footprints_log(
    const EventLog& log, const FootprintsDiscoveryOptions& options);

// discover_footprints of the whole log.
[[nodiscard]] Footprint discover_footprints(const DistinctFootprintsLog& distinct,
                                            const FootprintsDiscoveryOptions& options);

namespace detail {

// fp_fitness(discover_trace_footprints(log, options), model,
// check_footprints_trace_extensive(those, model, trace_options)) without
// keeping a footprint and a result per trace: the traces are taken in
// parts, on up to four threads, each part's footprints and results
// flattened, the parts' flattened ones merged (round ME: BPIC 2017's
// 15,930 trace footprints and results were made one after another, kept
// and flattened at the end of the open). Same values and the same first
// error. With `counts` each trace stands for that many (DistinctFootprintsLog).
[[nodiscard]] FootprintsFitnessSummary trace_footprints_fitness(const EventLog& log,
                                                                const FootprintsDiscoveryOptions& options,
                                                                const Footprint& model,
                                                                const FootprintsTraceExtensiveOptions& trace_options,
                                                                const std::vector<std::uint64_t>* counts = nullptr);

}  // namespace detail

}  // namespace minera
