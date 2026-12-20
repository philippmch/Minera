// Round LM-C17: keep or leave out cases by one step's value, and by picked
// case ids.
//
// Cases by attribute reads a column that changes within cases for one step
// ("which team does Approve"). Keep / Leave out there send the attribute
// filter in whole-case mode with the step (attribute_activity): only that
// step's events are read. A selection a reader makes from the cases
// themselves (cases that finished after their due date) is sent as the
// case ids (keep_case_ids / remove_case_ids).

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

// Each case: steps as (activity, team).
EventLog log_of(const std::vector<std::pair<std::string, std::vector<std::pair<std::string, std::string>>>>& cases) {
  EventLog log;
  int minute = 0;
  for (const auto& [id, steps] : cases) {
    Trace trace;
    trace.case_id = id;
    for (const auto& [activity, team] : steps) {
      Event event;
      event.case_id = id;
      event.activity = activity;
      event.timestamp = "2024-01-08T09:" + std::string(minute < 10 ? "0" : "") + std::to_string(minute) + ":00+01:00";
      ++minute;
      event.attributes.push_back({"team", team});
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
      {"c1", {{"Create", "North"}, {"Approve", "South"}, {"Pay", "North"}}},
      {"c2", {{"Create", "South"}, {"Approve", "North"}, {"Pay", "South"}}},
      {"c3", {{"Create", "North"}, {"Pay", "South"}}},
      {"c4", {{"Create", "South"}, {"Approve", "South"}, {"Approve", "North"}}},
  });

  // Over every step, North appears in c1, c2, c3 and c4.
  LogFilterOptions every;
  every.attribute_key = "team";
  every.keep_attribute_values = {"North"};
  every.attribute_mode = AttributeFilterMode::traces;
  check(ids(filter_event_log(log, every)) == std::vector<std::string>{"c1", "c2", "c3", "c4"},
        "every step: all four cases carry North somewhere");

  // On Approve only: c2 and c4 (c4's second Approve).
  auto on_approve = every;
  on_approve.attribute_activity = "Approve";
  check(on_approve.any(), "a step filter is a filter");
  check(ids(filter_event_log(log, on_approve)) == std::vector<std::string>{"c2", "c4"},
        "keep North on Approve: c2 and c4");

  // Leave out South on Approve: c1 and c4 had South on Approve; c3 has no Approve.
  LogFilterOptions leave_out;
  leave_out.attribute_key = "team";
  leave_out.remove_attribute_values = {"South"};
  leave_out.attribute_mode = AttributeFilterMode::traces;
  leave_out.attribute_activity = "Approve";
  check(ids(filter_event_log(log, leave_out)) == std::vector<std::string>{"c2", "c3"},
        "leave out South on Approve: c2 and c3 stay");

  // The step needs a key and whole cases.
  bool threw = false;
  try {
    auto events_mode = on_approve;
    events_mode.attribute_mode = AttributeFilterMode::events;
    (void)filter_event_log(log, events_mode);
  } catch (const std::invalid_argument& error) {
    threw = std::string(error.what()).find("attribute_mode traces") != std::string::npos;
  }
  check(threw, "a step in events mode is refused in words");

  // Case ids.
  LogFilterOptions picked;
  picked.keep_case_ids = {"c3", "c1", "zz"};
  check(picked.any(), "a case id list is a filter");
  check(ids(filter_event_log(log, picked)) == std::vector<std::string>{"c1", "c3"},
        "keep case ids in log order");
  LogFilterOptions dropped;
  dropped.remove_case_ids = {"c2"};
  check(ids(filter_event_log(log, dropped)) == std::vector<std::string>{"c1", "c3", "c4"},
        "remove case ids");
  auto moved = log;
  check(ids(filter_event_log(std::move(moved), picked)) == std::vector<std::string>{"c1", "c3"},
        "keep case ids on a log given up");

  // Request fields.
  const auto params = parse_mine_params(fields({{"attribute_key", "team"},
                                                {"keep_attribute_values_json", "[\"North\"]"},
                                                {"attribute_mode", "traces"},
                                                {"attribute_activity", "Approve"},
                                                {"keep_case_ids_json", "[\"c1\",\"a, b\"]"},
                                                {"remove_case_ids", "c9"}}));
  check(params.filter.attribute_activity == "Approve", "attribute_activity is read");
  check(params.filter.keep_case_ids == std::vector<std::string>{"c1", "a, b"}, "keep_case_ids_json is read");
  check(params.filter.remove_case_ids == std::vector<std::string>{"c9"}, "remove_case_ids is read");
  // c1 is the only kept id, and its Approve was South.
  check(ids(filter_event_log(log, params.filter)).empty(), "request filter: c1 had South on Approve");

  if (failures != 0) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LM-C17 tests passed\n";
  return 0;
}
