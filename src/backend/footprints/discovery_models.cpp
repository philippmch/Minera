#include "discovery_registry.hpp"

#include <algorithm>
#include <bit>
#include <cstdint>
#include <iterator>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <stdexcept>
#include <utility>
#include <vector>

namespace minera::footprints_detail {
namespace {

// The footprints of a tree or POWL model, bottom up. Round MP: relations are
// rows of bits over the model's labels in sorted order, one row per activity
// of the block, instead of sets of name pairs. Every block takes over its
// children's pairs and looks each of them up again, which took 17 s for the
// two models of a permit log with 400 different steps (now 0.05 s).
using Words = std::vector<std::uint64_t>;

// The model's labels, sorted: a pair of positions sorts as its names do.
class Labels {
 public:
  explicit Labels(std::vector<std::string> names) : names_(std::move(names)) {
    std::sort(names_.begin(), names_.end());
    names_.erase(std::unique(names_.begin(), names_.end()), names_.end());
  }
  [[nodiscard]] std::size_t words() const { return (names_.size() + 63) / 64; }
  [[nodiscard]] const std::string& name(std::size_t id) const { return names_[id]; }
  [[nodiscard]] std::size_t id(const std::string& name) const {
    return static_cast<std::size_t>(std::lower_bound(names_.begin(), names_.end(), name) - names_.begin());
  }

 private:
  std::vector<std::string> names_;
};

bool has_bit(const Words& bits, std::size_t id) { return ((bits[id / 64] >> (id % 64)) & 1u) != 0; }
void set_bit(Words& bits, std::size_t id) { bits[id / 64] |= std::uint64_t{1} << (id % 64); }
void unite(Words& into, const Words& other) {
  for (std::size_t w = 0; w < into.size(); ++w) into[w] |= other[w];
}
template <class Visit>
void each_bit(const std::uint64_t* bits, std::size_t words, Visit&& visit) {
  for (std::size_t w = 0; w < words; ++w)
    for (std::uint64_t left = bits[w]; left != 0; left &= left - 1)
      visit(w * 64 + static_cast<std::size_t>(std::countr_zero(left)));
}

struct ModelFootprint {
  explicit ModelFootprint(std::size_t word_count)
      : words(word_count), activities(words, 0), starts(words, 0), ends(words, 0), always_happening(words, 0) {}

  std::size_t words;
  // The block's activities: as positions (a relation's rows, in this order) and as bits.
  std::vector<std::size_t> rows;
  Words activities, starts, ends, always_happening;
  // rows.size() * words each; `preceding` is `sequence` the other way round.
  Words sequence, preceding, parallel, atomic_interleaving;
  bool skippable = true;
  std::size_t min_length = 0;
  std::optional<std::size_t> max_length = std::size_t{0};

  [[nodiscard]] std::size_t row(std::size_t id) const {
    return static_cast<std::size_t>(std::lower_bound(rows.begin(), rows.end(), id) - rows.begin());
  }
  std::uint64_t* line(Words& relation, std::size_t id) { return relation.data() + row(id) * words; }
  // Every pair of an activity of `left` and one of `right`.
  void relate(Words& relation, const Words& left, const Words& right) {
    each_bit(left.data(), words, [&](std::size_t id) {
      std::uint64_t* target = line(relation, id);
      for (std::size_t w = 0; w < words; ++w) target[w] |= right[w];
    });
  }
  void follow(const Words& left, const Words& right) {
    relate(sequence, left, right);
    relate(preceding, right, left);
  }
};

// A block with the activities and relations of its children, in any order.
ModelFootprint gather_blocks(const std::vector<const ModelFootprint*>& children, std::size_t words) {
  ModelFootprint result(words);
  for (const auto* child : children) unite(result.activities, child->activities);
  each_bit(result.activities.data(), words, [&](std::size_t id) { result.rows.push_back(id); });
  const auto size = result.rows.size() * words;
  for (auto* relation : {&result.sequence, &result.preceding, &result.parallel, &result.atomic_interleaving})
    relation->assign(size, 0);
  for (const auto* child : children)
    for (std::size_t i = 0; i < child->rows.size(); ++i) {
      const auto target = result.row(child->rows[i]) * words, source = i * words;
      for (std::size_t w = 0; w < words; ++w) {
        result.sequence[target + w] |= child->sequence[source + w];
        result.preceding[target + w] |= child->preceding[source + w];
        result.parallel[target + w] |= child->parallel[source + w];
        result.atomic_interleaving[target + w] |= child->atomic_interleaving[source + w];
      }
    }
  return result;
}

ModelFootprint gather(const std::vector<ModelFootprint>& children, std::size_t words) {
  std::vector<const ModelFootprint*> pointers;
  for (const auto& child : children) pointers.push_back(&child);
  return gather_blocks(pointers, words);
}

// A parallel pair is no sequence, and a pair in sequence both ways is
// parallel unless its blocks only interleave as wholes.
void fix_relations(ModelFootprint& footprint) {
  const auto words = footprint.words;
  const auto leave_sequence = [&](std::size_t id, std::size_t at, std::uint64_t gone) {
    footprint.sequence[at] &= ~gone;
    each_bit(&gone, 1, [&](std::size_t bit) {
      footprint.line(footprint.preceding, at % words * 64 + bit)[id / 64] &= ~(std::uint64_t{1} << (id % 64));
    });
  };
  for (std::size_t i = 0; i < footprint.rows.size(); ++i)
    for (std::size_t at = i * words; at < (i + 1) * words; ++at)
      if (const auto gone = footprint.sequence[at] & footprint.parallel[at]; gone != 0)
        leave_sequence(footprint.rows[i], at, gone);
  Words conflicts(footprint.sequence.size());
  for (std::size_t at = 0; at < conflicts.size(); ++at)
    conflicts[at] = footprint.sequence[at] & footprint.preceding[at] & ~footprint.atomic_interleaving[at];
  for (std::size_t i = 0; i < footprint.rows.size(); ++i)
    for (std::size_t at = i * words; at < (i + 1) * words; ++at)
      if (conflicts[at] != 0) {
        leave_sequence(footprint.rows[i], at, conflicts[at]);
        footprint.parallel[at] |= conflicts[at];
      }
}

Footprint to_public(ModelFootprint model, const Labels& labels, bool include_max) {
  fix_relations(model);
  const auto names = [&](const Words& bits) {
    std::set<std::string> result;
    each_bit(bits.data(), model.words, [&](std::size_t id) { result.insert(result.end(), labels.name(id)); });
    return result;
  };
  const auto pairs = [&](const Words& relation) {
    std::set<FootprintPair> result;
    for (std::size_t i = 0; i < model.rows.size(); ++i)
      each_bit(relation.data() + i * model.words, model.words, [&](std::size_t id) {
        result.emplace_hint(result.end(), labels.name(model.rows[i]), labels.name(id));
      });
    return result;
  };
  Footprint result;
  result.dfg_present = false;
  result.sequence = pairs(model.sequence);
  result.parallel = pairs(model.parallel);
  result.atomic_interleaving = pairs(model.atomic_interleaving);
  result.start_activities = names(model.starts);
  result.end_activities = names(model.ends);
  result.activities = names(model.activities);
  result.skippable = model.skippable;
  result.activities_always_happening = names(model.always_happening);
  result.min_trace_length = model.min_length;
  result.max_trace_length_without_loops =
      include_max ? model.max_length : std::nullopt;
  return result;
}

// The block's lengths and always-happening activities where every child runs.
void add_mandatory(ModelFootprint& result, const std::vector<ModelFootprint>& children) {
  for (const auto& child : children) {
    result.skippable = result.skippable && child.skippable;
    result.min_length += child.min_length;
    if (result.max_length && child.max_length) {
      *result.max_length += *child.max_length;
    } else {
      result.max_length.reset();
    }
    if (!child.skippable) unite(result.always_happening, child.always_happening);
  }
}

ModelFootprint merge_parallel(const std::vector<ModelFootprint>& children, std::size_t words) {
  auto result = gather(children, words);
  add_mandatory(result, children);
  // Each child's activities beside those of the children before and after it.
  std::vector<Words> after(children.size() + 1, Words(words, 0));
  for (std::size_t i = children.size(); i-- > 0;) {
    after[i] = after[i + 1];
    unite(after[i], children[i].activities);
  }
  Words others(words, 0);
  for (std::size_t i = 0; i < children.size(); ++i) {
    unite(result.starts, children[i].starts);
    unite(result.ends, children[i].ends);
    result.relate(result.parallel, children[i].activities, others);
    result.relate(result.parallel, children[i].activities, after[i + 1]);
    unite(others, children[i].activities);
  }
  fix_relations(result);
  return result;
}

ModelFootprint merge_xor(const std::vector<ModelFootprint>& children, std::size_t words) {
  auto result = gather(children, words);
  result.skippable = false;
  bool first = true;
  for (const auto& child : children) {
    unite(result.starts, child.starts);
    unite(result.ends, child.ends);
    result.skippable = result.skippable || child.skippable;
    if (first) {
      result.min_length = child.min_length;
      result.max_length = child.max_length;
      result.always_happening = child.always_happening;
      first = false;
    } else {
      result.min_length = std::min(result.min_length, child.min_length);
      if (result.max_length && child.max_length) {
        *result.max_length = std::max(*result.max_length, *child.max_length);
      } else {
        result.max_length.reset();
      }
      if (!child.skippable)
        for (std::size_t w = 0; w < words; ++w) result.always_happening[w] &= child.always_happening[w];
    }
    if (child.skippable) result.always_happening.assign(words, 0);
  }
  fix_relations(result);
  return result;
}

// A body and its redo part. Redo repetition is intentionally excluded from
// the finite maximum trace length summary.
ModelFootprint merge_loop(const ModelFootprint& body, const ModelFootprint& redo, std::size_t words) {
  auto result = gather_blocks({&body, &redo}, words);
  result.skippable = body.skippable;
  result.min_length = body.min_length;
  result.max_length = body.max_length;
  if (!body.skippable) result.always_happening = body.always_happening;
  result.starts = body.starts;
  result.ends = body.ends;
  if (body.skippable) {
    unite(result.starts, redo.starts);
    unite(result.ends, redo.ends);
  }
  result.follow(body.ends, redo.starts);
  result.follow(redo.ends, body.starts);
  if (body.skippable) result.follow(redo.ends, redo.starts);
  if (redo.skippable) result.follow(body.ends, body.starts);
  fix_relations(result);
  return result;
}

ModelFootprint leaf(std::size_t id, std::size_t words) {
  ModelFootprint result(words);
  result.rows = {id};
  for (auto* bits : {&result.activities, &result.starts, &result.ends}) set_bit(*bits, id);
  for (auto* relation : {&result.sequence, &result.preceding, &result.parallel, &result.atomic_interleaving})
    relation->assign(words, 0);
  return result;
}

std::string tree_label(const ProcessTreeNode& node, const std::vector<std::string>& names) {
  return node.activity < names.size() ? names[node.activity] : std::to_string(node.activity);
}

void collect_labels(const ProcessTreeNode& node, const std::vector<std::string>& names, std::vector<std::string>& labels) {
  if (node.op == ProcessTreeOperator::kActivity) labels.push_back(tree_label(node, names));
  for (const auto& child : node.children) collect_labels(child, names, labels);
}

void collect_labels(const PowlNode& node, std::vector<std::string>& labels) {
  if (node.kind() == PowlNodeKind::kTransition) labels.push_back(node.label());
  for (const auto& child : node.children()) collect_labels(child, labels);
}

ModelFootprint model_tree(const ProcessTreeNode& node,
                          const std::vector<std::string>& names, const Labels& labels) {
  const auto words = labels.words();
  if (node.op == ProcessTreeOperator::kTau) return ModelFootprint(words);
  if (node.op == ProcessTreeOperator::kActivity) {
    const auto id = labels.id(tree_label(node, names));
    auto result = leaf(id, words);
    set_bit(result.always_happening, id);
    result.skippable = false;
    result.min_length = 1;
    result.max_length = 1;
    return result;
  }

  std::vector<ModelFootprint> children;
  children.reserve(node.children.size());
  for (const auto& child : node.children)
    children.push_back(model_tree(child, names, labels));

  if (node.op == ProcessTreeOperator::kExclusive)
    return merge_xor(children, words);
  // The OR operator in the footprint algebra has the same mandatory-child
  // summary as parallel composition.  In particular, OR(A,B) is not treated
  // as a one-of choice: both activities happen and may interleave.
  if (node.op == ProcessTreeOperator::kInclusiveChoice)
    return merge_parallel(children, words);
  if (node.op == ProcessTreeOperator::kParallel)
    return merge_parallel(children, words);
  if (node.op == ProcessTreeOperator::kInterleaving) {
    auto result = gather(children, words);
    add_mandatory(result, children);
    for (const auto& child : children) {
      unite(result.starts, child.starts);
      unite(result.ends, child.ends);
    }
    for (std::size_t i = 0; i < children.size(); ++i) {
      for (std::size_t j = 0; j < children.size(); ++j) {
        if (i == j) continue;
        result.follow(children[i].ends, children[j].starts);
        result.relate(result.atomic_interleaving, children[i].ends, children[j].starts);
      }
    }
    return result;
  }
  if (node.op == ProcessTreeOperator::kSequence) {
    auto result = gather(children, words);
    add_mandatory(result, children);
    for (std::size_t i = 0; i < children.size(); ++i) {
      for (std::size_t j = i + 1; j < children.size(); ++j) {
        result.follow(children[i].ends, children[j].starts);
        if (!children[j].skippable) break;
      }
    }
    for (const auto& child : children) {
      unite(result.starts, child.starts);
      if (!child.skippable) break;
    }
    for (std::size_t i = children.size(); i-- > 0;) {
      unite(result.ends, children[i].ends);
      if (!children[i].skippable) break;
    }
    fix_relations(result);
    return result;
  }

  // A loop's first child is the body; remaining children are alternative
  // redo paths.
  if (children.empty()) return ModelFootprint(words);
  if (children.size() == 1) return merge_loop(children[0], ModelFootprint(words), words);
  if (children.size() == 2) return merge_loop(children[0], children[1], words);
  const auto body = std::move(children.front());
  children.erase(children.begin());
  return merge_loop(body, merge_xor(children, words), words);
}

ModelFootprint model_powl(const PowlNode& node, const Labels& labels) {
  const auto words = labels.words();
  if (node.kind() == PowlNodeKind::kSilent) return ModelFootprint(words);
  if (node.kind() == PowlNodeKind::kTransition) {
    const auto id = labels.id(node.label());
    auto result = leaf(id, words);
    result.skippable = node.skippable();
    result.min_length = node.frequency().minimum > 0
                            ? static_cast<std::size_t>(node.frequency().minimum)
                            : 0;
    if (node.frequency().maximum)
      result.max_length = static_cast<std::size_t>(*node.frequency().maximum);
    else
      result.max_length.reset();
    if (node.self_loop()) {
      set_bit(result.sequence, id);
      set_bit(result.preceding, id);
    }
    if (!node.skippable()) set_bit(result.always_happening, id);
    return result;
  }

  const auto& children = node.children();
  std::vector<ModelFootprint> values;
  values.reserve(children.size());
  for (const auto& child : children) values.push_back(model_powl(child, labels));
  if (node.kind() == PowlNodeKind::kXor) {
    auto result = merge_xor(values, words);
    // pm4py's POWL choice intersects the always-happening activities of its
    // non-skippable children only (round IB, observed black-box): a silent
    // or otherwise skippable branch neither empties nor narrows the set,
    // so X(tau, 'c') lists 'c' although the choice itself is skippable.
    std::optional<Words> always;
    for (const auto& value : values) {
      if (value.skippable) continue;
      if (!always) {
        always = value.always_happening;
        continue;
      }
      for (std::size_t w = 0; w < words; ++w) (*always)[w] &= value.always_happening[w];
    }
    result.always_happening = always ? std::move(*always) : Words(words, 0);
    return result;
  }
  if (node.kind() == PowlNodeKind::kLoop) {
    if (values.empty()) return ModelFootprint(words);
    if (values.size() > 1) return merge_loop(values[0], values[1], words);
    fix_relations(values.front());
    return std::move(values.front());
  }

  // Strict partial order composition.  The order relation is already
  // canonicalized by PowlNode; closure is rebuilt locally so optional nodes
  // can be handled without relying on child positions being contiguous.
  auto result = gather(values, words);
  for (const auto& value : values) {
    result.skippable = result.skippable && value.skippable;
    result.min_length += value.min_length;
    if (value.max_length) {
      if (!result.max_length) result.max_length = 0;
      *result.max_length += *value.max_length;
    } else {
      result.max_length.reset();
    }
    // pm4py's partial-order merge starts from its first child's
    // always-happening activities whether or not that child is skippable,
    // and adds only the non-skippable later children's (round IB).
    if (!value.skippable || &value == &values.front())
      unite(result.always_happening, value.always_happening);
  }
  // The children each child comes before and after, over any number of steps.
  const std::size_t child_count = children.size();
  const std::size_t child_words = (child_count + 63) / 64;
  std::vector<Words> later(child_count, Words(child_words, 0)), earlier = later;
  Words mandatory(child_words, 0);
  for (std::size_t i = 0; i < child_count; ++i)
    if (!values[i].skippable) set_bit(mandatory, i);
  for (const auto& edge : node.order())
    if (edge.first < child_count && edge.second < child_count) set_bit(later[edge.first], edge.second);
  for (std::size_t k = 0; k < child_count; ++k)
    for (std::size_t i = 0; i < child_count; ++i)
      if (has_bit(later[i], k)) unite(later[i], later[k]);
  for (std::size_t i = 0; i < child_count; ++i)
    each_bit(later[i].data(), child_words, [&](std::size_t j) { set_bit(earlier[j], i); });
  // Whether a child (one of `among`) stands between the two.
  const auto between = [&](std::size_t first, std::size_t second, const Words* among) {
    for (std::size_t w = 0; w < child_words; ++w) {
      auto middle = later[first][w] & earlier[second][w];
      if (among != nullptr) middle &= (*among)[w];
      if (first / 64 == w) middle &= ~(std::uint64_t{1} << (first % 64));
      if (second / 64 == w) middle &= ~(std::uint64_t{1} << (second % 64));
      if (middle != 0) return true;
    }
    return false;
  };
  const auto only_itself = [&](const Words& bits, std::size_t i) {
    for (std::size_t w = 0; w < child_words; ++w)
      if ((bits[w] & mandatory[w] & ~(i / 64 == w ? std::uint64_t{1} << (i % 64) : 0)) != 0) return false;
    return true;
  };
  for (std::size_t i = 0; i < child_count; ++i) {
    if (only_itself(earlier[i], i)) unite(result.starts, values[i].starts);
    if (only_itself(later[i], i)) unite(result.ends, values[i].ends);
  }
  for (const auto& edge : node.order())
    if (edge.first < child_count && edge.second < child_count && !between(edge.first, edge.second, nullptr))
      result.follow(values[edge.first].ends, values[edge.second].starts);
  for (std::size_t i = 0; i < child_count; ++i)
    each_bit(later[i].data(), child_words, [&](std::size_t j) {
      if (i != j && !between(i, j, &mandatory)) result.follow(values[i].ends, values[j].starts);
    });
  for (std::size_t i = 0; i < child_count; ++i) {
    Words beside(words, 0);
    for (std::size_t j = 0; j < child_count; ++j)
      if (i != j && !has_bit(later[i], j) && !has_bit(later[j], i)) unite(beside, values[j].activities);
    result.relate(result.parallel, values[i].activities, beside);
  }
  fix_relations(result);
  return result;
}

using Marking = std::vector<std::uint64_t>;
struct ReachEdge {
  std::size_t transition = 0;
  std::size_t target = 0;
};
struct ReachState {
  Marking marking;
  std::vector<ReachEdge> edges;
};
struct ReachGraph {
  std::vector<ReachState> states;
};

// Extended arcs break the monotonicity argument used by ordinary Petri-net
// coverability.  Their exact graph is still explored, but an infinite graph
// is not a finite footprint input and is rejected at a deterministic safety
// bound rather than being allowed to consume the process indefinitely.
constexpr std::size_t kMaxExtendedReachabilityStates = 100000;

bool dominates(const Marking& left, const Marking& right) {
  bool strictly = false;
  for (std::size_t i = 0; i < left.size(); ++i) {
    if (left[i] < right[i]) return false;
    strictly = strictly || left[i] > right[i];
  }
  return strictly;
}

ReachGraph build_reachability(const PetriNet& net,
                              const DiscoveryParameters& parameters) {
  const std::size_t places = net.place_count();
  Marking initial(places, 0);
  if (parameters.initial_marking) {
    if (parameters.initial_marking->size() != places)
      throw std::invalid_argument(
          "Petri initial marking length does not match place count");
    initial = *parameters.initial_marking;
  } else if (net.has_source() && net.source() < places) {
    initial[net.source()] = 1;
  }

  // Fires like petri_transition_enabled checks: each ordinary arc moves its
  // weight (the reference's semantics.execute), parallel arcs each their own.
  auto fire = [places](Marking marking, const PetriTransition& transition) {
    for (const auto* side : {&transition.inputs, &transition.outputs, &transition.reset_inputs})
      for (const auto place : *side)
        if (place >= places) throw std::runtime_error("Petri reachability fired a disabled transition");
    try {
      fire_petri_transition(transition, marking);
    } catch (const std::overflow_error&) {
      throw std::runtime_error("Petri reachability marking overflow");
    }
    return marking;
  };

  ReachGraph graph;
  graph.states.push_back({initial, {}});
  std::map<Marking, std::size_t> ids{{initial, 0}};
  struct Frame {
    std::size_t state = 0;
    std::size_t next_transition = 0;
  };
  std::vector<Frame> stack{{0, 0}};
  std::vector<Marking> ancestors{initial};
  while (!stack.empty()) {
    auto& frame = stack.back();
    if (frame.next_transition == net.transitions().size()) {
      stack.pop_back();
      ancestors.pop_back();
      continue;
    }
    const auto transition_index = frame.next_transition++;
    const auto& transition = net.transitions()[transition_index];
    const auto current = graph.states[frame.state].marking;
    if (!petri_transition_enabled(transition, current)) continue;
    const auto next = fire(current, transition);
    if (!net.has_extended_arcs()) {
      // Ancestor dominance is a sound unboundedness certificate only for
      // ordinary arcs. Inhibitor/reset guards can disable the same path after
      // a coordinate increases, so the certificate must not be used there.
      for (const auto& ancestor : ancestors) {
        if (dominates(next, ancestor))
          throw std::runtime_error(
              "Petri reachability graph is unbounded along an ancestor path");
      }
    }
    const auto [it, inserted] = ids.emplace(next, graph.states.size());
    if (inserted) {
      if (net.has_extended_arcs() &&
          graph.states.size() >= kMaxExtendedReachabilityStates)
        throw std::runtime_error(
            "extended Petri reachability graph exceeded its finite-state safety limit");
      graph.states.push_back({next, {}});
    }
    graph.states[frame.state].edges.push_back({transition_index, it->second});
    if (inserted) {
      ancestors.push_back(next);
      stack.push_back({it->second, 0});
    }
  }
  return graph;
}

}  // namespace

Footprint ProcessTreeBottomUpFootprintsDiscovery::apply(
    const ProcessTree& tree) {
  std::vector<std::string> names;
  collect_labels(tree.root(), tree.activities(), names);
  const Labels labels(std::move(names));
  return to_public(model_tree(tree.root(), tree.activities(), labels), labels, true);
}

Footprint PowlBottomUpFootprintsDiscovery::apply(const PowlNode& model) {
  std::vector<std::string> names;
  collect_labels(model, names);
  const Labels labels(std::move(names));
  return to_public(model_powl(model, labels), labels, false);
}

Footprint PetriReachabilityFootprintsDiscovery::apply(
    const PetriNet& net, const DiscoveryParameters& parameters) {
  Footprint result;
  result.dfg_present = false;
  result.end_activities_present = false;
  result.min_trace_length_present = false;
  result.min_trace_length.reset();
  result.skippable.reset();
  result.activities_always_happening.reset();
  const auto graph = build_reachability(net, parameters);
  const auto state_count = graph.states.size();
  std::vector<std::set<std::size_t>> incoming(state_count);
  for (std::size_t source = 0; source < state_count; ++source) {
    for (const auto& edge : graph.states[source].edges) {
      if (net.transitions()[edge.transition].activity)
        incoming[edge.target].insert(edge.transition);
    }
  }
  auto label = [&net](std::size_t transition) {
    const auto activity = net.transitions()[transition].activity;
    if (!activity)
      throw std::logic_error("silent Petri transition has no activity label");
    return *activity < net.activities().size() ? net.activities()[*activity]
                                               : std::to_string(*activity);
  };
  // The reference scans eventually enabled transitions with a worklist in
  // transition-name order: every silent firing appends the transitions
  // enabled afterwards and moves each of them to that newest marking, and a
  // transition is handled once per marking. A silent transition used on one
  // branch can therefore be unavailable on another.
  std::vector<std::size_t> order(net.transitions().size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  // Explicit names win; otherwise a net that carries a complete name list
  // (for example a converted process tree) orders by those names.
  std::vector<std::string> net_names;
  if (parameters.transition_names.size() != order.size() && net.transition_names() &&
      net.transition_names()->size() == order.size() &&
      std::all_of(net.transition_names()->begin(), net.transition_names()->end(),
                  [](const auto& name) { return name.has_value(); })) {
    for (const auto& name : *net.transition_names()) net_names.push_back(*name);
  }
  const auto& names = parameters.transition_names.size() == order.size()
                          ? parameters.transition_names
                          : net_names;
  if (names.size() == order.size())
    std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) {
      return names[a] < names[b];
    });
  std::vector<std::size_t> rank(order.size());
  for (std::size_t i = 0; i < order.size(); ++i) rank[order[i]] = i;
  std::vector<std::vector<ReachEdge>> sorted_edges(state_count);
  for (std::size_t state = 0; state < state_count; ++state) {
    sorted_edges[state] = graph.states[state].edges;
    std::stable_sort(sorted_edges[state].begin(), sorted_edges[state].end(),
                     [&](const ReachEdge& a, const ReachEdge& b) {
                       return rank[a.transition] < rank[b.transition];
                     });
  }
  auto eventually_enabled = [&](std::size_t start) {
    std::set<std::size_t> visible;
    std::vector<std::size_t> work;
    std::vector<std::size_t> at(net.transitions().size(), 0);
    for (const auto& edge : sorted_edges[start]) {
      work.push_back(edge.transition);
      at[edge.transition] = start;
    }
    std::set<std::pair<std::size_t, std::size_t>> handled;
    for (std::size_t k = 0; k < work.size(); ++k) {
      const auto transition = work[k];
      const auto state = at[transition];
      if (!handled.emplace(transition, state).second) continue;
      if (net.transitions()[transition].activity) {
        visible.insert(transition);
        continue;
      }
      std::size_t target = state;
      for (const auto& edge : graph.states[state].edges)
        if (edge.transition == transition) { target = edge.target; break; }
      for (const auto& edge : sorted_edges[target]) {
        work.push_back(edge.transition);
        at[edge.transition] = target;
      }
    }
    return visible;
  };
  for (std::size_t transition = 0; transition < net.transitions().size();
       ++transition) {
    if (net.transitions()[transition].activity)
      result.activities.insert(label(transition));
  }
  if (!graph.states.empty()) {
    for (const auto transition : eventually_enabled(0))
      result.start_activities.insert(label(transition));
  }

  std::set<std::pair<std::size_t, std::size_t>> output_pairs;
  std::set<std::pair<std::size_t, std::size_t>> predecessor_pairs;
  std::set<std::pair<std::size_t, std::size_t>> sequence_pairs;
  for (std::size_t state = 0; state < state_count; ++state) {
    std::set<std::size_t> outputs;
    for (const auto& edge : graph.states[state].edges) {
      if (net.transitions()[edge.transition].activity)
        outputs.insert(edge.transition);
    }
    for (auto first = outputs.begin(); first != outputs.end(); ++first) {
      for (auto second = std::next(first); second != outputs.end(); ++second) {
        output_pairs.insert({*first, *second});
        output_pairs.insert({*second, *first});
      }
    }
    const auto eventually = eventually_enabled(state);
    for (const auto predecessor : incoming[state]) {
      for (const auto successor : eventually)
        sequence_pairs.insert({predecessor, successor});
      for (const auto successor : outputs)
        predecessor_pairs.insert({predecessor, successor});
    }
  }
  std::set<std::pair<std::size_t, std::size_t>> parallel_pairs;
  for (const auto& pair : predecessor_pairs) {
    if (predecessor_pairs.count({pair.second, pair.first}) &&
        output_pairs.count(pair))
      parallel_pairs.insert(pair);
  }
  // Like the reference, parallel transition pairs leave the sequence before
  // both relations are relabelled.
  for (const auto& pair : sequence_pairs)
    if (!parallel_pairs.count(pair))
      result.sequence.insert({label(pair.first), label(pair.second)});
  for (const auto& pair : parallel_pairs)
    result.parallel.insert({label(pair.first), label(pair.second)});
  // A label pair in sequence both ways (including a self pair) is parallel.
  std::vector<FootprintPair> symmetric;
  for (const auto& pair : result.sequence)
    if (result.sequence.count({pair.second, pair.first})) symmetric.push_back(pair);
  for (const auto& pair : symmetric) {
    result.parallel.insert(pair);
    result.sequence.erase(pair);
  }
  return result;
}

}  // namespace minera::footprints_detail
