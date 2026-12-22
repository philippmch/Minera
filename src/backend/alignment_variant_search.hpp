#pragma once

// check_alignment with another per-variant search in place of its own
// Aligner: the bundle still groups the variants, prices the best-worst cost
// and walks the alignment-based precision, but each variant's moves and
// prefix markings come from the caller's search.
//
// reference_log_alignment uses it for DIJKSTRA_LESS_MEMORY, whose results
// are the pruned search's anyway: the bundle's own optimal search (silent
// moves cost 1) was the slow half and could run past the time limit on a log
// whose every trace fits (round LC: Sepsis against its Inductive model, 77 s
// before, the pruned searches alone about 1 s).

#include "minera/conformance.hpp"
#include "minera/event_log.hpp"
#include "minera/petri_net.hpp"
#include "minera/process_tree.hpp"

#include <functional>
#include <string>
#include <vector>

namespace minera::detail {

struct ExternalVariantOutcome {
  // Stopped by its state or time limit before reaching the final marking.
  bool capped = false;
  double cost = 0.0;
  // Every move in order, the silent model moves included.
  std::vector<AlignmentMove> moves;
  // The model marking right before log event d is consumed (d = 0..len-1)
  // and the final marking at index len, as the Aligner reports them.
  std::vector<std::vector<int>> prefix_markings;
  AlignmentDiagnostics diagnostics;
};

// Called once per distinct variant, possibly from several threads at once.
// trace_options carries the variant's time limit (the per-trace limit cut to
// what is left of the total) and the cancellation callback to poll.
using ExternalVariantSearch = std::function<ExternalVariantOutcome(
    const std::vector<std::string>& names, const AlignmentOptions& trace_options)>;

[[nodiscard]] AlignmentResult check_alignment_with_search(const EventLog& event_log,
                                                          const PetriNet& net,
                                                          const AlignmentOptions& options,
                                                          const ExternalVariantSearch& search);

// check_alignment for a net that was built from `tree`: where the search over
// the net's markings stops at its bounds, or seldom gets through (a net of
// hundreds of steps), the tree's own alignment answers (round MR,
// tree_trace_alignment.hpp).
[[nodiscard]] AlignmentResult check_alignment_of_tree(const EventLog& event_log, const PetriNet& net,
                                                      const ProcessTree& tree,
                                                      const AlignmentOptions& options);

}  // namespace minera::detail
