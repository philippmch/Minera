// Round LM-C5: CSV rows left out for their time.
//
// pm4py's format_dataframe drops a row whose time is empty or NA once the
// timestamp column holds dates (without a word) and refuses the whole file
// for one time it cannot read ("unknown", "TBD"), so a ticket export with 40
// such cells among 2,000 rows did not open. A CsvUntimedRowsScope (the app's
// open sends csv_drop_unreadable_times=true) leaves such rows out instead and
// counts what it left out; the mining answer's trace summary names them
// ("untimed_rows"). Without a scope the import keeps pm4py's behaviour.

#include "minera/analysis_json_traces.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/csv_untimed_rows.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/json_export.hpp"

#include <iostream>
#include <sstream>
#include <stdexcept>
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
    "case_id,activity,timestamp\n"
    "c1,Register,2024-01-01 09:00:00\n"   // row 2
    "c1,Check,unknown\n"                  // row 3: not a date
    "c1,Close,2024-01-03 09:00:00\n"      // row 4
    "c2,Register,\n"                      // row 5: empty
    "c2,Check,n/a\n"                      // row 6: NA
    "c3,Register,TBD\n"                   // row 7: not a date, its only row
    "c2,Close,2024-01-05 10:00:00\n";     // row 8

CsvEventData import(const char* text) {
  std::istringstream input(text);
  return import_csv_event_data(input);
}

std::size_t events(const EventLog& log) {
  std::size_t count = 0;
  for (const auto& trace : log.traces) count += trace.events.size();
  return count;
}

}  // namespace

int main() {
  // Default: pm4py's refusal, naming the first unreadable time.
  try {
    (void)import(kCsv);
    check(false, "default import refuses an unreadable time");
  } catch (const std::exception& error) {
    const std::string message = error.what();
    check(message.find("CSV row 3 has a timestamp 'unknown'") != std::string::npos, "default message: " + message);
  }

  {
    const CsvUntimedRowsScope scope(true);
    const auto data = import(kCsv);
    check(data.log.traces.size() == 2, "c3 has no readable row: " + std::to_string(data.log.traces.size()));
    check(events(data.log) == 3, "three timed events: " + std::to_string(events(data.log)));
    check(scope.rows().missing == 2, "empty and NA: " + std::to_string(scope.rows().missing));
    check(scope.rows().unreadable == 2, "unknown and TBD: " + std::to_string(scope.rows().unreadable));
    check(scope.rows().example == "unknown" && scope.rows().example_row == 3, "first example: " + scope.rows().example);
    check(data.table.rows.size() == 3, "table keeps the kept rows: " + std::to_string(data.table.rows.size()));

    // The answer's trace summary names them, with the traces left out.
    const OmitAnalysisTraces omit;
    const auto json = analysis_json("tickets.csv", data.log, discover_directly_follows_graph(data.log));
    check(json.find("\"untimed_rows\": {\"missing\": 2, \"unreadable\": 2, \"example\": \"unknown\", \"example_row\": 3}") !=
              std::string::npos,
          "summary names the rows");
  }

  // A scope that only records (no drop) still refuses, and the empty/NA rows
  // of a readable file are counted without any being refused.
  {
    const CsvUntimedRowsScope scope(false);
    bool refused = false;
    try { (void)import(kCsv); } catch (const std::exception&) { refused = true; }
    check(refused, "a recording scope keeps the refusal");
  }
  {
    const CsvUntimedRowsScope scope(true);
    const auto data = import("case_id,activity,timestamp\nc1,a,2024-01-01\nc1,b,\nc1,c,2024-01-02\n");
    check(events(data.log) == 2 && scope.rows().missing == 1 && scope.rows().unreadable == 0, "an empty time only");
    const OmitAnalysisTraces omit;
    const auto json = analysis_json("t.csv", data.log, discover_directly_follows_graph(data.log));
    check(json.find("\"untimed_rows\": {\"missing\": 1, \"unreadable\": 0}") != std::string::npos, "no example without one");
  }

  // Without a scope the summary says nothing, and pm4py's silent drop stays.
  {
    const auto data = import("case_id,activity,timestamp\nc1,a,2024-01-01\nc1,b,\nc1,c,2024-01-02\n");
    check(events(data.log) == 2, "pm4py drops the empty time");
    const OmitAnalysisTraces omit;
    const auto json = analysis_json("t.csv", data.log, discover_directly_follows_graph(data.log));
    check(json.find("untimed_rows") == std::string::npos, "no untimed_rows without a scope");
  }

  // A column without a single date keeps its text (no rows dropped).
  {
    const CsvUntimedRowsScope scope(true);
    const auto data = import("case_id,activity,timestamp\nc1,a,first\nc1,b,second\n");
    check(events(data.log) == 2 && scope.rows().unreadable == 0, "a text column stays text");
  }

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LM-C5: ok\n";
  return 0;
}
