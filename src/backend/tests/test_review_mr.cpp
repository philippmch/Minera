// Round MR: checking a model of hundreds of steps against its log.
//
// - The precision of an alignment is read off the markings' tokens and
//   gives what it gave before (pinned from the round before; seed 59 from
//   round MS, whose search finds another of its cheapest alignments;
//   MR_PRINT_PINS prints the pins).
// - A case that fits a model whose markings no search gets through is
//   aligned by planning its silent moves event by event.
// - A case that deviates from a process tree is aligned over the tree, at
//   the cost the exact search finds.

#include "minera/conformance.hpp"
#include "minera/event_log.hpp"
#include "minera/petri_net.hpp"
#include "minera/powl.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/process_tree.hpp"
#ifndef MR_PRINT_PINS
#include "../alignment_variant_search.hpp"
#include "../tree_trace_alignment.hpp"
#endif

#include <cstdint>
#include <cstdio>
#include <iostream>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace {

using minera::PowlNode;

#ifndef MR_PRINT_PINS
using minera::ProcessTreeNode;
using minera::ProcessTreeOperator;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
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

std::uint64_t digest(const std::string& text) {
  std::uint64_t value = 1469598103934665603ull;
  for (const char c : text) value = (value ^ static_cast<unsigned char>(c)) * 1099511628211ull;
  return value;
}

PowlNode random_powl(Lcg& random, int depth) {
  const auto kind = depth == 0 ? (random.next(5) == 0 ? 1u : 0u) : random.next(7);
  if (kind == 0) return PowlNode::transition(std::string(1, static_cast<char>('a' + random.next(8))));
  if (kind == 1) return PowlNode::silent();
  if (kind == 2) {
    auto body = random_powl(random, depth - 1);
    auto redo = random_powl(random, depth - 1);
    return PowlNode::loop(std::move(body), std::move(redo));
  }
  std::vector<PowlNode> children;
  const auto count = 2 + random.next(4);
  for (std::uint32_t k = 0; k < count; ++k) children.push_back(random_powl(random, depth - 1));
  if (kind == 3) return PowlNode::xor_node(std::move(children));
  if (kind == 4) return PowlNode::sequence(std::move(children));
  if (kind == 5) return PowlNode::concurrency(std::move(children));
  std::vector<std::pair<std::size_t, std::size_t>> order;
  for (std::size_t i = 0; i < count; ++i)
    for (std::size_t j = i + 1; j < count; ++j)
      if (random.next(3) == 0) order.emplace_back(i, j);
  return PowlNode::strict_partial_order(std::move(children), order);
}

minera::EventLog make_log(const std::vector<std::vector<std::string>>& traces) {
  minera::EventLog log;
  for (std::size_t t = 0; t < traces.size(); ++t) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(t);
    for (const auto& activity : traces[t]) {
      minera::Event event;
      event.activity = activity;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

std::vector<std::uint64_t> digests() {
  std::vector<std::uint64_t> result;
  for (std::uint64_t seed = 1; seed <= 60; ++seed) {
    Lcg random{seed * 6151};
    const auto net = minera::to_petri_net(random_powl(random, 1 + static_cast<int>(random.next(4))));
    std::vector<std::vector<std::string>> traces(3 + random.next(10));
    for (auto& trace : traces)
      for (auto left = 1 + random.next(8); left != 0; --left)
        trace.push_back(random.next(25) == 0 ? std::string("z")
                                             : std::string(1, static_cast<char>('a' + random.next(8))));
    minera::AlignmentOptions options;
    options.skip_unaligned_variants = true;
    const auto found = minera::check_alignment(make_log(traces), net, options);
    char numbers[96];
    std::snprintf(numbers, sizeof numbers, "%d %.9f %d %.9f %.0f", found.computed ? 1 : 0, found.fitness,
                  found.precision_computed ? 1 : 0, found.precision, static_cast<double>(found.total_cost));
    std::string answers = numbers;
    for (const auto& variant : found.variants) answers += ";" + std::to_string(variant.cost);
    result.push_back(digest(answers));
  }
  return result;
}

#ifndef MR_PRINT_PINS
// A model of `blocks` parts one after the other, each `width` steps side by
// side of which every other may be left out: more markings than a search looks
// at, one cheapest run.
PowlNode wide_model(std::size_t blocks, std::size_t width) {
  std::vector<PowlNode> parts;
  for (std::size_t block = 0; block < blocks; ++block) {
    std::vector<PowlNode> steps;
    for (std::size_t k = 0; k < width; ++k) {
      auto step = PowlNode::transition("s" + std::to_string(block) + "_" + std::to_string(k));
      if (k % 2 == 0) {
        steps.push_back(std::move(step));
        continue;
      }
      std::vector<PowlNode> either;
      either.push_back(std::move(step));
      either.push_back(PowlNode::silent());
      steps.push_back(PowlNode::xor_node(std::move(either)));
    }
    parts.push_back(PowlNode::concurrency(std::move(steps)));
  }
  return PowlNode::sequence(std::move(parts));
}

void test_fitting_cases_of_a_wide_model() {
  constexpr std::size_t kBlocks = 6, kWidth = 60;
  const auto net = minera::to_petri_net(wide_model(kBlocks, kWidth));
  Lcg random{5};
  std::vector<std::vector<std::string>> traces;
  for (int t = 0; t < 12; ++t) {
    std::vector<std::string> trace;
    for (std::size_t block = 0; block < kBlocks; ++block) {
      const auto first = trace.size();
      for (std::size_t k = 0; k < kWidth; ++k)
        if (k % 2 == 0 || random.next(2) == 0)
          trace.push_back("s" + std::to_string(block) + "_" + std::to_string(k));
      for (auto at = trace.size(); at > first + 1; --at) {
        const auto other = first + random.next(static_cast<std::uint32_t>(at - first));
        std::swap(trace[at - 1], trace[other]);
      }
    }
    traces.push_back(std::move(trace));
  }
  minera::AlignmentOptions options;
  options.skip_unaligned_variants = true;
  const auto result = minera::check_alignment(make_log(traces), net, options);
  check(result.computed && result.unaligned_variants.empty(), "every case of the wide model is aligned");
  check(result.fitting_traces == traces.size() && result.total_cost == 0, "and fits it");
  check(result.precision_computed && result.precision > 0 && result.precision < 0.2, "the wide model is imprecise");
}

// Random trees that name each activity once, unless `repeats`.
struct Trees {
  Lcg random;
  bool repeats = false;
  std::vector<std::string> names;

  ProcessTreeNode grow(int depth) {
    const auto kind = depth == 0 ? (random.next(5) == 0 ? 1u : 0u) : random.next(8);
    if (kind == 1) return ProcessTreeNode::tau();
    if (kind == 0) {
      if (repeats && !names.empty() && random.next(3) == 0)
        return ProcessTreeNode::leaf(random.next(static_cast<std::uint32_t>(names.size())));
      names.push_back("a" + std::to_string(names.size()));
      return ProcessTreeNode::leaf(names.size() - 1);
    }
    const auto op = kind == 2   ? ProcessTreeOperator::kLoop
                    : kind <= 4 ? ProcessTreeOperator::kExclusive
                    : kind == 5 ? ProcessTreeOperator::kSequence
                                : ProcessTreeOperator::kParallel;
    std::vector<ProcessTreeNode> children;
    for (auto left = 2 + (op == ProcessTreeOperator::kLoop ? 0 : random.next(3)); left != 0; --left)
      children.push_back(grow(depth - 1));
    return ProcessTreeNode{op, 0, std::move(children)};
  }
};

void test_tree_costs_are_the_cheapest() {
  std::size_t compared = 0;
  for (std::uint64_t seed = 1; seed <= 250; ++seed) {
    Trees trees{Lcg{seed * 104729}, seed % 5 == 0, {}};
    auto root = trees.grow(1 + static_cast<int>(seed % 4));
    if (trees.names.empty()) continue;
    const minera::ProcessTree tree(trees.names, std::move(root));
    const minera::detail::TreeTraceAligner aligner(tree);
    if (!aligner.usable()) {
      check(trees.repeats, "a tree that names each activity once is usable, seed " + std::to_string(seed));
      continue;
    }
    std::vector<std::vector<std::string>> traces(5);
    std::vector<std::vector<std::optional<std::size_t>>> ids(traces.size());
    const auto known = static_cast<std::uint32_t>(trees.names.size());
    for (std::size_t t = 0; t < traces.size(); ++t)
      for (auto left = 1 + trees.random.next(9); left != 0; --left) {
        const auto id = trees.random.next(known + 1);
        ids[t].push_back(id < known ? std::optional<std::size_t>(id) : std::nullopt);
        traces[t].push_back(id < known ? trees.names[id] : "elsewhere");
      }
    const auto net = minera::to_petri_net(tree);
    minera::AlignmentOptions options;
    options.variant = minera::AlignmentVariant::kDijkstraNoHeuristics;
    options.max_states = 10'000;  // what takes longer is not compared
    options.skip_unaligned_variants = true;
    for (std::size_t t = 0; t < traces.size(); ++t) {
      const auto what = "seed " + std::to_string(seed) + " case " + std::to_string(t);
      const auto found = aligner.align(ids[t]);
      check(found.has_value(), "the tree aligns " + what);
      if (!found) continue;
      // The moves add up to the cost, and name events of their activity in
      // the order of the trace.
      std::size_t synchronous = 0, model = 0;
      std::uint32_t next = 0;
      for (const auto& move : found->run) {
        if (move.event == minera::detail::TreeTraceAligner::kNoEvent) {
          ++model;
          continue;
        }
        check(move.event >= next && move.event < ids[t].size() && ids[t][move.event] == move.activity,
              "a synchronous move is the event's, " + what);
        next = move.event + 1;
        ++synchronous;
      }
      check(model + ids[t].size() - synchronous == found->cost, "the moves cost what the alignment costs, " + what);
      const auto exact = minera::check_alignment(make_log({traces[t]}), net, options);
      if (!exact.computed || exact.variants.empty()) continue;
      ++compared;
      check(static_cast<double>(found->cost) == exact.variants.front().cost,
            "the tree's cost is the cheapest, " + what + ": " + std::to_string(found->cost) + " and " +
                std::to_string(exact.variants.front().cost));
    }
  }
  check(compared > 600, "most cases were compared: " + std::to_string(compared));
}

// `blocks` parts one after the other, each `width` steps side by side with
// every other one optional, the last block repeatable.
minera::ProcessTree wide_tree(std::size_t blocks, std::size_t width) {
  std::vector<std::string> names;
  std::vector<ProcessTreeNode> parts;
  for (std::size_t block = 0; block < blocks; ++block) {
    std::vector<ProcessTreeNode> steps;
    for (std::size_t k = 0; k < width; ++k) {
      names.push_back("s" + std::to_string(block) + "_" + std::to_string(k));
      auto step = ProcessTreeNode::leaf(names.size() - 1);
      if (k % 2 == 1) step = {ProcessTreeOperator::kExclusive, 0, {std::move(step), ProcessTreeNode::tau()}};
      steps.push_back(std::move(step));
    }
    ProcessTreeNode part{ProcessTreeOperator::kParallel, 0, std::move(steps)};
    if (block + 1 == blocks) part = {ProcessTreeOperator::kLoop, 0, {std::move(part), ProcessTreeNode::tau()}};
    parts.push_back(std::move(part));
  }
  return {std::move(names), {ProcessTreeOperator::kSequence, 0, std::move(parts)}};
}

void test_deviating_cases_of_a_wide_tree() {
  constexpr std::size_t kBlocks = 6, kWidth = 60;
  const auto tree = wide_tree(kBlocks, kWidth);
  const auto net = minera::to_petri_net(tree);
  std::vector<std::string> whole = tree.activities();
  // Backwards inside its blocks, then the last block once more without its
  // optional steps.
  std::vector<std::string> fitting;
  for (std::size_t block = 0; block < kBlocks; ++block)
    for (std::size_t k = kWidth; k-- > 0;) fitting.push_back(whole[block * kWidth + k]);
  for (std::size_t k = 0; k < kWidth; k += 2) fitting.push_back(whole[(kBlocks - 1) * kWidth + k]);
  // Two steps missing, one unknown, one of the first block at the very end.
  auto deviating = fitting;
  deviating.erase(deviating.begin() + 1);   // s0_58
  deviating.erase(deviating.begin() + 98);  // a required step of the second block
  deviating.insert(deviating.begin() + 200, "elsewhere");
  deviating.push_back(whole[1]);
  minera::AlignmentOptions options;
  options.skip_unaligned_variants = true;
  const auto log = make_log({whole, fitting, deviating});
  const auto result = minera::detail::check_alignment_of_tree(log, net, tree, options);
  check(result.computed && result.unaligned_variants.empty(), "every case of the wide tree is aligned");
  check(result.fitting_traces == 2, "two cases fit the wide tree");
  check(result.total_cost == 4, "the third takes four moves, not " + std::to_string(result.total_cost));
  for (const auto& variant : result.variants) {
    std::size_t deviations = 0;
    for (const auto& move : variant.moves)
      if (move.type == minera::AlignmentMoveType::kLog ||
          (move.type == minera::AlignmentMoveType::kModel && !move.activity.empty()))
        ++deviations;
    check(static_cast<double>(deviations) == variant.cost, "the moves of a path are its cost");
  }
}

void test_other_trees_are_searched() {
  // An activity on both sides of a parallel node, and an inclusive choice.
  const auto leaf = [](std::size_t activity) { return ProcessTreeNode::leaf(activity); };
  const ProcessTreeNode twice{
      ProcessTreeOperator::kParallel, 0, {leaf(0), {ProcessTreeOperator::kSequence, 0, {leaf(1), leaf(0)}}}};
  const ProcessTreeNode inclusive{ProcessTreeOperator::kInclusiveChoice, 0, {leaf(0), leaf(1)}};
  for (const auto& root : {twice, inclusive}) {
    const minera::ProcessTree tree({"a", "b"}, root);
    check(!minera::detail::TreeTraceAligner(tree).usable(), "such a tree is left to the search");
    const auto net = minera::to_petri_net(tree);
    const auto log = make_log({{"a", "b"}, {"b", "b", "a"}, {"a"}});
    const auto plain = minera::check_alignment(log, net, {});
    const auto same = minera::detail::check_alignment_of_tree(log, net, tree, {});
    check(plain.computed && same.computed && plain.total_cost == same.total_cost && plain.fitness == same.fitness,
          "which answers as without the tree");
  }
}
#endif

}  // namespace

int main() {
#ifdef MR_PRINT_PINS
  for (const auto value : digests()) std::printf("  0x%016llxull,\n", static_cast<unsigned long long>(value));
  return 0;
#else
  const std::vector<std::uint64_t> pins = {
#include "test_review_mr_pins.inc"
  };
  const auto found = digests();
  check(found.size() == pins.size(), "as many answers as pins");
  for (std::size_t k = 0; k < found.size() && k < pins.size(); ++k)
    check(found[k] == pins[k], "alignment of seed " + std::to_string(k + 1));
  test_fitting_cases_of_a_wide_model();
  test_tree_costs_are_the_cheapest();
  test_deviating_cases_of_a_wide_tree();
  test_other_trees_are_searched();
  if (failures != 0) return 1;
  std::cout << "review MR tests passed\n";
  return 0;
#endif
}
