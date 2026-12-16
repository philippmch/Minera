// Round LJ: a big CSV upload's temporal profile and its case groups.
//
// - The temporal profile of an upload frames its cases a chunk at a time on
//   a few threads and sums the pairs by activity id; the entries (pairs,
//   counts, means) stay those of the pairs in each case (BPIC 2017
//   application: 10 s to 4.5 s of the open).
// - Profile clustering with skip_identifiers leaves out pandas' row and case
//   numbers and a whole-number column with a different value in every case
//   (a CSV's ticket number): scaled to 0..1 they split the cases into bands
//   of their numbers (helpdesk: three equal groups with the same path).

#include "minera/clustering.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/temporal_profile.hpp"

#include <algorithm>
#include <cmath>
#include <iostream>
#include <map>
#include <sstream>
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

EventLog csv_upload(const std::string& text, const std::string& case_column = "case:concept:name") {
  std::istringstream csv(text);
  CsvImportOptions import;
  import.case_id_column = case_column;
  import.activity_column = "concept:name";
  import.timestamp_column = "time:timestamp";
  auto log = import_csv_event_log(csv, import);
  check(static_cast<bool>(log.dataframe_columns), "a CSV upload carries its frame columns");
  return log;
}

std::string two_digits(int value) { return (value < 10 ? "0" : "") + std::to_string(value); }

void temporal_profile_over_many_chunks() {
  // 2,000 cases (four chunks of 512 and more), six events each, five
  // activities in a case-dependent order, times one to a few minutes apart.
  const std::vector<std::string> names = {"Register", "Check", "Approve", "Pay", "Archive"};
  std::ostringstream csv;
  csv << "case:concept:name,concept:name,time:timestamp\n";
  std::map<std::pair<std::string, std::string>, std::pair<std::size_t, double>> expected;
  for (int c = 0; c < 2000; ++c) {
    std::vector<std::pair<std::string, int>> events;
    int minute = 0;
    for (int e = 0; e < 6; ++e) {
      minute += 1 + (c * 7 + e * 3) % 4;
      events.push_back({names[(c + e * (1 + c % 3)) % names.size()], minute});
    }
    for (const auto& [activity, at] : events)
      csv << "c" << c << ',' << activity << ",2024-03-0" << 1 + c % 9 << ' ' << two_digits(8 + at / 60) << ':'
          << two_digits(at % 60) << ":00\n";
    for (std::size_t i = 0; i < events.size(); ++i)
      for (std::size_t j = i + 1; j < events.size(); ++j) {
        auto& [count, sum] = expected[{events[i].first, events[j].first}];
        ++count;
        sum += 60.0 * (events[j].second - events[i].second);
      }
  }
  const auto profile = discover_temporal_profile_as_uploaded(csv_upload(csv.str()), {});
  check(profile.entries.size() == expected.size(), "every pair of activities is listed once");
  auto at = expected.begin();
  for (const auto& entry : profile.entries) {
    if (at == expected.end()) break;
    check(entry.source == at->first.first && entry.target == at->first.second,
          "pairs sorted by source, then target: " + entry.source + " -> " + entry.target);
    check(entry.count == at->second.first, "pair count " + entry.source + " -> " + entry.target);
    const double mean = at->second.second / static_cast<double>(at->second.first);
    check(std::abs(entry.mean_seconds - mean) <= 1e-9 * std::max(1.0, mean),
          "pair mean " + entry.source + " -> " + entry.target);
    ++at;
  }
}

std::string ticket_log() {
  // Thirty tickets numbered 101..130: half run A, B, D, half A, C, D.
  std::ostringstream csv;
  csv << "Ticket,concept:name,time:timestamp\n";
  for (int t = 0; t < 30; ++t) {
    const char* middle = t % 2 ? "C" : "B";
    for (int e = 0; e < 3; ++e)
      csv << 101 + t << ',' << (e == 0 ? "A" : e == 1 ? middle : "D") << ",2024-01-" << two_digits(1 + t % 28)
          << " 0" << e << ":00:00\n";
  }
  return csv.str();
}

void clustering_leaves_out_case_numbers() {
  const auto log = csv_upload(ticket_log(), "Ticket");
  ProfileClusteringOptions options;
  options.cluster_count = 2;
  options.scale_numeric = true;
  ReferenceProfileClusteringOptions kmeans;
  kmeans.cluster_count = 2;
  const auto plain = reference_profile_clustering_result(log, options, kmeans);
  const auto names = [](const ProfileClusteringResult& result) {
    std::string out;
    for (const auto& name : result.feature_names) out += name + ' ';
    return out;
  };
  check(names(plain).find("event:Ticket ") != std::string::npos ||
            names(plain).find("@@index") != std::string::npos,
        "without the option the numbering columns are features: " + names(plain));
  options.skip_identifiers = true;
  const auto skipped = reference_profile_clustering_result(log, options, kmeans);
  check(names(skipped).find("event:Ticket ") == std::string::npos, "the ticket number is left out: " + names(skipped));
  check(names(skipped).find("@@") == std::string::npos, "pandas' row numbers are left out: " + names(skipped));
  check(names(skipped).find("event:concept:name@B") != std::string::npos, "the activities stay features");
  check(skipped.diagnostics.message.find("identifier columns left out: ") != std::string::npos,
        "the message names what was left out: " + skipped.diagnostics.message);
  // The groups follow the path: every A-B-D ticket with every other A-B-D one.
  check(skipped.clusters.size() == 2, "two groups");
  for (const auto& members : skipped.clusters) {
    const bool odd = members.front() % 2 == 1;
    check(members.size() == 15 && std::all_of(members.begin(), members.end(), [&](std::size_t i) { return (i % 2 == 1) == odd; }),
          "a group holds the tickets of one path");
  }
}

void clustering_keeps_real_numbers() {
  // An amount repeats across cases, so it describes them and stays.
  std::ostringstream csv;
  csv << "case:concept:name,concept:name,time:timestamp,Amount\n";
  for (int t = 0; t < 30; ++t)
    for (int e = 0; e < 2; ++e)
      csv << "c" << t << ',' << (e ? "B" : "A") << ",2024-01-01 0" << e << ":00:00," << (t % 3) * 500 << '\n';
  ProfileClusteringOptions options;
  options.scale_numeric = true;
  options.skip_identifiers = true;
  ReferenceProfileClusteringOptions kmeans;
  const auto result = reference_profile_clustering_result(csv_upload(csv.str()), options, kmeans);
  check(std::find(result.feature_names.begin(), result.feature_names.end(), "event:Amount") != result.feature_names.end(),
        "a repeating amount stays a feature");
}

}  // namespace

int main() {
  temporal_profile_over_many_chunks();
  clustering_leaves_out_case_numbers();
  clustering_keeps_real_numbers();
  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LJ checks passed\n";
  return 0;
}
