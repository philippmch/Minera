// Round LT: case profiles (trace-based features) on big logs.
//
// log_to_features gathers what the default selection reads of every event
// key in one pass, names attribute values on up to four threads and fills
// each case's row on them; dataframe_frame_event_log copies and frames the
// traces on up to four. A log of 60 copies of a small log's cases (past
// every threshold that turns the threads on) must select the same features
// as the small log (on one thread) and give each copied case its original's
// row, on a CSV frame (dates with nanoseconds named by the caller's CSV date
// scope on every thread), an XES frame and a plain log. numbers_only gives
// the same numbers as the attribute cells, and case profiles group the
// cases of the copied log as before.

#include "minera/active_event_source.hpp"
#include "minera/clustering.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/event_log.hpp"
#include "minera/log_to_features.hpp"
#include "minera/request_params.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <variant>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// Sparse numbers, a few texts, texts beside numbers, a gapped boolean, a
// date column with nanoseconds, a case column. `copies` repeats every case
// under its own id.
std::string csv_text(int cases, int copies) {
  std::string text = "case_id,activity,timestamp,resource,amount,points,kind,mixed,flag,due,case:region\n";
  const char* steps[] = {"Create", "Send", "Notify", "Pay", "Appeal", "Collect"};
  for (int copy = 0; copy < copies; ++copy) {
    int row = 0;
    for (int c = 0; c < cases; ++c) {
      const int length = 2 + (c * 7) % 5;
      for (int e = 0; e < length; ++e, ++row) {
        text += "k" + std::to_string(c) + "x" + std::to_string(copy) + "," + steps[(e + (c % 4 == 0 ? e : 0)) % 6] +
                ",2024-0" + std::to_string(1 + c % 9) + "-1" + std::to_string(e % 10) + " 0" + std::to_string(e % 10) +
                ":1" + std::to_string(c % 6) + ":00," + (row % 5 == 0 ? std::string() : "r" + std::to_string(row % 7)) +
                "," + (row % 3 == 0 ? std::to_string(row % 50) + ".5" : "") + "," + std::to_string((c + e) % 9) + "," +
                std::string(row % 4 == 0 ? "small" : "large") + "," +
                (row % 5 == 1 ? std::to_string(row % 4) : "t" + std::to_string(row % 3)) + "," +
                (row % 6 == 0 ? "" : (row % 2 ? "True" : "False")) + ",2024-02-0" + std::to_string(1 + e % 3) +
                " 03:04:05.00000051" + std::to_string(e % 2) + ",north" + std::to_string(c % 3) + "\n";
      }
    }
  }
  return text;
}

std::string xes_text(int cases, int copies) {
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  for (int copy = 0; copy < copies; ++copy)
    for (int c = 0; c < cases; ++c) {
      text += "<trace><string key=\"concept:name\" value=\"t" + std::to_string(c) + "x" + std::to_string(copy) +
              "\"/><int key=\"size\" value=\"" + std::to_string(c % 4) + "\"/>\n";
      for (int e = 0; e < 2 + c % 4; ++e)
        text += "<event><string key=\"concept:name\" value=\"" + std::string(e % 2 ? "B" : "A") + std::to_string(e % 3) +
                "\"/><string key=\"org:resource\" value=\"u" + std::to_string((c + e) % 3) +
                "\"/><int key=\"cost\" value=\"" + std::to_string(c * e % 11) +
                "\"/><date key=\"time:timestamp\" value=\"2010-1" + std::to_string(e % 3) + "-1" +
                std::to_string(c % 9) + "T10:0" + std::to_string(e) + ":20.000+01:00\"/></event>\n";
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

minera::ActiveEventSource csv_source(int copies) {
  const auto text = csv_text(150, copies);
  return minera::ActiveEventSource::from_csv(read_csv(text), {"lt.csv", "csv", text},
                                             {"case:concept:name", "concept:name", "time:timestamp", "org:resource",
                                              "lifecycle:transition"});
}

minera::EventLog xes_frame_log(int copies) {
  const auto text = xes_text(120, copies);
  std::istringstream input(text);
  auto log = minera::import_xes_event_log(input, minera::XesImportOptions{});
  return minera::ActiveEventSource::from_xes_frame(log, {"lt.xes", "xes", text}).checked_log();
}

// The case id without its copy suffix.
std::string original_case(const std::string& id) { return id.substr(0, id.rfind('x')); }

bool numbering_feature(const std::string& name) {
  return name.find("@@index") != std::string::npos || name.find("@@case_index") != std::string::npos;
}

std::vector<double> numbers(const std::vector<minera::LogToFeaturesCell>& row) {
  std::vector<double> out;
  for (const auto& cell : row) out.push_back(std::holds_alternative<double>(cell) ? std::get<double>(cell) : -12345.0);
  return out;
}

void copies_match(const std::string& label, const minera::EventLog& small, const minera::EventLog& big,
                  const minera::LogToFeaturesOptions& options) {
  const auto one = minera::log_to_features(small, options);
  const auto many = minera::log_to_features(big, options);
  check(!one.feature_names.empty(), label + ": features selected");
  check(one.feature_names == many.feature_names, label + ": the copied log selects the same features");
  check(big.traces.size() == many.trace_rows.size() && small.traces.size() == one.trace_rows.size(),
        label + ": one row a case");
  std::map<std::string, std::vector<double>> original;
  for (std::size_t i = 0; i < small.traces.size() && i < one.trace_rows.size(); ++i)
    original[original_case(small.traces[i].case_id)] = numbers(one.trace_rows[i]);
  std::size_t compared = 0, differing = 0;
  for (std::size_t i = 0; i < big.traces.size() && i < many.trace_rows.size(); ++i) {
    const auto found = original.find(original_case(big.traces[i].case_id));
    if (found == original.end()) {
      ++differing;
      continue;
    }
    const auto row = numbers(many.trace_rows[i]);
    for (std::size_t j = 0; j < row.size() && j < many.feature_names.size(); ++j) {
      if (numbering_feature(many.feature_names[j])) continue;
      const bool same = row[j] == found->second[j] || (row[j] != row[j] && found->second[j] != found->second[j]);
      if (!same) ++differing;
      ++compared;
    }
  }
  check(compared > 0 && differing == 0,
        label + ": every copied case has its original's row (" + std::to_string(differing) + " of " +
            std::to_string(compared) + " cells differ)");
  auto plain_options = options;
  plain_options.numbers_only = true;
  const auto plain = minera::log_to_features(big, plain_options);
  check(plain.feature_names == many.feature_names && plain.trace_rows.empty(),
        label + ": numbers_only selects the same features and leaves trace_rows empty");
  bool equal = plain.trace_numbers.size() == many.trace_rows.size();
  for (std::size_t i = 0; equal && i < plain.trace_numbers.size(); ++i) {
    const auto row = numbers(many.trace_rows[i]);
    for (std::size_t j = 0; j < row.size(); ++j)
      if (!(row[j] == plain.trace_numbers[i][j] || (row[j] != row[j] && plain.trace_numbers[i][j] != plain.trace_numbers[i][j])))
        equal = false;
  }
  check(equal, label + ": numbers_only rows equal the cells' numbers");
}

}  // namespace

int main() {
  minera::LogToFeaturesOptions defaults;
  const auto small_csv = csv_source(1);
  const auto big_csv = csv_source(120);
  check(big_csv.checked_log().event_count() > 16384 && big_csv.checked_log().traces.size() > 4 * 4096,
        "the copied CSV log is past the thread thresholds");
  copies_match("CSV frame", small_csv.checked_log(), big_csv.checked_log(), defaults);
  // The names of the due dates keep nine fraction digits on every thread.
  auto dates = defaults;
  dates.event_string_attributes = {"due", "kind"};
  dates.event_string_attributes_supplied = true;
  copies_match("CSV frame, dates named", small_csv.checked_log(), big_csv.checked_log(), dates);
  const auto named = minera::log_to_features(big_csv.checked_log(), dates);
  bool nanoseconds = false;
  for (const auto& name : named.feature_names) nanoseconds = nanoseconds || name.find(".000000511") != std::string::npos;
  check(nanoseconds, "CSV frame: the due dates are named with nanoseconds");

  auto extras = defaults;
  extras.enable_case_duration = true;
  extras.enable_first_last_activity_index = true;
  extras.enable_direct_paths_times_last_occ = true;
  copies_match("CSV frame with case durations, indexes and paths", small_csv.checked_log(), big_csv.checked_log(),
               extras);

  const auto small_xes = xes_frame_log(1);
  const auto big_xes = xes_frame_log(70);
  copies_match("XES frame", small_xes, big_xes, defaults);

  auto small_plain = small_csv.checked_log();
  small_plain.dataframe_columns.reset();
  auto big_plain = big_csv.checked_log();
  big_plain.dataframe_columns.reset();
  copies_match("plain log", small_plain, big_plain, defaults);

  // The whole frame view, built on several threads, equals the one built a
  // few keys at a time for those keys (round LS's restricted view is serial
  // only in its copying).
  const auto whole = minera::dataframe_frame_event_log(big_csv.checked_log());
  const auto some = minera::dataframe_frame_event_log(big_csv.checked_log(), {"amount", "kind", "due"});
  bool same_cells = whole.traces.size() == some.traces.size();
  for (std::size_t t = 0; same_cells && t < whole.traces.size(); ++t)
    for (std::size_t e = 0; same_cells && e < whole.traces[t].events.size(); ++e)
      for (const auto& attribute : some.traces[t].events[e].attributes) {
        const auto* other = whole.traces[t].events[e].attribute(attribute.key);
        if (!other || *other != attribute.value) same_cells = false;
      }
  check(same_cells, "the threaded frame view holds the same cells");

  // Case profiles on the copied log: every group is made of whole copies
  // (each copy of a case has the same features, so the same label).
  minera::ProfileClusteringRequest request;
  request.options.cluster_count = 3;
  request.kmeans.cluster_count = 3;
  request.options.max_traces = 1'000'000;
  request.options.scale_numeric = true;
  request.options.skip_identifiers = true;
  const auto grouped = minera::run_profile_clustering(big_csv.checked_log(), request);
  check(grouped.labels.size() == big_csv.checked_log().traces.size(), "case profiles label every case");
  std::map<std::string, int> label_of;
  bool consistent = true;
  for (std::size_t i = 0; i < grouped.labels.size(); ++i) {
    const auto [at, added] = label_of.emplace(original_case(big_csv.checked_log().traces[i].case_id), grouped.labels[i]);
    if (!added && at->second != grouped.labels[i]) consistent = false;
  }
  check(consistent, "case profiles give every copy of a case the same group");

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_review_lt_tests: all passed\n";
  return 0;
}
