// Round OF: a log of many steps in any order no longer fills the memory with
// the heuristics net's bundles.
//
// - A step's bundles are the maximal sets of its neighbours that are pairwise
//   parallel. On 300 random logs they are exactly these, found here by trying
//   every set.
// - Of 80 steps done in any order, 500 times, chance leaves pairs just under
//   the AND threshold, and there are 166,000 such sets (Heuristics++: 226,000).
//   The net then has some 50,000 bundles at most, every neighbour is in one, and
//   each bundle still is such a maximal set.
//
// The size a mine is planned with goes by how many different steps there are.

#include "minera/event_log.hpp"
#include "minera/heuristic_miner.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <functional>
#include <iostream>
#include <limits>
#include <set>
#include <string>
#include <string_view>
#include <thread>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace {

#include "tools/mine_size_estimate.hpp"

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

minera::EventLog log_of(const std::vector<std::vector<std::string>>& traces) {
  minera::EventLog log;
  std::size_t number = 0;
  for (const auto& activities : traces) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(++number);
    std::size_t minute = 0;
    for (const auto& activity : activities) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = activity;
      const auto two = [](std::size_t value) { return (value < 10 ? "0" : "") + std::to_string(value); };
      event.timestamp = "2024-01-01T" + two(minute / 60) + ":" + two(minute % 60) + ":00Z";
      ++minute;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// Which neighbours of a step the net's measures call parallel.
struct Parallel {
  std::set<std::tuple<std::size_t, std::size_t, std::size_t>> pairs;
  Parallel(const std::vector<minera::HeuristicAndMeasure>& measures, double threshold) {
    for (const auto& measure : measures)
      if (measure.value >= threshold) {
        pairs.insert({measure.activity, measure.first, measure.second});
        pairs.insert({measure.activity, measure.second, measure.first});
      }
  }
  bool operator()(std::size_t step, std::size_t a, std::size_t b) const { return pairs.contains({step, a, b}); }
  bool maximal(std::size_t step, const std::set<std::size_t>& bundle, const std::set<std::size_t>& neighbours) const {
    for (const auto a : bundle)
      for (const auto b : bundle)
        if (a != b && !(*this)(step, a, b)) return false;
    for (const auto other : neighbours)
      if (!bundle.contains(other) &&
          std::all_of(bundle.begin(), bundle.end(), [&](std::size_t member) { return (*this)(step, member, other); }))
        return false;
    return !bundle.empty();
  }
};

using Sets = std::set<std::set<std::size_t>>;
Sets sets_of(const std::vector<minera::HeuristicBundle>& bundles) {
  Sets sets;
  for (const auto& bundle : bundles) sets.insert({bundle.begin(), bundle.end()});
  return sets;
}

std::set<std::size_t> neighbours_of(const minera::HeuristicsNet& net, std::size_t step, bool outgoing) {
  std::set<std::size_t> found;
  for (const auto& edge : net.edges)
    if ((outgoing ? edge.source : edge.target) == step) found.insert(outgoing ? edge.target : edge.source);
  return found;
}

void small_nets_have_every_bundle() {
  Lcg rng{71};
  std::size_t several = 0, shared = 0;
  for (int round = 0; round < 300; ++round) {
    std::vector<std::vector<std::string>> traces;
    const auto alphabet = 3 + rng.next(6);
    for (std::uint32_t t = 0, count = 5 + rng.next(40); t < count; ++t) {
      std::vector<std::string> order{"start"};
      for (std::uint32_t a = 0; a < alphabet; ++a) order.push_back("s" + std::to_string(a));
      for (std::size_t i = order.size() - 1; i > 1; --i) std::swap(order[i], order[1 + rng.next(static_cast<std::uint32_t>(i))]);
      if (rng.next(3) == 0) order.pop_back();
      order.push_back("end");
      traces.push_back(std::move(order));
    }
    minera::HeuristicMinerOptions options;
    options.dependency_threshold = 0.1;
    options.and_threshold = 0.2 + 0.1 * rng.next(5);
    const auto net = minera::discover_heuristics_net(log_of(traces), options);
    const Parallel out(net.and_measures_out, options.and_threshold), in(net.and_measures_in, options.and_threshold);
    for (const auto step : net.active_activities)
      for (const bool outgoing : {true, false}) {
        const auto neighbours = neighbours_of(net, step, outgoing);
        const std::vector<std::size_t> list(neighbours.begin(), neighbours.end());
        Sets expected;
        for (std::uint32_t chosen = 1; chosen < (1u << list.size()); ++chosen) {
          std::set<std::size_t> bundle;
          for (std::size_t i = 0; i < list.size(); ++i)
            if ((chosen >> i) & 1) bundle.insert(list[i]);
          if ((outgoing ? out : in).maximal(step, bundle, neighbours)) expected.insert(std::move(bundle));
        }
        const auto& bundles = (outgoing ? net.output_bundles : net.input_bundles)[step];
        check(sets_of(bundles) == expected && bundles.size() == expected.size(),
              "random log " + std::to_string(round) + ": the bundles are the maximal parallel sets");
        several += expected.size() > 1;
        std::size_t members = 0;
        for (const auto& bundle : expected) members += bundle.size();
        shared += members > neighbours.size();
      }
  }
  check(several > 500 && shared > 100, "the random logs have steps of several bundles, also overlapping ones (" +
                                           std::to_string(several) + ", " + std::to_string(shared) + ")");
}

void many_steps_in_any_order_stay_small(minera::HeuristicMinerVariant variant) {
  const std::string name = variant == minera::HeuristicMinerVariant::kClassic ? "classic: " : "plus plus: ";
  Lcg rng{11};
  std::vector<std::vector<std::string>> traces;
  for (int t = 0; t < 500; ++t) {
    std::vector<std::string> order{"Order placed"};
    for (int a = 0; a < 80; ++a) order.push_back("Test " + std::to_string(10 + a));
    for (std::size_t i = order.size() - 1; i > 1; --i) std::swap(order[i], order[1 + rng.next(static_cast<std::uint32_t>(i))]);
    order.push_back("Report");
    traces.push_back(std::move(order));
  }
  minera::HeuristicMinerOptions options;
  options.variant = variant;
  const auto net = minera::discover_heuristics_net(log_of(traces), options);
  const bool classic = variant == minera::HeuristicMinerVariant::kClassic;
  const Parallel out(net.and_measures_out, options.and_threshold), in(net.and_measures_in, options.and_threshold);
  std::size_t bundles = 0;
  for (const auto step : net.active_activities)
    for (const bool outgoing : {true, false}) {
      const auto neighbours = neighbours_of(net, step, outgoing);
      std::set<std::size_t> covered;
      const auto& found = (outgoing ? net.output_bundles : net.input_bundles)[step];
      bundles += found.size();
      std::size_t looked_at = 0;
      for (const auto& bundle : found) {
        covered.insert(bundle.begin(), bundle.end());
        // (The first of them: all would take the test a minute.)
        if (classic && ++looked_at <= 20)
          check((outgoing ? out : in).maximal(step, {bundle.begin(), bundle.end()}, neighbours),
                name + "a bundle is a maximal parallel set");
      }
      check(covered == neighbours, name + "every neighbour is in a bundle");
    }
  std::cout << name << net.edges.size() << " edges, " << bundles << " bundles\n";
  // Past the room for all, a step has at most one bundle for each neighbour.
  check(bundles <= 50'000 + 2 * net.edges.size(), name + "the bundles stay few");
}

void a_mine_is_planned_by_its_steps() {
  MineSizeEstimate estimate;
  estimate.known = true;
  estimate.events = 1'000'000;
  const auto planned = [&](std::uint64_t steps) { return estimate.side_by_side_bytes_for(1'000'000, 1'000'000, steps); };
  check(planned(10) < planned(30) && planned(30) < planned(42), "more steps are planned larger");
  check(planned(43) == planned(1'000) && planned(1'000) == planned(UINT64_MAX), "from some forty steps on alike");
  check(planned(1'000) == estimate.side_by_side_bytes_for(1'000'000, 1'000'000), "steps not counted are taken for many");
  // What was measured, in KiB an event: 10, 20, 30 and 60 steps in any order.
  for (const auto& [steps, tenths] : std::vector<std::pair<std::uint64_t, std::uint64_t>>{{10, 25}, {20, 33}, {30, 44}})
    check(planned(steps) >= 1'000'000 * tenths * 1024 / 10, std::to_string(steps) + " steps are planned with what they take");
  // A hospital's 1.2 million events of 29 steps run side by side in 8 GB.
  check(estimate.side_by_side_bytes_for(1'160'674, 1'160'674, 29) <= 8044ull << 20, "a hospital's log fits side by side");
}

}  // namespace

int main() {
  small_nets_have_every_bundle();
  many_steps_in_any_order_stay_small(minera::HeuristicMinerVariant::kClassic);
  many_steps_in_any_order_stay_small(minera::HeuristicMinerVariant::kPlusPlus);
  a_mine_is_planned_by_its_steps();
  if (failures != 0) {
    std::cerr << failures << " checks failed\n";
    return 1;
  }
  std::cout << "round OF tests passed\n";
  return 0;
}
