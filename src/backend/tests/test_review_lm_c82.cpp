// Round LM-C82: a net of hundreds of steps does not hold the server for minutes.
//
// A log opened by the wrong columns (the status as the case, the order number
// as the step) has a few cases of hundreds of different steps. Its POWL net
// orders them partially, and the search for a run to the final marking solved
// linear programs that take over a minute each. That search stops as at its
// budget once its programs have done a fixed amount of work.

#include "minera/conformance.hpp"
#include "minera/petri_net.hpp"

#include <algorithm>
#include <cassert>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace {

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

// `steps` steps in a random partial order with a place for each pair, and steps
// that do the work of two at once, so that no reduction of the net gets far.
minera::PetriNet partial_order_net(std::uint32_t steps, std::uint32_t followers, std::uint32_t pairs, Lcg random) {
  minera::PetriNet net;
  std::vector<std::vector<std::size_t>> before(steps), after(steps);
  std::vector<std::size_t> begin, end;
  for (std::uint32_t i = 0; i + 1 < steps; ++i)
    for (std::uint32_t k = 0; k < followers; ++k) {
      const auto place = net.add_place();
      after[i].push_back(place);
      before[i + 1 + random.next(std::min<std::uint32_t>(steps - i - 1, 40))].push_back(place);
    }
  for (std::uint32_t i = 0; i < steps; ++i) {
    if (before[i].empty()) before[i].push_back(begin.emplace_back(net.add_place()));
    if (after[i].empty()) after[i].push_back(end.emplace_back(net.add_place()));
  }
  std::vector<std::string> names;
  for (std::uint32_t i = 0; i < steps; ++i) {
    names.push_back("s" + std::to_string(i));
    net.add_transition(i, before[i], after[i]);
  }
  for (std::uint32_t k = 0; k < pairs; ++k) {
    const auto i = random.next(steps), j = (i + 1 + random.next(20)) % steps;
    if (std::any_of(after[i].begin(), after[i].end(), [&](auto p) { return std::count(before[j].begin(), before[j].end(), p) > 0; })) continue;
    auto inputs = before[i], outputs = after[i];
    inputs.insert(inputs.end(), before[j].begin(), before[j].end());
    outputs.insert(outputs.end(), after[j].begin(), after[j].end());
    net.add_transition(i, std::move(inputs), std::move(outputs));
  }
  const auto source = net.add_place(), sink = net.add_place();
  net.add_transition(std::nullopt, {source}, begin);
  net.add_transition(std::nullopt, end, {sink});
  net.set_activities(std::move(names));
  net.set_source(source);
  net.set_sink(sink);
  return net;
}

}  // namespace

int main() {
  // 645 places and 1,171 transitions: minutes before this round, some ten seconds since.
  const auto net = partial_order_net(300, 2, 900, Lcg{82});
  const auto start = std::chrono::steady_clock::now();
  const auto verdict = minera::final_marking_reachability(net);
  const auto seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  std::cout << net.place_count() << " places, " << net.transitions().size() << " transitions: " << seconds << " s\n";
  // Firing every step once in order reaches the end: it is never called unreachable.
  assert(verdict != minera::FinalMarkingReachability::kUnreachable);
  assert(seconds < 240.0);
  // A small net of the same kind is still decided.
  assert(minera::final_marking_reachability(partial_order_net(10, 2, 12, Lcg{82})) ==
         minera::FinalMarkingReachability::kReachable);
}
