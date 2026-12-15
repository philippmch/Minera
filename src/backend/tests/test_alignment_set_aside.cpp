// Round LD: with skip_unaligned_variants a variant whose alignment search
// stops at its state bound is set aside instead of leaving the whole log
// uncomputed; fitness, precision and the variants cover the rest, exactly as
// if the log had not held those cases. Without the option nothing changes.

#include "minera/conformance.hpp"

#include <cassert>
#include <cmath>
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

}  // namespace

int main() {
  const auto net = optional_block(8);
  std::vector<std::vector<std::string>> traces = {
      {"a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "end"},  // fits
      {"a1", "zz", "a2", "end"},                                // one log move
      {"a3", "a4"},                                             // one model move
      {"a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "end"},  // fits (count 2)
  };
  // A long case of activities the model lacks between branches: each costs a
  // log move, and the search visits every free state at each cost first.
  std::vector<std::string> long_case;
  for (std::size_t i = 0; i < 40; ++i) {
    long_case.push_back("a" + std::to_string(i % 8));
    long_case.push_back("zz" + std::to_string(i % 3));
  }
  auto with_long = traces;
  with_long.push_back(long_case);
  const auto log = log_of(with_long);
  const auto without = log_of(traces);

  AlignmentOptions options;
  options.max_states = 3000;
  {
    const auto result = check_alignment(log, net, options);
    check(!result.computed && result.exhausted, "default: one capped case leaves the log uncomputed");
    check(result.unaligned_variants.empty(), "default: nothing is listed as set aside");
  }
  options.skip_unaligned_variants = true;
  const auto result = check_alignment(log, net, options);
  const auto reference = check_alignment(without, net, options);
  check(reference.computed && reference.unaligned_variants.empty(), "the log without the long case aligns");
  check(result.computed && !result.exhausted, "set aside: the log is computed");
  check(result.unaligned_variants.size() == 1, "set aside: one variant listed");
  if (!result.unaligned_variants.empty()) {
    check(result.unaligned_variants[0].activities == long_case, "set aside: the long case's path");
    check(result.unaligned_variants[0].count == 1, "set aside: its case count");
    check(!result.unaligned_variants[0].time_limit_reached, "set aside: the state bound stopped it");
  }
  check(result.variants.size() == reference.variants.size(), "set aside: the other variants are listed");
  check(std::abs(result.fitness - reference.fitness) < 1e-12, "set aside: fitness covers the aligned cases");
  check(result.total_cost == reference.total_cost, "set aside: total cost covers the aligned cases");
  check(result.fitting_traces == reference.fitting_traces, "set aside: fitting traces");
  check(result.precision_computed && std::abs(result.precision - reference.precision) < 1e-12,
        "set aside: precision reads the aligned cases only");
  check(result.trace_count == reference.trace_count + 1, "set aside: trace_count still counts every case");

  // Every case capped: nothing to report, as uncomputed as without the option.
  {
    const auto alone = check_alignment(log_of({long_case}), net, options);
    check(!alone.computed && alone.exhausted, "all set aside: the log is uncomputed");
  }
  // A cancelled run still stops everything.
  {
    auto cancelled = options;
    cancelled.cancelled = [] { return true; };
    const auto stopped = check_alignment(log, net, cancelled);
    check(!stopped.computed, "cancelled: nothing is computed");
  }

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "alignment set-aside tests passed\n";
  return 0;
}
