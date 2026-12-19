// Round LR: reading a CSV on several threads, and filtering an open log
// without copies of its table.
//
// - The CSV reader builds each record's event and table cells on up to four
//   threads, and types the event columns on them too. The log, the table and
//   the frame's column types equal a one-thread read on files with quoted
//   fields across lines, NA spellings, padded cells, short rows, case:
//   columns, dates, numbers and decimal commas; a file with bad rows throws
//   the error of the first one in file order, as a one-thread read does.
// - A filtered source's table holds the source rows of the filtered events
//   (its CSV projection no longer copies the whole table first), and its
//   provenance key still avoids a column that spells one.
// - A frame column of dates of one awareness ranks by instant, and one of
//   texts by their bytes: the same ranks as numbering its distinct values
//   and sorting them as Python does.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/event_log.hpp"
#include "minera/log_filter.hpp"

#include "../frame_key_column.hpp"

#include <cstdio>
#include <cstdlib>
#include <random>
#include <iostream>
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

// `rows` records with every kind of cell the reader treats apart.
std::string varied_csv(int rows, char d = ',', bool decimal_commas = false, bool short_rows = true) {
  const std::string s(1, d);
  std::string text = "case_id" + s + "activity" + s + "timestamp" + s + "resource" + s + "amount" + s +
                     "case:region" + s + "note" + s + "flag" + s + "started\n";
  const char* steps[] = {"Register", "Check", "Decide", "Notify", "Archive"};
  for (int r = 0; r < rows; ++r) {
    const int c = r / 4;
    std::string amount = decimal_commas ? std::to_string(r % 97) + "," + std::to_string(r % 10)
                                        : std::to_string(r % 97) + "." + std::to_string(r % 10);
    if (r % 53 == 0) amount = "NA";
    if (r % 59 == 0) amount = "";
    std::string note = "plain";
    if (r % 7 == 0) note = "\"with" + s + " delimiter\"";
    if (r % 11 == 0) note = "\"two\nlines\"";
    if (r % 13 == 0) note = " NA";
    if (r % 17 == 0) note = "\"quoted \"\"word\"\"\"";
    const std::string flag = r % 3 == 0 ? "True" : r % 3 == 1 ? "False" : "";
    std::string line = "c" + std::to_string(c) + s + steps[(r + c) % 5] + s + "2024-03-" +
                       std::to_string(10 + r % 4) + " " + std::to_string(10 + r % 12) + ":0" +
                       std::to_string(r % 10) + ":00" + s + (r % 19 == 0 ? std::string() : "r" + std::to_string(r % 6)) +
                       s + amount + s + "north" + std::to_string(c % 3) + s + note + s + flag + s + "2024-03-0" +
                       std::to_string(1 + r % 9) + " 08:00:00";
    if (short_rows && r % 101 == 5) line = "c" + std::to_string(c) + s + steps[r % 5] + s + "2024-03-11 09:00:00";  // short row
    text += line + "\n";
    if (r % 211 == 0) text += "\n";  // a blank line
  }
  return text;
}

// The reader's thread count (unset: its own choice).
void set_threads(const char* threads) {
#ifdef _WIN32
  _putenv_s("MINERA_READ_THREADS", threads ? threads : "");
#else
  if (threads) setenv("MINERA_READ_THREADS", threads, 1);
  else unsetenv("MINERA_READ_THREADS");
#endif
}

minera::CsvEventData read(const std::string& text, const char* threads, char d = ',', bool stream_reader = false) {
  set_threads(threads);
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  options.resource_column = "resource";
  options.delimiter = d;
  options.keep_na_first_class_values = stream_reader;
  std::istringstream input(text);
  auto data = minera::import_csv_event_data(input, options);
  set_threads(nullptr);
  return data;
}

std::string error_of(const std::string& text, const char* threads, bool stream_reader = false) {
  try {
    (void)read(text, threads, ',', stream_reader);
  } catch (const std::exception& error) {
    set_threads(nullptr);
    return error.what();
  }
  return "(no error)";
}

void same_read(const minera::CsvEventData& one, const minera::CsvEventData& many, const std::string& label) {
  check(one.table.columns == many.table.columns, label + ": table columns");
  check(one.table.dtypes == many.table.dtypes, label + ": table dtypes");
  check(one.table.rows == many.table.rows, label + ": table rows");
  check(minera::serialize_active_source_log_json(one.log) == minera::serialize_active_source_log_json(many.log),
        label + ": the log");
  const auto* a = one.log.dataframe_columns.get();
  const auto* b = many.log.dataframe_columns.get();
  check(static_cast<bool>(a) == static_cast<bool>(b), label + ": frame columns present");
  if (a && b) {
    check(a->columns.size() == b->columns.size(), label + ": frame column count");
    for (std::size_t i = 0; i < a->columns.size() && i < b->columns.size(); ++i) {
      const auto& x = a->columns[i];
      const auto& y = b->columns[i];
      check(x.key == y.key && x.type == y.type && x.role == y.role && x.missing_cell == y.missing_cell &&
                x.integer_cells == y.integer_cells && x.nanoseconds == y.nanoseconds && x.day_first == y.day_first &&
                x.literal_text == y.literal_text,
            label + ": frame column " + x.key);
    }
  }
}

void parallel_reads() {
  const auto text = varied_csv(3000);
  const auto one = read(text, "1");
  check(one.log.event_count() > 2500, "the varied file reads");
  same_read(one, read(text, "4"), "four threads");
  same_read(one, read(text, "3"), "three threads");
  same_read(one, read(text, "16"), "sixteen threads");
  const auto semicolons = varied_csv(2000, ';', true);
  same_read(read(semicolons, "1", ';'), read(semicolons, "4", ';'), "semicolons and decimal commas");
  // A stream reader needs every row to hold its columns.
  const auto full_rows = varied_csv(3000, ',', false, false);
  same_read(read(full_rows, "1", ',', true), read(full_rows, "4", ',', true), "a stream reader's read");
  // Large enough for the default to use two threads or more.
  const auto large = varied_csv(70000);
  same_read(read(large, "1"), read(large, nullptr), "the default on 70,000 rows");
}

void first_error_in_file_order() {
  // Rows 700 and 2,600 have one field too many: the first is named.
  auto text = varied_csv(3000);
  std::vector<std::string> lines;
  std::istringstream in(text);
  for (std::string line; std::getline(in, line);) lines.push_back(line);
  std::string bad;
  for (std::size_t i = 0; i < lines.size(); ++i)
    bad += lines[i] + (i == 700 || i == 2600 ? ",extra,extra\n" : "\n");
  const auto one = error_of(bad, "1");
  check(one.find("CSV line") != std::string::npos, "a row with extra fields is refused: " + one);
  check(error_of(bad, "4") == one, "four threads name the same first row: " + error_of(bad, "4"));
  check(error_of(bad, "16") == one, "sixteen threads name the same first row");
  // The first bad row in a later part of the file, another after it.
  std::string late;
  for (std::size_t i = 0; i < lines.size(); ++i)
    late += lines[i] + (i == 1800 || i == 2900 ? ",extra,extra\n" : "\n");
  const auto late_one = error_of(late, "1");
  check(late_one.find("CSV line") != std::string::npos && late_one != one, "a later bad row is named: " + late_one);
  check(error_of(late, "4") == late_one, "four threads name the later row too");
  // A stream reader refuses a row without its activity, at the first such row.
  std::string short_rows = "case_id,activity,timestamp,resource\n";
  for (int r = 0; r < 2000; ++r)
    short_rows += r == 300 || r == 1700 ? "c" + std::to_string(r) + "\n"
                                        : "c" + std::to_string(r) + ",A,2024-01-01 10:00:00,r\n";
  const auto stream_one = error_of(short_rows, "1", true);
  check(stream_one.find("too few fields") != std::string::npos, "a stream reader refuses a short row: " + stream_one);
  check(error_of(short_rows, "4", true) == stream_one, "four threads name the same short row");
}

void filtered_table_rows() {
  // A column that spells the provenance key is kept apart from it.
  std::string text = "case_id,activity,timestamp,__minera_private_source_row_0\n";
  for (int c = 0; c < 60; ++c)
    for (int e = 0; e < 2 + c % 3; ++e)
      text += "k" + std::to_string(c) + "," + (e == 0 ? "A" : c % 4 == 0 ? "C" : "B") + ",2024-01-0" +
              std::to_string(1 + e) + " 10:00:00,v" + std::to_string(c) + "\n";
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  std::istringstream input(text);
  auto data = minera::import_csv_event_data(input, options);
  const auto source = minera::ActiveEventSource::from_csv(std::move(data), {"lr.csv", "csv", text},
                                                         {"case_id", "activity", "timestamp", "", ""});
  minera::LogFilterOptions filter;
  filter.top_variants = 1;
  const auto filtered = source.with_filters(filter);
  const auto& table = filtered.checked_table();
  const auto& original = source.checked_table();
  const auto& ordinals = filtered.source_row_ordinals();
  check(table.rows.size() == filtered.checked_log().event_count() && !table.rows.empty(),
        "the filtered table holds the filtered events");
  check(ordinals.size() == table.rows.size(), "each filtered row names its source row");
  bool same = table.columns == original.columns;
  for (std::size_t i = 0; same && i < table.rows.size(); ++i) same = table.rows[i] == original.rows[ordinals[i]];
  check(same, "each filtered row is its source row");
  bool kept = true;
  for (const auto& trace : filtered.checked_log().traces)
    for (const auto& event : trace.events) {
      bool found = false;
      for (const auto& attribute : event.attributes)
        found = found || (attribute.key == "__minera_private_source_row_0" && attribute.value == "v" + trace.case_id.substr(1));
      kept = kept && found;
    }
  check(kept, "the column named like the provenance key keeps its cells");
  // Filtering the filtered source again, and the source a second time.
  minera::LogFilterOptions again;
  again.remove_activities = {"B"};
  const auto twice = filtered.with_filters(again);
  check(twice.checked_table().rows.size() == twice.checked_log().event_count(), "a filter of a filtered source");
  const auto second = source.with_filters(filter);
  check(second.checked_table().rows == table.rows, "the same filter twice gives the same rows");
}

}  // namespace

// The ranks numbering the distinct values and sorting them as pandas does.
std::vector<std::size_t> ranks_by_values(const minera::detail::FrameKeyColumn& column) {
  std::vector<minera::python::Scalar> uniques;
  std::vector<std::size_t> code(column.cells.size(), 0);
  for (std::size_t row = 0; row < column.cells.size(); ++row) {
    if (minera::detail::frame_key_missing(column.cells[row])) continue;
    std::size_t at = 0;
    while (at < uniques.size() && minera::python::compare(uniques[at], column.cells[row]) != 0) ++at;
    if (at == uniques.size()) uniques.push_back(column.cells[row]);
    code[row] = at;
  }
  const auto order = minera::python::safe_sort_order(uniques);
  std::vector<std::size_t> rank_of(uniques.size());
  for (std::size_t at = 0; at < order.size(); ++at) rank_of[order[at]] = at;
  std::vector<std::size_t> ranks(column.cells.size());
  for (std::size_t row = 0; row < ranks.size(); ++row)
    ranks[row] = minera::detail::frame_key_missing(column.cells[row]) ? uniques.size() : rank_of[code[row]];
  return ranks;
}

void date_ranks() {
  namespace py = minera::python;
  std::mt19937 random(17);
  for (int round = 0; round < 60; ++round) {
    const bool aware = round % 2 == 0;
    minera::detail::FrameKeyColumn column;
    const int cells = static_cast<int>(random() % 400);
    for (int at = 0; at < cells; ++at) {
      if (random() % 7 == 0) {
        column.cells.push_back(py::none());
        continue;
      }
      // Few distinct instants, so ties and offsets of one instant occur.
      const int minute = static_cast<int>(random() % 40);
      const int offset = aware ? static_cast<int>(random() % 3) - 1 : 0;
      char text[64];
      if (aware)
        std::snprintf(text, sizeof text, "2024-03-01T%02d:%02d:%02d.%03d%+03d:00", 10 + offset, minute,
                      static_cast<int>(random() % 2), static_cast<int>(random() % 2) * 500, offset);
      else
        std::snprintf(text, sizeof text, "2024-03-01T10:%02d:%02d.%03d", minute, static_cast<int>(random() % 2),
                      static_cast<int>(random() % 2) * 500);
      const auto cell = py::date_literal(text);
      check(cell.has_value(), std::string("date parses: ") + text);
      if (cell) column.cells.push_back(*cell);
    }
    check(minera::detail::frame_key_pandas_ranks(column) == ranks_by_values(column),
          "date ranks equal value ranks, round " + std::to_string(round));
  }
  // Texts (a case column, high bytes included) rank by their bytes.
  const std::vector<std::string> words = {"case 10", "case 2", "Case 2", "", "\xc3\xa9t\xc3\xa9", "zeta", "case 2 "};
  for (int round = 0; round < 30; ++round) {
    minera::detail::FrameKeyColumn column;
    const int cells = static_cast<int>(random() % 200);
    for (int at = 0; at < cells; ++at)
      column.cells.push_back(random() % 6 == 0 ? py::none() : py::text(words[random() % words.size()]));
    check(minera::detail::frame_key_pandas_ranks(column) == ranks_by_values(column),
          "text ranks equal value ranks, round " + std::to_string(round));
  }
  // Aware beside naive still raises pandas' error.
  minera::detail::FrameKeyColumn mixed;
  mixed.cells = {*py::date_literal("2024-03-01T10:00:00+01:00"), *py::date_literal("2024-03-01T10:00:00")};
  bool raised = false;
  try {
    minera::detail::frame_key_pandas_ranks(mixed);
  } catch (const std::invalid_argument&) {
    raised = true;
  }
  check(raised, "aware beside naive dates raise");
  // Only gaps: every rank is the count of values, 0.
  minera::detail::FrameKeyColumn gaps;
  gaps.cells = {py::none(), py::none()};
  check(minera::detail::frame_key_pandas_ranks(gaps) == std::vector<std::size_t>{0, 0}, "only gaps rank 0");
}

int main() {
  date_ranks();
  parallel_reads();
  first_error_in_file_order();
  filtered_table_rows();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_review_lr_tests: all passed\n";
  return 0;
}
