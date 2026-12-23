// Round MS: "Check this model" on nets of many splits and joins.
//
// - The alignment search that fires silent moves as late as it can finds a
//   real run of the model over the case's own steps, at the least cost there
//   is (against a plain search of every state), the same one whatever the
//   search met before.

#include "../packed_alignment_search.hpp"
#include "minera/alpha_miner.hpp"
#include "minera/conformance.hpp"
#include "minera/event_log.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/petri_net.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/powl_discovery.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <iostream>
#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace {

using minera::detail::PackedAlignmentSearch;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

using Traces = std::vector<std::vector<std::string>>;

minera::EventLog make_log(const Traces& traces) {
  minera::EventLog log;
  for (std::size_t t = 0; t < traces.size(); ++t) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(t);
    for (std::size_t e = 0; e < traces[t].size(); ++e) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = traces[t][e];
      char text[32];
      std::snprintf(text, sizeof text, "2020-01-01T%02u:%02u:00Z", static_cast<unsigned>(e / 60 % 24),
                    static_cast<unsigned>(e % 60));
      event.timestamp = text;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// Cases that walk the steps in order, now and then skipping, repeating or
// swapping one.
Traces walks(Lcg& random, std::uint32_t steps, std::uint32_t count, std::uint32_t noise) {
  Traces traces;
  for (std::uint32_t t = 0; t < count; ++t) {
    std::vector<std::string> trace;
    for (std::uint32_t s = 0; s < steps; ++s) {
      const auto roll = random.next(noise);
      if (roll == 0) continue;
      trace.push_back("s" + std::to_string(roll == 1 ? random.next(steps) : s));
      if (roll == 2) trace.push_back("s" + std::to_string(s));
      if (roll == 3 && s >= 2) s -= 2;
    }
    traces.push_back(std::move(trace));
  }
  return traces;
}

std::vector<std::pair<std::string, minera::PetriNet>> mined_nets(const minera::EventLog& log) {
  std::vector<std::pair<std::string, minera::PetriNet>> nets;
  nets.emplace_back("inductive", minera::to_petri_net(minera::discover_process_tree(log)));
  nets.emplace_back("alpha", minera::discover_petri_net(log));
  nets.emplace_back("heuristics", minera::to_petri_net(minera::discover_heuristics_net(log)));
  nets.emplace_back("powl", minera::to_petri_net(minera::discover_powl(log)));
  return nets;
}

using Marking = std::vector<int>;
using Ids = std::vector<std::optional<std::size_t>>;

bool fire(const minera::PetriTransition& transition, Marking& marking) {
  for (const auto p : transition.inputs)
    if (marking[p] < 1) return false;
  for (const auto p : transition.inputs) --marking[p];
  for (const auto p : transition.outputs) ++marking[p];
  return true;
}

// The least cost of a trace by looking at every state in the order of cost;
// nullopt when there are more than `most`.
std::optional<std::uint32_t> plain_cost(const minera::PetriNet& net, const Marking& initial, const Marking& final,
                                        const Ids& trace, std::size_t most) {
  using State = std::pair<Marking, std::size_t>;
  std::map<State, std::uint32_t> cost{{{initial, 0}, 0}};
  std::deque<std::pair<State, std::uint32_t>> open{{{initial, 0}, 0}};
  while (!open.empty() && cost.size() < most) {
    const auto [state, paid] = open.front();
    open.pop_front();
    if (paid > cost[state]) continue;
    const auto& [marking, position] = state;
    if (marking == final && position == trace.size()) return paid;
    const auto reach = [&](State next, std::uint32_t price) {
      const auto [known, added] = cost.emplace(next, paid + price);
      if (!added && known->second <= paid + price) return;
      known->second = paid + price;
      if (price == 0) open.emplace_front(std::move(next), paid);
      else open.emplace_back(std::move(next), paid + 1);
    };
    for (const auto& transition : net.transitions()) {
      Marking next = marking;
      if (!fire(transition, next)) continue;
      reach({next, position}, transition.silent() ? 0 : 1);
      if (!transition.silent() && position < trace.size() && trace[position] == transition.activity)
        reach({next, position + 1}, 0);
    }
    if (position < trace.size()) reach({marking, position + 1}, 1);
  }
  return std::nullopt;
}

// Whether the steps run the net from the first marking to the last over the
// whole trace, and what they cost.
std::optional<std::uint32_t> run_cost(const minera::PetriNet& net, Marking marking, const Marking& final,
                                      const Ids& trace, const PackedAlignmentSearch::Outcome& outcome) {
  using Kind = PackedAlignmentSearch::StepKind;
  std::size_t position = 0;
  std::uint32_t cost = 0;
  if (outcome.markings.size() != outcome.steps.size() + 1) return std::nullopt;
  for (std::size_t i = 0; i < outcome.steps.size(); ++i) {
    const auto& step = outcome.steps[i];
    if (outcome.markings[i] != marking) return std::nullopt;
    if (step.kind == Kind::kLog) {
      ++position, ++cost;
      continue;
    }
    const auto& transition = net.transitions()[step.transition];
    if (!fire(transition, marking)) return std::nullopt;
    if (step.kind == Kind::kSynchronous) {
      if (position >= trace.size() || transition.silent() || trace[position] != transition.activity) return std::nullopt;
      ++position;
    } else {
      cost += transition.silent() ? 0 : 1;
    }
  }
  if (position != trace.size() || marking != final || outcome.markings.back() != final) return std::nullopt;
  return cost;
}

// A net of random transitions, half of them silent: splits, joins, silent
// loops and markings that lead nowhere.
minera::PetriNet random_net(Lcg& random) {
  minera::PetriNet net;
  const auto places = 4 + random.next(6), steps = 2 + random.next(4), transitions = 6 + random.next(9);
  for (std::uint32_t p = 0; p < places; ++p) net.add_place();
  std::vector<std::string> names;
  for (std::uint32_t a = 0; a < steps; ++a) names.push_back("s" + std::to_string(a));
  net.set_activities(names);
  net.set_source(0);
  net.set_sink(places - 1);
  const auto some = [&](std::uint32_t count) {
    std::vector<std::size_t> chosen;
    while (chosen.size() < count) {
      const std::size_t p = random.next(places);
      if (std::find(chosen.begin(), chosen.end(), p) == chosen.end()) chosen.push_back(p);
    }
    return chosen;
  };
  for (std::uint32_t t = 0; t < transitions; ++t) {
    const bool silent = random.next(2) == 0;
    auto takes = some(1 + random.next(5) / 3);
    auto gives = some(1 + random.next(4) / 3);
    net.add_transition(silent ? std::nullopt : std::optional<std::size_t>(random.next(steps)), std::move(takes),
                       std::move(gives));
  }
  return net;
}

Ids ids_of(const minera::PetriNet& net, const std::vector<std::string>& steps) {
  Ids ids;
  for (const auto& step : steps) {
    const auto found = std::find(net.activities().begin(), net.activities().end(), step);
    ids.push_back(found == net.activities().end()
                      ? std::nullopt
                      : std::optional<std::size_t>(static_cast<std::size_t>(found - net.activities().begin())));
  }
  return ids;
}

PackedAlignmentSearch::Limits late_only() {
  PackedAlignmentSearch::Limits limits;
  limits.states = 1;  // the cost-ordered search gives up at once
  limits.records = 5'000'000;
  limits.late = 50'000;
  return limits;
}

struct Tally {
  std::size_t compared = 0, deviating = 0;
};

// Every case's alignment is a run of the net at the least cost there is, and
// the same one after other cases.
void compare(const std::string& what, const minera::PetriNet& net, const Traces& cases, Tally& tally) {
  Marking initial(net.place_count(), 0), final(net.place_count(), 0);
  initial[net.source()] = 1;
  final[net.sink()] = 1;
  const PackedAlignmentSearch search(net, initial, final);
  check(search.usable(), what + ": usable");
  const auto limits = late_only();
  std::vector<std::optional<PackedAlignmentSearch::Outcome>> outcomes;
  for (const auto& steps : cases) {
    const auto ids = ids_of(net, steps);
    const auto least = plain_cost(net, initial, final, ids, 1'200);
    outcomes.push_back(search.align(ids, limits));
    const auto& outcome = outcomes.back();
    if (!least || !outcome) continue;
    ++tally.compared;
    tally.deviating += *least > 0;
    check(!outcome->capped, what + ": aligned");
    if (outcome->capped) continue;
    check(outcome->cost == *least,
          what + ": cost " + std::to_string(outcome->cost) + ", least " + std::to_string(*least));
    check(run_cost(net, initial, final, ids, *outcome) == outcome->cost, what + ": the steps run the net");
  }
  for (std::size_t i = cases.size(); i-- > 0;) {
    const auto again = search.align(ids_of(net, cases[i]), limits);
    check(again.has_value() == outcomes[i].has_value(), what + ": answered again");
    if (!again || !outcomes[i]) continue;
    bool same = again->cost == outcomes[i]->cost && again->steps.size() == outcomes[i]->steps.size();
    for (std::size_t k = 0; same && k < again->steps.size(); ++k)
      same = again->steps[k].kind == outcomes[i]->steps[k].kind &&
             again->steps[k].transition == outcomes[i]->steps[k].transition;
    check(same, what + ": the same steps again");
  }
}

void late_alignments_are_cheapest() {
  Lcg random{2026122301};
  Tally mined, made;
  for (int round = 0; round < 30; ++round) {
    const auto steps = 3 + random.next(6);
    const auto model = make_log(walks(random, steps, 10, 5 + random.next(20)));
    const auto extra = random.next(3) == 0 ? 1u : 0u;  // a step the model lacks
    const auto cases = walks(random, steps + extra, 8, 4 + random.next(6));
    for (const auto& [name, net] : mined_nets(model)) compare(name + ", round " + std::to_string(round), net, cases, mined);
  }
  for (int round = 0; round < 350; ++round) {
    const auto net = random_net(random);
    const auto cases = walks(random, 5, 6, 4 + random.next(4));
    compare("random net, round " + std::to_string(round), net, cases, made);
  }
  check(mined.compared > 500, "compared on mined nets: " + std::to_string(mined.compared));
  check(mined.deviating > 250, "deviating there: " + std::to_string(mined.deviating));
  check(made.compared > 150, "compared on random nets: " + std::to_string(made.compared));
  check(made.deviating > 150, "deviating there: " + std::to_string(made.deviating));
}

// The app's call gives the paths a first look leaves what is left of its
// time: each is aligned, at the least cost.
void hard_paths_get_a_second_pass() {
  for (const std::uint64_t seed : {21u, 50u}) {
    Lcg random{seed * 7919};
    const auto model = make_log(walks(random, 11, 14, 4));
    const auto net = minera::to_petri_net(minera::discover_heuristics_net(model));
    const auto cases = walks(random, 11, 40, 4);
    minera::AlignmentOptions options;
    options.variant = minera::AlignmentVariant::kDijkstraLessMemory;
    options.skip_unaligned_variants = true;
    options.max_total_time_seconds = 600.0;
    const auto found = minera::check_alignment(make_log(cases), net, options);
    const std::string what = "seed " + std::to_string(seed);
    check(found.computed && found.unaligned_variants.empty(),
          what + ": left aside " + std::to_string(found.unaligned_variants.size()));
    Marking initial(net.place_count(), 0), final(net.place_count(), 0);
    initial[net.source()] = 1;
    final[net.sink()] = 1;
    const PackedAlignmentSearch search(net, initial, final);
    auto limits = late_only();
    limits.late = 1'000'000;
    std::size_t hard = 0;
    for (const auto& variant : found.variants) {
      const auto least = search.align(ids_of(net, variant.activities), limits);
      check(least && !least->capped && variant.cost == static_cast<double>(least->cost), what + ": the least cost");
      hard += least && least->visited > 20'000;
    }
    check(hard > 1, what + ": hard paths: " + std::to_string(hard));
  }
}

}  // namespace

int main() {
  late_alignments_are_cheapest();
  hard_paths_get_a_second_pass();
  if (failures != 0) return 1;
  std::cout << "round MS: ok\n";
}
