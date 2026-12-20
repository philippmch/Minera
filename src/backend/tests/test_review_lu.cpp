// Round LU: big logs' views read less.
//
// - The frame view builds each event from its source's cells (no copy of the
//   whole event first) and reserves one cell per wanted column: the framed
//   log equals the one framed in place, and a frame of a few keys holds the
//   whole frame's events with only those cells.
// - frame_times::Frame of a few columns reads their cells as the whole
//   frame does and refuses any other column loudly.
// - The Query view's SQLite table is loaded once from the source's rows read
//   in place (a filtered source's straight from the original's) and queried
//   again and again: every answer and error equals query_log_sqlite's on the
//   copied table with its index column.
// - The source preview's table and stream heads are built from the first
//   rows alone and equal the heads of the whole views.
// - A CSV date cell written digit by digit reads as before.

#include "../frame_times.hpp"
#include "../dataframe_frame_in_place.hpp"
#include "../frame_cells.hpp"
#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/dataframe_format_json.hpp"
#include "minera/event_log.hpp"
#include "minera/frame_keys.hpp"
#include "minera/log_filter.hpp"
#include "minera/log_query.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <algorithm>
#include <cctype>
#include <iostream>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// Sparse numbers, a gapped resource, a status column, dates with and without
// fractions, text with a comma, a case column.
std::string csv_text(int cases) {
  std::string text = "case_id,activity,timestamp,resource,lifecycle,amount,points,note,due,case:region\n";
  const char* steps[] = {"Create", "Send", "Notify", "Pay", "Appeal", "Collect"};
  int row = 0;
  for (int c = 0; c < cases; ++c) {
    const int length = 2 + (c * 7) % 5;
    for (int e = 0; e < length; ++e, ++row) {
      const auto* step = steps[(e + (c % 4 == 0 ? e : 0)) % 6];
      text += "k" + std::to_string(c) + "," + step + ",2024-0" + std::to_string(1 + (c % 9)) + "-1" +
              std::to_string(e % 10) + " 0" + std::to_string(e % 10) + ":1" + std::to_string(c % 6) + ":0" +
              std::to_string(row % 10) + (row % 4 == 1 ? ".123456" : row % 4 == 2 ? ".000000510" : "") + "," +
              (row % 5 == 0 ? std::string() : "r" + std::to_string(row % 7)) + "," +
              (e % 2 ? "start" : "complete") + "," + (row % 3 == 0 ? std::to_string(row % 50) + ".5" : "") + "," +
              (row % 4 == 0 ? std::to_string(row % 9) : "") + "," + (row % 6 == 0 ? "\"a, b\"" : "") + "," +
              (row % 7 == 0 ? "" : "2023-12-0" + std::to_string(1 + row % 9) + " 10:00:00") + ",north" +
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
    for (int e = 0; e < 2 + c % 4; ++e) {
      text += "<event><string key=\"concept:name\" value=\"" + std::string(e % 2 ? "B" : "A") + std::to_string(e % 3) +
              "\"/>";
      if ((c + e) % 4) text += "<string key=\"org:resource\" value=\"u" + std::to_string((c + e) % 3) + "\"/>";
      if (e % 3) text += "<int key=\"cost\" value=\"" + std::to_string(c * e % 11) + "\"/>";
      if (c % 5 == 1) text += "<float key=\"cost\" value=\"2.5\"/>";
      text += "<date key=\"time:timestamp\" value=\"2010-1" + std::to_string(e % 3) + "-1" + std::to_string(c % 9) +
              "T10:0" + std::to_string(e) + ":20.000+01:00\"/></event>\n";
    }
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

minera::CsvEventData read_csv(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  options.resource_column = "resource";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options);
}

std::string attributes_text(const std::vector<minera::EventAttribute>& attributes) {
  std::string text;
  for (const auto& a : attributes) text += a.key + "=" + a.value + (a.is_null ? "!" : "") + ";";
  return text;
}

// Every field of two events but their attribute lists.
bool same_fields(const minera::Event& a, const minera::Event& b) {
  return a.case_id == b.case_id && a.activity == b.activity && a.timestamp == b.timestamp &&
         a.resource == b.resource && a.input_order == b.input_order && a.lifecycle == b.lifecycle &&
         a.case_id_state == b.case_id_state && a.activity_state == b.activity_state &&
         a.timestamp_state == b.timestamp_state && a.resource_state == b.resource_state &&
         a.lifecycle_state == b.lifecycle_state && a.case_id_source_key == b.case_id_source_key &&
         a.activity_source_key == b.activity_source_key && a.timestamp_source_key == b.timestamp_source_key &&
         a.resource_source_key == b.resource_source_key && a.lifecycle_source_key == b.lifecycle_source_key &&
         a.activity_attribute.as_optional() == b.activity_attribute.as_optional() &&
         a.timestamp_attribute.as_optional() == b.timestamp_attribute.as_optional() &&
         a.resource_attribute.as_optional() == b.resource_attribute.as_optional() &&
         a.lifecycle_attribute.as_optional() == b.lifecycle_attribute.as_optional() &&
         a.first_class_source_positions == b.first_class_source_positions &&
         attributes_text(a.case_row_attributes) == attributes_text(b.case_row_attributes);
}

// The framed log built from the source's cells equals the log framed in
// place; a frame of a few keys holds the same events with those cells.
void frames(const std::string& label, const minera::EventLog& log, const std::set<std::string>& keys) {
  const auto whole = minera::dataframe_frame_event_log(log);
  auto in_place = log;
  minera::frame_event_log_in_place(in_place);
  check(whole.traces.size() == in_place.traces.size(), label + ": as many cases as framed in place");
  bool equal = true;
  for (std::size_t t = 0; equal && t < whole.traces.size(); ++t) {
    const auto& a = whole.traces[t];
    const auto& b = in_place.traces[t];
    equal = a.case_id == b.case_id && attributes_text(a.attributes) == attributes_text(b.attributes) &&
            a.events.size() == b.events.size();
    for (std::size_t e = 0; equal && e < a.events.size(); ++e)
      equal = same_fields(a.events[e], b.events[e]) && a.events[e].attributes == b.events[e].attributes;
  }
  check(equal, label + ": the frame built from the source's cells equals the frame built in place");
  const auto some = minera::dataframe_frame_event_log(log, keys);
  bool kept = some.traces.size() == whole.traces.size();
  std::size_t whole_cells = 0, some_cells = 0;
  for (std::size_t t = 0; kept && t < whole.traces.size(); ++t) {
    kept = some.traces[t].events.size() == whole.traces[t].events.size() &&
           attributes_text(some.traces[t].attributes) == attributes_text(whole.traces[t].attributes);
    for (std::size_t e = 0; kept && e < whole.traces[t].events.size(); ++e) {
      const auto& a = whole.traces[t].events[e];
      const auto& b = some.traces[t].events[e];
      std::vector<minera::EventAttribute> wanted;
      for (const auto& attribute : a.attributes)
        if (keys.contains(attribute.key)) wanted.push_back(attribute);
      kept = same_fields(a, b) && wanted == b.attributes;
      whole_cells += a.attributes.size();
      some_cells += b.attributes.size();
      // Room for the wanted cells and a few more, not for every column.
      kept = kept && b.attributes.capacity() <= keys.size() + 2;
    }
  }
  check(kept, label + ": a frame of a few keys holds the whole frame's events with their cells");
  check(some_cells < whole_cells, label + ": fewer cells framed");
}

// frame_times::Frame of a few columns reads them as the whole frame does and
// refuses any other column.
void time_frames(const std::string& label, const minera::EventLog& log, const std::set<std::string>& keys,
                 const std::string& left_out) {
  const minera::frame_times::Frame whole(log);
  const minera::frame_times::Frame some(log, keys);
  check(whole.keys() == some.keys(), label + ": the same columns");
  const auto whole_rows = minera::frame_rows(whole.log());
  const auto some_rows = minera::frame_rows(some.log());
  bool equal = whole_rows.size() == some_rows.size();
  for (std::size_t i = 0; equal && i < whole_rows.size(); ++i)
    for (const auto& key : keys) {
      const auto a = whole.cell(whole_rows[i].trace, whole_rows[i].event, key);
      const auto b = some.cell(some_rows[i].trace, some_rows[i].event, key);
      equal = equal && a.has_value() == b.has_value() &&
              (!a || (minera::python::str(*a) == minera::python::str(*b) && a->kind == b->kind));
      equal = equal && whole.dtype(key) == some.dtype(key);
    }
  check(equal, label + ": the framed columns' cells");
  bool refused = false;
  try {
    if (!some_rows.empty()) (void)some.cell(some_rows[0].trace, some_rows[0].event, left_out);
  } catch (const std::logic_error&) {
    refused = true;
  }
  check(refused || some_rows.empty(), label + ": a column left out is refused, not read as a gap");
  if (keys.contains("case:concept:name")) {
    const auto a = minera::frame_times::typed_case_column(whole);
    const auto b = minera::frame_times::typed_case_column(some);
    bool cases = a.cells.size() == b.cells.size() && a.xes == b.xes && a.int_column == b.int_column;
    for (std::size_t i = 0; cases && i < a.cells.size(); ++i)
      cases = a.cells[i].has_value() == b.cells[i].has_value() &&
              (!a.cells[i] || minera::python::str(*a.cells[i]) == minera::python::str(*b.cells[i]));
    check(cases, label + ": the typed case column");
  }
}

// The table the server queried before round LU: the checked table copied
// with its index column appended.
minera::LogQueryTable copied_query_table(const minera::ActiveEventSource& source) {
  minera::LogQueryTable result;
  result.table = source.checked_table();
  result.event_index_column = "__minera_event_index";
  result.table.columns.push_back(result.event_index_column);
  if (!result.table.dtypes.empty()) result.table.dtypes.push_back("int64");
  if (!result.table.categorical_dtypes.empty()) result.table.categorical_dtypes.push_back(std::nullopt);
  for (std::size_t i = 0; i < result.table.rows.size(); ++i) {
    minera::EventAttribute index;
    index.key = result.event_index_column;
    index.kind = minera::AttributeKind::kInt;
    index.value = std::to_string(i);
    index.typed_value = static_cast<std::int64_t>(i);
    result.table.rows[i].push_back(std::move(index));
  }
  return result;
}

// The rows as the server reads them: the lazy view when it scans the checked
// table's columns, else the checked table.
minera::LogQueryRows query_rows(const minera::ActiveEventSource& source) {
  minera::LogQueryRows rows;
  rows.columns = source.checked_table_columns();
  rows.row_count = source.checked_table_row_count();
  rows.event_index_column = "__minera_event_index";
  const auto* lazy = source.checked_lazy_if_available();
  if (lazy && lazy->columns() == rows.columns) {
    rows.scan = [lazy](const std::function<void(const minera::EventTable::Row&)>& consume) { lazy->scan(consume); };
  } else {
    const auto* table = &source.checked_table();
    rows.scan = [table](const std::function<void(const minera::EventTable::Row&)>& consume) {
      for (const auto& row : table->rows) consume(row);
    };
  }
  return rows;
}

std::string answer(const std::function<minera::LogQueryResult()>& run) {
  try {
    return minera::log_query_json(run());
  } catch (const std::exception& error) {
    return std::string("error: ") + error.what();
  }
}

void queries(const std::string& label, const minera::ActiveEventSource& source) {
  if (!minera::sqlite_log_query_available()) return;
  const std::vector<std::string> sqls = {
      "SELECT * FROM \"dataframe\"",
      "SELECT \"concept:name\", COUNT(*) AS n FROM \"dataframe\" GROUP BY 1 ORDER BY 2 DESC, 1",
      "SELECT __minera_event_index FROM \"dataframe\" WHERE __minera_event_index % 3 = 1",
      "SELECT __minera_event_index, __minera_event_index FROM \"dataframe\"",
      "SELECT MAX(__minera_event_index) + 1 AS __minera_event_index FROM \"dataframe\"",
      "SELECT * FROM \"dataframe\" LIMIT 5",
      "DELETE FROM \"dataframe\"",
      "SELECT 1; SELECT 2",
      "SELECT nothing FROM elsewhere",
      "SELECT ? AS x",
      "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT x FROM n",
      "SELECT group_concat(\"concept:name\") FROM \"dataframe\""};
  const auto copied = copied_query_table(source);
  const minera::LogQueryDatabase database(query_rows(source));
  check(database.row_count() == copied.table.rows.size(), label + ": the loaded table's rows");
  for (int pass = 0; pass < 2; ++pass)
    for (const auto& sql : sqls) {
      minera::LogQueryOptions options;
      options.max_rows = sql.find("RECURSIVE") != std::string::npos ? 50 : 1000;
      options.max_vm_steps = 200000;
      if (sql.find("group_concat") != std::string::npos) options.max_output_bytes = 40;
      const auto old = answer([&] { return minera::query_log_sqlite(copied, sql, options); });
      const auto now = answer([&] { return database.query(sql, options); });
      check(old == now, label + ", pass " + std::to_string(pass) + ": " + sql + "\n  copied: " + old.substr(0, 300) +
                            "\n  loaded: " + now.substr(0, 300));
    }
  // A query whose table name differs from the loaded one is refused.
  minera::LogQueryOptions renamed;
  renamed.table_name = "events";
  check(answer([&] { return database.query("SELECT 1", renamed); }).starts_with("error: "),
        label + ": another table name is refused");
  // Queries from several threads at once answer as one at a time.
  const auto expected = answer([&] { return database.query(sqls[1]); });
  std::vector<std::string> answers(4);
  std::vector<std::thread> threads;
  for (std::size_t i = 0; i < answers.size(); ++i)
    threads.emplace_back([&, i] { answers[i] = answer([&] { return database.query(sqls[1]); }); });
  for (auto& thread : threads) thread.join();
  check(std::all_of(answers.begin(), answers.end(), [&](const auto& a) { return a == expected; }),
        label + ": queries at once");
}

minera::EventStream stream_head(const minera::EventStream& stream, std::size_t rows) {
  minera::EventStream head;
  head.attributes = stream.attributes;
  head.metadata = stream.metadata;
  head.events.assign(stream.events.begin(),
                     stream.events.begin() + static_cast<std::ptrdiff_t>(std::min(rows, stream.events.size())));
  return head;
}

minera::EventTable table_head(const minera::EventTable& table, std::size_t rows) {
  minera::EventTable head;
  head.columns = table.columns;
  head.attributes = table.attributes;
  head.metadata = table.metadata;
  head.dtypes = table.dtypes;
  head.categorical_dtypes = table.categorical_dtypes;
  head.rows.assign(table.rows.begin(), table.rows.begin() + static_cast<std::ptrdiff_t>(std::min(rows, table.rows.size())));
  if (table.index) {
    head.index = minera::EventTableIndex{table.index->kind, table.index->dtype, table.index->names, {}};
    const auto labels = std::min(head.rows.size(), table.index->labels.size());
    head.index->labels.assign(table.index->labels.begin(),
                              table.index->labels.begin() + static_cast<std::ptrdiff_t>(labels));
  }
  return head;
}

void heads(const std::string& label, const minera::ActiveEventSource& source) {
  for (const std::size_t rows : {std::size_t{0}, std::size_t{1}, std::size_t{7}, std::size_t{50}, std::size_t{100000}}) {
    const auto at = label + ", " + std::to_string(rows) + " rows";
    // Before the whole views: the heads must not need them.
    const auto table = source.checked_table_head(rows);
    const auto stream = source.checked_stream_head(rows);
    check(minera::serialize_event_table_input_json(table) ==
              minera::serialize_event_table_input_json(table_head(source.checked_table(), rows)),
          at + ": the table head");
    const auto* whole = source.checked_stream_if_available();
    check(stream.has_value() == (whole != nullptr), at + ": a stream head when the source has a stream");
    if (stream && whole)
      check(minera::serialize_active_source_stream_json(*stream) ==
                minera::serialize_active_source_stream_json(stream_head(*whole, rows)),
            at + ": the stream head");
  }
}

void sources(const std::string& label, const minera::ActiveEventSource& source) {
  heads(label, source);
  queries(label, source);
  minera::LogFilterOptions variants;
  variants.top_variants = 2;
  const auto filtered = source.with_filters(variants);
  heads(label + ", two variants", filtered);
  queries(label + ", two variants", filtered);
  minera::LogFilterOptions lengths;
  lengths.min_length = 3;
  const auto twice = filtered.with_filters(lengths);
  heads(label + ", variants then lengths", twice);
  queries(label + ", variants then lengths", twice);
  // Cells the filter changes: the checked table is its own.
  minera::LogFilterOptions status;
  status.activity_with_lifecycle = true;
  const auto named = source.with_filters(status);
  if (named.checked_flat_projection_error().empty()) {
    heads(label + ", steps with their status", named);
    queries(label + ", steps with their status", named);
  }
}

void date_cells() {
  const auto text = [](const std::string& value) {
    const auto cell = minera::csv_utc_date_cell("due", value);
    return cell ? cell->value : std::string("none");
  };
  check(text("2024-02-01 03:04:05") == "2024-02-01T03:04:05+00:00", "a date cell");
  check(text("2024-02-01 03:04:05.123456") == "2024-02-01T03:04:05.123456+00:00", "a date cell's microseconds");
  check(text("2024-02-01 03:04:05.000000510") == "2024-02-01T03:04:05.000000510+00:00", "a date cell's nanoseconds");
  check(text("2024-02-01 03:04:05.5+02:00") == "2024-02-01T01:04:05.500000+00:00", "a date cell's offset");
  check(text("1960-12-31 23:59:59") == "1960-12-31T23:59:59+00:00", "a date before 1970");
  check(text("0001-01-01 00:00:00") == "0001-01-01T00:00:00+00:00", "the first year");
  check(text("9999-12-31 23:59:59.999999999") == "9999-12-31T23:59:59.999999999+00:00", "the last year");
  check(text("not a date") == "none", "no date");
  const auto cell = minera::csv_utc_date_cell("due", "2024-02-01 03:04:05");
  check(cell && std::get_if<minera::NativeDate>(&cell->typed_value) &&
            std::get<minera::NativeDate>(cell->typed_value).value == cell->value,
        "a date cell's typed value");
}

}  // namespace

int main() {
  date_cells();

  const auto csv_source = minera::ActiveEventSource::from_csv(
      read_csv(csv_text(90)), {"lu.csv", "csv", csv_text(90)},
      {"case:concept:name", "concept:name", "time:timestamp", "org:resource", "lifecycle:transition"});
  const auto& csv_log = csv_source.checked_log();
  frames("CSV frame", csv_log, {"org:resource", "resource", "concept:name", "case:concept:name"});
  frames("CSV frame, numbers", csv_log, {"amount", "points", "@@index", "due"});
  time_frames("CSV times", csv_log, {"time:timestamp", "due", "case:concept:name"}, "amount");
  time_frames("CSV activity", csv_log, {"concept:name", "time:timestamp"}, "case:concept:name");
  sources("CSV source", csv_source);

  std::istringstream xes_input(xes_text(60));
  auto xes_log = minera::import_xes_event_log(xes_input, minera::XesImportOptions{});
  const auto xes_source = minera::ActiveEventSource::from_xes_frame(xes_log, {"lu.xes", "xes", xes_text(60)});
  frames("XES frame", xes_source.checked_log(), {"org:resource", "concept:name", "case:concept:name"});
  frames("XES frame, numbers", xes_source.checked_log(), {"cost", "case:size"});
  time_frames("XES times", xes_source.checked_log(), {"time:timestamp", "case:concept:name", "cost"}, "org:resource");
  sources("XES frame source", xes_source);

  auto plain = read_csv(csv_text(40)).log;
  plain.dataframe_columns.reset();
  sources("log source", minera::ActiveEventSource::from_log(plain, {"lu.log", "log", ""}));

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_review_lu_tests: all passed\n";
  return 0;
}
