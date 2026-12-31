// Round LM-C240: which steps of a log count, by conditions on each step.
//
// A robot's steps, a step done a second time or bookings under an amount could
// only be left out by naming activities or one value of one column. The
// conditions a column of steps takes (LM-C238, LM-C239) now also say which
// steps stay, before every other filter.

#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <iostream>
#include <map>
#include <optional>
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
  std::string name, time, who;
  std::map<std::string, std::string> cells;
};

EventAttribute attribute(const std::string& key, const std::string& value) {
  EventAttribute made;
  made.key = key;
  made.value = value;
  return made;
}

Trace trace_of(const std::string& id, const std::string& region, const std::vector<Step>& steps) {
  Trace trace;
  trace.case_id = id;
  if (!region.empty()) trace.attributes.push_back(attribute("Region", region));
  for (const auto& step : steps) {
    Event event;
    event.case_id = id;
    event.activity = step.name;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = step.time;
    event.resource = step.who;
    for (const auto& [key, value] : step.cells) event.attributes.push_back(attribute(key, value));
    trace.events.push_back(std::move(event));
  }
  return trace;
}

EventLog orders() {
  EventLog log;
  log.traces.push_back(trace_of("a", "Graz", {{"Order", "2025-03-10T09:00:00", "Ann", {{"Amount", "100"}, {"Promised", "2025-03-12"}}},
                                              {"Approve", "2025-03-10T15:00:00", "Bob", {{"Amount", "120"}}},
                                              {"Approve", "2025-03-11T09:00:00", "Bob", {}},
                                              {"Deliver", "2025-03-14T09:00:00", "Dee", {{"Amount", "90.5"}}}}));
  log.traces.push_back(trace_of("b", "Wien", {{"Order", "2025-03-10T09:00:00", "Ann", {{"Amount", "80"}}}}));
  return log;
}

// Two steps recorded with their start and their completion, the second one
// begun before the first is over, and a third after both.
EventLog spans() {
  EventLog log;
  log.traces.push_back(trace_of("s", "", {{"Pick", "2025-03-10T08:00:00", "Ann", {}},
                                          {"Pack", "2025-03-10T09:00:00", "Bob", {}},
                                          {"Pick", "2025-03-10T10:00:00", "Ann", {}},
                                          {"Pack", "2025-03-10T11:00:00", "Bob", {}},
                                          {"Pick", "2025-03-10T13:00:00", "Cy", {}},
                                          {"Pick", "2025-03-10T14:00:00", "Cy", {}}}));
  const char* marks[] = {"start", "start", "complete", "complete", "start", "complete"};
  for (std::size_t e = 0; e < 6; ++e) log.traces[0].events[e].lifecycle = marks[e];
  return log;
}

LogFilterOptions options_of(const std::map<std::string, std::string>& fields) {
  return parse_mine_params(
             [&](std::string_view name) {
               const auto found = fields.find(std::string(name));
               return found == fields.end() ? std::string() : found->second;
             },
             [&](std::string_view name) { return fields.contains(std::string(name)); })
      .filter;
}

// The steps left, "a:Order,Approve b:Order".
std::string steps(const EventLog& log) {
  std::string out;
  for (const auto& trace : log.traces) {
    out += (out.empty() ? "" : " ") + trace.case_id + ":";
    for (std::size_t e = 0; e < trace.events.size(); ++e) out += (e ? "," : "") + trace.events[e].activity;
  }
  return out;
}

std::string left(const EventLog& log, const std::string& rows, std::map<std::string, std::string> fields = {}) {
  fields["step_conditions_json"] = "[" + rows + "]";
  const auto options = with_columns_found(log, options_of(fields));
  const auto copied = steps(filter_event_log(log, options));
  auto owned = log;
  check(steps(filter_event_log(std::move(owned), options)) == copied, "the same of a log handed over: " + rows);
  return copied;
}

void expect(const std::string& got, const std::string& wanted, const std::string& what) {
  check(got == wanted, what + ": " + got + ", not " + wanted);
}

void refused(const std::string& rows) {
  try {
    (void)options_of({{"step_conditions_json", rows}});
    check(false, rows + " is refused");
  } catch (const std::invalid_argument& error) {
    check(std::string(error.what()).starts_with("step_conditions_json: "), std::string("the field is named: ") + error.what());
  }
}

void steps_by_themselves() {
  const auto log = orders();
  expect(left(log, R"(["1","not","value","org:resource","","Bob"])"), "a:Order,Deliver b:Order", "not those of one person");
  expect(left(log, R"(["1","is","number","Amount","","100",""])"), "a:Order,Approve", "an amount; the case left without a step goes");
  expect(left(log, R"(["1","is","step","Order","",""])"), "a:Order b:Order", "one step");
  expect(left(log, R"(["1","is","value","org:resource","","Ann"],["1","is","value","org:resource","","Dee"],["2","is","number","Amount","","","95"])"),
         "a:Deliver b:Order", "of every line one condition");
  expect(left(log, R"(["1","is","value","org:resource","","Nobody"])"), "", "none at all");
}

void steps_beside() {
  const auto log = orders();
  expect(left(log, R"(["1","not","repeated"])"), "a:Order,Approve,Deliver b:Order", "the first time each is done");
  expect(left(log, R"(["1","not","beside","before","Order"])"), "a:Order,Approve,Deliver b:Order", "the step before is that of the log, not of those left");
  // Of the log as it was: the second approval goes for being by the same person, and Deliver stays.
  expect(left(log, R"(["1","not","alike","org:resource","before"])"), "a:Order,Approve,Deliver b:Order", "not twice by the same person");
}

void starts_and_completions() {
  auto log = spans();
  expect(left(log, R"(["1","not","repeated"])"), "s:Pick,Pack,Pick,Pack", "start and completion of a repeated step go together");
  expect(left(log, R"(["1","is","value","org:resource","","Bob"])"), "s:Pack,Pack", "and stay together");
  // The cost is booked with the completion alone.
  log.traces[0].events[2].attributes.push_back(attribute("Cost", "50"));
  log.traces[0].events[3].attributes.push_back(attribute("Cost", "5"));
  expect(left(log, R"(["1","is","number","Cost","","10",""])"), "s:Pick,Pick", "judged by what the completion says");
}

void beside_other_filters() {
  const auto log = orders();
  expect(left(log, R"(["1","not","repeated"])", {{"case_conditions_json", R"([["1","is","step","Approve","2",""]])"}}), "", "conditions on cases see the steps left");
  expect(left(log, R"(["1","is","value","Late","","Yes"])",
              {{"own_columns_json", R"([["step column","Late","rules","No"],["value","Yes"],["when","1","is","gap","start","","before","","86400",""]])"}}),
         "a:Deliver", "a column of one's own, worked out before any step is gone");
  expect(left(log, R"(["1","is","step","Check","",""])", {{"rename_activities_json", R"([["Approve","Check"]])"}}), "a:Check,Check", "under the new names");
  LogFilterOptions none;
  check(!none.any(), "no filter by itself");
  none.step_conditions = options_of({{"step_conditions_json", R"([["1","is","repeated"]])"}}).step_conditions;
  check(none.any() && !whole_case_filter(none), "one that is not a filter of whole cases");
}

// Round RW: a batch counted once, as the app asks for it (once-steps.ts).
void batches_once() {
  EventLog log;
  const auto lab = [](const char* test, const char* time) { return Step{std::string("Lab: ") + test, time, "", {}}; };
  log.traces.push_back(trace_of("w", "", {lab("Iron", "2025-01-01T08:00:00Z"), lab("Zinc", "2025-01-01T08:00:00Z"), lab("Iron", "2025-01-01T12:00:00Z"),
                                          {"Round", "2025-01-01T13:00:00Z", "", {}}, {"Round", "2025-01-01T13:05:00Z", "", {}},
                                          lab("Zinc", "2025-01-01T14:00:00Z"), lab("Iron", "2025-01-01T18:00:01Z"), lab("Zinc", "2025-01-01T18:00:02Z")}));
  const std::string once = R"(["1","not","first","Lab"],["1","not","alike","concept:name","before"],["1","is","gap","start","","before","","14400.001",""])";
  // Four hours are within, a second more is another batch; the first step of the case stays, and so does what is not asked about.
  expect(left(log, once, {{"rename_activities_json", R"([["Lab: Iron","Lab"],["Lab: Zinc","Lab"]])"}}), "w:Lab,Round,Round,Lab,Lab", "a batch counted once");
  expect(left(log, once), "w:Lab: Iron,Lab: Zinc,Lab: Iron,Round,Round,Lab: Zinc,Lab: Iron,Lab: Zinc", "steps that have names of their own again");
}

void counts() {
  const auto log = orders();
  const auto met = events_meeting(log, options_of({{"step_conditions_json", R"([["1","not","repeated"],["1","is","value","org:resource","","Bob"],["2","is","number","Amount","","100",""]])"}}).step_conditions);
  check(met == std::vector<std::size_t>({4, 2, 2}), "the events that stay by each alone");
  check(events_meeting(spans(), options_of({{"step_conditions_json", R"([["1","is","repeated"]])"}}).step_conditions) == std::vector<std::size_t>({2}), "a start and its completion are two events");
}

}  // namespace

int main() {
  steps_by_themselves();
  steps_beside();
  starts_and_completions();
  beside_other_filters();
  batches_once();
  counts();
  for (const char* rows : {"[1]", "{}", R"([["1","is"]])", R"([["1","is","nothing","x"]])", R"([["1","maybe","repeated"]])"}) refused(rows);
  if (failures) return 1;
  std::cout << "the steps that count: passed\n";
  return 0;
}
