#undef NDEBUG
// Round OP: a website's clicks with the address of each page as the step are
// tens of thousands of different activities. Counting which follows which kept
// a counter for every pair of them: 45 GB for 77,000. Above 4,096 activities
// only the pairs that occur are counted; what comes out is the same.

#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"
#include "minera/eventually_follows.hpp"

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

struct Step {
  std::string activity;
  int start, end;
};

std::string clock_of(int minute) {
  char text[40];
  std::snprintf(text, sizeof text, "2024-01-%02dT%02d:%02d:00", 1 + minute / 1440, minute / 60 % 24, minute % 60);
  return text;
}

using Counted = std::map<std::pair<std::string, std::string>, std::uint64_t>;

// The edges by their names; also that they come grouped by source, in the
// order of the activities.
Counted named(const std::vector<minera::EventuallyFollowsEdge>& edges, const minera::DirectlyFollowsGraph& graph,
              const std::string& what) {
  Counted counted;
  for (std::size_t at = 0; at < edges.size(); ++at) {
    const auto& edge = edges[at];
    if (at > 0 && std::pair(edges[at - 1].source, edges[at - 1].target) >= std::pair(edge.source, edge.target)) {
      check(false, what + ": in order, each pair once");
      break;
    }
    counted[{graph.activities()[edge.source], graph.activities()[edge.target]}] = edge.count;
  }
  return counted;
}

void compare(std::size_t alphabet) {
  const std::string what = std::to_string(alphabet) + " activities";
  std::mt19937 random(7);
  std::vector<std::vector<Step>> cases;
  // Every activity occurs; a few far more often than the others.
  for (std::size_t number = 0; number < alphabet; number += 6) {
    std::vector<Step> steps;
    int minute = 0;
    for (std::size_t at = 0; at < 9; ++at) {
      const std::size_t page = at < 6 ? (number + at) % alphabet : random() % 5;
      const int start = minute;
      const int end = start + static_cast<int>(random() % 30);
      steps.push_back({"/page/" + std::to_string(page), start, end});
      minute += 1 + static_cast<int>(random() % 20);
    }
    cases.push_back(std::move(steps));
  }
  minera::EventLog log;
  Counted after, apart;
  for (std::size_t id = 0; id < cases.size(); ++id) {
    const auto& steps = cases[id];
    minera::Trace trace{"c" + std::to_string(id), {}};
    for (std::size_t i = 0; i < steps.size(); ++i) {
      minera::Event event;
      event.activity = steps[i].activity;
      event.timestamp = clock_of(steps[i].start);
      event.attributes.push_back({"finished", clock_of(steps[i].end)});
      trace.events.push_back(std::move(event));
      for (std::size_t j = i + 1; j < steps.size(); ++j) {
        ++after[{steps[i].activity, steps[j].activity}];
        if (steps[j].start >= steps[i].end) ++apart[{steps[i].activity, steps[j].activity}];
      }
    }
    log.traces.push_back(std::move(trace));
  }
  const auto graph = minera::discover_directly_follows_graph(log);
  check(graph.activities().size() == alphabet, what + ": all of them are there");
  check(named(minera::discover_eventually_follows(log, graph), graph, what) == after, what + ": which comes after which");
  // The event's time is the start here, the other column the end.
  minera::EventuallyFollowsOptions options;
  options.timestamp_attribute = "finished";
  check(named(minera::discover_eventually_follows(log, graph, options), graph, what) == apart,
        what + ": which begins after which has ended");
}

}  // namespace

int main() {
  compare(4'096);
  compare(4'097);
  // The table of pairs grows several times.
  compare(20'000);
  if (failures == 0) std::cout << "review op: ok\n";
  return failures == 0 ? 0 : 1;
}
