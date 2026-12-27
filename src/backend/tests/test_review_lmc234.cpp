// Round LM-C234: two things of one case held against each other.
//
// "Delivered after the promised date", "invoiced more than ordered", "ordered
// and approved by the same person" and "worked on by at least three people"
// could not be asked of a log's cases. CaseCondition has the kinds gap,
// difference, same, differ and distinct for them, sent as the other conditions
// of case_conditions_json are. Dates are read as an export writes them: a day
// alone is that whole day, "3/4/2025" as the column's other dates say.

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
  std::string name, time, who;
  std::map<std::string, std::string> cells;
};

Trace trace_of(const std::string& id, const std::vector<Step>& steps, const std::string& due = {}) {
  Trace trace;
  trace.case_id = id;
  const auto attribute = [](const std::string& key, const std::string& value) {
    EventAttribute made;
    made.key = key;
    made.value = value;
    return made;
  };
  if (!due.empty()) trace.attributes.push_back(attribute("Due", due));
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

// Delivered on the promised day in the evening, two days late, a day early, and never.
EventLog orders(const std::function<std::string(int)>& day) {
  EventLog log;
  const auto order = [&](const std::string& id, const std::string& who, const std::string& approver, int promised,
                         const std::string& delivered, const std::string& invoiced) {
    std::vector<Step> steps = {{"Order", "2025-03-10T09:00:00", who, {{"Promised", day(promised)}, {"Ordered", "100.10"}, {"From", "Graz"}, {"To", "Graz"}}},
                               {"Approve", "2025-03-11T09:00:00", approver, {{"Promised", day(promised)}}}};
    if (!delivered.empty()) steps.push_back({"Deliver", delivered, "Cy", {{"Invoiced", invoiced}, {"To", id == "early" ? "Linz" : "Graz"}}});
    log.traces.push_back(trace_of(id, steps));
  };
  order("sameday", "Ann", "Bo", 14, "2025-03-14T19:30:00", "100.1");
  order("late", "Ann", "Ann", 14, "2025-03-17T08:00:00", "120");
  order("early", "Bo", "Ann", 20, "2025-03-19T10:00:00", "90");
  order("never", "Ann", "Bo", 14, "", "");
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

std::string two(int number) { return (number < 10 ? "0" : "") + std::to_string(number); }

}  // namespace

int main() {
  const auto keeps_in = [&](const EventLog& log, const std::string& json, const Ids& expected, const std::string& of = "") {
    const auto found = kept(log, json);
    std::string shown;
    for (const auto& id : found) shown += " " + id;
    check(found == expected, of + json + " keeps" + shown);
  };

  // A step against the date of the case, however the export writes its dates.
  const std::vector<std::pair<std::string, std::function<std::string(int)>>> spellings = {
      {"iso ", [](int day) { return "2025-03-" + two(day); }},
      {"iso midnight ", [](int day) { return "2025-03-" + two(day) + " 00:00:00"; }},
      {"XES ", [](int day) { return "2025-03-" + two(day) + "T00:00:00.000+00:00"; }},
      {"dots ", [](int day) { return two(day) + ".03.2025"; }},
      {"day first ", [](int day) { return two(day) + "/03/2025"; }},
      {"month first ", [](int day) { return "3/" + std::to_string(day) + "/2025"; }},
      {"Jira ", [](int day) { return two(day) + "/Mar/25 12:00 AM"; }},
      {"month by name ", [](int day) { return "Mar " + std::to_string(day) + ", 2025"; }},
      {"SAP ", [](int day) { return "202503" + two(day); }},
  };
  for (const auto& [name, day] : spellings) {
    const auto log = orders(day);
    keeps_in(log, R"([["1","is","gap","step","Deliver","column","Promised","0.001",""]])", {"late"}, name);
    keeps_in(log, R"([["1","is","gap","step","Deliver","column","Promised","","0"]])", {"sameday", "early"}, name);
    keeps_in(log, R"([["1","is","gap","step","Deliver","column","Promised","172800",""]])", {"late"}, name);
    keeps_in(log, R"([["1","is","gap","step","Deliver","column","Promised","259200",""]])", {}, name);
    // The date against one of the calendar: days are counted between days.
    keeps_in(log, R"([["1","is","gap","column","Promised","date","2025-03-14","0.001",""]])", {"early"}, name);
    keeps_in(log, R"([["1","is","gap","column","Promised","date","2025-03-14","518400",""]])", {"early"}, name);
    keeps_in(log, R"([["1","is","gap","column","Promised","date","2025-03-15","","-0.001"]])", {"sameday", "late", "never"}, name);
  }
  const auto log = orders(spellings.front().second);
  const auto keeps = [&](const std::string& json, const Ids& expected) { keeps_in(log, json, expected); };
  // The case's own start and end, and not: a case without the step or the date meets neither side.
  keeps(R"([["1","is","gap","end","","column","Promised","0.001",""]])", {"late"});
  keeps(R"([["1","is","gap","start","","date","2025-03-10","0","0"]])", {"sameday", "late", "early", "never"});
  keeps(R"([["1","not","gap","step","Deliver","column","Promised","0.001",""]])", {"sameday", "early", "never"});
  keeps(R"([["1","is","gap","step","Approve","step","Order","86400","86400"]])", {"sameday", "late", "early", "never"});

  // One column against another, as the case last has them.
  keeps(R"([["1","is","difference","Invoiced","","Ordered","","0.000001",""]])", {"late"});
  keeps(R"([["1","is","difference","Invoiced","","Ordered","","","-0.000001"]])", {"early"});
  keeps(R"([["1","is","difference","Invoiced","","Ordered","","19.9","19.9"]])", {"late"});
  keeps(R"([["1","is","same","From","","To",""]])", {"sameday", "late", "never"});
  keeps(R"([["1","is","differ","From","","To",""]])", {"early"});
  keeps(R"([["1","is","same","Invoiced","","Ordered",""]])", {"sameday"});
  // Who did one step against who did another.
  keeps(R"([["1","is","same","org:resource","Order","org:resource","Approve"]])", {"late"});
  keeps(R"([["1","is","differ","org:resource","Order","org:resource","Approve"]])", {"sameday", "early", "never"});
  keeps(R"([["1","is","differ","org:resource","Order","org:resource","Deliver"]])", {"sameday", "late", "early"});
  // How many people, how many values.
  keeps(R"([["1","is","distinct","org:resource","","3",""]])", {"sameday", "early"});
  keeps(R"([["1","is","distinct","org:resource","","","2"]])", {"late", "never"});
  keeps(R"([["1","is","distinct","To","","2",""]])", {"early"});

  // A date of the case itself; one that is put off counts as it last was, unless the step has its own.
  EventLog plans;
  plans.traces.push_back(trace_of("own", {{"Plan", "2025-03-01T09:00:00", "", {{"Planned", "2025-03-05"}}}, {"Build", "2025-03-07T09:00:00", "", {{"Planned", "2025-03-06"}}}, {"Ship", "2025-03-08T09:00:00", "", {{"Planned", "2025-03-09"}}}}, "2025-03-07"));
  plans.traces.push_back(trace_of("putoff", {{"Plan", "2025-03-01T09:00:00", "", {{"Planned", "2025-03-05"}}}, {"Check", "2025-03-03T09:00:00", "", {{"Planned", "2025-03-10"}}}, {"Build", "2025-03-07T09:00:00", "", {}}}, "9999-12-31"));
  keeps_in(plans, R"([["1","is","gap","step","Build","column","Planned","0.001",""]])", {"own"});
  keeps_in(plans, R"([["1","is","gap","step","Build","column","Planned","","-0.001"]])", {"putoff"});
  // The filler is no date: that case is neither in time nor late.
  keeps_in(plans, R"([["1","is","gap","end","","column","case:Due","0.001",""]])", {"own"});
  keeps_in(plans, R"([["1","is","gap","end","","column","Due","","0"]])", {});
  // Times with their zones are held against each other as moments.
  EventLog zoned;
  zoned.traces.push_back(trace_of("zoned", {{"Close", "2025-03-07T10:00:00+01:00", "", {{"Until", "2025-03-07T09:30:00Z"}}}}));
  keeps_in(zoned, R"([["1","is","gap","end","","column","Until","-1800","-1800"]])", {"zoned"});
  keeps_in(zoned, R"([["1","is","gap","end","","date","2025-03-07","0","0"]])", {"zoned"});

  // What a request must not say.
  for (const char* wrong : {R"([["1","is","gap","step","","column","Promised","0",""]])", R"([["1","is","gap","step","Deliver","column","","0",""]])",
                            R"([["1","is","gap","step","Deliver","date","soon","0",""]])", R"([["1","is","gap","step","Deliver","moon","","0",""]])",
                            R"([["1","is","gap","step","Deliver","column","Promised","",""]])", R"([["1","is","gap","date","2025-03-01","date","2025-03-02","0",""]])",
                            R"([["1","is","difference","Invoiced","","Ordered","","",""]])", R"([["1","is","same","Invoiced","","",""]])",
                            R"([["1","is","same","To","","To",""]])", R"([["1","is","distinct","To","","",""]])"})
    check(!refusal([&] { (void)filter_event_log(log, asked(wrong)); }).empty(), std::string("refused: ") + wrong);

  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "LM-C234 conditions held against each other: all checks passed\n";
  return 0;
}
