// Round LM-C84: CSV rows left out because they name no case or no activity.
//
// pm4py drops such rows without a word. A timeline opened by a column most of
// its rows leave empty lost nine of ten events, and nothing said so. The
// app's open (a CsvUntimedRowsScope) counts them, and the mining answer's
// trace summary names them ("incomplete_rows").

#include "minera/analysis_json_traces.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/csv_untimed_rows.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/json_export.hpp"

#include <iostream>
#include <sstream>
#include <string>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

const char* kCsv =
    "case_id,activity,timestamp,who\n"
    "c1,Register,2024-01-01 09:00:00,ann\n"
    ",Check,2024-01-02 09:00:00,ann\n"   // no case
    ",,2024-01-02 10:00:00,ann\n"        // neither, but a time
    ",,,\n"                              // a blank line of a sheet
    "c1,,2024-01-03 09:00:00,bob\n"      // no activity
    "c1,Close,,bob\n"                    // no time
    "c2,Register,2024-01-05 10:00:00,\n";

std::string answer(const EventLog& log) {
  const OmitAnalysisTraces omit;
  return analysis_json("t.csv", log, discover_directly_follows_graph(log));
}

}  // namespace

int main() {
  {
    const CsvUntimedRowsScope scope(true);
    std::istringstream input(kCsv);
    const auto data = import_csv_event_data(input);
    std::size_t events = 0;
    for (const auto& trace : data.log.traces) events += trace.events.size();
    check(events == 2, "two whole events: " + std::to_string(events));
    check(scope.rows().without_case == 2, "without a case: " + std::to_string(scope.rows().without_case));
    check(scope.rows().without_activity == 1, "without an activity: " + std::to_string(scope.rows().without_activity));
    check(scope.rows().missing == 1, "without a time: " + std::to_string(scope.rows().missing));
    const auto json = answer(data.log);
    check(json.find("\"incomplete_rows\": {\"without_case\": 2, \"without_activity\": 1}") != std::string::npos,
          "the summary names them");
    check(json.find("\"untimed_rows\": {\"missing\": 1, \"unreadable\": 0}") != std::string::npos,
          "beside the ones without a time");
  }
  {
    const CsvUntimedRowsScope scope(true);
    std::istringstream input("case_id,activity,timestamp\nc1,a,2024-01-01\nc1,b,2024-01-02\n");
    check(answer(import_csv_event_data(input).log).find("incomplete_rows") == std::string::npos, "nothing left out");
  }
  {
    std::istringstream input(kCsv);
    check(answer(import_csv_event_data(input).log).find("incomplete_rows") == std::string::npos, "nothing without a scope");
  }
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LM-C84: ok\n";
  return 0;
}
