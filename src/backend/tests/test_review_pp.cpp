// Round PP: what a big log is asked for is read from its columns as codes.
//
// - Case profiles of a table, their events framed a block at a time (read from
//   the codes after the first block) and at once, are the same; packed, too.
// - Links counted say what the links listed one by one add up to.
// - Of too many links in an attribute network the busiest are kept, in the
//   order they have in the whole answer.
//
// Random tables: gaps, numbers, truth values, dates, mixed cells, case columns.

#include "minera/clustering.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/link_analysis.hpp"
#include "minera/log_to_features.hpp"
#include "minera/network_analysis.hpp"

#include <algorithm>
#include <iostream>
#include <map>
#include <numeric>
#include <random>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

std::mt19937 generator(35);
std::size_t below(std::size_t bound) { return static_cast<std::size_t>(generator() % bound); }
template <class T>
const T& one_of(const std::vector<T>& values) { return values[below(values.size())]; }

const std::vector<std::vector<std::string>> kCells = {
    {"Ann", "Bob", "Cy"}, {"Ann", "", "Bob", "7"}, {"1", "2", "3"}, {"1.5", "2", ""}, {"True", "False"},
    {"True", "", "False"}, {"2024-01-01", "2024-02-01", ""}, {"x", "1", "2.5", "NA"}, {""}, {"d1", "d2", "d3", "d4", "d5", "d6", ""}};

std::string table_text(bool shuffled) {
  const auto& a = one_of(kCells);
  const auto& b = one_of(kCells);
  const auto& c = one_of(kCells);
  std::vector<std::string> lines;
  const auto cases = 1 + below(30);
  for (std::size_t i = 0; i < cases; ++i) {
    const auto region = one_of(c), length = std::to_string(1 + below(9));
    const auto events = 1 + below(8);
    for (std::size_t e = 0; e < events; ++e) {
      std::string line = "c" + std::to_string(i) + ",";
      line += std::string(1, static_cast<char>('A' + below(6))) + ",2024-03-0";
      line += std::to_string(1 + below(9)) + "T0";
      line += std::to_string(below(9)) + ":00:00,";
      line += one_of(a) + ",";
      line += one_of(b) + ",";
      line += std::to_string(below(50)) + "," + region + "," + length;
      lines.push_back(std::move(line));
    }
  }
  if (shuffled) std::shuffle(lines.begin(), lines.end(), generator);
  std::string text = "case,step,time,who,mark,number,case:region,case:length\n";
  for (const auto& line : lines) text += line + "\n";
  return text;
}

minera::EventLog table(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "step";
  options.timestamp_column = "time";
  options.resource_column = "who";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options).log;
}

std::vector<std::string> some(const std::vector<std::string>& names) {
  std::vector<std::string> out;
  for (const auto& name : names)
    if (below(3) == 0) out.push_back(name);
  return out;
}

std::string profiles(const minera::EventLog& log, minera::LogToFeaturesOptions options, std::size_t block, bool packed, bool* was_packed = nullptr) {
  options.frame_block_events = block;
  options.packed = packed;
  std::ostringstream text;
  text.precision(17);
  try {
    const auto result = minera::log_to_features(log, options);
    for (const auto& name : result.feature_names) text << name << '|';
    text << result.rarer_left_out;
    const auto rows = result.packed ? result.packed->rows : result.trace_numbers.size();
    if (was_packed && result.packed) *was_packed = true;
    for (std::size_t t = 0; t < rows; ++t) {
      text << '\n';
      for (const double value : result.packed ? result.packed->row(t) : result.trace_numbers[t]) text << value << ' ';
    }
  } catch (const std::exception& error) {
    text << "error: " << error.what();
  }
  return text.str();
}

bool same_profiles(const minera::EventLog& log) {
  minera::LogToFeaturesOptions options;
  options.variant = minera::LogToFeaturesVariant::TRACE_BASED;
  options.numbers_only = true;
  options.standard_keys = true;
  options.enable_activity_def_representation = below(4) != 0;
  options.enable_succ_def_representation = below(4) != 0;
  // Mostly the attributes the log itself suggests.
  if (below(5) == 0) {
    options.event_string_attributes = some({"org:resource", "mark"});
    options.event_numeric_attributes = some({"number", "mark"});
    options.case_string_attributes = some({"case:region"});
  }
  options.common_features = below(3) == 0 ? 1 + below(12) : 0;
  options.most_features = below(4) == 0 ? 2'000 : 1;
  const auto whole = profiles(log, options, 0, false);
  bool packed = false;
  for (const std::size_t block : {std::size_t{1}, std::size_t{9}})
    for (const bool pack : {false, true}) {
      const auto read = profiles(log, options, block, pack, &packed);
      check(read == whole, "profiles by " + std::to_string(block) + (pack ? " packed: " : ": ") + read.substr(0, 1200) +
                               "\n  instead of " + whole.substr(0, 1200));
    }
  return packed;
}

using Ends = std::pair<std::size_t, std::size_t>;

bool same_links(const minera::EventLog& log) {
  minera::LinkAnalysisOptions options;
  const std::vector<std::string> columns = {"case_id", "org:resource", "mark", "number", "concept:name", "case:region"};
  options.out_column = one_of(columns);
  options.in_column = below(2) ? options.out_column : one_of(columns);
  options.look_forward = below(3) != 0;
  options.keep_first_occurrence = below(2) == 0;
  const auto counted = minera::CountedLinks::of(log, options);
  if (!counted) return false;
  const auto label = options.out_column + " to " + options.in_column + (options.look_forward ? ", forward" : "") +
                     (options.keep_first_occurrence ? ", first" : "");
  const auto listed = minera::discover_link_analysis(log, options);
  std::set<std::size_t> events, cases;
  std::map<std::pair<std::string, std::string>, std::uint64_t> pairs;
  std::uint64_t across = 0;
  std::vector<Ends> ends, each;
  for (const auto& link : listed.links) {
    for (const auto* event : {&link.source, &link.target}) {
      events.insert(event->index);
      cases.insert(event->trace_index);
    }
    across += link.source.trace_index != link.target.trace_index;
    ++pairs[{link.source.activity, link.target.activity}];
    ends.emplace_back(link.source.index, link.target.index);
  }
  std::ranges::sort(ends);
  counted->each([&](minera::LinkAnalysisLink&& link) {
    each.emplace_back(link.source.index, link.target.index);
    return true;
  });
  const auto& all = counted->summary();
  check(each == ends, label + ": " + std::to_string(each.size()) + " links named, " + std::to_string(ends.size()) + " listed");
  check(all.links == listed.links.size() && all.linked_events == events.size() && all.cases == cases.size() && all.across_cases == across,
        label + ": counts");
  std::uint64_t before = ~std::uint64_t{0};
  bool same = all.pairs.size() == pairs.size();
  for (const auto& pair : all.pairs) {
    const auto at = pairs.find({pair.source, pair.target});
    same = same && at != pairs.end() && at->second == pair.links && pair.links <= before;
    before = pair.links;
  }
  check(same, label + ": pairs of activities");
  std::size_t told = 0;
  counted->each([&](minera::LinkAnalysisLink&&) { return ++told < 3; });
  check(told == std::min<std::size_t>(3, ends.size()), label + ": stops when told to");
  return !ends.empty();
}

std::string network(const std::vector<minera::NetworkAnalysisEdge>& edges) {
  std::string text;
  for (const auto& edge : edges) {
    text += edge.source + ">" + edge.target;
    text += "/" + edge.activity + "=" + std::to_string(edge.count) + " ";
  }
  return text;
}

bool busiest(const minera::EventLog& log) {
  minera::NetworkAnalysisOptions options;
  options.source_node_attribute = options.target_node_attribute = below(2) ? "org:resource" : "mark";
  minera::NetworkAnalysisResult whole;
  try {
    whole = minera::discover_network_analysis(log, options);
  } catch (const std::exception&) {
    return false;
  }
  options.max_rows = 1 + below(5);
  const auto first = minera::discover_network_analysis(log, options);
  options.keep_busiest = true;
  const auto kept = minera::discover_network_analysis(log, options);
  std::vector<std::size_t> order(whole.edges.size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  std::ranges::stable_sort(order, [&](std::size_t a, std::size_t b) { return whole.edges[a].count > whole.edges[b].count; });
  const bool cut = order.size() > options.max_rows;
  if (cut) order.resize(options.max_rows);
  std::ranges::sort(order);
  std::vector<minera::NetworkAnalysisEdge> want, by_name(whole.edges);
  for (const auto i : order) want.push_back(whole.edges[i]);
  if (cut) by_name.resize(options.max_rows);
  check(network(kept.edges) == network(want), "the busiest links: " + network(kept.edges) + "instead of " + network(want));
  check(network(first.edges) == network(by_name), "the first links by name, where nothing is said");
  check(kept.diagnostics.output_truncated == cut && (!cut || kept.diagnostics.message.find("busiest of " + std::to_string(whole.edges.size())) != std::string::npos),
        "how many there are: " + kept.diagnostics.message);
  return cut;
}

}  // namespace

int main() {
  std::size_t packed = 0, linked = 0, cut = 0;
  for (std::size_t round = 0; round < 400; ++round) {
    const auto log = table(table_text(round % 4 == 0));
    packed += same_profiles(log);
    linked += same_links(log);
    linked += same_links(log);
    cut += busiest(log);
  }
  check(packed > 150 && linked > 100 && cut > 50, "the ways are gone: " + std::to_string(packed) + " packed, " + std::to_string(linked) +
                                                     " linked, " + std::to_string(cut) + " cut");
  minera::ProfileClusteringResult groups;
  groups.labels = {1, 0, 1};
  groups.clusters = {{1}, {0, 2}};
  groups.centroids = {{1.0}, {0.0}};
  groups.feature_names = {"f"};
  groups.diagnostics.trace_count = 3;
  groups.diagnostics.feature_count = 1;
  groups.diagnostics.cluster_count = 2;
  const auto text = minera::packed_profile_clustering_json(groups);
  check(text.find("\"group_letters\":\"BAB\",\"feature_names\":[\"f\"]") != std::string::npos && text.find("labels") == std::string::npos, text);
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PP: all checks passed (" << packed << " packed, " << linked << " linked, " << cut << " cut)\n";
  return 0;
}
