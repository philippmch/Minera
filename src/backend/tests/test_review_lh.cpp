// Round LH: a net whose cheapest run the uniform-cost preflight cannot price
// within the state bound (many cost-0 silent markings before the first
// visible step) but whose pruned A* retry can, aligns. The pruned A* run is
// the cheapest one, so fitness divides by it instead of a second uniform-cost
// search that ran out of states the same way and left the model "not
// computed" (BPIC 2019 against its Inductive model in the app).

#include "minera/conformance.hpp"

#include <cmath>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// source -A-> p1 -B-> sink, plus a silent branch from the source into ten
// parallel silent steps that never reach the sink: 2^10 markings at cost 0,
// none of which can finish (the marking equation rules them out).
PetriNet dead_region_net(std::size_t width) {
  PetriNet net;
  net.set_activities({"A", "B"});
  const auto source = net.add_place();
  const auto p1 = net.add_place();
  const auto sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.add_transition(0, {source}, {p1});
  net.add_transition(1, {p1}, {sink});
  std::vector<std::size_t> starts;
  for (std::size_t k = 0; k < width; ++k) {
    const auto start = net.add_place();
    const auto end = net.add_place();
    net.add_transition(std::nullopt, {start}, {end});
    starts.push_back(start);
  }
  net.add_transition(std::nullopt, {source}, starts);
  return net;
}

EventLog log_of(const std::vector<std::vector<std::string>>& paths) {
  EventLog log;
  for (const auto& path : paths) {
    Trace trace;
    trace.case_id = "c" + std::to_string(log.traces.size());
    for (const auto& name : path) {
      Event e;
      e.activity = name;
      trace.events.push_back(std::move(e));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void preflight_priced_by_pruned_search() {
  const auto net = dead_region_net(10);
  const auto log = log_of({{"A", "B"}, {"A", "B"}});
  AlignmentOptions options;
  options.max_states = 200;  // below the 1,024 cost-0 markings
  const auto result = check_alignment(log, net, options);
  check(result.computed, "the log aligns");
  check(!result.exhausted, "nothing ran out");
  check(std::abs(result.fitness - 1.0) < 1e-12, "both cases fit");
  check(result.fitting_traces == 2, "two fitting cases");

  // With room for the uniform-cost search the same answer comes back.
  AlignmentOptions roomy;
  const auto plain = check_alignment(log, net, roomy);
  check(plain.computed && std::abs(plain.fitness - result.fitness) < 1e-12,
        "same fitness as an unbounded preflight");

  // The cheapest run prices the deviations too (cost 1 over 1 + 2 moves).
  const auto deviating = log_of({{"A"}});
  const auto priced = check_alignment(deviating, net, roomy);
  check(priced.computed && std::abs(priced.fitness - (1.0 - 1.0 / 3.0)) < 1e-9,
        "a missing step costs a third");
}

}  // namespace

int main() {
  preflight_priced_by_pruned_search();
  if (failures == 0) std::cout << "round LH alignment preflight: ok\n";
  return failures == 0 ? 0 : 1;
}
