#undef NDEBUG
// Round MY: decision rules and tables of big logs, and the Inductive miner's
// copies of a log.
//
// - The rules mined over numbered columns are those a plain search over maps
//   of texts finds here, node by node.
// - "nan" and "inf" among numbers are values no threshold lies beside; the
//   column's numbers still split it, and such a cell goes the else way.
// - A table asked for with preview_rows is the encoded table by attribute:
//   same places, classes, targets and row numbers. Small tables stay encoded.
//   Its CSV holds every row, quoted.
// - max_cells refuses to encode a table larger than it, and says so.
// - The log prepared under a CSV's own column names has the activities the
//   standard names give, also where a cell is empty.

#include "minera/csv_event_log_importer.hpp"
#include "minera/data_petri_net.hpp"
#include "minera/decision_mining.hpp"
#include "minera/decision_table.hpp"
#include "minera/event_log.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/petri_net.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

using namespace minera;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  if (++failures <= 20) std::cerr << "FAIL: " << what << '\n';
}

// A portable generator (the standard distributions differ between libraries).
struct Random {
  std::uint64_t state;
  int operator()(int bound) {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<int>((state >> 33) % static_cast<std::uint64_t>(bound));
  }
};

// A, then B, C or D.
PetriNet choice_net() {
  PetriNet net;
  const auto source = net.add_place(), choice = net.add_place(), sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({"A", "B", "C", "D"});
  net.add_transition(0, {source}, {choice});
  for (std::size_t activity = 1; activity <= 3; ++activity) net.add_transition(activity, {choice}, {sink});
  return net;
}

struct Case {
  std::map<std::string, std::string> known;
  std::size_t branch = 0;
};

EventLog log_of(const std::vector<Case>& cases) {
  EventLog log;
  for (std::size_t i = 0; i < cases.size(); ++i) {
    Trace trace;
    trace.case_id = "c" + std::to_string(i);
    Event first, second;
    first.activity = "A";
    first.timestamp = "2024-01-01T00:00:00Z";
    second.activity = std::string(1, static_cast<char>('B' + cases[i].branch));
    second.timestamp = "2024-01-02T00:00:00Z";
    for (const auto& [key, value] : cases[i].known) {
      if (key == "resource") first.resource = value;
      else if (key.starts_with("case ")) trace.attributes.push_back({key, value});
      else first.attributes.push_back({key, value});
    }
    // Known only after the choice.
    second.attributes.push_back({"later", std::to_string(cases[i].branch)});
    trace.events = {first, second};
    log.traces.push_back(std::move(trace));
  }
  return log;
}

std::optional<double> number(const std::string& text) {
  if (text.empty()) return std::nullopt;
  char* end = nullptr;
  const double value = std::strtod(text.c_str(), &end);
  if (*end != '\0') return std::nullopt;
  return value;
}

double gini(const std::vector<std::uint64_t>& counts) {
  double total = 0, impurity = 1;
  for (const auto count : counts) total += static_cast<double>(count);
  if (total == 0) return 0;
  for (const auto count : counts) impurity -= static_cast<double>(count) / total * (static_cast<double>(count) / total);
  return impurity;
}

bool satisfies(const Case& row, const DecisionSplit& split) {
  const auto at = row.known.find(split.key);
  if (at == row.known.end()) return false;
  if (!split.numeric) return at->second == split.value;
  const auto value = number(at->second);
  return value && *value <= split.threshold;
}

// The best gain any split of these rows has, tried one by one: every midpoint
// between numbers where the column holds only such, every value otherwise and
// besides. The options of the test bound neither.
double best_gain(const std::vector<Case>& rows, std::size_t min_leaf) {
  std::vector<std::uint64_t> counts(3, 0);
  std::set<std::string> keys;
  for (const auto& row : rows) {
    ++counts[row.branch];
    for (const auto& [key, value] : row.known) keys.insert(key);
  }
  double best = 0;
  const auto attempt = [&](const DecisionSplit& split) {
    std::vector<std::uint64_t> then_counts(3, 0), else_counts(3, 0);
    std::size_t then_total = 0;
    for (const auto& row : rows) {
      const bool then_side = satisfies(row, split);
      ++(then_side ? then_counts : else_counts)[row.branch];
      then_total += then_side ? 1 : 0;
    }
    const std::size_t else_total = rows.size() - then_total;
    if (then_total < min_leaf || else_total < min_leaf) return;
    const double gain = gini(counts) - (static_cast<double>(then_total) * gini(then_counts) +
                                        static_cast<double>(else_total) * gini(else_counts)) /
                                           static_cast<double>(rows.size());
    best = std::max(best, gain);
  };
  for (const auto& key : keys) {
    std::set<std::string> values;
    for (const auto& row : rows)
      if (const auto at = row.known.find(key); at != row.known.end()) values.insert(at->second);
    std::set<double> numbers;
    bool numeric = true;
    for (const auto& value : values) {
      attempt({key, false, value, 0});
      const auto parsed = number(value);
      if (!parsed) numeric = false;
      else if (std::isfinite(*parsed)) numbers.insert(*parsed);
    }
    if (!numeric) continue;
    for (auto at = numbers.begin(); at != numbers.end() && std::next(at) != numbers.end(); ++at)
      attempt({key, true, "", (*at + *std::next(at)) / 2});
  }
  return best;
}

void check_tree(const DecisionPoint& point, std::size_t index, const std::vector<Case>& rows,
                const DecisionMiningOptions& options, std::size_t depth, const std::string& what) {
  const auto& node = point.nodes.at(index);
  std::vector<std::uint64_t> counts(3, 0);
  for (const auto& row : rows) ++counts[row.branch];
  check(node.branch_counts == counts, what + ": the counts of node " + std::to_string(index));
  const bool pure = *std::max_element(counts.begin(), counts.end()) == rows.size();
  const double best = pure || depth >= options.max_depth || rows.size() < options.min_split
      ? 0 : best_gain(rows, options.min_leaf);
  if (node.then_child < 0) {
    check(best < 1e-6, what + ": a leaf that could be split by " + std::to_string(best));
    return;
  }
  check(!node.split.numeric || std::isfinite(node.split.threshold), what + ": a finite threshold");
  std::vector<Case> then_rows, else_rows;
  for (const auto& row : rows) (satisfies(row, node.split) ? then_rows : else_rows).push_back(row);
  const auto side = [&](const std::vector<Case>& part) {
    std::vector<std::uint64_t> of(3, 0);
    for (const auto& row : part) ++of[row.branch];
    return static_cast<double>(part.size()) * gini(of);
  };
  const double gain = gini(counts) - (side(then_rows) + side(else_rows)) / static_cast<double>(rows.size());
  check(std::abs(gain - best) < 1e-9, what + ": the best split of node " + std::to_string(index));
  check_tree(point, static_cast<std::size_t>(node.then_child), then_rows, options, depth + 1, what);
  check_tree(point, static_cast<std::size_t>(node.else_child), else_rows, options, depth + 1, what);
}

std::vector<Case> random_cases(Random& random, int size, bool odd_numbers) {
  std::vector<Case> cases;
  static const char* const kNumbers[] = {"3", "3.0", "-1", "1e2", "7", "12.5", "0"};
  static const char* const kTexts[] = {"north", "south", "", "12 kg", "é", "a,\"b\"\nc"};
  for (int i = 0; i < size; ++i) {
    Case row;
    if (random(5)) row.known["amount"] = odd_numbers && random(4) == 0 ? (random(2) ? "nan" : "inf") : kNumbers[random(7)];
    if (random(6)) row.known["region"] = kTexts[random(6)];
    if (random(3)) row.known["mixed"] = random(2) ? kNumbers[random(7)] : kTexts[random(6)];
    if (random(4)) row.known["case size"] = std::to_string(random(40));
    if (random(4)) row.known["resource"] = "p" + std::to_string(random(5));
    const auto amount = row.known.contains("amount") ? number(row.known["amount"]).value_or(0) : 0;
    row.branch = random(4) == 0 ? static_cast<std::size_t>(random(3)) : amount > 5 ? 0 : row.known.contains("region") ? 1 : 2;
    cases.push_back(std::move(row));
  }
  return cases;
}

void rules_as_counted_here() {
  Random random{20261223};
  std::size_t splits = 0;
  for (int round = 0; round < 60; ++round) {
    const auto cases = random_cases(random, 20 + random(120), round % 3 == 0);
    DecisionMiningOptions options;
    options.max_depth = static_cast<std::size_t>(1 + round % 5);
    options.min_leaf = static_cast<std::size_t>(1 + round % 4);
    options.min_split = 4;
    options.max_categories = options.max_thresholds = 1000;
    const auto mined = mine_decisions(log_of(cases), choice_net(), options);
    const std::string what = "log " + std::to_string(round);
    check(mined.decision_points.size() == 1, what + ": one decision point");
    if (mined.decision_points.empty()) continue;
    const auto& point = mined.decision_points.front();
    check(point.observations == cases.size(), what + ": every case chooses once");
    check_tree(point, 0, cases, options, 0, what);
    std::uint64_t right = 0;
    for (const auto& node : point.nodes) {
      splits += node.then_child >= 0 ? 1 : 0;
      check(node.split.key != "later", what + ": nothing known after the choice");
      if (node.then_child < 0) right += *std::max_element(node.branch_counts.begin(), node.branch_counts.end());
    }
    check(std::abs(point.accuracy - static_cast<double>(right) / static_cast<double>(cases.size())) < 1e-12, what + ": accuracy");
  }
  check(splits > 100, "enough rules to compare: " + std::to_string(splits));
}

std::size_t cells_of(const DecisionTablesResult& result) {
  std::size_t cells = 0;
  for (const auto& table : result.tables) cells += table.rows.size() * table.feature_names.size();
  return cells;
}

void tables_by_attribute() {
  Random random{77};
  auto small = random_cases(random, 90, false);
  // A few hundred rows of texts all different: over two million cells encoded.
  std::vector<Case> large = random_cases(random, 1500, false);
  for (std::size_t i = 0; i < large.size(); ++i) large[i].known["order"] = "order " + std::to_string(i);
  const auto net = choice_net();

  DecisionTableOptions plain, preview;
  preview.preview_rows = 7;
  const auto small_log = log_of(small);
  check(serialize_decision_tables_json(mine_decision_tables(small_log, net, plain)) ==
            serialize_decision_tables_json(mine_decision_tables(small_log, net, preview)),
        "a small table stays encoded");

  const auto large_log = log_of(large);
  const auto encoded = mine_decision_tables(large_log, net, plain);
  check(cells_of(encoded) > kDecisionPreviewCells, "the large table is large");
  const auto shown = mine_decision_tables(large_log, net, preview);
  check(shown.tables.empty() && shown.attribute_tables.size() == encoded.tables.size() && encoded.tables.size() == 1,
        "the large table is given by attribute");
  if (shown.attribute_tables.empty() || encoded.tables.empty()) return;
  const auto& by_attribute = shown.attribute_tables.front();
  const auto& whole = encoded.tables.front();
  check(by_attribute.place == whole.place && by_attribute.classes == whole.classes, "same place and classes");
  check(by_attribute.row_count == whole.rows.size() && by_attribute.rows.size() == 7, "row counts");
  std::size_t columns = 0;
  for (const auto& attribute : by_attribute.attributes) columns += attribute.numeric ? 1 : attribute.value_count;
  check(columns == whole.feature_names.size(), "the encoded columns are the attributes' values");
  for (std::size_t r = 0; r < by_attribute.rows.size(); ++r) {
    const auto& row = by_attribute.rows[r];
    check(row.target == whole.rows[r].target, "target of row " + std::to_string(r));
    for (std::size_t a = 0; a < by_attribute.attributes.size(); ++a) {
      const auto known = large[r].known.find(by_attribute.attributes[a].key);
      check(row.values[a] == (known == large[r].known.end() ? std::nullopt : std::optional(known->second)),
            "value of " + by_attribute.attributes[a].key + " in row " + std::to_string(r));
    }
  }

  const auto csv = decision_table_csv(small_log, net, plain, whole.place);
  const auto rows = [&](const std::string& text) {
    // Records end at a line break outside quotes.
    std::size_t count = 0;
    bool quoted = false;
    for (const char c : text) {
      if (c == '"') quoted = !quoted;
      else if (c == '\n' && !quoted) ++count;
    }
    return count;
  };
  check(rows(csv) == small.size() + 1, "every row in the CSV: " + std::to_string(rows(csv)));
  check(csv.starts_with("row_position,target,class,"), "CSV header");
  check(csv.find("\"a,\"\"b\"\"\nc\"") != std::string::npos, "quoted cell");
  bool refused = false;
  try {
    (void)decision_table_csv(small_log, net, plain, 99);
  } catch (const std::invalid_argument&) {
    refused = true;
  }
  check(refused, "no table at a place without a choice");

  auto bounded = plain;
  bounded.max_cells = 1000;
  std::string message;
  try {
    (void)mine_decision_tables(large_log, net, bounded);
  } catch (const std::exception& error) {
    message = error.what();
  }
  check(message.find("cells") != std::string::npos, "too many cells are refused in words: " + message);
  bounded.preview_rows = 7;
  check(mine_decision_tables(large_log, net, bounded).attribute_tables.size() == 1, "a preview encodes nothing");

  // The guarded model hands its tables the same options.
  DataPetriNetOptions guarded;
  guarded.decision_table_preview_rows = 7;
  const auto model = mine_data_petri_net(large_log, net, guarded);
  check(model.decision_tables.attribute_tables.size() == 1, "the guarded model's tables");
}

void prepared_under_own_names() {
  const auto text = [](const std::string& header) {
    return header + "\no1,Pay,2024-01-02 10:00:00,x\no1,Order,2024-01-01 10:00:00,y\no2,Order,2024-01-01 11:00:00,x\n"
                    "o2,Pay,2024-01-03 10:00:00,x\no2,Ship,2024-01-04 10:00:00,z\n";
  };
  const auto prepared = [&](const std::string& csv, const std::string& id, const std::string& step, const std::string& when) {
    CsvImportOptions import;
    import.case_id_column = id;
    import.activity_column = step;
    import.timestamp_column = when;
    std::istringstream in(csv);
    const auto data = import_csv_event_data(in, import);
    InductiveMinerOptions options;
    options.case_id_key = id;
    options.activity_key = step;
    options.timestamp_key = when;
    const auto log = prepare_inductive_event_log(EventDataView(data.log), options);
    std::string out;
    for (const auto& trace : log.traces) {
      out += trace.case_id + ":";
      for (const auto& event : trace.events) out += event.activity + "@" + event.timestamp + (event.has_activity() ? "," : "?,");
      out += ";";
    }
    return out;
  };
  const auto own = prepared(text("Order no,Step,When,Who"), "Order no", "Step", "When");
  const auto standard = prepared(text("case:concept:name,concept:name,time:timestamp,org:resource"), "case:concept:name",
                                 "concept:name", "time:timestamp");
  check(own == standard && own.find("Order@") < own.find("Pay@"), "own column names: " + own + " against " + standard);

  // A column of numbers is refused as before, whatever the fast way says.
  std::string message;
  try {
    (void)prepared("Order no,Step,When\no1,1,2024-01-01 10:00:00\no1,2,2024-01-02 10:00:00\n", "Order no", "Step", "When");
  } catch (const std::invalid_argument& error) {
    message = error.what();
  }
  check(message.find("TypeError") != std::string::npos, "numbers as activities: " + message);
}

}  // namespace

int main() {
  rules_as_counted_here();
  tables_by_attribute();
  prepared_under_own_names();
  if (failures) {
    std::cerr << failures << " checks failed\n";
    return 1;
  }
  std::cout << "round MY: ok\n";
  return 0;
}
