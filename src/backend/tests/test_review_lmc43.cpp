// Round LM-C43: steps renamed or merged before every other filter.
//
// Real logs write one step several ways ("Prüfung", "Pruefung", "prüfung")
// or split one step the analyst wants as one ("Reminder 1", "Reminder 2").
// LogFilterOptions::rename_activities (the request's rename_activities_json,
// [old, new] pairs) gives each event whose activity is an old name the new
// one, once (no chains), right after the status names, so every other
// filter sees the new names; the typed activity cell of an XES event becomes
// that text. A name listed twice, or an empty name, is refused.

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

Trace trace_of(const std::string& id, const std::vector<std::string>& steps) {
  Trace trace;
  trace.case_id = id;
  int hour = 8;
  for (const auto& step : steps) {
    Event event;
    event.case_id = id;
    event.activity = step;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = "2024-03-23T" + std::to_string(10 + hour++) + ":00:00";
    trace.events.push_back(std::move(event));
  }
  return trace;
}

std::vector<std::string> steps_of(const Trace& trace) {
  std::vector<std::string> steps;
  for (const auto& event : trace.events) steps.push_back(event.activity);
  return steps;
}

FieldLookup fields(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::string {
    const auto it = values.find(std::string(name));
    return it == values.end() ? std::string{} : it->second;
  };
}

template <typename F>
bool refuses(F&& call) {
  try {
    call();
  } catch (const std::invalid_argument&) {
    return true;
  }
  return false;
}

using Steps = std::vector<std::string>;

}  // namespace

int main() {
  EventLog log;
  log.traces.push_back(trace_of("P1", {"Aufnahme", "Prüfung", "Reminder 1"}));
  log.traces.push_back(trace_of("P2", {"Aufnahme", "Pruefung", "Reminder 1", "Reminder 2"}));

  LogFilterOptions options;
  check(!options.any(), "no renames: no filter");
  options.rename_activities = {{"Pruefung", "Prüfung"}, {"Reminder 1", "Reminder"}, {"Reminder 2", "Reminder"}};
  check(options.any(), "renames are a filter");
  auto renamed = filter_event_log(log, options);
  check(renamed.traces.size() == 2, "every case stays");
  check(steps_of(renamed.traces[0]) == Steps{"Aufnahme", "Prüfung", "Reminder"}, "P1 renamed");
  check(steps_of(renamed.traces[1]) == Steps{"Aufnahme", "Prüfung", "Reminder", "Reminder"}, "P2's two reminders are one step");
  check(steps_of(log.traces[1])[1] == "Pruefung", "the log itself is left as it was");

  // The other filters match the new names.
  auto dropped = options;
  dropped.remove_activities = {"Reminder"};
  const auto without = filter_event_log(log, dropped);
  check(steps_of(without.traces[1]) == Steps{"Aufnahme", "Prüfung"}, "dropping Reminder drops both spellings");
  auto rework = options;
  rework.rework_activity = "Reminder";
  rework.rework_min_occurrences = 2;
  const auto repeated = filter_event_log(log, rework);
  check(repeated.traces.size() == 1 && repeated.traces[0].case_id == "P2", "Reminder twice: P2 only");

  // A log given up to the filter is renamed in place.
  auto moved = filter_event_log(EventLog(log), options);
  check(steps_of(moved.traces[1]) == steps_of(renamed.traces[1]), "the same on a moved log");

  // No chains: a swap swaps.
  LogFilterOptions swap;
  swap.rename_activities = {{"Reminder 1", "Reminder 2"}, {"Reminder 2", "Reminder 1"}};
  check(steps_of(filter_event_log(log, swap).traces[1]) == Steps{"Aufnahme", "Pruefung", "Reminder 2", "Reminder 1"}, "a swap swaps");

  // After the status names: "A+start" renamed as such.
  EventLog statuses;
  statuses.traces.push_back(trace_of("S1", {"Accepted", "Accepted"}));
  statuses.traces[0].events[0].lifecycle = "In Progress";
  statuses.traces[0].events[1].lifecycle = "Wait - User";
  LogFilterOptions named;
  named.activity_with_lifecycle = true;
  named.rename_activities = {{"Accepted+Wait - User", "Accepted+Waiting"}};
  check(steps_of(filter_event_log(statuses, named).traces[0]) == Steps{"Accepted+In Progress", "Accepted+Waiting"},
        "a status name renamed");

  // A typed XES activity cell becomes the new name's text.
  EventLog typed = log;
  auto& cell = typed.traces[1].events[1];
  EventAttribute attribute;
  attribute.key = "concept:name";
  attribute.value = "Pruefung";
  cell.activity_attribute = attribute;
  const auto retyped = filter_event_log(typed, options);
  const auto& renamed_cell = retyped.traces[1].events[1];
  check(renamed_cell.activity == "Prüfung" && renamed_cell.activity_attribute && renamed_cell.activity_attribute->value == "Prüfung",
        "the typed activity cell takes the new name");

  // Refused: a name listed twice, an empty name.
  LogFilterOptions twice;
  twice.rename_activities = {{"Pruefung", "Prüfung"}, {"Pruefung", "Check"}};
  check(refuses([&] { (void)filter_event_log(log, twice); }), "a name listed twice");
  LogFilterOptions empty;
  empty.rename_activities = {{"Pruefung", ""}};
  check(refuses([&] { (void)filter_event_log(log, empty); }), "an empty new name");

  // The request.
  const auto params = parse_mine_params(fields({{"rename_activities_json", R"([["Pruefung","Prüfung"],["A, B","C"]])"}}));
  check((params.filter.rename_activities == std::vector<std::pair<std::string, std::string>>{{"Pruefung", "Prüfung"}, {"A, B", "C"}}),
        "the request's pairs, commas in names kept");
  check(parse_mine_params(fields({})).filter.rename_activities.empty(), "no pairs: no renames");
  check(refuses([&] { (void)parse_mine_params(fields({{"rename_activities_json", R"([["a"]])"}})); }), "a pair of one");
  check(refuses([&] { (void)parse_mine_params(fields({{"rename_activities_json", R"([["a","b"],["a","c"]])"}})); }), "a name twice");
  check(refuses([&] { (void)parse_mine_params(fields({{"rename_activities_json", R"([["a",""]])"}})); }), "an empty name");
  check(refuses([&] { (void)parse_mine_params(fields({{"rename_activities_json", R"({"a":"b"})"}})); }), "an object");

  if (failures) return 1;
  std::cout << "review LM-C43 tests passed\n";
  return 0;
}
