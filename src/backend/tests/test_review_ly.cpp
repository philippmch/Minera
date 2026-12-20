// Round LY: big CSV logs read faster, and every cell is smaller again.
//
// - A date's text (NativeDate::value) is a HeapString, one pointer to its own
//   copy, so every attribute's typed value is 40 bytes instead of 64 whether
//   it holds a date or not: an attribute is 128 bytes, a table cell 136.
// - The CSV reader cuts an unquoted field whole instead of a character at a
//   time, reads the kept rows' times on several threads, sorts the cases by
//   place and moves each once, marks blank further cells in one byte each,
//   and types further columns without printing their numbers again.
// The rows, cases, times and frame columns read as before.

#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/event_log.hpp"

#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <unordered_set>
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

void sizes() {
#if defined(__GLIBCXX__) && defined(__x86_64__)
  check(sizeof(EventAttribute) == 128, "an attribute is 128 bytes: " + std::to_string(sizeof(EventAttribute)));
  check(sizeof(std::optional<EventAttribute>) == 136, "a table cell is 136 bytes");
  check(sizeof(NativeAttributeValue) == 40, "a typed value is 40 bytes");
  check(sizeof(NativeDate) == 24, "a date is 24 bytes");
  check(sizeof(Event) == 320, "an event is 320 bytes");
#endif
  check(sizeof(HeapString) == sizeof(void*), "a heap string is one pointer");
}

void heap_strings() {
  HeapString empty;
  check(empty.empty() && empty.str().empty() && empty == std::string() && empty.size() == 0, "empty");
  const std::string text = "2024-01-02T03:04:05.123456789+01:00";
  HeapString date(text);
  check(date == text && date.str() == text && date.size() == text.size(), "reads as its text");
  HeapString copy = date;
  check(copy == date && copy.c_str() != date.c_str(), "a copy is its own");
  HeapString moved = std::move(copy);
  check(moved == text && copy.empty(), "a move takes the text");
  moved = std::string("2020-05-06");
  check(moved == "2020-05-06" && moved < date && date > moved, "assigns and orders");
  moved.edit([](std::string& value) { value += " 00:00:00"; });
  check(moved == "2020-05-06 00:00:00", "edits through a std::string&");
  const std::string& bound = date;
  check(&bound == &date.str(), "binds to const std::string&");
  const std::string other = "x";
  const std::string& either = text.empty() ? other : date;  // reads as its text in a ternary
  check(either == text, "ternary with a std::string");
  std::ostringstream out;
  out << date;
  check(out.str() == text, "prints");
  check(std::hash<std::string>{}(date.str()) == std::hash<std::string>{}(text), "hashes as its text");
  moved = HeapString();
  check(moved.empty(), "cleared");
}

void dates() {
  const NativeDate plain{"2024-01-02 03:04:05"};
  check(plain.value == "2024-01-02 03:04:05" && plain.resolution == NativeDateResolution::kMicrosecond &&
            !plain.timezone,
        "built from its text");
  const NativeDate zoned{"2024-01-02 03:04:05", NativeDateResolution::kNanosecond, std::string("UTC")};
  check(zoned.resolution == NativeDateResolution::kNanosecond && zoned.timezone && *zoned.timezone == "UTC",
        "built with resolution and zone");
  check(plain == zoned, "equal by value");
  EventAttribute attribute{"time:timestamp", "2024-01-02 03:04:05", AttributeKind::kDate};
  attribute.typed_value = zoned;
  const EventAttribute copy = attribute;
  check(copy == attribute && std::get<NativeDate>(copy.typed_value).value == "2024-01-02 03:04:05",
        "an attribute with a date copies and compares");
  NativeAttributeValue value = NativeDate{"2001-02-03"};
  check(std::get<NativeDate>(value).value.str() == "2001-02-03", "a typed value holds a date");
  value = std::int64_t{4};
  check(std::get<std::int64_t>(value) == 4, "and other values");
}

CsvEventData read(const std::string& text, const std::string& lifecycle = "") {
  std::istringstream csv(text);
  CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "activity";
  options.timestamp_column = "time";
  options.lifecycle_column = lifecycle;
  return import_csv_event_data(csv, options);
}

void csv_fields() {
  // Quoted fields with delimiters, doubled quotes, text after the closing
  // quote, a literal quote inside an unquoted field and padded cells.
  const auto data = read(
      "case,activity,time,note,amount\n"
      "c1,\"Send, then wait\",2024-01-02 10:00:00,\"say \"\"hi\"\"\"x,  7 \n"
      "c1,Check,2024-01-01 09:00:00,5\" pipe,\n"
      "c0, Open ,2024-01-03 08:00:00,,3\n");
  check(data.log.traces.size() == 2 && data.log.traces[0].case_id == "c0", "cases by id");
  const auto& c1 = data.log.traces[1];
  check(c1.events.size() == 2 && c1.events[0].activity == "Check" && c1.events[1].activity == "Send, then wait",
        "events by time, quoted delimiter kept");
  check(c1.events[1].attribute("note") && *c1.events[1].attribute("note") == "say \"hi\"x", "doubled quote");
  check(c1.events[0].attribute("note") && *c1.events[0].attribute("note") == "5\" pipe", "literal quote");
  check(c1.events[1].attribute("amount") && *c1.events[1].attribute("amount") == "7", "padded cell trimmed");
  check(!c1.events[0].attribute("amount"), "blank cell missing");
  check(data.log.traces[0].events[0].activity == "Open", "padded activity trimmed");
  check(data.table.rows.size() == 3 && data.table.rows[0][4] && data.table.rows[0][4]->value == "7",
        "table cell trimmed");
  check(data.table.rows[1][4] && data.table.rows[1][4]->value.empty(), "table keeps a blank cell");
  bool refused = false;
  try {
    (void)read("case,activity,time\nc1,\"open,2024-01-01\n");
  } catch (const std::exception&) {
    refused = true;
  }
  check(refused, "an unterminated quote is refused");
}

void csv_many_rows() {
  // Enough rows for the reader's threads: times out of order inside cases,
  // cases out of order, blank cells in a column of numbers.
  std::ostringstream text;
  text << "case,activity,time,amount,flag\n";
  const int cases = 3000, steps = 12;
  for (int step = steps - 1; step >= 0; --step)
    for (int c = cases - 1; c >= 0; --c) {
      text << "k" << c << ",Step " << step << ",2024-0" << (1 + step % 9) << "-1" << (step % 9) << " 0" << (c % 10)
           << ":00:00,";
      if ((c + step) % 3 != 0) text << (c * 1.5);
      text << "," << ((c + step) % 2 ? "true" : "false") << "\n";
    }
  const auto data = read(text.str());
  check(data.log.traces.size() == static_cast<std::size_t>(cases), "every case");
  check(data.table.rows.size() == static_cast<std::size_t>(cases * steps), "every row");
  bool sorted = true, timed = true;
  for (std::size_t t = 1; t < data.log.traces.size(); ++t)
    sorted = sorted && data.log.traces[t - 1].case_id < data.log.traces[t].case_id;
  for (const auto& trace : data.log.traces)
    for (std::size_t e = 1; e < trace.events.size(); ++e)
      timed = timed && trace.events[e - 1].timestamp <= trace.events[e].timestamp;
  check(sorted, "cases in id order");
  check(timed, "events in time order");
  const auto& columns = data.log.dataframe_columns;
  check(columns != nullptr, "frame columns");
  if (columns) {
    std::map<std::string, DataFrameColumnType> types;
    for (const auto& column : columns->columns) types[column.key] = column.type;
    check(types["amount"] == DataFrameColumnType::kFloat64, "amount reads as numbers");
    check(types["flag"] == DataFrameColumnType::kBool, "flag reads as booleans");
    bool missing = false;
    for (const auto& column : columns->columns)
      if (column.key == "amount") missing = column.missing_cell;
    check(missing, "amount has gaps");
    check(columns->row_index.size() == static_cast<std::size_t>(cases * steps), "frame row places");
  }
}

void csv_literal_blank() {
  // Round IU's literal column (ints past int64 beside a negative cell): its
  // blank cells read as '' on the events and in the table (the blank marks).
  const auto data = read(
      "case,activity,time,big\n"
      "a,x,2024-01-01 00:00:00,18446744073709551615\n"
      "a,y,2024-01-02 00:00:00,\n"
      "a,z,2024-01-03 00:00:00,-1\n");
  const auto& events = data.log.traces.at(0).events;
  check(events.size() == 3 && events[1].attribute("big") && events[1].attribute("big")->empty(),
        "a literal column keeps a blank cell as ''");
}

}  // namespace

int main() {
  sizes();
  heap_strings();
  dates();
  csv_fields();
  csv_many_rows();
  csv_literal_blank();
  if (failures != 0) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LY checks passed\n";
  return 0;
}
