// Round NU: a big CSV log shows its overview sooner.
//
// - Its rows are read in place where the caller holds the text, and the kept
//   rows and their cases are told part by part: one thread and several, a
//   lent text and a stream give the same log, the same table, the same count
//   of rows left out and the same errors.
// - The directly-follows graph of many cases is counted in parts: every list
//   stands in the order of its first appearance, as counted in one pass.
// - What a log is planned with is scanned in parts of the file: the same
//   figures as in one piece, also where a cut falls into a quoted field.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/csv_untimed_rows.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <limits>
#include <map>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace {

#include "tools/mine_size_estimate.hpp"

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

void set_threads(const char* threads) {
#ifdef _WIN32
  _putenv_s("MINERA_READ_THREADS", threads);
#else
  setenv("MINERA_READ_THREADS", threads, 1);
#endif
}

// Everything a read gives, as text; or its error.
std::string told(const std::string& text, const char* threads, bool lent, bool batch, bool drop_unreadable) {
  set_threads(threads);
  minera::CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "step";
  options.timestamp_column = "time";
  options.keep_na_first_class_values = !batch;
  options.share_cells = true;
  if (lent) options.input_text = &text;
  std::string out;
  const minera::CsvUntimedRowsScope scope(drop_unreadable);
  try {
    std::istringstream input(text);
    const auto data = minera::import_csv_event_data(input, options);
    out = minera::serialize_active_source_log_json(data.log);
    for (const auto& row : data.table.rows) {
      for (const auto& cell : row) out += cell ? "|" + cell->value + (cell->is_null ? "~" : "") : "|-";
      out += '\n';
    }
    if (const auto* frame = data.log.dataframe_columns.get()) {
      for (const auto place : frame->row_index) out += " " + std::to_string(place);
      for (const auto place : frame->case_index) out += "," + std::to_string(place);
    }
  } catch (const std::exception& error) {
    out = std::string("error: ") + error.what();
  }
  const auto& rows = scope.rows();
  return out + "\nleft out " + std::to_string(rows.missing) + " " + std::to_string(rows.unreadable) + " " +
         rows.example + " " + std::to_string(rows.example_row) + " " + std::to_string(rows.without_case) + " " +
         std::to_string(rows.without_activity);
}

void reads() {
  std::mt19937 random(4711);
  const auto below = [&](unsigned n) { return static_cast<unsigned>(random() % n); };
  const char* const odd_times[] = {"", "NA", "NaT", "no time", "2024-03-01T10:00:00.1234567", "01.03.2024 10:00", " "};
  std::size_t errors = 0, dropped = 0;
  for (int round = 0; round < 120; ++round) {
    const unsigned rows = 1 + below(90), cases = 1 + below(20);
    const unsigned kind = static_cast<unsigned>(round) % 4;  // 0: plain times only
    const std::string end = round % 5 == 4 ? "\r\n" : "\n";
    std::string text = "case,step,time,note" + end;
    for (unsigned r = 0; r < rows; ++r) {
      const auto c = below(cases), minute = below(60), step = below(5), gap = below(25);
      std::string time = "2024-03-01 10:" + std::string(minute < 10 ? "0" : "") + std::to_string(minute) + ":00";
      if (kind != 0 && below(kind == 1 ? 6U : 40U) == 0) time = odd_times[below(7)];
      if (gap == 0) text += end;
      text += (gap == 1 ? std::string() : "c" + std::to_string(c)) + "," +
              (gap == 2 ? std::string() : "S" + std::to_string(step)) + "," + time + "," +
              (gap == 3 ? "\"two" + end + "lines, \"\"quoted\"\"\"" : "n" + std::to_string(below(3)));
      if (r + 1 < rows || round % 3) text += end;
    }
    for (const bool batch : {true, false})
      for (const bool drop : {false, true}) {
        const auto expected = told(text, "1", false, batch, drop);
        errors += expected.starts_with("error: ") ? 1 : 0;
        dropped += expected.find("left out 0 0 ") == std::string::npos ? 1 : 0;
        for (const char* threads : {"1", "2", "3", "7"})
          check(told(text, threads, true, batch, drop) == expected,
                "round " + std::to_string(round) + " on " + threads + " threads" + (batch ? "" : ", as a stream") +
                    (drop ? ", rows without a time left out" : ""));
      }
  }
  check(errors > 5, "some of the files are refused");
  check(dropped > 20, "some rows are left out");
  // A header alone, with and without its line end; nothing at all.
  for (const char* text : {"case,step,time\n", "case,step,time", "", "\n\n", "case,step,time\nc1,A,2024-03-01 10:00:00"})
    check(told(text, "3", true, true, false) == told(text, "1", false, true, false), std::string("reads alike: ") + text);
}

void graphs() {
  std::mt19937 random(99);
  for (const std::size_t cases : {std::size_t{0}, std::size_t{3}, std::size_t{20000}, std::size_t{40000}}) {
    minera::EventLog log;
    log.traces.resize(cases);
    for (std::size_t c = 0; c < cases; ++c) {
      const auto steps = random() % 7;
      // Later cases know steps the first ones do not.
      const auto names = static_cast<unsigned>(3 + c * 6 / std::max<std::size_t>(1, cases));
      for (std::size_t e = 0; e < steps; ++e) {
        minera::Event event;
        event.activity = "S" + std::to_string(random() % names);
        log.traces[c].events.push_back(event);
      }
    }
    // One pass, by names.
    std::vector<std::string> activities;
    std::map<std::string, std::array<std::uint64_t, 4>> counts;
    std::vector<std::pair<std::string, std::string>> edges;
    std::map<std::pair<std::string, std::string>, std::uint64_t> edge_counts;
    std::vector<std::vector<std::string>> variants;
    std::map<std::vector<std::string>, std::uint64_t> variant_counts;
    for (const auto& trace : log.traces) {
      if (trace.events.empty()) continue;
      std::vector<std::string> names;
      std::map<std::string, int> own;
      for (const auto& event : trace.events) {
        names.push_back(event.activity);
        if (!counts.contains(event.activity)) activities.push_back(event.activity);
        ++counts[event.activity][0];
        ++own[event.activity];
      }
      ++counts[names.front()][1];
      ++counts[names.back()][2];
      for (const auto& [name, times] : own) counts[name][3] += times > 1 ? 1 : 0;
      for (std::size_t i = 1; i < names.size(); ++i)
        if (++edge_counts[{names[i - 1], names[i]}] == 1) edges.emplace_back(names[i - 1], names[i]);
      if (++variant_counts[names] == 1) variants.push_back(names);
    }
    const auto graph = minera::discover_directly_follows_graph(log);
    const std::string label = std::to_string(cases) + " cases: ";
    check(graph.activities() == activities, label + "the activities in order");
    for (const auto& name : activities) {
      const auto& [events, starts, ends, rework] = counts[name];
      check(graph.activity_count(name) == events && graph.start_activity_count(name) == starts &&
                graph.end_activity_count(name) == ends && graph.rework_case_count(name) == rework,
            label + "the counts of " + name);
    }
    check(graph.edges().size() == edges.size(), label + "the number of edges");
    for (std::size_t i = 0; i < std::min(edges.size(), graph.edges().size()); ++i) {
      const auto& edge = graph.edges()[i];
      check(activities[edge.source] == edges[i].first && activities[edge.target] == edges[i].second &&
                edge.count == edge_counts[edges[i]] && graph.edge_count(edges[i].first, edges[i].second) == edge.count,
            label + "edge " + std::to_string(i));
    }
    check(graph.variants().size() == variants.size(), label + "the number of variants");
    for (std::size_t i = 0; i < std::min(variants.size(), graph.variants().size()); ++i)
      check(graph.variants()[i].activities == variants[i] && graph.variants()[i].count == variant_counts[variants[i]],
            label + "variant " + std::to_string(i));
  }
}

// What a scan says that does not depend on where a part began: which texts
// repeat is told by those before them in the part.
std::string scanned(const std::string& text, std::size_t part_bytes) {
  DistinctCsvCases distinct("case", "step");
  const auto estimate = scan_csv_mine_size(text, ',', {"case", "step", "time"}, &distinct, part_bytes);
  return std::to_string(estimate.events) + " events of " + std::to_string(estimate.columns) + " columns, " +
         std::to_string(estimate.filled_cells) + " filled, distinct " + std::to_string(estimate.distinct_events);
}

void scans() {
  std::mt19937 random(5);
  const char* const ends[] = {"\n", "\r\n", "\r"};
  for (int round = 0; round < 300; ++round) {
    const std::string end = ends[round % 7 == 6 ? 2 : round % 2];
    std::string text = round % 3 ? "" : "\xEF\xBB\xBF";
    if (round % 11 == 0) text += end;
    text += "case,step,time,note" + end;
    const auto rows = random() % 60;
    for (unsigned r = 0; r < rows; ++r) {
      const auto c = random() % 9, step = random() % 4, odd = random() % 12;
      if (odd == 0) text += (random() % 2 ? " " : "") + end;
      text += "c" + std::to_string(c) + ",S" + std::to_string(step) + ",2024-03-01," +
              (odd == 1 ? "\"one" + end + end + "two, \"\"three\"\"" + end + "\"" : odd == 2 ? "" : odd == 3 ? "5\" pipe" : "x");
      if (r + 1 < rows || round % 5) text += end;
    }
    const auto expected = scanned(text, std::size_t{1} << 30);
    for (const std::size_t part : {std::size_t{1}, std::size_t{40}, std::size_t{200}})
      check(scanned(text, part) == expected,
            "scan " + std::to_string(round) + " in parts of " + std::to_string(part) + ": " + scanned(text, part) +
                " instead of " + expected);
  }
}

}  // namespace

int main() {
  reads();
  graphs();
  scans();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_review_nu_tests: all passed\n";
  return 0;
}
