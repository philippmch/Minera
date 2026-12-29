#pragma once

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <mutex>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "minera/petri_net.hpp"
#include "parallel_parts.hpp"

namespace minera::detail {

// The discounted distances between one run of a net and every distinct path
// of a log, as the anti- and the multi-alignment ask for them for each run
// they look at (round PS). Steps are numbers, the weights a table, and paths
// that begin alike (they come sorted) share the columns of what they have in
// common; above some 20,000 cells four threads take a part each.
//
// The recurrence is asymmetric: a run's silent step (tau, or a label "tau" or
// n...) costs nothing, one whose label holds "skip" only inside the table and
// only where the run is at least as long as the path.
class DiscountedRunDistances {
 public:
  // `variants` are the distinct paths in lexicographical order.
  DiscountedRunDistances(const PetriNet& net, const std::vector<std::vector<std::string>>& variants, double exponent)
      : exponent_(exponent) {
    std::unordered_map<std::string_view, std::uint32_t> ids;
    const auto id_of = [&](const std::string& label) {
      return ids.emplace(label, static_cast<std::uint32_t>(ids.size())).first->second;
    };
    offsets_.reserve(variants.size() + 1);
    offsets_.push_back(0);
    for (const auto& variant : variants) {
      for (const auto& label : variant) steps_.push_back(id_of(label));
      offsets_.push_back(steps_.size());
      longest_ = std::max(longest_, variant.size());
    }
    for (const auto& transition : net.transitions()) {
      Step step;
      if (transition.activity) {
        const auto& label = net.activities()[*transition.activity];
        step.id = id_of(label);
        step.free = label == "tau" || (!label.empty() && label.front() == 'n');
        step.free_inside = step.free || label.find("skip") != std::string::npos;
      }
      transitions_.push_back(step);
    }
  }

  [[nodiscard]] std::size_t longest() const noexcept { return longest_; }

  // `best` over every path of value(length of the path, its distance from the
  // run `path` of transitions): `better(a, b)` picks one of two values.
  template <class Value, class Better>
  [[nodiscard]] double over_paths(const std::vector<std::size_t>& path, double from, const Value& value,
                                  const Better& better) {
    run_.clear();
    bool skips = false;
    for (const auto transition : path) {
      run_.push_back(transitions_[transition]);
      skips = skips || run_.back().free != run_.back().free_inside;
    }
    for (std::size_t k = weights_.size(); k <= run_.size() + longest_ + 1; ++k)
      weights_.push_back(std::pow(exponent_, -static_cast<double>(k)));
    const std::size_t paths = offsets_.size() - 1;
    const std::size_t cells = (steps_.size() / std::max<std::size_t>(1, paths) + 1) * (run_.size() + 1);
    double best = from;
    std::mutex joined;
    in_parallel_parts(paths, std::max<std::size_t>(1, 20'000 / cells), [&](std::size_t begin, std::size_t end) {
      double part = from;
      const auto look = [&](bool inside, std::size_t least, std::size_t most) {
        walk(begin, end, inside, least, most, [&](std::size_t length, double distance) {
          part = better(part, value(length, distance));
        });
      };
      if (!skips) {
        look(false, 0, longest_);
      } else {
        look(true, 0, run_.size());
        look(false, run_.size() + 1, longest_);
      }
      const std::lock_guard<std::mutex> lock(joined);
      best = better(best, part);
    });
    return best;
  }

 private:
  struct Step {
    std::uint32_t id = std::numeric_limits<std::uint32_t>::max();
    bool free = true, free_inside = true;
  };

  // The paths of [begin, end) whose length is in [least, most]. A column
  // holds the distances of a path's first j steps from each beginning of the
  // run; column j + 1 needs only column j.
  template <class Found>
  void walk(std::size_t begin, std::size_t end, bool inside, std::size_t least, std::size_t most,
            const Found& found) const {
    const std::size_t height = run_.size() + 1;
    std::vector<double> columns((longest_ + 1) * height);
    for (std::size_t i = 1; i < height; ++i) columns[i] = columns[i - 1] + (run_[i - 1].free ? 0.0 : weights_[i - 1]);
    const std::uint32_t* held = nullptr;
    std::size_t held_length = 0;
    for (std::size_t p = begin; p < end; ++p) {
      const std::uint32_t* const steps = steps_.data() + offsets_[p];
      const std::size_t length = offsets_[p + 1] - offsets_[p];
      if (length < least || length > most) continue;
      std::size_t j = 0;
      while (j < held_length && j < length && held[j] == steps[j]) ++j;
      for (; j < length; ++j) {
        const double* const before = columns.data() + j * height;
        double* const column = columns.data() + (j + 1) * height;
        column[0] = before[0] + weights_[j];
        for (std::size_t i = 1; i < height; ++i) {
          const auto& step = run_[i - 1];
          const double edit = weights_[i + j];
          double cell = std::min(before[i] + edit, column[i - 1] + ((inside ? step.free_inside : step.free) ? 0.0 : edit));
          if (step.id == steps[j]) cell = std::min(cell, before[i - 1]);
          column[i] = cell;
        }
      }
      held = steps;
      held_length = length;
      found(length, columns[length * height + height - 1]);
    }
  }

  double exponent_;
  std::size_t longest_ = 0;
  std::vector<std::uint32_t> steps_;
  std::vector<std::size_t> offsets_;
  std::vector<Step> transitions_, run_;
  std::vector<double> weights_;
};

}  // namespace minera::detail
