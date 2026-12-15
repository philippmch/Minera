// Round LC: alignments of logs whose traces fit a model with much concurrency
// and many skips. With legacy unit costs a fitting trace takes the token
// replay's firings (or a short walk over the free moves) instead of the
// cost-ordered search, which visited every free state first; with standard
// costs the less-memory search no longer runs the bundle's own optimal
// search before the reference's pruned one.

#include "minera/conformance.hpp"
#include "minera/petri_trace_alignment.hpp"

#include <algorithm>
#include <cassert>
#include <chrono>
#include <cstdio>
#include <iostream>
#include <map>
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

// source -> split -> K branches, each "a_i" or a skip -> join -> sink, and a
// redo loop around the whole block (a silent back transition). Free states
// for a fitting trace: every subset of finished branches at every position.
PetriNet optional_block(std::size_t branches) {
  PetriNet net;
  std::vector<std::string> names;
  for (std::size_t i = 0; i < branches; ++i) names.push_back("a" + std::to_string(i));
  names.push_back("end");
  net.set_activities(names);
  const auto source = net.add_place();
  const auto start = net.add_place();
  const auto done = net.add_place();
  const auto sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  std::vector<std::size_t> ins, outs;
  for (std::size_t i = 0; i < branches; ++i) {
    ins.push_back(net.add_place());
    outs.push_back(net.add_place());
  }
  net.add_transition(std::nullopt, {source}, {start});
  net.add_transition(std::nullopt, {start}, ins);
  for (std::size_t i = 0; i < branches; ++i) {
    net.add_transition(i, {ins[i]}, {outs[i]});
    net.add_transition(std::nullopt, {ins[i]}, {outs[i]});
  }
  net.add_transition(std::nullopt, outs, {done});
  net.add_transition(std::nullopt, {done}, {start});  // redo
  net.add_transition(branches, {done}, {sink});
  return net;
}

EventLog log_of(const std::vector<std::vector<std::string>>& traces) {
  EventLog log;
  for (const auto& labels : traces) {
    Trace trace;
    trace.case_id = "c" + std::to_string(log.traces.size());
    for (const auto& label : labels) {
      Event event;
      event.activity = label;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// Every move in order fires from the initial marking to the final one, the
// synchronous ones on the trace's events in order.
bool replays(const PetriNet& net, const VariantAlignment& variant) {
  std::vector<int> marking(net.place_count(), 0);
  marking[net.source()] = 1;
  std::size_t position = 0;
  for (const auto& move : variant.complete_moves) {
    if (move.type == AlignmentMoveType::kLog) {++position; continue;}
    if (move.transition >= net.transitions().size()) return false;
    const auto& transition = net.transitions()[move.transition];
    if (!petri_transition_enabled(transition, marking)) return false;
    fire_petri_transition(transition, marking);
    if (move.type == AlignmentMoveType::kSynchronous) {
      if (position >= variant.activities.size() || variant.activities[position] != move.activity) return false;
      ++position;
    }
  }
  std::vector<int> final_marking(net.place_count(), 0);
  final_marking[net.sink()] = 1;
  return position == variant.activities.size() && marking == final_marking;
}

}  // namespace

int main() {
  const auto net = optional_block(12);
  // Fitting traces: branches in several orders and subsets, some through the
  // redo loop; one deviating trace (an activity the model lacks) and one
  // whose block is cut short (a missing "end").
  std::vector<std::vector<std::string>> traces;
  for (std::size_t n = 0; n < 40; ++n) {
    std::vector<std::string> trace;
    for (std::size_t i = 0; i < 12; ++i)
      if ((n * 7 + i * 3) % 5 != 0) trace.push_back("a" + std::to_string((i * (n % 5 + 1)) % 12));
    std::vector<std::string> unique;
    for (const auto& label : trace)
      if (std::find(unique.begin(), unique.end(), label) == unique.end()) unique.push_back(label);
    if (n % 4 == 0) {  // a second round through the redo loop
      const auto again = unique;
      unique.insert(unique.end(), again.begin(), again.begin() + std::min<std::size_t>(3, again.size()));
    }
    unique.push_back("end");
    traces.push_back(unique);
  }
  traces.push_back({"a1", "zz", "a2", "end"});
  traces.push_back({"a3", "a4"});
  const auto log = log_of(traces);

  // Legacy unit costs (the app's default): every fitting trace aligns at cost
  // 0 with a run that really replays, within a few seconds.
  {
    AlignmentOptions options;
    options.max_total_time_seconds = 60.0;
    const auto started = std::chrono::steady_clock::now();
    const auto result = check_alignment(log, net, options);
    const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
    check(result.computed, "legacy: the alignment is computed");
    check(seconds < 30.0, "legacy: aligned in " + std::to_string(seconds) + " s");
    std::size_t fitting = 0;
    for (const auto& variant : result.variants) {
      check(replays(net, variant), "legacy: the alignment of a variant replays from start to end");
      if (variant.cost == 0.0) fitting += variant.count;
    }
    check(fitting == traces.size() - 2, "legacy: every trace but the two deviating ones fits (" +
                                            std::to_string(fitting) + ")");
    check(result.fitting_traces == traces.size() - 2, "legacy: fitting_traces counts them");
    check(result.precision_computed && result.precision > 0.0 && result.precision <= 1.0,
          "legacy: precision is computed");
    for (const auto& variant : result.variants) {
      if (variant.activities == std::vector<std::string>{"a1", "zz", "a2", "end"})
        check(variant.cost == 1.0, "legacy: the unknown activity is one log move");
      if (variant.activities == std::vector<std::string>{"a3", "a4"})
        check(variant.cost == 1.0, "legacy: the missing end is one model move");
    }
  }

  // Standard costs, less-memory variant: the log result carries exactly the
  // reference dispatcher's per-variant alignments.
  {
    AlignmentOptions options;
    options.cost_profile = AlignmentCostProfile::kStandard;
    options.variant = AlignmentVariant::kDijkstraLessMemory;
    const auto result = reference_log_alignment(log, net, options);
    check(result.computed, "standard: the alignment is computed");
    PetriLogAlignmentOptions reference;
    reference.trace.variant = AlignmentVariant::kDijkstraLessMemory;
    std::map<std::vector<std::string>, PetriTraceAlignment> expected;
    const auto aligned = align_petri_log(log, net, reference);
    for (std::size_t t = 0; t < log.traces.size(); ++t) expected.emplace(traces[t], aligned[t]);
    check(result.variants.size() == expected.size(), "standard: one entry per variant");
    for (const auto& variant : result.variants) {
      const auto found = expected.find(variant.activities);
      check(found != expected.end(), "standard: a variant of the log");
      if (found == expected.end()) continue;
      check(found->second.computed && variant.cost == found->second.cost &&
                variant.fitness == *found->second.fitness &&
                variant.complete_moves.size() == found->second.alignment.size(),
            "standard: the variant's cost, fitness and moves are the dispatcher's");
      check(replays(net, variant), "standard: the alignment replays");
    }
  }

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "alignment free-run tests passed\n";
  return 0;
}
