#pragma once

#include "minera/footprints.hpp"

namespace minera {

// prepare_footprints_event_log without the traces' and events' attribute
// lists: the projected activities and cases footprints and the DFG read, at
// a fraction of a big log's size (round KT).
[[nodiscard]] EventLog prepare_footprints_activity_log(const EventLog& log, const FootprintsDiscoveryOptions& options);

namespace detail {

// fp_fitness(discover_trace_footprints(log, options), model,
// check_footprints_trace_extensive(those, model, trace_options)) without
// keeping a footprint and a result per trace: the traces are taken in
// parts, on up to four threads, each part's footprints and results
// flattened, the parts' flattened ones merged (round ME: BPIC 2017's
// 15,930 trace footprints and results were made one after another, kept
// and flattened at the end of the open). Same values and the same first
// error.
[[nodiscard]] FootprintsFitnessSummary trace_footprints_fitness(const EventLog& log,
                                                                const FootprintsDiscoveryOptions& options,
                                                                const Footprint& model,
                                                                const FootprintsTraceExtensiveOptions& trace_options);

}  // namespace detail

}  // namespace minera
