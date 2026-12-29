#include "minera/decomposed_reference.hpp"

#include <algorithm>
#include <cstdint>
#include <deque>
#include <functional>
#include <map>
#include <queue>
#include <tuple>
#include <utility>

namespace minera {

namespace {

constexpr long long kDeviation = 10000;
constexpr long long kSilent = 1;
constexpr std::size_t kMaxStates = 5000000;

using Transition = std::pair<std::string, std::optional<std::string>>;

DecomposedReferenceComponent component_of(const DecomposedReferenceNet& net, const std::set<std::string>& places) {
  DecomposedReferenceComponent out;
  out.net.places.assign(places.begin(), places.end());
  std::set<std::string> touched;
  for (const auto& [source, target] : net.arcs) {
    if (places.count(source)) {
      touched.insert(target);
      out.net.arcs.emplace_back(source, target);
    } else if (places.count(target)) {
      touched.insert(source);
      out.net.arcs.emplace_back(source, target);
    }
  }
  std::sort(out.net.arcs.begin(), out.net.arcs.end());
  for (const auto& transition : net.transitions) {
    if (!touched.count(transition.first)) continue;
    out.net.transitions.push_back(transition);
    if (transition.second) out.labels.push_back(*transition.second);
  }
  std::sort(out.net.transitions.begin(), out.net.transitions.end());
  std::sort(out.labels.begin(), out.labels.end());
  for (const auto& entry : net.initial)
    if (places.count(entry.first)) out.net.initial.push_back(entry);
  for (const auto& entry : net.final)
    if (places.count(entry.first)) out.net.final.push_back(entry);
  std::sort(out.net.initial.begin(), out.net.initial.end());
  std::sort(out.net.final.begin(), out.net.final.end());
  return out;
}

// The synchronous product of a trace and a net, searched by Dijkstra. States
// are numbered as they are reached and ties go to the lower number, so how a
// state is looked up does not show: a hash table over markings that lie one
// behind the other (round PS; a map of vectors took two thirds of the time).
class Aligner {
 public:
  explicit Aligner(const DecomposedReferenceNet& net) : places_(net.places.size()) {
    std::map<std::string, std::size_t> index;
    for (std::size_t p = 0; p < net.places.size(); ++p) index.emplace(net.places[p], p);
    std::map<std::string, std::size_t> transition;
    for (std::size_t t = 0; t < net.transitions.size(); ++t) transition.emplace(net.transitions[t].first, t);
    transitions_.resize(net.transitions.size());
    for (std::size_t t = 0; t < net.transitions.size(); ++t) {
      transitions_[t].name = net.transitions[t].first;
      transitions_[t].label = net.transitions[t].second;
    }
    for (const auto& [source, target] : net.arcs) {
      if (index.count(source) && transition.count(target))
        transitions_[transition.at(target)].needs.push_back({index.at(source), 1});
      if (transition.count(source) && index.count(target))
        transitions_[transition.at(source)].gives.push_back(index.at(target));
    }
    for (auto& [name, label, needs, gives] : transitions_) {
      std::sort(needs.begin(), needs.end());
      std::vector<std::pair<std::size_t, int>> joined;
      for (const auto& [place, tokens] : needs) {
        if (!joined.empty() && joined.back().first == place) joined.back().second += tokens;
        else joined.emplace_back(place, tokens);
      }
      needs = std::move(joined);
    }
    start_.assign(places_, 0);
    final_.assign(places_, 0);
    for (const auto& [place, tokens] : net.initial) start_[index.at(place)] += static_cast<int>(tokens);
    for (const auto& [place, tokens] : net.final) final_[index.at(place)] += static_cast<int>(tokens);
  }

  // `searching` is called now and then, and ends a long search by throwing.
  std::optional<DecomposedReferenceAlignment> run(const std::vector<std::string>& trace,
                                                  const std::function<void()>& searching = {}) {
    markings_.clear();
    states_.clear();
    table_.assign(64, 0);
    using Entry = std::pair<long long, std::size_t>;
    std::priority_queue<Entry, std::vector<Entry>, std::greater<>> open;
    const auto reach = [&](const std::vector<int>& marking, std::size_t position, long long cost, std::size_t parent, int kind,
                           std::size_t transition) {
      const auto [at, added] = number_of(marking, position);
      auto& state = states_[at];
      if (!added && (state.closed || cost >= state.cost)) return;
      state.cost = cost;
      state.parent = parent;
      state.kind = kind;
      state.transition = transition;
      open.emplace(cost, at);
    };
    reach(start_, 0, 0, static_cast<std::size_t>(-1), -1, 0);
    std::vector<int> here(places_), next(places_);
    std::size_t closed = 0;
    while (!open.empty()) {
      const auto [cost, at] = open.top();
      open.pop();
      if (states_[at].closed || cost != states_[at].cost) continue;
      states_[at].closed = true;
      std::copy_n(markings_.begin() + static_cast<std::ptrdiff_t>(at * places_), places_, here.begin());
      const auto position = states_[at].position;
      if (position == trace.size() && here == final_) return path(at, trace);
      if (states_.size() > kMaxStates) throw DecomposedReferenceError("alignment search exceeds its state limit");
      if (searching && ++closed % 4096 == 0) searching();
      if (position < trace.size()) reach(here, position + 1, cost + kDeviation, at, 0, 0);
      for (std::size_t t = 0; t < transitions_.size(); ++t) {
        const auto& transition = transitions_[t];
        // A count beyond an int has come out negative: more than is needed.
        if (!std::all_of(transition.needs.begin(), transition.needs.end(),
                         [&](const auto& need) { return here[need.first] < 0 || here[need.first] >= need.second; }))
          continue;
        next = here;
        for (const auto& [place, tokens] : transition.needs) next[place] -= tokens;
        for (const auto place : transition.gives) ++next[place];
        reach(next, position, cost + (transition.label ? kDeviation : kSilent), at, 1, t);
        if (transition.label && position < trace.size() && trace[position] == *transition.label)
          reach(next, position + 1, cost, at, 2, t);
      }
    }
    return std::nullopt;
  }

 private:
  struct NetTransition {
    std::string name;
    std::optional<std::string> label;
    std::vector<std::pair<std::size_t, int>> needs;  // place and tokens
    std::vector<std::size_t> gives;
  };
  struct State {
    std::size_t position = 0;
    std::size_t hash = 0;
    long long cost = 0;
    std::size_t parent = 0;
    std::size_t transition = 0;
    int kind = -1;  // 0 log, 1 model, 2 sync
    bool closed = false;
  };

  // The state's number, and whether it is a new one.
  std::pair<std::size_t, bool> number_of(const std::vector<int>& marking, std::size_t position) {
    std::uint64_t mixed = position + 1;
    for (const int tokens : marking) {
      mixed = (mixed ^ static_cast<std::uint32_t>(tokens)) * 0x9E3779B97F4A7C15ULL;
      mixed ^= mixed >> 32;
    }
    const auto hash = static_cast<std::size_t>(mixed);
    auto slot = hash & (table_.size() - 1);
    for (; table_[slot] != 0; slot = (slot + 1) & (table_.size() - 1)) {
      const std::size_t at = table_[slot] - 1;
      const auto& state = states_[at];
      if (state.hash == hash && state.position == position &&
          std::equal(marking.begin(), marking.end(), markings_.begin() + static_cast<std::ptrdiff_t>(at * places_)))
        return {at, false};
    }
    const auto at = states_.size();
    table_[slot] = static_cast<std::uint32_t>(at + 1);
    markings_.insert(markings_.end(), marking.begin(), marking.end());
    auto& state = states_.emplace_back();
    state.position = position;
    state.hash = hash;
    if (states_.size() * 2 > table_.size()) {
      table_.assign(table_.size() * 4, 0);
      for (std::size_t n = 0; n < states_.size(); ++n) {
        auto place = states_[n].hash & (table_.size() - 1);
        while (table_[place] != 0) place = (place + 1) & (table_.size() - 1);
        table_[place] = static_cast<std::uint32_t>(n + 1);
      }
    }
    return {at, true};
  }

  DecomposedReferenceAlignment path(std::size_t at, const std::vector<std::string>& trace) const {
    DecomposedReferenceAlignment out;
    out.cost = states_[at].cost;
    while (states_[at].kind >= 0) {
      const auto& step = states_[at];
      const auto position = states_[step.parent].position;
      DecomposedReferenceMove move;
      if (step.kind == 1) {
        move.trace_transition = ">>";
        move.log = ">>";
      } else {
        move.log = trace[position];
        move.trace_transition = "t_" + move.log + "_" + std::to_string(position);
      }
      if (step.kind == 0) {
        move.model_transition = ">>";
        move.model = ">>";
      } else {
        move.model_transition = transitions_[step.transition].name;
        move.model = transitions_[step.transition].label;
      }
      out.moves.push_back(std::move(move));
      at = step.parent;
    }
    std::reverse(out.moves.begin(), out.moves.end());
    return out;
  }

  std::size_t places_;
  std::vector<NetTransition> transitions_;
  std::vector<int> start_, final_;
  // The states of the search under way.
  std::vector<int> markings_;
  std::vector<State> states_;
  std::vector<std::uint32_t> table_;  // number + 1, 0 where there is none
};

using Activities = std::map<std::string, std::vector<int>>;

Activities activities_of(const DecomposedReferenceMoves& moves) {
  Activities out;
  for (const auto& move : moves)
    if (move.log != ">>") out[move.log].push_back(move.model == ">>" ? 1 : 0);
  return out;
}

std::vector<std::string> transition_set(const DecomposedReferenceComponent& component) {
  std::vector<std::string> out;
  for (const auto& transition : component.net.transitions) out.push_back(transition.first);
  std::sort(out.begin(), out.end());
  return out;
}

}  // namespace

std::vector<DecomposedReferenceComponent> reference_decompose(const DecomposedReferenceNet& net) {
  std::map<std::string, std::size_t> index;
  for (std::size_t p = 0; p < net.places.size(); ++p) index.emplace(net.places[p], p);
  std::map<std::string, std::vector<std::size_t>> touching;
  for (const auto& [source, target] : net.arcs) {
    if (index.count(source)) touching[target].push_back(index.at(source));
    if (index.count(target)) touching[source].push_back(index.at(target));
  }
  std::map<std::string, std::size_t> label_count;
  std::map<std::string, std::string> last;
  for (const auto& [name, label] : net.transitions)
    if (label) ++label_count[*label], last[*label] = name;
  std::vector<std::size_t> parent(net.places.size());
  for (std::size_t p = 0; p < parent.size(); ++p) parent[p] = p;
  std::function<std::size_t(std::size_t)> root = [&](std::size_t p) {
    return parent[p] == p ? p : parent[p] = root(parent[p]);
  };
  for (const auto& [name, label] : net.transitions) {
    if (label && (label_count[*label] < 2 || last[*label] != name)) continue;
    const auto& places = touching[name];
    for (std::size_t k = 1; k < places.size(); ++k) parent[root(places[k])] = root(places[0]);
  }
  std::vector<std::size_t> order;
  std::map<std::size_t, std::set<std::string>> groups;
  for (std::size_t p = 0; p < net.places.size(); ++p) {
    const auto r = root(p);
    if (!groups.count(r)) order.push_back(r);
    groups[r].insert(net.places[p]);
  }
  std::vector<DecomposedReferenceComponent> out;
  for (const auto r : order) out.push_back(component_of(net, groups[r]));
  return out;
}

DecomposedReferenceComponent reference_decomposed_merge(const std::vector<DecomposedReferenceComponent>& components) {
  std::set<std::string> places;
  std::map<std::string, std::optional<std::string>> transitions;
  std::set<std::pair<std::string, std::string>> arcs;
  std::map<std::string, std::size_t> initial, final;
  for (const auto& component : components) {
    places.insert(component.net.places.begin(), component.net.places.end());
    for (const auto& transition : component.net.transitions) transitions[transition.first] = transition.second;
    arcs.insert(component.net.arcs.begin(), component.net.arcs.end());
    for (const auto& [place, tokens] : component.net.initial) initial[place] = tokens;
    for (const auto& [place, tokens] : component.net.final) final[place] = tokens;
  }
  DecomposedReferenceComponent out;
  out.net.places.assign(places.begin(), places.end());
  for (const auto& transition : transitions) {
    out.net.transitions.push_back(transition);
    if (transition.second) out.labels.push_back(*transition.second);
  }
  std::sort(out.labels.begin(), out.labels.end());
  out.net.arcs.assign(arcs.begin(), arcs.end());
  out.net.initial.assign(initial.begin(), initial.end());
  out.net.final.assign(final.begin(), final.end());
  return out;
}

long long reference_decomposed_move_cost(const DecomposedReferenceMove& move) {
  if (move.log != ">>" && move.model != ">>") return 0;
  return move.log == ">>" && !move.model ? kSilent : kDeviation;
}

std::optional<DecomposedReferenceAlignment> reference_decomposed_alignment(const DecomposedReferenceNet& net,
                                                                           const std::vector<std::string>& trace) {
  return Aligner(net).run(trace);
}

std::size_t reference_decomposed_best_worst_cost(const DecomposedReferenceNet& net) {
  const auto alignment = reference_decomposed_alignment(net, {});
  if (!alignment) throw DecomposedReferenceError("the final marking is unreachable");
  std::size_t visible = 0;
  for (const auto& move : alignment->moves) visible += move.model.has_value();
  return visible;
}

std::vector<std::size_t> reference_decomposed_order(std::vector<std::size_t> nodes,
                                                    const std::set<std::pair<std::size_t, std::size_t>>& edges) {
  for (bool swapped = true; swapped;) {
    swapped = false;
    for (std::size_t i = 0; i + 1 < nodes.size(); ++i) {
      if (edges.count({nodes[i + 1], nodes[i]}) && !edges.count({nodes[i], nodes[i + 1]})) {
        std::swap(nodes[i], nodes[i + 1]);
        swapped = true;
      }
    }
  }
  return nodes;
}

DecomposedReferenceMoves reference_decomposed_recompose(
    const std::vector<bool>& marked, const std::vector<std::optional<DecomposedReferenceMoves>>& alignments) {
  const auto count = alignments.size();
  auto aligned = [&](std::size_t i) { return alignments[i] && !alignments[i]->empty(); };
  std::vector<std::size_t> nodes;
  for (std::size_t i = 0; i < count; ++i)
    if (aligned(i)) nodes.push_back(i);
  std::set<std::pair<std::size_t, std::size_t>> edges;
  std::vector<std::vector<std::size_t>> next(count);
  auto labels = [](const DecomposedReferenceMove& move) { return std::tie(move.log, move.model); };
  for (const auto i : nodes) {
    for (const auto j : nodes) {
      if (i != j && labels(alignments[i]->back()) == labels(alignments[j]->front())) {
        edges.insert({i, j});
        next[i].push_back(j);
      }
    }
  }
  // The first queue never ends once it reaches a link cycle.
  std::vector<int> colour(count, 0);
  std::function<bool(std::size_t)> cyclic = [&](std::size_t i) {
    colour[i] = 1;
    for (const auto j : next[i]) {
      if (colour[j] == 1 || (colour[j] == 0 && cyclic(j))) return true;
    }
    colour[i] = 2;
    return false;
  };
  std::deque<std::size_t> queue;
  for (std::size_t i = 0; i < count; ++i) {
    if (!marked[i]) continue;
    queue.push_back(i);
    if (colour[i] == 0 && cyclic(i)) throw DecomposedReferenceError("recompose_alignment does not terminate");
  }
  DecomposedReferenceMoves out;
  std::vector<bool> visited(count, false);
  std::size_t popped = 0;
  while (!queue.empty()) {
    const auto at = queue.front();
    queue.pop_front();
    queue.insert(queue.end(), next[at].begin(), next[at].end());
    if (alignments[at]) out.insert(out.end(), alignments[at]->begin() + (popped > 0 && !alignments[at]->empty()), alignments[at]->end());
    visited[at] = true;
    ++popped;
  }
  std::vector<std::size_t> rest;
  for (const auto i : nodes)
    if (!visited[i]) rest.push_back(i);
  std::deque<std::size_t> second;
  for (const auto i : reference_decomposed_order(rest, edges)) second.push_back(i);
  std::set<DecomposedReferenceMove> added;
  while (!second.empty()) {
    const auto at = second.front();
    second.pop_front();
    if (visited[at]) continue;
    second.insert(second.end(), next[at].begin(), next[at].end());
    const auto& moves = *alignments[at];
    for (std::size_t k = popped > 0 ? 1 : 0; k < moves.size(); ++k) {
      if (added.insert(moves[k]).second) out.push_back(moves[k]);
    }
    visited[at] = true;
    ++popped;
  }
  return out;
}

std::vector<DecomposedReferenceResult> reference_decomposed_alignments(
    const DecomposedReferenceNet& net, const std::vector<std::vector<std::string>>& traces,
    const DecomposedReferenceOracle& oracle) {
  const auto bwc = static_cast<long long>(reference_decomposed_best_worst_cost(net));
  const auto decomposition = reference_decompose(net);
  // Component objects: the decomposition, then every merge.
  std::vector<DecomposedReferenceComponent> objects(decomposition.begin(), decomposition.end());
  std::map<std::pair<std::size_t, std::vector<std::string>>, std::optional<DecomposedReferenceAlignment>> alignment_cache;
  std::map<std::set<std::vector<std::string>>, std::size_t> merge_cache;
  std::map<std::size_t, Aligner> aligners;
  std::map<std::vector<std::string>, DecomposedReferenceResult> done;
  std::vector<DecomposedReferenceResult> out;
  for (const auto& trace : traces) {
    if (const auto found = done.find(trace); found != done.end()) {
      out.push_back(found->second);
      continue;
    }
    if (oracle.variant) oracle.variant(trace);
    std::vector<std::size_t> components;
    for (std::size_t k = 0; k < decomposition.size(); ++k) components.push_back(k);
    auto cache_of = [&] {
      std::map<std::string, std::vector<std::size_t>> cache;
      for (std::size_t i = 0; i < components.size(); ++i)
        for (const auto& label : objects[components[i]].labels) cache[label].push_back(i);
      return cache;
    };
    auto activity_cache = cache_of();
    std::vector<std::optional<DecomposedReferenceAlignment>> results;
    std::vector<std::optional<Activities>> agreements;
    std::size_t i = 0;
    while (i < components.size()) {
      const auto object = components[i];
      const auto& labels = objects[object].labels;
      std::vector<std::string> projection;
      for (const auto& event : trace)
        if (std::binary_search(labels.begin(), labels.end(), event)) projection.push_back(event);
      if (projection.empty()) {
        results.emplace_back();
        agreements.emplace_back();
        ++i;
        continue;
      }
      const auto key = std::make_pair(object, projection);
      auto cached = alignment_cache.find(key);
      if (cached == alignment_cache.end()) {
        auto alignment = oracle.align ? oracle.align(object, objects[object], projection)
                                      : aligners.try_emplace(object, objects[object].net).first->second.run(projection, oracle.searching);
        cached = alignment_cache.emplace(key, std::move(alignment)).first;
      }
      results.push_back(cached->second);
      agreements.push_back(cached->second ? std::optional<Activities>(activities_of(cached->second->moves)) : std::nullopt);
      std::set<std::size_t> to_merge;
      for (const auto& [activity, holders] : activity_cache) {
        std::vector<const std::vector<int>*> values;
        static const std::vector<int> missing;
        for (const auto j : holders) {
          if (j >= agreements.size() || !agreements[j]) continue;
          const auto found = agreements[j]->find(activity);
          values.push_back(found == agreements[j]->end() ? nullptr : &found->second);
        }
        bool differ = false;
        for (std::size_t a = 0; a < values.size() && !differ; ++a) {
          for (std::size_t b = a + 1; b < values.size() && !differ; ++b) {
            const auto& left = values[a] ? *values[a] : missing;
            const auto& right = values[b] ? *values[b] : missing;
            differ = (values[a] == nullptr) != (values[b] == nullptr) || left != right;
          }
        }
        if (differ) to_merge.insert(holders.begin(), holders.end());
      }
      if (to_merge.empty()) {
        ++i;
        continue;
      }
      std::vector<std::size_t> descending(to_merge.rbegin(), to_merge.rend());
      std::vector<std::size_t> inputs;
      std::set<std::vector<std::string>> merge_key;
      std::vector<DecomposedReferenceComponent> parts;
      for (const auto k : descending) {
        inputs.push_back(components[k]);
        merge_key.insert(transition_set(objects[components[k]]));
        parts.push_back(objects[components[k]]);
      }
      std::size_t merged;
      if (const auto found = merge_cache.find(merge_key); found != merge_cache.end()) {
        merged = found->second;
      } else {
        merged = objects.size();
        objects.push_back(reference_decomposed_merge(parts));
        merge_cache.emplace(merge_key, merged);
        if (oracle.merged) oracle.merged(inputs, merged);
      }
      for (const auto k : descending) {
        components.erase(components.begin() + static_cast<std::ptrdiff_t>(k));
        if (k < results.size()) {
          results.erase(results.begin() + static_cast<std::ptrdiff_t>(k));
          agreements.erase(agreements.begin() + static_cast<std::ptrdiff_t>(k));
        }
      }
      components.push_back(merged);
      activity_cache = cache_of();
      i = results.size();
    }
    if (oracle.recomposed) oracle.recomposed(components);
    std::vector<bool> marked;
    std::vector<std::optional<DecomposedReferenceMoves>> moves;
    for (std::size_t k = 0; k < components.size(); ++k) {
      marked.push_back(!objects[components[k]].net.initial.empty());
      if (k < results.size() && results[k]) moves.emplace_back(results[k]->moves);
      else moves.emplace_back();
    }
    const auto alignment = reference_decomposed_recompose(marked, moves);
    DecomposedReferenceResult result;
    long long deviations = 0;
    for (const auto& move : alignment) {
      const auto cost = reference_decomposed_move_cost(move);
      result.cost += cost;
      if (cost >= kDeviation) deviations += cost;
      result.alignment.emplace_back(move.log, move.model);
    }
    if (!trace.empty()) {
      const auto total = (bwc + static_cast<long long>(trace.size())) * kDeviation;
      result.bwc = total;
      result.fitness = 1.0 - static_cast<double>(deviations) / static_cast<double>(total);
    }
    done.emplace(trace, result);
    out.push_back(std::move(result));
  }
  return out;
}

}  // namespace minera
