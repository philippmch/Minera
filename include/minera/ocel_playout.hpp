#pragma once

#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "minera/ocel.hpp"

namespace minera {

enum class OcpnEventBinding {
  // Keep one emitted event for every object-local firing. This is the legacy
  // projection and remains the default for source compatibility.
  kIndependent,
  // Coalesce firings with the same activity and local firing index into one
  // event, retaining every participating object relation.
  kSharedActivity,
  // Fire one transition per bound object slot in one global event.  This is
  // the synchronized object-centric search; it uses the activity slot map on
  // OcpnGraph and keeps the exact object relations of every binding.
  kSynchronized,
  // The reference EXTENSIVE playout (ocpn_reference_playout.hpp and
  // oc_causal_net_reference_playout.hpp): one object per type unless objects
  // are given, every complete sequence up to max_bindings_per_activity,
  // reference event ids and timestamps. Native-only controls (markings,
  // branching factors, max_states, seed and the timestamp layout) are
  // rejected in this mode.
  kReference,
  INDEPENDENT = kIndependent,
  SHARED_ACTIVITY = kSharedActivity,
  SYNCHRONIZED = kSynchronized,
  REFERENCE = kReference,
};

[[nodiscard]] const char* ocpn_event_binding_name(OcpnEventBinding binding);

struct OcpnPlayoutOptions {
  // Maximum number of firings of any visible activity in one object trace.
  // The extensive search is bounded by this value and by max_states.
  std::size_t max_bindings_per_activity = 2;
  // Optional branching caps. Zero means unlimited; fractional caps are
  // stochastically rounded for each state or per-object trace choice. The
  // synchronized path applies both caps directly, while legacy independent
  // and shared modes use deterministic derived seeds for their expansions.
  double branching_factor_transitions = 0.0;
  double branching_factor_bindings = 0.0;
  // Causal-net-only cap on enabled activity branches. Zero is unlimited;
  // ordinary object-centric Petri-net playout ignores this field.
  double branching_factor_activities = 0.0;
  std::size_t max_traces = 100;
  std::size_t max_states = 200000;
  // Optional object ids per object type. Missing types receive one synthetic
  // id named <type>_1.
  std::map<std::string, std::vector<std::string>> objects;
  // Optional explicit per-type markers. Each vector is applied to every
  // selected object of that type and must match that net's place count.
  // Omitted types use the net's designated source/sink workflow markers.
  std::map<std::string, std::vector<std::uint32_t>> initial_markings;
  std::map<std::string, std::vector<std::uint32_t>> final_markings;
  bool objects_unique_per_trace = false;
  OcpnEventBinding event_binding = OcpnEventBinding::kIndependent;
  // Return only reachability metadata or include binding sequences in the
  // result envelope.  The regular Ocel API remains available for callers
  // that do not request either diagnostic mode.
  bool exists_trace = false;
  bool return_sequences = false;
  // Include complete visible traces with the concrete transition fired for
  // every bound object. This remains independent of the legacy sequence
  // projection and is useful when duplicate visible labels exist in a net.
  bool return_traces = false;
  std::uint64_t seed = 1;
  double start = 1767225600.0;
  double case_interval = 60.0;
  double event_interval = 1.0;
  // Round OJ: how long the reference playout may search for every sequence.
  // Past it, it returns the first ones it has reached
  // (OcpnPlayoutResult::partial_sequences). Without any, the causal net's
  // throws and the Petri net's (round OK) returns an empty log. Zero keeps
  // their own limit, past which they always throw.
  double within_seconds = 0.0;
};

struct OcpnBinding {
  std::string activity;
  std::vector<std::pair<std::string, std::string>> objects;
};

struct OcpnFiredTransition {
  std::string object_type;
  std::string object_id;
  std::size_t transition_index = 0;
};

struct OcpnTraceEvent {
  std::string activity;
  std::vector<std::pair<std::string, std::string>> objects;
  std::vector<OcpnFiredTransition> transitions;
};

struct OcpnPlayoutResult {
  Ocel log;
  std::vector<std::vector<OcpnBinding>> sequences;
  std::vector<std::vector<OcpnTraceEvent>> traces;
  bool exists_trace_requested = false;
  bool return_sequences_requested = false;
  bool return_traces_requested = false;
  bool trace_exists = false;
  // How many sequences the log holds where these are only the first ones.
  std::size_t partial_sequences = 0;
  // How many runs were drawn at random because the search found none (sample_runs).
  std::size_t sampled_runs = 0;
  // Round OL: the first event of each drawn run, by its place in log.events.
  // Empty once the events stand in the order of the times pace_ocel_playout
  // gave them; times_from_log says that it did.
  std::vector<std::size_t> run_starts;
  bool times_from_log = false;
};

// Round OL: what a drawn run takes from the log its model comes from.
struct OcelRunShape {
  // How many objects of a type the events of an activity involve: number of
  // objects -> number of events, by activity and type. Events without an
  // object of the type are not counted.
  std::map<std::pair<std::string, std::string>, std::map<std::size_t, std::size_t>> objects_per_event;
  // Types whose objects take each of their steps more than twice (customers,
  // employees): they take part in what others do.
  std::set<std::string> repeating;
};
[[nodiscard]] OcelRunShape ocel_run_shape(const Ocel& log);

// Enumerates bounded traces of each object-type workflow net and combines the
// object traces into deterministic OCEL event/object/relation records. This is
// the native extensive object-centric playout adapter.
[[nodiscard]] Ocel ocpn_extensive_playout(
    const OcpnGraph& graph, const OcpnPlayoutOptions& options = {});

[[nodiscard]] OcpnPlayoutResult ocpn_extensive_playout_result(
    const OcpnGraph& graph, const OcpnPlayoutOptions& options = {});

// Round OK: up to `runs` runs drawn at random (fewer once they have 10,000
// events; sampled_runs says how many), for models whose complete sequences
// are out of reach (a log of six object types already has none, or more than
// can be searched). In every run one object of each type ("<type>_<run>")
// follows a random run through its own type's net, and objects whose next step
// is the same activity take it together, in one event: an activity waits while
// another type of the run still has it ahead. A type that repeats its steps
// (customers, employees) takes part in the others' events instead. Uses seed,
// start, case_interval and event_interval of the options.
// Round OL: with a `shape` a run has as many objects of a type as the log's
// events of the type's first activity (up to 20), they share their steps, and
// an activity that mostly involves one of them has an event for each. The
// objects of a type are then numbered through all runs. `most_events` is how
// many events are enough.
[[nodiscard]] OcpnPlayoutResult ocpn_sampled_playout_result(
    const OcpnGraph& graph, const OcpnPlayoutOptions& options, std::size_t runs,
    const OcelRunShape* shape = nullptr, std::size_t most_events = 10'000);

// Round OL: gives a simulated log the pace of the log its model comes from.
// Runs begin as far apart as the log's objects do, and between two steps of an
// object lies a wait drawn from those the log has there, of the kind of object
// that takes part in the fewest events. No event comes before what its objects
// did before; the events are put in the order of their times. False, and
// nothing changed, where the log has no readable times or none of the steps.
bool pace_ocel_playout(OcpnPlayoutResult& simulated, const Ocel& log, std::uint64_t seed);

// Throws when options carry controls that only the native bindings use
// (event_binding = kReference takes max_bindings_per_activity, max_traces,
// objects_unique_per_trace and the result switches only).
void validate_reference_playout_controls(const OcpnPlayoutOptions& options);

[[nodiscard]] std::string serialize_ocpn_playout_json(const Ocel& log);
[[nodiscard]] std::string serialize_ocpn_playout_json(
    const Ocel& log, OcpnEventBinding binding);
[[nodiscard]] std::string serialize_ocpn_playout_json(
    const OcpnPlayoutResult& result, OcpnEventBinding binding);

}  // namespace minera
