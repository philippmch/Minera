#undef NDEBUG
// Review OD: rows of a CSV file written out again as the file has them, for a
// group's or a query's cases to open as a log of their own
// (csv_rows_as_written), and which rows an import left out.
#include <cassert>
#include <iostream>
#include <optional>
#include <random>
#include <sstream>
#include <string>
#include <vector>

#include "minera/csv_event_log_importer.hpp"
#include "minera/csv_row_selection.hpp"
#include "minera/csv_untimed_rows.hpp"

namespace {

using minera::csv_rows_as_written;

std::optional<std::string> rows(const std::string& text, std::vector<char> wanted, std::vector<std::size_t> left_out = {},
                                char delimiter = ',', std::optional<std::size_t> time_column = {},
                                std::vector<std::string> times = {},
                                std::vector<minera::CsvRowSelection::Changed> changed = {}) {
  minera::CsvRowSelection selection;
  selection.text = text;
  selection.delimiter = delimiter;
  selection.left_out = &left_out;
  selection.wanted = &wanted;
  selection.time_column = time_column;
  selection.time = [&](std::size_t row) { return std::string_view(times.at(row)); };
  selection.changed = &changed;
  return csv_rows_as_written(selection);
}

void written_as_the_file_has_them() {
  assert(rows("a,b\n1,x\n2,y\n3,z\n", {1, 0, 1}) == "a,b\n1,x\n3,z\n");
  // Quotes, line breaks in a field, Windows line ends, a byte order mark, no
  // line end at the end, blank lines (none of them a row).
  assert(rows("\xEF\xBB\xBF" "a,b\r\n1,\"x, \"\"q\"\"\r\nz\"\r\n\r\n  \r\n2,y", {1, 1}) ==
         "\xEF\xBB\xBF" "a,b\r\n1,\"x, \"\"q\"\"\r\nz\"\r\n2,y\r\n");
  // The rows the import left out are no rows of the log.
  assert(rows("a,b\n,x\n1,x\n2,\n2,y\n", {0, 1}, {0, 2}) == "a,b\n2,y\n");
  assert(rows("a,b\n1,x\n", {0}) == "a,b\n");
}

void refused_where_rows_are_not_certain() {
  assert(!rows("a,b\n1,x\n2,y\n", {1}));            // more rows than the log has
  assert(!rows("a,b\n1,x\n", {1, 1}));               // fewer
  assert(!rows("a,b\n1,x\n2,y\n", {1}, {5}));        // a row left out that is not there
  assert(!rows("a,b\n1,x,7\n2,y,8\n", {1, 1}));      // more fields than names: an index
  assert(!rows("a,b\r1,x\r2,y\r", {1, 1}));          // lines ended by a lone carriage return
  assert(!rows("", {}));
}

void times_that_need_the_other_rows() {
  const std::string text = "t;b\n03.04.2024 10:00;x\n\"2024-04-05 10:00\";y\n\"06.04.2024 9:00\";z\n;w\n";
  assert(rows(text, {1, 1, 1, 1}, {}, ';', 0, {"2024-04-03 10:00:00", "no", "2024-04-06 09:00:00", ""}) ==
         "t;b\n2024-04-03 10:00:00;x\n\"2024-04-05 10:00\";y\n2024-04-06 09:00:00;z\n;w\n");
  // A time nobody could read stays.
  assert(rows("b,t\nx,soon\n", {1}, {}, ',', 1, {"soon"}) == "b,t\nx,soon\n");
}

void changed_cells() {
  const std::string text = "a,t,b\n1,x,\"p, q\"\n2,05/04/2024,y\n3,z,\n4,w\n";
  assert(rows(text, {1, 1, 1, 0}, {}, ',', 1, {"x", "2024-04-05", "z", "w"},
              {{0, 0, "one"}, {0, 2, "say \"hi\", all"}, {1, 0, "two"}, {1, 2, "new"}, {2, 2, "last"}, {3, 2, "?"}}) ==
         "a,t,b\none,x,\"say \"\"hi\"\", all\"\ntwo,2024-04-05,new\n3,z,last\n");
  // The time itself changed; a row that is too short for the change.
  assert(rows("a,t\n1,05/04/2024\n", {1}, {}, ',', 1, {"2024-04-05"}, {{0, 1, "2024-05-05"}}) == "a,t\n1,2024-05-05\n");
  assert(!rows(text, {1, 1, 1, 1}, {}, ',', {}, {}, {{3, 2, "?"}}));
  // Blanks around a name would be gone when the rows are read.
  assert(!rows(text, {1, 1, 1, 0}, {}, ',', {}, {}, {{2, 2, " last"}}));
}

// Random tables: the rows of some cases, imported, are those cases.
void same_cases() {
  std::mt19937 random(7);
  const auto pick = [&](unsigned n) { return static_cast<unsigned>(random() % n); };
  std::size_t left = 0;
  for (int round = 0; round < 200; ++round) {
    const char delimiter = pick(2) ? ',' : ';';
    const std::string line_end = pick(2) ? "\n" : "\r\n";
    const std::string d(1, delimiter);
    std::string text = "case" + d + "step" + d + "when" + d + "note" + line_end;
    const auto count = 5 + pick(60);
    for (unsigned i = 0; i < count; ++i) {
      const auto day = 1 + pick(28), hour = pick(24), blank = pick(12);
      const auto two = [](unsigned n) { return (n < 10 ? "0" : "") + std::to_string(n); };
      text += (blank == 1 ? std::string() : "c" + std::to_string(pick(9))) + d;
      text += (blank == 2 ? std::string() : "s" + std::to_string(pick(4))) + d;
      text += (blank == 3 ? std::string("unknown") : blank == 4 ? std::string()
                                                                  : two(day) + ".03.2024 " + two(hour) + ":00") + d;
      text += pick(3) ? "n" : "\"a" + d + " \"\"b\"\"" + line_end + "c\"";
      text += line_end;
      if (pick(9) == 0) text += line_end;
    }
    minera::CsvImportOptions options;
    options.case_id_column = "case";
    options.activity_column = "step";
    options.timestamp_column = "when";
    options.delimiter = delimiter;
    const auto import = [&](const std::string& csv, minera::CsvUntimedRows& untimed) {
      std::istringstream input(csv);
      const minera::CsvUntimedRowsScope scope(true);
      auto data = minera::import_csv_event_data(input, options);
      untimed = scope.rows();
      return data;
    };
    minera::CsvUntimedRows untimed, none;
    const auto whole = import(text, untimed);
    left += untimed.left_out.size();
    assert(untimed.left_out.size() ==
           untimed.missing + untimed.unreadable + untimed.without_case + untimed.without_activity);
    std::vector<char> wanted(whole.table.rows.size());
    std::vector<std::string> times(wanted.size());
    std::vector<const minera::Trace*> kept;
    for (const auto& trace : whole.log.traces) {
      const bool keep = pick(2) != 0;
      if (keep) kept.push_back(&trace);
      for (const auto& event : trace.events) {
        wanted[event.input_order] = keep;
        times[event.input_order] = event.timestamp;
      }
    }
    const auto some = rows(text, wanted, untimed.left_out, delimiter, 2, times);
    assert(some);
    if (kept.empty()) continue;
    const auto part = import(*some, none);
    assert(none.left_out.empty());
    assert(part.log.traces.size() == kept.size());
    for (std::size_t t = 0; t < kept.size(); ++t) {
      const auto &before = *kept[t], &after = part.log.traces[t];
      assert(before.case_id == after.case_id && before.events.size() == after.events.size());
      for (std::size_t e = 0; e < before.events.size(); ++e) {
        assert(before.events[e].activity == after.events[e].activity);
        assert(before.events[e].timestamp == after.events[e].timestamp);
        const auto *note = before.events[e].attribute("note"), *same = after.events[e].attribute("note");
        assert(note && same && *note == *same);
      }
    }
  }
  assert(left > 50);
}

}  // namespace

int main() {
  written_as_the_file_has_them();
  refused_where_rows_are_not_certain();
  times_that_need_the_other_rows();
  changed_cells();
  same_cases();
  std::cout << "minera_review_od_tests: all checks passed\n";
}
