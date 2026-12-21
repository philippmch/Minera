// Round LM-C41: the case duration filter counts from each case's first step
// start on a log with a start column.
//
// The app's Timing, Event log and overview measure a case on such a log
// ("Auftrag;Tätigkeit;Beginn;Ende") from its first step's start, while the
// Filters panel's "Duration at least" went from its first end: a case Timing
// listed at 44 hours was left out by "at least 42 hours". With
// case_duration_start_column (and case_duration_start_day_first for
// "23.03.2024 13:55") the bounds count from the earliest start no later than
// its own step's end, a start without an offset read on its event's clock.

#include "minera/log_filter.hpp"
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

struct Step {
  std::string end;
  std::string start;  // empty: no start cell
};

Trace trace_of(const std::string& id, const std::vector<Step>& steps) {
  Trace trace;
  trace.case_id = id;
  for (const auto& step : steps) {
    Event event;
    event.case_id = id;
    event.activity = "a";
    event.timestamp = step.end;
    if (!step.start.empty()) event.attributes.push_back({"Beginn", step.start});
    trace.events.push_back(event);
  }
  return trace;
}

std::vector<std::string> kept_ids(const EventLog& log, LogFilterOptions options) {
  std::vector<std::string> ids;
  for (const auto& trace : filter_event_log(log, options).traces) ids.push_back(trace.case_id);
  return ids;
}

LogFilterOptions at_least(double hours, bool from_starts, bool day_first = true) {
  LogFilterOptions options;
  options.min_case_duration_seconds = hours * 3600.0;
  if (from_starts) {
    options.case_duration_start_key = "Beginn";
    options.case_duration_start_day_first = day_first;
  }
  return options;
}

FieldLookup fields(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::string {
    const auto it = values.find(std::string(name));
    return it == values.end() ? std::string{} : it->second;
  };
}

using Ids = std::vector<std::string>;

}  // namespace

int main() {
  EventLog log;
  // 13:55 -> 25.03 10:14 is 44 h 19 min from the start, 40 h 47 min from the first end.
  log.traces.push_back(trace_of("A1", {{"2024-03-23T17:27:00", "23.03.2024 13:55"}, {"2024-03-25T10:14:00", "25.03.2024 08:00"}}));
  // A start after its own end is not a start (as Timing reads it): 2 h.
  log.traces.push_back(trace_of("A2", {{"2024-03-23T10:00:00", "23.03.2024 11:00"}, {"2024-03-23T12:00:00", ""}}));
  // An unreadable start is none: 2 h.
  log.traces.push_back(trace_of("A3", {{"2024-03-23T10:00:00", "gestern"}, {"2024-03-23T12:00:00", ""}}));
  // A later step that started before the first one ended counts too: 06:00 -> 12:00.
  log.traces.push_back(trace_of("A4", {{"2024-03-23T10:00:00", "23.03.2024 09:00"}, {"2024-03-23T12:00:00", "23.03.2024 06:00"}}));

  check(kept_ids(log, at_least(42, false)) == Ids{}, "from the first end no case lasts 42 hours");
  check(kept_ids(log, at_least(42, true)) == Ids{"A1"}, "from the starts A1 lasts 44 hours");
  check(kept_ids(log, at_least(3, true)) == Ids{"A1", "A4"}, "A2's late start and A3's text are not starts");
  LogFilterOptions at_most = at_least(0, true);
  at_most.min_case_duration_seconds.reset();
  at_most.max_case_duration_seconds = 6 * 3600.0;  // bound included
  check(kept_ids(log, at_most) == Ids{"A2", "A3", "A4"}, "at most 6 hours from the starts");

  // Month-first and ISO starts, with and without seconds.
  EventLog us;
  us.traces.push_back(trace_of("U1", {{"2024-03-05T15:00:00", "3/5/2024 1:10 PM"}, {"2024-03-05T16:00:00", ""}}));
  us.traces.push_back(trace_of("U2", {{"2024-03-05T15:00:00", "2024-03-05 13:10"}, {"2024-03-05T16:00:00", ""}}));
  us.traces.push_back(trace_of("U3", {{"2024-03-05T15:00:00", "2024-03-05T13:10:00"}, {"2024-03-05T16:00:00", ""}}));
  // Day-first read of 3/5 is 3 May, after its end: no start, 1 h.
  check(kept_ids(us, at_least(2.5, true, false)) == Ids{"U1", "U2", "U3"}, "month-first, ISO and ISO without seconds");
  check(kept_ids(us, at_least(2.5, true, true)) == Ids{"U2", "U3"}, "3/5 day-first is in May, after its end");

  // A naive start on a log with offsets is read on its event's own clock.
  EventLog berlin;
  berlin.traces.push_back(trace_of("B1", {{"2024-03-23T17:00:00+01:00", "23.03.2024 15:00"}, {"2024-03-23T18:00:00+01:00", ""}}));
  // A start with its own offset is that instant: 14:00Z is 15:00+01:00.
  berlin.traces.push_back(trace_of("B2", {{"2024-03-23T17:00:00+01:00", "2024-03-23T14:00:00Z"}, {"2024-03-23T18:00:00+01:00", ""}}));
  LogFilterOptions three = at_least(3, true);
  three.max_case_duration_seconds = 3 * 3600.0;
  check(kept_ids(berlin, three) == Ids{"B1", "B2"}, "15:00 to 18:00 on the log's clock is 3 hours");

  // Working time from the start: Friday 2024-01-05 15:00 start, Monday 10:00 end, Mon-Fri 09-17 = 3 wh.
  EventLog week;
  week.traces.push_back(trace_of("W1", {{"2024-01-05T16:30:00+01:00", "05.01.2024 15:00"}, {"2024-01-08T10:00:00+01:00", ""}}));
  LogFilterOptions working = at_least(0, true);
  working.min_case_duration_seconds = 3 * 3600.0;
  working.max_case_duration_seconds = 3 * 3600.0;
  for (int day = 0; day < 5; ++day)
    working.case_duration_working_slots.emplace_back(day * 86400.0 + 9 * 3600.0, day * 86400.0 + 17 * 3600.0);
  check(kept_ids(week, working) == Ids{"W1"}, "3 working hours from Friday's 15:00 start");
  working.case_duration_start_key.clear();
  check(kept_ids(week, working) == Ids{}, "from the first end it is 1.5 working hours");

  // Past a month's end and 24:00, as the app reads them.
  EventLog odd;
  odd.traces.push_back(trace_of("O1", {{"2024-03-02T01:00:00", "31.02.2024 24:00"}, {"2024-03-02T02:00:00", ""}}));
  // 31.02 runs on to 02.03, 24:00 to 03.03 00:00: after its end, no start, 1 h.
  check(kept_ids(odd, at_least(1.5, true)) == Ids{}, "31.02 24:00 is 3 March, after its end");

  // The request.
  const auto params = parse_mine_params(fields({{"case_duration_min", "3600"}, {"case_duration_start_column", "Beginn"}, {"case_duration_start_day_first", "true"}}));
  check(params.filter.case_duration_start_key == "Beginn" && params.filter.case_duration_start_day_first,
        "the request names the start column");
  check(parse_mine_params(fields({{"case_duration_min", "3600"}})).filter.case_duration_start_key.empty(), "no column: the first event");
  bool threw = false;
  try { (void)parse_mine_params(fields({{"case_duration_start_day_first", "ja"}})); } catch (const std::invalid_argument&) { threw = true; }
  check(threw, "day-first must be true or false");

  if (failures) return 1;
  std::cout << "review LM-C41 tests passed\n";
  return 0;
}
