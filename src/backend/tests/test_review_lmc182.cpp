// Round LM-C182: a value filter made on one log, used on another that holds
// the column in the other place.
//
// - with_columns_found names a column of the events that a log holds on its
//   cases only "case:<column>", and the other way round, in the attribute
//   filter, the case attribute filter, further conditions and numbers:
//   "origin is Turkey" kept from a table and applied to the XES export of the
//   same process kept nothing, and leaving it out left nothing out.
// - A filter whose column is where it says, or nowhere, stays as it is.

#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/log_filter.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <functional>
#include <iostream>
#include <sstream>
#include <string>

namespace {

int failures = 0;
void check(const std::string& got, const std::string& wanted, const std::string& what) {
  if (got == wanted) return;
  ++failures;
  std::cerr << "FAIL: " << what << ": got '" << got << "', wanted '" << wanted << "'\n";
}

std::string trace(const std::string& id, const std::string& on_case, const std::string& second) {
  return "<trace><string key=\"concept:name\" value=\"" + id + "\"/>" + on_case +
         "<event><string key=\"concept:name\" value=\"Lodged\"/><string key=\"desk\" value=\"" + id + "\"/>"
         "<date key=\"time:timestamp\" value=\"2026-03-02T08:00:00+00:00\"/></event>"
         "<event><string key=\"concept:name\" value=\"" + second + "\"/>"
         "<date key=\"time:timestamp\" value=\"2026-03-02T09:00:00+00:00\"/></event></trace>";
}

std::string origin(const std::string& country, const std::string& euros) {
  return "<string key=\"origin\" value=\"" + country + "\"/><int key=\"value_eur\" value=\"" + euros + "\"/>";
}

std::string cases(const minera::EventLog& log) {
  std::string out;
  for (const auto& item : log.traces) out += (out.empty() ? "" : " ") + item.case_id + ":" + std::to_string(item.events.size());
  return out;
}

using Set = std::function<void(minera::LogFilterOptions&)>;

}  // namespace

int main() {
  using minera::AttributeFilterMode;
  using minera::LogFilterOptions;
  std::istringstream xes("<?xml version=\"1.0\"?><log>" + trace("a", origin("Turkey", "12000"), "Inspected") +
                         trace("b", origin("China", "300"), "Inspected") + trace("c", origin("Turkey", "90"), "Released") +
                         trace("d", "", "Released") + "</log>");
  const auto on_cases = minera::import_xes_event_log(xes);
  std::istringstream csv(
      "case_id,activity,timestamp,origin,value_eur\n"
      "a,Lodged,2026-03-02T08:00:00Z,Turkey,12000\na,Inspected,2026-03-02T09:00:00Z,Turkey,12000\n"
      "b,Lodged,2026-03-02T08:00:00Z,China,300\nb,Inspected,2026-03-02T09:00:00Z,China,300\n"
      "c,Lodged,2026-03-02T08:00:00Z,Turkey,90\nc,Released,2026-03-02T09:00:00Z,Turkey,90\n"
      "d,Lodged,2026-03-02T08:00:00Z,,\nd,Released,2026-03-02T09:00:00Z,,\n");
  const auto on_events = minera::import_csv_event_log(csv);

  const auto both = [&](const std::string& what, const std::string& wanted, const Set& set) {
    LogFilterOptions options;
    set(options);
    for (const auto* log : {&on_cases, &on_events}) {
      const auto found = minera::with_columns_found(*log, options);
      const std::string where = what + (log == &on_cases ? ", kept on the case" : ", kept on the events");
      check(cases(minera::filter_event_log(*log, found)), wanted, where);
      // The test of whole cases a Keep of the app copies by, where there is one, says the same.
      if (const auto keeps = minera::whole_case_filter(found)) {
        std::string kept;
        for (const auto& item : log->traces)
          if (keeps(item)) kept += (kept.empty() ? "" : " ") + item.case_id + ":" + std::to_string(item.events.size());
        check(kept, wanted, where + ", case by case");
      }
    }
  };
  for (const std::string key : {"origin", "case:origin"}) {
    both(key + " in whole cases", "a:2 c:2", [&](LogFilterOptions& o) {
      o.attribute_key = key; o.keep_attribute_values = {"Turkey"}; o.attribute_mode = AttributeFilterMode::traces; });
    both(key + " left out of whole cases", "b:2 d:2", [&](LogFilterOptions& o) {
      o.attribute_key = key; o.remove_attribute_values = {"Turkey"}; o.attribute_mode = AttributeFilterMode::traces; });
    both(key + " in events", "a:2 c:2", [&](LogFilterOptions& o) {
      o.attribute_key = key; o.keep_attribute_values = {"Turkey"}; o.attribute_mode = AttributeFilterMode::events; });
    both(key + " at a step", "a:2", [&](LogFilterOptions& o) {
      o.attribute_conditions = {{key, {"Turkey"}, {}, "Inspected"}}; });
    both(key + " as a condition left out", "b:2 d:2", [&](LogFilterOptions& o) {
      o.attribute_conditions = {{key, {}, {"Turkey"}, ""}}; });
    both(key + " of the case", "b:2", [&](LogFilterOptions& o) {
      o.case_attribute_key = key; o.keep_case_attribute_values = {"China"}; });
    both(key + " of the case left out", "a:2 c:2 d:2", [&](LogFilterOptions& o) {
      o.case_attribute_key = key; o.remove_case_attribute_values = {"China"}; });
  }
  for (const std::string key : {"value_eur", "case:value_eur"})
    for (const auto mode : {AttributeFilterMode::traces, AttributeFilterMode::events})
      both(key + " of 200 or more", "a:2 b:2", [&](LogFilterOptions& o) {
        minera::NumericAttributeFilterOptions numeric;
        numeric.attribute_key = key;
        numeric.min_value = 200;
        numeric.mode = mode;
        o.numeric_attribute = numeric; });

  // A column that is where the filter says, the first-class ones and one nowhere stay as named.
  LogFilterOptions options;
  for (const std::string key : {"desk", "case:origin", "concept:name", "case:concept:name", "org:resource", "colour", "case:colour"}) {
    options.attribute_key = key;
    check(minera::with_columns_found(on_cases, options).attribute_key, key, key + " stays");
  }
  options.attribute_key = "origin";
  options.keep_attribute_values = {"Turkey"};
  options.attribute_mode = AttributeFilterMode::traces;
  check(cases(minera::filter_event_log(on_cases, options)), "", "the filter itself reads the place named");

  if (failures) return 1;
  std::cout << "round LM-C182 checks passed\n";
  return 0;
}
