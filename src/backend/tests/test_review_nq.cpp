// Round NQ: the Resources view's handover network counts numbered resources
// of a big log's events instead of building a frame view of all of them.
//
// Every log here is asked twice: for the network as the view asks for it,
// which is counted from the numbers where the resource is a column of text,
// and for the pandas variant, which always reads the frame view and gives
// the same network for cases named by their own column. Resources with gaps,
// with numbers, dates and doubled names, of tables and of XES logs, in few
// cases and in enough for several threads.

#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/log_to_features.hpp"
#include "minera/organizational_mining.hpp"
#include "minera/organizational_sna_everyday.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <iostream>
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

// Everything a network says but its variant; or the error.
std::string told(const minera::EventLog& log, minera::OrganizationalSnaOptions options,
                 minera::OrganizationalSnaVariant variant, bool skip) {
  options.variant = variant;
  std::ostringstream text;
  text.precision(17);
  try {
    const auto result = skip ? minera::discover_organizational_sna_skipping_missing_resources(log, options)
                             : minera::discover_organizational_sna(log, options);
    for (const auto& name : result.resources) text << name << '|';
    for (const auto& edge : result.edges) text << edge.source << '>' << edge.target << '=' << edge.weight << '|';
    const auto& are = result.diagnostics;
    text << result.directed << are.computed << are.output_truncated << ' ' << are.trace_count << ' '
         << are.event_count << ' ' << are.resource_count << ' ' << are.edge_count << ' ' << are.message;
  } catch (const std::exception& error) {
    text << "error: " << error.what();
  }
  return text.str();
}

void same_network(const minera::EventLog& log, const std::string& key, const std::string& label) {
  minera::OrganizationalSnaOptions options;
  options.resource_attribute = key;
  for (const bool skip : {true, false})
    for (const std::size_t most : {std::size_t{256}, std::size_t{3}})
      for (const std::size_t edges : {std::size_t{10000}, std::size_t{4}})
        for (const bool normalize : {false, true}) {
          options.max_resources = most;
          options.max_edges = edges;
          options.metric_normalization = normalize;
          const auto fast = told(log, options, minera::OrganizationalSnaVariant::kHandover, skip);
          const auto view = told(log, options, minera::OrganizationalSnaVariant::kHandoverPandas, skip);
          // The variants name a missing column and what does not sort each in their own words.
          const bool refused = fast.starts_with("error: ") && view.starts_with("error: ");
          check(refused || fast == view, label + (skip ? ", gaps left out" : "") + ", at most " + std::to_string(most) + ": " +
                                  fast.substr(0, 300) + "\n  instead of " + view.substr(0, 300));
        }
}

// Every name and number of a log's case profiles, its frame read `block`
// events at a time (0: at once); or the error.
std::string profiles(const minera::EventLog& log, std::size_t block, bool standard_keys, std::uint64_t budget = 0) {
  minera::LogToFeaturesOptions options;
  options.variant = minera::LogToFeaturesVariant::TRACE_BASED;
  options.enable_activity_def_representation = true;
  options.enable_succ_def_representation = true;
  options.numbers_only = true;
  options.standard_keys = standard_keys;
  options.frame_block_events = block;
  options.memory_budget = budget;
  std::ostringstream text;
  text.precision(17);
  try {
    const auto result = minera::log_to_features(log, options);
    for (const auto& name : result.feature_names) text << name << '|';
    for (const auto& row : result.trace_numbers) {
      text << '\n';
      for (const double value : row) text << value << ' ';
    }
  } catch (const std::exception& error) {
    text << "error: " << error.what();
  }
  return text.str();
}

void same_profiles(const minera::EventLog& log, const std::string& label) {
  for (const bool standard_keys : {true, false}) {
    const auto whole = profiles(log, 0, standard_keys);
    for (const std::size_t block : {std::size_t{1}, std::size_t{7}, std::size_t{40}}) {
      const auto blocks = profiles(log, block, standard_keys);
      check(blocks == whole, label + ", " + std::to_string(block) + " events at a time: " + blocks.substr(0, 1500) +
                                 "\n  instead of " + whole.substr(0, 1500));
    }
  }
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

std::string two(std::size_t number) { return (number < 10 ? "0" : "") + std::to_string(number); }

const std::vector<std::vector<std::string>> kNames = {
    {"Ann", "Bob", "Cy", "Dee", "Eve"},
    {"Ann", "", "Bob", "NA", "Cy", " Dee"},
    {"7", "007", "12", "3"},
    {"7", "", "2.5", "1"},
    {"Ann", "7", "7.0", "True", "nan"},
    {"2024-01-01", "2024-02-01", ""},
    {"True", "False"},
    {"Ann"},
    {""},
};

}  // namespace

int main() {
  std::mt19937 random(26);
  const auto below = [&](std::size_t bound) { return static_cast<std::size_t>(random() % bound); };
  for (std::size_t round = 0; round < 180; ++round) {
    const auto& names = kNames[round % kNames.size()];
    const std::size_t cases = 1 + below(12);
    std::string csv = "case,step,time,who,other\n";
    std::string xes = "<log>";
    for (std::size_t c = 0; c < cases; ++c) {
      const std::string id = "c" + two(c);
      xes += "<trace><string key=\"concept:name\" value=\"" + id + "\"/>";
      const std::size_t steps = 1 + below(6);
      for (std::size_t e = 0; e < steps; ++e) {
        const std::string time = "2024-03-" + two(c + 1) + "T10:" + two(e) + ":00";
        const auto& name = names[below(names.size())];
        const auto step = std::to_string(below(3));
        csv += id + ",s" + step + "," + time + "," + name + "," + names[below(names.size())] + "\n";
        xes += "<event><string key=\"concept:name\" value=\"s" + step +
               "\"/><date key=\"time:timestamp\" value=\"" + time + "\"/>";
        const auto kind = round % 4 == 3 ? below(3) : 0;
        if (!name.empty())
          xes += kind == 1   ? "<int key=\"org:resource\" value=\"" + std::to_string(below(4)) + "\"/>"
                 : kind == 2 ? "<string key=\"org:group\" value=\"" + name + "\"/>"
                             : "<string key=\"org:resource\" value=\"" + name + "\"/>";
        xes += "</event>";
      }
      xes += "</trace>";
    }
    xes += "</log>";
    const auto label = "round " + std::to_string(round);
    const auto from_table = table(csv);
    for (const char* key : {"who", "other", "org:resource", "step", "case", "nothing"})
      same_network(from_table, key, label + " table by " + key);
    std::istringstream input(xes);
    const auto from_xes = minera::import_xes_dataframe_log(input);
    for (const char* key : {"org:resource", "org:group", "concept:name"})
      same_network(from_xes, key, label + " XES by " + key);
  }

  // Enough cases for several threads, each meeting the names in another order.
  std::string csv = "case,step,time,who\n";
  for (std::size_t c = 0; c < 45000; ++c)
    for (std::size_t e = 0; e < 3; ++e)
      csv += "c" + std::to_string(100000 + c) + ",s,2024-03-01 10:00:0" + std::to_string(e) + "," +
             (below(20) ? "Clerk " + std::to_string(below(2 + c / 300)) : "") + "\n";
  same_network(table(csv), "who", "45,000 cases");

  // Columns of every mix of cells: numbers with gaps, texts with gaps, texts
  // beside numbers, bools, dates; the same in every row of a case or not; and
  // case: columns.
  const std::vector<std::vector<std::string>> cells = {
      {"1", "2", "3.5"}, {"1", "", "2"},        {"a", "b", "c"},      {"a", "", "b"},       {"a", "7", "8.0"},
      {"True", "False"}, {"True", "", "False"}, {"True", "1", "0.5"}, {"2024-01-01", ""},   {"2024-01-01", "x", "3"},
      {"x"},             {""},                  {"5"},                {"-1", "1e3", "nan"}, {"a@b", "c#d", "UNDEFINED"},
  };
  for (std::size_t round = 0; round < 240; ++round) {
    const std::size_t columns = 1 + below(5), cases_here = 2 + below(24);
    std::vector<std::size_t> of, spread;
    std::string text = "case,step,time,who";
    for (std::size_t column = 0; column < columns; ++column) {
      of.push_back(below(cells.size()));
      spread.push_back(below(3));
      text += (below(4) ? ",col" : ",case:col") + std::to_string(column);
    }
    text += '\n';
    std::string xes = "<log>";
    for (std::size_t c = 0; c < cases_here; ++c) {
      std::vector<std::size_t> own;
      for (const auto column : of) own.push_back(below(cells[column].size()));
      // Many values only a few cases have, and more than twelve of them.
      const bool rare = below(9) == 0;
      xes += "<trace><string key=\"concept:name\" value=\"c" + two(c) + "\"/><int key=\"size\" value=\"" +
             std::to_string(below(4)) + "\"/>";
      const std::size_t steps = 1 + below(5);
      for (std::size_t e = 0; e < steps; ++e) {
        const std::string time = "2024-03-" + two(c + 1) + "T10:" + two(e) + ":00";
        const auto step = "s" + std::to_string(below(rare ? 9 : 3));
        text += "c" + two(c) + "," + step + "," + time + "," + (below(5) ? "Ann" + std::to_string(below(2)) : "");
        xes += "<event><string key=\"concept:name\" value=\"" + step + "\"/><date key=\"time:timestamp\" value=\"" +
               time + "\"/>";
        for (std::size_t column = 0; column < columns; ++column) {
          const auto& kinds = cells[of[column]];
          const auto& cell = kinds[spread[column] == 0 ? own[column] : below(kinds.size())];
          text += "," + (rare && spread[column] == 2 ? cell + std::to_string(c) : cell);
          if (cell.empty()) continue;
          const auto key = "col" + std::to_string(column);
          const bool number = cell.find_first_not_of("0123456789") == std::string::npos;
          const bool date = cell.size() == 10;
          xes += number && below(3) ? "<int key=\"" + key + "\" value=\"" + cell + "\"/>"
                 : date             ? "<date key=\"" + key + "\" value=\"" + cell + "T00:00:00\"/>"
                 : cell == "True"   ? "<boolean key=\"" + key + "\" value=\"true\"/>"
                                    : "<string key=\"" + key + "\" value=\"" + cell + "\"/>";
        }
        text += '\n';
        xes += "</event>";
      }
      xes += "</trace>";
    }
    xes += "</log>";
    const auto label = "profiles " + std::to_string(round);
    same_profiles(table(text), label + " table\n" + text);
    std::istringstream input(xes);
    same_profiles(minera::import_xes_dataframe_log(input), label + " XES\n" + xes);
  }

  // Read in blocks they fit where the whole log's frame would not; what
  // still does not is refused.
  const auto large = table(csv);
  check(!profiles(large, 5000, true, 40'000'000).starts_with("error: "), "blocks fit in 40 MB");
  check(profiles(large, 0, true, 40'000'000) == "error: log_to_features: memory bound exceeded", "the whole does not");
  check(profiles(large, 5000, true, 1'000'000) == "error: log_to_features: memory bound exceeded", "nor do blocks in 1 MB");

  if (failures == 0) std::cout << "review NQ checks passed\n";
  return failures == 0 ? 0 : 1;
}
