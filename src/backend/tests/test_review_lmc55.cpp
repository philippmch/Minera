// Round LM-C55: more columns' values on whole cases.
//
// The attribute filter holds one column, so a search of two columns
// ("Category: VPN Priority: P1"), a step left out after a category was kept,
// or a second column kept from Cases by attribute went by case id: right on
// the log it was set on, but a saved filter set or the filters carried to next
// month's export kept ids the next log does not have.
// LogFilterOptions::attribute_conditions (the request's
// attribute_conditions_json, [column, step or "", "keep" or "remove", value,
// ...] arrays) adds conditions of their own, each read as the attribute
// filter in traces mode reads its column, all of them met, beside the
// attribute filter; whole_case_filter tests them on a case as it stands.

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

// Each step as (activity, category, priority); empty values leave the cell out.
Trace trace_of(const std::string& id, const std::vector<std::vector<std::string>>& steps) {
  Trace trace;
  trace.case_id = id;
  int hour = 10;
  for (const auto& step : steps) {
    Event event;
    event.case_id = id;
    event.activity = step[0];
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = "2025-02-18T" + std::to_string(hour++) + ":00:00";
    if (!step[1].empty()) event.attributes.push_back(text("Category", step[1]));
    if (!step[2].empty()) event.attributes.push_back(text("Priority", step[2]));
    trace.events.push_back(std::move(event));
  }
  return trace;
}

EventLog sample_log() {
  EventLog log;
  log.traces.push_back(trace_of("1", {{"Created", "VPN", "P1"}, {"Resolved", "VPN", "P1"}}));
  log.traces.push_back(trace_of("2", {{"Created", "VPN", "P3"}, {"Reopened", "VPN", "P3"}, {"Resolved", "VPN", "P3"}}));
  log.traces.push_back(trace_of("3", {{"Created", "Email", "P1"}, {"Resolved", "Email", "P1"}}));
  log.traces.push_back(trace_of("4", {{"Created", "VPN", "P1"}, {"Reopened", "VPN", "P2"}, {"Resolved", "VPN", "P2"}}));
  log.traces.push_back(trace_of("5", {{"Created", "", ""}}));
  return log;
}

using Ids = std::vector<std::string>;

Ids ids(const EventLog& log) {
  Ids out;
  for (const auto& trace : log.traces) out.push_back(trace.case_id);
  return out;
}

Ids through(const EventLog& log, const LogFilterOptions& options) {
  const auto test = whole_case_filter(options);
  if (!test) return {"(no test)"};
  Ids out;
  for (const auto& trace : log.traces)
    if (test(trace)) out.push_back(trace.case_id);
  return out;
}

AttributeCondition condition(const std::string& key, std::vector<std::string> keep, std::vector<std::string> remove = {}, const std::string& activity = "") {
  AttributeCondition out;
  out.key = key;
  out.keep_values = std::move(keep);
  out.remove_values = std::move(remove);
  out.activity = activity;
  return out;
}

FieldLookup fields(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::string {
    const auto it = values.find(std::string(name));
    return it == values.end() ? std::string{} : it->second;
  };
}

template <typename F>
std::string refusal(F&& call) {
  try {
    call();
  } catch (const std::invalid_argument& error) {
    return error.what();
  }
  return {};
}

}  // namespace

int main() {
  const auto log = sample_log();

  // "Category: VPN Priority: P1": the attribute filter holds Category, a condition Priority.
  LogFilterOptions both;
  both.attribute_key = "Category";
  both.attribute_mode = AttributeFilterMode::traces;
  both.keep_attribute_values = {"VPN"};
  both.attribute_conditions = {condition("Priority", {"P1"})};
  check(both.any(), "a condition is a filter");
  check(ids(filter_event_log(log, both)) == (Ids{"1", "4"}), "VPN and P1 on some event: cases 1 and 4");
  check(filter_event_log(log, both).traces[1].events.size() == 3, "the kept case is whole");
  check(through(log, both) == (Ids{"1", "4"}), "the whole-case test keeps the same cases");

  // Two conditions alone, one leaving out: VPN cases without a reopen.
  LogFilterOptions without;
  without.attribute_conditions = {condition("Category", {"VPN"}), condition("concept:name", {}, {"Reopened"})};
  check(ids(filter_event_log(log, without)) == (Ids{"1"}), "VPN, Reopened left out: case 1");
  check(through(log, without) == (Ids{"1"}), "the whole-case test agrees");

  // A condition on one step's events: P1 when created.
  LogFilterOptions on_step;
  on_step.attribute_conditions = {condition("Priority", {"P2"}, {}, "Reopened")};
  check(ids(filter_event_log(log, on_step)) == (Ids{"4"}), "P2 on Reopened");
  on_step.attribute_conditions = {condition("Priority", {"P1"}, {}, "Resolved")};
  check(ids(filter_event_log(log, on_step)) == (Ids{"1", "3"}), "P1 on Resolved: not case 4 (P2 by then)");

  // Keep and leave out in one condition, the resource column, a case without the column.
  LogFilterOptions mixed;
  mixed.attribute_conditions = {condition("Priority", {"P1", "P3"}, {"P2"})};
  check(ids(filter_event_log(log, mixed)) == (Ids{"1", "2", "3"}), "P1 or P3, P2 left out");
  LogFilterOptions removed;
  removed.attribute_conditions = {condition("Category", {}, {"VPN"})};
  check(ids(filter_event_log(log, removed)) == (Ids{"3", "5"}), "VPN left out keeps the case without a category");

  // A case attribute (an XES trace attribute) under its "case:" name.
  EventLog with_channel = log;
  with_channel.traces[0].attributes.push_back(text("Channel", "Phone"));
  with_channel.traces[3].attributes.push_back(text("Channel", "Portal"));
  LogFilterOptions channel;
  channel.attribute_conditions = {condition("case:Channel", {"Phone"})};
  check(ids(filter_event_log(with_channel, channel)) == (Ids{"1"}), "the case attribute through case:");
  channel.attribute_conditions = {condition("case:Channel", {}, {"Phone"})};
  check(ids(filter_event_log(with_channel, channel)) == (Ids{"2", "3", "4", "5"}), "the case attribute left out");
  check(through(with_channel, channel) == (Ids{"2", "3", "4", "5"}), "the whole-case test agrees");

  // After the renames.
  EventLog messy = log;
  messy.traces[2].events[0].activity = "reopened";
  LogFilterOptions renamed;
  renamed.rename_activities = {{"reopened", "Reopened"}};
  renamed.attribute_conditions = {condition("concept:name", {"Reopened"})};
  check(ids(filter_event_log(messy, renamed)) == (Ids{"2", "3", "4"}), "the renamed step counts");

  // On the projected trace: with Reopened dropped, the condition on it finds nothing.
  LogFilterOptions projected;
  projected.remove_activities = {"Reopened"};
  projected.attribute_conditions = {condition("concept:name", {"Reopened"})};
  check(ids(filter_event_log(log, projected)).empty(), "judged once the step is gone");
  check(through(log, projected) == (Ids{"(no test)"}), "no whole-case test with a step dropped");

  // The moving overload answers the same.
  EventLog moved = log;
  check(ids(filter_event_log(std::move(moved), both)) == (Ids{"1", "4"}), "a moved log");

  // Refused: no key, no values.
  LogFilterOptions bad;
  bad.attribute_conditions = {condition("", {"x"})};
  check(!refusal([&] { (void)filter_event_log(log, bad); }).empty(), "a condition without a column");
  check(through(log, bad) == (Ids{"(no test)"}), "no whole-case test for a refused condition");
  bad.attribute_conditions = {condition("Priority", {})};
  check(refusal([&] { (void)filter_event_log(log, bad); }).find("needs values") != std::string::npos, "a condition without values");

  // The request.
  const auto params = parse_mine_params(fields({{"attribute_conditions_json",
      R"([["Priority","","keep","P1","P2"],["concept:name","","remove","Reopened"],["Team","Approve","keep","North, East"]])"}}));
  const auto& read = params.filter.attribute_conditions;
  check(read.size() == 3, "three conditions read");
  if (read.size() == 3) {
    check(read[0].key == "Priority" && read[0].keep_values == (Ids{"P1", "P2"}) && read[0].remove_values.empty() && read[0].activity.empty(), "kept values");
    check(read[1].key == "concept:name" && read[1].remove_values == (Ids{"Reopened"}) && read[1].keep_values.empty(), "left-out values");
    check(read[2].activity == "Approve" && read[2].keep_values == (Ids{"North, East"}), "a step, a comma in a value");
  }
  check(parse_mine_params(fields({})).filter.attribute_conditions.empty(), "none asked: no condition");
  const auto message = [](const std::string& json) {
    return refusal([&] { (void)parse_mine_params(fields({{"attribute_conditions_json", json}})); });
  };
  check(message(R"([["Priority","","keep"]])").find("attribute_conditions_json: expected") != std::string::npos, "no value: " + message(R"([["Priority","","keep"]])"));
  check(message(R"([["Priority","","both","P1"]])").find("attribute_conditions_json: expected") != std::string::npos, "neither keep nor remove");
  check(message(R"([["","","keep","P1"]])").find("needs a column") != std::string::npos, "no column");
  check(message(R"({"a":"b"})").find("attribute_conditions_json") != std::string::npos, "an object");

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "lmc55 attribute conditions: all checks passed\n";
  return 0;
}
