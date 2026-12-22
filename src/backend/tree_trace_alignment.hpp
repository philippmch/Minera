#pragma once

// The cheapest alignment of a trace with a process tree at unit costs (a log
// move and a visible model move cost 1, synchronous and silent moves
// nothing), by dynamic programming over the tree instead of a search over
// the markings of its net (round MR).
//
// Everything but a parallel node reads the trace left to right like an
// automaton. The branches of a parallel node share no activity (the trees
// the Inductive miner finds name each once), so every branch is aligned with
// its own events alone and their costs add up. A model of 400 steps with
// fifty branches side by side takes milliseconds a trace, where the net has
// more markings than any search visits.

#include "minera/process_tree.hpp"

#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <vector>

namespace minera::detail {

class TreeTraceAligner {
 public:
  static constexpr std::uint32_t kNoEvent = 0xffffffffu;
  // A visible move of the model: synchronous with the trace's event `event`,
  // or a model move (kNoEvent).
  struct Move {
    std::size_t activity = 0;
    std::uint32_t event = kNoEvent;
  };
  struct Alignment {
    std::size_t cost = 0;
    std::vector<Move> run;  // in the model's order; events ascend
  };

  explicit TreeTraceAligner(const ProcessTree& tree);
  ~TreeTraceAligner();
  TreeTraceAligner(const TreeTraceAligner&) = delete;
  TreeTraceAligner& operator=(const TreeTraceAligner&) = delete;

  // False for a tree with an inclusive choice, an interleaving or an activity
  // on two branches of a parallel node.
  [[nodiscard]] bool usable() const;
  // `trace` holds indexes into tree.activities(); nullopt is an activity the
  // tree lacks. nullopt when the work would exceed a few seconds. Safe to
  // call from several threads at once.
  [[nodiscard]] std::optional<Alignment> align(const std::vector<std::optional<std::size_t>>& trace) const;

 private:
  struct Model;
  std::unique_ptr<const Model> model_;
};

}  // namespace minera::detail
