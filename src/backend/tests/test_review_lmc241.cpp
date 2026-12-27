// Round LM-C241: what the numbers of a column add up to in a case (minutes
// booked, payments) as a condition ("number" with "sum"), and several people's
// steps left out at once.
#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <iostream>
#include <map>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

using namespace minera;

namespace {

int failures = 0;

void check(bool holds, const std::string& what) {
  if (holds) return;
  ++failures;
  std::cerr << "FAILED: " << what << '\n';
}

struct Step {
  const char* activity;
  const char* resource;
  const char* minutes;  // nullptr: the cell is not there
  const char* lifecycle = "";
};

EventLog bookings() {
  const std::vector<std::pair<std::string, std::vector<Step>>> cases{
      {"a", {{"Work", "Ann", "50"}, {"Work", "Bob", "60.5"}, {"Close", "Bot", "0"}}},
      {"b", {{"Work", "Ann", "0.1"}, {"Close", "Bob", "0.2"}}},
      {"c", {{"Work", "Bot", nullptr}, {"Close", "Bot", "later"}}},
      {"d", {{"Work", "Ann", "150"}, {"Close", "Bob", "-60"}}},
      // Each step is recorded twice, with its start and its completion.
      {"e", {{"Work", "Ann", "40", "start"}, {"Work", "Ann", "40", "complete"}, {"Close", "Ann", "30", "start"}, {"Close", "Ann", nullptr, "complete"}}},
  };
  EventLog log;
  for (const auto& [id, steps] : cases) {
    Trace trace;
    trace.case_id = id;
    int hour = 0;
    for (const auto& step : steps) {
      Event event;
      event.activity = step.activity;
      event.resource = step.resource;
      event.lifecycle = step.lifecycle;
      event.timestamp = "2025-03-10T0" + std::to_string(++hour) + ":00:00";
      if (step.minutes) event.attributes.push_back(EventAttribute{"Minutes", step.minutes, AttributeKind::kString});
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// `rows` with what is said of the case's columns added first, if any.
LogFilterOptions options_of(const std::string& field, const std::string& rows, const std::string& columns = "") {
  std::map<std::string, std::string> fields{{field, "[" + rows + "]"}};
  if (!columns.empty()) fields["own_columns_json"] = "[" + columns + "]";
  return parse_mine_params(
             [&](std::string_view name) {
               const auto found = fields.find(std::string(name));
               return found == fields.end() ? std::string() : found->second;
             },
             [&](std::string_view name) { return fields.contains(std::string(name)); })
      .filter;
}

// The cases left with how many steps, "a3 b2".
std::string left(const std::string& field, const std::string& rows, const std::string& columns = "") {
  std::string out;
  for (const auto& trace : filter_event_log(bookings(), options_of(field, rows, columns)).traces)
    out += (out.empty() ? "" : " ") + trace.case_id + std::to_string(trace.events.size());
  return out;
}

void expect(const std::string& got, const std::string& wanted, const std::string& what) {
  check(got == wanted, what + ": " + got + ", not " + wanted);
}

}  // namespace

int main() {
  const std::string cases = "case_conditions_json", steps = "step_conditions_json";
  expect(left(cases, R"(["1","is","number","Minutes","","100","","sum"])"), "a3", "110.5 in two bookings, 90 of 150 and -60");
  expect(left(cases, R"(["1","is","number","Minutes","","100",""])"), "d2", "one booking alone, as before");
  expect(left(cases, R"(["1","is","number","Minutes","","","90","sum"])"), "b2 d2 e4", "at most; a case without a number adds up to nothing");
  expect(left(cases, R"(["1","is","number","Minutes","","0.3","0.3","sum"])"), "b2", "0.1 and 0.2 are 0.3");
  expect(left(cases, R"(["1","is","number","Minutes","Work","150","","sum"])"), "d2", "on one step");
  expect(left(cases, R"(["1","not","number","Minutes","","100","","sum"])"), "b2 c2 d2 e4", "the others");
  expect(left(cases, R"(["1","is","number","Minutes","","100","",""])"), "d2", "nothing said is one by one");
  // A column of one's own adds up a step's start and completion once, too.
  const std::string total = R"(["column","Total","number"],["+","value","Minutes","","sum"])";
  expect(left(cases, R"(["1","is","number","case:Total","","70","70"])", total), "e4", "a column that adds up");
  expect(left(cases, R"(["1","is","number","case:Total","","110.5","110.5"])", total), "a3", "of steps recorded once");
  expect(left(cases, R"(["1","is","number","case:Mean","","35","35"])", R"(["column","Mean","number"],["+","value","Minutes","","mean"])"), "e4", "their mean");
  // What rows of the tables ask for.
  expect(left(steps, R"(["1","not","value","org:resource","","Bot","Bob"])"), "a1 b1 d1 e4", "the steps of two of them; a case of only theirs goes");
  expect(left(steps, R"(["1","not","value","org:resource","Close","Bot"])"), "a2 b2 c1 d2 e4", "those of one of them at one step");
  try {
    (void)options_of(cases, R"(["1","is","number","Minutes","","100","","mean"])");
    check(false, "another way to put them together is refused");
  } catch (const std::invalid_argument& error) {
    check(std::string(error.what()).starts_with("case_conditions_json: "), std::string("the field is named: ") + error.what());
  }
  if (failures) return 1;
  std::cout << "what a column adds up to: passed\n";
  return 0;
}
