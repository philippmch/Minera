// Round LM-B: discovery that finishes while the user waits.
//
// - The ILP Miner solved each causal pair's LP in its primal form: one row per
//   distinct trace prefix (thousands on a real log) against twice as many
//   variables as activities. On the receipt log (1,434 cases) that took over
//   20 minutes and on Sepsis over 10. The pair LPs now go through their dual,
//   whose tableau has one row per variable, and fall back to the primal solve
//   when the recovered point does not check out. The places stay optimal
//   roundings of the same LPs.
// - The Genetic Miner replays only the individuals it has not scored in the
//   previous generation and spreads the new ones over a few threads. The
//   result, the fitness and the evaluation count stay the same; the
//   max_states budget still counts every candidate.

#include "minera/genetic_miner.hpp"
#include "minera/ilp_reference.hpp"
#include "minera/json_export.hpp"

#include <chrono>
#include <cstdint>
#include <iostream>
#include <string>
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

// A claims-like log: register, then a loop of checks in varying order, a
// decision, an optional payment and a close. Lengths vary, so the log has
// many distinct prefixes (the primal LP's rows).
std::vector<std::vector<std::string>> varied_traces(std::size_t count) {
  std::uint64_t state = 12345;
  const auto next = [&state](std::uint64_t bound) {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return (state >> 33) % bound;
  };
  const std::vector<std::string> checks = {"check docs", "check history", "call customer",
                                           "ask expert", "inspect site"};
  std::vector<std::vector<std::string>> traces;
  for (std::size_t i = 0; i < count; ++i) {
    std::vector<std::string> trace = {"register"};
    const auto rounds = 1 + next(5);
    for (std::uint64_t r = 0; r < rounds; ++r) trace.push_back(checks[next(checks.size())]);
    if (next(3) == 0) trace.push_back("reopen"), trace.push_back(checks[next(checks.size())]);
    trace.push_back(next(4) == 0 ? "reject" : "accept");
    if (trace.back() == "accept" && next(2) == 0) trace.push_back("pay");
    trace.push_back("close");
    traces.push_back(std::move(trace));
  }
  return traces;
}

EventLog as_log(const std::vector<std::vector<std::string>>& traces) {
  EventLog log;
  std::size_t order = 0;
  for (std::size_t i = 0; i < traces.size(); ++i) {
    Trace trace;
    trace.case_id = "c" + std::to_string(i);
    for (std::size_t j = 0; j < traces[i].size(); ++j) {
      Event event;
      event.case_id = trace.case_id;
      event.activity = traces[i][j];
      event.timestamp = "2020-01-01T00:00:" + std::string(j < 10 ? "0" : "") + std::to_string(j) + "Z";
      event.input_order = order++;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void ilp_on_many_prefixes() {
  const auto traces = varied_traces(600);
  const auto started = std::chrono::steady_clock::now();
  const auto net = reference_ilp_net(traces);
  const double seconds =
      std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
  check(seconds < 20.0, "ILP on 600 varied traces finishes in seconds, took " + std::to_string(seconds));
  check(!net.places.empty(), "ILP finds places");
  bool linked = true;
  for (const auto& place : net.places)
    if (place.name != "source" && place.name != "sink" && (place.inputs.empty() || place.outputs.empty()))
      linked = false;
  check(linked, "every inner ILP place has a producer and a consumer");

  // Same net when solved twice (the dual path is deterministic).
  const auto again = reference_ilp_net(traces);
  bool same = again.places.size() == net.places.size();
  for (std::size_t i = 0; same && i < net.places.size(); ++i)
    same = again.places[i].inputs == net.places[i].inputs && again.places[i].outputs == net.places[i].outputs;
  check(same, "ILP is deterministic");

  // A small log whose pairs have unique optima keeps its exact places: the
  // sequence a -> b -> c gives one place per step.
  const auto chain = reference_ilp_net(std::vector<std::vector<std::string>>{{"a", "b", "c"}, {"a", "b", "c"}});
  std::size_t steps = 0;
  for (const auto& place : chain.places)
    if (place.inputs.size() == 1 && place.outputs.size() == 1) ++steps;
  check(steps >= 2, "sequence keeps its places");

  // Every pair's place is an optimal rounding of that pair's LP, for a
  // handful of pairs (the check solves each LP the slow way).
  const auto pairs = reference_ilp_causal_pairs(traces);
  const auto small = varied_traces(40);
  const auto small_net = reference_ilp_net(small);
  const auto small_pairs = reference_ilp_causal_pairs(small);
  check(!pairs.empty() && !small_pairs.empty(), "causal pairs found");
  std::size_t checked = 0;
  for (const auto& place : small_net.places) {
    if (place.name == "source" || place.name == "sink" || checked >= 6) continue;
    bool optimal = false;
    for (const auto& pair : small_pairs)
      if (reference_ilp_rounding_is_optimal(small, {}, pair, place.inputs, place.outputs)) {
        optimal = true;
        break;
      }
    check(optimal, "place " + place.name + " is an optimal rounding of a pair LP");
    ++checked;
  }
}

void genetic_same_with_threads() {
  const auto log = as_log(varied_traces(200));
  GeneticMinerOptions options;
  options.population_size = 160;  // enough new individuals per generation for helper threads
  options.generations = 6;
  options.max_states = 100000;
  const auto first = mine_genetic(log, options);
  const auto second = mine_genetic(log, options);
  check(genetic_miner_json(first) == genetic_miner_json(second), "genetic result is deterministic");
  check(first.diagnostics.candidates_evaluated == 160 * (first.diagnostics.generations_completed + 1),
        "every candidate of every generation counts, got " +
            std::to_string(first.diagnostics.candidates_evaluated));
  check(first.diagnostics.best_fitness > 0.0, "genetic finds a fitting individual");

  options.max_states = 250;
  const auto bounded = mine_genetic(log, options);
  check(bounded.diagnostics.exhausted, "budget below the search stops it");
  check(bounded.diagnostics.candidates_evaluated == 250, "budget counts candidates exactly, got " +
                                                             std::to_string(bounded.diagnostics.candidates_evaluated));
}

}  // namespace

int main() {
  ilp_on_many_prefixes();
  genetic_same_with_threads();
  if (failures != 0) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LM-B tests passed\n";
  return 0;
}
