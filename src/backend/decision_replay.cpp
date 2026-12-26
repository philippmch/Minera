#include "minera/activity_alias.hpp"
#include "decision_replay.hpp"
#include "model_decoration_internal.hpp"
#include "parallel_parts.hpp"
#include "reference_activity_selector.hpp"

#include <algorithm>
#include <atomic>
#include <optional>
#include <string>
#include <stdexcept>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>

namespace minera::detail {
namespace {

std::atomic<std::size_t> g_decision_search_events{kDecisionSearchEvents};
constexpr std::size_t kSearchedPerThread = 64;

std::string variant_key(const std::vector<std::string>& activities) {
  std::string key;
  for (const auto& activity : activities) {
    key.push_back('\x1f');
    key += activity;
  }
  return key;
}

bool standard_activity_attribute(std::string_view key) {
  return key.empty() || key == "concept:name" || activity_alias_key(key);
}

const std::string& activity_value(const Event& event,
                                  std::string_view activity_attribute) {
  if (standard_activity_attribute(activity_attribute)) return event.activity;
  if (const auto* value = event.attribute(activity_attribute)) return *value;
  // A CSV's own header of a selected column (its source key; round BP).
  if (const auto* value = reference_selected_field(event, activity_attribute)) return *value;
  throw std::invalid_argument(
      "decision mining: event is missing activity attribute '" +
      std::string(activity_attribute) + "'");
}

std::vector<AlignmentMove> exact_path(
    const PetriNet& net,
    const std::vector<std::vector<std::size_t>>& firing) {
  std::vector<AlignmentMove> moves;
  for (const auto& step : firing) {
    for (const std::size_t transition : step) {
      if (transition >= net.transitions().size()) continue;
      const auto& model_transition = net.transitions()[transition];
      if (model_transition.silent()) {
        moves.push_back(
            {AlignmentMoveType::kModel, {}, transition});
      } else {
        moves.push_back({AlignmentMoveType::kSynchronous,
                         net.activities()[*model_transition.activity],
                         transition});
      }
    }
  }
  return moves;
}

using Firings = std::vector<std::optional<std::vector<std::vector<std::size_t>>>>;

// The transitions each variant fires, nullopt where it does not fit the net.
// Every variant used to be searched by itself (replay_firing_sequences): the
// 22,000 different paths of a hospital's million events, 46 steps each through
// loops of 28 activities, took over a minute (round OM). From
// kDecisionSearchEvents events on, the token replay goes first, which reads
// shared beginnings once and routes along the shortest place paths (pm4py's
// decision mining takes its paths from it as well); what it does not fit is
// searched as before, on up to four threads.
Firings clean_firings(const PetriNet& net, const std::vector<std::vector<std::string>>& variants) {
  std::size_t events = 0;
  for (const auto& variant : variants) events += variant.size();
  if (events < decision_search_events()) return replay_firing_sequences(net, variants);
  Firings firing = token_replay_firing_sequences(net, variants);
  std::vector<std::size_t> open;
  std::unordered_set<std::string_view> names;
  for (const auto& transition : net.transitions())
    if (transition.activity) names.insert(net.activities()[*transition.activity]);
  for (std::size_t variant = 0; variant < variants.size(); ++variant) {
    // The token replay passes over a step the net does not have; such a
    // variant deviates.
    const bool foreign = std::any_of(variants[variant].begin(), variants[variant].end(),
                                     [&](const std::string& name) { return !names.contains(name); });
    if (foreign) firing[variant].reset();
    else if (!firing[variant]) open.push_back(variant);
  }
  in_parallel_parts(open.size(), kSearchedPerThread, [&](std::size_t begin, std::size_t end) {
    FiringSequenceSearch search(net, std::size_t{64} << 20);
    for (std::size_t at = begin; at < end; ++at) {
      bool capped = false;
      firing[open[at]] = search(variants[open[at]], capped);
    }
  });
  return firing;
}

}  // namespace

std::size_t decision_search_events() noexcept { return g_decision_search_events.load(std::memory_order_relaxed); }

void set_decision_search_events(std::size_t events) noexcept {
  g_decision_search_events.store(events, std::memory_order_relaxed);
}

DecisionReplayPaths collect_decision_replay_paths(const EventLog& log,
                                                  const PetriNet& net,
                                                  std::string_view activity_attribute) {
  DecisionReplayPaths result;
  result.variant_of.resize(log.traces.size());
  std::vector<std::uint64_t> variant_counts;
  std::unordered_map<std::string, std::size_t> variant_ids;
  for (std::size_t trace_index = 0; trace_index < log.traces.size();
       ++trace_index) {
    std::vector<std::string> activities;
    activities.reserve(log.traces[trace_index].events.size());
    for (const auto& event : log.traces[trace_index].events)
      activities.push_back(activity_value(event, activity_attribute));
    const auto [it, inserted] =
        variant_ids.emplace(variant_key(activities), result.variants.size());
    if (inserted) {
      result.variants.push_back(activities);
      variant_counts.push_back(1);
    } else {
      ++variant_counts[it->second];
    }
    result.variant_of[trace_index] = it->second;
  }

  result.paths.resize(result.variants.size());
  const auto firing = clean_firings(net, result.variants);
  std::vector<std::size_t> deviating;
  for (std::size_t variant = 0; variant < result.variants.size(); ++variant) {
    if (firing[variant]) {
      result.paths[variant].available = true;
      result.paths[variant].exact = true;
      result.paths[variant].moves = exact_path(net, *firing[variant]);
    } else {
      deviating.push_back(variant);
    }
  }

  // Align only variants that clean replay rejected. This preserves the cheap
  // exact path while giving deviating variants the same model-choice evidence
  // used by alignment-based conformance.
  if (!deviating.empty()) {
    EventLog deviating_log;
    deviating_log.traces.reserve(deviating.size());
    for (const std::size_t variant : deviating) {
      Trace trace;
      trace.case_id = "decision-variant-" + std::to_string(variant);
      for (const auto& activity : result.variants[variant]) {
        Event event;
        event.case_id = trace.case_id;
        event.activity = activity;
        trace.events.push_back(std::move(event));
      }
      deviating_log.traces.push_back(std::move(trace));
    }
    const auto alignment = check_alignment(deviating_log, net);
    if (alignment.computed) {
      std::unordered_map<std::string, const VariantAlignment*> by_variant;
      by_variant.reserve(alignment.variants.size());
      for (const auto& item : alignment.variants)
        by_variant.emplace(variant_key(item.activities), &item);
      for (const std::size_t variant : deviating) {
        const auto it = by_variant.find(variant_key(result.variants[variant]));
        if (it == by_variant.end()) continue;
        result.paths[variant].available = true;
        result.paths[variant].exact = it->second->cost <= 1e-9;
        result.paths[variant].moves =
            it->second->complete_moves.empty() ? it->second->moves
                                                : it->second->complete_moves;
      }
    }
  }

  for (std::size_t variant = 0; variant < result.paths.size(); ++variant) {
    const auto count = variant_counts[variant];
    if (!result.paths[variant].available) {
      result.alignment_failures += count;
    } else if (result.paths[variant].exact) {
      result.replayed_traces += count;
    } else {
      result.aligned_traces += count;
    }
  }
  return result;
}

}  // namespace minera::detail
