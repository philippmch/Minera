// Round LO: the memory of a large log's opening.
//
// - An Event held its four selected first-class cells (activity, timestamp,
//   resource, lifecycle) as std::optional<EventAttribute>, 1,088 of its 1,496
//   bytes, set or not; a CSV log sets none of them, and every copy of a log
//   paid for them per event (BPIC 2017's 771k events: 1.1 GB a copy). They
//   are now HeapOptional cells: one pointer when unset, read and written like
//   std::optional, bound to `const std::optional<EventAttribute>&` without a
//   copy.
// - The token replay kept each event's activity as four strings (its name,
//   label, identity and a key) and handed precision two more; it now keeps
//   each distinct activity once and the variants as indices into them. The
//   fitness, precision and variant list are the same.

#include "minera/conformance.hpp"
#include "minera/event_log.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/petri_net.hpp"
#include "minera/process_tree.hpp"

#include "../evaluation_internal.hpp"

#include <cmath>
#include <iostream>
#include <optional>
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

minera::EventAttribute cell(const std::string& key, const std::string& value) {
  return minera::EventAttribute{key, value};
}

const minera::EventAttribute* via_optional(const std::optional<minera::EventAttribute>& value) {
  return value ? &*value : nullptr;
}

minera::EventLog log_of(const std::vector<std::vector<std::string>>& traces) {
  minera::EventLog log;
  int minute = 0;
  for (std::size_t t = 0; t < traces.size(); ++t) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(t);
    for (const auto& activity : traces[t]) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = activity;
      event.activity_state = minera::FirstClassAttributeState::kPresent;
      const int m = minute++;
      event.timestamp = "2024-01-01T" + std::string(m / 60 < 10 ? "0" : "") + std::to_string(m / 60) + ":" +
                        (m % 60 < 10 ? "0" : "") + std::to_string(m % 60) + ":00";
      event.timestamp_state = minera::FirstClassAttributeState::kPresent;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

}  // namespace

int main() {
  // The cells take a pointer each.
  check(sizeof(minera::Event) < 600, "an event without cells is small: " + std::to_string(sizeof(minera::Event)));
  check(sizeof(minera::HeapOptional<minera::EventAttribute>) == sizeof(void*), "a cell slot is one pointer");

  {
    minera::Event event;
    check(!event.activity_attribute && !event.activity_attribute.has_value(), "unset by default");
    check(event.activity_attribute == std::nullopt, "equals nullopt");
    check(via_optional(event.activity_attribute) == nullptr, "binds as an empty optional");

    event.activity_attribute = cell("concept:name", "A");
    check(event.activity_attribute && event.activity_attribute->value == "A", "assigned from a cell");
    check(via_optional(event.activity_attribute) == &std::as_const(event).activity_attribute.read(),
          "binds to the stored cell");
    event.activity_attribute.reset();
    check(!event.activity_attribute, "unset by reset");
    event.activity_attribute.emplace(cell("concept:name", "C"));

    // A HeapOptional keeps its value's address; an event's cells share theirs since round ML, so a reference is
    // to the value it was taken from.
    minera::HeapOptional<minera::EventAttribute> slot = cell("concept:name", "A");
    const std::optional<minera::EventAttribute>& bound = slot;
    check(bound && bound->value == "A", "binds to the slot's value");
    slot = cell("concept:name", "B");
    check(bound && bound->value == "B", "a reference sees a later assignment");
    slot.reset();
    check(!bound && !slot, "a reference sees a reset");
    slot.emplace(cell("concept:name", "C"));
    check(bound && bound->value == "C", "a reference sees an emplace");

    std::optional<minera::EventAttribute> plain = event.activity_attribute;
    check(plain && plain->value == "C", "copies into std::optional");
    check(event.activity_attribute == plain, "compares with std::optional");

    minera::Event copy = event;
    copy.activity_attribute->value = "D";
    check(event.activity_attribute->value == "C" && copy.activity_attribute->value == "D", "a copy is deep");

    minera::Event moved = std::move(copy);
    check(moved.activity_attribute && moved.activity_attribute->value == "D", "a move keeps the cell");

    event.timestamp_attribute = std::optional<minera::EventAttribute>{};
    check(!event.timestamp_attribute, "assigned an empty optional");
    event.timestamp_attribute = std::optional<minera::EventAttribute>(cell("time:timestamp", "x"));
    check(event.timestamp_attribute.value().value == "x", "assigned a full optional");
    check(event.resource_attribute.value_or(cell("org:resource", "none")).value == "none", "value_or");
    bool threw = false;
    try {
      (void)event.lifecycle_attribute.value();
    } catch (const std::bad_optional_access&) {
      threw = true;
    }
    check(threw, "value() of an unset cell throws");
  }

  // The coded token replay: repeated variants, a label with a comma, an
  // activity missing from the model.
  {
    const auto log = log_of({{"a", "b", "c"}, {"a", "b", "c"}, {"a", "c", "b"}, {"a", "x,y", "c"},
                             {"a", "b", "c"}, {"a", "d"}});
    const auto tree = minera::discover_process_tree(log_of({{"a", "b", "c"}, {"a", "c", "b"}}));
    const auto net = minera::to_petri_net(tree);
    minera::TokenReplayOptions options;
    const auto result = minera::check_conformance(log, net, options);
    std::size_t counted = 0;
    for (const auto& variant : result.variants) counted += variant.count;
    check(result.variants.size() == 4 && counted == 6, "four variants of six traces: " + std::to_string(result.variants.size()));
    bool comma = false;
    for (const auto& variant : result.variants)
      if (variant.activities == std::vector<std::string>{"a", "x,y", "c"} && variant.count == 1) comma = true;
    check(comma, "the comma label keeps its name");
    check(result.fitting_traces == 4, "four traces fit: " + std::to_string(result.fitting_traces));
    check(result.precision_computed && std::isfinite(result.precision) && result.precision > 0 && result.precision <= 1,
          "precision computed: " + std::to_string(result.precision));
    // The same steps scored per event (the evaluator's path) give the same precision.
    auto per_event = options;
    per_event.activity_attribute = "concept:name";
    check(std::abs(minera::detail::token_etconformance_precision(log, net, per_event) - result.precision) < 1e-15,
          "precision as the evaluator scores it");
  }

  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LO: all checks passed\n";
  return 0;
}
