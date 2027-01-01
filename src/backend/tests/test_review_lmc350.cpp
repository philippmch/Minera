// Round LM-C350: columns of the reader's own that say how long the last case of
// the same customer took, and how many of the last ones in a row came to a step.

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

// Ann: a (1 to 4 January, missed on the 3rd), b (5 to 7, missed on the 6th), c (8 to 30, missed only on the 20th), d (10), e (21, when c has missed
// too but d has not), Ben: f (1 to 2, missed), g (2 to 3, which begins as f ends, missed), h (9). Nobody: i. Not in the order they began.
const std::string kLog =
    "case_id,activity,timestamp,Customer\n"
    "e,Open,2024-01-21 00:00:00,Ann\n"
    "a,Open,2024-01-01 00:00:00, Ann \n"
    "a,Missed,2024-01-03 00:00:00,Ann\n"
    "a,Missed,2024-01-03 12:00:00,Ann\n"
    "a,Close,2024-01-04 00:00:00,Ann\n"
    "b,Open,2024-01-05 00:00:00,Ann\n"
    "b,Missed,2024-01-06 00:00:00,Ann\n"
    "b,Close,2024-01-07 12:00:00,Ann\n"
    "c,Open,2024-01-08 00:00:00,Ann\n"
    "c,Missed,2024-01-20 00:00:00,Ann\n"
    "c,Close,2024-01-30 00:00:00,Ann\n"
    "d,Open,2024-01-10 00:00:00,Ann\n"
    "f,Open,2024-01-01 00:00:00,Ben\n"
    "f,Missed,2024-01-02 00:00:00,Ben\n"
    "g,Open,2024-01-02 00:00:00,Ben\n"
    "g,Missed,2024-01-03 00:00:00,Ben\n"
    "h,Open,2024-01-09 00:00:00,Ben\n"
    "i,Open,2024-01-06 00:00:00,\n";

std::string column(const std::string& name, const std::string& term) { return R"(["column",")" + name + R"(","number"],)" + term; }

void values() {
  const auto log = log_of(kLog);
  const auto with = filter_event_log(log, with_columns_found(log, options_of("[" + column("Took", R"(["+","took","Customer","86400"])") + "," +
                                                                              column("Hours", R"(["+","took","case:Customer","3600"])") + "," +
                                                                              column("Row", R"(["+","streak","Customer","Missed"])") + "]")));
  // c still goes on as d begins; d, of one event, took no time at all.
  compare("how long the last one took", values_of(with, "Took"), {{"b", "3"}, {"c", "2.5"}, {"e", "0"}, {"g", "1"}, {"h", "1"}});
  compare("in hours", values_of(with, "Hours"), {{"b", "72"}, {"c", "60"}, {"e", "0"}, {"g", "24"}, {"h", "24"}});
  compare("how many in a row", values_of(with, "Row"), {{"b", "1"}, {"c", "2"}, {"d", "0"}, {"e", "0"}, {"g", "1"}, {"h", "2"}});
}

// One that comes to the step late counts from then on.
void later() {
  const auto log = log_of("case_id,activity,timestamp,Customer\n"
                          "a,Open,2024-01-01 00:00:00,Ann\na,Missed,2024-01-10 00:00:00,Ann\n"
                          "b,Open,2024-01-02 00:00:00,Ann\nb,Missed,2024-01-03 00:00:00,Ann\n"
                          "c,Open,2024-01-04 00:00:00,Ann\nc,Missed,2024-01-05 00:00:00,Ann\n"
                          "d,Open,2024-01-10 00:00:00,Ann\n");
  auto options = options_of("[" + column("Row", R"(["+","streak","Customer","Missed"])") + "]");
  compare("one that comes to it late", values_of(filter_event_log(log, with_columns_found(log, options)), "Row"), {{"b", "0"}, {"c", "1"}, {"d", "3"}});
  options.keep_case_ids = {"d"};
  compare("before cases are left out", values_of(filter_event_log(log, with_columns_found(log, options)), "Row"), {{"d", "3"}});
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
  later();
  refused("whose cases", "[" + column("A", R"(["+","took","","86400"])") + "]");
  refused("no unit", "[" + column("A", R"(["+","took","Customer","0"])") + "]");
  refused("no step", "[" + column("A", R"(["+","streak","Customer",""])") + "]");
  refused("a column of steps", R"([["step column","A","number"],["+","took","Customer","86400"]])");
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
