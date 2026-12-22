#pragma once

// Lower bounds on what is left to pay of an alignment at legacy unit costs,
// from the marking equation: the firings still to come must turn the marking
// into the final one, and an activity the log holds y more times and the
// model fires x times more costs at least |x - y|. The dual of that linear
// program gives a weight to each place and activity, and one set of weights
// bounds every state of every trace:
//
//   sum over places of place[p] * (final[p] - marking[p])
//     + sum over the remaining events of activity[a] (1 for an unknown one)
//
// never falls by more than a move costs. So a search solves the program at a
// few states and reads the bound of all others from the weights found there.

#include <cstddef>
#include <cstdint>
#include <optional>
#include <vector>

namespace minera::detail {

class MarkingEquationBound {
 public:
  struct Transition {
    std::optional<std::uint32_t> activity;  // nullopt: silent
    std::vector<std::size_t> inputs, outputs;
  };
  struct Weights {
    std::vector<double> place, activity;
  };

  // A solved program: the inverse of its basis, a row and a column for each
  // place and then each activity, the solution behind each row, and below
  // them the reduced costs. The next state's program differs in its
  // right-hand side only, so it takes a few steps from here.
  struct Program {
    std::vector<double> cells;
    std::vector<std::size_t> basis;  // a transition, or past them a row
    std::vector<char> turned;        // by row: its column stands for its opposite
    std::size_t steps = 0;           // since it was solved from scratch
  };

  MarkingEquationBound() = default;
  MarkingEquationBound(std::vector<Transition> transitions, std::size_t activities, std::vector<int> final_marking);

  // Whether the net is small enough to solve the program within a search.
  [[nodiscard]] bool usable() const { return usable_; }

  // The program of the shortest run from `marking` on, to start from.
  // nullopt when the solver gave up.
  [[nodiscard]] std::optional<Program> start(const std::vector<int>& marking) const;

  // The weights with the best bound at `marking` before `events` (how often
  // each activity is still to come). nullopt when the solver gave up or its
  // weights would not hold everywhere. The same calls from the same program
  // give the same weights.
  [[nodiscard]] std::optional<Weights> solve(const std::vector<int>& marking, const std::vector<std::uint32_t>& events,
                                             Program& program) const;

 private:
  struct Entry {
    std::size_t row = 0;
    double amount = 0.0;
  };

  [[nodiscard]] std::size_t rows() const { return final_.size() + activities_; }
  [[nodiscard]] double cost_of(std::size_t row) const;
  [[nodiscard]] std::vector<double> prices(const Program& program) const;
  [[nodiscard]] double reduced_cost(std::size_t transition, const std::vector<double>& prices) const;
  void turn(Program& program, std::size_t row) const;
  void enter(Program& program, std::size_t row, std::size_t column) const;
  [[nodiscard]] std::optional<Weights> checked(std::vector<double> place) const;

  bool usable_ = false;
  std::vector<Transition> transitions_;
  std::vector<std::vector<Entry>> firings_;  // what one firing adds to each row
  std::size_t activities_ = 0;
  std::vector<int> final_;
};

}  // namespace minera::detail
