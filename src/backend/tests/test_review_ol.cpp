// Round OL: simulated object-centric logs like the log their model comes from.
#include <algorithm>
#include <cstdio>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "../ocel_ids.hpp"
#include "minera/ocel_playout.hpp"
#include "minera/ocel_transform.hpp"
#include "minera/timestamp.hpp"

namespace {

using minera::Ocel;

int failures = 0;
void check(bool good, const std::string& what) {
  if (good) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

constexpr double kStart = 1704103200;  // 2024-01-01T10:00:00Z
constexpr int kOrders = 200, kItems = 3;

// An order every two hours with three items: placed together, each item
// picked by itself after one to three hours, all sent a day after the last.
// An employee is in every event, and does the steps of all orders in turn.
Ocel order_log() {
  Ocel log;
  log.objects.push_back({"e", "employee", {}});
  const auto event = [&](const std::string& activity, double time, const std::vector<std::string>& objects) {
    const auto id = "ev" + std::to_string(log.events.size());
    log.events.push_back({id, activity, minera::format_timestamp(time), {}});
    for (const auto& object : objects) log.relations.push_back({id, object, ""});
  };
  for (int o = 0; o < kOrders; ++o) {
    const auto order = "o" + std::to_string(o);
    log.objects.push_back({order, "orders", {}});
    std::vector<std::string> all = {order, "e"};
    for (int i = 0; i < kItems; ++i) {
      all.push_back(order + "i" + std::to_string(i));
      log.objects.push_back({all.back(), "items", {}});
    }
    const double placed = kStart + o * 7200.0;
    event("place", placed, all);
    for (int i = 0; i < kItems; ++i) event("pick", placed + 3600.0 * (i + 1), {all[2 + static_cast<std::size_t>(i)], "e"});
    event("send", placed + 3600.0 * kItems + 86400.0, all);
  }
  std::stable_sort(log.events.begin(), log.events.end(), [](const auto& a, const auto& b) { return a.timestamp < b.timestamp; });
  return log;
}

std::string text(const Ocel& log) { return minera::serialize_ocel_json(log); }

struct Step {
  std::string activity;
  double time;
};

void like_the_log() {
  const auto log = order_log();
  const auto shape = minera::ocel_run_shape(log);
  const auto counted = [&](const char* activity, const char* type) {
    const auto found = shape.objects_per_event.find({activity, type});
    return found == shape.objects_per_event.end() ? std::map<std::size_t, std::size_t>{} : found->second;
  };
  check(counted("place", "items") == std::map<std::size_t, std::size_t>{{3, kOrders}}, "three items to a placed order");
  check(counted("pick", "items") == std::map<std::size_t, std::size_t>{{1, 3 * kOrders}}, "items are picked one by one");
  check(counted("pick", "orders").empty() && counted("send", "orders").size() == 1, "no order is picked");
  check(shape.repeating == std::set<std::string>{"employee"}, "the employee repeats the steps");

  const auto graph = minera::discover_ocpn(log, {});
  minera::OcpnPlayoutOptions options;
  auto drawn = minera::ocpn_sampled_playout_result(graph, options, 25, &shape);
  check(drawn.sampled_runs == 25 && drawn.run_starts.size() == 25 && drawn.run_starts.front() == 0, "where each run begins");
  check(drawn.log.events.size() == 25 * 5, "five events a run, " + std::to_string(drawn.log.events.size()));
  std::map<std::string, std::string> types;
  std::map<std::string, std::size_t> of_type;
  for (const auto& object : drawn.log.objects) {
    types[object.id] = object.type;
    ++of_type[object.type];
  }
  check(types.size() == drawn.log.objects.size() && of_type["orders"] == 25 && of_type["items"] == 75, "three items to an order");

  check(minera::pace_ocel_playout(drawn, log, 1) && drawn.times_from_log && drawn.run_starts.empty(), "the log's pace");
  std::map<std::string, const minera::OcelEvent*> events;
  for (const auto& event : drawn.log.events) events[event.id] = &event;
  std::map<std::string, std::vector<Step>> steps;
  std::map<std::string, std::set<std::string>> together;
  for (const auto& relation : drawn.log.relations) {
    const auto& event = *events.at(relation.event_id);
    steps[relation.object_id].push_back({event.activity, *minera::parse_timestamp(event.timestamp)});
    if (types[relation.object_id] == "items") together[relation.event_id].insert(relation.object_id);
  }
  std::vector<double> placed;
  bool forward = true, picked = true, sent = true;
  for (auto& [id, own] : steps) {
    // As the simulated log has them, step after step.
    for (std::size_t i = 1; i < own.size(); ++i) forward = forward && own[i - 1].time <= own[i].time;
    if (types[id] == "orders") {
      placed.push_back(own.front().time);
      sent = sent && own.size() == 2 && own.back().activity == "send";
    }
    if (types[id] == "items") {
      const double wait = own[1].time - own[0].time;
      picked = picked && own.size() == 3 && (wait == 3600 || wait == 7200 || wait == 10800);
      sent = sent && own[2].time - own[1].time >= 86400;
    }
  }
  check(forward, "no object goes back in time");
  check(picked, "items wait for their picking as long as in the log");
  check(sent, "an order is sent a day after its last item is picked");
  std::sort(placed.begin(), placed.end());
  bool apart = placed.front() == kStart;
  for (std::size_t i = 1; i < placed.size(); ++i) apart = apart && placed[i] - placed[i - 1] == 7200;
  check(apart, "orders come as far apart as in the log");
  bool sorted = std::is_sorted(drawn.log.events.begin(), drawn.log.events.end(),
                               [](const auto& a, const auto& b) { return a.timestamp < b.timestamp; });
  check(sorted, "events in the order of their times");
  bool alone = true;
  for (const auto& [id, items] : together) alone = alone && items.size() == (events.at(id)->activity == "pick" ? 1u : 3u);
  check(alone, "as many items to an event as in the log");

  auto again = minera::ocpn_sampled_playout_result(graph, options, 25, &shape);
  minera::pace_ocel_playout(again, log, 1);
  check(text(again.log) == text(drawn.log), "the same seed gives the same log");
  const auto more = minera::ocpn_sampled_playout_result(graph, options, 10'000, &shape, 1'000);
  check(more.sampled_runs == 200 && more.log.events.size() == 1'000, "no more runs than events are wanted");
}

void without_a_pace() {
  auto log = order_log();
  const auto graph = minera::discover_ocpn(log, {});
  const auto drawn = minera::ocpn_sampled_playout_result(graph, {}, 5);
  const auto stays = [&](const Ocel& from, const char* what) {
    auto copy = drawn;
    check(!minera::pace_ocel_playout(copy, from, 1) && !copy.times_from_log && text(copy.log) == text(drawn.log), what);
  };
  auto other = log;
  for (auto& event : other.events) event.activity += " again";
  stays(other, "a log without any of the steps");
  for (auto& event : log.events) event.timestamp = "soon";
  stays(log, "a log without times");
  stays({}, "a log without events");
  minera::OcpnPlayoutResult none;
  check(!minera::pace_ocel_playout(none, order_log(), 1), "nothing simulated");
}

// The net of a log is found from its ways through the steps where the events
// stand in the order of their times, else from every relation.
void one_net() {
  auto log = order_log();
  for (std::size_t i = 0; i < log.events.size(); i += 7) log.events[i].activity = "check";  // more than one way
  for (std::size_t i = 0; i < log.events.size(); ++i)
    log.events[i].timestamp = minera::format_timestamp(kStart + 60.0 * static_cast<double>(i));  // no two at once
  auto turned = log;
  std::reverse(turned.events.begin(), turned.events.end());
  for (const double noise : {0.0, 0.2}) {
    minera::OcpnDiscoveryOptions options;
    options.annotated = false;  // those list flows in the order of the rows
    options.noise_threshold = noise;
    const auto nets = [&](const Ocel& from) { return minera::serialize_ocpn_json(minera::discover_ocpn(from, options)); };
    const auto fresh = nets(log);
    check(fresh.size() > 1000 && fresh == nets(turned), "the same net whatever the order of the events, noise " + std::to_string(noise));
    minera::ocel_ids::keep_index_of(log);
    check(nets(log) == fresh && nets(log) == fresh, "the same net from kept numbers");
    check(minera::ocel_ids::relations_of(log) == minera::ocel_ids::relations_of(log), "numbers are kept");
    check(nets(turned) == nets(log), "another log beside the kept one");
    minera::ocel_ids::forget_index_of(&turned);
    check(minera::ocel_ids::relations_of(log) == minera::ocel_ids::relations_of(log), "only the kept log is forgotten");
    minera::ocel_ids::forget_index_of(&log);
    check(minera::ocel_ids::relations_of(log) != minera::ocel_ids::relations_of(log), "numbers are forgotten");
  }
}

}  // namespace

int main() {
  like_the_log();
  one_net();
  without_a_pace();
  if (failures) return 1;
  std::cout << "review OL tests passed\n";
  return 0;
}
