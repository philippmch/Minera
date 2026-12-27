// Round LM-C233: conditions on whole cases, combined.
//
// Every filter of a log had to hold at once and each came once: "the amount is
// over 10,000 or the customer is Nordia", "approved twice, or paid without an
// approval" could not be asked. LogFilterOptions::case_conditions
// (case_conditions_json) holds lines that must all be true of a case, each of
// one condition or of several of which one is enough. A line per kind is
// checked here against what filter_event_log keeps, and the test of a case as
// it stands (whole_case_filter) against the filter.

#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <functional>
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

using Ids = std::vector<std::string>;

struct Step {
  std::string name, time, who, amount, note, lifecycle;
};

EventAttribute attribute(const std::string& key, const std::string& value) {
  EventAttribute made;
  made.key = key;
  made.value = value;
  return made;
}

Trace trace_of(const std::string& id, const std::vector<Step>& steps, const std::string& region) {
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
    event.lifecycle = step.lifecycle;
    if (!step.amount.empty()) event.attributes.push_back(attribute("Amount", step.amount));
    if (!step.note.empty()) event.attributes.push_back(attribute("Note", step.note));
    trace.events.push_back(std::move(event));
  }
  return trace;
}

EventLog sample_log() {
  EventLog log;
  // Approved twice, over two days.
  log.traces.push_back(trace_of("twice", {{"Order", "2025-01-06T09:00:00", "Ann", "120", "", ""},
                                          {"Approve", "2025-01-06T10:00:00", "Bo", "120", "Größe geändert", ""},
                                          {"Approve", "2025-01-08T10:00:00", "Bo", "9000", "", ""},
                                          {"Pay", "2025-01-08T12:00:00", "Cy", "9000", "", ""}}, "Nord"));
  // Paid without an approval.
  log.traces.push_back(trace_of("skipped", {{"Order", "2025-01-06T09:00:00", "Ann", "20000", "", ""},
                                            {"Pay", "2025-01-06T11:00:00", "Bo", "20000", " ", ""}}, "Süd"));
  // One approval, started and completed: once, not twice.
  log.traces.push_back(trace_of("once", {{"Order", "2025-01-06T09:00:00", "Ann", "50", "", "complete"},
                                         {"Approve", "2025-01-07T09:00:00", "Cy", "50", "", "start"},
                                         {"Approve", "2025-01-07T10:00:00", "Cy", "50", "", "complete"},
                                         {"Reject", "2025-01-20T10:00:00", "Cy", "50", "", "complete"}}, ""));
  return log;
}

Ids ids(const EventLog& log) {
  Ids out;
  for (const auto& trace : log.traces) out.push_back(trace.case_id);
  return out;
}

FieldLookup fields(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::string {
    const auto found = values.find(std::string(name));
    return found == values.end() ? std::string() : found->second;
  };
}

std::string refusal(const std::function<void()>& run) {
  try {
    run();
  } catch (const std::exception& error) {
    return error.what();
  }
  return {};
}

LogFilterOptions asked(const std::string& json) {
  return parse_mine_params(fields({{"case_conditions_json", json}})).filter;
}

// The cases the lines keep, by the filter and by the test of whole cases.
Ids kept(const EventLog& log, const std::string& json) {
  const auto options = with_columns_found(log, asked(json));
  const auto filtered = filter_event_log(log, options);
  const auto test = whole_case_filter(options);
  check(static_cast<bool>(test), "a test of whole cases: " + json);
  Ids tested;
  for (const auto& trace : log.traces)
    if (test && test(trace)) tested.push_back(trace.case_id);
  check(tested == ids(filtered), "the test of whole cases agrees with the filter: " + json);
  for (const auto& trace : filtered.traces)
    for (const auto& whole : log.traces)
      if (whole.case_id == trace.case_id)
        check(whole.events.size() == trace.events.size(), "a kept case is whole: " + json);
  return ids(filtered);
}

}  // namespace

int main() {
  const auto log = sample_log();
  const auto keeps = [&](const std::string& json, const Ids& expected) {
    const auto found = kept(log, json);
    std::string shown;
    for (const auto& id : found) shown += " " + id;
    check(found == expected, json + " keeps" + shown);
  };

  // How often a step is done; one that starts and completes is done once.
  keeps(R"([["1","is","step","Approve","",""]])", {"twice", "once"});
  keeps(R"([["1","not","step","Approve","",""]])", {"skipped"});
  keeps(R"([["1","is","step","Approve","2",""]])", {"twice"});
  keeps(R"([["1","is","step","Approve","1","1"]])", {"once"});
  keeps(R"([["1","is","step","Approve","","1"]])", {"skipped", "once"});

  // A column's values: an event's own, a case's own, a step's, who did it.
  keeps(R"([["1","is","value","case:Region","","Nord","West"]])", {"twice"});
  keeps(R"([["1","not","value","case:Region","","Nord"]])", {"skipped", "once"});
  keeps(R"([["1","is","value","org:resource","Pay","Bo"]])", {"skipped"});
  keeps(R"([["1","is","value","org:resource","","Bo"]])", {"twice", "skipped"});
  // Text in any case, umlauts too; a cell of blanks is empty.
  keeps(R"([["1","is","text","Note","","GRÖSSE"]])", {});
  keeps(R"([["1","is","text","Note","","GRÖ"]])", {"twice"});
  keeps(R"([["1","is","blank","Note",""]])", {"skipped", "once"});
  keeps(R"([["1","not","blank","case:Region",""]])", {"twice", "skipped"});
  // Numbers, both bounds in.
  keeps(R"([["1","is","number","Amount","","9000",""]])", {"twice", "skipped"});
  keeps(R"([["1","is","number","Amount","Order","","120"]])", {"twice", "once"});
  keeps(R"([["1","not","number","Amount","","100","10000"]])", {"skipped", "once"});

  // Time: the whole case, one step to another, in working hours too.
  keeps(R"([["1","is","duration","86400","","","",""]])", {"twice", "once"});
  keeps(R"([["1","is","duration","","7200","","",""]])", {"skipped"});
  keeps(R"([["1","is","span","Order","Approve","","3600",""]])", {"twice"});
  keeps(R"([["1","is","span","Order","Approve","7200","","32400-61200,118800-147600"]])", {"once"});
  // The first and the last step, one after another.
  keeps(R"([["1","is","last","Pay","Close"]])", {"twice", "skipped"});
  keeps(R"([["1","not","first","Order"]])", {});
  keeps(R"([["1","is","follows","Order","Pay","later"]])", {"twice", "skipped"});
  keeps(R"([["1","is","follows","Order","Pay","directly"]])", {"skipped"});
  keeps(R"([["1","not","follows","Order","Pay","directly"]])", {"twice", "once"});

  // Lines: every one of them, any condition of each.
  keeps(R"([["1","is","step","Approve","2",""],["1","not","step","Approve","",""]])", {"twice", "skipped"});
  keeps(R"([["1","is","step","Approve","2",""],["1","not","step","Approve","",""],["2","is","number","Amount","","15000",""]])", {"skipped"});
  keeps(R"([["1","is","step","Pay","",""],["2","is","value","case:Region","","Nord"]])", {"twice"});

  // Beside the other filters, and after a rename.
  auto beside = asked(R"([["1","is","step","Pay","",""]])");
  beside.remove_case_ids = {"twice"};
  check(ids(filter_event_log(log, beside)) == Ids{"skipped"}, "beside a case left out");
  auto renamed = asked(R"([["1","is","step","Release","2",""]])");
  renamed.rename_activities = {{"Approve", "Release"}};
  check(ids(filter_event_log(log, renamed)) == Ids{"twice"}, "a step by its new name");

  // What a request must not say.
  for (const char* wrong : {"[[\"1\",\"is\",\"step\",\"\",\"\",\"\"]]", "[[\"1\",\"maybe\",\"step\",\"Pay\",\"\",\"\"]]", "[[\"1\",\"is\",\"colour\",\"Pay\",\"\"]]",
                            "[[\"1\",\"is\",\"number\",\"Amount\",\"\",\"\",\"\"]]", "[[\"1\",\"is\",\"number\",\"Amount\",\"\",\"9\",\"1\"]]",
                            "[[\"1\",\"is\",\"number\",\"Amount\",\"\",\"many\",\"\"]]", "[[\"1\"]]", "nothing"})
    check(!refusal([&] { (void)filter_event_log(log, asked(wrong)); }).empty(), std::string("refused: ") + wrong);
  check(asked("[]").case_conditions.empty(), "no conditions asked");

  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "LM-C233 combined conditions: all checks passed\n";
  return 0;
}
