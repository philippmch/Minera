// Round LM-C238: columns of the reader's own that every step has for itself.
//
// The team of whoever did a step, or price times quantity on each line of an
// order, is a value of the step and not of its case: a column of LM-C235 gave
// every case one. A column whose first row is "step column" is worked out for
// each step as if it were the only one of its case, and is an attribute of the
// step from then on, for the filters, the columns after it and the open log's
// table.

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

// The column `name` of the steps left, "a:Yes,No b:No"; "-" where a step has none.
std::string column(const EventLog& log, const std::string& name) {
  std::string out;
  for (const auto& trace : log.traces) {
    out += (out.empty() ? "" : " ") + trace.case_id + ":";
    for (std::size_t e = 0; e < trace.events.size(); ++e) {
      const auto* value = trace.events[e].attribute(name);
      out += (e ? "," : "") + (value ? *value : std::string("-"));
    }
  }
  return out;
}

std::string added(const std::string& rows, const std::string& name = "X", std::map<std::string, std::string> fields = {}) {
  fields["own_columns_json"] = "[[\"step column\",\"" + name + "\"," + rows + "]";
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

void words_for_steps() {
  expect(added(R"("rules","others"],["value","Team A"],["when","1","is","value","org:resource","","Ann","Bob"])"),
         "a:Team A,Team A,others,others b:Team A,Team A,others c:others", "the team of whoever did it");
  expect(added(R"("rules"],["value","sign"],["when","1","is","first","Approve","Order"],["when","2","not","value","org:resource","","Ann"])"),
         "a:-,sign,sign,- b:-,-,- c:sign", "which step it is and who did it, nothing elsewhere");
  expect(added(R"("rules","in time"],["value","late"],["when","1","is","gap","start","","date","2025-03-14","0.001",""])"),
         "a:in time,in time,in time,in time b:in time,in time,late c:late", "when the step itself is done");
  // What the case has can be asked beside it.
  expect(added(R"("rules"],["value","Graz order"],["when","1","is","value","case:Region","","Graz"],["when","2","is","number","Ordered","","50",""])"),
         "a:Graz order,-,-,- b:-,-,- c:-", "a column of the case beside one of the step");
}

void numbers_for_steps() {
  expect(added(R"("number"],["+","value","Ordered","","last"],["*","constant","1.2"])"), "a:120,-,-,- b:96,-,- c:0", "a number of the step alone");
  expect(added(R"("number"],["+","time","column","Promised","start","","86400","","",""])"), "a:-1.62,-,-,- b:-9.62,-,- c:-1.62",
         "from a date of the step to when it is done");
}

void asked_about_as_any_other() {
  const std::string team = R"([["step column","Team","rules","B"],["value","A"],["when","1","is","value","org:resource","","Ann","Eve"],["step column","Big","number"],["+","value","Ordered","","last"],["column","Approved by","taken","Team","Approve","last"]])";
  const auto left = [&](std::map<std::string, std::string> fields) {
    fields["own_columns_json"] = team;
    return filter_event_log(orders(), with_columns_found(orders(), options_of(fields)));
  };
  const auto ids = [](const EventLog& log) {
    std::string out;
    for (const auto& trace : log.traces) out += trace.case_id;
    return out;
  };
  const auto whole = left({});
  expect(column(whole, "Team"), "a:A,B,B,B b:A,A,B c:A", "beside the other columns");
  check(whole.traces[0].attribute("Approved by") && *whole.traces[0].attribute("Approved by") == "B" &&
            *whole.traces[1].attribute("Approved by") == "A" && !whole.traces[2].attribute("Approved by"),
        "a column of the case worked out from one of the steps");
  check(whole.traces[0].attributes.size() == 2 && whole.traces[0].events.size() == 4 && whole.traces[0].events[0].timestamp == "2025-03-10T09:00:00" &&
            whole.traces[0].events[3].activity == "Deliver" && whole.traces[0].events[0].attributes.size() == 4,
        "the steps keep their places and what they had");
  expect(ids(left({{"attribute_conditions_json", R"([["Team","Approve","keep","A"]])"}})), "b", "a picked value at a step");
  expect(ids(left({{"case_conditions_json", R"([["1","is","value","Team","Approve","B"]])"}})), "a", "a condition");
  expect(ids(left({{"case_attribute_key", "Team"}, {"remove_case_attribute_values", "B"}})), "c", "values picked as of a case");
  const auto numbers = left({{"numeric_attribute_key", "Big"}, {"numeric_attribute_min", "90"}, {"numeric_attribute_mode", "events"}});
  check(numbers.traces.size() == 1 && numbers.traces[0].events.size() == 1, "a range takes the steps in it, as of the log's own columns");
  // The names given anew come first.
  expect(added(R"("rules","B"],["value","A"],["when","1","is","value","org:resource","","Anna"])", "X", {{"rename_resources_json", R"([["Ann","Anna"]])"}}),
         "a:A,B,B,B b:A,A,B c:B", "a person by the new name");
}

void refusals() {
  refused(R"([["step column","Promised","rules"],["value","x"],["when","1","is","first","Order"]])", "a name the first step has");
  refused(R"([["step column","Invoiced","rules"],["value","x"],["when","1","is","first","Order"]])", "a name a later step has");
  refused(R"([["step column","Region","rules"],["value","x"],["when","1","is","first","Order"]])", "a name the cases have");
  refused(R"([["step column","X","number"],["+","times",""],["column","X","number"],["+","times",""]])", "one name twice");
}

// The open log's table has them behind its own columns, one value a row, and the frame knows them as columns of the steps.
void on_the_rows_of_the_table() {
  std::string text = "case_id,activity,timestamp,case:Region,Amount\n";
  for (int c = 0; c < 40; ++c)
    for (int e = 0; e < 2 + c % 3; ++e)
      text += "k" + std::to_string(c) + "," + (e == 0 ? "Open" : e == 1 ? "Check" : "Close") + ",2024-01-0" + std::to_string(1 + e) + " 10:00:00," +
              (c % 2 ? "Nord" : "West") + "," + std::to_string(c * 10 + e) + "\n";
  CsvImportOptions read;
  read.case_id_column = "case_id";
  read.activity_column = "activity";
  read.timestamp_column = "timestamp";
  std::istringstream input(text);
  auto data = import_csv_event_data(input, read);
  const auto source = ActiveEventSource::from_csv(std::move(data), {"own.csv", "csv", text}, {"case_id", "activity", "timestamp", "", ""});
  const auto options = with_columns_found(source.checked_log(), options_of({{"own_columns_json",
      R"([["step column","Twice","number"],["+","value","Amount","","last"],["*","constant","2"],["step column","End","rules"],["value","Yes"],["when","1","is","first","Close"],["column","Steps","number"],["+","times",""]])"}}));
  const auto with = source.with_filters(options);
  const auto& table = with.checked_table();
  const auto& before = source.checked_table();
  const auto& rows = with.source_row_ordinals();
  const auto at = [&](const std::string& name) {
    for (std::size_t c = 0; c < table.columns.size(); ++c)
      if (table.columns[c] == name) return c;
    return table.columns.size();
  };
  const auto twice = at("Twice"), end = at("End"), steps = at("case:Steps");
  check(table.columns.size() == before.columns.size() + 3 && twice < table.columns.size() && end < table.columns.size() && steps < table.columns.size(), "three columns more");
  check(table.rows.size() == before.rows.size() && rows.size() == table.rows.size(), "as many rows");
  if (twice >= table.columns.size() || end >= table.columns.size() || steps >= table.columns.size()) return;
  bool right = true, own = true;
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    const auto& cells = table.rows[row];
    const auto& source_cells = before.rows[rows[row]];
    const int c = std::stoi(std::as_const(source_cells[0])->value.substr(1)), amount = std::stoi(std::as_const(source_cells[4])->value), step = amount - c * 10;
    right = right && cells[twice] && cells[twice]->value == std::to_string(2 * amount) && (step >= 2 ? cells[end] && cells[end]->value == "Yes" : !cells[end] || cells[end]->is_null || cells[end]->value.empty()) &&
            cells[steps] && cells[steps]->value == std::to_string(2 + c % 3);
    for (std::size_t column = 0; column < before.columns.size(); ++column)
      own = own && source_cells[column].has_value() == cells[column].has_value() && (!cells[column] || cells[column]->value == source_cells[column]->value);
  }
  check(right, "every row has its own values, and those of its case");
  check(own, "the log's own cells stay");
}

}  // namespace

int main() {
  words_for_steps();
  numbers_for_steps();
  asked_about_as_any_other();
  refusals();
  on_the_rows_of_the_table();
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
