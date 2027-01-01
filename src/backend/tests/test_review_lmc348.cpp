// Round LM-C348: columns of the reader's own that look at the other cases with
// the same customer, machine or patient: how many came before a case, how many
// of those were still open, and how long since the last one.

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

// Ann: a (1 to 3 January), b (2 to 11), c (5), d (21). Ben: e (4 to 6), f (6, as e ends). Nobody: g. Cases of the log not in the order they began.
const std::string kLog =
    "case_id,activity,timestamp,Customer,Site\n"
    "d,Open,2024-01-21 00:00:00,Ann,X\n"
    "d,Close,2024-01-21 12:00:00,Ann,X\n"
    "a,Open,2024-01-01 00:00:00, Ann ,X\n"
    "a,Close,2024-01-03 00:00:00,Ann,X\n"
    "b,Open,2024-01-02 00:00:00,Ann,X\n"
    "b,Close,2024-01-11 00:00:00,Ann,X\n"
    "c,Open,2024-01-05 00:00:00,,X\n"
    "c,Close,2024-01-05 06:00:00,Ann,X\n"
    "e,Open,2024-01-04 00:00:00,Ben,Y\n"
    "e,Close,2024-01-06 00:00:00,Ben,Y\n"
    "f,Open,2024-01-06 00:00:00,Ben,Y\n"
    "f,Close,2024-01-07 00:00:00,Ben,Y\n"
    "g,Open,2024-01-06 00:00:00,,Y\n"
    "g,Close,2024-01-07 00:00:00,,Y\n";

std::string column(const std::string& name, const std::string& term) { return R"(["column",")" + name + R"(","number"],)" + term; }

void values() {
  const auto log = log_of(kLog);
  const auto with = filter_event_log(log, with_columns_found(log, options_of("[" + column("Before", R"(["+","earlier","Customer","any"])") + "," +
                                                                              column("Open", R"(["+","earlier","Customer","open"])") + "," +
                                                                              column("Since", R"(["+","since","Customer","ended","86400"])") + "," +
                                                                              column("Began", R"(["+","since","Customer","began","3600"])") + "]")));
  compare("cases before", values_of(with, "Before"), {{"a", "0"}, {"b", "1"}, {"c", "2"}, {"d", "3"}, {"e", "0"}, {"f", "1"}});
  // One that ends as the other begins is over.
  compare("still open", values_of(with, "Open"), {{"a", "0"}, {"b", "1"}, {"c", "1"}, {"d", "0"}, {"e", "0"}, {"f", "0"}});
  // c ended after b began but before b ended: of d the last end counts.
  compare("days since the last one ended", values_of(with, "Since"), {{"b", "0"}, {"c", "0"}, {"d", "10"}, {"f", "0"}});
  compare("hours since the last one began", values_of(with, "Began"), {{"b", "24"}, {"c", "72"}, {"d", "384"}, {"f", "48"}});
}

// Together with other terms and columns, before the filters, and by a column added before it.
void together() {
  const auto log = log_of(kLog);
  const std::string nth = column("Nth", R"(["+","earlier","Customer","any"],["+","constant","1"])");
  auto options = options_of("[" + nth + R"(,["column","Again","rules","No"],["value","Yes"],["when","1","is","number","case:Nth","","2",""]])");
  compare("a column of it", values_of(filter_event_log(log, with_columns_found(log, options)), "Again"),
          {{"a", "No"}, {"b", "Yes"}, {"c", "Yes"}, {"d", "Yes"}, {"e", "No"}, {"f", "Yes"}, {"g", "No"}});
  options.keep_case_ids = {"d"};
  compare("counted before cases are left out", values_of(filter_event_log(log, with_columns_found(log, options)), "Nth"), {{"d", "4"}});
  compare("of a column added before it",
          values_of(filter_event_log(log, with_columns_found(log, options_of(R"([["column","Place","rules","north"],["value","south"],["when","1","is","value","Site","","Y"],)" +
                                                                              column("Of place", R"(["+","earlier","Place","any"])") + "]"))),
                    "Of place"),
          {{"a", "0"}, {"b", "1"}, {"c", "2"}, {"d", "3"}, {"e", "0"}, {"f", "1"}, {"g", "2"}});
  OwnColumn by_itself = options_of("[" + nth + "]").own_columns.front();
  check(looks_at_other_cases(by_itself), "it looks at the other cases");
  check(!own_column_value(by_itself)(log.traces.front()), "no value by a case alone");
  const auto each = own_column_values(log, by_itself);
  check(each(log.traces[3], 3) && each(log.traces[3], 3)->value == "4" && !each(log.traces[6], 6), "by a case's place in the log");
}

// A hundred thousand cases that are all open at once.
void many() {
  EventLog log;
  for (int c = 0; c < 100'000; ++c) {
    Trace trace;
    trace.case_id = std::to_string(c);
    trace.attributes.push_back(EventAttribute{"Customer", "one", AttributeKind::kString});
    for (const std::string& time : {std::string("2024-01-01T00:00:00"), std::string("2024-02-01T00:00:00")}) {
      Event event;
      event.activity = "Step";
      event.timestamp = time;
      trace.events.push_back(event);
    }
    log.traces.push_back(std::move(trace));
  }
  const auto open = own_column_values(log, options_of("[" + column("Open", R"(["+","earlier","case:Customer","open"])") + "]").own_columns.front());
  check(open(log.traces.back(), 99'999) && open(log.traces.back(), 99'999)->value == "99999", "all open at once");
}

void refused(const std::string& what, const std::string& rows) {
  try {
    (void)options_of(rows);
    check(false, what + " is refused");
  } catch (const std::invalid_argument&) {
  }
}

}  // namespace

int main() {
  values();
  together();
  many();
  refused("no column", "[" + column("A", R"(["+","earlier","","any"])") + "]");
  refused("another word", "[" + column("A", R"(["+","earlier","Customer","closed"])") + "]");
  refused("since what", "[" + column("A", R"(["+","since","Customer","","86400"])") + "]");
  refused("no unit", "[" + column("A", R"(["+","since","Customer","ended","0"])") + "]");
  refused("a column of steps", R"([["step column","A","number"],["+","earlier","Customer","any"]])");
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
