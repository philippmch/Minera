// Round LM-C128: days off within a filter's working time.
//
// "Over 3 working days" counted 25 December as one. The slots of the case
// duration, of the time between two steps and of the wait on a path take days
// off after them ("... except 2025-12-25,2025-12-26"), on the clock the times
// are written in.

#include "minera/log_filter.hpp"
#include "minera/path_filter.hpp"
#include "minera/request_params.hpp"

#include <cmath>
#include <iostream>
#include <map>
#include <optional>
#include <stdexcept>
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

bool near(std::optional<double> value, double expected) {
  return value && std::abs(*value - expected) < 1e-6;
}

EventLog log_of(const std::vector<std::pair<std::string, std::string>>& cases) {
  EventLog log;
  for (const auto& [id, span] : cases) {
    Trace trace;
    trace.case_id = id;
    const auto bar = span.find('|');
    for (const auto& [step, time] : {std::pair<std::string, std::string>{"a", span.substr(0, bar)},
                                     std::pair<std::string, std::string>{"b", span.substr(bar + 1)}}) {
      Event event;
      event.case_id = id;
      event.activity = step;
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

// Mon-Fri 09:00-17:00, but not on 25 and 26 December 2025 (Thursday and Friday).
const std::string kOffice =
    "32400-61200,118800-147600,205200-234000,291600-320400,378000-406800";
const std::string kChristmas = kOffice + " except 2025-12-26,2025-12-25,2025-12-26";

}  // namespace

int main() {
  const auto params = parse_mine_params(fields({{"case_duration_min", "1"}, {"case_duration_business_hour_slots", kChristmas}}));
  const auto& slots = params.filter.case_duration_working_slots;
  const auto& off = params.filter.case_duration_working_days_off;
  check(slots.size() == 5 && slots[4].second == 406800.0, "the slots before the days off");
  check(off == std::vector<std::int64_t>{20447, 20448}, "25 and 26 December 2025, each once and in order");
  check(parse_mine_params(fields({{"case_duration_business_hour_slots", kOffice}})).filter.case_duration_working_days_off.empty(), "none without them");

  const auto worked = [&](const char* start, const char* end) { return working_seconds_between(start, end, slots, off); };
  // Wednesday 24 December 16:00 to Monday 29 December 10:00: 2 hours, not 18.
  check(near(working_seconds_between("2025-12-24T16:00:00", "2025-12-29T10:00:00", slots), 18 * 3600.0), "the weekly schedule alone");
  check(near(worked("2025-12-24T16:00:00", "2025-12-29T10:00:00"), 2 * 3600.0), "over both days off");
  check(near(worked("2025-12-25T10:00:00", "2025-12-29T10:00:00"), 3600.0), "begun on a day off");
  check(near(worked("2025-12-24T16:00:00", "2025-12-25T12:00:00"), 3600.0), "ended on one");
  check(near(worked("2025-12-25T10:00:00", "2025-12-25T12:00:00"), 0.0), "within one");
  check(near(worked("2025-12-29T09:00:00", "2025-12-29T12:00:00"), 3 * 3600.0), "after them");
  check(near(worked("2025-12-24T09:00:00", "2025-12-24T12:00:00"), 3 * 3600.0), "before them");
  check(near(worked("2025-12-24T16:00:00+01:00", "2025-12-29T10:00:00+01:00"), 2 * 3600.0), "on the clock the times are written in");
  check(near(worked("2025-12-01T00:00:00", "2026-01-05T00:00:00"), (25 - 2) * 8 * 3600.0), "over five weeks");
  // A day off at the weekend has no hours to lose.
  check(near(working_seconds_between("2025-12-26T16:00:00", "2025-12-29T10:00:00", slots, {20449}), 2 * 3600.0), "a Saturday off");

  const auto log = log_of({{"christmas", "2025-12-24T16:00:00|2025-12-29T10:00:00"}, {"autumn", "2025-11-05T16:00:00|2025-11-10T10:00:00"}});
  const auto kept = [&](std::map<std::string, std::string> request) {
    const auto read = parse_mine_params(fields(std::move(request)));
    const auto filtered = read.path ? filter_adjacent_path(log, *read.path) : filter_event_log(log, read.filter);
    std::string names;
    for (const auto& trace : filtered.traces) names += trace.case_id + ' ';
    return names;
  };
  check(kept({{"case_duration_min", "28800"}, {"case_duration_business_hour_slots", kOffice}}) == "christmas autumn ", "a working day or more by the week alone");
  check(kept({{"case_duration_min", "28800"}, {"case_duration_business_hour_slots", kChristmas}}) == "autumn ", "case duration");
  check(kept({{"step_span_from", "a"}, {"step_span_to", "b"}, {"step_span_min", "28800"}, {"step_span_business_hour_slots", kChristmas}}) == "autumn ", "between two steps");
  check(kept({{"path_predecessor", "a"}, {"path_successor", "b"}, {"path_min_performance", "28800"}, {"path_business_hour_slots", kChristmas}}) == "autumn ", "on a path");

  for (const std::string bad : {" except 2025-13-01", " except 25.12.2025", " except 2025-02-30", " except 2025-12-25x", " except -025-12-25"}) {
    bool threw = false;
    try { (void)parse_mine_params(fields({{"case_duration_business_hour_slots", kOffice + bad}})); } catch (const std::invalid_argument&) { threw = true; }
    check(threw, "refused:" + bad);
  }

  if (failures) return 1;
  std::cout << "review LM-C128 tests passed\n";
  return 0;
}
