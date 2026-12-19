// Round LQ: a large log's opening without copies of the log, with its model
// checks on otherwise idle cores.
//
// - The Alpha miner's projection of a log on its own activities is the log:
//   the opening reads it in place (alpha_event_log_is_normalized) instead of
//   copying and comparing it. Where the projection changes something, or
//   rejects an event, the answer sends the caller to the projection.
// - The Inductive miner discovered its tree from a second prepared copy of
//   the log; it now reads the one prepared for the session
//   (discover_process_tree_prepared): the same tree.
// - ETConformance precision keeps the labels seen after each prefix as ids
//   and, on many distinct steps, runs beside the fitness replay: the same
//   precision as the precision computation on its own.
// - The CSV reader sizes each event's attribute list to its cells.

#include "minera/alpha_miner.hpp"
#include "minera/conformance.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/petri_net.hpp"
#include "minera/process_tree.hpp"

#include "../evaluation_internal.hpp"
#include "../mine_shared_logs_internal.hpp"

#include <cmath>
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

minera::Event event(const std::string& activity, int minute) {
  minera::Event e;
  e.activity = activity;
  e.activity_state = minera::FirstClassAttributeState::kPresent;
  e.timestamp = "2026-01-01T10:" + std::string(minute < 10 ? "0" : "") + std::to_string(minute) + ":00";
  e.timestamp_state = minera::FirstClassAttributeState::kPresent;
  e.attributes.push_back(minera::EventAttribute{"note", "n-" + activity});
  return e;
}

minera::EventLog log_of(const std::vector<std::vector<std::string>>& variants) {
  minera::EventLog log;
  for (std::size_t i = 0; i < variants.size(); ++i) {
    minera::Trace trace;
    trace.case_id = "case" + std::to_string(i);
    trace.case_id_state = minera::FirstClassAttributeState::kPresent;
    int minute = 0;
    for (const auto& activity : variants[i]) trace.events.push_back(event(activity, minute++ % 60));
    for (auto& e : trace.events) {
      e.case_id = trace.case_id;
      e.case_id_state = minera::FirstClassAttributeState::kPresent;
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

std::string tree_text(const minera::ProcessTree& tree, const minera::ProcessTreeNode& node) {
  std::string out = std::to_string(static_cast<int>(node.op));
  if (node.op == minera::ProcessTreeOperator::kActivity) out += ":" + tree.activities().at(node.activity);
  out += "(";
  for (const auto& child : node.children) out += tree_text(tree, child) + ",";
  return out + ")";
}

std::string tree_text(const minera::ProcessTree& tree) { return tree_text(tree, tree.root()); }

bool same_activities(const minera::EventLog& a, const minera::EventLog& b) {
  if (a.traces.size() != b.traces.size()) return false;
  for (std::size_t t = 0; t < a.traces.size(); ++t) {
    if (a.traces[t].events.size() != b.traces[t].events.size()) return false;
    for (std::size_t e = 0; e < a.traces[t].events.size(); ++e)
      if (a.traces[t].events[e].activity != b.traces[t].events[e].activity ||
          a.traces[t].events[e].activity_state != b.traces[t].events[e].activity_state)
        return false;
  }
  return true;
}

void alpha_projection_in_place() {
  const auto log = log_of({{"a", "b", "c"}, {"a", "c", "b"}, {"a", "d"}});
  minera::AlphaMinerOptions options;
  check(minera::detail::alpha_event_log_is_normalized(log, options), "a log on its own activities is its projection");
  check(same_activities(minera::normalize_alpha_event_log(log, options), log),
        "the projection equals the log where the answer is yes");

  options.activity_attribute = "note";
  check(!minera::detail::alpha_event_log_is_normalized(log, options),
        "another key's projection changes the activities");
  check(!same_activities(minera::normalize_alpha_event_log(log, options), log),
        "and the projection does change them");

  auto null_log = log;
  null_log.traces[1].events[0].activity_state = minera::FirstClassAttributeState::kNull;
  minera::AlphaMinerOptions plain;
  // The answer sends the caller to the projection (no) or raises its error.
  bool answer_threw = false, projection_threw = false;
  try {
    answer_threw = !minera::detail::alpha_event_log_is_normalized(null_log, plain);
  } catch (const std::invalid_argument&) {
    answer_threw = true;
  }
  try {
    (void)minera::normalize_alpha_event_log(null_log, plain);
  } catch (const std::invalid_argument&) {
    projection_threw = true;
  }
  check(projection_threw, "the projection rejects a null activity");
  check(answer_threw, "the in-place answer does not take the log as its projection");
}

void inductive_prepared_once() {
  // Events out of time order: the preparation sorts them, so the prepared
  // log differs from the input and the tree reads the sorted one.
  auto log = log_of({{"a", "b", "c", "d"}, {"a", "c", "b", "d"}, {"a", "b", "c", "e", "d"}, {"a", "e", "d"}});
  std::swap(log.traces[0].events[1].timestamp, log.traces[0].events[2].timestamp);
  minera::InductiveMinerOptions options;
  const auto prepared = minera::prepare_inductive_event_log(log, options);
  check(tree_text(minera::detail::discover_process_tree_prepared(log, prepared, options)) ==
            tree_text(minera::discover_process_tree(log, options)),
        "the tree from the prepared log equals the tree discovered from the log");

  const auto ordered = log_of({{"a", "b", "c"}, {"a", "c", "b"}, {"a", "b"}});
  check(tree_text(minera::detail::discover_process_tree_prepared(ordered, ordered, options)) ==
            tree_text(minera::discover_process_tree(ordered, options)),
        "a log its preparation leaves as it is discovers the same tree in place");
}

void precision_beside_the_replay() {
  // Over 100,000 distinct steps, so check_conformance computes the precision
  // on its own thread; the precision computation alone must agree.
  std::mt19937 random(7);
  const std::vector<std::string> names{"a", "b", "c", "d", "e", "f"};
  std::vector<std::vector<std::string>> variants;
  std::size_t steps = 0;
  while (steps < 120'000) {
    std::vector<std::string> variant{"a"};
    const auto length = 3 + random() % 9;
    for (std::size_t i = 0; i < length; ++i) variant.push_back(names[1 + random() % 5]);
    variant.push_back("f");
    steps += variant.size();
    variants.push_back(std::move(variant));
  }
  const auto log = log_of(variants);
  minera::InductiveMinerOptions inductive;
  const auto net = minera::to_petri_net(minera::discover_process_tree(log, inductive));
  minera::TokenReplayOptions options;
  const auto result = minera::check_conformance(log, net, options);
  const double alone = minera::detail::token_etconformance_precision(log, net, options);
  check(result.precision_computed, "the precision is computed");
  check(result.precision == alone,
        "the precision beside the replay equals the precision alone: " + std::to_string(result.precision) +
            " vs " + std::to_string(alone));
  check(result.precision > 0.0 && result.precision <= 1.0, "the precision is a ratio");

  // A small log (one thread) agrees too.
  const auto small = log_of({{"a", "b", "f"}, {"a", "c", "b", "f"}, {"a", "e", "f"}});
  const auto small_net = minera::to_petri_net(minera::discover_process_tree(small, inductive));
  check(minera::check_conformance(small, small_net, options).precision ==
            minera::detail::token_etconformance_precision(small, small_net, options),
        "a small log's precision is the precision alone");
}

void csv_attribute_lists_sized() {
  std::istringstream input(
      "case_id,activity,timestamp,amount,note,points\n"
      "c1,a,2026-01-01 10:00:00,1.5,,3\n"
      "c1,b,2026-01-01 10:01:00,,x,\n"
      "c2,a,2026-01-01 10:02:00,2.0,y,4\n");
  const auto data = minera::import_csv_event_data(input);
  std::size_t events = 0;
  for (const auto& trace : data.log.traces)
    for (const auto& e : trace.events) {
      ++events;
      check(e.attributes.capacity() == e.attributes.size(),
            "an event's attribute list holds its cells only (" + std::to_string(e.attributes.size()) + " of " +
                std::to_string(e.attributes.capacity()) + ")");
    }
  check(events == 3, "three events read");
  const auto& first = data.log.traces.at(0).events.at(0);
  check(first.attributes.size() == 2 && first.attribute("amount") && *first.attribute("amount") == "1.5" &&
            first.attribute("points") && !first.attribute("note"),
        "blank cells stay absent");
}

}  // namespace

int main() {
  alpha_projection_in_place();
  inductive_prepared_once();
  precision_beside_the_replay();
  csv_attribute_lists_sized();
  if (failures != 0) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LQ checks passed\n";
  return 0;
}
