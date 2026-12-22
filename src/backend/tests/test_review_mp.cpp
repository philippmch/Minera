// Round MP: logs of hundreds of different steps.
//
// The footprints of a tree and of a POWL model are read on rows of bits, and
// the Inductive miner asks bit rows first whether leaving a step out could
// give a cut at all. Both give what they gave before: the pins below are the
// answers of the earlier code on the same random models and logs. The lists
// an answer writes by columns hold the rows it writes otherwise.

#include "minera/footprints.hpp"
#include "minera/powl.hpp"
#include "minera/process_tree.hpp"

#include "inductive/semantics.hpp"
#include "json_record_list.hpp"

#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <optional>
#include <set>
#include <sstream>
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

struct Digest {
  std::uint64_t value = 1469598103934665603ull;
  void add(std::uint64_t part) {
    value = (value ^ part) * 1099511628211ull;
    value ^= value >> 29;
  }
  void add(const std::string& text) {
    add(static_cast<std::uint64_t>(text.size()));
    for (const char c : text) add(static_cast<std::uint64_t>(static_cast<unsigned char>(c)));
  }
  void add(const std::set<std::string>& names) {
    add(static_cast<std::uint64_t>(names.size()));
    for (const auto& name : names) add(name);
  }
  void add(const std::set<FootprintPair>& pairs) {
    add(static_cast<std::uint64_t>(pairs.size()));
    for (const auto& [source, target] : pairs) {
      add(source);
      add(target);
    }
  }
  void add(const Footprint& print) {
    add(print.sequence);
    add(print.parallel);
    add(print.atomic_interleaving);
    add(print.start_activities);
    add(print.end_activities);
    add(print.activities);
    if (print.skippable) add(static_cast<std::uint64_t>(*print.skippable ? 1 : 2));
    if (print.activities_always_happening) add(*print.activities_always_happening);
  }
};

ProcessTreeNode random_node(Lcg& random, std::uint32_t activities, int depth) {
  ProcessTreeNode node;
  if (depth == 0 || random.next(5) == 0) {
    if (random.next(5) == 0) return ProcessTreeNode::tau();
    return ProcessTreeNode::leaf(random.next(activities));
  }
  static constexpr ProcessTreeOperator kOperators[] = {
      ProcessTreeOperator::kSequence, ProcessTreeOperator::kExclusive,    ProcessTreeOperator::kInclusiveChoice,
      ProcessTreeOperator::kParallel, ProcessTreeOperator::kInterleaving, ProcessTreeOperator::kLoop,
      ProcessTreeOperator::kSequence};
  node.op = kOperators[random.next(7)];
  const auto children = 2 + random.next(3);
  for (std::uint32_t i = 0; i < children; ++i) node.children.push_back(random_node(random, activities, depth - 1));
  return node;
}

PowlNode random_powl(Lcg& random, std::uint32_t activities, int depth) {
  if (depth == 0 || random.next(5) == 0) {
    if (random.next(6) == 0) return PowlNode::silent();
    PowlFrequency frequency;
    if (random.next(5) == 0) frequency.minimum = 0;
    if (random.next(5) == 0) frequency.maximum.reset();
    return PowlNode::transition("s" + std::to_string(random.next(activities)), frequency);
  }
  const auto kind = random.next(5);
  if (kind == 0) {
    auto body = random_powl(random, activities, depth - 1);
    return PowlNode::loop(std::move(body), random_powl(random, activities, depth - 1));
  }
  std::vector<PowlNode> children;
  const auto count = 2 + random.next(random.next(6) == 0 ? 40 : 4);
  for (std::uint32_t i = 0; i < count; ++i) children.push_back(random_powl(random, activities, count > 6 ? 0 : depth - 1));
  if (kind == 1) return PowlNode::xor_node(std::move(children));
  std::vector<std::pair<std::size_t, std::size_t>> order;
  const auto sparse = 1 + random.next(4);
  for (std::size_t i = 0; i < count; ++i)
    for (std::size_t j = i + 1; j < count; ++j)
      if (random.next(sparse) == 0) order.emplace_back(i, j);
  return PowlNode::strict_partial_order(std::move(children), order);
}

void model_footprints_as_before(bool print) {
  Lcg random{20261223};
  Digest trees, models;
  for (int round = 0; round < 600; ++round) {
    const auto activities = round % 10 == 0 ? 130 : 2 + random.next(12);
    std::vector<std::string> names;
    // Names out of order, and now and then one name twice.
    for (std::uint32_t a = 0; a < activities; ++a)
      names.push_back("n" + std::to_string((a * 7) % (round % 3 == 0 && activities > 3 ? activities - 2 : activities)));
    trees.add(discover_footprints(ProcessTree(names, random_node(random, activities, 4))));
    models.add(discover_footprints(random_powl(random, activities, 3)));
  }
  if (print) std::cout << "trees " << trees.value << "ull, models " << models.value << "ull\n";
  check(trees.value == 7970314752970369116ull, "footprints of trees");
  check(models.value == 5971653710490747586ull, "footprints of POWL models");
}

void add_tree(Digest& digest, const ProcessTreeNode& node) {
  digest.add(static_cast<std::uint64_t>(node.op));
  if (node.op == ProcessTreeOperator::kActivity) digest.add(static_cast<std::uint64_t>(node.activity));
  digest.add(static_cast<std::uint64_t>(node.children.size()));
  for (const auto& child : node.children) add_tree(digest, child);
}

void inductive_trees_as_before(bool print) {
  using namespace inductive_detail;
  Lcg random{77};
  Digest digest;
  for (int round = 0; round < 500; ++round) {
    const std::uint32_t activities = 2 + random.next(round % 11 == 0 ? 70 : round % 3 == 0 ? 14 : 7);
    InductiveDataStructure data;
    ActivityLabels labels;
    for (std::uint32_t a = 0; a < activities; ++a)
      labels.push_back("s" + std::to_string((a * 7 + 3) % 101) + "_" + std::to_string(a));
    const auto cases = 1 + random.next(round % 4 == 0 ? 40 : 9);
    const auto kind = random.next(4);
    for (std::uint32_t c = 0; c < cases; ++c) {
      WeightedTrace trace;
      trace.count = 1 + random.next(9);
      auto& steps = trace.activities;
      if (kind == 0) {
        for (auto left = 1 + random.next(14); left != 0; --left) steps.push_back(random.next(activities));
      } else {
        // The steps in order, some left out, some swapped, one at any place.
        for (std::uint32_t a = 0; a < activities; ++a)
          if (kind == 3 || random.next(4) != 0) steps.push_back(a);
        for (std::size_t s = steps.size(); kind == 3 && s > 1; --s)
          if (random.next(3) == 0) std::swap(steps[s - 1], steps[random.next(static_cast<std::uint32_t>(s))]);
        if (kind == 2 && !steps.empty()) {
          // One after the other: compilers differ in which argument of a call they evaluate first.
          const auto activity = random.next(activities);
          const auto place = random.next(static_cast<std::uint32_t>(steps.size()));
          steps.insert(steps.begin() + static_cast<std::ptrdiff_t>(place), activity);
        }
      }
      data.variants.push_back(std::move(trace));
    }
    for (const bool infrequent : {false, true}) {
      InductiveMinerOptions options;
      if (infrequent) {
        options.variant = InductiveMinerVariant::kImf;
        options.noise_threshold = 0.2;
      }
      add_tree(digest, InductiveMinerFramework::discover(data, options, labels).root());
    }
  }
  if (print) std::cout << "inductive " << digest.value << "ull\n";
  check(digest.value == 10028094160645938731ull, "trees of the Inductive miner");
}

void lists_by_columns() {
  const auto write = [](bool by_columns, std::size_t rows, bool lines = false) {
    std::ostringstream out;
    out.precision(17);
    detail::JsonRecordList list(out, by_columns, rows, {"source", "name", "share"}, lines);
    for (std::size_t row = 0; row < rows; ++row)
      list.row(row / 50, [&](std::ostream& text) { text << "\"s" << row % 2 << '"'; }, 0.5);
    list.finish();
    return out.str();
  };
  check(write(false, 0) == "[]", "no rows");
  check(write(true, 0) == "[]", "no rows by columns: " + write(true, 0));
  check(write(false, 0, true) == "[\n  ]", "no rows, a line each");
  const std::string first = R"({"source": 0, "name": "s0", "share": 0.5})", second = R"({"source": 0, "name": "s1", "share": 0.5})";
  check(write(false, 2) == "[" + first + ", " + second + "]", "two rows: " + write(false, 2));
  check(write(false, 2, true) == "[\n    " + first + ",\n    " + second + "\n  ]", "two rows, a line each");
  check(write(true, 63) == write(false, 63), "a short list stays as it is");
  std::string names;
  for (int row = 0; row < 120; ++row) names += std::string(row == 0 ? "" : ",") + (row % 2 == 0 ? "\"s0\"" : "\"s1\"");
  const auto columns = write(true, 120);
  check(columns == R"({"rows": 120, "columns": {"source": {"runs": [0,50,1,50,2,20]}, "name": [)" + names +
                       R"(], "share": {"runs": [0.5,120]}}})", "120 rows by columns: " + columns);
}

}  // namespace

int main(int argc, char**) {
  const bool print = argc > 1;
  model_footprints_as_before(print);
  inductive_trees_as_before(print);
  lists_by_columns();
  if (failures != 0) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review MP tests passed\n";
  return 0;
}
