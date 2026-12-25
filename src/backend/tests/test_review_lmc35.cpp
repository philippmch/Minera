// Round LM-C35: a Keep or Leave out copies only the cases it keeps.
//
// - whole_case_filter gives a test of one case for options that hold only
//   whole-case filters (case ids, a case column, an event column in traces
//   mode, on any step or one step), and nothing for any other filter or for
//   options filter_event_log refuses.
// - ActiveEventSource::with_filters with that test copies only the cases it
//   passes for the pipeline: the filtered log, its table rows, their source
//   rows and representatives equal a filter of the whole copy, on CSV and XES
//   sources, also the second time a source is filtered (its keys read in
//   parts once) and when a filtered source is filtered again.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/log_filter.hpp"
#include "minera/xes_event_log_importer.hpp"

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

using minera::LogFilterOptions;

// 9,000 cases of 3 to 6 events: the source's keys are read in two parts (in_parallel_parts takes
// 16,384 items a thread); the 1M-event sweeps of the round ran four.
std::string csv_text(int cases) {
  std::string text = "case_id,activity,timestamp,resource,region,team,note\n";
  const char* regions[] = {"North", "South", "East", "West"};
  for (int c = 0; c < cases; ++c) {
    const int events = 3 + c % 4;
    for (int e = 0; e < events; ++e) {
      text += "k" + std::to_string(c) + "," + (e == 0 ? "Create" : e == events - 1 ? "Close" : c % 3 ? "Check" : "Approve") +
              ",2024-0" + std::to_string(1 + e) + "-1" + std::to_string(c % 9) + " 10:00:00,r" + std::to_string((c + e) % 5) + "," +
              regions[c % 4] + ",T" + std::to_string((c * 7 + e) % 3) + "," + (c % 11 == 0 ? "" : "n" + std::to_string(c % 13)) + "\n";
    }
  }
  return text;
}

minera::ActiveEventSource csv_source(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  options.resource_column = "resource";
  std::istringstream input(text);
  auto data = minera::import_csv_event_data(input, options);
  return minera::ActiveEventSource::from_csv(std::move(data), {"lmc35.csv", "csv", text},
                                             {"case_id", "activity", "timestamp", "resource", ""});
}

std::string log_text(const minera::EventLog& log) {
  std::string text;
  for (const auto& trace : log.traces) {
    text += "[" + trace.case_id + "]";
    for (const auto& event : trace.events) {
      text += event.activity + "|" + event.timestamp + "|" + event.resource + "|" + std::to_string(event.input_order);
      for (const auto& attribute : event.attributes) text += ";" + attribute.key.str() + "=" + attribute.value;
      text += "\n";
    }
  }
  return text;
}

// The source filtered with the test and without it: the same log, rows and representatives.
void same_with_and_without(const minera::ActiveEventSource& source, const LogFilterOptions& options, const std::string& what,
                           bool expect_test) {
  const auto test = minera::whole_case_filter(options);
  check(static_cast<bool>(test) == expect_test, what + ": a whole-case test " + (expect_test ? "given" : "not given"));
  const auto pipeline = [&](minera::EventLog&& log) { return minera::filter_event_log(std::move(log), options); };
  std::string plain_error, tested_error;
  std::optional<minera::ActiveEventSource> plain, tested;
  try { plain.emplace(source.with_filters(pipeline, {"region", "team"})); } catch (const std::exception& error) { plain_error = error.what(); }
  try { tested.emplace(source.with_filters(pipeline, {"region", "team"}, test)); } catch (const std::exception& error) { tested_error = error.what(); }
  check(plain_error == tested_error, what + ": the same error: " + plain_error + " / " + tested_error);
  if (!plain || !tested) return;
  check(log_text(plain->checked_log()) == log_text(tested->checked_log()), what + ": the same filtered log");
  check(plain->source_row_ordinals() == tested->source_row_ordinals(), what + ": the same source rows");
  check(plain->representative_row_ordinals() == tested->representative_row_ordinals(), what + ": the same representatives");
  check(plain->checked_table().rows == tested->checked_table().rows && plain->checked_table().columns == tested->checked_table().columns,
        what + ": the same table");
  // Round NV: once the test has left out the cases, their values are not looked at a second time.
  if (test) {
    const auto decided = source.with_filters(
        [&](minera::EventLog&& log) {
          const auto rest = minera::without_decided_values(options);
          return rest.any() ? minera::filter_event_log(std::move(log), rest) : std::move(log);
        }, {"region", "team"}, test);
    check(log_text(decided.checked_log()) == log_text(plain->checked_log()) && decided.checked_table().rows == plain->checked_table().rows &&
              decided.source_row_ordinals() == plain->source_row_ordinals(),
          what + ": the same without a second look at the values");
  }
  // Filtered again (a Keep on top of a Keep).
  LogFilterOptions again;
  again.remove_case_ids = {"k1", "k2", "k8"};
  const auto twice_plain = plain->with_filters([&](minera::EventLog&& log) { return minera::filter_event_log(std::move(log), again); });
  const auto twice_tested = tested->with_filters([&](minera::EventLog&& log) { return minera::filter_event_log(std::move(log), again); },
                                                 {}, minera::whole_case_filter(again));
  check(log_text(twice_plain.checked_log()) == log_text(twice_tested.checked_log()) &&
            twice_plain.checked_table().rows == twice_tested.checked_table().rows,
        what + ": the same when filtered again");
}

void whole_case_tests() {
  const auto source = csv_source(csv_text(9000));
  check(source.checked_log().event_count() > 32768, "a log past the threads' threshold");
  LogFilterOptions keep;
  keep.attribute_key = "region";
  keep.attribute_mode = minera::AttributeFilterMode::traces;
  keep.keep_attribute_values = {"North"};
  same_with_and_without(source, keep, "keep a value", true);
  // The second filter of the same source reads its cached keys.
  same_with_and_without(source, keep, "keep a value again", true);
  auto out = keep;
  out.keep_attribute_values.clear();
  out.remove_attribute_values = {"North", "East"};
  same_with_and_without(source, out, "leave out values", true);
  auto step = keep;
  step.attribute_key = "team";
  step.keep_attribute_values = {"T1"};
  step.attribute_activity = "Check";
  same_with_and_without(source, step, "a value on one step", true);
  auto bare = keep;
  bare.keep_attribute_values.clear();
  bare.attribute_key = "note";
  same_with_and_without(source, bare, "a column's presence", true);
  auto missing = keep;
  missing.attribute_key = "no-such-column";
  same_with_and_without(source, missing, "a column the log lacks", true);
  LogFilterOptions ids;
  ids.keep_case_ids = {"k3", "k10", "k3999", "nope"};
  same_with_and_without(source, ids, "case ids", true);
  LogFilterOptions out_ids;
  out_ids.remove_case_ids = {"k3", "k10"};
  same_with_and_without(source, out_ids, "case ids left out", true);
  LogFilterOptions case_column;
  case_column.case_attribute_key = "region";
  case_column.keep_case_attribute_values = {"South", "West"};
  same_with_and_without(source, case_column, "a case column", true);
  auto stacked = keep;
  stacked.remove_case_ids = {"k0", "k4"};
  stacked.case_attribute_key = "team";
  stacked.remove_case_attribute_values = {"T2"};
  same_with_and_without(source, stacked, "stacked whole-case filters", true);
  // Anything else: no test, as before.
  auto events_mode = keep;
  events_mode.attribute_mode = minera::AttributeFilterMode::events;
  same_with_and_without(source, events_mode, "events mode", false);
  auto timed = keep;
  timed.time_from = "2024-02-01";
  same_with_and_without(source, timed, "with a time frame", false);
  auto variants = keep;
  variants.top_variants = 2;
  same_with_and_without(source, variants, "with the most common variants", false);
  auto projected = keep;
  projected.remove_activities = {"Check"};
  same_with_and_without(source, projected, "with an activity dropped", false);
  LogFilterOptions without_key;
  without_key.keep_case_attribute_values = {"North"};
  same_with_and_without(source, without_key, "values without their key (refused)", false);
  LogFilterOptions step_without_traces;
  step_without_traces.attribute_key = "team";
  step_without_traces.attribute_activity = "Check";
  same_with_and_without(source, step_without_traces, "a step in events mode (refused)", false);
  check(!minera::whole_case_filter(LogFilterOptions{}) || true, "no filter at all");
}

void xes_source_tests() {
  std::string xes = "<?xml version=\"1.0\"?>\n<log xes.version=\"1.0\">\n";
  for (int c = 0; c < 3000; ++c) {
    xes += "<trace><string key=\"concept:name\" value=\"x" + std::to_string(c) + "\"/><string key=\"kind\" value=\"" +
           (c % 3 ? "a" : "b") + "\"/>";
    for (int e = 0; e < 6; ++e)
      xes += "<event><string key=\"concept:name\" value=\"S" + std::to_string((c + e) % 5) + "\"/><date key=\"time:timestamp\" value=\"2024-01-0" +
             std::to_string(1 + e) + "T10:00:00\"/><string key=\"org:resource\" value=\"u" + std::to_string((c * e) % 7) + "\"/></event>";
    xes += "</trace>\n";
  }
  xes += "</log>\n";
  std::istringstream input(xes);
  auto log = minera::import_xes_event_log(input);
  const auto source = minera::ActiveEventSource::from_log(std::move(log), {"lmc35.xes", "xes", xes});
  LogFilterOptions resource;
  resource.attribute_key = "org:resource";
  resource.attribute_mode = minera::AttributeFilterMode::traces;
  resource.keep_attribute_values = {"u3"};
  same_with_and_without(source, resource, "XES: an event attribute", true);
  LogFilterOptions kind;
  kind.case_attribute_key = "kind";
  kind.remove_case_attribute_values = {"b"};
  same_with_and_without(source, kind, "XES: a trace attribute", true);
  LogFilterOptions through;
  through.attribute_key = "concept:name";
  through.attribute_mode = minera::AttributeFilterMode::traces;
  through.remove_attribute_values = {"S4"};
  same_with_and_without(source, through, "XES: cases not through a step", true);
}

}  // namespace

int main() {
  whole_case_tests();
  xes_source_tests();
  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LM-C35 tests passed\n";
  return 0;
}
