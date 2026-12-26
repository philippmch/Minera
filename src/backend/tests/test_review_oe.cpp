// Round OE: the precision's searches for the steps a marking enables stop as
// soon as no open step can come about any more, and take the answer of an
// earlier search that went the same way (detail::EnabledSearchMemo).
//
// - The steps enabled after every prefix are the ones the round before found:
//   on the Inductive and heuristics nets of 60 random logs, and on 4,000
//   random nets of silent and visible transitions (loops, places of several
//   tokens, transitions without inputs, and on some of the nets weighted
//   arcs), each for 40 random traces. Pinned; 20,000 such nets were compared
//   one by one with that round's, equal wherever it had an answer (where
//   silent transitions bring tokens without end its search gave up at its
//   bound, on 1,645 nets; 457 of these are answered now).
// - They are the same without the memo (detail::ScopedEnabledSearchMemo).
// - The memo gives an answer for further tokens on a place only where the
//   search it is of never came near emptying that place, and turns itself
//   off where hardly any search is like one before.
//
// Whether a net's final marking can be reached is asked of the marking
// equation once a search has looked at a few thousand markings. On 4,000 such nets without weights the verdict is the one
// of a plain search of all their markings, wherever these are 1,000 at most.

#include "minera/conformance.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/petri_net.hpp"

#include "../evaluation_internal.hpp"
#ifndef OE_PRINT_PINS
#include "../enabled_search_memo.hpp"
#include "../petri_replay_internal.hpp"
#endif

#include <cstdint>
#include <cstdio>
#include <deque>
#include <iostream>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace {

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

struct Digest {
  std::uint64_t value = 1469598103934665603ull;
  std::size_t lists = 0, steps = 0;
  void add(std::uint64_t number) {
    value ^= number;
    value *= 1099511628211ull;
  }
};

using Traces = std::vector<std::vector<std::string>>;

minera::Event event_of(const std::string& activity) {
  minera::Event event;
  event.activity = activity;
  return event;
}

// Every prefix of the traces, each once, all of them scored.
minera::detail::TokenPrefixTrie trie_of(const Traces& traces) {
  minera::detail::TokenPrefixTrie trie;
  std::map<std::string, std::size_t> labels;
  std::map<std::pair<std::size_t, std::size_t>, std::size_t> children;
  for (const auto& trace : traces) {
    std::size_t node = 0;
    for (const auto& activity : trace) {
      const auto [label, fresh] = labels.try_emplace(activity, labels.size());
      if (fresh) trie.labels.push_back(event_of(activity));
      const auto [child, added] = children.try_emplace({node, label->second}, trie.parent.size());
      if (added) {
        trie.parent.push_back(node);
        trie.label.push_back(label->second);
        trie.scored.push_back(child->second);
      }
      node = child->second;
    }
  }
  return trie;
}

// The transitions enabled after each prefix; a net the walk refuses counts
// as such.
void walk(const minera::PetriNet& net, const Traces& traces, Digest& digest) {
  minera::TokenReplayOptions options;
  options.stop_immediately_unfit = true;
  options.try_to_reach_final_marking_through_hidden = false;
  options.consider_remaining_in_fitness = false;
  options.consider_activities_not_in_model_in_fitness = false;
  const auto trie = trie_of(traces);
  try {
    minera::detail::forward_token_prefix_walk(
        net, options, trie, [&](std::size_t, const std::vector<std::size_t>* enabled) {
          ++digest.lists;
          if (enabled == nullptr) return digest.add(1);
          digest.steps += enabled->size();
          digest.add(2 + enabled->size());
          for (const auto step : *enabled) digest.add(100 + step);
        });
  } catch (const std::exception&) {
    digest.add(3);
  }
}

Traces random_traces(Lcg& rng, std::uint32_t alphabet, std::uint32_t count, std::uint32_t longest) {
  Traces traces;
  for (std::uint32_t t = 0; t < count; ++t) {
    auto& trace = traces.emplace_back();
    const auto length = 1 + rng.next(longest);
    for (std::uint32_t i = 0; i < length; ++i)
      trace.push_back(std::string(1, static_cast<char>('a' + rng.next(alphabet))));
  }
  return traces;
}

minera::EventLog log_of(const Traces& traces) {
  minera::EventLog log;
  for (const auto& activities : traces) {
    auto& trace = log.traces.emplace_back();
    trace.case_id = std::to_string(log.traces.size());
    for (const auto& activity : activities) {
      trace.events.push_back(event_of(activity));
      trace.events.back().case_id = trace.case_id;
    }
  }
  return log;
}

// Places and transitions at random, half of these silent; few inputs, so
// that much of the net can be walked.
minera::PetriNet random_net(Lcg& rng, std::uint32_t alphabet, bool weights) {
  minera::PetriNet net;
  const auto places = 3 + rng.next(10);
  for (std::uint32_t p = 0; p < places; ++p) (void)net.add_place();
  net.set_source(0);
  net.set_sink(places - 1);
  std::vector<std::string> names;
  for (std::uint32_t a = 0; a < alphabet; ++a) names.push_back(std::string(1, static_cast<char>('a' + a)));
  net.set_activities(names);
  const auto some_places = [&](std::uint32_t least, std::uint32_t most) {
    std::vector<std::size_t> chosen;
    const auto count = least + rng.next(most - least + 1);
    for (std::uint32_t i = 0; i < count; ++i) {
      const std::size_t place = rng.next(places);
      bool there = false;
      for (const auto other : chosen) there = there || other == place;
      if (!there) chosen.push_back(place);
    }
    return chosen;
  };
  const auto transitions = 4 + rng.next(16);
  for (std::uint32_t t = 0; t < transitions; ++t) {
    std::optional<std::size_t> activity;
    if (rng.next(2) == 0) activity = rng.next(alphabet);
    // Hardly ever a transition without inputs: it fires without end.
    auto inputs = some_places(rng.next(60) == 0 ? 0 : 1, 2);
    auto outputs = some_places(t % 5 == 0 ? 0 : 1, 3);
    if (t == 0) inputs = {0};
    if (weights && rng.next(4) == 0) inputs.push_back(inputs.empty() ? 0 : inputs.front());
    if (weights && rng.next(4) == 0 && !outputs.empty()) outputs.push_back(outputs.front());
    (void)net.add_transition(activity, std::move(inputs), std::move(outputs));
  }
  return net;
}

Digest mined_nets() {
  Digest digest;
  for (std::uint64_t seed = 1; seed <= 60; ++seed) {
    Lcg rng{seed * 7919 + 17};
    const auto alphabet = 3 + rng.next(8);
    const auto traces = random_traces(rng, alphabet, 40, 14);
    const auto log = log_of(traces);
    walk(minera::to_petri_net(minera::discover_process_tree(log)), traces, digest);
    walk(minera::to_petri_net(minera::discover_heuristics_net(log)), traces, digest);
  }
  return digest;
}

Digest made_up_nets() {
  Digest digest;
  for (std::uint64_t seed = 1; seed <= 4000; ++seed) {
    Lcg rng{seed * 104729 + 5};
    const auto alphabet = 3 + rng.next(4);
    const auto net = random_net(rng, alphabet, seed % 4 == 0);
    walk(net, random_traces(rng, alphabet, 40, 10), digest);
  }
  return digest;
}

#ifndef OE_PRINT_PINS
void same_as_before(const Digest& found, std::uint64_t value, std::size_t lists, std::size_t steps,
                    const std::string& what) {
  check(found.value == value && found.lists == lists && found.steps == steps,
        what + ": " + std::to_string(found.value) + ", " + std::to_string(found.lists) + " prefixes, " +
            std::to_string(found.steps) + " steps");
}

void memo_counts() {
  minera::detail::EnabledSearchMemo memo;
  std::string scratch;
  const auto counts = [](std::initializer_list<int> values) {
    std::string text;
    for (const auto value : values) text.push_back(static_cast<char>(value));
    return text;
  };
  // Two places: the first went from 3 down to 2, the second was empty.
  memo.keep("s", counts({3, 0}), counts({2, 0}), 5);
  check(memo.find("s", counts({3, 0}), scratch) == 5u, "the same counts");
  check(memo.find("s", counts({2, 0}), scratch) == 5u, "one token less, and still never empty");
  check(memo.find("s", counts({90, 0}), scratch) == 5u, "many more tokens");
  check(!memo.find("s", counts({1, 0}), scratch), "a place that would have run empty");
  check(!memo.find("s", counts({3, 1}), scratch), "a token where there was none");
  check(!memo.find("t", counts({3, 0}), scratch), "another shape");
  // A place that ran empty holds for its own count alone.
  memo.keep("e", counts({2}), counts({0}), 1);
  check(memo.find("e", counts({2}), scratch) == 1u, "a place that ran empty, the same count");
  check(!memo.find("e", counts({3}), scratch), "a place that ran empty, one more");
  check(!memo.find("e", counts({1}), scratch), "a place that ran empty, one less");
  // More tokens than "at least 8" tells apart: under the counts as they are.
  memo.keep("m", counts({30}), counts({1}), 2);
  check(memo.find("m", counts({30}), scratch) == 2u, "thirty tokens, nearly all used");
  check(!memo.find("m", counts({29}), scratch), "one of thirty less");
  check(!memo.find("m", counts({31}), scratch), "one more than thirty");
  // Nothing found in thousands of searches: not asked any more.
  minera::detail::EnabledSearchMemo idle;
  check(idle.worthwhile(), "worth asking at first");
  for (int i = 0; i < 5000; ++i) (void)idle.find("s", counts({i % 100}), scratch);
  check(!idle.worthwhile(), "not worth asking after 5,000 misses");
}

// Whether the final marking is one of all those the net reaches; nothing where
// there are more than 1,000.
std::optional<bool> reached_by_search(const minera::PetriNet& net) {
  std::vector<int> start(net.place_count(), 0), final(net.place_count(), 0);
  start[net.source()] = 1;
  final[net.sink()] = 1;
  std::set<std::vector<int>> seen{start};
  std::deque<std::vector<int>> waiting{start};
  while (!waiting.empty()) {
    const auto marking = waiting.front();
    waiting.pop_front();
    for (const auto& transition : net.transitions()) {
      auto next = marking;
      bool enabled = true;
      for (const auto place : transition.inputs) enabled = --next[place] >= 0 && enabled;
      if (!enabled) continue;
      for (const auto place : transition.outputs) ++next[place];
      if (seen.insert(next).second) waiting.push_back(std::move(next));
    }
    if (seen.size() > 1000) return std::nullopt;
  }
  return seen.count(final) != 0;
}

// `width` steps side by side, each once or not at all, and a step after them
// that no run gets to the end of: it leaves a token behind.
minera::PetriNet never_done(std::size_t width) {
  minera::PetriNet net;
  const auto source = net.add_place(), sink = net.add_place(), behind = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  std::vector<std::string> names;
  std::vector<std::size_t> starts, ends;
  for (std::size_t i = 0; i < width; ++i) {
    names.push_back("s" + std::to_string(i));
    starts.push_back(net.add_place());
    ends.push_back(net.add_place());
  }
  names.push_back("end");
  net.set_activities(names);
  (void)net.add_transition(std::nullopt, {source}, starts);
  for (std::size_t i = 0; i < width; ++i) {
    (void)net.add_transition(i, {starts[i]}, {ends[i]});
    (void)net.add_transition(std::nullopt, {ends[i]}, {starts[i]});
  }
  (void)net.add_transition(width, ends, {sink, behind});
  return net;
}

void final_markings() {
  // 2^20 markings, more than a search looks at.
  check(minera::final_marking_reachability(never_done(20)) == minera::FinalMarkingReachability::kUnreachable,
        "a token left behind on a net of a million markings");
  std::size_t reachable = 0, unreachable = 0;
  for (std::uint64_t seed = 1; seed <= 4000; ++seed) {
    Lcg rng{seed * 15485863 + 11};
    const auto net = random_net(rng, 3, false);
    const auto expected = reached_by_search(net);
    if (!expected) continue;
    ++(*expected ? reachable : unreachable);
    check(minera::final_marking_reachability(net) == (*expected ? minera::FinalMarkingReachability::kReachable
                                                                : minera::FinalMarkingReachability::kUnreachable),
          "the final marking of net " + std::to_string(seed) + (*expected ? " is reachable" : " is not reachable"));
  }
  check(reachable >= 80 && unreachable >= 1000, "nets of both kinds: " + std::to_string(reachable) + ", " +
                                                  std::to_string(unreachable));
}
#endif

}  // namespace

int main() {
#ifdef OE_PRINT_PINS
  for (const auto& digest : {mined_nets(), made_up_nets()})
    std::printf("%lluull, %zu, %zu\n", static_cast<unsigned long long>(digest.value), digest.lists, digest.steps);
#else
  const auto both = [](const std::string& how) {
    same_as_before(mined_nets(), 3108580892798741890ull, 29748, 133304, "nets of random logs" + how);
    same_as_before(made_up_nets(), 14343860277875462069ull, 596189, 498900, "random nets" + how);
  };
  both("");
  {
    const minera::detail::ScopedEnabledSearchMemo off(false);
    both(", without the memo");
  }
  memo_counts();
  final_markings();
#endif
  if (failures != 0) {
    std::cerr << failures << " checks failed\n";
    return 1;
  }
  std::cout << "review OE tests passed\n";
  return 0;
}
