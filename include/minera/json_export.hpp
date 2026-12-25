#pragma once

#include <functional>
#include <ostream>
#include <string>
#include <string_view>
#include <vector>

#include "minera/conformance.hpp"
#include "minera/evaluation.hpp"
#include "minera/correlation_miner.hpp"
#include "minera/declare.hpp"
#include "minera/decision_table.hpp"
#include "minera/decision_mining.hpp"
#include "minera/dfg_playout.hpp"
#include "minera/dfg_variants.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/event_data.hpp"
#include "minera/event_log.hpp"
#include "minera/eventually_follows.hpp"
#include "minera/footprints.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/model_decoration.hpp"
#include "minera/minimum_self_distance.hpp"
#include "minera/log_skeleton.hpp"
#include "minera/performance.hpp"
#include "minera/performance_spectrum.hpp"
#include "minera/batches.hpp"
#include "minera/chaotic_activities.hpp"
#include "minera/attribute_statistics.hpp"
#include "minera/attribute_distribution.hpp"
#include "minera/attribute_kde.hpp"
#include "minera/boundary_activities.hpp"
#include "minera/case_arrival.hpp"
#include "minera/case_statistics.hpp"
#include "minera/cycle_time.hpp"
#include "minera/petri_net.hpp"
#include "minera/pnml.hpp"
#include "minera/stochastic_petri.hpp"
#include "minera/playout.hpp"
#include "minera/powl.hpp"
#include "minera/process_tree.hpp"
#include "minera/process_tree_playout.hpp"
#include "minera/resource_analysis.hpp"
#include "minera/temporal_profile.hpp"
#include "minera/transition_system.hpp"
#include "minera/variant_statistics.hpp"
#include "minera/dfg_alignment.hpp"
#include "minera/edit_distance_alignment.hpp"
#include "minera/process_tree_alignment.hpp"
#include "minera/decomposed_alignment.hpp"
#include "minera/petri_anti_alignment.hpp"
#include "minera/petri_multi_alignment.hpp"
#include "minera/process_tree_reduction.hpp"
#include "minera/petri_net_reduction.hpp"
#include "minera/petri_usage_comparison.hpp"
#include "minera/concept_drift.hpp"
#include "minera/log_to_target.hpp"
#include "minera/trie.hpp"
#include "minera/interval_tree.hpp"
#include "minera/case_relations.hpp"
#include "minera/random_tree.hpp"
#include "minera/log_to_features.hpp"
#include "minera/embeddings.hpp"
#include "minera/label_splitting.hpp"
#include "minera/ilp_miner.hpp"
#include "minera/genetic_miner.hpp"
#include "minera/trace_variant_query.hpp"
#include "minera/pripel.hpp"
#include "minera/organizational_mining.hpp"
#include "minera/network_analysis.hpp"
#include "minera/overlap.hpp"
#include "minera/passed_time.hpp"
#include "minera/service_time.hpp"
#include "minera/rework.hpp"
#include "minera/resource_profiles.hpp"
#include "minera/role_discovery.hpp"
#include "minera/local_diagnostics.hpp"

namespace minera {
// Serialize one exact footprint against the supplied activity registry,
// retaining the native variant's absent fields and indexed relations.
[[nodiscard]] std::string footprint_json(
    const Footprint& footprint, const DirectlyFollowsGraph& graph);

// Opt-in serialization of supplied metadata; no discovery or naming rules.
// Throws std::invalid_argument for duplicate IDs/marking places, invalid node
// references, same-kind arcs or recursively non-finite property doubles.
// Names, arc occurrences, sparse explicit zeros and null labels are preserved.
// JSON integer tokens do not tag native signed/unsigned variants; finite double
// tokens retain their float family and sign of zero. Strings are escaped bytes,
// not decoded or UTF-8 validated. Property keys must be strings.
[[nodiscard]] std::string petri_net_presentation_json(
    const PetriNetPresentation& presentation);

// Standalone per-trace token replay without discovery or aggregate analysis.
[[nodiscard]] std::string token_replay_traces_json(
    const std::vector<TokenReplayTraceDiagnostics>& traces,
    TokenReplayVariant variant = TokenReplayVariant::kForward);

// Tagged object codec preserves tuple/list/set, object dictionary keys, exact
// integers, declared floats and source/generated Trace references in JSON.
[[nodiscard]] std::string token_replay_result_json(const TokenReplayResult& result);
// Exact four-field public token-fitness projection, including float hex and
// the integer-zero log fitness of empty/nonpositive aggregate denominators.
[[nodiscard]] std::string token_replay_fitness_result_json(const ReplayFitnessResult& result);
// Exact typed scalar projections and the complete public composite dictionary.
[[nodiscard]] std::string token_precision_result_json(const PrecisionResult& result);
[[nodiscard]] std::string token_generalization_result_json(const GeneralizationResult& result);
[[nodiscard]] std::string simplicity_arc_degree_result_json(const SimplicityResult& result);
[[nodiscard]] std::string composite_evaluation_result_json(const CompositeEvaluationResult& result);

// Serializes an analysis (the imported event log plus its discovered
// directly-follows graph) into the JSON document consumed by the frontend.
// When `tree` is non-null its process tree is embedded under "process_tree";
// when `net` is non-null the Alpha Miner's Petri net is embedded under
// "petri_net"; when `heuristics` is non-null the Heuristic Miner's dependency
// graph is embedded under "heuristics_net"; when `conformance` is non-null each
// model's conformance is embedded under "conformance", keyed by miner id, with
// a "token_replay" and an "alignments" result per miner. When `performance` is
// non-null the time perspective (per-edge waiting times and case throughput) is
// embedded under "performance"; when `resources` is non-null the handover-of-
// work network is embedded under "resources". When `variant_durations` is
// non-null its entries (aligned to `graph.variants()` order) add a "duration"
// object to each emitted variant — the variant's case-throughput statistics.
// When `eventually_follows` is non-null the eventually-follows graph is
// embedded under "eventually_follows", shaped like "edges".
// When `decisions` is non-null the decision-mining result is embedded under
// "decisions". When both `net` and `petri_decoration` are non-null the net's
// replay decoration (transition firing counts and place waiting times, indices
// matching "petri_net") is embedded under "petri_net_decoration". When
// `spectrum` is non-null the performance spectrum (the pattern and one
// instants row per observation) is embedded under "performance_spectrum".
// The inductive and heuristic models' workflow nets travel the same way the
// alpha net does: when `inductive_net` / `heuristic_petri` are non-null they
// are embedded under "inductive_petri_net" / "heuristic_petri_net", each with
// its replay decoration under the matching "..._decoration" key when given —
// so every miner's model can be drawn (and annotated) as a Petri net, not
// just exported as one.
// When `temporal_profile` is non-null its entries are embedded under
// "temporal_profile", with source and target activity ids resolved against
// the directly-follows graph.
// When `powl` is non-null it is embedded recursively under "powl". Its
// converted workflow net and replay decoration use "powl_petri_net" and
// "powl_petri_net_decoration", matching the other discovered miners.
// `log_skeleton` and `log_skeleton_conformance` add the classic declarative
// constraint model and one diagnostic result per trace.
void write_analysis_json(std::ostream& out,
                         std::string_view dataset,
                         const EventLog& event_log,
                         const DirectlyFollowsGraph& graph,
                         const ProcessTree* tree = nullptr,
                         const PetriNet* net = nullptr,
                         const HeuristicsNet* heuristics = nullptr,
                         const std::vector<ModelConformance>* conformance = nullptr,
                         const PerformanceMetrics* performance = nullptr,
                         const ResourceNetwork* resources = nullptr,
                         const std::vector<DurationStats>* variant_durations = nullptr,
                         const std::vector<EventuallyFollowsEdge>* eventually_follows = nullptr,
                         const DecisionMiningResult* decisions = nullptr,
                         const ModelDecoration* petri_decoration = nullptr,
                         const PerformanceSpectrum* spectrum = nullptr,
                         const PetriNet* inductive_net = nullptr,
                         const ModelDecoration* inductive_decoration = nullptr,
                         const PetriNet* heuristic_petri = nullptr,
                         const ModelDecoration* heuristic_decoration = nullptr,
                         const TemporalProfile* temporal_profile = nullptr,
                         const MinimumSelfDistances* minimum_self_distances = nullptr,
                         const TransitionSystem* transition_system = nullptr,
                         const PowlNode* powl = nullptr,
                         const PetriNet* powl_petri = nullptr,
                         const ModelDecoration* powl_decoration = nullptr,
                         const LogSkeletonModel* log_skeleton = nullptr,
                         const std::vector<LogSkeletonConformance>*
                             log_skeleton_conformance = nullptr,
                         const DeclareModel* declare = nullptr,
                         const std::vector<DeclareConformance>*
                             declare_conformance = nullptr,
                         const FootprintsAnalysis* footprints = nullptr,
                         const DfgVariantsAnalysis* dfg_variants = nullptr,
                         const CorrelationVariantsAnalysis*
                             correlation_mining = nullptr,
                         const BatchDiscovery* batch_discovery = nullptr,
                         const DfgAlignmentLogResult* dfg_alignment = nullptr,
                         const std::vector<EditDistanceAlignment>* edit_distance = nullptr,
                         bool edit_anti = false,
                         const DfgAlignmentProjection* dfg_projection = nullptr,
                         const EventLog* dfg_projected_log = nullptr,
                         const EventLog* edit_projected_log = nullptr,
                         const ProcessTreeAlignmentResult* process_tree_alignment = nullptr,
                         const DecomposedAlignmentResult* decomposed_alignment = nullptr,
                         const PetriAntiAlignmentResult* petri_anti_alignment = nullptr,
                         const PetriMultiAlignmentResult* petri_multi_alignment = nullptr,
                         const ProcessTree* reduced_process_tree = nullptr,
                         std::size_t reduced_trace_index = 0,
                         const std::vector<ModelEvaluation>* evaluation = nullptr,
                         const EmdResult* earth_movers_distance = nullptr,
                         const IntervalEventOverlapCounts*
                             interval_event_overlap_counts = nullptr,
                         const CaseOverlapCounts* case_overlap_counts = nullptr,
                         const ConcurrentActivityOverlapResult*
                             concurrent_activity_overlap = nullptr,
                         const DecisionTablesResult* decision_tables = nullptr,
                         MinimumSelfDistanceVariant minimum_self_distance_variant =
                             MinimumSelfDistanceVariant::kLog,
                         const std::vector<EditDistanceTypedAlignment>*
                             typed_edit_distance = nullptr);

[[nodiscard]] std::string analysis_json(
    std::string_view dataset,
    const EventLog& event_log,
    const DirectlyFollowsGraph& graph,
    const ProcessTree* tree = nullptr,
    const PetriNet* net = nullptr,
    const HeuristicsNet* heuristics = nullptr,
    const std::vector<ModelConformance>* conformance = nullptr,
    const PerformanceMetrics* performance = nullptr,
    const ResourceNetwork* resources = nullptr,
    const std::vector<DurationStats>* variant_durations = nullptr,
    const std::vector<EventuallyFollowsEdge>* eventually_follows = nullptr,
    const DecisionMiningResult* decisions = nullptr,
    const ModelDecoration* petri_decoration = nullptr,
    const PerformanceSpectrum* spectrum = nullptr,
    const PetriNet* inductive_net = nullptr,
    const ModelDecoration* inductive_decoration = nullptr,
    const PetriNet* heuristic_petri = nullptr,
    const ModelDecoration* heuristic_decoration = nullptr,
    const TemporalProfile* temporal_profile = nullptr,
    const MinimumSelfDistances* minimum_self_distances = nullptr,
    const TransitionSystem* transition_system = nullptr,
    const PowlNode* powl = nullptr,
    const PetriNet* powl_petri = nullptr,
    const ModelDecoration* powl_decoration = nullptr,
    const LogSkeletonModel* log_skeleton = nullptr,
    const std::vector<LogSkeletonConformance>* log_skeleton_conformance =
        nullptr,
    const DeclareModel* declare = nullptr,
    const std::vector<DeclareConformance>* declare_conformance = nullptr,
    const FootprintsAnalysis* footprints = nullptr,
    const DfgVariantsAnalysis* dfg_variants = nullptr,
    const CorrelationVariantsAnalysis* correlation_mining = nullptr,
    const BatchDiscovery* batch_discovery = nullptr,
    const DfgAlignmentLogResult* dfg_alignment = nullptr,
    const std::vector<EditDistanceAlignment>* edit_distance = nullptr,
    bool edit_anti = false,
    const DfgAlignmentProjection* dfg_projection = nullptr,
    const EventLog* dfg_projected_log = nullptr,
    const EventLog* edit_projected_log = nullptr,
    const ProcessTreeAlignmentResult* process_tree_alignment = nullptr,
    const DecomposedAlignmentResult* decomposed_alignment = nullptr,
    const PetriAntiAlignmentResult* petri_anti_alignment = nullptr,
    const PetriMultiAlignmentResult* petri_multi_alignment = nullptr,
    const ProcessTree* reduced_process_tree = nullptr,
    std::size_t reduced_trace_index = 0,
    const std::vector<ModelEvaluation>* evaluation = nullptr,
    const EmdResult* earth_movers_distance = nullptr,
    const IntervalEventOverlapCounts* interval_event_overlap_counts = nullptr,
    const CaseOverlapCounts* case_overlap_counts = nullptr,
    const ConcurrentActivityOverlapResult* concurrent_activity_overlap = nullptr,
    const DecisionTablesResult* decision_tables = nullptr,
    MinimumSelfDistanceVariant minimum_self_distance_variant =
        MinimumSelfDistanceVariant::kLog,
    const std::vector<EditDistanceTypedAlignment>* typed_edit_distance = nullptr);

[[nodiscard]] std::string replay_fitness_json(
    const ReplayFitnessResult& result,
    const DirectlyFollowsGraph* graph = nullptr);
[[nodiscard]] std::string precision_json(
    const PrecisionResult& result,
    const DirectlyFollowsGraph* graph = nullptr);
[[nodiscard]] std::string generalization_json(
    const GeneralizationResult& result);
[[nodiscard]] std::string simplicity_json(
    const SimplicityResult& result);
[[nodiscard]] std::string emd_json(const EmdResult& result);
[[nodiscard]] std::string model_evaluation_json(
    const ModelEvaluation& result,
    const DirectlyFollowsGraph* graph = nullptr);

[[nodiscard]] std::string process_tree_alignment_json(
    const ProcessTreeAlignmentResult& result);

[[nodiscard]] std::string decomposed_alignment_json(
    const DecomposedAlignmentResult& result);
[[nodiscard]] std::string petri_anti_alignment_json(
    const PetriAntiAlignmentResult& result);
[[nodiscard]] std::string petri_multi_alignment_json(
    const PetriMultiAlignmentResult& result);
[[nodiscard]] std::string process_tree_reduction_json(
    const ProcessTree& result, const DirectlyFollowsGraph& graph,
    std::size_t trace_index);

[[nodiscard]] std::string dfg_alignment_json(
    const DfgAlignmentLogResult& result,
    const DfgAlignmentProjection* projection = nullptr,
    const EventLog* projected_log = nullptr);

// Serializes the deterministic sequence/count result returned by classic DFG
// playout when variant output is requested.
[[nodiscard]] std::string dfg_playout_json(const DfgPlayoutResult& result);

[[nodiscard]] std::string edit_distance_json(
    const std::vector<EditDistanceAlignment>& result,
    bool anti_alignment = false,
    const EventLog* projected_log = nullptr);
[[nodiscard]] std::string typed_edit_distance_json(
    const std::vector<EditDistanceTypedAlignment>& result,
    bool anti_alignment = false,
    const EventLog* projected_log = nullptr);

// Serializes a decision-mining result — per decision point, the branch
// frequencies and the mined rule tree — as one standalone object: the same
// shape embedded under "decisions", for the server's on-demand endpoint.
[[nodiscard]] std::string decisions_json(const DecisionMiningResult& decisions);

// Serializes a single alignment result (the object the frontend reads as one
// model's `alignments`), for the server's on-demand alignment endpoint.
[[nodiscard]] std::string alignment_json(const AlignmentResult& alignment,
                                         const DirectlyFollowsGraph& graph);
// Explicit precision leaves the legacy serializer unchanged while allowing
// standalone inspections to round-trip the native floating-point values.
[[nodiscard]] std::string alignment_json(const AlignmentResult& alignment,
                                         const DirectlyFollowsGraph& graph,
                                         int float_precision);
// The same alignment with its moves and steps named by position in
// "move_list" and "step_list" (the server's by_reference=true).
[[nodiscard]] std::string alignment_reference_json(const AlignmentResult& alignment,
                                                   const DirectlyFollowsGraph& graph);

// The analysis' "batch_discovery" section in short form (/api/discover-timing's
// batches_only=true): a group names its activity by "activity_label" alone,
// and a batch's "events" are five numbers each (start, complete, position in
// "cases", trace index, event index). The event ids of the table variants are
// not in it.
[[nodiscard]] std::string batch_discovery_json(const BatchDiscovery& discovery);

// Serializes the conformance of an imported (user-supplied) model for the
// server's model-checking endpoint: `model` holds the same object written per
// miner under "conformance", and `activities` re-sends the id registry, which
// may have grown — the imported net can name activities the log never shows,
// so the frontend needs the extended registry to label them.
[[nodiscard]] std::string imported_model_json(const ModelConformance& model,
                                              const DirectlyFollowsGraph& graph);

[[nodiscard]] std::string petri_usage_comparison_json(
    const PetriUsageComparison& result);
[[nodiscard]] std::string petri_net_reduction_json(
    const PetriNetReductionResult& result);
[[nodiscard]] std::string pnml_document_json(const PnmlDocument& document);
// Standalone tree transport with its own activity registry and local leaf IDs.
[[nodiscard]] std::string process_tree_json(const ProcessTree& tree);
[[nodiscard]] std::string serialize_playout_visited_json(
    const PetriNet& net, const PlayoutVisitedResult& result);
[[nodiscard]] std::string serialize_stochastic_playout_visited_json(
    const PetriNet& net, const PlayoutVisitedResult& result);
// The exact size of serialize_stochastic_playout_visited_json's document,
// counted without building it.
[[nodiscard]] std::size_t stochastic_playout_visited_json_bytes(
    const PetriNet& net, const PlayoutVisitedResult& result);
[[nodiscard]] std::string serialize_extensive_playout_visited_json(
    const PetriNet& net, const PlayoutVisitedResult& result);
[[nodiscard]] std::string serialize_stochastic_petri_json(
    const StochasticPetriResult& result);
[[nodiscard]] std::string serialize_stochastic_petri_distribution_json(
    const StochasticPetriDistributionResult& result);
[[nodiscard]] std::string serialize_process_tree_playout_json(
    const ProcessTreePlayoutResult& result);

[[nodiscard]] std::string concept_drift_json(const ConceptDriftResult& result);
[[nodiscard]] std::string log_to_target_json(const LogToTargetResult& result);
[[nodiscard]] std::string log_to_features_json(const LogToFeaturesResult& result);
[[nodiscard]] std::string serialize_embeddings_json(
    const EmbeddingResult& result);
[[nodiscard]] std::string serialize_embedding_similarity_json(
    std::string_view target_text, const EmbeddingResult& result,
    const std::vector<EmbeddingSimilarity>& matches, std::size_t top_k);
[[nodiscard]] std::string label_splitting_json(const LabelSplittingResult& result);
[[nodiscard]] std::string trie_json(const TrieModel& result);
[[nodiscard]] std::string interval_tree_json(
    const std::vector<OpenPathInterval>& result);
[[nodiscard]] std::string interval_tree_json(
    const IntervalTreeQueryResult& result);
[[nodiscard]] std::string case_relations_json(
    const EventLog& result,
    CaseRelationsVariant variant = CaseRelationsVariant::kPandas);
// CSV case-relation merges retain their rectangular source table alongside a
// faithful EventLog projection where the table carries the standard case
// glue.  The explicit options overload keeps the merge selectors and output
// variant together without changing the legacy EventLog overload above.
[[nodiscard]] std::string case_relations_json(
    const EventTable& result,
    const CaseRelationsOptions& options = {});
// The same native projection used by case_relations_json, exposed for typed
// XES handoff without reparsing the inspection JSON. May reject a table that
// cannot be represented as an EventLog; its full table remains available.
[[nodiscard]] EventLog case_relations_projected_log(
    const EventTable& result, const CaseRelationsOptions& options = {});
// The one-argument overload is the legacy BASIC serializer. Pass the
// variant explicitly for PT-and-log results.
[[nodiscard]] std::string random_tree_json(const ProcessTree& result);
[[nodiscard]] std::string random_tree_json(const ProcessTree& result,
                                            RandomTreeVariant variant);
[[nodiscard]] std::string random_tree_json(
    const std::vector<ProcessTree>& results, RandomTreeVariant variant,
    const std::vector<std::string>& activities = {});

// Standalone deterministic JSON for the classic bounded ILP miner.
[[nodiscard]] std::string ilp_miner_json(const ILPMinerResult& result);

// Standalone deterministic JSON for the bounded classic genetic miner.
[[nodiscard]] std::string genetic_miner_json(const GeneticMinerResult& result);

// Standalone deterministic JSON for trace-variant query anonymization.
[[nodiscard]] std::string trace_variant_query_json(
    const TraceVariantQueryResult& result);

// Standalone deterministic JSON for PRIPEL-style contextual anonymization.
[[nodiscard]] std::string pripel_json(const PripelResult& result);
// The same text in parts, for one too large to be held whole (round NZ); false
// once `write` takes no more.
bool write_pripel_json(const PripelResult& result, const std::function<bool(std::string_view)>& write);
// The released cases by the place of their path among the different paths, in
// place of the log with every event (see trace_variant_query_json with cases).
[[nodiscard]] std::string pripel_cases_json(const PripelResult& result);
// One case of a log, as pripel_json and its like write it.
[[nodiscard]] std::string projected_trace_json(const Trace& trace);
[[nodiscard]] std::string chaotic_activities_json(
    const ChaoticActivitiesResult& result);
[[nodiscard]] std::string passed_time_json(const PassedTimeResult& result);
[[nodiscard]] std::string service_time_json(const ServiceTimeResult& result);
[[nodiscard]] std::string rework_json(const ReworkResult& result);
[[nodiscard]] std::string cycle_time_json(const CycleTimeResult& result);
[[nodiscard]] std::string case_arrival_json(const CaseArrivalResult& result);
[[nodiscard]] std::string case_statistics_json(
    const CaseStatisticsResult& result);
[[nodiscard]] std::string attribute_statistics_json(
    const AttributeStatisticsResult& result);
[[nodiscard]] std::string attribute_distribution_json(
    const AttributeDistributionResult& result);
[[nodiscard]] std::string attribute_kde_json(const AttributeKdeResult& result);
[[nodiscard]] std::string boundary_activities_json(
    const BoundaryActivitiesResult& result);
[[nodiscard]] std::string activity_position_summary_json(
    const ActivityPositionSummary& result);
[[nodiscard]] std::string variant_statistics_json(
    const VariantStatisticsResult& result);
[[nodiscard]] std::string temporal_conformance_json(
    const TemporalConformanceResult& result);
[[nodiscard]] std::string organizational_sna_json(
    const OrganizationalSnaResult& result);
[[nodiscard]] std::string network_analysis_json(
    const NetworkAnalysisResult& result);
[[nodiscard]] std::string resource_profiles_json(
    const ResourceProfilesResult& result);
[[nodiscard]] std::string role_discovery_json(const RoleDiscoveryResult& result);
[[nodiscard]] std::string local_diagnostics_json(const LocalDiagnosticsResult& result);

}  // namespace minera
