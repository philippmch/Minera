// Round LG: AlignmentOptions::progress reports, as the variants are settled,
// the cases whose variant was aligned or set aside out of the log's cases,
// on the sequential and the parallel path; the counts never go down and
// end at the log's case count. Without the callback nothing changes.

#include "minera/conformance.hpp"

#include <cmath>
#include <iostream>
#include <mutex>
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

// source -> A -> (B | C) -> D -> sink
PetriNet choice_net() {
  PetriNet net;
  net.set_activities({"A", "B", "C", "D"});
  const auto source = net.add_place();
  const auto p1 = net.add_place();
  const auto p2 = net.add_place();
  const auto sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.add_transition(0, {source}, {p1});
  net.add_transition(1, {p1}, {p2});
  net.add_transition(2, {p1}, {p2});
  net.add_transition(3, {p2}, {sink});
  return net;
}

EventLog log_of(std::size_t variants) {
  EventLog log;
  for (std::size_t v = 0; v < variants; ++v) {
    // Each variant a distinct path: A, then v extra steps of B or C, then D;
    // variant v occurs v % 3 + 1 times.
    for (std::size_t k = 0; k < v % 3 + 1; ++k) {
      Trace trace;
      trace.case_id = "c" + std::to_string(log.traces.size());
      const auto add = [&](const char* name) { Event e; e.activity = name; trace.events.push_back(std::move(e)); };
      add("A");
      for (std::size_t i = 0; i <= v / 2; ++i) add(((v >> (i % 5)) & 1) ? "B" : "C");
      if (v % 2) add("D");
      log.traces.push_back(std::move(trace));
    }
  }
  return log;
}

void progress(std::size_t variants) {
  const auto net = choice_net();
  const auto log = log_of(variants);
  const std::string tag = variants >= 32 ? "parallel: " : "sequential: ";
  AlignmentOptions options;
  const auto plain = check_alignment(log, net, options);
  std::mutex mutex;
  std::vector<std::pair<std::size_t, std::size_t>> reports;
  options.progress = [&](std::size_t settled, std::size_t total) {
    const std::lock_guard<std::mutex> lock(mutex);
    reports.emplace_back(settled, total);
  };
  const auto reported = check_alignment(log, net, options);
  check(plain.computed && reported.computed, tag + "both align");
  check(std::abs(plain.fitness - reported.fitness) < 1e-12 && plain.variants.size() == reported.variants.size(),
        tag + "the callback changes nothing");
  check(!reports.empty() && reports.front().first == 0, tag + "starts at zero");
  bool monotone = true, totals = true;
  for (std::size_t i = 0; i < reports.size(); ++i) {
    if (reports[i].second != log.traces.size()) totals = false;
    if (i && reports[i].first < reports[i - 1].first) monotone = false;
  }
  check(totals, tag + "every report names the log's case count");
  check(monotone, tag + "the counts never go down");
  check(!reports.empty() && reports.back().first == log.traces.size(), tag + "ends with every case settled");
  check(reports.size() == plain.variants.size() + 1, tag + "one report per variant after the first");
}

}  // namespace

int main() {
  progress(10);
  progress(80);
  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LG checks passed\n";
  return 0;
}
