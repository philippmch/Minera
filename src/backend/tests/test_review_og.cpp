// Round OG: logs of hundreds of different steps, as many tests in any order or
// a column of ticket subjects taken for the step.
//
// - The Alpha net has a place for every maximal pair of step sets, 358,000 of
//   them for 300 steps in any order. Past 20,000 it has fewer: each step still
//   leads over a place to every one it causes, and each place is maximal.
// - A log of 600 steps that are nearly all different is taken apart one step at
//   a time, more than 512 levels deep: the POWL miner threw and the Inductive
//   Miner ran off the stack of a thread on macOS. Both find a model that has
//   every step.
// - The log skeleton's check looks at the rules of the trace's own steps alone;
//   its answers are those of looking at every rule.

#include "minera/alpha_miner.hpp"
#include "minera/event_log.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/log_skeleton.hpp"
#include "minera/petri_net.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/powl_discovery.hpp"

#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <thread>
#include <tuple>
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

minera::EventLog log_of(const std::vector<std::vector<std::string>>& traces) {
  minera::EventLog log;
  std::size_t number = 0;
  for (const auto& activities : traces) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(++number);
    std::size_t minute = 0;
    for (const auto& activity : activities) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = activity;
      const auto two = [](std::size_t value) { return (value < 10 ? "0" : "") + std::to_string(value); };
      event.timestamp = "2024-01-01T" + two(minute / 60) + ":" + two(minute % 60) + ":00Z";
      ++minute;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// Every step that causes another is before a place the other is after, and no
// place could take a step more. Returns how many places there are.
std::size_t check_places(const std::vector<std::vector<std::string>>& traces, const std::string& where) {
  const auto net = minera::discover_alpha_classic(log_of(traces));
  std::vector<std::string> names = net.activities();
  std::map<std::string, std::size_t> id;
  for (std::size_t a = 0; a < names.size(); ++a) id[names[a]] = a;
  const std::size_t n = names.size();
  std::vector<std::vector<char>> follows(n, std::vector<char>(n, 0));
  for (const auto& trace : traces)
    for (std::size_t i = 1; i < trace.size(); ++i) follows[id.at(trace[i - 1])][id.at(trace[i])] = 1;
  const auto causes = [&](std::size_t a, std::size_t b) { return follows[a][b] && !follows[b][a]; };
  const auto apart = [&](std::size_t a, std::size_t b) { return !follows[a][b] && !follows[b][a]; };

  std::vector<std::vector<std::size_t>> before(net.place_count()), after(net.place_count());
  for (const auto& transition : net.transitions()) {
    if (!transition.activity) continue;
    for (const auto place : transition.outputs) before[place].push_back(*transition.activity);
    for (const auto place : transition.inputs) after[place].push_back(*transition.activity);
  }
  std::vector<std::vector<char>> covered(n, std::vector<char>(n, 0));
  std::size_t places = 0;
  bool sound = true, maximal = true;
  for (std::size_t p = 0; p < net.place_count(); ++p) {
    const auto &from = before[p], &to = after[p];
    if (from.empty() || to.empty()) continue;  // the start and the end
    ++places;
    for (const auto a : from)
      for (const auto b : to) {
        sound = sound && causes(a, b);
        covered[a][b] = 1;
      }
    const auto fits = [&](std::size_t x, const std::vector<std::size_t>& own, const std::vector<std::size_t>& other, bool cause) {
      return std::find(own.begin(), own.end(), x) == own.end() && apart(x, x) &&
             std::all_of(own.begin(), own.end(), [&](std::size_t y) { return apart(x, y); }) &&
             std::all_of(other.begin(), other.end(), [&](std::size_t y) { return cause ? causes(x, y) : causes(y, x); });
    };
    // Looking at every step for every place takes long on the large net.
    if (n > 100 && p % 37 != 0) continue;
    for (std::size_t x = 0; x < n; ++x) maximal = maximal && !fits(x, from, to, true) && !fits(x, to, from, false);
  }
  check(sound, where + ": a place joins steps that do not cause each other");
  check(maximal, where + ": a place could take another step");
  std::size_t open = 0;
  for (std::size_t a = 0; a < n; ++a)
    for (std::size_t b = 0; b < n; ++b)
      if (causes(a, b) && apart(a, a) && apart(b, b) && !covered[a][b]) ++open;
  check(open == 0, where + ": " + std::to_string(open) + " causes have no place");
  return places;
}

void alpha_places() {
  Lcg random{11};
  for (int seed = 0; seed < 150; ++seed) {
    std::vector<std::vector<std::string>> traces(3 + random.next(10));
    for (auto& trace : traces)
      for (std::uint32_t i = 0, length = 1 + random.next(9); i < length; ++i) trace.push_back(std::string(1, static_cast<char>('a' + random.next(9))));
    check_places(traces, "small log " + std::to_string(seed));
  }
  std::vector<std::vector<std::string>> traces(12'000);
  for (auto& trace : traces) {
    trace.push_back("Open");
    for (std::uint32_t i = 0, length = 3 + random.next(13); i < length; ++i)
      // The lower numbers more often.
      trace.push_back("step " + std::to_string(std::min({random.next(300), random.next(300)})));
    trace.push_back("Close");
  }
  const auto places = check_places(traces, "300 steps in any order");
  check(places <= 20'000 && places > 300, "300 steps in any order: " + std::to_string(places) + " places");
}

void steps_of(const minera::ProcessTreeNode& node, std::set<std::size_t>& found) {
  if (node.op == minera::ProcessTreeOperator::kActivity) found.insert(node.activity);
  for (const auto& child : node.children) steps_of(child, found);
}

void nearly_unique_steps() {
  Lcg random{3};
  constexpr std::uint32_t kSteps = 600;
  std::vector<std::vector<std::string>> traces;
  for (std::uint32_t event = 0; event < 1500;) {
    traces.emplace_back();
    for (std::uint32_t i = 0, length = 3 + random.next(5); i < length; ++i, ++event)
      traces.back().push_back("subject " + std::to_string(event < kSteps ? event : random.next(kSteps)));
  }
  const auto log = log_of(traces);
  // On a thread, whose stack is small on some systems, as in the server.
  std::string powl_error, tree_error;
  std::set<std::string> powl_steps;
  std::set<std::size_t> tree_steps;
  std::thread([&] {
    try {
      const auto tree = minera::discover_process_tree(log, minera::InductiveMinerOptions{});
      steps_of(tree.root(), tree_steps);
    } catch (const std::exception& error) {
      tree_error = error.what();
    }
    try {
      const auto powl = minera::discover_powl(log, minera::PowlDiscoveryOptions{});
      const auto net = minera::to_petri_net(powl);
      powl_steps.insert(net.activities().begin(), net.activities().end());
    } catch (const std::exception& error) {
      powl_error = error.what();
    }
  }).join();
  check(tree_error.empty() && tree_steps.size() == kSteps, "Inductive: " + std::to_string(tree_steps.size()) + " steps " + tree_error);
  check(powl_error.empty() && powl_steps.size() == kSteps, "POWL: " + std::to_string(powl_steps.size()) + " steps " + powl_error);
}

// The skeleton's deviations by looking at every rule of the model.
void log_skeleton() {
  Lcg random{29};
  for (int seed = 0; seed < 250; ++seed) {
    const auto some = [&](std::uint32_t cases) {
      std::vector<std::vector<std::string>> traces(1 + random.next(cases));
      for (auto& trace : traces)
        for (std::uint32_t i = 0, length = random.next(8); i < length; ++i) trace.push_back(std::string(1, static_cast<char>('a' + random.next(8))));
      return traces;
    };
    const auto model = minera::discover_log_skeleton(log_of(some(6)));
    const auto traces = some(6);
    const auto results = minera::check_log_skeleton_conformance(log_of(traces), model);
    check(results.size() == traces.size(), "a result for each case");
    for (std::size_t t = 0; t < std::min(results.size(), traces.size()); ++t) {
      const auto& trace = traces[t];
      std::map<std::string, std::size_t> count, first, last;
      std::set<std::pair<std::string, std::string>> follows;
      for (std::size_t i = 0; i < trace.size(); ++i) {
        if (count[trace[i]]++ == 0) first[trace[i]] = i;
        last[trace[i]] = i;
        if (i > 0) follows.emplace(trace[i - 1], trace[i]);
      }
      std::set<std::tuple<std::string, std::string, std::string>> expected, found;
      std::size_t rules = 0;
      const auto each = [&](const char* name, const std::vector<minera::LogSkeletonPair>& pairs, const auto& holds) {
        for (const auto& [a, b] : pairs) {
          if (!count.contains(a)) continue;
          ++rules;
          if (!holds(a, b)) expected.emplace(name, a, b);
        }
      };
      const auto in = [&](const std::string& a) { return count.contains(a); };
      each("equivalence", model.equivalence, [&](const auto& a, const auto& b) { return a != b && in(b) && count[a] == count[b]; });
      each("always_after", model.always_after, [&](const auto& a, const auto& b) { return in(b) && first[a] < last[b]; });
      each("always_before", model.always_before, [&](const auto& a, const auto& b) { return in(b) && last[a] > first[b]; });
      each("never_together", model.never_together, [&](const auto& a, const auto& b) { return a == b || !in(b); });
      each("directly_follows", model.directly_follows, [&](const auto& a, const auto& b) { return follows.contains({a, b}); });
      std::size_t frequencies = 0;
      for (const auto& deviation : results[t].deviations)
        if (deviation.constraint == "activ_freq") ++frequencies;
        else found.emplace(deviation.constraint, deviation.relation.source, deviation.relation.target);
      for (const auto& [activity, allowed] : model.activ_freq)
        if (!in(activity) && !allowed.empty() && allowed.front() > 0) ++rules;
      rules += count.size();
      check(found == expected && results[t].no_dev_total == expected.size() + frequencies,
            "log " + std::to_string(seed) + ", case " + std::to_string(t) + ": other deviations");
      check(results[t].no_constr_total == rules, "log " + std::to_string(seed) + ", case " + std::to_string(t) + ": " +
            std::to_string(results[t].no_constr_total) + " rules instead of " + std::to_string(rules));
    }
  }
}

}  // namespace

int main() {
  alpha_places();
  nearly_unique_steps();
  log_skeleton();
  if (failures == 0) std::cout << "review og: ok\n";
  return failures == 0 ? 0 : 1;
}
