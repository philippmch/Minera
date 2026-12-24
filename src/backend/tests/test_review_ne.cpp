// Round NE: the CSV reader finds out what a column holds while its rows are
// built, a part of the file on each thread, and puts the parts together.
//
// - A column whose cells are of one kind but for a few, wherever in the file
//   those stand, is typed as pandas types it, on one thread and on several:
//   the odd cell in the first part, in the last, or on both sides of a cut.
// - Times written "2024-03-01 10:00:00" need no further look, but days that
//   do not exist, years outside nanoseconds and padded cells still get one.
// - Events out of time order, cases spread over the file and case: columns
//   whose value comes late give the log a one-thread read gives.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/event_log.hpp"

#include <cstdlib>
#include <iostream>
#include <map>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

void set_threads(const char* threads) {
#ifdef _WIN32
  _putenv_s("MINERA_READ_THREADS", threads);
#else
  setenv("MINERA_READ_THREADS", threads, 1);
#endif
}

minera::CsvEventData read(const std::string& text, const char* threads, char delimiter = ',',
                          const char* activity = "activity") {
  set_threads(threads);
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = activity;
  options.timestamp_column = "timestamp";
  options.delimiter = delimiter;
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options);
}

std::string error_of(const std::string& text, const char* threads) {
  try {
    (void)read(text, threads);
  } catch (const std::exception& error) {
    return error.what();
  }
  return "(no error)";
}

// Everything a read gives, as text.
std::string told(const minera::CsvEventData& data) {
  std::string text = minera::serialize_active_source_log_json(data.log);
  for (const auto& dtype : data.table.dtypes) text += "|" + dtype;
  if (const auto* frame = data.log.dataframe_columns.get()) {
    for (const auto* columns : {&frame->columns, &frame->trace_columns})
      for (const auto& column : *columns)
        text += "|" + std::string(column.key) + ":" + std::to_string(static_cast<int>(column.type)) +
                (column.missing_cell ? "m" : "") + (column.integer_cells ? "i" : "") +
                (column.nanoseconds ? "n" : "") + (column.day_first ? "d" : "") + (column.literal_text ? "l" : "");
  }
  return text;
}

void same_on_threads(const std::string& text, const std::string& label, char delimiter = ',',
                     const char* activity = "activity") {
  const auto one = read(text, "1", delimiter, activity);
  const auto expected = told(one);
  for (const char* threads : {"2", "3", "7"}) {
    const auto many = read(text, threads, delimiter, activity);
    check(many.table.rows == one.table.rows, label + ": the table on " + threads + " threads");
    check(told(many) == expected, label + ": the log on " + threads + " threads");
  }
}

// 40 rows whose column `x` holds `usual`, and `odd` on the rows of `at`.
std::string with_odd(const std::string& usual, const std::map<int, std::string>& odd, char delimiter = ',') {
  const std::string d(1, delimiter);
  std::string text = "case_id" + d + "activity" + d + "timestamp" + d + "x\n";
  for (int r = 0; r < 40; ++r) {
    const auto found = odd.find(r);
    text += "c" + std::to_string(r / 4) + d + "A" + d + "2024-03-01 10:00:" + std::to_string(10 + r) + d +
            (found == odd.end() ? usual : found->second) + "\n";
  }
  return text;
}

// What the first event's activity is, read from `x` on several threads.
std::string first_step(const std::string& text) {
  return read(text, "4", ',', "x").log.traces.at(0).events.at(0).activity;
}

// Whether the frame holds `x` as numbers.
bool numeric_x(const std::string& text, char delimiter) {
  const auto data = read(text, "4", delimiter);
  for (const auto& column : data.log.dataframe_columns->columns)
    if (column.key == "x") return column.type == minera::DataFrameColumnType::kFloat64;
  return false;
}

void odd_cells() {
  // The first step's text says how its column was typed: 5 beside a gap is
  // 5.0, beside a word it stays as written.
  struct Case {
    const char* usual;
    const char* odd;
    const char* reads;
  };
  const Case cases[] = {
      {"05", "7", "5"},           {"5", "", "5.0"},      {"5", "NA", "5.0"},
      {"5", "1.5", "5.0"},        {"05", "word", "05"},  {"5", "1e3", "5.0"},
      {"1.50", "2", "1.5"},       {"1.50", "word", "1.50"}, {"true", "FALSE", "True"},
      {"true", "word", "true"},   {"true", "5", "true"}, {"+5", "6", "5"},
      {"5", "9223372036854775808", "5"},
  };
  for (const auto& [usual, odd, reads] : cases)
    for (const std::map<int, std::string>& at :
         {std::map<int, std::string>{{1, odd}}, {{39, odd}}, {{20, odd}}, {{9, odd}, {30, odd}}}) {
      const auto text = with_odd(usual, at);
      const std::string label = std::string(usual) + " beside " + odd + " on row " + std::to_string(at.begin()->first);
      const auto own = first_step(text);
      check(own == reads, label + " reads " + own);
      same_on_threads(text, label);
      same_on_threads(text, label + " as steps", ',', "x");
    }
  // The smallest integer and one too large, in different parts.
  same_on_threads(with_odd("5", {{2, "-9223372036854775808"}, {38, ""}}), "the smallest integer and a gap");
  same_on_threads(with_odd("5", {{2, "18446744073709551616"}, {38, "1.5"}}), "a large integer and a fraction");
  same_on_threads(with_odd("5", {{2, "1.5"}, {38, "18446744073709551616"}}), "a fraction and a large integer");
  // Decimal commas: a point or a word anywhere keeps the column as written.
  check(numeric_x(with_odd("1,50", {}, ';'), ';'), "decimal commas are read");
  check(!numeric_x(with_odd("1,50", {{39, "word"}}, ';'), ';'), "beside a word they stay as written");
  for (const char* odd : {"", " NA", "7", "1.234,5", "2.5", "word"})
    for (const int row : {1, 39})
      same_on_threads(with_odd("1,50", {{row, odd}}, ';'), std::string("1,50 beside ") + odd, ';');
}

void times() {
  const auto row = [](const std::string& time) {
    return "case_id,activity,timestamp\nc1,A,2024-02-29 10:00:00\nc1,B," + time + "\nc2,A,2024-03-01 10:00:00\n";
  };
  // Days that do not exist and years nanoseconds do not reach.
  for (const char* time : {"2023-02-29 10:00:00", "2024-02-30", "2100-02-29", "2024-13-01 10:00:00", "2024-00-10",
                           "2024-04-31 10:00", "2024-04-30 24:00:00", "2024-04-30 23:60", "2024-04-30 23:59:60",
                           "2024-04-3O 10:00:00"}) {
    const auto one = error_of(row(time), "1");
    check(one != "(no error)", std::string(time) + " is no time");
    check(error_of(row(time), "3") == one, std::string(time) + " is refused alike on three threads");
  }
  for (const char* time : {"2000-02-29", "2024-04-30 23:59", "2024-04-30T23:59:59", " 2024-04-30 10:00:00 ",
                           "2024-04-30 10:00:00.5", "2024-04-30 10:00:00+02:00", "1678-01-01 00:00:00", "1500-01-01"})
    check(error_of(row(time), "1") == error_of(row(time), "3"), std::string(time) + " reads alike");
}

void spread_cases() {
  std::mt19937 random(77);
  for (int round = 0; round < 40; ++round) {
    const bool ordered = round % 2 == 0;
    std::string text = "case_id,activity,timestamp,case:region,case:late,case_id2,amount\n";
    const int rows = 20 + static_cast<int>(random() % 200), cases = 1 + static_cast<int>(random() % 30);
    for (int r = 0; r < rows; ++r) {
      const auto c = random() % static_cast<unsigned>(cases);
      const auto minute = ordered ? static_cast<unsigned>(r) : static_cast<unsigned>(random() % 90);
      const auto clock = std::to_string(10 + minute / 60) + ":" + (minute % 60 < 10 ? "0" : "") + std::to_string(minute % 60);
      const auto step = random() % 4;
      const auto late = random() % 5;
      const auto amount = random() % 30;
      text += (round % 3 == 0 ? "" : "c") + std::to_string(c) + ",S" + std::to_string(step) + ",2024-03-01 " + clock +
              ":00,north" + std::to_string(c % 3) + "," + (late ? "" : "seen") + "," + std::to_string(c) + "," +
              (amount ? std::to_string(amount) : std::string()) + "\n";
    }
    same_on_threads(text, "spread cases, round " + std::to_string(round));
  }
}

}  // namespace

int main() {
  odd_cells();
  times();
  spread_cases();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_review_ne_tests: all passed\n";
  return 0;
}
