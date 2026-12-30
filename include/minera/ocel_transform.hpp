#pragma once

#include <cstddef>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "minera/event_log.hpp"
#include "minera/ocel.hpp"

namespace minera {

enum class OcelSplitVariant {
  kConnectedComponents,
  kAncestorsDescendants,
};

enum class OcelEnrichmentGraph {
  kInteraction,
  kDescendants,
  kInheritance,
  kCobirth,
  kCodeath,
  INTERACTION = kInteraction,
  DESCENDANTS = kDescendants,
  INHERITANCE = kInheritance,
  COBIRTH = kCobirth,
  CODEATH = kCodeath,
};

struct OcelEnrichmentOptions {
  // Each selected graph is materialized as O2O rows exactly as the reference
  // pm4py.ocel_o2o_enrichment does: interaction in both orientations, the
  // other graphs once, and "object_inheritance_graph" carrying the
  // descendants edges (reference quirk). Computed rows are appended after the
  // original O2O rows, which keep order and multiplicity. The corrected
  // inheritance relation stays available via discover_ocel_object_graph.
  // Defaults enable the complete graph family.
  bool include_interaction = true;
  bool include_descendants = true;
  bool include_inheritance = true;
  bool include_cobirth = true;
  bool include_codeath = true;
  // Qualify every related event with creation, other, or termination while
  // preserving the original qualifier when no lifecycle position exists.
  bool include_lifecycle_qualifiers = true;
};

[[nodiscard]] Ocel enrich_ocel(
    const Ocel& log, const OcelEnrichmentOptions& options = {});

// Public OCEL 2.0 graph computation: return a copy with computed O2O rows
// appended. Null selection includes all five graphs; an empty selection adds
// none, and unknown names are ignored. Existing rows retain order/multiplicity.
// Only interaction emits both orientations. E2O qualifiers are unchanged.
// Computed rows use deterministic native ordering instead of hash-set order.
[[nodiscard]] Ocel compute_ocel20(
    const Ocel& log,
    const std::optional<std::vector<std::string>>& included_graphs = std::nullopt);

[[nodiscard]] std::string serialize_ocel_enrichment_json(
    const Ocel& log, const OcelEnrichmentOptions& options = {});

// Direct object-graph discovery exposes the five deterministic graph
// relations used by OCEL enrichment without materializing synthetic O2O
// records.  Undirected relations are returned once in lexical pair order;
// directed relations retain their source/target orientation.  object_ids
// includes isolated declared objects so callers can render complete graphs.
struct OcelObjectGraph {
  OcelEnrichmentGraph graph = OcelEnrichmentGraph::kInteraction;
  std::vector<std::string> object_ids;
  std::vector<std::pair<std::string, std::string>> edges;
};

[[nodiscard]] OcelObjectGraph discover_ocel_object_graph(
    const Ocel& log, OcelEnrichmentGraph graph);

[[nodiscard]] std::string serialize_ocel_object_graph_json(
    const OcelObjectGraph& graph);

// A heterogeneous graph keeps event, object, and optional object-change
// records as typed nodes, with relation edges retained in input order.
struct OcelGraphNode {
  std::string id;
  std::string type;
  std::string activity;
  std::string timestamp;
  std::string object_type;
  std::string object_id;
  std::string field;
  std::vector<OcelAttribute> attributes;
  std::optional<OcelValue> value;
};

struct OcelGraphEdge {
  std::string source;
  std::string target;
  std::string type;
  std::string qualifier;
  std::string object;
  // Round EW: an int or float qualifier prints as a number; round EX: a
  // bool one as a bool.
  OcelQualifierKind qualifier_kind = OcelQualifierKind::kStr;
};

struct OcelHeterogeneousGraphOptions {
  bool include_df = true;
  bool include_object_changes = true;
};

struct OcelHeterogeneousGraph {
  bool include_df = true;
  bool include_object_changes = true;
  std::vector<OcelGraphNode> nodes;
  std::vector<OcelGraphEdge> edges;
};

[[nodiscard]] OcelHeterogeneousGraph discover_ocel_heterogeneous_graph(
    const Ocel& log,
    const OcelHeterogeneousGraphOptions& options = {});

[[nodiscard]] std::string serialize_ocel_heterogeneous_graph_json(
    const OcelHeterogeneousGraph& graph);

struct OcelFlattenOptions {
  // Required object type.  An all-whitespace value is invalid; an unknown
  // non-empty type produces an empty EventLog.
  std::string object_type;
  // Optional selectors, as pm4py's flattening parameters: the named column
  // of the merged frame (an event attribute, ocel:eid, ocel:timestamp,
  // ocel:activity, or a "case:"-prefixed object column) is renamed
  // concept:name / time:timestamp, and the canonical activity and time keep
  // their ocel:activity / ocel:timestamp columns (round FE).  Empty
  // selectors use the canonical columns.
  std::string event_activity_attribute;
  std::string event_timestamp_attribute;
  // Round PW: an object attribute whose value changes (Ocel::object_changes) stands on each event, with the value it has
  // by then, not on the case with the value it began with; one that is set once stands on the case.  pm4py's flattening
  // keeps the first values alone, which are the default.
  bool values_over_time = false;
  // Round LM-C313: with what the objects of the other types say of each case: people as the events' resource, the one
  // customer of an order with their attributes, how many items it has and whose they are (see ocel_related.hpp).
  // pm4py's flattening drops them all, which is the default.
  bool related_objects = false;
};

// The object attributes that change, as JSON: for each type and attribute how many objects have a value, how many of them
// more than one, how often a value gave way to another and which three values most of them end with.
[[nodiscard]] std::string changing_values_json(const Ocel& log);

// Projects one OCEL object type into a conventional event log.  Referenced
// objects of the selected type become traces, and each event-object relation
// remains one event occurrence, including duplicates.  The source event
// order is the primary output order, with object-table order and relation
// order as stable tie-breakers.  Event and object scalar attributes are
// retained with their native scalar kinds; selected object fields retain
// their original keys in Trace attributes.
[[nodiscard]] EventLog flatten_ocel_to_event_log(
    const Ocel& log, const OcelFlattenOptions& options);

[[nodiscard]] EventLog flatten_ocel_to_event_log(
    const Ocel& log, std::string_view object_type);

// The XES text of that event log, its times with their nanoseconds as pm4py
// writes a flattened frame.  Written a few traces at a time, on several
// threads: the event log as a whole can take more memory than the log it is
// projected from (round OI).
[[nodiscard]] std::string flatten_ocel_to_xes(const Ocel& log, const OcelFlattenOptions& options,
                                              std::string_view name);

struct OcelSplitOptions {
  OcelSplitVariant variant = OcelSplitVariant::kConnectedComponents;
  // Required for the ancestors/descendants variant. Objects of this type are
  // used as the central objects of the returned projections.
  std::string object_type;
  std::size_t max_objects = std::numeric_limits<std::size_t>::max();
  // The connected-components variant can optionally remove nodes whose
  // undirected degree centrality is above this bound before splitting.
  std::optional<double> max_degree_centrality;
  // Only the part at this position of the result, as the one log of it.
  std::optional<std::size_t> only_part;
};

struct OcelSplitResult {
  OcelSplitVariant variant = OcelSplitVariant::kConnectedComponents;
  std::vector<Ocel> logs;
  // Empty for connected components; aligned with logs for
  // ancestors/descendants projections.
  std::vector<std::string> central_objects;
  std::size_t candidate_count = 0;
  bool truncated = false;
};

[[nodiscard]] OcelSplitResult split_ocel(
    const Ocel& log, const OcelSplitOptions& options = {});

[[nodiscard]] std::string serialize_ocel_split_json(
    const OcelSplitResult& result);

// How many rows each table of a log has.
struct OcelRowCounts {
  std::size_t events = 0;
  std::size_t objects = 0;
  std::size_t relations = 0;
  std::size_t object_links = 0;
  std::size_t object_changes = 0;
};
[[nodiscard]] OcelRowCounts ocel_row_counts(const Ocel& log);

// The first `rows` events and objects of a log with what belongs to them.
[[nodiscard]] Ocel ocel_first_rows(const Ocel& log, std::size_t rows);
// ocel_first_rows(enrich_ocel(log, options), rows) without the links between
// (round OJ); `counts` gets the enriched log's rows.
[[nodiscard]] Ocel preview_ocel_enrichment(const Ocel& log, const OcelEnrichmentOptions& options, std::size_t rows,
                                           OcelRowCounts& counts);

// The parts split_ocel returns (at most max_objects of them), each as its
// table sizes and its first rows: around a busy object a part holds most of
// the log, and a log of 111,000 events has 10,000 orders to split around
// (round MT). `rows` is shared among the parts, five a part at least.
struct OcelSplitPreviewPart {
  std::string central_object;
  OcelRowCounts counts;
  Ocel head;
};
struct OcelSplitPreview {
  OcelSplitVariant variant = OcelSplitVariant::kConnectedComponents;
  std::vector<OcelSplitPreviewPart> parts;
  std::size_t candidate_count = 0;
};
[[nodiscard]] OcelSplitPreview preview_ocel_split(const Ocel& log, const OcelSplitOptions& options, std::size_t rows);

}  // namespace minera
