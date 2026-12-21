// Round LM-C45: values of other columns renamed or merged before the filters.
//
// Real logs write one value of a column several ways ("Nord", "nord",
// "Nord "), and Cases by attribute, the attribute filters and the case
// filters then count each spelling as another value.
// LogFilterOptions::rename_values (the request's rename_values_json,
// [column, old, new] triples) gives each text cell of that column holding an
// old value the new one, once (no chains), right after the resource renames:
// event cells, case attributes and a flat row's `case:` cells. Numbers,
// dates, nulls, lists and the case id/step/resource cells are left alone. A
// (column, value) listed twice, or an empty column or value, is refused.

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

EventAttribute text(const std::string& key, const std::string& value) {
  EventAttribute cell;
  cell.key = key;
  cell.value = value;
  return cell;
}

// Each step as (activity, region); the case carries a "Kanal" attribute.
Trace trace_of(const std::string& id, const std::string& channel, const std::vector<std::pair<std::string, std::string>>& steps) {
  Trace trace;
  trace.case_id = id;
  trace.attributes.push_back(text("Kanal", channel));
  int hour = 8;
  for (const auto& [step, region] : steps) {
    Event event;
    event.case_id = id;
    event.activity = step;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = "2024-03-23T" + std::to_string(10 + hour++) + ":00:00";
    if (!region.empty()) event.attributes.push_back(text("Region", region));
    trace.events.push_back(std::move(event));
  }
  return trace;
}

const std::string* cell_of(const std::vector<EventAttribute>& cells, const std::string& key) {
  for (const auto& cell : cells)
    if (cell.key.str() == key) return &cell.value;
  return nullptr;
}

std::vector<std::string> regions_of(const Trace& trace) {
  std::vector<std::string> regions;
  for (const auto& event : trace.events) {
    const auto* value = cell_of(event.attributes, "Region");
    regions.push_back(value ? *value : "-");
  }
  return regions;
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

using Texts = std::vector<std::string>;
using Rename = LogFilterOptions::ValueRename;

std::size_t events_in(const EventLog& log) {
  std::size_t events = 0;
  for (const auto& trace : log.traces) events += trace.events.size();
  return events;
}

}  // namespace

int main() {
  EventLog log;
  log.traces.push_back(trace_of("A1", "Web", {{"Auftrag", "Nord"}, {"Versand", "nord"}}));
  log.traces.push_back(trace_of("A2", "web", {{"Auftrag", "Nord "}, {"Versand", ""}}));
  log.traces.push_back(trace_of("A3", "Telefon", {{"Auftrag", "Süd"}}));

  LogFilterOptions options;
  check(!options.any(), "no renames: no filter");
  options.rename_values = {Rename{"Region", "nord", "Nord"}, Rename{"Region", "Nord ", "Nord"}, Rename{"Kanal", "web", "Web"}};
  check(options.any(), "value renames are a filter");
  const auto renamed = filter_event_log(log, options);
  check(renamed.traces.size() == 3, "every case stays");
  check(regions_of(renamed.traces[0]) == Texts{"Nord", "Nord"}, "A1's two spellings are one value");
  check(regions_of(renamed.traces[1]) == Texts{"Nord", "-"}, "an event without the column stays without it");
  check(regions_of(renamed.traces[2]) == Texts{"Süd"}, "other values stay");
  check(*cell_of(renamed.traces[1].attributes, "Kanal") == "Web", "a case attribute is renamed");
  check(*cell_of(renamed.traces[2].attributes, "Kanal") == "Telefon", "another case attribute value stays");
  check(regions_of(log.traces[0])[1] == "nord", "the log itself is left as it was");
  // The renames are column-bound: "web" in another column stays.
  EventLog other = log;
  other.traces[0].events[0].attributes.push_back(text("Notiz", "web"));
  const auto bound = filter_event_log(other, options);
  check(*cell_of(bound.traces[0].events[0].attributes, "Notiz") == "web", "a value in another column keeps its text");

  // The attribute filters match the new values.
  auto keep = options;
  keep.attribute_key = "Region";
  keep.keep_attribute_values = {"Nord"};
  keep.attribute_mode = AttributeFilterMode::traces;
  check(filter_event_log(log, keep).traces.size() == 2, "keeping Nord keeps the cases of every spelling");
  auto by_case = options;
  by_case.case_attribute_key = "Kanal";
  by_case.keep_case_attribute_values = {"Web"};
  check(filter_event_log(log, by_case).traces.size() == 2, "keeping the case value Web keeps both spellings' cases");
  auto drop = options;
  drop.attribute_key = "Region";
  drop.remove_attribute_values = {"Nord"};
  drop.attribute_mode = AttributeFilterMode::events;
  check(events_in(filter_event_log(log, drop)) == 2, "dropping Nord's events drops every spelling");

  // A log given up to the filter is renamed in place.
  const auto moved = filter_event_log(EventLog(log), options);
  check(regions_of(moved.traces[0]) == regions_of(renamed.traces[0]), "the same on a moved log");

  // No chains: a swap swaps.
  LogFilterOptions swap;
  swap.rename_values = {Rename{"Region", "Nord", "Süd"}, Rename{"Region", "Süd", "Nord"}};
  const auto swapped = filter_event_log(log, swap);
  check(regions_of(swapped.traces[0])[0] == "Süd" && regions_of(swapped.traces[2])[0] == "Nord", "a swap swaps");

  // Numbers, dates, nulls, lists and the first-class cells keep their own text.
  EventLog typed = log;
  auto& cells = typed.traces[0].events[0].attributes;
  EventAttribute number = text("Region", "nord");
  number.kind = AttributeKind::kInt;
  cells.push_back(number);
  EventAttribute null_cell = text("Region", "nord");
  null_cell.is_null = true;
  cells.push_back(null_cell);
  EventAttribute list = text("Region", "nord");
  list.container = AttributeContainerKind::kList;
  cells.push_back(list);
  EventAttribute role = text("Region", "nord");
  role.first_class_role = FirstClassAttributeRole::kResource;
  cells.push_back(role);
  const auto kept_typed = filter_event_log(typed, options);
  const auto& after = kept_typed.traces[0].events[0].attributes;
  check(after.size() == 5 && after[0].value == "Nord", "the text cell is renamed");
  for (std::size_t index = 1; index < after.size(); ++index)
    check(after[index].value == "nord", "a cell that is not plain text keeps its text (" + std::to_string(index) + ")");
  // A flat row's own case cells are renamed too, the shared list copied.
  EventLog rows = log;
  rows.traces[1].events[0].case_row_attributes = std::vector<EventAttribute>{text("Kanal", "web")};
  rows.traces[1].events[1].case_row_attributes = rows.traces[1].events[0].case_row_attributes;
  const auto renamed_rows = filter_event_log(rows, options);
  check(renamed_rows.traces[1].events[0].case_row_attributes[0].value == "Web" &&
            renamed_rows.traces[1].events[1].case_row_attributes[0].value == "Web",
        "a flat row's case cells are renamed");
  check(rows.traces[1].events[0].case_row_attributes[0].value == "web", "the shared list itself is left as it was");

  // Steps, resources and values renamed together.
  LogFilterOptions all = options;
  all.rename_activities = {{"Versand", "Ship"}};
  const auto together = filter_event_log(log, all);
  check(together.traces[0].events[1].activity == "Ship" && regions_of(together.traces[0])[1] == "Nord", "every rename applies");

  // Refused: a value listed twice for a column, an empty column or value.
  LogFilterOptions twice;
  twice.rename_values = {Rename{"Region", "nord", "Nord"}, Rename{"Region", "nord", "Süd"}};
  check(refuses([&] { (void)filter_event_log(log, twice); }), "a value listed twice");
  LogFilterOptions apart;
  apart.rename_values = {Rename{"Region", "web", "Web"}, Rename{"Kanal", "web", "Web"}};
  check(!refuses([&] { (void)filter_event_log(log, apart); }), "one value in two columns is two renames");
  LogFilterOptions empty;
  empty.rename_values = {Rename{"Region", "nord", ""}};
  check(refuses([&] { (void)filter_event_log(log, empty); }), "an empty new value");
  LogFilterOptions unnamed;
  unnamed.rename_values = {Rename{"", "nord", "Nord"}};
  check(refuses([&] { (void)filter_event_log(log, unnamed); }), "no column");

  // The request.
  const auto params = parse_mine_params(fields({{"rename_values_json", R"([["Region","nord","Nord"],["Kunde","Meier, Hans","Hans Meier"]])"}}));
  check((params.filter.rename_values == std::vector<Rename>{{"Region", "nord", "Nord"}, {"Kunde", "Meier, Hans", "Hans Meier"}}),
        "the request's triples, commas in values kept");
  check(params.filter.rename_resources.empty() && params.filter.rename_activities.empty(), "value triples are not step or resource pairs");
  check(parse_mine_params(fields({})).filter.rename_values.empty(), "no triples: no renames");
  const auto message = [](const std::string& json) {
    try {
      (void)parse_mine_params(fields({{"rename_values_json", json}}));
    } catch (const std::invalid_argument& error) {
      return std::string(error.what());
    }
    return std::string();
  };
  check(message(R"([["Region","nord"]])").find("rename_values_json: expected a JSON array of [column, old value, new value] triples") != std::string::npos,
        "a pair: " + message(R"([["Region","nord"]])"));
  check(message(R"([["Region","a","b"],["Region","a","c"]])").find("\"a\" in Region is named twice") != std::string::npos, "a value twice");
  check(message(R"([["Region","a","b"],["Kanal","a","c"]])").empty(), "one value in two columns");
  check(message(R"([["Region","a",""]])").find("a value's old and new text must not be empty") != std::string::npos, "an empty value");
  check(message(R"([["","a","b"]])").find("a column must be named") != std::string::npos, "no column");
  check(message(R"({"a":"b"})").find("rename_values_json") != std::string::npos, "an object");

  if (failures) return 1;
  std::cout << "review LM-C45 tests passed\n";
  return 0;
}
