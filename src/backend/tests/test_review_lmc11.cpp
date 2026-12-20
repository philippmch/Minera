// Round LM-C11: the wait on one path in working time.
//
// The Process map's path details offer the cases whose wait from one step
// directly to the next is slow (or quick); with "Count working hours only" on
// the wait counts only the working hours, so the adjacent path filter takes
// the same weekly slots as the case duration bounds (path_business_hour_slots),
// each timestamp read on the offset it is written in.

#include "minera/path_filter.hpp"
#include "minera/request_params.hpp"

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

std::vector<std::pair<double, double>> office() {
  std::vector<std::pair<double, double>> slots;
  for (int day = 0; day < 5; ++day)
    slots.emplace_back(day * 86400.0 + 9 * 3600.0, day * 86400.0 + 17 * 3600.0);
  return slots;
}

// Each case: Approve at the first time, Pay at the second.
EventLog log_of(const std::vector<std::pair<std::string, std::pair<std::string, std::string>>>& cases) {
  EventLog log;
  for (const auto& [id, times] : cases) {
    Trace trace;
    trace.case_id = id;
    for (const auto& [activity, time] : {std::pair{std::string("Approve"), times.first}, std::pair{std::string("Pay"), times.second}}) {
      Event event;
      event.case_id = id;
      event.activity = activity;
      event.timestamp = time;
      trace.events.push_back(event);
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

FieldLookup fields(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::string {
    const auto it = values.find(std::string(name));
    return it == values.end() ? std::string{} : it->second;
  };
}

std::vector<std::string> ids(const EventLog& log) {
  std::vector<std::string> out;
  for (const auto& trace : log.traces) out.push_back(trace.case_id);
  return out;
}

}  // namespace

int main() {
  const auto log = log_of({
      {"weekend", {"2024-01-05T16:00:00+01:00", "2024-01-08T10:00:00+01:00"}},  // 66 h, 2 wh
      {"slow", {"2024-01-08T09:00:00+01:00", "2024-01-10T17:00:00+01:00"}},     // 56 h, 24 wh
      {"summer", {"2024-07-05T16:00:00+02:00", "2024-07-08T10:00:00+02:00"}},   // 66 h, 2 wh
      {"quick", {"2024-01-09T09:00:00+01:00", "2024-01-09T10:00:00+01:00"}},    // 1 h, 1 wh
  });
  AdjacentPathFilterOptions calendar;
  calendar.predecessor = "Approve";
  calendar.successor = "Pay";
  calendar.min_elapsed_seconds = 24 * 3600.0;
  check(ids(filter_adjacent_path(log, calendar)) == std::vector<std::string>{"weekend", "slow", "summer"},
        "calendar: three waits last a day");

  auto working = calendar;
  working.working_slots = office();
  working.min_elapsed_seconds = 8 * 3600.0;  // a working day or longer
  check(ids(filter_adjacent_path(log, working)) == std::vector<std::string>{"slow"},
        "working: only the slow wait takes a working day");
  working.min_elapsed_seconds.reset();
  working.max_elapsed_seconds = 2 * 3600.0;  // at most 2 working hours, bound included
  check(ids(filter_adjacent_path(log, working)) == std::vector<std::string>{"weekend", "summer", "quick"},
        "working: weekend waits are quick in working time, winter and summer");
  working.positive = false;
  check(ids(filter_adjacent_path(log, working)) == std::vector<std::string>{"slow"}, "negative keeps the others");

  auto bad = working;
  bad.working_slots = {{100.0, 50.0}};
  bool threw = false;
  try { (void)filter_adjacent_path(log, bad); } catch (const std::invalid_argument&) { threw = true; }
  check(threw, "a backwards slot is refused");

  const auto params = parse_mine_params(fields({{"path_predecessor", "Approve"}, {"path_successor", "Pay"},
      {"path_min_performance", "28800"}, {"path_business_hour_slots", "32400-61200,118800-147600"}}));
  check(params.path_enabled && params.path && params.path->working_slots.size() == 2 &&
            params.path->working_slots[1].first == 118800.0 && params.path->min_elapsed_seconds == 28800.0,
        "the request carries the slots");
  const auto plain = parse_mine_params(fields({{"path_predecessor", "Approve"}, {"path_successor", "Pay"}, {"path_business_hour_slots", "none"}}));
  check(plain.path && plain.path->working_slots.empty(), "none is calendar time");
  threw = false;
  try { (void)parse_mine_params(fields({{"path_predecessor", "A"}, {"path_successor", "B"}, {"path_business_hour_slots", "9-x"}})); }
  catch (const std::invalid_argument&) { threw = true; }
  check(threw, "unreadable slots are refused");

  if (failures) return 1;
  std::cout << "review LM-C11 tests passed\n";
  return 0;
}
