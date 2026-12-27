#undef NDEBUG
// Round OU: a sensor's or a machine's case has thousands of events. Its pairs
// of activities, one after the other, were counted one by one: 14 s for 120
// cases of 7,600 events. Long cases of few activities are now gone through
// once from their end; what comes out is the same as counting each pair.

#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"
#include "minera/eventually_follows.hpp"

#include <chrono>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <random>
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

std::string clock_of(int minute) {
  char text[40];
  std::snprintf(text, sizeof text, "2024-%02d-%02dT%02d:%02d:00", 1 + minute / 1440 / 28, 1 + minute / 1440 % 28,
                minute / 60 % 24, minute % 60);
  return text;
}

using Counted = std::map<std::pair<std::string, std::string>, std::uint64_t>;

Counted named(const std::vector<minera::EventuallyFollowsEdge>& edges, const minera::DirectlyFollowsGraph& graph) {
  Counted counted;
  for (const auto& edge : edges)
    counted[{graph.activities()[edge.source], graph.activities()[edge.target]}] = edge.count;
  return counted;
}

struct Step {
  std::string activity;
  int start, end;
};

// Cases of `length` events and about `kinds` activities each, out of an
// alphabet of `alphabet`; `step`: how far apart the starts are at most (0: all
// at one moment). An end can lie before its start.
void compare(std::size_t length, std::size_t kinds, std::size_t alphabet, int step, unsigned seed) {
  const std::string what = std::to_string(length) + " events, " + std::to_string(kinds) + " of " +
                           std::to_string(alphabet) + " activities, " + std::to_string(step) + " min apart";
  std::mt19937 random(seed);
  minera::EventLog log;
  Counted after, apart;
  // One case has every activity, so that the graph has them all.
  std::vector<std::vector<Step>> cases(1);
  for (std::size_t activity = 0; activity < alphabet; ++activity)
    cases[0].push_back({"step " + std::to_string(activity), 0, 1});
  for (int id = 0; id < 3; ++id) {
    auto& steps = cases.emplace_back();
    int minute = 0;
    for (std::size_t at = 0; at < length; ++at) {
      const std::size_t activity = (static_cast<std::size_t>(id) * 5 + random() % kinds) % alphabet;
      const int end = minute + static_cast<int>(random() % 30) - 3;
      steps.push_back({"step " + std::to_string(activity), minute, end < 0 ? 0 : end});
      if (step > 0) minute += static_cast<int>(random() % static_cast<unsigned>(step));
    }
  }
  for (std::size_t id = 0; id < cases.size(); ++id) {
    minera::Trace trace{"c" + std::to_string(id), {}};
    const auto& steps = cases[id];
    for (std::size_t i = 0; i < steps.size(); ++i) {
      minera::Event event;
      event.activity = steps[i].activity;
      event.timestamp = clock_of(steps[i].start);
      event.attributes.push_back({"finished", clock_of(steps[i].end)});
      trace.events.push_back(std::move(event));
      for (std::size_t j = i + 1; j < steps.size(); ++j) {
        if (id == 0 && alphabet > 1'000) break;
        ++after[{steps[i].activity, steps[j].activity}];
        if (steps[j].start >= steps[i].end) ++apart[{steps[i].activity, steps[j].activity}];
      }
    }
    if (id == 0 && alphabet > 1'000) {
      // The activities alone, each in a case of its own.
      for (std::size_t i = 0; i < trace.events.size(); ++i)
        log.traces.push_back({"a" + std::to_string(i), {trace.events[i]}});
      continue;
    }
    log.traces.push_back(std::move(trace));
  }
  const auto graph = minera::discover_directly_follows_graph(log);
  check(named(minera::discover_eventually_follows(log, graph), graph) == after, what + ": which comes after which");
  minera::EventuallyFollowsOptions options;
  options.timestamp_attribute = "finished";
  check(named(minera::discover_eventually_follows(log, graph, options), graph) == apart,
        what + ": which begins after which has ended");
}

// Sixty million pairs a case.
void long_cases() {
  minera::EventLog log;
  for (int id = 0; id < 20; ++id) {
    minera::Trace trace{"m" + std::to_string(id), {}};
    for (int at = 0; at < 11'000; ++at) {
      minera::Event event;
      event.activity = at % 3 == 0 ? "on" : at % 3 == 1 ? "warm" : "off";
      event.timestamp = clock_of(at);
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto begin = std::chrono::steady_clock::now();
  const auto edges = minera::discover_eventually_follows(log, graph);
  const auto took = std::chrono::duration<double>(std::chrono::steady_clock::now() - begin).count();
  std::uint64_t all = 0;
  for (const auto& edge : edges) all += edge.count;
  check(edges.size() == 9, "long cases: each pair of the three");
  check(all == 20ULL * 11'000 * 10'999 / 2, "long cases: every pair counted");
  std::cout << "20 cases of 11,000 events: " << took << " s\n";
}

}  // namespace

int main() {
  unsigned seed = 1;
  for (const std::size_t length : {2, 63, 64, 65, 200, 700})
    for (const std::size_t kinds : {1, 3, 16, 17, 60})
      for (const int step : {0, 2, 25}) compare(length, kinds, 70, step, ++seed);
  // Where only the pairs that occur are kept.
  compare(300, 40, 5'000, 9, 5);
  long_cases();
  if (failures == 0) std::cout << "review ou: ok\n";
  return failures == 0 ? 0 : 1;
}
