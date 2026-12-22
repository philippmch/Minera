#include "marking_equation_bound.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <utility>

namespace minera::detail {
namespace {

// Larger programs take longer to solve than the search they would guide.
constexpr std::size_t kMostCells = 1'000'000;
// What a token too many or too few costs: a marking the final one cannot be
// reached from gets a bound no search pays.
constexpr double kTokenCost = 1000.0;
constexpr double kDeviationCost = 1.0;
constexpr double kZero = 1e-9;
// How far weights may miss a move's cost; the reader of the bound rounds up
// with a far larger margin.
constexpr double kMostMiss = 1e-8;
constexpr std::size_t kNone = std::numeric_limits<std::size_t>::max();

}  // namespace

MarkingEquationBound::MarkingEquationBound(std::vector<Transition> transitions, std::size_t activities,
                                           std::vector<int> final_marking)
    : transitions_(std::move(transitions)), activities_(activities), final_(std::move(final_marking)) {
  usable_ = rows() + 1 <= kMostCells / (rows() + 1);
  firings_.reserve(transitions_.size());
  for (const auto& transition : transitions_) {
    std::vector<Entry> entries;
    const auto add = [&](std::size_t row, double amount) {
      for (auto& entry : entries)
        if (entry.row == row) {
          entry.amount += amount;
          return;
        }
      entries.push_back({row, amount});
    };
    for (const std::size_t p : transition.inputs) add(p, -1.0);
    for (const std::size_t p : transition.outputs) add(p, 1.0);
    if (transition.activity) add(final_.size() + *transition.activity, 1.0);
    std::erase_if(entries, [](const Entry& entry) { return entry.amount == 0.0; });
    firings_.push_back(std::move(entries));
  }
}

// The variables: the firings of each transition, free of cost, and for each
// row what it is off by, the missing tokens of a place or the deviations of
// an activity. Those come with their opposite (tokens too many, deviations
// the other way), the same column negated at the same cost: `turned` says
// which of the two a program holds. Only their columns are stored, as the
// inverse of the basis; a transition touches few rows and is read from them.
double MarkingEquationBound::cost_of(std::size_t row) const {
  return row < final_.size() ? kTokenCost : kDeviationCost;
}

std::vector<double> MarkingEquationBound::prices(const Program& program) const {
  const double* const reduced = program.cells.data() + rows() * (rows() + 1);
  std::vector<double> prices(rows());
  for (std::size_t r = 0; r < rows(); ++r)
    prices[r] = program.turned[r] ? reduced[r] - cost_of(r) : cost_of(r) - reduced[r];
  return prices;
}

double MarkingEquationBound::reduced_cost(std::size_t transition, const std::vector<double>& prices) const {
  double cost = 0.0;
  for (const auto& entry : firings_[transition]) cost -= prices[entry.row] * entry.amount;
  return cost;
}

// A row's column gives way to its opposite.
void MarkingEquationBound::turn(Program& program, std::size_t row) const {
  const std::size_t width = rows() + 1;
  double* cell = program.cells.data() + row;
  for (std::size_t r = 0; r < rows(); ++r, cell += width) *cell = -*cell;
  *cell = 2.0 * cost_of(row) - *cell;
  program.turned[row] ^= 1;
}

// The column takes the row's place in the basis.
void MarkingEquationBound::enter(Program& program, std::size_t row, std::size_t column) const {
  const std::size_t height = rows(), width = height + 1;
  const auto line = [&](std::size_t r) { return program.cells.data() + r * width; };
  // The column as the basis sees it, its reduced cost last.
  static thread_local std::vector<double> amounts;
  amounts.assign(height + 1, 0.0);
  if (column < firings_.size()) {
    for (const auto& entry : firings_[column]) {
      const double by = program.turned[entry.row] ? -entry.amount : entry.amount;
      for (std::size_t r = 0; r < height; ++r) amounts[r] += line(r)[entry.row] * by;
    }
    amounts[height] = reduced_cost(column, prices(program));
  } else {
    for (std::size_t r = 0; r <= height; ++r) amounts[r] = line(r)[column - firings_.size()];
  }
  double* const pivot = line(row);
  const double scale = 1.0 / amounts[row];
  static thread_local std::vector<std::size_t> filled;
  filled.clear();
  for (std::size_t j = 0; j < width; ++j)
    if (pivot[j] != 0.0) {
      pivot[j] *= scale;
      filled.push_back(j);
    }
  for (std::size_t r = 0; r <= height; ++r) {
    double* const other = line(r);
    const double factor = amounts[r];
    if (r == row || factor == 0.0) continue;
    // Straight through a row mostly filled: several cells at a time.
    if (filled.size() > width / 4)
      for (std::size_t j = 0; j < width; ++j) other[j] -= factor * pivot[j];
    else
      for (const std::size_t j : filled) other[j] -= factor * pivot[j];
  }
  if (column >= firings_.size())  // a column of the basis: one, and zeros
    for (std::size_t r = 0; r <= height; ++r) line(r)[column - firings_.size()] = r == row ? 1.0 : 0.0;
  program.basis[row] = column;
  ++program.steps;
}

std::optional<MarkingEquationBound::Program> MarkingEquationBound::start(const std::vector<int>& marking) const {
  if (!usable_) return std::nullopt;
  const std::size_t firings = firings_.size(), places = final_.size(), height = rows(), width = height + 1;
  Program program;
  program.cells.assign((height + 1) * width, 0.0);
  program.turned.assign(height, 0);
  program.basis.resize(height);
  const auto line = [&](std::size_t row) { return program.cells.data() + row * width; };
  // Nothing fires yet: every token is missing or too many.
  for (std::size_t r = 0; r < height; ++r) {
    const int missing = r < places ? final_[r] - marking[r] : 0;
    program.turned[r] = missing < 0;
    program.basis[r] = firings + r;
    line(r)[r] = 1.0;
    line(r)[height] = std::abs(missing);
  }

  const std::size_t steepest = 20 * height;  // then the first column that gains, which cannot cycle
  std::vector<double> amounts(height);
  for (std::size_t round = 0;; ++round) {
    if (round == 2 * steepest) return std::nullopt;
    const double* const reduced = line(height);
    const auto price = prices(program);
    std::size_t entering = kNone;
    bool opposite = false;
    double best = -kZero;
    const auto done = [&] { return round >= steepest && entering != kNone; };
    for (std::size_t t = 0; t < firings && !done(); ++t)
      if (const double cost = reduced_cost(t, price); cost < best) best = cost, entering = t;
    for (std::size_t r = 0; r < height && !done(); ++r) {
      if (reduced[r] < best) best = reduced[r], entering = firings + r, opposite = false;
      if (2.0 * cost_of(r) - reduced[r] < best)
        best = 2.0 * cost_of(r) - reduced[r], entering = firings + r, opposite = true;
    }
    if (entering == kNone) break;
    if (opposite) turn(program, entering - firings);
    std::fill(amounts.begin(), amounts.end(), 0.0);
    if (entering < firings) {
      for (const auto& entry : firings_[entering])
        for (std::size_t r = 0; r < height; ++r)
          amounts[r] += line(r)[entry.row] * (program.turned[entry.row] ? -entry.amount : entry.amount);
    } else {
      for (std::size_t r = 0; r < height; ++r) amounts[r] = line(r)[entering - firings];
    }
    std::size_t leaving = kNone;
    double least = std::numeric_limits<double>::infinity();
    for (std::size_t r = 0; r < height; ++r) {
      if (amounts[r] <= kZero) continue;
      const double ratio = line(r)[height] / amounts[r];
      if (leaving == kNone || ratio < least - kZero ||
          (ratio <= least + kZero && program.basis[r] < program.basis[leaving])) {
        least = std::min(least, ratio);
        leaving = r;
      }
    }
    if (leaving == kNone) return std::nullopt;
    enter(program, leaving, entering);
  }
  program.steps = 0;
  return program;
}

std::optional<MarkingEquationBound::Weights> MarkingEquationBound::solve(const std::vector<int>& marking,
                                                                         const std::vector<std::uint32_t>& events,
                                                                         Program& program) const {
  const std::size_t firings = firings_.size(), places = final_.size(), height = rows(), width = height + 1;
  const auto line = [&](std::size_t row) { return program.cells.data() + row * width; };
  // The solution of the new right-hand side, by the inverse of the basis.
  std::vector<std::pair<std::size_t, double>> sides;
  for (std::size_t r = 0; r < height; ++r) {
    const double amount = r < places ? final_[r] - marking[r] : static_cast<double>(events[r - places]);
    if (amount != 0.0) sides.emplace_back(r, program.turned[r] ? -amount : amount);
  }
  for (std::size_t r = 0; r < height; ++r) {
    double* const row = line(r);
    double amount = 0.0;
    for (const auto& [column, value] : sides) amount += row[column] * value;
    row[height] = amount;
  }
  // The reduced costs still hold; rows below zero leave until none is.
  const double* const reduced = line(height);
  for (std::size_t round = 0;; ++round) {
    if (round == 20 * height) return std::nullopt;
    std::size_t leaving = kNone;
    double lowest = -1e-7;
    for (std::size_t r = 0; r < height; ++r)
      if (line(r)[height] < lowest) lowest = line(r)[height], leaving = r;
    if (leaving == kNone) break;
    const double* const row = line(leaving);
    const auto price = prices(program);
    std::size_t entering = kNone;
    bool opposite = false;
    double least = std::numeric_limits<double>::infinity(), rate = 0.0;
    const auto offer = [&](std::size_t column, double cost, double by, bool turned) {
      const double ratio = std::max(0.0, cost) / by;
      // Of equal ones the largest pivot, for its rounding.
      if (ratio < least - kZero || (ratio <= least + kZero && by > rate + kZero))
        least = std::min(least, ratio), rate = by, entering = column, opposite = turned;
    };
    for (std::size_t t = 0; t < firings; ++t) {
      double amount = 0.0;
      for (const auto& entry : firings_[t])
        amount += row[entry.row] * (program.turned[entry.row] ? -entry.amount : entry.amount);
      if (amount < -kZero) offer(t, reduced_cost(t, price), -amount, false);
    }
    for (std::size_t r = 0; r < height; ++r) {
      if (row[r] < -kZero) offer(firings + r, reduced[r], -row[r], false);
      else if (row[r] > kZero) offer(firings + r, 2.0 * cost_of(r) - reduced[r], row[r], true);
    }
    if (entering == kNone) return std::nullopt;
    if (opposite) turn(program, entering - firings);
    enter(program, leaving, entering);
  }

  auto place = prices(program);
  place.resize(places);
  auto whole = place;
  bool snaps = true;
  for (std::size_t p = 0; p < places; ++p) {
    // Nearly always small fractions; without their rounding they hold exactly.
    whole[p] = std::round(place[p] * 12.0) / 12.0;
    snaps = snaps && std::abs(whole[p] - place[p]) < 1e-6;
  }
  return checked(snaps ? std::move(whole) : std::move(place));
}

// The activity weights that go with the place weights, if no move of any
// trace lowers the bound by more than it costs.
std::optional<MarkingEquationBound::Weights> MarkingEquationBound::checked(std::vector<double> place) const {
  Weights weights{std::move(place), std::vector<double>(activities_, kDeviationCost)};
  for (const auto& transition : transitions_) {
    double change = 0.0;
    for (const std::size_t p : transition.outputs) change += weights.place[p];
    for (const std::size_t p : transition.inputs) change -= weights.place[p];
    if (change > (transition.activity ? kDeviationCost : 0.0) + kMostMiss) return std::nullopt;
    if (transition.activity) {
      double& activity = weights.activity[*transition.activity];
      activity = std::min(activity, -change);
    }
  }
  return weights;
}

}  // namespace minera::detail
