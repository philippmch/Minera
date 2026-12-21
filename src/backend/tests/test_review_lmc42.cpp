// Round LM-C42: the path wait filter counts to the next step's start on a log
// with a start column.
//
// The app's Process map and Timing measure a wait on such a log
// ("Auftrag;Tätigkeit;Beginn;Ende") from the end of one step to the start of
// the next, while the server's path filter went from one end to the next, the
// next step's own work included: "Aufnahme -> Prüfung waiting at least 7 hours"
// kept cases the map showed waiting 3. With successor_start_key (the request's
// path_start_column, and path_start_day_first for "23.03.2024 13:55") the wait
// runs to the successor's start; a start that reads as no time or lies after
// its own end is that end, and a start before the predecessor's end waits 0.

#include "minera/path_filter.hpp"
#include "minera/request_params.hpp"
#include "minera/step_start.hpp"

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

struct Step {
  std::string activity;
  std::string end;
  std::string start;  // empty: no start cell
};

Trace trace_of(const std::string& id, const std::vector<Step>& steps) {
  Trace trace;
  trace.case_id = id;
  for (const auto& step : steps) {
    Event event;
    event.case_id = id;
    event.activity = step.activity;
    event.timestamp = step.end;
    if (!step.start.empty()) event.attributes.push_back({"Beginn", step.start});
    trace.events.push_back(event);
  }
  return trace;
}

using Ids = std::vector<std::string>;

Ids kept_ids(const EventLog& log, const AdjacentPathFilterOptions& options) {
  Ids ids;
  for (const auto& trace : filter_adjacent_path(log, options).traces) ids.push_back(trace.case_id);
  return ids;
}

AdjacentPathFilterOptions waits(std::optional<double> min_hours, std::optional<double> max_hours,
                                bool from_starts, bool day_first = true) {
  AdjacentPathFilterOptions options;
  options.predecessor = "Aufnahme";
  options.successor = "Prüfung";
  if (min_hours) options.min_elapsed_seconds = *min_hours * 3600.0;
  if (max_hours) options.max_elapsed_seconds = *max_hours * 3600.0;
  if (from_starts) {
    options.successor_start_key = "Beginn";
    options.start_day_first = day_first;
  }
  return options;
}

FieldLookup fields(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::string {
    const auto it = values.find(std::string(name));
    return it == values.end() ? std::string{} : it->second;
  };
}

}  // namespace

int main() {
  EventLog log;
  // Aufnahme ends 10:00, Prüfung starts 13:00 and ends 17:00: waits 3 h, 7 h end to end.
  log.traces.push_back(trace_of("P1", {{"Aufnahme", "2024-03-23T10:00:00", "23.03.2024 09:00"},
                                       {"Prüfung", "2024-03-23T17:00:00", "23.03.2024 13:00"}}));
  // Prüfung starts 18:00 after Aufnahme's 10:00 end: waits 8 h, 9 h end to end.
  log.traces.push_back(trace_of("P2", {{"Aufnahme", "2024-03-23T10:00:00", ""},
                                       {"Prüfung", "2024-03-23T19:00:00", "23.03.2024 18:00"}}));
  // A start after its own end is no start: 5 h from end to end.
  log.traces.push_back(trace_of("P3", {{"Aufnahme", "2024-03-23T10:00:00", ""},
                                       {"Prüfung", "2024-03-23T15:00:00", "23.03.2024 16:00"}}));
  // A start before the previous end (overlapping work) waits 0; text is no start (4 h).
  log.traces.push_back(trace_of("P4", {{"Aufnahme", "2024-03-23T10:00:00", ""},
                                       {"Prüfung", "2024-03-23T12:00:00", "23.03.2024 08:00"}}));
  log.traces.push_back(trace_of("P5", {{"Aufnahme", "2024-03-23T10:00:00", ""},
                                       {"Prüfung", "2024-03-23T14:00:00", "gestern"}}));

  check(kept_ids(log, waits(6, std::nullopt, false)) == Ids{"P1", "P2"}, "end to end P1 waits 7 h, P2 9 h");
  check(kept_ids(log, waits(6, std::nullopt, true)) == Ids{"P2"}, "to the start P1 waits 3 h, P2 8 h");
  check(kept_ids(log, waits(std::nullopt, 3, true)) == Ids{"P1", "P4"}, "at most 3 h: P1's 3 h (bound included), P4's 0");
  check(kept_ids(log, waits(4, 5, true)) == Ids{"P3", "P5"}, "a late start and text count from the step's end");
  auto without = waits(6, std::nullopt, true);
  without.positive = false;
  check(kept_ids(log, without) == Ids{"P1", "P3", "P4", "P5"}, "the cases without such a wait");

  // Month-first and ISO starts.
  EventLog us;
  us.traces.push_back(trace_of("U1", {{"Aufnahme", "2024-03-05T10:00:00", ""},
                                      {"Prüfung", "2024-03-05T15:00:00", "3/5/2024 1:10 PM"}}));
  us.traces.push_back(trace_of("U2", {{"Aufnahme", "2024-03-05T10:00:00", ""},
                                      {"Prüfung", "2024-03-05T15:00:00", "2024-03-05 13:10"}}));
  check(kept_ids(us, waits(std::nullopt, 3.5, true, false)) == Ids{"U1", "U2"}, "month-first and ISO without seconds: 3 h 10 min");
  check(kept_ids(us, waits(std::nullopt, 3.5, true, true)) == Ids{"U2"}, "3/5 day-first is in May, after its end: 5 h");

  // A naive start is read on its event's own clock; one with an offset is that instant.
  EventLog berlin;
  berlin.traces.push_back(trace_of("B1", {{"Aufnahme", "2024-03-23T10:00:00+01:00", ""},
                                          {"Prüfung", "2024-03-23T17:00:00+01:00", "23.03.2024 12:00"}}));
  berlin.traces.push_back(trace_of("B2", {{"Aufnahme", "2024-03-23T10:00:00+01:00", ""},
                                          {"Prüfung", "2024-03-23T17:00:00+01:00", "2024-03-23T11:00:00Z"}}));
  check(kept_ids(berlin, waits(2, 2, true)) == Ids{"B1", "B2"}, "10:00 to 12:00 on the log's clock is 2 hours");

  // Working time to the start: Friday 16:00 end, Monday 10:00 start, Mon-Fri 09-17 = 2 wh.
  EventLog week;
  week.traces.push_back(trace_of("W1", {{"Aufnahme", "2024-01-05T16:00:00+01:00", ""},
                                        {"Prüfung", "2024-01-08T15:00:00+01:00", "08.01.2024 10:00"}}));
  auto working = waits(2, 2, true);
  for (int day = 0; day < 5; ++day)
    working.working_slots.emplace_back(day * 86400.0 + 9 * 3600.0, day * 86400.0 + 17 * 3600.0);
  check(kept_ids(week, working) == Ids{"W1"}, "2 working hours from Friday's end to Monday's start");
  working.successor_start_key.clear();
  check(kept_ids(week, working) == Ids{}, "end to end it is 7 working hours");

  // The shared readings.
  const auto own = event_clock_point("2024-03-23T17:00:00+01:00");
  check(own && own->instant == 1711209600.0 && own->wall == 1711213200.0, "an event's own time with its offset");
  const auto start = step_start_clock_point("23.03.2024 12:00", true, "2024-03-23T17:00:00+01:00");
  check(start && start->instant == 1711191600.0 && start->wall == 1711195200.0, "a naive start on the event's clock");
  check(!step_start_clock_point("gestern", true, "2024-03-23T17:00:00"), "text is no start");
  check(!step_start_clock_point("23.03.2024 12:00", true, "kein Datum"), "no own time, no start");

  // The request.
  const auto params = parse_mine_params(fields({{"path_predecessor", "Aufnahme"}, {"path_successor", "Prüfung"},
      {"path_min_performance", "21600"}, {"path_start_column", "Beginn"}, {"path_start_day_first", "true"}}));
  check(params.path && params.path->successor_start_key == "Beginn" && params.path->start_day_first,
        "the request names the start column");
  const auto plain = parse_mine_params(fields({{"path_predecessor", "Aufnahme"}, {"path_successor", "Prüfung"}, {"path_min_performance", "21600"}}));
  check(plain.path && plain.path->successor_start_key.empty(), "no column: end to end");
  bool threw = false;
  try {
    (void)parse_mine_params(fields({{"path_predecessor", "Aufnahme"}, {"path_successor", "Prüfung"}, {"path_start_day_first", "ja"}}));
  } catch (const std::invalid_argument&) { threw = true; }
  check(threw, "day-first must be true or false");

  if (failures) return 1;
  std::cout << "review LM-C42 tests passed\n";
  return 0;
}
