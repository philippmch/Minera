#undef NDEBUG
// Round PT: token replay side by side, and links over columns with zeros.
//
// - Many cases replayed on several threads have the rows each has by itself,
//   steps the model does not know included, and can be cancelled.
// - "Evaluate model" counts what its fitness replay fired: the generalization
//   is the one worked out by itself.
// - Alignments that are asked for the entries to look at alone hold the most
//   costly ones, and all of them otherwise.
// - A column of amounts with zeros links as one without; where a zero is
//   written "-0.0", its text stays.

#include "minera/analysis_json_traces.hpp"
#include "minera/cancellation.hpp"
#include "minera/conformance.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/evaluation.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/json_export.hpp"
#include "minera/link_analysis.hpp"
#include "minera/petri_net.hpp"

#include <algorithm>
#include <cstdint>
#include <iostream>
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

// The same numbers with every compiler.
class Numbers {
 public:
  explicit Numbers(std::uint64_t seed) : state_(seed) {}
  std::size_t below(std::size_t most) {
    state_ = state_ * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<std::size_t>((state_ >> 33) % most);
  }

 private:
  std::uint64_t state_;
};

minera::EventLog opened(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case:concept:name";
  options.activity_column = "concept:name";
  options.timestamp_column = "time:timestamp";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options).log;
}

minera::EventLog wandering(std::size_t cases, std::uint64_t seed, const std::string& steps) {
  Numbers number(seed);
  std::string text = "case:concept:name,concept:name,time:timestamp\n";
  for (std::size_t c = 0; c < cases; ++c) {
    const auto length = 1 + number.below(9);
    for (std::size_t e = 0; e < length; ++e) {
      const auto step = steps[number.below(3) == 0 ? number.below(steps.size()) : (c + e) % steps.size()];
      text += "k" + std::to_string(c) + "," + step + ",2024-03-0" + std::to_string(e + 1) + "T08:00:00\n";
    }
  }
  return opened(text);
}

std::string row_text(const minera::TokenReplayTraceDiagnostics& row) {
  std::ostringstream out;
  out << row.case_id << ' ' << row.trace_is_fit << ' ' << row.trace_fitness << ' ' << row.produced << ' ' << row.consumed << ' '
      << row.missing << ' ' << row.remaining << " fired";
  for (const auto t : row.activated_transitions) out << ' ' << t;
  out << " problems";
  for (const auto t : row.transitions_with_problems) out << ' ' << t;
  out << " enabled";
  for (const auto t : row.enabled_transitions) out << ' ' << t;
  out << " unknown";
  for (std::size_t i = 0; i < row.unknown_event_indices.size(); ++i)
    out << ' ' << row.unknown_event_indices[i] << row.unknown_activities[i] << row.unknown_activity_is_null[i];
  out << " marking";
  for (const auto& tokens : row.reached_marking) out << ' ' << tokens;
  out << " places";
  for (const auto& place : row.places) out << ' ' << place.missing << '/' << place.remaining << '/' << place.consumed << '/' << place.produced;
  return out.str();
}

minera::PetriNet model_of(const minera::EventLog& log) {
  return minera::to_petri_net(minera::discover_heuristics_net(log));
}

void replays() {
  const auto log = wandering(1700, 11, "ABCDEF");
  // The model never saw F.
  const auto net = model_of(wandering(60, 12, "ABCDE"));
  const auto rows = minera::replay_token_traces(log, net);
  check(rows.size() == log.traces.size(), "a row a case");
  std::size_t unlike = 0, unknown = 0, misfits = 0;
  auto alone = log;
  for (std::size_t t = 0; t < rows.size(); ++t) {
    alone.traces.assign(1, log.traces[t]);
    const auto own = minera::replay_token_traces(alone, net);
    if (rows[t].trace_index != t || own.size() != 1 || row_text(own[0]) != row_text(rows[t])) {
      if (++unlike == 1 && !own.empty()) std::cerr << row_text(own[0]) << "\n" << row_text(rows[t]) << '\n';
    }
    unknown += !rows[t].unknown_activities.empty();
    misfits += !rows[t].trace_is_fit;
  }
  check(unlike == 0, "each case's row is the one it has alone: " + std::to_string(unlike));
  check(unknown > 100 && misfits > 100, "cases with steps the model does not know, and that do not fit");
  // Backwards a case of unknown steps alone has no fitness; the thread that
  // meets it says so to the caller.
  minera::TokenReplayOptions backwards;
  backwards.variant = minera::TokenReplayVariant::kBackwards;
  bool refused = false;
  try {
    (void)minera::replay_token_traces(log, net, backwards);
  } catch (const std::domain_error&) {
    refused = true;
  }
  check(refused, "what a thread refuses reaches the caller");
  minera::TokenReplayOptions stopped;
  stopped.cancelled = [] { return true; };
  bool raised = false;
  try {
    (void)minera::replay_token_traces(log, net, stopped);
  } catch (const std::exception& error) {
    raised = std::string(error.what()).find("cancelled") != std::string::npos;
  }
  check(raised, "a replay on several threads is cancelled");
}

void evaluations() {
  const auto log = wandering(900, 13, "ABCDEF");
  const auto net = model_of(log);
  const auto together = minera::evaluate_composite(log, net, {});
  const auto alone = minera::evaluate_generalization(log, net, minera::GeneralizationVariant::GENERALIZATION_TOKEN);
  check(together.computed && together.generalization == alone.generalization && alone.generalization > 0,
        "the generalization beside the fitness is the one alone");
}

void most_costly() {
  const auto log = wandering(40, 14, "ABCD");
  const auto graph = minera::discover_directly_follows_graph(log);
  minera::ModelEvaluation evaluation;
  evaluation.miner = "alpha";
  auto& fitness = evaluation.replay_fitness.emplace();
  fitness.variant = minera::ReplayFitnessVariant::ALIGNMENT_BASED;
  for (const int cost : {2, 9, 4, 9, 0}) {
    minera::VariantAlignment variant;
    variant.activities = {"A", "B"};
    variant.count = 1;
    variant.cost = cost;
    variant.diagnostics.visited_states = fitness.alignment_result.variants.size();
    fitness.alignment_result.variants.push_back(variant);
  }
  const auto whole = minera::model_evaluation_json(evaluation, &graph);
  check(whole.find("\"variants\": [{\"activities\"") != std::string::npos && whole.find("\"shown\"") == std::string::npos,
        "every path without being asked otherwise");
  const minera::RepeatedResultsByReference repeated(true);
  const minera::RepeatedResultsAtMost most(3);
  const auto cut = minera::model_evaluation_json(evaluation, &graph);
  check(cut.find("\"entries\": 5, \"shown\": [1, 3, 2]") != std::string::npos, "the most costly paths: " + cut);
}

std::string links_of(const std::string& text, const std::string& out, const std::string& in, bool first) {
  minera::LinkAnalysisOptions options;
  options.out_column = out;
  options.in_column = in;
  options.keep_first_occurrence = first;
  std::string found;
  for (const auto& link : minera::discover_link_analysis(opened(text), options).links)
    found += std::to_string(link.source.index) + ">" + std::to_string(link.target.index) + " " + link.source.value + "=" + link.target.value + "\n";
  return found;
}

void links() {
  Numbers number(15);
  const std::string zero = "@", negative = "#";
  std::string text = "case:concept:name,concept:name,time:timestamp,paid,due\n";
  for (int row = 0; row < 400; ++row) {
    const auto amount = [&] {
      const auto k = number.below(9);
      return k == 0 ? std::string() : k < 4 ? zero : k == 4 ? negative : std::to_string(k) + ".5";
    };
    text += "k" + std::to_string(number.below(40)) + ",S" + std::to_string(number.below(4)) + ",2024-03-" + std::to_string(10 + number.below(18)) + "T08:00:00";
    text += "," + amount();
    text += "," + amount() + "\n";
  }
  const auto with = [](std::string table, const std::string& mark, const std::string& value) {
    for (auto at = table.find(mark); at != std::string::npos; at = table.find(mark, at + value.size())) table.replace(at, mark.size(), value);
    return table;
  };
  for (const bool first : {true, false}) {
    const auto plain = links_of(with(with(text, zero, "77.25"), negative, "77.25"), "paid", "due", first);
    const auto zeros = links_of(with(with(text, zero, "0.0"), negative, "0"), "paid", "due", first);
    check(plain.size() > 1000 && zeros == with(plain, "77.25", "0.0"), "zeros link as other numbers do");
    const auto signs = links_of(with(with(text, zero, "0.0"), negative, "-0.0"), "paid", "due", first);
    check(signs.find("-0.0") != std::string::npos && with(signs, "-0.0", "0.0") == zeros, "a negative zero keeps its text");
  }
}

}  // namespace

int main() {
  replays();
  evaluations();
  most_costly();
  links();
  if (failures) {
    std::cerr << failures << " failures\n";
    return 1;
  }
  std::cout << "round PT ok\n";
  return 0;
}
