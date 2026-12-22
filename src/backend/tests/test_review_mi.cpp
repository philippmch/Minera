// Round MI: logs with hundreds of steps that seldom meet.
//
// - The Alpha miner lists its maximal places as maximal cliques instead of
//   growing every admissible pair: the classic net's places on 400 random
//   logs are those found by trying every pair of activity sets, and a log
//   where 40 steps exclude each other (2^40 admissible sets) has its four.
// - SilentPlacePathIndex keeps the places a search reached instead of a slot
//   for each place of the net: its paths on 200 random nets are those of a
//   plain search from each source.
// - The nets, trees, POWL models, reductions, replays, footprints and
//   reachability verdicts of random logs, some of 30 to 60 steps, are the
//   ones the round before gave (pinned; MI_PRINT_PINS prints them). The
//   round before never finished the Alpha nets of the last eight pins' logs:
//   those are pinned from this round.
// - A POWL model's text writes each child once: a deep nest of partial
//   orders is written at once, and reads back as the same model.
// - The POWL discovery's fast counts agree with the plain ones when a log
//   has more than 64 labels.

#include "minera/alpha_miner.hpp"
#include "minera/conformance.hpp"
#include "minera/event_log.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/petri_net.hpp"
#include "minera/petri_net_reduction.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/powl_discovery.hpp"

#ifndef MI_PRINT_PINS
#include "../petri_replay_internal.hpp"
#include "../powl/semantics.hpp"
#endif

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <optional>
#include <queue>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace {

#ifndef MI_PRINT_PINS
int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}
#endif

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
      event.timestamp = "2020-01-01T00:" + std::to_string(10 + e / 60) + ':' + std::to_string(10 + e % 50);
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// Random traces over `alphabet` steps; `rare` ones share a short frame and
// differ in the steps between, as a change history's do.
Traces random_traces(Lcg& random, std::uint32_t alphabet, std::uint32_t count, std::uint32_t longest, bool rare) {
  Traces traces;
  for (std::uint32_t t = 0; t < count; ++t) {
    std::vector<std::string> trace;
    if (rare) trace.push_back("s0");
    const auto length = 1 + random.next(longest);
    for (std::uint32_t e = 0; e < length; ++e) trace.push_back("s" + std::to_string(random.next(alphabet)));
    if (rare && random.next(3)) trace.push_back("s1");
    traces.push_back(std::move(trace));
  }
  return traces;
}

std::string net_text(const minera::PetriNet& net) {
  std::string out = std::to_string(net.place_count()) + '/' + std::to_string(net.source()) + '/' +
                    std::to_string(net.sink()) + '\n';
  const auto list = [&](char kind, const std::vector<std::size_t>& places) {
    out += kind;
    for (const auto place : places) out += std::to_string(place) + ',';
  };
  for (const auto& transition : net.transitions()) {
    out += transition.activity ? net.activities()[*transition.activity] : std::string("-");
    list('<', transition.inputs);
    list('>', transition.outputs);
    list('r', transition.reset_inputs);
    list('i', transition.inhibitor_inputs);
    out += '\n';
  }
  return out;
}

std::uint64_t fnv1a(const std::string& text) {
  std::uint64_t hash = 1469598103934665603ull;
  for (const unsigned char c : text) {
    hash ^= c;
    hash *= 1099511628211ull;
  }
  return hash;
}

// Nine decimals: the C libraries spell "%a" differently.
std::string number(double value) {
  char text[64];
  std::snprintf(text, sizeof text, "%.9f", value);
  return text;
}

// What the open's checks say of a net. The wide logs' nets reach so many
// markings that exploring them runs into its bound (half a minute a log).
std::string checks_text(const minera::EventLog& log, const minera::PetriNet& net, bool explore) {
  std::string out = net_text(net);
  try {
    const auto replay = minera::check_conformance(log, net);
    out += number(replay.fitness) + ' ' + number(replay.precision) + ' ' + std::to_string(replay.fitting_traces) + ' ';
    for (const auto frequency : replay.transition_frequencies) out += std::to_string(frequency) + ',';
  } catch (const std::exception& error) {
    out += std::string("replay: ") + error.what();
  }
  if (!explore) return out + '\n';
  try {
    const auto footprints = minera::check_footprints(log, net);
    out += '\n' + std::to_string(footprints.log_relations) + ' ' + std::to_string(footprints.model_relations) + ' ' +
           std::to_string(footprints.shared_relations) + (footprints.exhausted ? " x" : " .");
  } catch (const std::exception& error) {
    out += std::string("footprints: ") + error.what();
  }
  try {
    out += ' ' + std::to_string(static_cast<int>(minera::final_marking_reachability(net)));
  } catch (const std::exception& error) {
    out += std::string("reachability: ") + error.what();
  }
  return out + '\n';
}

std::string reduction_text(const minera::PetriNet& net) {
  std::string out;
  for (int setting = 0; setting < 4; ++setting) {
    minera::PetriNetReductionOptions options;
    options.enable_parallel_place_fusion = setting % 2 == 1;
    options.enable_abstraction = setting / 2 == 1;
    try {
      const auto reduced = minera::reduce_petri_net(net, options);
      out += net_text(reduced.net) + (reduced.changed ? "c" : "-");
      for (const auto place : reduced.old_to_new_place)
        out += place == minera::kRemovedPlace ? std::string("x,") : std::to_string(place) + ',';
      for (const auto transition : reduced.old_to_new_transition)
        out += transition == minera::kRemovedTransition ? std::string("x,") : std::to_string(transition) + ',';
    } catch (const std::exception& error) {
      out += error.what();
    }
    out += '\n';
  }
  return out;
}

// Everything the open mines from one log and checks on it.
std::string models_text(const minera::EventLog& log, bool explore) {
  std::string out;
  const auto add = [&](const char* name, const auto& make) {
    out += name;
    try {
      out += make();
    } catch (const std::exception& error) {
      out += error.what();
    }
    out += '\n';
  };
  add("alpha ", [&] { return checks_text(log, minera::discover_petri_net(log), explore); });
  add("inductive ", [&] {
    const auto net = minera::to_petri_net(minera::discover_process_tree(log));
    return checks_text(log, net, explore) + reduction_text(net);
  });
  add("heuristics ", [&] {
    const auto net = minera::to_petri_net(minera::discover_heuristics_net(log));
    return checks_text(log, net, explore) + reduction_text(net);
  });
  for (const auto variant : {minera::PowlDiscoveryVariant::kMaximal, minera::PowlDiscoveryVariant::kTree})
    add("powl ", [&] {
      minera::PowlDiscoveryOptions options;
      options.variant = variant;
      const auto model = minera::discover_powl(log, options);
      return model.serialize() + checks_text(log, minera::to_petri_net(model), explore);
    });
  return out;
}

const std::uint64_t kModelPins[] = {
#include "test_review_mi_pins.inc"
};

void models_unchanged() {
  // Each pin hashes the models of a few logs.
  for (std::uint64_t pin = 0; pin < 24; ++pin) {
    Lcg random{pin * 104729 + 11};
    const bool wide = pin >= 16;
    std::string text;
    for (int k = 0; k < (wide ? 1 : 4); ++k) {
      const auto alphabet = wide ? 30 + random.next(31) : 2 + random.next(9);
      // One draw a statement: compilers draw a call's arguments in different orders (macOS had other logs).
      const bool rare = wide || random.next(2) == 0;
      const auto count = wide ? 25 : 2 + random.next(20);
      text += models_text(make_log(random_traces(random, alphabet, count, wide ? 5 : 8, rare)), !wide);
    }
    const auto hash = fnv1a(text);
#ifdef MI_PRINT_PINS
    std::printf("  0x%016llxull,\n", static_cast<unsigned long long>(hash));
#else
    check(hash == kModelPins[pin], "models of random logs " + std::to_string(pin));
#endif
  }
}

#ifndef MI_PRINT_PINS
using Names = std::set<std::string>;
using NamedPlaces = std::multiset<std::pair<Names, Names>>;

// The inner places of a net, as the names of the steps before and after.
NamedPlaces inner_places(const minera::PetriNet& net) {
  std::vector<std::pair<Names, Names>> places(net.place_count());
  for (const auto& transition : net.transitions()) {
    if (!transition.activity) continue;
    const auto& name = net.activities()[*transition.activity];
    for (const auto place : transition.outputs) places[place].first.insert(name);
    for (const auto place : transition.inputs) places[place].second.insert(name);
  }
  NamedPlaces out;
  for (std::size_t place = 0; place < places.size(); ++place)
    if (place != net.source() && place != net.sink()) out.insert(places[place]);
  return out;
}

// The maximal pairs (A, B) by trying all pairs of sets: every a causes every
// b, and no two steps of one side (nor a step and itself) follow each other.
NamedPlaces places_by_trying_all(const Traces& traces) {
  std::set<std::string> names;
  std::set<std::pair<std::string, std::string>> follows;
  for (const auto& trace : traces)
    for (std::size_t e = 0; e < trace.size(); ++e) {
      names.insert(trace[e]);
      if (e > 0) follows.insert({trace[e - 1], trace[e]});
    }
  const std::vector<std::string> steps(names.begin(), names.end());
  const std::uint32_t sets = 1u << steps.size();
  const auto after = [&](std::size_t a, std::size_t b) { return follows.count({steps[a], steps[b]}) > 0; };
  std::vector<bool> free(sets, true);
  std::vector<std::uint32_t> caused_by_all(sets);
  for (std::uint32_t set = 0; set < sets; ++set)
    for (std::size_t b = 0; b < steps.size(); ++b) {
      bool all = true;
      for (std::size_t a = 0; a < steps.size(); ++a) {
        if (!(set >> a & 1u)) continue;
        all = all && after(a, b) && !after(b, a);
        if ((set >> b & 1u) && after(a, b)) free[set] = false;
      }
      if (all) caused_by_all[set] |= 1u << b;
    }
  std::vector<std::pair<std::uint32_t, std::uint32_t>> pairs;
  for (std::uint32_t a = 1; a < sets; ++a)
    for (std::uint32_t b = 1; free[a] && b < sets; ++b)
      if (free[b] && (b & ~caused_by_all[a]) == 0) pairs.push_back({a, b});
  NamedPlaces out;
  for (const auto& [a, b] : pairs) {
    const bool larger = std::any_of(pairs.begin(), pairs.end(), [a = a, b = b](const auto& other) {
      return other != std::pair{a, b} && (a & ~other.first) == 0 && (b & ~other.second) == 0;
    });
    if (larger) continue;
    std::pair<Names, Names> place;
    for (std::size_t s = 0; s < steps.size(); ++s) {
      if (a >> s & 1u) place.first.insert(steps[s]);
      if (b >> s & 1u) place.second.insert(steps[s]);
    }
    out.insert(std::move(place));
  }
  return out;
}

void alpha_places() {
  Lcg random{20261221};
  std::size_t several = 0;
  for (int round = 0; round < 400; ++round) {
    const auto alphabet = 3 + random.next(4);
    const auto traces = random_traces(random, alphabet, 1 + random.next(6), 4, round % 2 == 0);
    const auto expected = places_by_trying_all(traces);
    several += expected.size() > 1;
    check(inner_places(minera::discover_petri_net(make_log(traces))) == expected,
          "Alpha places of random log " + std::to_string(round));
  }
  check(several > 100, "logs of several places: " + std::to_string(several));

  // Open, one of 40 steps, Check or Skip, Close. Every set of the 40 is
  // admissible, only the whole one is maximal.
  Traces hub;
  Names middle;
  for (int k = 0; k < 40; ++k) {
    const auto step = "step " + std::to_string(k);
    middle.insert(step);
    hub.push_back({"Open", step, "Check", "Close"});
    hub.push_back({"Open", step, "Skip", "Close"});
  }
  const NamedPlaces expected = {{{"Open"}, middle}, {middle, {"Check", "Skip"}}, {{"Check", "Skip"}, {"Close"}}};
  check(inner_places(minera::discover_petri_net(make_log(hub))) == expected, "Alpha places of 40 exclusive steps");
}

// The paths from source to every place of a plain breadth-first search over
// the silent transitions, places taken in the order they are first reached;
// the path from the source to itself is its first cycle.
std::vector<std::optional<std::vector<std::size_t>>> plain_paths(const minera::PetriNet& net, std::size_t source,
                                                                 std::size_t longest) {
  std::vector<std::optional<std::vector<std::size_t>>> path(net.place_count());
  std::optional<std::vector<std::size_t>> cycle;
  path[source].emplace();
  std::queue<std::size_t> pending;
  pending.push(source);
  while (!pending.empty()) {
    const auto place = pending.front();
    pending.pop();
    if (path[place]->size() >= longest) continue;
    for (std::size_t t = 0; t < net.transitions().size(); ++t) {
      const auto& transition = net.transitions()[t];
      if (transition.activity ||
          std::find(transition.inputs.begin(), transition.inputs.end(), place) == transition.inputs.end())
        continue;
      for (const auto output : transition.outputs) {
        auto next = *path[place];
        next.push_back(t);
        if (output == source && !cycle) cycle = next;
        if (path[output]) continue;
        path[output] = std::move(next);
        pending.push(output);
      }
    }
  }
  path[source] = std::move(cycle);
  return path;
}

void silent_paths() {
  Lcg random{77};
  std::size_t found = 0;
  for (int round = 0; round < 200; ++round) {
    minera::PetriNet net;
    net.set_activities({"a"});
    const auto places = 2 + random.next(90);
    for (std::uint32_t p = 0; p < places; ++p) (void)net.add_place();
    net.set_source(0);
    net.set_sink(1);
    const auto transitions = random.next(places * 2);
    for (std::uint32_t t = 0; t < transitions; ++t) {
      std::vector<std::size_t> inputs, outputs;
      for (auto k = 1 + random.next(2); k > 0; --k) inputs.push_back(random.next(places));
      for (auto k = 1 + random.next(3); k > 0; --k) outputs.push_back(random.next(places));
      net.add_transition(random.next(4) ? std::nullopt : std::optional<std::size_t>(0), inputs, outputs);
    }
    const std::size_t longest = random.next(3) ? 51 : 1 + random.next(4);
    const minera::detail::SilentPlacePathIndex index(net, places, longest);
    std::vector<std::string> names;
    for (std::uint32_t p = 0; p < places; ++p) names.push_back("p" + std::to_string(p));
    // Asked twice of one index: the second question reads kept searches.
    for (int question = 0; question < 2; ++question) {
      std::vector<bool> sources(places), targets(places);
      const auto many = 1 + random.next(6);
      for (std::uint32_t p = 0; p < places; ++p) {
        sources[p] = random.next(4) == 0;
        targets[p] = random.next(many) == 0;
      }
      std::vector<std::pair<std::pair<std::size_t, std::size_t>, std::vector<std::size_t>>> expected, given;
      for (std::size_t source = 0; source < places; ++source) {
        if (!sources[source]) continue;
        auto paths = plain_paths(net, source, longest);
        for (std::size_t target = 0; target < places; ++target)
          if (targets[target] && paths[target]) expected.push_back({{source, target}, std::move(*paths[target])});
      }
      for (const auto& path : index.paths(sources, targets, names))
        given.push_back({{path.source, path.target}, path.transitions});
      std::sort(given.begin(), given.end());
      std::sort(expected.begin(), expected.end());
      check(given == expected, "silent paths of random net " + std::to_string(round));
      found += expected.size();
    }
  }
  check(found > 5000, "silent paths found: " + std::to_string(found));
}

// Forty partial orders nested in each other's second child. A pair naming a
// nested order repeats its text, so each level here is ordered by its two
// plain steps only.
void nested_powl_text() {
  auto model = minera::PowlNode::transition("last");
  for (int level = 0; level < 40; ++level) {
    const auto name = std::to_string(level);
    model = minera::PowlNode::strict_partial_order(
        {minera::PowlNode::transition("a" + name), std::move(model), minera::PowlNode::transition("b" + name)}, {{0, 2}});
  }
  const auto text = model.serialize();
  check(text.size() < 3000, "text of nested partial orders: " + std::to_string(text.size()));
  check(minera::PowlNode::parse(text) == model, "nested partial orders read back");

  // Two children of one text go by their positions.
  const auto twins = minera::PowlNode::strict_partial_order(
      {minera::PowlNode::transition("a"), minera::PowlNode::transition("a"), minera::PowlNode::transition("b")},
      {{0, 2}, {1, 2}});
  check(twins.serialize() == "PO=(nodes={T(\"a\"),T(\"a\"),T(\"b\")},order={@0-->b,@1-->b})",
        "twin steps: " + twins.serialize());
}

void powl_counts_of_many_labels() {
  Lcg random{64};
  for (int round = 0; round < 16; ++round) {
    minera::powl_detail::VariantLog log;
    for (const auto& trace : random_traces(random, 65 + random.next(60), 20 + random.next(40), 9, round % 2 == 0)) {
      minera::powl_detail::Sequence sequence;
      for (const auto& step : trace) sequence.emplace_back(step);
      const auto [entry, inserted] = log.add(std::move(sequence), 1);
      if (!inserted) log.entries[entry].second += 1;
    }
    const auto disagreement = minera::powl_detail::fast_relations_disagreement(log);
    check(disagreement.empty(), "log of many labels " + std::to_string(round) + ": " + disagreement);
  }
}
#endif

}  // namespace

int main() {
  models_unchanged();
#ifndef MI_PRINT_PINS
  alpha_places();
  silent_paths();
  powl_counts_of_many_labels();
  nested_powl_text();
  if (failures != 0) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review MI tests passed\n";
#endif
  return 0;
}
