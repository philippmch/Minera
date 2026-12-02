#include "minera/playout.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <deque>
#include <limits>
#include <random>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "minera/cancellation.hpp"
#include "minera/random.hpp"
#include "minera/stochastic_map.hpp"
#include "minera/timestamp.hpp"

namespace minera {

namespace {

// The reference envelope of algo.simulation.playout.petri_net BASIC_PLAYOUT:
// accepted cases are "0", "1", ... and every event is one second after the
// previous one, counting on across cases from epoch 10,000,000.
constexpr double kReferencePlayoutEpoch = 10000000.0;

struct BasicPlayoutSetup {
  std::vector<std::uint32_t> initial_marking;
  std::vector<std::uint32_t> final_marking;
};

BasicPlayoutSetup basic_playout_setup(const PetriNet& net,
                                      const PlayoutOptions& options) {
  if (net.place_count() == 0 || net.source() >= net.place_count() ||
      net.sink() >= net.place_count()) {
    throw std::invalid_argument(
        "playout requires valid workflow source and sink places");
  }
  if (!std::isfinite(options.start) ||
      !std::isfinite(options.case_interval) ||
      !std::isfinite(options.event_interval)) {
    throw std::invalid_argument("playout timestamps must be finite");
  }
  if (options.case_interval < 0.0 || options.event_interval < 0.0) {
    throw std::invalid_argument("playout intervals must be non-negative");
  }
  const auto resolve = [&](const std::vector<std::uint32_t>& requested,
                           std::size_t boundary, const char* label) {
    if (!requested.empty() && requested.size() != net.place_count()) {
      throw std::invalid_argument(std::string("playout ") + label +
                                  " marking must match the place count");
    }
    std::vector<std::uint32_t> marking(net.place_count(), 0);
    if (requested.empty()) marking[boundary] = 1;
    else marking = requested;
    return marking;
  };
  return {resolve(options.initial_marking, net.source(), "initial"),
          resolve(options.final_marking, net.sink(), "final")};
}

// The sampling process the reference follows (validated by distribution, not
// draw for draw: the reference picks from a set of transition objects, whose
// order follows object identity):
//  - a case stops once it holds max_steps visible events;
//  - otherwise every enabled transition, a transition without input places
//    included, is equally likely, and in an accepted final marking (exact,
//    or covering it with fm_leq_accepted) "stop" is one more equally likely
//    option, so a case at the final marking with n enabled transitions stops
//    with probability 1/(n+1);
//  - a case with nothing enabled stops (deadlock).
// A case is accepted when it ends in an accepted final marking. Without
// add_only_if_fm_is_reached every case is kept; with it, rejected cases are
// discarded and sampling goes on until `traces` cases are accepted, unless
// none of the first `traces` attempts was accepted, in which case the log is
// empty (both as the reference does). Draws come from rng::PythonRandom.
template <class Emit>
void run_basic_playout(const PetriNet& net, const PlayoutOptions& options,
                       Emit&& emit) {
  const auto& transitions = net.transitions();
  const auto setup = basic_playout_setup(net, options);
  const auto& final_marking = setup.final_marking;
  const auto final_reached = [&](const std::vector<std::uint32_t>& marking) {
    if (marking == final_marking) return true;
    if (!options.fm_leq_accepted) return false;
    for (std::size_t place = 0; place < marking.size(); ++place)
      if (final_marking[place] > marking[place]) return false;
    return true;
  };
  // Safety bounds the reference does not have: it would spin forever on a
  // silent livelock or on an add_only request whose final marking is never
  // reached after a first success. Both raise instead of returning less.
  const std::size_t max_firings =
      options.max_firings_per_trace != 0
          ? options.max_firings_per_trace
          : std::max<std::size_t>(1000000, 1000 * (options.max_steps + 1));
  const std::size_t max_attempts =
      options.max_attempts != 0 ? options.max_attempts
                                : 10000 * options.traces + 10000;

  rng::PythonRandom random(options.seed);
  std::vector<std::uint32_t> marking;
  std::vector<std::size_t> enabled;
  std::vector<std::size_t> fired;
  std::size_t accepted = 0;
  std::size_t attempts = 0;
  while (accepted < options.traces) {
    if (options.add_only_if_fm_is_reached && accepted == 0 &&
        attempts >= options.traces)
      break;
    if (attempts >= max_attempts)
      throw std::runtime_error(
          "playout: " + std::to_string(attempts) + " cases generated, " +
          std::to_string(accepted) +
          " reached the final marking; raise max_attempts or check the "
          "final marking");
    ++attempts;
    marking = setup.initial_marking;
    fired.clear();
    std::size_t visible = 0;
    while (visible < options.max_steps) {
      enabled.clear();
      for (std::size_t t = 0; t < transitions.size(); ++t)
        if (petri_transition_enabled(transitions[t], marking))
          enabled.push_back(t);
      const bool can_stop = final_reached(marking);
      const std::size_t options_count = enabled.size() + (can_stop ? 1 : 0);
      if (options_count == 0) break;  // deadlock
      const auto pick = static_cast<std::size_t>(random.randbelow(options_count));
      if (pick == enabled.size()) break;  // stop in the final marking
      const auto& transition = transitions[enabled[pick]];
      fire_petri_transition(transition, marking);
      fired.push_back(enabled[pick]);
      if (!transition.silent()) ++visible;
      if (fired.size() >= max_firings)
        throw std::runtime_error(
            "playout: a case fired " + std::to_string(fired.size()) +
            " transitions with " + std::to_string(visible) +
            " visible events (silent livelock); raise max_firings_per_trace");
    }
    if (options.add_only_if_fm_is_reached && !final_reached(marking)) continue;
    emit(setup.initial_marking, fired);
    ++accepted;
  }
}

}  // namespace

EventLog playout(const PetriNet& net, const PlayoutOptions& options) {
  const auto& transitions = net.transitions();
  EventLog log;
  log.traces.reserve(options.traces);
  double clock = kReferencePlayoutEpoch;
  run_basic_playout(net, options, [&](const std::vector<std::uint32_t>&,
                                      const std::vector<std::size_t>& fired) {
    const auto index = log.traces.size();
    Trace trace;
    double now = clock;
    if (options.add_envelope) {
      trace.case_id = "case_" + std::to_string(index + 1);
      now = options.start + static_cast<double>(index) * options.case_interval;
    } else {
      trace.case_id = std::to_string(index);
    }
    for (const auto t : fired) {
      const auto& transition = transitions[t];
      if (transition.silent()) continue;
      Event event;
      event.case_id = trace.case_id;
      event.activity = net.activities()[*transition.activity];
      // pm4py's playouts name every visible firing, an empty label too (round HM).
      if (event.activity.empty()) event.activity_state = FirstClassAttributeState::kPresent;
      event.timestamp = format_timestamp(now);
      event.input_order = trace.events.size();
      trace.events.push_back(std::move(event));
      now += options.add_envelope ? options.event_interval : 1.0;
    }
    if (!options.add_envelope) clock = now;
    log.traces.push_back(std::move(trace));
  });
  return log;
}

PlayoutVisitedResult playout_visited(const PetriNet& net,
                                     const PlayoutOptions& options) {
  const auto& transitions = net.transitions();
  PlayoutVisitedResult result;
  result.traces.reserve(options.traces);
  run_basic_playout(net, options, [&](const std::vector<std::uint32_t>& initial,
                                      const std::vector<std::size_t>& fired) {
    PlayoutVisitedTrace visited;
    visited.reserve(fired.size() * 2 + 1);
    auto marking = initial;
    visited.push_back({PlayoutVisitedElementKind::MARKING, marking, 0});
    for (const auto t : fired) {
      fire_petri_transition(transitions[t], marking);
      visited.push_back({PlayoutVisitedElementKind::TRANSITION, {}, t});
      visited.push_back({PlayoutVisitedElementKind::MARKING, marking, 0});
    }
    result.traces.push_back(std::move(visited));
  });
  return result;
}

namespace {

void validate_stochastic_net(const PetriNet& net) {
  const auto places = net.place_count();
  if (places == 0 || net.source() >= places || net.sink() >= places)
    throw std::invalid_argument("stochastic playout net has invalid workflow places");
  for (const auto& transition : net.transitions()) {
    for (const auto place : transition.inputs)
      if (place >= places) throw std::invalid_argument("stochastic playout input place is invalid");
    for (const auto place : transition.outputs)
      if (place >= places) throw std::invalid_argument("stochastic playout output place is invalid");
    for (const auto place : transition.reset_inputs)
      if (place >= places) throw std::invalid_argument("stochastic playout reset place is invalid");
    for (const auto place : transition.inhibitor_inputs)
      if (place >= places) throw std::invalid_argument("stochastic playout inhibitor place is invalid");
    if (transition.activity && *transition.activity >= net.activities().size())
      throw std::invalid_argument("stochastic playout transition activity is invalid");
  }
}

std::vector<std::uint32_t> stochastic_marking(
    const PetriNet& net, const std::vector<std::uint32_t>& requested,
    std::size_t boundary, const char* label) {
  if (!requested.empty() && requested.size() != net.place_count())
    throw std::invalid_argument(std::string("stochastic playout ") + label +
                                " marking must match the place count");
  std::vector<std::uint32_t> marking(net.place_count(), 0);
  if (requested.empty()) marking[boundary] = 1;
  else marking = requested;
  return marking;
}

}  // namespace

namespace {

// A 64-bit glibc malloc chunk for a request of `bytes`.
std::size_t visited_allocation_bytes(std::size_t bytes) {
  if (bytes == 0) return 0;
  return std::max<std::size_t>(32, (bytes + 8 + 15) / 16 * 16);
}

EventLog stochastic_playout_impl(const PetriNet& net,
                                 const StochasticPlayoutOptions& options,
                                 PlayoutVisitedResult* visited_result) {
  const auto& transitions = net.transitions();
  const auto places = net.place_count();
  if (net.source() >= places || net.sink() >= places) {
    throw std::invalid_argument("Petri net source and sink must be valid places");
  }
  if (!std::isfinite(options.start) ||
      !std::isfinite(options.case_interval) ||
      !std::isfinite(options.event_interval)) {
    throw std::invalid_argument("stochastic playout timestamps must be finite");
  }
  if (options.case_interval < 0.0 || options.event_interval < 0.0) {
    throw std::invalid_argument(
        "stochastic playout intervals must be non-negative");
  }
  if (!options.transition_weights.empty() &&
      options.transition_weights.size() != transitions.size()) {
    throw std::invalid_argument(
        "transition_weights must be empty or match the transition count");
  }
  for (const double weight : options.transition_weights) {
    if (!std::isfinite(weight) || weight < 0.0) {
      throw std::invalid_argument(
          "transition_weights must be finite and non-negative");
    }
  }
  for (const auto& transition : transitions) {
    for (const auto place : transition.inputs) {
      if (place >= places) {
        throw std::invalid_argument("Petri transition input place is invalid");
      }
    }
    for (const auto place : transition.outputs) {
      if (place >= places) {
        throw std::invalid_argument("Petri transition output place is invalid");
      }
    }
    for (const auto place : transition.reset_inputs) {
      if (place >= places) throw std::invalid_argument("Petri transition reset place is invalid");
    }
    for (const auto place : transition.inhibitor_inputs) {
      if (place >= places) throw std::invalid_argument("Petri transition inhibitor place is invalid");
    }
    if (transition.activity && *transition.activity >= net.activities().size()) {
      throw std::invalid_argument("Petri transition activity is invalid");
    }
  }

  std::mt19937_64 engine(options.seed);
  EventLog log;
  // A visited-elements run returns no log, so it builds none.
  if (!visited_result) log.traces.reserve(options.traces);
  // Run-wide work bounds (unset by default): every firing counts, silent
  // ones included, and a visited-elements run counts its marking entries
  // and the bytes its buffers hold (playout_visited_bytes).
  std::size_t visited_bytes = 0;
  const auto charge_visited_bytes = [&](std::size_t bytes) {
    if (options.max_visited_bytes != 0 &&
        (bytes > options.max_visited_bytes ||
         visited_bytes > options.max_visited_bytes - bytes))
      throw std::length_error(
          "stochastic playout: the visited elements would hold more than " +
          std::to_string(options.max_visited_bytes) +
          " bytes; lower stochastic_traces or stochastic_max_steps");
    visited_bytes += bytes;
  };
  if (visited_result) {
    const auto& traces = visited_result->traces;
    if (options.traces > traces.max_size())
      throw std::length_error("stochastic playout: too many traces");
    charge_visited_bytes(
        visited_allocation_bytes(options.traces * sizeof(PlayoutVisitedTrace)));
    visited_result->traces.reserve(options.traces);
  }
  std::vector<std::uint64_t> marking(places, 0);
  const auto resolve_marking = [&](const std::vector<std::uint32_t>& requested,
                                   std::size_t boundary,
                                   const char* label) {
    if (!requested.empty() && requested.size() != places) {
      throw std::invalid_argument(std::string("stochastic playout ") + label +
                                  " marking must match the place count");
    }
    std::vector<std::uint64_t> result(places, 0);
    if (requested.empty()) {
      result[boundary] = 1;
    } else {
      std::copy(requested.begin(), requested.end(), result.begin());
    }
    return result;
  };
  const auto initial_marking =
      resolve_marking(options.initial_marking, net.source(), "initial");
  const auto final_marking =
      resolve_marking(options.final_marking, net.sink(), "final");
  std::vector<std::size_t> enabled;
  const auto is_final = [&](const std::vector<std::uint64_t>& candidate) {
    return candidate == final_marking;
  };
  std::size_t total_firings = 0;
  std::size_t visited_entries = 0;
  const auto count_visited_marking = [&] {
    visited_entries += places;
    if (options.max_visited_marking_entries != 0 &&
        visited_entries > options.max_visited_marking_entries)
      throw std::length_error(
          "stochastic playout: the visited elements would hold more than " +
          std::to_string(options.max_visited_marking_entries) +
          " marking entries; lower stochastic_traces or stochastic_max_steps");
  };
  CancellationCheck check_cancelled(options.cancelled, "stochastic playout cancelled");

  const auto marking_bytes = visited_allocation_bytes(places * sizeof(std::uint32_t));
  // Appends a visited element, growing the buffer itself so that the bytes
  // bound sees each allocation (old and new buffer both live) beforehand.
  const auto push_visited = [&](PlayoutVisitedTrace& visited,
                                PlayoutVisitedElement element) {
    if (visited.size() == visited.capacity()) {
      const auto capacity = visited.capacity();
      const auto grown = capacity < 8 ? std::size_t{8} : capacity * 2;
      if (grown > visited.max_size())
        throw std::length_error("stochastic playout: a visited trace is too long");
      const auto old_bytes = visited_allocation_bytes(capacity * sizeof(PlayoutVisitedElement));
      charge_visited_bytes(visited_allocation_bytes(grown * sizeof(PlayoutVisitedElement)));
      visited.reserve(grown);
      visited_bytes -= old_bytes;
    }
    visited.push_back(std::move(element));
  };
  const auto visited_marking = [&] {
    count_visited_marking();
    charge_visited_bytes(marking_bytes);
    PlayoutVisitedElement element;
    element.kind = PlayoutVisitedElementKind::MARKING;
    element.marking.reserve(marking.size());
    for (const auto value : marking) {
      if (value > std::numeric_limits<std::uint32_t>::max())
        throw std::invalid_argument(
            "stochastic visited marking exceeds uint32 range");
      element.marking.push_back(static_cast<std::uint32_t>(value));
    }
    return element;
  };

  for (std::size_t c = 0; c < options.traces; ++c) {
    Trace trace;
    if (!visited_result) trace.case_id = "case_" + std::to_string(c + 1);
    PlayoutVisitedTrace visited;
    double now = options.start + static_cast<double>(c) * options.case_interval;
    marking = initial_marking;
    if (visited_result) push_visited(visited, visited_marking());

    // The reference stochastic playout (observed by distribution): a case
    // stops once it holds max_steps visible events (silent firings do not
    // count); otherwise enabled transitions are drawn by weight (1.0 when
    // the map lacks one, uniformly when every weight is zero), and in the
    // final marking "stop" is one more option of weight 1.0, so a case there
    // with one enabled transition of weight w stops with probability
    // 1 / (1 + w); a case with nothing enabled stops.
    std::size_t visible = 0;
    std::size_t firings = 0;
    while (visible < options.max_steps) {
      check_cancelled();
      enabled.clear();
      for (std::size_t t = 0; t < transitions.size(); ++t) {
        const auto& transition = transitions[t];
        // Input-less transitions are always enabled, as in the reference.
        if (!petri_transition_enabled(transition, marking)) continue;
        enabled.push_back(t);
      }
      const bool can_stop = options.stop_at_final && is_final(marking);
      if (enabled.empty()) break;

      const auto weight_of = [&](std::size_t t) {
        return options.transition_weights.empty() ? 1.0 : options.transition_weights[t];
      };
      double maximum = can_stop ? 1.0 : 0.0;
      for (const auto t : enabled) maximum = std::max(maximum, weight_of(t));
      std::size_t pick = 0;
      if (!(maximum > 0.0)) {
        pick = rng::below(engine, enabled.size());
      } else {
        // Scaled by the largest weight so huge weights cannot overflow.
        std::vector<double> weights;
        weights.reserve(enabled.size() + 1);
        for (const auto t : enabled) weights.push_back(weight_of(t) / maximum);
        if (can_stop) weights.push_back(1.0 / maximum);
        pick = rng::weighted_index(engine, weights);
      }
      if (pick == enabled.size()) break;  // stop in the final marking
      const auto selected = enabled[pick];

      const auto& fired = transitions[selected];
      if (options.max_total_firings != 0 && ++total_firings > options.max_total_firings)
        throw std::length_error(
            "stochastic playout: the run would fire more than " +
            std::to_string(options.max_total_firings) +
            " transitions (silent ones included); lower stochastic_traces or "
            "stochastic_max_steps, or check the net for silent loops");
      fire_petri_transition(fired, marking);
      if (!fired.silent()) ++visible;
      // A safety bound the reference does not have (it would spin forever
      // on a silent livelock), as for the basic playout.
      if (++firings >= std::max<std::size_t>(1000000, 1000 * (options.max_steps + 1)))
        throw std::runtime_error(
            "stochastic playout: a case fired " + std::to_string(firings) +
            " transitions with " + std::to_string(visible) +
            " visible events (silent livelock)");
      if (visited_result) {
        push_visited(visited, {PlayoutVisitedElementKind::TRANSITION, {}, selected});
        push_visited(visited, visited_marking());
      } else if (!fired.silent()) {
        Event event;
        event.case_id = trace.case_id;
        event.activity = net.activities()[*fired.activity];
        // pm4py's playouts name every visible firing, an empty label too (round HM).
        if (event.activity.empty()) event.activity_state = FirstClassAttributeState::kPresent;
        event.timestamp = format_timestamp(now);
        event.input_order = trace.events.size();
        trace.events.push_back(std::move(event));
        now += options.event_interval;
      }
    }

    if (visited_result) visited_result->traces.push_back(std::move(visited));
    else log.traces.push_back(std::move(trace));
  }
  return log;
}

// The key a log's first-class activity (or timestamp) projection was read
// from: the first event that records one. Empty when no event does, so the
// replay keeps its standard key.
std::string source_log_first_class_key(const EventLog& log, bool activity) {
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) {
      const auto& source_key =
          activity ? event.activity_source_key : event.timestamp_source_key;
      if (!source_key.empty()) return source_key;
      const auto& attribute =
          activity ? event.activity_attribute : event.timestamp_attribute;
      if (attribute)
        return attribute->first_class_source_key.empty()
                   ? attribute->key
                   : attribute->first_class_source_key;
    }
  return {};
}

}  // namespace

EventLog stochastic_playout(const PetriNet& net,
                            const StochasticPlayoutOptions& options) {
  return stochastic_playout_impl(net, options, nullptr);
}

std::size_t playout_visited_bytes(const PlayoutVisitedResult& result) {
  std::size_t bytes = visited_allocation_bytes(
      result.traces.capacity() * sizeof(PlayoutVisitedTrace));
  for (const auto& trace : result.traces) {
    bytes += visited_allocation_bytes(trace.capacity() * sizeof(PlayoutVisitedElement));
    for (const auto& element : trace)
      bytes += visited_allocation_bytes(element.marking.capacity() * sizeof(std::uint32_t));
  }
  return bytes;
}

PlayoutVisitedResult stochastic_playout_visited(
    const PetriNet& net, const StochasticPlayoutOptions& options) {
  PlayoutVisitedResult result;
  (void)stochastic_playout_impl(net, options, &result);
  return result;
}

PlayoutVisitedResult stochastic_playout_visited(
    const PetriNet& net, const EventLog& source_log,
    const StochasticPlayoutOptions& options) {
  auto fitted = options;
  if (fitted.transition_weights.empty())
    fitted.transition_weights =
        fit_stochastic_transition_weights(net, source_log, options);
  return stochastic_playout_visited(net, fitted);
}

std::vector<double> fit_stochastic_transition_weights(
    const PetriNet& net, const EventLog& source_log,
    const StochasticPlayoutOptions& options) {
  validate_stochastic_net(net);
  if (source_log.traces.empty())
    return std::vector<double>(net.transitions().size(), 1.0);
  if (options.fitting_max_states == 0)
    throw std::invalid_argument(
        "source-log fitting state bound must be positive");

  const auto initial = stochastic_marking(
      net, options.initial_marking, net.source(), "initial");
  const auto final = stochastic_marking(
      net, options.final_marking, net.sink(), "final");
  // The reference stochastic playout fits its map with
  // get_map_from_log_and_net on the playout markings; the weights are that
  // map's activation/enabling ratios (see fit_stochastic_map_with_report),
  // and a transition the map lacks keeps weight 1.0, as the reference
  // playout treats it.
  StochasticMapFitOptions fit;
  fit.fit_timing = false;
  // The reference fitter reads the activity under the key it is given, and
  // the source log's key is the one its importer or selectors recorded (a
  // CSV "activity" column or a custom selector), not always concept:name.
  if (!options.fitting_activity_attribute.empty())
    fit.replay.activity_attribute = options.fitting_activity_attribute;
  else if (auto key = source_log_first_class_key(source_log, true); !key.empty())
    fit.replay.activity_attribute = std::move(key);
  if (auto key = source_log_first_class_key(source_log, false); !key.empty())
    fit.replay.timestamp_attribute = std::move(key);
  fit.replay.initial_marking.assign(initial.begin(), initial.end());
  fit.replay.final_marking.assign(final.begin(), final.end());
  fit.replay.place_outgoing_transition_order = options.fitting_place_outgoing_transition_order;
  StochasticPlayoutOptions::FittingSource source;
  if (options.fitting_source) source = options.fitting_source(fit.replay);
  fit.activation_sequences = source.activation_sequences;
  const auto fitted = fit_stochastic_map_with_report(source.log ? *source.log : source_log, net, fit);
  std::vector<double> weights(net.transitions().size(), 1.0);
  for (const auto& record : fitted.map.transitions)
    weights.at(record.transition) = record.activation_weight;
  return weights;
}

std::vector<double> fit_stochastic_transition_weights(
    const PetriNet& net, const EventLog& source_log) {
  return fit_stochastic_transition_weights(net, source_log,
                                            StochasticPlayoutOptions{});
}

EventLog stochastic_playout_fitted(
    const PetriNet& net, const EventLog& source_log,
    const StochasticPlayoutOptions& options) {
  auto fitted = options;
  if (fitted.transition_weights.empty()) {
    fitted.transition_weights =
        fit_stochastic_transition_weights(net, source_log, options);
  }
  return stochastic_playout(net, fitted);
}

EventLog stochastic_playout(
    const PetriNet& net, const EventLog& source_log,
    const StochasticPlayoutOptions& options) {
  return stochastic_playout_fitted(net, source_log, options);
}

namespace {

// One breadth-first search state: a reachable marking and the visible trace
// that led to it. Two silent routings of the same trace share a state.
struct EnumerationState {
  std::vector<std::uint32_t> marking;
  std::vector<std::size_t> events;  // fired visible transitions, in order
  std::vector<std::size_t> fired;   // all fired transitions for element output
  PlayoutVisitedTrace elements;
  std::unordered_map<std::string, std::size_t> marking_occurrences;
};

std::string marking_key(const std::vector<std::uint32_t>& marking) {
  std::string key;
  key.reserve(marking.size() * 2);
  for (const auto tokens : marking) {
    key += std::to_string(tokens);
    key += ',';
  }
  return key;
}

std::string state_key(const EnumerationState& state, bool include_path) {
  std::string key;
  key.reserve(state.marking.size() * 2 + state.events.size() * 2 +
              (include_path ? state.fired.size() * 2 : 0));
  key += marking_key(state.marking);
  key += '|';
  for (const auto transition : state.events) {
    key += std::to_string(transition);
    key += ',';
  }
  if (include_path) {
    key += '|';
    for (const auto transition : state.fired) {
      key += std::to_string(transition);
      key += ',';
    }
  }
  return key;
}

std::size_t rounded_branching_limit(double cap, std::mt19937_64& engine) {
  if (cap <= 0.0) return 0;
  const auto integral = std::floor(cap);
  auto limit = integral >=
                       static_cast<double>(std::numeric_limits<std::size_t>::max())
                   ? std::numeric_limits<std::size_t>::max()
                   : static_cast<std::size_t>(integral);
  if (cap - integral > 0.0 &&
      rng::unit(engine) < cap - integral &&
      limit != std::numeric_limits<std::size_t>::max())
    ++limit;
  return limit;
}

void sample_enabled(std::vector<std::size_t>& enabled, double cap,
                    std::mt19937_64& engine) {
  if (cap <= 0.0 || enabled.empty()) return;
  const auto limit = rounded_branching_limit(cap, engine);
  if (limit >= enabled.size()) return;
  rng::shuffle(enabled.begin(), enabled.end(), engine);
  enabled.resize(limit);
}

}  // namespace

EventLog extensive_playout_impl(const PetriNet& net,
                                const ExtensivePlayoutOptions& options,
                                PlayoutVisitedResult* visited_result) {
  const auto& transitions = net.transitions();
  if (net.place_count() == 0 || net.source() >= net.place_count() ||
      net.sink() >= net.place_count()) {
    throw std::invalid_argument(
        "extensive playout requires valid workflow source and sink places");
  }
  const auto resolve_marking = [&](const std::vector<std::uint32_t>& requested,
                                   std::size_t boundary,
                                   const char* label) {
    if (!requested.empty() && requested.size() != net.place_count()) {
      throw std::invalid_argument(std::string("extensive playout ") + label +
                                  " marking must match the place count");
    }
    std::vector<std::uint32_t> marking(net.place_count(), 0);
    if (requested.empty()) {
      marking[boundary] = 1;
    } else {
      marking = requested;
    }
    return marking;
  };
  const auto initial_marking =
      resolve_marking(options.initial_marking, net.source(), "initial");
  const auto final_marking =
      resolve_marking(options.final_marking, net.sink(), "final");
  if (!std::isfinite(options.branching_factor_transitions) ||
      options.branching_factor_transitions < 0.0) {
    throw std::invalid_argument(
        "extensive playout branching factor must be finite and non-negative");
  }
  if (options.max_marking_occ && *options.max_marking_occ == 0) {
    throw std::invalid_argument(
        "extensive playout max_marking_occ must be positive when supplied");
  }
  std::mt19937_64 engine(options.seed);
  const bool include_elements = visited_result != nullptr;
  const bool track_marking_occurrences = options.max_marking_occ.has_value();
  const bool track_path = include_elements || track_marking_occurrences;

  const auto is_final = [&](const std::vector<std::uint32_t>& marking) {
    return marking == final_marking;
  };

  EventLog log;
  // Distinct traces are distinct label sequences: two transitions sharing a
  // label (possible in an imported net) must not yield the same case twice.
  std::unordered_set<std::string> emitted;
  const auto emit = [&](const std::vector<std::size_t>& events) {
    std::string labels;
    for (const auto transition : events) {
      labels += std::to_string(*transitions[transition].activity);
      labels += ',';
    }
    if (!emitted.insert(std::move(labels)).second) return;
    Trace trace;
    trace.case_id = "case_" + std::to_string(log.traces.size() + 1);
    double now = options.start +
                 static_cast<double>(log.traces.size()) * options.case_interval;
    for (const auto transition : events) {
      Event event;
      event.case_id = trace.case_id;
      event.activity = net.activities()[*transitions[transition].activity];
      // pm4py's playouts name every visible firing, an empty label too (round HM).
      if (event.activity.empty()) event.activity_state = FirstClassAttributeState::kPresent;
      event.timestamp = format_timestamp(now);
      event.input_order = trace.events.size();
      trace.events.push_back(std::move(event));
      now += options.event_interval;
    }
    log.traces.push_back(std::move(trace));
  };

  std::deque<EnumerationState> queue;
  std::unordered_set<std::string> visited;

  EnumerationState initial;
  initial.marking = initial_marking;
  if (include_elements) {
    initial.elements.push_back(
        {PlayoutVisitedElementKind::MARKING, initial.marking, 0});
  }
  if (track_marking_occurrences) {
    initial.marking_occurrences.emplace(marking_key(initial.marking), 1);
  }
  visited.insert(state_key(initial, track_path));
  if (is_final(initial.marking)) {
    emit(initial.events);  // degenerate net
    if (include_elements) visited_result->traces.push_back(initial.elements);
  }
  queue.push_back(std::move(initial));

  while (!queue.empty() && log.traces.size() < options.max_traces &&
         visited.size() < options.max_states) {
    const auto state = std::move(queue.front());
    queue.pop_front();

    std::vector<std::size_t> enabled;
    for (std::size_t t = 0; t < transitions.size(); ++t) {
      const auto& transition = transitions[t];
      // A transition without input places is always enabled, as in the
      // reference's semantics (alpha nets have such transitions).
      if (!transition.silent() && state.events.size() >= options.max_length) {
        continue;  // would exceed the visible-length bound
      }
      if (!petri_transition_enabled(transition, state.marking)) continue;
      enabled.push_back(t);
    }
    sample_enabled(enabled, options.branching_factor_transitions, engine);
    for (const auto t : enabled) {
      const auto& transition = transitions[t];

      EnumerationState next;
      next.marking = state.marking;
      fire_petri_transition(transition, next.marking);
      next.events = state.events;
      if (!transition.silent()) next.events.push_back(t);
      if (track_path) {
        next.fired = state.fired;
        next.fired.push_back(t);
      }
      if (include_elements) {
        next.elements = state.elements;
        next.elements.push_back(
            {PlayoutVisitedElementKind::TRANSITION, {}, t});
        next.elements.push_back(
            {PlayoutVisitedElementKind::MARKING, next.marking, 0});
      }
      if (track_marking_occurrences) {
        next.marking_occurrences = state.marking_occurrences;
        const auto key = marking_key(next.marking);
        const auto occurrence = ++next.marking_occurrences[key];
        if (options.max_marking_occ &&
            occurrence > *options.max_marking_occ) {
          continue;
        }
      }

      if (!visited.insert(state_key(next, track_path)).second) continue;
      if (is_final(next.marking)) {
        emit(next.events);
        if (include_elements) visited_result->traces.push_back(next.elements);
        if (log.traces.size() >= options.max_traces) break;
      }
      queue.push_back(std::move(next));
    }
  }

  if (include_elements && !queue.empty()) {
    visited_result->trace_limit_reached =
        log.traces.size() >= options.max_traces;
    visited_result->state_limit_reached =
        visited.size() >= options.max_states;
    visited_result->truncated = visited_result->trace_limit_reached ||
                                visited_result->state_limit_reached;
  }

  return log;
}

EventLog extensive_playout(const PetriNet& net,
                           const ExtensivePlayoutOptions& options) {
  return extensive_playout_impl(net, options, nullptr);
}

PlayoutVisitedResult extensive_playout_visited(
    const PetriNet& net, const ExtensivePlayoutOptions& options) {
  PlayoutVisitedResult result;
  (void)extensive_playout_impl(net, options, &result);
  return result;
}

}  // namespace minera
