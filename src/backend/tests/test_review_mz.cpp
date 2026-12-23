#undef NDEBUG
// Round MZ: logs whose cases do many steps in any order, groups of 150,000
// cases, and links between the events of a big log.
//
// - A model with forty steps in any order after one another is mined and
//   checked against its log (the bundles took time doubling with each step).
// - Which steps a marking may still lead to is answered from what holds for
//   sure, also where the silent steps can go on for ever; where they cannot,
//   the answers are those of the search to its end (pinned on random nets).
// - A packed feature table gives back its rows, features of more than two
//   values and negative zeros among them, and groups as those rows do.
// - Links are the ones found before for every choice of columns and switches
//   (pinned on a random table).

#include "../petri_replay_internal.hpp"
#include "minera/clustering.hpp"
#include "minera/conformance.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/link_analysis.hpp"
#include "minera/petri_net.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <limits>
#include <optional>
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

std::uint64_t digest(const std::string& text) {
  std::uint64_t hash = 1469598103934665603ULL;
  for (const unsigned char byte : text) hash = (hash ^ byte) * 1099511628211ULL;
  return hash;
}

EventLog log_of(const std::vector<std::vector<std::string>>& cases) {
  EventLog log;
  for (std::size_t c = 0; c < cases.size(); ++c) {
    Trace trace;
    trace.case_id = std::to_string(c);
    for (const auto& activity : cases[c]) {
      Event event;
      event.case_id = trace.case_id;
      event.activity = activity;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void forty_steps_in_any_order() {
  Random random{40};
  constexpr int kSteps = 40;
  std::vector<std::vector<std::string>> cases;
  for (int c = 0; c < 400; ++c) {
    std::vector<std::string> steps{"Start"};
    for (int s = 0; s < kSteps; ++s) steps.push_back("Test " + std::to_string(s));
    for (int s = kSteps; s > 1; --s) std::swap(steps[static_cast<std::size_t>(s)], steps[static_cast<std::size_t>(1 + random(s))]);
    steps.push_back("End");
    cases.push_back(std::move(steps));
  }
  const auto log = log_of(cases);
  const auto net = to_petri_net(discover_heuristics_net(log));
  const auto result = check_conformance(log, net);
  check(result.precision_computed, "forty steps in any order: precision is worked out");
  check(result.precision > 0.0 && result.precision <= 1.0, "forty steps: a precision of " + std::to_string(result.precision));
}

// Places and steps at random; a silent step only leads to later places when
// `ends` (its search then comes to an end).
PetriNet random_net(Random& random, bool ends) {
  PetriNet net;
  const int places = 4 + random(9), activities = 2 + random(4);
  for (int p = 0; p < places; ++p) net.add_place();
  net.set_source(0);
  net.set_sink(static_cast<std::size_t>(places - 1));
  std::vector<std::string> names;
  for (int a = 0; a < activities; ++a) names.push_back(std::string(1, static_cast<char>('A' + a)));
  net.set_activities(names);
  const int steps = 5 + random(14);
  for (int t = 0; t < steps; ++t) {
    const bool silent = random(5) < 3;
    std::vector<std::size_t> in, out;
    const auto add = [&](std::vector<std::size_t>& to, int place) {
      const auto at = static_cast<std::size_t>(place);
      if (std::find(to.begin(), to.end(), at) == to.end()) to.push_back(at);
    };
    const int inputs = 1 + random(4) / 3, outputs = 1 + random(3);
    for (int k = 0; k < inputs; ++k) add(in, random(places - 1));
    const int after = static_cast<int>(*std::max_element(in.begin(), in.end())) + 1;
    for (int k = 0; k < outputs; ++k) add(out, silent && ends ? after + random(places - after) : random(places));
    if (silent) net.add_transition(std::nullopt, in, out);
    else net.add_transition(static_cast<std::size_t>(random(activities)), in, out);
  }
  return net;
}

void steps_still_possible() {
  Random random{2024};
  std::string all;
  for (int n = 0; n < 3000; ++n) {
    const auto net = random_net(random, true);
    TokenReplayOptions options;
    if (random(4) == 0) {
      std::vector<std::int64_t> hashes;
      for (std::size_t t = 0; t < net.transitions().size(); ++t) hashes.push_back(random(1000) - 300);
      options.transition_identity_hashes = hashes;
    }
    std::vector<std::vector<std::string>> cases(static_cast<std::size_t>(1 + random(4)));
    for (auto& steps : cases)
      for (int k = random(6); k > 0; --k) steps.push_back(net.activities()[static_cast<std::size_t>(random(static_cast<int>(net.activities().size())))]);
    const auto log = log_of(cases);
    for (const auto activity : detail::initial_enabled_token_activities(net, options)) all += std::to_string(activity) + ' ';
    const auto result = check_conformance(log, net, options);
    all += result.precision_computed ? std::to_string(std::llround(result.precision * 1e9)) : "none";
    for (const auto& row : replay_token_traces(log, net, options)) {
      all += '/';
      for (const auto transition : row.enabled_transitions) all += std::to_string(transition) + ' ';
    }
    all += '\n';
  }
  check(digest(all) == 5558542871472473123ULL, "steps still possible in random nets: " + std::to_string(digest(all)));

  // A silent step that puts a token more into a place each time: the search
  // for what may follow never ended, and gave up. A is all that can.
  PetriNet endless;
  for (int p = 0; p < 3; ++p) endless.add_place();
  endless.set_source(0);
  endless.set_sink(2);
  endless.set_activities({"A", "B"});
  endless.add_transition(std::nullopt, {0}, {0, 1});
  endless.add_transition(std::size_t{0}, {1}, {1});
  endless.add_transition(std::size_t{1}, {2}, {2});
  check(detail::initial_enabled_token_activities(endless, {}) == std::vector<std::size_t>{0}, "an endless silent step: A may follow");
  const auto result = check_conformance(log_of({{"A", "A"}}), endless);
  check(result.precision_computed && std::abs(result.precision - 1.0) < 1e-12, "and the precision is known");
}

void packed_rows() {
  Random random{7};
  for (int round = 0; round < 60; ++round) {
    const std::size_t n = static_cast<std::size_t>(round % 20 == 0 ? 9000 : 3 + random(60));
    const std::size_t d = static_cast<std::size_t>(round % 20 == 0 ? 130 : 1 + random(12));
    std::vector<int> kinds;
    for (std::size_t j = 0; j < d; ++j) kinds.push_back(random(5));
    std::vector<std::vector<double>> rows(n, std::vector<double>(d));
    for (auto& row : rows)
      for (std::size_t j = 0; j < d; ++j)
        row[j] = kinds[j] == 0 ? random(2) : kinds[j] == 1 ? 3.5 : kinds[j] == 2 ? random(900) / 7.0 : kinds[j] == 3 ? random(3) * 0.5 : random(2) ? -0.0 : 1.0;
    const auto packed = pack_feature_rows(rows);
    bool same = packed.rows == n && packed.features == d;
    for (std::size_t i = 0; same && i < n; ++i) same = packed.row(i) == rows[i];
    check(same, "packed rows of round " + std::to_string(round));

    // A row goes to the centre nearest to it, the centres being the means.
    ReferenceProfileClusteringOptions options;
    options.cluster_count = 1 + static_cast<std::size_t>(random(3));
    options.tolerance = 0.0;
    const auto found = reference_kmeans_labels(rows, options);
    if (!found.converged || found.tie_dependent) continue;
    std::vector<std::vector<double>> centres(options.cluster_count, std::vector<double>(d, 0.0));
    std::vector<double> members(options.cluster_count, 0.0);
    for (std::size_t i = 0; i < n; ++i) {
      members[found.labels[i]] += 1.0;
      for (std::size_t j = 0; j < d; ++j) centres[found.labels[i]][j] += rows[i][j];
    }
    for (std::size_t c = 0; c < centres.size(); ++c)
      for (auto& value : centres[c]) value /= std::max(1.0, members[c]);
    for (std::size_t i = 0; i < n; ++i) {
      const auto distance = [&](std::size_t c) {
        double sum = 0.0;
        for (std::size_t j = 0; j < d; ++j) sum += (rows[i][j] - centres[c][j]) * (rows[i][j] - centres[c][j]);
        return sum;
      };
      for (std::size_t c = 0; c < centres.size(); ++c)
        if (members[c] > 0.0 && distance(c) < distance(found.labels[i]) - 1e-6) check(false, "a nearer centre in round " + std::to_string(round));
    }
  }
}

void links_as_before() {
  Random random{99};
  std::string csv = "case,act,time,num,flag,ref,day\n";
  const auto gap = [&](std::string cell) { return random(8) == 0 ? std::string() : cell; };
  const auto two = [](int value) { return std::string(value < 10 ? "0" : "") + std::to_string(value); };
  for (int row = 0; row < 90; ++row) {
    // One random number a statement: compilers differ in which of two they ask for first.
    csv += "c" + std::to_string(random(20)) + ',';
    csv += static_cast<char>('A' + random(4));
    csv += ",2024-01-" + two(1 + random(28));
    csv += " 1" + std::to_string(random(10)) + ":00:00,";
    csv += gap(std::to_string(random(12))) + ',';
    csv += gap(random(2) ? "True" : "False") + ',';
    csv += gap("c" + std::to_string(random(20))) + ',';
    csv += gap("2024-01-0" + std::to_string(1 + random(9))) + '\n';
  }
  CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "act";
  options.timestamp_column = "time";
  std::istringstream input(csv);
  const auto log = import_csv_event_log(input, options);
  EventLog plain = log;
  plain.dataframe_columns.reset();
  std::string all;
  int answered = 0;
  const std::vector<std::string> columns{"case_id", "activity", "timestamp", "num", "flag", "ref", "day"};
  for (const EventLog* from : {&log, static_cast<const EventLog*>(&plain)})
    for (const auto& out : columns)
      for (const auto& in : columns)
        for (int switches = 0; switches < 8; ++switches) {
          LinkAnalysisOptions asked;
          asked.out_column = out;
          asked.in_column = in;
          asked.look_forward = switches & 1;
          asked.keep_first_occurrence = switches & 2;
          asked.propagate = switches & 4;
          asked.max_links = 2500;
          asked.sorting_column = switches == 3 ? "num" : "timestamp";
          try {
            all += link_analysis_json(discover_link_analysis(*from, asked));
            ++answered;
          } catch (const std::invalid_argument& error) {
            all += error.what();
          }
          all += '\n';
        }
  check(answered == 552, "links: " + std::to_string(answered) + " answers");
  check(digest(all) == 14129303990054784552ULL, "links: " + std::to_string(digest(all)));
}

}  // namespace

int main() {
  forty_steps_in_any_order();
  steps_still_possible();
  packed_rows();
  links_as_before();
  if (failures) {
    std::cerr << failures << " checks failed\n";
    return 1;
  }
  std::cout << "round MZ: ok\n";
  return 0;
}
