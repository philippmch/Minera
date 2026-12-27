// Round LM-C239: a column of steps can look at the steps beside one in its case.
//
// Who did the step before, how long ago that was, whether the step was done
// before in the case and how often: a column of steps (LM-C238) saw each step
// alone, so a handover, the wait before a step or rework could not be a column.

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

// The column `name` of the steps left, "a:Yes,No b:No"; "-" where a step has none.
std::string column(const EventLog& log, const std::string& name) {
  std::string out;
  for (const auto& trace : log.traces) {
    out += (out.empty() ? "" : " ") + trace.case_id + ":";
    for (std::size_t e = 0; e < trace.events.size(); ++e) {
      const auto* value = trace.events[e].attribute(name);
      out += (e ? "," : "") + (value ? *value : std::string("-"));
    }
  }
  return out;
}

std::string added(const EventLog& log, const std::string& rows, const std::string& before = "") {
  return column(filter_event_log(log, with_columns_found(log, options_of({{"own_columns_json", "[" + before + "[\"step column\",\"X\"," + rows + "]"}}))), "X");
}

void expect(const std::string& got, const std::string& wanted, const std::string& what) {
  check(got == wanted, what + ": " + got + ", not " + wanted);
}

void refused(const std::map<std::string, std::string>& fields, const std::string& what) {
  try {
    (void)filter_event_log(orders(), options_of(fields));
    check(false, what + " is refused");
  } catch (const std::invalid_argument&) {
  }
}

void words() {
  const auto log = orders();
  const auto yes = [&](const std::string& when) { return added(log, R"("rules","no"],["value","yes"],["when","1",)" + when + "]"); };
  expect(yes(R"("is","beside","before","Approve","Order")"), "a:no,yes,yes,yes b:no", "the step before is one of several");
  expect(yes(R"("not","beside","before","Order")"), "a:yes,no,yes,yes b:yes", "it is not, or there is none");
  expect(yes(R"("is","beside","after","Approve")"), "a:yes,yes,no,no b:no", "the step after");
  expect(yes(R"("not","beside","after")"), "a:no,no,no,yes b:yes", "there is none after");
  expect(yes(R"("is","alike","org:resource","before")"), "a:no,no,yes,no b:no", "by the same person as the step before");
  expect(yes(R"("is","unlike","org:resource","before")"), "a:no,yes,no,yes b:no", "handed over; the first step is not");
  expect(yes(R"("is","unlike","Amount","after")"), "a:yes,no,no,no b:no", "not where either has no value");
  expect(yes(R"("is","repeated")"), "a:no,no,yes,no b:no", "done before in the case");
  expect(yes(R"("is","gap","start","","before","","86400","")"), "a:no,no,no,yes b:no", "a day or more after the step before");
  expect(yes(R"("is","gap","start","","opening","","","21600")"), "a:yes,yes,no,no b:yes", "within six hours of the start of the case");
  expect(added(log, R"("rules"],["value","again by Bob"],["when","1","is","repeated"],["when","2","is","value","org:resource","","Bob"])"), "a:-,-,again by Bob,- b:-",
         "beside what is asked of the step itself");
}

void numbers_and_values() {
  const auto log = orders();
  const auto time = [&](const std::string& moments, const std::string& unit = "3600", const std::string& slots = "") { return added(log, R"("number"],["+","time",)" + moments + ",\"" + unit + "\",\"" + slots + R"(","",""])"); };
  expect(time(R"("before","","start","")"), "a:-,6,18,72 b:-", "since the step before");
  expect(time(R"("start","","after","")"), "a:6,18,72,- b:-", "until the step after");
  expect(time(R"("opening","","start","")"), "a:0,6,24,96 b:0", "since the case began");
  expect(time(R"("start","","closing","")"), "a:96,90,72,0 b:0", "until the case ends");
  expect(time(R"("column","Promised","after","")", "86400"), "a:-1.38,-,-,- b:-", "a date is the step's own");
  expect(time(R"("before","","start","")", "3600", "32400-61200,118800-147600,205200-234000,291600-320400,378000-406800"), "a:-,6,2,24 b:-", "in working hours");
  expect(added(log, R"("number"],["+","turn"])"), "a:1,1,2,1 b:1", "the how-manieth time");
  expect(added(log, R"("number"],["+","place"])"), "a:1,2,3,4 b:1", "the how-manieth step");
  expect(added(log, R"("number"],["+","value","Amount","","last"],["-","value","Amount","","before"])"), "a:-,20,-,- b:-", "more than at the step before");
  expect(added(log, R"("number"],["+","value","Amount","","after"])"), "a:120,-,90.5,- b:-", "at the step after");
  expect(added(log, R"("taken","org:resource","","before"])"), "a:-,Ann,Bob,Bob b:-", "who did the step before");
  expect(added(log, R"("taken","concept:name","","after"])"), "a:Approve,Approve,Deliver,- b:-", "what is done next");
  // One worked out from another of them, of the step before.
  expect(added(log, R"("taken","Wait","","after"])", R"(["step column","Wait","number"],["+","time","before","","start","","3600","","",""],)"), "a:6,18,72,- b:-", "from a column added before");
}

void steps_with_start_and_completion() {
  const auto log = spans();
  expect(added(log, R"("taken","concept:name","","before"])"), "s:-,-,-,-,Pack,Pack", "the last one completed before it began");
  expect(added(log, R"("taken","concept:name","","after"])"), "s:Pick,Pick,Pick,Pick,-,-", "the next to begin once it was completed");
  expect(added(log, R"("number"],["+","time","before","","start","","3600","","",""])"), "s:-,-,-,-,2,3", "the wait, and with the work");
  expect(added(log, R"("number"],["+","turn"])"), "s:1,1,1,1,2,2", "once for the two");
  expect(added(log, R"("number"],["+","place"])"), "s:1,2,1,2,3,3", "its place among the steps");
}

void refusals() {
  refused({{"own_columns_json", R"([["column","X","rules"],["value","x"],["when","1","is","repeated"]])"}}, "a column of cases that looks beside a step");
  refused({{"own_columns_json", R"([["column","X","number"],["+","turn"]])"}}, "a number of cases that is one of steps");
  refused({{"own_columns_json", R"([["column","X","taken","org:resource","","before"]])"}}, "what the step before says, of a case");
  refused({{"case_conditions_json", R"([["1","is","beside","before","Order"]])"}}, "a filter of cases by the step before");
  refused({{"own_columns_json", R"([["step column","X","rules"],["value","x"],["when","1","is","alike","","before"]])"}}, "no column");
  refused({{"own_columns_json", R"([["step column","X","rules"],["value","x"],["when","1","is","beside","Order"]])"}}, "neither before nor after");
}

}  // namespace

int main() {
  words();
  numbers_and_values();
  steps_with_start_and_completion();
  refusals();
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
