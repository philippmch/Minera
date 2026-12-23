#undef NDEBUG
// Round MW: the opening mine reads a CSV's log itself for the Inductive miner
// where its activity column has another name than concept:name.
//
// - inductive_event_log_activity_source(log, options) names the key a reader
//   finds the activities by; the tree, its decoration and its replay read from
//   the log by that key are those of prepare_inductive_event_log's copy read
//   by concept:name. Checked on hand-made logs and 60 random ones.
// - It answers null where the copy holds more than the log, or an attribute
//   of the log would be read in the activity's place.
// - A filter that keeps whole cases of a log big enough to be compared on
//   several threads tells an unchanged event from a changed one as before.

#include "minera/active_event_source.hpp"
#include "minera/conformance.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/json_export.hpp"
#include "minera/model_decoration.hpp"
#include "minera/petri_net.hpp"
#include "minera/process_tree.hpp"

#include "../mine_shared_logs_internal.hpp"

#include <iostream>
#include <random>
#include <sstream>
#include <string>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

minera::CsvImportOptions csv_options(const std::string& activity) {
  minera::CsvImportOptions options;
  options.case_id_column = "Order";
  options.activity_column = activity;
  options.timestamp_column = "When";
  options.resource_column = "Who";
  return options;
}

minera::EventLog csv_log(const std::string& text, const std::string& activity) {
  std::istringstream input(text);
  return minera::import_csv_event_log(input, csv_options(activity));
}

std::string random_csv(unsigned seed) {
  std::mt19937 random(seed);
  const int steps = 3 + static_cast<int>(random() % 5);
  std::string text = "Order,Step,When,Who,Amount\n";
  for (int trace = 0; trace < 12; ++trace) {
    const int length = 1 + static_cast<int>(random() % 7);
    for (int event = 0; event < length; ++event) {
      const auto step = random() % static_cast<unsigned>(steps);
      const auto who = random() % 3;
      const auto amount = random() % 90;
      text += "o" + std::to_string(trace) + ",Step " + std::string(1, static_cast<char>('A' + step)) + ",2024-02-0" +
              std::to_string(1 + event) + " 10:00:00,p" + std::to_string(who) + "," + std::to_string(amount) + "\n";
    }
  }
  return text;
}

bool same_stats(const minera::DurationStats& a, const minera::DurationStats& b) {
  return a.count == b.count && a.total == b.total && a.median == b.median && a.max == b.max;
}

void check_reads_alike(const minera::EventLog& log, const std::string& what) {
  const minera::InductiveMinerOptions options;
  const auto key = minera::detail::inductive_event_log_activity_source(log, options);
  check(key && *key == "Step", what + ": the activity column is named");
  check(!minera::detail::inductive_event_log_is_prepared(log, options), what + ": the copy names its activities otherwise");
  if (!key) return;
  const auto prepared = minera::prepare_inductive_event_log(log, options);
  const auto tree = minera::detail::discover_process_tree_prepared(log, prepared, options);
  const auto from_log = minera::detail::discover_process_tree_prepared(log, log, options);
  const auto net = minera::to_petri_net(tree);
  check(minera::process_tree_json(tree) == minera::process_tree_json(from_log),
        what + ": the same tree");
  const auto decorated = minera::decorate_model(prepared, net), here = minera::decorate_model(log, net, *key);
  bool waits = decorated.place_waits.size() == here.place_waits.size();
  for (std::size_t i = 0; waits && i < here.place_waits.size(); ++i) waits = same_stats(decorated.place_waits[i], here.place_waits[i]);
  check(decorated.transition_counts == here.transition_counts && decorated.place_counts == here.place_counts &&
            decorated.decorated_traces == here.decorated_traces && waits,
        what + ": the same decoration");
  minera::TokenReplayOptions by_name, by_key;
  by_key.activity_attribute = *key;
  const auto a = minera::check_conformance(prepared, net, by_name), b = minera::check_conformance(log, net, by_key);
  check(a.fitness == b.fitness && a.precision == b.precision && a.generalization == b.generalization &&
            a.fitting_traces == b.fitting_traces && a.trace_count == b.trace_count, what + ": the same replay");
}

// 60,000 events in 20,000 cases: enough for several threads.
void check_filters_of_a_big_log() {
  std::string text = "Order,Step,When,Who\n";
  for (int trace = 0; trace < 20000; ++trace)
    for (int event = 0; event < 3; ++event)
      text += "o" + std::to_string(trace) + "," + (event == 1 && trace % 4 == 0 ? "Fix" : event == 0 ? "Start" : "End") + ",2024-02-0" +
              std::to_string(1 + event) + " 10:00:00,p" + std::to_string(trace % 7) + "\n";
  std::istringstream input(text);
  const auto source = minera::ActiveEventSource::from_csv(minera::import_csv_event_data(input, csv_options("Step")),
                                                          {"orders.csv", "csv", text}, {"Order", "Step", "When", "Who"});
  const auto kept = source.with_filters([](minera::EventLog&& log) {
    std::erase_if(log.traces, [](const minera::Trace& trace) { return trace.events[1].activity != "Fix"; });
    return std::move(log);
  });
  check(kept.checked_log().traces.size() == 5000 && kept.checked_table_row_count() == 15000 && kept.projection_changes().empty(),
        "whole cases kept change no row");
  const auto changed = source.with_filters([](minera::EventLog&& log) {
    log.traces.back().events.back().activity = "Closed";
    return std::move(log);
  });
  check(changed.checked_table_row_count() == 60000 && !changed.projection_changes().empty(), "a changed event is told");
}

}  // namespace

int main() {
  check_reads_alike(csv_log("Order,Step,When,Who\n1,Place,2024-01-01 09:00:00,ann\n1,Ship,2024-01-02 09:00:00,bob\n"
                            "2,Place,2024-01-01 09:00:00,ann\n2,Pay,2024-01-02 09:00:00,bob\n2,Ship,2024-01-03 09:00:00,bob\n", "Step"),
                    "orders");
  for (unsigned seed = 0; seed < 60; ++seed) check_reads_alike(csv_log(random_csv(seed), "Step"), "random log " + std::to_string(seed));

  const minera::InductiveMinerOptions options;
  const auto source_of = [&](const minera::EventLog& log, const minera::InductiveMinerOptions& read) {
    return minera::detail::inductive_event_log_activity_source(log, read);
  };
  auto named = csv_log(random_csv(1), "Step");
  named.traces.back().events.back().attributes.push_back(minera::EventAttribute{"concept:name", "Other"});
  check(!source_of(named, options), "an attribute concept:name would be read instead");
  auto log = csv_log(random_csv(2), "Step");
  auto by_step = options;
  by_step.activity_key = "Step";
  check(source_of(log, by_step) == std::optional<std::string>("Step"), "the key the log holds is the option's");
  auto by_who = options;
  by_who.activity_key = "org:resource";
  check(!source_of(log, by_who), "another activity key projects");
  auto unsorted = log;
  for (auto& trace : unsorted.traces)
    if (trace.events.size() > 1) std::swap(trace.events.front().timestamp, trace.events.back().timestamp);
  auto sorted = options;
  sorted.sort_events_by_timestamp = true;
  check(!source_of(unsorted, sorted), "a log out of order is sorted in the copy");
  log.traces.front().events.front().activity_source_key = "Other";
  check(!source_of(log, options), "activities of two columns have no one key");

  check_filters_of_a_big_log();
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
