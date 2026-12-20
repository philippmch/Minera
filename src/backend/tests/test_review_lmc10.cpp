// Round LM-C10: case duration bounds in working time.
//
// The Filters panel's case duration took calendar time only, so "cases over
// 3 days" kept a case opened on a Friday afternoon and closed on Monday
// morning. With case_duration_business_hour_slots (the weekly seconds the
// miners' business hours take) the bounds count only those hours, each
// endpoint read on the clock its own timestamp is written in: a Berlin log
// works 09:00-17:00 in winter (+01:00) and in summer (+02:00), and a naive
// time counts as written.

#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <cmath>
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

bool near(std::optional<double> value, double expected) {
  return value && std::abs(*value - expected) < 1e-6;
}

// Mon-Fri 09:00-17:00 as weekly seconds from Monday 00:00.
std::vector<std::pair<double, double>> office() {
  std::vector<std::pair<double, double>> slots;
  for (int day = 0; day < 5; ++day)
    slots.emplace_back(day * 86400.0 + 9 * 3600.0, day * 86400.0 + 17 * 3600.0);
  return slots;
}

EventLog log_of(const std::vector<std::pair<std::string, std::string>>& cases) {
  EventLog log;
  for (const auto& [id, span] : cases) {
    Trace trace;
    trace.case_id = id;
    const auto bar = span.find('|');
    for (const auto& time : {span.substr(0, bar), span.substr(bar + 1)}) {
      Event event;
      event.case_id = id;
      event.activity = "a";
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

}  // namespace

int main() {
  const auto slots = office();
  // 2024-01-05 is a Friday: 16:00 to Monday 10:00 is 2 working hours.
  check(near(working_seconds_between("2024-01-05T16:00:00", "2024-01-08T10:00:00", slots), 7200),
        "Friday afternoon to Monday morning");
  // On the log's clock: 15:00Z is 16:00 in Berlin in winter.
  check(near(working_seconds_between("2024-01-05T16:00:00+01:00", "2024-01-08T10:00:00+01:00", slots), 7200),
        "winter offsets");
  // Summer: 2024-07-05 is a Friday; +02:00.
  check(near(working_seconds_between("2024-07-05T16:00:00+02:00", "2024-07-08T10:00:00+02:00", slots), 7200),
        "summer offsets");
  // Across the change to summer time (2024-03-31): Friday 16:00+01:00 to Monday 10:00+02:00.
  check(near(working_seconds_between("2024-03-29T16:00:00+01:00", "2024-04-01T10:00:00+02:00", slots), 7200),
        "across the clock change");
  // The same instants read in UTC would count 15:00-17:00 and 09:00-08:00.
  check(near(working_seconds_between("2024-01-05T15:00:00Z", "2024-01-08T09:00:00Z", slots), 7200),
        "UTC as written");
  check(near(working_seconds_between("2024-01-08T10:00:00", "2024-01-08T09:00:00", slots), 0), "backwards is 0");
  check(near(working_seconds_between("2024-01-01T00:00:00", "2024-01-15T00:00:00", slots), 80 * 3600.0), "two weeks");
  check(!working_seconds_between("", "2024-01-08T10:00:00", slots), "an unreadable time has none");

  const auto log = log_of({
      {"weekend", "2024-01-05T16:00:00+01:00|2024-01-08T10:00:00+01:00"},  // 2 wh, 66 h on the calendar
      {"long", "2024-01-08T09:00:00+01:00|2024-01-11T17:00:00+01:00"},     // 32 wh, 4 working days
      {"short", "2024-01-09T09:00:00+01:00|2024-01-09T10:00:00+01:00"},    // 1 wh
      {"untimed", "|"},
  });
  LogFilterOptions calendar;
  calendar.min_case_duration_seconds = 24 * 3600.0;
  check(filter_event_log(log, calendar).trace_count() == 2, "calendar: weekend and long last a day");

  LogFilterOptions working = calendar;
  working.case_duration_working_slots = slots;
  working.min_case_duration_seconds = 3 * 8 * 3600.0;  // over 3 working days
  const auto kept = filter_event_log(log, working);
  check(kept.trace_count() == 1 && kept.traces[0].case_id == "long", "working: only the long case lasts 3 working days");

  working.min_case_duration_seconds.reset();
  working.max_case_duration_seconds = 2 * 3600.0;  // at most 2 working hours, bound included
  const auto quick = filter_event_log(log, working);
  check(quick.trace_count() == 2 && quick.traces[0].case_id == "weekend" && quick.traces[1].case_id == "short",
        "working: the weekend case is quick in working time");

  LogFilterOptions bad = calendar;
  bad.case_duration_working_slots = {{100.0, 50.0}};
  bool threw = false;
  try { (void)filter_event_log(log, bad); } catch (const std::invalid_argument&) { threw = true; }
  check(threw, "a backwards slot is refused");

  const auto params = parse_mine_params(fields({{"case_duration_min", "86400"}, {"case_duration_business_hour_slots", "32400-61200,118800-147600"}}));
  check(params.filter.case_duration_working_slots.size() == 2 && params.filter.case_duration_working_slots[1].first == 118800.0,
        "the request carries the slots");
  check(parse_mine_params(fields({{"case_duration_business_hour_slots", "none"}})).filter.case_duration_working_slots.empty(),
        "none is calendar time");
  threw = false;
  try { (void)parse_mine_params(fields({{"case_duration_business_hour_slots", "9-x"}})); } catch (const std::invalid_argument&) { threw = true; }
  check(threw, "unreadable slots are refused");

  if (failures) return 1;
  std::cout << "review LM-C10 tests passed\n";
  return 0;
}
