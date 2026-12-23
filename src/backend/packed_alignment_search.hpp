#pragma once

// The less-memory alignment search at legacy unit costs (a log or a visible
// model move costs 1, synchronous and silent moves nothing) on packed
// markings. It answers move for move what Aligner::align_configured's own
// walk and search answer, counters included; only the time differs.
//
// Those spend nearly all of it copying and hashing one std::vector<int> per
// arc: BPIC 2012 against its Heuristics net aligned 488 of its 4,366 paths
// in the app's minute. Here a marking is a few words (four bits a place),
// each marking is stored once and keeps the list of its successors, and that
// marking graph serves every trace of the log, so a trace mostly follows
// numbers through lists another trace already built.
//
// A trace that stops at the state bound there has no answer to keep, so a
// second search (round MK) looks for its cheapest alignment with a bound on
// what is left to pay (marking_equation_bound.hpp): a few hundred states
// where the first one gave up after 200,000. What that one leaves goes to a
// third (round MS) that meets only the markings right after visible moves.

#include "marking_equation_bound.hpp"
#include "minera/petri_net.hpp"

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <vector>

namespace minera::detail {

class PackedAlignmentSearch {
 public:
  struct Limits {
    std::size_t free_walk = 0;    // states of the walk over the free moves
    std::size_t guided_walk = 0;  // states of the walk firing helpful silents
    std::size_t states = 0;       // expansions of the cost-ordered search
    std::size_t records = 0;      // queued states of the cost-ordered search
    std::function<bool()> stopped;  // out of time, or cancelled
    // Expansions of the search that follows the marking equation once the
    // cost-ordered one stopped at `states` or `records`; 0: none.
    std::size_t guided = 0;
    // Expansions of the search that fires silent moves as late as it can,
    // once the guided one stopped too, or of the guided one again on a net
    // it does not cover; 0: none.
    std::size_t late = 0;
    // When more than `states`: the cost-ordered search's bound once the
    // guided ones have stopped too.
    std::size_t states_at_last = 0;
  };
  enum class StepKind : std::uint8_t { kLog, kModel, kSynchronous };
  struct Step {
    StepKind kind = StepKind::kLog;
    std::uint32_t transition = 0;  // of a model or synchronous move
  };
  struct Outcome {
    bool capped = false;       // stopped by a limit; no steps then
    bool late = false;         // that of the last search, which Limits::late sets
    std::uint32_t cost = 0;
    std::vector<Step> steps;   // silent moves included
    std::vector<std::vector<int>> markings;  // before each step, and the last
    std::size_t visited = 0, queued = 0, arcs = 0, closed = 0;
  };

  PackedAlignmentSearch(const PetriNet& net, const std::vector<int>& initial,
                        const std::vector<int>& final);
  ~PackedAlignmentSearch();
  PackedAlignmentSearch(const PackedAlignmentSearch&) = delete;
  PackedAlignmentSearch& operator=(const PackedAlignmentSearch&) = delete;

  // Whether the net is one this search covers: plain arcs, one per place and
  // transition, and at most kMaxPlaces places.
  [[nodiscard]] bool usable() const { return usable_; }

  // The alignment of one trace of the net's activities (nullopt: an activity
  // the net lacks). nullopt when a place met more tokens than four bits
  // hold or the search outgrew its table; the caller's own search answers
  // then. Safe to call from several
  // threads at once.
  [[nodiscard]] std::optional<Outcome> align(
      const std::vector<std::optional<std::size_t>>& trace, const Limits& limits) const;

  static constexpr std::size_t kMaxPlaces = 4096;

 private:
  class Workspace;
  struct Transition {
    bool silent = false;
    std::uint32_t activity = 0;
    std::vector<std::uint64_t> takes, gives;  // one per place, by word
  };

  [[nodiscard]] std::vector<char> helpful_silents(std::vector<char> targets) const;

  bool usable_ = false;
  bool large_ = false;  // see kLargeNetCells
  std::size_t places_ = 0;
  std::size_t activities_ = 0;
  std::size_t words_ = 0;
  std::vector<Transition> transitions_;
  // Transitions by their first input place; those without inputs apart.
  std::vector<std::vector<std::uint32_t>> waiting_on_;
  std::vector<std::uint32_t> waiting_on_none_;
  std::vector<std::vector<std::size_t>> inputs_, outputs_;
  std::vector<std::uint64_t> initial_, final_;
  std::vector<int> final_tokens_;
  MarkingEquationBound equation_;
  std::optional<MarkingEquationBound::Program> program_;  // of the initial marking

  // Workspaces between calls, with the marking graphs they have built.
  mutable std::mutex mutex_;
  mutable std::vector<std::unique_ptr<Workspace>> idle_;
};

// Whether check_alignment uses the search above (on unless a
// ScopedPackedAlignmentSearch turned it off: tests compare both ways).
[[nodiscard]] bool packed_alignment_search_enabled() noexcept;

class ScopedPackedAlignmentSearch {
 public:
  explicit ScopedPackedAlignmentSearch(bool enabled) noexcept;
  ~ScopedPackedAlignmentSearch();
  ScopedPackedAlignmentSearch(const ScopedPackedAlignmentSearch&) = delete;
  ScopedPackedAlignmentSearch& operator=(const ScopedPackedAlignmentSearch&) = delete;

 private:
  bool previous_;
};

}  // namespace minera::detail
