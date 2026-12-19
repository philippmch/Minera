// Round LM-C2: batches in time order.
//
// pm4py's batch detection (and the default here, which follows it) merges
// a step's events in heap order, so on pm4py's receipt log one "batch" of
// T05 by admin1 holds 332 events over 14 months. The app's Timeline asks for
// batch_time_order=true: a batch then joins events that overlap or start at
// most the merge distance after the batch so far ends. The default stays.

#include "minera/batches.hpp"
#include "minera/request_params.hpp"

#include <algorithm>
#include <cstdio>
#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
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

// One case per event, all of one step and person, at the given seconds.
EventLog log_at(const std::vector<int>& seconds) {
  EventLog log;
  for (std::size_t i = 0; i < seconds.size(); ++i) {
    Trace trace;
    trace.case_id = "c" + std::to_string(i);
    Event event;
    event.case_id = trace.case_id;
    event.activity = "Send";
    event.resource = "Ann";
    // 2024-01-01 plus the given seconds.
    const int s = seconds[i];
    char text[32];
    std::snprintf(text, sizeof text, "2024-01-%02dT%02d:%02d:%02d+00:00", 1 + s / 86400, (s / 3600) % 24, (s / 60) % 60, s % 60);
    event.timestamp = text;
    trace.events.push_back(event);
    log.traces.push_back(trace);
  }
  return log;
}

std::vector<std::size_t> batch_sizes(const BatchDiscovery& found) {
  std::vector<std::size_t> sizes;
  for (const auto& group : found.groups)
    for (const auto& batch : group.batches) sizes.push_back(batch.events.size());
  return sizes;
}

}  // namespace

int main() {
  // Events at 0, 10 min, 20 min (a batch), then 2 h and 2 h 5 min (another),
  // then a lone one at 5 h: in input order out of time order.
  const auto log = log_at({7200, 0, 18000, 600, 7500, 1200});
  BatchDiscoveryOptions ordered;
  ordered.time_ordered = true;
  const auto found = discover_batches(log, ordered);
  check(found.groups.size() == 1, "one step-and-person pair");
  const auto sizes = batch_sizes(found);
  check(sizes == std::vector<std::size_t>({3, 2}), "time order: batches of 3 and 2 events");
  if (!found.groups.empty() && found.groups[0].batches.size() == 2) {
    const auto& first = found.groups[0].batches[0];
    check(first.complete - first.start == 1200, "the first batch spans 20 minutes");
    check(found.groups[0].event_count == 5, "five events are batched");
  }
  // A larger merge distance joins the groups; a lone event stays out.
  ordered.merge_distance_seconds = 3 * 3600;
  check(batch_sizes(discover_batches(log, ordered)) == std::vector<std::size_t>({6}), "3 h distance: one batch of all six");
  ordered.merge_distance_seconds = 0;
  check(batch_sizes(discover_batches(log, ordered)).empty(), "no distance: no batch of instants apart");

  // Within one merge distance of the batch's end, not of its first event:
  // a chain of events 10 minutes apart is one batch.
  BatchDiscoveryOptions chain;
  chain.time_ordered = true;
  check(batch_sizes(discover_batches(log_at({0, 600, 1200, 1800, 2400}), chain)) == std::vector<std::size_t>({5}), "a chain 10 min apart");

  // Every batch of the time-ordered merge spans at most what its events
  // allow: no gap between consecutive events exceeds the distance.
  {
    std::vector<int> seconds;
    for (int i = 0; i < 200; ++i) seconds.push_back((i * 7919) % 100000);
    BatchDiscoveryOptions options;
    options.time_ordered = true;
    for (const auto& group : discover_batches(log_at(seconds), options).groups)
      for (const auto& batch : group.batches) {
        std::vector<double> starts;
        for (const auto& event : batch.events) starts.push_back(event.start);
        std::sort(starts.begin(), starts.end());
        for (std::size_t i = 1; i < starts.size(); ++i)
          check(starts[i] - starts[i - 1] <= 900, "no gap over 15 minutes inside a batch");
      }
  }

  // The request field: batch_time_order=true with batches; refused alone.
  {
    std::map<std::string, std::string> form{{"batches", "true"}, {"batch_time_order", "true"}};
    const auto lookup = [&](std::string_view name) {
      const auto it = form.find(std::string(name));
      return it == form.end() ? std::string{} : it->second;
    };
    check(parse_mine_params(lookup).batch_options.time_ordered, "batch_time_order=true is read");
    form.erase("batches");
    bool refused = false;
    try { (void)parse_mine_params(lookup); } catch (const std::invalid_argument& error) {
      refused = std::string(error.what()).find("batch_time_order: requires batches=true") != std::string::npos;
    }
    check(refused, "batch_time_order without batches is refused");
    form = {{"batches", "true"}};
    check(!parse_mine_params(lookup).batch_options.time_ordered, "pm4py's merge stays the default");
  }

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LM-C2 tests passed\n";
  return 0;
}
