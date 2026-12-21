// Round MC: POWL discovery counts without hash maps or copies, and the
// activity-concurrent fall-through probes each remainder from the log.
//
// - The directly- and eventually-follows counts are kept in arrays when the
//   number of labels is known (and move into maps when more turn up), the
//   activity-concurrent fall-through counts each candidate's remainder from
//   the log itself and projects it only once it has a cut, the loop cut's
//   probe returns before building its projection, and each level reads its
//   log in place: powl_detail::fast_relations_disagreement checks the fast
//   forms against the plain ones (counted in maps, projected and counted)
//   on hand-made and 600 random variant logs, the probes included.
// - Models of logs on which the fall-through finds its cut from the log are
//   the ones the plain discovery gave (pinned from it, maximal and tree).
// - The process map's activity lookup spells its key in a buffer of the
//   thread's own: ids from four threads at once, names short and long.

#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"
#include "minera/powl.hpp"
#include "minera/powl_discovery.hpp"

#include "../powl/semantics.hpp"

#include <cstdint>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

using minera::powl_detail::Label;
using minera::powl_detail::Sequence;
using minera::powl_detail::VariantLog;

void add(VariantLog& log, const std::string& letters, std::uint64_t count) {
  Sequence sequence;
  for (const char c : letters) sequence.emplace_back(std::string(1, c));
  const auto [entry, inserted] = log.add(std::move(sequence), count);
  if (!inserted) log.entries[entry].second += count;
}

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

void relations_agree() {
  const std::vector<std::vector<std::pair<std::string, std::uint64_t>>> logs = {
      {{"ab", 1}},
      {{"abc", 2}, {"acb", 1}, {"", 3}},
      {{"abcab", 1}, {"bca", 4}, {"cab", 2}, {"aaa", 1}},
      {{"abcd", 1}, {"abdc", 1}, {"acbd", 1}, {"adbc", 1}, {"d", 2}},
      {{"xyzxyz", 7}, {"zyx", 1}, {"xzzy", 3}},
  };
  for (std::size_t i = 0; i < logs.size(); ++i) {
    VariantLog log;
    for (const auto& [letters, count] : logs[i]) add(log, letters, count);
    const auto disagreement = minera::powl_detail::fast_relations_disagreement(log);
    check(disagreement.empty(), "hand-made log " + std::to_string(i) + ": " + disagreement);
  }
  Lcg random{20261221};
  for (int round = 0; round < 600; ++round) {
    VariantLog log;
    const std::uint32_t alphabet = 1 + random.next(12);
    const std::uint32_t variants = 1 + random.next(30);
    for (std::uint32_t v = 0; v < variants; ++v) {
      std::string letters;
      const std::uint32_t length = random.next(14);
      for (std::uint32_t e = 0; e < length; ++e) letters.push_back(static_cast<char>('a' + random.next(alphabet)));
      add(log, letters, 1 + random.next(5));
    }
    const auto disagreement = minera::powl_detail::fast_relations_disagreement(log);
    check(disagreement.empty(), "random log " + std::to_string(round) + ": " + disagreement);
  }
}

struct Pinned {
  std::vector<std::string> traces;
  std::string maximal;
  std::string tree;
};

void pinned_models() {
  const std::vector<Pinned> cases = {
    {{"ace", "abcdehabdehabcde", "abde", "bce", "ade", "abcde", "abcdhbce", "acdehacehabcde", "abcde", "abcdehabcdehabd", "acd", "cdehabd", "abehabcehabcde", "abchabcdehb", "bcdehabcde", "abde", "cdehbcdehabc", "abcdhabcd", "abdehbce"},
     "*(PO=(nodes={X(tau,PO=(nodes={*(tau,T(\"a\")),X(tau,PO=(nodes={*(tau,T(\"h\")),X(tau,PO=(nodes={*(tau,T(\"d\")),*(tau,T(\"e\"))},order={}))},order={}))},order={})),*(tau,T(\"b\")),*(tau,T(\"c\"))},order={*(tau,T(\"c\"))-->*(tau,T(\"b\"))}),tau)",
     "*(*(PO=(nodes={X(T(\"a\"),T(\"b\"),T(\"c\")),X(tau,T(\"d\")),X(tau,T(\"e\")),X(tau,T(\"h\"))},order={X(T(\"a\"),T(\"b\"),T(\"c\"))-->X(tau,T(\"d\")),X(T(\"a\"),T(\"b\"),T(\"c\"))-->X(tau,T(\"e\")),X(T(\"a\"),T(\"b\"),T(\"c\"))-->X(tau,T(\"h\")),X(tau,T(\"d\"))-->X(tau,T(\"e\")),X(tau,T(\"d\"))-->X(tau,T(\"h\")),X(tau,T(\"e\"))-->X(tau,T(\"h\"))}),tau),tau)"},
    {{"dgfbd", "feccc", "effbd", "gdbgcgbfb"},
     "PO=(nodes={*(T(\"f\"),tau),X(tau,T(\"e\")),PO=(nodes={*(tau,PO=(nodes={*(tau,T(\"g\")),T(\"b\")},order={*(tau,T(\"g\"))-->b})),*(tau,T(\"c\")),*(tau,T(\"d\"))},order={*(tau,T(\"d\"))-->*(tau,T(\"c\"))})},order={X(tau,T(\"e\"))-->PO=(nodes={*(tau,PO=(nodes={*(tau,T(\"g\")),T(\"b\")},order={*(tau,T(\"g\"))-->b})),*(tau,T(\"c\")),*(tau,T(\"d\"))},order={*(tau,T(\"d\"))-->*(tau,T(\"c\"))})})",
     "PO=(nodes={*(T(\"f\"),tau),X(tau,T(\"e\")),PO=(nodes={*(tau,T(\"b\")),*(tau,T(\"g\")),*(tau,T(\"d\")),*(tau,T(\"c\"))},order={*(tau,T(\"d\"))-->*(tau,T(\"c\"))})},order={X(tau,T(\"e\"))-->PO=(nodes={*(tau,T(\"b\")),*(tau,T(\"g\")),*(tau,T(\"d\")),*(tau,T(\"c\"))},order={*(tau,T(\"d\"))-->*(tau,T(\"c\"))})})"},
    {{"aaaefba", "bgbcbd"},
     "PO=(nodes={PO=(nodes={*(tau,T(\"a\")),X(tau,PO=(nodes={T(\"e\"),T(\"f\")},order={e-->f})),*(T(\"b\"),X(T(\"c\"),T(\"g\")))},order={X(tau,PO=(nodes={T(\"e\"),T(\"f\")},order={e-->f}))-->*(T(\"b\"),X(T(\"c\"),T(\"g\")))}),X(tau,T(\"d\"))},order={PO=(nodes={*(tau,T(\"a\")),X(tau,PO=(nodes={T(\"e\"),T(\"f\")},order={e-->f})),*(T(\"b\"),X(T(\"c\"),T(\"g\")))},order={X(tau,PO=(nodes={T(\"e\"),T(\"f\")},order={e-->f}))-->*(T(\"b\"),X(T(\"c\"),T(\"g\")))})-->X(tau,T(\"d\"))})",
     "PO=(nodes={PO=(nodes={*(tau,T(\"a\")),X(tau,PO=(nodes={T(\"e\"),T(\"f\")},order={e-->f})),*(T(\"b\"),X(T(\"c\"),T(\"g\")))},order={X(tau,PO=(nodes={T(\"e\"),T(\"f\")},order={e-->f}))-->*(T(\"b\"),X(T(\"c\"),T(\"g\")))}),X(tau,T(\"d\"))},order={PO=(nodes={*(tau,T(\"a\")),X(tau,PO=(nodes={T(\"e\"),T(\"f\")},order={e-->f})),*(T(\"b\"),X(T(\"c\"),T(\"g\")))},order={X(tau,PO=(nodes={T(\"e\"),T(\"f\")},order={e-->f}))-->*(T(\"b\"),X(T(\"c\"),T(\"g\")))})-->X(tau,T(\"d\"))})"},
    {{"cf", "adg", "ebe", "cf", "adg", "cf", "be", "bbe", "be", "be", "be", "be", "adg", "adg", "cf", "be", "adg", "cf", "cf", "dcf", "bcf", "be", "be"},
     "PO=(nodes={*(tau,T(\"b\")),X(PO=(nodes={X(tau,PO=(nodes={X(tau,T(\"a\")),T(\"d\")},order={X(tau,T(\"a\"))-->d})),X(PO=(nodes={T(\"c\"),T(\"f\")},order={c-->f}),T(\"g\"))},order={X(tau,PO=(nodes={X(tau,T(\"a\")),T(\"d\")},order={X(tau,T(\"a\"))-->d}))-->X(PO=(nodes={T(\"c\"),T(\"f\")},order={c-->f}),T(\"g\"))}),*(T(\"e\"),tau))},order={})",
     "PO=(nodes={*(tau,T(\"b\")),X(PO=(nodes={X(tau,PO=(nodes={X(tau,T(\"a\")),T(\"d\")},order={X(tau,T(\"a\"))-->d})),X(PO=(nodes={T(\"c\"),T(\"f\")},order={c-->f}),T(\"g\"))},order={X(tau,PO=(nodes={X(tau,T(\"a\")),T(\"d\")},order={X(tau,T(\"a\"))-->d}))-->X(PO=(nodes={T(\"c\"),T(\"f\")},order={c-->f}),T(\"g\"))}),*(T(\"e\"),tau))},order={})"},
  };
  for (std::size_t i = 0; i < cases.size(); ++i) {
    minera::EventLog log;
    for (std::size_t t = 0; t < cases[i].traces.size(); ++t) {
      minera::Trace trace;
      trace.case_id = "c" + std::to_string(t);
      for (std::size_t e = 0; e < cases[i].traces[t].size(); ++e) {
        minera::Event event;
        event.case_id = trace.case_id;
        event.activity = std::string(1, cases[i].traces[t][e]);
        event.timestamp = "2020-01-01T00:00:" + std::to_string(10 + e);
        trace.events.push_back(std::move(event));
      }
      log.traces.push_back(std::move(trace));
    }
    minera::PowlDiscoveryOptions options;
    options.variant = minera::PowlDiscoveryVariant::kMaximal;
    const auto maximal = minera::discover_powl(log, options).serialize();
    check(maximal == cases[i].maximal, "pinned log " + std::to_string(i) + " maximal: " + maximal);
    options.variant = minera::PowlDiscoveryVariant::kTree;
    const auto tree = minera::discover_powl(log, options).serialize();
    check(tree == cases[i].tree, "pinned log " + std::to_string(i) + " tree: " + tree);
  }
}

void activity_ids_on_threads() {
  minera::EventLog log;
  std::vector<std::string> names;
  for (int i = 0; i < 40; ++i)
    names.push_back(i % 2 ? "s" + std::to_string(i) : "a rather long activity name number " + std::to_string(i));
  minera::Trace trace;
  trace.case_id = "c";
  for (const auto& name : names) {
    minera::Event event;
    event.case_id = "c";
    event.activity = name;
    event.timestamp = "2020-01-01T00:00:00";
    trace.events.push_back(std::move(event));
  }
  log.traces.push_back(std::move(trace));
  const auto graph = minera::discover_directly_follows_graph(log);
  std::vector<int> wrong(4, 0);
  std::vector<std::thread> threads;
  for (int t = 0; t < 4; ++t)
    threads.emplace_back([&, t] {
      for (int round = 0; round < 2000; ++round)
        for (std::size_t i = 0; i < names.size(); ++i) {
          const auto& name = names[(i * 7 + static_cast<std::size_t>(t + round)) % names.size()];
          const auto id = graph.activity_id(name);
          if (!id || graph.activities()[*id] != name) ++wrong[static_cast<std::size_t>(t)];
          if (graph.activity_id(name + " (not there)")) ++wrong[static_cast<std::size_t>(t)];
        }
    });
  for (auto& thread : threads) thread.join();
  for (int t = 0; t < 4; ++t) check(wrong[static_cast<std::size_t>(t)] == 0, "activity ids on thread " + std::to_string(t));
}

}  // namespace

int main() {
  relations_agree();
  pinned_models();
  activity_ids_on_threads();
  if (failures != 0) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MC checks passed\n";
  return 0;
}
