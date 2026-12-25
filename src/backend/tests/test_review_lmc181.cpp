// Round LM-C181: cases filtered by a number an XES file keeps on the case.
//
// - filter_event_log in traces mode reads the number on the case where none of
//   its events has one of that name: "pages of 200 or more" kept nothing, and
//   leaving them out left nothing out.
// - A number on the events still goes before one on the case, a case without
//   either is only ever left in by leaving out, and events mode and
//   filter_numeric_attribute read events only, as the reference does.

#include "minera/event_log.hpp"
#include "minera/log_filter.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <iostream>
#include <optional>
#include <sstream>
#include <string>

namespace {

int failures = 0;
void check(const std::string& got, const std::string& wanted, const std::string& what) {
  if (got == wanted) return;
  ++failures;
  std::cerr << "FAIL: " << what << ": got '" << got << "', wanted '" << wanted << "'\n";
}

std::string trace(const std::string& id, const std::string& on_case, const std::string& on_event) {
  return "<trace><string key=\"concept:name\" value=\"" + id + "\"/>" + on_case +
         "<event><string key=\"concept:name\" value=\"Print\"/>" + on_event +
         "<date key=\"time:timestamp\" value=\"2026-03-02T08:00:00+00:00\"/></event>"
         "<event><string key=\"concept:name\" value=\"Bind\"/>"
         "<date key=\"time:timestamp\" value=\"2026-03-02T09:00:00+00:00\"/></event></trace>";
}

std::string cases(const minera::EventLog& log) {
  std::string out;
  for (const auto& item : log.traces) out += (out.empty() ? "" : " ") + item.case_id;
  return out;
}

}  // namespace

int main() {
  using minera::AttributeFilterMode;
  std::istringstream xes(
      "<?xml version=\"1.0\"?><log>" +
      trace("small", "<int key=\"pages\" value=\"16\"/>", "") +
      trace("limit", "<int key=\"pages\" value=\"200\"/>", "") +
      trace("large", "<float key=\"pages\" value=\"320.0\"/>", "") +
      trace("text", "<string key=\"pages\" value=\"many\"/>", "") + trace("none", "", "") +
      trace("event", "<int key=\"pages\" value=\"16\"/>", "<int key=\"pages\" value=\"240\"/>") + "</log>");
  const auto log = minera::import_xes_event_log(xes);
  const auto filtered = [&](const std::string& key, std::optional<double> min, std::optional<double> max,
                            bool positive, AttributeFilterMode mode = AttributeFilterMode::traces) {
    minera::NumericAttributeFilterOptions numeric;
    numeric.attribute_key = key;
    numeric.min_value = min;
    numeric.max_value = max;
    numeric.mode = mode;
    numeric.positive = positive;
    minera::LogFilterOptions options;
    options.numeric_attribute = numeric;
    return cases(minera::filter_event_log(log, options));
  };
  check(filtered("pages", 200, std::nullopt, true), "limit large event", "at least 200 kept");
  check(filtered("pages", 200, std::nullopt, false), "small text none", "at least 200 left out");
  check(filtered("pages", std::nullopt, 199, true), "small", "at most 199 kept");
  check(filtered("pages", 100, 300, true), "limit event", "between 100 and 300 kept");
  check(filtered("case:pages", 200, std::nullopt, true), "limit large", "the case's own column");
  check(filtered("weight", 1, std::nullopt, true), "", "a column no case has");
  check(filtered("pages", 200, std::nullopt, true, AttributeFilterMode::events), "event", "events mode reads events");

  minera::NumericAttributeFilterOptions reference;
  reference.attribute_key = "pages";
  reference.min_value = 200;
  reference.mode = AttributeFilterMode::traces;
  check(cases(minera::filter_numeric_attribute(log, reference)), "event", "the reference's filter reads events");

  if (failures) return 1;
  std::cout << "round LM-C181 checks passed\n";
  return 0;
}
