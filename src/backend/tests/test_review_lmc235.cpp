// Round LM-C235: columns of the reader's own.
//
// Whether an order was late, its margin, the group its region belongs to, how
// long the approval took or who approved it is on no line of an export; it had
// to be worked out in a spreadsheet before the log was opened.
// LogFilterOptions::own_columns (own_columns_json) adds such a column to every
// case, after the names given anew and before every other filter, which can
// ask about it as about any other.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <stdexcept>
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

struct Step {
  std::string name, time, who;
  std::map<std::string, std::string> cells;
};

EventAttribute attribute(const std::string& key, const std::string& value) {
  EventAttribute made;
  made.key = key;
  made.value = value;
  return made;
}

Trace trace_of(const std::string& id, const std::string& region, const std::vector<Step>& steps) {
  Trace trace;
  trace.case_id = id;
  if (!region.empty()) trace.attributes.push_back(attribute("Region", region));
  for (const auto& step : steps) {
    Event event;
    event.case_id = id;
    event.activity = step.name;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = step.time;
    event.resource = step.who;
    for (const auto& [key, value] : step.cells) event.attributes.push_back(attribute(key, value));
    trace.events.push_back(std::move(event));
  }
  return trace;
}

EventLog orders() {
  EventLog log;
  log.traces.push_back(trace_of("a", "Graz", {{"Order", "2025-03-10T09:00:00", "Ann", {{"Promised", "2025-03-12"}, {"Ordered", "100"}}},
                                              {"Approve", "2025-03-10T15:00:00", "Bob", {}},
                                              {"Approve", "2025-03-11T09:00:00", "Cy", {}},
                                              {"Deliver", "2025-03-14T09:00:00", "Dee", {{"Invoiced", "120.5"}}}}));
  log.traces.push_back(trace_of("b", "Wien", {{"Order", "2025-03-10T09:00:00", "Ann", {{"Promised", "2025-03-20"}, {"Ordered", "80"}}},
                                              {"Approve", "2025-03-10T10:30:00", "Ann", {}},
                                              {"Deliver", "2025-03-20T18:00:00", "Dee", {{"Invoiced", "60"}}}}));
  log.traces.push_back(trace_of("c", "Linz", {{"Order", "2025-03-17T09:00:00", "Eve", {{"Promised", "2025-03-19"}, {"Ordered", "0"}}}}));
  return log;
}

LogFilterOptions options_of(const std::map<std::string, std::string>& fields) {
  return parse_mine_params(
             [&](std::string_view name) {
               const auto found = fields.find(std::string(name));
               return found == fields.end() ? std::string() : found->second;
             },
             [&](std::string_view name) { return fields.contains(std::string(name)); })
      .filter;
}

// The column `name` of the cases left, "a:Yes b:No"; "-" where a case has none.
std::string column(const EventLog& log, const std::string& name) {
  std::string out;
  for (const auto& trace : log.traces) {
    const auto* value = trace.attribute(name);
    out += (out.empty() ? "" : " ") + trace.case_id + ":" + (value ? *value : "-");
  }
  return out;
}

std::string added(const std::string& rows, const std::string& name = "X", std::map<std::string, std::string> fields = {}) {
  fields["own_columns_json"] = "[[\"column\",\"" + name + "\"," + rows + "]";
  return column(filter_event_log(orders(), with_columns_found(orders(), options_of(fields))), name);
}

void expect(const std::string& got, const std::string& wanted, const std::string& what) {
  check(got == wanted, what + ": " + got + ", not " + wanted);
}

void refused(const std::string& json, const std::string& what) {
  try {
    (void)filter_event_log(orders(), options_of({{"own_columns_json", json}}));
    check(false, what + " is refused");
  } catch (const std::invalid_argument&) {
  }
}

void words_by_conditions() {
  expect(added(R"("rules","No"],["value","Yes"],["when","1","is","gap","step","Deliver","column","Promised","0.001",""])"), "a:Yes b:No c:No", "late or not");
  expect(added(R"("rules"],["value","South"],["when","1","is","value","Region","","Graz","Linz"],["value","East"],["when","1","is","value","Region","","Wien","Graz"])"),
         "a:South b:East c:South", "the first group a case fits");
  expect(added(R"("rules"],["value","big"],["when","1","is","number","Ordered","","100",""],["when","2","is","step","Deliver","",""])"), "a:big b:- c:-", "nothing where no group fits, and every line must hold");
}

void numbers_worked_out() {
  expect(added(R"("number"],["+","value","Invoiced","","last"],["-","value","Ordered","","last"])"), "a:20.5 b:-20 c:-", "a margin, and none where a part is missing");
  expect(added(R"("number"],["+","value","Invoiced","","last"],["/","value","Ordered","","last"])"), "a:1.205 b:0.75 c:-", "a share");
  expect(added(R"("number"],["+","constant","1"],["/","value","Ordered","","last"])"), "a:0.01 b:0.0125 c:-", "nothing divided by 0");
  expect(added(R"("number"],["+","constant","2"],["+","constant","3"],["*","constant","4"])"), "a:20 b:20 c:20", "worked out from the first to the last");
  expect(added(R"("number"],["+","times","Approve"])"), "a:2 b:1 c:0", "how often a step is done");
  expect(added(R"("number"],["+","times",""])"), "a:4 b:3 c:1", "the number of events");
  expect(added(R"("number"],["+","distinct","org:resource",""])"), "a:4 b:2 c:1", "the number of people");
  expect(added(R"("number"],["+","time","step","Order","step","Deliver","86400","","",""])"), "a:4 b:10.38 c:-", "days between two steps");
  expect(added(R"("number"],["+","time","start","","end","","3600","","",""])"), "a:96 b:249 c:0", "hours a case takes");
  // A date alone is that whole day: delivered on the 20th at six is not late.
  expect(added(R"("number"],["+","time","column","Promised","step","Deliver","86400","","",""])"), "a:1.38 b:0 c:-", "days after the promised date");
}

void taken_from_a_step() {
  expect(added(R"("taken","org:resource","Approve","last"])"), "a:Cy b:Ann c:-", "who approved, the last time");
  expect(added(R"("taken","org:resource","Approve","first"])"), "a:Bob b:Ann c:-", "and the first");
  expect(added(R"("taken","Invoiced","","last"])"), "a:120.5 b:60 c:-", "of any step");
}

void asked_about_as_any_other() {
  const std::string late = R"([["column","Late","rules","No"],["value","Yes"],["when","1","is","gap","step","Deliver","column","Promised","0.001",""],["column","Days","number"],["+","time","step","Order","step","Deliver","86400","","",""],["column","Bad","rules"],["value","bad"],["when","1","is","value","Late","","Yes"],["when","2","is","number","case:Days","","","5"]])";
  const auto log = filter_event_log(orders(), with_columns_found(orders(), options_of({{"own_columns_json", late}})));
  expect(column(log, "Bad"), "a:bad b:- c:-", "a column worked out from two others");
  check(log.traces[0].events.size() == 4 && log.traces[0].attributes.size() == 4, "nothing else is changed");
  const auto left = [&](std::map<std::string, std::string> fields) {
    fields["own_columns_json"] = late;
    auto options = with_columns_found(orders(), options_of(fields));
    std::string ids;
    for (const auto& trace : filter_event_log(orders(), options).traces) ids += trace.case_id;
    return ids;
  };
  expect(left({{"case_conditions_json", R"([["1","is","value","Late","","No"]])"}}), "bc", "a condition");
  expect(left({{"attribute_conditions_json", R"([["Late","","keep","Yes"]])"}}), "a", "a picked value");
  expect(left({{"numeric_attribute_key", "Days"}, {"numeric_attribute_min", "5"}}), "b", "a range");
  // The names given anew come first.
  expect(added(R"("number"],["+","times","Release"])", "X", {{"rename_activities_json", R"([["Approve","Release"]])"}}), "a:2 b:1 c:0", "a step by its new name");
}

void refusals() {
  refused(R"([["column","Region","rules"],["value","x"],["when","1","is","step","Order","",""]])", "a name the cases have");
  refused(R"([["column","Ordered","number"],["+","times",""]])", "a name the events have");
  refused(R"([["column","X","number"],["+","times",""],["column","X","number"],["+","times",""]])", "one name twice");
  refused(R"([["column","org:resource","number"],["+","times",""]])", "a name of the log's own columns");
  refused(R"([["column","","number"],["+","times",""]])", "no name");
  refused(R"([["column","X","number"]])", "nothing to reckon with");
  refused(R"([["column","X","rules"],["value","x"]])", "a word without conditions");
  refused(R"([["column","X","taken","","Approve","last"]])", "no column to take from");
  refused(R"([["+","times",""]])", "a part of no column");
  refused(R"([["column","X","number"],["%","times",""]])", "a sign it does not know");
}

// The open log's table has them behind its own columns, on each row of a case,
// also of a row that is changed itself (a step named anew).
void on_the_rows_of_the_table() {
  std::string text = "case_id,activity,timestamp,case:Region,Amount\n";
  for (int c = 0; c < 40; ++c)
    for (int e = 0; e < 2 + c % 3; ++e)
      text += "k" + std::to_string(c) + "," + (e == 0 ? "Open" : e == 1 ? "Check" : "Close") + ",2024-01-0" + std::to_string(1 + e) +
              " 10:00:00," + (c % 2 ? "Nord" : "West") + "," + std::to_string(c * 10 + e) + "\n";
  CsvImportOptions read;
  read.case_id_column = "case_id";
  read.activity_column = "activity";
  read.timestamp_column = "timestamp";
  std::istringstream input(text);
  auto data = import_csv_event_data(input, read);
  const auto source = ActiveEventSource::from_csv(std::move(data), {"own.csv", "csv", text}, {"case_id", "activity", "timestamp", "", ""});
  auto options = with_columns_found(source.checked_log(), options_of({
      {"own_columns_json", R"([["column","Closed","rules","No"],["value","Yes"],["when","1","is","step","Close","",""],["column","Top","number"],["+","value","Amount","","largest"]])"},
      {"rename_activities_json", R"([["Check","Look"]])"}}));
  const auto with = source.with_filters(options);
  const auto& table = with.checked_table();
  const auto& before = source.checked_table();
  const auto& rows = with.source_row_ordinals();
  const auto at = [&](const std::string& name) {
    for (std::size_t column = 0; column < table.columns.size(); ++column)
      if (table.columns[column] == name) return column;
    return table.columns.size();
  };
  const auto closed = at("case:Closed"), top = at("case:Top"), step = at("concept:name") < table.columns.size() ? at("concept:name") : at("activity");
  check(table.columns.size() == before.columns.size() + 2 && closed < table.columns.size() && top < table.columns.size(), "two columns more");
  check(table.rows.size() == before.rows.size() && rows.size() == table.rows.size(), "as many rows");
  if (closed >= table.columns.size() || top >= table.columns.size() || step >= table.columns.size()) return;
  bool right = true, own = true;
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    const auto& cells = table.rows[row];
    const auto& source_cells = before.rows[rows[row]];
    const int c = std::stoi(std::as_const(source_cells[0])->value.substr(1)), steps = 2 + c % 3;
    right = right && cells[closed] && cells[closed]->value == (steps > 2 ? "Yes" : "No") && cells[top] && cells[top]->value == std::to_string(c * 10 + steps - 1);
    for (std::size_t column = 0; column < before.columns.size(); ++column) {
      const auto& was = source_cells[column];
      const auto& now = cells[column];
      own = own && was.has_value() == now.has_value() && (!was || now->value == (column == step && was->value == "Check" ? "Look" : was->value));
    }
  }
  check(right, "every row of a case has the case's values");
  check(own, "the log's own cells stay");
}

}  // namespace

int main() {
  words_by_conditions();
  numbers_worked_out();
  taken_from_a_step();
  asked_about_as_any_other();
  refusals();
  on_the_rows_of_the_table();
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
