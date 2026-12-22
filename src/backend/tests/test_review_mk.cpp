// Round MK: "Check this model" on logs that deviate a lot.
//
// - The guided alignment search answers where the cost-ordered one stopped at
//   its bound: a real run of the model over the case's own steps, at the
//   least cost there is (against a plain search of every state), the same one
//   whatever the search met before.
// - The weights of the marking equation never promise more than a move costs.
// - Paths the default bound settled keep their alignment.

#include "../marking_equation_bound.hpp"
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

using minera::detail::MarkingEquationBound;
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

void guided_alignments_are_cheapest() {
  Lcg random{2026122201};
  std::size_t compared = 0, deviating = 0;
  for (int round = 0; round < 30; ++round) {
    const auto steps = 3 + random.next(6);
    const auto model = make_log(walks(random, steps, 10, 5 + random.next(20)));
    const auto extra = random.next(3) == 0 ? 1u : 0u;  // a step the model lacks
    const auto cases = walks(random, steps + extra, 8, 4 + random.next(6));
    for (const auto& [name, net] : mined_nets(model)) {
      Marking initial(net.place_count(), 0), final(net.place_count(), 0);
      initial[net.source()] = 1;
      final[net.sink()] = 1;
      const PackedAlignmentSearch search(net, initial, final);
      check(search.usable(), name + " usable");
      std::vector<std::optional<PackedAlignmentSearch::Outcome>> outcomes;
      std::vector<Ids> traces;
      PackedAlignmentSearch::Limits limits;
      limits.states = 1;  // the cost-ordered search gives up at once
      limits.records = 5'000'000;
      limits.guided = 50'000;
      for (const auto& steps_taken : cases) {
        Ids ids;
        for (const auto& step : steps_taken) {
          const auto found = std::find(net.activities().begin(), net.activities().end(), step);
          ids.push_back(found == net.activities().end()
                            ? std::nullopt
                            : std::optional<std::size_t>(static_cast<std::size_t>(found - net.activities().begin())));
        }
        const std::string what = name + ", round " + std::to_string(round);
        const auto least = plain_cost(net, initial, final, ids, 2'500);
        outcomes.push_back(search.align(ids, limits));
        traces.push_back(ids);
        const auto& outcome = outcomes.back();
        if (!least || !outcome) continue;
        ++compared;
        deviating += *least > 0;
        check(!outcome->capped, what + ": aligned");
        if (outcome->capped) continue;
        check(outcome->cost == *least, what + ": cost " + std::to_string(outcome->cost) + ", least " + std::to_string(*least));
        check(run_cost(net, initial, final, ids, *outcome) == outcome->cost, what + ": the steps run the net");
      }
      // The other way round, on markings other traces left behind.
      for (std::size_t i = traces.size(); i-- > 0;) {
        const auto again = search.align(traces[i], limits);
        check(again.has_value() == outcomes[i].has_value(), name + ": answered again");
        if (!again || !outcomes[i]) continue;
        bool same = again->cost == outcomes[i]->cost && again->steps.size() == outcomes[i]->steps.size();
        for (std::size_t k = 0; same && k < again->steps.size(); ++k)
          same = again->steps[k].kind == outcomes[i]->steps[k].kind &&
                 again->steps[k].transition == outcomes[i]->steps[k].transition;
        check(same, name + ": the same steps again");
      }
      // Without leave to go on, a stop stays a stop.
      limits.guided = 0;
      for (const auto& ids : traces)
        if (const auto outcome = search.align(ids, limits); outcome && !outcome->capped)
          check(outcome->cost == 0, name + ": only a free run ends within one state");
    }
  }
  check(compared > 500, "compared: " + std::to_string(compared));
  check(deviating > 250, "deviating: " + std::to_string(deviating));
}

// The app's call (paths that cannot be aligned set aside) against the plain
// one: every path aligned, at the same cost.
void the_app_asks_sooner() {
  Lcg random{505};
  std::size_t deviating = 0, answered = 0;
  for (int round = 0; round < 12; ++round) {
    const auto steps = 5 + random.next(4);
    const auto model = make_log(walks(random, steps, 12, 5 + random.next(8)));
    const auto log = make_log(walks(random, steps, 40, 4 + random.next(5)));
    for (const auto& [name, net] : mined_nets(model)) {
      minera::AlignmentOptions options;
      const auto plain = minera::check_alignment(log, net, options);
      options.skip_unaligned_variants = true;
      const auto app = minera::check_alignment(log, net, options);
      // One path no search settles leaves the plain call without an answer.
      check(app.computed || !plain.computed, name + ": an answer where the plain call has one");
      if (!plain.computed || !app.computed) continue;
      ++answered;
      check(app.unaligned_variants.empty(), name + ": none set aside");
      check(app.variants.size() == plain.variants.size(), name + ": every path");
      if (app.variants.size() != plain.variants.size()) continue;
      for (std::size_t v = 0; v < app.variants.size(); ++v) {
        // The less-memory search can overlook a cheaper run; the guided one
        // does not.
        check(app.variants[v].cost <= plain.variants[v].cost, name + ": no path costs more");
        deviating += app.variants[v].cost > 0.0;
      }
    }
  }
  check(answered >= 30, "answered: " + std::to_string(answered));
  check(deviating > 300, "deviating paths: " + std::to_string(deviating));
}

void weights_hold_everywhere() {
  Lcg random{77};
  std::size_t solved = 0, positive = 0;
  for (int round = 0; round < 40; ++round) {
    const auto log = make_log(walks(random, 3 + random.next(6), 10, 5 + random.next(12)));
    for (const auto& [name, net] : mined_nets(log)) {
      Marking initial(net.place_count(), 0), final(net.place_count(), 0);
      initial[net.source()] = 1;
      final[net.sink()] = 1;
      std::vector<MarkingEquationBound::Transition> transitions;
      for (const auto& t : net.transitions())
        transitions.push_back({t.silent() ? std::nullopt : std::optional(static_cast<std::uint32_t>(*t.activity)),
                               t.inputs, t.outputs});
      const MarkingEquationBound equation(transitions, net.activities().size(), final);
      auto program = equation.start(initial);
      check(program.has_value(), name + ": a program to start from");
      if (!program) continue;
      Marking marking = initial;
      for (int walk = 0; walk < 12; ++walk) {
        std::vector<std::uint32_t> events(net.activities().size());
        for (auto& count : events) count = random.next(4);
        const auto weights = equation.solve(marking, events, *program);
        check(weights.has_value(), name + ": weights");
        if (weights) {
          ++solved;
          double bound = 0.0;
          for (std::size_t p = 0; p < marking.size(); ++p) bound += weights->place[p] * (final[p] - marking[p]);
          for (std::size_t a = 0; a < events.size(); ++a) bound += weights->activity[a] * events[a];
          // Never below the weights that say nothing.
          check(bound > -1e-6, name + ": a bound of " + std::to_string(bound));
          positive += bound > 0.5;
          for (const double a : weights->activity) check(a <= 1.0 + 1e-7, name + ": a log move costs one");
          for (const auto& t : transitions) {
            double change = 0.0;
            for (const auto p : t.outputs) change += weights->place[p];
            for (const auto p : t.inputs) change -= weights->place[p];
            check(change <= (t.activity ? 1.0 : 0.0) + 1e-7, name + ": a model move");
            if (t.activity) check(change + weights->activity[*t.activity] <= 1e-7, name + ": a synchronous move");
          }
        }
        // On to a marking the net can reach.
        std::vector<std::size_t> enabled;
        for (std::size_t t = 0; t < transitions.size(); ++t) {
          Marking next = marking;
          if (fire(net.transitions()[t], next)) enabled.push_back(t);
        }
        if (enabled.empty()) marking = initial;
        else fire(net.transitions()[enabled[random.next(static_cast<std::uint32_t>(enabled.size()))]], marking);
      }
    }
  }
  check(solved > 1500, "solved: " + std::to_string(solved));
  check(positive > 1000, "bounds above nothing: " + std::to_string(positive));
}

}  // namespace

int main() {
  guided_alignments_are_cheapest();
  the_app_asks_sooner();
  weights_hold_everywhere();
  if (failures != 0) {
    std::cerr << failures << " failures\n";
    return 1;
  }
  std::cout << "review MK tests passed\n";
  return 0;
}
