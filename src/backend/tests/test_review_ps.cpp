#undef NDEBUG
// Round PS: Conformance on logs where nearly every case takes its own path.
//
// - RepeatedResultsAtMost leaves a list of few entries as it is and cuts a
//   longer one to the entries that deviate most, saying which these are.
// - The anti- and the multi-alignment find on many paths what they find with
//   the distances worked out one by one, and can be stopped.

#include "minera/analysis_json_traces.hpp"
#include "minera/cancellation.hpp"
#include "minera/dfg_alignment.hpp"
#include "minera/json_export.hpp"
#include "minera/petri_anti_alignment.hpp"
#include "minera/petri_multi_alignment.hpp"
#include "../discounted_run_distances.hpp"

#include <algorithm>
#include <cmath>
#include <iostream>
#include <limits>
#include <set>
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

std::string alignments_json(const std::vector<int>& costs, bool once, std::size_t most) {
  const minera::RepeatedResultsByReference repeated(once);
  const minera::RepeatedResultsAtMost shown(most);
  minera::DfgAlignmentLogResult result;
  result.unique_variants = 1;
  for (const int cost : costs) {
    minera::DfgAlignmentResult one;
    if (cost < 0) one.computed = false;
    else one.cost = cost, one.alignment = {{"Step " + std::to_string(cost), "Order"}};
    result.alignments.push_back(std::move(one));
  }
  return minera::dfg_alignment_json(result, nullptr, nullptr);
}

std::string tail(const std::string& text) { return text.substr(text.find("\"of_case\"")); }

std::vector<std::string> steps_in(const std::string& text) {
  std::vector<std::string> found;
  for (auto at = text.find("Step "); at != std::string::npos; at = text.find("Step ", at + 1))
    found.push_back(text.substr(at + 5, text.find('"', at) - at - 5));
  return found;
}

void what_deviates_most() {
  const std::vector<int> costs = {3, 7, 0, 7, 5, 9, 0, 1};  // six different ones
  check(alignments_json(costs, true, 6) == alignments_json(costs, true, 0), "a list of as many entries is whole");
  check(alignments_json(costs, false, 2) == alignments_json(costs, false, 0), "a list written in full too");
  const auto cut = alignments_json(costs, true, 4);
  check(tail(cut) == "\"of_case\": [0, 1, 1, 2], \"entries\": 8, \"shown\": [5, 1, 3, 4]}}", "the greatest costs first: " + cut);
  check(steps_in(cut) == std::vector<std::string>{"9", "7", "5"}, "with what they hold: " + cut);
  const auto none = alignments_json({3, 7, -1, 0}, true, 2);
  check(tail(none) == "\"of_case\": [0, 1], \"entries\": 4, \"shown\": [2, 1]}}", "no alignment at all comes first: " + none);
  // Enough entries for several threads, each with few different ones.
  std::vector<int> many;
  for (int n = 0; n < 60'000; ++n) many.push_back(n / 100);
  check(alignments_json(many, true, 600) == alignments_json(many, true, 0), "600 different ones are whole");
  const auto last = tail(alignments_json(many, true, 599));
  check(last.find("\"entries\": 60000, \"shown\": [59900, 59901, ") != std::string::npos, "601 are not: " + last.substr(0, 80));
  const auto shown = last.substr(last.find("\"shown\""));
  check(std::count(shown.begin(), shown.end(), ',') == 598, "599 are shown");
}

struct Random {
  unsigned state;
  std::size_t below(std::size_t size) {
    state = state * 1103515245U + 12345U;
    return (state >> 16) % size;
  }
};

const std::vector<std::string> kLabels = {"a", "b", "c", "note", "tau", "skip d"};

// Every step between any two of a few places: any label, or none.
minera::PetriNet net_of(Random& random) {
  minera::PetriNet net;
  net.set_activities(kLabels);
  const std::size_t places = 3;
  for (std::size_t p = 0; p < places; ++p) (void)net.add_place();
  net.set_source(0);
  net.set_sink(places - 1);
  for (std::size_t p = 0; p + 1 < places; ++p)
    for (int n = 0; n < 3; ++n) {
      const auto label = random.below(kLabels.size() + 1);
      const auto to = n == 0 ? p + 1 : p + random.below(places - p);
      if (label == kLabels.size()) net.add_transition(std::nullopt, {p}, {to});
      else net.add_transition(label, {p}, {to});
    }
  return net;
}

std::vector<std::vector<std::string>> paths_of(Random& random, std::size_t count, std::size_t longest) {
  std::set<std::vector<std::string>> paths;
  while (paths.size() < count) {
    std::vector<std::string> path;
    for (auto left = 1 + random.below(longest); left != 0; --left) path.push_back(kLabels[random.below(kLabels.size())]);
    paths.insert(std::move(path));
  }
  return {paths.begin(), paths.end()};
}

// The distance as it is defined, one pair at a time.
double one_by_one(const minera::PetriNet& net, const std::vector<std::size_t>& run, const std::vector<std::string>& path, double exponent) {
  const auto weight = [&](std::size_t k) { return std::pow(exponent, -static_cast<double>(k)); };
  const auto label = [&](std::size_t i) {
    const auto& activity = net.transitions()[run[i]].activity;
    return activity ? net.activities()[*activity] : std::string();
  };
  const auto free = [&](std::size_t i) { const auto text = label(i); return text.empty() || text == "tau" || text.front() == 'n'; };
  const bool inside = run.size() >= path.size();
  std::vector<std::vector<double>> cell(run.size() + 1, std::vector<double>(path.size() + 1));
  for (std::size_t i = 0; i <= run.size(); ++i)
    for (std::size_t j = 0; j <= path.size(); ++j) {
      if (i == 0 && j == 0) continue;
      double best = std::numeric_limits<double>::infinity();
      if (i == 0) best = cell[0][j - 1] + weight(j - 1);
      else if (j == 0) best = cell[i - 1][0] + (free(i - 1) ? 0.0 : weight(i - 1));
      else {
        const bool costless = free(i - 1) || (inside && label(i - 1).find("skip") != std::string::npos);
        best = std::min(cell[i][j - 1] + weight(i + j - 1), cell[i - 1][j] + (costless ? 0.0 : weight(i + j - 1)));
        if (label(i - 1) == path[j - 1]) best = std::min(best, cell[i - 1][j - 1]);
      }
      cell[i][j] = best;
    }
  return cell.back().back();
}

void distances_of_many_paths() {
  Random random{5};
  for (int round = 0; round < 60; ++round) {
    const auto net = net_of(random);
    const auto paths = paths_of(random, round % 10 == 0 ? 3'000 : 1 + random.below(30), 7);
    const double exponent = round % 2 ? 2.0 : 1.5;
    minera::detail::DiscountedRunDistances distances(net, paths, exponent);
    for (int n = 0; n < 5; ++n) {
      std::vector<std::size_t> run;
      for (auto left = random.below(9); left != 0; --left) run.push_back(random.below(net.transitions().size()));
      double least = std::numeric_limits<double>::infinity(), most = 0.0;
      for (const auto& path : paths) {
        const double distance = one_by_one(net, run, path, exponent) + static_cast<double>(path.size());
        least = std::min(least, distance);
        most = std::max(most, distance);
      }
      const auto value = [](std::size_t length, double distance) { return distance + static_cast<double>(length); };
      const auto smaller = [](double a, double b) { return std::min(a, b); };
      const auto greater = [](double a, double b) { return std::max(a, b); };
      const double found = distances.over_paths(run, std::numeric_limits<double>::infinity(), value, smaller);
      const double far = distances.over_paths(run, 0.0, value, greater);
      check(std::abs(found - least) < 1e-9 && std::abs(far - most) < 1e-9,
            "round " + std::to_string(round) + ": " + std::to_string(found) + " for " + std::to_string(least));
    }
  }
}

void searches_can_be_stopped() {
  Random random{9};
  const auto net = net_of(random);
  minera::EventLog log;
  for (const auto& path : paths_of(random, 400, 7)) {
    minera::Trace trace;
    for (const auto& step : path) trace.events.push_back(minera::Event{"", step});
    log.traces.push_back(std::move(trace));
  }
  const auto stops = [&](auto options, const auto& align, const std::string& what) {
    int asked = 0;
    options.cancelled = [&] { return ++asked == 2; };
    try {
      (void)align(net, log, options);
      check(false, what + " goes on");
    } catch (const minera::OperationCancelled&) {
      check(asked == 2, what + " stops at once");
    }
    options.cancelled = []() -> bool { throw std::runtime_error("time is up"); };
    try {
      (void)align(net, log, options);
      check(false, what + " takes no notice");
    } catch (const std::runtime_error& error) {
      check(std::string(error.what()) == "time is up", what + " says why");
    }
  };
  stops(minera::PetriAntiAlignmentOptions{}, [](const auto&... all) { return minera::anti_align_petri(all...); }, "the anti-alignment");
  stops(minera::PetriMultiAlignmentOptions{}, [](const auto&... all) { return minera::multi_align_petri(all...); }, "the multi-alignment");
}

}  // namespace

int main() {
  what_deviates_most();
  distances_of_many_paths();
  searches_can_be_stopped();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PS: all checks passed\n";
  return 0;
}
