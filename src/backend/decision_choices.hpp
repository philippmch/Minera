#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "decision_replay.hpp"
#include "minera/decision_mining.hpp"
#include "minera/decision_table.hpp"
#include "minera/event_log.hpp"
#include "minera/petri_net.hpp"

namespace minera::detail {

// What was known at each choice a log makes on a net, as numbers (round MY).
// A choice names a row of contexts; a column holds one attribute's value in
// every context, as a place in its list of different values. Half a million
// events of 14 columns were as many maps of texts before, copied for each
// choice.
struct DecisionColumn {
  std::string key;
  // Per context: 0 when the attribute was not known, else its value's place
  // in `values` plus one. May end before the last context (not known there).
  std::vector<std::uint32_t> cells;
  // The different values, in the order they were met; views into the log.
  std::vector<std::string_view> values;

  [[nodiscard]] std::uint32_t cell(std::size_t context) const noexcept {
    return context < cells.size() ? cells[context] : 0;
  }
};

struct DecisionChoice {
  std::uint32_t context = 0;
  std::uint32_t branch = 0;  // index into the place's outgoing transitions
};

struct DecisionChoices {
  // Places with several outgoing arcs, and those arcs' transitions.
  std::vector<std::size_t> places;
  std::vector<std::vector<std::size_t>> outgoing;
  std::vector<std::vector<DecisionChoice>> choices;  // per place, in log order
  std::vector<DecisionColumn> columns;               // by key
  std::size_t context_count = 0;
};

enum class DecisionScope {
  // Everything known so far: case attributes, then each event's over them.
  kAccumulated,
  // The case attributes and one event's own, for each of the last events
  // (`lookback`); nothing before the first event.
  kLastEvents,
};

struct DecisionChoiceOptions {
  DecisionScope scope = DecisionScope::kAccumulated;
  bool include_trace_attributes = true;
  std::vector<std::string> attributes;  // empty: all
  std::size_t lookback = 1;             // kLastEvents only
};

// The choices of the log's cases along `paths`. The log must outlive the
// result (its values are views).
[[nodiscard]] DecisionChoices collect_decision_choices(const EventLog& log, const PetriNet& net,
                                                       const DecisionReplayPaths& paths,
                                                       const DecisionChoiceOptions& options);

// The public functions on paths already collected, which a guarded model uses
// for its rules and its tables. The options must have been checked.
void check_decision_mining_options(const DecisionMiningOptions& options);
void check_decision_table_options(const PetriNet& net, const DecisionTableOptions& options);
[[nodiscard]] DecisionMiningResult mine_decisions(const EventLog& log, const PetriNet& net,
                                                  const DecisionMiningOptions& options,
                                                  const DecisionReplayPaths& paths);
[[nodiscard]] DecisionTablesResult mine_decision_tables(const EventLog& log, const PetriNet& net,
                                                        const DecisionTableOptions& options,
                                                        const DecisionReplayPaths& paths);
// How a decision point names one of its transitions.
[[nodiscard]] std::string decision_branch_label(const PetriNet& net, std::size_t transition);

}  // namespace minera::detail
