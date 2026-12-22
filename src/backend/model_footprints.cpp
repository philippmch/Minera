#include "model_footprints.hpp"

#include <algorithm>
#include <bit>
#include <cstdint>
#include <map>
#include <vector>

#include "powl_petri_names.hpp"

namespace minera::detail {
namespace {

// A set of activities, a bit each.
using Bits = std::vector<std::uint64_t>;

void add(Bits& into, const Bits& from) {
  for (std::size_t w = 0; w < into.size(); ++w) into[w] |= from[w];
}

// What a block's surroundings need to know of it: its activities, the ones
// it can start and end with, and whether it can pass without any.
struct Block {
  Bits all, starts, ends;
  bool skippable = false;
};

class Follows {
 public:
  explicit Follows(std::size_t activities)
      : words_((activities + 63) / 64), rows_(activities, Bits(words_, 0)) {}

  [[nodiscard]] Block empty(bool skippable) const { return {Bits(words_), Bits(words_), Bits(words_), skippable}; }

  [[nodiscard]] Block step(std::size_t activity) const {
    Block block = empty(false);
    block.all[activity / 64] |= std::uint64_t{1} << (activity % 64);
    block.starts = block.ends = block.all;
    return block;
  }

  // Every one of `after` can follow every one of `before`.
  void join(const Bits& before, const Bits& after) {
    for (std::size_t w = 0; w < words_; ++w)
      for (std::uint64_t rest = before[w]; rest != 0; rest &= rest - 1)
        add(rows_[w * 64 + static_cast<std::size_t>(std::countr_zero(rest))], after);
  }

  [[nodiscard]] Block choice(const std::vector<Block>& children) const {
    Block block = empty(false);
    for (const auto& child : children) {
      gather(block, child);
      block.skippable = block.skippable || child.skippable;
    }
    return block;
  }

  [[nodiscard]] Block sequence(const std::vector<Block>& children) {
    Block block = empty(true);
    for (const auto& child : children) {
      join(block.ends, child.starts);
      add(block.all, child.all);
      if (block.skippable) add(block.starts, child.starts);
      if (!child.skippable) block.ends.assign(words_, 0);
      add(block.ends, child.ends);
      block.skippable = block.skippable && child.skippable;
    }
    return block;
  }

  // The first child, then any of the others and the first again.
  [[nodiscard]] Block loop(const std::vector<Block>& children) {
    Block block = children.front();
    if (children.size() < 2) return block;
    const Block again = choice({children.begin() + 1, children.end()});
    join(block.ends, again.starts);
    join(again.ends, block.starts);
    if (block.skippable) join(again.ends, again.starts);
    if (again.skippable) join(block.ends, block.starts);
    add(block.all, again.all);
    if (block.skippable) {
      add(block.starts, again.starts);
      add(block.ends, again.ends);
    }
    return block;
  }

  // Side by side: any activity of one child can follow any of another's.
  [[nodiscard]] Block parallel(const std::vector<Block>& children) { return beside(children, true); }
  // One child after the other, in any order.
  [[nodiscard]] Block one_at_a_time(const std::vector<Block>& children) { return beside(children, false); }

  // Some children wait for others; `order` holds every such pair.
  [[nodiscard]] Block partial_order(const std::vector<Block>& children,
                                    const std::vector<std::pair<std::size_t, std::size_t>>& order) {
    const std::size_t n = children.size();
    if (order.empty()) return parallel(children);
    const std::size_t words = (n + 63) / 64;
    const auto bit = [](std::size_t child) { return std::uint64_t{1} << (child % 64); };
    std::vector<Bits> later(n, Bits(words, 0)), earlier(n, Bits(words, 0));
    for (const auto& [first, second] : order) {
      later[first][second / 64] |= bit(second);
      earlier[second][first / 64] |= bit(first);
    }
    Bits needed(words, 0);  // the children that cannot be passed over
    for (std::size_t child = 0; child < n; ++child)
      if (!children[child].skippable) needed[child / 64] |= bit(child);
    const auto needs = [&](const Bits& left, const Bits& right) {
      for (std::size_t w = 0; w < words; ++w)
        if ((left[w] & right[w] & needed[w]) != 0) return true;
      return false;
    };

    Block block = empty(true);
    for (std::size_t i = 0; i < n; ++i) {
      add(block.all, children[i].all);
      if (!needs(earlier[i], earlier[i])) add(block.starts, children[i].starts);
      if (!needs(later[i], later[i])) add(block.ends, children[i].ends);
      block.skippable = block.skippable && children[i].skippable;
      Bits beside(words_, 0), next(words_, 0);
      for (std::size_t j = 0; j < n; ++j) {
        if (j == i || (earlier[i][j / 64] & bit(j)) != 0) continue;
        if ((later[i][j / 64] & bit(j)) == 0) add(beside, children[j].all);
        else if (!needs(later[i], earlier[j])) add(next, children[j].starts);
      }
      join(children[i].all, beside);
      join(children[i].ends, next);
    }
    return block;
  }

  [[nodiscard]] FollowsRelation named(const std::vector<std::string>& names) const {
    FollowsRelation relation;
    for (std::size_t a = 0; a < rows_.size(); ++a)
      for (std::size_t w = 0; w < words_; ++w)
        for (std::uint64_t rest = rows_[a][w]; rest != 0; rest &= rest - 1)
          relation.emplace(names[a], names[w * 64 + static_cast<std::size_t>(std::countr_zero(rest))]);
    return relation;
  }

 private:
  static void gather(Block& block, const Block& child) {
    add(block.all, child.all);
    add(block.starts, child.starts);
    add(block.ends, child.ends);
  }

  Block beside(const std::vector<Block>& children, bool interleaved) {
    // Each child against the ones before it and the ones after it (two
    // children can hold the same activity).
    std::vector<Block> after(children.size(), empty(false));
    for (std::size_t i = children.size(); i-- > 1;) {
      after[i - 1] = after[i];
      gather(after[i - 1], children[i]);
    }
    Block before = empty(true);
    for (std::size_t i = 0; i < children.size(); ++i) {
      const auto& child = children[i];
      for (const auto* others : {static_cast<const Block*>(&before), static_cast<const Block*>(&after[i])}) {
        if (interleaved) join(child.all, others->all);
        else join(child.ends, others->starts);
      }
      gather(before, child);
      before.skippable = before.skippable && child.skippable;
    }
    return before;
  }

  std::size_t words_;
  std::vector<Bits> rows_;  // row a: what can directly follow a
};

std::optional<Block> read(const ProcessTreeNode& node, Follows& follows, std::size_t activities) {
  if (node.op == ProcessTreeOperator::kTau) return follows.empty(true);
  if (node.op == ProcessTreeOperator::kActivity)
    return node.activity < activities ? std::optional(follows.step(node.activity)) : std::nullopt;
  if (node.children.empty()) return std::nullopt;
  std::vector<Block> children;
  children.reserve(node.children.size());
  for (const auto& child : node.children) {
    auto block = read(child, follows, activities);
    if (!block) return std::nullopt;
    children.push_back(std::move(*block));
  }
  switch (node.op) {
    case ProcessTreeOperator::kSequence: return follows.sequence(children);
    case ProcessTreeOperator::kExclusive: return follows.choice(children);
    case ProcessTreeOperator::kLoop: return follows.loop(children);
    case ProcessTreeOperator::kParallel: return follows.parallel(children);
    case ProcessTreeOperator::kInterleaving: return follows.one_at_a_time(children);
    case ProcessTreeOperator::kInclusiveChoice: {
      // At least one child: as if all of them took part, but passed over
      // when any of the chosen ones can be.
      Block block = follows.parallel(children);
      block.skippable = follows.choice(children).skippable;
      return block;
    }
    case ProcessTreeOperator::kActivity:
    case ProcessTreeOperator::kTau: break;
  }
  return std::nullopt;
}

std::optional<Block> read(const PowlNode& node, Follows& follows, const std::map<std::string, std::size_t>& ids) {
  if (node.kind() == PowlNodeKind::kSilent) return follows.empty(true);
  if (node.kind() == PowlNodeKind::kTransition) return follows.step(ids.at(reference_frequency_label(node)));
  if (node.children().empty()) return std::nullopt;
  std::vector<Block> children;
  children.reserve(node.children().size());
  for (const auto& child : node.children()) {
    auto block = read(child, follows, ids);
    if (!block) return std::nullopt;
    children.push_back(std::move(*block));
  }
  switch (node.kind()) {
    case PowlNodeKind::kXor: return follows.choice(children);
    case PowlNodeKind::kLoop: return follows.loop(children);
    case PowlNodeKind::kStrictPartialOrder: return follows.partial_order(children, node.order());
    case PowlNodeKind::kTransition:
    case PowlNodeKind::kSilent: break;
  }
  return std::nullopt;
}

// The names of the model's steps as its net has them.
void collect(const PowlNode& node, std::map<std::string, std::size_t>& ids, std::vector<std::string>& names) {
  if (node.kind() == PowlNodeKind::kTransition) {
    const auto [found, added] = ids.try_emplace(reference_frequency_label(node), names.size());
    if (added) names.push_back(found->first);
  }
  for (const auto& child : node.children()) collect(child, ids, names);
}

}  // namespace

std::optional<FollowsRelation> model_follows_relation(const ProcessTree& tree) {
  Follows follows(tree.activities().size());
  if (!read(tree.root(), follows, tree.activities().size())) return std::nullopt;
  return follows.named(tree.activities());
}

std::optional<FollowsRelation> model_follows_relation(const PowlNode& model) {
  std::map<std::string, std::size_t> ids;
  std::vector<std::string> names;
  collect(model, ids, names);
  Follows follows(names.size());
  if (!read(model, follows, ids)) return std::nullopt;
  return follows.named(names);
}

}  // namespace minera::detail
