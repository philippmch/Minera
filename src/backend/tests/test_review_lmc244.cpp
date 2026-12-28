// Round LM-C244: columns of the reader's own for every step, on a log whose
// steps are many.
//
// The open log's table gets the values of such columns cell by cell. The first
// step of its kind is written out in full, the others take their cells from
// it, so every kind of step has to come out as if it were written out itself:
// one without a value, one with two of them, one whose case has a column of
// the reader's own as well.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <iostream>
#include <map>
#include <sstream>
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

using Expected = std::map<std::string, std::string>;

std::string name_of(int step) { return step == 0 ? "Open" : step == 1 ? "Check" : step == 2 ? "Pack" : "Close"; }
int steps_of(int c) { return 1 + c % 4; }
// Every fifth step has no amount.
bool has_amount(int c, int e) { return (c + e) % 5 != 0; }

std::string log_text(int cases) {
  std::string text = "case_id,activity,timestamp,case:Region,Amount,Note\n";
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < steps_of(c); ++e)
      text += "k" + std::to_string(c) + "," + name_of(e) + ",2024-01-0" + std::to_string(1 + e) + " 10:00:00," + (c % 2 ? "Nord" : "West") + "," +
              (has_amount(c, e) ? std::to_string(c * 10 + e) : "") + "," + (c % 3 ? "" : "n" + std::to_string(c)) + "\n";
  return text;
}

ActiveEventSource source_of(const std::string& text) {
  CsvImportOptions read;
  read.case_id_column = "case_id";
  read.activity_column = "activity";
  read.timestamp_column = "timestamp";
  std::istringstream input(text);
  auto data = import_csv_event_data(input, read);
  return ActiveEventSource::from_csv(std::move(data), {"own.csv", "csv", text}, {"case_id", "activity", "timestamp", "", ""});
}

// `wanted` tells the values of the added columns of step e of case c; a name it leaves out has to be without a value.
template <class Wanted>
void compare(const std::string& what, const std::string& own_columns, const std::vector<std::string>& names, Wanted wanted) {
  const auto source = source_of(log_text(60));
  const auto options = parse_mine_params([&](std::string_view name) { return name == "own_columns_json" ? own_columns : std::string(); },
                                         [&](std::string_view name) { return name == "own_columns_json"; })
                           .filter;
  const auto with = source.with_filters(with_columns_found(source.checked_log(), options));
  const auto& table = with.checked_table();
  const auto& before = source.checked_table();
  const auto& rows = with.source_row_ordinals();
  check(table.rows.size() == before.rows.size() && rows.size() == table.rows.size(), what + ": as many rows");
  check(table.columns.size() == before.columns.size() + names.size(), what + ": as many columns more as were made");
  std::map<std::string, std::size_t> at;
  for (std::size_t c = 0; c < table.columns.size(); ++c) at[table.columns[c]] = c;
  for (const auto& name : names)
    if (!at.count(name)) return check(false, what + ": no column " + name);
  std::map<std::string, int> seen;
  int wrong = 0, changed = 0;
  for (std::size_t row = 0; row < table.rows.size() && row < rows.size(); ++row) {
    const auto& cells = table.rows[row];
    const auto& source_cells = before.rows[rows[row]];
    const std::string id = std::as_const(source_cells[0])->value;
    const int c = std::stoi(id.substr(1)), e = seen[id]++;
    const Expected values = wanted(c, e);
    for (const auto& name : names) {
      const auto& cell = cells[at[name]];
      const auto value = values.find(name);
      const bool empty = !cell || cell->is_null || cell->value.empty();
      if (value == values.end() ? !empty : empty || !(cell->value == value->second)) {
        if (++wrong < 4)
          std::cerr << "  " << id << " step " << e << ", " << name << ": " << (empty ? std::string("(none)") : std::string(cell->value)) << " instead of "
                    << (value == values.end() ? "(none)" : value->second) << '\n';
      }
    }
    for (std::size_t column = 0; column < before.columns.size(); ++column)
      if (source_cells[column].has_value() != cells[column].has_value() || (cells[column] && !(cells[column]->value == source_cells[column]->value))) ++changed;
  }
  check(wrong == 0, what + ": " + std::to_string(wrong) + " cells wrong");
  check(changed == 0, what + ": " + std::to_string(changed) + " of the log's own cells changed");
}

Expected twice(int c, int e) { return has_amount(c, e) ? Expected{{"Twice", std::to_string(2 * (c * 10 + e))}} : Expected{}; }

}  // namespace

int main() {
  const std::string number = R"(["step column","Twice","number"],["+","value","Amount","","last"],["*","constant","2"])";
  const std::string words = R"(["step column","End","rules"],["value","Yes"],["when","1","is","first","Close"])";
  const std::string of_case = R"(["column","Steps","number"],["+","times",""])";

  compare("one column of steps", "[" + number + "]", {"Twice"}, twice);
  compare("two columns of steps, not on every step", "[" + number + "," + words + "]", {"Twice", "End"}, [](int c, int e) {
    auto made = twice(c, e);
    if (e == 3) made["End"] = "Yes";
    return made;
  });
  compare("columns of steps and of cases", "[" + number + "," + words + "," + of_case + "]", {"Twice", "End", "case:Steps"}, [](int c, int e) {
    auto made = twice(c, e);
    if (e == 3) made["End"] = "Yes";
    made["case:Steps"] = std::to_string(steps_of(c));
    return made;
  });
  compare("a column of cases alone", "[" + of_case + "]", {"case:Steps"}, [](int c, int) { return Expected{{"case:Steps", std::to_string(steps_of(c))}}; });
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
