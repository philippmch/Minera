#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "minera/conformance.hpp"
#include "minera/event_log.hpp"
#include "minera/petri_net.hpp"
#include "minera/stochastic_map.hpp"

namespace minera {

// Duration families use a common, compact parameter record.  The first value
// is the fixed value/mean for deterministic and exponential durations, the
// mean for normal durations, the lower bound for uniform durations, and the
// shape for lognormal/gamma durations.  Secondary and tertiary values carry
// the remaining parameters described on MonteCarloDuration below.
enum class MonteCarloDurationDistribution {
  kDeterministic,
  kExponential,
  kConstant0,
  kImmediate,
  kNormal,
  kUniform,
  kLogNormal,
  kGamma,

  // Spelling aliases retained for callers that use the conventional camel
  // case form of the lognormal family name.
  kLognormal = kLogNormal,
  kConstantZero = kConstant0,

  // Readable aliases for callers that mirror wire-level names.
  DETERMINISTIC = kDeterministic,
  EXPONENTIAL = kExponential,
  CONSTANT0 = kConstant0,
  IMMEDIATE = kImmediate,
  NORMAL = kNormal,
  UNIFORM = kUniform,
  LOGNORMAL = kLogNormal,
  GAMMA = kGamma,
};

struct MonteCarloDuration {
  MonteCarloDurationDistribution distribution =
      MonteCarloDurationDistribution::kDeterministic;
  // Seconds for a deterministic value, scale for an exponential value, mean
  // for a normal value, lower bound for a uniform value, or shape for a
  // lognormal/gamma value. Constant-zero and immediate durations ignore it.
  double value_seconds = 1.0;
  // Exponential: optional signed location (default zero). Positive-scale
  // draws condition on nonnegative service time; zero scale returns location
  // and requires it to be nonnegative. value_seconds retains its scale/mean
  // meaning for existing callers that omit this location.
  // Normal: standard deviation (must be non-negative); signed means are
  // allowed with positive deviation. Samples condition on nonnegative values.
  // Uniform: interval width/scale (must be non-negative). A negative lower
  // bound requires a positive upper bound; samples condition on [0, upper].
  // Lognormal/gamma: signed location; positive-scale draws condition on
  // nonnegative service time. Zero scale requires a nonnegative location.
  double secondary_seconds = 0.0;
  // Lognormal/gamma: nonnegative scale; zero returns the location. Shape
  // remains positive, including zero-scale laws. Unused by other distributions.
  double tertiary_seconds = 0.0;
};

struct MonteCarloOptions {
  // Number of independent cases to schedule. Zero is rejected because the
  // public result requires at least one nonempty visible trace.
  std::size_t simulations = 100;
  // Every case is inserted into the virtual scheduler at this interval. The
  // two names are wire-compatible aliases; at most one may be supplied.
  // A missing value is inferred from a source log, or is 60 seconds for a
  // net-only simulation.
  std::optional<double> case_arrival_ratio;
  std::optional<double> case_arrival_seconds;
  // Attribute selectors used when fitting from a source log and when adding
  // aliases to generated events. Canonical names use the first-class fields.
  std::string activity_key = "concept:name";
  std::string timestamp_key = "time:timestamp";
  // Empty markings resolve to one token on the net source/sink. Non-empty
  // markings must have one entry per place.
  std::vector<std::uint32_t> initial_marking;
  std::vector<std::uint32_t> final_marking;
  // A case cannot fire more than this many transitions, including silent
  // transitions.  This bounds unsound nets and zero-duration loops.
  std::size_t max_steps = 1000;
  std::uint64_t seed = 1;
  // When set, choices and service times draw from the numpy legacy global
  // generator seeded with this value, in the reference's order: per firing
  // one uniform through numpy's weighted choice over the enabled transitions,
  // then the service time, redrawn while it is negative. seed is then unused.
  std::optional<std::uint32_t> numpy_legacy_seed;
  // Order of the enabled transitions handed to that weighted choice, as
  // transition indices (the reference passes Python set order, which follows
  // object identity). Transitions left out follow in index order.
  std::vector<std::size_t> numpy_choice_order;
  // Timestamp of the first case arrival, in Unix epoch seconds.
  double start = 1000000.0;
  // A missing duration vector uses this deterministic service time.
  double default_duration_seconds = 1.0;
  // Transition weights are indexed by PetriNet::transitions().  An empty
  // vector uses map weights when supplied, otherwise uniform choice. Finite
  // signed weights are normalized by the sum over currently enabled
  // transitions. A zero sum selects uniformly; a nonfinite sum or negative
  // normalized probability is rejected when that enabled set is reached.
  std::vector<double> transition_weights;
  // A missing duration entry uses default_duration_seconds.  When supplied,
  // this vector must contain one entry per transition.
  std::vector<MonteCarloDuration> transition_durations;
  // Output places reserve resources before input timing is updated. A firing
  // completes at max(nominal service finish, reserved resource availability).
  // A missing entry uses default_resources_per_place. Zero resolves to one.
  std::map<std::size_t, std::size_t> resources_per_place;
  std::size_t default_resources_per_place = 1;
  // Controls the legacy elapsed-time vector. Public visible-event duration
  // diagnostics and interval records are returned regardless of this flag.
  bool enable_diagnostics = true;
  // Stop a case when its marking covers every token required by final_marking.
  // When false, the case continues until max_steps or a deadlock.
  bool stop_at_final = true;
  // Optional distribution used only when fitting missing durations from a
  // source event log. Explicit transition_durations take precedence.
  std::optional<MonteCarloDurationDistribution> force_distribution;
  // Optional sparse transition map. Missing records use weight 1 and an
  // immediate duration; explicit vectors take precedence over map records.
  std::optional<StochasticMap> stochastic_map;
  // The replay implementation used to derive fitted weights and token timing.
  TokenReplayVariant token_replay_variant = TokenReplayVariant::kForward;
  // Compatibility controls retained for callers of the timed simulator.
  // They are validated but intentionally inert in this bounded implementation.
  std::size_t diagnostic_interval = 32;
  double small_scale_factor = 864000.0;
  double max_thread_execution_time = 60.0;
  // Model IDs used by automatic stochastic-map fitting. Explicit maps or
  // both explicit vectors bypass fitting and ignore these names.
  std::vector<std::string> place_names;
  std::vector<std::string> transition_names;
  // Marking key membership is used by both fitting and simulation, including
  // explicit zero-token keys. Empty vectors infer membership from positive
  // counts. Positive counts require keys when membership is supplied.
  std::vector<bool> initial_marking_keys;
  std::vector<bool> final_marking_keys;
  // Polled while fitting and simulating (the server sets it to notice a
  // client that disconnected); once it returns true the call throws
  // OperationCancelled (minera/cancellation.hpp) and returns nothing. Unset
  // never cancels, and a run that is not cancelled is unchanged.
  std::function<bool()> cancelled;
  // Each place's consumers in the order automatic fitting's silent path
  // search follows them (TokenReplayOptions::place_outgoing_transition_order);
  // unset follows the net. Fitting-only, like the names above. The server
  // fits a cached POWL net on its named replay copy with that copy's order
  // (round GG).
  std::optional<std::vector<std::vector<std::size_t>>> place_outgoing_transition_order;
  // Fitting-only: StochasticMapFitOptions::falsy_labels (round HM).
  std::vector<std::string> falsy_labels;
  // Fitting-only (round IC): given the fit's replay options, the log the map
  // is fitted from (null: the simulation log) and its
  // StochasticMapFitOptions::activation_sequences (pm4py's map of an XES
  // upload's frame). Unset: the simulation log is fitted as usual.
  struct FitSource {
    std::shared_ptr<const EventLog> log;
    std::shared_ptr<const std::vector<std::vector<std::size_t>>> activation_sequences;
  };
  std::function<FitSource(const TokenReplayOptions&)> fit_source;
};

struct MonteCarloDiagnostics {
  std::size_t simulated_cases = 0;
  std::size_t completed_cases = 0;
  std::size_t deadlocked_cases = 0;
  std::size_t step_limited_cases = 0;
  double case_arrival_seconds = 0.0;
  double total_cases_seconds = 0.0;
  double median_case_execution_seconds = 0.0;
  std::vector<double> case_execution_seconds;

  // Names used by the simulation-result contract. The *_seconds fields above
  // remain the compatibility spelling used by existing callers.
  double case_arrival_ratio = 0.0;
  double total_cases_time = 0.0;
  double median_cases_ex_time = 0.0;
  std::vector<double> cases_ex_time;
};

struct MonteCarloInterval {
  double start = 0.0;
  double end = 0.0;
  friend bool operator==(const MonteCarloInterval&, const MonteCarloInterval&) =
      default;
};

struct MonteCarloPlaceIntervalTree {
  std::size_t place_index = 0;
  std::vector<MonteCarloInterval> intervals;
  friend bool operator==(const MonteCarloPlaceIntervalTree&,
                         const MonteCarloPlaceIntervalTree&) = default;
};

struct MonteCarloTransitionIntervalTree {
  std::size_t transition_index = 0;
  std::vector<MonteCarloInterval> intervals;
  friend bool operator==(const MonteCarloTransitionIntervalTree&,
                         const MonteCarloTransitionIntervalTree&) = default;
};

struct MonteCarloResult {
  EventLog log;
  MonteCarloDiagnostics diagnostics;
  // One deterministic interval tree is returned for every net place and
  // transition, including trees with no intervals. Records are ordered by
  // place/transition index and then by interval start/end.
  std::vector<MonteCarloPlaceIntervalTree> output_places_interval_trees;
  std::vector<MonteCarloTransitionIntervalTree>
      output_transitions_interval_trees;
};

// Fits optional transition weights and service durations from a source log.
// Shared token replay derives activation/enabling weights and causal token
// timing samples, then fits the selected or automatic distribution. Explicit
// maps and vectors retain their precedence.
[[nodiscard]] MonteCarloOptions fit_monte_carlo_options(
    const EventLog& input_log, const PetriNet& net,
    const MonteCarloOptions& options = {});

// Runs a bounded, seeded virtual-time simulation of a workflow net.  Cases
// share output-place resource pools, but each case owns its marking.  The
// overload taking an input log fits missing transition weights and durations
// before running the same scheduler.
[[nodiscard]] MonteCarloResult monte_carlo(
    const PetriNet& net, const MonteCarloOptions& options = {});

[[nodiscard]] MonteCarloResult monte_carlo(
    const EventLog& input_log, const PetriNet& net,
    const MonteCarloOptions& options = {});

// Serializes the bounded simulation result for JSON adapters. The generated
// payload contains the selected variant, log counts, and diagnostics; event
// details remain available through the EventLog returned by monte_carlo().
[[nodiscard]] std::string monte_carlo_json(const MonteCarloResult& result);

}  // namespace minera
