// Round MD: token replay walks the variants' shared prefixes once (the
// decorations' firings and check_conformance), and the transition system
// builds no state per window.
//
// - token_replay_firing_sequences and check_conformance replay each distinct
//   prefix of the variants once and finish each variant from its prefix's
//   state. With the walk and without it (detail::ScopedReplayPrefixWalk:
//   each trace replayed on its own, as before) the firings, and every value
//   check_conformance reports under seven option sets (the backwards and
//   stop-immediately ones do not walk), are equal on the nets the four
//   miners make of 300 random logs, for the logs' own variants (some
//   repeated), their prefixes, the empty variant and variants with
//   activities the net lacks; the firings also with a place's consumers in
//   a given order. A cancelled walk raises as the replay does.
// - The transition system builds a window's state only when no state of its
//   value exists yet: the systems of 40 random logs (labels as text, and
//   some as numbers too) under three views, five windows and
//   both directions are the ones the round before built (pinned).

#include "minera/alpha_miner.hpp"
#include "minera/cancellation.hpp"
#include "minera/conformance.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/petri_net.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/powl_discovery.hpp"
#include "minera/transition_system.hpp"
#include "minera/xes_event_log_importer.hpp"

#ifndef MD_PRINT_PINS
#include "../model_decoration_internal.hpp"
#include "../petri_replay_internal.hpp"
#endif

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <iostream>
#include <optional>
#include <sstream>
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

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

std::uint64_t fnv1a(const std::string& text) {
  std::uint64_t hash = 1469598103934665603ull;
  for (const unsigned char c : text) {
    hash ^= c;
    hash *= 1099511628211ull;
  }
  return hash;
}

std::string two_digits(unsigned value) {
  return (value < 10 ? "0" : "") + std::to_string(value);
}

// A random log: some traces start with a stretch of an earlier one, so the
// variants share prefixes. `odd_labels` writes a few labels as numbers.
struct RandomLog {
  std::vector<std::vector<std::string>> traces;
  minera::EventLog log;
};

RandomLog random_log(std::uint64_t seed, bool odd_labels) {
  Lcg rng{seed * 7919 + 17};
  const auto alphabet = 2 + rng.next(7);
  const auto count = 1 + rng.next(40);
  const auto longest = 1 + rng.next(10);
  RandomLog out;
  for (std::uint32_t t = 0; t < count; ++t) {
    std::vector<std::string> trace;
    const auto length = rng.next(longest + 1);
    if (!out.traces.empty() && rng.next(2)) {
      const auto& base = out.traces[rng.next(static_cast<std::uint32_t>(out.traces.size()))];
      trace.assign(base.begin(), base.begin() + rng.next(static_cast<std::uint32_t>(base.size()) + 1));
    }
    while (trace.size() < length) trace.push_back(std::string(1, static_cast<char>('a' + rng.next(alphabet))));
    if (rng.next(3) == 0) out.traces.push_back(trace);
    out.traces.push_back(std::move(trace));
  }
  std::ostringstream xes;
  xes << "<?xml version=\"1.0\"?><log>";
  unsigned second = 0;
  for (std::size_t t = 0; t < out.traces.size(); ++t) {
    xes << "<trace><string key=\"concept:name\" value=\"c" << t << "\"/>";
    for (const auto& activity : out.traces[t]) {
      ++second;
      xes << "<event>";
      const auto odd = odd_labels ? rng.next(10) : 99;
      if (odd == 0) {
        xes << "<int key=\"concept:name\" value=\"" << (activity[0] - 'a') << "\"/>";
      } else {
        xes << "<string key=\"concept:name\" value=\"" << activity << "\"/>";
      }
      xes << "<date key=\"time:timestamp\" value=\"2020-01-01T" << two_digits(second / 3600 % 24) << ':'
          << two_digits(second / 60 % 60) << ':' << two_digits(second % 60) << ".000+00:00\"/></event>";
    }
    xes << "</trace>";
  }
  xes << "</log>";
  std::istringstream in(xes.str());
  out.log = minera::import_xes_event_log(in, minera::XesImportOptions{});
  return out;
}

std::string dump(const minera::TransitionSystem& system) {
  std::string out;
  const auto put = [&](const minera::TransitionPayload& payload) {
    out += '[';
    for (const auto& value : payload) out += (value ? *value : std::string("<None>")) + '|';
    out += ']';
  };
  for (const auto& state : system.states()) {
    out += 'S' + std::to_string(state.id) + ' ';
    put(state.payload);
    put(state.name_order);
    out += std::to_string(state.start_count) + ',' + std::to_string(state.end_count) + ',' +
           (state.in_root ? 'r' : 'n') + ',' + std::to_string(state.incoming_occurrences.size()) + ',' +
           std::to_string(state.outgoing_occurrences.size());
    for (const auto index : state.incoming) out += " i" + std::to_string(index);
    for (const auto index : state.outgoing) out += " o" + std::to_string(index);
    out += '\n';
  }
  for (const auto& edge : system.transitions())
    out += 'T' + std::to_string(edge.source) + '>' + std::to_string(edge.target) + ' ' +
           (edge.label ? *edge.label : std::string("<None>")) + ' ' + std::to_string(edge.count) + ' ' +
           std::to_string(edge.occurrences.size()) + '\n';
  return out;
}

// Every setting's system (or its error) of one log, hashed together.
std::uint64_t transition_systems_hash(const minera::EventLog& log) {
  std::string all;
  for (const auto view : {minera::TransitionView::kSequence, minera::TransitionView::kSet,
                          minera::TransitionView::kMultiset})
    for (const std::int64_t window : {0, 1, 2, 3, -2})
      for (const auto direction : {minera::TransitionDirection::kForward, minera::TransitionDirection::kBackward}) {
        minera::TransitionSystemOptions options;
        options.view = view;
        options.window = window;
        options.direction = direction;
        options.include_data = window == 2;
        try {
          all += dump(minera::discover_transition_system(log, options));
        } catch (const std::exception& error) {
          all += std::string("error ") + error.what();
        }
        all += '\n';
      }
  return fnv1a(all);
}

// The round before's systems (MD_PRINT_PINS prints them).
const std::uint64_t kTransitionPins[40] = {
#include "test_review_md_pins.inc"
};

void transition_systems_unchanged() {
  for (std::uint64_t seed = 0; seed < 40; ++seed) {
    const auto random = random_log(seed, seed % 2 == 1);
    const auto hash = transition_systems_hash(random.log);
#ifdef MD_PRINT_PINS
    std::printf("  0x%016llxull,\n", static_cast<unsigned long long>(hash));
#else
    check(hash == kTransitionPins[seed], "transition systems of random log " + std::to_string(seed));
#endif
  }
}

#ifndef MD_PRINT_PINS
std::vector<minera::PetriNet> mined_nets(const minera::EventLog& log) {
  std::vector<minera::PetriNet> nets;
  try { nets.push_back(minera::discover_petri_net(log)); } catch (const std::exception&) {}
  try { nets.push_back(minera::to_petri_net(minera::discover_process_tree(log))); } catch (const std::exception&) {}
  try { nets.push_back(minera::to_petri_net(minera::discover_heuristics_net(log))); } catch (const std::exception&) {}
  try {
    nets.push_back(minera::to_petri_net(minera::discover_powl(log, minera::PowlDiscoveryOptions{})));
  } catch (const std::exception&) {}
  return nets;
}

// Each place's consumers, last arc first: an order the replay accepts that
// differs from the net's own.
minera::detail::PlaceOutgoingOrder reversed_consumers(const minera::PetriNet& net) {
  std::vector<std::vector<std::size_t>> order(net.place_count());
  for (std::size_t t = 0; t < net.transitions().size(); ++t) {
    const auto& transition = net.transitions()[t];
    for (std::size_t place = 0; place < net.place_count(); ++place) {
      const auto has = [&](const std::vector<std::size_t>& places) {
        return std::find(places.begin(), places.end(), place) != places.end();
      };
      if (has(transition.inputs) || has(transition.reset_inputs) || has(transition.inhibitor_inputs))
        order[place].push_back(t);
    }
  }
  for (auto& row : order) std::reverse(row.begin(), row.end());
  return order;
}

std::string number(double value) {
  char text[64];
  std::snprintf(text, sizeof text, "%a", value);
  return text;
}

// Everything check_conformance reports (or its error), under one of seven
// option sets.
std::string conformance_text(const minera::EventLog& log, const minera::PetriNet& net, int setting) {
  minera::TokenReplayOptions options;
  if (setting == 1) options.consider_activities_not_in_model_in_fitness = true;
  if (setting == 2) options.try_to_reach_final_marking_through_hidden = false;
  if (setting == 3) options.walk_through_hidden_transitions = false;
  if (setting == 4) options.consider_remaining_in_fitness = false;
  if (setting == 5) options.stop_immediately_unfit = true;
  if (setting == 6) options.variant = minera::TokenReplayVariant::kBackwards;
  try {
    const auto result = minera::check_conformance(log, net, options);
    std::string out = number(result.fitness) + ' ' + number(result.precision) + ' ' +
                      (result.precision_computed ? "p " : "- ") + number(result.generalization) + ' ' +
                      number(result.simplicity) + ' ' + std::to_string(result.fitting_traces) + ' ' +
                      std::to_string(result.trace_count) + ' ' + number(double(result.produced)) + ' ' +
                      number(double(result.consumed)) + ' ' + number(double(result.missing)) + ' ' +
                      number(double(result.remaining)) + '\n';
    for (const auto frequency : result.transition_frequencies) out += std::to_string(frequency) + ',';
    out += '\n';
    for (const auto& variant : result.variants) {
      for (const auto& activity : variant.activities) out += activity + '.';
      out += ' ' + std::to_string(variant.count) + ' ' + number(variant.fitness);
      for (const auto index : variant.null_activity_indices) out += " n" + std::to_string(index);
      out += ';';
    }
    return out;
  } catch (const std::exception& error) {
    return std::string("error ") + error.what();
  }
}

void firings_match_trace_by_trace() {
  std::size_t nets_checked = 0, fitting = 0, deviating = 0;
  for (std::uint64_t seed = 0; seed < 300; ++seed) {
    auto random = random_log(seed + 1000, false);
    Lcg rng{seed + 5};
    auto variants = random.traces;
    variants.push_back({});
    for (int k = 0; k < 12; ++k) {
      std::vector<std::string> variant;
      if (rng.next(2)) {
        const auto& base = random.traces[rng.next(static_cast<std::uint32_t>(random.traces.size()))];
        variant.assign(base.begin(), base.begin() + rng.next(static_cast<std::uint32_t>(base.size()) + 1));
      }
      const auto length = rng.next(9);
      while (variant.size() < length)
        variant.push_back(rng.next(6) ? std::string(1, static_cast<char>('a' + rng.next(8))) : std::string("zz"));
      variants.push_back(std::move(variant));
    }
    for (const auto& net : mined_nets(random.log)) {
      ++nets_checked;
      for (const bool reorder : {false, true}) {
        const auto order = reorder ? reversed_consumers(net) : std::nullopt;
        using Firings = std::vector<std::optional<std::vector<std::vector<std::size_t>>>>;
        std::string walked_error, by_trace_error;
        Firings walked, by_trace;
        try {
          walked = minera::detail::token_replay_firing_sequences(net, variants, {}, order);
        } catch (const std::exception& error) {
          walked_error = error.what();
        }
        try {
          const minera::detail::ScopedReplayPrefixWalk by_trace_only(false);
          by_trace = minera::detail::token_replay_firing_sequences(net, variants, {}, order);
        } catch (const std::exception& error) {
          by_trace_error = error.what();
        }
        check(walked == by_trace && walked_error == by_trace_error,
              "firings of random log " + std::to_string(seed) + (reorder ? " (reordered)" : ""));
        for (const auto& firing : walked) (firing ? fitting : deviating) += 1;
      }
      for (int setting = 0; setting < 7; ++setting) {
        const auto walked = conformance_text(random.log, net, setting);
        const minera::detail::ScopedReplayPrefixWalk by_variant_only(false);
        check(walked == conformance_text(random.log, net, setting),
              "check_conformance of random log " + std::to_string(seed) + " setting " + std::to_string(setting));
      }
    }
  }
  check(nets_checked > 900, "nets checked: " + std::to_string(nets_checked));
  check(fitting > 1000 && deviating > 1000,
        "both fitting and deviating variants: " + std::to_string(fitting) + " / " + std::to_string(deviating));
}

void cancelled_walk_raises() {
  const auto random = random_log(3, false);
  const auto nets = mined_nets(random.log);
  check(!nets.empty(), "a net to cancel on");
  // 64 distinct variants of four steps: more prefixes than the walk's
  // cancellation period, as there are more traces than the replay's.
  std::vector<std::vector<std::string>> variants;
  for (unsigned k = 0; k < 64; ++k)
    variants.push_back({std::string(1, static_cast<char>('a' + k % 4)), std::string(1, static_cast<char>('a' + k / 4 % 4)),
                        std::string(1, static_cast<char>('a' + k / 16)), "a"});
  const std::function<bool()> cancelled = [] { return true; };
  for (const auto& net : nets) {
    std::string walked, by_trace;
    try {
      (void)minera::token_replay_firing_sequences(net, variants, cancelled);
    } catch (const minera::OperationCancelled& error) {
      walked = error.what();
    }
    try {
      const minera::detail::ScopedReplayPrefixWalk by_trace_only(false);
      (void)minera::token_replay_firing_sequences(net, variants, cancelled);
    } catch (const minera::OperationCancelled& error) {
      by_trace = error.what();
    }
    check(!walked.empty() && walked == by_trace, "cancelled walk: '" + walked + "' vs '" + by_trace + "'");
  }
}
#endif

}  // namespace

int main() {
  transition_systems_unchanged();
#ifndef MD_PRINT_PINS
  firings_match_trace_by_trace();
  cancelled_walk_raises();
  if (failures != 0) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review MD tests passed\n";
#endif
  return 0;
}
