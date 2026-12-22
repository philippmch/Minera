// Round MO: cases of hundreds of steps.
//
// What can directly follow what in an Inductive or POWL model is read from
// the model's structure: the same pairs as visiting every marking of its net,
// and all of them where that visit stopped at its bound. The POWL miner's
// cuts read a log of many activities and few events by number: the relations
// and the cuts are those of the log read plainly.

#include "minera/conformance.hpp"
#include "minera/powl.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/powl_discovery.hpp"
#include "minera/process_tree.hpp"

#include "model_footprints.hpp"
#include "powl/semantics.hpp"

#include <cstdint>
#include <iostream>
#include <set>
#include <string>
#include <utility>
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

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

// The pairs found by visiting the net's markings.
FootprintResult visited(const PetriNet& net) { return check_footprints(EventLog{}, net); }

detail::FollowsRelation pairs_of(const FootprintResult& result) {
  detail::FollowsRelation pairs;
  for (const auto& pair : result.model_only) pairs.emplace(pair.source, pair.target);
  return pairs;
}

ProcessTreeNode random_node(Lcg& random, std::size_t activities, int depth) {
  const auto pick = random.next(depth == 0 ? 5 : 14);
  if (pick == 0) return ProcessTreeNode::tau();
  if (pick < 5) return ProcessTreeNode::leaf(random.next(static_cast<std::uint32_t>(activities)));
  static constexpr ProcessTreeOperator kOperators[] = {
      ProcessTreeOperator::kSequence, ProcessTreeOperator::kSequence,        ProcessTreeOperator::kExclusive,
      ProcessTreeOperator::kParallel, ProcessTreeOperator::kLoop,            ProcessTreeOperator::kLoop,
      ProcessTreeOperator::kExclusive, ProcessTreeOperator::kInclusiveChoice, ProcessTreeOperator::kInterleaving};
  ProcessTreeNode node;
  node.op = kOperators[pick - 5];
  const std::uint32_t children = node.op == ProcessTreeOperator::kLoop ? 2 + random.next(2) : 1 + random.next(3);
  for (std::uint32_t i = 0; i < children; ++i) node.children.push_back(random_node(random, activities, depth - 1));
  return node;
}

void trees_as_visited() {
  Lcg random{20261222};
  int compared = 0;
  for (int round = 0; round < 1500; ++round) {
    const std::size_t activities = 1 + random.next(8);
    std::vector<std::string> names;
    for (std::size_t a = 0; a < activities; ++a) names.push_back(std::string(1, static_cast<char>('a' + a)));
    const ProcessTree tree(names, random_node(random, activities, 3));
    const auto walked = visited(to_petri_net(tree));
    if (walked.exhausted) continue;
    ++compared;
    const auto read = detail::model_follows_relation(tree);
    check(read && *read == pairs_of(walked), "tree " + std::to_string(round));
  }
  check(compared > 1200, "trees compared: " + std::to_string(compared));
}

PowlNode random_powl(Lcg& random, std::uint32_t activities, int depth) {
  const auto pick = random.next(depth == 0 ? 5 : 12);
  if (pick == 0) return PowlNode::silent();
  if (pick < 5) {
    PowlFrequency frequency;
    if (random.next(6) == 0) frequency.minimum = 0;
    if (random.next(6) == 0) frequency.maximum.reset();
    return PowlNode::transition(std::string(1, static_cast<char>('a' + random.next(activities))), frequency);
  }
  if (pick < 7) return PowlNode::loop(random_powl(random, activities, depth - 1), random_powl(random, activities, depth - 1));
  std::vector<PowlNode> children;
  const std::uint32_t count = 2 + random.next(3);
  for (std::uint32_t i = 0; i < count; ++i) children.push_back(random_powl(random, activities, depth - 1));
  if (pick < 9) return PowlNode::xor_node(std::move(children));
  std::vector<std::pair<std::size_t, std::size_t>> order;
  for (std::size_t i = 0; i < count; ++i)
    for (std::size_t j = i + 1; j < count; ++j)
      if (random.next(2) == 0) order.emplace_back(i, j);
  return PowlNode::strict_partial_order(std::move(children), order);
}

void powl_models_as_visited() {
  Lcg random{61};
  int compared = 0;
  for (int round = 0; round < 1500; ++round) {
    const auto model = random_powl(random, 1 + random.next(8), 3);
    const auto walked = visited(to_petri_net(model));
    if (walked.exhausted) continue;
    ++compared;
    const auto read = detail::model_follows_relation(model);
    check(read && *read == pairs_of(walked), "POWL model " + std::to_string(round) + ": " + model.serialize());
  }
  check(compared > 1200, "POWL models compared: " + std::to_string(compared));
}

// 300 steps in any order, then one more: too many markings to visit them
// all, and every pair of the first 300 is allowed.
void many_steps_side_by_side() {
  std::vector<std::string> names;
  ProcessTreeNode any_order;
  any_order.op = ProcessTreeOperator::kParallel;
  std::vector<PowlNode> steps;
  for (std::size_t a = 0; a < 300; ++a) {
    names.push_back("step " + std::to_string(a));
    any_order.children.push_back(ProcessTreeNode::leaf(a));
    steps.push_back(PowlNode::transition(names.back()));
  }
  names.push_back("last");
  ProcessTreeNode root;
  root.op = ProcessTreeOperator::kSequence;
  root.children = {any_order, ProcessTreeNode::leaf(300)};
  const ProcessTree tree(names, root);
  EventLog log;
  Trace trace;
  for (std::size_t a = 0; a < names.size(); ++a) {
    Event event;
    event.activity = names[a];
    trace.events.push_back(std::move(event));
  }
  log.traces.push_back(std::move(trace));
  const auto result = check_footprints(log, tree);
  check(!result.exhausted && result.fitness == 1.0, "300 steps in any order fit");
  check(result.model_relations == 300 * 299 + 300, "pairs of 300 steps: " + std::to_string(result.model_relations));

  const auto powl = PowlNode::sequence({PowlNode::concurrency(std::move(steps)), PowlNode::transition("last")});
  const auto read = detail::model_follows_relation(powl);
  check(read && *read == *detail::model_follows_relation(tree), "the same model in POWL");

  // An operator without children has no complete run: the net decides.
  ProcessTreeNode bare;
  bare.op = ProcessTreeOperator::kSequence;
  check(!detail::model_follows_relation(ProcessTree({}, bare)), "a sequence of nothing");
}

void wide_logs_by_number() {
  Lcg random{300};
  for (int round = 0; round < 12; ++round) {
    const powl_detail::LabelScope labels;
    powl_detail::VariantLog log;
    const std::uint32_t steps = 60 + random.next(80);
    for (std::uint32_t c = 0; c < 6; ++c) {
      powl_detail::Sequence sequence;
      for (std::uint32_t s = 0; s < steps; ++s)
        if (random.next(5) != 0) sequence.emplace_back("s" + std::to_string(s));
      if (round % 2 == 0)
        for (std::size_t s = sequence.size(); s > 1; --s)
          if (random.next(3) == 0) std::swap(sequence[s - 1], sequence[random.next(static_cast<std::uint32_t>(s))]);
      (void)log.add(std::move(sequence), 1);
    }
    const auto disagreement = powl_detail::fast_relations_disagreement(log);
    check(disagreement.empty(), "wide log " + std::to_string(round) + ": " + disagreement);
  }
}

}  // namespace

int main() {
  trees_as_visited();
  powl_models_as_visited();
  many_steps_side_by_side();
  wide_logs_by_number();
  if (failures != 0) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review MO tests passed\n";
  return 0;
}
