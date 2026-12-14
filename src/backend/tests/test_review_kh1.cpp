// Review KH1 (usability round): a CSV column of European numeric dates
// ("26.01.2026 19:31") is read day-first as a whole when its cells show only
// the day-first order. pandas' to_datetime(format="mixed"), which pm4py
// 2.7.22 uses, reads each ambiguous cell month-first instead and silently
// scrambles such a log; this is a deliberate divergence. US columns, mixed
// columns and columns without any telling cell keep the month-first reading.
#include "minera/csv_date_order.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"

#include <cassert>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using namespace minera;

namespace {

std::vector<std::string> timestamps(const std::string& csv, char delimiter = ',',
                                    bool batch = true) {
  std::istringstream input(csv);
  CsvImportOptions options;
  options.delimiter = delimiter;
  const auto log =
      batch ? import_csv_event_data(input, options).log : import_csv_event_log(input, options);
  std::vector<std::string> out;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) out.push_back(event.timestamp);
  return out;
}

void evidence() {
  assert(numeric_date_order_evidence("26.01.2026 19:31") == DateOrderEvidence::kDayFirst);
  assert(numeric_date_order_evidence("  13/2/26") == DateOrderEvidence::kDayFirst);
  assert(numeric_date_order_evidence("01/26/2026 07:31 PM") == DateOrderEvidence::kMonthFirst);
  assert(numeric_date_order_evidence("05.01.2026 08:00") == DateOrderEvidence::kNone);
  assert(numeric_date_order_evidence("2026-01-26 19:31") == DateOrderEvidence::kNone);
  assert(numeric_date_order_evidence("26.01-2026") == DateOrderEvidence::kNone);
  assert(numeric_date_order_evidence("32.01.2026") == DateOrderEvidence::kNone);
  assert(numeric_date_order_evidence("26.13.2026") == DateOrderEvidence::kNone);
  assert(numeric_date_order_evidence("26.01.226") == DateOrderEvidence::kNone);
  assert(numeric_date_order_evidence("") == DateOrderEvidence::kNone);
}

void european_column() {
  const std::string csv =
      "case_id;activity;timestamp\n"
      "c1;A;26.01.2026 19:31\n"
      "c1;B;05.02.2026 08:00\n"
      "c2;A;03.02.2026 09:15\n"
      "c2;B;12.03.2026 10:00:30\n";
  for (const bool batch : {true, false}) {
    const auto got = timestamps(csv, ';', batch);
    assert(got.size() == 4);
    assert(got[0] == "2026-01-26 19:31:00");
    assert(got[1] == "2026-02-05 08:00:00");
    assert(got[2] == "2026-02-03 09:15:00");
    assert(got[3] == "2026-03-12 10:00:30");
  }
  // Slashes and dashes, dates without a clock, two-digit years.
  const auto slash = timestamps(
      "case_id,activity,timestamp\n"
      "c1,A,31/12/2025\n"
      "c1,B,02/01/2026\n"
      "c1,C,4-1-26 7:05\n");
  assert(slash[0] == "2025-12-31 00:00:00");
  assert(slash[1] == "2026-01-02 00:00:00");
  assert(slash[2] == "2026-01-04 07:05:00");
}

void month_first_columns_unchanged() {
  // A US column: only month-first cells tell the order.
  const auto us = timestamps(
      "case_id,activity,timestamp\n"
      "c1,A,01/26/2026 07:31 PM\n"
      "c1,B,02/05/2026 08:00 AM\n");
  assert(us[0] == "2026-01-26 19:31:00");
  assert(us[1] == "2026-02-05 08:00:00");
  // No telling cell: pandas' month-first reading.
  const auto none = timestamps(
      "case_id,activity,timestamp\n"
      "c1,A,02/05/2026\n"
      "c1,B,03/05/2026\n");
  assert(none[0] == "2026-02-05 00:00:00");
  assert(none[1] == "2026-03-05 00:00:00");
  // Both orders present: each cell read on its own, as pandas does.
  const auto mixed = timestamps(
      "case_id,activity,timestamp\n"
      "c1,A,26.01.2026\n"
      "c1,B,01.27.2026\n"
      "c1,C,02.03.2026\n");
  assert(mixed[0] == "2026-01-26 00:00:00");
  assert(mixed[1] == "2026-01-27 00:00:00");
  assert(mixed[2] == "2026-02-03 00:00:00");
}

// The frame pandas-style analyses read: the timestamp column, its
// time:timestamp copy and another European date column hold the same
// day-first dates.
void frame_columns() {
  std::istringstream input(
      "case_id;activity;timestamp;started\n"
      "c1;A;26.01.2026 19:31;26.01.2026 19:00\n"
      "c1;B;05.02.2026 08:00;04.02.2026 07:00\n");
  CsvImportOptions options;
  options.delimiter = ';';
  const auto log = import_csv_event_data(input, options).log;
  assert(log.dataframe_columns);
  const auto& frame = *log.dataframe_columns;
  const auto& event = log.traces.at(0).events.at(1);
  int seen = 0;
  for (const auto& column : frame.columns) {
    if (column.key != "timestamp" && column.key != "time:timestamp" && column.key != "started")
      continue;
    assert(column.type == DataFrameColumnType::kDate);
    assert(column.day_first);
    const auto cell = dataframe_event_cell(frame, column, event);
    assert(cell);
    const std::string expected = column.key == "started" ? "2026-02-04T07:00:00" : "2026-02-05T08:00:00";
    if (cell->value.find(expected) != 0) {
      std::cerr << column.key << ": " << cell->value << "\n";
      assert(false);
    }
    ++seen;
  }
  assert(seen == 3);
}

void scope_ends_with_import() {
  timestamps("case_id,activity,timestamp\nc1,A,26.01.2026\n");
  const auto later = timestamps("case_id,activity,timestamp\nc1,A,02.03.2026\n");
  assert(later[0] == "2026-02-03 00:00:00");
}

}  // namespace

int main() {
  evidence();
  european_column();
  month_first_columns_unchanged();
  frame_columns();
  scope_ends_with_import();
  std::cout << "review KH1 tests passed\n";
  return 0;
}
