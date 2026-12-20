// Round LS: a filtered log without copies, and a few columns framed.
//
// - filter_event_log's rvalue overload moves the cases it keeps whole
//   instead of copying them: on CSV, XES-frame and plain logs, and under
//   every kind of filter (none, variants, lengths, event projections, time
//   windows in each mode, numbers, endpoints, steps named with their status,
//   sampling, between cuts, prefixes, case caps), its answer equals the
//   copying overload's.
// - A filtered source whose rows are source rows unchanged keeps their
//   ordinals and builds its table on first use: the table, its columns and
//   row count, its lazy view and its stream equal what the rows say, a
//   filter of that filtered source still works, and a filter that changes a
//   field (steps named with their status) still projects its changes.
// - dataframe_frame_event_log restricted to some keys gives every event the
//   same frame value for those keys as the whole frame, with the same keys
//   and row order.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/event_log.hpp"
#include "minera/frame_keys.hpp"
#include "minera/log_filter.hpp"
#include "minera/xes_event_log_importer.hpp"

#include "../frame_cells.hpp"

#include <iostream>
#include <set>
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

// A wide CSV with sparse columns (as Road Traffic Fines), case columns,
// numbers, an optional lifecycle and repeated variants.
std::string wide_csv(int cases) {
  std::string text = "case_id,activity,timestamp,resource,lifecycle,amount,points,note,case:region\n";
  const char* steps[] = {"Create", "Send", "Notify", "Pay", "Appeal", "Collect"};
  int row = 0;
  for (int c = 0; c < cases; ++c) {
    const int length = 2 + (c * 7) % 5;
    for (int e = 0; e < length; ++e, ++row) {
      const auto* step = steps[(e + (c % 4 == 0 ? e : 0)) % 6];
      text += "k" + std::to_string(c) + "," + step + ",2024-0" + std::to_string(1 + (c % 9)) + "-1" +
              std::to_string(e % 10) + " 0" + std::to_string(e % 10) + ":1" + std::to_string(c % 6) + ":00," +
              (row % 5 == 0 ? std::string() : "r" + std::to_string(row % 7)) + "," +
              (e % 2 ? "start" : "complete") + "," + (row % 3 == 0 ? std::to_string(row % 50) + ".5" : "") + "," +
              (row % 4 == 0 ? std::to_string(row % 9) : "") + "," + (row % 6 == 0 ? "\"a, b\"" : "") + ",north" +
              std::to_string(c % 3) + "\n";
    }
  }
  return text;
}

std::string xes_text(int cases) {
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  for (int c = 0; c < cases; ++c) {
    text += "<trace><string key=\"concept:name\" value=\"t" + std::to_string(c) + "\"/><int key=\"size\" value=\"" +
            std::to_string(c % 4) + "\"/>\n";
    for (int e = 0; e < 2 + c % 4; ++e)
      text += "<event><string key=\"concept:name\" value=\"" + std::string(e % 2 ? "B" : "A") + std::to_string(e % 3) +
              "\"/><string key=\"org:resource\" value=\"u" + std::to_string((c + e) % 3) +
              "\"/><int key=\"cost\" value=\"" + std::to_string(c * e % 11) +
              "\"/><date key=\"time:timestamp\" value=\"2010-1" + std::to_string(e % 3) + "-1" + std::to_string(c % 9) +
              "T10:0" + std::to_string(e) + ":20.000+01:00\"/></event>\n";
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

minera::CsvImportOptions csv_options() {
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  options.resource_column = "resource";
  options.lifecycle_column = "lifecycle";
  return options;
}

minera::CsvEventData read_csv(const std::string& text) {
  std::istringstream input(text);
  return minera::import_csv_event_data(input, csv_options());
}

std::vector<std::pair<std::string, minera::LogFilterOptions>> filter_cases() {
  std::vector<std::pair<std::string, minera::LogFilterOptions>> cases;
  const auto add = [&](const std::string& name, auto&& set) {
    minera::LogFilterOptions options;
    set(options);
    cases.emplace_back(name, std::move(options));
  };
  add("no filter", [](auto&) {});
  add("two most common variants", [](auto& o) { o.top_variants = 2; });
  add("variant coverage", [](auto& o) { o.variant_coverage = 0.6; });
  add("lengths", [](auto& o) { o.min_length = 3; o.max_length = 5; });
  add("activities kept", [](auto& o) { o.keep_activities = {"Create", "Pay", "A0", "B1"}; });
  add("activities removed", [](auto& o) { o.remove_activities = {"Send", "B1"}; });
  add("resources removed", [](auto& o) { o.remove_resources = {"r1", "u1"}; });
  add("time window on events", [](auto& o) { o.time_from = "2024-02-01T00:00:00"; o.time_to = "2024-06-30T00:00:00"; });
  add("time window containing cases", [](auto& o) {
    o.time_from = "2010-10-01T00:00:00"; o.time_to = "2024-05-30T00:00:00";
    o.time_mode = minera::TimeFilterMode::traces_contained;
  });
  add("numbers on events", [](auto& o) {
    o.numeric_attribute = minera::NumericAttributeFilterOptions{"amount", 3.0, 40.0};
  });
  add("start and end", [](auto& o) { o.start_activities = {"Create", "A0"}; o.end_activities = {"Pay", "Notify", "B1", "A2"}; });
  add("steps named with their status", [](auto& o) { o.activity_with_lifecycle = true; });
  add("status names and variants", [](auto& o) { o.activity_with_lifecycle = true; o.top_variants = 3; });
  add("between", [](auto& o) { o.between_start = "Create"; o.between_end = "Pay"; });
  add("prefix", [](auto& o) { o.prefix_activity = "Send"; });
  add("case cap", [](auto& o) { o.max_cases = 7; });
  add("sample of cases", [](auto& o) {
    o.sampling = minera::LogSamplingOptions{};
    o.sampling->cases = 9;
    o.sampling->seed = 3;
  });
  add("directly follows", [](auto& o) { o.keep_directly_follows = {{"Create", "Send"}, {"A0", "B1"}}; });
  return cases;
}

void moved_filter_equals_copied(const std::string& label, const minera::EventLog& log) {
  for (const auto& [name, options] : filter_cases()) {
    std::string copied, moved;
    try {
      copied = minera::serialize_active_source_log_json(minera::filter_event_log(log, options));
    } catch (const std::exception& error) {
      copied = std::string("error: ") + error.what();
    }
    try {
      auto owned = log;
      moved = minera::serialize_active_source_log_json(minera::filter_event_log(std::move(owned), options));
    } catch (const std::exception& error) {
      moved = std::string("error: ") + error.what();
    }
    check(copied == moved, label + ", " + name + ": the moving filter answers as the copying one");
  }
}

std::string row_text(const minera::EventTable::Row& row) {
  std::string text;
  for (const auto& cell : row) {
    text += cell ? cell->key + "=" + cell->value + (cell->is_null ? "!" : "") : std::string("-");
    text += '|';
  }
  return text;
}

void selection_matches_rows(const std::string& label, const minera::ActiveEventSource& filtered) {
  const auto& original = filtered.original_table();
  const auto& ordinals = filtered.source_row_ordinals();
  check(filtered.checked_table_row_count() == ordinals.size(), label + ": row count without the table");
  check(filtered.checked_table_columns() == original.columns, label + ": columns without the table");
  const auto& table = filtered.checked_table();
  check(&table == filtered.checked_table_if_available(), label + ": one table, built once");
  check(table.rows.size() == ordinals.size(), label + ": a row per ordinal");
  check(table.columns == filtered.checked_table_columns(), label + ": the columns announced");
  bool rows_equal = table.rows.size() == ordinals.size();
  for (std::size_t i = 0; rows_equal && i < table.rows.size(); ++i)
    rows_equal = row_text(table.rows[i]) == row_text(original.rows[ordinals[i]]) &&
                 table.rows[i] == original.rows[ordinals[i]];
  check(rows_equal, label + ": each row is its source row");
  std::vector<std::string> scanned;
  filtered.checked_lazy().scan([&](const minera::EventTable::Row& row) { scanned.push_back(row_text(row)); });
  bool lazy_equal = scanned.size() == table.rows.size();
  for (std::size_t i = 0; lazy_equal && i < scanned.size(); ++i) lazy_equal = scanned[i] == row_text(table.rows[i]);
  check(lazy_equal, label + ": the lazy view scans the same rows");
  check(filtered.checked_lazy().materialize().rows == table.rows, label + ": the lazy view materializes the table");
  check(filtered.checked_lazy().materialize().index == table.index, label + ": the lazy view's index is the table's");
  check(filtered.checked_stream().events.size() == table.rows.size(), label + ": a stream event per row");
}

void selections(const std::string& label, const minera::ActiveEventSource& source) {
  minera::LogFilterOptions variants;
  variants.top_variants = 2;
  const auto filtered = source.with_filters(variants);
  check(filtered.checked_flat_projection_error().empty(), label + ": the filtered source has a table");
  check(filtered.projection_changes().empty(), label + ": a variant filter changes no field");
  selection_matches_rows(label + ", variants", filtered);
  minera::LogFilterOptions lengths;
  lengths.min_length = 3;
  const auto twice = filtered.with_filters(lengths);
  selection_matches_rows(label + ", variants then lengths", twice);
  check(twice.checked_log().event_count() == twice.checked_table_row_count(), label + ": filter of a filter, a row per event");
  minera::LogFilterOptions events;
  events.remove_activities = {"Send", "B1"};
  selection_matches_rows(label + ", activities removed", source.with_filters(events));
  // A field changed by the filter still projects its change.
  minera::LogFilterOptions status;
  status.activity_with_lifecycle = true;
  const auto named = source.with_filters(status);
  if (named.checked_flat_projection_error().empty()) {
    const auto& table = named.checked_table();
    check(table.rows.size() == named.checked_table_row_count(), label + ": changed rows counted");
    check(table.columns == named.checked_table_columns(), label + ": changed rows' columns");
    std::size_t lazy_rows = 0;
    named.checked_lazy().scan([&](const minera::EventTable::Row&) { ++lazy_rows; });
    check(lazy_rows == table.rows.size(), label + ": changed rows' lazy view");
  }
}

void restricted_frame(const std::string& label, const minera::EventLog& log, const std::set<std::string>& keys) {
  const auto whole = minera::dataframe_frame_event_log(log);
  const auto some = minera::dataframe_frame_event_log(log, keys);
  check(minera::frame_keys(whole, minera::FrameKeyScope::kDataFrame) ==
            minera::frame_keys(some, minera::FrameKeyScope::kDataFrame),
        label + ": the same frame keys");
  check(minera::frame_keys(whole, minera::FrameKeyScope::kEventLog) ==
            minera::frame_keys(some, minera::FrameKeyScope::kEventLog),
        label + ": the same event keys");
  const auto whole_rows = minera::frame_rows(whole);
  const auto some_rows = minera::frame_rows(some);
  check(whole_rows.size() == some_rows.size(), label + ": the same rows");
  std::size_t restricted_cells = 0, whole_cells = 0;
  for (std::size_t i = 0; i < whole_rows.size() && i < some_rows.size(); ++i) {
    check(whole_rows[i].event.input_order == some_rows[i].event.input_order, label + ": rows in the same order");
    whole_cells += whole_rows[i].event.attributes.size();
    restricted_cells += some_rows[i].event.attributes.size();
    for (const auto& key : keys) {
      for (const auto scope : {minera::FrameKeyScope::kDataFrame, minera::FrameKeyScope::kEventLog}) {
        const auto a = minera::frame_value(whole, whole_rows[i].trace, whole_rows[i].event, key, scope);
        const auto b = minera::frame_value(some, some_rows[i].trace, some_rows[i].event, key, scope);
        check(a.text == b.text && a.value_class == b.value_class,
              label + ": frame value of " + key + " in row " + std::to_string(i));
      }
      const auto a = minera::frame_row_scalar(whole, whole_rows[i].trace, whole_rows[i].event, key);
      const auto b = minera::frame_row_scalar(some, some_rows[i].trace, some_rows[i].event, key);
      check(a.has_value() == b.has_value() && (!a || minera::python::str(*a) == minera::python::str(*b)),
            label + ": frame scalar of " + key + " in row " + std::to_string(i));
    }
  }
  check(restricted_cells < whole_cells, label + ": fewer cells framed");
}

}  // namespace

int main() {
  const auto csv = read_csv(wide_csv(90));
  moved_filter_equals_copied("CSV log", csv.log);
  const auto csv_source = minera::ActiveEventSource::from_csv(
      read_csv(wide_csv(90)), {"ls.csv", "csv", wide_csv(90)},
      {"case:concept:name", "concept:name", "time:timestamp", "org:resource", "lifecycle:transition"});
  moved_filter_equals_copied("CSV source log", csv_source.checked_log());
  selections("CSV source", csv_source);
  restricted_frame("CSV frame, resource", csv_source.checked_log(), {"resource", "concept:name", "case:concept:name"});
  restricted_frame("CSV frame, numbers", csv_source.checked_log(), {"amount", "points", "@@index", "case:region"});

  std::istringstream xes_input(xes_text(60));
  minera::XesImportOptions xes_options;
  auto xes_log = minera::import_xes_event_log(xes_input, xes_options);
  const auto xes_source = minera::ActiveEventSource::from_xes_frame(xes_log, {"ls.xes", "xes", xes_text(60)});
  moved_filter_equals_copied("XES frame log", xes_source.checked_log());
  selections("XES frame source", xes_source);
  restricted_frame("XES frame", xes_source.checked_log(), {"org:resource", "concept:name", "case:concept:name"});
  restricted_frame("XES frame, numbers", xes_source.checked_log(), {"cost", "case:size"});

  auto plain = csv.log;
  plain.dataframe_columns.reset();
  moved_filter_equals_copied("plain log", plain);
  const auto log_source = minera::ActiveEventSource::from_log(plain, {"ls.log", "log", ""});
  selections("log source", log_source);

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_review_ls_tests: all passed\n";
  return 0;
}
