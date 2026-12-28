// Round PL: the checks of a model read the steps of each case, once for all
// cases that take the same way.
//
// - steps_alone_log holds every case's id and steps, one list for each way,
//   and declines a log that says more of its activities than that.
// - Token replay and generalization over such lists find what they find in
//   the log itself.
// - A process cube reads the table of a big log's cases.

#include "../tools/steps_alone.hpp"
#include "minera/alpha_miner.hpp"
#include "minera/conformance.hpp"
#include "minera/evaluation.hpp"
#include "minera/event_log.hpp"
#include "minera/process_cube.hpp"

#include <functional>
#include <iostream>
#include <set>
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

// `cases` cases on six ways, two of them unlike the others.
minera::EventLog orders(int cases) {
  const std::vector<std::vector<std::string>> ways = {
      {"Order", "Check", "Ship", "Bill"}, {"Order", "Ship", "Check", "Bill"}, {"Order", "Check", "Ship", "Bill"},
      {"Order", "Bill"},                  {"Order", "Check", "Check", "Bill"}, {"Return"}};
  minera::EventLog log;
  for (int c = 0; c < cases; ++c) {
    minera::Trace trace;
    trace.case_id = "k" + std::to_string(c);
    for (const auto& step : ways[(c + c / 7) % 6]) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = step;
      event.activity_state = minera::FirstClassAttributeState::kPresent;
      event.activity_source_key = "Step";
      event.timestamp = "2024-01-01T00:00:00";
      event.attributes.push_back({"amount", std::to_string(c)});
      trace.events.push_back(event);
    }
    log.traces.push_back(trace);
  }
  return log;
}

void steps_alone() {
  const auto log = orders(400);
  const auto steps = minera::tools::steps_alone_log(log, "Step", "concept:name");
  check(steps.has_value(), "the steps of a plain log");
  if (!steps) return;
  check(steps->traces.size() == log.traces.size(), "every case");
  std::set<const minera::Event*> lists;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& before = log.traces[t];
    const auto& after = steps->traces[t];
    bool same = before.case_id == after.case_id && before.events.size() == after.events.size();
    for (std::size_t e = 0; same && e < after.events.size(); ++e)
      same = before.events[e].activity == after.events[e].activity &&
             after.events[e].activity_source_key == "concept:name" && after.events[e].attributes.empty();
    check(same, "case " + before.case_id);
    lists.insert(after.events.data());
  }
  check(lists.size() == 5, std::to_string(lists.size()) + " lists for 5 ways");

  const auto declined = [&](const std::string& what, const std::function<void(minera::Event&)>& change) {
    auto other = orders(40);
    change(other.traces[17].events[0]);
    check(!minera::tools::steps_alone_log(other, "Step", "concept:name"), what + " is not told by steps alone");
  };
  declined("an empty activity", [](minera::Event& event) { event.activity.clear(); });
  declined("a null activity", [](minera::Event& event) { event.activity_state = minera::FirstClassAttributeState::kNull; });
  declined("another source column", [](minera::Event& event) { event.activity_source_key = "Other"; });
  declined("an attribute of the name asked for", [](minera::Event& event) { event.attributes.push_back({"Step", "x"}); });
  declined("an attribute of the name given", [](minera::Event& event) { event.attributes.push_back({"concept:name", "x"}); });
  check(!minera::tools::steps_alone_log(log, "amount", "concept:name"), "another column than the one read");
}

void replayed_once() {
  const auto log = orders(400);
  const auto steps = minera::tools::steps_alone_log(log, "Step", "concept:name", true);
  check(steps.has_value(), "the steps with their names");
  if (!steps) return;
  // The same without a list that cases share.
  auto apart = *steps;
  for (auto& trace : apart.traces) trace.events.front().timestamp = "2024-01-01T00:00:00";
  check(!apart.traces[0].events.shared() && steps->traces[0].events.shared(), "lists of their own");

  const auto net = minera::discover_petri_net(orders(3), {});
  const auto once = minera::evaluate_generalization(*steps, net), each = minera::evaluate_generalization(apart, net);
  check(once.computed && once.executed_transitions == each.executed_transitions &&
            once.transition_frequencies == each.transition_frequencies && once.generalization == each.generalization,
        "generalization " + std::to_string(once.generalization) + " and " + std::to_string(each.generalization));

  minera::TokenReplayOptions options;
  options.activity_attribute = "concept:name";
  const auto shared = minera::replay_token_result(*steps, net, options), alone = minera::replay_token_result(apart, net, options);
  check(shared.traces.size() == 400 && shared.traces.size() == alone.traces.size(), "a row for each case");
  for (std::size_t t = 0; t < shared.traces.size() && t < alone.traces.size(); ++t) {
    const auto &a = shared.traces[t], &b = alone.traces[t];
    check(a.trace_index == b.trace_index && a.trace_fitness == b.trace_fitness && a.missing == b.missing &&
              a.remaining == b.remaining && a.consumed == b.consumed && a.produced == b.produced && a.activated_transitions == b.activated_transitions,
          "replay of case " + std::to_string(t));
  }
}

void large_cube_table() {
  const std::string table = R"({"case_ids":["a","b"],"columns":{"days":[1,3]},"categorical_columns":{"plan":["Basic","Pro"]}})";
  // 33 MB was refused; the length of the text is what counts.
  const auto read = minera::parse_process_cube_table_json(table + std::string(std::size_t{40} << 20, ' '));
  check(read.case_ids.size() == 2, "a table of 40 MB");
}

}  // namespace

int main() {
  steps_alone();
  replayed_once();
  large_cube_table();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PL: all checks passed\n";
  return 0;
}
