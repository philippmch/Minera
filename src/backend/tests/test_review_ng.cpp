// Round NG: the cases for display (GET /api/traces?shape=compact) say an
// event's values once: its columns are named on a line of their own, and a
// number stands for values equal to those of the event before. Written on
// several threads, a log's cases stay in its order.

#include "minera/analysis_json_traces.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/directly_follows_graph.hpp"

#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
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

EventAttribute text(std::string key, std::string value) {
  EventAttribute attribute;
  attribute.key = std::move(key);
  attribute.value = std::move(value);
  return attribute;
}

EventAttribute none(std::string key) {
  auto attribute = text(std::move(key), "");
  attribute.is_null = true;
  return attribute;
}

Event event(std::string activity, std::string timestamp, std::vector<EventAttribute> attributes = {}) {
  Event made;
  made.activity = std::move(activity);
  made.timestamp = std::move(timestamp);
  made.attributes = AttributeList(std::move(attributes));
  return made;
}

EventLog log_of(std::vector<std::pair<std::string, std::vector<Event>>> cases) {
  EventLog log;
  for (auto& [id, events] : cases) {
    Trace trace;
    trace.case_id = id;
    trace.events = std::move(events);
    log.traces.push_back(std::move(trace));
  }
  return log;
}

std::string compact(const EventLog& log) { return analysis_traces_compact_json(log, discover_directly_follows_graph(log)); }

void expect(const EventLog& log, const std::string& wanted, const std::string& what) {
  const auto written = compact(log);
  check(written == wanted, what + ": " + written);
}

void values_are_said_once() {
  expect(log_of({{"1", {event("A", "t1", {text("Team", "North"), text("Cost", "5"), none("Note")}),
                        event("A", "t2", {text("Team", "North"), text("Cost", "7"), none("Note")}),
                        event("A", "t3", {text("Team", "North"), text("Cost", "7"), none("Note")}),
                        event("A", "t4", {text("Team", "South \"b\""), text("Cost", "7"), text("Note", "")})}},
                 {"2", {event("A", "t5", {text("Team", "South \"b\""), text("Cost", "7"), text("Note", "")})}}}),
         "[\n{\"columns\":[[\"Team\",\"Cost\",\"Note\"]]},\n"
         "{\"case_id\":\"1\",\"events\":[[0,\"t1\",null,null,0,\"North\",\"5\",null],[0,\"t2\",null,null,0,1,\"7\",1],"
         "[0,\"t3\",null,null,0,3],[0,\"t4\",null,null,0,\"South \\\"b\\\"\",1,\"\"]]},\n"
         "{\"case_id\":\"2\",\"events\":[[0,\"t5\",null,null,0,\"South \\\"b\\\"\",\"7\",\"\"]]}\n]",
         "values as in the event before are a number, a case begins with all of them");
}

void columns_that_differ() {
  expect(log_of({{"1", {event("A", "t1", {text("x", "1")}), event("A", "t2", {text("y", "1")}), event("A", "t3"),
                        event("A", "t4", {text("y", "1")}), event("A", "t5", {text("x", "1")})}}}),
         "[\n{\"columns\":[[\"x\"],[\"y\"]]},\n"
         "{\"case_id\":\"1\",\"events\":[[0,\"t1\",null,null,0,\"1\"],[0,\"t2\",null,null,1,\"1\"],[0,\"t3\"],"
         "[0,\"t4\",null,null,1,\"1\"],[0,\"t5\",null,null,0,\"1\"]]}\n]",
         "an event with other columns, or after one without any, says all its values");
  // Of a column an event has twice the last value counts: a number would leave the first.
  expect(log_of({{"1", {event("A", "t1", {text("x", "1"), text("x", "2")}), event("A", "t2", {text("x", "3"), text("x", "2")})}}}),
         "[\n{\"columns\":[[\"x\",\"x\"]]},\n"
         "{\"case_id\":\"1\",\"events\":[[0,\"t1\",null,null,0,\"1\",\"2\"],[0,\"t2\",null,null,0,\"3\",\"2\"]]}\n]",
         "a column named twice");
  expect(log_of({{"1", {event("A", "t1")}}}), "[\n{\"case_id\":\"1\",\"events\":[[0,\"t1\"]]}\n]", "a log without further columns");
  expect(EventLog{}, "[\n]", "a log without cases");
}

// 5,000 cases go to several threads: put together, the lines are the cases in order, each part's after its columns.
void parts_stay_in_order() {
  std::ostringstream csv, wanted;
  csv << "case,step,time,Team,Amount\n";
  for (int c = 0; c < 5000; ++c) {
    const auto id = std::to_string(100000 + c), team = "Team " + std::to_string(c % 7);
    wanted << "{\"case_id\":\"" << id << "\",\"events\":[";
    for (int e = 0; e < 3; ++e) {
      const auto time = "2024-01-0" + std::to_string(e + 1) + " 08:00:00";
      csv << id << ",Step " << e << ',' << time << ',' << team << ',' << (e == 2 ? "x" : "y") << c << '\n';
      wanted << (e ? ",[" : "[") << e << ",\"" << time << "\",null,null,0,";
      if (e == 1) wanted << "2]";
      else if (e == 2) wanted << "1,\"x" << c << "\"]";
      else wanted << '"' << team << "\",\"y" << c << "\"]";
    }
    wanted << "]}\n";
  }
  std::istringstream input(csv.str());
  CsvImportOptions import;
  import.case_id_column = "case";
  import.activity_column = "step";
  import.timestamp_column = "time";
  const auto log = import_csv_event_log(input, import);
  std::istringstream written(compact(log));
  std::string line, cases;
  int columns = 0;
  bool ended = false;
  while (std::getline(written, line)) {
    if (line == "[") continue;
    if (line == "]") { ended = true; continue; }
    if (line.back() == ',') line.pop_back();
    if (line == "{\"columns\":[[\"Team\",\"Amount\"]]}") ++columns;
    else cases += line + '\n';
  }
  check(ended && columns >= 1 && columns <= 4, "a line of columns for each part: " + std::to_string(columns));
  check(cases == wanted.str(), "the cases in the log's order: " + cases.substr(0, 400));
}

}  // namespace

int main() {
  try {
    values_are_said_once();
    columns_that_differ();
    parts_stay_in_order();
  } catch (const std::exception& error) {
    ++failures;
    std::cerr << "FAIL: " << error.what() << '\n';
  }
  if (!failures) std::cout << "round NG: ok\n";
  return failures ? 1 : 0;
}
