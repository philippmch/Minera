// Round LM-C258: a row without a start_timestamp, beside rows that have one.
//
// pm4py's DataFrame directly-follows graph puts it after all others of its
// case and gives no time for the way to it. A log imported under
// BlankStartsAtEndScope has it begin when it ends.

#include "minera/blank_starts.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/frame_dfg.hpp"

#include <cmath>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

// "from>to seconds" for each pair of the frame's graph; "none" without starts.
std::string pairs_of(const std::string& text, bool at_end, bool polars = false) {
  std::optional<BlankStartsAtEndScope> scope;
  if (at_end) scope.emplace();
  CsvImportOptions read;
  read.case_id_column = "case_id";
  read.activity_column = "activity";
  read.timestamp_column = "timestamp";
  std::istringstream input(text);
  const auto log = import_csv_event_data(input, read).log;
  // The frame itself says so: what is asked of the open log later needs no scope.
  scope.reset();
  const auto order = frame_dfg_start_order(log, polars);
  if (!order) return "none";
  std::string found;
  for (const auto& pair : frame_dfg_pairs(log, *order)) {
    const auto& events = log.traces[pair.trace].events;
    found += (found.empty() ? "" : ", ") + std::string(events[pair.previous].activity) + ">" + std::string(events[pair.current].activity) + " " +
             (std::isnan(pair.seconds) ? "?" : std::to_string(static_cast<long>(pair.seconds)));
  }
  return found;
}

void expect(const std::string& found, const std::string& wanted, const std::string& what) {
  check(found == wanted, what + ": " + found);
}

}  // namespace

int main() {
  const std::string head = "case_id,activity,timestamp,start_timestamp\n";
  const std::string loan = head +
      "1,Submitted,2024-01-01 09:00:00,\n"
      "1,Check,2024-01-01 11:00:00,2024-01-01 10:00:00\n"
      "1,Accepted,2024-01-01 12:00:00,\n";
  expect(pairs_of(loan, false), "Check>Submitted ?, Submitted>Accepted ?", "pm4py's order");
  expect(pairs_of(loan, true), "Submitted>Check 3600, Check>Accepted 3600", "where they happened");
  expect(pairs_of(loan, true, true), "Submitted>Check 3600, Check>Accepted 3600", "the Polars copy");

  // A state while a step is under way stands after the step's start, and one of the same moment before it.
  const std::string during = head +
      "1,Call,2024-01-01 11:00:00,2024-01-01 10:00:00\n"
      "1,Selected,2024-01-01 10:30:00,\n"
      "1,Received,2024-01-01 10:00:00,\n";
  expect(pairs_of(during, true), "Received>Call 0, Call>Selected -1800", "a state while a step is under way");

  // Every row with a start, and a log without the column: nothing changes.
  const std::string all = head +
      "1,A,2024-01-01 11:00:00,2024-01-01 09:00:00\n"
      "1,B,2024-01-01 10:00:00,2024-01-01 09:30:00\n";
  expect(pairs_of(all, true), pairs_of(all, false), "every row with a start");
  expect(pairs_of("case_id,activity,timestamp\n1,A,2024-01-01 09:00:00\n1,B,2024-01-01 10:00:00\n", true), "none", "no starts");

  // Ends with a zone beside starts without one: those are of UTC, as in the durations.
  const std::string mixed = head +
      "1,A,2024-01-01 09:00:00+01:00,\n"
      "1,B,2024-01-01 11:00:00+01:00,2024-01-01 10:00:00\n";
  expect(pairs_of(mixed, true), "A>B 7200", "a zone on one side only");

  if (failures == 0) std::cout << "review LM-C258 tests passed\n";
  return failures == 0 ? 0 : 1;
}
