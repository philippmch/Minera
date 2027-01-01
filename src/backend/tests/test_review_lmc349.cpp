// Round LM-C349: columns of the reader's own that say what the last case of the
// same customer was like when a case began: whether it had come to a step, and
// what it had in a column by then.

#include "minera/csv_event_log_importer.hpp"
#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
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

EventLog log_of(const std::string& text) {
  CsvImportOptions read;
  read.case_id_column = "case_id";
  read.activity_column = "activity";
  read.timestamp_column = "timestamp";
  std::istringstream input(text);
  return import_csv_event_data(input, read).log;
}

LogFilterOptions options_of(const std::string& own_columns) {
  return parse_mine_params([&](std::string_view name) { return name == "own_columns_json" ? own_columns : std::string(); },
                           [&](std::string_view name) { return name == "own_columns_json"; })
      .filter;
}

// The value of `name` in each case that has one.
std::map<std::string, std::string> values_of(const EventLog& log, const std::string& name) {
  std::map<std::string, std::string> values;
  for (const auto& trace : log.traces)
    if (const auto* value = trace.attribute(name)) values[trace.case_id] = *value;
  return values;
}

using Values = std::map<std::string, std::string>;
void compare(const std::string& what, const Values& found, const Values& wanted) {
  std::string text;
  for (const auto& [id, value] : found) text += " " + id + "=" + value;
  check(found == wanted, what + ":" + text);
}

// Ann: a (1 to 9 January; sent back on the 3rd, closed by the night team), b (5 to 6), c (21). Ben: e, and f, which begins as e is sent back. Nobody: g.
const std::string kLog =
    "case_id,activity,timestamp,Customer,Team,Amount\n"
    "c,Open,2024-01-21 00:00:00,Ann,Day,5\n"
    "a,Open,2024-01-01 00:00:00, Ann ,Day,7\n"
    "a,Send back,2024-01-03 00:00:00,Ann,,7\n"
    "a,Close,2024-01-09 00:00:00,Ann,Night,7\n"
    "b,Open,2024-01-05 00:00:00,Ann,Late,9\n"
    "b,Close,2024-01-06 00:00:00,Ann,Late,9\n"
    "e,Open,2024-01-04 00:00:00,Ben,Day,1\n"
    "e,Send back,2024-01-06 00:00:00,Ben,Day,1\n"
    "f,Open,2024-01-06 00:00:00,Ben,,2\n"
    "g,Open,2024-01-06 00:00:00,,Day,3\n";

std::string column(const std::string& name, const std::string& rest) { return R"(["column",")" + name + R"(","previous",)" + rest + "]"; }

void values() {
  const auto log = log_of(kLog);
  const auto with = filter_event_log(log, with_columns_found(log, options_of("[" + column("Back", R"("Customer","step","Send back")") + "," +
                                                                              column("Closed", R"("case:Customer","step","Close")") + "," +
                                                                              column("Team then", R"("Customer","value","Team")") + "," +
                                                                              column("Got to", R"("Customer","value","concept:name")") + "," +
                                                                              column("Sum", R"("Customer","value","Amount")") + "]")));
  // Of a what was done by the 5th; of e the step of the very moment f began.
  compare("came to a step", values_of(with, "Back"), {{"b", "Yes"}, {"c", "No"}, {"f", "Yes"}});
  compare("not later than this one began", values_of(with, "Closed"), {{"b", "No"}, {"c", "Yes"}, {"f", "No"}});
  compare("what it had by then", values_of(with, "Team then"), {{"b", "Day"}, {"c", "Late"}, {"f", "Day"}});
  compare("how far it had come", values_of(with, "Got to"), {{"b", "Send back"}, {"c", "Close"}, {"f", "Send back"}});
  compare("a number", values_of(with, "Sum"), {{"b", "7"}, {"c", "9"}, {"f", "1"}});
}

// In the whole log, before the filters, which can ask for it; and of a column added before it.
void together() {
  const auto log = log_of(kLog);
  const std::string back = column("Back", R"("Customer","step","Send back")");
  auto options = options_of("[" + back + R"(,["column","Word","rules","fine"],["value","again"],["when","1","is","value","case:Back","","Yes"]])");
  compare("a column of it", values_of(filter_event_log(log, with_columns_found(log, options)), "Word"),
          {{"a", "fine"}, {"b", "again"}, {"c", "fine"}, {"e", "fine"}, {"f", "again"}, {"g", "fine"}});
  options.keep_case_ids = {"b"};
  compare("before cases are left out", values_of(filter_event_log(log, with_columns_found(log, options)), "Back"), {{"b", "Yes"}});
  // All are one customer's now: f begins as b, the one before it, is closed.
  compare("by a column added before it",
          values_of(filter_event_log(log, with_columns_found(log, options_of(R"([["column","All","rules","one"],["value","one"],["when","1","is","value","Customer","","Ann"],)" + column("Got to", R"("All","value","concept:name")") + "]"))), "Got to"),
          {{"b", "Open"}, {"c", "Open"}, {"e", "Send back"}, {"f", "Close"}, {"g", "Open"}});
  const OwnColumn by_itself = options_of("[" + back + "]").own_columns.front();
  check(looks_at_other_cases(by_itself) && !own_column_value(by_itself)(log.traces.front()), "no value by a case alone");
}

void refused(const std::string& what, const std::string& rows) {
  const auto log = log_of(kLog);
  try {
    (void)filter_event_log(log, with_columns_found(log, options_of(rows)));
    check(false, what + " is refused");
  } catch (const std::invalid_argument&) {
  }
}

}  // namespace

int main() {
  values();
  together();
  refused("whose cases", "[" + column("A", R"("","step","Close")") + "]");
  refused("no step", "[" + column("A", R"("Customer","step","")") + "]");
  refused("another word", "[" + column("A", R"("Customer","end","Close")") + "]");
  refused("a column of steps", R"([["step column","A","previous","Customer","step","Close"]])");
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
