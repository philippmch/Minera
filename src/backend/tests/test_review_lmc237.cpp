// Round LM-C237: conditions on the phases of the process.
//
// Steps can be put into phases (intake, check, payment) since LM-C236, and the
// app told how long cases are in each; "the cases whose check took more than
// five days" or "that came back to it" could only be kept by their ids, which
// say nothing of the next export. CaseCondition has the kind phase for them.

#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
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

using Ids = std::vector<std::string>;
using Row = std::vector<std::string>;

struct Step {
  std::string name, time, lifecycle, begun;
};

Trace trace_of(const std::string& id, const std::vector<Step>& steps) {
  Trace trace;
  trace.case_id = id;
  for (const auto& step : steps) {
    Event event;
    event.case_id = id;
    event.activity = step.name;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = step.time;
    event.lifecycle = step.lifecycle;
    if (!step.begun.empty()) {
      EventAttribute begun;
      begun.key = "Begun";
      begun.value = step.begun;
      event.attributes.push_back(begun);
    }
    trace.events.push_back(std::move(event));
  }
  return trace;
}

// Monday 6 January 2025 to that week's Friday.
std::string at(int day, int hour) {
  const auto two = [](int value) { return (value < 10 ? "0" : "") + std::to_string(value); };
  return "2025-01-" + two(5 + day) + "T" + two(hour) + ":00:00";
}

// The cases the rows keep, by the filter and by the test of whole cases.
Ids kept(const EventLog& log, const std::vector<Row>& rows) {
  std::string json = "[";
  for (const auto& row : rows) {
    json += json.size() > 1 ? ",[" : "[";
    for (std::size_t at = 0; at < row.size(); ++at) json += (at ? ",\"" : "\"") + row[at] + "\"";
    json += "]";
  }
  json += "]";
  const auto asked = parse_mine_params([&](std::string_view name) { return name == "case_conditions_json" ? json : std::string(); }).filter;
  const auto options = with_columns_found(log, asked);
  const auto test = whole_case_filter(options);
  Ids ids, tested;
  for (const auto& trace : filter_event_log(log, options).traces) ids.push_back(trace.case_id);
  for (const auto& trace : log.traces)
    if (test && test(trace)) tested.push_back(trace.case_id);
  check(ids == tested, "the test of whole cases agrees with the filter: " + json);
  return ids;
}

// The phase "check" (Check, Ask) beside "intake" (Receive) and "payment" (Pay).
Row phase(const std::string& sign, const std::string& what, const std::string& min, const std::string& max,
          const std::string& slots = "", const std::string& begun = "") {
  return {"1", sign, "phase", what, min, max, slots, begun, "", "2", "Check", "Ask", "Receive", "Pay"};
}

EventLog claims() {
  EventLog log;
  // In the check for 24 hours, a reminder of no phase in between.
  log.traces.push_back(trace_of("once", {{"Receive", at(1, 9)}, {"Check", at(1, 12)}, {"Remind", at(1, 20)}, {"Pay", at(2, 12)}}));
  // Twice, 6 and 24 hours, 30 together.
  log.traces.push_back(trace_of("back", {{"Receive", at(1, 9)}, {"Check", at(1, 10)}, {"Receive", at(1, 16)}, {"Ask", at(2, 8)}, {"Check", at(2, 20)}, {"Pay", at(3, 8)}}));
  // Still in it: its time so far, 10 hours, the reminder at the end with it.
  log.traces.push_back(trace_of("still", {{"Receive", at(3, 8)}, {"Check", at(4, 8)}, {"Remind", at(4, 18)}}));
  log.traces.push_back(trace_of("never", {{"Receive", at(1, 9)}, {"Pay", at(1, 10)}}));
  // Begins in it with a step that belongs nowhere before.
  log.traces.push_back(trace_of("begins", {{"Remind", at(1, 9)}, {"Check", at(1, 11)}, {"Pay", at(1, 12)}}));
  return log;
}

void test_visits_and_last() {
  const auto log = claims();
  check(kept(log, {phase("is", "visits", "", "")}) == Ids{"once", "back", "still", "begins"}, "the cases that come to the phase");
  check(kept(log, {phase("not", "visits", "", "")}) == Ids{"never"}, "and the one that never does");
  check(kept(log, {phase("is", "visits", "2", "")}) == Ids{"back"}, "coming back is a second visit, two steps in a row are one");
  check(kept(log, {phase("is", "visits", "1", "1")}) == Ids{"once", "still", "begins"}, "exactly once");
  check(kept(log, {phase("is", "last", "", "")}) == Ids{"still"}, "the phase it ends in, a step of none after it");
}

void test_time() {
  const auto log = claims();
  const auto hours = [](int count) { return std::to_string(count * 3600); };
  check(kept(log, {phase("is", "time", hours(24), "")}) == Ids{"once", "back"}, "at least a day");
  check(kept(log, {phase("is", "time", hours(25), "")}) == Ids{"back"}, "its two times there together");
  check(kept(log, {phase("is", "time", hours(18), hours(18))}).empty(), "18 hours is the time of none");
  check(kept(log, {phase("is", "time", "", hours(10))}) == Ids{"still", "begins"}, "at most ten hours, not met by a case that never comes to it");
  check(kept(log, {phase("not", "time", "", hours(10))}) == Ids{"once", "back", "never"}, "whatever it is not true of");
  // Mon-Fri 9 to 17: "once" is in it Monday 12-17 and Tuesday 9-12.
  const std::string slots = "32400-61200,118800-147600,205200-234000,291600-320400,378000-406800";
  check(kept(log, {phase("is", "time", hours(8), hours(8), slots)}) == Ids{"once", "still"}, "working hours only");
  check(kept(log, {phase("is", "time", hours(14), hours(14), slots)}) == Ids{"back"}, "of both its times there");
}

void test_starts() {
  EventLog log;
  // The check ends at 18 and began at 10; the payment ends the next day at 9 and began at 8: 22 hours in the check.
  log.traces.push_back(trace_of("column", {{"Receive", at(1, 9), "", at(1, 8)}, {"Check", at(1, 18), "", at(1, 10)}, {"Pay", at(2, 9), "", at(2, 8)}}));
  const std::string hours22 = std::to_string(22 * 3600), hours15 = std::to_string(15 * 3600);
  check(kept(log, {phase("is", "time", hours22, hours22, "", "Begun")}).size() == 1, "from the start of its first step to that of the next phase's");
  check(kept(log, {phase("is", "time", hours15, hours15)}).size() == 1, "between the ends without the column");
  EventLog pairs;
  pairs.traces.push_back(trace_of("pairs", {{"Receive", at(1, 8), "start"}, {"Receive", at(1, 9), "complete"}, {"Check", at(1, 10), "start"}, {"Check", at(1, 18), "complete"}, {"Pay", at(2, 8), "start"}, {"Pay", at(2, 9), "complete"}}));
  check(kept(pairs, {phase("is", "time", hours22, hours22)}).size() == 1, "steps recorded with a start and an end of their own");
  check(kept(pairs, {phase("is", "visits", "1", "1")}).size() == 1, "and are one visit");
}

void test_refusals() {
  const auto refused = [](const Row& row) {
    try {
      EventLog log = claims();
      kept(log, {row});
      return false;
    } catch (const std::exception&) {
      return true;
    }
  };
  check(refused({"1", "is", "phase", "often", "", "", "", "", "", "1", "Check"}), "an unknown question");
  check(refused({"1", "is", "phase", "visits", "", "", "", "", "", "3", "Check"}), "more steps said than given");
  check(refused({"1", "is", "phase", "visits", "", "", "", "", "", "0", "Check"}), "a phase without steps");
  check(refused({"1", "is", "phase", "visits"}), "a row cut short");
  check(refused(phase("is", "time", "", "")), "a time without a bound");
}

}  // namespace

int main() {
  test_visits_and_last();
  test_time();
  test_starts();
  test_refusals();
  if (failures) {
    std::cerr << failures << " checks failed\n";
    return 1;
  }
  std::cout << "review LM-C237 tests passed\n";
  return 0;
}
