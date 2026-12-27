#undef NDEBUG
// Round ON: of a log with thousands of features (1,500 different steps have
// 40,000 ways from one to the next) the ones most cases have are kept, so that
// its cases can be grouped at all.
//
// The kept features are compared with those picked here from the whole table,
// for logs read a block of cases at a time and at once.

#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/log_to_features.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <algorithm>
#include <cstdint>
#include <iostream>
#include <limits>
#include <random>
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

minera::LogToFeaturesOptions profile(std::size_t block, std::size_t common, std::size_t most) {
  minera::LogToFeaturesOptions options;
  options.variant = minera::LogToFeaturesVariant::TRACE_BASED;
  options.enable_activity_def_representation = true;
  options.enable_succ_def_representation = true;
  options.numbers_only = true;
  options.standard_keys = true;
  options.frame_block_events = block;
  options.common_features = common;
  options.most_features = most;
  return options;
}

std::string told(const minera::LogToFeaturesResult& result) {
  std::ostringstream text;
  text.precision(17);
  text << result.rarer_left_out << '|';
  for (const auto& name : result.feature_names) text << name << '|';
  for (const auto& row : result.trace_numbers) {
    text << '\n';
    for (const double value : row) text << value << ' ';
  }
  return text.str();
}

// The whole table with only the `common` "@" features most cases have.
minera::LogToFeaturesResult picked(minera::LogToFeaturesResult all, std::size_t common) {
  std::vector<std::pair<std::size_t, std::size_t>> cases;  // how many have it, which
  for (std::size_t i = 0; i < all.feature_names.size(); ++i) {
    if (all.feature_names[i].find('@') == std::string::npos) continue;
    std::size_t have = 0;
    for (const auto& row : all.trace_numbers) have += row[i] != 0.0;
    cases.emplace_back(have, i);
  }
  std::sort(cases.begin(), cases.end(), [](const auto& a, const auto& b) {
    return a.first != b.first ? a.first > b.first : a.second < b.second;
  });
  std::vector<std::size_t> gone;
  for (std::size_t i = common; i < cases.size(); ++i) gone.push_back(cases[i].second);
  std::sort(gone.rbegin(), gone.rend());
  for (const auto at : gone) {
    const auto place = static_cast<std::ptrdiff_t>(at);
    all.feature_names.erase(all.feature_names.begin() + place);
    for (auto& row : all.trace_numbers) row.erase(row.begin() + place);
  }
  all.rarer_left_out = gone.size();
  return all;
}

minera::EventLog table(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "step";
  options.timestamp_column = "time";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options).log;
}

}  // namespace

int main() {
  std::mt19937 random(27);
  const auto below = [&](std::size_t bound) { return static_cast<std::size_t>(random() % bound); };
  for (std::size_t round = 0; round < 60; ++round) {
    std::string csv = "case,step,time,amount,kind\n", xes = "<log>";
    const std::size_t cases = 2 + below(20);
    for (std::size_t c = 0; c < cases; ++c) {
      const auto id = "c" + std::to_string(100 + c);
      const auto amount = std::to_string(below(90)), kind = "k" + std::to_string(below(4));
      const std::size_t steps = 1 + below(8);
      xes += "<trace><string key=\"concept:name\" value=\"" + id + "\"/>";
      for (std::size_t e = 0; e < steps; ++e) {
        const auto step = "s" + std::to_string(below(1 + below(12)));
        const auto time = "2024-03-01T10:0" + std::to_string(e) + ":00";
        csv += id + "," + step + "," + time + "," + amount + "," + kind + "\n";
        xes += "<event><string key=\"concept:name\" value=\"" + step + "\"/><date key=\"time:timestamp\" value=\"" +
               time + "\"/></event>";
      }
      xes += "</trace>";
    }
    std::istringstream input(xes + "</log>");
    const auto from_table = table(csv);
    const auto from_xes = minera::import_xes_dataframe_log(input);
    for (const auto* log : {&from_table, &from_xes}) {
      const auto label = "round " + std::to_string(round) + (log == &from_table ? " table" : " XES");
      const auto all = minera::log_to_features(*log, profile(0, 0, 0));
      check(all.rarer_left_out == 0, label + ": nothing is left out unless asked");
      for (const std::size_t common : {std::size_t{1}, std::size_t{5}, std::size_t{1000}}) {
        const auto wanted = told(picked(all, common));
        for (const std::size_t block : {std::size_t{0}, std::size_t{1}, std::size_t{9}}) {
          const auto found = told(minera::log_to_features(*log, profile(block, common, 1)));
          check(found == wanted, label + ", " + std::to_string(common) + " kept, blocks of " + std::to_string(block) +
                                     ": " + found.substr(0, 600) + "\n  instead of " + wanted.substr(0, 600));
          // As many as a table may have: all of them stay.
          const auto kept = told(minera::log_to_features(*log, profile(block, common, all.feature_names.size())));
          check(kept == told(all), label + ", blocks of " + std::to_string(block) + ": a small table stays whole");
        }
      }
    }
  }

  // Too large for the memory with all of its features, small enough with the common ones.
  std::string csv = "case,step,time\n";
  for (std::size_t c = 0; c < 300; ++c)
    csv += std::to_string(1000 + c) + ",Open,2024-03-01T10:00:00\n" + std::to_string(1000 + c) + ",Only " +
           std::to_string(c) + ",2024-03-01T10:01:00\n" + std::to_string(1000 + c) + ",Close,2024-03-01T10:02:00\n";
  const auto log = table(csv);
  auto options = profile(50, 0, 2'000);
  options.memory_budget = 300 * 100 * sizeof(double);
  bool refused = false;
  try {
    (void)minera::log_to_features(log, options);
  } catch (const std::invalid_argument&) {
    refused = true;
  }
  check(refused, "all features of the log take more than the budget");
  options.common_features = 50;
  const auto common = minera::log_to_features(log, options);
  const auto& names = common.feature_names;
  check(common.rarer_left_out > 800 && names.size() <= 60, "the common ones fit: " + std::to_string(names.size()));
  const auto has = [&](const std::string& end) {
    return std::any_of(names.begin(), names.end(), [&](const std::string& name) { return name.ends_with(end); });
  };
  check(has("@Open") && has("@Close"), "the steps every case has are among them");

  if (failures == 0) std::cout << "review on: ok\n";
  return failures == 0 ? 0 : 1;
}
