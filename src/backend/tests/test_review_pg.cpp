// Round PG: a filter that keeps whole cases without a mark on every event,
// and rows of a big table that are let go while its cases are put together.
//
// - ActiveEventSource::with_filters gives the same filtered source whether it
//   is told that the kept cases are the answer as they stand or runs the
//   pipeline over marked copies: log, source rows, table, index and stream.
//   It is told how many events are about to be copied, and may be refused.
// - A CSV of several blocks of rows (4,096 each) reads alike on one thread and
//   on four, its rows by case, by time or with unreadable times left out.
//
// Round PH: a filter that leaves steps out (step_filter) gives the same source
// as the pipeline over marked copies too, and copies only the events of cases
// that lose some.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/csv_untimed_rows.hpp"
#include "minera/event_log.hpp"
#include "minera/log_filter.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <algorithm>
#include <cstdlib>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

void read_threads(const char* count) {
#if defined(_WIN32)
  _putenv_s("MINERA_READ_THREADS", count);
#else
  setenv("MINERA_READ_THREADS", count, 1);
#endif
}

const char* const kSteps[] = {"Create", "Send", "Notify", "Pay", "Appeal", "Collect"};

struct Line {
  std::string time, text;
};

// `cases` cases of three to eight steps; `by_time`: the rows in the order of
// their times, each case's scattered among the others'. Every 97th time cannot
// be read where `unreadable`.
std::string csv(int cases, bool by_time, bool unreadable = false) {
  std::vector<Line> lines;
  int row = 0;
  for (int c = 0; c < cases; ++c) {
    for (int e = 0; e < 3 + (c * 7) % 6; ++e, ++row) {
      const int minutes = (c * 37) % 20000 + e * (40 + c % 11);
      const auto two = [](int value) { return std::string(value < 10 ? "0" : "") + std::to_string(value); };
      Line line;
      line.time = "2024-0" + std::to_string(1 + minutes / 1440 / 28) + "-" + two(1 + minutes / 1440 % 28) + " " +
                  two(minutes / 60 % 24) + ":" + two(minutes % 60) + ":" + two(e);
      line.text = "k" + std::to_string(c) + "," + kSteps[(e + (c % 4 == 0 ? e : 0)) % 6] + "," +
                  (unreadable && row % 97 == 13 ? std::string("soon") : line.time) + ",r" + std::to_string(row % 7) + "," +
                  (row % 3 == 0 ? std::to_string(row % 50) + ".5" : "") + ",north" + std::to_string(c % 3) + "\n";
      lines.push_back(std::move(line));
    }
  }
  if (by_time) std::stable_sort(lines.begin(), lines.end(), [](const Line& a, const Line& b) { return a.time < b.time; });
  std::string text = "case_id,activity,timestamp,resource,amount,case:region\n";
  for (const auto& line : lines) text += line.text;
  return text;
}

std::string xes(int cases) {
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  for (int c = 0; c < cases; ++c) {
    text += "<trace><string key=\"concept:name\" value=\"k" + std::to_string(c) + "\"/><string key=\"region\" value=\"north" +
            std::to_string(c % 3) + "\"/>\n";
    for (int e = 0; e < 2 + c % 4; ++e)
      text += "<event><string key=\"concept:name\" value=\"" + std::string(kSteps[(e + c % 2) % 6]) +
              "\"/><string key=\"org:resource\" value=\"r" + std::to_string((c + e) % 7) +
              "\"/><date key=\"time:timestamp\" value=\"2024-0" + std::to_string(1 + e) + "-1" + std::to_string(c % 9) +
              "T10:00:20.000+01:00\"/></event>\n";
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

minera::ActiveSourceSelectors selectors() { return {"case_id", "activity", "timestamp", "resource", ""}; }

minera::CsvEventData read(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  options.resource_column = "resource";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options);
}

using Filters = std::vector<std::pair<std::string, minera::LogFilterOptions>>;
Filters whole_case_filters() {
  Filters filters;
  const auto add = [&](const std::string& name, auto&& set) {
    minera::LogFilterOptions options;
    set(options);
    filters.emplace_back(name, std::move(options));
  };
  add("a case left out", [](auto& o) { o.remove_case_ids = {"k1"}; });
  add("cases by a value on a step", [](auto& o) {
    o.attribute_key = "org:resource"; o.keep_attribute_values = {"r1", "r4"}; o.attribute_mode = minera::AttributeFilterMode::traces;
  });
  add("a time frame", [](auto& o) {
    o.time_from = "2024-01-02T00:00:00"; o.time_to = "2024-03-20T00:00:00"; o.time_mode = minera::TimeFilterMode::traces_intersecting;
  });
  add("lengths", [](auto& o) { o.min_length = 4; });
  add("the last step", [](auto& o) { o.end_activities = {"Pay", "Notify"}; });
  add("no case", [](auto& o) { o.keep_case_ids = {"nobody"}; });
  return filters;
}

std::string table_text(const minera::EventTable& table) {
  std::string text;
  for (const auto& column : table.columns) text += column + ";";
  for (const auto& row : table.rows) {
    for (const auto& cell : row) text += cell ? cell->key.str() + "=" + cell->value + (cell->is_null ? "!" : "") + "|" : "-|";
    text += '\n';
  }
  return text;
}

void same_source(const std::string& label, const minera::ActiveEventSource& left, const minera::ActiveEventSource& right) {
  check(minera::serialize_active_source_log_json(left.checked_log()) ==
            minera::serialize_active_source_log_json(right.checked_log()), label + ": the log");
  check(left.representative_row_ordinals() == right.representative_row_ordinals(), label + ": the row of each event");
  check(left.source_row_ordinals() == right.source_row_ordinals(), label + ": the source rows");
  check(left.projection_changes().empty() && right.projection_changes().empty(), label + ": no field changed");
  check(left.checked_flat_projection_error() == right.checked_flat_projection_error(), label + ": the flat projection");
  if (!left.checked_flat_projection_error().empty()) return;
  const auto head = left.checked_table_head(5);
  check(head.index == right.checked_table_head(5).index && head.rows.size() == std::min<std::size_t>(5, left.checked_table_row_count()),
        label + ": the first rows");
  check(table_text(left.checked_table()) == table_text(right.checked_table()), label + ": the table");
  check(left.checked_table().index == right.checked_table().index, label + ": the index");
  const auto& index = left.checked_table().index;
  check(!index || index->labels.size() == left.checked_table_row_count(), label + ": a label for each row");
  check(left.checked_lazy().materialize().index == index, label + ": the lazy view's index");
  check(left.checked_stream().events.size() == right.checked_stream().events.size(), label + ": the stream");
}

void as_they_stand(const std::string& label, const minera::ActiveEventSource& source) {
  for (const auto& [name, options] : whole_case_filters()) {
    const auto test = minera::whole_case_filter(options);
    check(static_cast<bool>(test), label + ", " + name + ": decided on whole cases");
    const auto pipeline = [&, &options = options](minera::EventLog&& log) { return minera::filter_event_log(std::move(log), options); };
    std::size_t events = 0, runs = 0;
    const auto marked = source.with_filters(pipeline, {}, test);
    const auto kept = source.with_filters([&](minera::EventLog&& log) { ++runs; return pipeline(std::move(log)); }, {}, test, {},
                                          [&](std::size_t count) { events = count; return true; });
    check(runs == 0, label + ", " + name + ": the pipeline has nothing to do");
    check(events == kept.checked_log().event_count(), label + ", " + name + ": told the events it copies");
    same_source(label + ", " + name, marked, kept);
    // A filter of the filtered source, told apart the same way.
    minera::LogFilterOptions again;
    again.remove_case_ids = {"k2"};
    const auto second = minera::whole_case_filter(again);
    const auto rest = [&](minera::EventLog&& log) { return minera::filter_event_log(std::move(log), again); };
    same_source(label + ", " + name + ", then another case", marked.with_filters(rest, {}, second),
                kept.with_filters(rest, {}, second, {}, [](std::size_t) { return true; }));
  }
  // Told that the cases are not the answer, the pipeline runs.
  minera::LogFilterOptions events;
  events.remove_activities = {"Send"};
  const auto drop = [&](minera::EventLog&& log) { return minera::filter_event_log(std::move(log), events); };
  same_source(label + ", steps left out", source.with_filters(drop),
              source.with_filters(drop, {}, {}, {}, [](std::size_t) { return false; }));
  // Refused before anything is copied, the source is as it was.
  bool refused = false;
  try {
    (void)source.with_filters(drop, {}, {}, {}, [](std::size_t) -> bool { throw std::length_error("no room"); });
  } catch (const std::length_error&) {
    refused = true;
  }
  check(refused, label + ": a refusal reaches the caller");
  same_source(label + ", after a refusal", source.with_filters(drop), source.with_filters(drop));
}

Filters step_filters() {
  Filters filters;
  const auto add = [&](const std::string& name, auto&& set) {
    minera::LogFilterOptions options;
    set(options);
    filters.emplace_back(name, std::move(options));
  };
  add("a step left out", [](auto& o) { o.remove_activities = {"Send"}; });
  add("a step few cases have", [](auto& o) { o.remove_activities = {"Collect"}; });
  add("one step kept", [](auto& o) { o.keep_activities = {"Appeal"}; });
  add("every step left out", [](auto& o) { o.remove_activities = {"Create", "Send", "Notify", "Pay", "Appeal", "Collect"}; });
  add("no such step", [](auto& o) { o.remove_activities = {"Nothing"}; });
  add("resources", [](auto& o) { o.keep_resources = {"r1", "r2", "r5"}; o.remove_resources = {"r5"}; });
  add("lifecycles", [](auto& o) { o.remove_lifecycles = {"complete"}; });
  add("a value of the event", [](auto& o) {
    o.attribute_key = "org:resource"; o.remove_attribute_values = {"r3"}; o.attribute_mode = minera::AttributeFilterMode::events;
  });
  add("a column of the event", [](auto& o) { o.attribute_key = "amount"; o.attribute_mode = minera::AttributeFilterMode::events; });
  add("a period that cuts cases", [](auto& o) { o.time_from = "2024-01-02T10:00:00"; o.time_to = "2024-03-20T00:00:00"; });
  add("a period, a step and some cases", [](auto& o) {
    o.time_from = "2024-01-02T10:00:00"; o.remove_activities = {"Pay"}; o.remove_case_ids = {"k4", "k5"};
    o.case_attribute_key = "case:region"; o.keep_case_attribute_values = {"north1"};
  });
  add("a step of long cases", [](auto& o) { o.remove_activities = {"Notify"}; o.min_case_duration_seconds = 9000; });
  add("a step of the cases of a period", [](auto& o) {
    o.remove_activities = {"Notify"}; o.time_to = "2024-01-09T00:00:00"; o.time_mode = minera::TimeFilterMode::traces_starting;
  });
  return filters;
}

void steps_left_out(const std::string& label, const minera::ActiveEventSource& source) {
  for (const auto& [name, options] : step_filters()) {
    const auto what = label + ", " + name;
    const auto steps = minera::step_filter(options);
    check(steps.has_value(), what + ": decided step by step");
    if (!steps) continue;
    const auto pipeline = [&, &options = options](minera::EventLog&& log) { return minera::filter_event_log(std::move(log), options); };
    std::size_t runs = 0, shared = 0, copied = 0;
    const auto select = [&](const minera::ActiveEventSource& from) {
      return from.with_filters([&](minera::EventLog&& log) { ++runs; return pipeline(std::move(log)); }, {}, steps->keeps_case, {}, {},
                               {steps->keeps_event, [&](std::size_t whole, std::size_t some) { shared = whole; copied = some; }});
    };
    const auto marked = source.with_filters(pipeline), kept = select(source);
    check(runs == 0, what + ": the pipeline has nothing to do");
    std::size_t held = 0;
    for (const auto& trace : kept.checked_log().traces)
      if (trace.events.shared()) held += trace.events.size();
    check(shared == held && shared + copied == kept.checked_log().event_count(), what + ": told the events it shares and copies");
    same_source(what, marked, kept);
    // The same filter of a source that is filtered already.
    minera::LogFilterOptions again;
    again.remove_case_ids = {"k2", "k7"};
    const auto fewer = source.with_filters(again);
    same_source(what + ", of a filtered log", fewer.with_filters(pipeline), select(fewer));
    // And another one of its answer.
    same_source(what + ", then other cases", marked.with_filters(again), kept.with_filters(again));
  }
  // What is asked of the steps that are left is for the pipeline.
  minera::LogFilterOptions after;
  after.remove_activities = {"Send"};
  after.min_length = 3;
  check(!minera::step_filter(after), label + ": a length after steps left out");
  after.min_length = 0;
  after.top_variants = 2;
  check(!minera::step_filter(after), label + ": variants after steps left out");
  check(!minera::step_filter({}), label + ": no filter");
}

void read_in_blocks() {
  for (const bool by_time : {false, true})
    for (const bool unreadable : {false, true}) {
      const auto text = csv(4000, by_time, unreadable);
      const std::string label = std::string(by_time ? "rows by time" : "rows by case") + (unreadable ? ", some unreadable" : "");
      std::vector<std::string> logs;
      for (const char* threads : {"1", "4"}) {
        read_threads(threads);
        const minera::CsvUntimedRowsScope drop(unreadable);
        const auto data = read(text);
        const auto log = minera::serialize_active_source_log_json(data.log);
        check(data.log.traces.size() == 4000, label + ": every case is there");
        check(data.log.event_count() > 4 * 4096, label + ": rows of several blocks");
        logs.push_back(log + table_text(data.table));
      }
      check(logs[0] == logs[1], label + ": one thread and four read the same");
    }
  read_threads("");
}

}  // namespace

int main() {
  const auto both = [](const std::string& label, const minera::ActiveEventSource& source) {
    as_they_stand(label, source);
    steps_left_out(label, source);
  };
  for (const bool by_time : {false, true})
    both(by_time ? "CSV by time" : "CSV by case",
         minera::ActiveEventSource::from_csv(read(csv(300, by_time)), {"log.csv", "csv", ""}, selectors(),
                                             minera::EventDataKind::kEventLog));
  std::istringstream input(xes(60));
  both("XES", minera::ActiveEventSource::from_xes_frame(
                  minera::import_xes_event_log(input, {}), {"log.xes", "xes", ""},
                  {"case:concept:name", "concept:name", "time:timestamp", "org:resource", "lifecycle:transition"},
                  minera::EventDataKind::kEventLog));
  read_in_blocks();
  if (failures) std::cerr << failures << " failed\n";
  return failures ? 1 : 0;
}
