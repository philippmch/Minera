// Round LI: a trace the model fits at cost 0, where the free-move walk that
// fires every silent move runs out of states in a region of silent moves
// that cannot help (BPIC 2012 against its Inductive model: 3,789 fitting
// paths left unaligned in the app's 60 s). The walk that fires only the
// silent moves leading to the next step's transitions finds the run at once.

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

// source -tau-> r1 -tau-> ... -tau-> rK -tau-> a -A-> p -B-> sink. Two silent
// choices from the source compete with the chain: a short cut into `a` that
// also leaves a token behind for good (the token replay's shortest route,
// which then does not end in the final marking), and a detour into `width`
// parallel silent steps that never reach the sink: 2^width markings with
// fewer silent moves than the chain.
PetriNet detour_net(std::size_t width, std::size_t chain) {
  PetriNet net;
  net.set_activities({"A", "B"});
  const auto source = net.add_place();
  const auto sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  std::vector<std::size_t> starts;
  for (std::size_t k = 0; k < width; ++k) {
    const auto start = net.add_place();
    const auto end = net.add_place();
    net.add_transition(std::nullopt, {start}, {end});
    starts.push_back(start);
  }
  net.add_transition(std::nullopt, {source}, starts);
  const auto a = net.add_place();
  const auto trap = net.add_place();
  net.add_transition(std::nullopt, {source}, {a, trap});
  std::size_t at = source;
  for (std::size_t k = 0; k < chain; ++k) {
    const auto next = net.add_place();
    net.add_transition(std::nullopt, {at}, {next});
    at = next;
  }
  net.add_transition(std::nullopt, {at}, {a});
  const auto p = net.add_place();
  net.add_transition(0, {a}, {p});
  net.add_transition(1, {p}, {sink});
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

void fitting_run_found_past_a_silent_detour() {
  const auto net = detour_net(16, 18);
  const auto log = log_of({{"A", "B"}, {"A", "B"}, {"B"}});
  AlignmentOptions options;  // legacy unit costs: silent and synchronous moves are free
  options.max_states = 5'000;  // far below the 65,536 markings of the detour
  options.skip_unaligned_variants = true;
  const auto result = check_alignment(log, net, options);
  check(result.computed, "the log aligns");
  check(result.unaligned_variants.empty() || result.unaligned_variants.size() == 1,
        "at most the deviating path is set aside");
  check(result.fitting_traces == 2, "both A, B cases fit");
  bool fitting_variant = false;
  for (const auto& variant : result.variants) {
    if (variant.count != 2) continue;
    fitting_variant = true;
    check(variant.cost == 0.0, "the fitting path costs nothing");
    std::size_t silent = 0, synchronous = 0;
    for (const auto& move : variant.moves) {
      if (move.type == AlignmentMoveType::kSynchronous) ++synchronous;
      else if (move.type == AlignmentMoveType::kModel && move.activity.empty()) ++silent;
    }
    check(synchronous == 2, "A and B are synchronous");
    check(silent == 19, "the run takes the silent chain, not the short cut or the detour");
  }
  check(fitting_variant, "the fitting path is reported");
}

}  // namespace

int main() {
  fitting_run_found_past_a_silent_detour();
  if (failures == 0) std::cout << "round LI guided free walk: ok\n";
  return failures == 0 ? 0 : 1;
}
