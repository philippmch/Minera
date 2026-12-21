// Round LM-C44: resources renamed or merged before every other filter.
//
// Real logs write one person several ways ("Huber", "huber", "Huber "), and
// the Resources view, the handover network and the resource filters then
// count each spelling as someone else. LogFilterOptions::rename_resources
// (the request's rename_resources_json, [old, new] pairs) gives each event
// whose resource is an old name the new one, once (no chains), right after
// the step renames, so the resource filters see the new names; the typed XES
// resource cell becomes that text; an event without a resource is left
// alone. A name listed twice, or an empty name, is refused.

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

// Each step as (activity, resource); an empty resource is no resource.
Trace trace_of(const std::string& id, const std::vector<std::pair<std::string, std::string>>& steps) {
  Trace trace;
  trace.case_id = id;
  int hour = 8;
  for (const auto& [step, resource] : steps) {
    Event event;
    event.case_id = id;
    event.activity = step;
    event.activity_state = FirstClassAttributeState::kPresent;
    if (!resource.empty()) {
      event.resource = resource;
      event.resource_state = FirstClassAttributeState::kPresent;
    }
    event.timestamp = "2024-03-23T" + std::to_string(10 + hour++) + ":00:00";
    trace.events.push_back(std::move(event));
  }
  return trace;
}

std::vector<std::string> people_of(const Trace& trace) {
  std::vector<std::string> people;
  for (const auto& event : trace.events) people.push_back(event.has_resource() ? event.resource : "-");
  return people;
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

using People = std::vector<std::string>;
using Pairs = std::vector<std::pair<std::string, std::string>>;

}  // namespace

int main() {
  EventLog log;
  log.traces.push_back(trace_of("P1", {{"Aufnahme", "Huber"}, {"Prüfung", "huber"}, {"Freigabe", "Meier"}}));
  log.traces.push_back(trace_of("P2", {{"Aufnahme", "Huber "}, {"Prüfung", ""}, {"Freigabe", "Meier"}}));
  log.traces.push_back(trace_of("P3", {{"Aufnahme", "Schmid"}}));

  LogFilterOptions options;
  check(!options.any(), "no renames: no filter");
  options.rename_resources = {{"huber", "Huber"}, {"Huber ", "Huber"}};
  check(options.any(), "resource renames are a filter");
  const auto renamed = filter_event_log(log, options);
  check(renamed.traces.size() == 3, "every case stays");
  check(people_of(renamed.traces[0]) == People{"Huber", "Huber", "Meier"}, "P1's two spellings are one person");
  check(people_of(renamed.traces[1]) == People{"Huber", "-", "Meier"}, "an event without a resource stays without one");
  check(!renamed.traces[1].events[1].has_resource(), "no resource is given to an event without one");
  check(people_of(log.traces[0])[1] == "huber", "the log itself is left as it was");

  // The resource filters match the new names.
  auto keep = options;
  keep.keep_resources = {"Huber"};
  const auto kept = filter_event_log(log, keep);
  std::size_t events = 0;
  for (const auto& trace : kept.traces) events += trace.events.size();
  check(events == 3, "keeping Huber keeps all three spellings' events: " + std::to_string(events));
  auto drop = options;
  drop.remove_resources = {"Huber"};
  const auto dropped = filter_event_log(log, drop);
  for (const auto& trace : dropped.traces)
    for (const auto& event : trace.events) check(event.resource != "Huber" && event.resource != "huber", "Huber dropped in every spelling");

  // A log given up to the filter is renamed in place.
  const auto moved = filter_event_log(EventLog(log), options);
  check(people_of(moved.traces[0]) == people_of(renamed.traces[0]), "the same on a moved log");

  // No chains: a swap swaps.
  LogFilterOptions swap;
  swap.rename_resources = {{"Meier", "Schmid"}, {"Schmid", "Meier"}};
  const auto swapped = filter_event_log(log, swap);
  check(people_of(swapped.traces[0])[2] == "Schmid" && people_of(swapped.traces[2])[0] == "Meier", "a swap swaps");

  // Step and resource renames together.
  LogFilterOptions both = options;
  both.rename_activities = {{"Prüfung", "Check"}};
  const auto together = filter_event_log(log, both);
  check(together.traces[0].events[1].activity == "Check" && together.traces[0].events[1].resource == "Huber", "both renames apply");

  // A typed XES resource cell becomes the new name's text.
  EventLog typed = log;
  EventAttribute attribute;
  attribute.key = "org:resource";
  attribute.value = "huber";
  typed.traces[0].events[1].resource_attribute = attribute;
  const auto retyped = filter_event_log(typed, options);
  const auto& cell = retyped.traces[0].events[1];
  check(cell.resource == "Huber" && cell.resource_attribute && cell.resource_attribute->value == "Huber" &&
            cell.resource_attribute->key == "org:resource",
        "the typed resource cell takes the new name under its own key");

  // Refused: a name listed twice, an empty name.
  LogFilterOptions twice;
  twice.rename_resources = {{"huber", "Huber"}, {"huber", "Meier"}};
  check(refuses([&] { (void)filter_event_log(log, twice); }), "a name listed twice");
  LogFilterOptions empty;
  empty.rename_resources = {{"huber", ""}};
  check(refuses([&] { (void)filter_event_log(log, empty); }), "an empty new name");

  // The request.
  const auto params = parse_mine_params(fields({{"rename_resources_json", R"([["huber","Huber"],["Huber, Anna","Anna Huber"]])"}}));
  check((params.filter.rename_resources == Pairs{{"huber", "Huber"}, {"Huber, Anna", "Anna Huber"}}), "the request's pairs, commas in names kept");
  check(params.filter.rename_activities.empty(), "resource pairs are not step pairs");
  const auto steps = parse_mine_params(fields({{"rename_activities_json", R"([["a","b"]])"}}));
  check(steps.filter.rename_resources.empty() && steps.filter.rename_activities.size() == 1, "step pairs are not resource pairs");
  check(parse_mine_params(fields({})).filter.rename_resources.empty(), "no pairs: no renames");
  const auto message = [](const std::string& json) {
    try {
      (void)parse_mine_params(fields({{"rename_resources_json", json}}));
    } catch (const std::invalid_argument& error) {
      return std::string(error.what());
    }
    return std::string();
  };
  check(message(R"([["a"]])").find("rename_resources_json: expected a JSON array of [old name, new name] pairs") != std::string::npos, "a pair of one: " + message(R"([["a"]])"));
  check(message(R"([["a","b"],["a","c"]])").find("\"a\" is named twice") != std::string::npos, "a name twice");
  check(message(R"([["a",""]])").find("a resource's old and new name must not be empty") != std::string::npos, "an empty name: " + message(R"([["a",""]])"));
  check(message(R"({"a":"b"})").find("rename_resources_json") != std::string::npos, "an object");
  try {
    (void)parse_mine_params(fields({{"rename_activities_json", R"([["a",""]])"}}));
    check(false, "an empty step name refused");
  } catch (const std::invalid_argument& error) {
    check(std::string(error.what()).find("rename_activities_json: a step's old and new name must not be empty") != std::string::npos,
          std::string("the step message stays: ") + error.what());
  }

  if (failures) return 1;
  std::cout << "review LM-C44 tests passed\n";
  return 0;
}
