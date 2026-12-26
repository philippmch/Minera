#pragma once

#include <algorithm>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <queue>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <type_traits>
#include <utility>
#include <vector>

#include "minera/petri_net.hpp"

namespace minera { struct TokenReplayOptions; }

namespace minera::detail {

// Precision needs every visible activity a marking eventually enables through
// silent transitions. That search is bounded (silent cycles can make it
// unbounded); when the bound is hit the enabled set is incomplete, so the
// search throws this instead of returning a partial answer.
struct SilentSearchBudgetExhausted : std::runtime_error {
  SilentSearchBudgetExhausted()
      : std::runtime_error(
            "precision is not computable: the silent-transition search for "
            "eventually enabled activities exceeded its budget") {}
};

// Expansion budget of that search: markings expanded per queried marking.
inline constexpr std::size_t kEnabledSearchBudget = std::size_t{1} << 16;

// Lowers the budget on the current thread while alive (tests force exhaustion
// on small nets with it). Zero restores the default.
std::size_t enabled_search_budget() noexcept;
class ScopedEnabledSearchBudget {
 public:
  explicit ScopedEnabledSearchBudget(std::size_t budget) noexcept;
  ~ScopedEnabledSearchBudget();
  ScopedEnabledSearchBudget(const ScopedEnabledSearchBudget&) = delete;
  ScopedEnabledSearchBudget& operator=(const ScopedEnabledSearchBudget&) = delete;

 private:
  std::size_t previous_;
};

// Round OE: the precision's searches take the answer of an earlier one that
// went the same way (EnabledSearchMemo). Off on the current thread while
// alive (tests compare the two).
bool enabled_search_memo_enabled() noexcept;
class ScopedEnabledSearchMemo {
 public:
  explicit ScopedEnabledSearchMemo(bool enabled) noexcept;
  ~ScopedEnabledSearchMemo();
  ScopedEnabledSearchMemo(const ScopedEnabledSearchMemo&) = delete;
  ScopedEnabledSearchMemo& operator=(const ScopedEnabledSearchMemo&) = delete;

 private:
  bool previous_;
};

// Round MD: forward token replay of many traces (check_conformance's
// variants, the decorations' firings) walks their shared prefixes once. Off
// on the current thread while alive (tests compare the walk with replaying
// each trace on its own).
bool replay_prefix_walk_enabled() noexcept;
class ScopedReplayPrefixWalk {
 public:
  explicit ScopedReplayPrefixWalk(bool enabled) noexcept;
  ~ScopedReplayPrefixWalk();
  ScopedReplayPrefixWalk(const ScopedReplayPrefixWalk&) = delete;
  ScopedReplayPrefixWalk& operator=(const ScopedReplayPrefixWalk&) = delete;

 private:
  bool previous_;
};

// Visible activities reachable from the exact initial marking through hidden
// transitions. This query does not calculate trace fitness. Throws
// SilentSearchBudgetExhausted when the search cannot finish.
std::vector<std::size_t> initial_enabled_token_activities(
    const PetriNet& net, const TokenReplayOptions& options);

using ReplayMarkingKeys = std::vector<bool>;
using CleaningComponents = std::vector<std::vector<std::size_t>>;
inline constexpr std::size_t kReplayStructuralSearchCap = 4096;
inline constexpr std::size_t kReplayStructuralTrialMemoryCap = 64u * 1024u * 1024u;

template <class Integer>
ReplayMarkingKeys resolve_replay_marking_keys(
    const ReplayMarkingKeys& configured, const std::vector<Integer>& marking,
    std::string_view name) {
  if (!configured.empty() && configured.size() != marking.size())
    throw std::invalid_argument(std::string(name) + " must contain one entry per place");
  auto result = configured.empty() ? ReplayMarkingKeys(marking.size(), false) : configured;
  for (std::size_t place = 0; place < marking.size(); ++place) {
    if (marking[place] == 0) continue;
    if (!configured.empty() && !configured[place])
      throw std::invalid_argument(std::string(name) + " must include every positive-token place");
    result[place] = true;
  }
  return result;
}

inline std::vector<std::string> replay_element_names(
    const std::vector<std::string>& configured, std::size_t count,
    std::string_view prefix, std::string_view name) {
  if (!configured.empty()) {
    if (configured.size() != count)
      throw std::invalid_argument(std::string(name) + " has the wrong element count");
    return configured;
  }
  std::vector<std::string> result;
  result.reserve(count);
  for (std::size_t index = 0; index < count; ++index)
    result.push_back(std::string(prefix) + std::to_string(index));
  return result;
}

// Explicit names win; otherwise a net that carries reference place names
// (process-tree and BPMN conversions) uses them, and any other net the
// positional `p<index>` placeholders.
inline std::vector<std::string> replay_place_names(
    const std::vector<std::string>& configured, const PetriNet& net) {
  if (configured.empty() && net.place_names()) {
    if (net.place_names()->size() != net.place_count())
      throw std::invalid_argument("Petri place name metadata has the wrong size");
    return *net.place_names();
  }
  return replay_element_names(configured, net.place_count(), "p", "place_names");
}

inline PetriTransitionNameList replay_transition_names(
    const std::optional<PetriTransitionNameList>& nullable_names,
    const std::vector<std::string>& string_names, const PetriNet& net) {
  if (nullable_names) {
    if (nullable_names->size() != net.transitions().size())
      throw std::invalid_argument("nullable_transition_names must contain one entry per transition");
    return *nullable_names;
  }
  if (string_names.empty() && net.transition_names()) {
    if (net.transition_names()->size() != net.transitions().size())
      throw std::invalid_argument("Petri transition name metadata has the wrong size");
    return *net.transition_names();
  }
  const auto strings = replay_element_names(string_names, net.transitions().size(), "t", "transition_names");
  return PetriTransitionNameList(strings.begin(), strings.end());
}

inline void validate_forward_transition_name_order(const PetriTransitionNameList& names) {
  if (names.size() < 2) return;
  const auto first_null = std::find(names.begin(), names.end(), std::nullopt);
  if (first_null == names.end()) return;
  // Public stable sorting compares the second element against the first.
  // A later first null necessarily compares against a preceding string.
  const bool at_front = first_null == names.begin();
  const auto left = at_front && names[1] ? "str" : "NoneType";
  const auto right = at_front ? "NoneType" : "str";
  throw std::invalid_argument(std::string("'<' not supported between instances of '")
      + left + "' and '" + right + "'");
}

inline CleaningComponents cleaning_components(const PetriNet& net,
                                       const ReplayMarkingKeys& initial_keys,
                                       const ReplayMarkingKeys& final_keys,
                                       const std::vector<std::string>* place_names = nullptr) {
  if (place_names && place_names->size() != initial_keys.size())
    throw std::invalid_argument("cleaning place names must contain one entry per marking place");
  const auto contains_place = [&](const std::set<std::size_t>& places, std::size_t place) {
    if (!place_names) return places.contains(place);
    return std::any_of(places.begin(), places.end(), [&](const auto existing) {
      return (*place_names)[existing] == (*place_names)[place];
    });
  };
  const auto insert_place = [&](std::set<std::size_t>& places, std::size_t place) {
    if (contains_place(places, place)) return false;
    places.insert(place);
    return true;
  };
  const auto marked_count = [](const ReplayMarkingKeys& keys) {
    return std::count(keys.begin(), keys.end(), true);
  };
  const auto initial_count = marked_count(initial_keys);
  // The public structural helper declines multiple boundary places before
  // attempting to select its initial place. Final-place identity is unused.
  if (initial_count > 1 || marked_count(final_keys) > 1) return {};
  if (initial_count == 0)
    throw std::invalid_argument("Petri token-flood cleaning requires a non-empty initial marking");
  const auto root = static_cast<std::size_t>(
      std::find(initial_keys.begin(), initial_keys.end(), true) - initial_keys.begin());
  // Detached marking slots are isolated vertices in replay's marking domain;
  // they are not added to the net's root topology.
  std::vector<std::vector<std::size_t>> outgoing(initial_keys.size());
  std::vector<std::vector<std::size_t>> outputs(net.transitions().size());
  for (std::size_t t = 0; t < net.transitions().size(); ++t) {
    const auto& transition = net.transitions()[t];
    std::set<std::size_t> inputs(transition.inputs.begin(), transition.inputs.end());
    inputs.insert(transition.reset_inputs.begin(), transition.reset_inputs.end());
    inputs.insert(transition.inhibitor_inputs.begin(), transition.inhibitor_inputs.end());
    for (const auto place : inputs) outgoing[place].push_back(t);
    const std::set<std::size_t> distinct_outputs(transition.outputs.begin(), transition.outputs.end());
    outputs[t].assign(distinct_outputs.begin(), distinct_outputs.end());
  }
  std::set<std::vector<std::size_t>> unique;
  std::size_t generated = 0;
  std::size_t stored_members = 0;
  const auto expand = [&](auto&& self, std::set<std::size_t> component,
                          std::set<std::size_t> visited, std::size_t depth) -> void {
    if (++generated > kReplayStructuralSearchCap)
      throw std::runtime_error("Petri usage replay exceeded the cleaning-component state limit");
    if (depth < 6) {
      std::queue<std::size_t> pending;
      for (const auto place : component) if (!contains_place(visited, place)) pending.push(place);
      while (!pending.empty()) {
        const auto place = pending.front(); pending.pop();
        if (!insert_place(visited, place)) continue;
        std::vector<std::vector<std::size_t>> branches;
        for (const auto t : outgoing[place]) {
          std::vector<std::size_t> choices;
          for (const auto output : outputs[t])
            if (!contains_place(visited, output)) choices.push_back(output);
          if (choices.size() > 1) branches.push_back(std::move(choices));
          else if (choices.size() == 1 && insert_place(component, choices[0]))
            pending.push(choices[0]);
        }
        // Recurse before draining the linear worklist. A queued place can
        // lead to another split and belongs to each of these branches.
        // Already visited output names do not contribute a split choice;
        // distinct unvisited identities still count separately.
        for (const auto& choices : branches) {
          for (const auto output : choices) {
            auto branch = component;
            insert_place(branch, output);
            self(self, std::move(branch), visited, depth + 1);
          }
        }
      }
    }
    // Prefix components are part of the public traversal. Each split is
    // explored independently, with a separate visited set for every branch.
    // Public components contain place names. Traversal stops when a name is
    // already present; cleaning membership includes every place with that
    // name, including aliases outside the traversed topology.
    std::vector<std::size_t> members;
    if (place_names) {
      for (std::size_t place = 0; place < place_names->size(); ++place)
        if (contains_place(component, place)) members.push_back(place);
    } else members.assign(component.begin(), component.end());
    if (unique.insert(members).second) {
      if (members.size() > 1'000'000 - stored_members)
        throw std::runtime_error("Petri usage replay exceeded the cleaning-component size limit");
      stored_members += members.size();
    }
  };
  expand(expand, {root}, {}, 0);
  return {unique.begin(), unique.end()};
}

inline ReplayMarkingKeys cleaning_introduced_places(
    const ReplayMarkingKeys& keys, const ReplayMarkingKeys& before,
    const std::vector<std::string>& place_names) {
  std::set<std::string> previous_names;
  for (std::size_t place = 0; place < before.size(); ++place)
    if (before[place]) previous_names.insert(place_names[place]);
  ReplayMarkingKeys introduced(keys.size(), false);
  for (std::size_t place = 0; place < keys.size(); ++place)
    introduced[place] = keys[place] && !previous_names.contains(place_names[place]);
  return introduced;
}

inline ReplayMarkingKeys cleaning_unique_place_names(
    const ReplayMarkingKeys& keys, const std::vector<std::string>& place_names) {
  std::map<std::string, std::size_t> occurrences;
  for (std::size_t place = 0; place < keys.size(); ++place)
    if (keys[place]) ++occurrences[place_names[place]];
  ReplayMarkingKeys unique(keys.size(), false);
  for (std::size_t place = 0; place < keys.size(); ++place)
    unique[place] = keys[place] && occurrences[place_names[place]] == 1;
  return unique;
}

struct HiddenPlacePath {
  std::size_t source;
  std::size_t target;
  std::vector<std::size_t> transitions;
};

// Exhaustive hidden routing trials pool the transitions from all structural
// candidate paths, then search each transition at most once per trial.  The
// marking and membership keys are copied into every breadth-first node so a
// failed trial cannot affect the caller's replay state.
template <class Marking, class MarkingKeys, class Enabled, class Fire>
std::vector<std::size_t> exhaustive_hidden_transition_trial(
    std::size_t selected, const std::vector<HiddenPlacePath>& paths,
    const std::vector<bool>& outer_visited, const Marking& initial_marking,
    const MarkingKeys& initial_keys, const Enabled& enabled, const Fire& fire) {
  std::vector<std::size_t> pool;
  std::set<std::size_t> pooled;
  for (const auto& path : paths) {
    for (const auto transition : path.transitions) {
      if (pooled.insert(transition).second) pool.push_back(transition);
    }
  }

  struct Node {
    Marking marking;
    MarkingKeys keys;
    std::vector<bool> used;
    std::vector<std::size_t> path;
  };

  const auto checked_add = [](std::size_t left, std::size_t right,
                             std::size_t& result) {
    if (right > std::numeric_limits<std::size_t>::max() - left) return false;
    result = left + right;
    return true;
  };
  const auto checked_product = [](std::size_t left, std::size_t right,
                                  std::size_t& result) {
    if (left != 0 && right > std::numeric_limits<std::size_t>::max() / left)
      return false;
    result = left * right;
    return true;
  };
  const auto payload_bytes = [&](std::size_t marking_size, std::size_t keys_size,
                                 std::size_t used_size, std::size_t path_size) {
    std::size_t bytes = sizeof(Node);
    const auto add_product = [&](std::size_t count, std::size_t element_size) {
      std::size_t product = 0;
      if (!checked_product(count, element_size, product)) return false;
      return checked_add(bytes, product, bytes);
    };
    if (!add_product(marking_size, sizeof(typename Marking::value_type)) ||
        !add_product(keys_size, sizeof(typename MarkingKeys::value_type)) ||
        !add_product(used_size, sizeof(bool)) ||
        !add_product(path_size, sizeof(std::size_t)))
      return std::numeric_limits<std::size_t>::max();
    return bytes;
  };
  const auto memory_error = [] {
    throw std::runtime_error(
        "Petri replay exceeded the exhaustive hidden trial memory limit");
  };
  const auto initial_bytes = payload_bytes(initial_marking.size(), initial_keys.size(),
                                           outer_visited.size(), 0);
  if (initial_bytes > kReplayStructuralTrialMemoryCap) memory_error();

  std::queue<Node> pending;
  pending.push(Node{initial_marking, initial_keys, outer_visited, {}});
  std::size_t retained_bytes = initial_bytes;
  std::size_t queued = 1;
  std::size_t explored = 0;
  while (!pending.empty()) {
    if (++explored > kReplayStructuralSearchCap)
      throw std::runtime_error("Petri replay exceeded the exhaustive hidden trial state limit");
    Node current = std::move(pending.front());
    pending.pop();
    if (enabled(current.marking, selected)) return current.path;
    for (const auto transition : pool) {
      if (current.used[transition] || !enabled(current.marking, transition)) continue;
      const auto next_path_size = current.path.size() + 1;
      const auto next_bytes = payload_bytes(current.marking.size(), current.keys.size(),
                                            current.used.size(), next_path_size);
      std::size_t retained_with_next = 0;
      if (next_bytes == std::numeric_limits<std::size_t>::max() ||
          !checked_add(retained_bytes, next_bytes, retained_with_next) ||
          retained_with_next > kReplayStructuralTrialMemoryCap)
        memory_error();
      Node next = current;
      fire(next.marking, next.keys, transition);
      next.used[transition] = true;
      next.path.push_back(transition);
      retained_bytes = retained_with_next;
      if (++queued > kReplayStructuralSearchCap)
        throw std::runtime_error("Petri replay exceeded the exhaustive hidden trial queue limit");
      pending.push(std::move(next));
    }
    retained_bytes -= payload_bytes(current.marking.size(), current.keys.size(),
                                    current.used.size(), current.path.size());
  }
  return {};
}

// Visits the marked places in ascending order. libstdc++ hands out a
// vector<bool>'s bits one at a time; a net of 18,000 places with a few marked
// is read by its words there (round MP: listing them was a sixth of the CPU
// time of opening a log with 400 different steps).
template <class Visit>
void each_marked_place(const ReplayMarkingKeys& keys, Visit&& visit) {
#if defined(__GLIBCXX__)
  using Word = std::remove_cv_t<std::remove_pointer_t<decltype(keys.begin()._M_p)>>;
  constexpr std::size_t kBits = sizeof(Word) * 8;
  const Word* words = keys.begin()._M_p;
  for (std::size_t begin = 0; begin < keys.size(); begin += kBits) {
    Word left = words[begin / kBits];
    if (const auto size = keys.size() - begin; size < kBits) left &= (Word(1) << size) - 1;
    for (; left != 0; left &= left - 1) visit(begin + static_cast<std::size_t>(std::countr_zero(left)));
  }
#else
  for (std::size_t place = 0; place < keys.size(); ++place)
    if (keys[place]) visit(place);
#endif
}

// Structural place paths deliberately ignore enabling while searching. Replay
// can retain an enabled prefix even when a later multi-input join is blocked.
//
// The breadth-first tree grown from a source place depends only on the net,
// the silent outgoing order and the length bound, never on the marking, so
// SilentPlacePathIndex grows each source's tree once and every later query
// only reads paths off it. silent_place_paths answers one query with a
// throwaway index; both produce the same paths, order and errors.
class SilentPlacePathIndex {
 public:
  SilentPlacePathIndex(const PetriNet& net, std::size_t place_count,
                       std::size_t max_path_length = 51,
                       const std::vector<std::vector<std::size_t>>* outgoing_order = nullptr)
      : net_(&net), max_path_length_(max_path_length), outgoing_(place_count),
        trees_(place_count) {
    if (outgoing_order) order_ = *outgoing_order;
    has_order_ = outgoing_order != nullptr;
    for (std::size_t t = 0; t < net.transitions().size(); ++t) {
      const auto& transition = net.transitions()[t];
      if (!transition.silent()) continue;
      std::set<std::size_t> inputs(transition.inputs.begin(), transition.inputs.end());
      inputs.insert(transition.reset_inputs.begin(), transition.reset_inputs.end());
      inputs.insert(transition.inhibitor_inputs.begin(), transition.inhibitor_inputs.end());
      for (const auto place : inputs) outgoing_[place].push_back(t);
    }
    if (outgoing_order) {
      outgoing_.assign(place_count, {});
      for (std::size_t place = 0; place < outgoing_order->size(); ++place)
        for (const auto transition : (*outgoing_order)[place])
          if (net.transitions()[transition].silent()) outgoing_[place].push_back(transition);
    }
    any_outgoing_ = std::any_of(outgoing_.begin(), outgoing_.end(),
                                [](const auto& transitions) { return !transitions.empty(); });
  }

  // The marked places a path to one of the targets can start from; the paths
  // of a query depend on those only. In a net of twenty branches side by side
  // that is the one branch the target lies in, so a memo of answers by these
  // keys is asked the same question again where the whole marking never comes
  // back (round MZ). The keys themselves where the net is very large.
  [[nodiscard]] ReplayMarkingKeys path_sources(const ReplayMarkingKeys& source_keys,
                                               const ReplayMarkingKeys& target_keys) const {
    if (trees_.size() > kSourceIndexPlaces || source_keys.size() != trees_.size()) return source_keys;
    if (sources_.size() != trees_.size()) sources_.resize(trees_.size());
    ReplayMarkingKeys result(source_keys.size(), false);
    each_marked_place(target_keys, [&](std::size_t target) {
      if (target >= sources_.size()) return;
      auto& sources = sources_[target];
      if (!sources) sources = sources_to(target);
      for (const auto place : *sources)
        if (source_keys[place]) result[place] = true;
    });
    return result;
  }

  // Whether any path can exist: some silent transition leaves some place.
  [[nodiscard]] bool any_outgoing() const noexcept { return any_outgoing_; }

  // Whether this index answers queries with these parameters.
  [[nodiscard]] bool matches(const PetriNet& net, std::size_t place_count,
                             std::size_t max_path_length,
                             const std::vector<std::vector<std::size_t>>* outgoing_order) const {
    if (net_ != &net || trees_.size() != place_count || max_path_length_ != max_path_length ||
        has_order_ != (outgoing_order != nullptr))
      return false;
    return !outgoing_order || *outgoing_order == order_;
  }

  [[nodiscard]] std::vector<HiddenPlacePath> paths(
      const ReplayMarkingKeys& source_keys, const ReplayMarkingKeys& target_keys,
      const std::vector<std::string>& place_names) const {
    auto result = unsorted_paths(source_keys, target_keys);
    std::sort(result.begin(), result.end(), [&](const auto& left, const auto& right) {
      return std::tuple{left.transitions.size(), std::string_view(place_names[left.source]), std::string_view(place_names[left.target]), left.source, left.target}
           < std::tuple{right.transitions.size(), std::string_view(place_names[right.source]), std::string_view(place_names[right.target]), right.source, right.target};
    });
    return result;
  }

  // The same paths, order and errors as paths(place_names), given
  // name_rank = name_ranks(place_names): equal ranks for equal names and rank
  // order equal to name order, so integer compares replace string compares.
  [[nodiscard]] std::vector<HiddenPlacePath> ranked_paths(
      const ReplayMarkingKeys& source_keys, const ReplayMarkingKeys& target_keys,
      const std::vector<std::size_t>& name_rank) const {
    auto result = unsorted_paths(source_keys, target_keys);
    std::sort(result.begin(), result.end(), [&](const auto& left, const auto& right) {
      return std::tuple{left.transitions.size(), name_rank[left.source], name_rank[left.target], left.source, left.target}
           < std::tuple{right.transitions.size(), name_rank[right.source], name_rank[right.target], right.source, right.target};
    });
    return result;
  }

 private:
  std::vector<HiddenPlacePath> unsorted_paths(const ReplayMarkingKeys& source_keys,
                                              const ReplayMarkingKeys& target_keys) const {
    std::vector<HiddenPlacePath> result;
    if (!any_outgoing_) return result;
    std::size_t stored_steps = 0;
    // The marked targets, in ascending order, listed once for all sources.
    std::vector<std::size_t> targets;
    each_marked_place(target_keys, [&](std::size_t target) { targets.push_back(target); });
    each_marked_place(source_keys, [&](std::size_t source) {
      // No silent transition leaves the place: no paths from it.
      if (outgoing_[source].empty()) return;
      const Tree& tree = tree_from(source);
      if (tree.overflow)
        throw std::runtime_error("Petri usage replay exceeded the silent place-path state limit");
      // The marked places among the reached ones, from the shorter list.
      const bool few_reached = tree.places.size() < targets.size();
      for (const auto target : few_reached ? tree.places : targets) {
        if ((few_reached ? target >= target_keys.size() || !target_keys[target]
                         : !tree.holds(target)) ||
            (target == source && tree.cycle_parent == kNone)) continue;
        HiddenPlacePath path{source, target, {}};
        auto place = target;
        if (target == source) {
          path.transitions.push_back(tree.cycle_transition);
          place = tree.cycle_parent;
        }
        for (auto at = tree.find(place); tree.via[at] != kNone; at = tree.parent[at])
          path.transitions.push_back(tree.via[at]);
        std::reverse(path.transitions.begin(), path.transitions.end());
        if (path.transitions.size() > 1'000'000 - stored_steps)
          throw std::runtime_error("Petri usage replay exceeded the silent place-path size limit");
        stored_steps += path.transitions.size();
        result.push_back(std::move(path));
      }
    });
    return result;
  }

  static constexpr std::size_t kNone = std::numeric_limits<std::size_t>::max();
  // Round MI: a tree holds the places it reached, not a parent and a via
  // slot for every place of the net: the heuristics net of a log of 400
  // steps has 12,041 places, a tree per queried source took 190 KB, and the
  // open's replays held 10 GB of them (the server was killed). `places` is
  // ascending; `parent` (a position in `places`) and `via` are beside it (the
  // source is its own parent, with no via).
  struct Tree {
    std::vector<std::size_t> places, parent, via;
    std::size_t cycle_parent = kNone, cycle_transition = kNone;
    // The search passed kReplayStructuralSearchCap; a query from this source
    // fails, as the uncached search did.
    bool overflow = false;

    std::vector<std::uint64_t> reached;  // a bit for each place of the net
    [[nodiscard]] bool holds(std::size_t place) const {
      return place / 64 < reached.size() && ((reached[place / 64] >> (place % 64)) & 1u) != 0;
    }
    // The position of `place` among the reached places, or kNone.
    [[nodiscard]] std::size_t find(std::size_t place) const {
      const auto at = std::lower_bound(places.begin(), places.end(), place);
      return at != places.end() && *at == place ? static_cast<std::size_t>(at - places.begin()) : kNone;
    }
  };

  static constexpr std::size_t kSourceIndexPlaces = 4096;
  // The places a path of at most max_path_length_ steps leads from to
  // `target`, itself included.
  std::vector<std::uint32_t> sources_to(std::size_t target) const {
    if (incoming_.empty()) {
      incoming_.resize(trees_.size());
      for (std::size_t place = 0; place < outgoing_.size(); ++place)
        for (const auto t : outgoing_[place])
          for (const auto output : net_->transitions()[t].outputs)
            if (output < incoming_.size()) incoming_[output].push_back(static_cast<std::uint32_t>(place));
      for (auto& places : incoming_) {
        std::sort(places.begin(), places.end());
        places.erase(std::unique(places.begin(), places.end()), places.end());
      }
    }
    std::vector<char> seen(trees_.size(), 0);
    std::vector<std::uint32_t> reached{static_cast<std::uint32_t>(target)};
    seen[target] = 1;
    std::size_t begin = 0;
    for (std::size_t distance = 0; distance < max_path_length_ && begin < reached.size(); ++distance) {
      const auto end = reached.size();
      for (; begin < end; ++begin)
        for (const auto place : incoming_[reached[begin]])
          if (!seen[place]) {
            seen[place] = 1;
            reached.push_back(place);
          }
    }
    return reached;
  }

  const Tree& tree_from(std::size_t source) const {
    auto& slot = trees_[source];
    if (slot) return *slot;
    const std::size_t places = trees_.size();
    // Scratch for the search, kNone again for every place once it is done.
    if (scratch_parent_.size() != places) {
      scratch_parent_.assign(places, kNone);
      scratch_via_.assign(places, kNone);
    }
    std::vector<std::size_t> reached{source};
    Tree tree;
    scratch_parent_[source] = source;
    // Each place with its distance from the source.
    std::queue<std::pair<std::size_t, std::size_t>> pending;
    pending.push({source, 0});
    std::size_t visited = 1;
    while (!pending.empty() && !tree.overflow) {
      const auto [place, distance] = pending.front(); pending.pop();
      if (distance >= max_path_length_) continue;
      for (const auto t : outgoing_[place]) {
        for (const auto output : net_->transitions()[t].outputs) {
          // Retain the first nonempty source cycle without changing the empty
          // BFS seed. Re-enqueuing the source would corrupt its other paths.
          if (output == source && tree.cycle_parent == kNone) {
            tree.cycle_parent = place;
            tree.cycle_transition = t;
          }
          if (scratch_parent_[output] != kNone) continue;
          if (++visited > kReplayStructuralSearchCap) {
            tree.overflow = true;
            break;
          }
          scratch_parent_[output] = place;
          scratch_via_[output] = t;
          reached.push_back(output);
          pending.push({output, distance + 1});
        }
        if (tree.overflow) break;
      }
    }
    std::sort(reached.begin(), reached.end());
    if (!tree.overflow) {
      tree.places = reached;
      tree.reached.assign((places + 63) / 64, 0);
      for (const auto place : reached) tree.reached[place / 64] |= std::uint64_t{1} << (place % 64);
      tree.parent.reserve(reached.size());
      tree.via.reserve(reached.size());
      for (const auto place : reached) {
        tree.parent.push_back(tree.find(scratch_parent_[place]));
        tree.via.push_back(scratch_via_[place]);
      }
    }
    for (const auto place : reached) scratch_parent_[place] = scratch_via_[place] = kNone;
    slot = std::move(tree);
    return *slot;
  }

  const PetriNet* net_;
  std::size_t max_path_length_;
  bool has_order_ = false;
  std::vector<std::vector<std::size_t>> order_;
  std::vector<std::vector<std::size_t>> outgoing_;
  bool any_outgoing_ = false;
  mutable std::vector<std::optional<Tree>> trees_;
  mutable std::vector<std::vector<std::uint32_t>> incoming_;  // by place: where a silent step into it starts
  mutable std::vector<std::optional<std::vector<std::uint32_t>>> sources_;  // by target
  mutable std::vector<std::size_t> scratch_parent_, scratch_via_;
};

// The rank of each name among the distinct names in ascending order.
inline std::vector<std::size_t> name_ranks(const std::vector<std::string>& names) {
  std::vector<std::string_view> sorted(names.begin(), names.end());
  std::sort(sorted.begin(), sorted.end());
  sorted.erase(std::unique(sorted.begin(), sorted.end()), sorted.end());
  std::vector<std::size_t> ranks(names.size());
  for (std::size_t i = 0; i < names.size(); ++i)
    ranks[i] = static_cast<std::size_t>(
        std::lower_bound(sorted.begin(), sorted.end(), std::string_view(names[i])) - sorted.begin());
  return ranks;
}

inline std::vector<HiddenPlacePath> silent_place_paths(
    const ReplayMarkingKeys& source_keys, const ReplayMarkingKeys& target_keys, const PetriNet& net,
    const std::vector<std::string>& place_names,
    std::size_t max_path_length = 51,
    const std::vector<std::vector<std::size_t>>* outgoing_order = nullptr) {
  return SilentPlacePathIndex(net, source_keys.size(), max_path_length, outgoing_order)
      .paths(source_keys, target_keys, place_names);
}

// Public hidden routing first fires enabled path prefixes, then recomputes
// paths and explores blocked dependencies. Visiting a target is distinct from
// firing it: a failed recursive attempt still suppresses later visits.
inline const std::vector<HiddenPlacePath>& hidden_paths_of(const std::vector<HiddenPlacePath>& paths) {
  return paths;
}
inline const std::vector<HiddenPlacePath>& hidden_paths_of(
    const std::shared_ptr<const std::vector<HiddenPlacePath>>& paths) {
  return *paths;
}

template <class Required, class Candidates, class Enabled, class Emit, class Trial>
void route_hidden_dependencies(std::size_t transition_count, std::size_t target,
                               bool exhaustive, const Candidates& candidates,
                               const Required& required,
                               const Enabled& enabled, const Emit& emit,
                               const Trial& trial) {
  std::vector<bool> visited(transition_count, false);
  // Both modes allow one dependency expansion below the selected transition.
  // Exhaustive mode differs by trying each candidate transactionally before
  // it commits any prefix; it does not reduce the search depth.
  constexpr std::size_t recursion_limit = 2;
  std::size_t calls = 0;
  const auto explore = [&](auto&& self, std::size_t selected, std::size_t depth) -> void {
    if (depth >= recursion_limit || visited[selected]) return;
    if (++calls > kReplayStructuralSearchCap)
      throw std::runtime_error("Petri replay exceeded the pre-event routing state limit");
    visited[selected] = true;
    // Freeze the selected transition's deficient input keys for this
    // invocation.  Candidate paths still recompute from the caller's live
    // marking keys, but the target requirement must not change after an
    // enabled prefix has fired.
    const auto required_keys = required(selected);
    // Candidates may hand back the paths or a shared pointer to cached ones.
    const auto initial_holder = candidates(selected, required_keys);
    const auto& initial_paths = hidden_paths_of(initial_holder);
    if (exhaustive) {
      // The public exhaustive helper pools candidate transitions and searches
      // the pool transactionally. Only a successful path affects the caller.
      const auto accepted = trial(selected, initial_paths, visited);
      for (const auto transition : accepted) emit(transition);
      if (enabled(selected)) return;
    } else {
      for (const auto& path : initial_paths) {
        bool progressed = false;
        for (const auto transition : path.transitions) {
          if (visited[transition]) continue;
          if (!enabled(transition)) break;
          emit(transition);
          visited[transition] = true;
          progressed = true;
        }
        if (!progressed || enabled(selected)) break;
      }
    }
    if (enabled(selected)) return;
    const auto paths_holder = candidates(selected, required_keys);
    for (const auto& path : hidden_paths_of(paths_holder)) {
      for (const auto transition : path.transitions) {
        if (visited[transition]) continue;
        if (!enabled(transition)) self(self, transition, depth + 1);
        // Recursion may have visited this transition without firing it.
        if (enabled(transition)) {
          emit(transition);
          visited[transition] = true;
        }
        // A still-blocked dependency does not discard later path steps, and
        // enabling the selected transition does not end the pass either: the
        // reference keeps firing (or recursing into) every remaining unvisited
        // step of every recomputed path, in both exploration modes.
      }
    }
  };
  explore(explore, target, 0);
}

}  // namespace minera::detail
