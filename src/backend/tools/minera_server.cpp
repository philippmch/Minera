#include "minera/exact_filter_discovery_json.hpp"
#include "minera/cancellation.hpp"
#include "minera/case_list_order.hpp"
#include "minera/case_description_workbench_json.hpp"
#include "minera/reference_log_filter_workbench.hpp"
#include "minera/table_attribute_repetition_workbench.hpp"
#include "minera/table_between_filter_workbench.hpp"
#include "minera/table_case_filter_workbench.hpp"
#include "minera/table_paths_filter_workbench.hpp"
#include "minera/table_timestamp_filter_workbench.hpp"
#include "minera/table_variants_filter_workbench.hpp"
#include "minera/table_attributes_filter_workbench.hpp"
#include "minera/log_attributes_filter_workbench.hpp"
#include "minera/log_variants_filter_workbench.hpp"
#include "minera/log_timestamp_filter_workbench.hpp"
#include "minera/ltl_filter_workbench.hpp"
#include "minera/ocel_exact_filter_controls.hpp"
#include "minera/ocel_activity_type_matching.hpp"
#include "minera/ocdfg_edge_performance.hpp"
#include "ocdfg_performance_route.hpp"
#include "ocdfg_edge_metrics_route.hpp"
#include "case_relations_input.hpp"
#include "case_relations_typed_input.hpp"
// Local application server: serves the built frontend and mines uploaded
// CSV event logs with the native core via POST /api/mine.

#include "pnml_model_options.hpp"
#include "imported_alignment.hpp"
#include "heuristic_plus_csv_frame.hpp"
#include "replay_input_options.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <charconv>
#include <chrono>
#include <cctype>
#include <cerrno>
#include <cmath>
#include <condition_variable>
#include <cstring>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <initializer_list>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <random>
#include <sstream>
#include <set>
#include <string>
#include <string_view>
#include <thread>
#include <type_traits>
#include <unordered_map>
#include <utility>
#include <vector>
#if defined(__GLIBC__)
#include <malloc.h>
#endif

// A slowly dripping client may hold a worker thread only this long (see the
// MINERA PATCH notes in third_party/httplib.h): the request line and headers
// within 10 s, the body within 120 s and, after its first 5 s, at an average
// of at least 64 KiB/s (loopback uploads run far faster), on top of the 5 s
// per-read timeout.
#define CPPHTTPLIB_HEADER_READ_TIMEOUT_SECOND 10
#define CPPHTTPLIB_BODY_READ_TIMEOUT_SECOND 120
#define CPPHTTPLIB_BODY_MIN_RATE_BYTES_PER_SECOND 65536
#include "httplib.h"
#include "../secure_temp.hpp"
#include "../gzip_codec.hpp"
#include "../json_utf8.hpp"
#include "footprints_diagnostics_frame.hpp"
#include "frame_case_groups.hpp"
#include "../xes_frame_checks.hpp"
#include "../polars_sort.hpp"
#include "../pandas_diagnostics_frame.hpp"
#include "minera/dataframe_validation.hpp"
#include "../frame_typed_activities.hpp"
#include "../frame_cells.hpp"
#include "../xes_frame_case_keys.hpp"
#include "../correlation_key_objects.hpp"
#include "../xes_frame_activity.hpp"
#include "../python_object_set.hpp"
#include "embedding_runtime.hpp"
#include "llm_runtime.hpp"
#include "query_runtime.hpp"
#include "minera/exact_log_query_json.hpp"
#include "log_cluster_runtime.hpp"
#include "llm_context_options.hpp"
#include "minera/log_query.hpp"
#include "minera/alpha_miner.hpp"
#include "minera/alpha_result_json.hpp"
#include "minera/bpmn.hpp"
#include "minera/attribute_kde.hpp"
#include "minera/attribute_statistics.hpp"
#include "minera/attribute_distribution.hpp"
#include "minera/boundary_activities.hpp"
#include "minera/browser_history.hpp"
#include "minera/conformance.hpp"
#include "minera/concept_drift.hpp"
#include "minera/case_arrival.hpp"
#include "minera/case_statistics.hpp"
#include "minera/cycle_time.hpp"
#include "minera/timestamp.hpp"
#include "minera/correlation_miner.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "csv_frame_table.hpp"
#include "../xes_frame_columns.hpp"
#include "../xes_frame_token_replay.hpp"
#include "../csv_log_keyed_replay.hpp"
#include "../log_skeleton_typed.hpp"
#include "../declare_text_model.hpp"
#include "../log_skeleton_naming.hpp"
#include "../token_replay_null_activity.hpp"
#include "../heuristics_petri_names.hpp"
#include "../powl_petri_names.hpp"
#include "../model_decoration_internal.hpp"
#include "minera/pandas_read_csv.hpp"
#include "minera/upload_case_relations.hpp"
#include "minera/data_petri_net.hpp"
#include "minera/declare.hpp"
#include "minera/declare_playout.hpp"
#include "minera/decision_table.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/frame_dfg.hpp"
#include "minera/dfg_conversion.hpp"
#include "minera/dfg_dataframe.hpp"
#include "minera/dfg_dataframe_json.hpp"
#include "minera/dfg_filtering.hpp"
#include "minera/dfg_io.hpp"
#include "minera/dfg_precision.hpp"
#include "minera/dfg_alignment.hpp"
#include "minera/dfg_playout.hpp"
#include "minera/json_export.hpp"
#include "minera/analysis_json_traces.hpp"
#include "minera/event_table_json.hpp"
#include "minera/knowledge_injection.hpp"
#include "minera/knowledge_exact_json.hpp"
#include "minera/edit_distance_alignment.hpp"
#include "minera/dfg_variants.hpp"
#include "minera/eventually_follows.hpp"
#include "minera/footprints.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/inductive_input_json.hpp"
#include "minera/process_tree_alignment_workbench_json.hpp"
#include "minera/petri_anti_multi_workbench_json.hpp"
#include "minera/model_conversion_workbench_json.hpp"
#include "minera/tree_reduction_workbench_json.hpp"
#include "minera/original_model_context_workbench_json.hpp"
#include "minera/original_features_workbench_json.hpp"
#include "minera/original_label_splitting_workbench_json.hpp"
#include "minera/original_log_query_workbench_json.hpp"
#include "minera/active_event_source.hpp"
#include "minera/monte_carlo_workbench_json.hpp"
#include "minera/playout_workbench_json.hpp"
#include "minera/decision_workbench_json.hpp"
#include "minera/declare_workbench_json.hpp"
#include "minera/log_skeleton_workbench_json.hpp"
#include "minera/footprints_workbench_json.hpp"
#include "minera/genetic_matrix_workbench_json.hpp"
#include "minera/embedding_workbench_json.hpp"
#include "minera/emd_workbench_json.hpp"
#include "minera/object_centric_playout_workbench_json.hpp"
#include "minera/literal_controls_json.hpp"
#include "minera/replay_duration_workbench_json.hpp"
#include "minera/token_replay_duration_error.hpp"
#include "minera/token_replay_error.hpp"
#include "minera/edit_distance_workbench_json.hpp"
#include "minera/bose_workbench_json.hpp"
#include "minera/discovery_workbench_json.hpp"
#include "minera/petri_analysis_workbench_json.hpp"
#include "minera/root_cause_workbench_json.hpp"
#include "minera/anonymization_workbench_json.hpp"
#include "minera/quality_workbench_json.hpp"
#include "minera/clustering_workbench_json.hpp"
#include "minera/organizational_workbench_json.hpp"
#include "minera/temporal_workbench_json.hpp"
#include "minera/timing_workbench_json.hpp"
#include "minera/time_analysis_workbench_json.hpp"
#include "minera/structural_inputs_json.hpp"
#include "minera/genetic_matrix_conversion.hpp"
#include "../footprints/conformance_log_model.hpp"
#include "../footprints/conformance_log_extensive.hpp"
#include "../footprints/conformance_trace_extensive.hpp"
#include "../footprints/conformance_evaluation.hpp"
#include "../footprints/conformance_tree_visualization.hpp"
#include "minera/dfg_playout_input_json.hpp"
#include "minera/genetic_miner.hpp"
#include "minera/trace_variant_query.hpp"
#include "minera/pripel.hpp"
#include "minera/organizational_mining.hpp"
#include "minera/network_analysis.hpp"
#include "minera/resource_profiles.hpp"
#include "minera/local_diagnostics.hpp"
#include "minera/clustering.hpp"
#include "minera/role_discovery.hpp"
#include "minera/json_export.hpp"
#include "minera/log_filter.hpp"
#include "minera/log_conversion.hpp"
#include "minera/ltl_filter.hpp"
#include "minera/log_skeleton.hpp"
#include "minera/log_to_target.hpp"
#include "minera/log_to_features.hpp"
#include "minera/log_util.hpp"
#include "minera/log_util_json.hpp"
#include "minera/embeddings.hpp"
#include "minera/label_splitting.hpp"
#include "minera/link_analysis.hpp"
#include "minera/trie.hpp"
#include "minera/trie_conversion.hpp"
#include "minera/interval_tree.hpp"
#include "minera/case_relations.hpp"
#include "minera/dataframe_format_json.hpp"
#include "minera/workflow_discovery_input_json.hpp"
#include "minera/workflow_input_result_json.hpp"
#include "minera/graph_alignment_workbench_json.hpp"
#include "minera/saved_dfg_projection_json.hpp"
#include "minera/random_tree.hpp"
#include "minera/model_decoration.hpp"
#include "minera/monte_carlo.hpp"
#include "minera/oc_causal_net.hpp"
#include "minera/ocel.hpp"
#include "minera/otg_threshold_json.hpp"
#include "minera/ocel_csv.hpp"
#include "minera/ocel_features.hpp"
#include "minera/ocel_filter.hpp"
#include "minera/ocel_sqlite.hpp"
#include "minera/ocel_statistics.hpp"
#include "minera/ocel_playout.hpp"
#include "minera/ocel_query.hpp"
#include "minera/ocel_transform.hpp"
#include "minera/ocel_xml.hpp"
#include "minera/saw_nets.hpp"
#include "minera/performance.hpp"
#include "minera/passed_time.hpp"
#include "minera/service_time.hpp"
#include "minera/rework.hpp"
#include "../xes_frame_shifted_case.hpp"
#include "minera/performance_spectrum.hpp"
#include "minera/batches.hpp"
#include "minera/petri_net.hpp"
#include "minera/petri_net_reduction.hpp"
#include "minera/petri_analysis_json.hpp"
#include "minera/playout.hpp"
#include "minera/pnml.hpp"
#include "minera/process_tree_petri.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/powl_discovery.hpp"
#include "minera/ptml.hpp"
#include "minera/process_tree.hpp"
#include "minera/process_tree_playout.hpp"
#include "minera/process_tree_alignment.hpp"
#include "minera/request_params.hpp"
#include "minera/stochastic_map.hpp"
#include "minera/segment_filter.hpp"
#include "minera/streaming_dfg.hpp"
#include "minera/streaming_footprints.hpp"
#include "minera/streaming_temporal.hpp"
#include "minera/streaming_tbr.hpp"
#include "minera/streaming_session.hpp"
#include "minera/reader_stream_session.hpp"
#include "minera/source_acquisition.hpp"
#include "minera/path_filter.hpp"
#include "minera/decomposed_alignment.hpp"
#include "minera/petri_anti_alignment.hpp"
#include "minera/petri_multi_alignment.hpp"
#include "minera/process_tree_reduction.hpp"
#include "minera/process_cube.hpp"
#include "minera/resource_analysis.hpp"
#include "minera/temporal_profile.hpp"
#include "minera/temporal_profile_json.hpp"
#include "minera/precomputed_replay_json.hpp"
#include "minera/timestamp_interleavings.hpp"
#include "minera/minimum_self_distance.hpp"
#include "minera/transition_system.hpp"
#include "minera/version.hpp"
#include "minera/xes_event_log_importer.hpp"
#include "minera/windows_event_log.hpp"
#include "minera/repository_history.hpp"
#include "minera/workflow_history.hpp"
#include "minera/enterprise_history.hpp"
#include "minera/communication_history.hpp"
#include "repository_history_runtime.hpp"
#include "minera/xes_export.hpp"

namespace {

using minera::error_json;
using minera::looks_like_xes;

// Upload and download limits (README "Limits").  Minera holds about 17 times
// an XES document's size in memory, so a 128 MiB request (or a .xes.gz that
// inflates to the 256 MiB XES default) stays within a 8-16 GB machine.  Every
// OCEL route parses up to the same 128 MiB.
constexpr std::size_t kMaxRequestPayloadBytes = 128u * 1024u * 1024u;
constexpr std::size_t kMaxResponseBytes = 128u * 1024u * 1024u;

bool has_table_column(const minera::EventTable& table, std::string_view column) {
  return std::find(table.columns.begin(), table.columns.end(), column) !=
         table.columns.end();
}

void adapt_case_relations_table_timestamp(
    minera::CaseRelationsOptions& options,
    const minera::EventTable& base,
    const minera::EventTable& incoming) {
  // Callers invoke this only when merge_timestamp_key was omitted.  Keep the
  // canonical time:timestamp header first, then bridge the CSV timestamp
  // alias when it exists on either side; the table merge handles absence on
  // the other side.  Explicit selectors remain exact at the call site.
  if (options.timestamp_key != "time:timestamp") return;
  for (const std::string_view candidate : {"time:timestamp", "timestamp"}) {
    if (has_table_column(base, candidate) ||
        has_table_column(incoming, candidate)) {
      options.timestamp_key = std::string(candidate);
      return;
    }
  }
}

void normalize_csv_timestamp_missingness(minera::EventTable& table) {
  for (auto& row : table.rows) {
    for (auto& cell : row) {
      if (!cell || cell->first_class_role !=
                       minera::FirstClassAttributeRole::kTimestamp)
        continue;
      if (cell->first_class_state ==
          minera::FirstClassAttributeState::kMissing) {
        cell.reset();
      } else if (cell->first_class_state ==
                 minera::FirstClassAttributeState::kNull) {
        cell->is_null = true;
        cell->value.clear();
        cell->typed_value = minera::NativeAttributeValue{};
      }
    }
  }
}

std::string trim_text(std::string_view value) {
  const auto first = value.find_first_not_of(" \t\r\n");
  if (first == std::string_view::npos) return {};
  const auto last = value.find_last_not_of(" \t\r\n");
  return std::string(value.substr(first, last - first + 1));
}

// A CSV upload's log shape keyed by another column of its frame (round GR,
// observed black-box): pm4py's EventLog families read convert_to_event_log's
// cells, a gap NaN (one shared object in a text or object column, a fresh
// float per cell in a float64 column) or NaT, the frame's dates UTC
// Timestamps: frame_keyed_activities' labels under concept:name, a float64
// column's gaps one label each (distinct_float_gap_labels). nullopt when
// the log is no CSV log or the key names no column of its frame.
std::optional<minera::FrameKeyedActivities> csv_keyed_family(const minera::EventLog& log, const std::string& key) {
  if (key.empty() || key == "concept:name" || key == "activity" || !log.dataframe_columns ||
      !log.dataframe_columns->csv_text)
    return std::nullopt;
  auto keyed = minera::frame_keyed_activities(log, key);
  if (!keyed) return std::nullopt;
  minera::distinct_float_gap_labels(*keyed);
  return keyed;
}
// pm4py's log skeleton on a log shape keyed by objects equal as dict keys
// but printed apart names each relation's pairs by the first pair its own
// pass meets (round HO, detail::name_log_skeleton_pairs). `printed` is str()
// of each event's own object, `missing` its NaN or NaT cells.
void name_log_skeleton_pairs_as_met(minera::LogSkeletonModel& model,
                                    std::vector<minera::LogSkeletonConformance>& conformance,
                                    const minera::EventLog& keyed, const std::vector<std::vector<std::string>>& printed,
                                    const std::optional<std::vector<std::size_t>>& order,
                                    const std::vector<std::vector<bool>>& missing) {
  std::vector<std::vector<std::string>> labels;
  labels.reserve(keyed.traces.size());
  for (const auto& trace : keyed.traces) {
    auto& row = labels.emplace_back();
    for (const auto& event : trace.events) row.push_back(event.activity);
  }
  minera::detail::name_log_skeleton_pairs(model, conformance, labels, printed, missing,
                                          order ? *order : std::vector<std::size_t>{});
}

// An XES upload's log shape keyed by an event attribute (round HF): pm4py's
// EventLog families read read_xes' legacy objects (legacy_keyed_activities).
// nullopt for a CSV log, a key every event holds as text, or an event
// without the key or with a dict there (each family's older path raises
// those as it did), unless `absent_ok`.
std::optional<minera::FrameKeyedActivities> legacy_keyed_family(const minera::EventLog& log, const std::string& key,
                                                                bool absent_ok = false) {
  auto keyed = minera::legacy_keyed_activities(log, key);
  if (!keyed || (!absent_ok && (keyed->any_absent || keyed->any_dict))) return std::nullopt;
  return keyed;
}

namespace {
bool correlation_blank_text(const minera::python::Scalar& value) {
  return value.kind == minera::python::Scalar::Kind::kText &&
         value.text.find_first_not_of(" \t\r\n") == std::string::npos;
}
}  // namespace

// The objects pm4py's classic correlation variants read under an activity
// key other than concept:name (round HI, observed black-box), one per event
// of `log` by trace and event: an XES upload's log shape keyed by an
// attribute holding other values than text (read_xes' legacy objects: an
// event without the key, a dict, each NaN its own float, dates
// datetime.datetime), and a CSV upload's frame keyed by another column (its
// cells: a gap NaN, one object per cell in a float64 column and one shared
// object in a text or object column, NaT in a date column). nullopt where
// the key reads text alone and none of it blank, so the text contract
// stands.
std::optional<std::vector<std::vector<minera::CorrelationKeyObject>>> correlation_event_objects(
    const minera::EventLog& log, bool xes, const std::string& key) {
  if (key.empty() || key == "concept:name" || key == "activity") return std::nullopt;
  std::vector<std::vector<minera::CorrelationKeyObject>> out;
  std::size_t fresh = 0;
  using State = minera::CorrelationKeyObject::State;
  if (xes) {
    if (!legacy_keyed_family(log, key, true)) {
      if (!log.dataframe_columns || log.dataframe_columns->csv_text) return std::nullopt;
      bool any_blank = false;
      for (const auto& trace : log.traces)
        for (const auto& event : trace.events) {
          const auto cell = minera::legacy_declare_cell(event, key);
          any_blank = any_blank || (cell.state == minera::LegacyDeclareCell::State::kValue &&
                                    correlation_blank_text(cell.value));
        }
      if (!any_blank) return std::nullopt;
    }
    for (const auto& trace : log.traces) {
      auto& objects = out.emplace_back();
      for (const auto& event : trace.events) {
        const auto cell = minera::legacy_declare_cell(event, key);
        minera::CorrelationKeyObject object;
        if (cell.state == minera::LegacyDeclareCell::State::kUnmodelled) return std::nullopt;
        if (cell.state == minera::LegacyDeclareCell::State::kAbsent) object.state = State::kAbsent;
        else if (cell.state == minera::LegacyDeclareCell::State::kDict) object.state = State::kDict;
        else {
          object.value = cell.value;
          object.py_datetime = object.value.kind == minera::python::Scalar::Kind::kDate;
          if (object.value.kind == minera::python::Scalar::Kind::kFloat && std::isnan(object.value.real))
            object.object = ++fresh;
        }
        objects.push_back(std::move(object));
      }
    }
    return out;
  }
  const auto keyed = csv_keyed_family(log, key);
  if (!keyed) return std::nullopt;
  // The frame's cells (typed as pandas holds them), its events beside the
  // log's (csv_keyed_family checked the shapes match).
  const auto frame = minera::dataframe_frame_event_log(log);
  if (frame.traces.size() != log.traces.size()) return std::nullopt;
  if (!keyed->non_text && !keyed->any_missing) {
    bool any_blank = false;
    for (const auto& trace : frame.traces)
      for (const auto& event : trace.events)
        if (const auto value = minera::frame_scalar(frame, trace, event, key, minera::FrameKeyScope::kDataFrame))
          any_blank = any_blank || correlation_blank_text(*value);
    if (!any_blank) return std::nullopt;
  }
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    auto& objects = out.emplace_back();
    if (frame.traces[t].events.size() != log.traces[t].events.size()) return std::nullopt;
    for (const auto& event : frame.traces[t].events) {
      minera::CorrelationKeyObject object;
      if (const auto value = minera::frame_scalar(frame, frame.traces[t], event, key, minera::FrameKeyScope::kDataFrame)) {
        object.value = *value;
      } else if (keyed->column == minera::DataFrameColumnType::kDate) {
        object.nat = true;
      } else {
        object.value = minera::python::real(std::numeric_limits<double>::quiet_NaN());
        if (keyed->column == minera::DataFrameColumnType::kFloat64) object.object = ++fresh;
      }
      objects.push_back(std::move(object));
    }
  }
  return out;
}

// /api/mine's correlation input (round HI): an XES upload's log shape in log
// order, a CSV upload's projected table (project_csv_event_table: the log's
// events by source row).
std::shared_ptr<const minera::CorrelationKeyObjects> correlation_key_objects(
    const minera::EventLog& log, bool xes, const std::string& key) {
  auto by_event = correlation_event_objects(log, xes, key);
  if (!by_event) return nullptr;
  auto out = std::make_shared<minera::CorrelationKeyObjects>();
  out->key = key;
  out->legacy = xes;
  if (xes) {
    for (auto& objects : *by_event)
      for (auto& object : objects) out->objects.push_back(std::move(object));
    return out;
  }
  struct Row {
    std::size_t source_row;
    std::size_t encounter;
    minera::CorrelationKeyObject* object;
  };
  std::vector<Row> rows;
  for (std::size_t t = 0; t < log.traces.size(); ++t)
    for (std::size_t e = 0; e < log.traces[t].events.size(); ++e)
      rows.push_back({log.traces[t].events[e].input_order, rows.size(), &(*by_event)[t][e]});
  std::stable_sort(rows.begin(), rows.end(), [](const Row& a, const Row& b) {
    return a.source_row != b.source_row ? a.source_row < b.source_row : a.encounter < b.encounter;
  });
  for (const auto& row : rows) out->objects.push_back(std::move(*row.object));
  return out;
}

// pm4py's minimum self-distances of an upload's log shape keyed by another
// attribute (round HH, observed black-box): the EventLog variant reads
// read_xes' legacy objects (a CSV upload: the frame's cells), an unhashable
// dict anywhere first, then a KeyError for an event without the key; values
// equal as dict keys are one activity, and a NaN, unequal to itself by ==,
// never repeats (no distance of its own; it counts between others).
// nullopt where the key reads text alone or names a standard column.
std::optional<minera::MinimumSelfDistances> keyed_minimum_self_distances(
    const minera::EventLog& log, bool xes, const minera::MinimumSelfDistanceOptions& options) {
  if (options.variant != minera::MinimumSelfDistanceVariant::kLog) return std::nullopt;
  auto keyed = xes ? legacy_keyed_family(log, options.activity_key, true) : csv_keyed_family(log, options.activity_key);
  if (!keyed) return std::nullopt;
  if (keyed->any_dict) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
  if (keyed->any_absent)
    throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(options.activity_key));
  auto keyed_options = options;
  keyed_options.activity_key = "concept:name";
  auto distances = minera::MinimumSelfDistanceLogDiscovery::apply(keyed->log, keyed_options);
  std::set<std::string> missing;
  for (std::size_t t = 0; t < keyed->log.traces.size(); ++t)
    for (std::size_t e = 0; e < keyed->log.traces[t].events.size() && e < keyed->missing[t].size(); ++e)
      if (keyed->missing[t][e]) missing.insert(keyed->log.traces[t].events[e].activity);
  std::erase_if(distances, [&](const minera::MinimumSelfDistance& distance) {
    return !distance.activity_is_null && missing.contains(distance.activity);
  });
  return distances;
}

// pm4py's footprints of such a log (round HH, observed black-box): the
// entire log's footprints read every directly-follows pair first (a KeyError
// for an event without the key in a trace of two or more events), hash them
// (an unhashable dict there), then hash the activities of every event that
// holds the key (a dict in a trace of one event) and read the start and end
// activities (a KeyError for a trace of one event without it).
void check_legacy_footprints_keys(const minera::FrameKeyedActivities& keyed, const std::string& key) {
  const auto key_error = [&] {
    return std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(key));
  };
  for (std::size_t t = 0; t < keyed.absent.size(); ++t)
    if (keyed.absent[t].size() > 1)
      for (const bool absent : keyed.absent[t])
        if (absent) throw key_error();
  if (keyed.any_dict) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
  if (keyed.any_absent) throw key_error();
}

// pm4py's temporal profile on such a log reads the key of both events of
// every pair of a trace, (i, j) for i < j in order, and keys its dict by the
// pair: KeyError for an event without it, TypeError for a dict there; a
// trace of one event reads nothing (round HF, observed black-box).
void check_legacy_temporal_keys(const minera::FrameKeyedActivities& keyed, const std::string& key) {
  for (std::size_t t = 0; t < keyed.absent.size(); ++t) {
    const auto& absent = keyed.absent[t];
    const auto& types = keyed.types[t];
    for (std::size_t i = 0; i < absent.size(); ++i)
      for (std::size_t j = i + 1; j < absent.size(); ++j) {
        if (absent[i] || absent[j]) throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(key));
        if (types[i] == "dict" || types[j] == "dict") throw std::invalid_argument("TypeError: unhashable type: 'dict'");
      }
  }
}

// The transition system's log keyed by another attribute (rounds GR and HF):
// a gap's label marked so it equals no other (pm4py compares labels with ==).
// Shared by /api/mine and /api/discover-graph (round HG).
std::optional<minera::EventLog> transition_keyed_log(const minera::EventLog& log, const std::string& key, bool xes) {
  auto keyed = xes ? legacy_keyed_family(log, key) : csv_keyed_family(log, key);
  if (!keyed) return std::nullopt;
  for (std::size_t t = 0; t < keyed->log.traces.size(); ++t)
    for (std::size_t e = 0; e < keyed->log.traces[t].events.size(); ++e)
      if (keyed->missing[t][e]) {
        auto& activity = keyed->log.traces[t].events[e].activity;
        activity = (keyed->types[t][e] == "NaTType" ? "\x1d" : "\x1e") + activity;
      }
  return std::move(keyed->log);
}

// The Python objects of a log shape's events as pm4py's transition system
// meets them under `key` (round HO, observed black-box): str() names a
// window, repr() spells a state name (a list's, a Counter's or a set's),
// hash() orders a set view. A NaN or NaT keeps the keyed log's label as
// shown (its activity reads null or NaT); a NaN's hash follows its address
// (nullopt). nullopt where correlation_event_objects models no object.
std::optional<minera::TransitionSystemEventObjects> transition_event_objects(const minera::EventLog& log,
                                                                             const minera::EventLog& keyed, bool xes,
                                                                             const std::string& key) {
  const auto objects = correlation_event_objects(log, xes, key);
  if (!objects || objects->size() != keyed.traces.size()) return std::nullopt;
  using Kind = minera::python::Scalar::Kind;
  const auto wall = [](const minera::ParsedExactTimestamp& date) {
    // The date's wall clock fields (timestamp_str's split).
    const std::int64_t local = date.seconds + (date.timezone_aware ? std::int64_t(date.offset_minutes) * 60 : 0);
    std::int64_t days = local / 86400, rest = local % 86400;
    if (rest < 0) {
      rest += 86400;
      --days;
    }
    days += 719468;
    const std::int64_t era = (days >= 0 ? days : days - 146096) / 146097;
    const std::int64_t doe = days - era * 146097;
    const std::int64_t yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    const std::int64_t doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    const std::int64_t mp = (5 * doy + 2) / 153;
    const std::int64_t day = doy - (153 * mp + 2) / 5 + 1;
    const std::int64_t month = mp < 10 ? mp + 3 : mp - 9;
    const std::int64_t year = yoe + era * 400 + (month <= 2 ? 1 : 0);
    return std::array<std::int64_t, 6>{year, month, day, rest / 3600, rest / 60 % 60, rest % 60};
  };
  const auto date_repr = [&](const minera::python::Scalar& value, bool py_datetime) -> std::optional<std::string> {
    const auto& date = value.date;
    if (date.timezone_aware && date.offset_minutes != 0) return std::nullopt;
    if (py_datetime) {
      // datetime.datetime: seconds and microseconds only when set.
      if (date.nanoseconds % 1000 != 0) return std::nullopt;
      const auto f = wall(date);
      std::string out = "datetime.datetime(" + std::to_string(f[0]) + ", " + std::to_string(f[1]) + ", " +
                        std::to_string(f[2]) + ", " + std::to_string(f[3]) + ", " + std::to_string(f[4]);
      const auto micros = date.nanoseconds / 1000;
      if (f[5] != 0 || micros != 0) out += ", " + std::to_string(f[5]);
      if (micros != 0) out += ", " + std::to_string(micros);
      return out + (date.timezone_aware ? ", tzinfo=datetime.timezone.utc)" : ")");
    }
    // pandas' Timestamp: its str() with the offset written +0000.
    auto shown = minera::python::str(value);
    if (date.timezone_aware) {
      if (shown.size() < 6 || shown.compare(shown.size() - 6, 6, "+00:00") != 0) return std::nullopt;
      shown.erase(shown.size() - 3, 1);
      return "Timestamp('" + shown + "', tz='UTC')";
    }
    return "Timestamp('" + shown + "')";
  };
  minera::TransitionSystemEventObjects out(keyed.traces.size());
  for (std::size_t t = 0; t < keyed.traces.size(); ++t) {
    const auto& events = keyed.traces[t].events;
    if ((*objects)[t].size() != events.size()) return std::nullopt;
    for (std::size_t e = 0; e < events.size(); ++e) {
      const auto& object = (*objects)[t][e];
      minera::TransitionSystemEventObject shown;
      shown.shown = events[e].activity;
      if (object.state != minera::CorrelationKeyObject::State::kValue) {
        out[t].push_back(std::move(shown));
        continue;
      }
      const auto& value = object.value;
      if (object.nat) {
        shown.repr = "NaT";
        shown.hash = std::uint64_t(1) << 63;  // hash(NaT): the int64 minimum
      } else if (value.kind == Kind::kFloat && std::isnan(value.real)) {
        shown.repr = "nan";
      } else if (value.kind == Kind::kText) {
        shown.shown = value.text;
        shown.repr = minera::transition_text_repr(value.text);
        shown.hash = minera::detail::python_str_hash_seed0(value.text);
      } else if (value.kind == Kind::kDate) {
        shown.shown = minera::python::str(value);
        shown.repr = date_repr(value, object.py_datetime);
        shown.hash = minera::detail::python_timestamp_hash(value.date);
      } else if (value.kind == Kind::kNA) {
        shown.shown = minera::python::str(value);
      } else {
        shown.shown = minera::python::str(value);
        shown.repr = shown.shown;
        shown.hash = minera::detail::python_object_hash(value);
      }
      out[t].push_back(std::move(shown));
    }
  }
  return out;
}

// pm4py's temporal profile conformance on an XES upload's log shape keyed by
// an event attribute (round HG, observed black-box): every pair (i, j) of a
// trace reads both events' keys (check_legacy_temporal_keys) and looks the
// pair up in the profile, whose names JSON carries as text: a str value
// matches the entry of its text, any other value (an int, a float, a bool, a
// date, None) none. nullopt where the log's objects are all text.
std::optional<minera::EventLog> legacy_temporal_conformance_log(const minera::EventLog& log, const std::string& key) {
  auto keyed = legacy_keyed_family(log, key, true);
  if (!keyed) return std::nullopt;
  check_legacy_temporal_keys(*keyed, key);
  for (std::size_t t = 0; t < keyed->log.traces.size(); ++t)
    for (std::size_t e = 0; e < keyed->log.traces[t].events.size(); ++e) {
      auto& activity = keyed->log.traces[t].events[e].activity;
      if (keyed->types[t][e].empty()) {
        // A str keeps its text (a later value printed alike took \x1f).
        const auto cell = minera::legacy_declare_cell(log.traces[t].events[e], key);
        activity = cell.value.text;
      } else {
        activity = "\x1fminera:typed:" + activity;
      }
    }
  return std::move(keyed->log);
}

std::optional<minera::EventLog> csv_keyed_family_log(const minera::EventLog& log, const std::string& key) {
  auto keyed = csv_keyed_family(log, key);
  if (!keyed) return std::nullopt;
  return std::move(keyed->log);
}

// The same conformance on a CSV upload's log shape keyed by another column
// (round HG, observed black-box): convert_to_event_log's cells meet the
// profile's text names, so a text cell matches its entry and a number, a
// bool, a Timestamp or a gap none.
std::optional<minera::EventLog> csv_temporal_conformance_log(const minera::EventLog& log, const std::string& key) {
  auto keyed = csv_keyed_family(log, key);
  if (!keyed) return std::nullopt;
  for (std::size_t t = 0; t < keyed->log.traces.size(); ++t)
    for (std::size_t e = 0; e < keyed->log.traces[t].events.size(); ++e)
      if (!keyed->types[t][e].empty() || keyed->missing[t][e]) {
        auto& activity = keyed->log.traces[t].events[e].activity;
        activity = "\x1fminera:typed:" + activity;
      }
  return std::move(keyed->log);
}

// pm4py's Declare keyed by a typed column of a CSV log without gaps (round
// GT, observed black-box): its rule table's columns are (template, act,
// act2), act2 missing for the unary templates, so an int64 column's act2
// level holds floats (a rule (1, 2) reads (1, 2.0)) while a bool, date,
// float or object column keeps its objects. A binary rule whose act2 is
// falsy (False, 0, 0.0) is stored under act alone, which the conformance
// /api/mine runs on the model then fails on, in the first template it
// checks holding one (responded_existence, coexistence, noncoexistence,
// response, precedence, succession, altresponse, chainresponse,
// altprecedence, chainprecedence, altsuccession, chainsuccession:
// "'int' object is not subscriptable"; nonsuccession, nonchainsuccession:
// "cannot unpack non-iterable int object").
std::map<std::string, std::string> csv_keyed_label_types(const minera::FrameKeyedActivities& keyed) {
  std::map<std::string, std::string> type_of;
  for (std::size_t t = 0; t < keyed.log.traces.size(); ++t)
    for (std::size_t e = 0; e < keyed.log.traces[t].events.size(); ++e)
      type_of.emplace(keyed.log.traces[t].events[e].activity, keyed.types[t][e]);
  return type_of;
}

void check_csv_keyed_declare_keys(const minera::FrameKeyedActivities& keyed, const minera::DeclareModel& model) {
  if (!keyed.non_text) return;
  const auto type_of = csv_keyed_label_types(keyed);
  const auto type = [&](const std::string& label) {
    const auto found = type_of.find(label);
    return found == type_of.end() ? std::string() : found->second;
  };
  const auto falsy = [&](const std::string& label) {
    const auto kind = type(label);
    if (kind == "bool") return label == "False";
    // A gap (NaN or NaT) is no activity of the rule table either.
    if (kind == "NaTType") return true;
    if (kind == "float" && label.starts_with("nan")) return true;
    if (kind == "int" || kind == "float") return std::strtod(label.c_str(), nullptr) == 0.0;
    return false;
  };
  static constexpr std::string_view kConformanceOrder[] = {
      "responded_existence", "coexistence", "noncoexistence", "response", "precedence", "succession", "altresponse",
      "chainresponse", "altprecedence", "chainprecedence", "altsuccession", "chainsuccession", "nonsuccession",
      "nonchainsuccession"};
  for (const auto family : kConformanceOrder) {
    const auto found = model.rules.find(std::string(family));
    if (found == model.rules.end()) continue;
    for (const auto& rule : found->second) {
      if (!rule.binary || !falsy(rule.second)) continue;
      const auto kind = type(rule.first);
      if (family == "nonsuccession" || family == "nonchainsuccession")
        throw std::invalid_argument("TypeError: cannot unpack non-iterable " + kind + " object");
      throw std::invalid_argument("TypeError: '" + kind + "' object is not subscriptable");
    }
  }
}

void rename_csv_keyed_declare_targets(const minera::FrameKeyedActivities& keyed, minera::DeclareModel& model,
                                      std::vector<minera::DeclareConformance>& conformance) {
  if (!keyed.non_text || keyed.column != minera::DataFrameColumnType::kInt64) return;
  const auto shown = [](std::string& label) {
    label = minera::python::float_repr(std::strtod(label.c_str(), nullptr));
  };
  for (auto& [family, rules] : model.rules) {
    (void)family;
    for (auto& rule : rules)
      if (rule.binary) shown(rule.second);
  }
  for (auto& result : conformance)
    for (auto& deviation : result.deviations)
      if (deviation.binary) shown(deviation.second);
}

// The typed conformance's results (in the frame's case order) in the order of
// the log's traces, matched by case id; as listed when the cases do not pair
// up (round HB).
std::vector<minera::DeclareConformance> csv_typed_conformance_in_log_order(
    const minera::EventLog& log, const minera::DeclareShownConformance& typed) {
  if (typed.case_ids.size() != typed.results.size() || typed.results.size() != log.traces.size()) return typed.results;
  std::unordered_map<std::string, std::size_t> at;
  for (std::size_t i = 0; i < typed.case_ids.size(); ++i)
    if (!at.emplace(typed.case_ids[i], i).second) return typed.results;
  std::vector<minera::DeclareConformance> out;
  out.reserve(log.traces.size());
  for (const auto& trace : log.traces) {
    const auto found = at.find(trace.case_id);
    if (found == at.end()) return typed.results;
    out.push_back(typed.results[found->second]);
  }
  return out;
}

// pm4py's temporal profile on a CSV upload's log shape (convert_to_event_log's
// events; round GT, observed black-box) reads, for each trace in order and
// each pair i < j, event i's timestamp key and then event j's start key,
// each through .timestamp(): the first read of a value that is no date
// raises AttributeError ("'int' object has no attribute 'timestamp'", a gap
// NaN 'float'), of NaT ValueError, of a key no event holds KeyError. A
// trace of one event reads nothing.
void check_csv_log_temporal_reads(const minera::EventLog& log, const std::string& timestamp_key,
                                  const std::string& start_key) {
  if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return;
  struct Reads {
    std::optional<minera::FrameKeyedActivities> keyed;
    bool absent = false;
    bool text = false;
  };
  const auto reads = [&](const std::string& key) {
    Reads out;
    if (key.empty() || key == "time:timestamp") return out;
    if (key == "concept:name") {
      out.text = true;
      return out;
    }
    out.keyed = minera::frame_keyed_activities(log, key);
    if (!out.keyed) {
      const auto& columns = log.dataframe_columns->columns;
      out.absent = std::none_of(columns.begin(), columns.end(), [&](const auto& c) { return c.key == key; });
    }
    return out;
  };
  // Without a start key pm4py's own default, time:timestamp, is read.
  const auto& target_key = start_key.empty() ? std::string("time:timestamp") : start_key;
  const auto source = reads(timestamp_key);
  const auto target = reads(target_key);
  const auto check = [](const Reads& r, const std::string& key, std::size_t t, std::size_t e) {
    if (r.absent) throw std::invalid_argument("KeyError: '" + key + "'");
    std::string type = r.text ? "str" : "";
    if (r.keyed) {
      type = r.keyed->types[t][e];
      if (type.empty()) type = "str";
    }
    if (type.empty() || type == "Timestamp") return;
    if (type == "NaTType") throw std::invalid_argument("ValueError: NaTType does not support timestamp");
    throw std::invalid_argument("AttributeError: '" + type + "' object has no attribute 'timestamp'");
  };
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    // The reads in pair order: (0, 1), (0, 2), ..., (1, 2), ...
    const auto size = log.traces[t].events.size();
    if (size < 2) continue;
    check(source, timestamp_key, t, 0);
    for (std::size_t j = 1; j < size; ++j) check(target, target_key, t, j);
    for (std::size_t i = 1; i + 1 < size; ++i) check(source, timestamp_key, t, i);
  }
}

// pm4py's token replay sorts the net's transitions by name; an Alpha net
// mined on such a log names a text or object column's gap NaN, which
// raises TypeError beside a str name (round GR; the operands' order follows
// a Python set, declared as in check_alpha_null_transition_names).
void check_csv_keyed_alpha_transition_names(const minera::EventLog& log, const std::string& key,
                                            const minera::PetriNet& net) {
  if (net.transitions().size() < 2 || !log.dataframe_columns || !log.dataframe_columns->csv_text) return;
  const auto keyed = minera::frame_keyed_activities(log, key);
  if (!keyed || !keyed->any_missing || !keyed->column ||
      (*keyed->column != minera::DataFrameColumnType::kString && *keyed->column != minera::DataFrameColumnType::kObject))
    return;
  bool text = false;
  for (const auto& types : keyed->types)
    for (std::size_t e = 0; e < types.size() && !text; ++e) text = types[e].empty();
  if (text)
    throw std::invalid_argument("TypeError: '<' not supported between instances of 'float' and 'str'");
}

// The replay sorts the Alpha net's transitions (and the converted
// Heuristics++ net's) by name, each the legacy object of its activity
// (round HF): values Python cannot order (text
// beside a number, None beside anything else, a date beside another kind)
// raise TypeError. Its operands follow the transitions' set, ordered by
// their addresses (declared); Minera names the later activity's type first.
void check_legacy_alpha_transition_names(const minera::FrameKeyedActivities& keyed, const minera::PetriNet& net) {
  if (net.transitions().size() < 2) return;
  // A silent transition's name is text (the converted heuristics net's; set
  // first here, its place in the set declared too).
  const bool silent = std::any_of(net.transitions().begin(), net.transitions().end(),
                                  [](const auto& transition) { return transition.silent(); });
  const auto kind = [](const std::string& type) {
    if (type.empty()) return 0;
    if (type == "int" || type == "float" || type == "bool") return 1;
    if (type == "datetime.datetime") return 2;
    if (type == "NoneType") return 3;
    return 4;
  };
  std::vector<std::pair<int, std::string>> seen;  // kind, Python type, in log order
  if (silent) seen.push_back({0, "str"});
  std::set<std::string> labels;
  for (const auto& transition : net.transitions())
    if (!transition.silent()) labels.insert(net.activities().at(*transition.activity));
  for (std::size_t t = 0; t < keyed.types.size(); ++t)
    for (std::size_t e = 0; e < keyed.types[t].size(); ++e) {
      if (!labels.erase(keyed.log.traces[t].events[e].activity)) continue;
      const auto& type = keyed.types[t][e];
      const auto k = kind(type);
      const auto python_type = type.empty() ? std::string("str") : type;
      for (const auto& [earlier, earlier_type] : seen)
        if (earlier != k || k == 3)
          throw std::invalid_argument("TypeError: '<' not supported between instances of '" + python_type + "' and '" +
                                      earlier_type + "'");
      seen.push_back({k, python_type});
    }
}

// pm4py's token replay of a net mined under `model_key` on an XES upload's
// log shape, keyed by `replay_key` (round HG, observed black-box): its
// variants read every event's key (KeyError, then an unhashable dict) and
// sort as Python sorts their tuples, and each value fires the transition
// named by an equal object (legacy_keyed_activities_in: '1' never fires 1).
// nullopt where every object of either key is text.
// `token_checks` false defers those checks (check_legacy_replay_keyed) to a
// caller that learns only later whether the token replay runs (round HH).
void check_legacy_replay_keyed(const minera::FrameKeyedActivities& keyed, const minera::EventLog& log,
                               const std::string& replay_key);
std::optional<minera::FrameKeyedActivities> legacy_replay_keyed(const minera::EventLog& log,
                                                                const std::string& replay_key,
                                                                const std::string& model_key,
                                                                bool token_checks = true) {
  auto keyed = minera::legacy_keyed_activities_in(log, replay_key, model_key);
  if (!keyed) return std::nullopt;
  if (token_checks) check_legacy_replay_keyed(*keyed, log, replay_key);
  return keyed;
}

void check_legacy_replay_keyed(const minera::FrameKeyedActivities& keyed_activities, const minera::EventLog& log,
                               const std::string& replay_key) {
  const auto* keyed = &keyed_activities;
  if (keyed->any_absent)
    throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(replay_key));
  if (keyed->any_dict) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
  std::vector<std::vector<minera::detail::KeyedReplayCell>> cells(log.traces.size());
  for (std::size_t t = 0; t < log.traces.size(); ++t)
    for (std::size_t e = 0; e < log.traces[t].events.size(); ++e) {
      const auto legacy = minera::legacy_declare_cell(log.traces[t].events[e], replay_key == "activity" ? std::string("concept:name") : replay_key);
      minera::detail::KeyedReplayCell cell;
      cell.type = legacy.type;
      if (keyed->missing[t][e]) {
        cell.gap = minera::detail::KeyedReplayCell::Gap::kNaN;
        cell.identity = "nan#" + std::to_string(t) + ":" + std::to_string(e);
      } else {
        cell.value = legacy.value;
        cell.identity = minera::python::identity(legacy.value);
      }
      cells[t].push_back(std::move(cell));
    }
  minera::detail::check_keyed_replay_variant_sort(cells);
}

// pm4py's alignments of such a keyed log (the alignment-based replay fitness,
// explicit or picked for an easy-sound net, and the automaton-after-align
// precision; round HH, observed black-box): after the net's easy-soundness
// check they read every trace's key in log order (KeyError for an event
// without it, then the trace's unhashable dict), then build each variant's
// trace net in first-seen order, whose transition names concatenate a str
// with each event's object. The first trace in log order holding another
// object than a str raises at its first such event (a NaN is a float, a
// valueless value None). Empty when every object is a str.
std::string keyed_alignment_error(const minera::FrameKeyedActivities& keyed, const std::string& key) {
  for (std::size_t t = 0; t < keyed.types.size(); ++t) {
    for (std::size_t e = 0; e < keyed.types[t].size(); ++e)
      if (keyed.legacy && keyed.absent[t][e])
        return "KeyError: " + minera::detail::frame_python_str_repr(key);
    for (const auto& type : keyed.types[t])
      if (type == "dict") return "TypeError: unhashable type: 'dict'";
  }
  for (std::size_t t = 0; t < keyed.types.size(); ++t)
    for (const auto& type : keyed.types[t])
      if (!type.empty()) return "TypeError: can only concatenate str (not \"" + type + "\") to str";
  return {};
}

// pm4py's ETConformance precision joins each trace's prefixes (every event
// but the last) with ",": the first trace in log order holding an object
// other than a str before its last event raises TypeError at the first such
// position (round HG, observed black-box). Empty when none does.
std::string legacy_precision_error(const minera::FrameKeyedActivities& keyed) {
  for (std::size_t t = 0; t < keyed.types.size(); ++t)
    for (std::size_t e = 0; e + 1 < keyed.types[t].size(); ++e)
      if (!keyed.types[t][e].empty() && !(keyed.legacy && keyed.absent[t][e]))
        return "TypeError: sequence item " + std::to_string(e) + ": expected str instance, " + keyed.types[t][e] +
               " found";
  return {};
}

// pm4py's log skeleton conformance pairs a trace's activities a != b: a NaN
// or NaT is unequal to itself, so a trace holding one meets its own
// equivalence (round HG, observed black-box). Drops the deviations the
// label-equal check reports for those pairs.
// pm4py's never_together pairs activities a != b too (round HO, observed
// black-box): a NaN or NaT class of one object starts its own pair at its
// occurrences, each trace holding it takes one off, and the pair stays when
// the rest reaches the noise threshold (a class seen more often than the
// traces holding it).
void add_missing_self_never_together(minera::LogSkeletonModel& model, const minera::FrameKeyedActivities& keyed,
                                     double noise_threshold) {
  std::map<std::string, std::pair<std::size_t, std::size_t>> counts;  // occurrences, traces
  for (std::size_t t = 0; t < keyed.log.traces.size(); ++t) {
    std::set<std::string> seen;
    for (std::size_t e = 0; e < keyed.log.traces[t].events.size() && e < keyed.missing[t].size(); ++e) {
      if (!keyed.missing[t][e]) continue;
      const auto& label = keyed.log.traces[t].events[e].activity;
      auto& [occurrences, traces] = counts[label];
      ++occurrences;
      if (seen.insert(label).second) ++traces;
    }
  }
  bool added = false;
  for (const auto& [label, count] : counts) {
    const auto rest = count.first - count.second;
    if (rest == 0 || static_cast<double>(rest) < static_cast<double>(count.first) * (1.0 - noise_threshold)) continue;
    model.never_together.push_back({label, label});
    added = true;
  }
  if (added) std::sort(model.never_together.begin(), model.never_together.end());
}

bool log_skeleton_considers(const minera::LogSkeletonOptions& options, const std::string& name) {
  return (!options.considered_constraints_present && options.considered_constraints.empty()) ||
         std::find(options.considered_constraints.begin(), options.considered_constraints.end(), name) !=
             options.considered_constraints.end();
}

// The never_together self pair of such a class likewise meets every trace
// holding it (round HO): `model` adds that deviation.
void keep_missing_self_equivalence(std::vector<minera::LogSkeletonConformance>& results,
                                   const minera::FrameKeyedActivities& keyed,
                                   const minera::LogSkeletonModel* model = nullptr) {
  std::set<std::string> missing;
  for (std::size_t t = 0; t < keyed.log.traces.size(); ++t)
    for (std::size_t e = 0; e < keyed.log.traces[t].events.size() && e < keyed.missing[t].size(); ++e)
      if (keyed.missing[t][e]) missing.insert(keyed.log.traces[t].events[e].activity);
  if (missing.empty()) return;
  std::set<std::string> apart;
  if (model)
    for (const auto& pair : model->never_together)
      if (pair.source == pair.target && missing.contains(pair.source)) apart.insert(pair.source);
  for (std::size_t i = 0; i < results.size(); ++i) {
    auto& result = results[i];
    const auto before = result.deviations.size();
    std::erase_if(result.deviations, [&](const minera::LogSkeletonDeviation& deviation) {
      return deviation.constraint == "equivalence" && deviation.relation.source == deviation.relation.target &&
             missing.contains(deviation.relation.source);
    });
    auto dropped = static_cast<long long>(before - result.deviations.size());
    if (i < keyed.log.traces.size())
      for (const auto& label : apart) {
        const auto& events = keyed.log.traces[i].events;
        if (std::none_of(events.begin(), events.end(), [&](const auto& event) { return event.activity == label; }))
          continue;
        minera::LogSkeletonDeviation deviation;
        deviation.constraint = "never_together";
        deviation.relation = {label, label};
        auto at = result.deviations.begin();
        while (at != result.deviations.end() &&
               (at->constraint < deviation.constraint ||
                (at->constraint == deviation.constraint &&
                 std::tie(at->relation.source, at->relation.target) < std::tie(label, label))))
          ++at;
        result.deviations.insert(at, std::move(deviation));
        --dropped;
      }
    if (!dropped) continue;
    result.no_dev_total = static_cast<std::size_t>(static_cast<long long>(result.no_dev_total) - dropped);
    result.dev_fitness = result.no_constr_total == 0
        ? 1.0 : 1.0 - static_cast<double>(result.no_dev_total) / static_cast<double>(result.no_constr_total);
    result.is_fit = result.deviations.empty();
  }
}

// pm4py's transition labelled None (an Alpha net mined on an XES upload's
// log shape keyed by an attribute with a valueless value) is silent: the
// replay fires it to enable others, and an event whose key is None fires it
// as its own (round HG, observed black-box). The net with those transitions
// silent, and the replayed log with those events null, for
// check_conformance_null_silent; nullopt when the model names no None.
struct NoneSilentReplay {
  minera::PetriNet net;
  minera::EventLog log;
};
// The net with the transitions labelled by a None of the model log under
// `model_key` silent (read_xes' legacy objects); nullopt when none is.
std::optional<minera::PetriNet> none_silent_net(const minera::PetriNet& net, const minera::EventLog& model_log,
                                                const std::string& model_key) {
  const auto model = legacy_keyed_family(model_log, model_key, true);
  if (!model) return std::nullopt;
  std::set<std::string> none;
  for (std::size_t t = 0; t < model->types.size(); ++t)
    for (std::size_t e = 0; e < model->types[t].size(); ++e)
      if (model->types[t][e] == "NoneType") none.insert(model->log.traces[t].events[e].activity);
  if (none.empty()) return std::nullopt;
  minera::PetriNetLiteralStorage storage;
  storage.place_count = net.place_count();
  storage.source_storage = net.source();
  storage.sink_storage = net.sink();
  storage.has_source = net.has_source();
  storage.has_sink = net.has_sink();
  storage.transitions = net.transitions();
  storage.activities = net.activities();
  storage.discovery_markings = net.discovery_markings();
  storage.transition_names = net.transition_names();
  storage.place_names = net.place_names();
  bool silenced = false;
  for (auto& transition : storage.transitions)
    if (transition.activity && none.contains(storage.activities[*transition.activity])) {
      transition.activity.reset();
      silenced = true;
    }
  if (!silenced) return std::nullopt;
  return minera::PetriNet::from_literal_storage(std::move(storage));
}

std::optional<NoneSilentReplay> none_silent_replay(const minera::PetriNet& net, const minera::EventLog& model_log,
                                                   const std::string& model_key,
                                                   const minera::FrameKeyedActivities& replayed) {
  auto silent = none_silent_net(net, model_log, model_key);
  if (!silent) return std::nullopt;
  NoneSilentReplay out{std::move(*silent), replayed.log};
  for (std::size_t t = 0; t < out.log.traces.size() && t < replayed.types.size(); ++t)
    for (std::size_t e = 0; e < out.log.traces[t].events.size() && e < replayed.types[t].size(); ++e)
      if (replayed.types[t][e] == "NoneType") {
        auto& event = out.log.traces[t].events[e];
        event.activity.clear();
        event.activity_state = minera::FirstClassAttributeState::kNull;
      }
  return out;
}

void register_activity_selector_values(
    minera::DirectlyFollowsGraph& graph, const minera::EventLog& log,
    std::string_view activity_attribute) {
  if (activity_attribute.empty() || activity_attribute == "concept:name" ||
      activity_attribute == "activity") {
    return;
  }
  for (const auto& trace : log.traces) {
    for (const auto& event : trace.events) {
      if (const auto* value = minera::dfg_event_field_value(
              event, activity_attribute);
          value != nullptr && !trim_text(*value).empty())
        graph.ensure_activity(*value);
    }
  }
}

void register_powl_labels(minera::DirectlyFollowsGraph& graph,
                          const minera::PowlNode& node) {
  if (node.kind() == minera::PowlNodeKind::kTransition) {
    graph.ensure_activity(node.label());
  }
  for (const auto& child : node.children())
    register_powl_labels(graph, child);
}

minera::EventLog project_powl_activity(const minera::EventLog& source,
                                       std::string_view activity_key,
                                       std::string_view timestamp_key,
                                       std::string_view case_id_key =
                                           "case:concept:name") {
  minera::PowlDiscoveryOptions options;
  options.activity_key = std::string(activity_key);
  options.timestamp_key = std::string(timestamp_key);
  options.case_id_key = std::string(case_id_key);
  return minera::normalize_powl_event_log(source, options);
}

// The DataFrame variants below read `frame_table`/`frame_lazy` (a CSV
// session's frame, session_frame_table) when given, else the source's own.
minera::MinimumSelfDistances discover_selected_minimum_self_distances(
    const minera::EventLog& log,
    const minera::MinimumSelfDistanceOptions& options,
    const minera::ActiveEventSource* active_source = nullptr,
    const minera::EventTable* frame_table = nullptr,
    const minera::LazyEventTable* frame_lazy = nullptr) {
  switch (options.variant) {
    case minera::MinimumSelfDistanceVariant::kLog:
      return minera::MinimumSelfDistanceLogDiscovery::apply(active_source ? active_source->checked_log() : log, options);
    case minera::MinimumSelfDistanceVariant::kPandas:
      if (frame_table) return minera::MinimumSelfDistancePandasDiscovery::apply(*frame_table, options);
      return minera::MinimumSelfDistancePandasDiscovery::apply(
          active_source ? active_source->checked_table() : minera::event_log_to_table(log), options);
    case minera::MinimumSelfDistanceVariant::kPolars:
      if (frame_lazy) return minera::MinimumSelfDistancePolarsDiscovery::apply(*frame_lazy, options);
      return minera::MinimumSelfDistancePolarsDiscovery::apply(
          active_source ? active_source->checked_lazy() : minera::event_log_to_lazy_table(log), options);
  }
  throw std::invalid_argument("minimum self-distance variant is invalid");
}

minera::PerformanceSpectrum discover_selected_performance_spectrum(
    const minera::EventLog& log, const std::vector<std::string>& activities,
    const minera::PerformanceSpectrumOptions& options,
    const minera::ActiveEventSource* active_source = nullptr,
    const minera::EventTable* frame_table = nullptr,
    const minera::LazyEventTable* frame_lazy = nullptr) {
  const auto table = [&] {return frame_table ? *frame_table : active_source ? active_source->checked_table() : minera::event_log_to_table(log);};
  const auto lazy = [&] {return frame_lazy ? *frame_lazy : active_source ? active_source->checked_lazy() : minera::event_log_to_lazy_table(log);};
  switch (options.variant) {
    case minera::PerformanceSpectrumVariant::kDataframe:
      return minera::discover_performance_spectrum_dataframe(table(), activities, options);
    case minera::PerformanceSpectrumVariant::kDataframeDisconnected:
      return minera::discover_performance_spectrum_dataframe_disconnected(table(), activities, options);
    case minera::PerformanceSpectrumVariant::kLazyframe:
      return minera::discover_performance_spectrum_lazyframe(lazy(), activities, options);
    case minera::PerformanceSpectrumVariant::kLazyframeDisconnected:
      return minera::discover_performance_spectrum_lazyframe_disconnected(lazy(), activities, options);
    case minera::PerformanceSpectrumVariant::kConnected:
    case minera::PerformanceSpectrumVariant::kDisconnected:
    case minera::PerformanceSpectrumVariant::kLog:
    case minera::PerformanceSpectrumVariant::kLogDisconnected:
      return minera::compute_performance_spectrum(active_source ? active_source->checked_log() : log, activities, options);
  }
  throw std::invalid_argument("performance spectrum variant is invalid");
}

minera::BatchDiscovery discover_selected_batches(
    const minera::EventLog& log, const minera::BatchDiscoveryOptions& options,
    const minera::ActiveEventSource* active_source = nullptr,
    const minera::EventTable* frame_table = nullptr,
    const minera::LazyEventTable* frame_lazy = nullptr) {
  switch (options.variant) {
    case minera::BatchDiscoveryVariant::kLog:
      return minera::BatchLogDiscovery::apply(active_source ? active_source->checked_log() : log, options);
    case minera::BatchDiscoveryVariant::kPandas:
      if (frame_table) return minera::BatchPandasDiscovery::apply(*frame_table, options);
      return minera::BatchPandasDiscovery::apply(
          active_source ? active_source->checked_table() : minera::event_log_to_table(log), options);
    case minera::BatchDiscoveryVariant::kPolars:
      if (frame_lazy) return minera::BatchPolarsDiscovery::apply(*frame_lazy, options);
      return minera::BatchPolarsDiscovery::apply(
          active_source ? active_source->checked_lazy() : minera::event_log_to_lazy_table(log), options);
  }
  throw std::invalid_argument("batch discovery variant is invalid");
}

// The most recently mined log and its discovered nets, kept so the costly
// alignment of a model can be computed on demand (POST /api/align) instead of
// eagerly for every miner on every mine. The app is local and single-user, so
// caching just the latest analysis is enough; a shared_ptr lets a slow
// alignment run on a snapshot without holding the lock.
std::atomic<std::uint64_t> g_query_source_sequence{0};
// Each model import gets a fresh id (0 = none). A client that sends the id it
// was given in the X-Minera-Imported-Model header has its request refused
// when the server's imported model is not that one for the whole request.
std::atomic<std::uint64_t> g_imported_model_sequence{0};
// A CSV source's DataFrame shapes as format_dataframe's frame
// (csv_frame_table), built on first use (session_frame_table) and shared by
// the copies of a session, whose source never changes (round BN).
struct CsvFrameCache {
  std::once_flag table_once, lazy_once, stream_once, indexed_once, indexed_lazy_once;
  std::optional<minera::EventTable> table;
  std::optional<minera::LazyEventTable> lazy;
  std::optional<minera::EventStream> stream;
  std::optional<minera::EventTable> indexed;  // with "@@index" and "@@case_index"
  std::optional<minera::LazyEventTable> indexed_lazy;
  // format_dataframe's typed frame with its gaps missing (round HC).
  std::once_flag typed_once, typed_polars_once, typed_lazy_once;
  std::optional<minera::EventTable> typed, typed_polars;
  std::optional<minera::LazyEventTable> typed_lazy;
};

// pm4py replays the POWL and heuristics nets it builds with its own place
// and transition names: its routing ties go by them (rounds GD and GE), and
// on the POWL net its silent path search follows the arcs in the order its
// converter made them. A route that replays the session's cached net of
// those miners replays this copy instead (round GF): the same net carrying
// pm4py's names (the POWL net with each transition's outputs in that order)
// and each place's consumers in that order. Exports keep the cached net.
struct ReferenceReplayNet {
  minera::PetriNet net;
  std::optional<std::vector<std::vector<std::size_t>>> place_outgoing;
};

std::optional<ReferenceReplayNet> powl_reference_replay_net(const minera::PowlNode& powl,
                                                            const minera::PetriNet& petri) {
  auto names = minera::detail::powl_petri_names(powl, petri);
  if (!names) return std::nullopt;
  ReferenceReplayNet result{minera::detail::powl_replay_net(petri, *names), std::move(names->place_outgoing)};
  result.net.set_place_names(std::move(names->places));
  result.net.set_transition_names(std::move(names->transitions));
  return result;
}

std::optional<ReferenceReplayNet> heuristics_reference_replay_net(
    const minera::HeuristicsNet& heuristics, const minera::PetriNet& petri) {
  auto names = minera::detail::heuristics_petri_names(heuristics);
  if (names.places.size() != petri.place_count() ||
      names.transitions.size() != petri.transitions().size())
    return std::nullopt;
  ReferenceReplayNet result{petri, std::nullopt};
  result.net.set_place_names(std::move(names.places));
  result.net.set_transition_names(std::move(names.transitions));
  return result;
}

struct MinedSession {
  std::uint64_t query_source_id=++g_query_source_sequence;
  std::uint64_t imported_model_id = 0;
  std::shared_ptr<const minera::ActiveEventSource> active_source;
  // Literal/typed/native-flat mining binds defaults to the retained source;
  // legacy grouped-log mining keeps its existing native selector defaults.
  bool active_source_native_dispatch = false;
  bool log_ready = true;
  bool alpha_log_ready = true;
  // Each failed /api/mine family's exception (round IA: /api/discover-graph's
  // footprints on an XES frame session raise the model's own error as the
  // mine's footprints family does, round GR).
  std::map<std::string, std::exception_ptr> family_failures;
  bool inductive_log_ready = true;
  bool tree_ready = true;
  bool graph_ready = true;
  bool declare_ready = true;
  // Round HC: pm4py's playout error of the typed model the family shows.
  std::string declare_playout_error;
  std::string mining_request_id;
  std::string paired_csv_import_error;
  minera::EventLog log;
  // Exact selector/regrouping/order projection used to discover the inductive
  // model. Model-specific replay must use this alphabet rather than the
  // original upload's first-class activity field.
  minera::EventLog inductive_log;
  // Exact activity projection used to discover the Alpha model. Keeping it in
  // the session makes on-demand conformance use the same alphabet as mining.
  minera::EventLog alpha_log;
  minera::DirectlyFollowsGraph graph;
  std::unordered_map<std::string, minera::PetriNet> nets;  // miner id -> net
  // The POWL and heuristics nets as pm4py's replay names them (round GF;
  // ReferenceReplayNet), for the routes that replay the cached net.
  std::unordered_map<std::string, ReferenceReplayNet> replay_nets;
  minera::ProcessTree tree;  // the inductive model, for on-demand BPMN export
  std::optional<minera::PowlNode> powl;  // exact model retained for footprint comparisons
  minera::DeclareModel declare;  // classic Declare, for on-demand playout
  std::string dataset;       // uploaded file name, echoed into XES exports
  std::optional<minera::PnmlDocument> imported_document;
  std::string imported_activity_attribute = "concept:name";
  minera::TokenReplayOptions token_replay;
  minera::InductiveMinerOptions inductive_options;
  std::string alpha_activity_attribute = "concept:name";
  std::string alpha_case_id_attribute = "case:concept:name";
  std::string powl_activity_key = "concept:name";
  // The POWL net's labels of falsy key objects (minera::powl_falsy_labels).
  std::vector<std::string> powl_falsy_labels;
  // pm4py's ETConformance precision on a POWL net keyed by the log's objects
  // (legacy_precision_error; empty: none raises).
  std::string powl_precision_error;
  std::string heuristic_activity_attribute = "concept:name";
  std::string heuristic_case_id_attribute = "case:concept:name";
  std::string powl_timestamp_key = "time:timestamp";
  std::string powl_case_id_key = "case:concept:name";
  // When set, the prepared logs are the active source's own checked log
  // (shared, not copied): they point into active_source, which this session
  // and every copy of it keep alive. The owned members above are then empty.
  const minera::EventLog* log_view = nullptr;
  const minera::EventLog* inductive_log_view = nullptr;
  const minera::EventLog* alpha_log_view = nullptr;
  std::shared_ptr<CsvFrameCache> csv_frame = std::make_shared<CsvFrameCache>();
};

const minera::EventLog& session_log(const MinedSession& session) {
  return session.log_view ? *session.log_view : session.log;
}
const minera::EventLog& session_inductive_log(const MinedSession& session) {
  return session.inductive_log_view ? *session.inductive_log_view : session.inductive_log;
}
const minera::EventLog& session_alpha_log(const MinedSession& session) {
  return session.alpha_log_view ? *session.alpha_log_view : session.alpha_log;
}

// True when a miner's prepared log (normalize_alpha_event_log,
// prepare_inductive_event_log) came back equal to its input in every field
// those preparations can set, so the session can share the input instead of
// keeping a second copy. Event order, grouping and all attributes are
// compared too; any difference keeps the prepared copy.
bool prepared_log_is_identity(const minera::EventLog& prepared, const minera::EventLog& source) {
  if (prepared.traces.size() != source.traces.size() ||
      !(prepared.attributes == source.attributes) || !(prepared.metadata == source.metadata))
    return false;
  for (std::size_t t = 0; t < source.traces.size(); ++t) {
    const auto& a = prepared.traces[t];
    const auto& b = source.traces[t];
    if (a.case_id != b.case_id || a.case_id_state != b.case_id_state ||
        a.case_id_source_key != b.case_id_source_key || !(a.case_id_attribute == b.case_id_attribute) ||
        a.case_id_source_position != b.case_id_source_position ||
        !(a.attributes == b.attributes) || !(a.properties == b.properties) ||
        a.events.size() != b.events.size())
      return false;
    for (std::size_t e = 0; e < b.events.size(); ++e) {
      const auto& x = a.events[e];
      const auto& y = b.events[e];
      if (x.input_order != y.input_order || x.case_id != y.case_id || x.activity != y.activity ||
          x.timestamp != y.timestamp || x.resource != y.resource || x.lifecycle != y.lifecycle ||
          x.case_id_state != y.case_id_state || x.activity_state != y.activity_state ||
          x.timestamp_state != y.timestamp_state || x.resource_state != y.resource_state ||
          x.lifecycle_state != y.lifecycle_state ||
          x.case_id_source_key != y.case_id_source_key || x.activity_source_key != y.activity_source_key ||
          x.timestamp_source_key != y.timestamp_source_key || x.resource_source_key != y.resource_source_key ||
          x.lifecycle_source_key != y.lifecycle_source_key ||
          !(x.activity_attribute == y.activity_attribute) || !(x.timestamp_attribute == y.timestamp_attribute) ||
          !(x.resource_attribute == y.resource_attribute) || !(x.lifecycle_attribute == y.lifecycle_attribute) ||
          x.first_class_source_positions != y.first_class_source_positions ||
          !(x.attributes == y.attributes) || !(x.case_row_attributes == y.case_row_attributes))
        return false;
    }
  }
  return true;
}

// The net a route replays when it replays `net`: for the session's cached
// POWL or heuristics net its copy under pm4py's names (ReferenceReplayNet),
// whose consumer order goes to `place_outgoing` when that is still unset;
// any other net (a conversion variant, an imported model) as it is.
const minera::PetriNet& session_replay_net(
    const MinedSession& session, std::string_view miner, const minera::PetriNet& net,
    std::optional<std::vector<std::vector<std::size_t>>>* place_outgoing = nullptr) {
  const auto cached = session.nets.find(std::string(miner));
  if (cached == session.nets.end() || &cached->second != &net) return net;
  const auto found = session.replay_nets.find(std::string(miner));
  if (found == session.replay_nets.end()) return net;
  if (place_outgoing && !*place_outgoing) *place_outgoing = found->second.place_outgoing;
  return found->second.net;
}

// session_replay_net for a token replay: when `options` name nothing, they
// take the replay net's names and consumer order explicitly, as the GD and
// GE replays passed them.
const minera::PetriNet& session_replay_net(const MinedSession& session, std::string_view miner,
                                           const minera::PetriNet& net,
                                           minera::TokenReplayOptions& options) {
  if (!options.place_names.empty() || !options.transition_names.empty() ||
      options.nullable_transition_names || options.place_outgoing_transition_order)
    return net;
  const auto& replay = session_replay_net(session, miner, net, &options.place_outgoing_transition_order);
  if (&replay == &net) return net;
  if (replay.place_names()) options.place_names = *replay.place_names();
  options.nullable_transition_names = replay.transition_names();
  return replay;
}

// The Monte Carlo and stochastic playout routes fit their map or weights on
// the named replay copy of a cached POWL or heuristics net (round GG), as the
// stochastic map does since round GF: pm4py fits the net it built, whose
// replay ties go by its names and, on the POWL net, its consumer order. The
// fit keeps the cached net's indices; the run simulates the cached net.
// Round IC (frame_stochastic_fit, below).
bool xes_frame_session(const MinedSession& session);
const minera::EventLog& require_prepared_log(const MinedSession& session);
struct FrameStochasticFit {
  std::shared_ptr<const minera::EventLog> log;
  std::shared_ptr<const std::vector<std::vector<std::size_t>>> sequences;
};
std::optional<FrameStochasticFit> frame_stochastic_fit(const MinedSession& session, std::string_view miner,
                                                       const minera::EventLog& fit_log,
                                                       const minera::PetriNet& replay_net,
                                                       const minera::TokenReplayOptions& replay);

minera::MonteCarloResult session_monte_carlo(const MinedSession& session, std::string_view miner,
                                             const minera::EventLog& log,
                                             const minera::PetriNet& net,
                                             minera::MonteCarloOptions options) {
  const minera::PetriNet* fit_net = &net;
  if (options.place_names.empty() && options.transition_names.empty() &&
      !options.place_outgoing_transition_order)
    fit_net = &session_replay_net(session, miner, net, &options.place_outgoing_transition_order);
  // An XES frame session fits its map as pm4py does on the frame (round IC).
  if (!options.fit_source && xes_frame_session(session))
    options.fit_source = [&session, miner, &log, fit_net](const minera::TokenReplayOptions& replay) {
      minera::MonteCarloOptions::FitSource source;
      if (auto frame = frame_stochastic_fit(session, miner, miner == "powl" ? log : require_prepared_log(session),
                                            *fit_net, replay)) {
        source.log = std::move(frame->log);
        source.activation_sequences = std::move(frame->sequences);
      }
      return source;
    };
  if (fit_net != &net)
    return minera::monte_carlo(net, minera::fit_monte_carlo_options(log, *fit_net, options));
  return minera::monte_carlo(log, net, options);
}

void fit_session_stochastic_playout(const MinedSession& session, std::string_view miner,
                                    const minera::EventLog& log, const minera::PetriNet& net,
                                    minera::StochasticPlayoutOptions& options) {
  if (!options.transition_weights.empty()) return;
  const minera::PetriNet* fit_net = &net;
  if (!options.fitting_place_outgoing_transition_order)
    fit_net = &session_replay_net(session, miner, net, &options.fitting_place_outgoing_transition_order);
  // An XES frame session fits its weights as pm4py's stochastic playout
  // fits its map on the frame (get_map_from_log_and_net; round ID, as the
  // map and Monte Carlo since round IC).
  if (!options.fitting_source && xes_frame_session(session))
    options.fitting_source = [&session, miner, &log, fit_net](const minera::TokenReplayOptions& replay) {
      minera::StochasticPlayoutOptions::FittingSource source;
      if (auto frame = frame_stochastic_fit(session, miner, miner == "powl" ? log : require_prepared_log(session),
                                            *fit_net, replay)) {
        source.log = std::move(frame->log);
        source.activation_sequences = std::move(frame->sequences);
      }
      return source;
    };
  if (fit_net != &net || options.fitting_source)
    options.transition_weights = minera::fit_stochastic_transition_weights(*fit_net, log, options);
}

const minera::EventLog& require_prepared_log(const MinedSession& session) {
  if (!session.log_ready) throw std::invalid_argument(
      "the active source has no prepared EventLog; inspect its preparation error");
  return session_log(session);
}

const minera::ProcessTree& require_process_tree(const MinedSession& session) {
  if (!session.tree_ready) throw std::invalid_argument(
      "the active source has no successfully discovered process tree");
  return session.tree;
}

const minera::DirectlyFollowsGraph& require_graph(const MinedSession& session) {
  if (!session.graph_ready) throw std::invalid_argument(
      "the active source has no successfully discovered directly-follows graph");
  return session.graph;
}

std::optional<minera::EventStream> csv_frame_stream(const minera::ActiveEventSource& source);

// A CSV session's table as format_dataframe's frame (csv_frame_table without
// the index columns); null for other sources, or when the source's rows and
// events do not pair up. pm4py's DataFrame functions read that frame, and
// several follow its row order where the upload's file order differs
// (minimum self-distances, batches, the transition system, the discovery,
// conversion and constraint routes; round BN, observed black-box).
const minera::EventTable* session_frame_table(const MinedSession& session) {
  if (!session.active_source || !session.csv_frame) return nullptr;
  auto& cache = *session.csv_frame;
  std::call_once(cache.table_once, [&] {
    try {
      cache.table = csv_frame_table(*session.active_source, false);
    } catch (const std::exception&) {
      // the routes report the source's own error
    }
  });
  return cache.table ? &*cache.table : nullptr;
}

const minera::LazyEventTable* session_frame_lazy(const MinedSession& session) {
  const auto* table = session_frame_table(session);
  if (!table) return nullptr;
  auto& cache = *session.csv_frame;
  std::call_once(cache.lazy_once, [&] {cache.lazy = minera::LazyEventTable::from_table(*table);});
  return cache.lazy ? &*cache.lazy : nullptr;
}

// The frame with format_dataframe's "@@index" and "@@case_index" columns,
// whose "@@index" the batches read as the default event id, its NaN cells
// null (round BN) and its cells typed (round BO).
const minera::EventTable* session_indexed_frame_table(const MinedSession& session) {
  if (!session.active_source || !session.csv_frame) return nullptr;
  auto& cache = *session.csv_frame;
  std::call_once(cache.indexed_once, [&] {
    try {
      cache.indexed = indexed_csv_frame_table(*session.active_source);
    } catch (const std::exception&) {
      // the routes report the source's own error
    }
  });
  return cache.indexed ? &*cache.indexed : nullptr;
}

const minera::LazyEventTable* session_indexed_frame_lazy(const MinedSession& session) {
  const auto* table = session_indexed_frame_table(session);
  if (!table) return nullptr;
  auto& cache = *session.csv_frame;
  std::call_once(cache.indexed_lazy_once, [&] {cache.indexed_lazy = minera::LazyEventTable::from_table(*table);});
  return cache.indexed_lazy ? &*cache.indexed_lazy : nullptr;
}

// A CSV session's event stream in the frame's order (csv_frame_stream).
const minera::EventStream* session_frame_stream(const MinedSession& session) {
  if (!session.active_source || !session.csv_frame) return nullptr;
  auto& cache = *session.csv_frame;
  std::call_once(cache.stream_once, [&] {
    try {
      cache.stream = csv_frame_stream(*session.active_source);
    } catch (const std::exception&) {
      // the routes report the source's own error
    }
  });
  return cache.stream ? &*cache.stream : nullptr;
}

minera::EventDataView cached_source_view(const MinedSession& session,
                                       minera::EventDataKind kind) {
  if (session.active_source) {
    if (kind == minera::EventDataKind::kEventStream)
      if (const auto* stream = session_frame_stream(session)) return minera::EventDataView(*stream);
    if (kind == minera::EventDataKind::kEventTable)
      if (const auto* table = session_frame_table(session)) return minera::EventDataView(*table);
    if (kind == minera::EventDataKind::kLazyEventTable)
      if (const auto* lazy = session_frame_lazy(session)) return minera::EventDataView(*lazy);
    return session.active_source->view(kind);
  }
  if (kind == minera::EventDataKind::kEventLog)
    return minera::EventDataView(require_prepared_log(session));
  throw std::invalid_argument("this cached source has no retained flat native input");
}

// The session's input in the shape it was mined as (a CSV upload's stream
// and table shapes in the frame's order), else its prepared log.
minera::EventDataView session_selected_view(const MinedSession& session) {
  if (!session.active_source) return minera::EventDataView(require_prepared_log(session));
  const auto kind = session.active_source->selected_kind();
  if (kind != minera::EventDataKind::kEventLog) return cached_source_view(session, kind);
  return session.active_source->selected_view();
}

// The events of each <trace> of an XES document in file order (round HT), a
// light scan of the tags (comments, CDATA, declarations and quoted attribute
// values skipped); nullopt for a compressed or unreadable document.
std::optional<std::vector<std::size_t>> xes_trace_event_counts(std::string_view xml) {
  if (xml.size() >= 2 && static_cast<unsigned char>(xml[0]) == 0x1f && static_cast<unsigned char>(xml[1]) == 0x8b)
    return std::nullopt;
  std::vector<std::size_t> counts;
  bool in_trace = false;
  std::size_t at = 0;
  const auto local = [](std::string_view name) {
    const auto colon = name.rfind(':');
    return colon == std::string_view::npos ? name : name.substr(colon + 1);
  };
  while ((at = xml.find('<', at)) != std::string_view::npos) {
    if (xml.compare(at, 4, "<!--") == 0) {
      const auto end = xml.find("-->", at + 4);
      if (end == std::string_view::npos) return std::nullopt;
      at = end + 3;
      continue;
    }
    if (xml.compare(at, 9, "<![CDATA[") == 0) {
      const auto end = xml.find("]]>", at + 9);
      if (end == std::string_view::npos) return std::nullopt;
      at = end + 3;
      continue;
    }
    const bool closing = at + 1 < xml.size() && xml[at + 1] == '/';
    const auto name_at = at + (closing ? 2 : 1);
    auto name_end = name_at;
    while (name_end < xml.size() && !std::isspace(static_cast<unsigned char>(xml[name_end])) && xml[name_end] != '>' &&
           xml[name_end] != '/')
      ++name_end;
    const auto name = local(xml.substr(name_at, name_end - name_at));
    // The tag's end, outside quoted attribute values.
    auto end = name_end;
    char quote = 0;
    for (; end < xml.size(); ++end) {
      const char c = xml[end];
      if (quote) {
        if (c == quote) quote = 0;
      } else if (c == '"' || c == '\'') {
        quote = c;
      } else if (c == '>') {
        break;
      }
    }
    if (end >= xml.size()) return std::nullopt;
    const bool self_closing = !closing && end > at && xml[end - 1] == '/';
    if (name == "trace") {
      if (closing) in_trace = false;
      else {
        counts.push_back(0);
        in_trace = !self_closing;
      }
    } else if (name == "event" && !closing && in_trace) {
      ++counts.back();
    }
    at = end + 1;
  }
  return counts;
}

// The source trace of each record of an XES upload's stream or pandas frame
// (round HT): a NaN case value a trace held is one object per trace in the
// diagnostics tables (pandas_nan_identities). The importer merges traces of
// one case id, so the traces are counted from the document; empty for other
// sources or where the counts do not meet the rows.
std::vector<std::size_t> xes_record_traces(const minera::ActiveEventSource& source) {
  if (source.file().format != "xes") return {};
  const auto kind = source.selected_kind();
  if (kind != minera::EventDataKind::kEventStream && kind != minera::EventDataKind::kEventTable) return {};
  const auto counts = xes_trace_event_counts(source.file().bytes);
  if (!counts) return {};
  std::vector<std::size_t> file_rows;
  for (std::size_t t = 0; t < counts->size(); ++t) file_rows.insert(file_rows.end(), (*counts)[t], t);
  const auto* original = source.original_table_if_available();
  if (!original || original->rows.size() != file_rows.size()) return {};
  const auto rows = kind == minera::EventDataKind::kEventStream ? source.checked_stream().size() : source.checked_table().size();
  const auto& ordinals = source.source_row_ordinals();
  std::vector<std::size_t> out;
  out.reserve(rows);
  for (std::size_t row = 0; row < rows; ++row) {
    const auto ordinal = ordinals.size() == rows ? ordinals[row] : row;
    if (ordinal >= file_rows.size()) return {};
    out.push_back(file_rows[ordinal]);
  }
  return out;
}

// The frame columns of a CSV upload mined as a pandas or Polars frame
// (round GI), else nullptr.
const minera::DataFrameColumns* csv_frame_columns(const MinedSession& session) {
  if (!session.active_source || session.active_source->file().format != "csv") return nullptr;
  const auto kind = session.active_source->selected_kind();
  if (kind != minera::EventDataKind::kEventTable && kind != minera::EventDataKind::kLazyEventTable) return nullptr;
  const auto& log = session.active_source->checked_log();
  return log.dataframe_columns && log.dataframe_columns->csv_text ? log.dataframe_columns.get() : nullptr;
}

// A CSV upload's frame as the typed table the XES frame paths read (round
// HC, observed black-box): pm4py's Alpha, Inductive, log skeleton, temporal
// profile and Heuristics++ read format_dataframe's frame, each cell the
// object read_csv typed it as (numbers, booleans, UTC dates, text), its gaps
// (NaN, NaT) as read_xes's frame holds an event without the key (a column
// without any value keeps its NaN cells: read_csv keeps the column), or the
// Polars copy of that frame, where a gap is null and an object column
// (Python ints, or booleans beside a gap, even one in a row format_dataframe
// drops) holds str() of each object. formatted_csv_frame_table so adjusted.
std::optional<minera::EventTable> typed_csv_frame_table(const minera::ActiveEventSource& source, bool polars) {
  std::optional<minera::EventTable> slot;
  try {
    slot = formatted_csv_frame_table(source);
  } catch (const std::exception&) {
    // the routes report the source's own error
  }
  if (!slot) return slot;
  const auto& log = source.checked_log();
  const auto* frame = log.dataframe_columns.get();
  auto& table = *slot;
  const auto gap = [](const std::optional<minera::EventAttribute>& cell) {
    if (!cell || cell->is_null) return true;
    const auto* number = std::get_if<double>(&cell->typed_value);
    return number != nullptr && std::isnan(*number);
  };
  for (std::size_t at = 0; at < table.columns.size(); ++at) {
    const bool empty = std::all_of(table.rows.begin(), table.rows.end(), [&](const auto& row) {
      return at >= row.size() || gap(row[at]);
    });
    const auto column = frame ? csv_frame_column(*frame, table.columns[at]) : std::nullopt;
    const bool objects = polars && column && column->role != minera::FirstClassAttributeRole::kCaseId &&
                         (column->type == minera::DataFrameColumnType::kObject ||
                          (column->type == minera::DataFrameColumnType::kBool && column->missing_cell));
    for (auto& row : table.rows) {
      if (at >= row.size()) continue;
      auto& cell = row[at];
      if (gap(cell)) {
        if (!empty) {
          cell.reset();
          continue;
        }
        // A column without any value: its cells gaps the frame holds.
        minera::EventAttribute absent{table.columns[at], "", minera::AttributeKind::kString};
        absent.is_null = true;
        absent.xes_public_shape = minera::XesPublicShape::kAbsent;
        cell = std::move(absent);
        continue;
      }
      if (objects) {
        const auto text = minera::python::str(minera::python::from_attribute(*cell));
        cell = minera::EventAttribute{cell->key, text, minera::AttributeKind::kString};
      }
    }
  }
  // The frame's column order (read_csv's header, then the copies and the
  // index columns), which Polars' plans list: a case column under the
  // header case:concept:name stays first.
  if (frame && !frame->order.empty()) {
    std::vector<std::size_t> permutation;
    for (const auto& name : frame->order) {
      const auto found = std::find(table.columns.begin(), table.columns.end(), name);
      if (found != table.columns.end()) permutation.push_back(static_cast<std::size_t>(found - table.columns.begin()));
    }
    for (std::size_t at = 0; at < table.columns.size(); ++at)
      if (std::find(permutation.begin(), permutation.end(), at) == permutation.end()) permutation.push_back(at);
    const auto permute = [&](auto& values) {
      if (values.size() != permutation.size()) return;
      std::remove_reference_t<decltype(values)> ordered;
      ordered.reserve(values.size());
      for (const auto at : permutation) ordered.push_back(std::move(values[at]));
      values = std::move(ordered);
    };
    permute(table.columns);
    permute(table.dtypes);
    permute(table.categorical_dtypes);
    for (auto& row : table.rows) {
      row.resize(permutation.size());
      permute(row);
    }
    table.metadata.properties.push_back(
        minera::EventAttribute{minera::detail::kFrameColumnOrderProperty, "true", minera::AttributeKind::kString});
  }
  return slot;
}

const minera::EventTable* session_typed_frame_table(const MinedSession& session, bool polars = false) {
  if (!session.active_source || !session.csv_frame) return nullptr;
  auto& cache = *session.csv_frame;
  std::call_once(polars ? cache.typed_polars_once : cache.typed_once, [&] {
    (polars ? cache.typed_polars : cache.typed) = typed_csv_frame_table(*session.active_source, polars);
  });
  auto& slot = polars ? cache.typed_polars : cache.typed;
  return slot ? &*slot : nullptr;
}

const minera::LazyEventTable* session_typed_frame_lazy(const MinedSession& session) {
  const auto* table = session_typed_frame_table(session, true);
  if (!table) return nullptr;
  auto& cache = *session.csv_frame;
  std::call_once(cache.typed_lazy_once, [&] {cache.typed_lazy = minera::LazyEventTable::from_table(*table);});
  return cache.typed_lazy ? &*cache.typed_lazy : nullptr;
}

// That frame, for a family keyed by `key`, when the column holds other
// values than text or has gaps (the text frame answers otherwise), or when
// `start_key` names a start column of the frame whose values are no dates
// or that has a gap (pm4py's Alpha and Heuristics++ sort and compare its
// objects, NaT last); nullopt for
// other sessions, a key naming no column of the frame, the case column or
// a column the frame's copies replace.
std::optional<minera::EventDataView> csv_typed_frame_view(const MinedSession& session, std::string key,
                                                          const std::string* start_key = nullptr) {
  const auto* frame = csv_frame_columns(session);
  if (!frame) return std::nullopt;
  const auto& source = *session.active_source;
  const bool polars = source.selected_kind() == minera::EventDataKind::kLazyEventTable;
  const auto* table = session_typed_frame_table(session, polars);
  if (!table) return std::nullopt;
  const auto view = [&]() -> std::optional<minera::EventDataView> {
    if (!polars) return minera::EventDataView(*table);
    const auto* lazy = session_typed_frame_lazy(session);
    if (!lazy) return std::nullopt;
    return minera::EventDataView(*lazy);
  };
  const auto held = [&](const std::string& name) {
    return std::find(table->columns.begin(), table->columns.end(), name) != table->columns.end();
  };
  if (start_key && !start_key->empty()) {
    const auto start = csv_frame_column(*frame, *start_key);
    const auto at = std::find(table->columns.begin(), table->columns.end(), *start_key);
    // A date column with a gap (NaT) too.
    const bool dates_only =
        start && start->type == minera::DataFrameColumnType::kDate && at != table->columns.end() &&
        std::all_of(table->rows.begin(), table->rows.end(), [&](const auto& row) {
          const auto index = static_cast<std::size_t>(at - table->columns.begin());
          return index < row.size() && row[index] && !row[index]->is_null;
        });
    if (start && start->role == minera::FirstClassAttributeRole::kNone && !dates_only &&
        !csv_frame_replaced_column(source, *start_key) && held(*start_key))
      return view();
  }
  if (key.empty()) key = "concept:name";
  if (key == "case:concept:name" || key == "concept:name" || key == "time:timestamp" ||
      key == source.selectors().case_id_key || key == source.selectors().activity_key ||
      csv_frame_replaced_column(source, key))
    return std::nullopt;
  const auto column = csv_frame_column(*frame, key);
  if (!column || column->role == minera::FirstClassAttributeRole::kCaseId) return std::nullopt;
  const auto typed = minera::detail::xes_frame_activity_column(*table, key, polars);
  if (!typed) return std::nullopt;
  const bool gaps = std::any_of(typed->cells.begin(), typed->cells.end(), [](const auto& cell) { return cell.missing; });
  if (!typed->typed && !gaps) return std::nullopt;
  return view();
}

// Round HX: that frame also where pm4py reads it for a key the text frame
// would answer: time:timestamp (format_dataframe's UTC dates), a column the
// frame lacks (pm4py's KeyError or Polars' plan error) or, on Polars, the
// case column (DuplicateError), as round HW's log skeleton does.
// Round HY: `case_key` also for pandas' case column (Heuristics, Inductive,
// temporal profile: pm4py's KeyError or ValueError of the column read twice).
std::optional<minera::EventDataView> csv_typed_frame_view_any_key(const MinedSession& session, const std::string& key,
                                                                  const std::string* start_key = nullptr,
                                                                  bool case_key = false) {
  if (auto typed = csv_typed_frame_view(session, key, start_key)) return typed;
  if (!csv_frame_columns(session)) return std::nullopt;
  const bool polars = session.active_source->selected_kind() == minera::EventDataKind::kLazyEventTable;
  const auto* table = session_typed_frame_table(session, polars);
  if (!table) return std::nullopt;
  if (key == "time:timestamp" || ((polars || case_key) && key == "case:concept:name") ||
      (!key.empty() && std::find(table->columns.begin(), table->columns.end(), key) == table->columns.end())) {
    if (!polars) return minera::EventDataView(*table);
    if (const auto* lazy = session_typed_frame_lazy(session)) return minera::EventDataView(*lazy);
  }
  return std::nullopt;
}

// pm4py's temporal profile on a CSV upload's frame (round GR, observed
// black-box): without a start key it reads the frame's start_timestamp
// column when the frame has one, else the timestamp itself (the routes fill
// in time:timestamp); pandas then compares the timestamp with a start
// column of numbers or text at once and raises, business hours or not.
// Round GS (observed black-box): Polars resolves the pair frame's plan over
// the frame's dtypes (detail::polars_tp_dtype_error, as on an XES upload's
// frame but over the frame's own "@@index" and no row index), with business
// hours only its filter, the pairs that pass it then reaching the UDF; a
// missing timestamp column fails at the with_columns. pandas with business
// hours and the timestamp as its own start measures its pairs with
// BusinessHours row by row. kEmpty: no pair reaches the flow time, so the
// profile is empty and the conformance lists its cases without deviations.
enum class CsvFrameTpVerdict { kRun, kEmpty };

// `polars_start_name`: the pair frame's name for an explicit start key that
// names the timestamp on Polars (its "_2" copy keeps it), else empty.
CsvFrameTpVerdict csv_frame_temporal_start(const MinedSession& session, minera::EventDataKind kind,
                                           minera::TemporalProfileOptions& options, bool explicit_start,
                                           std::string* polars_start_name = nullptr,
                                           std::string* polars_timestamp_name = nullptr) {
  using Verdict = CsvFrameTpVerdict;
  if (polars_start_name) polars_start_name->clear();
  if (polars_timestamp_name) polars_timestamp_name->clear();
  if (!session.active_source || session.active_source->file().format != "csv") return Verdict::kRun;
  if (kind != minera::EventDataKind::kEventTable && kind != minera::EventDataKind::kLazyEventTable) return Verdict::kRun;
  const auto& log = session.active_source->checked_log();
  if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return Verdict::kRun;
  const auto column = [&](const std::string& key) -> const minera::DataFrameColumn* {
    for (const auto& entry : log.dataframe_columns->columns)
      if (entry.key == key) return &entry;
    return nullptr;
  };
  const auto& source = options.source_timestamp_attribute.empty() ? options.source_completion_timestamp_attribute
                                                                  : options.source_timestamp_attribute;
  const std::string timestamp = source.empty() ? std::string("time:timestamp") : source;
  if (!explicit_start) {
    options.target_timestamp_attribute = column("start_timestamp") ? std::string("start_timestamp") : timestamp;
    options.target_start_timestamp_attribute.clear();
  }
  const auto& order = log.dataframe_columns->order;
  const auto in_frame = [&](const std::string& key) {
    return std::find(order.begin(), order.end(), key) != order.end();
  };
  // Round HX: an activity key naming no column of the frame fails pm4py's
  // column selection before any comparison (the typed frame path's error).
  // Polars' plan fails at its comparisons first (its own verdict below).
  if (const auto& key = options.activity_attribute;
      kind == minera::EventDataKind::kEventTable && !key.empty() && key != "concept:name" && !in_frame(key))
    return Verdict::kRun;
  const auto& start = options.target_timestamp_attribute.empty() ? options.target_start_timestamp_attribute
                                                                 : options.target_timestamp_attribute;
  const auto* time_column = column(timestamp);
  using P = minera::detail::PolarsTpDtype;
  // The frame's cells of `key` in "@@index" order (null for a NaN cell).
  const auto* frame = session_indexed_frame_table(session);
  const auto cells = [&](const std::string& key, minera::FirstClassAttributeRole role) {
    std::vector<const minera::EventAttribute*> out;
    if (!frame) return out;
    const auto name = csv_frame_key(*session.active_source, role, key);
    const auto found = std::find(frame->columns.begin(), frame->columns.end(), name);
    if (found == frame->columns.end()) return out;
    const auto at = static_cast<std::size_t>(found - frame->columns.begin());
    for (const auto& row : frame->rows)
      out.push_back(at < row.size() && row[at] && !row[at]->is_null && !row[at]->value.empty() ? &*row[at] : nullptr);
    return out;
  };
  const bool lazy_frame_kind = kind == minera::EventDataKind::kLazyEventTable;
  // A Boolean column with a gap: read_csv's object column of Python bools
  // and NaN (round GS, observed black-box), text in Polars' copy.
  const auto bool_gap = [&](const minera::DataFrameColumn& entry) {
    if (entry.type != minera::DataFrameColumnType::kBool) return false;
    // A gap in a row format_dataframe dropped counts too (round GW).
    if (entry.missing_cell) return true;
    const auto held = cells(entry.key, entry.role);
    return std::find(held.begin(), held.end(), nullptr) != held.end();
  };
  // read_csv's uint64 column: ints, one past int64 (none negative; round GW).
  const auto past_int64 = [](const std::string& text) {
    return !text.empty() && std::all_of(text.begin(), text.end(), [](char c) { return c >= '0' && c <= '9'; }) &&
           (text.size() > 19 || (text.size() == 19 && text > "9223372036854775807"));
  };
  const auto uint64_column = [&](const minera::DataFrameColumn& entry) {
    if (entry.type != minera::DataFrameColumnType::kInt64) return false;
    for (const auto* cell : cells(entry.key, entry.role))
      if (cell && past_int64(cell->value)) return true;
    return false;
  };
  const auto dtype_of = [&](const minera::DataFrameColumn& entry) {
    if (bool_gap(entry)) return P::kS;
    switch (entry.type) {
      case minera::DataFrameColumnType::kDate: return P::kD;
      case minera::DataFrameColumnType::kInt64: return lazy_frame_kind && uint64_column(entry) ? P::kU : P::kI;
      case minera::DataFrameColumnType::kFloat64: return P::kF;
      case minera::DataFrameColumnType::kBool: return P::kB;
      default: return P::kS;  // text; object columns read as String in Polars' copy
    }
  };
  // A present cell as a number in Polars' casts (a date by its instant in the
  // column's unit), or as text.
  struct Value {
    bool text = false;
    long double number = 0;
    std::string string;
  };
  const bool lazy_frame = kind == minera::EventDataKind::kLazyEventTable;
  // `int64_cast`: Polars compares a UInt64 column beside dates through an
  // Int64 cast, which nulls an int past int64 (round GW).
  const auto value_of = [lazy_frame](const minera::EventAttribute& cell, P p, bool nanoseconds,
                                     bool int64_cast = false) -> std::optional<Value> {
    Value out;
    switch (p) {
      case P::kD: {
        const auto parsed = minera::parse_timestamp_exact(cell.value);
        if (!parsed) return std::nullopt;
        out.number = nanoseconds ? static_cast<long double>(parsed->seconds) * 1e9L + parsed->nanoseconds
                                 : static_cast<long double>(parsed->seconds) * 1e6L + parsed->nanoseconds / 1000;
        return out;
      }
      case P::kS:
        out.text = true;
        if (const auto* b = std::get_if<bool>(&cell.typed_value)) out.string = *b ? "True" : "False";
        else out.string = cell.value;
        return out;
      default:
        if (const auto* i = std::get_if<std::int64_t>(&cell.typed_value)) out.number = static_cast<long double>(*i);
        else if (const auto* d = std::get_if<double>(&cell.typed_value)) out.number = *d;
        else if (const auto* b = std::get_if<bool>(&cell.typed_value)) out.number = *b ? 1 : 0;
        else if ((!lazy_frame && (p == P::kI || p == P::kF)) || (p == P::kU && !int64_cast)) {
          // An int past int64 (uint64, or a Python int of an object column)
          // compares as itself in pandas, and in Polars' UInt64 column but
          // beside dates; Polars' Int64 cast leaves no pair.
          char* end = nullptr;
          out.number = std::strtold(cell.value.c_str(), &end);
          if (end == cell.value.c_str() || *end != '\0') return std::nullopt;
        } else return std::nullopt;
        if (p == P::kB) out.string = out.number != 0 ? "true" : "false";
        return out;
    }
  };
  // Whether a pair of one case (the earlier row's lower "@@index" first) has
  // the earlier timestamp at most the later start, as `less_equal` compares.
  const auto any_pair = [&](const std::string& start_key, P t, P s, bool nanoseconds, bool compare = true) {
    const auto cases = cells(options.case_id_attribute, minera::FirstClassAttributeRole::kCaseId);
    const auto times = cells(timestamp, minera::FirstClassAttributeRole::kTimestamp);
    const auto starts = start_key == timestamp ? times : cells(start_key, minera::FirstClassAttributeRole::kNone);
    if (cases.empty() || times.size() != cases.size() || starts.size() != cases.size()) return false;
    std::map<std::string, std::vector<std::size_t>> rows;
    for (std::size_t row = 0; row < cases.size(); ++row)
      if (cases[row]) rows[cases[row]->value].push_back(row);
    for (const auto& [id, members] : rows) {
      (void)id;
      for (std::size_t a = 0; a < members.size(); ++a) {
        if (!times[members[a]]) continue;
        const bool int64_cast = t == P::kD || s == P::kD;
        const auto earlier = value_of(*times[members[a]], t, nanoseconds, int64_cast);
        if (!earlier) continue;
        for (std::size_t b = a + 1; b < members.size(); ++b) {
          if (!starts[members[b]]) continue;
          const auto later = value_of(*starts[members[b]], s, nanoseconds, int64_cast);
          if (!later) continue;
          if (!compare) return true;
          // Text beside text, or a Boolean's "true"/"false" beside text.
          const bool by_text = earlier->text || later->text;
          if (by_text ? earlier->string <= later->string : earlier->number <= later->number) return true;
        }
      }
    }
    return false;
  };
  if (kind == minera::EventDataKind::kLazyEventTable) {
    if (order.empty()) return Verdict::kRun;
    // The frame's names: format_dataframe's copies of the selected columns
    // (the routes read them under the CSV's headers).
    const auto& selectors = session.active_source->selectors();
    const auto frame_name = [&](const std::string& key, const std::string& selected, const char* standard) {
      return key == selected && in_frame(standard) ? std::string(standard) : key;
    };
    const auto frame_timestamp = frame_name(timestamp, selectors.timestamp_key, "time:timestamp");
    if (!in_frame(frame_timestamp))
      throw std::invalid_argument(
          minera::detail::polars_df_missing_column_error(frame_timestamp, order, {"with_columns"}, "with_columns"));
    // pm4py's own start key without one given; a start column it names is
    // read, else the timestamp is its own start.
    const std::string start_key = explicit_start && !start.empty() ? frame_name(start, selectors.timestamp_key, "time:timestamp")
                                                                   : std::string("start_timestamp");
    if (explicit_start && start_key == frame_timestamp && polars_start_name) *polars_start_name = frame_timestamp;
    if (polars_timestamp_name) *polars_timestamp_name = frame_timestamp;
    const bool start_held = start_key != frame_timestamp && in_frame(start_key);
    if (!time_column) time_column = column(frame_timestamp);
    const auto* start_column = start_held ? column(start_key) : time_column;
    if (!time_column || !start_column) return Verdict::kRun;
    const auto t = dtype_of(*time_column), s = dtype_of(*start_column);
    if (t == P::kD && s == P::kD) return Verdict::kRun;
    const bool nanoseconds = (t == P::kD ? time_column : start_column)->nanoseconds;
    std::string side;
    if (start_held) {
      const auto frame_case = frame_name(options.case_id_attribute, selectors.case_id_key, "case:concept:name");
      const auto frame_activity = frame_name(options.activity_attribute, selectors.activity_key, "concept:name");
      std::vector<std::string> selected;
      for (const auto& name : order)
        if (name == frame_case || name == frame_activity || name == frame_timestamp || name == start_key ||
            name == "@@index")
          selected.push_back(name);
      const std::vector<std::string> sort_by{frame_case, start_key, frame_timestamp};
      for (const char* name : {"LEFT", "RIGHT"})
        side += "    " + std::string(name) + " PLAN ON: [col(" +
                minera::detail::polars_frame_quoted(frame_case) + ")]\n      SORT BY " +
                minera::detail::polars_plan_cols(sort_by) + "\n        SELECT " +
                minera::detail::polars_plan_cols(selected) + "\n          " + minera::detail::polars_df_node(order) +
                "\n";
    }
    const auto alias = start_held || start_key == frame_timestamp ? start_key : std::string("start_timestamp");
    if (!options.use_business_hours) {
      if (auto error = minera::detail::polars_tp_dtype_error(t, s, frame_timestamp, alias, side, nanoseconds))
        throw std::invalid_argument(*error);
      return Verdict::kRun;
    }
    if (auto error = minera::detail::polars_tp_business_dtype_error(t, s, frame_timestamp, alias, side, nanoseconds))
      throw std::invalid_argument(*error);
    if (any_pair(start_held ? start_key : timestamp, t, s, nanoseconds))
      throw std::invalid_argument(minera::detail::polars_tp_udf_error(t, s, frame_timestamp, alias));
    return Verdict::kEmpty;
  }
  if (start.empty() || start == timestamp) {
    // The timestamp as its own start: pandas reads the column (KeyError),
    // then measures the pairs with .dt, or with business hours row by row
    // (a value that is no datetime raises in BusinessHours; no pair leaves
    // an empty frame, kPandasBusinessEmptyFlow).
    if (order.empty()) return Verdict::kRun;
    if (std::find(order.begin(), order.end(), timestamp) == order.end())
      throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(timestamp));
    if (!time_column) return Verdict::kRun;
    const bool object_bools = bool_gap(*time_column);
    // An object column of Python ints (round GT) measures as numbers do.
    const bool object_ints = time_column->type == minera::DataFrameColumnType::kObject;
    const auto t = object_bools ? P::kB : object_ints ? P::kI : dtype_of(*time_column);
    if (t == P::kD) return Verdict::kRun;
    if (options.use_business_hours) {
      if (!any_pair(timestamp, t, t, false)) throw std::invalid_argument(minera::detail::kPandasBusinessEmptyFlow);
      throw std::invalid_argument(t == P::kS ? std::string("TypeError: str.replace() takes no keyword arguments")
                                             : std::string("AttributeError: '") +
                                                   (t == P::kI ? "int" : t == P::kF ? "float" : "bool") +
                                                   "' object has no attribute 'replace'");
    }
    // Numbers (Python bools of an object column too) subtract and fail at
    // .dt; text subtracts only when a pair passes the filter; numpy refuses
    // a Boolean subtraction of any length (round GS, observed black-box).
    const std::string no_dt = "AttributeError: Can only use .dt accessor with datetimelike values";
    if (object_bools || object_ints) throw std::invalid_argument(no_dt);
    switch (time_column->type) {
      case minera::DataFrameColumnType::kInt64:
      case minera::DataFrameColumnType::kFloat64: throw std::invalid_argument(no_dt);
      case minera::DataFrameColumnType::kString:
        if (!any_pair(timestamp, P::kS, P::kS, false)) throw std::invalid_argument(no_dt);
        throw std::invalid_argument("TypeError: unsupported operand type(s) for -: 'str' and 'str'");
      case minera::DataFrameColumnType::kBool:
        throw std::invalid_argument(
            "TypeError: numpy boolean subtract, the `-` operator, is not supported, use the bitwise_xor, the `^` "
            "operator, or the logical_xor function instead.");
      default: return Verdict::kRun;
    }
  }
  const auto* start_column = column(start);
  if (!start_column || !time_column || time_column->type != minera::DataFrameColumnType::kDate) return Verdict::kRun;
  if (bool_gap(*start_column) || start_column->type == minera::DataFrameColumnType::kObject) {
    // Object bools (or Python ints, round GT): the dates compare with each
    // present pair's start (NaN skipped) and fail at the first; no such
    // pair leaves an empty frame.
    const bool ints = start_column->type == minera::DataFrameColumnType::kObject;
    if (any_pair(start, P::kD, ints ? P::kI : P::kB, false, false))
      throw std::invalid_argument(std::string("TypeError: '<=' not supported between instances of 'Timestamp' and '") +
                                  (ints ? "int" : "bool") + "'");
    if (options.use_business_hours) throw std::invalid_argument(minera::detail::kPandasBusinessEmptyFlow);
    throw std::invalid_argument("TypeError: cannot subtract DatetimeArray from ndarray[object]");
  }
  if (start_column->type == minera::DataFrameColumnType::kString) {
    // A text start column (round GW, observed black-box): the pairs' filter
    // compares the dates with the later rows' start cells (each case's rows
    // after its first by "@@index"), converting that text to dates; when
    // every present one converts (or there is no pair) the comparison holds
    // and the flow time's subtraction fails on the object array; with
    // business hours a pair that passes the filter reaches BusinessHours
    // with its text, else the flow is empty.
    const auto case_cells = cells(options.case_id_attribute, minera::FirstClassAttributeRole::kCaseId);
    const auto times = cells(timestamp, minera::FirstClassAttributeRole::kTimestamp);
    const auto starts = cells(start, minera::FirstClassAttributeRole::kNone);
    if (!case_cells.empty() && times.size() == case_cells.size() && starts.size() == case_cells.size()) {
      const auto micros = [](const minera::ParsedExactTimestamp& at) {
        return static_cast<long double>(at.seconds) * 1e6L + at.nanoseconds / 1000;
      };
      std::map<std::string, std::vector<std::size_t>> rows;
      for (std::size_t row = 0; row < case_cells.size(); ++row)
        if (case_cells[row]) rows[case_cells[row]->value].push_back(row);
      bool converts = true, passes = false;
      for (const auto& [id, members] : rows) {
        (void)id;
        for (std::size_t b = 1; b < members.size() && converts; ++b) {
          if (!starts[members[b]]) continue;
          const auto later = minera::detail::xes_text_date_micros(starts[members[b]]->value);
          if (!later) {
            converts = false;
            break;
          }
          for (std::size_t a = 0; a < b && !passes; ++a) {
            if (!times[members[a]]) continue;
            const auto earlier = minera::parse_timestamp_exact(times[members[a]]->value);
            passes = earlier && micros(*earlier) <= static_cast<long double>(*later);
          }
        }
      }
      if (converts) {
        if (!options.use_business_hours)
          throw std::invalid_argument("TypeError: cannot subtract DatetimeArray from ndarray[object]");
        if (passes) throw std::invalid_argument("TypeError: str.replace() takes no keyword arguments");
        throw std::invalid_argument(minera::detail::kPandasBusinessEmptyFlow);
      }
    }
  }
  std::string array;
  switch (start_column->type) {
    case minera::DataFrameColumnType::kInt64:
    case minera::DataFrameColumnType::kFloat64:
    case minera::DataFrameColumnType::kBool: array = "ndarray"; break;
    case minera::DataFrameColumnType::kString: array = "StringArray"; break;
    default: return Verdict::kRun;
  }
  throw std::invalid_argument(std::string("TypeError: Invalid comparison between dtype=datetime64[") +
                              (time_column->nanoseconds ? "ns" : "us") + ", UTC] and " + array);
}

// Whether the session holds an XES upload mined as a pandas or Polars frame:
// pm4py's frame families read read_xes's frame there, gaps and all (round FY).
bool xes_frame_session(const MinedSession& session) {
  if (!session.active_source || session.active_source->file().format != "xes") return false;
  const auto kind = session.active_source->selected_kind();
  return kind == minera::EventDataKind::kEventTable || kind == minera::EventDataKind::kLazyEventTable;
}

// The log of a CSV upload mined as a pandas or Polars frame (the cells of
// format_dataframe's frame), else nullptr.
const minera::EventLog* csv_frame_session_log(const MinedSession& session) {
  if (!session.active_source || session.active_source->file().format != "csv") return nullptr;
  const auto kind = session.active_source->selected_kind();
  if (kind != minera::EventDataKind::kEventTable && kind != minera::EventDataKind::kLazyEventTable) return nullptr;
  try {
    return &session.active_source->checked_log();
  } catch (const std::exception&) {
    return nullptr;
  }
}

// The session's log when it holds an XES or CSV upload mined as its log
// shape (read_xes' legacy log, convert_to_event_log's), else nullptr.
const minera::EventLog* session_log_shape(const MinedSession& session) {
  if (!session.active_source || !session.log_ready) return nullptr;
  const auto& format = session.active_source->file().format;
  if ((format != "xes" && format != "csv") || session.active_source->selected_kind() != minera::EventDataKind::kEventLog)
    return nullptr;
  const auto view = session.active_source->selected_view();
  return view.kind() == minera::EventDataKind::kEventLog ? view.log() : nullptr;
}

const minera::EventLog& cached_model_log(const MinedSession& session,
                                         std::string_view miner) {
  if (miner == "inductive" || miner == "process_tree") {
    if (!session.inductive_log_ready)
      throw std::invalid_argument("the cached Inductive prepared log is unavailable");
    return session_inductive_log(session);
  }
  if (miner == "alpha") {
    if (!session.alpha_log_ready)
      throw std::invalid_argument("the cached Alpha prepared log is unavailable");
    return session_alpha_log(session);
  }
  return require_prepared_log(session);
}

// A miner's prepared log, or on an XES frame session whose miner prepared
// none (Alpha refuses a frame's missing case id) the session's prepared log:
// pm4py's stochastic map and Monte Carlo read the frame there (round IC).
bool xes_frame_session(const MinedSession& session);
const minera::EventLog* frame_session_model_log(const MinedSession& session, std::string_view miner) {
  try {
    return &cached_model_log(session, miner);
  } catch (const std::invalid_argument&) {
    if (!xes_frame_session(session)) throw;
    return &require_prepared_log(session);
  }
}

// The Inductive prepared log under an explicit activity key other than the
// miner's (round BQ): pm4py reads the key on the upload's own log, where a
// CSV's selected header and its concept:name copy are both columns, but the
// cached log projects the miner's key over the header. nullopt when the key
// is the miner's own (the cached log answers).
std::optional<minera::EventLog> inductive_log_for_key(const MinedSession& session,
                                                      const std::string& key) {
  if (key.empty() || key == "concept:name" || key == session.inductive_options.activity_key)
    return std::nullopt;
  (void)cached_model_log(session, "inductive");  // the miner ran
  auto options = session.inductive_options;
  options.activity_key = key;
  return minera::prepare_inductive_event_log(require_prepared_log(session), options);
}

bool standard_keys_for_session(const MinedSession& session);

// The activity key a cached miner's model and prepared log were built on.
std::string_view miner_activity_key(const MinedSession& session, std::string_view miner) {
  if (miner == "inductive" || miner == "process_tree" || miner == "monte_carlo")
    return session.inductive_options.activity_key;
  if (miner == "alpha") return session.alpha_activity_attribute;
  if (miner == "heuristic") return session.heuristic_activity_attribute;
  if (miner == "powl") return session.powl_activity_key;
  if (miner == "imported") return session.imported_activity_attribute;
  return "concept:name";
}

// pm4py's frame of a CSV upload holds the selected activity column under its
// own header and under format_dataframe's concept:name copy, with equal
// values. The cached model logs carry that column under one of the two
// spellings, and each route's omitted key reads it. An explicit key naming
// either spelling, on a miner built on that column, therefore reads as the
// omitted key (round BR: the Inductive routes refused the header and the
// token-based evaluation and Monte Carlo refused concept:name on the alpha and
// heuristic logs, where pm4py reads either column).
bool csv_activity_alias(const MinedSession& session, std::string_view miner,
                        std::string_view key) {
  if (!standard_keys_for_session(session)) return false;
  const auto& header = session.active_source->selectors().activity_key;
  const auto names_column = [&](std::string_view name) {
    return name == header || name == "concept:name";
  };
  return names_column(trim_text(key)) && names_column(miner_activity_key(session, miner));
}

// One model route's activity-key field, hidden from the route's parameter
// lookups when it is a CSV alias of the miner's own column.
// Lookups that record the name they consult (defined with FormFieldAudit).
bool audited_has_param(const httplib::Request& request, const std::string& name);
std::string audited_param_value(const httplib::Request& request, const std::string& name);
bool audited_has_file(const httplib::Request& request, const std::string& name);

struct ModelKeyField {
  std::string name;
  bool hidden = false;
  [[nodiscard]] bool hides(std::string_view field) const { return hidden && field == name; }
};

ModelKeyField model_key_field(const httplib::Request& request, const MinedSession& session,
                              std::string_view miner, std::string name) {
  ModelKeyField field{std::move(name), false};
  if (audited_has_param(request, field.name))
    field.hidden = csv_activity_alias(session, miner, audited_param_value(request, field.name));
  else if (audited_has_file(request, field.name))
    field.hidden = csv_activity_alias(session, miner, request.get_file_value(field.name).content);
  return field;
}

// Whether the request supplies `name`, counting a hidden alias as omitted.
bool supplies_model_field(const httplib::Request& request, const ModelKeyField& field,
                          const std::string& name) {
  return !field.hides(name) && (audited_has_param(request, name) || audited_has_file(request, name));
}

// Marking defaults belong to the cached supplied document. An explicitly
// supplied request vector wins independently for each marking.
template <typename Options>
void cached_imported_markings(const httplib::Request& request,
                              const MinedSession& session,
                              std::string_view miner, Options& options,
                              std::string_view initial = "initial_marking",
                              std::string_view final = "final_marking") {
  if (miner != "imported" || !session.imported_document) return;
  const auto& document = *session.imported_document;
  if (!audited_has_param(request, std::string(initial))) {
    using Integer = typename decltype(options.initial_marking)::value_type;
    options.initial_marking =
        minera::tools::pnml_marking<Integer>(document.initial_marking);
  }
  if (!audited_has_param(request, std::string(final))) {
    using Integer = typename decltype(options.final_marking)::value_type;
    options.final_marking =
        minera::tools::pnml_marking<Integer>(document.final_marking);
  }
}

// Monte Carlo fits its stochastic map by token replay on the model's own log,
// selecting events by activity_key. Without an explicit key, select the
// activity the way mining replays that log (a CSV log keeps its activity
// column as the source key, so "concept:name" would not resolve); "activity"
// and "concept:name" both name the playout's own activity field.
void default_monte_carlo_activity_key(bool supplied,
                                      const minera::EventLog& log,
                                      minera::MonteCarloOptions& options) {
  if (supplied) return;
  minera::TokenReplayOptions probe;
  probe.activity_attribute = options.activity_key;
  options.activity_key =
      minera::tools::default_replay_input_options(log, std::move(probe)).activity_attribute;
}

void cached_imported_monte_carlo_context(
    const httplib::Request& request, const MinedSession& session,
    std::string_view miner, minera::MonteCarloOptions& options) {
  cached_imported_markings(request, session, miner, options,
                           "monte_carlo_initial_marking", "monte_carlo_final_marking");
  if (miner != "imported" || !session.imported_document) return;
  const auto& document = *session.imported_document;
  options.place_names = document.place_ids;
  options.transition_names = document.transition_ids;
  options.initial_marking_keys = audited_has_param(request, "monte_carlo_initial_marking")
      ? std::vector<bool>{} : document.initial_marking_keys;
  options.final_marking_keys = audited_has_param(request, "monte_carlo_final_marking")
      ? std::vector<bool>{} : document.final_marking_keys;
}

// A selector is deliberately request-scoped: the cached inductive model and
// its default conversion remain unchanged, while callers that need the
// alternate construction receive a fresh value for the duration of a route.
std::optional<minera::PetriNet> selected_process_tree_net(
    const httplib::Request& request, const MinedSession& session,
    std::string_view miner) {
  if (!audited_has_param(request, "process_tree_variant")) return std::nullopt;
  if (miner != "inductive") {
    throw std::invalid_argument(
        "process_tree_variant requires miner=inductive");
  }
  const auto variant =
      minera::parse_process_tree_petri_net_variant(
          audited_param_value(request, "process_tree_variant"));
  return minera::to_petri_net(require_process_tree(session), variant);
}

const minera::PetriNet& select_cached_or_process_tree_net(
    const httplib::Request& request, const MinedSession& session,
    std::string_view miner, std::optional<minera::PetriNet>& converted) {
  converted = selected_process_tree_net(request, session, miner);
  if (converted.has_value()) return *converted;
  const auto it = session.nets.find(std::string(miner));
  if (it == session.nets.end())
    throw std::invalid_argument("unknown miner: " + std::string(miner));
  return it->second;
}

std::shared_ptr<const MinedSession> g_session;
std::mutex g_session_mutex;

struct ClusteringAnalysis {
  std::string id;
  std::shared_ptr<const MinedSession> source;
  std::optional<minera::TraceAttributeClusteringResult> hierarchy;
  std::optional<minera::ProfileClusteringResult> profiles;
  std::vector<minera::TraceAttributeClusteringGroup> groups;
};
std::atomic<std::uint64_t> g_clustering_sequence{0};
std::shared_ptr<const ClusteringAnalysis> g_clustering_analysis;
bool g_embedding_runtime_enabled = false;
// Assigned only during startup; request-owned options receive a callback copy.
minera::EmbeddingProviderCallback g_embedding_explicit_runtime;
std::string g_llm_runtime_url;
std::string g_query_runtime_url;
std::set<std::string> g_allowed_origins;
constexpr std::size_t kServerIlpMaxNodes = 1'000'000;
constexpr std::size_t kServerGeneticMaxPopulation = 10'000;
constexpr std::size_t kServerGeneticMaxGenerations = 10'000;
constexpr std::size_t kServerGeneticMaxStates = 1'000'000;
constexpr std::size_t kServerTvqMaxOutputTraces = 100'000;
constexpr std::size_t kServerTvqMaxOutputVariants = 100'000;
constexpr std::size_t kServerPripelMaxOutputTraces = 100'000;
constexpr std::size_t kServerOcelFilterMaxLevel = 32;
constexpr std::size_t kServerChaoticMaxActivities = 100'000;
constexpr std::size_t kServerChaoticMaxEvents = 1'000'000;
constexpr std::size_t kServerProfileMaxClusters = 10'000;
constexpr std::size_t kServerProfileMaxIterations = 10'000;
constexpr std::size_t kServerProfileMaxTraces = 100'000;
constexpr std::size_t kServerProfileMaxFeatures = 10'000;
constexpr std::size_t kServerAttributeKdeMaxGraphPoints = 10'000;
constexpr std::size_t kServerAttributeKdeMaxSamples = 100'000;
constexpr std::size_t kServerLogConversionMaxGraphNodes = 200'000;
constexpr std::size_t kServerLogConversionMaxGraphEdges = 400'000;
constexpr std::size_t kServerLogConversionMaxVariants = 100'000;
constexpr std::size_t kServerLogConversionMaxRows = 1'000'000;
constexpr std::size_t kServerMonteCarloMaxSimulations = 10'000;
constexpr std::size_t kServerMonteCarloMaxSteps = 10'000;
constexpr std::size_t kServerMonteCarloMaxResourceCapacity = 1'000;
constexpr std::size_t kServerMonteCarloMaxResourceSlots = 1'000'000;
constexpr std::size_t kServerMonteCarloMaxInitialTokens = 1'000'000;
constexpr std::size_t kServerMonteCarloMaxInitialAssignments = 1'000'000;
constexpr std::size_t kServerMonteCarloMaxSimulationSteps = 1'000'000;

void validate_monte_carlo_server_limits(
    const minera::MonteCarloOptions& options, const minera::PetriNet& net) {
  if (options.simulations > kServerMonteCarloMaxSimulations ||
      options.max_steps > kServerMonteCarloMaxSteps ||
      options.default_resources_per_place > kServerMonteCarloMaxResourceCapacity) {
    throw std::invalid_argument(
        "Monte Carlo bounds exceed the server safety limits");
  }
  if (options.simulations != 0 && options.max_steps != 0 &&
      options.simulations >
          kServerMonteCarloMaxSimulationSteps / options.max_steps) {
    throw std::invalid_argument(
        "Monte Carlo simulation budget exceeds the server safety limit");
  }

  for (const auto& [place, capacity] : options.resources_per_place) {
    if (place >= net.place_count()) {
      throw std::invalid_argument(
          "Monte Carlo resource place index is invalid");
    }
    if (capacity > kServerMonteCarloMaxResourceCapacity) {
      throw std::invalid_argument(
          "Monte Carlo resource capacity exceeds the server safety limit");
    }
  }
  std::size_t total_resources = 0;
  for (std::size_t place = 0; place < net.place_count(); ++place) {
    const auto override_capacity = options.resources_per_place.find(place);
    const auto capacity = override_capacity == options.resources_per_place.end()
                              ? options.default_resources_per_place
                              : override_capacity->second;
    if (total_resources > kServerMonteCarloMaxResourceSlots - capacity) {
      throw std::invalid_argument(
          "Monte Carlo total resource capacity exceeds the server safety limit");
    }
    total_resources += capacity;
  }

  if (!options.initial_marking.empty() &&
      options.initial_marking.size() != net.place_count()) {
    throw std::invalid_argument(
        "Monte Carlo initial marking must match the place count");
  }
  std::size_t initial_tokens = options.initial_marking.empty() ? 1 : 0;
  for (const auto tokens : options.initial_marking) {
    if (tokens > kServerMonteCarloMaxInitialTokens ||
        initial_tokens > kServerMonteCarloMaxInitialTokens - tokens) {
      throw std::invalid_argument(
          "Monte Carlo initial marking exceeds the server safety limit");
    }
    initial_tokens += tokens;
  }
  if (initial_tokens != 0 &&
      options.simulations >
          kServerMonteCarloMaxInitialAssignments / initial_tokens) {
    throw std::invalid_argument(
        "Monte Carlo initial assignment budget exceeds the server safety limit");
  }
}

void reject_unknown_monte_carlo_params(const httplib::Request& request,
                                      bool allow_workspace = false) {
  static const std::set<std::string> allowed = {
      "miner", "mode", "monte_carlo_simulations",
      "monte_carlo_activity_key", "monte_carlo_timestamp_key",
      "monte_carlo_initial_marking", "monte_carlo_final_marking",
      "monte_carlo_case_arrival_ratio",
      "monte_carlo_case_arrival_seconds", "monte_carlo_max_steps",
      "monte_carlo_seed", "monte_carlo_start",
      "monte_carlo_default_duration_seconds",
      "monte_carlo_force_distribution",
      "monte_carlo_transition_weights",
      "monte_carlo_transition_durations",
      "monte_carlo_resources_per_place",
      "monte_carlo_default_resources_per_place",
      "monte_carlo_enable_diagnostics", "monte_carlo_stop_at_final",
      "monte_carlo_diagnostic_interval", "monte_carlo_small_scale_factor",
      "monte_carlo_max_thread_execution_time",
      "monte_carlo_token_replay_variant",
      "monte_carlo_numpy_legacy_seed", "monte_carlo_numpy_choice_order",
      "monte_carlo_provided_stochastic_map",
      "process_tree_variant", "source_id"};
  for (const auto& [key, value] : request.params) {
    (void)value;
    if (!allowed.contains(key) && !(allow_workspace && key == "include_workspace"))
      throw std::invalid_argument("unknown Monte Carlo parameter: " + key);
    // An allowed control counts as consulted for the playout's audit.
    (void)audited_has_param(request, key);
  }
}

void reject_unknown_stochastic_params(const httplib::Request& request) {
  static const std::set<std::string> allowed = {
      "miner", "mode", "stochastic_traces", "stochastic_max_steps",
      "stochastic_seed", "stochastic_transition_weights",
      "stochastic_fit_from_log", "stochastic_stop_at_final",
      "stochastic_return_visited_elements",
      "stochastic_start", "stochastic_case_interval",
      "stochastic_event_interval", "stochastic_initial_marking",
      "stochastic_final_marking", "process_tree_variant", "source_id"};
  for (const auto& [key, value] : request.params) {
    (void)value;
    if (!allowed.contains(key))
      throw std::invalid_argument("unknown stochastic parameter: " + key);
    (void)audited_has_param(request, key);
  }
}

void reject_unknown_stochastic_petri_params(const httplib::Request& request) {
  static const std::set<std::string> allowed = {
      "miner", "stochastic_petri_rates", "stochastic_petri_initial_marking",
      "stochastic_petri_immediate_transitions",
      "stochastic_petri_max_states", "stochastic_petri_analysis",
      "stochastic_petri_time", "stochastic_petri_initial_state",
      "stochastic_petri_initial_probabilities"};
  for (const auto& [key, value] : request.params) {
    (void)value;
    if (!allowed.contains(key))
      throw std::invalid_argument("unknown stochastic Petri parameter: " + key);
  }
}

void reject_unknown_stochastic_map_params(const httplib::Request& request) {
  static const std::set<std::string> allowed = {
      "miner", "stochastic_map_source", "stochastic_map_distribution",
      "stochastic_map_default_parameter",
      "stochastic_map_silent_transitions_immediate",
      "stochastic_map_zero_duration_immediate",
      "stochastic_map_fit_activation_weights", "stochastic_map_fit_timing",
      "stochastic_map_default_activation_weight",
      "stochastic_map_frequency_activation_weights",
      "stochastic_map_conversion_variant", "stochastic_map_max_states",
      "stochastic_map_initial_marking"};
  for (const auto& [key, value] : request.params) {
    (void)value;
    if (!allowed.contains(key))
      throw std::invalid_argument("unknown stochastic map parameter: " + key);
  }
}

// Records which multipart fields a handler consulted, so a handler that
// reads its fields lazily can still reject the ones it never looked at
// (misspelled or inapplicable controls) instead of silently ignoring them.
struct FormFieldAudit {
  std::set<std::string> consulted;
};
thread_local FormFieldAudit* g_form_field_audit = nullptr;
void audit_form_field(std::string_view name) {
  if (g_form_field_audit) g_form_field_audit->consulted.emplace(name);
}
class FormFieldAuditScope {
 public:
  FormFieldAuditScope() : previous_(g_form_field_audit) { g_form_field_audit = &audit_; }
  ~FormFieldAuditScope() { g_form_field_audit = previous_; }
  FormFieldAuditScope(const FormFieldAuditScope&) = delete;
  FormFieldAuditScope& operator=(const FormFieldAuditScope&) = delete;
  // The first supplied multipart field that was never consulted, if any.
  std::optional<std::string> unconsulted(const httplib::Request& request) const {
    for (const auto& [name, field] : request.files) {
      (void)field;
      if (!audit_.consulted.contains(name)) return name;
    }
    return std::nullopt;
  }
  // The same over the query parameters too, for a route that reads its
  // controls from either.
  std::optional<std::string> unconsulted_control(const httplib::Request& request) const {
    if (auto name = unconsulted(request)) return name;
    for (const auto& [name, value] : request.params) {
      (void)value;
      if (!audit_.consulted.contains(name)) return name;
    }
    return std::nullopt;
  }

 private:
  FormFieldAudit audit_;
  FormFieldAudit* previous_;
};

// The replay, alignment and fitness upload routes read their controls
// through lookups over the form fields and the query string
// (parse_mine_params and the route parsers), so a misspelled or
// inapplicable control was dropped silently (round BT). Their lookups record
// each name they consult; a supplied name none of them consulted is refused.
void reject_unconsulted_controls(const FormFieldAuditScope& audit, const httplib::Request& request) {
  if (const auto name = audit.unconsulted_control(request))
    throw std::invalid_argument("unknown or inapplicable " + request.path + " field: " + *name);
}

// Query and form lookups that record the name they consult, for the session
// routes audited after they ran (audited_query_route); outside an audit they
// are the plain lookups.
bool audited_has_param(const httplib::Request& request, const std::string& name) {
  audit_form_field(name);
  return request.has_param(name);
}
std::string audited_param_value(const httplib::Request& request, const std::string& name) {
  audit_form_field(name);
  return request.get_param_value(name);
}
bool audited_has_file(const httplib::Request& request, const std::string& name) {
  audit_form_field(name);
  return request.has_file(name);
}

std::string form_field(const httplib::Request& request,
                       const std::string& name) {
  audit_form_field(name);
  return request.has_file(name) ? request.get_file_value(name).content
                                : std::string{};
}

minera::FootprintsDiscoveryOptions footprints_discovery_options(
    const minera::FootprintsOptions& options) {
  minera::FootprintsDiscoveryOptions result;
  result.activity_attribute = options.activity_attribute;
  result.case_id_attribute = options.case_id_attribute;
  result.timestamp_attribute = options.timestamp_attribute;
  result.start_timestamp_attribute = options.start_timestamp_attribute;
  result.index_attribute = options.index_attribute;
  result.sort_required = options.sort_required;
  result.initial_marking = options.initial_marking;
  return result;
}

// A custom footprints key on an XES frame session (round GR, observed
// black-box): pm4py converts the frame to an EventLog grouping its rows by
// the case key's column (KeyError when the frame lacks it), traces in the
// order of their first row, rows in frame order (no time sort), values
// equal as Python keys them (frame_typed_activities' identity: int 1,
// float 1.0 and True alike, each NaN of a float64 column its own, a text
// column's gaps the one NaN, NaT one key; Polars' copy: an object column's
// str() of each, a gap None). The events lack the case columns (the
// "case:" prefix moves them to the trace), so an activity key naming one,
// or a column the frame lacks, raises KeyError after the case key's. Each
// event's activity is its cell's Python object: one more label per value
// Python tells apart (named apart with trailing \x1f), a dict unhashable.
// nullopt: a kind frame_typed_activities does not model.
std::optional<minera::EventLog> frame_keyed_footprints_log(const minera::ActiveEventSource& source,
                                                           const std::string& case_key,
                                                           const std::string& activity_key,
                                                           std::vector<std::vector<std::string>>* printed = nullptr) {
  const bool polars = source.selected_kind() == minera::EventDataKind::kLazyEventTable;
  std::optional<minera::EventTable> materialized;
  const minera::EventTable* raw =
      polars ? &materialized.emplace(source.checked_lazy().materialize()) : &source.checked_table();
  std::optional<minera::EventTable> storage;
  const auto& table = minera::detail::xes_frame_present_columns(*raw, storage, polars);
  const auto column_of = [&](const std::string& name) -> std::optional<std::size_t> {
    const auto found = std::find(table.columns.begin(), table.columns.end(), name);
    if (found == table.columns.end()) return std::nullopt;
    return static_cast<std::size_t>(found - table.columns.begin());
  };
  const auto case_at = column_of(case_key);
  if (!case_at) throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(case_key));
  const auto activity_at = activity_key.starts_with("case:") ? std::nullopt : column_of(activity_key);
  if (!activity_at) throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(activity_key));
  const auto cases = minera::frame_typed_activities(table, *case_at, polars, true);
  const auto activities = minera::frame_typed_activities(table, *activity_at, polars, true);
  if (!cases || !activities) return std::nullopt;
  if (!polars && (cases->dict || activities->dict)) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
  // Round IA: to_event_log's dict keys a gap by its object
  // (xes_frame_case_keys.hpp): each gap of a float64 column a trace of its
  // own, an object column's gaps pandas' one NaN, a datetime column's NaT.
  std::vector<std::optional<std::string>> gap_keys;
  if (!polars) gap_keys = minera::detail::xes_frame_case_keys(table, *case_at, minera::detail::XesFrameCaseKeyMode::kPandasConversion);
  minera::EventLog log;
  std::map<std::string, std::size_t> trace_of;  // case identity -> trace
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    const bool gap = row < gap_keys.size() && gap_keys[row] && gap_keys[row]->starts_with("\x1f");
    const auto [at, added] = trace_of.try_emplace(gap ? "\x1f" + *gap_keys[row] : cases->cells[row].identity, log.traces.size());
    if (added) {
      auto& trace = log.traces.emplace_back();
      trace.case_id = cases->names[row];
      trace.case_id_state = minera::FirstClassAttributeState::kPresent;
      trace.case_id_attribute =
          minera::EventAttribute{"case:concept:name", cases->names[row], minera::AttributeKind::kString};
    }
    auto& trace = log.traces[at->second];
    minera::Event event;
    const auto& name = activities->names[row];
    event.activity = name;
    event.activity_state = minera::FirstClassAttributeState::kPresent;
    event.activity_attribute = minera::EventAttribute{"concept:name", name, minera::AttributeKind::kString};
    event.case_id = trace.case_id;
    event.case_id_state = trace.case_id_state;
    event.input_order = row;
    trace.events.push_back(std::move(event));
    if (printed) {
      if (printed->size() < log.traces.size()) printed->resize(log.traces.size());
      (*printed)[at->second].push_back(activities->cells[row].label);
    }
  }
  return log;
}

// pm4py's footprints name each entry by the Python object it first met
// (round HQ, observed black-box): a directly-follows pair (and so a
// sequence or parallel pair) by the first such pair of events, an activity
// by its first event, a start or end activity by the first trace that
// starts or ends with it; equal objects printed apart (0.0 beside -0.0, 1
// beside 1.0 or True) then print as that first object. `printed` holds
// str() of each event's own object, aligned with `log`.
struct FootprintObjectNames {
  std::map<std::string, std::string> activity, start, end;
  std::map<minera::FootprintPair, minera::FootprintPair> pair;
  std::set<std::string> labels;
  static std::string strip(std::string text) {
    while (!text.empty() && text.back() == '\x1f') text.pop_back();
    return text;
  }
  // A label keeps its text where its first object prints as another label.
  std::string pick(const std::string& label, const std::string& shown) const {
    if (shown == strip(label) || (shown != label && labels.contains(shown))) return label;
    return shown;
  }
  std::string name(const std::map<std::string, std::string>& names, const std::string& label) const {
    const auto found = names.find(label);
    return found == names.end() ? label : pick(label, found->second);
  }
  minera::FootprintPair name_pair(const minera::FootprintPair& item) const {
    const auto found = pair.find(item);
    if (found == pair.end()) return item;
    return {pick(item.first, found->second.first), pick(item.second, found->second.second)};
  }
  void rename_pairs(std::set<minera::FootprintPair>& items) const {
    std::set<minera::FootprintPair> named;
    for (const auto& item : items) named.insert(name_pair(item));
    items = std::move(named);
  }
  void rename(std::set<std::string>& items, const std::map<std::string, std::string>& names) const {
    std::set<std::string> named;
    for (const auto& item : items) named.insert(name(names, item));
    items = std::move(named);
  }
};

FootprintObjectNames footprint_object_names(const minera::EventLog& log,
                                            const std::vector<std::vector<std::string>>& printed,
                                            std::size_t first_trace, std::size_t end_trace) {
  FootprintObjectNames names;
  for (std::size_t t = first_trace; t < end_trace && t < log.traces.size() && t < printed.size(); ++t) {
    const auto& events = log.traces[t].events;
    if (printed[t].size() != events.size() || events.empty()) continue;
    for (std::size_t e = 0; e < events.size(); ++e) {
      names.activity.try_emplace(events[e].activity, printed[t][e]);
      if (e + 1 < events.size())
        names.pair.try_emplace({events[e].activity, events[e + 1].activity}, minera::FootprintPair{printed[t][e], printed[t][e + 1]});
    }
    names.start.try_emplace(events.front().activity, printed[t].front());
    names.end.try_emplace(events.back().activity, printed[t].back());
  }
  for (const auto& [label, shown] : names.activity) names.labels.insert(label);
  return names;
}

void name_footprint_objects(minera::Footprint& footprint, const minera::EventLog& log,
                            const std::vector<std::vector<std::string>>& printed,
                            std::size_t first_trace, std::size_t end_trace) {
  const auto names = footprint_object_names(log, printed, first_trace, end_trace);
  std::map<minera::FootprintPair, std::uint64_t> dfg;
  for (const auto& [item, count] : footprint.dfg) dfg[names.name_pair(item)] += count;
  footprint.dfg = std::move(dfg);
  names.rename_pairs(footprint.sequence);
  names.rename_pairs(footprint.parallel);
  names.rename(footprint.activities, names.activity);
  names.rename(footprint.start_activities, names.start);
  names.rename(footprint.end_activities, names.end);
}

// Round IC: the objects of the dataframe and Polars footprints variants on
// an XES upload's frame as pm4py prints them (observed black-box on pm4py
// 2.7.22, pandas 3.0.5, Polars 1.44.1): each value as the frame's column
// holds it (frame_key_column.hpp: int64 '42', float64 '1000.0' and 'nan',
// bool 'True', datetime64 Timestamp's str, an object column each value's
// own str), the target of a directly-follows pair from pandas' shifted
// column (int64 becomes float64: '42.0'). The Polars copy shifts no dtype
// and reads a NaN as null: a null activity, in no pair.
void name_frame_footprint_objects(minera::Footprint& footprint, const minera::EventTable& table,
                                  const std::string& activity_key, bool polars, bool xes_frame = false) {
  using minera::detail::FrameKeyDtype;
  const auto found = std::find(table.columns.begin(), table.columns.end(), activity_key);
  if (found == table.columns.end()) return;
  const auto at = static_cast<std::size_t>(found - table.columns.begin());
  std::vector<minera::python::Scalar> cells;
  std::vector<const minera::EventAttribute*> fields;
  for (const auto& row : table.rows) {
    const auto* field = at < row.size() && row[at] ? &*row[at] : nullptr;
    fields.push_back(field);
    cells.push_back(minera::detail::frame_key_cell(field));
  }
  auto dtype = minera::detail::frame_key_column(cells).dtype;
  // Integers beside a gap make the column float64, but ints past uint64, or
  // past int64 beside a negative, keep it object (round ID, observed
  // black-box: pandas' object inference).
  bool beyond_int64 = false, negative = false, beyond_uint64 = false, reals = false;
  for (const auto& cell : cells) {
    if (cell.kind == minera::python::Scalar::Kind::kFloat) reals = true;
    if (cell.kind != minera::python::Scalar::Kind::kInt) continue;
    const auto compare = [&](std::string_view limit) {
      return cell.digits.size() != limit.size() ? (cell.digits.size() < limit.size() ? -1 : 1)
                                                : cell.digits.compare(limit);
    };
    negative = negative || cell.negative;
    beyond_int64 = beyond_int64 || (cell.negative ? compare("9223372036854775808") > 0
                                                  : compare("9223372036854775807") > 0);
    beyond_uint64 = beyond_uint64 || (!cell.negative && compare("18446744073709551615") > 0);
  }
  const bool int_objects = beyond_int64 && (negative || beyond_uint64);
  if (dtype == FrameKeyDtype::kFloat64 && !reals && int_objects) dtype = FrameKeyDtype::kObject;
  // A column without any value (a CSV column read as all NaN) is float64.
  if (std::all_of(cells.begin(), cells.end(), [](const auto& cell) { return minera::python::is_missing(cell); }))
    dtype = FrameKeyDtype::kFloat64;
  // Round IE (observed black-box): read_xes' frame holds a valueless
  // string or id (`<string key="K1"/>`) as None and an event without the key
  // as NaN. pandas types the column as xes_frame_cells models it (a None
  // stops the int range check: [-1, 2**63, None] is float64, round HJ), and
  // lists a None of an object column as None beside the NaN gaps.
  bool none_cells = false, nan_cells = false;
  if (xes_frame) {
    minera::detail::XesFrameDtype typed{};
    if (const auto typed_cells = minera::detail::xes_frame_cells(table, at, polars, &typed, true)) {
      using D = minera::detail::XesFrameDtype;
      switch (typed) {
        case D::kDatetime: dtype = FrameKeyDtype::kDatetime; break;
        case D::kString: dtype = FrameKeyDtype::kStr; break;
        case D::kInt: dtype = FrameKeyDtype::kInt64; break;
        case D::kFloat:
        case D::kNaNFloat: dtype = FrameKeyDtype::kFloat64; break;
        case D::kBool: dtype = FrameKeyDtype::kBool; break;
        case D::kObject:
        case D::kNoneObject: dtype = FrameKeyDtype::kObject; break;
      }
      for (const auto& cell : *typed_cells) {
        none_cells = none_cells || cell.kind == minera::detail::PlusCellKind::kNone;
        nan_cells = nan_cells || cell.kind == minera::detail::PlusCellKind::kNaN ||
                    cell.kind == minera::detail::PlusCellKind::kNaT;
      }
    }
  }
  // A pandas gap the variant lists (an event without the key, a CSV cell
  // read as NaN) is NaN, or NaT in a datetime64 column; the Polars copy's
  // null stays None (round ID, observed black-box).
  const auto name_gaps = [&] {
    if (polars) return;
    // groupby first/last of a case without any value: None in an object
    // column, as the first of an all-NA object group.
    const std::string gap = dtype == FrameKeyDtype::kDatetime ? "NaT" : "nan";
    const std::string boundary = dtype == FrameKeyDtype::kObject ? "None" : gap;
    const auto rename = [&](std::set<std::string>& items, bool& include_null, const std::string& label) {
      if (include_null) items.insert(label);
      include_null = false;
    };
    if (none_cells && dtype == FrameKeyDtype::kObject) {
      // The activities are the column's unique objects: None, and NaN
      // beside it when the column has both kinds of gap.
      if (footprint.activities_include_null) {
        footprint.activities.insert("None");
        if (nan_cells) footprint.activities.insert(gap);
      }
      footprint.activities_include_null = false;
    }
    rename(footprint.activities, footprint.activities_include_null, gap);
    rename(footprint.start_activities, footprint.start_activities_include_null, boundary);
    rename(footprint.end_activities, footprint.end_activities_include_null, boundary);
  };
  if (dtype == FrameKeyDtype::kStr) return name_gaps();
  // Integers past int64 make the column uint64 (all non-negative, within
  // its range; shifted to float64 too) or object (no shift conversion).
  const bool shift_to_float = dtype == FrameKeyDtype::kInt64 && (xes_frame || !int_objects);
  const auto as_real = [](const minera::python::Scalar& value) {
    if (value.kind != minera::python::Scalar::Kind::kInt) return value;
    return minera::python::real((value.negative ? -1.0 : 1.0) * std::strtod(value.digits.c_str(), nullptr));
  };
  const auto print = [&](const minera::python::Scalar& value, bool shifted) {
    if (dtype == FrameKeyDtype::kFloat64 || (!polars && shifted && shift_to_float))
      return minera::python::str(as_real(value));
    return minera::python::str(value);
  };
  // Python-equal values (0.0 and -0.0, 1 and 1.0) are one object of each
  // collection, printed as the first of them there: the activity set's first
  // in the frame, the start (end) activities' first in the order of the
  // groups, a pandas pair's source (target) the first source (target) among
  // the pairs, the Polars copy's pair the first such pair (round IC). Each
  // name keeps its object's identity: pm4py takes a pair's reverse by Python
  // equality (a uint64 source 2**63-1 against the target 2**63 its shifted
  // float rounds to).
  struct Shown {
    std::string text, id;
  };
  std::map<std::string, Shown> source, target, label_names;
  std::map<std::string, std::pair<Shown, Shown>> first_of;
  std::map<std::string, Shown> first_label;
  std::set<std::string> nulls;
  for (std::size_t row = 0; row < cells.size(); ++row) {
    if (!fields[row] || fields[row]->is_null) continue;
    const auto& raw = fields[row]->value;
    if (minera::python::is_missing(cells[row])) {
      if (polars) {
        nulls.insert(raw);
      } else {
        const Shown gap{dtype == FrameKeyDtype::kDatetime ? "NaT" : "nan", "Fnan"};
        source.try_emplace(raw, gap);
        target.try_emplace(raw, gap);
        label_names.try_emplace(raw, gap);
      }
      continue;
    }
    // A float64 column holds each int as its float (round ID).
    const auto id = minera::python::identity(dtype == FrameKeyDtype::kFloat64 ? as_real(cells[row]) : cells[row]);
    const auto shifted = print(cells[row], true);
    const auto shifted_id = shifted == minera::python::str(cells[row]) ? id
        : minera::python::identity(as_real(cells[row]));
    const auto& shown = first_of.try_emplace(raw, Shown{print(cells[row], false), id},
                                             Shown{shifted, shifted_id}).first->second;
    source.try_emplace(raw, shown.first);
    target.try_emplace(raw, shown.second);
    // The activity sets are Python sets of the objects (the Polars copy's
    // too): one per Python-equal value.
    label_names.try_emplace(raw, first_label.try_emplace(id, Shown{print(cells[row], false), id}).first->second);
  }
  const auto name = [](const std::map<std::string, Shown>& names, const std::string& label) {
    const auto it = names.find(label);
    return it == names.end() ? Shown{label, "S" + label} : it->second;
  };
  // The representatives, by identity, from the collections' own orders.
  std::map<std::string, std::string> first_source, first_target, first_start, first_end;
  std::map<std::pair<std::string, std::string>, minera::FootprintPair> first_pair;
  for (const auto& pair : footprint.dfg_order) {
    if (nulls.contains(pair.first) || nulls.contains(pair.second)) continue;
    const auto from = name(source, pair.first), to = name(target, pair.second);
    first_source.try_emplace(from.id, from.text);
    first_target.try_emplace(to.id, to.text);
    first_pair.try_emplace({from.id, to.id}, minera::FootprintPair{from.text, to.text});
  }
  for (const auto& label : footprint.start_order)
    if (!nulls.contains(label)) first_start.try_emplace(name(source, label).id, name(source, label).text);
  for (const auto& label : footprint.end_order)
    if (!nulls.contains(label)) first_end.try_emplace(name(source, label).id, name(source, label).text);
  const auto pick = [](const std::map<std::string, std::string>& first, const Shown& shown) {
    const auto it = first.find(shown.id);
    return it == first.end() ? shown.text : it->second;
  };
  std::map<minera::FootprintPair, std::uint64_t> dfg;
  std::map<minera::FootprintPair, std::pair<std::string, std::string>> pair_ids;
  for (const auto& [pair, count] : footprint.dfg) {
    if (nulls.contains(pair.first) || nulls.contains(pair.second)) continue;
    const auto from = name(source, pair.first), to = name(target, pair.second);
    minera::FootprintPair shown{pick(first_source, from), pick(first_target, to)};
    if (polars) {
      const auto it = first_pair.find({from.id, to.id});
      shown = it == first_pair.end() ? minera::FootprintPair{from.text, to.text} : it->second;
    }
    dfg[shown] += count;
    pair_ids.try_emplace(shown, from.id, to.id);
  }
  footprint.dfg = std::move(dfg);
  std::set<std::pair<std::string, std::string>> present;
  for (const auto& [pair, ids] : pair_ids) present.insert(ids);
  footprint.sequence.clear();
  footprint.parallel.clear();
  for (const auto& [pair, ids] : pair_ids)
    (present.contains({ids.second, ids.first}) ? footprint.parallel : footprint.sequence).insert(pair);
  const auto labels = [&](std::set<std::string>& items, bool& include_null,
                          const std::map<std::string, std::string>* first) {
    std::set<std::string> named;
    for (const auto& label : items) {
      if (nulls.contains(label)) include_null = true;
      else if (first) named.insert(pick(*first, name(source, label)));
      else named.insert(name(label_names, label).text);
    }
    items = std::move(named);
  };
  labels(footprint.activities, footprint.activities_include_null, nullptr);
  labels(footprint.start_activities, footprint.start_activities_include_null, &first_start);
  labels(footprint.end_activities, footprint.end_activities_include_null, &first_end);
  name_gaps();
}

// The conformance results name their pairs and start/end activities by the
// log's (or the trace's) footprints objects, the sets they are taken from
// (round HR, observed black-box); the activities a model always runs keep
// the model's labels.
void name_footprint_conformance_objects(minera::FootprintsExtensiveResult& result, const FootprintObjectNames& names) {
  names.rename_pairs(result.footprints);
  names.rename(result.start_activities, names.start);
  names.rename(result.end_activities, names.end);
}

// Every activity a footprints analysis names, for the graph its JSON indexes
// (a custom key's labels on an XES frame session, round GR).
void register_footprints_activities(minera::DirectlyFollowsGraph& graph, const minera::FootprintsAnalysis& analysis) {
  const auto pairs = [&](const auto& items) {
    for (const auto& pair : items) {
      graph.ensure_activity(pair.first);
      graph.ensure_activity(pair.second);
    }
  };
  const auto names = [&](const auto& items) {
    for (const auto& name : items) graph.ensure_activity(name);
  };
  const auto footprint = [&](const minera::Footprint& item) {
    for (const auto& [pair, count] : item.dfg) {
      (void)count;
      graph.ensure_activity(pair.first);
      graph.ensure_activity(pair.second);
    }
    pairs(item.sequence);
    pairs(item.parallel);
    names(item.activities);
    names(item.start_activities);
    names(item.end_activities);
    if (item.activities_always_happening) names(*item.activities_always_happening);
    if (item.trace) names(*item.trace);
  };
  for (const auto* item : {&analysis.entire_event_log, &analysis.entire_dataframe, &analysis.polars_lazyframes,
                           &analysis.dfg, &analysis.process_tree, &analysis.powl, &analysis.petri_reach_graph})
    if (*item) footprint(**item);
  if (analysis.trace_by_trace) for (const auto& item : *analysis.trace_by_trace) footprint(item);
  footprint(analysis.model_footprint);
  const auto extensive = [&](const minera::FootprintsExtensiveResult& item) {
    pairs(item.footprints);
    names(item.start_activities);
    names(item.end_activities);
    names(item.activities_always_happening);
  };
  if (analysis.log_extensive) extensive(*analysis.log_extensive);
  if (analysis.trace_extensive) for (const auto& item : *analysis.trace_extensive) extensive(item);
  if (analysis.log_model) pairs(*analysis.log_model);
}

// On an XES frame session the footprints read only the models their
// selection names (round GQ): when one of them is missing pm4py raises the
// error of that model's own discovery, the model's family first, then the
// discovery variants' models (round GR, /api/mine; round IA, discover-graph).
// A default variant whose model the session lacks is left out.
void throw_frame_footprints_model_failure(const MinedSession& session, const minera::FootprintsOptions& options,
                                          bool explicit_variants) {
  const auto net = [&](const char* name) { return session.nets.contains(name); };
  const auto& model = options.model;
  const bool tree_variant = options.discovery_variants.contains("process_tree") && (explicit_variants || session.tree_ready);
  const bool powl_variant = options.discovery_variants.contains("powl") && (explicit_variants || session.powl);
  const bool reach = options.discovery_variants.contains("petri_reach_graph");
  const bool ready = (!tree_variant || session.tree_ready) && (!powl_variant || session.powl) &&
      (model != "process_tree" || (session.tree_ready && (!reach || net("inductive")))) &&
      (model != "inductive" || net("inductive")) && (model != "powl" || (session.powl && (!reach || net("powl")))) &&
      (model != "alpha" || net("alpha")) && (model != "heuristic" || net("heuristic"));
  if (ready) return;
  std::vector<std::string> sources;
  if (model == "heuristic") sources = {"heuristic", "heuristic_petri_conversion"};
  else if (model == "alpha") sources = {"alpha"};
  else if (model == "inductive" || model == "process_tree") sources = {"inductive", "inductive_petri_conversion"};
  else if (model == "powl") sources = {"powl", "powl_petri_conversion"};
  if (tree_variant) sources.push_back("inductive");
  if (powl_variant) sources.push_back("powl");
  for (const auto& source : sources)
    if (const auto failure = session.family_failures.find(source); failure != session.family_failures.end())
      std::rethrow_exception(failure->second);
  throw std::invalid_argument("requested footprint bundle requires successfully discovered source models");
}

// Whether footprints options name a key other than the frame's standard ones.
bool footprints_custom_keys(const minera::FootprintsOptions& options) {
  return (!options.activity_attribute.empty() && options.activity_attribute != "concept:name") ||
         (!options.case_id_attribute.empty() && options.case_id_attribute != "case:concept:name");
}

// The footprints bundle over the models it reads; a model the session lacks
// (nullptr: its discovery failed on the upload) raises only when the
// selected model or a requested variant reads it (round GD).
minera::FootprintsAnalysis analyze_footprints_models(
    const minera::EventLog& log, const minera::DirectlyFollowsGraph& graph,
    const minera::EventLog* alpha_log_model,
    const minera::ProcessTree* tree_model, const minera::PowlNode* powl_model,
    const minera::PetriNet* inductive_model, const minera::PetriNet* alpha_model,
    const minera::PetriNet* heuristic_model, const minera::PetriNet* powl_net_model,
    const minera::FootprintsOptions& options,
    const minera::ActiveEventSource* active_source = nullptr,
    const minera::EventTable* upload_frame = nullptr,
    const std::string* missing_activity_label = nullptr) {
  const auto need = [](const auto* model, const char* message) -> const auto& {
    if (!model) throw std::invalid_argument(message);
    return *model;
  };
  minera::FootprintsAnalysis analysis;
  analysis.model = options.model;
  analysis.strict = options.strict;
  auto discovery_options = footprints_discovery_options(options);
  // On an XES frame session pm4py's footprints of the Alpha model read the
  // frame's EventLog as for the other models (round IA): the Alpha net only
  // gives the model footprint.
  const auto& checked_log = options.model == "alpha" && !missing_activity_label
      ? need(alpha_log_model, "the cached Alpha prepared log is unavailable")
      : active_source ? active_source->checked_log() : log;
  // A custom key on an XES frame session reads the frame (round GR).
  std::optional<minera::EventLog> keyed_log;
  std::vector<std::vector<std::string>> keyed_printed;  // round HQ, name_footprint_objects
  if (missing_activity_label && active_source && footprints_custom_keys(options)) {
    keyed_log = frame_keyed_footprints_log(*active_source,
                                           options.case_id_attribute.empty() ? "case:concept:name" : options.case_id_attribute,
                                           options.activity_attribute.empty() ? "concept:name" : options.activity_attribute,
                                           &keyed_printed);
    if (keyed_log) {
      discovery_options.activity_attribute = "concept:name";
      discovery_options.case_id_attribute = "case:concept:name";
    }
  }
  // An upload's log shape keyed by another attribute (round HH): read_xes'
  // legacy objects or the CSV frame's cells, as the other families read them.
  // A CSV upload's frames (round HQ): pm4py converts format_dataframe's
  // frame to the same EventLog of its cells.
  const auto keyed_kind = active_source ? active_source->selected_kind() : minera::EventDataKind::kEventLog;
  if (!keyed_log && !missing_activity_label && active_source && footprints_custom_keys(options) &&
      (keyed_kind == minera::EventDataKind::kEventLog ||
       (active_source->file().format == "csv" && (keyed_kind == minera::EventDataKind::kEventTable ||
                                                   keyed_kind == minera::EventDataKind::kLazyEventTable))) &&
      (active_source->file().format == "xes" || active_source->file().format == "csv") &&
      !options.activity_attribute.empty() && options.activity_attribute != "concept:name" &&
      options.activity_attribute != "activity") {
    const bool xes = active_source->file().format == "xes";
    const auto& shape = active_source->checked_log();
    auto keyed = xes ? legacy_keyed_family(shape, options.activity_attribute, true)
                     : csv_keyed_family(shape, options.activity_attribute);
    if (keyed) {
      if (xes) check_legacy_footprints_keys(*keyed, options.activity_attribute);
      // The Polars copy of a CSV upload's frame holds None for each gap: one
      // object, printed None (round HQ, observed black-box).
      if (keyed_kind == minera::EventDataKind::kLazyEventTable)
        for (std::size_t t = 0; t < keyed->log.traces.size() && t < keyed->missing.size(); ++t)
          for (std::size_t e = 0; e < keyed->log.traces[t].events.size() && e < keyed->missing[t].size(); ++e)
            if (keyed->missing[t][e]) {
              keyed->log.traces[t].events[e].activity = "None";
              if (t < keyed->printed.size() && e < keyed->printed[t].size()) keyed->printed[t][e] = "None";
            }
      keyed_printed = std::move(keyed->printed);
      keyed_log = std::move(keyed->log);
      discovery_options.activity_attribute = "concept:name";
    }
  }
  // XES frame sessions (round GP): pm4py converts read_xes's frame to an
  // EventLog, grouping the rows by case id in order of first appearance (the
  // rows without one are one trace), in which a missing activity stays NaN
  // (pandas, one shared object in the object column) or None (Polars): one
  // more activity in the log's and the traces' footprints, observed
  // black-box.
  std::optional<minera::EventLog> labelled_log;
  if (missing_activity_label && !keyed_log) {
    const auto missing = [](const minera::Event& event) {
      return !event.has_activity() || event.activity_state == minera::FirstClassAttributeState::kNull ||
             (event.activity_attribute && event.activity_attribute->is_null);
    };
    const auto case_key = [](const minera::Trace& trace) -> std::optional<std::string> {
      if (!trace.has_case_id() || trace.case_id_state == minera::FirstClassAttributeState::kNull) return std::nullopt;
      return trace.case_id;
    };
    const bool label = options.activity_attribute == "concept:name" || options.activity_attribute.empty();
    const bool group = options.case_id_attribute == "case:concept:name" || options.case_id_attribute.empty();
    bool any_missing = false, any_present = false, regroup = false;
    // Round IA: the frame's rows grouped as to_event_log groups them
    // (xes_frame_case_keys.hpp, round HY): typed ids by Python equality, each
    // gap of a float64 case column a trace of its own, Polars' nulls one.
    std::optional<std::vector<std::optional<std::string>>> row_keys;
    if (group && active_source) {
      std::size_t events = 0;
      for (const auto& trace : checked_log.traces) events += trace.events.size();
      if (const auto* table = active_source->checked_table_if_available(); table && table->rows.size() == events) {
        const auto found = std::find(table->columns.begin(), table->columns.end(), "case:concept:name");
        if (found != table->columns.end())
          row_keys = minera::detail::xes_frame_case_keys(
              *table, static_cast<std::size_t>(found - table->columns.begin()),
              active_source->selected_kind() == minera::EventDataKind::kLazyEventTable
                  ? minera::detail::XesFrameCaseKeyMode::kPolars
                  : minera::detail::XesFrameCaseKeyMode::kPandasConversion);
      }
    }
    // Each event's frame row is its input_order (the log's own event order
    // may differ from the frame's rows).
    if (row_keys) {
      std::vector<bool> used(row_keys->size(), false);
      for (const auto& trace : checked_log.traces)
        for (const auto& event : trace.events) {
          if (event.input_order >= used.size() || used[event.input_order]) {
            row_keys.reset();
            break;
          }
          used[event.input_order] = true;
        }
    }
    const auto key_of = [&](const minera::Event& event) { return (*row_keys)[event.input_order]; };
    std::set<std::optional<std::string>> seen;
    for (const auto& trace : checked_log.traces) {
      if (row_keys) {
        for (std::size_t e = 0; e < trace.events.size(); ++e)
          if ((e > 0 && key_of(trace.events[e]) != key_of(trace.events[0])) ||
              (e == 0 && !seen.insert(key_of(trace.events[0])).second))
            regroup = true;
      } else if (group && !seen.insert(case_key(trace)).second) regroup = true;
      if (label)
        for (const auto& event : trace.events) (missing(event) ? any_missing : any_present) = true;
    }
    // A frame without the activity column raises pm4py's KeyError.
    if (any_missing && !any_present) throw std::invalid_argument("KeyError: 'concept:name'");
    if (any_missing || regroup) {
      labelled_log = checked_log;
      if (regroup && row_keys) {
        std::vector<minera::Trace> grouped;
        std::map<std::optional<std::string>, std::size_t> group_of;
        for (auto& trace : labelled_log->traces)
          for (auto& event : trace.events) {
            const auto [it, inserted] = group_of.try_emplace(key_of(event), grouped.size());
            if (inserted) {
              grouped.push_back(trace);
              grouped.back().events.clear();
            }
            grouped[it->second].events.push_back(std::move(event));
          }
        labelled_log->traces = std::move(grouped);
      } else if (regroup) {
        std::vector<minera::Trace> grouped;
        std::map<std::optional<std::string>, std::size_t> group_of;
        for (auto& trace : labelled_log->traces) {
          const auto [it, inserted] = group_of.try_emplace(case_key(trace), grouped.size());
          if (inserted) grouped.push_back(std::move(trace));
          else
            for (auto& event : trace.events) grouped[it->second].events.push_back(std::move(event));
        }
        labelled_log->traces = std::move(grouped);
      }
      if (any_missing)
        for (auto& trace : labelled_log->traces)
          for (auto& event : trace.events)
            if (missing(event)) {
              event.activity = *missing_activity_label;
              event.activity_state = minera::FirstClassAttributeState::kPresent;
              event.activity_attribute =
                  minera::EventAttribute{"concept:name", *missing_activity_label, minera::AttributeKind::kString};
            }
    }
  }
  const auto& selected_log = keyed_log ? *keyed_log : labelled_log ? *labelled_log : checked_log;
  analysis.activity_attribute = options.activity_attribute;
  analysis.case_id_attribute = options.case_id_attribute;
  analysis.trace_case_ids = minera::resolve_footprints_case_ids(
      selected_log, discovery_options.case_id_attribute);
  const auto projected_log =
      minera::prepare_footprints_event_log(selected_log, discovery_options);
  const auto projected_graph =
      minera::discover_directly_follows_graph(projected_log);
  std::optional<minera::Footprint> log_footprint;
  std::optional<std::vector<minera::Footprint>> trace_footprints;
  std::optional<minera::Footprint> dfg_footprint;
  std::optional<minera::Footprint> tree_footprint;
  std::optional<minera::Footprint> powl_footprint;
  std::optional<minera::EventTable> dataframe;
  std::optional<minera::LazyEventTable> lazy_dataframe;
  const auto& log_fp = [&]() -> const minera::Footprint& {
    if (!log_footprint)
      log_footprint =
          minera::discover_footprints(projected_log, discovery_options);
    return *log_footprint;
  }();
  const auto traces = [&]() -> const std::vector<minera::Footprint>& {
    if (!trace_footprints) {
      trace_footprints =
          minera::discover_trace_footprints(projected_log, discovery_options);
    }
    return *trace_footprints;
  };
  const auto dfg_fp = [&]() -> const minera::Footprint& {
    if (!dfg_footprint) {
      dfg_footprint = minera::discover_dfg_footprints(projected_graph);
    }
    return *dfg_footprint;
  };
  const auto tree_fp = [&]() -> const minera::Footprint& {
    if (!tree_footprint) tree_footprint = minera::discover_footprints(
        need(tree_model, "the active source has no successfully discovered process tree"));
    return *tree_footprint;
  };
  const auto powl_fp = [&]() -> const minera::Footprint& {
    if (!powl_footprint) powl_footprint = minera::discover_footprints(
        need(powl_model, "cached POWL model is unavailable; mine the source again"));
    return *powl_footprint;
  };

  if (options.discovery_variants.contains("entire_event_log")) {
    analysis.entire_event_log = log_fp;
  }
  // The frame variants read the source's own frame under the requested keys
  // (round IB, observed black-box): a custom key's EventLog above names its
  // activities concept:name, but pm4py's dataframe and Polars variants
  // select the key's column of the frame itself.
  const auto frame_options = active_source || upload_frame ? footprints_discovery_options(options) : discovery_options;
  // A CSV upload's frame under a typed key (round ID, observed black-box):
  // pm4py's variants read format_dataframe's frame (or its Polars copy),
  // each cell the object read_csv typed it as, printed as IC2's XES frame.
  const auto csv_typed_frame = [&](minera::EventDataKind kind) -> std::optional<minera::EventTable> {
    if (!active_source || active_source->file().format != "csv" || active_source->selected_kind() != kind ||
        !footprints_custom_keys(options))
      return std::nullopt;
    return typed_csv_frame_table(*active_source, kind == minera::EventDataKind::kLazyEventTable);
  };
  if (options.discovery_variants.contains("entire_dataframe")) {
    auto typed = csv_typed_frame(minera::EventDataKind::kEventTable);
    if (!dataframe) {
      dataframe = typed ? std::move(*typed)
                  : active_source ? active_source->checked_table()
                  : upload_frame  ? *upload_frame
                                  : minera::prepare_footprints_event_table(selected_log, discovery_options);
    }
    analysis.entire_dataframe = minera::discover_footprints(
        *dataframe, frame_options);
    if (active_source && (active_source->file().format == "xes" || typed) &&
        active_source->selected_kind() == minera::EventDataKind::kEventTable)
      name_frame_footprint_objects(*analysis.entire_dataframe, *dataframe, frame_options.activity_attribute, false,
                                   !typed);
  }
  if (options.discovery_variants.contains("polars_lazyframes")) {
    auto typed = csv_typed_frame(minera::EventDataKind::kLazyEventTable);
    if (typed) {
      lazy_dataframe = minera::LazyEventTable::from_table(*typed);
      analysis.polars_lazyframes = minera::discover_footprints(*lazy_dataframe, frame_options);
      name_frame_footprint_objects(*analysis.polars_lazyframes, *typed, frame_options.activity_attribute, true);
    }
    if (!lazy_dataframe) {
      lazy_dataframe = active_source ? active_source->checked_lazy()
                       : upload_frame  ? minera::LazyEventTable::from_table(*upload_frame)
                                       : minera::prepare_footprints_lazy_table(selected_log, discovery_options);
    }
    if (!typed) analysis.polars_lazyframes = minera::discover_footprints(
        *lazy_dataframe, frame_options);
    if (!typed && active_source && active_source->file().format == "xes" &&
        active_source->selected_kind() == minera::EventDataKind::kLazyEventTable)
    {
      std::optional<minera::EventTable> materialized;
      const auto* table = active_source->checked_table_if_available();
      if (!table) table = &materialized.emplace(lazy_dataframe->materialize());
      name_frame_footprint_objects(*analysis.polars_lazyframes, *table, frame_options.activity_attribute, true, true);
    }
  }
  if (options.discovery_variants.contains("trace_by_trace")) {
    analysis.trace_by_trace = traces();
  }
  if (options.discovery_variants.contains("dfg")) analysis.dfg = dfg_fp();
  if (options.discovery_variants.contains("process_tree")) {
    analysis.process_tree = tree_fp();
  }
  if (options.discovery_variants.contains("powl")) analysis.powl = powl_fp();

  const minera::PetriNet* selected_petri = nullptr;
  const char* unavailable = nullptr;
  if (options.model == "process_tree" || options.model == "inductive") {
    selected_petri = inductive_model;
    unavailable = "cached Inductive Petri net is unavailable; mine the source again";
  } else if (options.model == "powl") {
    selected_petri = powl_net_model;
    unavailable = "cached POWL model is unavailable; mine the source again";
  } else if (options.model == "alpha") {
    selected_petri = alpha_model;
    unavailable = "cached Alpha Petri net is unavailable; mine the source again";
  } else if (options.model == "heuristic") {
    selected_petri = heuristic_model;
    unavailable = "cached heuristics Petri net is unavailable; mine the source again";
  }
  if (options.model == "process_tree") {
    analysis.model_footprint = tree_fp();
  } else if (options.model == "powl") {
    analysis.model_footprint = powl_fp();
  } else if (options.model == "dfg") {
    analysis.model_footprint = dfg_fp();
  } else {
    analysis.model_footprint = minera::discover_footprints(
        need(selected_petri, unavailable), discovery_options);
  }
  if (options.discovery_variants.contains("petri_reach_graph")) {
    if (unavailable == nullptr) {
      throw std::invalid_argument(
          "petri_reach_graph requires a Petri-capable footprints model");
    }
    analysis.petri_reach_graph = minera::discover_footprints(
        need(selected_petri, unavailable), discovery_options);
  }
  if (options.conformance_variants.contains("log_model")) {
    minera::FootprintsLogModelOptions conformance_options;
    conformance_options.strict = options.strict;
    conformance_options.case_id_attribute = options.case_id_attribute;
    analysis.log_model = minera::check_footprints_log_model(
        log_fp, analysis.model_footprint, conformance_options);
  }
  if (options.conformance_variants.contains("log_extensive")) {
    analysis.log_extensive = minera::check_footprints_log_extensive(
        log_fp, analysis.model_footprint);
  }
  minera::FootprintsTraceExtensiveOptions trace_options;
  trace_options.enable_act_always_executed =
      options.enable_act_always_executed;
  trace_options.case_id_attribute = options.case_id_attribute;
  const auto trace_results = minera::check_footprints_trace_extensive(
      traces(), analysis.model_footprint, trace_options);
  if (options.conformance_variants.contains("trace_extensive")) {
    analysis.trace_extensive = trace_results;
  }
  analysis.precision = minera::fp_precision(log_fp, analysis.model_footprint);
  const auto fitness =
      minera::fp_fitness(traces(), analysis.model_footprint, trace_results);
  analysis.log_fitness = fitness.log_fitness;
  analysis.perc_fit_traces = fitness.perc_fit_traces;
  if (keyed_log && keyed_printed.size() == keyed_log->traces.size()) {
    if (analysis.entire_event_log)
      name_footprint_objects(*analysis.entire_event_log, *keyed_log, keyed_printed, 0, keyed_log->traces.size());
    if (analysis.trace_by_trace && analysis.trace_by_trace->size() == keyed_log->traces.size())
      for (std::size_t t = 0; t < keyed_log->traces.size(); ++t)
        name_footprint_objects((*analysis.trace_by_trace)[t], *keyed_log, keyed_printed, t, t + 1);
    const auto log_names = footprint_object_names(*keyed_log, keyed_printed, 0, keyed_log->traces.size());
    if (analysis.log_model) log_names.rename_pairs(*analysis.log_model);
    if (analysis.log_extensive) name_footprint_conformance_objects(*analysis.log_extensive, log_names);
    // pm4py's trace_extensive answers equal trace footprints (== on their
    // objects: 0.0 beside -0.0) with the first one's result (round HR,
    // observed black-box).
    if (analysis.trace_extensive && analysis.trace_extensive->size() == keyed_log->traces.size() &&
        trace_footprints && trace_footprints->size() == keyed_log->traces.size()) {
      using Key = std::tuple<std::map<minera::FootprintPair, std::uint64_t>, std::set<minera::FootprintPair>,
                             std::set<minera::FootprintPair>, std::set<std::string>, std::set<std::string>,
                             std::set<std::string>, std::optional<std::size_t>>;
      std::map<Key, std::size_t> first_of;
      for (std::size_t t = 0; t < keyed_log->traces.size(); ++t) {
        const auto& f = (*trace_footprints)[t];
        const auto first = first_of.try_emplace(Key{f.dfg, f.sequence, f.parallel, f.start_activities, f.end_activities,
                                                    f.activities, f.min_trace_length}, t).first->second;
        name_footprint_conformance_objects((*analysis.trace_extensive)[t],
                                           footprint_object_names(*keyed_log, keyed_printed, first, first + 1));
      }
    }
  }
  return analysis;
}

minera::FootprintsAnalysis analyze_footprints(
    const minera::EventLog& log, const minera::DirectlyFollowsGraph& graph,
    const minera::EventLog& alpha_log,
    const minera::ProcessTree& tree, const minera::PowlNode& powl,
    const minera::PetriNet& inductive_net, const minera::PetriNet& alpha_net,
    const minera::PetriNet& heuristic_net, const minera::PetriNet& powl_net,
    const minera::FootprintsOptions& options,
    const minera::ActiveEventSource* active_source = nullptr,
    const minera::EventTable* upload_frame = nullptr) {
  return analyze_footprints_models(log, graph, &alpha_log, &tree, &powl, &inductive_net, &alpha_net,
                                   &heuristic_net, &powl_net, options, active_source, upload_frame);
}

minera::DfgStatisticalVariant dfg_statistical_variant(
    std::string_view name) {
  if (name == "frequency_triples")
    return minera::DfgStatisticalVariant::kFrequencyTriples;
  if (name == "performance" || name == "performance_greedy")
    return minera::DfgStatisticalVariant::kPerformance;
  if (name == "case_attributes")
    return minera::DfgStatisticalVariant::kCaseAttributes;
  if (name == "clean")
    return minera::DfgStatisticalVariant::kClean;
  if (name == "clean_polars")
    return minera::DfgStatisticalVariant::kCleanPolars;
  if (name == "clean_time")
    return minera::DfgStatisticalVariant::kCleanTime;
  return minera::DfgStatisticalVariant::kNative;
}

// pm4py.discover_performance_dfg on a CSV or XES import runs on a DataFrame;
// only a native table source is an EventLog. Performance numbers (process
// map, DFG performance variant) follow the matching arithmetic.
bool dataframe_performance_source(const minera::ActiveEventSource* source) {
  return source != nullptr && source->file().format != "table";
}

// The XES downloads of a CSV-sourced log write the case id, activity and
// timestamp under pm4py's standard keys, as read_csv, format_dataframe and
// write_xes do; an XES source keeps its own keys, as read_xes and write_xes
// keep them.
bool standard_keys_for_session(const MinedSession& session) {
  return session.active_source && session.active_source->file().format == "csv";
}

// pm4py's DataFrame temporal profile pairs a row only with rows of a higher
// "@@index", which format_dataframe gives a CSV upload (each case's rows by
// the upload timestamp, then file order; round BL, observed black-box); the
// table keeps the file order, so temporal_table_to_log derives the index.
void mark_frame_index_rows(const MinedSession& session, minera::TemporalProfileOptions& options) {
  if (session.active_source && session.active_source->file().format == "csv") options.frame_index_rows = true;
}

using ::csv_frame_table;  // the source overloads (csv_frame_table.hpp)

std::optional<minera::EventTable> csv_frame_table(const MinedSession& session) {
  if (!session.active_source) return std::nullopt;
  return csv_frame_table(*session.active_source);
}

// A CSV upload's event stream as pm4py's stream of format_dataframe's frame
// (convert_to_event_stream): the events of the rows csv_frame_table keeps, in
// its order (round BN, observed black-box). nullopt for other sources, or
// when the stream does not list the table's rows one to one.
std::optional<minera::EventStream> csv_frame_stream(const minera::ActiveEventSource& source) {
  if (source.file().format != "csv") return std::nullopt;
  const auto& log = source.checked_log();
  if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return std::nullopt;
  const auto& frame = *log.dataframe_columns;
  const auto& table = source.checked_table();
  const auto& stream = source.checked_stream();
  const auto& rows = source.representative_row_ordinals();
  if (stream.events.size() != table.rows.size() || rows.size() != log.traces.size()) return std::nullopt;
  std::vector<std::pair<std::int64_t, std::size_t>> positions;  // (@@index, table row)
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& events = log.traces[t].events;
    if (rows[t].size() != events.size()) return std::nullopt;
    for (std::size_t e = 0; e < events.size(); ++e) {
      const auto order = events[e].input_order;
      if (!rows[t][e] || *rows[t][e] >= stream.events.size() || order >= frame.row_index.size())
        return std::nullopt;
      positions.emplace_back(frame.row_index[order], *rows[t][e]);
    }
  }
  std::stable_sort(positions.begin(), positions.end(),
                   [](const auto& left, const auto& right) {return left.first < right.first;});
  minera::EventStream result = stream;
  result.events.clear();
  result.events.reserve(positions.size());
  for (const auto& [index, row] : positions) result.events.push_back(stream.events[row]);
  // A CSV column the frame's copies replace is not in the frame (round BO).
  for (auto& event : result.events)
    std::erase_if(event.fields, [&](const minera::EventAttribute& field) {
      return field.first_class_role == minera::FirstClassAttributeRole::kNone &&
             csv_frame_replaced_column(source, field.key);
    });
  return result;
}

// The rows an upload workbench hands its stream, DataFrame and LazyFrame
// adapters: a CSV upload as format_dataframe's frame, whose row order pm4py
// follows (round BN, observed black-box), else `table` (the input echo keeps
// the upload's own rows).
std::optional<minera::EventTable> adapter_source_table(const minera::ActiveEventSource& source,
                                                       const std::optional<minera::EventTable>& table) {
  if (!table) return std::nullopt;
  try {
    if (auto frame = csv_frame_table(source, false)) return frame;
  } catch (const std::exception&) {
    // the adapters report the source's own error
  }
  return table;
}

// The flat view a family reads on a CSV upload mined as a DataFrame or
// LazyFrame: format_dataframe's frame rows (round BM: pm4py's DataFrame
// Declare, log skeleton, transition system and alpha follow the frame's row
// order, which the table's file order is not). Other sources and shapes, or a
// source whose rows and events do not pair up, keep the selected view.
struct CsvFrameView {
  std::optional<minera::EventTable> table;
  std::optional<minera::LazyEventTable> lazy;
  std::optional<minera::EventStream> stream;
  std::optional<minera::EventDataView> view;
};

void prepare_csv_frame_view(const minera::ActiveEventSource& source, CsvFrameView& frame) {
  const auto kind = source.selected_kind();
  if (kind == minera::EventDataKind::kEventStream) {
    try {
      frame.stream = csv_frame_stream(source);  // round BN
    } catch (const std::exception&) {
      return;  // the families report the source's own error
    }
    if (frame.stream) frame.view = minera::EventDataView(*frame.stream);
    return;
  }
  if (kind != minera::EventDataKind::kEventTable && kind != minera::EventDataKind::kLazyEventTable) return;
  try {
    frame.table = csv_frame_table(source, false);
  } catch (const std::exception&) {
    return;  // the families report the source's own error
  }
  if (!frame.table) return;
  if (kind == minera::EventDataKind::kLazyEventTable) {
    frame.lazy = minera::LazyEventTable::from_table(*frame.table);
    frame.view = minera::EventDataView(*frame.lazy);
  } else {
    frame.view = minera::EventDataView(*frame.table);
  }
}

// An upload mined as a lazy frame: pm4py's DataFrame functions read the
// frame's Polars copy (round GV).
bool polars_frame_source(const minera::ActiveEventSource* source) {
  return dataframe_performance_source(source) && source->selected_kind() == minera::EventDataKind::kLazyEventTable;
}

// The columns of an XES upload's Polars copy in read_xes's order, for the
// plan errors of pm4py's frame DFG there (round GV); empty for a CSV upload,
// whose frame records its own order.
std::vector<std::string> polars_frame_dfg_columns(const minera::ActiveEventSource& source) {
  if (source.file().format != "xes") return {};
  std::optional<minera::EventTable> storage;
  return minera::detail::xes_frame_present_columns(source.checked_table(), storage, true).columns;
}

// pm4py's frame DFG order on the session's upload (rounds GU, GV): the
// pandas frame's (the log shape's process map reads the frame too), or the
// Polars copy's on the lazy shape; nullopt for other sources or a frame
// without a start_timestamp column.
std::string xes_frame_dfg_case_error(const minera::ActiveEventSource* source, bool default_keys);

// An XES upload mined as its log or a frame: pm4py's DFG reads read_xes' frame
// and sorts each case by timestamp (round IF); its EventStream keeps the
// file's order.
bool xes_frame_dfg_order(const minera::ActiveEventSource* source) {
  return source && source->file().format == "xes" && source->selected_kind() != minera::EventDataKind::kEventStream;
}

std::optional<minera::FrameDfgStartOrder> session_frame_dfg_order(const minera::ActiveEventSource* source,
                                                                  const minera::EventLog& log) {
  if (!dataframe_performance_source(source)) return std::nullopt;
  std::optional<minera::FrameDfgStartOrder> order;
  const bool xes_order = xes_frame_dfg_order(source);
  if (polars_frame_source(source)) {
    const auto columns = polars_frame_dfg_columns(*source);
    order = minera::frame_dfg_start_order(log, true, columns.empty() ? nullptr : &columns, false, xes_order);
  } else {
    order = minera::frame_dfg_start_order(log, false, nullptr, false, xes_order);
  }
  // Round IF: pm4py's performance DFG on read_xes' frame fails its column
  // checks first (a typed or gapped case column): the process map's edges
  // stay untimed with that error, as a start column of no dates leaves them.
  // The column checks read the session's own keys: a custom activity or
  // timestamp key (an XES upload mined on `clock`) checks the case column only.
  bool default_keys = true;
  for (const auto& trace : log.traces) {
    for (const auto& event : trace.events)
      if ((!event.timestamp_source_key.empty() && event.timestamp_source_key != "time:timestamp") ||
          (!event.activity_source_key.empty() && event.activity_source_key != "concept:name")) {
        default_keys = false;
        break;
      }
    if (!default_keys) break;
  }
  if (order)
    if (auto error = xes_frame_dfg_case_error(source, default_keys); !error.empty()) {
      order->subtraction_error = error;
      order->business_hours_error = std::move(error);
    }
  return order;
}

// Round IE (observed black-box against pm4py 2.7.22, pandas 3.0.5, Polars
// 1.44.1): pm4py.discover_dfg and discover_performance_dfg on an XES upload's
// frame (the pandas frame of the log and dataframe shapes, the Polars copy of
// the lazyframe shape) first run check_pandas_dataframe_columns with the
// case, activity and timestamp keys over the columns as read_xes types them
// (a trace concept:name of ints, floats, booleans or dates is no text: "the
// case ID column should be of type string."; a gap: "... should not contain
// any empty value."), then pandas' get_dfg_graph sorts by case and timestamp,
// and a case column of objects pandas cannot order (dates beside numbers)
// raises Categorical's TypeError. The routes built on that DFG alone (the DFG
// playouts, the stochastic map from the performance DFG) raise them; the
// mine's process map keeps its graph (declared, GU1-2 and HZ).
// pm4py's check_pandas_dataframe_columns over read_xes' frame (or its
// Polars copy) with the default case and activity keys and `timestamp_key`;
// false when the frame is outside the model (no check run).
bool check_xes_frame_columns(const minera::ActiveEventSource* source, const std::optional<std::string>& activity_key,
                             const std::optional<std::string>& timestamp_key,
                             const minera::EventTable** checked = nullptr,
                             std::optional<minera::EventTable>* keep = nullptr);

// get_dfg_graph's sort of read_xes' frame after the column checks: an object
// case column pandas cannot order raises Categorical's TypeError.
void check_xes_frame_dfg_source(const minera::ActiveEventSource* source, const std::optional<std::string>& activity_key,
                                const std::optional<std::string>& timestamp_key) {
  std::optional<minera::EventTable> keep;
  const minera::EventTable* checked = nullptr;
  if (!check_xes_frame_columns(source, activity_key, timestamp_key, &checked, &keep) || !checked) return;
  if (source->selected_kind() == minera::EventDataKind::kLazyEventTable) return;
  const auto& present = *checked;
  const auto found = std::find(present.columns.begin(), present.columns.end(), "case:concept:name");
  if (found == present.columns.end()) return;
  const auto at = static_cast<std::size_t>(found - present.columns.begin());
  std::vector<minera::python::Scalar> cells;
  for (const auto& row : present.rows)
    cells.push_back(minera::detail::frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, present.columns[at]));
  const auto column = minera::detail::frame_key_column(std::move(cells));
  if (column.dtype == minera::detail::FrameKeyDtype::kObject) (void)minera::detail::frame_key_pandas_ranks(column);
}

void check_xes_frame_dfg(const MinedSession& session) {
  check_xes_frame_dfg_source(session.active_source.get(), std::string("concept:name"), std::string("time:timestamp"));
}

// The error pm4py's frame DFG raises on an XES upload's frame (round IF): the
// column checks of the frame and its case column (with `default_keys` the
// concept:name and time:timestamp columns too), then the sort's TypeError;
// empty when it passes.
std::string xes_frame_dfg_case_error(const minera::ActiveEventSource* source, bool default_keys) {
  if (!xes_frame_dfg_order(source)) return {};
  try {
    check_xes_frame_dfg_source(source, default_keys ? std::optional<std::string>("concept:name") : std::nullopt,
                               default_keys ? std::optional<std::string>("time:timestamp") : std::nullopt);
  } catch (const std::invalid_argument& error) {
    return error.what();
  }
  return {};
}

bool check_xes_frame_columns(const minera::ActiveEventSource* source, const std::optional<std::string>& activity_key,
                             const std::optional<std::string>& timestamp_key,
                             const minera::EventTable** checked, std::optional<minera::EventTable>* keep) {
  if (!source || source->file().format != "xes") return false;
  const bool polars = source->selected_kind() == minera::EventDataKind::kLazyEventTable;
  std::optional<minera::EventTable> materialized;
  const minera::EventTable* table = source->checked_table_if_available();
  if (!table && polars)
    if (const auto* lazy = source->checked_lazy_if_available()) table = &materialized.emplace(lazy->materialize());
  if (!table) return false;
  std::optional<minera::EventTable> local;
  auto& storage = keep ? *keep : local;
  const auto& present = minera::detail::xes_frame_present_columns(*table, storage, polars);
  minera::EventTable typed = present;
  std::vector<std::string> dtypes;
  for (std::size_t column = 0; column < present.columns.size(); ++column) {
    minera::detail::XesFrameDtype dtype{};
    if (!minera::detail::xes_frame_cells(present, column, polars, &dtype, true)) return false;  // outside the model
    using D = minera::detail::XesFrameDtype;
    switch (dtype) {
      case D::kDatetime: dtypes.emplace_back(polars ? "Datetime(time_unit='us', time_zone='UTC')" : "datetime64[us, UTC]"); break;
      case D::kString: dtypes.emplace_back(polars ? "String" : "str"); break;
      case D::kInt: dtypes.emplace_back(polars ? "Int64" : "int64"); break;
      case D::kFloat:
      case D::kNaNFloat: dtypes.emplace_back(polars ? "Float64" : "float64"); break;
      case D::kBool: dtypes.emplace_back(polars ? "Boolean" : "bool"); break;
      case D::kObject:
      case D::kNoneObject: dtypes.emplace_back(polars ? "String" : "object"); break;
    }
  }
  typed.dtypes = std::move(dtypes);
  typed.categorical_dtypes.clear();
  minera::check_dataframe_columns(typed, minera::DataFrameColumnOptions{activity_key,
                                                                       std::string("case:concept:name"),
                                                                       timestamp_key, std::nullopt,
                                                                       polars});
  if (checked && !polars) *checked = &present;
  return true;
}

// pm4py's eventually-follows graph on an upload's pandas frame with a
// start_timestamp column (round GW, observed black-box): the pair frame of
// the temporal profile (each case's rows paired with its later rows, a CSV
// frame in its "@@index" order, read_xes's frame sorted by case, start and
// timestamp), kept where the earlier timestamp is at most the later start,
// counted per activity pair. The pairs are measured as the temporal
// profile measures them, with its errors (a numeric start column, text, the
// first object cell that is no date); only two dates columns, or one kept
// pair on read_xes's frame, give a graph. An explicit start attribute keeps
// the log variant on the frame's EventLog (round FT), modelled by
// frame_interval_eventually_follows (round GX); nullopt for a pandas frame
// without the column and the default keys.
//
// Another timestamp key K (`eventually_follows_timestamp_attribute`) is
// discover_eventually_follows_graph(frame, timestamp_key=K) (round GX,
// observed black-box): the frame's check of K first (a column of the frame,
// else "not contained" with the sorted columns; datetime64, else "should be
// of time datetime", Polars "of type datetime"; no gap, else "should not
// contain any empty value"), then pairs i < j of a case, kept where K of the
// earlier row is at most the later row's start. The pandas start is the
// frame's start_timestamp column (a CSV's format_dataframe names it in its
// attrs, read_xes's frame holds it), else K itself; a CSV frame keeps its
// "@@index" order, read_xes's frame sorts by case, start and K. Polars'
// copy ignores the start column: it sorts the whole copy by case and K
// (Polars' unstable sort, polars_sort.hpp) and keeps every pair, and K =
// start_timestamp beside the alias raises a DuplicateError. The Polars
// default (K = time:timestamp) is the same graph over the timestamps.
struct FrameEventuallyFollows {
  std::vector<minera::EventuallyFollowsEdge> edges;
  std::string error;
};

// pm4py's interval eventually-follows graph (an explicit start key S) on an
// upload: the log variant on convert_to_event_log of the pandas frame (round
// FT) as Python runs it (round GX, observed black-box): each trace's events
// sorted by S with CPython's list.sort (every event's S read first, a
// missing one raising KeyError), then event by event in that order its
// completion T (time:timestamp, or the timestamp key; a missing one raises
// KeyError, on the last event too) compared by `<=` with the start of each
// later event, the pair counted where true. Each event holds every column of the
// frame but the `case:` ones (a gap NaN, NaT in a date column) as a Python
// object (Timestamp with its nanoseconds, float, int, bool, str; on an XES
// frame's object column datetime.datetime too): NaN and NaT compare false,
// kinds of different families raise TypeError. A CSV frame's traces and
// rows follow "@@index" (format_dataframe sorts by case and timestamp),
// read_xes's frame groups its rows by case in order of first appearance.
// The lazy shape converts the Polars copy instead: its events hold
// datetime.datetime (microseconds), int, float, bool and str (an object
// column's str of each cell), None for every gap, its traces in order of
// first appearance. nullopt where the frame's cells are not modelled.
std::optional<FrameEventuallyFollows> frame_interval_eventually_follows(const minera::ActiveEventSource& source,
                                                                        const minera::EventLog& log,
                                                                        const minera::DirectlyFollowsGraph& graph,
                                                                        const minera::EventuallyFollowsOptions& options,
                                                                        bool polars) {
  using minera::detail::PlusCell;
  using Kind = minera::detail::PlusCellKind;
  const auto& format = source.file().format;
  const std::string& start_key = options.start_timestamp_attribute;
  const std::string time_key =
      options.timestamp_attribute.empty() || options.timestamp_attribute == "timestamp" ? std::string("time:timestamp")
                                                                                        : options.timestamp_attribute;
  // Each trace's events: (activity, S cell, T cell); a cell nullopt where
  // the event lacks the key.
  struct Row {
    const std::string* activity = nullptr;
    std::optional<PlusCell> start, completion;
  };
  std::vector<std::vector<Row>> traces;
  const auto python_cell = [](const minera::EventAttribute& cell) {
    PlusCell out;
    if (cell.is_null) {
      out.kind = Kind::kNone;
    } else if (const auto* flag = std::get_if<bool>(&cell.typed_value)) {
      out.kind = Kind::kBool;
      out.micros = *flag ? 1 : 0;
    } else if (const auto* integer = std::get_if<std::int64_t>(&cell.typed_value)) {
      out.kind = Kind::kInt;
      out.micros = *integer;
    } else if (const auto* natural = std::get_if<std::uint64_t>(&cell.typed_value)) {
      out.kind = Kind::kInt;
      out.text = std::to_string(*natural);
    } else if (const auto* number = std::get_if<double>(&cell.typed_value)) {
      out.kind = std::isnan(*number) ? Kind::kNaN : Kind::kFloat;
      out.number = *number;
    } else if (cell.kind == minera::AttributeKind::kDate || std::holds_alternative<minera::NativeDate>(cell.typed_value)) {
      const auto instant = cell.value == "NaT" ? std::nullopt : minera::parse_timestamp_exact(cell.value);
      if (!instant) {
        out.kind = Kind::kNaT;
      } else {
        out.kind = Kind::kTimestamp;
        out.micros = instant->seconds * 1000000 + static_cast<std::int64_t>(instant->nanoseconds / 1000);
        out.nanos = static_cast<std::int32_t>(instant->nanoseconds % 1000);
      }
    } else if (cell.kind == minera::AttributeKind::kInt) {
      out.kind = Kind::kInt;
      out.text = cell.value;
    } else {
      out.kind = Kind::kText;
      out.text = cell.value;
    }
    return out;
  };
  // The Polars copy's Python object of a pandas cell (an object column's
  // cells as their str).
  const auto polars_cell = [&](PlusCell cell, bool object_column) {
    if (!polars) return cell;
    switch (cell.kind) {
      case Kind::kNaT:
      case Kind::kNaN:
      case Kind::kNone: cell.kind = Kind::kNone; break;
      case Kind::kTimestamp:
        cell.kind = Kind::kDatetime;
        cell.nanos = 0;
        break;
      case Kind::kInt:
      case Kind::kBool:
      case Kind::kFloat:
        if (!object_column) break;
        cell.text = cell.kind == Kind::kInt    ? minera::detail::plus_int_text(cell)
                    : cell.kind == Kind::kBool ? std::string(cell.micros ? "True" : "False")
                                               : minera::python::float_repr(cell.number);
        cell.kind = Kind::kText;
        break;
      default: break;
    }
    return cell;
  };
  if (format == "csv") {
    if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return std::nullopt;
    const auto& frame = *log.dataframe_columns;
    const auto index_of = [](const std::vector<std::int64_t>& values, const minera::Event& event) {
      return event.input_order < values.size() ? values[event.input_order] : static_cast<std::int64_t>(event.input_order);
    };
    const auto cell_of = [&](const minera::Event& event, const std::string& key) -> std::optional<PlusCell> {
      if (key.starts_with("case:")) return std::nullopt;
      PlusCell out;
      if (key == "concept:name") {
        out.kind = Kind::kText;
        out.text = event.activity;
        return out;
      }
      if (key == "@@index" || key == "@@case_index") {
        out.kind = Kind::kInt;
        out.micros = index_of(key == "@@index" ? frame.row_index : frame.case_index, event);
        return out;
      }
      const auto object_column = [](const minera::DataFrameColumn& column) {
        return column.type == minera::DataFrameColumnType::kObject ||
               (column.type == minera::DataFrameColumnType::kBool && column.missing_cell);
      };
      for (const auto& column : frame.columns)
        if (column.key == key) {
          if (const auto cell = minera::dataframe_event_cell(frame, column, event))
            return polars_cell(python_cell(*cell), object_column(column));
          out.kind = column.type == minera::DataFrameColumnType::kDate ? Kind::kNaT : Kind::kNaN;
          return polars_cell(out, false);
        }
      if (!event.activity_source_key.empty() && key == event.activity_source_key) {
        minera::DataFrameColumn column;
        column.key = key;
        column.type = frame.activity_type;
        return polars_cell(python_cell(minera::csv_dataframe_cell(column, event.activity)), object_column(column));
      }
      return std::nullopt;
    };
    std::vector<std::pair<std::int64_t, std::vector<std::pair<std::int64_t, Row>>>> ordered;
    for (const auto& trace : log.traces) {
      auto& rows = ordered.emplace_back(std::numeric_limits<std::int64_t>::max(),
                                        std::vector<std::pair<std::int64_t, Row>>{}).second;
      for (const auto& event : trace.events) {
        const auto position = index_of(frame.row_index, event);
        ordered.back().first = std::min(ordered.back().first, position);
        rows.push_back({position, Row{&event.activity, cell_of(event, start_key), cell_of(event, time_key)}});
      }
      std::stable_sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    }
    std::stable_sort(ordered.begin(), ordered.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    for (auto& [first, rows] : ordered) {
      auto& out = traces.emplace_back();
      for (auto& row : rows) out.push_back(std::move(row.second));
    }
  } else if (format == "xes") {
    std::optional<minera::EventTable> storage;
    const auto& table = minera::detail::xes_frame_present_columns(source.checked_table(), storage, polars);
    const auto typed = [&](const std::string& key) -> std::optional<std::optional<minera::detail::XesTypedColumn>> {
      if (key.starts_with("case:") ||
          std::find(table.columns.begin(), table.columns.end(), key) == table.columns.end())
        return std::optional<minera::detail::XesTypedColumn>{};
      auto column = minera::detail::xes_typed_column(table, key, polars, true);
      if (!column) return std::nullopt;
      return column;
    };
    const auto starts = typed(start_key), completions = typed(time_key);
    if (!starts || !completions) return std::nullopt;
    const auto cases = minera::detail::xes_typed_column(table, "case:concept:name", polars);
    if (!cases) return std::nullopt;
    std::vector<const std::string*> activity(table.rows.size(), nullptr);
    const auto& ordinals = source.representative_row_ordinals();
    for (std::size_t t = 0; t < log.traces.size() && t < ordinals.size(); ++t)
      for (std::size_t e = 0; e < log.traces[t].events.size() && e < ordinals[t].size(); ++e)
        if (ordinals[t][e] && *ordinals[t][e] < activity.size()) activity[*ordinals[t][e]] = &log.traces[t].events[e].activity;
    std::map<std::string, std::size_t> trace_of;
    for (std::size_t r = 0; r < table.rows.size(); ++r) {
      const auto& case_cell = cases->cells[r];
      if (case_cell.kind != Kind::kText) return std::nullopt;
      const auto [it, inserted] = trace_of.try_emplace(case_cell.text, traces.size());
      if (inserted) traces.emplace_back();
      Row row;
      row.activity = activity[r];
      if (*starts) row.start = (*starts)->cells[r];
      if (*completions) row.completion = (*completions)->cells[r];
      traces[it->second].push_back(std::move(row));
    }
  } else {
    return std::nullopt;
  }
  // Python's `<` / `<=` (Timestamps to the nanosecond).
  const auto compare = [](const PlusCell& a, const PlusCell& b, bool or_equal) {
    if (minera::detail::plus_date_like(a.kind) && minera::detail::plus_date_like(b.kind)) {
      const auto lhs = std::make_pair(a.micros, a.nanos), rhs = std::make_pair(b.micros, b.nanos);
      return or_equal ? lhs <= rhs : lhs < rhs;
    }
    return minera::detail::plus_compare(a, b, or_equal);
  };
  const auto key_error = [](const std::string& key) {
    return std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(key));
  };
  FrameEventuallyFollows result;
  std::map<std::pair<std::string, std::string>, std::uint64_t> counts;
  try {
    for (auto& rows : traces) {
      for (const auto& row : rows)
        if (!row.start) throw key_error(start_key);
      minera::detail::python_list_sort(rows, [&](const Row& a, const Row& b) { return compare(*a.start, *b.start, false); });
      // Each event's completion is read before its later events (the last
      // event's too).
      for (std::size_t i = 0; i < rows.size(); ++i) {
        if (!rows[i].completion) throw key_error(time_key);
        for (std::size_t j = i + 1; j < rows.size(); ++j)
          if (compare(*rows[i].completion, *rows[j].start, true) && rows[i].activity && rows[j].activity)
            ++counts[{*rows[i].activity, *rows[j].activity}];
      }
    }
  } catch (const minera::HeuristicPandasError& error) {
    auto type = error.reference_type();
    if (type.starts_with("builtins.")) type = type.substr(9);
    result.error = type + ": " + error.what();
    return result;
  } catch (const std::invalid_argument& error) {
    result.error = error.what();
    return result;
  }
  std::map<std::pair<std::size_t, std::size_t>, std::uint64_t> by_id;
  for (const auto& [pair, count] : counts) {
    const auto from = graph.activity_id(pair.first), to = graph.activity_id(pair.second);
    if (from && to) by_id[{*from, *to}] += count;
  }
  for (const auto& [ids, count] : by_id) result.edges.push_back({ids.first, ids.second, count});
  return result;
}

std::optional<FrameEventuallyFollows> frame_eventually_follows(const minera::ActiveEventSource* source,
                                                               const minera::EventLog& log,
                                                               const minera::DirectlyFollowsGraph& graph,
                                                               const minera::EventuallyFollowsOptions& options) {
  if (!source) return std::nullopt;
  const bool polars = polars_frame_source(source);
  const auto& format = source->file().format;
  if (format != "csv" && format != "xes") return std::nullopt;
  if (!options.start_timestamp_attribute.empty())
    return frame_interval_eventually_follows(*source, log, graph, options, polars);
  const auto& key = options.timestamp_attribute;
  const bool keyed = !key.empty() && key != "timestamp" && key != "time:timestamp";
  std::map<std::pair<std::string, std::string>, std::uint64_t> counts;
  FrameEventuallyFollows result;
  const auto finish = [&]() {
    std::map<std::pair<std::size_t, std::size_t>, std::uint64_t> by_id;
    for (const auto& [pair, count] : counts) {
      const auto from = graph.activity_id(pair.first), to = graph.activity_id(pair.second);
      if (from && to) by_id[{*from, *to}] += count;
    }
    for (const auto& [ids, count] : by_id) result.edges.push_back({ids.first, ids.second, count});
    return result;
  };
  // check_pandas_dataframe_columns' verdict on K.
  const auto check_key = [&](const std::vector<std::string>& columns, bool present, bool datetime, bool gap) {
    if (!present)
      throw std::invalid_argument("the specified timestamp column is not contained in the dataframe. Available columns: " +
                                  minera::dataframe_available_columns(columns));
    if (!datetime)
      throw std::invalid_argument(std::string("the timestamp column should be of ") + (polars ? "type" : "time") +
                                  " datetime. Use the function pandas.to_datetime");
    if (gap) throw std::invalid_argument("the timestamp column should not contain any empty value.");
  };
  const auto earlier_or_equal = [](const minera::ParsedExactTimestamp& a, const minera::ParsedExactTimestamp& b) {
    return a.seconds != b.seconds ? a.seconds < b.seconds : a.nanoseconds <= b.nanoseconds;
  };
  // Polars' sort of the copy's rows (frame order) by case and K; every
  // pair of a case in that order counts.
  struct PolarsRow {
    const std::string* case_id;
    const std::string* activity;
    minera::ParsedExactTimestamp instant;
  };
  const auto polars_pairs = [&](std::vector<PolarsRow> rows) {
    minera::polars_sort::sort_unstable(rows, [](const PolarsRow& lhs, const PolarsRow& rhs) {
      if (*lhs.case_id != *rhs.case_id) return *lhs.case_id < *rhs.case_id;
      return std::tie(lhs.instant.seconds, lhs.instant.nanoseconds) <
             std::tie(rhs.instant.seconds, rhs.instant.nanoseconds);
    });
    for (std::size_t begin = 0; begin < rows.size();) {
      std::size_t end = begin;
      while (end < rows.size() && *rows[end].case_id == *rows[begin].case_id) ++end;
      for (std::size_t j = begin + 1; j < end; ++j)
        for (std::size_t i = begin; i < j; ++i)
          if (rows[i].activity && rows[j].activity) ++counts[{*rows[i].activity, *rows[j].activity}];
      begin = end;
    }
  };
  // Polars' plan error for K = start_timestamp beside the start alias.
  const auto duplicate_start = [](const std::vector<std::string>& columns) {
    return std::invalid_argument(
        "projections contained duplicate output name 'start_timestamp'. It's possible that multiple expressions are "
        "returning the same default column name. If this is the case, try renaming the columns with "
        "`.alias(\"new_name\")` to avoid duplicate column names.\n\nResolved plan until failure:\n\n\t---> FAILED "
        "HERE RESOLVING 'group_by' <---\n WITH_COLUMNS:\n [col(\"start_timestamp\")] \n  " +
        minera::detail::polars_df_node(columns) +
        "\n\nThis error occurred with the following context stack:\n\t[1] 'select'\n\t[2] 'select'\n\t[3] "
        "row_index\n\t[4] 'join left'\n\t[5] 'join'\n\t[6] 'filter'\n\t[7] 'with_columns'\n\t[8] 'group_by'\n");
  };
  // The copy's rows in frame order (a CSV frame's "@@index").
  const auto frame_ordered = [&](std::vector<std::pair<std::int64_t, PolarsRow>> rows) {
    std::stable_sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    std::vector<PolarsRow> out;
    out.reserve(rows.size());
    for (auto& row : rows) out.push_back(row.second);
    return out;
  };
  try {
    if (format == "csv") {
      if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return std::nullopt;
      const auto& frame = *log.dataframe_columns;
      const auto row_position = [&](const minera::Event& event) {
        return event.input_order < frame.row_index.size() ? frame.row_index[event.input_order]
                                                          : static_cast<std::int64_t>(event.input_order);
      };
      if (polars && !keyed) {
        // The default over each event's timestamp; an untimed event keeps
        // the log graph.
        std::vector<std::pair<std::int64_t, PolarsRow>> rows;
        for (const auto& trace : log.traces)
          for (const auto& event : trace.events) {
            const auto instant = minera::parse_timestamp_exact(event.timestamp);
            if (!instant) return std::nullopt;
            rows.push_back({row_position(event), PolarsRow{&trace.case_id, &event.activity, *instant}});
          }
        polars_pairs(frame_ordered(std::move(rows)));
        return finish();
      }
      const minera::DataFrameColumn* start = nullptr;
      const minera::DataFrameColumn* key_column = nullptr;
      bool nanoseconds = false;
      for (const auto& entry : frame.columns) {
        if (entry.key == "start_timestamp" && entry.role == minera::FirstClassAttributeRole::kNone) start = &entry;
        if (entry.role == minera::FirstClassAttributeRole::kTimestamp) nanoseconds = nanoseconds || entry.nanoseconds;
        if (keyed && entry.key == key) key_column = &entry;
      }
      // K's cell of an event: the timestamp column's own instant, else the
      // CSV text of a date column (nullopt for a gap).
      const bool key_timestamps = key_column && key_column->role == minera::FirstClassAttributeRole::kTimestamp;
      const auto key_cell = [&](const minera::Event& event) -> std::optional<minera::ParsedExactTimestamp> {
        if (!keyed || key_timestamps) return minera::parse_timestamp_exact(event.timestamp);
        for (auto it = event.attributes.rbegin(); it != event.attributes.rend(); ++it)
          if (it->key == key) {
            if (it->is_null || it->value.empty()) return std::nullopt;
            return minera::parse_timestamp_exact(it->value);
          }
        return std::nullopt;
      };
      if (keyed) {
        if (frame.order.empty()) return std::nullopt;
        const bool present = std::find(frame.order.begin(), frame.order.end(), key) != frame.order.end();
        const bool datetime =
            key_column && (key_timestamps || key_column->type == minera::DataFrameColumnType::kDate);
        bool gap = false;
        if (present && datetime)
          for (const auto& trace : log.traces)
            for (const auto& event : trace.events) gap = gap || !key_cell(event);
        check_key(frame.order, present, datetime, gap);
        nanoseconds = key_column->nanoseconds;
        if (polars) {
          if (key == "start_timestamp") throw duplicate_start(frame.order);
          std::vector<std::pair<std::int64_t, PolarsRow>> rows;
          for (const auto& trace : log.traces)
            for (const auto& event : trace.events)
              rows.push_back({row_position(event), PolarsRow{&trace.case_id, &event.activity, *key_cell(event)}});
          polars_pairs(frame_ordered(std::move(rows)));
          return finish();
        }
      }
      if (!start && !keyed) return std::nullopt;
      const std::string dtype = std::string("datetime64[") + (nanoseconds ? "ns" : "us") + ", UTC]";
      // Each case's rows in "@@index" order: (activity, K, start cell).
      struct Row {
        const std::string* activity;
        std::optional<minera::ParsedExactTimestamp> timestamp;
        const minera::EventAttribute* start;
      };
      std::vector<std::vector<Row>> cases;
      for (const auto& trace : log.traces) {
        std::vector<std::pair<std::int64_t, Row>> rows;
        for (const auto& event : trace.events) {
          const minera::EventAttribute* cell = nullptr;
          for (const auto& attribute : event.attributes)
            if (attribute.key == "start_timestamp") cell = &attribute;
          if (cell && (cell->is_null || cell->value.empty())) cell = nullptr;
          const auto index = event.input_order < frame.row_index.size()
                                 ? frame.row_index[event.input_order]
                                 : static_cast<std::int64_t>(event.input_order);
          rows.push_back({index, Row{&event.activity, key_cell(event), cell}});
        }
        std::stable_sort(rows.begin(), rows.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
        auto& out = cases.emplace_back();
        for (auto& row : rows) out.push_back(row.second);
      }
      const auto keep_pairs = [&](const std::function<std::optional<minera::ParsedExactTimestamp>(const Row&)>& later_start) {
        for (const auto& rows : cases)
          for (std::size_t j = 1; j < rows.size(); ++j) {
            const auto start_j = later_start(rows[j]);
            if (!start_j) continue;
            for (std::size_t i = 0; i < j; ++i)
              if (rows[i].timestamp && earlier_or_equal(*rows[i].timestamp, *start_j))
                ++counts[{*rows[i].activity, *rows[j].activity}];
          }
      };
      if (!start) {
        // K is its own start.
        keep_pairs([](const Row& row) { return row.timestamp; });
        return finish();
      }
      const bool object_bools = start->type == minera::DataFrameColumnType::kBool && start->missing_cell;
      const auto any_later_start = [&]() {
        for (const auto& rows : cases)
          for (std::size_t j = 1; j < rows.size(); ++j)
            if (rows[j].start) return true;
        return false;
      };
      // The flow time's subtraction then fails on an object array.
      const std::string object_subtraction = "TypeError: cannot subtract DatetimeArray from ndarray[object]";
      if (object_bools || start->type == minera::DataFrameColumnType::kObject) {
        // Python objects compare one by one: the first present later start.
        if (any_later_start())
          throw std::invalid_argument(std::string("TypeError: '<=' not supported between instances of 'Timestamp' and '") +
                                      (object_bools ? "bool" : "int") + "'");
        throw std::invalid_argument(object_subtraction);
      }
      switch (start->type) {
        case minera::DataFrameColumnType::kDate:
          keep_pairs([](const Row& row) -> std::optional<minera::ParsedExactTimestamp> {
            if (!row.start) return std::nullopt;
            return minera::parse_timestamp_exact(row.start->value);
          });
          return finish();
        case minera::DataFrameColumnType::kString: {
          // The later rows' text converts to dates as a whole, or raises.
          for (const auto& rows : cases)
            for (std::size_t j = 1; j < rows.size(); ++j)
              if (rows[j].start && !minera::detail::xes_text_date_micros(rows[j].start->value))
                throw std::invalid_argument("TypeError: Invalid comparison between dtype=" + dtype + " and StringArray");
          throw std::invalid_argument(object_subtraction);
        }
        default:
          // Numbers and Booleans (an all-empty column is float64).
          throw std::invalid_argument("TypeError: Invalid comparison between dtype=" + dtype + " and ndarray");
      }
    }
    // Round IG (observed black-box): pm4py.discover_eventually_follows_graph
    // first runs check_pandas_dataframe_columns over read_xes' frame (its
    // Polars copy on the lazy shape): the case column, then the activity and
    // timestamp columns of the session's default keys (a custom activity or
    // timestamp key checks the case column only; K checks below). The
    // EventStream shape reads no frame.
    bool sort_check_after_key = false;
    if (xes_frame_dfg_order(source)) {
      bool default_keys = true;
      for (const auto& trace : log.traces) {
        for (const auto& event : trace.events)
          if ((!event.timestamp_source_key.empty() && event.timestamp_source_key != "time:timestamp") ||
              (!event.activity_source_key.empty() && event.activity_source_key != "concept:name")) {
            default_keys = false;
            break;
          }
        if (!default_keys) break;
      }
      // Then its sort by case (and the timestamp): an object case column
      // pandas cannot order raises Categorical's TypeError (after K's
      // checks when K is given).
      const auto activity_key = default_keys ? std::optional<std::string>("concept:name") : std::nullopt;
      if (keyed) (void)check_xes_frame_columns(source, activity_key, std::nullopt);
      else check_xes_frame_dfg_source(source, activity_key, default_keys ? std::optional<std::string>("time:timestamp")
                                                                         : std::nullopt);
      sort_check_after_key = keyed;
    }
    // read_xes's frame (Polars' copy on the lazy shape).
    std::optional<minera::EventTable> storage;
    const auto& table = minera::detail::xes_frame_present_columns(source->checked_table(), storage, polars);
    const auto has = [&](const std::string& name) {
      return std::find(table.columns.begin(), table.columns.end(), name) != table.columns.end();
    };
    const std::string time_key = keyed ? key : std::string("time:timestamp");
    std::optional<minera::detail::XesTypedColumn> times;
    if (has(time_key)) {
      times = minera::detail::xes_typed_column(table, time_key, polars, true);
      if (!times) return std::nullopt;
    }
    const bool datetime = times && times->dtype == minera::detail::XesFrameDtype::kDatetime;
    bool gap = false;
    if (datetime)
      for (const auto& cell : times->cells) gap = gap || minera::detail::xes_cell_null(cell);
    if (keyed) check_key(table.columns, times.has_value(), datetime, gap);
    if (sort_check_after_key) check_xes_frame_dfg_source(source, std::nullopt, std::nullopt);
    if (!keyed && (!times || (polars && (!datetime || gap)))) return std::nullopt;
    if (!has("case:concept:name")) return std::nullopt;
    const auto cases = minera::detail::xes_typed_column(table, "case:concept:name", polars);
    if (!cases) return std::nullopt;
    // The table's rows as the log's events (activities by the log's names).
    std::vector<const std::string*> activity(table.rows.size(), nullptr);
    {
      const auto& rows = source->representative_row_ordinals();
      for (std::size_t t = 0; t < log.traces.size() && t < rows.size(); ++t)
        for (std::size_t e = 0; e < log.traces[t].events.size() && e < rows[t].size(); ++e)
          if (rows[t][e] && *rows[t][e] < activity.size()) activity[*rows[t][e]] = &log.traces[t].events[e].activity;
    }
    if (polars) {
      if (keyed && key == "start_timestamp") throw duplicate_start(table.columns);
      static const std::string no_case;
      std::vector<std::pair<std::int64_t, PolarsRow>> rows;
      for (std::size_t r = 0; r < table.rows.size(); ++r) {
        const auto& cell = times->cells[r];
        minera::ParsedExactTimestamp instant;
        instant.seconds = cell.micros >= 0 ? cell.micros / 1000000 : -((-cell.micros + 999999) / 1000000);
        instant.nanoseconds = static_cast<std::uint32_t>((cell.micros - instant.seconds * 1000000) * 1000 + cell.nanos);
        const auto& case_cell = cases->cells[r];
        rows.push_back({static_cast<std::int64_t>(r),
                        PolarsRow{minera::detail::xes_cell_null(case_cell) ? &no_case : &case_cell.text, activity[r],
                                  instant}});
      }
      polars_pairs(frame_ordered(std::move(rows)));
      return finish();
    }
    if (!keyed && !has("start_timestamp")) return std::nullopt;
    std::optional<minera::detail::XesTypedColumn> start_storage;
    if (has("start_timestamp")) {
      start_storage = minera::detail::xes_typed_column(table, "start_timestamp", false, true);
      if (!start_storage) return std::nullopt;
    }
    const auto& starts = start_storage ? start_storage : times;
    const auto dtype_name = [&](const std::string& name, const minera::detail::XesTypedColumn& column) {
      for (std::size_t i = 0; i < table.columns.size() && i < table.dtypes.size(); ++i)
        if (table.columns[i] == name && !table.dtypes[i].empty()) return table.dtypes[i];
      using D = minera::detail::XesFrameDtype;
      switch (column.dtype) {
        case D::kDatetime: return std::string("datetime64[us, UTC]");
        case D::kString: return std::string("str");
        case D::kInt: return std::string("int64");
        case D::kFloat:
        case D::kNaNFloat: return std::string("float64");
        case D::kBool: return std::string("bool");
        default: return std::string("object");
      }
    };
    std::vector<std::pair<std::size_t, std::size_t>> kept;
    const auto verdict = minera::detail::xes_pandas_tp(*cases, *times, *starts, dtype_name(time_key, *times),
                                                       dtype_name(start_storage ? "start_timestamp" : time_key, *starts),
                                                       nullptr, &kept);
    // One kept pair is measured as a scalar (the profile's kSingle).
    if (verdict.kind == minera::detail::XesPandasTpVerdict::Kind::kSingle) kept = {{verdict.earlier, verdict.later}};
    for (const auto& [i, j] : kept)
      if (activity[i] && activity[j]) ++counts[{*activity[i], *activity[j]}];
    return finish();
  } catch (const std::invalid_argument& error) {
    result.edges.clear();
    result.error = error.what();
    return result;
  }
}

minera::DfgStatisticalOptions dfg_statistics_for_source(
    minera::DfgStatisticalOptions options,
    const minera::ActiveEventSource* source) {
  options.dataframe_arithmetic = dataframe_performance_source(source);
  if (polars_frame_source(source)) {
    options.polars_frame = true;
    options.polars_frame_columns = polars_frame_dfg_columns(*source);
  }
  // Round IF: a keyed activity checks its own column after the case's.
  const bool default_keys = (options.activity_attribute.empty() || options.activity_attribute == "concept:name") &&
                            (options.timestamp_attribute.empty() || options.timestamp_attribute == "time:timestamp");
  options.frame_check_error = xes_frame_dfg_case_error(source, default_keys);
  options.xes_frame_order = xes_frame_dfg_order(source);
  return options;
}

minera::DfgVariantsAnalysis analyze_dfg_variants(
    const minera::EventLog& log,
    const std::vector<std::string>& statistical_variants,
    const std::vector<std::string>& causal_variants,
    const minera::DfgStatisticalOptions& shared_options) {
  minera::DfgVariantsAnalysis result;
  result.statistical.reserve(statistical_variants.size());
  for (const auto& name : statistical_variants) {
    auto options = shared_options;
    options.variant = dfg_statistical_variant(name);
    result.statistical.push_back(
        {name, minera::discover_dfg_statistics(log, options)});
  }
  if (!causal_variants.empty()) {
    // The causal relations read the native DFG, keyed as the statistical
    // variants are (round BT: a typed column of an upload's frame).
    auto frequency_options = shared_options;
    frequency_options.variant = minera::DfgStatisticalVariant::kNative;
    const auto frequency = minera::discover_dfg_statistics(log, frequency_options).frequency_dfg;
    result.causal.reserve(causal_variants.size());
    for (const auto& name : causal_variants) {
      const auto variant = name == "heuristic"
                               ? minera::DfgCausalVariant::kHeuristic
                               : minera::DfgCausalVariant::kAlpha;
      result.causal.push_back(
          {name, minera::discover_dfg_causality(frequency, variant)});
    }
  }
  return result;
}

minera::CorrelationVariant correlation_variant(std::string_view name) {
  if (name == "classic") return minera::CorrelationVariant::kClassic;
  if (name == "classic_split") return minera::CorrelationVariant::kClassicSplit;
  return minera::CorrelationVariant::kTraceBased;
}

minera::CorrelationVariantsAnalysis analyze_correlation_variants(
    const minera::EventDataView& data, const std::vector<std::string>& variants,
    const minera::CorrelationMinerOptions& shared_options) {
  minera::CorrelationVariantsAnalysis result;
  result.variants.reserve(variants.size());
  for (const auto& name : variants) {
    auto options = shared_options;
    options.variant = correlation_variant(name);
    result.variants.push_back(
        {name, minera::discover_correlation_miner(data, options)});
  }
  return result;
}

// A client that gave up (closed the tab, aborted the fetch) gets nothing from
// a result. Long searches poll this callback and stop instead of finishing
// for no one; it is empty when the transport cannot tell.
std::function<bool()> connection_cancel_hook(const httplib::Request& request) {
  if (!request.is_connection_closed) return {};
  return [&request] { return request.is_connection_closed(); };
}

// Server bounds of stochastic Petri playout (handle_playout and the playout
// workbench). Silent firings do not count towards max_steps, so the visible
// budget (traces * max_steps <= 1,000,000) does not bound the work: every
// firing of a run counts, and a disconnect cancels. A visited-elements run
// is held to 512 MiB of peak memory per request: its buffers are bounded by
// that while it runs (max_visited_bytes), and before its JSON is built the
// exact document size, times the copies that live beside the result, must
// fit in what the result leaves (check_server_stochastic_visited_peak).
constexpr std::size_t kServerStochasticFirings = 10'000'000;
constexpr std::size_t kServerStochasticVisitedBytes = std::size_t{512} << 20;

void bound_server_stochastic_playout(minera::StochasticPlayoutOptions& options,
                                     const minera::PetriNet&, bool visited,
                                     const httplib::Request& request) {
  options.max_total_firings = kServerStochasticFirings;
  if (visited) options.max_visited_bytes = kServerStochasticVisitedBytes;
  options.cancelled = connection_cancel_hook(request);
}

// `copies` is how many documents of `json_bytes` live at the peak: the
// playout route's body (1), its UTF-8 repair copy and the gzip output (3 in
// all); the workbench also wraps and concatenates it (5).
void check_server_stochastic_visited_peak(const minera::PlayoutVisitedResult& visited,
                                          std::size_t json_bytes, std::size_t copies) {
  const auto held = minera::playout_visited_bytes(visited);
  if (held > kServerStochasticVisitedBytes ||
      json_bytes > (kServerStochasticVisitedBytes - held) / copies)
    throw std::length_error(
        "stochastic playout: the visited elements and their " + std::to_string(json_bytes) +
        "-byte JSON would exceed the server's 512 MiB response budget; lower "
        "stochastic_traces or stochastic_max_steps");
}

#include "active_source_route.hpp"
#include "mine_limits.hpp"
#include "mine_progress.hpp"
#include "active_source_options.hpp"
// The order in which pm4py's DataFrame log skeleton and Declare meet and
// list the cases of an XES input (read_xes keeps the file order; these group
// the frame by case id), for the data they run on: the log's traces, or a
// flat shape's groups by case_id_key. Null for other inputs, whose data
// already follows the reference (a formatted CSV frame is sorted by case id;
// a native log keeps its order), and for an event stream, which pm4py groups
// in first-appearance order.
std::optional<std::vector<std::size_t>> constraint_case_order(
    const minera::ActiveEventSource& source, const minera::EventDataView& data,
    std::string_view activity_key, std::string_view case_id_key) {
  if (source.file().format != "xes" || data.kind() == minera::EventDataKind::kEventStream)
    return std::nullopt;
  std::vector<std::size_t> order;
  try {
    minera::LogSkeletonOptions keys;
    keys.activity_key = std::string(activity_key);
    keys.case_id_key = std::string(case_id_key);
    order = minera::log_skeleton_case_order(data, keys);
  } catch (const std::exception&) {
    return std::nullopt;  // the constraint call itself reports the selector error
  }
  bool identity = true;
  for (std::size_t i = 0; i < order.size() && identity; ++i) identity = order[i] == i;
  if (identity) return std::nullopt;
  return order;
}

// Declare's list: its Polars projection already meets the cases sorted by
// case id (group_by maintain_order after the sort), so a lazy frame keeps the
// order the native call returns (round FU).
std::optional<std::vector<std::size_t>> declare_case_order(
    const minera::ActiveEventSource& source, const minera::EventDataView& data,
    std::string_view activity_key, std::string_view case_id_key) {
  if (data.kind() == minera::EventDataKind::kLazyEventTable) return std::nullopt;
  return constraint_case_order(source, data, activity_key, case_id_key);
}

// Declare on an XES upload's log shape (round HS, observed black-box): pm4py's
// DataFrame Declare meets the frame's cases as np.unique lists the case
// column (frame_case_np_unique_groups), so typed case ids that numpy cannot
// order raise its TypeError and the list follows numpy's order. The log
// keeps one result per merged trace (round AE2): the order of the traces
// when each np.unique case is one trace, else null (the constraint order,
// declared: NaN case ids, which numpy keeps apart, or ids equal as numbers).
std::optional<std::vector<std::size_t>> declare_np_unique_order(
    const minera::ActiveEventSource& source, const minera::EventLog& log) {
  if (source.file().format != "xes") return std::nullopt;
  // The log's traces are the frame's cases by read_xes' case column.
  const std::string case_id_key = "case:concept:name";
  const auto view = source.view(minera::EventDataKind::kEventTable);
  const auto& table = *view.table();
  const auto groups = frame_case_np_unique_groups(table, case_id_key);
  if (!groups) return std::nullopt;
  const auto at = static_cast<std::size_t>(std::find(table.columns.begin(), table.columns.end(), case_id_key) -
                                           table.columns.begin());
  // The merged log lists the frame's case ids in order of first appearance;
  // the rows of a trace without an id (adjacent) stay a trace of their own.
  std::map<std::string, std::size_t> trace_of;
  std::vector<std::string> row_key(table.rows.size());
  for (std::size_t r = 0; r < table.rows.size(); ++r) {
    const auto& row = table.rows[r];
    const bool missing = at >= row.size() || !row[at] || row[at]->is_null;
    if (missing)
      row_key[r] = r > 0 && row_key[r - 1].rfind("\x01", 0) == 0 ? row_key[r - 1] : "\x01" + std::to_string(r);
    else
      row_key[r] = "\x02" + row[at]->value;
    trace_of.try_emplace(row_key[r], trace_of.size());
  }
  if (trace_of.size() != log.traces.size()) return std::nullopt;
  std::vector<std::size_t> order;
  std::vector<bool> seen(log.traces.size(), false);
  for (const auto& rows : *groups) {
    if (rows.empty()) return std::nullopt;
    const auto found = trace_of.find(row_key[rows.front()]);
    if (found == trace_of.end() || seen[found->second]) return std::nullopt;
    seen[found->second] = true;
    order.push_back(found->second);
  }
  if (order.size() != log.traces.size()) return std::nullopt;
  return order;
}

std::optional<std::vector<std::size_t>> constraint_case_order(
    const minera::ActiveEventSource& source, const minera::EventLog& log) {
  return constraint_case_order(source, minera::EventDataView(log), "concept:name",
                               "case:concept:name");
}

// The order of the per-case token-replay and alignment lists of a session's
// log (pm4py's frame diagnostics list an XES frame's cases in case-id order);
// null for other sources and for a source mined as an event stream.
std::optional<std::vector<std::size_t>> session_case_order(
    const minera::ActiveEventSource* source, const minera::EventLog& log) {
  if (source == nullptr || source->selected_kind() == minera::EventDataKind::kEventStream)
    return std::nullopt;
  return constraint_case_order(*source, log);
}

// The results in that order (unchanged when the order is null or does not
// list every result).
template <class Result>
std::vector<Result> in_constraint_order(const std::vector<Result>& results,
                                        const std::optional<std::vector<std::size_t>>& order) {
  if (!order || order->size() != results.size()) return results;
  std::vector<Result> ordered;
  ordered.reserve(results.size());
  for (const auto index : *order) ordered.push_back(results.at(index));
  return ordered;
}

// Declare on a CSV upload's pandas frame (round HB, observed black-box):
// pm4py's rules frame keyed by a column of other values than text, or with
// gaps, holds format_dataframe's typed cells (read_csv's NaN cells), as
// discover_declare_typed_frame reads them; nullopt where the column is text
// without gaps (the frame's texts answer).
bool csv_typed_declare_input(const MinedSession& session, const minera::DeclareDiscoveryOptions& options) {
  return session.active_source && session.active_source->file().format == "csv" &&
         session.active_source->selected_kind() == minera::EventDataKind::kEventTable &&
         !options.considered_activities;
}
std::optional<minera::TypedDeclareResult> csv_typed_declare(const MinedSession& session,
                                                            const minera::DeclareDiscoveryOptions& options) {
  const auto table = formatted_csv_frame_table(*session.active_source);
  if (!table) return std::nullopt;
  return minera::discover_declare_typed_frame(*table, options);
}

// Declare on a CSV upload's Polars frame (round HB, observed black-box):
// pm4py's projection checks the Polars copy's columns first, where a column
// of numbers, booleans or dates is no String ("the activity column should be
// of type string.") and read_csv's gaps are nulls ("... should not contain
// any empty value."); an object column (True/False beside a gap) is String,
// str() of each object. The frame's view with the key's column so typed;
// nullopt where the column is text without gaps or a date column (the view
// already answers) or names no column of the frame.
std::optional<minera::LazyEventTable> csv_polars_declare_view(const MinedSession& session,
                                                             const minera::DeclareDiscoveryOptions& options) {
  if (!session.active_source || session.active_source->file().format != "csv" ||
      session.active_source->selected_kind() != minera::EventDataKind::kLazyEventTable ||
      options.considered_activities)
    return std::nullopt;
  const auto& source = *session.active_source;
  const auto& log = source.checked_log();
  if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return std::nullopt;
  const auto key = options.activity_key.empty() ? std::string("concept:name") : options.activity_key;
  const auto column = csv_frame_column(*log.dataframe_columns, key);
  // Round HX: a key naming no column of the Polars copy, whose columns
  // include the index columns pm4py adds.
  if (!column && !csv_frame_replaced_column(source, key)) {
    std::optional<minera::EventTable> frame;
    try {
      frame = csv_frame_table(source, false);
    } catch (const std::exception&) {
    }
    if (frame && std::find(frame->columns.begin(), frame->columns.end(), key) == frame->columns.end()) {
      auto columns = frame->columns;
      for (const char* index : {"@@index", "@@case_index"})
        if (std::find(columns.begin(), columns.end(), index) == columns.end()) columns.push_back(index);
      throw std::invalid_argument("the specified activity column is not contained in the dataframe. Available columns: " +
                                  minera::dataframe_available_columns(std::move(columns)));
    }
  }
  if (!column || column->role != minera::FirstClassAttributeRole::kNone ||
      column->type == minera::DataFrameColumnType::kDate || csv_frame_replaced_column(source, key))
    return std::nullopt;
  std::optional<minera::EventTable> table;
  try {
    table = csv_frame_table(source, false);
  } catch (const std::exception&) {
    return std::nullopt;
  }
  if (!table || table->dtypes.size() != table->columns.size()) return std::nullopt;
  const auto found = std::find(table->columns.begin(), table->columns.end(), key);
  if (found == table->columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(found - table->columns.begin());
  // read_csv keeps a True/False column with a gap as objects.
  const bool objects = column->type == minera::DataFrameColumnType::kObject ||
                       (column->type == minera::DataFrameColumnType::kBool && column->missing_cell);
  const char* dtype = nullptr;
  switch (column->type) {
    case minera::DataFrameColumnType::kInt64: dtype = "int64"; break;
    case minera::DataFrameColumnType::kFloat64: dtype = "float64"; break;
    case minera::DataFrameColumnType::kBool: dtype = objects ? nullptr : "bool"; break;
    default: break;
  }
  bool changed = dtype != nullptr;
  for (auto& row : table->rows) {
    if (at >= row.size()) continue;
    auto& cell = row[at];
    if (!cell) cell = minera::EventAttribute{key, "", minera::AttributeKind::kString};
    if (cell->is_null || cell->value.empty() || minera::is_pandas_csv_na_text(cell->value)) {
      changed = true;
      cell->value.clear();
      cell->is_null = true;
      continue;
    }
    if (objects) {
      const auto text = minera::python::str(minera::python::from_attribute(minera::csv_dataframe_cell(*column, cell->value)));
      if (text != cell->value) {
        cell->value = text;
        cell->kind = minera::AttributeKind::kString;
        changed = true;
      }
    }
  }
  if (!changed) return std::nullopt;
  if (dtype) table->dtypes[at] = dtype;
  return minera::LazyEventTable::from_table(*table);
}

#include "active_source_mining.hpp"
#include "traces_route.hpp"

void handle_mine(const httplib::Request& request, httplib::Response& response) {
  // A multipart mine reads its controls from form fields only, so a query
  // string next to the upload would be silently ignored; reject it. (The
  // exact-control route moves its query controls into fields itself.)
  const bool audit_fields = request.is_multipart_form_data() &&
                            !minera::exact_filter_discovery_recording();
  if (audit_fields && !request.params.empty()) {
    response.status = 400;
    response.set_content(
        error_json("query-string parameter " + request.params.begin()->first +
                   " is not accepted with a multipart /api/mine upload; send it as a form field"),
        "application/json");
    return;
  }
  FormFieldAuditScope field_audit;
  // The running mine's ticket, so a stage stopped by its cancel answers as a
  // cancel between stages does.
  std::shared_ptr<ActiveMiningTicket> running_ticket;
  // However the request ends, a later cancel-mine for it can undo only a
  // published session (handle_cancel_mine).
  struct TicketEnd {
    const std::shared_ptr<ActiveMiningTicket>& ticket;
    ~TicketEnd() {
      if (!ticket) return;
      std::lock_guard<std::mutex> lock(g_session_mutex);
      ticket->ended = true;
    }
  } ticket_end{running_ticket};
  try {
    // include_traces=false leaves the "traces" array out of the analysis (a
    // "trace_summary" takes its place) and GET /api/traces serves it on
    // demand; absent or true keeps the complete response.
    const bool include_traces = !active_source_supplied(request, "include_traces") || [&] {
      const auto value = active_source_field(request, "include_traces");
      if (value != "true" && value != "false")
        throw std::invalid_argument("include_traces expects true or false");
      return value == "true";
    }();
    const minera::OmitAnalysisTraces omit_traces(!include_traces);
    const auto ticket = begin_active_mining(request);
    running_ticket = ticket;
    // GET /api/mine-progress reports these stages (kMineStages in all; the
    // native-source dispatch reports its own families instead).
    constexpr std::size_t kMineStages = 26;
    MineProgress progress(ticket->id, kMineStages, "Reading the event log");
    // The upload is read in place: a copy would hold the file twice.
    const std::string* csv = &request.body;
    std::string dataset = "event log";
    minera::MineParams params;

    if (request.is_multipart_form_data()) {
      if (!request.has_file("log")) {
        response.status = 400;
        response.set_content(error_json("missing form field: log"),
                             "application/json");
        return;
      }
      audit_form_field("log");
      // get_file_value returns a copy; the entry itself outlives this block.
      const auto& file = request.files.find("log")->second;
      csv = &file.content;
      if (!file.filename.empty()) dataset = file.filename;

      params = minera::parse_mine_params(
          [&](std::string_view name) {
            return form_field(request, std::string(name));
          },
          [&](std::string_view name) {
            audit_form_field(name);
            return request.has_file(std::string(name));
          });
    } else {
      params = minera::parse_mine_params(
          [&](std::string_view name) {
            const auto key = std::string(name);
            return request.has_param(key) ? request.get_param_value(key)
                                          : std::string{};
          },
          [&](std::string_view name) {
            return request.has_param(std::string(name));
          });
    }

    const auto exact_heuristic_options=params.heuristic;
    std::string paired_csv_import_error;
    // An unknown field is refused before the log is read: the controls the
    // source preparation and the steps below consult are consulted here
    // without effect first. (The audit after them stays.)
    if (audit_fields) {
      for (const char* name : {"mining_input_format", "mining_input_shape", "mining_selectors_json"}) audit_form_field(name);
      auto probe = params;
      overlay_active_source_selectors(probe, minera::ActiveSourceSelectors{},
          [&](std::string_view key) {return active_source_supplied(request, key);});
      (void)minera::exact_heuristic_options_requested([&](std::string_view key) {return active_source_supplied(request, key);});
      if (const auto unknown = field_audit.unconsulted(request))
        throw std::invalid_argument("unknown or inapplicable /api/mine form field: " + *unknown);
    }
    check_mine_size_limit(request, *csv, dataset, params);
    // A cancel-mine (or a newer source request, or a disconnect) stops the
    // read of the upload part-way (source_read_cancel.hpp).
    const auto read_cancelled = mining_cancel_hook(ticket, connection_cancel_hook(request));
    const SourceReadCancelScope read_cancel(read_cancelled);
    auto active_source = std::make_shared<const minera::ActiveEventSource>(
        prepare_active_event_source(request, *csv, dataset, params, &paired_csv_import_error, true));
    // A canceled or superseded request stops between stages with the same
    // answer publish_active_mining gives; the stages themselves are unchanged.
    // A client that disconnected stops there too, and inside the decorations.
    // The long stages poll `cancelled`: a disconnect, or a cancel-mine (or a
    // newer source request) for this mine, stops them part-way.
    const auto disconnected = connection_cancel_hook(request);
    const auto cancelled = mining_cancel_hook(ticket, disconnected);
    // Between stages; `next` is the stage that follows.
    const auto checkpoint = [&](std::string_view next) {
      abort_if_mining_canceled(ticket);
      minera::throw_if_cancelled(disconnected, "mining request was cancelled: the client disconnected");
      mine_progress_stage(next);
    };
    checkpoint("Directly-follows graph");
    if(minera::exact_heuristic_options_requested([&](std::string_view key){return active_source_supplied(request,key);}))params.heuristic=exact_heuristic_options;
    minera::record_exact_effective_options(params);
    const auto literal_source_selectors = active_source_supplied(request, "mining_selectors_json")
        ? minera::parse_workflow_selector_strings_json(active_source_field(request, "mining_selectors_json"))
        : std::map<std::string, std::string>{};
    // Every control has been read by now; a field nothing consulted is
    // unknown (or inapplicable) and would otherwise be dropped silently.
    if (audit_fields) {
      if (const auto unknown = field_audit.unconsulted(request))
        throw std::invalid_argument("unknown or inapplicable /api/mine form field: " + *unknown);
    }
    if (active_source->file().format == "table" ||
        active_source->selected_kind() != minera::EventDataKind::kEventLog || !literal_source_selectors.empty() || minera::exact_filter_discovery_recording()) {
      ticket->native_source_dispatch = true;
      mine_progress_total(0);
      handle_active_source_mining(request, response, dataset, params, active_source, ticket, paired_csv_import_error);
      return;
    }
    const bool xes_input = active_source->file().format == "xes";
    // The checked log lives in active_source, which the session keeps; it is
    // read in place rather than copied.
    const auto& log = active_source->checked_log();
    std::optional<minera::CsvEventData> csv_data;
    if (!xes_input && !params.correlation_variants.empty())
      csv_data = minera::CsvEventData{active_source->original_log(), active_source->original_table()};
    auto graph = minera::discover_directly_follows_graph(log);
    register_activity_selector_values(graph, log,
                                      params.token_replay.activity_attribute);
    register_activity_selector_values(graph, log,
                                      params.heuristic.activity_attribute);
    register_activity_selector_values(
        graph, log, params.temporal_profile.activity_attribute);
    register_activity_selector_values(
        graph, log,
        params.transition_system.activity_attribute.empty()
            ? params.transition_system.activity_key
            : params.transition_system.activity_attribute);
    register_activity_selector_values(
        graph, log, params.dfg_statistics.activity_attribute);
    std::optional<minera::DfgVariantsAnalysis> dfg_variants_analysis;
    if (!params.dfg_statistical_variants.empty() ||
        !params.dfg_causal_variants.empty()) {
      dfg_variants_analysis = analyze_dfg_variants(
          log, params.dfg_statistical_variants, params.dfg_causal_variants,
          dfg_statistics_for_source(params.dfg_statistics,
                                    active_source.get()));
      for (const auto& activity : minera::dfg_variant_activities(*dfg_variants_analysis))
        graph.ensure_activity(activity);
    }
    std::optional<minera::CorrelationVariantsAnalysis>
        correlation_variants_analysis;
    if (!params.correlation_variants.empty()) {
      params.correlation.reference_timestamp_key =
          correlation_reference_timestamp_key(request, params.correlation, !xes_input);
      params.correlation.key_objects =
          correlation_key_objects(log, xes_input, params.correlation.activity_attribute);
      if (xes_input) {
        correlation_variants_analysis = analyze_correlation_variants(
            minera::EventDataView(log), params.correlation_variants,
            params.correlation);
      } else {
        const auto correlation_table =
            minera::project_csv_event_table(csv_data->table, log);
        correlation_variants_analysis = analyze_correlation_variants(
            minera::EventDataView(correlation_table),
            params.correlation_variants, params.correlation);
      }
      minera::register_correlation_activities(
          graph, *correlation_variants_analysis);
    }
    checkpoint("Temporal profile and transition system");
    // Quadratic in the trace length: one long case can keep it busy for
    // minutes, so a disconnect (or a cancel) stops it.
    // A CSV log keyed by another column of its frame reads its cells (round
    // GR; csv_keyed_family_log), as do the transition system, the log
    // skeleton and Declare below.
    std::optional<minera::EventLog> temporal_keyed;
    std::vector<std::vector<std::string>> temporal_printed;
    if (auto keyed = csv_keyed_family(log, params.temporal_profile.activity_attribute)) {
      temporal_printed = std::move(keyed->printed);
      temporal_keyed = std::move(keyed->log);
    }
    if (xes_input)
      if (auto legacy = legacy_keyed_family(log, params.temporal_profile.activity_attribute, true)) {
        check_legacy_temporal_keys(*legacy, params.temporal_profile.activity_attribute);
        temporal_printed = std::move(legacy->printed);
        temporal_keyed = std::move(legacy->log);
      }
    auto temporal_options = params.temporal_profile;
    if (temporal_keyed) temporal_options.activity_attribute = "concept:name";
    {
      const auto& tp = params.temporal_profile;
      check_csv_log_temporal_reads(log,
                                   tp.source_timestamp_attribute.empty() ? tp.source_completion_timestamp_attribute
                                                                         : tp.source_timestamp_attribute,
                                   tp.target_timestamp_attribute.empty() ? tp.target_start_timestamp_attribute
                                                                         : tp.target_timestamp_attribute);
    }
    auto temporal_profile =
        minera::discover_temporal_profile_as_uploaded(temporal_keyed ? *temporal_keyed : log, temporal_options, cancelled);
    // Pairs of equal objects printed apart take the first pair's (round HN).
    if (temporal_keyed)
      minera::name_temporal_pairs_as_met(temporal_profile, *temporal_keyed, temporal_printed, temporal_options);
    // An upload's log shape keyed by another attribute (round HH).
    auto keyed_distances = keyed_minimum_self_distances(log, xes_input, params.minimum_self_distance);
    const auto minimum_self_distances = keyed_distances ? std::move(*keyed_distances) :
        discover_selected_minimum_self_distances(
            log, params.minimum_self_distance);
    // Selected activity columns can produce labels that are absent from the
    // native activity graph; register them before the JSON adapter resolves
    // minimum-self-distance ids.
    for (const auto& result : minimum_self_distances) {
      if (!result.activity_is_null) graph.ensure_activity(result.activity);
      for (const auto& witness : result.witnesses) {
        graph.ensure_activity(witness);
      }
    }
    // So can the temporal profile's activity column (an empty resource, say).
    for (const auto& entry : temporal_profile.entries) {
      graph.ensure_activity(entry.source);
      graph.ensure_activity(entry.target);
    }
    // pm4py's transition system compares labels with ==: a NaN or NaT one
    // equals none (each step its own transition), while a state's list
    // matches it by the object (round GR, as round GQ on XES frames).
    const auto& transition_key = params.transition_system.activity_attribute.empty()
                                     ? params.transition_system.activity_key
                                     : params.transition_system.activity_attribute;
    const auto transition_keyed = transition_keyed_log(log, transition_key, xes_input);
    auto transition_options = params.transition_system;
    if (transition_keyed) transition_options.activity_attribute = transition_options.activity_key = "concept:name";
    // Each event's own object names its windows and steps (round HO).
    const auto transition_objects =
        transition_keyed ? transition_event_objects(log, *transition_keyed, xes_input, transition_key) : std::nullopt;
    const auto transition_system =
        transition_objects
            ? minera::discover_transition_system(*transition_keyed, transition_options, *transition_objects)
            : minera::discover_transition_system(transition_keyed ? *transition_keyed : log, transition_options);
    for (const auto& transition : transition_system.transitions()) {
      if (const auto shown = minera::transition_activity_shown(transition.label)) graph.ensure_activity(*shown);
    }
    // A window names a state by its own objects, some of which name no step.
    for (const auto& state : transition_system.states())
      for (const auto& activity : state.payload)
        if (const auto shown = minera::transition_activity_shown(activity)) graph.ensure_activity(*shown);
    checkpoint("Inductive miner");
    // A preparation that changed nothing is dropped and the checked log
    // shared, so the session keeps one copy instead of three.
    auto inductive_prepared =
        minera::prepare_inductive_event_log(log, params.inductive);
    const bool inductive_is_log = prepared_log_is_identity(inductive_prepared, log);
    if (inductive_is_log) inductive_prepared = minera::EventLog{};
    const minera::EventLog& inductive_log = inductive_is_log ? log : inductive_prepared;
    // Its activity-concurrency fall-through tries every activity of a sublog
    // in turn (minutes on logs with hundreds of activities), so a disconnect
    // stops it.
    auto inductive_discovery = params.inductive;
    inductive_discovery.cancelled = cancelled;
    const auto tree = minera::discover_process_tree(log, inductive_discovery);
    checkpoint("Alpha miner");
    for (const auto& activity : tree.activities()) {
      graph.ensure_activity(activity);
    }
    const auto inductive_graph =
        minera::discover_directly_follows_graph(inductive_log);
    const auto net = minera::discover_petri_net(log, params.alpha);
    checkpoint("Heuristics miner");
    auto alpha_prepared =
        minera::normalize_alpha_event_log(log, params.alpha);
    const bool alpha_is_log = prepared_log_is_identity(alpha_prepared, log);
    if (alpha_is_log) alpha_prepared = minera::EventLog{};
    const minera::EventLog& alpha_log = alpha_is_log ? log : alpha_prepared;
    register_activity_selector_values(graph, log,
                                      params.alpha.activity_attribute);
    for (const auto& activity : net.activities())
      graph.ensure_activity(activity);
    // Round HD (observed black-box): Heuristics++ keyed by a typed or gapped
    // column of a CSV upload's log shape mines the net its frame variant
    // mines on format_dataframe's frame (240 of 240 hcS uploads alike), so
    // the net comes from the typed frame as on the frame shapes (round HC).
    std::optional<minera::HeuristicsNet> heuristics_typed;
    if (!xes_input && params.heuristic.variant == minera::HeuristicMinerVariant::kPlusPlus)
      if (const auto keyed = csv_keyed_family(log, params.heuristic.activity_attribute);
          keyed && (keyed->non_text || keyed->any_missing)) {
        // It raises the frame's Heuristics++ errors too (round GI).
        minera::tools::check_plus_plus_csv_frame(*active_source, params.heuristic, true);
        if (const auto frame = typed_csv_frame_table(*active_source, false)) {
          const auto frame_key = [&](std::string_view control, const std::string& mapped, const char* copy) {
            if (!active_source_supplied(request, control)) return std::string(copy);
            return active_source_field(request, control) == copy ? std::string(copy) : mapped;
          };
          auto plus_options = params.heuristic;
          plus_options.case_id_attribute =
              frame_key("heuristic_case_id_attribute", plus_options.case_id_attribute, "case:concept:name");
          plus_options.timestamp_attribute =
              frame_key("heuristic_timestamp_attribute", plus_options.timestamp_attribute, "time:timestamp");
          heuristics_typed = minera::discover_heuristics_net_xes_frame(minera::EventDataView(*frame), plus_options);
        }
      }
    const auto heuristics = heuristics_typed ? *heuristics_typed : minera::discover_heuristics_net(log, params.heuristic);
    checkpoint("POWL miner");
    // Its fall-throughs try every activity of a sublog in turn (minutes on
    // logs with hundreds of activities), so a disconnect stops it.
    const auto powl = minera::discover_powl(log, params.powl, cancelled);
    checkpoint("Model footprints");
    register_powl_labels(graph, powl);
    const auto powl_log = project_powl_activity(
        log, params.powl.activity_key, params.powl.timestamp_key,
        params.powl.case_id_key);
    const auto powl_graph =
        minera::discover_directly_follows_graph(powl_log);
    const auto inductive_net = minera::to_petri_net(tree);
    const auto heuristic_net = minera::to_petri_net(heuristics);
    const auto powl_net = minera::to_petri_net(powl);
    // The heuristics and POWL nets under pm4py's names, which its replay
    // breaks ties by (round GF; ReferenceReplayNet).
    auto heuristic_replay = heuristics_reference_replay_net(heuristics, heuristic_net);
    auto powl_replay = powl_reference_replay_net(powl, powl_net);
    register_activity_selector_values(
        graph, log, params.footprints.activity_attribute);
    // The flat variants read the upload's frame, as pm4py's DataFrame paths
    // do: a CSV's formatted frame (its rows' own case: cells, which the log
    // keeps once per case), an XES's read_xes frame (round FS).
    std::optional<minera::EventTable> footprint_frame;
    if (params.footprints.discovery_variants.contains("entire_dataframe") ||
        params.footprints.discovery_variants.contains("polars_lazyframes")) {
      if (xes_input) {
        if (const auto* table = active_source->checked_table_if_available()) footprint_frame = *table;
      } else {
        footprint_frame = formatted_csv_frame_table(*active_source);
      }
    }
    const auto footprints =
        analyze_footprints(log, graph, alpha_log, tree, powl,
                           inductive_net, net,
                           heuristic_net, powl_net, params.footprints, nullptr,
                           footprint_frame ? &*footprint_frame : nullptr);
    checkpoint("Performance and resources");
    // pm4py's frame DFG reads an upload's start_timestamp column (round GU):
    // the process map's edges and their timings take its order.
    const auto frame_dfg_order = session_frame_dfg_order(active_source.get(), log);
    const auto performance = minera::compute_performance_metrics(
        log, frame_dfg_order ? minera::frame_dfg_graph(graph, log, *frame_dfg_order) : graph,
        dataframe_performance_source(active_source.get()), frame_dfg_order ? &*frame_dfg_order : nullptr);
    const auto variant_durations =
        minera::compute_variant_durations(log, graph);
    const auto resources = minera::discover_resource_network(log);
    // pm4py's eventually-follows graph on an upload's pandas frame reads its
    // start_timestamp column (round GW); its errors leave the graph empty.
    auto frame_eventually = frame_eventually_follows(active_source.get(), log, graph, params.eventually_follows);
    const auto eventually = frame_eventually
                                ? std::move(frame_eventually->edges)
                                : minera::discover_eventually_follows(log, graph, params.eventually_follows);
    const std::string eventually_error = frame_eventually ? frame_eventually->error : std::string{};
    std::optional<minera::PerformanceSpectrum> spectrum;
    if (!params.spectrum_activities.empty()) {
      spectrum = discover_selected_performance_spectrum(
          log, params.spectrum_activities, params.spectrum);
    }
    std::optional<minera::BatchDiscovery> batch_discovery;
    if (params.batches) {
      batch_discovery = discover_selected_batches(log, params.batch_options);
    }
    checkpoint("Log skeleton");
    // pm4py's DataFrame log skeleton and Declare meet an XES frame's cases in
    // case-id order and list their conformance in it (a CSV log is already
    // in that order); the native results stay indexed by trace.
    const auto constraint_order = constraint_case_order(*active_source, log);
    // On an XES upload's log shape pm4py reads every event's key first: an
    // event without it raises KeyError, then a dict value TypeError
    // unhashable (round HF, observed black-box).
    if (xes_input)
      if (const auto legacy = legacy_keyed_family(log, params.log_skeleton.activity_key, true)) {
        if (legacy->any_absent)
          throw std::invalid_argument("KeyError: " +
                                      minera::detail::frame_python_str_repr(params.log_skeleton.activity_key));
        if (legacy->any_dict) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
      }
    const auto skeleton_keyed = xes_input ? legacy_keyed_family(log, params.log_skeleton.activity_key)
                                          : csv_keyed_family(log, params.log_skeleton.activity_key);
    auto skeleton_options = params.log_skeleton;
    if (skeleton_keyed) skeleton_options.activity_key = "concept:name";
    const auto& skeleton_log = skeleton_keyed ? skeleton_keyed->log : log;
    auto log_skeleton = constraint_order
        ? minera::discover_log_skeleton(skeleton_log, skeleton_options, *constraint_order)
        : minera::discover_log_skeleton(skeleton_log, skeleton_options);
    // pm4py pairs two activities a != b: a NaN or NaT is unequal to itself,
    // so each is its own equivalence (round GR, observed black-box).
    if (skeleton_keyed) {
      std::set<std::string> missing;
      for (std::size_t t = 0; t < skeleton_keyed->log.traces.size(); ++t)
        for (std::size_t e = 0; e < skeleton_keyed->log.traces[t].events.size(); ++e)
          if (skeleton_keyed->missing[t][e]) missing.insert(skeleton_keyed->log.traces[t].events[e].activity);
      for (const auto& label : missing) log_skeleton.equivalence.push_back({label, label});
      add_missing_self_never_together(log_skeleton, *skeleton_keyed, skeleton_options.noise_threshold);
    }
    // A trace's deviations sort as Python's list: activities Python cannot
    // order raise TypeError (round HH).
    std::map<std::string, std::string> skeleton_types;
    std::vector<std::string> skeleton_order;
    if (skeleton_keyed)
      for (std::size_t t = 0; t < skeleton_keyed->log.traces.size() && t < skeleton_keyed->types.size(); ++t)
        for (std::size_t e = 0; e < skeleton_keyed->log.traces[t].events.size() && e < skeleton_keyed->types[t].size(); ++e)
          if (skeleton_types.try_emplace(skeleton_keyed->log.traces[t].events[e].activity, skeleton_keyed->types[t][e]).second)
            skeleton_order.push_back(skeleton_keyed->log.traces[t].events[e].activity);
    auto log_skeleton_conformance = skeleton_keyed
        ? minera::detail::check_log_skeleton_conformance_typed(skeleton_log, log_skeleton, skeleton_options,
                                                                skeleton_types, skeleton_types, skeleton_order)
        : minera::check_log_skeleton_conformance(skeleton_log, log_skeleton, skeleton_options);
    if (skeleton_keyed)
      keep_missing_self_equivalence(log_skeleton_conformance, *skeleton_keyed,
                                    log_skeleton_considers(skeleton_options, "never_together") ? &log_skeleton : nullptr);
    // Pairs of equal objects printed apart take the first pair met (round HO).
    if (skeleton_keyed)
      name_log_skeleton_pairs_as_met(log_skeleton, log_skeleton_conformance, skeleton_keyed->log,
                                     skeleton_keyed->printed, constraint_order, skeleton_keyed->missing);
    // A custom key's labels (round GR).
    for (const auto* relation : {&log_skeleton.equivalence, &log_skeleton.always_after, &log_skeleton.always_before,
                                 &log_skeleton.never_together, &log_skeleton.directly_follows})
      for (const auto& pair : *relation) {
        graph.ensure_activity(pair.source);
        graph.ensure_activity(pair.target);
      }
    for (const auto& [activity, counts] : log_skeleton.activ_freq) {
      (void)counts;
      graph.ensure_activity(activity);
    }
    // A never_together deviation may name the trace's objects (round HO).
    if (skeleton_keyed)
      for (const auto& result : log_skeleton_conformance)
        for (const auto& deviation : result.deviations)
          if (deviation.constraint == "never_together") {
            graph.ensure_activity(deviation.relation.source);
            graph.ensure_activity(deviation.relation.target);
          }
    checkpoint("Declare constraints");
    // Declare keyed by a text column with gaps sorts its rule columns, a str
    // beside the gap's NaN: TypeError, its operands in an order that follows
    // the NaN's address-based hash (Minera names 'str' first, as on frames;
    // round GT). A typed column with gaps keeps its rules with a NaN or NaT
    // second activity under act alone, which the conformance fails on
    // (check_csv_keyed_declare_keys). Minera counts the gaps as one activity
    // (closer to pm4py's supports than one per float64 gap, measured), where
    // pm4py's rule sets can also hold equal NaN keys apart (declared).
    // Round HB: a column of other values than text, or with gaps, keys
    // pm4py's rules frame by its objects (convert_to_event_log of
    // format_dataframe's frame holds them as the frame does): the typed
    // model and its conformance (discover_declare_typed_frame), whose errors
    // fail the mine.
    std::optional<minera::TypedDeclareResult> declare_typed;
    if (!xes_input && !params.declare_options.considered_activities &&
        csv_keyed_family(log, params.declare_options.activity_key) &&
        params.declare_conformance_options.activity_key == params.declare_options.activity_key)
      if (const auto frame = formatted_csv_frame_table(*active_source))
        declare_typed = minera::discover_declare_typed_frame(*frame, params.declare_options);
    // Round HE: an XES upload's log shape (the hybrid legacy log) keyed by
    // an attribute of other values than text keys the rules frame by the
    // objects its importer stores (discover_declare_typed_log).
    if (xes_input && params.declare_conformance_options.activity_key == params.declare_options.activity_key)
      declare_typed = minera::discover_declare_typed_log(log, params.declare_options);
    if (declare_typed && !declare_typed->conformance.error.empty())
      throw std::invalid_argument(declare_typed->conformance.error);
    auto declare_keyed = declare_typed ? std::nullopt : csv_keyed_family(log, params.declare_options.activity_key);
    if (declare_keyed && declare_keyed->any_missing) {
      if (declare_keyed->any_text)
        throw std::invalid_argument("TypeError: '<' not supported between instances of 'str' and 'float'");
      declare_keyed = minera::frame_keyed_activities(log, params.declare_options.activity_key);
    }
    auto declare_options = params.declare_options;
    auto declare_conformance_options = params.declare_conformance_options;
    if (declare_keyed) declare_options.activity_key = declare_conformance_options.activity_key = "concept:name";
    // numpy's TypeError would fail every family of the mine (the GU1-2
    // whole-mine rule), so the mine keeps the constraint order there
    // (declared); /api/discover-constraints raises it.
    const auto declare_order = [&]() -> std::optional<std::vector<std::size_t>> {
      if (!xes_input || declare_typed || declare_keyed) return std::nullopt;
      try {
        return declare_np_unique_order(*active_source, log);
      } catch (const std::invalid_argument&) {
        return std::nullopt;
      }
    }();
    const auto& declare_log = declare_keyed ? declare_keyed->log : log;
    auto declare = declare_typed ? declare_typed->model
                                 : minera::discover_declare_as_uploaded(declare_log, declare_options);
    if (declare_keyed) check_csv_keyed_declare_keys(*declare_keyed, declare);
    auto declare_conformance = declare_typed
        ? csv_typed_conformance_in_log_order(log, declare_typed->conformance)
        : minera::check_declare_conformance_as_uploaded(declare_log, declare, declare_conformance_options);
    if (declare_keyed) rename_csv_keyed_declare_targets(*declare_keyed, declare, declare_conformance);
    for (const auto& [family, rules] : declare.rules) {
      (void)family;
      for (const auto& rule : rules) {
        graph.ensure_activity(rule.first);
        if (rule.binary) graph.ensure_activity(rule.second);
      }
    }
    for (const auto& result : declare_conformance) {
      for (const auto& deviation : result.deviations) {
        graph.ensure_activity(deviation.first);
        if (deviation.binary) graph.ensure_activity(deviation.second);
      }
    }

    checkpoint("Overlap analysis");
    std::optional<minera::IntervalEventOverlapCounts> overlap_interval_events;
    std::optional<minera::CaseOverlapCounts> overlap_cases;
    std::optional<minera::ConcurrentActivityOverlapResult>
        overlap_concurrent_activities;
    if (params.overlap) {
      overlap_interval_events = minera::discover_interval_event_overlap_counts(
          log, params.overlap_options);
      overlap_cases = minera::discover_case_overlap_counts(
          log, params.overlap_options);
      overlap_concurrent_activities =
          minera::discover_concurrent_activity_overlap(log,
                                                       params.overlap_options);
    }

    // The Alpha net's replay keyed by such a column reads the same cells
    // (round GR, as round GO's heuristics replay).
    const auto& alpha_key = params.alpha.activity_attribute;
    std::optional<minera::EventLog> alpha_keyed_log;
    std::optional<minera::FrameKeyedActivities> alpha_csv_keyed;
    if (!params.token_replay_activity_attribute_supplied && csv_keyed_family_log(log, alpha_key)) {
      check_csv_keyed_alpha_transition_names(log, alpha_key, net);
      alpha_keyed_log = minera::detail::csv_log_keyed_replay_log(log, alpha_key);
      if (alpha_keyed_log) alpha_csv_keyed = csv_keyed_family(log, alpha_key);
    }
    // An XES upload's log shape replays the legacy objects (round HF). An
    // event without the key in a trace of one event (Alpha leaves it out; in
    // a pair the older path's KeyError stands) raises KeyError once the
    // transitions are sorted.
    const auto single_absent = [](const minera::FrameKeyedActivities& keyed) {
      for (const auto& trace : keyed.absent)
        if (trace.size() > 1 && std::find(trace.begin(), trace.end(), true) != trace.end()) return false;
      return true;
    };
    // Their precision reads the objects too (legacy_precision_error), as on a
    // CSV upload's log shape (convert_to_event_log's cells, round HG).
    std::optional<minera::FrameKeyedActivities> alpha_legacy = alpha_csv_keyed, heuristic_legacy;
    if (xes_input && !params.token_replay_activity_attribute_supplied)
      if (const auto legacy = legacy_keyed_family(log, alpha_key, true);
          legacy && !legacy->any_dict && single_absent(*legacy)) {
        check_legacy_alpha_transition_names(*legacy, net);
        if (legacy->any_absent)
          throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(alpha_key));
        alpha_keyed_log = minera::detail::legacy_log_keyed_replay_log(log, alpha_key);
        alpha_legacy = legacy;
      }
    // With another replay key the Alpha miner's own KeyError stands: it reads
    // every event of a trace of two or more (round HG, observed black-box).
    if (xes_input && params.token_replay_activity_attribute_supplied)
      if (const auto legacy = legacy_keyed_family(log, alpha_key, true);
          legacy && !legacy->any_dict && !single_absent(*legacy))
        throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(alpha_key));
    const auto& heuristic_key = params.heuristic.activity_attribute;
    auto heuristic_keyed_log = !heuristic_key.empty() && heuristic_key != "concept:name" && heuristic_key != "activity"
        ? minera::detail::csv_log_keyed_replay_log(log, heuristic_key, &heuristics, &heuristic_net)
        : std::nullopt;
    if (heuristic_keyed_log) heuristic_legacy = csv_keyed_family(log, heuristic_key);
    // An XES upload's log shape replays the legacy objects (round HF): the
    // converted net's transitions are named by them, as the Alpha net's.
    if (xes_input && !heuristic_keyed_log && !params.token_replay_activity_attribute_supplied)
      if (const auto legacy = legacy_keyed_family(log, heuristic_key)) {
        check_legacy_alpha_transition_names(*legacy, heuristic_net);
        heuristic_keyed_log = minera::detail::legacy_log_keyed_replay_log(log, heuristic_key);
        heuristic_legacy = legacy;
      }
    // Token replay is cheap and robust, so run it for every model now; defer the
    // costlier alignment to POST /api/align, which reuses the cached nets below.
    const auto model = [&](std::string id, const minera::PetriNet& petri) {
      const bool is_powl = id == "powl";
      const bool is_inductive = id == "inductive";
      const bool is_alpha = id == "alpha";
      auto replay_options = params.token_replay;
      if (!params.token_replay_activity_attribute_supplied) {
        if (is_inductive)
          replay_options.activity_attribute = params.inductive.activity_key;
        else if (is_alpha)
          replay_options.activity_attribute = params.alpha.activity_attribute;
      }
      if (id == "heuristic" && !params.token_replay_activity_attribute_supplied &&
          replay_options.activity_attribute == "concept:name") {
        replay_options.activity_attribute = params.heuristic.activity_attribute;
      }
      if (is_powl && !params.token_replay_activity_attribute_supplied) {
        replay_options.activity_attribute = params.powl.activity_key;
      }
      std::optional<minera::EventLog> projected_powl_log;
      const minera::EventLog* conformance_log =
          is_inductive ? &inductive_log : &log;
      if (is_alpha) conformance_log = &alpha_log;
      // A CSV upload's log keyed by another column of its frame replays the
      // cells as convert_to_event_log holds them, gaps included (round GO;
      // csv_log_keyed_replay_log).
      if (is_alpha && alpha_keyed_log) {
        conformance_log = &*alpha_keyed_log;
        replay_options.activity_attribute = "concept:name";
      }
      if (id == "heuristic" && heuristic_keyed_log && replay_options.activity_attribute == params.heuristic.activity_attribute) {
        conformance_log = &*heuristic_keyed_log;
        replay_options.activity_attribute = "concept:name";
      }
      // The POWL net's log keeps each trace's event order under the default
      // timestamp and case keys (project_powl_activity); a CSV upload's
      // column it replays reads the frame's cells (round HG).
      const bool powl_in_order = is_powl && (params.powl.timestamp_key.empty() || params.powl.timestamp_key == "time:timestamp") &&
                                 (params.powl.case_id_key.empty() || params.powl.case_id_key == "case:concept:name");
      std::optional<minera::FrameKeyedActivities> powl_csv_keyed;
      if (powl_in_order && !xes_input && params.token_replay_activity_attribute_supplied &&
          replay_options.activity_attribute != params.powl.activity_key)
        powl_csv_keyed = minera::detail::csv_log_keyed_replay_in(log, replay_options.activity_attribute, params.powl.activity_key);
      bool powl_object_replay = false;
      if (is_powl && !powl_csv_keyed) {
        // Another replay key reads its own attribute of each event, which a
        // projection by it would sort as the POWL miner does (round HK: no
        // KeyError or TypeError of the miner's).
        const bool replay_key_is_model_key = replay_options.activity_attribute == params.powl.activity_key;
        projected_powl_log = project_powl_activity(
            log, replay_key_is_model_key ? replay_options.activity_attribute : std::string("concept:name"),
            params.powl.timestamp_key, params.powl.case_id_key);
        conformance_log = &*projected_powl_log;
        // pm4py's POWL net keyed by an attribute of other objects than text
        // labels its transitions with those objects, which the replay keyed
        // the same meets (round HK, observed black-box): the projected log's
        // activities name them as the net does.
        if (replay_key_is_model_key && minera::powl_keyed_by_log_objects(log, params.powl)) {
          replay_options.activity_attribute = "concept:name";
          powl_object_replay = true;
        }
      }
      // Its ETConformance precision joins the log's own objects keyed so
      // (legacy_precision_error, round HM, observed black-box: TypeError
      // where /api/mine had a precision).
      std::optional<minera::FrameKeyedActivities> powl_precision_keyed;
      if (powl_object_replay)
        powl_precision_keyed = xes_input ? legacy_keyed_family(log, params.powl.activity_key, true)
                                         : csv_keyed_family(log, params.powl.activity_key);
      // An explicitly supplied replay key on an XES upload's log shape (round
      // HG): the net replays that key's legacy objects as its miner's objects
      // meet them; the Alpha and Heuristics++ nets' transitions, named by
      // their objects, sort first (check_legacy_alpha_transition_names).
      std::optional<minera::FrameKeyedActivities> explicit_legacy;
      const minera::FrameKeyedActivities* precision_keyed =
          is_alpha && alpha_keyed_log && alpha_legacy ? &*alpha_legacy
          : id == "heuristic" && heuristic_keyed_log && heuristic_legacy && conformance_log == &*heuristic_keyed_log
              ? &*heuristic_legacy : nullptr;
      if (xes_input && params.token_replay_activity_attribute_supplied && !is_powl) {
        const std::string model_key = is_inductive ? params.inductive.activity_key
                                      : is_alpha   ? params.alpha.activity_attribute
                                                   : params.heuristic.activity_attribute;
        if (!is_inductive)
          if (const auto named_by = legacy_keyed_family(log, model_key, true); named_by && !named_by->any_dict)
            check_legacy_alpha_transition_names(*named_by, is_alpha ? net : heuristic_net);
        explicit_legacy = legacy_replay_keyed(log, replay_options.activity_attribute, model_key);
        if (explicit_legacy) {
          conformance_log = &explicit_legacy->log;
          replay_options.activity_attribute = "concept:name";
          precision_keyed = &*explicit_legacy;
        }
      }
      // On a CSV upload's log shape the same key as the miner's replays the
      // frame's cells as /api/mine's default does; another column's cells
      // meet the net's transitions by Python's == (round HG;
      // csv_log_keyed_replay_in). The transitions sort by name first.
      std::optional<minera::EventLog> explicit_csv_log;
      if (!xes_input && params.token_replay_activity_attribute_supplied && !powl_object_replay &&
          (is_alpha || is_inductive || powl_in_order || id == "heuristic")) {
        const auto& model_key = is_alpha ? params.alpha.activity_attribute
                                : is_inductive ? params.inductive.activity_key
                                : is_powl ? params.powl.activity_key : params.heuristic.activity_attribute;
        if ((is_inductive || is_powl) && replay_options.activity_attribute == model_key) {
          // The Inductive and POWL nets keyed as they replay keep their own path.
        } else if (replay_options.activity_attribute == model_key) {
          if (auto keyed = csv_keyed_family(log, model_key)) {
            if (is_alpha) check_csv_keyed_alpha_transition_names(log, model_key, net);
            explicit_csv_log = is_alpha ? minera::detail::csv_log_keyed_replay_log(log, model_key)
                                        : minera::detail::csv_log_keyed_replay_log(log, model_key, &heuristics, &heuristic_net);
            if (explicit_csv_log) {
              conformance_log = &*explicit_csv_log;
              replay_options.activity_attribute = "concept:name";
              explicit_legacy = std::move(keyed);
              precision_keyed = &*explicit_legacy;
            }
          }
        } else if (log.dataframe_columns && log.dataframe_columns->csv_text) {
          if (const auto keyed = csv_keyed_family(log, model_key); keyed && (is_alpha || id == "heuristic")) {
            if (is_alpha) check_csv_keyed_alpha_transition_names(log, model_key, net);
            else minera::detail::check_csv_keyed_heuristic_transitions(log, *keyed, model_key, heuristics, heuristic_net);
          }
          explicit_legacy = powl_csv_keyed ? std::move(powl_csv_keyed)
                                           : minera::detail::csv_log_keyed_replay_in(log, replay_options.activity_attribute, model_key);
          if (explicit_legacy) {
            conformance_log = &explicit_legacy->log;
            replay_options.activity_attribute = "concept:name";
            precision_keyed = &*explicit_legacy;
          }
        }
      }
      replay_options = minera::tools::default_replay_input_options(
          *conformance_log, std::move(replay_options),
          params.token_replay_activity_attribute_supplied);
      replay_options.cancelled = cancelled;
      const std::string net_name = is_inductive ? "Inductive net" : is_alpha ? "Alpha net"
                                   : is_powl ? "POWL net" : "Heuristics net";
      checkpoint(net_name + ": reachability");
      // In the order the braced initializer evaluated them.
      const auto reachability = minera::final_marking_reachability(petri, cancelled);
      mine_progress_stage(net_name + ": token replay");
      // pm4py's POWL and heuristics nets' names break its routing ties, and
      // its silent path search on the POWL net follows the arcs as the
      // converter made them (rounds GE and GF; ReferenceReplayNet).
      const ReferenceReplayNet* named = is_powl && powl_replay ? &*powl_replay
          : id == "heuristic" && heuristic_replay ? &*heuristic_replay : nullptr;
      const bool use_names = named && replay_options.place_names.empty() &&
          replay_options.transition_names.empty() && !replay_options.nullable_transition_names &&
          !replay_options.place_outgoing_transition_order;
      if (use_names) replay_options.place_outgoing_transition_order = named->place_outgoing;
      // The Alpha net's None label is silent on an XES upload's log shape.
      std::optional<NoneSilentReplay> none_silent;
      if (is_alpha && xes_input && !use_names) {
        if (explicit_legacy && conformance_log == &explicit_legacy->log)
          none_silent = none_silent_replay(petri, log, params.alpha.activity_attribute, *explicit_legacy);
        else if (alpha_legacy && alpha_keyed_log && conformance_log == &*alpha_keyed_log)
          none_silent = none_silent_replay(petri, log, params.alpha.activity_attribute, *alpha_legacy);
      }
      auto token_replay = none_silent
          ? minera::detail::check_conformance_null_silent(none_silent->log, none_silent->net, replay_options)
          : minera::check_conformance(*conformance_log, use_names ? named->net : petri, replay_options);
      if (!precision_keyed && powl_precision_keyed) precision_keyed = &*powl_precision_keyed;
      if (precision_keyed) token_replay.precision_error = legacy_precision_error(*precision_keyed);
      // pm4py lists the frame's cases in the case-id order of the replayed
      // log (its own case key; see session_case_order).
      minera::order_trace_diagnostics(token_replay,
          session_case_order(active_source.get(), *conformance_log));
      mine_progress_stage(net_name + ": footprints");
      // The model's marking exploration can take seconds; a disconnect (or a
      // cancel) stops it.
      auto model_footprints = minera::check_footprints(
          is_powl ? powl_log
          : is_inductive ? inductive_log
          : is_alpha ? alpha_log
                     : log,
          petri, std::vector<int>{}, cancelled);
      minera::ModelConformance result{std::move(id), true, std::move(token_replay),
                                      std::move(model_footprints), std::nullopt};
      minera::set_model_soundness(result, reachability);
      return result;
    };
    const std::vector<minera::ModelConformance> conformance = {
        model("inductive", inductive_net), model("alpha", net),
        model("heuristic", heuristic_net), model("powl", powl_net)};

    // Frequency/performance annotations for every miner's Petri-net view:
    // one more token replay per net, cheap enough to compute up front.
    checkpoint("Model decorations");
    const auto petri_decoration = minera::decorate_model(
        alpha_log, net, "concept:name", "time:timestamp", cancelled);
    const auto inductive_decoration = minera::decorate_model(
        inductive_log, inductive_net, "concept:name", "time:timestamp", cancelled);
    // The heuristics and POWL nets replay under pm4py's names (round GF).
    const auto heuristic_decoration = minera::detail::decorate_model(
        heuristic_keyed_log ? *heuristic_keyed_log : log, heuristic_replay ? heuristic_replay->net : heuristic_net,
        heuristic_keyed_log ? std::string("concept:name") : params.heuristic.activity_attribute,
        params.heuristic.timestamp_attribute, cancelled,
        heuristic_replay ? heuristic_replay->place_outgoing : std::nullopt);
    const auto powl_decoration = minera::detail::decorate_model(
        powl_log, powl_replay ? powl_replay->net : powl_net,
        minera::powl_keyed_by_log_objects(log, params.powl) ? std::string("concept:name") : params.powl.activity_key,
        params.powl.timestamp_key, cancelled,
        powl_replay ? powl_replay->place_outgoing : std::nullopt);

    checkpoint("Writing the response");
    const minera::AnalysisConstraintCaseOrder constraint_list_order(
        constraint_order ? &*constraint_order : nullptr);
    const minera::AnalysisDeclareCaseOrder declare_list_order(declare_order ? &*declare_order : nullptr);
    std::string body = minera::analysis_json(
        dataset, log, frame_dfg_order ? minera::frame_dfg_graph(graph, log, *frame_dfg_order) : graph,
        &tree, &net, &heuristics, &conformance,
        &performance, &resources, &variant_durations, &eventually,
        /*decisions=*/nullptr, &petri_decoration,
        spectrum ? &*spectrum : nullptr,
        &inductive_net, &inductive_decoration, &heuristic_net,
        &heuristic_decoration, &temporal_profile, &minimum_self_distances,
        &transition_system, &powl, &powl_net, &powl_decoration,
        &log_skeleton, &log_skeleton_conformance, &declare,
        &declare_conformance, &footprints,
        dfg_variants_analysis ? &*dfg_variants_analysis : nullptr,
        correlation_variants_analysis ? &*correlation_variants_analysis
                                      : nullptr,
        batch_discovery ? &*batch_discovery : nullptr,
        /* dfg_alignment */ nullptr, /* edit_distance */ nullptr,
        /* edit_anti */ false, /* dfg_projection */ nullptr,
        /* dfg_projected_log */ nullptr, /* edit_projected_log */ nullptr,
        /* process_tree_alignment */ nullptr, /* decomposed_alignment */ nullptr,
        /* petri_anti_alignment */ nullptr, /* petri_multi_alignment */ nullptr,
        /* reduced_process_tree */ nullptr, /* reduced_trace_index */ 0,
        /* evaluation */ nullptr, /* earth_movers_distance */ nullptr,
        overlap_interval_events ? &*overlap_interval_events : nullptr,
        overlap_cases ? &*overlap_cases : nullptr,
        overlap_concurrent_activities ? &*overlap_concurrent_activities
                                      : nullptr,
        /* decision_tables */ nullptr,
        params.minimum_self_distance.variant);

    // Cache this analysis so alignments can be served on demand for the model
    // the user actually opens, rather than computed for all models up front.
    auto session = std::make_shared<MinedSession>();
    session->active_source = active_source;
    session->paired_csv_import_error = paired_csv_import_error;
    // The response body is complete. The checked log stays in active_source
    // and the session points at it; a prepared log that differs from it
    // moves into the session.
    session->log_view = &log;
    if (inductive_is_log) session->inductive_log_view = &log;
    else session->inductive_log = std::move(inductive_prepared);
    if (alpha_is_log) session->alpha_log_view = &log;
    else session->alpha_log = std::move(alpha_prepared);
    session->graph = graph;
    session->nets.emplace("inductive", inductive_net);
    session->nets.emplace("alpha", net);
    session->nets.emplace("heuristic", heuristic_net);
    session->nets.emplace("powl", powl_net);
    if (heuristic_replay) session->replay_nets.emplace("heuristic", std::move(*heuristic_replay));
    if (powl_replay) session->replay_nets.emplace("powl", std::move(*powl_replay));
    session->tree = tree;
    session->powl = powl;
    session->declare = declare;
    session->declare_playout_error = declare_typed ? declare_typed->playout_error : std::string();
    session->dataset = dataset;
    session->token_replay = minera::tools::default_replay_input_options(
        session_log(*session), params.token_replay, params.token_replay_activity_attribute_supplied);
    session->inductive_options = params.inductive;
    session->alpha_activity_attribute = params.alpha.activity_attribute;
    session->alpha_case_id_attribute = params.alpha.case_id_attribute;
    session->heuristic_activity_attribute = params.heuristic.activity_attribute;
    session->heuristic_case_id_attribute = params.heuristic.case_id_attribute;
    session->powl_activity_key = params.powl.activity_key;
    session->powl_falsy_labels = minera::powl_falsy_labels(log, params.powl);
    session->powl_precision_error = [&] {
      try {
        if (!minera::powl_keyed_by_log_objects(log, params.powl)) return std::string();
        const auto keyed = xes_input ? legacy_keyed_family(log, params.powl.activity_key, true)
                                     : csv_keyed_family(log, params.powl.activity_key);
        return keyed ? legacy_precision_error(*keyed) : std::string();
      } catch (const std::exception&) {
        return std::string();
      }
    }();
    session->powl_timestamp_key = params.powl.timestamp_key;
    session->powl_case_id_key = params.powl.case_id_key;
    const auto body_end = body.find_last_not_of(" \t\r\n");
    if (body_end == std::string::npos || body[body_end] != '}')
      throw std::logic_error("mining response is not a JSON object");
    const auto bound_tail = ",\"source_id\":" +
        minera::embedding_runtime::detail::escape_json(std::to_string(session->query_source_id)) +
        ",\"active_source\":" + active_source_snapshot_json(*session, false) +
        (params.filter.sampling
             ? ",\"sampling\":" +
                   minera::sampling_options_json(*params.filter.sampling)
             : std::string{}) +
        (eventually_error.empty()
             ? std::string{}
             : ",\"eventually_follows_error\":" + minera::embedding_runtime::detail::escape_json(eventually_error)) +
        '}';
    // The tail replaces the closing brace in place when the buffer has room
    // (the stream's spare capacity usually does), with no second body copy;
    // otherwise one exact-size copy, never a doubled buffer.
    if (body.capacity() >= body.size() - 1 + bound_tail.size()) {
      body.replace(body_end, 1, bound_tail);
    } else {
      std::string bound_body;
      bound_body.reserve(body.size() - 1 + bound_tail.size());
      bound_body.append(body, 0, body_end);
      bound_body += bound_tail;
      bound_body.append(body, body_end + 1);
      body = std::move(bound_body);
    }
    publish_active_mining(ticket, session);

    response.set_content(std::move(body), "application/json");
  } catch (const MineLimitError& error) {
    response.status = 413;
    response.set_content(error.body, "application/json");
  } catch (const minera::OperationCancelled& error) {
    // A stage stopped part-way by this mine's cancel answers as the stage
    // boundary would have (abort_if_mining_canceled).
    response.status = 400;
    response.set_content(error_json(mining_ticket_canceled(running_ticket)
                                        ? "mining request was canceled or replaced by a newer source request"
                                        : error.what()),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Model-export and alignment routes default to the inductive model, as
// /api/bpmn and the CLI do; an explicit empty or unknown miner is still
// rejected by the caller's lookup.
std::string requested_miner(const httplib::Request& request) {
  return audited_has_param(request, "miner") ? audited_param_value(request, "miner")
                                    : std::string("inductive");
}

double ocel_query_number(const httplib::Request& request,
                         std::string_view name, double fallback) {
  const auto key = std::string(name);
  if (!audited_has_param(request, key)) return fallback;
  const auto value = audited_param_value(request, key);
  char* end = nullptr;
  // strtod accepts an empty or space-led text as 0 / the trailing number;
  // a supplied control must be the complete number.
  const auto parsed = std::strtod(value.c_str(), &end);
  if (value.empty() || std::isspace(static_cast<unsigned char>(value.front())) ||
      end != value.c_str() + value.size() || !std::isfinite(parsed)) {
    throw std::invalid_argument(key + ": expected a finite number");
  }
  return parsed;
}

double ocel_conformance_query_number(const httplib::Request& request,
                                     std::string_view name, double fallback) {
  const auto key = std::string(name);
  if (!request.has_param(key)) return fallback;
  const auto value = request.get_param_value(key);
  char* end = nullptr;
  const auto parsed = std::strtod(value.c_str(), &end);
  if (end == value.c_str() || end != value.c_str() + value.size() ||
      std::isspace(static_cast<unsigned char>(value.front())))
    throw std::invalid_argument(key + ": expected a number");
  return parsed;
}

std::size_t ocel_query_size(const httplib::Request& request,
                            std::string_view name, std::size_t fallback) {
  if (!request.has_param(std::string(name))) return fallback;
  const auto value = request.get_param_value(std::string(name));
  // The complete text must be decimal digits: no sign, space or suffix.
  std::size_t parsed = 0;
  const auto result =
      std::from_chars(value.data(), value.data() + value.size(), parsed);
  if (value.empty() || result.ec != std::errc{} ||
      result.ptr != value.data() + value.size()) {
    throw std::invalid_argument(std::string(name) + ": expected a non-negative integer");
  }
  return parsed;
}

// `form_fields` also reads a multipart field of that name (the query string
// wins).
std::vector<std::uint32_t> parse_playout_marking(
    const httplib::Request& request, std::string_view name, bool form_fields = false) {
  const auto key = std::string(name);
  const bool field = form_fields && !audited_has_param(request, key) && audited_has_file(request, key);
  if (!audited_has_param(request, key) && !field) return {};
  const auto value = field ? request.get_file_value(key).content : audited_param_value(request, key);
  if (value.empty())
    throw std::invalid_argument(key + ": expected a non-empty marking");
  std::vector<std::uint32_t> result;
  std::size_t begin = 0;
  for (std::size_t index = 0; index <= value.size(); ++index) {
    if (index != value.size() && value[index] != ',') continue;
    const auto token = value.substr(begin, index - begin);
    if (token.empty())
      throw std::invalid_argument(key + ": expected non-negative entries");
    std::uint64_t parsed = 0;
    const auto converted = std::from_chars(
        token.data(), token.data() + token.size(), parsed);
    if (converted.ec != std::errc{} ||
        converted.ptr != token.data() + token.size() ||
        parsed > std::numeric_limits<std::uint32_t>::max())
      throw std::invalid_argument(key + ": expected uint32 entries");
    result.push_back(static_cast<std::uint32_t>(parsed));
    begin = index + 1;
  }
  return result;
}

bool ocel_query_bool(const httplib::Request& request, std::string_view name,
                     bool fallback) {
  const auto key = std::string(name);
  if (!audited_has_param(request, key)) return fallback;
  const auto value = audited_param_value(request, key);
  if (value == "true" || value == "1") return true;
  if (value == "false" || value == "0") return false;
  throw std::invalid_argument(key + ": expected true, false, 1, or 0");
}

struct ParsedOcelCsvOptions {
  minera::OcelCsvImportOptions import_options;
  minera::OcelCsvExportOptions export_options;
};

ParsedOcelCsvOptions parse_ocel_csv_options(const httplib::Request& request) {
  ParsedOcelCsvOptions result;
  const auto assign_string = [&](std::string_view name, std::string& import_value,
                                 std::string& export_value) {
    const auto key = std::string(name);
    if (!request.has_param(key)) return;
    const auto value = request.get_param_value(key);
    if (value.empty())
      throw std::invalid_argument(key + ": expected a non-empty value");
    import_value = value;
    export_value = value;
  };
  assign_string("ocel_csv_event_id_column",
                result.import_options.event_id_column,
                result.export_options.event_id_column);
  assign_string("ocel_csv_activity_column", result.import_options.activity_column,
                result.export_options.activity_column);
  assign_string("ocel_csv_timestamp_column",
                result.import_options.timestamp_column,
                result.export_options.timestamp_column);
  assign_string("ocel_csv_object_type_prefix",
                result.import_options.object_type_prefix,
                result.export_options.object_type_prefix);
  assign_string("ocel_csv_object_id_column",
                result.import_options.object_id_column,
                result.export_options.object_id_column);
  assign_string("ocel_csv_object_type_column",
                result.import_options.object_type_column,
                result.export_options.object_type_column);
  if (request.has_param("ocel_csv_delimiter")) {
    const auto value = request.get_param_value("ocel_csv_delimiter");
    if (value.size() != 1)
      throw std::invalid_argument(
          "ocel_csv_delimiter: expected exactly one character");
    result.import_options.delimiter = value.front();
    result.export_options.delimiter = value.front();
  }
  result.import_options.trim_fields = ocel_query_bool(
      request, "ocel_csv_trim_fields", result.import_options.trim_fields);
  result.import_options.reject_unsupported = ocel_query_bool(
      request, "ocel_csv_reject_unsupported",
      result.import_options.reject_unsupported);
  result.import_options.sort_events_by_timestamp = ocel_query_bool(
      request, "ocel_csv_sort_events_by_timestamp",
      result.import_options.sort_events_by_timestamp);
  result.export_options.allow_lossy = ocel_query_bool(
      request, "ocel_csv_allow_lossy", result.export_options.allow_lossy);
  return result;
}

// A route that takes its controls in the query string reads only its upload
// parts from a multipart body, so any other part (a control sent as a form
// field, or a misspelled upload) was dropped silently: round BR found a check
// of /api/dfg-precision whose activity key, sent as a form field, compared the
// default with itself. Such a part is rejected, as /api/mine rejects query
// parameters beside its multipart upload.
void reject_unread_multipart_parts(const httplib::Request& request, std::string_view upload,
                                   std::initializer_list<std::string_view> other_uploads = {}) {
  if (!request.is_multipart_form_data()) return;
  for (const auto& [name, file] : request.files) {
    (void)file;
    if (name != upload &&
        std::find(other_uploads.begin(), other_uploads.end(), name) == other_uploads.end())
      throw std::invalid_argument("multipart field " + name + " is not read by " + request.path +
                                  "; send controls in the query string");
  }
}

std::string ocel_request_body(const httplib::Request& request,
                              std::string_view field,
                              std::initializer_list<std::string_view> other_uploads = {}) {
  if (request.is_multipart_form_data()) {
    reject_unread_multipart_parts(request, field, other_uploads);
    return form_field(request, std::string(field));
  }
  return request.body;
}

std::vector<std::string> split_ocel_playout_value(std::string_view value,
                                                  char delimiter,
                                                  bool final_level = true) {
  return minera::split_ocel_query_value(value, delimiter, final_level);
}

std::map<std::string, std::vector<std::string>> parse_ocel_playout_objects(
    const httplib::Request& request) {
  std::map<std::string, std::vector<std::string>> result;
  if (!request.has_param("objects")) return result;
  const auto entries = split_ocel_playout_value(
      request.get_param_value("objects"), ';', false);
  for (const auto& entry : entries) {
    if (entry.empty()) throw std::invalid_argument("objects: empty entry");
    const auto fields = split_ocel_playout_value(entry, ':', false);
    if (fields.size() != 2 || fields.front().empty())
      throw std::invalid_argument(
          "objects: expected TYPE:ID1,ID2 entries");
    std::vector<std::string> ids;
    for (const auto& id : split_ocel_playout_value(fields[1], ',', true)) {
      if (id.empty()) throw std::invalid_argument(
          "objects: expected non-empty comma-separated ids");
      ids.push_back(id);
    }
    auto& target = result[fields.front()];
    target.insert(target.end(), ids.begin(), ids.end());
  }
  return result;
}

std::map<std::string, std::vector<std::uint32_t>>
parse_ocel_playout_markings(const httplib::Request& request,
                            std::string_view name) {
  std::map<std::string, std::vector<std::uint32_t>> result;
  const auto key = std::string(name);
  if (!request.has_param(key)) return result;
  const auto entries = split_ocel_playout_value(
      request.get_param_value(key), ';', false);
  for (const auto& entry : entries) {
    if (entry.empty())
      throw std::invalid_argument(key + ": empty entry");
    const auto fields = split_ocel_playout_value(entry, ':', false);
    if (fields.size() != 2 || fields.front().empty())
      throw std::invalid_argument(key + ": expected TYPE:T0,T1 entries");
    if (result.contains(fields.front()))
      throw std::invalid_argument(key +
                                  ": each object type may occur once");
    std::vector<std::uint32_t> marking;
    for (const auto& token : split_ocel_playout_value(fields[1], ',', true)) {
      if (token.empty())
        throw std::invalid_argument(key + ": expected non-empty token counts");
      errno = 0;
      char* end = nullptr;
      const auto parsed = std::strtoull(token.c_str(), &end, 10);
      if (end != token.c_str() + token.size() || errno == ERANGE ||
          parsed > std::numeric_limits<std::uint32_t>::max())
        throw std::invalid_argument(key + ": token counts must be uint32 values");
      marking.push_back(static_cast<std::uint32_t>(parsed));
    }
    result.emplace(fields.front(), std::move(marking));
  }
  return result;
}

std::vector<std::string> split_ocel_filter_value(std::string_view value,
                                                 char delimiter,
                                                 bool final_level = true);

std::vector<std::string> ocel_query_list(const httplib::Request& request,
                                         std::string_view name) {
  const auto key = std::string(name);
  if (!request.has_param(key)) return {};
  const auto result = split_ocel_filter_value(
      request.get_param_value(key), ',');
  if (result.empty() ||
      std::any_of(result.begin(), result.end(),
                  [](const std::string& item) { return item.empty(); })) {
    throw std::invalid_argument(
        key + ": expected non-empty comma-separated names");
  }
  return result;
}

std::vector<double> process_cube_query_bins(const httplib::Request& request,
                                             std::string_view name) {
  const auto values = ocel_query_list(request, name);
  std::vector<double> result;
  result.reserve(values.size());
  for (const auto& value : values) {
    char* end = nullptr;
    const double parsed = std::strtod(value.c_str(), &end);
    if (value.empty() || std::isspace(static_cast<unsigned char>(value.front())) ||
        end != value.c_str() + value.size() || !std::isfinite(parsed))
      throw std::invalid_argument(std::string(name) + ": expected finite numeric edges");
    result.push_back(parsed);
  }
  // One edge (or repeated ones) leave no bin: the reference returns an
  // empty cube (round CT).
  return result;
}

std::vector<minera::BusinessHourSlot> ocel_business_hour_slots(
    const httplib::Request& request) {
  const auto values = ocel_query_list(request, "business_hour_slots");
  std::vector<minera::BusinessHourSlot> slots;
  slots.reserve(values.size());
  for (const auto& value : values) {
    auto separator = value.find(':');
    if (separator == std::string::npos) separator = value.find('-');
    if (separator == std::string::npos || separator == 0 ||
        separator + 1 == value.size())
      throw std::invalid_argument(
          "business_hour_slots expects START-END pairs");
    const auto parse = [&](std::string_view text) {
      const std::string owned(text);
      char* end = nullptr;
      const double parsed = std::strtod(owned.c_str(), &end);
      if (end != owned.c_str() + owned.size() || !std::isfinite(parsed))
        throw std::invalid_argument(
            "business_hour_slots expects finite seconds");
      return parsed;
    };
    const double start = parse(std::string_view(value).substr(0, separator));
    const double end = parse(std::string_view(value).substr(separator + 1));
    if (start < 0.0 || start >= end || end > 604800.0)
      throw std::invalid_argument(
          "business_hour_slots requires 0 <= start < end <= 604800");
    slots.push_back({start, end});
  }
  if (request.has_param("business_hour_slots") && slots.empty())
    throw std::invalid_argument("business_hour_slots expects a non-empty list");
  return slots;
}

minera::ProcessCubeAggregation process_cube_aggregation(std::string_view value) {
  if (value == "mean") return minera::ProcessCubeAggregation::kMean;
  if (value == "sum") return minera::ProcessCubeAggregation::kSum;
  if (value == "min") return minera::ProcessCubeAggregation::kMin;
  if (value == "max") return minera::ProcessCubeAggregation::kMax;
  if (value == "count") return minera::ProcessCubeAggregation::kCount;
  if (value == "median") return minera::ProcessCubeAggregation::kMedian;
  if (value == "first") return minera::ProcessCubeAggregation::kFirst;
  if (value == "last") return minera::ProcessCubeAggregation::kLast;
  throw std::invalid_argument(
      "aggregation expects mean, sum, min, max, count, median, first, or last");
}

std::string ocel_discovery_response(std::string_view variant,
                                    std::string payload) {
  return std::string("{\"family\":\"OCEL_DISCOVERY\",\"variant\":\"") +
         std::string(variant) + "\",\"result\":" + std::move(payload) +
         "}";
}

std::string ocel_conformance_response(std::string_view variant,
                                      std::string payload) {
  return std::string("{\"family\":\"OCEL_CONFORMANCE\",\"variant\":\"") +
         std::string(variant) + "\",\"result\":" + std::move(payload) +
         "}";
}

std::string lower_ascii(std::string value) {
  for (auto& character : value) {
    character = static_cast<char>(
        std::tolower(static_cast<unsigned char>(character)));
  }
  return value;
}

std::vector<std::string> split_ocel_filter_value(std::string_view value,
                                                 char delimiter,
                                                 bool final_level) {
  return minera::split_ocel_query_value(value, delimiter, final_level);
}

std::vector<minera::OcelValue> parse_ocel_filter_values(
    const httplib::Request& request) {
  std::vector<minera::OcelValue> result;
  if (!request.has_param("attribute_values")) return result;
  for (const auto& encoded : split_ocel_filter_value(
           request.get_param_value("attribute_values"), ',', false)) {
    const auto fields = split_ocel_filter_value(encoded, ':', true);
    if (fields.size() == 1) {
      result.emplace_back(fields.front());
      continue;
    }
    if (fields.size() != 2) {
      throw std::invalid_argument(
          "attribute_values expects typed scalar entries");
    }
    const auto& type = fields[0];
    const auto& value = fields[1];
    if (type == "s") {
      result.emplace_back(value);
    } else if (type == "i") {
      if (value.empty() || value.front() == '+')
        throw std::invalid_argument("attribute_values has an invalid integer");
      errno = 0;
      char* end = nullptr;
      const auto parsed = std::strtoll(value.c_str(), &end, 10);
      if (end != value.c_str() + value.size())
        throw std::invalid_argument("attribute_values has an invalid integer");
      // Declared (review Z1-3): pm4py takes Python ints of any size.
      if (errno == ERANGE)
        throw std::invalid_argument(
            "attribute_values integer " + value +
            " is outside the signed 64-bit range this filter supports");
      result.emplace_back(static_cast<std::int64_t>(parsed));
    } else if (type == "d") {
      char* end = nullptr;
      const auto parsed = std::strtod(value.c_str(), &end);
      if (value.empty() || std::isspace(static_cast<unsigned char>(value.front())) ||
          end != value.c_str() + value.size() || !std::isfinite(parsed))
        throw std::invalid_argument("attribute_values has an invalid number");
      result.emplace_back(parsed);
    } else if (type == "b") {
      if (value == "true" || value == "1") {
        result.emplace_back(true);
      } else if (value == "false" || value == "0") {
        result.emplace_back(false);
      } else {
        throw std::invalid_argument("attribute_values has an invalid boolean");
      }
    } else if (type == "n" && value.empty()) {
      result.emplace_back(nullptr);
    } else {
      throw std::invalid_argument("attribute_values has an unknown scalar type");
    }
  }
  return result;
}

std::map<std::string, std::size_t> parse_ocel_filter_counts(
    const httplib::Request& request) {
  std::map<std::string, std::size_t> result;
  if (!request.has_param("minimum_counts")) return result;
  const auto raw = request.get_param_value("minimum_counts");
  for (const auto& item : split_ocel_filter_value(raw, ',', false)) {
    const auto fields = split_ocel_filter_value(item, ':', true);
    if (fields.size() != 2 || fields[0].empty() || fields[1].empty()) {
      throw std::invalid_argument(
          "minimum_counts expects TYPE:COUNT entries");
    }
    const auto& type = fields[0];
    const auto& count = fields[1];
    if (count.empty() || count.front() == '-') {
      throw std::invalid_argument(
          "minimum_counts expects non-negative integer counts");
    }
    errno = 0;
    char* end_pointer = nullptr;
    const auto parsed = std::strtoull(count.c_str(), &end_pointer, 10);
    if (end_pointer != count.c_str() + count.size() ||
        errno == ERANGE ||
        parsed > std::numeric_limits<std::size_t>::max()) {
      throw std::invalid_argument(
          "minimum_counts expects non-negative integer counts");
    }
    if (!result.emplace(type, static_cast<std::size_t>(parsed)).second) {
      throw std::invalid_argument("minimum_counts repeats an object type");
    }
  }
  return result;
}

std::map<std::string, std::vector<std::string>> parse_ocel_filter_allowed(
    const httplib::Request& request) {
  std::map<std::string, std::vector<std::string>> result;
  if (!request.has_param("allowed")) return result;
  const auto raw = request.get_param_value("allowed");
  for (const auto& item : split_ocel_filter_value(raw, ';', false)) {
    const auto fields = split_ocel_filter_value(item, ':', false);
    if (fields.size() != 2 || fields[0].empty() || fields[1].empty()) {
      throw std::invalid_argument(
          "allowed expects TYPE:ACTIVITY|ACTIVITY entries");
    }
    const auto& type = fields[0];
    for (const auto& activity : split_ocel_filter_value(fields[1], '|', true)) {
      if (activity.empty()) {
        throw std::invalid_argument("allowed contains an empty activity");
      }
      result[type].push_back(activity);
    }
  }
  return result;
}

#include "ocel_exact_filter_route.hpp"

void handle_ocel_filter(const httplib::Request& request,
                        httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "variant", "attribute_key", "attribute_values", "positive", "types",
        "ids", "event_ids", "from", "to", "object_type", "activity",
        "minimum_counts", "level", "object_id", "min_size", "max_size",
        "allowed", "include_open_source", "attribute_values_json", "column_kind",
        "timestamp_key", "from_json", "to_json", "minimum_counts_json",
        "allowed_json", "activity_key", "object_type_key", "temporary_column", "temporary_separator"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key)) {
        throw std::invalid_argument("unknown OCEL filter parameter: " + key);
      }
    }
    const auto variant = lower_ascii(
        request.has_param("variant") ? request.get_param_value("variant")
                                      : std::string("object_count"));
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    const bool exact_names=variant=="event_attribute_exact" || variant=="object_attribute_exact" ||
        variant=="timestamp_exact" || variant=="object_count_exact" || variant=="activity_type_matching_exact";
    auto source = exact_names?minera::parse_ocel_json_literal_names(body):minera::parse_ocel_json(body);
    // Round FD: the reference's filters build a new OCEL, which has a
    // qualifier column again after a temporary column dropped it.
    minera::restore_ocel_relation_qualifier(source);
    const bool positive = ocel_query_bool(request, "positive", true);
    const auto object_type = request.has_param("object_type")
                                 ? request.get_param_value("object_type")
                                 : std::string{};
    const auto activity = request.has_param("activity")
                              ? request.get_param_value("activity")
                              : std::string{};
    const auto level = ocel_query_size(request, "level", 1);
    if (level > kServerOcelFilterMaxLevel) {
      throw std::invalid_argument(
          "level exceeds the OCEL filter server safety limit");
    }
    minera::Ocel filtered;
    std::string canonical;
    if (auto exact = dispatch_ocel_exact_filter(source,request,variant,positive)) {
      filtered=std::move(exact->log);canonical=std::move(exact->variant);
    } else if (variant == "event_attribute") {
      if (!request.has_param("attribute_key"))
        throw std::invalid_argument("event_attribute requires attribute_key");
      filtered = minera::filter_ocel_event_attribute(
          source, request.get_param_value("attribute_key"),
          parse_ocel_filter_values(request), positive);
      canonical = "EVENT_ATTRIBUTE";
    } else if (variant == "object_attribute") {
      if (!request.has_param("attribute_key"))
        throw std::invalid_argument("object_attribute requires attribute_key");
      filtered = minera::filter_ocel_object_attribute(
          source, request.get_param_value("attribute_key"),
          parse_ocel_filter_values(request), positive);
      canonical = "OBJECT_ATTRIBUTE";
    } else if (variant == "object_types") {
      filtered = minera::filter_ocel_object_types(
          source, ocel_query_list(request, "types"), positive, level);
      canonical = "OBJECT_TYPES";
    } else if (variant == "objects") {
      filtered = minera::filter_ocel_objects(
          source, ocel_query_list(request, "ids"), positive, level);
      canonical = "OBJECTS";
    } else if (variant == "events") {
      filtered = minera::filter_ocel_events(
          source, ocel_query_list(request, "event_ids"), positive);
      canonical = "EVENTS";
    } else if (variant == "timestamp") {
      filtered = minera::filter_ocel_events_timestamp(
          source, request.has_param("from") ? request.get_param_value("from")
                                             : std::string{},
          request.has_param("to") ? request.get_param_value("to")
                                   : std::string{});
      canonical = "TIMESTAMP";
    } else if (variant == "activity_type_matching") {
      filtered = minera::filter_ocel_activity_type_matching(
          source, parse_ocel_filter_allowed(request));
      canonical = "ACTIVITY_TYPE_MATCHING";
    } else if (variant == "object_count") {
      filtered = minera::filter_ocel_events_object_type_counts(
          source, parse_ocel_filter_counts(request));
      canonical = "OBJECT_COUNT";
    } else if (variant == "start_events" || variant == "end_events") {
      if (object_type.empty())
        throw std::invalid_argument(variant + " requires object_type");
      filtered = variant == "start_events"
                     ? minera::filter_ocel_start_events_per_object_type(
                           source, object_type)
                     : minera::filter_ocel_end_events_per_object_type(
                           source, object_type);
      canonical = variant == "start_events" ? "START_EVENTS" : "END_EVENTS";
    } else if (variant == "activities_object_type") {
      if (object_type.empty())
        throw std::invalid_argument(
            "activities_object_type requires object_type");
      filtered = minera::filter_ocel_activities_connected_object_type(
          source, object_type);
      canonical = "ACTIVITIES_OBJECT_TYPE";
    } else if (variant == "cc_object") {
      if (!request.has_param("object_id"))
        throw std::invalid_argument("cc_object requires object_id");
      filtered = minera::filter_ocel_cc_object(
          source, request.get_param_value("object_id"));
      canonical = "CC_OBJECT";
    } else if (variant == "cc_length") {
      if (!request.has_param("min_size") || !request.has_param("max_size"))
        throw std::invalid_argument("cc_length requires min_size and max_size");
      filtered = minera::filter_ocel_cc_length(
          source, ocel_query_size(request, "min_size", 0),
          ocel_query_size(request, "max_size", 0));
      canonical = "CC_LENGTH";
    } else if (variant == "cc_object_type") {
      if (object_type.empty())
        throw std::invalid_argument("cc_object_type requires object_type");
      filtered = minera::filter_ocel_cc_object_type(source, object_type, positive);
      canonical = "CC_OBJECT_TYPE";
    } else if (variant == "cc_activity") {
      if (activity.empty())
        throw std::invalid_argument("cc_activity requires activity");
      filtered = minera::filter_ocel_cc_activity(source, activity);
      canonical = "CC_ACTIVITY";
    } else {
      throw std::invalid_argument("variant is not a supported OCEL filter");
    }
    const auto output_json=[&](minera::OcelJsonFormat format){return exact_names?
        minera::serialize_ocel_exact_filter_json(filtered,format):minera::serialize_ocel_json(filtered,format);};
    auto payload = std::string("{\"family\":\"OCEL_FILTER\",\"variant\":\"") +
                   canonical + "\",\"log\":" + output_json(minera::OcelJsonFormat::kClassic);
    if (ocel_query_bool(request, "include_open_source", false))
      payload += ",\"open_log\":" + output_json(minera::OcelJsonFormat::kStandard);
    response.set_content(payload + "}", "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// The OCEL JSON an import returns (classic as "log", standard as
// "open_log"). The browser posts it back to every other OCEL route, so an import is refused unless that JSON passes the OCEL
// parse limits and, with room for the multipart framing, the upload limit.
std::string importable_ocel_json(
    const minera::Ocel& log,
    minera::OcelJsonFormat format = minera::OcelJsonFormat::kClassic) {
  auto json = minera::serialize_ocel_json(log, format);
  constexpr std::size_t kFramingBytes = 1u << 20;
  minera::OcelJsonLimits limits;
  limits.max_bytes = std::min(limits.max_bytes, kMaxRequestPayloadBytes - kFramingBytes);
  if (json.size() > limits.max_bytes)
    throw std::invalid_argument(
        "the imported OCEL is " + std::to_string((json.size() + (1u << 20) - 1) >> 20) +
        " MiB as OCEL JSON, larger than the " + minera::ocel_limit_text(limits.max_bytes) +
        " the other OCEL routes accept (the " + minera::ocel_limit_text(kMaxRequestPayloadBytes) +
        " upload limit less multipart framing)");
  if (const auto violation = minera::ocel_json_limit_violation(json, limits))
    throw std::invalid_argument("the imported OCEL does not fit the other OCEL routes: " + *violation);
  return json;
}

void handle_ocel_sqlite(const httplib::Request& request,
                        httplib::Response& response) {
  // A private directory (mkdtemp) holds the database and its journal; it is
  // removed when this handler returns, and on SIGTERM/SIGINT.
  std::optional<minera::secure_temp::PrivateDirectory> temporary_directory;
  std::filesystem::path temporary;
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "mode" && key != "include_open_source" &&
          key != "validate_references" && key != "readable_type_table_names")
        throw std::invalid_argument("unknown OCEL SQLite parameter: " + key);
    }
    const auto mode = request.has_param("mode")
                          ? request.get_param_value("mode")
                          : std::string("import");
    if (mode != "import" && mode != "export")
      throw std::invalid_argument("OCEL SQLite mode expects import or export");
    minera::OcelSqliteOptions options;
    if (request.has_param("validate_references"))
      options.validate_references = ocel_query_bool(request, "validate_references", true);
    options.readable_type_table_names = ocel_query_bool(
        request, "readable_type_table_names", options.readable_type_table_names);
    const bool include_open_source = ocel_query_bool(request, "include_open_source", false);
    std::string body;
    if (mode == "export") {
      body = ocel_request_body(request, "log");
      if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    } else {
      if (!request.is_multipart_form_data() || !request.has_file("log"))
        throw std::invalid_argument(
            "OCEL SQLite import requires multipart field log");
      reject_unread_multipart_parts(request, "log");
      const auto file = request.get_file_value("log");
      body = file.content;
      if (body.empty()) throw std::invalid_argument("empty SQLite upload");
    }
    temporary_directory.emplace("minera_ocel_");
    temporary = temporary_directory->file("ocel.sqlite");
    if (mode == "import") {
      std::ofstream output(temporary, std::ios::binary | std::ios::trunc);
      if (!output) throw std::runtime_error("cannot create temporary SQLite upload");
      output.write(body.data(),
                   static_cast<std::streamsize>(body.size()));
      if (!output) throw std::runtime_error("cannot write temporary SQLite upload");
    }
    if (mode == "export") {
      const auto exported = minera::parse_ocel_json(body);
      // Round FD: a relations frame without its qualifier (dropped by a
      // temporary column) fails every reference writer on it.
      minera::require_ocel_relation_column(exported, "ocel:qualifier");
      minera::export_ocel_sqlite(exported, temporary, options);
      std::ifstream input(temporary, std::ios::binary | std::ios::ate);
      if (!input) throw std::runtime_error("cannot read temporary SQLite output");
      const auto size = input.tellg();
      constexpr auto kMaxSqliteResponseBytes = static_cast<std::streamoff>(kMaxResponseBytes);
      if (size < 16 || size > kMaxSqliteResponseBytes)
        throw std::invalid_argument("SQLite export exceeds the server response limit");
      std::string sqlite(static_cast<std::size_t>(size), '\0');
      input.seekg(0);
      input.read(sqlite.data(), static_cast<std::streamsize>(sqlite.size()));
      if (!input) throw std::runtime_error("cannot read temporary SQLite output");
      std::error_code ignored;
      std::filesystem::remove(temporary, ignored);
      temporary.clear();
      response.set_header("Content-Disposition",
                          "attachment; filename=\"ocel.sqlite\"");
      response.set_content(std::move(sqlite), "application/vnd.sqlite3");
      return;
    }
    const auto log = minera::import_ocel_sqlite(temporary, options);
    std::error_code ignored;
    std::filesystem::remove(temporary, ignored);
    temporary.clear();
    response.set_content(
        std::string("{\"family\":\"OCEL_SQLITE\",\"variant\":\"IMPORT\",\"log\":") +
            importable_ocel_json(log) +
            (include_open_source ? ",\"open_log\":" + importable_ocel_json(
                log, minera::OcelJsonFormat::kStandard) : "") + "}",
        "application/json");
  } catch (const std::exception& error) {
    if (!temporary.empty()) {
      std::error_code ignored;
      std::filesystem::remove(temporary, ignored);
    }
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_exchange(const httplib::Request& request,
                          httplib::Response& response) {
  std::optional<minera::secure_temp::PrivateDirectory> csv_directory;
  std::filesystem::path csv_temporary;
  const auto cleanup_csv = [&]() {
    csv_directory.reset();
    csv_temporary.clear();
  };
  try {
    static const std::set<std::string> allowed = {
        "mode", "format", "reject_unsupported", "include_declaration",
        "include_open_source", "include_objects", "allow_lossy", "max_bytes",
        "ocel_csv_event_id_column", "ocel_csv_activity_column",
        "ocel_csv_timestamp_column", "ocel_csv_object_type_prefix",
        "ocel_csv_object_id_column", "ocel_csv_object_type_column",
        "ocel_csv_delimiter", "ocel_csv_trim_fields",
        "ocel_csv_sort_events_by_timestamp", "ocel_csv_reject_unsupported",
        "ocel_csv_allow_lossy"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL exchange parameter: " + key);
    }

    const auto mode = lower_ascii(request.has_param("mode")
                                      ? request.get_param_value("mode")
                                      : std::string("import"));
    const auto format = lower_ascii(request.has_param("format")
                                        ? request.get_param_value("format")
                                        : std::string("json"));
    if (mode != "import" && mode != "export")
      throw std::invalid_argument("OCEL exchange mode expects import or export");
    if (format != "json" && format != "json_standard" && format != "xml" &&
        format != "xml_standard" && format != "csv" &&
        format != "csv_objects") {
      throw std::invalid_argument(
          "OCEL exchange format expects json, json_standard, xml, xml_standard, csv, or csv_objects");
    }

    const bool csv_format = format == "csv" || format == "csv_objects";
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!csv_format && key.rfind("ocel_csv_", 0) == 0)
        throw std::invalid_argument(
            "OCEL CSV options require csv or csv_objects format");
    }
    const auto csv_options = csv_format
                                 ? parse_ocel_csv_options(request)
                                 : ParsedOcelCsvOptions{};
    const bool include_open_source = ocel_query_bool(request, "include_open_source", false);
    const bool include_objects = ocel_query_bool(request, "include_objects", false);
    if (include_objects && (mode != "export" || format != "csv"))
      throw std::invalid_argument("include_objects requires CSV event export");

    const auto body = ocel_request_body(request, "log", {"objects"});
    if (body.empty()) throw std::invalid_argument("missing OCEL exchange body");

    if (mode == "export") {
      const auto log = minera::parse_ocel_json(body);
      // Round DV: with a degenerate relations frame (an OCEL CSV import
      // naming no object, an empty playout) the OCEL 2.0 XML writer fails on
      // its event id first, the CSV writer on its type (black-box).
      // Round FD: a relations frame without its qualifier (dropped by a
      // temporary column) fails every reference writer on it.
      minera::require_ocel_relation_column(log, "ocel:qualifier");
      if (format == "xml_standard") minera::require_ocel_relation_column(log, "ocel:eid");
      if (format == "csv" || format == "csv_objects") minera::require_ocel_relation_column(log, "ocel:type");
      // Round DT: the reference JSON and XML writers read the objects
      // frame's type (a log read from a file that lists no object has none).
      if (format != "csv" && format != "csv_objects") minera::require_ocel_object_column(log, "ocel:type");
      // Round DV: then the other writers read the relations' event id.
      minera::require_ocel_relation_column(log, "ocel:eid");
      std::string payload;
      std::string content_type;
      std::string filename;
      if (format == "json" || format == "json_standard") {
        // A download: without the classic transport markers, so the file
        // reads as the reference's read_ocel_json reads it.
        payload = minera::serialize_ocel_json(
            log, format == "json_standard" ? minera::OcelJsonFormat::kStandard
                                             : minera::OcelJsonFormat::kClassic,
            false);
        content_type = "application/json";
        filename = "ocel.json";
      } else if (format == "xml" || format == "xml_standard") {
        minera::OcelXmlExportOptions options;
        options.format = format == "xml_standard"
                             ? minera::OcelXmlFormat::kStandard
                             : minera::OcelXmlFormat::kClassic;
        if (request.has_param("include_declaration")) {
          options.include_declaration = ocel_query_bool(
              request, "include_declaration", true);
        }
        options.allow_lossy = ocel_query_bool(request, "allow_lossy", options.allow_lossy);
        payload = minera::serialize_ocel_xml(log, options);
        content_type = "application/xml";
        filename = "ocel.xml";
      } else if (format == "csv") {
        if (include_objects) {
          csv_directory.emplace("minera_ocel_csv_");
          csv_temporary = csv_directory->path();
          minera::export_ocel_csv(log, csv_temporary / "events.csv",
                                 csv_temporary / "objects.csv", csv_options.export_options);
          const auto read_csv = [&](const char* name) {
            std::ifstream input(csv_temporary / name, std::ios::binary | std::ios::ate);
            if (!input) throw std::runtime_error("cannot read OCEL CSV output");
            const auto size = input.tellg();
            if (size < 0 || static_cast<std::size_t>(size) > kMaxResponseBytes)
              throw std::invalid_argument("OCEL CSV output exceeds the response limit");
            std::string text(static_cast<std::size_t>(size), '\0');
            input.seekg(0);
            input.read(text.data(), static_cast<std::streamsize>(text.size()));
            if (!input) throw std::runtime_error("cannot read OCEL CSV output");
            return text;
          };
          const auto events = read_csv("events.csv"), objects = read_csv("objects.csv");
          cleanup_csv();
          const auto quote = minera::embedding_runtime::detail::escape_json;
          payload = "{\"family\":\"OCEL_IO_EXPORT\",\"variant\":\"CSV_PAIR\",\"events_csv\":" +
                    quote(events) + ",\"objects_csv\":" + quote(objects) + "}";
          content_type = "application/json";
          filename = "ocel_csv_pair.json";
        } else {
          payload = minera::serialize_ocel_csv(log, csv_options.export_options);
          content_type = "text/csv";
          filename = "ocel.csv";
        }
      } else {
        payload = minera::serialize_ocel_objects_csv(
            log, csv_options.export_options);
        content_type = "text/csv";
        filename = "ocel_objects.csv";
      }
      constexpr std::size_t kMaxExchangeResponseBytes = kMaxResponseBytes;
      if (payload.size() > kMaxExchangeResponseBytes)
        throw std::invalid_argument("OCEL exchange export exceeds the response limit");
      response.set_header("Content-Disposition",
                          "attachment; filename=\"" + filename + "\"");
      response.set_content(std::move(payload), content_type);
      return;
    }

    minera::Ocel log;
    if (format == "json" || format == "json_standard") {
      log = minera::parse_ocel_json(body);
    } else if (format == "xml" || format == "xml_standard") {
      minera::OcelXmlImportOptions options;
      if (request.has_param("reject_unsupported")) {
        options.reject_unsupported = ocel_query_bool(
            request, "reject_unsupported", false);
      }
      options.max_bytes = ocel_query_size(request, "max_bytes", options.max_bytes);
      log = minera::parse_ocel_xml(body, options);
    } else if (format == "csv") {
      const auto object_body = request.is_multipart_form_data()
                                   ? form_field(request, "objects")
                                   : std::string{};
      log = object_body.empty()
                ? minera::parse_ocel_csv(body, csv_options.import_options)
                : minera::parse_ocel_csv(body, object_body,
                                         csv_options.import_options);
    } else {
      throw std::invalid_argument(
          "csv_objects is an export-only format; upload csv event data");
    }
    std::string variant;
    if (format == "json") variant = "IMPORT_JSON";
    else if (format == "json_standard") variant = "IMPORT_JSON_STANDARD";
    else if (format == "xml") variant = "IMPORT_XML";
    else if (format == "xml_standard") variant = "IMPORT_XML_STANDARD";
    else variant = "IMPORT_CSV";
    response.set_content(
        std::string("{\"family\":\"OCEL_IO\",\"variant\":\"") +
            variant + "\",\"log\":" + importable_ocel_json(log) +
            (include_open_source ? ",\"open_log\":" + importable_ocel_json(
                log, minera::OcelJsonFormat::kStandard) : "") + "}",
        "application/json");
  } catch (const std::exception& error) {
    cleanup_csv();
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_discovery(const httplib::Request& request,
                           httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "variant", "compute_edges_performance", "ocpn_annotation", "ocpn_variant",
        "diagnostics_with_token_based_replay", "ocpn_disable_strict_sequence_cut",
        "ocpn_disable_fallthroughs", "ocpn_activity_attribute",
        "ocpn_object_type_attribute", "ocdfg_activity_attribute",
        "ocdfg_object_type_attribute", "ocdfg_business_hours",
        "ocdfg_business_hour_slots_json", "ocdfg_event_id_attribute",
        "ocdfg_timestamp_attribute", "ocdfg_workcalendar_json", "saw_activity_attribute",
        "saw_object_type_attribute", "include_edge_metrics",
        "ocdfg_edge_metrics_event_id_key", "ocdfg_edge_metrics_object_id_key",
        "ocdfg_edge_metrics_object_type_key", "ocdfg_edge_metrics_activity_key",
        "ocdfg_edge_metrics_timestamp_key"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL discovery parameter: " + key);
    }
    const auto variant = request.has_param("variant")
                             ? request.get_param_value("variant")
                             : std::string("ocdfg");
    if (variant != "etot" && variant != "ocdfg" && variant != "ocpn" &&
        variant != "otg" && variant != "saw") {
      throw std::invalid_argument(
          "variant expects etot, ocdfg, ocpn, otg, or saw");
    }
    if (request.has_param("ocpn_variant") && variant != "ocpn")
      throw std::invalid_argument("ocpn_variant requires the ocpn variant");
    const auto include_edge_metrics = ocel_query_bool(request, "include_edge_metrics", false);
    if (include_edge_metrics && variant != "ocdfg")
      throw std::invalid_argument("include_edge_metrics requires the ocdfg variant");
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    const auto log = include_edge_metrics ? minera::parse_ocel_json_literal_names(body)
                                         : minera::parse_ocel_json(body);
    std::string payload;
    if (variant == "etot") {
      payload = minera::etot_json(minera::discover_etot_classic(log));
    } else if (variant == "otg") {
      payload = minera::otg_json(minera::discover_otg_classic(log));
    } else if (variant == "ocpn") {
      minera::OcpnDiscoveryOptions discovery;
      // Omitted flags keep the native defaults (true), as the reference
      // OCPN discovery mines without fall-throughs or the strict sequence cut.
      discovery.disable_strict_sequence_cut = ocel_query_bool(
          request, "ocpn_disable_strict_sequence_cut",
          discovery.disable_strict_sequence_cut);
      discovery.disable_fallthroughs = ocel_query_bool(
          request, "ocpn_disable_fallthroughs", discovery.disable_fallthroughs);
      // pm4py's inductive_miner_variant ("im" or "imd"), as on the playout
      // route (round BZ).
      if (request.has_param("ocpn_variant")) {
        const auto value = request.get_param_value("ocpn_variant");
        if (value == "log" || value == "im") {
          discovery.variant = minera::OcpnInductiveVariant::kLog;
        } else if (value == "dfg" || value == "imd") {
          discovery.variant = minera::OcpnInductiveVariant::kDfg;
        } else {
          throw std::invalid_argument("ocpn_variant expects log or dfg");
        }
      }
      if (request.has_param("ocpn_annotation")) {
        const auto value = request.get_param_value("ocpn_annotation");
        if (value == "annotated" || value == "classic") {
          discovery.annotated = true;
        } else if (value == "none" || value == "wo_annotation" ||
                   value == "without") {
          discovery.annotated = false;
        } else {
          throw std::invalid_argument(
              "ocpn_annotation expects annotated or none");
        }
      }
      discovery.diagnostics_with_token_based_replay = ocel_query_bool(
          request, "diagnostics_with_token_based_replay", false);
      if (request.has_param("ocpn_activity_attribute")) {
        discovery.activity_attribute =
            request.get_param_value("ocpn_activity_attribute");
        if (discovery.activity_attribute.empty())
          throw std::invalid_argument(
              "ocpn_activity_attribute expects a non-empty value");
      }
      if (request.has_param("ocpn_object_type_attribute")) {
        discovery.object_type_attribute =
            request.get_param_value("ocpn_object_type_attribute");
        if (discovery.object_type_attribute.empty())
          throw std::invalid_argument(
              "ocpn_object_type_attribute expects a non-empty value");
      }
      payload = minera::serialize_ocpn_json(
          minera::discover_ocpn(log, discovery));
    } else if (variant == "saw") {
      minera::SawNetDiscoveryOptions options;
      if (request.has_param("saw_activity_attribute")) {
        options.activity_attribute =
            request.get_param_value("saw_activity_attribute");
        if (options.activity_attribute.empty())
          throw std::invalid_argument(
              "saw_activity_attribute expects a non-empty value");
      }
      if (request.has_param("saw_object_type_attribute")) {
        options.object_type_attribute =
            request.get_param_value("saw_object_type_attribute");
        if (options.object_type_attribute.empty())
          throw std::invalid_argument(
              "saw_object_type_attribute expects a non-empty value");
      }
      payload = minera::saw_nets_json(
          minera::discover_saw_nets(log, options));
    } else {
      minera::OcdfgDiscoveryOptions options;
      options.compute_edges_performance =
          ocel_query_bool(request, "compute_edges_performance", true);
      options.edge_performance_options =
          ocdfg_performance_options_from_request(request);
      if (request.has_param("ocdfg_activity_attribute")) {
        options.activity_attribute = trim_text(
            request.get_param_value("ocdfg_activity_attribute"));
        if (options.activity_attribute.empty())
          throw std::invalid_argument(
              "ocdfg_activity_attribute expects a non-empty value");
      }
      if (request.has_param("ocdfg_object_type_attribute")) {
        options.object_type_attribute = trim_text(
            request.get_param_value("ocdfg_object_type_attribute"));
        if (options.object_type_attribute.empty())
          throw std::invalid_argument(
              "ocdfg_object_type_attribute expects a non-empty value");
      }
      payload = minera::serialize_ocdfg_json(
          minera::discover_ocdfg_classic_with_options(log, options));
    }
    auto envelope = ocel_discovery_response(variant, std::move(payload));
    if (include_edge_metrics) {
      envelope.pop_back();
      envelope += ",\"edge_metrics\":" + ocdfg_edge_metrics_report_from_request(log, request) + '}';
    }
    response.set_content(envelope, "application/json");
  } catch (const minera::OcdfgPerformanceError& error) {
    // Round EH: the edge performance errors carry pm4py's exception type.
    response.status = 400;
    response.set_content(error_json(error.type + ": " + error.what()), "application/json");
  } catch (const std::out_of_range& error) {
    // Round EH: the discoveries' missing keys (an event without relations in
    // the OTG, a missing OC-DFG selector column) are pm4py's KeyError.
    response.status = 400;
    const std::string message = error.what();
    response.set_content(error_json(message.starts_with('\'') ? "KeyError: " + message : message),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_split(const httplib::Request& request,
                       httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "variant", "object_type", "max_objects", "max_degree_centrality",
        "include_open_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL split parameter: " + key);
    }
    const auto variant = request.has_param("variant")
                             ? request.get_param_value("variant")
                             : std::string("connected_components");
    minera::OcelSplitOptions options;
    if (variant == "connected_components" || variant == "CONNECTED_COMPONENTS") {
      options.variant = minera::OcelSplitVariant::kConnectedComponents;
    } else if (variant == "ancestors_descendants" ||
               variant == "ANCESTORS_DESCENDANTS") {
      options.variant = minera::OcelSplitVariant::kAncestorsDescendants;
    } else {
      throw std::invalid_argument(
          "variant expects connected_components or ancestors_descendants");
    }
    options.object_type = request.has_param("object_type")
                              ? request.get_param_value("object_type")
                              : std::string{};
    options.max_objects = ocel_query_size(
        request, "max_objects", std::numeric_limits<std::size_t>::max());
    if (request.has_param("max_degree_centrality")) {
      options.max_degree_centrality =
          ocel_query_number(request, "max_degree_centrality", 1.0);
    }
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    const auto result = minera::split_ocel(minera::parse_ocel_json(body), options);
    auto payload = minera::serialize_ocel_split_json(result);
    if (ocel_query_bool(request, "include_open_source", false)) {
      payload.pop_back();
      payload += ",\"open_logs\":[";
      for (std::size_t i = 0; i < result.logs.size(); ++i) {
        if (i) payload += ',';
        payload += minera::serialize_ocel_json(result.logs[i],
                                               minera::OcelJsonFormat::kStandard);
      }
      payload += "]}";
    }
    response.set_content(payload, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_enrichment(const httplib::Request& request,
                            httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "graphs", "lifecycle_qualifiers", "include_open_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL enrichment parameter: " + key);
    }
    minera::OcelEnrichmentOptions options;
    if (request.has_param("graphs")) {
      const auto values = ocel_query_list(request, "graphs");
      options.include_interaction = false;
      options.include_descendants = false;
      options.include_inheritance = false;
      options.include_cobirth = false;
      options.include_codeath = false;
      for (const auto& value : values) {
        if (value == "none" && values.size() == 1) {
          continue;
        } else if (value == "all") {
          options.include_interaction = true;
          options.include_descendants = true;
          options.include_inheritance = true;
          options.include_cobirth = true;
          options.include_codeath = true;
        } else if (value == "interaction" || value == "object_interaction_graph") {
          options.include_interaction = true;
        } else if (value == "descendants" || value == "object_descendants_graph") {
          options.include_descendants = true;
        } else if (value == "inheritance" || value == "object_inheritance_graph") {
          options.include_inheritance = true;
        } else if (value == "cobirth" || value == "object_cobirth_graph") {
          options.include_cobirth = true;
        } else if (value == "codeath" || value == "object_codeath_graph") {
          options.include_codeath = true;
        } else {
          throw std::invalid_argument(
              "graphs expects interaction, descendants, inheritance, cobirth, codeath, all, or none alone");
        }
      }
    }
    options.include_lifecycle_qualifiers = ocel_query_bool(
        request, "lifecycle_qualifiers", options.include_lifecycle_qualifiers);
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    // Round FD: so does an enrichment (see restore_ocel_relation_qualifier).
    auto enrich_source = minera::parse_ocel_json(body);
    minera::restore_ocel_relation_qualifier(enrich_source);
    const auto enriched = minera::enrich_ocel(enrich_source, options);
    auto payload = minera::serialize_ocel_enrichment_json(enriched, options);
    if (ocel_query_bool(request, "include_open_source", false)) {
      payload.pop_back();
      payload += ",\"open_log\":" + minera::serialize_ocel_json(
          enriched, minera::OcelJsonFormat::kStandard) + "}";
    }
    response.set_content(payload, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_graph(const httplib::Request& request,
                       httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {"variant"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL graph parameter: " + key);
    }
    const auto value = request.has_param("variant")
                           ? request.get_param_value("variant")
                           : std::string("interaction");
    minera::OcelEnrichmentGraph graph;
    if (value == "interaction" || value == "object_interaction_graph" ||
        value == "INTERACTION") {
      graph = minera::OcelEnrichmentGraph::kInteraction;
    } else if (value == "descendants" ||
               value == "object_descendants_graph" || value == "DESCENDANTS") {
      graph = minera::OcelEnrichmentGraph::kDescendants;
    } else if (value == "inheritance" ||
               value == "object_inheritance_graph" || value == "INHERITANCE") {
      graph = minera::OcelEnrichmentGraph::kInheritance;
    } else if (value == "cobirth" || value == "object_cobirth_graph" ||
               value == "COBIRTH") {
      graph = minera::OcelEnrichmentGraph::kCobirth;
    } else if (value == "codeath" || value == "object_codeath_graph" ||
               value == "CODEATH") {
      graph = minera::OcelEnrichmentGraph::kCodeath;
    } else {
      throw std::invalid_argument(
          "variant expects interaction, descendants, inheritance, cobirth, or codeath");
    }
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    response.set_content(
        minera::serialize_ocel_object_graph_json(
            minera::discover_ocel_object_graph(minera::parse_ocel_json(body),
                                                graph)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_event_object_graph(const httplib::Request& request,
                                    httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "variant", "include_df", "include_object_changes"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown OCEL event/object graph parameter: " + key);
    }
    if (request.has_param("variant")) {
      const auto variant = request.get_param_value("variant");
      if (variant != "heterogeneous" && variant != "HETEROGENEOUS" &&
          variant != "event_object") {
        throw std::invalid_argument(
            "variant expects heterogeneous for the event/object graph");
      }
    }
    minera::OcelHeterogeneousGraphOptions options;
    options.include_df = ocel_query_bool(request, "include_df", true);
    options.include_object_changes =
        ocel_query_bool(request, "include_object_changes", true);
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    response.set_content(
        minera::serialize_ocel_heterogeneous_graph_json(
            minera::discover_ocel_heterogeneous_graph(
                minera::parse_ocel_json(body), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_flatten(const httplib::Request& request,
                         httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "object_type", "event_activity_attribute",
        "event_timestamp_attribute"};
    const auto all_whitespace = [](std::string_view value) {
      return !value.empty() && std::all_of(
          value.begin(), value.end(), [](unsigned char character) {
            return std::isspace(character) != 0;
          });
    };
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown OCEL flatten parameter: " + key);
    }
    if (!request.has_param("object_type"))
      throw std::invalid_argument(
          "object_type is required for OCEL flattening");
    const auto object_type = request.get_param_value("object_type");
    if (object_type.empty() || all_whitespace(object_type))
      throw std::invalid_argument(
          "object_type must be a non-blank value");
    minera::OcelFlattenOptions options;
    options.object_type = object_type;
    if (request.has_param("event_activity_attribute")) {
      options.event_activity_attribute =
          request.get_param_value("event_activity_attribute");
      if (options.event_activity_attribute.empty() ||
          all_whitespace(options.event_activity_attribute))
        throw std::invalid_argument(
            "event_activity_attribute must be a non-blank value");
    }
    if (request.has_param("event_timestamp_attribute")) {
      options.event_timestamp_attribute =
          request.get_param_value("event_timestamp_attribute");
      if (options.event_timestamp_attribute.empty() ||
          all_whitespace(options.event_timestamp_attribute))
        throw std::invalid_argument(
            "event_timestamp_attribute must be a non-blank value");
    }
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    const auto log = minera::parse_ocel_json(body);
    auto flattened = minera::flatten_ocel_to_event_log(log, options);
    // Round EM: pm4py's flattened frame holds the times as datetime64[ns],
    // which pm4py.write_xes prints with their nanoseconds (a number read as
    // nanoseconds since the epoch keeps them; observed black-box). Round FE:
    // the events' time is set only where ocel:timestamp is time:timestamp.
    for (auto& trace : flattened.traces)
        for (auto& event : trace.events)
          if (!event.timestamp_attribute && !event.timestamp.empty() &&
              minera::parse_timestamp(event.timestamp)) {
            minera::EventAttribute time{"time:timestamp", event.timestamp, minera::AttributeKind::kDate};
            time.typed_value = minera::NativeDate{event.timestamp, minera::NativeDateResolution::kNanosecond};
            event.timestamp_attribute = std::move(time);
          }
    response.set_content(minera::to_xes(flattened, "ocel flatten"), "application/xml");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_playout(const httplib::Request& request,
                         httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "model", "variant", "max_bindings_per_activity", "branching_factor_transitions",
        "branching_factor_bindings", "branching_factor_activities", "max_traces", "max_states", "objects",
        "initial_marking", "final_marking",
        "objects_unique_per_trace", "event_binding", "exists_trace", "return_sequences",
        "return_traces",
        "seed", "start", "case_interval", "event_interval", "ocpn_variant",
        "double_arc_threshold", "noise_threshold", "ocpn_annotation",
        "ocpn_disable_strict_sequence_cut", "ocpn_disable_fallthroughs",
        "ocpn_activity_attribute", "ocpn_object_type_attribute",
        "include_open_source", "include_model"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL playout parameter: " + key);
    }
    const auto variant = request.has_param("variant")
                             ? request.get_param_value("variant")
                             : std::string("extensive");
    if (variant != "extensive" && variant != "EXTENSIVE")
      throw std::invalid_argument("variant expects extensive");
    const auto model = request.has_param("model")
                           ? request.get_param_value("model")
                           : std::string("ocpn");
    if (model != "ocpn" && model != "causal_net")
      throw std::invalid_argument("model expects ocpn or causal_net");
    minera::OcpnPlayoutOptions options;
    options.max_bindings_per_activity = ocel_query_size(
        request, "max_bindings_per_activity", options.max_bindings_per_activity);
    options.branching_factor_transitions = ocel_query_number(
        request, "branching_factor_transitions", options.branching_factor_transitions);
    options.branching_factor_bindings = ocel_query_number(
        request, "branching_factor_bindings", options.branching_factor_bindings);
    options.branching_factor_activities = ocel_query_number(
        request, "branching_factor_activities", options.branching_factor_activities);
    if (request.has_param("branching_factor_activities") &&
        model != "causal_net")
      throw std::invalid_argument(
          "branching_factor_activities requires model=causal_net");
    options.max_traces = ocel_query_size(request, "max_traces", options.max_traces);
    options.max_states = ocel_query_size(request, "max_states", options.max_states);
    options.seed = ocel_query_size(request, "seed", options.seed);
    options.objects = parse_ocel_playout_objects(request);
    options.initial_markings =
        parse_ocel_playout_markings(request, "initial_marking");
    options.final_markings =
        parse_ocel_playout_markings(request, "final_marking");
    options.objects_unique_per_trace = ocel_query_bool(
        request, "objects_unique_per_trace", options.objects_unique_per_trace);
    options.exists_trace = ocel_query_bool(request, "exists_trace", options.exists_trace);
    options.return_sequences = ocel_query_bool(
        request, "return_sequences", options.return_sequences);
    const auto return_traces_lookup = [&](std::string_view name) {
      return name == "return_traces" && request.has_param("return_traces")
                 ? request.get_param_value("return_traces")
                 : std::string{};
    };
    const auto return_traces_present = [&](std::string_view name) {
      return name == "return_traces" && request.has_param("return_traces");
    };
    options.return_traces = minera::parse_ocpn_playout_params(
                                return_traces_lookup, return_traces_present)
                                .return_traces;
    if (request.has_param("event_binding")) {
      const auto binding = request.get_param_value("event_binding");
      if (binding == "independent") {
        options.event_binding = minera::OcpnEventBinding::kIndependent;
      } else if (binding == "shared_activity") {
        options.event_binding = minera::OcpnEventBinding::kSharedActivity;
      } else if (binding == "synchronized") {
        options.event_binding = minera::OcpnEventBinding::kSynchronized;
      } else if (binding == "reference") {
        options.event_binding = minera::OcpnEventBinding::kReference;
      } else {
        throw std::invalid_argument(
            "event_binding expects independent, shared_activity, synchronized, or reference");
      }
    } else {
      // Without an explicit binding, run the reference playout unless the
      // request uses a control that only the native bindings understand.
      static const std::vector<std::string> native_only = {
          "branching_factor_transitions", "branching_factor_bindings",
          "branching_factor_activities", "max_states", "objects", "initial_marking",
          "final_marking", "seed", "start", "case_interval", "event_interval"};
      bool native = std::any_of(native_only.begin(), native_only.end(),
                                [&](const auto& key) { return request.has_param(key); });
      if (model == "causal_net")
        native = native || options.exists_trace || options.return_sequences ||
                 options.return_traces;
      if (!native) {
        options.event_binding = minera::OcpnEventBinding::kReference;
        if (!request.has_param("max_bindings_per_activity"))
          options.max_bindings_per_activity = 1;
      }
    }
    // pm4py's extensive OCPN playout returns every complete sequence: the
    // reference binding keeps them all unless max_traces is given (round CA).
    if (model != "causal_net" && options.event_binding == minera::OcpnEventBinding::kReference &&
        !request.has_param("max_traces"))
      options.max_traces = 0;
    options.start = ocel_query_number(request, "start", options.start);
    options.case_interval =
        ocel_query_number(request, "case_interval", options.case_interval);
    options.event_interval =
        ocel_query_number(request, "event_interval", options.event_interval);
    if (options.max_bindings_per_activity == 0 ||
        !std::isfinite(options.branching_factor_transitions) ||
        options.branching_factor_transitions < 0.0 ||
        !std::isfinite(options.branching_factor_bindings) ||
        options.branching_factor_bindings < 0.0 ||
        !std::isfinite(options.branching_factor_activities) ||
        options.branching_factor_activities < 0.0 ||
        options.max_bindings_per_activity > 100 ||
        options.branching_factor_transitions > 100 ||
        options.branching_factor_bindings > 100 ||
        options.branching_factor_activities > 100 || options.max_traces > 10000 ||
        options.max_states > 1'000'000) {
      throw std::invalid_argument(
          "OCEL playout bounds exceed the server safety limits");
    }
    constexpr std::size_t kMaxGeneratedEvents = 1'000'000;
    if (options.max_traces != 0 && options.max_bindings_per_activity != 0 &&
        options.max_traces > kMaxGeneratedEvents /
                                  options.max_bindings_per_activity) {
      throw std::invalid_argument(
          "OCEL playout event budget exceeds the server safety limit");
    }
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    minera::OcpnDiscoveryOptions discovery;
    discovery.disable_strict_sequence_cut = ocel_query_bool(
        request, "ocpn_disable_strict_sequence_cut",
        discovery.disable_strict_sequence_cut);
    discovery.disable_fallthroughs = ocel_query_bool(
        request, "ocpn_disable_fallthroughs", discovery.disable_fallthroughs);
    if (request.has_param("ocpn_variant")) {
      const auto value = request.get_param_value("ocpn_variant");
      if (value == "log" || value == "im") {
        discovery.variant = minera::OcpnInductiveVariant::kLog;
      } else if (value == "dfg" || value == "imd") {
        discovery.variant = minera::OcpnInductiveVariant::kDfg;
      } else {
        throw std::invalid_argument("ocpn_variant expects log or dfg");
      }
    }
    if (request.has_param("ocpn_annotation")) {
      const auto value = request.get_param_value("ocpn_annotation");
      if (value == "annotated" || value == "classic") {
        discovery.annotated = true;
      } else if (value == "none" || value == "wo_annotation" ||
                 value == "without") {
        discovery.annotated = false;
      } else {
        throw std::invalid_argument(
          "ocpn_annotation expects annotated or none");
      }
    }
    if (request.has_param("ocpn_activity_attribute")) {
      discovery.activity_attribute =
          request.get_param_value("ocpn_activity_attribute");
      if (discovery.activity_attribute.empty())
        throw std::invalid_argument(
            "ocpn_activity_attribute expects a non-empty value");
    }
    if (request.has_param("ocpn_object_type_attribute")) {
      discovery.object_type_attribute =
          request.get_param_value("ocpn_object_type_attribute");
      if (discovery.object_type_attribute.empty())
        throw std::invalid_argument(
            "ocpn_object_type_attribute expects a non-empty value");
    }
    discovery.double_arc_threshold = ocel_query_number(
        request, "double_arc_threshold", discovery.double_arc_threshold);
    discovery.noise_threshold =
        ocel_query_number(request, "noise_threshold", discovery.noise_threshold);
    const auto log = minera::parse_ocel_json(body);
    const bool include_open_source = ocel_query_bool(request, "include_open_source", false);
    const bool include_model = ocel_query_bool(request, "include_model", false);
    const auto publish = [&](std::string payload, const minera::Ocel& generated,
                             const std::string& discovered_model) {
      if (include_open_source || include_model) {
        payload.pop_back();
        if (include_open_source)
          payload += ",\"open_log\":" + minera::serialize_ocel_json(
              generated, minera::OcelJsonFormat::kStandard);
        if (include_model) payload += ",\"model\":" + discovered_model;
        payload += '}';
      }
      response.set_content(payload, "application/json");
    };
    if (model == "causal_net") {
      // The reference binding plays out the causal net the reference converts
      // from the mined OCPN (START_/END_<type> included); the native bindings
      // keep the log-context marker model.
      const auto causal =
          options.event_binding == minera::OcpnEventBinding::kReference
              ? minera::oc_causal_net_from_ocpn(minera::discover_ocpn(log, discovery))
              : minera::discover_oc_causal_net(log, discovery);
      const auto result = minera::oc_causal_net_extensive_playout_result(causal,
                                                                           options);
      publish(minera::serialize_oc_causal_net_playout_json(result, options.event_binding),
              result.log, include_model ? minera::serialize_oc_causal_net_json(causal) : "");
    } else {
      const auto graph = minera::discover_ocpn(log, discovery);
      const auto result = minera::ocpn_extensive_playout_result(graph, options);
      publish(minera::serialize_ocpn_playout_json(result, options.event_binding),
              result.log, include_model ? minera::serialize_ocpn_json(graph) : "");
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_features(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "variant", "feature_name_style", "interaction_graph_source",
        "object_neighbor_graph", "max_features", "include_activity_features",
        "include_timestamp_features", "include_relation_features",
        "include_event_num_rel_objs_features",
        "include_event_num_rel_objs_type_features",
        "include_endpoint_features", "include_attribute_counts",
        "include_event_start_ot_features", "include_event_end_ot_features",
        "include_interaction_features", "include_new_interactions_features",
        "include_degree_centrality_features",
        "include_all_object_features",
        "include_lifecycle_features",
        "include_lifecycle_length_features",
        "include_lifecycle_unique_activity_features",
        "include_lifecycle_duration_features",
        "include_lifecycle_activity_features",
        "include_lifecycle_wip_features",
        "include_interaction_by_type_features",
        "include_general_interaction_features",
        "include_general_descendants_features",
        "include_general_inheritance_features", "include_cobirth_features",
        "include_codeath_features",
        "include_related_events_features",
        "include_related_activities_features",
        "include_related_objects_features",
        "include_obj_con_in_graph_features",
        "include_prefix_features", "include_prefix_length_features",
        "include_prefix_timediff_features", "include_prefix_one_hot_features",
        "include_event_pointwise_features", "include_object_pointwise_features",
        "include_lifecycle_path_features",
        "ocel_features_filter_per_type",
        "numeric_event_attributes", "string_event_attributes",
        "numeric_object_attributes", "string_object_attributes"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL feature parameter: " + key);
    }
    const auto value = request.has_param("variant")
                           ? request.get_param_value("variant")
                           : std::string("events");
    minera::OcelFeatureVariant variant;
    if (value == "events" || value == "EVENTS") {
      variant = minera::OcelFeatureVariant::kEvents;
    } else if (value == "objects" || value == "OBJECTS") {
      variant = minera::OcelFeatureVariant::kObjects;
    } else if (value == "events_objects" || value == "EVENTS_OBJECTS") {
      variant = minera::OcelFeatureVariant::kEventsObjects;
    } else {
      throw std::invalid_argument(
          "variant expects events, objects, or events_objects");
    }
    minera::OcelFeatureOptions options;
    if (request.has_param("feature_name_style")) {
      const auto style = request.get_param_value("feature_name_style");
      if (style == "native") {
        options.feature_name_style = minera::OcelFeatureNameStyle::kNative;
      } else if (style == "compatibility") {
        options.feature_name_style =
            minera::OcelFeatureNameStyle::kCompatibility;
      } else {
        throw std::invalid_argument(
            "feature_name_style expects native or compatibility");
      }
      if (options.feature_name_style ==
              minera::OcelFeatureNameStyle::kCompatibility &&
          variant == minera::OcelFeatureVariant::kEventsObjects)
        throw std::invalid_argument(
            "compatibility feature names apply only to events or objects variants");
    }
    if (request.has_param("interaction_graph_source")) {
      const auto source = request.get_param_value("interaction_graph_source");
      if (source == "event_cooccurrence") {
        options.interaction_graph_source =
            minera::OcelInteractionGraphSource::kEventCooccurrence;
      } else if (source == "event_and_o2o") {
        options.interaction_graph_source =
            minera::OcelInteractionGraphSource::kEventAndO2O;
      } else {
        throw std::invalid_argument(
            "interaction_graph_source expects event_cooccurrence or event_and_o2o");
      }
    }
    if (request.has_param("object_neighbor_graph")) {
      const auto graph = request.get_param_value("object_neighbor_graph");
      if (graph == "interaction") {
        options.object_neighbor_graph =
            minera::OcelObjectNeighborGraph::kInteraction;
      } else if (graph == "cobirth") {
        options.object_neighbor_graph =
            minera::OcelObjectNeighborGraph::kCobirth;
      } else if (graph == "codeath") {
        options.object_neighbor_graph =
            minera::OcelObjectNeighborGraph::kCodeath;
      } else {
        throw std::invalid_argument(
            "object_neighbor_graph expects interaction, cobirth, or codeath");
      }
    }
    options.max_features =
        ocel_query_size(request, "max_features", options.max_features);
    if (options.max_features == 0 || options.max_features > 10000)
      throw std::invalid_argument("max_features exceeds the server safety limit");
    options.include_activity_features = ocel_query_bool(
        request, "include_activity_features", options.include_activity_features);
    options.include_timestamp_features = ocel_query_bool(
        request, "include_timestamp_features", options.include_timestamp_features);
    options.include_relation_features = ocel_query_bool(
        request, "include_relation_features", options.include_relation_features);
    if (request.has_param("include_event_num_rel_objs_features"))
      options.include_event_num_rel_objs_features = ocel_query_bool(
          request, "include_event_num_rel_objs_features", false);
    if (request.has_param("include_event_num_rel_objs_type_features"))
      options.include_event_num_rel_objs_type_features = ocel_query_bool(
          request, "include_event_num_rel_objs_type_features", false);
    options.include_endpoint_features = ocel_query_bool(
        request, "include_endpoint_features", options.include_endpoint_features);
    if (request.has_param("include_event_start_ot_features"))
      options.include_event_start_ot_features = ocel_query_bool(
          request, "include_event_start_ot_features", false);
    if (request.has_param("include_event_end_ot_features"))
      options.include_event_end_ot_features = ocel_query_bool(
          request, "include_event_end_ot_features", false);
    options.include_attribute_counts = ocel_query_bool(
        request, "include_attribute_counts", options.include_attribute_counts);
    options.include_interaction_features = ocel_query_bool(
        request, "include_interaction_features", options.include_interaction_features);
    if (request.has_param("include_new_interactions_features"))
      options.include_new_interactions_features = ocel_query_bool(
          request, "include_new_interactions_features", false);
    if (request.has_param("include_degree_centrality_features")) {
      options.include_degree_centrality_features = ocel_query_bool(
          request, "include_degree_centrality_features", false);
    }
    if (request.has_param("include_all_object_features")) {
      options.include_all_object_features = ocel_query_bool(
          request, "include_all_object_features", false);
    }
    if (request.has_param("include_interaction_by_type_features"))
      options.include_interaction_by_type_features = ocel_query_bool(
          request, "include_interaction_by_type_features", false);
    if (request.has_param("include_general_interaction_features"))
      options.include_general_interaction_features = ocel_query_bool(
          request, "include_general_interaction_features", false);
    if (request.has_param("include_general_descendants_features"))
      options.include_general_descendants_features = ocel_query_bool(
          request, "include_general_descendants_features", false);
    if (request.has_param("include_general_inheritance_features"))
      options.include_general_inheritance_features = ocel_query_bool(
          request, "include_general_inheritance_features", false);
    if (request.has_param("include_cobirth_features"))
      options.include_cobirth_features = ocel_query_bool(
          request, "include_cobirth_features", false);
    if (request.has_param("include_codeath_features"))
      options.include_codeath_features = ocel_query_bool(
          request, "include_codeath_features", false);
    if (request.has_param("include_lifecycle_features"))
      options.include_lifecycle_features = ocel_query_bool(
          request, "include_lifecycle_features", true);
    if (request.has_param("include_lifecycle_length_features"))
      options.include_lifecycle_length_features = ocel_query_bool(
          request, "include_lifecycle_length_features", true);
    if (request.has_param("include_lifecycle_unique_activity_features"))
      options.include_lifecycle_unique_activity_features = ocel_query_bool(
          request, "include_lifecycle_unique_activity_features", true);
    if (request.has_param("include_lifecycle_duration_features"))
      options.include_lifecycle_duration_features = ocel_query_bool(
          request, "include_lifecycle_duration_features", true);
    if (request.has_param("include_lifecycle_activity_features"))
      options.include_lifecycle_activity_features = ocel_query_bool(
          request, "include_lifecycle_activity_features", true);
    if (request.has_param("include_lifecycle_path_features"))
      options.include_lifecycle_path_features = ocel_query_bool(
          request, "include_lifecycle_path_features", false);
    if (request.has_param("include_lifecycle_wip_features"))
      options.include_lifecycle_wip_features = ocel_query_bool(
          request, "include_lifecycle_wip_features", false);
    options.include_related_events_features = ocel_query_bool(
        request, "include_related_events_features",
        options.include_related_events_features);
    options.include_related_activities_features = ocel_query_bool(
        request, "include_related_activities_features",
        options.include_related_activities_features);
    options.include_related_objects_features = ocel_query_bool(
        request, "include_related_objects_features",
        options.include_related_objects_features);
    options.include_obj_con_in_graph_features = ocel_query_bool(
        request, "include_obj_con_in_graph_features",
        options.include_obj_con_in_graph_features);
    options.include_prefix_features = ocel_query_bool(
        request, "include_prefix_features", options.include_prefix_features);
    if (request.has_param("include_prefix_length_features"))
      options.include_prefix_length_features = ocel_query_bool(
          request, "include_prefix_length_features", false);
    if (request.has_param("include_prefix_timediff_features"))
      options.include_prefix_timediff_features = ocel_query_bool(
          request, "include_prefix_timediff_features", false);
    if (request.has_param("include_prefix_one_hot_features"))
      options.include_prefix_one_hot_features = ocel_query_bool(
          request, "include_prefix_one_hot_features", false);
    if (request.has_param("include_event_pointwise_features"))
      options.include_event_pointwise_features = ocel_query_bool(
          request, "include_event_pointwise_features", false);
    if (request.has_param("include_object_pointwise_features"))
      options.include_object_pointwise_features = ocel_query_bool(
          request, "include_object_pointwise_features", false);
    const auto object_only_control_supplied =
        request.has_param("include_related_events_features") ||
        request.has_param("include_related_activities_features") ||
        request.has_param("include_obj_con_in_graph_features") ||
        request.has_param("include_lifecycle_features") ||
        request.has_param("include_lifecycle_length_features") ||
        request.has_param("include_lifecycle_unique_activity_features") ||
        request.has_param("include_lifecycle_duration_features") ||
        request.has_param("include_lifecycle_activity_features") ||
        request.has_param("include_lifecycle_wip_features") ||
        request.has_param("include_lifecycle_path_features");
    const auto related_object_control_supplied =
        request.has_param("include_related_objects_features");
    const auto event_control_supplied =
        request.has_param("include_event_num_rel_objs_features") ||
        request.has_param("include_event_num_rel_objs_type_features") ||
        request.has_param("include_event_start_ot_features") ||
        request.has_param("include_event_end_ot_features") ||
        request.has_param("include_new_interactions_features");
    const auto related_object_event_context =
        options.include_related_objects_features &&
        variant == minera::OcelFeatureVariant::kEvents;
    const auto degree_control_supplied =
        request.has_param("include_degree_centrality_features");
    const auto all_object_control_supplied =
        request.has_param("include_all_object_features");
    const auto object_graph_control_supplied =
        request.has_param("include_interaction_by_type_features") ||
        request.has_param("include_general_interaction_features") ||
        request.has_param("include_general_descendants_features") ||
        request.has_param("include_general_inheritance_features") ||
        request.has_param("include_cobirth_features") ||
        request.has_param("include_codeath_features");
    const auto interaction_graph_source_supplied =
        request.has_param("interaction_graph_source");
    const auto object_neighbor_graph_supplied =
        request.has_param("object_neighbor_graph");
    if (all_object_control_supplied &&
        variant != minera::OcelFeatureVariant::kObjects)
      throw std::invalid_argument(
          "all-object features apply only to the objects variant");
    if (degree_control_supplied && variant != minera::OcelFeatureVariant::kObjects &&
        !related_object_event_context)
      throw std::invalid_argument(
          "degree centrality features apply only to the objects variant");
    if (object_graph_control_supplied &&
        variant != minera::OcelFeatureVariant::kObjects &&
        !related_object_event_context)
      throw std::invalid_argument(
          "object graph feature controls apply only to the objects variant");
    if (object_neighbor_graph_supplied &&
        variant != minera::OcelFeatureVariant::kObjects &&
        !related_object_event_context)
      throw std::invalid_argument(
          "neighbor graph selection applies only to the objects variant");
    if (object_neighbor_graph_supplied &&
        !options.include_obj_con_in_graph_features)
      throw std::invalid_argument(
          "object_neighbor_graph requires include_obj_con_in_graph_features");
    if (interaction_graph_source_supplied &&
        variant != minera::OcelFeatureVariant::kObjects &&
        !related_object_event_context)
      throw std::invalid_argument(
          "interaction graph source applies only to the objects variant");
    if (object_only_control_supplied &&
        variant != minera::OcelFeatureVariant::kObjects &&
        !related_object_event_context)
      throw std::invalid_argument(
          "related-event, neighbor, and lifecycle metric options apply only to the objects variant");
    if (related_object_control_supplied &&
        variant != minera::OcelFeatureVariant::kEvents)
      throw std::invalid_argument(
          "related-object features apply only to the events variant");
    if (event_control_supplied && variant != minera::OcelFeatureVariant::kEvents)
      throw std::invalid_argument(
          "independent event feature controls apply only to the events variant");
    const auto prefix_control_supplied =
        request.has_param("include_prefix_features") ||
        request.has_param("include_prefix_length_features") ||
        request.has_param("include_prefix_timediff_features") ||
        request.has_param("include_prefix_one_hot_features");
    const auto pointwise_control_supplied =
        request.has_param("include_event_pointwise_features") ||
        request.has_param("include_object_pointwise_features");
    if (prefix_control_supplied && variant != minera::OcelFeatureVariant::kEventsObjects)
      throw std::invalid_argument(
          "prefix features apply only to the events_objects variant");
    if (pointwise_control_supplied &&
        variant != minera::OcelFeatureVariant::kEventsObjects)
      throw std::invalid_argument(
          "pointwise features apply only to the events_objects variant");
    options.numeric_event_attributes =
        ocel_query_list(request, "numeric_event_attributes");
    options.string_event_attributes =
        ocel_query_list(request, "string_event_attributes");
    options.numeric_object_attributes =
        ocel_query_list(request, "numeric_object_attributes");
    options.string_object_attributes =
        ocel_query_list(request, "string_object_attributes");
    if (request.has_param("ocel_features_filter_per_type")) {
      options.filter_per_type =
          request.get_param_value("ocel_features_filter_per_type");
    }
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    response.set_content(minera::serialize_ocel_features_json(
                             minera::extract_ocel_features(
                                 minera::parse_ocel_json(body), variant, options)),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_statistics(const httplib::Request& request,
                            httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "variant", "prefilter", "business_hours", "business_hour_slots"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL statistics parameter: " + key);
    }
    const auto value = request.has_param("variant")
                           ? request.get_param_value("variant")
                           : std::string("object_type_activities");
    minera::OcelStatisticsVariant variant;
    const auto prefilter_value = request.has_param("prefilter")
                                     ? request.get_param_value("prefilter")
                                     : std::string("none");
    if (prefilter_value != "none" && prefilter_value != "start" &&
        prefilter_value != "end")
      throw std::invalid_argument("prefilter expects none, start, or end");
    const auto prefilter = prefilter_value == "start"
                               ? minera::OcelAssociationPrefilter::kStart
                               : prefilter_value == "end"
                                     ? minera::OcelAssociationPrefilter::kEnd
                                     : minera::OcelAssociationPrefilter::kNone;
    const bool business_hours =
        request.has_param("business_hours")
            ? ocel_query_bool(request, "business_hours", false)
            : false;
    const auto business_hour_slots = ocel_business_hour_slots(request);
    if ((business_hours || !business_hour_slots.empty()) &&
        value != "edge_associations" && value != "EDGE_ASSOCIATIONS")
      throw std::invalid_argument(
          "business-hour options apply only to edge_associations");
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    const auto log = minera::parse_ocel_json(body);
    if (value == "object_type_activities" ||
        value == "OBJECT_TYPE_ACTIVITIES") {
      if (prefilter != minera::OcelAssociationPrefilter::kNone)
        throw std::invalid_argument(
            "prefilter applies only to association statistics");
      variant = minera::OcelStatisticsVariant::kObjectTypeActivities;
      response.set_content(minera::serialize_ocel_statistics_json(log, variant),
                           "application/json");
    } else if (value == "objects_ot_count" || value == "OBJECTS_OT_COUNT") {
      if (prefilter != minera::OcelAssociationPrefilter::kNone)
        throw std::invalid_argument(
            "prefilter applies only to association statistics");
      variant = minera::OcelStatisticsVariant::kObjectsOtCount;
      response.set_content(minera::serialize_ocel_statistics_json(log, variant),
                           "application/json");
    } else if (value == "activity_associations" ||
               value == "ACTIVITY_ASSOCIATIONS") {
      response.set_content(
          minera::serialize_ocel_statistics_json(
              minera::activity_associations(log, prefilter)),
          "application/json");
    } else if (value == "object_type_activity_associations" ||
               value == "OBJECT_TYPE_ACTIVITY_ASSOCIATIONS") {
      response.set_content(
          minera::serialize_ocel_statistics_json(
              minera::object_type_activity_associations(log, prefilter)),
          "application/json");
    } else if (value == "edge_associations" || value == "EDGE_ASSOCIATIONS") {
      if (prefilter != minera::OcelAssociationPrefilter::kNone)
        throw std::invalid_argument(
            "prefilter applies only to association statistics");
      minera::OcelEdgeAssociationOptions edge_options;
      edge_options.use_business_hours = business_hours;
      edge_options.business_hour_slots = business_hour_slots;
      // Round EL: naming business_hours asks for the reference's edge
      // performance, which raises on a raw time column.
      edge_options.measure_raw_times = request.has_param("business_hours");
      response.set_content(
          minera::serialize_ocel_statistics_json(
              minera::edge_associations(log, edge_options)),
          "application/json");
    } else {
      throw std::invalid_argument(
          "variant expects object_type_activities, objects_ot_count, activity_associations, object_type_activity_associations, or edge_associations");
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_description(const httplib::Request& request,
                             httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {"variant",
                                                  "include_timestamps"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown OCEL description parameter: " +
                                    key);
    }
    const auto raw_variant = lower_ascii(
        request.has_param("variant") ? request.get_param_value("variant")
                                      : std::string("variant1"));
    minera::OcelDescriptionVariant variant;
    if (raw_variant == "variant1" || raw_variant == "text" ||
        raw_variant == "variant_1") {
      variant = minera::OcelDescriptionVariant::kVariant1;
    } else if (raw_variant == "variant2" || raw_variant == "tuples" ||
               raw_variant == "variant_2") {
      variant = minera::OcelDescriptionVariant::kVariant2;
    } else {
      throw std::invalid_argument(
          "variant expects variant1 or variant2");
    }
    minera::OcelDescriptionOptions options;
    options.include_timestamps = request.has_param("include_timestamps")
                                     ? ocel_query_bool(request,
                                                       "include_timestamps", true)
                                     : true;
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing OCEL JSON body");
    const auto log = minera::parse_ocel_json(body);
    response.set_content(
        minera::serialize_ocel_description_json(log, variant, options),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_ocel_conformance(const httplib::Request& request,
                             httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "variant", "alpha", "beta", "gamma", "delta", "etot_theta",
        "otg_theta", "otg_theta_interaction", "otg_theta_descendants",
        "otg_theta_inheritance", "otg_theta_cobirth", "otg_theta_codeath",
        "ocdfg_theta_activity", "ocdfg_theta_flow", "real",
        "real_graph_kind", "ocdfg_activity_attribute",
        "ocdfg_object_type_attribute"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown OCEL conformance parameter: " + key);
    }
    const auto real_mode = request.has_param("real")
                               ? lower_ascii(request.get_param_value("real"))
                               : std::string("ocel");
    if (real_mode != "ocel" && real_mode != "graph") {
      throw std::invalid_argument("real expects ocel or graph");
    }
    const auto requested_graph_kind = request.has_param("real_graph_kind")
                                          ? lower_ascii(request.get_param_value(
                                                "real_graph_kind"))
                                          : std::string{};
    const auto variant = request.has_param("variant")
                             ? request.get_param_value("variant")
                             : (real_mode == "graph" &&
                                        !requested_graph_kind.empty()
                                    ? requested_graph_kind
                                    : std::string("ocdfg"));
    if (variant != "etot" && variant != "ocdfg" && variant != "otg") {
      throw std::invalid_argument("variant expects etot, ocdfg, or otg");
    }
    const auto real_graph_kind = requested_graph_kind.empty()
                                     ? variant
                                     : requested_graph_kind;
    if (real_graph_kind != "etot" && real_graph_kind != "ocdfg" &&
        real_graph_kind != "otg") {
      throw std::invalid_argument(
          "real_graph_kind expects etot, ocdfg, or otg");
    }
    if (real_mode == "ocel" && request.has_param("real_graph_kind")) {
      throw std::invalid_argument(
          "real_graph_kind requires real=graph");
    }
    if (real_mode == "graph" && real_graph_kind != variant) {
      throw std::invalid_argument(
          "real_graph_kind must match the conformance variant");
    }
    if (!request.is_multipart_form_data()) {
      throw std::invalid_argument(
          "OCEL conformance requires multipart fields log or real_graph and normative");
    }
    reject_unread_multipart_parts(request, real_mode == "graph" ? "real_graph" : "log", {"normative"});
    const auto real_body = form_field(
        request, real_mode == "graph" ? "real_graph" : "log");
    const auto normative_body = form_field(request, "normative");
    if (real_body.empty() || normative_body.empty()) {
      throw std::invalid_argument(
          "OCEL conformance requires multipart fields log or real_graph and normative");
    }
    std::optional<minera::Ocel> real_ocel;
    if (real_mode == "ocel") real_ocel = minera::parse_ocel_json(real_body);
    std::optional<minera::Ocel> normative_ocel;
    const auto normative_log = [&]() -> const minera::Ocel& {
      if (!normative_ocel) normative_ocel = minera::parse_ocel_json(normative_body);
      return *normative_ocel;
    };
    const auto alpha = ocel_conformance_query_number(request, "alpha", 1.0);
    const auto beta = ocel_conformance_query_number(request, "beta", 1.0);
    const auto gamma = ocel_conformance_query_number(request, "gamma", 1.0);
    std::string payload;
    if (variant == "etot") {
      minera::EtotConformanceOptions options;
      options.alpha = alpha;
      options.beta = beta;
      options.gamma = gamma;
      options.theta_relative =
          ocel_conformance_query_number(request, "etot_theta", options.theta_relative);
      std::optional<minera::EtotGraph> real_graph;
      if (real_mode == "graph")
        real_graph = minera::parse_etot_json(real_body);
      std::optional<minera::EtotGraph> graph;
      try {
        graph = minera::parse_etot_json(normative_body);
      } catch (const std::exception&) {
        // Multipart normative inputs may also be regular OCEL documents.
      }
      if (real_graph) {
        if (graph) {
          payload = minera::etot_conformance_json(
              minera::compare_etot(*real_graph, *graph, options));
        } else {
          payload = minera::etot_conformance_json(minera::compare_etot(
              *real_graph, minera::discover_etot_classic(normative_log()),
              options));
        }
      } else if (graph) {
        payload = minera::etot_conformance_json(
            minera::compare_etot(*real_ocel, *graph, options));
      } else {
        payload = minera::etot_conformance_json(minera::compare_etot(
            minera::discover_etot_classic(*real_ocel),
            minera::discover_etot_classic(normative_log()), options));
      }
    } else if (variant == "otg") {
      minera::OtgConformanceOptions options;
      options.alpha = alpha;
      options.beta = beta;
      options.gamma = gamma;
      options.theta =
          ocel_conformance_query_number(request, "otg_theta", options.theta);
      const std::array<std::pair<std::string_view, std::string_view>, 5>
          relation_thresholds = {{
              {"otg_theta_interaction", "object_interaction"},
              {"otg_theta_descendants", "object_descendants"},
              {"otg_theta_inheritance", "object_inheritance"},
              {"otg_theta_cobirth", "object_cobirth"},
              {"otg_theta_codeath", "object_codeath"},
          }};
      for (const auto& [parameter, relation] : relation_thresholds) {
        if (request.has_param(std::string(parameter))) {
          options.theta_by_relation[std::string(relation)] =
              ocel_conformance_query_number(request, parameter, options.theta);
        }
      }
      std::optional<minera::OtgGraph> real_graph;
      if (real_mode == "graph")
        real_graph = minera::parse_otg_json(real_body);
      std::optional<minera::OtgGraph> graph;
      try {
        graph = minera::parse_otg_json(normative_body);
      } catch (const std::exception&) {
        // Multipart normative inputs may also be regular OCEL documents.
      }
      if (real_graph) {
        if (graph) {
          payload = minera::otg_conformance_json(
              minera::compare_otg(*real_graph, *graph, options));
        } else {
          payload = minera::otg_conformance_json(minera::compare_otg(
              *real_graph, minera::discover_otg_classic(normative_log()),
              options));
        }
      } else if (graph) {
        payload = minera::otg_conformance_json(
            minera::compare_otg(*real_ocel, *graph, options));
      } else {
        payload = minera::otg_conformance_json(minera::compare_otg(
            minera::discover_otg_classic(*real_ocel),
            minera::discover_otg_classic(normative_log()), options));
      }
    } else {
      minera::OcdfgConformanceOptions options;
      options.alpha = alpha;
      options.beta = beta;
      options.gamma = gamma;
      options.delta = ocel_conformance_query_number(request, "delta", options.delta);
      options.theta_activity = ocel_conformance_query_number(
          request, "ocdfg_theta_activity", options.theta_activity);
      options.theta_flow =
          ocel_conformance_query_number(request, "ocdfg_theta_flow", options.theta_flow);
      if (request.has_param("ocdfg_activity_attribute")) {
        options.activity_attribute =
            trim_text(request.get_param_value("ocdfg_activity_attribute"));
        if (options.activity_attribute.empty())
          throw std::invalid_argument(
              "ocdfg_activity_attribute expects a non-empty value");
      }
      if (request.has_param("ocdfg_object_type_attribute")) {
        options.object_type_attribute =
            trim_text(
                request.get_param_value("ocdfg_object_type_attribute"));
        if (options.object_type_attribute.empty())
          throw std::invalid_argument(
              "ocdfg_object_type_attribute expects a non-empty value");
      }
      std::optional<minera::OcdfgGraph> real_graph;
      if (real_mode == "graph")
        real_graph = minera::parse_ocdfg_json(real_body);
      std::optional<minera::OcdfgGraph> graph;
      try {
        graph = minera::parse_ocdfg_json(normative_body);
      } catch (const std::exception&) {
        // Multipart normative inputs may also be regular OCEL documents.
      }
      if (real_graph) {
        if (graph) {
          payload = minera::ocdfg_conformance_json(
              minera::compare_ocdfg(*real_graph, *graph, options));
        } else {
          minera::OcdfgDiscoveryOptions discovery;
          // Round EI: a time column of None fails the edge performance pm4py
          // always measures (see compare_ocdfg).
          discovery.compute_edges_performance =
              normative_log().none_event_times || minera::ocel_raw_event_times(normative_log());
          discovery.activity_attribute = options.activity_attribute;
          discovery.object_type_attribute = options.object_type_attribute;
          payload = minera::ocdfg_conformance_json(minera::compare_ocdfg(
              *real_graph,
              minera::discover_ocdfg_classic_with_options(normative_log(),
                                                          discovery),
              options));
        }
      } else if (graph) {
        payload = minera::ocdfg_conformance_json(
            minera::compare_ocdfg(*real_ocel, *graph, options));
      } else {
        minera::OcdfgDiscoveryOptions discovery;
        discovery.activity_attribute = options.activity_attribute;
        discovery.object_type_attribute = options.object_type_attribute;
        // Round EI: a time column of None fails the edge performance pm4py
        // always measures (see compare_ocdfg), the real log first.
        discovery.compute_edges_performance = real_ocel->none_event_times || minera::ocel_raw_event_times(*real_ocel);
        const auto real_ocdfg = minera::discover_ocdfg_classic_with_options(*real_ocel, discovery);
        discovery.compute_edges_performance =
              normative_log().none_event_times || minera::ocel_raw_event_times(normative_log());
        payload = minera::ocdfg_conformance_json(minera::compare_ocdfg(
            real_ocdfg,
            minera::discover_ocdfg_classic_with_options(normative_log(),
                                                        discovery),
            options));
      }
    }
    response.set_content(ocel_conformance_response(variant, std::move(payload)),
                         "application/json");
  } catch (const minera::OcdfgPerformanceError& error) {
    // Round EI: the OC-DFG's edge performance errors carry pm4py's type.
    response.status = 400;
    response.set_content(error_json(error.type + ": " + error.what()), "application/json");
  } catch (const std::out_of_range& error) {
    // Round EI: the OTG discovered from a log with an event without
    // relations raises pm4py's KeyError here too, as on the discovery route.
    response.status = 400;
    const std::string message = error.what();
    response.set_content(error_json(message.starts_with('\'') ? "KeyError: " + message : message),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

#include "otg_threshold_route.hpp"

// Checks the most recently mined log against a user-supplied model â€” a PNML
// workflow net, a BPMN 2.0 process, or a PTML process tree, told apart by the
// document's root element (multipart field `model`, or the raw body). The imported net joins
// the cached session under the id "imported", so POST /api/align?miner=imported
// can align against it on demand like any discovered model; the session's
// registry is extended with the net's activities so ids stay resolvable.
bool discovery_model_requested(const httplib::Request& request,
                               const MinedSession& session) {
  if (request.has_param("source_id") && request.get_param_value("source_id") !=
      std::to_string(session.query_source_id))
    throw std::invalid_argument("the source log changed; refresh the discovery source");
  if (!request.has_param("include_pnml")) return false;
  const auto value = request.get_param_value("include_pnml");
  if (value != "true" && value != "false")
    throw std::invalid_argument("include_pnml must be true or false");
  if (value == "false") return false;
  if (!request.has_param("source_id"))
    throw std::invalid_argument("source_id is required for a discovery model");
  return true;
}

std::string discovery_model_json(std::string result_json,
                                 const minera::PetriNet& net,
                                 const minera::WorkflowMarkings& markings,
                                 const MinedSession& session,
                                 bool computed) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  return "{\"family\":\"DISCOVERY_MODEL\",\"source_id\":" +
         quote(std::to_string(session.query_source_id)) + ",\"result\":" +
         result_json + ",\"pnml\":" + (computed
             ? quote(minera::to_pnml(net, markings.initial, markings.final, "discovered"))
             : std::string("null")) + '}';
}

// Independent statistical and causal DFG discovery on the cached source.
// include_traces=false leaves the "traces" array out of a discovery route's
// analysis result; absent or true keeps the complete result.
bool analysis_include_traces(const httplib::Request& request) {
  if (!request.has_param("include_traces")) return true;
  const auto value = request.get_param_value("include_traces");
  if (value == "true") return true;
  if (value == "false") return false;
  throw std::invalid_argument("include_traces expects true or false");
}

void handle_dfg_discovery(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no mined log; mine a log first"), "application/json"); return; }
    if (!request.has_param("source_id") || request.get_param_value("source_id") != std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; refresh the DFG discovery source");
    static const std::set<std::string> allowed = {"source_id", "dfg_statistical_variants", "dfg_causal_variants", "dfg_window", "dfg_keep_once_per_case", "dfg_activity_attribute", "dfg_timestamp_attribute", "dfg_start_timestamp_attribute", "dfg_performance_aggregation", "dfg_business_hours", "dfg_business_hour_slots", "dfg_case_attributes", "dfg_case_attributes_json", "dfg_return_node_attributes", "include_traces"};
    for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown DFG discovery parameter: " + key); }
    const auto lookup = [&](std::string_view name) { return request.has_param(std::string(name)) ? request.get_param_value(std::string(name)) : std::string{}; };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    const auto params = minera::parse_mine_params(lookup, present);
    if (params.dfg_statistical_variants.empty() && params.dfg_causal_variants.empty()) throw std::invalid_argument("select at least one statistical or causal DFG variant");
    auto graph = minera::discover_directly_follows_graph(require_prepared_log(*session));
    register_activity_selector_values(graph, require_prepared_log(*session), params.dfg_statistics.activity_attribute);
    const auto variants = analyze_dfg_variants(require_prepared_log(*session), params.dfg_statistical_variants, params.dfg_causal_variants, dfg_statistics_for_source(params.dfg_statistics, session->active_source.get()));
    for (const auto& activity : minera::dfg_variant_activities(variants)) graph.ensure_activity(activity);
    std::optional<minera::OmitAnalysisTraces> omit_traces(std::in_place, !analysis_include_traces(request));
    const auto frame_dfg_order = session_frame_dfg_order(session->active_source.get(), require_prepared_log(*session));
    const auto result = minera::analysis_json(
      /* dataset */ session->dataset,
      /* event_log */ require_prepared_log(*session),
      /* graph */ frame_dfg_order ? minera::frame_dfg_graph(graph, require_prepared_log(*session), *frame_dfg_order)
                                  : graph,
      /* tree */ nullptr,
      /* net */ nullptr,
      /* heuristics */ nullptr,
      /* conformance */ nullptr,
      /* performance */ nullptr,
      /* resources */ nullptr,
      /* variant_durations */ nullptr,
      /* eventually_follows */ nullptr,
      /* decisions */ nullptr,
      /* petri_decoration */ nullptr,
      /* spectrum */ nullptr,
      /* inductive_net */ nullptr,
      /* inductive_decoration */ nullptr,
      /* heuristic_petri */ nullptr,
      /* heuristic_decoration */ nullptr,
      /* temporal_profile */ nullptr,
      /* minimum_self_distances */ nullptr,
      /* transition_system */ nullptr,
      /* powl */ nullptr,
      /* powl_petri */ nullptr,
      /* powl_decoration */ nullptr,
      /* log_skeleton */ nullptr,
      /* log_skeleton_conformance */ nullptr,
      /* declare */ nullptr,
      /* declare_conformance */ nullptr,
      /* footprints */ nullptr,
      /* dfg_variants */ &variants,
      /* correlation_mining */ nullptr,
      /* batch_discovery */ nullptr,
      /* dfg_alignment */ nullptr,
      /* edit_distance */ nullptr,
      /* edit_anti */ false,
      /* dfg_projection */ nullptr,
      /* dfg_projected_log */ nullptr,
      /* edit_projected_log */ nullptr,
      /* process_tree_alignment */ nullptr,
      /* decomposed_alignment */ nullptr,
      /* petri_anti_alignment */ nullptr,
      /* petri_multi_alignment */ nullptr,
      /* reduced_process_tree */ nullptr,
      /* reduced_trace_index */ 0,
      /* evaluation */ nullptr,
      /* earth_movers_distance */ nullptr,
      /* interval_event_overlap_counts */ nullptr,
      /* case_overlap_counts */ nullptr,
      /* concurrent_activity_overlap */ nullptr,
      /* decision_tables */ nullptr,
      /* minimum_self_distance_variant */ params.minimum_self_distance.variant,
      /* typed_edit_distance */ nullptr);
    omit_traces.reset();
    const auto quote = minera::embedding_runtime::detail::escape_json;
    const auto list = [&](const std::vector<std::string>& names) { std::string value = "["; for (std::size_t i = 0; i < names.size(); ++i) { if (i) value += ','; value += quote(names[i]); } return value + ']'; };
    response.set_content("{\"family\":\"DFG_DISCOVERY\",\"source_id\":" + quote(std::to_string(session->query_source_id)) + ",\"dataset\":" + quote(session->dataset) +
      ",\"source\":{\"case_count\":" + std::to_string(require_prepared_log(*session).trace_count()) + ",\"event_count\":" + std::to_string(require_prepared_log(*session).event_count()) + "},\"input_origin\":\"cached_source_log\",\"statistical_variants\":" + list(params.dfg_statistical_variants) + ",\"causal_variants\":" + list(params.dfg_causal_variants) + ",\"result\":" + result + '}', "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

// pm4py's correlation miner on /api/analyze-behavior's inputs keyed
// otherwise than concept:name (round HJ, observed black-box): the route's
// inputs are the upload's frame (read_xes' DataFrame, format_dataframe's of
// a CSV) and convert_to_event_log of it, so every adapter reads the frame's
// cells, not read_xes' legacy objects. An XES upload's column holds them as
// pandas types it (xes_frame_activity_column: an int column beside a float or
// a gap float64, dates UTC Timestamps in a datetime64 column and
// datetime.datetime objects with their own offsets in an object column, a
// gap NaN, NaT or None; each NaN of a float64 column its own float, one
// shared NaN in a text or object column), a CSV upload's as /api/mine reads
// them (correlation_event_objects). convert_to_event_log keeps a gap's object
// on its event, so no event lacks the key. The log and stream adapters walk
// that EventLog (classic_split keeps the gaps), the frame adapters the
// DataFrame (classic_split drops their rows). Null where the key reads text
// alone and none of it blank (the text contract), or the input's events do
// not pair with the frame's.
std::size_t lazy_row_count(const minera::LazyEventTable& lazy) {
  if (const auto count = lazy.row_count()) return *count;
  std::size_t count = 0;
  lazy.scan([&](const minera::LazyEventTable::Row&) { ++count; });
  return count;
}

std::shared_ptr<const minera::CorrelationKeyObjects> behavior_correlation_key_objects(
    const MinedSession& session, std::string_view adapter, const std::string& key, const minera::EventDataView& view) {
  if (!session.active_source || key.empty() || key == "concept:name" || key == "activity") return nullptr;
  const auto& source = *session.active_source;
  const auto& format = source.file().format;
  if (format != "xes" && format != "csv") return nullptr;
  const auto& log = source.checked_log();
  auto out = std::make_shared<minera::CorrelationKeyObjects>();
  out->key = key;
  out->legacy = adapter == "log" || adapter == "stream";
  const auto log_view = view.kind() == minera::EventDataKind::kEventLog;
  if (log_view && view.log() != &log) return nullptr;
  const auto input_size = log_view ? log.event_count()
                          : view.kind() == minera::EventDataKind::kEventStream ? view.stream()->events.size()
                          : view.kind() == minera::EventDataKind::kEventTable ? view.table()->rows.size()
                                                                              : lazy_row_count(*view.lazy_table());
  // A key the frame has no column for: every event of the EventLog lacks it
  // (KeyError for the key), the frame's column selection fails.
  const bool has_column = format == "xes"
      ? std::find(source.checked_table().columns.begin(), source.checked_table().columns.end(), key) !=
            source.checked_table().columns.end()
      : log.dataframe_columns && csv_frame_column(*log.dataframe_columns, key).has_value();
  if (!has_column) {
    if (out->legacy) out->objects.assign(input_size, minera::CorrelationKeyObject{minera::CorrelationKeyObject::State::kAbsent});
    else out->missing_column = true;
    return out;
  }
  if (format == "xes") {
    // The table's rows are the frame's (file order); the log's events name
    // theirs (representative_row_ordinals).
    const auto& table = source.checked_table();
    const auto column = minera::detail::xes_frame_activity_column(table, key, false);
    if (!column) return nullptr;
    bool needed = column->typed;
    for (const auto& cell : column->cells) needed = needed || cell.missing || correlation_blank_text(cell.value);
    if (!needed) return nullptr;
    const bool own_nan = column->dtype == minera::detail::XesFrameDtype::kFloat ||
                         column->dtype == minera::detail::XesFrameDtype::kNaNFloat;
    std::vector<minera::CorrelationKeyObject> rows;
    rows.reserve(column->cells.size());
    std::size_t fresh = 0;
    for (const auto& cell : column->cells) {
      minera::CorrelationKeyObject object;
      if (cell.nat) {
        object.nat = true;
      } else {
        object.value = cell.value;
        object.py_datetime = cell.type == "datetime.datetime";
        if (own_nan && cell.value.kind == minera::python::Scalar::Kind::kFloat && std::isnan(cell.value.real))
          object.object = ++fresh;
      }
      rows.push_back(std::move(object));
    }
    if (!log_view) {
      if (input_size != rows.size()) return nullptr;
      out->objects = std::move(rows);
      return out;
    }
    const auto& representatives = source.representative_row_ordinals();
    if (representatives.size() != log.traces.size()) return nullptr;
    for (std::size_t t = 0; t < log.traces.size(); ++t) {
      if (representatives[t].size() != log.traces[t].events.size()) return nullptr;
      for (const auto& row : representatives[t]) {
        if (!row || *row >= rows.size()) return nullptr;
        out->objects.push_back(rows[*row]);
      }
    }
    return out;
  }
  auto by_event = correlation_event_objects(log, false, key);
  if (!by_event) return nullptr;
  if (log_view) {
    for (auto& objects : *by_event)
      for (auto& object : objects) out->objects.push_back(std::move(object));
    return out;
  }
  // The frame adapters and the stream read the frame's rows (csv_frame_table:
  // the log's events in the frame's row order).
  if (!session_frame_table(session) || !log.dataframe_columns) return nullptr;
  const auto& row_index = log.dataframe_columns->row_index;
  struct Row {
    std::int64_t frame_row;
    minera::CorrelationKeyObject* object;
  };
  std::vector<Row> rows;
  for (std::size_t t = 0; t < log.traces.size(); ++t)
    for (std::size_t e = 0; e < log.traces[t].events.size(); ++e) {
      const auto order = log.traces[t].events[e].input_order;
      if (order >= row_index.size()) return nullptr;
      rows.push_back({row_index[order], &(*by_event)[t][e]});
    }
  std::stable_sort(rows.begin(), rows.end(), [](const Row& a, const Row& b) { return a.frame_row < b.frame_row; });
  if (rows.size() != input_size) return nullptr;
  for (const auto& row : rows) out->objects.push_back(std::move(*row.object));
  return out;
}

// Source-bound behavioral discovery and temporal profile conformance.
// pm4py's pandas minimum self-distance joins each case's activities as str
// (round HM, observed black-box): a column of other objects raises at the
// first present cell in the frame's row order (NaN, NaT and None skipped):
// "can only concatenate str (not \"int\") to str" (float, bool,
// datetime.datetime in an object column), a datetime64 column's Timestamp
// "unsupported operand type(s) for +: 'Timestamp' and 'str'".
void check_pandas_msd_activity_cells(const MinedSession& session, const std::string& key) {
  if (!session.active_source) return;
  // pm4py adds the case-id strings to the key column: a datetime column of
  // one row fails as a whole DatetimeArray (round HM, observed black-box).
  std::size_t rows = 0;
  const auto raise = [&rows](const std::string& type) {
    if (type == "Timestamp")
      throw std::invalid_argument(std::string("TypeError: unsupported operand type(s) for +: '") +
                                  (rows == 1 ? "DatetimeArray" : "Timestamp") + "' and 'str'");
    throw std::invalid_argument("TypeError: can only concatenate str (not \"" + type + "\") to str");
  };
  if (session.active_source->file().format == "xes") {
    const auto view = cached_source_view(session, minera::EventDataKind::kEventTable);
    if (view.kind() != minera::EventDataKind::kEventTable || !view.table()) return;
    std::optional<minera::EventTable> storage;
    const auto& table = minera::detail::xes_frame_present_columns(*view.table(), storage, false);
    const auto column = minera::detail::xes_frame_activity_column(table, key, false);
    if (!column) return;
    rows = column->cells.size();
    for (const auto& cell : column->cells)
      if (!cell.missing && cell.type != "str") raise(cell.type);
    return;
  }
  if (session.active_source->file().format != "csv" || !session.log_ready) return;
  const auto& log = require_prepared_log(session);
  const auto type = minera::csv_frame_label_type(log, key);
  if (!type || *type == minera::DataFrameColumnType::kString) return;
  const auto keyed = minera::frame_keyed_activities(log, key);
  if (!keyed) return;
  for (const auto& trace : keyed->types) rows += trace.size();
  for (std::size_t t = 0; t < keyed->types.size(); ++t)
    for (std::size_t e = 0; e < keyed->types[t].size(); ++e) {
      const bool missing = t < keyed->missing.size() && e < keyed->missing[t].size() && keyed->missing[t][e];
      if (missing || keyed->types[t][e].empty()) continue;
      raise(*type == minera::DataFrameColumnType::kDate ? std::string("Timestamp") : keyed->types[t][e]);
    }
}

// pm4py's Polars minimum self-distance keys each activity by the Polars
// value (round HM, observed black-box): str() of a typed column's value
// (1000.0, False, a Datetime's 2020-12-31 23:59:59.999999+00:00), a null
// (a gap, NaN) its own None activity. The frame with each typed key cell
// as that text and each missing one null; nullopt when the key reads text.
std::optional<minera::EventTable> polars_msd_typed_table(const MinedSession& session, const std::string& key) {
  if (!session.active_source) return std::nullopt;
  const bool xes = session.active_source->file().format == "xes";
  if (!xes && (session.active_source->file().format != "csv" || !session.log_ready)) return std::nullopt;
  const auto view = cached_source_view(session, minera::EventDataKind::kLazyEventTable);
  if (view.kind() != minera::EventDataKind::kLazyEventTable || !view.lazy_table()) return std::nullopt;
  auto table = view.lazy_table()->materialize();
  const auto found = std::find(table.columns.begin(), table.columns.end(), key);
  if (found == table.columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(found - table.columns.begin());
  bool changed = false;
  const auto set = [&](std::size_t row, std::optional<std::string> label) {
    if (at >= table.rows[row].size() || !table.rows[row][at]) return;
    auto& cell = *table.rows[row][at];
    if (!label) {
      if (!cell.is_null) changed = true;
      cell.is_null = true;
      return;
    }
    if (cell.is_null || cell.value != *label) changed = true;
    cell.is_null = false;
    cell.value = std::move(*label);
  };
  // Each row's label (nullopt: a gap; unset: the cell as it is) and whether
  // it is a float zero.
  std::vector<std::optional<std::optional<std::string>>> labels(table.rows.size());
  std::vector<bool> zero_row(table.rows.size(), false);
  const auto is_zero = [](const std::string& label) { return label == "0.0" || label == "-0.0"; };
  if (xes) {
    std::optional<minera::EventTable> storage;
    const auto& present = minera::detail::xes_frame_present_columns(table, storage, true);
    const auto column = minera::detail::xes_frame_activity_column(present, key, true);
    if (!column || !column->typed) return std::nullopt;
    for (std::size_t r = 0; r < table.rows.size() && r < column->cells.size(); ++r) {
      const auto& typed = column->cells[r];
      if (typed.missing) { labels[r] = std::optional<std::string>(); continue; }
      auto label = minera::detail::xes_frame_activity_label(typed);
      zero_row[r] = typed.type == "float" && is_zero(label);
      labels[r] = std::optional<std::string>(std::move(label));
    }
  } else {
    const auto type = minera::csv_frame_label_type(require_prepared_log(session), key);
    for (std::size_t r = 0; r < table.rows.size(); ++r) {
      if (at >= table.rows[r].size() || !table.rows[r][at]) continue;
      const auto& cell = *table.rows[r][at];
      if (cell.is_null || minera::is_pandas_csv_na_text(cell.value)) labels[r] = std::optional<std::string>();
      else if (type) {
        auto label = minera::csv_frame_cell_label(*type, key, cell.value, false);
        zero_row[r] = label && *type == minera::DataFrameColumnType::kFloat64 && is_zero(*label);
        labels[r] = std::move(label);
      }
    }
  }
  // Polars groups -0.0 with 0.0, the key named by the first zero of the
  // first case (frame order) holding two zeros (round HM, observed
  // black-box over the banks' -0.0/0.0 frames).
  std::optional<std::string> zero_label;
  if (std::find(zero_row.begin(), zero_row.end(), true) != zero_row.end()) {
    const auto case_at = static_cast<std::size_t>(
        std::find(table.columns.begin(), table.columns.end(), std::string("case:concept:name")) - table.columns.begin());
    std::vector<std::string> case_order;
    std::map<std::string, std::pair<std::size_t, std::string>> zeros;  // case: count, first zero
    for (std::size_t r = 0; r < table.rows.size(); ++r) {
      if (!zero_row[r]) continue;
      const bool has_case = case_at < table.rows[r].size() && table.rows[r][case_at] && !table.rows[r][case_at]->is_null;
      const auto case_id = has_case ? table.rows[r][case_at]->value : std::string("\x1f");
      auto [found, inserted] = zeros.try_emplace(case_id, 0, **labels[r]);
      if (inserted) case_order.push_back(case_id);
      ++found->second.first;
      if (!zero_label) zero_label = **labels[r];
    }
    for (const auto& case_id : case_order)
      if (zeros.at(case_id).first >= 2) { zero_label = zeros.at(case_id).second; break; }
  }
  for (std::size_t r = 0; r < table.rows.size(); ++r) {
    if (!labels[r]) continue;
    set(r, zero_row[r] ? zero_label : *labels[r]);
  }
  if (!changed) return std::nullopt;
  return table;
}

// pandas' temporal families on a CSV upload's frame read the key column as
// format_dataframe(read_csv) types it (round HM, observed black-box): the
// groups are str() of each typed cell (2.0, a date's UTC Timestamp), a gap
// NaN, which the groupby drops. The frame with the key's cells so named and
// each gap null; nullopt when nothing changes. `conformance`: a bool cell
// (a bool column, or an object one with gaps) never equals the profile's str
// labels in pandas' merge, so its name takes a leading \x1f no profile
// label holds. `zero_printed`: pandas' groupby holds a float column's -0.0
// and 0.0 as one group (round HN, observed black-box); when both occur they
// are named "0.0" here and zero_printed[row] keeps each zero's own str().
std::optional<minera::EventTable> csv_frame_keyed_table(const MinedSession& session, const std::string& key,
                                                        bool conformance = false,
                                                        std::vector<std::optional<std::string>>* zero_printed = nullptr) {
  if (!session.active_source || session.active_source->file().format != "csv" || !session.log_ready)
    return std::nullopt;
  const auto view = cached_source_view(session, minera::EventDataKind::kEventTable);
  if (view.kind() != minera::EventDataKind::kEventTable || !view.table()) return std::nullopt;
  auto table = *view.table();
  const auto found = std::find(table.columns.begin(), table.columns.end(), key);
  if (found == table.columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(found - table.columns.begin());
  const auto type = minera::csv_frame_label_type(require_prepared_log(session), key);
  bool changed = false;
  if (zero_printed) zero_printed->assign(table.rows.size(), std::nullopt);
  bool negative_zero = false, positive_zero = false;
  for (std::size_t r = 0; r < table.rows.size(); ++r) {
    auto& row = table.rows[r];
    if (at >= row.size() || !row[at] || (row[at]->is_null && !conformance)) continue;
    auto& cell = *row[at];
    std::optional<std::string> label;
    if (!cell.is_null && !minera::is_pandas_csv_na_text(cell.value))
      label = type ? minera::csv_frame_cell_label(*type, key, cell.value, false) : cell.value;
    if (zero_printed && !conformance && label && type == minera::DataFrameColumnType::kFloat64 &&
        (*label == "0.0" || *label == "-0.0")) {
      (*zero_printed)[r] = *label;
      (*label == "0.0" ? positive_zero : negative_zero) = true;
    }
    if (label && conformance &&
        (type == minera::DataFrameColumnType::kBool || type == minera::DataFrameColumnType::kObject))
      label = "\x1f" + *label;
    // A gap's pairs meet no profile pair in pandas' merge, but its case
    // stays in the result (round HM, observed black-box: a case of gaps
    // only gets an empty list).
    if (!label && conformance) label = std::string("\x1f\x1f");
    if (!label) {
      cell.is_null = true;
      changed = true;
    } else if (cell.is_null || *label != cell.value) {
      cell.is_null = false;
      cell.value = std::move(*label);
      changed = true;
    }
  }
  if (zero_printed) {
    if (negative_zero && positive_zero) {
      for (std::size_t r = 0; r < table.rows.size(); ++r)
        if ((*zero_printed)[r] && table.rows[r][at]->value != "0.0") {
          table.rows[r][at]->value = "0.0";
          changed = true;
        }
    } else {
      zero_printed->clear();
    }
  }
  if (!changed) return std::nullopt;
  return table;
}

// The pandas dtype of a CSV upload's frame column whose merge with the
// temporal profile's str labels raises (round HM; empty otherwise).
std::string csv_frame_merge_dtype(const MinedSession& session, const std::string& key) {
  if (!session.active_source || session.active_source->file().format != "csv" || !session.log_ready) return {};
  const auto type = minera::csv_frame_label_type(require_prepared_log(session), key);
  if (!type) return {};
  switch (*type) {
    case minera::DataFrameColumnType::kInt64: return "int64";
    case minera::DataFrameColumnType::kFloat64: return "float64";
    case minera::DataFrameColumnType::kDate: return "datetime64[us, UTC]";
    default: return {};
  }
}

void handle_behavior_analysis(const httplib::Request& request,
                              httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no mined log; mine a log first"), "application/json"); return; }
    if (!request.has_param("source_id") || request.get_param_value("source_id") != std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; refresh the behavior source");
    const auto family = request.get_param_value("family");
    const bool temporal = family == "temporal_profile" || family == "temporal_conformance";
    const bool conform = family == "temporal_conformance";
    if (!temporal && family != "minimum_self_distance" && family != "correlation")
      throw std::invalid_argument("unsupported behavior analysis family");
    std::set<std::string> allowed = {"family", "source_id", "variant", "include_traces"};
    if (temporal) {
      allowed.insert({"temporal_activity_attribute", "temporal_case_id_attribute", "temporal_source_timestamp_attribute", "temporal_target_timestamp_attribute", "temporal_business_hours", "temporal_business_hour_slots", "temporal_strict_attributes"});
      if (conform) allowed.insert({"temporal_profile_json", "temporal_zeta"});
    } else if (family == "minimum_self_distance")
      allowed.insert({"minimum_self_distance_activity_key", "minimum_self_distance_case_id_key"});
    else
      allowed.insert({"adapter", "correlation_activity_attribute", "correlation_timestamp_attribute", "correlation_start_timestamp_attribute", "correlation_case_id_attribute", "correlation_exact_time_matching", "correlation_sample_size"});
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key)) throw std::invalid_argument("unknown behavior analysis parameter: " + key);
    }
    analysis_include_traces(request);  // rejects an invalid value before any work
    auto variant = request.has_param("variant") ? request.get_param_value("variant") : (family == "correlation" ? "classic" : "log");
    if (family == "correlation" && variant != "classic" && variant != "classic_split" && variant != "trace_based")
      throw std::invalid_argument("correlation variant expects classic, classic_split, or trace_based");
    const auto lookup = [&](std::string_view name) {
      if (name == "minimum_self_distance_variant" && family == "minimum_self_distance") return variant;
      if (name == "correlation_variants" && family == "correlation") return variant;
      return request.has_param(std::string(name)) ? request.get_param_value(std::string(name)) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return (name == "minimum_self_distance_variant" && family == "minimum_self_distance") || (name == "correlation_variants" && family == "correlation") || request.has_param(std::string(name));
    };
    auto params = minera::parse_mine_params(lookup, present);
    if (temporal && !present("temporal_strict_attributes")) params.temporal_profile.strict_attributes = true;
    if (temporal) mark_frame_index_rows(*session, params.temporal_profile);
    std::string adapter = family == "correlation" ? (request.has_param("adapter") ? request.get_param_value("adapter") : "dataframe") : variant;
    if (family == "minimum_self_distance") {
      variant = params.minimum_self_distance.variant == minera::MinimumSelfDistanceVariant::kLog ? "log" : params.minimum_self_distance.variant == minera::MinimumSelfDistanceVariant::kPandas ? "pandas" : "polars";
      adapter = params.minimum_self_distance.variant == minera::MinimumSelfDistanceVariant::kLog ? "log" : params.minimum_self_distance.variant == minera::MinimumSelfDistanceVariant::kPandas ? "dataframe" : "lazyframe";
    } else if (adapter != "log" && adapter != "stream" && adapter != "dataframe" && adapter != "lazyframe")
      throw std::invalid_argument("behavior adapter expects log, stream, dataframe, or lazyframe");
    overlay_cached_source_selectors(request, *session, params, adapter != "log");
    const auto input = [&]() -> minera::EventDataView {
      const auto kind = adapter == "log" ? minera::EventDataKind::kEventLog :
          adapter == "stream" ? minera::EventDataKind::kEventStream :
          adapter == "dataframe" ? minera::EventDataKind::kEventTable : minera::EventDataKind::kLazyEventTable;
      return cached_source_view(*session,kind);
    };
    auto graph = session->log_ready ? minera::discover_directly_follows_graph(require_prepared_log(*session)) : minera::DirectlyFollowsGraph{};
    std::optional<minera::TemporalProfile> profile;
    std::optional<minera::MinimumSelfDistances> distances;
    std::optional<minera::CorrelationVariantsAnalysis> correlations;
    std::optional<minera::TemporalConformanceResult> conformance;
    if (temporal) {
      // A CSV upload's log shape: pm4py's EventLog algorithms read every
      // pair's timestamps first (round GT, discovery and conformance alike).
      // pm4py's stream variant reads the log it converts the stream to (round
      // HL, observed black-box), so the stream adapter of a log-shape session
      // reads the session's log shape as the log adapter does.
      const bool log_read = adapter == "log" || (adapter == "stream" && session_log_shape(*session));
      if (log_read && session->active_source && session->active_source->file().format == "csv") {
        const auto view = adapter == "stream" ? minera::EventDataView(*session_log_shape(*session)) : input();
        const auto& tp = params.temporal_profile;
        if (view.kind() == minera::EventDataKind::kEventLog)
          check_csv_log_temporal_reads(*view.log(),
                                       tp.source_timestamp_attribute.empty() ? tp.source_completion_timestamp_attribute
                                                                             : tp.source_timestamp_attribute,
                                       tp.target_timestamp_attribute.empty() ? tp.target_start_timestamp_attribute
                                                                             : tp.target_timestamp_attribute);
      }
      auto verdict = CsvFrameTpVerdict::kRun;
      std::string start_name, timestamp_name;
      if (adapter == "dataframe" || adapter == "lazyframe") {
        try {
          verdict = csv_frame_temporal_start(
              *session, adapter == "dataframe" ? minera::EventDataKind::kEventTable : minera::EventDataKind::kLazyEventTable,
              params.temporal_profile,
              request.has_param("temporal_target_timestamp_attribute") ||
                  request.has_param("temporal_target_start_timestamp_attribute"),
              &start_name, &timestamp_name);
        } catch (const std::invalid_argument& error) {
          // Polars' conformance resolves the same pairs inside its select
          // (round GS, as on XES frames since GQ).
          if (conform && adapter == "lazyframe")
            throw std::invalid_argument(minera::detail::polars_conformance_plan_error(error.what()));
          throw;
        }
      }
      const bool csv_frame = session->active_source && session->active_source->file().format == "csv" &&
                             (adapter == "dataframe" || adapter == "lazyframe");
      // An XES upload's log shape keyed by an event attribute reads read_xes'
      // legacy objects, as /api/mine's profile does; the conformance meets
      // the profile's text names with them (round HG).
      // A CSV upload's log shape reads the frame's cells (round GR's
      // csv_keyed_family_log), its conformance as the XES one.
      std::optional<minera::EventLog> legacy_temporal;
      std::optional<std::vector<std::vector<std::string>>> legacy_printed;
      if (log_read)
        if (const auto* shape = session_log_shape(*session)) {
          const auto key = params.temporal_profile.activity_attribute;
          const bool xes_shape = session->active_source->file().format == "xes";
          if (conform) {
            legacy_temporal = xes_shape ? legacy_temporal_conformance_log(*shape, key) : csv_temporal_conformance_log(*shape, key);
          } else if (!xes_shape) {
            if (auto keyed = csv_keyed_family(*shape, key)) {
              legacy_printed = std::move(keyed->printed);
              legacy_temporal = std::move(keyed->log);
            }
          } else if (auto legacy = legacy_keyed_family(*shape, key, true)) {
            check_legacy_temporal_keys(*legacy, key);
            legacy_printed = std::move(legacy->printed);
            legacy_temporal = std::move(legacy->log);
          }
          if (legacy_temporal) params.temporal_profile.activity_attribute = "concept:name";
        }
      // A CSV upload's frame keyed by another column (round HM).
      std::optional<minera::EventTable> csv_keyed_frame;
      std::string csv_merge_dtype;
      std::vector<std::optional<std::string>> csv_zero_printed;
      if (csv_frame && adapter == "dataframe") {
        csv_keyed_frame = csv_frame_keyed_table(*session, params.temporal_profile.activity_attribute, conform,
                                                &csv_zero_printed);
        if (conform) csv_merge_dtype = csv_frame_merge_dtype(*session, params.temporal_profile.activity_attribute);
      }
      const auto temporal_input = [&]() -> minera::EventDataView {
        return legacy_temporal ? minera::EventDataView(*legacy_temporal)
               : csv_keyed_frame ? minera::EventDataView(*csv_keyed_frame) : input();
      };
      if (conform) {
        if (!request.has_param("temporal_profile_json")) throw std::invalid_argument("temporal_profile_json is required");
        profile = minera::parse_temporal_profile_json(request.get_param_value("temporal_profile_json"));
        if (verdict == CsvFrameTpVerdict::kEmpty) {
          // No pair reaches the flow time: every case without deviations.
          minera::TemporalProfile none;
          minera::TemporalProfileEntry unmatched;
          unmatched.source = unmatched.target = "\x1fminera:no pair";
          unmatched.count = 1;
          none.entries.push_back(std::move(unmatched));
          auto lenient = params.temporal_profile;
          lenient.strict_attributes = false;
          conformance = minera::conform_temporal_profile(input(), none, lenient);
        } else if (csv_frame && adapter == "dataframe" && params.temporal_profile.use_business_hours) {
          // pandas measures the pairs before the profile's merge: an empty
          // pair frame fails as the discovery's does (round GS).
          try {
            (void)minera::discover_temporal_profile(temporal_input(), params.temporal_profile);
          } catch (const std::invalid_argument& error) {
            if (std::string_view(error.what()) == minera::detail::kPandasBusinessEmptyFlow) throw;
          }
          conformance = minera::conform_temporal_profile_dataframe_merge(*temporal_input().table(), *profile,
                                                                        params.temporal_profile, csv_merge_dtype);
        } else if (csv_frame && adapter == "dataframe") {
          conformance = minera::conform_temporal_profile_dataframe_merge(*temporal_input().table(), *profile,
                                                                        params.temporal_profile, csv_merge_dtype);
        } else {
          conformance = session->active_source && session->active_source->file().format == "xes" &&
                                (adapter == "dataframe" || adapter == "lazyframe")
              ? minera::conform_temporal_profile_xes_frame(input(), *profile, params.temporal_profile,
                                                           request.has_param("temporal_target_timestamp_attribute") ||
                                                           request.has_param("temporal_target_start_timestamp_attribute"))
              : minera::conform_temporal_profile_named_start(temporal_input(), *profile, params.temporal_profile, start_name,
                                                                   timestamp_name);
        }
      } else if (session->active_source && session->active_source->file().format == "xes" &&
                 (adapter == "dataframe" || adapter == "lazyframe")) {
        // An XES upload's frame as /api/mine reads it (round GB), its typed
        // activities named str() of the frame's objects as pm4py's keys and
        // /api/mine's family result name them (round HL, observed black-box).
        const bool explicit_start = request.has_param("temporal_target_timestamp_attribute");
        profile = minera::temporal_profile_xes_frame_labels(
            input(), params.temporal_profile, explicit_start,
            minera::discover_temporal_profile_xes_frame(input(), params.temporal_profile, explicit_start));
      } else if (verdict == CsvFrameTpVerdict::kEmpty) {
        profile = minera::TemporalProfile{};
      } else {
        profile = minera::discover_temporal_profile_named_start(temporal_input(), params.temporal_profile, start_name,
                                                                timestamp_name);
        // pandas' groupby names the zeros' group by the first zero of each
        // column of the pair frame: its first source, its first target
        // (round HN, observed black-box).
        if (!csv_zero_printed.empty()) {
          std::optional<std::string> source_zero, target_zero;
          minera::listen_temporal_frame_pairs(
              [&](std::size_t i, std::size_t j) {
                if (!source_zero && i < csv_zero_printed.size() && csv_zero_printed[i]) source_zero = csv_zero_printed[i];
                if (!target_zero && j < csv_zero_printed.size() && csv_zero_printed[j]) target_zero = csv_zero_printed[j];
              },
              [&] {
                (void)minera::discover_temporal_profile_named_start(temporal_input(), params.temporal_profile, start_name,
                                                                    timestamp_name);
              });
          for (auto& entry : profile->entries) {
            if (entry.source == "0.0" && source_zero) entry.source = *source_zero;
            if (entry.target == "0.0" && target_zero) entry.target = *target_zero;
          }
          std::sort(profile->entries.begin(), profile->entries.end(), [](const auto& a, const auto& b) {
            return std::tie(a.source, a.target) < std::tie(b.source, b.target);
          });
        }
        // Pairs of equal objects printed apart take the first pair's (round HN).
        if (legacy_printed && legacy_temporal)
          minera::name_temporal_pairs_as_met(*profile, *legacy_temporal, *legacy_printed, params.temporal_profile);
      }
      for (const auto& entry : profile->entries) { graph.ensure_activity(entry.source); graph.ensure_activity(entry.target); }
    } else if (family == "minimum_self_distance") {
      distances = [&]() -> minera::MinimumSelfDistances {
        switch (params.minimum_self_distance.variant) {
          case minera::MinimumSelfDistanceVariant::kLog:
            // An upload's log shape keyed by another attribute (round HH).
            if (const auto* shape = session_log_shape(*session))
              if (auto keyed = keyed_minimum_self_distances(*shape, session->active_source->file().format == "xes",
                                                            params.minimum_self_distance))
                return std::move(*keyed);
            return minera::MinimumSelfDistanceLogDiscovery::apply(cached_source_view(*session,minera::EventDataKind::kEventLog),params.minimum_self_distance);
          case minera::MinimumSelfDistanceVariant::kPandas: {
            // A CSV upload's frame: typed cells and gaps as pandas reads them.
            // pm4py's string concatenation fails on the first typed cell
            // before any distance; a gap is an unkeyed event (round HM).
            check_pandas_msd_activity_cells(*session, params.minimum_self_distance.activity_key);
            const auto csv_keyed = csv_frame_keyed_table(*session, params.minimum_self_distance.activity_key);
            return csv_keyed ? minera::MinimumSelfDistancePandasDiscovery::apply(*csv_keyed, params.minimum_self_distance)
                             : minera::MinimumSelfDistancePandasDiscovery::apply(cached_source_view(*session,minera::EventDataKind::kEventTable),params.minimum_self_distance);
          }
          case minera::MinimumSelfDistanceVariant::kPolars:
            if (auto typed = polars_msd_typed_table(*session, params.minimum_self_distance.activity_key))
              return minera::MinimumSelfDistancePolarsDiscovery::apply(minera::LazyEventTable::from_table(*typed),
                                                                       params.minimum_self_distance);
            return minera::MinimumSelfDistancePolarsDiscovery::apply(cached_source_view(*session,minera::EventDataKind::kLazyEventTable),params.minimum_self_distance);
        }
        throw std::invalid_argument("minimum self-distance variant is invalid");
      }();
      for (const auto& distance : *distances) {
        if (!distance.activity_is_null) graph.ensure_activity(distance.activity);
        for (const auto& witness : distance.witnesses) graph.ensure_activity(witness);
      }
    } else {
      params.correlation.reference_timestamp_key = correlation_reference_timestamp_key(
          request, params.correlation,
          session->active_source && session->active_source->file().format == "csv");
      const auto correlation_input = input();
      params.correlation.key_objects = behavior_correlation_key_objects(
          *session, adapter, params.correlation.activity_attribute, correlation_input);
      correlations = analyze_correlation_variants(correlation_input, params.correlation_variants, params.correlation);
      minera::register_correlation_activities(graph, *correlations);
    }
    std::string result = "null", result_error;
    if (session->log_ready) try { const minera::OmitAnalysisTraces omit_traces(!analysis_include_traces(request)); result = minera::analysis_json(
      /* dataset */ session->dataset,
      /* event_log */ require_prepared_log(*session),
      /* graph */ graph,
      /* tree */ nullptr,
      /* net */ nullptr,
      /* heuristics */ nullptr,
      /* conformance */ nullptr,
      /* performance */ nullptr,
      /* resources */ nullptr,
      /* variant_durations */ nullptr,
      /* eventually_follows */ nullptr,
      /* decisions */ nullptr,
      /* petri_decoration */ nullptr,
      /* spectrum */ nullptr,
      /* inductive_net */ nullptr,
      /* inductive_decoration */ nullptr,
      /* heuristic_petri */ nullptr,
      /* heuristic_decoration */ nullptr,
      /* temporal_profile */ profile ? &*profile : nullptr,
      /* minimum_self_distances */ distances ? &*distances : nullptr,
      /* transition_system */ nullptr,
      /* powl */ nullptr,
      /* powl_petri */ nullptr,
      /* powl_decoration */ nullptr,
      /* log_skeleton */ nullptr,
      /* log_skeleton_conformance */ nullptr,
      /* declare */ nullptr,
      /* declare_conformance */ nullptr,
      /* footprints */ nullptr,
      /* dfg_variants */ nullptr,
      /* correlation_mining */ correlations ? &*correlations : nullptr,
      /* batch_discovery */ nullptr,
      /* dfg_alignment */ nullptr,
      /* edit_distance */ nullptr,
      /* edit_anti */ false,
      /* dfg_projection */ nullptr,
      /* dfg_projected_log */ nullptr,
      /* edit_projected_log */ nullptr,
      /* process_tree_alignment */ nullptr,
      /* decomposed_alignment */ nullptr,
      /* petri_anti_alignment */ nullptr,
      /* petri_multi_alignment */ nullptr,
      /* reduced_process_tree */ nullptr,
      /* reduced_trace_index */ 0,
      /* evaluation */ nullptr,
      /* earth_movers_distance */ nullptr,
      /* interval_event_overlap_counts */ nullptr,
      /* case_overlap_counts */ nullptr,
      /* concurrent_activity_overlap */ nullptr,
      /* decision_tables */ nullptr,
      /* minimum_self_distance_variant */ params.minimum_self_distance.variant,
      /* typed_edit_distance */ nullptr); } catch (const std::exception& error) { result_error = error.what(); }
    const auto quote = minera::embedding_runtime::detail::escape_json;
    auto body = "{\"family\":\"BEHAVIOR_ANALYSIS\",\"method\":" + quote(family) + ",\"variant\":" + quote(variant) + ",\"adapter\":" + quote(adapter) + ",\"source_id\":" + quote(std::to_string(session->query_source_id)) +
      ",\"dataset\":" + quote(session->dataset) + ",\"source\":{\"case_count\":" + (session->log_ready ? std::to_string(require_prepared_log(*session).trace_count()) : std::string("null")) + ",\"event_count\":" + (session->active_source && session->active_source->checked_table_if_available() ? std::to_string(session->active_source->checked_table().rows.size()) : session->log_ready ? std::to_string(require_prepared_log(*session).event_count()) : std::string("null")) + "},\"input_origin\":\"cached_source_log_conversion\",\"result\":" + result;
    std::string native_result = "null";
    if (profile) native_result = minera::serialize_active_source_temporal_profile_json(*profile);
    if (conformance) native_result = minera::serialize_active_source_temporal_conformance_json(*conformance);
    if (distances) native_result = minera::serialize_active_source_distances_json(*distances);
    if (correlations) native_result = minera::serialize_active_source_correlation_json(*correlations);
    body += ",\"native_result\":" + native_result + ",\"result_error\":" + (result_error.empty() ? "null" : quote(result_error));
    if (profile) body += ",\"profile\":" + minera::temporal_profile_json(*profile);
    if (conformance) body += ",\"conformance\":" + minera::temporal_conformance_json(*conformance);
    response.set_content(body + '}', "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

// Variant-specific discovery runs without replacing the active analysis.
void handle_timing_discovery(const httplib::Request& request,
                             httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no mined log; mine a log first"), "application/json"); return; }
    if (!request.has_param("source_id") || request.get_param_value("source_id") != std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; refresh the timing source");
    const auto family = request.get_param_value("family");
    if (family != "spectrum" && family != "batches") throw std::invalid_argument("timing discovery family expects spectrum or batches");
    static const std::set<std::string> spectrum_fields = {"spectrum_activities", "spectrum_variant", "spectrum_sample_size", "spectrum_sort_log", "spectrum_activity_key", "spectrum_timestamp_key", "spectrum_case_id_key"};
    static const std::set<std::string> batch_fields = {"batch_variant", "batch_merge_distance_seconds", "batch_min_size", "batch_start_timestamp_attribute", "batch_activity_attribute", "batch_resource_attribute", "batch_timestamp_attribute", "batch_case_id_attribute", "batch_event_id_attribute"};
    const auto& fields = family == "spectrum" ? spectrum_fields : batch_fields;
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "family" && key != "source_id" && key != "include_traces" && !fields.contains(key)) throw std::invalid_argument("unknown timing discovery parameter: " + key);
    }
    analysis_include_traces(request);  // rejects an invalid value before any work
    const auto lookup = [&](std::string_view name) { if (name == "batches" && family == "batches") return std::string("true"); return request.has_param(std::string(name)) ? request.get_param_value(std::string(name)) : std::string{}; };
    const auto present = [&](std::string_view name) { return (name == "batches" && family == "batches") || request.has_param(std::string(name)); };
    auto params = minera::parse_mine_params(lookup, present);
    const bool flat_timing = family == "spectrum"
        ? params.spectrum.variant == minera::PerformanceSpectrumVariant::kDataframe ||
          params.spectrum.variant == minera::PerformanceSpectrumVariant::kDataframeDisconnected ||
          params.spectrum.variant == minera::PerformanceSpectrumVariant::kLazyframe ||
          params.spectrum.variant == minera::PerformanceSpectrumVariant::kLazyframeDisconnected
        : params.batch_options.variant != minera::BatchDiscoveryVariant::kLog;
    overlay_cached_source_selectors(request, *session, params, flat_timing);
    auto graph = session->log_ready ? minera::discover_directly_follows_graph(require_prepared_log(*session)) : minera::DirectlyFollowsGraph{};
    std::optional<minera::PerformanceSpectrum> spectrum;
    std::optional<minera::BatchDiscovery> batches;
    if (family == "spectrum") {
      if (params.spectrum_activities.empty()) throw std::invalid_argument("spectrum_activities requires at least two activities");
      spectrum = [&]() {
        const auto kind = params.spectrum.variant == minera::PerformanceSpectrumVariant::kDataframe || params.spectrum.variant == minera::PerformanceSpectrumVariant::kDataframeDisconnected
            ? minera::EventDataKind::kEventTable : params.spectrum.variant == minera::PerformanceSpectrumVariant::kLazyframe || params.spectrum.variant == minera::PerformanceSpectrumVariant::kLazyframeDisconnected
            ? minera::EventDataKind::kLazyEventTable : minera::EventDataKind::kEventLog;
        // The frame variants read read_xes' typed case column and NaT cells,
        // the log variants its legacy log's unnamed traces (round IG).
        const minera::detail::XesFrameCaseTyping typed_cases(xes_frame_dfg_order(session->active_source.get()));
        return minera::compute_performance_spectrum(cached_source_view(*session,kind),params.spectrum_activities,params.spectrum);
      }();
      for (const auto& activity : spectrum->activities) graph.ensure_activity(activity);
    } else {
      batches = [&]() -> minera::BatchDiscovery {
        switch (params.batch_options.variant) {
          case minera::BatchDiscoveryVariant::kLog:
            return minera::BatchLogDiscovery::apply(*cached_source_view(*session,minera::EventDataKind::kEventLog).log(),params.batch_options);
          case minera::BatchDiscoveryVariant::kPandas:
            // A CSV upload's frame with its "@@index", the default event id (round BN).
            if (const auto* frame = session_indexed_frame_table(*session)) return minera::BatchPandasDiscovery::apply(*frame,params.batch_options);
            return minera::BatchPandasDiscovery::apply(*cached_source_view(*session,minera::EventDataKind::kEventTable).table(),params.batch_options);
          case minera::BatchDiscoveryVariant::kPolars:
            if (const auto* frame = session_indexed_frame_lazy(*session)) return minera::BatchPolarsDiscovery::apply(*frame,params.batch_options);
            return minera::BatchPolarsDiscovery::apply(*cached_source_view(*session,minera::EventDataKind::kLazyEventTable).lazy_table(),params.batch_options);
        }
        throw std::invalid_argument("batch discovery variant is invalid");
      }();
      if (session->log_ready) register_activity_selector_values(graph, require_prepared_log(*session), params.batch_options.activity_attribute);
    }
    std::string result = "null", result_error;
    if (session->log_ready) try { const minera::OmitAnalysisTraces omit_traces(!analysis_include_traces(request)); result = minera::analysis_json(session->dataset, require_prepared_log(*session), graph,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      spectrum ? &*spectrum : nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, batches ? &*batches : nullptr); } catch (const std::exception& error) { result_error = error.what(); }
    const auto quote = minera::embedding_runtime::detail::escape_json;
    std::string variant;
    if (spectrum) {
      switch (spectrum->variant) {
        case minera::PerformanceSpectrumVariant::kConnected: variant = "connected"; break;
        case minera::PerformanceSpectrumVariant::kDisconnected: variant = "disconnected"; break;
        case minera::PerformanceSpectrumVariant::kDataframe: variant = "dataframe"; break;
        case minera::PerformanceSpectrumVariant::kLog: variant = "log"; break;
        case minera::PerformanceSpectrumVariant::kDataframeDisconnected: variant = "dataframe_disconnected"; break;
        case minera::PerformanceSpectrumVariant::kLogDisconnected: variant = "log_disconnected"; break;
        case minera::PerformanceSpectrumVariant::kLazyframe: variant = "lazyframe"; break;
        case minera::PerformanceSpectrumVariant::kLazyframeDisconnected: variant = "lazyframe_disconnected"; break;
      }
    } else variant = batches->variant == minera::BatchDiscoveryVariant::kLog ? "log" : batches->variant == minera::BatchDiscoveryVariant::kPandas ? "pandas" : "polars";
    const auto native_result = spectrum ? minera::serialize_active_source_spectrum_json(*spectrum) : minera::serialize_active_source_batches_json(*batches);
    response.set_content("{\"family\":\"TIMING_DISCOVERY\",\"method\":" + quote(family) + ",\"variant\":" + quote(variant) + ",\"source_id\":" + quote(std::to_string(session->query_source_id)) +
      ",\"dataset\":" + quote(session->dataset) + ",\"source\":{\"case_count\":" + (session->log_ready ? std::to_string(require_prepared_log(*session).trace_count()) : std::string("null")) + ",\"event_count\":" + (session->active_source && session->active_source->checked_table_if_available() ? std::to_string(session->active_source->checked_table().rows.size()) : session->log_ready ? std::to_string(require_prepared_log(*session).event_count()) : std::string("null")) + "},\"result\":" + result + ",\"result_error\":" + (result_error.empty() ? "null" : quote(result_error)) + ",\"native_result\":" + native_result + '}', "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

void handle_graph_discovery(const httplib::Request& request,
                            httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no mined log; mine a log first"), "application/json"); return; }
    if (!request.has_param("source_id") || request.get_param_value("source_id") != std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; refresh the graph discovery source");
    const auto family = request.get_param_value("family");
    if (family != "footprints" && family != "transition_system")
      throw std::invalid_argument("graph discovery family expects footprints or transition_system");
    static const std::set<std::string> footprint_fields = {
      "footprints_discovery_variants", "footprints_model", "footprints_conformance_variants",
      "footprints_strict", "footprints_enable_act_always_executed", "footprints_activity_attribute",
      "footprints_case_id_attribute", "footprints_timestamp_attribute", "footprints_index_attribute",
      "footprints_start_timestamp_attribute", "footprints_sort_required", "footprints_initial_marking"};
    static const std::set<std::string> transition_fields = {
      "transition_view", "transition_direction", "transition_window", "transition_include_data",
      "transition_activity_attribute", "transition_case_id_attribute"};
    const auto& fields = family == "footprints" ? footprint_fields : transition_fields;
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "family" && key != "source_id" && key != "include_traces" && !fields.contains(key))
        throw std::invalid_argument("unknown graph discovery parameter: " + key);
    }
    analysis_include_traces(request);  // rejects an invalid value before any work
    const auto lookup = [&](std::string_view name) { return request.has_param(std::string(name)) ? request.get_param_value(std::string(name)) : std::string{}; };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    auto params = minera::parse_mine_params(lookup, present);
    const bool flat_footprints = family == "footprints" &&
        (params.footprints.discovery_variants.contains("entire_dataframe") ||
         params.footprints.discovery_variants.contains("polars_lazyframes"));
    overlay_cached_source_selectors(request, *session, params, flat_footprints);
    // The footprints read only the models their selection names (round GD):
    // pm4py computes the heuristics net's footprints whether or not POWL or
    // the process tree could be discovered on the upload. A default variant
    // whose model the session lacks is left out; a requested one raises.
    const auto session_net = [&](const char* name) -> const minera::PetriNet* {
      const auto found = session->nets.find(name);
      return found == session->nets.end() ? nullptr : &found->second;
    };
    if (family == "footprints" && !present("footprints_discovery_variants")) {
      if (!session->tree_ready) params.footprints.discovery_variants.erase("process_tree");
      if (!session->powl) params.footprints.discovery_variants.erase("powl");
    }
    const minera::EventLog* input = nullptr;
    if (family == "footprints") {
      // An XES frame session raises the model's own discovery error (round IA).
      if (xes_frame_session(*session))
        throw_frame_footprints_model_failure(*session, params.footprints, present("footprints_discovery_variants"));
      input = params.footprints.model == "alpha" && !xes_frame_session(*session) ? &cached_model_log(*session, "alpha")
                                                                                  : &require_prepared_log(*session);
    }
    else if (session->log_ready) input = &require_prepared_log(*session);
    auto graph = input ? minera::discover_directly_follows_graph(*input) : minera::DirectlyFollowsGraph{};
    if (session->graph_ready) for (const auto& activity : require_graph(*session).activities()) graph.ensure_activity(activity);
    std::optional<minera::FootprintsAnalysis> footprints;
    std::optional<minera::TransitionSystem> transitions;
    std::string model_footprint, model_origin;
    if (family == "footprints") {
      register_activity_selector_values(graph, *input, params.footprints.activity_attribute);
      std::optional<std::string> missing_label;
      if (xes_frame_session(*session)) {
        missing_label = session->active_source->selected_kind() == minera::EventDataKind::kLazyEventTable ? "None" : "nan";
        bool any = false, present = false;
        for (const auto& trace : session->active_source->checked_log().traces)
          for (const auto& event : trace.events)
            (!event.has_activity() || event.activity_state == minera::FirstClassAttributeState::kNull ||
                     (event.activity_attribute && event.activity_attribute->is_null)
                 ? any
                 : present) = true;
        if (any && present) graph.ensure_activity(*missing_label);
      }
      footprints = analyze_footprints_models(require_prepared_log(*session), graph,
        session->alpha_log_ready ? &session_alpha_log(*session) : nullptr,
        session->tree_ready ? &session->tree : nullptr, session->powl ? &*session->powl : nullptr,
        session_net("inductive"), session_net("alpha"), session_net("heuristic"), session_net("powl"),
        params.footprints, session->active_source.get(), nullptr, missing_label ? &*missing_label : nullptr);
      // A custom key's labels (rounds GR, HQ: the log shapes' and CSV
      // frames' typed objects too).
      if (footprints_custom_keys(params.footprints)) register_footprints_activities(graph, *footprints);
      model_footprint = minera::footprint_json(footprints->model_footprint, graph);
      model_origin = params.footprints.model == "dfg" ? "selected_source_dfg" : "cached_analysis_model";
    } else {
      // An upload's log shape keyed by another attribute reads read_xes'
      // legacy objects or the CSV frame's cells, as /api/mine (round HG).
      std::optional<minera::EventLog> keyed;
      std::optional<minera::TransitionSystemEventObjects> keyed_objects;
      if (const auto* shape = session_log_shape(*session)) {
        const auto& ts = params.transition_system;
        const auto& key = ts.activity_attribute.empty() ? ts.activity_key : ts.activity_attribute;
        const bool xes = session->active_source->file().format == "xes";
        keyed = transition_keyed_log(*shape, key, xes);
        if (keyed) keyed_objects = transition_event_objects(*shape, *keyed, xes, key);
      }
      if (keyed) {
        auto options = params.transition_system;
        options.activity_attribute = options.activity_key = "concept:name";
        auto mined = keyed_objects ? minera::discover_transition_system(*keyed, options, *keyed_objects)
                                   : minera::discover_transition_system(*keyed, options);
        transitions.emplace(params.transition_system, mined.states(), mined.transitions());
      } else {
        // Round HP: a CSV upload's frame keyed by a typed or gapped column
        // reads format_dataframe's typed cells, as /api/mine does (round HO).
        const auto& ts = params.transition_system;
        const auto& key = ts.activity_attribute.empty() ? ts.activity_key : ts.activity_attribute;
        const bool xes_frame = xes_frame_session(*session);
        const auto typed = xes_frame ? std::nullopt : csv_typed_frame_view(*session, key);
        transitions = xes_frame ? minera::discover_transition_system_xes_frame(session_selected_view(*session), ts)
                      : typed   ? minera::discover_transition_system_xes_frame(*typed, ts)
                                : minera::discover_transition_system(session_selected_view(*session), ts);
      }
      for (const auto& state : transitions->states())
        for (const auto& activity : state.payload)
          if (const auto shown = minera::transition_activity_shown(activity)) graph.ensure_activity(*shown);
      for (const auto& transition : transitions->transitions())
        if (const auto shown = minera::transition_activity_shown(transition.label)) graph.ensure_activity(*shown);
    }
    std::string result = "null", result_error;
    if (input) try { const minera::OmitAnalysisTraces omit_traces(!analysis_include_traces(request)); result = minera::analysis_json(session->dataset, *input, graph,
      footprints && session->tree_ready ? &session->tree : nullptr, footprints ? session_net("alpha") : nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      footprints ? session_net("inductive") : nullptr, nullptr,
      footprints ? session_net("heuristic") : nullptr, nullptr, nullptr, nullptr,
      transitions ? &*transitions : nullptr, footprints && session->powl ? &*session->powl : nullptr,
      footprints ? session_net("powl") : nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, footprints ? &*footprints : nullptr); } catch (const std::exception& error) { result_error = error.what(); }
    const auto quote = minera::embedding_runtime::detail::escape_json;
    response.set_content("{\"family\":\"GRAPH_DISCOVERY\",\"method\":" + quote(family) +
      ",\"variant\":" + quote(family == "footprints" ? "aggregate" : "view_based") +
      ",\"source_id\":" + quote(std::to_string(session->query_source_id)) + ",\"dataset\":" + quote(session->dataset) +
      ",\"source\":{\"case_count\":" + (session->log_ready ? std::to_string(require_prepared_log(*session).trace_count()) : std::string("null")) + ",\"event_count\":" + (session->active_source && session->active_source->checked_table_if_available() ? std::to_string(session->active_source->checked_table().rows.size()) : session->log_ready ? std::to_string(require_prepared_log(*session).event_count()) : std::string("null")) +
      "},\"analysis_source\":{\"case_count\":" + (input ? std::to_string(input->trace_count()) : std::string("null")) + ",\"event_count\":" + (input ? std::to_string(input->event_count()) : std::string("null")) +
      ",\"origin\":" + quote(family == "footprints" && params.footprints.model == "alpha" ? "cached_alpha_projection" : "cached_source") +
      "},\"model_origin\":" + (model_origin.empty() ? "null" : quote(model_origin)) +
      ",\"model_footprint\":" + (model_footprint.empty() ? "null" : model_footprint) + ",\"result\":" + result + ",\"result_error\":" + (result_error.empty() ? "null" : quote(result_error)) + ",\"native_result\":" + (transitions ? minera::serialize_active_source_transition_json(*transitions) : std::string("null")) + '}', "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

void handle_constraint_discovery(const httplib::Request& request,
                                 httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no mined log; mine a log first"), "application/json"); return; }
    if (!request.has_param("source_id") || request.get_param_value("source_id") != std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; refresh the constraint source");
    const auto family = request.get_param_value("family");
    if (family != "declare" && family != "log_skeleton")
      throw std::invalid_argument("constraint family expects declare or log_skeleton");
    static const std::set<std::string> declare_fields = {
      "declare_activity_attribute", "declare_considered_activities", "declare_considered_activities_json", "declare_allowed_templates",
      "declare_min_support_ratio", "declare_min_confidence_ratio", "declare_auto_selection_multiplier",
      "generate_log", "declare_playout_traces", "declare_playout_min_length", "declare_playout_max_length", "declare_playout_seed"};
    static const std::set<std::string> skeleton_fields = {
      "log_skeleton_activity_attribute", "log_skeleton_noise_threshold", "log_skeleton_constraints"};
    const auto& fields = family == "declare" ? declare_fields : skeleton_fields;
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "family" && key != "source_id" && key != "conformance_activity_key" && key != "diagnostics_case_id_key" && key != "include_traces" && !fields.contains(key))
        throw std::invalid_argument("unknown constraint discovery parameter: " + key);
    }
    analysis_include_traces(request);  // rejects an invalid value before any work
    const auto lookup = [&](std::string_view name) { return request.has_param(std::string(name)) ? request.get_param_value(std::string(name)) : std::string{}; };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    auto params = minera::parse_mine_params(lookup, present);
    overlay_cached_source_selectors(request, *session, params);
    const auto activity = family == "declare" ? params.declare_options.activity_key : params.log_skeleton.activity_key;
    // A CSV source reads the standard keys as its selected columns (round BO,
    // csv_frame_key).
    const auto frame_key = [&](minera::FirstClassAttributeRole role, std::string key) {
      return session->active_source ? csv_frame_key(*session->active_source, role, std::move(key)) : key;
    };
    const auto conformance_activity = request.has_param("conformance_activity_key")
        ? frame_key(minera::FirstClassAttributeRole::kActivity, trim_text(request.get_param_value("conformance_activity_key"))) : activity;
    const auto diagnostics_case = frame_key(minera::FirstClassAttributeRole::kCaseId,
        request.has_param("diagnostics_case_id_key") ? trim_text(request.get_param_value("diagnostics_case_id_key")) : "case:concept:name");
    if (conformance_activity.empty() || diagnostics_case.empty()) throw std::invalid_argument("constraint selectors must not be empty");
    std::optional<minera::DeclareModel> declare;
    std::optional<minera::LogSkeletonModel> skeleton;
    std::optional<std::vector<minera::DeclareConformance>> declare_conformance;
    std::optional<std::vector<minera::LogSkeletonConformance>> skeleton_conformance, skeleton_frame_conformance;
    auto graph = session->log_ready ? minera::discover_directly_follows_graph(require_prepared_log(*session)) : minera::DirectlyFollowsGraph{};
    std::string diagnostics, diagnostics_error, playout_xes, playout_result, playout_error;
    // An XES source's cases in pm4py's DataFrame order (see constraint_case_order);
    // the diagnostics table keeps the frame's (file) order, as the reference's does.
    const auto constraint_order = session->active_source && session->log_ready
        ? (family == "declare"
               ? constraint_case_order(*session->active_source, session_selected_view(*session),
                     params.declare_conformance_options.activity_key, params.declare_conformance_options.case_id_key)
               : constraint_case_order(*session->active_source, session_selected_view(*session),
                     params.log_skeleton.activity_key, params.log_skeleton.case_id_key))
        : std::nullopt;
    std::optional<std::vector<std::size_t>> declare_np_order;
    // Round HV: a frame session's Declare as /api/mine's families run it
    // (np.unique's case slices and TypeError, the typed model, Polars and
    // CSV frames): native_result and its errors; the analysis presentation
    // and the diagnostics keep the session's own model below.
    std::string frame_declare_result;
    const bool frame_declare = family == "declare" && session->active_source &&
        (session->active_source->selected_kind() == minera::EventDataKind::kEventTable ||
         session->active_source->selected_kind() == minera::EventDataKind::kLazyEventTable);
    if (frame_declare) {
      auto frame_params = params;
      frame_params.declare_conformance_options.activity_key = conformance_activity;
      std::map<std::string, std::pair<std::string, std::string>> outcomes;
      const auto capture = [&](const std::string& name, std::string_view, const auto& call) {
        bool returned = false;
        try { outcomes[name] = {call(returned), {}}; }
        catch (const minera::OperationCancelled&) { throw; }
        catch (const std::exception& error) { outcomes[name] = {{}, error.what()}; }
      };
      minera::DeclareModel frame_model;
      bool frame_ready = false;
      std::string frame_playout_error;
      std::optional<std::vector<minera::DeclareConformance>> frame_conformance;
      run_declare_families(*session, frame_params, active_source_shape(session->active_source->selected_kind()),
                           DeclareFamilySlots{frame_model, frame_ready, frame_playout_error, frame_conformance}, capture);
      for (const auto* name : {"declare", "declare_conformance"}) {
        const auto found = outcomes.find(name);
        if (found == outcomes.end()) continue;
        if (!found->second.second.empty()) throw std::invalid_argument(found->second.second);
      }
      if (outcomes.contains("declare_conformance")) frame_declare_result = outcomes.at("declare_conformance").first;
    }
    // Round HW: a frame session's log skeleton as /api/mine's families run it
    // (typed CSV frames, pm4py's labels and KeyErrors, pairs named as met):
    // native_result and its errors; the analysis presentation and the
    // diagnostics keep the session's own model below. A conformance keyed
    // otherwise keeps the route's own path.
    // Round HX: a conformance keyed otherwise checks the families' model on
    // the same frame under that key (check_log_skeleton_conformance_frame_keyed).
    std::string frame_skeleton_result;
    const bool frame_skeleton = family == "log_skeleton" && session->active_source &&
        (session->active_source->selected_kind() == minera::EventDataKind::kEventTable ||
         session->active_source->selected_kind() == minera::EventDataKind::kLazyEventTable);
    if (frame_skeleton) {
      std::map<std::string, std::pair<std::string, std::string>> outcomes;
      const auto capture = [&](const std::string& name, std::string_view, const auto& call) {
        bool returned = false;
        try { outcomes[name] = {call(returned), {}}; }
        catch (const minera::OperationCancelled&) { throw; }
        catch (const std::exception& error) { outcomes[name] = {{}, error.what()}; }
      };
      std::optional<minera::LogSkeletonModel> frame_model;
      std::optional<std::vector<minera::LogSkeletonConformance>> frame_conformance;
      const bool other_key = conformance_activity != params.log_skeleton.activity_key;
      LogSkeletonFrameShown shown;
      run_log_skeleton_families(*session, params, active_source_shape(session->active_source->selected_kind()),
                                xes_frame_session(*session), frame_model, frame_conformance,
                                [](const std::string&) { return std::string("case:concept:name"); }, capture,
                                other_key ? &shown : nullptr);
      for (const auto* name : {"log_skeleton", "log_skeleton_conformance"}) {
        if (other_key && std::string_view(name) == "log_skeleton_conformance") break;
        const auto found = outcomes.find(name);
        if (found == outcomes.end()) continue;
        if (!found->second.second.empty()) throw std::invalid_argument(found->second.second);
      }
      if (other_key && shown.model && shown.view) {
        auto options = shown.options;
        options.activity_key = conformance_activity;
        auto checked = minera::detail::check_log_skeleton_conformance_frame_keyed(*shown.view, *shown.model,
                                                                                  shown.options, options);
        auto named = *shown.model;
        if (shown.objects)
          minera::detail::name_log_skeleton_pairs(named, checked, shown.objects->labels, shown.objects->printed, {}, {});
        frame_skeleton_result = minera::serialize_active_source_skeleton_json(named, &checked);
      } else if (!other_key && outcomes.contains("log_skeleton_conformance")) {
        frame_skeleton_result = outcomes.at("log_skeleton_conformance").first;
      }
    }
    if (family == "declare") try {
      // An upload's log is pm4py's DataFrame there, whose discovery reads
      // each case as a slice of the frame's rows (discover_declare_as_uploaded).
      const auto declare_view = session_selected_view(*session);
      // Round HS: np.unique's TypeError and order on an XES log shape.
      if (session->active_source && declare_view.kind() == minera::EventDataKind::kEventLog &&
          (params.declare_options.activity_key.empty() || params.declare_options.activity_key == "concept:name"))
        declare_np_order = declare_np_unique_order(*session->active_source, *declare_view.log());
      declare = declare_view.kind() == minera::EventDataKind::kEventLog
          ? minera::discover_declare_as_uploaded(*declare_view.log(), params.declare_options)
          : minera::discover_declare(declare_view, params.declare_options);
      auto options = params.declare_conformance_options; options.activity_key = conformance_activity;
      // The conformance list reads an upload's cases as slices too; pm4py's
      // diagnostics table reads the merged cases (check_declare_conformance_as_uploaded).
      const auto conformance_view = session_selected_view(*session);
      const bool sliced = conformance_view.kind() == minera::EventDataKind::kEventLog && conformance_view.log()->dataframe_columns;
      declare_conformance = sliced
          ? minera::check_declare_conformance_as_uploaded(*conformance_view.log(), *declare, options)
          : minera::check_declare_conformance(conformance_view, *declare, options);
      const auto merged_conformance = sliced ? minera::check_declare_conformance(conformance_view, *declare, options) : std::vector<minera::DeclareConformance>{};
      for (const auto& [name, rules] : declare->rules) for (const auto& rule : rules) {
        (void)name; graph.ensure_activity(rule.first); if (rule.binary) graph.ensure_activity(rule.second);
      }
      for (const auto& trace : *declare_conformance) for (const auto& deviation : trace.deviations) {
        graph.ensure_activity(deviation.first); if (deviation.binary) graph.ensure_activity(deviation.second);
      }
      try { diagnostics = minera::serialize_event_table_input_json(minera::declare_conformance_diagnostics(conformance_view, sliced ? merged_conformance : *declare_conformance, {diagnostics_case, session->active_source ? xes_record_traces(*session->active_source) : std::vector<std::size_t>{}})); }
      catch (const std::exception& error) { diagnostics_error = error.what(); }
      if (ocel_query_bool(request, "generate_log", false)) {
        try {
          const auto plookup = [&](std::string_view name) { return lookup("declare_playout_" + std::string(name)); };
          const auto ppresent = [&](std::string_view name) { return present("declare_playout_" + std::string(name)); };
          const auto playout_options = minera::parse_declare_playout_params(plookup, ppresent);
          if (playout_options.max_length && playout_options.n_traces > 1000000 / playout_options.max_length)
            throw std::invalid_argument("Declare playout exceeds the server event budget");
          const auto generated = minera::declare_playout(*declare, playout_options);
          auto generated_graph = minera::discover_directly_follows_graph(generated);
          for (const auto& [name, rules] : declare->rules) for (const auto& rule : rules) {
            (void)name; generated_graph.ensure_activity(rule.first); if (rule.binary) generated_graph.ensure_activity(rule.second);
          }
          const auto checked = minera::check_declare_conformance(generated, *declare);
          playout_xes = minera::to_xes(generated, "Declare discovered-model playout");
          playout_result = minera::analysis_json("Declare discovered-model playout", generated, generated_graph,
            nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
            nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
            nullptr, nullptr, &*declare, &checked);
        } catch (const std::exception& error) { playout_error = error.what(); }
      }
    } catch (const minera::OperationCancelled&) {
      throw;
    } catch (const std::exception& error) {
      if (frame_declare_result.empty()) throw;
      declare.reset();
      declare_conformance.reset();
      diagnostics_error = error.what();
    } else try {
      // An upload's log shape keyed by another attribute reads read_xes'
      // legacy objects (every key first: KeyError, then unhashable dict) or
      // the CSV frame's cells, as /api/mine does (round HG). The conformance
      // keyed otherwise meets the model's objects by == (legacy_keyed_activities_in).
      const auto* shape = session_log_shape(*session);
      const bool xes_shape = shape && session->active_source->file().format == "xes";
      std::optional<minera::FrameKeyedActivities> skeleton_keyed, conformance_keyed;
      if (shape) {
        const auto& key = params.log_skeleton.activity_key;
        if (xes_shape)
          if (auto legacy = legacy_keyed_family(*shape, key, true)) {
            if (legacy->any_absent)
              throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(key));
            if (legacy->any_dict) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
            skeleton_keyed = std::move(legacy);
          }
        if (!xes_shape) skeleton_keyed = csv_keyed_family(*shape, key);
        if (conformance_activity == key) {
          conformance_keyed = skeleton_keyed;
        } else if (xes_shape) {
          conformance_keyed = minera::legacy_keyed_activities_in(*shape, conformance_activity, key);
          if (conformance_keyed && conformance_keyed->any_absent)
            throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(conformance_activity));
          if (conformance_keyed && conformance_keyed->any_dict) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
        } else {
          // A CSV upload's other column meets the model's cells by Python's
          // == (round HH, as the token replay keyed otherwise).
          conformance_keyed = minera::detail::csv_log_keyed_replay_in(*shape, conformance_activity, key, false);
        }
      }
      if (skeleton_keyed) {
        auto keyed_options = params.log_skeleton;
        keyed_options.activity_key = "concept:name";
        skeleton = constraint_order ? minera::discover_log_skeleton(skeleton_keyed->log, keyed_options, *constraint_order)
                                    : minera::discover_log_skeleton(skeleton_keyed->log, keyed_options);
        // Each NaN or NaT is its own equivalence (round GR, as /api/mine).
        std::set<std::string> missing;
        for (std::size_t t = 0; t < skeleton_keyed->log.traces.size(); ++t)
          for (std::size_t e = 0; e < skeleton_keyed->log.traces[t].events.size(); ++e)
            if (skeleton_keyed->missing[t][e]) missing.insert(skeleton_keyed->log.traces[t].events[e].activity);
        for (const auto& label : missing) skeleton->equivalence.push_back({label, label});
        add_missing_self_never_together(*skeleton, *skeleton_keyed, params.log_skeleton.noise_threshold);
      } else {
        skeleton = xes_frame_session(*session)
            ? minera::discover_log_skeleton_xes_frame(session_selected_view(*session), params.log_skeleton, true)
            : constraint_order
            ? minera::discover_log_skeleton(session_selected_view(*session), params.log_skeleton, *constraint_order)
            : minera::discover_log_skeleton(session_selected_view(*session), params.log_skeleton);
      }
      auto options = params.log_skeleton; options.activity_key = conformance_activity;
      std::string trace_conformance_error;
      if (conformance_keyed) {
        auto keyed_options = options;
        keyed_options.activity_key = "concept:name";
        // Each trace's deviations sort as Python's list: activities Python
        // cannot order raise TypeError (round HH).
        std::map<std::string, std::string> trace_types, model_types;
        std::vector<std::string> model_order;
        const auto collect = [](const minera::FrameKeyedActivities& keyed, std::map<std::string, std::string>& types,
                                std::vector<std::string>* order) {
          for (std::size_t t = 0; t < keyed.log.traces.size() && t < keyed.types.size(); ++t)
            for (std::size_t e = 0; e < keyed.log.traces[t].events.size() && e < keyed.types[t].size(); ++e)
              if (types.try_emplace(keyed.log.traces[t].events[e].activity, keyed.types[t][e]).second && order)
                order->push_back(keyed.log.traces[t].events[e].activity);
        };
        collect(*conformance_keyed, trace_types, nullptr);
        if (skeleton_keyed) {
          collect(*skeleton_keyed, model_types, &model_order);
        } else {
          // Text keys alike: their order meets no other type.
          for (const auto& [label, allowed] : skeleton->activ_freq) model_order.push_back(label);
        }
        skeleton_conformance = minera::detail::check_log_skeleton_conformance_typed(
            conformance_keyed->log, *skeleton, keyed_options, trace_types, model_types, model_order);
        keep_missing_self_equivalence(*skeleton_conformance, *conformance_keyed,
                                      conformance_activity == params.log_skeleton.activity_key &&
                                              log_skeleton_considers(keyed_options, "never_together")
                                          ? &*skeleton
                                          : nullptr);
        // Pairs of equal objects printed apart take the first pair met, as
        // /api/mine's (round HO); a conformance under another key keeps its names.
        if (skeleton_keyed) {
          std::vector<minera::LogSkeletonConformance> other_key;
          name_log_skeleton_pairs_as_met(*skeleton,
                                         conformance_activity == params.log_skeleton.activity_key ? *skeleton_conformance
                                                                                                  : other_key,
                                         skeleton_keyed->log, skeleton_keyed->printed, constraint_order,
                                         skeleton_keyed->missing);
        }
      } else if (xes_frame_session(*session)) {
        // pm4py's conformance on the frame lists the cases of its groupby
        // (rows without a case dropped, same-named traces merged) in its
        // order, as /api/mine's (round GB). The analysis presentation and
        // the diagnostics keep their one result per trace of the session log.
        skeleton_frame_conformance = minera::check_log_skeleton_conformance_xes_frame(session_selected_view(*session), *skeleton, options);
        try { skeleton_conformance = minera::check_log_skeleton_conformance(session_selected_view(*session), *skeleton, options); }
        catch (const minera::OperationCancelled&) { throw; }
        catch (const std::exception& error) { trace_conformance_error = error.what(); }
      } else {
        skeleton_conformance = minera::check_log_skeleton_conformance(session_selected_view(*session), *skeleton, options);
      }
      for (const auto* relations : {&skeleton->equivalence, &skeleton->always_after, &skeleton->always_before, &skeleton->never_together, &skeleton->directly_follows})
        for (const auto& relation : *relations) { graph.ensure_activity(relation.source); graph.ensure_activity(relation.target); }
      for (const auto& [name, frequencies] : skeleton->activ_freq) { (void)frequencies; graph.ensure_activity(name); }
      if (skeleton_conformance) for (const auto& trace : *skeleton_conformance) for (const auto& deviation : trace.deviations) {
        if (deviation.constraint == "activ_freq") graph.ensure_activity(deviation.activity);
        else { graph.ensure_activity(deviation.relation.source); graph.ensure_activity(deviation.relation.target); }
      }
      if (!skeleton_conformance) diagnostics_error = trace_conformance_error;
      else try { diagnostics = minera::serialize_event_table_input_json(minera::log_skeleton_conformance_diagnostics(session_selected_view(*session), *skeleton_conformance, {diagnostics_case, session->active_source ? xes_record_traces(*session->active_source) : std::vector<std::size_t>{}})); }
      catch (const std::exception& error) { diagnostics_error = error.what(); }
    } catch (const minera::OperationCancelled&) {
      throw;
    } catch (const std::exception& error) {
      if (frame_skeleton_result.empty()) throw;
      skeleton.reset();
      skeleton_conformance.reset();
      skeleton_frame_conformance.reset();
      diagnostics_error = error.what();
    }
    std::string result = "null", result_error;
    if (session->log_ready) try { const minera::OmitAnalysisTraces omit_traces(!analysis_include_traces(request)); const minera::AnalysisConstraintCaseOrder constraint_list_order(constraint_order ? &*constraint_order : nullptr); const minera::AnalysisDeclareCaseOrder declare_list_order(declare_np_order ? &*declare_np_order : nullptr); result = minera::analysis_json(session->dataset, require_prepared_log(*session), graph,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      skeleton ? &*skeleton : nullptr, skeleton_conformance ? &*skeleton_conformance : nullptr,
      declare ? &*declare : nullptr, declare_conformance ? &*declare_conformance : nullptr); } catch (const std::exception& error) { result_error = error.what(); }
    const auto quote = minera::embedding_runtime::detail::escape_json;
    const auto native_result = !frame_declare_result.empty() ? frame_declare_result
        : !frame_skeleton_result.empty() ? frame_skeleton_result
        : declare
        ? [&] { const auto ordered = in_constraint_order(*declare_conformance, declare_np_order ? declare_np_order : constraint_order); return minera::serialize_active_source_declare_json(*declare, &ordered); }()
        : skeleton_frame_conformance ? minera::serialize_active_source_skeleton_json(*skeleton, &*skeleton_frame_conformance)
        : [&] { const auto ordered = in_constraint_order(*skeleton_conformance, constraint_order); return minera::serialize_active_source_skeleton_json(*skeleton, &ordered); }();
    const auto optional_json = [](const std::string& value) { return value.empty() ? std::string("null") : value; };
    const auto optional_text = [&](const std::string& value) { return value.empty() ? std::string("null") : quote(value); };
    response.set_content("{\"family\":\"CONSTRAINT_DISCOVERY\",\"method\":" + quote(family) +
      ",\"variant\":\"classic\",\"source_id\":" + quote(std::to_string(session->query_source_id)) +
      ",\"dataset\":" + quote(session->dataset) + ",\"activity_key\":" + quote(activity) +
      ",\"conformance_activity_key\":" + quote(conformance_activity) + ",\"diagnostics_case_id_key\":" + quote(diagnostics_case) +
      ",\"source\":{\"case_count\":" + (session->log_ready ? std::to_string(require_prepared_log(*session).trace_count()) : std::string("null")) + ",\"event_count\":" + (session->active_source && session->active_source->checked_table_if_available() ? std::to_string(session->active_source->checked_table().rows.size()) : session->log_ready ? std::to_string(require_prepared_log(*session).event_count()) : std::string("null")) +
      "},\"result\":" + result + ",\"result_error\":" + (result_error.empty() ? "null" : quote(result_error)) + ",\"native_result\":" + native_result + ",\"diagnostics\":" + optional_json(diagnostics) + ",\"diagnostics_error\":" + optional_text(diagnostics_error) +
      ",\"playout_result\":" + optional_json(playout_result) + ",\"playout_xes\":" + optional_text(playout_xes) + ",\"playout_error\":" + optional_text(playout_error) + '}', "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

void handle_structured_discovery(const httplib::Request& request,
                                httplib::Response& response,
                                const MinedSession& session,
                                const std::string& family) {
  static const std::set<std::string> inductive_fields = {
      "inductive_variant", "noise_threshold", "inductive_disable_strict_sequence_cut",
      "inductive_disable_fallthroughs", "inductive_multiprocessing",
      "inductive_sort_events_by_timestamp", "inductive_activity_key",
      "inductive_timestamp_key", "inductive_case_id_key", "discovery_tree_variant"};
  static const std::set<std::string> powl_fields = {
      "powl_variant", "powl_filtering_type", "powl_filtering_threshold",
      "powl_order_frequency_ratio", "powl_brute_force_activity_limit",
      "powl_activity_key", "powl_timestamp_key", "powl_case_id_key"};
  const auto& allowed = family == "inductive" ? inductive_fields : powl_fields;
  for (const auto& [key, value] : request.params) {
    (void)value;
    if (key != "family" && key != "source_id" &&
        key != "discovery_playout_traces" && key != "discovery_playout_max_steps" &&
        key != "discovery_playout_seed" && !allowed.contains(key))
      throw std::invalid_argument("unknown structured discovery parameter: " + key);
  }
  const auto lookup = [&](std::string_view name) { return request.has_param(std::string(name)) ? request.get_param_value(std::string(name)) : std::string{}; };
  const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
  auto params = minera::parse_mine_params(lookup, present);
  overlay_cached_source_selectors(request,session,params);
  std::optional<minera::ProcessTree> tree;
  std::optional<minera::PowlNode> powl;
  minera::EventLog discovery_log;
  minera::PetriNet net;
  std::string variant, activity;
  if (family == "inductive") {
    // An XES upload's frame with its gaps, as pm4py reads it (round FY).
    const bool xes_frame = xes_frame_session(session);
    tree = xes_frame ? minera::discover_process_tree_xes_frame(session_selected_view(session), params.inductive)
                     : minera::discover_process_tree(session_selected_view(session), params.inductive);
    discovery_log = xes_frame ? minera::prepare_inductive_event_log_xes_frame(session_selected_view(session), params.inductive)
                              : minera::prepare_inductive_event_log(session_selected_view(session), params.inductive);
    const auto conversion = minera::parse_process_tree_petri_net_variant(
        request.has_param("discovery_tree_variant") ? request.get_param_value("discovery_tree_variant") : "standard");
    net = minera::to_petri_net(*tree, conversion);
    variant = params.inductive.variant == minera::InductiveMinerVariant::kLog ? "log" :
        params.inductive.variant == minera::InductiveMinerVariant::kImf ? "imf" : "dfg";
    activity = params.inductive.activity_key;
  } else {
    // A frame session reads its frame, as pm4py's POWL does (round FV).
    const auto kind = session.active_source ? session.active_source->selected_kind() : minera::EventDataKind::kEventLog;
    if (kind == minera::EventDataKind::kEventTable || kind == minera::EventDataKind::kLazyEventTable) {
      const bool xes_frame = xes_frame_session(session);
      powl = xes_frame ? minera::discover_powl_xes_frame(session_selected_view(session), params.powl)
                       : minera::discover_powl(session_selected_view(session), params.powl);
      discovery_log = xes_frame ? minera::normalize_powl_event_log_xes_frame(session_selected_view(session), params.powl)
                                : minera::normalize_powl_event_log(session_selected_view(session), params.powl);
    } else {
      powl = minera::discover_powl(require_prepared_log(session), params.powl);
      discovery_log = minera::normalize_powl_event_log(require_prepared_log(session), params.powl);
    }
    net = minera::to_petri_net(*powl);
    switch (params.powl.variant) {
      case minera::PowlDiscoveryVariant::kTree: variant = "tree"; break;
      case minera::PowlDiscoveryVariant::kBruteForce: variant = "brute_force"; break;
      case minera::PowlDiscoveryVariant::kMaximal: variant = "maximal"; break;
      case minera::PowlDiscoveryVariant::kDynamicClustering: variant = "dynamic_clustering"; break;
      case minera::PowlDiscoveryVariant::kDynamicClusteringPlain: variant = "dynamic_clustering_plain"; break;
    }
    activity = params.powl.activity_key;
  }
  auto graph = minera::discover_directly_follows_graph(discovery_log);
  for (const auto& name : net.activities()) graph.ensure_activity(name);
  const auto result = minera::analysis_json(session.dataset, discovery_log, graph,
      tree ? &*tree : nullptr, nullptr, nullptr, // tree, Alpha, heuristics
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      tree ? &net : nullptr, nullptr, nullptr, nullptr, // Inductive and heuristic nets/decorations
      nullptr, nullptr, nullptr, // temporal, minimum-self-distance, transition system
      powl ? &*powl : nullptr, powl ? &net : nullptr);
  std::string pnml, bpmn, ptml, bpmn_error, ptml_error, playout, playout_error;
  pnml = minera::to_pnml(net, family + " " + variant + " discovery");
  try { bpmn = tree ? minera::to_bpmn(*tree) : minera::to_bpmn(net); }
  catch (const std::exception& error) { bpmn_error = error.what(); }
  // POWL converts directly, as pm4py's convert_to_process_tree(powl) does
  // (a one-activity model is the leaf 'a'; its one-transition workflow net
  // would raise in the net conversion).
  try { ptml = minera::to_ptml(tree ? *tree : minera::to_process_tree(*powl), family + " " + variant + " discovery"); }
  catch (const std::exception& error) { ptml_error = error.what(); }
  const auto traces = ocel_query_size(request, "discovery_playout_traces", 0);
  const auto steps = ocel_query_size(request, "discovery_playout_max_steps", 1000);
  const auto seed = ocel_query_size(request, "discovery_playout_seed", 1);
  if (traces > 10000 || steps > 10000 || (steps && traces > 1000000 / steps))
    throw std::invalid_argument("discovery playout exceeds the server firing budget");
  if (traces) {
    try { minera::PlayoutOptions options; options.traces = traces; options.max_steps = steps; options.seed = seed;
      playout = minera::to_xes(minera::playout(net, options), family + " " + variant + " discovery playout"); }
    catch (const std::exception& error) { playout_error = error.what(); }
  }
  const auto quote = minera::embedding_runtime::detail::escape_json;
  std::string xes_case = "concept:name", xes_activity = "concept:name", xes_timestamp = "time:timestamp";
  if (!discovery_log.traces.empty()) {
    const auto& first = discovery_log.traces.front();
    if (!first.case_id_source_key.empty()) xes_case = first.case_id_source_key;
    for (const auto& trace : discovery_log.traces) if (!trace.events.empty()) {
      const auto& event = trace.events.front();
      if (!event.activity_source_key.empty()) xes_activity = event.activity_source_key;
      if (!event.timestamp_source_key.empty()) xes_timestamp = event.timestamp_source_key;
      break;
    }
  }
  response.set_content("{\"family\":\"WORKFLOW_DISCOVERY\",\"method\":" + quote(family) +
      ",\"variant\":" + quote(variant) + ",\"activity_key\":" + quote(activity) +
      ",\"source_id\":" + quote(std::to_string(session.query_source_id)) +
      ",\"dataset\":" + quote(session.dataset) + ",\"source\":{\"case_count\":" +
      (session.log_ready ? std::to_string(require_prepared_log(session).trace_count()) : std::string("null")) + ",\"event_count\":" + (session.active_source && session.active_source->checked_table_if_available() ? std::to_string(session.active_source->checked_table().rows.size()) : session.log_ready ? std::to_string(require_prepared_log(session).event_count()) : std::string("null")) +
      "},\"discovery_source\":{\"case_count\":" + std::to_string(discovery_log.trace_count()) +
      ",\"event_count\":" + std::to_string(discovery_log.event_count()) + "},\"source_xes\":" +
      quote(minera::to_xes(discovery_log, family + " adapted discovery source")) +
      ",\"source_xes_options\":{\"xesActivityAttribute\":" + quote(xes_activity) +
      ",\"xesCaseAttribute\":" + quote(xes_case) + ",\"xesTimestampAttribute\":" + quote(xes_timestamp) +
      ",\"xesTimestampSort\":false}" +
      ",\"result\":" + result + ",\"alpha_discovery\":null,\"pnml\":" + quote(pnml) +
      ",\"pnml_error\":null,\"bpmn\":" + (bpmn.empty() ? "null" : quote(bpmn)) +
      ",\"bpmn_error\":" + (bpmn_error.empty() ? "null" : quote(bpmn_error)) +
      ",\"ptml\":" + (ptml.empty() ? "null" : quote(ptml)) +
      ",\"ptml_error\":" + (ptml_error.empty() ? "null" : quote(ptml_error)) +
      ",\"playout_xes\":" + (playout.empty() ? "null" : quote(playout)) +
      ",\"playout_error\":" + (playout_error.empty() ? "null" : quote(playout_error)) + '}', "application/json");
}

void handle_workflow_discovery(const httplib::Request& request,
                               httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no mined log; mine a log first"), "application/json");
      return;
    }
    if (!request.has_param("source_id"))
      throw std::invalid_argument("source_id is required for workflow discovery");
    if (request.get_param_value("source_id") != std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; refresh the discovery source");
    const auto family = request.get_param_value("family");
    if (family == "inductive" || family == "powl") {
      handle_structured_discovery(request, response, *session, family);
      return;
    }
    if (family != "alpha" && family != "heuristic")
      throw std::invalid_argument("workflow discovery family must be alpha or heuristic");
    static const std::set<std::string> alpha_fields = {
      "alpha_variant", "alpha_activity_attribute", "alpha_remove_unconnected",
      "alpha_max_rows_to_materialize"};
    static const std::set<std::string> heuristic_fields = {
      "heuristic_variant", "heuristic_activity_attribute", "heuristic_timestamp_attribute",
      "dependency_threshold", "and_threshold", "min_edge_frequency",
      "heuristic_min_activity_count", "heuristic_decoration",
      "heuristic_performance_aggregation", "heuristic_business_hours",
      "heuristic_business_hour_slots", "heuristic_start_timestamp_attribute",
      "heuristic_lifecycle_instance_attribute", "heuristic_dfg_pre_cleaning_noise_threshold",
      "heuristic_loop_length_two_threshold", "heuristic_keep_once_per_case",
      "heuristic_options_json", "heuristic_options_file", "heuristic_most_common_paths_json", "heuristic_most_common_paths_file",
      "heuristic_most_common_paths", "heuristic_plusplus_decoration_selector",
      "heuristic_plusplus_decoration_value", "heuristic_connect_all"};
    const auto& allowed = family == "alpha" ? alpha_fields : heuristic_fields;
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "family" && key != "source_id" &&
          key != "discovery_playout_traces" && key != "discovery_playout_max_steps" &&
          key != "discovery_playout_seed" && !allowed.contains(key))
        throw std::invalid_argument("unknown workflow discovery parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      return request.has_param(std::string(name)) ? request.get_param_value(std::string(name)) : std::string{};
    };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    auto params = minera::parse_mine_params(lookup, present);
    const auto exact_cached_heuristic=params.heuristic;
    overlay_cached_source_selectors(request,*session,params);
    if(minera::exact_heuristic_options_requested(present))params.heuristic=exact_cached_heuristic;
    minera::record_exact_effective_options(params);
    const auto discovery_input = session_selected_view(*session);
    if (family == "heuristic")
      params.heuristic.connect_all = ocel_query_bool(request, "heuristic_connect_all", params.heuristic.connect_all);
    std::optional<minera::HeuristicsNet> heuristic;
    std::optional<minera::AlphaPlusDiscoveryResult> alpha_plus;
    minera::PetriNet net;
    const auto variant = family == "alpha" ? (params.alpha.short_loops ? "plus" : "classic") :
      (params.heuristic.variant == minera::HeuristicMinerVariant::kPlusPlus ? "plusplus" : "classic");
    // An XES session's frame is read as /api/mine reads it (round GB).
    const bool xes_frame = xes_frame_session(*session);
    if (family == "alpha") {
      if (params.alpha.short_loops) {
        alpha_plus = xes_frame ? minera::discover_alpha_plus_result_xes_frame(discovery_input, params.alpha)
                               : minera::discover_alpha_plus_result(discovery_input, params.alpha);
        net = alpha_plus->net;
      } else net = xes_frame ? minera::discover_petri_net_xes_frame(discovery_input, params.alpha)
                             : minera::discover_petri_net(discovery_input, params.alpha);
    } else {
      if (!xes_frame && session->active_source)
        minera::tools::check_plus_plus_csv_frame(*session->active_source, params.heuristic);  // round GI
      const auto* csv_columns = csv_frame_columns(*session);
      heuristic = minera::observe_exact_heuristic_call(discovery_input,params.heuristic,[&]{return xes_frame ? minera::discover_heuristics_net_xes_frame(discovery_input, params.heuristic) : csv_columns ? minera::discover_heuristics_net_csv_frame(discovery_input, params.heuristic, *csv_columns) : minera::discover_heuristics_net(discovery_input, params.heuristic);});
      try{net = minera::to_petri_net(*heuristic);minera::record_exact_petri_net(net);}
      catch(const std::exception& e){minera::record_exact_optional_artifact("conversion",e.what(),true);throw;}
    }
    auto graph = session->log_ready ? minera::discover_directly_follows_graph(require_prepared_log(*session)) : minera::DirectlyFollowsGraph{};
    for (const auto& activity : net.activities()) graph.ensure_activity(activity);
    if (heuristic) for (const auto& activity : heuristic->activities) graph.ensure_activity(activity);
    std::string result = "null", result_error;
    if (session->log_ready) try { result = minera::analysis_json(session->dataset, require_prepared_log(*session), graph,
      nullptr, family == "alpha" ? &net : nullptr, heuristic ? &*heuristic : nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, family == "heuristic" ? &net : nullptr); } catch (const std::exception& error) { result_error = error.what(); }
    std::string pnml, pnml_error;
    try {
      if (alpha_plus) {
        if (!alpha_plus->detached_initial_marking.empty() || !alpha_plus->detached_final_marking.empty())
          throw std::invalid_argument("Detached Alpha+ markings cannot be represented by the current PNML workflow exporter; the complete discovery JSON retains them.");
        minera::PnmlDocument document; document.net = net;
        for (const auto tokens : alpha_plus->initial_marking) document.initial_marking.push_back(tokens);
        for (const auto tokens : alpha_plus->final_marking) document.final_marking.push_back(tokens);
        pnml = minera::to_pnml(document, "Alpha+ discovery");
      } else pnml = minera::to_pnml(net, family + " " + variant + " discovery");
    } catch (const std::exception& error) { pnml_error = error.what(); }
    std::string bpmn, bpmn_error, ptml, ptml_error, playout, playout_error;
    try { bpmn = minera::to_bpmn(net, family + " " + variant + " discovery"); }
    catch (const std::exception& error) { bpmn_error = error.what(); }
    try { ptml = minera::to_ptml(minera::to_process_tree(net), family + " " + variant + " discovery"); }
    catch (const std::exception& error) { ptml_error = error.what(); }
    const auto playout_traces = ocel_query_size(request, "discovery_playout_traces", 0);
    const auto playout_steps = ocel_query_size(request, "discovery_playout_max_steps", 1000);
    const auto playout_seed = ocel_query_size(request, "discovery_playout_seed", 1);
    if (playout_traces > 10000 || playout_steps > 10000 ||
        (playout_steps && playout_traces > 1000000 / playout_steps))
      throw std::invalid_argument("discovery playout exceeds the server firing budget");
    if (playout_traces) {
      try {
        if (pnml.empty()) throw std::invalid_argument("Discovery playout requires representable workflow markings; inspect the native discovery result.");
        minera::PlayoutOptions options; options.traces = playout_traces;
        options.max_steps = playout_steps; options.seed = playout_seed;
        if (alpha_plus) {
          for (const auto tokens : alpha_plus->initial_marking) options.initial_marking.push_back(static_cast<std::uint32_t>(tokens));
          for (const auto tokens : alpha_plus->final_marking) options.final_marking.push_back(static_cast<std::uint32_t>(tokens));
        }
        playout = minera::to_xes(minera::playout(net, options), family + " " + variant + " discovery playout");
      } catch (const std::exception& error) { playout_error = error.what(); }
    }
    const auto quote = minera::embedding_runtime::detail::escape_json;
    const auto activity = family == "alpha" ? params.alpha.activity_attribute : params.heuristic.activity_attribute;
    response.set_content("{\"family\":\"WORKFLOW_DISCOVERY\",\"method\":" + quote(family) +
      ",\"variant\":" + quote(variant) + ",\"activity_key\":" + quote(activity) +
      ",\"source_id\":" + quote(std::to_string(session->query_source_id)) +
      ",\"dataset\":" + quote(session->dataset) + ",\"source\":{\"case_count\":" +
      (session->log_ready ? std::to_string(require_prepared_log(*session).trace_count()) : std::string("null")) + ",\"event_count\":" +
      (session->active_source && session->active_source->checked_table_if_available() ? std::to_string(session->active_source->checked_table().rows.size()) : session->log_ready ? std::to_string(require_prepared_log(*session).event_count()) : std::string("null")) + "},\"result\":" + result +
      ",\"result_error\":" + (result_error.empty() ? "null" : quote(result_error)) + ",\"native_result\":{\"petri_net\":" + minera::workflow_input_petri_json(net) + ",\"heuristics\":" + (heuristic ? minera::workflow_input_heuristics_json(*heuristic) : "null") + "}" +
      ",\"alpha_discovery\":" + (alpha_plus ? minera::alpha_plus_result_json(*alpha_plus) : "null") +
      ",\"pnml\":" + (pnml.empty() ? "null" : quote(pnml)) +
      ",\"pnml_error\":" + (pnml_error.empty() ? "null" : quote(pnml_error)) +
      ",\"bpmn\":" + (bpmn.empty() ? "null" : quote(bpmn)) +
      ",\"bpmn_error\":" + (bpmn_error.empty() ? "null" : quote(bpmn_error)) +
      ",\"ptml\":" + (ptml.empty() ? "null" : quote(ptml)) +
      ",\"ptml_error\":" + (ptml_error.empty() ? "null" : quote(ptml_error)) +
      ",\"playout_xes\":" + (playout.empty() ? "null" : quote(playout)) +
      ",\"playout_error\":" + (playout_error.empty() ? "null" : quote(playout_error)) + '}', "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

#include "workflow_input_route.hpp"
#include "graph_alignment_route.hpp"
#include "saved_dfg_projection_route.hpp"
#include "inductive_input_route.hpp"
#include "process_tree_alignment_route.hpp"
#include "petri_anti_multi_route.hpp"
#include "model_conversion_route.hpp"
#include "tree_reduction_route.hpp"
#include "original_model_context_route.hpp"
#include "original_features_route.hpp"
#include "original_label_splitting_route.hpp"
#include "original_log_query_route.hpp"
#include "case_description_route.hpp"
#include "reference_log_filter_route.hpp"
#include "table_attribute_repetition_route.hpp"
#include "table_between_filter_route.hpp"
#include "table_case_filter_route.hpp"
#include "table_paths_filter_route.hpp"
#include "table_timestamp_filter_route.hpp"
#include "table_variants_filter_route.hpp"
#include "table_attributes_filter_route.hpp"
#include "log_attributes_filter_route.hpp"
#include "log_variants_filter_route.hpp"
#include "log_timestamp_filter_route.hpp"
#include "ltl_filter_route.hpp"
#include "monte_carlo_route.hpp"
#include "playout_route.hpp"
#include "original_decision_route.hpp"
#include "workbench_typed_traces.hpp"
#include "frame_case_groups.hpp"
#include "original_declare_route.hpp"
#include "original_log_skeleton_route.hpp"
#include "original_footprints_route.hpp"
#include "original_genetic_matrix_route.hpp"
#include "original_embedding_route.hpp"
#include "exact_filter_discovery_route.hpp"
#include "original_edit_distance_route.hpp"
#include "original_bose_route.hpp"
#include "original_discovery_route.hpp"
#include "original_petri_analysis_route.hpp"
#include "original_root_cause_route.hpp"
#include "original_anonymization_route.hpp"
#include "original_quality_route.hpp"
#include "original_clustering_route.hpp"
#include "original_organizational_route.hpp"
#include "original_temporal_route.hpp"
#include "original_timing_route.hpp"
#include "original_time_analysis_route.hpp"
#include "original_structural_inputs_route.hpp"
#include "original_emd_route.hpp"
#include "original_object_centric_playout_route.hpp"

bool handle_literal_controls_request(const httplib::Request&, httplib::Response&, std::string_view);

// Cached-session adapter for the bounded classic ILP miner. The log is
// intentionally taken from the latest /api/mine session so this endpoint does
// not accept uploads or perform any implicit re-importing.
void handle_ilp_mine(const httplib::Request& request,
                     httplib::Response& response) {
  if (handle_literal_controls_request(request, response, "ilp")) return;
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "ilp_activity_key", "ilp_artificial_start_activity",
        "ilp_artificial_end_activity", "ilp_alpha", "ilp_causal_relation",
        "ilp_noise_threshold", "ilp_max_nodes", "source_id", "include_pnml"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key)) {
        throw std::invalid_argument("unknown ILP parameter: " + key);
      }
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_model = discovery_model_requested(request, *session);
    auto options = minera::parse_ilp_miner_params(lookup, present);
    options.cancelled = connection_cancel_hook(request);
    if (options.max_nodes > kServerIlpMaxNodes) {
      throw std::invalid_argument("ilp_max_nodes exceeds the server safety cap");
    }
    const auto result = minera::mine_ilp(require_prepared_log(*session), options);
    auto body = minera::ilp_miner_json(result);
    if (include_model) body = discovery_model_json(std::move(body), result.net,
        result.markings, *session, result.diagnostics.computed);
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Cached-session adapter for bounded classic genetic discovery. The
// source log is the latest /api/mine session and all evolutionary limits are
// checked again at the server boundary.
void handle_genetic_request(const httplib::Request& request,
                            httplib::Response& response,
                            bool convert_matrix) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "genetic_activity_key", "genetic_seed", "genetic_population_size",
        "genetic_timestamp_key", "genetic_case_id_key",
        "genetic_generations", "genetic_elitism_rate",
        "genetic_crossover_rate", "genetic_mutation_rate",
        "genetic_elitism_min_sample", "genetic_max_activities",
        "genetic_max_states", "genetic_conversion_variant", "source_id", "include_pnml"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown genetic parameter: " + key);
      if (!convert_matrix && key == "genetic_conversion_variant")
        throw std::invalid_argument(
            "genetic_conversion_variant requires the conversion endpoint");
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_model = discovery_model_requested(request, *session);
    auto options = minera::parse_genetic_miner_params(lookup, present);
    options.cancelled = connection_cancel_hook(request);
    if (options.population_size > kServerGeneticMaxPopulation ||
        options.generations > kServerGeneticMaxGenerations ||
        options.max_states > kServerGeneticMaxStates) {
      throw std::invalid_argument("genetic safety bound exceeded");
    }
    const auto result = minera::mine_genetic(require_prepared_log(*session), options);
    if (convert_matrix) {
      const auto variant = request.has_param("genetic_conversion_variant")
          ? minera::parse_genetic_matrix_conversion_variant(
                request.get_param_value("genetic_conversion_variant"))
          : minera::GeneticMatrixConversionVariant::kToPetriNet;
      const auto converted = minera::convert_genetic_matrix(result.matrix, variant);
      auto body = minera::genetic_matrix_conversion_json(converted);
      if (include_model) body = discovery_model_json(std::move(body), converted.net,
          converted.markings, *session, result.diagnostics.computed);
      response.set_content(body, "application/json");
    } else {
      auto body = minera::genetic_miner_json(result);
      if (include_model) body = discovery_model_json(std::move(body), result.net,
          result.markings, *session, result.diagnostics.computed);
      response.set_content(body, "application/json");
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_genetic_mine(const httplib::Request& request,
                         httplib::Response& response) {
  handle_genetic_request(request, response, false);
}

void handle_genetic_matrix_conversion(const httplib::Request& request,
                                      httplib::Response& response) {
  handle_genetic_request(request, response, true);
}

// Cached-session adapter for native event-data conversion views.
bool transformation_source_requested(const httplib::Request& request,
                                      const MinedSession& session);

struct PreparationLogView {
  std::string id;
  std::string name;
  const minera::EventLog* log;
};

// An XES export embedded in a larger response, as `"<field>":<xes>,
// "<field>_error":null`. When the writer refuses the log (text XML cannot
// carry, a native NA attribute) the XES is null and the error field holds the
// message, so the route keeps its main result (as the workbench routes do with
// xes_error).
template <class Write>
std::string embedded_xes_fields(const std::string& field, Write&& write) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  std::string xes;
  try {
    xes = write();
  } catch (const std::exception& error) {
    return "\"" + field + "\":null,\"" + field + "_error\":" + quote(error.what());
  }
  return "\"" + field + "\":" + quote(xes) + ",\"" + field + "_error\":null";
}

std::string preparation_json(const MinedSession& session, std::string result,
                             const std::vector<PreparationLogView>& outputs = {}) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  std::string body = "{\"family\":\"LOG_PREPARATION\",\"source_id\":" +
      quote(std::to_string(session.query_source_id)) + ",\"result\":" + result +
      ",\"outputs\":[";
  for (std::size_t i = 0; i < outputs.size(); ++i) {
    if (i) body += ',';
    const auto& output = outputs[i];
    std::string activity_attribute = "concept:name";
    bool complete = true, first = true;
    for (const auto& trace : output.log->traces) for (const auto& event : trace.events) {
      const auto key = event.activity_source_key.empty() ? "concept:name" : event.activity_source_key;
      if (first) { activity_attribute = key; first = false; }
      complete = complete && !event.activity.empty() && key == activity_attribute;
    }
    minera::XesExportOptions options;  // nulls omitted, as pm4py writes None/NaN
    body += "{\"id\":" + quote(output.id) + ",\"name\":" + quote(output.name) +
        ",\"case_count\":" + std::to_string(output.log->trace_count()) +
        ",\"event_count\":" + std::to_string(output.log->event_count()) +
        ",\"activity_attribute\":" + quote(activity_attribute) +
        ",\"complete_activity_field\":" + std::string(complete ? "true" : "false") + ',' +
        embedded_xes_fields("xes", [&] { return minera::serialize_xes(*output.log, options); }) + '}';
  }
  body += "]}";
  std::lock_guard<std::mutex> lock(g_session_mutex);
  if (!g_session || g_session->query_source_id != session.query_source_id)
    throw std::invalid_argument("the source log changed during preparation; run again");
  return body;
}

void handle_log_conversion(const httplib::Request& request,
                           httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }

    static const std::set<std::string> allowed = {
        "log_conversion_variant",
        "log_conversion_include_case_attributes",
        "log_conversion_case_attribute_prefix",
        "log_conversion_case_id_key",
        "log_conversion_stream_postprocessing",
        "log_conversion_max_rows_to_materialize",
        "log_conversion_deep_copy",
        "log_conversion_compress",
        "log_conversion_lazy_output",
        "log_conversion_graph_case_id_attribute",
        "log_conversion_include_df",
        "log_conversion_case_attributes_as_nodes",
        "log_conversion_event_attributes_as_nodes",
        "log_conversion_return_variants",
        "log_conversion_max_variants_to_return",
        "log_conversion_max_graph_nodes",
        "log_conversion_max_graph_edges", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown log conversion parameter: " +
                                    key);
    }
    for (const auto& [key, value] : request.files) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown log conversion parameter: " +
                                    key);
    }

    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      if (request.has_param(key)) return request.get_param_value(key);
      if (request.has_file(key)) return request.get_file_value(key).content;
      return std::string{};
    };
    const auto present = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) || request.has_file(key);
    };
    const bool include_source = transformation_source_requested(request, *session);
    auto options = minera::parse_log_conversion_params(lookup, present);
    if (!options.max_rows_to_materialize) {
      options.max_rows_to_materialize = kServerLogConversionMaxRows;
    } else if (*options.max_rows_to_materialize >
               kServerLogConversionMaxRows) {
      throw std::invalid_argument(
          "log_conversion_max_rows_to_materialize exceeds the server safety cap");
    }
    if (options.max_graph_nodes > kServerLogConversionMaxGraphNodes) {
      if (present("log_conversion_max_graph_nodes"))
        throw std::invalid_argument(
            "log_conversion_max_graph_nodes exceeds the server safety cap");
      options.max_graph_nodes = kServerLogConversionMaxGraphNodes;
    }
    if (options.max_graph_edges > kServerLogConversionMaxGraphEdges) {
      if (present("log_conversion_max_graph_edges"))
        throw std::invalid_argument(
            "log_conversion_max_graph_edges exceeds the server safety cap");
      options.max_graph_edges = kServerLogConversionMaxGraphEdges;
    }
    if (!options.max_variants_to_return ||
        *options.max_variants_to_return == 0) {
      options.max_variants_to_return = kServerLogConversionMaxVariants;
    } else if (*options.max_variants_to_return >
               kServerLogConversionMaxVariants) {
      throw std::invalid_argument(
          "log_conversion_max_variants_to_return exceeds the server safety cap");
    }
    const auto result = [&]() -> minera::LogConversionResult {
      if (!session->active_source) return minera::convert_event_log(require_prepared_log(*session),options);
      const auto data = session_selected_view(*session);
      minera::LogConversionResult converted; converted.variant = options.variant;
      switch (options.variant) {
        case minera::LogConversionVariant::kToEventLog: converted.log = minera::event_data_to_event_log(data,options); break;
        case minera::LogConversionVariant::kToEventStream: converted.stream = minera::event_data_to_event_stream(data,options); break;
        case minera::LogConversionVariant::kToDataFrame:
          converted.table = minera::event_data_to_table(data,options);
          if(options.lazy_output) converted.lazy_table = minera::event_data_to_lazy_table(data,options);
          break;
        default: return minera::convert_event_log(require_prepared_log(*session),options);
      }
      return converted;
    }();
    auto body = minera::log_conversion_json(result);
    if (session->active_source && result.variant == minera::LogConversionVariant::kToDataFrame) {
      body.pop_back(); body += ",\"native_table\":" + minera::serialize_event_table_input_json(result.table) + '}';
    }
    if (include_source) {
      const bool log_output = result.variant == minera::LogConversionVariant::kToEventLog ||
          result.variant == minera::LogConversionVariant::kOneTracePerVariant ||
          result.variant == minera::LogConversionVariant::kAllTracesPerVariant;
      body = preparation_json(*session, std::move(body), log_output
          ? std::vector<PreparationLogView>{{"log", "Converted log", &result.log}}
          : std::vector<PreparationLogView>{});
    }
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Hidden cached-session adapter for bounded organizational SNA metrics.
void handle_organizational_sna(const httplib::Request& request,
                               httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "sna_variant", "sna_activity_attribute", "sna_resource_attribute",
        "sna_case_id_attribute",
        "sna_beta", "sna_n", "sna_metric_normalization",
        "sna_max_resources", "sna_max_edges"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown organizational SNA parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options = minera::parse_organizational_sna_params(lookup, present);
    const auto result = minera::discover_organizational_sna(require_prepared_log(*session), options);
    response.set_content(minera::organizational_sna_json(result),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

bool organizational_source_requested(const httplib::Request& request,
                                     const MinedSession& session) {
  if (request.has_param("source_id") && request.get_param_value("source_id") !=
      std::to_string(session.query_source_id))
    throw std::invalid_argument("the source log changed; refresh the organizational source");
  if (!request.has_param("include_source")) return false;
  const auto value = request.get_param_value("include_source");
  if (value != "true" && value != "false")
    throw std::invalid_argument("include_source must be true or false");
  if (value == "true" && !request.has_param("source_id"))
    throw std::invalid_argument("source_id is required for organizational analysis");
  return value == "true";
}

std::string organizational_response(const httplib::Request& request,
                                   const MinedSession& session,
                                   std::string payload, bool include_source) {
  if (request.has_param("source_id")) {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    if (!g_session || g_session->query_source_id != session.query_source_id)
      throw std::invalid_argument("the source log changed during organizational analysis; refresh and run again");
  }
  if (!include_source) return payload;
  if (payload.empty() || payload.back() != '}')
    throw std::logic_error("organizational response is not a JSON object");
  const auto quote = minera::embedding_runtime::detail::escape_json;
  payload.pop_back();
  return payload + ",\"input_context\":{\"source_id\":" + quote(std::to_string(session.query_source_id)) +
      ",\"dataset\":" + quote(session.dataset) + ",\"case_count\":" + std::to_string(require_prepared_log(session).trace_count()) +
      ",\"event_count\":" + std::to_string(require_prepared_log(session).event_count()) + "}}";
}

void handle_network_analysis(const httplib::Request& request, httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no cached log; run /api/mine first"), "application/json"); return; }
    static const std::set<std::string> allowed = {
      "network_analysis_variant", "network_analysis_sorting_attribute", "network_analysis_timestamp_attribute",
      "network_analysis_source_node_attribute", "network_analysis_target_node_attribute",
      "network_analysis_edge_attribute", "network_analysis_edge_reference",
      "network_analysis_out_relation_attribute", "network_analysis_in_relation_attribute",
      "network_analysis_include_performance", "network_analysis_business_hours",
      "network_analysis_business_hour_slots", "network_analysis_max_rows", "network_analysis_max_values", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown network analysis parameter: " + key); }
    const auto lookup = [&](std::string_view n) { const auto k = std::string(n); return request.has_param(k) ? request.get_param_value(k) : std::string{}; };
    const auto present = [&](std::string_view n) { return request.has_param(std::string(n)); };
    const auto options = minera::parse_network_analysis_params(lookup, present);
    const bool include_source = organizational_source_requested(request, *session);
    response.set_content(organizational_response(request, *session,
        minera::network_analysis_json(minera::discover_network_analysis(require_prepared_log(*session), options)), include_source), "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

void handle_link_analysis(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "link_analysis_out_column", "link_analysis_in_column",
        "link_analysis_sorting_column", "link_analysis_index_column",
        "link_analysis_look_forward",
        "link_analysis_keep_first_occurrence", "link_analysis_propagate",
        "link_analysis_max_links", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown link analysis parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_source = transformation_source_requested(request, *session);
    const auto options = minera::parse_link_analysis_params(lookup, present);
    auto payload = minera::link_analysis_json(
        minera::discover_link_analysis(require_prepared_log(*session), options));
    if (include_source) {
      payload.pop_back();
      payload += ",\"source_id\":" + minera::embedding_runtime::detail::escape_json(
          std::to_string(session->query_source_id)) + '}';
      std::lock_guard<std::mutex> lock(g_session_mutex);
      if (!g_session || g_session->query_source_id != session->query_source_id)
        throw std::invalid_argument("the source log changed during link analysis; run again");
    }
    response.set_content(payload, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_roles(const httplib::Request& request, httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no cached log; run /api/mine first"), "application/json"); return; }
    static const std::set<std::string> allowed = {"roles_variant", "roles_activity_attribute", "roles_resource_attribute", "roles_threshold", "roles_max_resources", "roles_max_activities", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown roles parameter: " + key); }
    const auto lookup = [&](std::string_view n) { const auto k = std::string(n); return request.has_param(k) ? request.get_param_value(k) : std::string{}; };
    const auto present = [&](std::string_view n) { return request.has_param(std::string(n)); };
    const auto options = minera::parse_role_discovery_params(lookup, present);
    const bool include_source = organizational_source_requested(request, *session);
    response.set_content(organizational_response(request, *session,
        minera::role_discovery_json(minera::discover_roles(require_prepared_log(*session), options)), include_source), "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

void handle_resource_profiles(const httplib::Request& request, httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no cached log; run /api/mine first"), "application/json"); return; }
    static const std::set<std::string> allowed = {"resource_profiles_metric", "resource_profiles_activity_attribute", "resource_profiles_resource_attribute", "resource_profiles_timestamp_attribute", "resource_profiles_start_timestamp_attribute", "resource_profiles_case_id_attribute", "resource_profiles_t1", "resource_profiles_t2", "resource_profiles_resource", "resource_profiles_activity", "resource_profiles_resource2", "resource_profiles_max_resources", "resource_profiles_max_rows", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown resource profile parameter: " + key); }
    const auto lookup = [&](std::string_view n) { const auto k = std::string(n); return request.has_param(k) ? request.get_param_value(k) : std::string{}; };
    const auto present = [&](std::string_view n) { return request.has_param(std::string(n)); };
    const auto options = minera::parse_resource_profiles_params(lookup, present);
    const bool include_source = organizational_source_requested(request, *session);
    response.set_content(organizational_response(request, *session,
        minera::resource_profiles_json(minera::discover_resource_profiles(require_prepared_log(*session), options)), include_source), "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

void handle_knowledge_injection(const httplib::Request& request,
                                httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "knowledge_variant", "knowledge_description", "knowledge_query",
        "knowledge_database_schema", "knowledge_max_input_bytes",
        "knowledge_max_prompt_bytes"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown knowledge parameter: " + key);
    }
    for (const auto& [key, value] : request.files) {
      if (!allowed.contains(key)) throw std::invalid_argument("unknown knowledge field: " + key);
      if (request.has_param(key)) throw std::invalid_argument("duplicate knowledge field: " + key);
      if (!value.filename.empty()) throw std::invalid_argument("knowledge fields must be text");
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      if (request.has_file(key)) return form_field(request, key);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name)) || request.has_file(std::string(name));
    };
    response.set_content(
        minera::knowledge_injection_json(minera::build_knowledge_prompt(
            minera::parse_knowledge_injection_params(lookup, present))),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

#include "knowledge_exact_route.hpp"

// Relays a runtime reply only when it is a JSON object with a client-facing
// status; anything else (HTML error pages, truncated JSON, redirects) becomes
// a 502 JSON error that names the runtime and its status.
void forward_runtime_response(httplib::Response& response, const httplib::Result& result,
                              std::string_view runtime) {
  const int status = result->status;
  const bool usable_status = (status >= 200 && status < 300) || (status >= 400 && status <= 599);
  if (!usable_status || !minera::llm_runtime::is_json_object(result->body)) {
    response.status = 502;
    response.set_content(error_json(std::string(runtime) + " returned an invalid response (HTTP " +
                                    std::to_string(status) + ", expected a JSON object)"),
                         "application/json");
    return;
  }
  response.status = status;
  response.set_content(result->body, "application/json");
}

// Response headers a cross-origin page may read (fetch hides every header
// outside the CORS-safelisted ones unless the server exposes it): the
// process-tree playout truncation flag and the filtered-log counts.
constexpr const char* kExposedResponseHeaders =
    "X-Minera-Truncated, X-Minera-Case-Count, X-Minera-Event-Count";

bool llm_origin_allowed(const httplib::Request& request, httplib::Response& response) {
  if (!request.has_header("Origin")) return true;
  const auto origin = request.get_header_value("Origin");
  if (!g_allowed_origins.contains(origin)) {
    response.status = 403;
    response.set_content(error_json("LLM requests must come from the local Minera application"), "application/json");
    return false;
  }
  response.set_header("Access-Control-Allow-Origin", origin);
  response.set_header("Access-Control-Expose-Headers", kExposedResponseHeaders);
  return true;
}

void handle_llm_status(const httplib::Request& request, httplib::Response& response) {
  if (!llm_origin_allowed(request, response)) return;
  if (g_llm_runtime_url.empty()) {
    response.set_content("{\"family\":\"LLM_RUNTIME\",\"ready\":false,\"providers\":[],\"error\":\"Start the optional LLM runtime and configure --llm-runtime-url\"}", "application/json");
    return;
  }
  try {
    if (!request.params.empty()) throw std::invalid_argument("LLM status does not accept query parameters");
    const auto result = minera::llm_runtime::request(g_llm_runtime_url, "/health");
    forward_runtime_response(response, result, "LLM runtime");
  } catch (const std::exception& error) {
    response.status = 502; response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_llm_complete(const httplib::Request& request, httplib::Response& response) {
  if (!llm_origin_allowed(request, response)) return;
  if (g_llm_runtime_url.empty()) {
    response.status = 503;
    response.set_content(error_json("No LLM runtime configured; start it and pass --llm-runtime-url"), "application/json");
    return;
  }
  try {
    if (!request.params.empty()) throw std::invalid_argument("LLM completion accepts JSON body fields, not query parameters");
    const auto content_type = request.get_header_value("Content-Type");
    if (content_type.substr(0, content_type.find(';')) != "application/json") {
      response.status = 415; response.set_content(error_json("LLM completion requires application/json"), "application/json"); return;
    }
    if (request.body.size() > minera::llm_runtime::max_input_bytes) {
      response.status = 413; response.set_content(error_json("LLM request exceeds the application input bound"), "application/json"); return;
    }
    const auto result = minera::llm_runtime::request(g_llm_runtime_url, "/complete", &request.body);
    forward_runtime_response(response, result, "LLM runtime");
  } catch (const std::exception& error) {
    response.status = 502; response.set_content(error_json(error.what()), "application/json");
  }
}

std::shared_ptr<const MinedSession> query_session(const httplib::Request& request){
  std::shared_ptr<const MinedSession> session;{std::lock_guard<std::mutex> lock(g_session_mutex);session=g_session;}
  if(!session)throw std::invalid_argument("no cached log; open a CSV or XES log first");
  if(request.has_param("source_id")&&request.get_param_value("source_id")!=std::to_string(session->query_source_id))throw std::invalid_argument("the source log changed; refresh the query workspace");
  return session;
}
void validate_query_fields(const httplib::Request& request){
  static const std::set<std::string> allowed={"engine","limit","source_id","mode","format","preserve_nulls"};
  for(const auto& [key,value]:request.params){(void)value;if(!allowed.contains(key))throw std::invalid_argument("unknown query parameter: "+key);}
  if(request.body.empty()||request.body.size()>1024u*1024u)throw std::invalid_argument("SQL must be nonempty and within 1 MiB");
}
std::string query_engine(const httplib::Request& request){const auto engine=request.has_param("engine")?request.get_param_value("engine"):"sqlite";if(engine!="sqlite"&&engine!="duckdb")throw std::invalid_argument("query engine must be sqlite or duckdb");return engine;}
std::size_t query_limit(const httplib::Request& request,std::size_t fallback){
  if(!request.has_param("limit"))return fallback;
  const auto text=request.get_param_value("limit");std::size_t limit=0;const auto parsed=std::from_chars(text.data(),text.data()+text.size(),limit);
  if(parsed.ec!=std::errc{}||parsed.ptr!=text.data()+text.size()||limit<1||limit>1000000)throw std::invalid_argument("query limit must be from 1 through 1000000");return limit;
}
std::string duckdb_query_body(const minera::LogQueryTable& table,std::string_view sql,std::size_t limit,std::string_view source){
  const auto quote=minera::embedding_runtime::detail::escape_json;
  return "{\"sql\":"+quote(sql)+",\"max_rows\":"+std::to_string(limit)+",\"source_id\":"+quote(source)+",\"data\":"+minera::log_query_table_json(table)+'}';
}
#include "exact_log_query_route.hpp"

void handle_log_query_schema(const httplib::Request& request,httplib::Response& response){
 try{
  const auto session=query_session(request);const auto table=source_query_schema(*session);const auto quote=minera::embedding_runtime::detail::escape_json;
  std::string body="{\"family\":\"LOG_QUERY_SCHEMA\",\"source_id\":"+quote(std::to_string(session->query_source_id))+",\"dataset\":"+quote(session->dataset)+",\"event_count\":"+std::to_string(table.row_count)+",\"case_count\":"+(session->log_ready ? std::to_string(require_prepared_log(*session).trace_count()) : std::string("null"))+",\"table_name\":\"dataframe\",\"event_index_column\":"+quote(table.event_index_column)+",\"sqlite_available\":"+(minera::sqlite_log_query_available()?"true":"false")+",\"duckdb_configured\":"+(!g_query_runtime_url.empty()?"true":"false")+",\"columns\":[";
  for(std::size_t c=0;c<table.columns.size();++c){if(c)body+=',';body+=quote(table.columns[c]);}body+="],\"cluster_runtime_configured\":"+std::string(!g_query_runtime_url.empty()?"true":"false")+"}";response.set_content(body,"application/json");
 }catch(const std::exception& error){response.status=400;response.set_content(error_json(error.what()),"application/json");}
}
void handle_log_query(const httplib::Request& request,httplib::Response& response){
 if(exact_log_query_requested(request)){handle_exact_log_query(request,response,false);return;}
 try{
  validate_query_fields(request);const auto session=query_session(request);const auto table=cached_source_query_table(*session);const auto engine=query_engine(request);const auto limit=query_limit(request,1000);const auto source=std::to_string(session->query_source_id);
  if(engine=="sqlite"){
   minera::LogQueryOptions options;options.max_rows=limit;const auto result=minera::query_log_sqlite(table,request.body,options);auto body=minera::log_query_json(result);body.pop_back();body+=",\"source_id\":\""+source+"\"}";response.set_content(body,"application/json");
  }else{
   if(g_query_runtime_url.empty())throw std::invalid_argument("DuckDB requires --query-runtime-url and scripts/query_runtime.py");
   const auto body=duckdb_query_body(table,request.body,limit,source);const auto result=minera::query_runtime::request(g_query_runtime_url,"/query",&body);forward_runtime_response(response,result,"query runtime");
  }
 }catch(const std::exception& error){response.status=400;response.set_content(error_json(error.what()),"application/json");}
}
void handle_log_query_export(const httplib::Request& request,httplib::Response& response){
 if(exact_log_query_requested(request)){handle_exact_log_query(request,response,true);return;}
 try{
  validate_query_fields(request);if(!request.has_param("source_id"))throw std::invalid_argument("source_id is required for filtered log export");
  const auto session=query_session(request);const auto table=cached_source_query_table(*session);const auto engine=query_engine(request);std::vector<std::size_t> indices;
  if(engine=="sqlite"){
   minera::LogQueryOptions options;options.max_rows=1000000;options.max_output_bytes=256u*1024u*1024u;const auto result=minera::query_log_sqlite(table,request.body,options);if(!result.can_filter||result.output_truncated)throw std::invalid_argument("filter SQL must return valid event indices for a complete selection");indices=result.selected_event_indices;
  }else{
   if(g_query_runtime_url.empty())throw std::invalid_argument("DuckDB requires --query-runtime-url");
   const auto body=duckdb_query_body(table,request.body,1000000,std::to_string(session->query_source_id));const auto result=minera::query_runtime::request(g_query_runtime_url,"/select",&body);if(result->status!=200){forward_runtime_response(response,result,"query runtime");if(response.status<400){response.status=502;response.set_content(error_json("query runtime returned HTTP "+std::to_string(result->status)+" for a filter selection"),"application/json");}return;}indices=minera::query_runtime::parse_indices(result->body,table.table.rows.size());
  }
  const auto mode=request.has_param("mode")?request.get_param_value("mode"):"cases";if(mode!="cases"&&mode!="events")throw std::invalid_argument("filter mode must be cases or events");
  const auto format=request.has_param("format")?request.get_param_value("format"):"xes";
  if(format=="json"){
    const auto body=active_source_table_json(*session,indices,mode=="cases");
    response.set_header("X-Minera-Event-Count",std::to_string(active_source_selected_row_count(*session,indices,mode=="cases")));
    if(session->log_ready){const auto selected=select_active_source_rows(*session,indices,mode=="cases");response.set_header("X-Minera-Case-Count",std::to_string(selected.trace_count()));}
    response.set_content(body,"application/json");
  }else if(format=="xes"){
    const auto filtered=select_active_source_rows(*session,indices,mode=="cases");
    response.set_header("X-Minera-Event-Count",std::to_string(filtered.event_count()));response.set_header("X-Minera-Case-Count",std::to_string(filtered.trace_count()));
    minera::XesExportOptions options;options.preserve_nulls=ocel_query_bool(request,"preserve_nulls",false);options.standard_keys=standard_keys_for_session(*session);options.utc_timestamps=options.standard_keys;/* pandas-normalized UTC clock (W1-2) */response.set_content(minera::serialize_xes(filtered,options),"application/xml");
  }else throw std::invalid_argument("filter export format must be xes or json");
 }catch(const std::exception& error){response.status=400;response.set_content(error_json(error.what()),"application/json");}
}

void handle_log_cluster(const httplib::Request& request,httplib::Response& response){
 try{
  static const std::set<std::string> allowed={"source_id","name","format","activity_attribute","preserve_nulls"};
  for(const auto& [key,value]:request.params){(void)value;if(!allowed.contains(key)||request.params.count(key)!=1)throw std::invalid_argument("unknown or duplicate cluster parameter: "+key);}
  if(!request.has_param("source_id"))throw std::invalid_argument("source_id is required for case clustering");
  if(request.body.size()>1024u*1024u)throw std::invalid_argument("cluster regex exceeds 1 MiB");
  if(g_query_runtime_url.empty()){response.status=503;response.set_content(error_json("case clustering requires --query-runtime-url and scripts/query_runtime.py"),"application/json");return;}
  const auto session=query_session(request);const auto name=request.has_param("name")?request.get_param_value("name"):"";const auto activity=request.has_param("activity_attribute")?request.get_param_value("activity_attribute"):"";
  const auto indices=minera::log_cluster_runtime::select(g_query_runtime_url,require_prepared_log(*session),request.body,activity);const auto filtered=minera::filter_query_events(require_prepared_log(*session),indices,true);
  response.set_header("X-Minera-Event-Count",std::to_string(filtered.event_count()));response.set_header("X-Minera-Case-Count",std::to_string(filtered.trace_count()));
  const auto format=request.has_param("format")?request.get_param_value("format"):"summary";
  if(format=="summary")response.set_content(minera::log_cluster_runtime::summary(filtered,name,request.body,indices,std::to_string(session->query_source_id)),"application/json");
  else if(format=="xes"){minera::XesExportOptions options;options.preserve_nulls=ocel_query_bool(request,"preserve_nulls",false);options.standard_keys=standard_keys_for_session(*session);options.utc_timestamps=options.standard_keys;/* pandas-normalized UTC clock (W1-2) */response.set_content(minera::serialize_xes(filtered,options),"application/xml");}
  else if(format=="json")response.set_content(active_source_table_json_from_log_indices(*session,indices,true),"application/json");
  else throw std::invalid_argument("cluster format must be summary, xes or json");
 }catch(const std::exception& error){response.status=400;response.set_content(error_json(error.what()),"application/json");}
}

void handle_llm_context(const httplib::Request& request,httplib::Response& response){
 try{
  for(const auto& [key,value]:request.params){(void)value;if(!minera::context_tools::fields.contains(key)||request.params.count(key)!=1)throw std::invalid_argument("unknown or duplicate context parameter: "+key);}
  for(const auto& [key,file]:request.files){(void)file;if(key!="ocel"&&!minera::context_tools::fields.contains(key))throw std::invalid_argument("unknown context field: "+key);if(request.files.count(key)!=1||request.has_param(key))throw std::invalid_argument("duplicate context field: "+key);}
  const auto get=[&](std::string_view name){const auto key=std::string(name);return request.has_param(key)?request.get_param_value(key):request.get_file_value(key).content;};
  const auto has=[&](std::string_view name){return request.has_param(std::string(name))||request.has_file(std::string(name));};const auto options=minera::context_tools::options(get,has);minera::LlmContextResult result;std::string source;
  if(minera::llm_context_is_ocel(options.variant)){
   if(!request.has_file("ocel"))throw std::invalid_argument("OCEL context requires its original OCEL JSON file");const auto& body=request.get_file_value("ocel").content;result=minera::build_llm_context(minera::parse_ocel_json(body),options);source=has("source_id")?get("source_id"):"ocel-upload";
  }else{
   if(request.has_file("ocel"))throw std::invalid_argument("traditional context cannot use an OCEL file");if(!has("source_id"))throw std::invalid_argument("source_id is required for a cached-log context");const auto session=query_session(request);source=std::to_string(session->query_source_id);if(get("source_id")!=source)throw std::invalid_argument("the source log changed; refresh the context source");
   const minera::PetriNet* net=nullptr;const minera::PnmlDocument* document=nullptr;
   if(options.variant=="petri_net"){const auto miner=has("miner")?get("miner"):"inductive";const auto found=session->nets.find(miner);if(found==session->nets.end())throw std::invalid_argument("the requested context model is unavailable");net=&found->second;if(miner=="imported"&&session->imported_document)document=&*session->imported_document;}
   result=minera::build_llm_context(require_prepared_log(*session),options,net,document);
  }
  response.set_content(minera::llm_context_json(result,source),"application/json");
 }catch(const std::exception& error){response.status=400;response.set_content(error_json(error.what()),"application/json");}
}

void handle_local_diagnostics(const httplib::Request& request, httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no cached log; run /api/mine first"), "application/json"); return; }
    static const std::set<std::string> allowed = {"local_diagnostics_group_attribute", "local_diagnostics_resource_attribute", "local_diagnostics_activity_attribute", "local_diagnostics_groups", "local_diagnostics_groups_json", "local_diagnostics_max_groups", "local_diagnostics_max_resources", "local_diagnostics_max_rows", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown local diagnostics parameter: " + key); }
    const auto lookup = [&](std::string_view n) { const auto k = std::string(n); return request.has_param(k) ? request.get_param_value(k) : std::string{}; };
    const auto present = [&](std::string_view n) { return request.has_param(std::string(n)); };
    const auto options = minera::parse_local_diagnostics_params(lookup, present);
    const bool include_source = organizational_source_requested(request, *session);
    response.set_content(organizational_response(request, *session,
        minera::local_diagnostics_json(minera::discover_local_diagnostics(require_prepared_log(*session), options)), include_source), "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

bool clustering_cases_requested(const httplib::Request& request,
                                const MinedSession& session) {
  if (request.has_param("source_id") && request.get_param_value("source_id") !=
      std::to_string(session.query_source_id))
    throw std::invalid_argument("the source log changed; refresh the clustering source");
  if (!request.has_param("include_cases")) return false;
  const auto value = request.get_param_value("include_cases");
  if (value != "true" && value != "false")
    throw std::invalid_argument("include_cases must be true or false");
  if (value == "false") return false;
  if (!request.has_param("source_id"))
    throw std::invalid_argument("source_id is required for clustering case analysis");
  return true;
}

std::string clustering_analysis_json(std::shared_ptr<ClusteringAnalysis> analysis,
                                     std::string result_json) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  if (analysis->profiles) {
    // The optional workflow includes native centroids; legacy JSON stays stable.
    std::ostringstream centroids;
    centroids.precision(std::numeric_limits<double>::max_digits10);
    centroids << '[';
    const auto& rows = analysis->profiles->centroids;
    for (std::size_t i = 0; i < rows.size(); ++i) {
      if (i) centroids << ',';
      centroids << '[';
      for (std::size_t j = 0; j < rows[i].size(); ++j) {
        if (j) centroids << ',';
        centroids << rows[i][j];
      }
      centroids << ']';
    }
    centroids << ']';
    result_json.pop_back();
    result_json += ",\"centroids\":" + centroids.str() + '}';
  }
  analysis->id = std::to_string(++g_clustering_sequence);
  std::string body = "{\"family\":\"CLUSTER_ANALYSIS\",\"analysis_id\":" + quote(analysis->id) +
      ",\"source_id\":" + quote(std::to_string(analysis->source->query_source_id)) +
      ",\"result\":" + result_json + ",\"cases\":[";
  for (std::size_t i = 0; i < require_prepared_log(*analysis->source).traces.size(); ++i) {
    if (i) body += ',';
    const auto& trace = require_prepared_log(*analysis->source).traces[i];
    body += "{\"index\":" + std::to_string(i) + ",\"case_id\":" + quote(trace.case_id) +
        ",\"event_count\":" + std::to_string(trace.events.size()) + '}';
  }
  body += "],\"groups\":[";
  for (std::size_t i = 0; i < analysis->groups.size(); ++i) {
    if (i) body += ',';
    const auto& group = analysis->groups[i];
    body += "{\"name\":" + quote(group.name) + ",\"trace_indices\":[";
    for (std::size_t j = 0; j < group.trace_indices.size(); ++j) {
      if (j) body += ',';
      body += std::to_string(group.trace_indices[j]);
    }
    body += "]}";
  }
  body += "]}";
  std::lock_guard<std::mutex> lock(g_session_mutex);
  if (!g_session || g_session->query_source_id != analysis->source->query_source_id)
    throw std::invalid_argument("the source log changed during clustering; run again");
  g_clustering_analysis = std::move(analysis);
  return body;
}

std::size_t clustering_index(std::string_view text) {
  std::size_t value = 0;
  const auto parsed = std::from_chars(text.data(), text.data() + text.size(), value);
  if (text.empty() || parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size())
    throw std::invalid_argument("invalid clustering selection index");
  return value;
}

void handle_clustering_export(const httplib::Request& request,
                              httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {"source_id", "analysis_id", "selection", "format", "preserve_nulls"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key)) throw std::invalid_argument("unknown clustering export parameter: " + key);
    }
    for (const auto key : {"source_id", "analysis_id", "selection"})
      if (!request.has_param(key)) throw std::invalid_argument(std::string(key) + " is required for clustering export");
    std::shared_ptr<const ClusteringAnalysis> analysis;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      analysis = g_clustering_analysis;
      if (!analysis || analysis->id != request.get_param_value("analysis_id"))
        throw std::invalid_argument("the clustering analysis was replaced; run clustering again");
      if (!g_session || request.get_param_value("source_id") != std::to_string(g_session->query_source_id) ||
          g_session->query_source_id != analysis->source->query_source_id)
        throw std::invalid_argument("the source log changed; run clustering again");
    }
    const auto selection = request.get_param_value("selection");
    std::vector<std::size_t> indices;
    if (analysis->hierarchy) {
      if (selection.empty() || selection[0] != 'r') throw std::invalid_argument("invalid hierarchy selection");
      const auto* node = &analysis->hierarchy->tree;
      std::size_t position = 1;
      while (position < selection.size()) {
        if (selection[position++] != '/') throw std::invalid_argument("invalid hierarchy path");
        const auto end = selection.find('/', position);
        const auto index = clustering_index(std::string_view(selection).substr(position, end == std::string::npos ? end : end - position));
        if (index >= node->children.size()) throw std::invalid_argument("hierarchy selection is out of range");
        node = &node->children[index];
        position = end == std::string::npos ? selection.size() : end;
      }
      // Round CS: leaves name their group by place (an upload's NaN groups
      // share the name "nan").
      std::set<std::size_t> leaves;
      std::vector<const minera::TraceAttributeClusteringNode*> pending{node};
      while (!pending.empty()) {
        const auto* current = pending.back(); pending.pop_back();
        if (current->leaf && current->size) leaves.insert(current->group);
        for (const auto& child : current->children) pending.push_back(&child);
      }
      for (std::size_t g = 0; g < analysis->groups.size(); ++g) if (leaves.contains(g))
        indices.insert(indices.end(), analysis->groups[g].trace_indices.begin(), analysis->groups[g].trace_indices.end());
    } else {
      if (selection.rfind("c/", 0) != 0) throw std::invalid_argument("invalid profile cluster selection");
      const auto index = clustering_index(std::string_view(selection).substr(2));
      if (!analysis->profiles || index >= analysis->profiles->clusters.size())
        throw std::invalid_argument("profile cluster selection is out of range");
      indices = analysis->profiles->clusters[index];
    }
    std::sort(indices.begin(), indices.end());
    indices.erase(std::unique(indices.begin(), indices.end()), indices.end());
    auto selected = require_prepared_log(*analysis->source);
    selected.traces.clear();
    for (const auto index : indices) selected.traces.push_back(require_prepared_log(*analysis->source).traces.at(index));
    const auto format = request.has_param("format") ? request.get_param_value("format") : "xes";
    response.set_header("X-Minera-Case-Count", std::to_string(selected.trace_count()));
    response.set_header("X-Minera-Event-Count", std::to_string(selected.event_count()));
    if (format == "xes") {
      minera::XesExportOptions options;
      options.preserve_nulls = ocel_query_bool(request, "preserve_nulls", false);
      // A download read by pm4py and reopened with default selectors.
      options.standard_keys = standard_keys_for_session(*analysis->source);
      options.utc_timestamps = options.standard_keys;  // pandas-normalized UTC clock
      response.set_content(minera::serialize_xes(selected, options), "application/xml");
    } else if (format == "json") {
      std::vector<std::size_t> event_indices;
      std::size_t ordinal = 0;
      for (std::size_t trace_index = 0; trace_index < require_prepared_log(*analysis->source).traces.size(); ++trace_index) {
        const auto& trace = require_prepared_log(*analysis->source).traces[trace_index];
        const bool included = std::binary_search(indices.begin(), indices.end(), trace_index);
        for (std::size_t event_index = 0; event_index < trace.events.size(); ++event_index, ++ordinal)
          if (included) event_indices.push_back(ordinal);
      }
      response.set_content(active_source_table_json_from_log_indices(*analysis->source,event_indices,true), "application/json");
    } else throw std::invalid_argument("clustering export format must be xes or json");
  } catch (const std::exception& error) {
    response.status = 400; response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_clustering(const httplib::Request& request, httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status=409; response.set_content(error_json("no cached log; run /api/mine first"),"application/json"); return; }
    static const std::set<std::string> allowed={"clustering_trace_attribute","clustering_activity_attribute","clustering_variant","clustering_alpha","clustering_percent","clustering_max_groups","clustering_max_output_nodes","source_id","include_cases"};
    for (const auto& [k,v] : request.params) { (void)v; if(!allowed.contains(k)) throw std::invalid_argument("unknown clustering parameter: "+k); }
    const auto lookup=[&](std::string_view n){const auto k=std::string(n); return request.has_param(k)?request.get_param_value(k):std::string{};};
    const auto present=[&](std::string_view n){return request.has_param(std::string(n));};
    const bool include_cases = clustering_cases_requested(request, *session);
    const auto o=minera::parse_clustering_params(lookup,present);
    const auto result = minera::discover_trace_attribute_clustering(require_prepared_log(*session),o);
    auto body = minera::trace_attribute_clustering_json(result);
    if (include_cases) {
      auto analysis = std::make_shared<ClusteringAnalysis>();
      analysis->source = session; analysis->hierarchy = result;
      analysis->groups = minera::trace_attribute_clustering_groups(require_prepared_log(*session), o.trace_attribute);
      body = clustering_analysis_json(std::move(analysis), std::move(body));
    }
    response.set_content(body,"application/json");
  } catch (const std::exception& e) { response.status=400; response.set_content(error_json(e.what()),"application/json"); }
}

void handle_profile_clustering(const httplib::Request& request,
                               httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "profile_variant", "profile_cluster_count", "profile_max_iterations", "profile_max_traces",
        "profile_max_features", "profile_seed", "profile_tolerance",
        "profile_activity_attribute",
        "profile_include_activity", "profile_include_succession",
        "profile_trace_string_attributes", "profile_event_string_attributes",
        "profile_trace_numeric_attributes", "profile_event_numeric_attributes",
        "profile_feature_names", "profile_engine", "source_id", "include_cases"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown profile clustering parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_cases = clustering_cases_requested(request, *session);
    // The reference SKLEARN_PROFILES pipeline unless profile_engine=native.
    auto profile_request = minera::parse_profile_clustering_request(lookup, present);
    profile_request.options.standard_keys = standard_keys_for_session(*session);
    const auto& options = profile_request.options;
    if (options.cluster_count > kServerProfileMaxClusters ||
        options.max_iterations > kServerProfileMaxIterations ||
        options.max_traces > kServerProfileMaxTraces ||
        options.max_features > kServerProfileMaxFeatures) {
      throw std::invalid_argument("profile clustering safety bound exceeded");
    }
    const auto result = minera::run_profile_clustering(require_prepared_log(*session), profile_request);
    auto body = minera::profile_clustering_json(result);
    if (include_cases) {
      auto analysis = std::make_shared<ClusteringAnalysis>();
      analysis->source = session; analysis->profiles = result;
      body = clustering_analysis_json(std::move(analysis), std::move(body));
    }
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_chaotic_activities(const httplib::Request& request,
                               httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "chaotic_activity_key", "chaotic_alpha", "chaotic_max_activities",
        "chaotic_max_events"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown chaotic-activities parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_chaotic_activities_params(lookup, present);
    if (options.max_activities > kServerChaoticMaxActivities ||
        options.max_events > kServerChaoticMaxEvents)
      throw std::invalid_argument("chaotic-activities safety bound exceeded");
    response.set_content(
        minera::chaotic_activities_json(
            minera::discover_chaotic_activities_as_uploaded(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_passed_time(const httplib::Request& request,
                        httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "passed_time_activity", "passed_time_variant",
        "passed_time_activity_key", "passed_time_timestamp_key",
        "passed_time_start_timestamp_key", "passed_time_aggregation",
        "passed_time_business_hours", "passed_time_business_hour_slots"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown passed-time parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_passed_time_params(lookup, present);
    // A CSV or XES upload counts business hours on pm4py's DataFrame (UTC)
    // clock; a native table source on each timestamp's own wall clock.
    options.dataframe = dataframe_performance_source(session->active_source.get());
    response.set_content(
        minera::passed_time_json(
            minera::discover_passed_time(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_service_time(const httplib::Request& request,
                         httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "service_time_activity_key", "service_time_start_timestamp_key",
        "service_time_timestamp_key", "service_time_aggregation",
        "service_time_business_hours", "service_time_business_hour_slots"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown service-time parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_service_time_params(lookup, present);
    options.dataframe = dataframe_performance_source(session->active_source.get());
    response.set_content(
        minera::service_time_json(
            minera::discover_service_time(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_rework(const httplib::Request& request,
                   httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "rework_variant", "rework_activity_key", "rework_case_id_key"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown rework parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options = minera::parse_rework_params(lookup, present);
    response.set_content(
        minera::rework_json(minera::discover_rework_as_uploaded(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_cycle_time(const httplib::Request& request,
                       httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "cycle_time_timestamp_key", "cycle_time_start_timestamp_key"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown cycle-time parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_cycle_time_params(lookup, present);
    // Round CW: pm4py's DataFrame cycle time (a CSV or XES upload) starts
    // each interval at the timestamp key unless a start key is given; its
    // EventLog path at time:timestamp (observed black-box).
    const bool dataframe = !session->active_source ||
                           session->active_source->file().format == "csv" ||
                           session->active_source->file().format == "xes";
    // Round GU (observed black-box): format_dataframe names a CSV upload's
    // start_timestamp column as the frame's start key, which
    // pm4py.get_cycle_time reads; read_xes names none.
    const auto csv_start_column = [&] {
      if (!session->active_source || session->active_source->file().format != "csv") return false;
      const auto& log = require_prepared_log(*session);
      if (!log.dataframe_columns) return false;
      for (const auto& column : log.dataframe_columns->columns)
        if (column.key == "start_timestamp") return true;
      return false;
    };
    if (dataframe && !present("cycle_time_start_timestamp_key"))
      options.start_timestamp_key = csv_start_column() ? std::string("start_timestamp") : options.timestamp_key;
    response.set_content(
        minera::cycle_time_json(
            minera::discover_cycle_time(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_case_arrival(const httplib::Request& request,
                         httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "case_arrival_timestamp_key", "case_arrival_business_hours",
        "case_arrival_business_hour_slots"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown case-arrival parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_case_arrival_params(lookup, present);
    // A CSV or XES upload follows pm4py's DataFrame path; a native table
    // source follows the EventLog path.
    options.dataframe = !session->active_source ||
                        session->active_source->file().format == "csv" ||
                        session->active_source->file().format == "xes";
    response.set_content(
        minera::case_arrival_json(
            minera::discover_case_arrival(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_case_statistics(const httplib::Request& request,
                            httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "case_statistics_case_id_key", "case_statistics_timestamp_key",
        "case_statistics_enable_sort", "case_statistics_sort_by",
        "case_statistics_sort_ascending", "case_statistics_max_cases",
        "case_statistics_business_hours",
        "case_statistics_business_hour_slots"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown case-statistics parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_case_statistics_params(lookup, present);
    options.dataframe = dataframe_performance_source(session->active_source.get());
    response.set_content(
        minera::case_statistics_json(
            minera::discover_case_statistics(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_attribute_statistics(const httplib::Request& request,
                                 httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "attribute_statistics_key", "attribute_statistics_scope",
        "attribute_statistics_keep_once_per_case"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown attribute-statistics parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options =
        minera::parse_attribute_statistics_params(lookup, present);
    // CSV and XES uploads reach pm4py as a DataFrame (column dtypes); a typed
    // table source already carries each cell's frame type, and its nullable
    // integer columns keep ints (review Z1-7).
    options.dataframe_column_types =
        !session->active_source || session->active_source->file().format != "table";
    response.set_content(
        minera::attribute_statistics_json(
            minera::discover_attribute_statistics(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_attribute_distribution(const httplib::Request& request,
                                   httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "attribute_distribution_type",
        "attribute_distribution_timestamp_key"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown attribute-distribution parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options =
        minera::parse_attribute_distribution_params(lookup, present);
    response.set_content(
        minera::attribute_distribution_json(
            minera::discover_event_distribution(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_attribute_kde(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "attribute_kde_key", "attribute_kde_variant",
        "attribute_kde_graph_points", "attribute_kde_points_to_sample"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown attribute-kde parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options = minera::parse_attribute_kde_params(lookup, present);
    if (options.graph_points > kServerAttributeKdeMaxGraphPoints ||
        options.points_to_sample > kServerAttributeKdeMaxSamples) {
      throw std::invalid_argument("attribute KDE safety bound exceeded");
    }
    response.set_content(
        minera::attribute_kde_json(
            minera::discover_attribute_kde(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_boundary_activities(const httplib::Request& request,
                                httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "boundary_activities_variant", "boundary_activities_activity_key"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown boundary-activities parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options =
        minera::parse_boundary_activities_params(lookup, present);
    response.set_content(
        minera::boundary_activities_json(
            minera::discover_boundary_activities_as_uploaded(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_variant_statistics(const httplib::Request& request,
                               httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "variant_statistics_activity_key", "variant_statistics_max_variants"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown variant-statistics parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options =
        minera::parse_variant_statistics_params(lookup, present);
    // A Polars session counts its frame's variants as pm4py's get_variants
    // does on a LazyFrame (round FV).
    const bool lazy = session->active_source &&
        session->active_source->selected_kind() == minera::EventDataKind::kLazyEventTable;
    response.set_content(
        minera::variant_statistics_json(lazy
            ? minera::discover_variant_statistics(
                  *cached_source_view(*session, minera::EventDataKind::kLazyEventTable).lazy_table(), options)
            : minera::discover_variant_statistics_as_uploaded(require_prepared_log(*session), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

bool anonymization_release_requested(const httplib::Request& request,
                                     const MinedSession& session) {
  if (request.has_param("source_id") &&
      request.get_param_value("source_id") !=
          std::to_string(session.query_source_id))
    throw std::invalid_argument("the source log changed; refresh the anonymization workspace");
  if (!request.has_param("include_xes")) return false;
  const auto value = request.get_param_value("include_xes");
  if (value != "true" && value != "false")
    throw std::invalid_argument("include_xes must be true or false");
  if (value == "false") return false;
  if (!request.has_param("source_id"))
    throw std::invalid_argument("source_id is required for an anonymization release");
  return true;
}

// Serialize the exact output of one run. Exporting or reopening a secure-random
// release must never rerun the algorithm and draw a different output.
std::string anonymization_release_json(std::string result_json,
                                       const minera::EventLog& log,
                                       const MinedSession& session) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  minera::XesExportOptions options;  // nulls omitted, as pm4py writes None/NaN
  options.standard_keys = standard_keys_for_session(session);  // downloaded, and reopened with default selectors
  options.utc_timestamps = options.standard_keys;  // pandas-normalized UTC clock
  return "{\"family\":\"ANONYMIZATION_RELEASE\",\"source_id\":" +
         quote(std::to_string(session.query_source_id)) + ",\"result\":" +
         result_json + ',' +
         embedded_xes_fields("released_xes", [&] { return minera::serialize_xes(log, options); }) + '}';
}

// Cached-session trace-variant query adapter; the source session stays intact.
void handle_trace_variant_query(const httplib::Request& request,
                                httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "tvq_variant", "tvq_epsilon", "tvq_k", "tvq_p", "tvq_seed",
        "tvq_secure_random", "tvq_max_output_traces",
        "tvq_max_output_variants", "source_id", "include_xes"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown trace-variant query parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool release = anonymization_release_requested(request, *session);
    const auto options = minera::parse_trace_variant_query_params(lookup, present);
    if (options.max_output_traces > kServerTvqMaxOutputTraces)
      throw std::invalid_argument("tvq_max_output_traces exceeds the server safety cap");
    if (options.max_output_variants > kServerTvqMaxOutputVariants)
      throw std::invalid_argument("tvq_max_output_variants exceeds the server safety cap");
    const auto result = minera::anonymize_trace_variant_query(require_prepared_log(*session), options);
    auto body = minera::trace_variant_query_json(result);
    if (release) body = anonymization_release_json(std::move(body), result.log, *session);
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Cached-session PRIPEL adapter. The released trace-variant query is supplied
// as a multipart `trace_variant_query` file or as the raw request body.
void handle_pripel(const httplib::Request& request,
                   httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "pripel_epsilon", "pripel_blocklist", "pripel_seed",
        "pripel_secure_random", "pripel_max_output_traces",
        "pripel_max_distance", "source_id", "include_xes"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown PRIPEL parameter: " + key);
    }
    const bool release = anonymization_release_requested(request, *session);
    reject_unread_multipart_parts(request, "trace_variant_query", {"query_log"});
    std::string query_content;
    std::string query_name;
    if (request.has_file("trace_variant_query")) {
      const auto file = request.get_file_value("trace_variant_query");
      query_content = file.content;
      query_name = file.filename;
    } else if (request.has_file("query_log")) {
      const auto file = request.get_file_value("query_log");
      query_content = file.content;
      query_name = file.filename;
    } else {
      query_content = request.body;
    }
    if (query_content.empty())
      throw std::invalid_argument("PRIPEL requires a non-empty trace-variant query log");
    std::istringstream input(query_content);
    // PRIPEL's trace_variant_query parameter is an EventLog object (the
    // reference reads its traces as given), so its XES keeps every trace.
    const auto query = looks_like_xes(query_name, query_content)
                           ? minera::import_xes_event_log(input)
                           : minera::import_csv_event_log(input);
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options = minera::parse_pripel_params(lookup, present);
    if (options.max_output_traces > kServerPripelMaxOutputTraces)
      throw std::invalid_argument("pripel_max_output_traces exceeds the server safety cap");
    const auto result = minera::anonymize_pripel(require_prepared_log(*session), query, options);
    auto body = minera::pripel_json(result);
    if (release) body = anonymization_release_json(std::move(body), result.log, *session);
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// An imported XES frame's cases in case-id order (order_cases_by_id).
minera::EventLog xes_frame_cases_by_id(minera::EventLog log) {
  minera::order_cases_by_id(log);
  return log;
}

// Standalone full replay accepts exact uploaded log/model inputs. It shares the
// CLI's tagged result carrier and does not require a discovered-model session.
void handle_token_replay(const httplib::Request& request,
                         httplib::Response& response) {
  try {
    if (!request.is_multipart_form_data() || !request.has_file("log") ||
        !request.has_file("model"))
      throw std::invalid_argument("token replay requires multipart fields log and model");
    FormFieldAuditScope field_audit;
    audit_form_field("log");
    audit_form_field("model");
    const auto lookup = [&](std::string_view name) {
      audit_form_field(name);
      const std::string key(name);
      return request.has_file(key) ? form_field(request, key)
             : request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      audit_form_field(name);
      const std::string key(name);
      return request.has_file(key) || request.has_param(key);
    };
    const auto params = minera::parse_mine_params(lookup, present);
    const auto& file = request.get_file_value("log");
    std::istringstream input(file.content);
    // pm4py replays a frame's cases in case-id order (a CSV import already
    // lists them so) and lists the results in it.
    const auto log = looks_like_xes(file.filename, file.content)
        ? xes_frame_cases_by_id(minera::import_xes_dataframe_log(input, params.xes))
        : minera::import_csv_event_log(input, params.csv);
    auto import_options = minera::tools::pnml_model_import_options();
    import_options.import_stochastic_map = false;
    const auto document = minera::parse_pnml_document(
        request.get_file_value("model").content, import_options);
    auto options = minera::tools::default_replay_input_options(
        log, minera::tools::pnml_replay_options(document, params.token_replay),
        params.token_replay_activity_attribute_supplied);
    reject_unconsulted_controls(field_audit, request);
    options.cancelled = connection_cancel_hook(request);
    response.set_content(minera::token_replay_result_json(
        minera::replay_token_result(log, document.net, options)), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Independent replay keeps the original uploads and never changes the cached
// mining session. CSV flat inputs use the parser's original rectangular rows.
void handle_token_replay_workbench(const httplib::Request& request,
                                   httplib::Response& response) {
  try {
    if (!request.is_multipart_form_data() || !request.has_file("log") ||
        !request.has_file("model"))
      throw std::invalid_argument("token replay requires multipart fields log and model");
    FormFieldAuditScope field_audit;
    audit_form_field("log");
    audit_form_field("model");
    const auto lookup = [&](std::string_view name) {
      audit_form_field(name);
      const std::string key(name);
      return request.has_file(key) ? form_field(request, key)
             : request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      audit_form_field(name);
      const std::string key(name);
      return request.has_file(key) || request.has_param(key);
    };
    const auto params = minera::parse_mine_params(lookup, present);
    const auto adapter = minera::parse_token_replay_input_adapter(lookup, present);
    const auto& file = request.get_file_value("log");
    const auto& model_file = request.get_file_value("model");
    auto source_params = params;
    const auto owned_source = prepare_active_event_source(request, file.content, file.filename, source_params);
    const bool typed_source = owned_source.file().format == "table";
    const bool is_xes = owned_source.file().format == "xes";
    const auto source_log = owned_source.checked_log();
    std::optional<minera::EventTable> source_table;
    if (!is_xes) source_table = owned_source.checked_table();
    auto import_options = minera::tools::pnml_model_import_options();
    import_options.import_stochastic_map = false;
    const auto document = minera::parse_pnml_document(model_file.content, import_options);
    auto options = minera::tools::default_replay_input_options(
        source_log, minera::tools::pnml_replay_options(document, params.token_replay),
        params.token_replay_activity_attribute_supplied);
    options.cancelled = connection_cancel_hook(request);
    if (typed_source || present("mining_selectors_json")) {
      if (!present("token_replay_activity_attribute")) options.activity_attribute = owned_source.selectors().activity_key;
      if (!present("token_replay_case_id_attribute")) options.case_id_attribute = owned_source.selectors().case_id_key;
    }
    // Header-only CSV inputs still declare their imported activity field.
    // With no events, the ordinary default helper has no source cell to inspect.
    if (!typed_source && source_table && source_log.event_count() == 0 &&
        !params.token_replay_activity_attribute_supplied) {
      auto selected = std::find(source_table->columns.begin(), source_table->columns.end(),
                                params.csv.activity_column);
      if (selected == source_table->columns.end()) {
        const auto alias = params.csv.activity_column == "activity" ? "concept:name"
            : params.csv.activity_column == "concept:name" ? "activity" : "";
        selected = std::find(source_table->columns.begin(), source_table->columns.end(), alias);
      }
      if (selected != source_table->columns.end()) options.activity_attribute = *selected;
    }
    if (!typed_source && !present("mining_selectors_json") && !is_xes && !present("token_replay_case_id_attribute"))
      options.case_id_attribute = params.csv.case_id_column;
    const bool forward = options.variant == minera::TokenReplayVariant::kForward;
    if (!forward && (options.enable_pltr_fitness || options.return_names ||
                    present("token_replay_disable_variants")))
      throw std::invalid_argument(
          "place/transition fitness, return-names and variant grouping require forward replay");
    reject_unconsulted_controls(field_audit, request);
    std::optional<minera::EventStream> stream;
    std::optional<minera::EventTable> table;
    std::optional<minera::LazyEventTable> lazy;
    minera::EventLog replay_log;
    if (adapter == "log") replay_log = source_log;
    else {
      const auto adapter_table = adapter_source_table(owned_source, source_table);
      if (adapter == "stream") {
        stream = adapter_table ? minera::event_table_to_event_stream(*adapter_table)
                               : minera::event_log_to_event_stream(source_log);
        replay_log = minera::normalize_token_replay_event_log(minera::EventDataView(*stream), options);
      } else if (adapter == "dataframe") {
        table = adapter_table ? *adapter_table : minera::event_log_to_table(source_log);
        replay_log = minera::normalize_token_replay_event_log(minera::EventDataView(*table), options);
      } else {
        lazy = adapter_table ? minera::LazyEventTable::from_table(*adapter_table)
                             : minera::event_log_to_lazy_table(source_log);
        replay_log = minera::normalize_token_replay_event_log(minera::EventDataView(*lazy), options);
      }
    }
    std::vector<minera::TokenReplayTraceDiagnostics> rows;
    std::string full_result = "null";
    if (forward) {
      const auto result = minera::replay_token_result(replay_log, document.net, options);
      full_result = minera::token_replay_result_json(result);
      rows = result.traces;
    } else rows = minera::replay_token_traces(replay_log, document.net, options);
    const auto quote = minera::embedding_runtime::detail::escape_json;
    std::string body = "{\"family\":\"TOKEN_REPLAY_WORKFLOW\",\"variant\":" +
        quote(forward ? "forward" : "backwards") + ",\"input_context\":{\"adapter\":" + quote(adapter) +
        ",\"origin\":" + quote(typed_source ? "uploaded_typed_table" : source_table && adapter != "log" ? "uploaded_csv_rows" : "uploaded_grouped_log") +
        ",\"detected_format\":" + quote(owned_source.file().format) +
        ",\"dataset\":" + quote(file.filename) + ",\"model\":" + quote(model_file.filename) +
        ",\"log_bytes\":" + std::to_string(file.content.size()) +
        ",\"model_bytes\":" + std::to_string(model_file.content.size()) +
        ",\"source_case_count\":" + std::to_string(source_log.trace_count()) +
        ",\"source_event_count\":" + std::to_string(source_log.event_count()) +
        ",\"evaluated_case_count\":" + std::to_string(replay_log.trace_count()) +
        ",\"evaluated_event_count\":" + std::to_string(replay_log.event_count()) +
        ",\"activity_attribute\":" + quote(options.activity_attribute) +
        ",\"case_id_attribute\":" + quote(options.case_id_attribute) +
        "},\"model_context\":{\"places\":[";
    for (std::size_t p = 0; p < document.net.place_count(); ++p) {
      if (p) body += ',';
      body += "{\"index\":" + std::to_string(p) + ",\"id\":" + quote(document.place_ids.at(p)) +
          ",\"initial_tokens\":" + minera::TokenInteger(document.initial_marking.at(p)).decimal() +
          ",\"final_tokens\":" + minera::TokenInteger(document.final_marking.at(p)).decimal() +
          ",\"initial_key\":" + (document.initial_marking_keys.at(p) ? "true" : "false") +
          ",\"final_key\":" + (document.final_marking_keys.at(p) ? "true" : "false") + '}';
    }
    body += "],\"transitions\":[";
    for (std::size_t t = 0; t < document.net.transitions().size(); ++t) {
      if (t) body += ',';
      const auto& transition = document.net.transitions()[t];
      body += "{\"index\":" + std::to_string(t) + ",\"id\":" + quote(document.transition_ids.at(t)) +
          ",\"label\":" + (transition.activity ? quote(document.net.activities().at(*transition.activity)) : "null") + '}';
    }
    body += "]},\"full_result\":" + full_result + ",\"diagnostics\":" +
        minera::token_replay_traces_json(rows, options.variant) +
        ",\"input_before\":" + (source_table ? minera::serialize_event_table_input_json(*source_table) : "null") +
        ",\"input_after\":" + (source_table ? minera::serialize_event_table_input_json(*source_table) : "null") +
        ",\"prepared_log\":" + minera::serialize_active_source_log_json(replay_log) + '}';
    response.set_content(active_source_safe_json(body), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

#include "replay_duration_route.hpp"

// Whether a serialized JSON document holds a number JSON cannot carry: an
// ostream writes an overflowed or undefined double as inf or nan. Outside
// strings the only letters JSON allows are true, false, null and exponents,
// none of which is an i or an n except null.
bool json_has_nonfinite_number(std::string_view json) {
  for (std::size_t i = 0; i < json.size(); ++i) {
    const char c = json[i];
    if (c == '"') {
      for (++i; i < json.size() && json[i] != '"'; ++i)
        if (json[i] == '\\') ++i;
    } else if (c == 'n' && json.substr(i, 4) == "null") {
      i += 3;
    } else if (c == 'i' || c == 'n' || c == 'I' || c == 'N') {
      return true;
    }
  }
  return false;
}

// Alignment costs are finite when parsed, but their totals can overflow.
void reject_nonfinite_alignment_costs(std::string_view json) {
  if (json_has_nonfinite_number(json))
    throw std::invalid_argument(
        "alignment costs are too large: a cost total overflows a double; use smaller costs");
}

// Alignment uses independent original inputs; the cached mining session is
// neither required nor changed. Flat CSV adapters retain the parser's rows.
// pm4py's log alignments on /api/align-petri-workbench's input keyed by an
// attribute or column that holds other objects than text (round HK, observed
// black-box): the reference reads the adapter's own objects. An XES upload's
// log and stream are read_xes' legacy objects (an event without the key, a
// dict, each NaN its own float, dates datetime.datetime), its DataFrame
// read_xes' frame (xes_frame_activity_column) and its LazyFrame that frame's
// Polars copy (a gap None, an object column str() of each cell, dates
// datetime.datetime); a CSV upload's log, stream and DataFrame the formatted
// frame's cells, its LazyFrame their Polars copy. The dispatcher lists the
// log's traces in order, the DataFrame's cases by id (groupby) and the
// LazyFrame's in the order they first appear (maintain_order).
struct WorkbenchKeyedTrace {
  std::string case_id;
  std::vector<minera::CorrelationKeyObject> objects;
};

struct WorkbenchKeyedInput {
  std::vector<WorkbenchKeyedTrace> traces;
  // What reading the variants raises before any trace is aligned: KeyError
  // for an event without the key, unhashable dict, the frames' missing
  // column.
  std::string error;
};

namespace {

bool workbench_key_is_text(const minera::CorrelationKeyObject& object) {
  return object.state == minera::CorrelationKeyObject::State::kValue && !object.nat &&
         object.value.kind == minera::python::Scalar::Kind::kText;
}

std::string workbench_key_type(const minera::CorrelationKeyObject& object) {
  if (object.nat) return "NaTType";
  if (object.value.kind == minera::python::Scalar::Kind::kDate)
    return object.py_datetime ? "datetime.datetime" : "Timestamp";
  return minera::python::type_name(object.value);
}

// Polars' copy of a pandas cell: a NaN or NaT is null (None), a date a
// datetime.datetime.
minera::CorrelationKeyObject workbench_polars_object(minera::CorrelationKeyObject object) {
  using Kind = minera::python::Scalar::Kind;
  if (object.state != minera::CorrelationKeyObject::State::kValue) return object;
  if (object.nat || (object.value.kind == Kind::kFloat && std::isnan(object.value.real))) {
    object.nat = false;
    object.value = minera::python::none();
    object.object = 0;
  } else if (object.value.kind == Kind::kDate) {
    object.py_datetime = true;
  }
  return object;
}

}  // namespace

// The cases of an XES upload's frame (pandas) or its Polars copy as
// pandas_utils.get_traces groups them for pm4py's alignments (round IA;
// xes_frame_token_replay.hpp without the replay's variant sort): each event's
// input_order is its frame row. nullopt when the frame lacks either column;
// raises the pandas groupby's TypeError for mixed case ids.
std::optional<minera::EventLog> xes_frame_cases_log(const minera::EventTable& table, bool polars,
                                                    const std::string& activity_key) {
  try {
    if (polars)
      return minera::detail::xes_frame_replay_log(minera::EventDataView(minera::LazyEventTable::from_table(table)),
                                                  "case:concept:name", activity_key, false).log;
    return minera::detail::xes_frame_replay_log(minera::EventDataView(table), "case:concept:name", activity_key, false).log;
  } catch (const std::invalid_argument& error) {
    if (std::string_view(error.what()).find("missing column") != std::string_view::npos) return std::nullopt;
    throw;
  }
}

// Round IC: pm4py's get_map_from_log_and_net on an XES upload's frame
// (observed black-box on pm4py 2.7.22 with pandas 3.0.5 and Polars 1.44.1)
// reads two case orders. Its variants and the timed traces are the frame's
// to_event_log conversion (the rows grouped by case object in first-row
// order, xes_frame_case_keys.hpp), while the token replay reads the frame's
// own cases (xes_frame_token_replay.hpp: pandas' sorted groupby without the
// rows lacking a case, raising its TypeErrors; the Polars copy in first-row
// order). Each conversion variant is annotated with the firings of the
// replayed case at the index of the variant's first trace (IndexError past
// the last case), timed on each of the variant's own traces.
// (FrameStochasticFit: declared before session_monte_carlo.)

std::optional<FrameStochasticFit> frame_stochastic_fit(const MinedSession& session, std::string_view miner,
                                                       const minera::EventLog& fit_log,
                                                       const minera::PetriNet& replay_net,
                                                       const minera::TokenReplayOptions& replay) {
  if (!xes_frame_session(session)) return std::nullopt;
  const auto* table = session.active_source->checked_table_if_available();
  if (!table) return std::nullopt;
  const bool polars = session.active_source->selected_kind() == minera::EventDataKind::kLazyEventTable;
  const std::string activity_key = replay.activity_attribute.empty() ? "concept:name" : replay.activity_attribute;
  std::optional<std::size_t> case_at, activity_at;
  for (std::size_t column = 0; column < table->columns.size(); ++column) {
    if (table->columns[column] == "case:concept:name" && !case_at) case_at = column;
    if (table->columns[column] == activity_key && !activity_at) activity_at = column;
  }
  if (!case_at || !activity_at) return std::nullopt;
  // The fitted log's events by frame row (each event's input_order).
  std::vector<std::pair<const minera::Trace*, const minera::Event*>> by_row(table->rows.size());
  for (const auto& trace : fit_log.traces)
    for (const auto& event : trace.events) {
      if (event.input_order >= by_row.size() || by_row[event.input_order].second) return std::nullopt;
      by_row[event.input_order] = {&trace, &event};
    }
  for (const auto& [trace, event] : by_row)
    if (!event) return std::nullopt;
  const auto keys = minera::detail::xes_frame_case_keys(
      *table, *case_at,
      polars ? minera::detail::XesFrameCaseKeyMode::kPolars : minera::detail::XesFrameCaseKeyMode::kPandasConversion);
  auto converted = std::make_shared<minera::EventLog>();
  converted->attributes = fit_log.attributes;
  std::vector<std::vector<std::size_t>> rows_of;
  std::map<std::optional<std::string>, std::size_t> trace_of;
  for (std::size_t row = 0; row < by_row.size(); ++row) {
    const auto [it, added] = trace_of.try_emplace(keys[row], converted->traces.size());
    if (added) {
      converted->traces.push_back(*by_row[row].first);
      converted->traces.back().events.clear();
      rows_of.emplace_back();
    }
    converted->traces[it->second].events.push_back(*by_row[row].second);
    rows_of[it->second].push_back(row);
  }
  // Each conversion trace's variant (its activity objects; a missing label
  // is one object) and the index of the variant's first trace.
  const auto cell_identity = [&](std::size_t row) {
    const auto& cells = table->rows[row];
    const auto value = minera::detail::frame_key_cell(*activity_at < cells.size() && cells[*activity_at]
                                                          ? &*cells[*activity_at] : nullptr);
    return minera::python::is_missing(value) ? std::string("\x1fmissing") : minera::python::identity(value);
  };
  std::map<std::vector<std::string>, std::size_t> first_of;
  std::vector<std::size_t> first(rows_of.size());
  for (std::size_t t = 0; t < rows_of.size(); ++t) {
    std::vector<std::string> variant;
    for (const auto row : rows_of[t]) variant.push_back(cell_identity(row));
    first[t] = first_of.try_emplace(std::move(variant), t).first->second;
  }
  const auto cases = minera::detail::xes_frame_replay_log(session_selected_view(session), "case:concept:name",
                                                          activity_key, true);
  const auto case_sequences = cases.polars || miner == "alpha"
      ? minera::detail::replay_token_activation_sequences_null_silent(cases.log, replay_net, replay)
      : minera::replay_token_activation_sequences(cases.log, replay_net, replay);
  auto sequences = std::make_shared<std::vector<std::vector<std::size_t>>>();
  sequences->reserve(first.size());
  for (const auto index : first) {
    if (index >= case_sequences.size()) throw std::invalid_argument("IndexError: list index out of range");
    sequences->push_back(case_sequences[index]);
  }
  return FrameStochasticFit{std::move(converted), std::move(sequences)};
}

// nullopt where every object the adapter reads is text (the text path
// stands) or Minera cannot tell the objects.
std::optional<WorkbenchKeyedInput> workbench_keyed_input(const minera::ActiveEventSource& source,
                                                         const minera::EventLog& log, const std::string& adapter,
                                                         const std::string& key) {
  if (key.empty() || key == "concept:name" || key == "activity") return std::nullopt;
  const auto& format = source.file().format;
  if (format != "xes" && format != "csv") return std::nullopt;
  const bool frame = adapter == "dataframe" || adapter == "lazyframe";
  const bool polars = adapter == "lazyframe";
  WorkbenchKeyedInput out;
  const auto missing_column = [&](const std::vector<std::string>& columns) {
    out.error = polars ? minera::detail::polars_df_missing_column_error(key, columns, {"select", "group_by"})
                       : "KeyError: " + minera::detail::frame_python_str_repr("Column not found: " + key);
    return out;
  };
  const auto from_log = [&](std::vector<std::vector<minera::CorrelationKeyObject>> by_event) {
    if (by_event.size() != log.traces.size()) return false;
    for (std::size_t t = 0; t < log.traces.size(); ++t) {
      if (by_event[t].size() != log.traces[t].events.size()) return false;
      out.traces.push_back({log.traces[t].case_id, std::move(by_event[t])});
    }
    return true;
  };
  if (format == "csv") {
    if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return std::nullopt;
    if (!csv_frame_column(*log.dataframe_columns, key)) {
      if (!frame) {
        out.error = "KeyError: " + minera::detail::frame_python_str_repr(key);
        return out;
      }
      std::vector<std::string> columns;
      if (polars) {
        const auto table = formatted_csv_frame_table(source);
        if (!table) return std::nullopt;
        columns = table->columns;
      }
      return missing_column(columns);
    }
    auto by_event = correlation_event_objects(log, false, key);
    if (!by_event || !from_log(std::move(*by_event))) return std::nullopt;
    if (polars) {
      // read_csv keeps a True/False column with a gap as objects, which the
      // Polars copy holds as String (str() of each object).
      const auto column = csv_frame_column(*log.dataframe_columns, key);
      const bool objects = column && (column->type == minera::DataFrameColumnType::kObject ||
                                      (column->type == minera::DataFrameColumnType::kBool && column->missing_cell));
      for (auto& trace : out.traces)
        for (auto& object : trace.objects) {
          object = workbench_polars_object(std::move(object));
          if (objects && object.state == minera::CorrelationKeyObject::State::kValue && !object.nat &&
              object.value.kind != minera::python::Scalar::Kind::kNone &&
              object.value.kind != minera::python::Scalar::Kind::kText) {
            object.value = minera::python::text(minera::python::str(object.value));
            object.py_datetime = false;
          }
        }
    }
  } else if (!frame) {
    auto by_event = correlation_event_objects(log, true, key);
    if (!by_event || !from_log(std::move(*by_event))) return std::nullopt;
    // The stream regroups the events by their case id.
    if (adapter == "stream") {
      std::vector<WorkbenchKeyedTrace> grouped;
      std::map<std::string, std::size_t> at;
      for (auto& trace : out.traces) {
        const auto [found, fresh] = at.emplace(trace.case_id, grouped.size());
        if (fresh) grouped.push_back({trace.case_id, {}});
        auto& objects = grouped[found->second].objects;
        objects.insert(objects.end(), trace.objects.begin(), trace.objects.end());
      }
      out.traces = std::move(grouped);
    }
  } else {
    const auto& table = source.checked_table();
    std::optional<minera::EventTable> storage;
    const auto& present = minera::detail::xes_frame_present_columns(table, storage, polars);
    if (std::find(present.columns.begin(), present.columns.end(), key) == present.columns.end())
      return missing_column(present.columns);
    const auto column = minera::detail::xes_frame_activity_column(table, key, polars);
    if (!column || column->cells.size() != table.rows.size()) return std::nullopt;
    const auto case_at = std::find(table.columns.begin(), table.columns.end(), "case:concept:name");
    if (case_at == table.columns.end()) return std::nullopt;
    const auto case_column = static_cast<std::size_t>(case_at - table.columns.begin());
    (void)case_column;
    const bool own_nan = column->dtype == minera::detail::XesFrameDtype::kFloat ||
                         column->dtype == minera::detail::XesFrameDtype::kNaNFloat;
    std::vector<minera::CorrelationKeyObject> by_row(table.rows.size());
    std::size_t fresh = 0;
    for (std::size_t r = 0; r < table.rows.size(); ++r) {
      const auto& cell = column->cells[r];
      minera::CorrelationKeyObject object;
      if (cell.nat) {
        object.nat = true;
      } else {
        object.value = cell.value;
        object.py_datetime = cell.type == "datetime.datetime" ||
                             (polars && cell.value.kind == minera::python::Scalar::Kind::kDate);
        if (own_nan && cell.value.kind == minera::python::Scalar::Kind::kFloat && std::isnan(cell.value.real))
          object.object = ++fresh;
      }
      by_row[r] = std::move(object);
    }
    // Round IA: the cases as get_traces groups them (xes_frame_cases_log):
    // pandas' sorted groupby without the rows whose case is missing (its
    // TypeError for mixed ids), the Polars copy's groups in first-row order.
    try {
      const auto cases = xes_frame_cases_log(table, polars, key);
      if (!cases) return std::nullopt;
      for (const auto& trace : cases->traces) {
        WorkbenchKeyedTrace keyed{trace.case_id, {}};
        for (const auto& event : trace.events) keyed.objects.push_back(by_row.at(event.input_order));
        out.traces.push_back(std::move(keyed));
      }
    } catch (const std::invalid_argument& error) {
      out.error = error.what();
      return out;
    }
  }
  // The DataFrame's groupby lists the cases by id (a CSV upload's frame).
  if (adapter == "dataframe" && format == "csv")
    std::stable_sort(out.traces.begin(), out.traces.end(),
                     [](const WorkbenchKeyedTrace& a, const WorkbenchKeyedTrace& b) { return a.case_id < b.case_id; });
  bool all_text = true;
  for (const auto& trace : out.traces)
    for (const auto& object : trace.objects) all_text = all_text && workbench_key_is_text(object);
  if (all_text) return std::nullopt;
  if (!frame)
    for (const auto& trace : out.traces) {
      using State = minera::CorrelationKeyObject::State;
      for (const auto& object : trace.objects)
        if (object.state == State::kAbsent) {
          out.error = "KeyError: " + minera::detail::frame_python_str_repr(key);
          return out;
        }
      for (const auto& object : trace.objects)
        if (object.state == State::kDict) {
          out.error = "TypeError: unhashable type: 'dict'";
          return out;
        }
    }
  return out;
}

// The TypeError aligning the input raises, in the dispatcher's variant
// order (empty when none does). The trace-net searches name each event's
// transition 't_' + label + '_' + position, so the first object that is no
// str fails; the less-memory search sorts each trace's distinct objects
// (sorted(set(...)), in CPython's set order), which fails for objects of two
// kinds (text beside a number, None beside anything).
std::string workbench_keyed_alignment_error(const WorkbenchKeyedInput& input, minera::AlignmentVariant variant) {
  if (!input.error.empty()) return input.error;
  if (variant != minera::AlignmentVariant::kDijkstraLessMemory) {
    for (const auto& trace : input.traces)
      for (const auto& object : trace.objects)
        if (!workbench_key_is_text(object))
          return "TypeError: can only concatenate str (not \"" + workbench_key_type(object) + "\") to str";
    return {};
  }
  using Kind = minera::python::Scalar::Kind;
  const auto kind_class = [](const minera::CorrelationKeyObject& object) {
    if (object.nat || object.value.kind == Kind::kDate) return 2;
    if (object.value.kind == Kind::kText) return 1;
    if (object.value.kind == Kind::kNone) return 3;
    return 0;  // numbers (bool, int, float)
  };
  for (const auto& trace : input.traces) {
    std::vector<const minera::CorrelationKeyObject*> items;
    std::vector<std::uint64_t> hashes;
    std::vector<std::string> identities;
    for (const auto& object : trace.objects) {
      std::uint64_t hash = 0;
      std::string identity;
      if (object.nat) {
        hash = static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::min());
        identity = "NaT";
      } else {
        const auto h = minera::detail::python_object_hash(object.value);
        if (!h) return {};
        hash = *h;
        identity = minera::python::identity(object.value);
        if (object.object) identity += "#" + std::to_string(object.object);
      }
      items.push_back(&object);
      hashes.push_back(hash);
      identities.push_back(std::move(identity));
    }
    const auto order = minera::detail::python_hash_set_order(hashes, identities);
    std::vector<const minera::CorrelationKeyObject*> listed;
    for (const auto index : order) listed.push_back(items[index]);
    bool mixed = false;
    for (const auto* object : listed) mixed = mixed || kind_class(*object) != kind_class(*listed.front());
    if (!mixed) continue;
    try {
      minera::python::sort(listed, [&](const minera::CorrelationKeyObject* a, const minera::CorrelationKeyObject* b) {
        const int ca = kind_class(*a), cb = kind_class(*b);
        if (ca != cb || ca == 3)
          throw minera::python::TypeError("'<' not supported between instances of '" + workbench_key_type(*a) +
                                          "' and '" + workbench_key_type(*b) + "'");
        if (a->nat || b->nat) return false;
        return minera::python::less(a->value, b->value);
      });
    } catch (const minera::python::TypeError& error) {
      return std::string("TypeError: ") + error.what();
    }
  }
  return {};
}

// The log the less-memory search aligns: a str keeps its text, any other
// object takes str() of it marked with trailing \x1f (no label of the
// supplied net is such a name; printed_activity_label shows it as
// printed), None the dispatcher's None label (`none_activity`, which meets
// the net's silent transitions).
minera::EventLog workbench_keyed_alignment_log(const WorkbenchKeyedInput& input, const std::string& none_label) {
  minera::EventLog keyed;
  for (const auto& trace : input.traces) {
    minera::Trace out;
    out.case_id = trace.case_id;
    for (const auto& object : trace.objects) {
      minera::Event event;
      event.case_id = trace.case_id;
      if (workbench_key_is_text(object)) event.activity = object.value.text;
      else if (!object.nat && object.value.kind == minera::python::Scalar::Kind::kNone) event.activity = none_label;
      else event.activity = (object.nat ? std::string("NaT") : minera::python::str(object.value)) + "\x1f";
      event.activity_state = minera::FirstClassAttributeState::kPresent;
      out.events.push_back(std::move(event));
    }
    keyed.traces.push_back(std::move(out));
  }
  return keyed;
}

void handle_petri_alignment_workbench(const httplib::Request& request,
                                      httplib::Response& response) {
  try {
    if (!request.is_multipart_form_data() || !request.has_file("log") ||
        !request.has_file("model"))
      throw std::invalid_argument("Petri alignment requires multipart fields log and model");
    FormFieldAuditScope field_audit;
    audit_form_field("log");
    audit_form_field("model");
    const auto lookup = [&](std::string_view name) {
      audit_form_field(name);
      const std::string key(name);
      return request.has_file(key) ? form_field(request, key)
             : request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      audit_form_field(name);
      const std::string key(name);
      return request.has_file(key) || request.has_param(key);
    };
    const auto params = minera::parse_mine_params(lookup, present);
    auto options = minera::parse_alignment_params(lookup, present);
    options.cancelled = connection_cancel_hook(request);
    // The reference's public default variant (state-equation A*), as for
    // /api/align's supplied model.
    if (!present("alignment_variant")) options.variant = minera::AlignmentVariant::kStateEquationAStar;
    const auto adapter = minera::parse_alignment_input_adapter(lookup, present);
    const auto& file = request.get_file_value("log");
    const auto& model_file = request.get_file_value("model");
    auto source_params = params;
    const auto owned_source = prepare_active_event_source(request, file.content, file.filename, source_params);
    const bool typed_source = owned_source.file().format == "table";
    const bool is_xes = owned_source.file().format == "xes";
    const auto source_log = owned_source.checked_log();
    std::optional<minera::EventTable> source_table;
    if (!is_xes) source_table = owned_source.checked_table();
    auto import_options = minera::tools::pnml_model_import_options();
    import_options.import_stochastic_map = false;
    const auto document = minera::parse_pnml_document(model_file.content, import_options);
    if (!present("alignment_initial_marking"))
      options.initial_marking = minera::tools::pnml_marking<int>(document.initial_marking);
    if (!present("alignment_final_marking"))
      options.final_marking = minera::tools::pnml_marking<int>(document.final_marking);
    if (options.initial_marking.size() != document.net.place_count() ||
        options.final_marking.size() != document.net.place_count())
      throw std::invalid_argument("alignment markings require one token count per PNML place");

    const auto input_key = [](std::string_view name) -> std::string_view {
      if (name == "token_replay_activity_attribute") return "alignment_activity_attribute";
      if (name == "token_replay_case_id_attribute") return "alignment_case_id_attribute";
      if (name == "token_replay_max_rows_to_materialize") return "alignment_max_rows_to_materialize";
      return {};
    };
    auto projection = minera::parse_token_replay_params(
        [&](std::string_view name) { const auto key = input_key(name); return key.empty() ? std::string{} : lookup(key); },
        [&](std::string_view name) { const auto key = input_key(name); return !key.empty() && present(key); });
    projection = minera::tools::default_replay_input_options(
        source_log, projection, present("alignment_activity_attribute"));
    if (typed_source || present("mining_selectors_json")) {
      if (!present("alignment_activity_attribute")) projection.activity_attribute = owned_source.selectors().activity_key;
      if (!present("alignment_case_id_attribute")) projection.case_id_attribute = owned_source.selectors().case_id_key;
    }
    if (!typed_source && source_table && source_log.event_count() == 0 && !present("alignment_activity_attribute")) {
      auto selected = std::find(source_table->columns.begin(), source_table->columns.end(), params.csv.activity_column);
      if (selected == source_table->columns.end()) {
        const auto alias = params.csv.activity_column == "activity" ? "concept:name"
            : params.csv.activity_column == "concept:name" ? "activity" : "";
        selected = std::find(source_table->columns.begin(), source_table->columns.end(), alias);
      }
      if (selected != source_table->columns.end()) projection.activity_attribute = *selected;
    }
    if (!typed_source && !present("mining_selectors_json") && !is_xes && !present("alignment_case_id_attribute"))
      projection.case_id_attribute = params.csv.case_id_column;
    reject_unconsulted_controls(field_audit, request);
    options.activity_attribute = projection.activity_attribute;
    const std::string reported_key = options.activity_attribute;
    // A supplied key whose objects are not all text reads the adapter's own
    // objects (round HK; workbench_keyed_input).
    std::optional<WorkbenchKeyedInput> keyed_input;
    if (present("alignment_activity_attribute"))
      keyed_input = workbench_keyed_input(owned_source, source_log, adapter, options.activity_attribute);
    minera::EventLog evaluated;
    // Round IA: an XES upload's frames read their cases as get_traces does
    // (xes_frame_cases_log); its TypeError for mixed case ids comes after
    // the easy-soundness check.
    std::string frame_cases_error;
    std::optional<minera::EventLog> frame_cases;
    if (is_xes && !keyed_input && (adapter == "dataframe" || adapter == "lazyframe")) {
      try {
        frame_cases = xes_frame_cases_log(owned_source.checked_table(), adapter == "lazyframe", options.activity_attribute);
      } catch (const std::invalid_argument& error) {
        frame_cases_error = error.what();
        frame_cases.emplace();
      }
    }
    try {
    if (frame_cases) {
      evaluated = std::move(*frame_cases);
    } else if (adapter == "log") {
      if (projection.max_rows_to_materialize && source_log.event_count() > *projection.max_rows_to_materialize)
        throw std::length_error("alignment: event materialization cap exceeded");
      evaluated = source_log;
    }
    else if (adapter == "stream") {
      const auto adapter_table = adapter_source_table(owned_source, source_table);
      const auto stream = adapter_table ? minera::event_table_to_event_stream(*adapter_table)
                                       : minera::event_log_to_event_stream(source_log);
      evaluated = minera::normalize_token_replay_event_log(minera::EventDataView(stream), projection);
    } else if (adapter == "dataframe") {
      const auto adapter_table = adapter_source_table(owned_source, source_table);
      const auto table = adapter_table ? *adapter_table : minera::event_log_to_table(source_log);
      evaluated = minera::normalize_token_replay_event_log(minera::EventDataView(table), projection);
    } else {
      const auto adapter_table = adapter_source_table(owned_source, source_table);
      const auto lazy = adapter_table ? minera::LazyEventTable::from_table(*adapter_table)
                                     : minera::event_log_to_lazy_table(source_log);
      evaluated = minera::normalize_token_replay_event_log(minera::EventDataView(lazy), projection);
    }
    } catch (const std::exception&) {
      if (!keyed_input) throw;
      evaluated = workbench_keyed_alignment_log(*keyed_input, "None");
    }
    if (!frame_cases_error.empty()) {
      minera::PetriTraceAlignmentOptions check;
      check.initial_marking = options.initial_marking;
      check.final_marking = options.final_marking;
      check.max_states = options.max_states;
      check.max_time_seconds = options.max_time_seconds;
      check.cancelled = options.cancelled;
      bool sound = false;
      try {
        sound = minera::reference_easy_sound(document.net, check);
      } catch (const std::invalid_argument&) {
      }
      if (sound) throw std::invalid_argument(frame_cases_error);
    }
    std::optional<minera::EventLog> attribute_projection;
    std::optional<minera::EventLog> keyed_log;
    if (keyed_input) {
      // pm4py checks the net's easy soundness before reading the variants,
      // then reads every trace's objects and aligns the variants in order.
      if (const auto error = workbench_keyed_alignment_error(*keyed_input, options.variant); !error.empty()) {
        minera::PetriTraceAlignmentOptions check;
        check.initial_marking = options.initial_marking;
        check.final_marking = options.final_marking;
        check.max_states = options.max_states;
        check.max_time_seconds = options.max_time_seconds;
        check.cancelled = options.cancelled;
        bool sound = false;
        try {
          sound = minera::reference_easy_sound(document.net, check);
        } catch (const std::invalid_argument&) {
        }
        if (sound) throw std::invalid_argument(error);
      }
      const std::string none_label = "None" + std::string(64, '\x1f');
      keyed_log = workbench_keyed_alignment_log(*keyed_input, none_label);
      for (const auto& trace : keyed_log->traces)
        for (const auto& event : trace.events)
          if (event.activity == none_label) options.none_activity = none_label;
      options.activity_attribute = "concept:name";
    } else {
      attribute_projection = minera::tools::evaluation_input_log(evaluated, options.activity_attribute);
    }
    const auto& alignment_log = keyed_log ? *keyed_log : attribute_projection ? *attribute_projection : evaluated;
    // A supplied net aligns as the reference's public log dispatcher reports
    // it, as /api/align's imported model does (round HK, observed
    // black-box): each variant's cost and fitness, the less-memory search's
    // silent prices and best-worst cost, and the log fitness.
    auto result = minera::tools::imported_model_alignment(alignment_log, document.net, options);
    // An input without traces fails on a net that is not easy sound, as the
    // reference's log alignments check it first (round GI).
    minera::tools::fail_empty_log_alignment_on_unsound_net(result, document.net, options);
    minera::DirectlyFollowsGraph graph;
    for (const auto& label : document.net.activities()) graph.ensure_activity(label);
    std::vector<std::vector<std::string>> traces;
    for (const auto& trace : alignment_log.traces) {
      std::vector<std::string> names;
      for (const auto& event : trace.events) {
        const auto* field = options.activity_attribute == "activity" || options.activity_attribute == "concept:name"
            ? &event.activity : event.attribute(options.activity_attribute);
        if (!field) throw std::invalid_argument("alignment input is missing activity attribute: " + options.activity_attribute);
        names.push_back(*field);
        graph.ensure_activity(*field);
      }
      traces.push_back(std::move(names));
    }
    const auto quote = minera::embedding_runtime::detail::escape_json;
    std::ostringstream body;
    body.precision(std::numeric_limits<double>::max_digits10);
    body << "{\"family\":\"PETRI_ALIGNMENT_WORKFLOW\",\"input_context\":{\"adapter\":" << quote(adapter)
         << ",\"origin\":" << quote(typed_source ? "uploaded_typed_table" : source_table && adapter != "log" ? "uploaded_csv_rows" : "uploaded_grouped_log")
         << ",\"detected_format\":" << quote(owned_source.file().format)
         << ",\"dataset\":" << quote(file.filename) << ",\"model\":" << quote(model_file.filename)
         << ",\"log_bytes\":" << file.content.size() << ",\"model_bytes\":" << model_file.content.size()
         << ",\"source_case_count\":" << source_log.trace_count() << ",\"source_event_count\":" << source_log.event_count()
         << ",\"evaluated_case_count\":" << alignment_log.trace_count() << ",\"evaluated_event_count\":" << alignment_log.event_count()
         << ",\"activity_attribute\":" << quote(reported_key)
         << ",\"case_id_attribute\":" << quote(projection.case_id_attribute) << "},\"model_context\":{\"places\":[";
    for (std::size_t p = 0; p < document.net.place_count(); ++p) {
      if (p) body << ',';
      body << "{\"index\":" << p << ",\"id\":" << quote(document.place_ids.at(p))
           << ",\"pnml_initial_tokens\":" << minera::TokenInteger(document.initial_marking.at(p)).decimal()
           << ",\"pnml_final_tokens\":" << minera::TokenInteger(document.final_marking.at(p)).decimal()
           << ",\"effective_initial_tokens\":" << options.initial_marking.at(p)
           << ",\"effective_final_tokens\":" << options.final_marking.at(p)
           << ",\"initial_key\":" << (document.initial_marking_keys.at(p) ? "true" : "false")
           << ",\"final_key\":" << (document.final_marking_keys.at(p) ? "true" : "false") << '}';
    }
    body << "],\"transitions\":[";
    for (std::size_t t = 0; t < document.net.transitions().size(); ++t) {
      if (t) body << ',';
      const auto& transition = document.net.transitions()[t];
      body << "{\"index\":" << t << ",\"id\":" << quote(document.transition_ids.at(t))
           << ",\"label\":" << (transition.activity ? quote(document.net.activities().at(*transition.activity)) : "null") << '}';
    }
    body << "]},\"activities\":[";
    // Values named apart with trailing \x1f show as printed (round HK).
    const auto printed = [&](const std::string& label) { return quote(std::string(minera::printed_activity_label(label))); };
    for (std::size_t i = 0; i < graph.activities().size(); ++i) { if (i) body << ','; body << printed(graph.activities()[i]); }
    // The keyed log aligns under concept:name; the result names the key.
    result.activity_attribute = reported_key;
    body << "],\"result\":" << minera::alignment_json(result, graph, std::numeric_limits<double>::max_digits10)
         << ",\"variant_details\":[";
    const auto write_transition = [&](std::size_t transition) {
      if (transition == static_cast<std::size_t>(-1)) body << "null"; else body << transition;
    };
    const auto write_moves = [&](const std::vector<minera::AlignmentMove>& moves) {
      body << '[';
      for (std::size_t i = 0; i < moves.size(); ++i) {
        if (i) body << ',';
        const auto& move = moves[i];
        const bool silent = move.type == minera::AlignmentMoveType::kModel &&
            move.transition < document.net.transitions().size() && document.net.transitions()[move.transition].silent();
        body << "{\"type\":" << quote(move.type == minera::AlignmentMoveType::kSynchronous ? "sync" : move.type == minera::AlignmentMoveType::kLog ? "log" : "model")
             << ",\"activity_name\":" << (silent ? "null" : printed(move.activity)) << ",\"transition\":";
        write_transition(move.transition); body << '}';
      }
      body << ']';
    };
    const auto write_marking = [&](const std::vector<int>& marking) {
      body << '['; for (std::size_t i = 0; i < marking.size(); ++i) { if (i) body << ','; body << marking[i]; } body << ']';
    };
    for (std::size_t i = 0; i < result.variants.size(); ++i) {
      if (i) body << ',';
      const auto& variant = result.variants[i];
      body << "{\"variant_index\":" << i << ",\"worst_cost\":" << variant.worst_cost << ",\"complete_moves\":";
      write_moves(variant.complete_moves);
      body << ",\"projected_model_moves\":[";
      for (std::size_t j = 0; j < variant.projected_model_moves.size(); ++j) {
        if (j) body << ',';
        const auto& move = variant.projected_model_moves[j];
        body << "{\"activity_name\":" << printed(move.activity) << ",\"transition\":";
        write_transition(move.transition); body << ",\"marking_before\":"; write_marking(move.marking_before);
        body << ",\"marking_after\":"; write_marking(move.marking_after); body << '}';
      }
      body << "],\"optimal_alignments\":[";
      for (std::size_t j = 0; j < variant.optimal_alignments.size(); ++j) { if (j) body << ','; write_moves(variant.optimal_alignments[j]); }
      body << "]}";
    }
    body << "],\"trace_groups\":[";
    for (std::size_t i = 0; i < alignment_log.traces.size(); ++i) {
      if (i) body << ',';
      const auto& trace = alignment_log.traces[i];
      body << "{\"trace_index\":" << i << ",\"case_id\":" << quote(trace.case_id)
           << ",\"event_count\":" << trace.events.size() << ",\"activities\":[";
      for (std::size_t j = 0; j < traces[i].size(); ++j) { if (j) body << ','; body << printed(traces[i][j]); }
      body << "],\"variant_index\":";
      const auto match = std::find_if(result.variants.begin(), result.variants.end(), [&](const auto& variant) { return variant.activities == traces[i]; });
      if (match == result.variants.end()) body << "null"; else body << std::distance(result.variants.begin(), match);
      body << '}';
    }
    body << "],\"input_before\":" << (source_table ? minera::serialize_event_table_input_json(*source_table) : "null")
         << ",\"input_after\":" << (source_table ? minera::serialize_event_table_input_json(*source_table) : "null")
         << ",\"prepared_log\":" << minera::serialize_active_source_log_json(keyed_log ? evaluated : alignment_log) << '}';
    reject_nonfinite_alignment_costs(body.str());
    response.set_content(active_source_safe_json(body.str()), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_replay_fitness(const httplib::Request& request,
                           httplib::Response& response) {
  try {
    if (!request.is_multipart_form_data() || !request.has_file("log") ||
        !request.has_file("model"))
      throw std::invalid_argument("replay fitness requires multipart fields log and model");
    FormFieldAuditScope field_audit;
    audit_form_field("log");
    audit_form_field("model");
    const auto lookup = [&](std::string_view name) {
      audit_form_field(name);
      const std::string key(name);
      return request.has_file(key) ? form_field(request, key)
             : request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      audit_form_field(name);
      const std::string key(name);
      return request.has_file(key) || request.has_param(key);
    };
    const auto imports = minera::parse_mine_params(lookup, present);
    const auto params = minera::parse_evaluation_params(lookup, present);
    if (present("fitness_variant") &&
        params.replay_fitness_variant != minera::ReplayFitnessVariant::TOKEN_BASED)
      throw std::invalid_argument("standalone replay fitness supports token-based fitness");
    reject_unconsulted_controls(field_audit, request);
    const auto& file = request.get_file_value("log");
    std::istringstream input(file.content);
    // pm4py's token fitness of a frame sums its cases in case-id order.
    const auto log = looks_like_xes(file.filename, file.content)
        ? xes_frame_cases_by_id(minera::import_xes_dataframe_log(input, imports.xes))
        : minera::import_csv_event_log(input, imports.csv);
    auto model_options = minera::tools::pnml_model_import_options();
    model_options.import_stochastic_map = false;
    model_options.public_marking_semantics = true;
    const auto document = minera::parse_pnml_document(
        request.get_file_value("model").content, model_options);
    // An omitted activity selector follows the upload's own activity column
    // (a CSV with its own headers raised KeyError 'concept:name' on every
    // replay; round BT), as /api/token-replay and /api/evaluate read it.
    const auto fitness_options = minera::tools::default_evaluation_input_options(
        log, params.replay_fitness_options, present("evaluation_activity_attribute"));
    response.set_content(minera::token_replay_fitness_result_json(
        minera::evaluate_replay_fitness(log, document,
            minera::ReplayFitnessVariant::TOKEN_BASED, fitness_options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_check_model(const httplib::Request& request,
                        httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;  // nothing mined yet this run
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  try {
    // Every control this route reads; any other name was dropped silently
    // (round BT). The model is the `model` field or the raw body.
    static const std::set<std::string> allowed_params = {
        "source_id", "pnml_public_markings", "pnml_infer_legacy_boundaries", "activity_attribute"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed_params.contains(key)) throw std::invalid_argument("unknown check-model parameter: " + key);
    }
    for (const auto& [key, value] : request.files) {
      (void)value;
      if (key != "model" && key != "pnml_public_markings")
        throw std::invalid_argument("unknown check-model field: " + key);
    }
    if (request.has_param("source_id") && request.get_param_value("source_id") !=
        std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; rediscover the model before checking it");
    const std::string model_xml = request.has_file("model")
                                      ? request.get_file_value("model").content
                                      : request.body;
    if (model_xml.empty()) {
      response.status = 400;
      response.set_content(error_json("missing form field: model"),
                           "application/json");
      return;
    }
    std::optional<minera::PnmlDocument> document;
    bool public_markings = false;
    if (request.has_param("pnml_public_markings") || request.has_file("pnml_public_markings")) {
      const auto value = request.has_param("pnml_public_markings")
          ? request.get_param_value("pnml_public_markings")
          : form_field(request, "pnml_public_markings");
      if (value == "true" || value == "1") public_markings = true;
      else if (value != "false" && value != "0")
        throw std::invalid_argument("pnml_public_markings expects true, false, 1, or 0");
    }
    const auto imported =
        minera::looks_like_bpmn(model_xml) ? minera::parse_bpmn(model_xml)
        : minera::looks_like_ptml(model_xml)
            ? minera::to_petri_net(minera::parse_ptml(model_xml))
            : (document = request.has_param("pnml_infer_legacy_boundaries")
                  ? minera::tools::resolve_pnml_model(
                      minera::parse_pnml_document(model_xml,
                          minera::tools::pnml_model_import_options(public_markings)),
                      ocel_query_bool(request, "pnml_infer_legacy_boundaries", true) &&
                          !public_markings)
                  : minera::tools::parse_pnml_model(model_xml, public_markings),
               document->net);

    auto next_session = std::make_shared<MinedSession>(*session);
    // A later model import acknowledges the source. A stale cancellation of
    // its original upload must not roll back this subsequent model edit.
    next_session->mining_request_id.clear();
    for (const auto& activity : imported.activities()) {
      next_session->graph.ensure_activity(activity);
    }
    next_session->nets.insert_or_assign("imported", imported);
    next_session->imported_document = document;
    auto replay_options = document
        ? minera::tools::pnml_replay_options(*document, session->token_replay)
        : session->token_replay;
    if (request.has_param("activity_attribute")) {
      const auto selector = request.get_param_value("activity_attribute");
      if (selector.empty()) throw std::invalid_argument("activity_attribute must not be empty");
      replay_options.activity_attribute = selector;
    }
    next_session->imported_activity_attribute = replay_options.activity_attribute;
    std::optional<minera::EventLog> footprint_input;
    if (replay_options.activity_attribute != "activity" &&
        replay_options.activity_attribute != "concept:name") {
      footprint_input = require_prepared_log(*session);
      for (auto& trace : footprint_input->traces) for (auto& event : trace.events) {
        const auto* activity = minera::dfg_event_field_value(event, replay_options.activity_attribute);
        if (!activity) throw std::invalid_argument("missing model activity field: " + replay_options.activity_attribute);
        event.activity = *activity;
      }
    }
    const auto& footprint_log = footprint_input ? *footprint_input : require_prepared_log(*session);
    const auto gated = minera::tools::pnml_conformance_gate(
        imported, document ? &*document : nullptr);
    const auto imported_reachability = gated
        ? minera::FinalMarkingReachability::kReachable
        : document ? minera::final_marking_reachability(imported,
                         replay_options.initial_marking, replay_options.final_marking)
                   : minera::final_marking_reachability(imported);
    minera::ModelConformance conformance = gated ? *gated : minera::ModelConformance{
        "imported", true,
        minera::check_conformance(require_prepared_log(*session), imported, replay_options),
        document ? minera::check_footprints(footprint_log, imported,
                                             replay_options.initial_marking)
                 : minera::check_footprints(footprint_log, imported),
        std::nullopt};
    if (!gated) minera::set_model_soundness(conformance, imported_reachability);
    // pm4py's token replay of an XES frame lists its cases in case-id order
    // (the trace diagnostics of the replayed log; see session_case_order).
    if (!gated)
      minera::order_trace_diagnostics(conformance.token_replay,
          session_case_order(session->active_source.get(), require_prepared_log(*session)));
    auto body =
        minera::imported_model_json(conformance, next_session->graph);
    const auto imported_model_id = ++g_imported_model_sequence;
    next_session->imported_model_id = imported_model_id;

    // Rollback state that pinned the replaced session; destroyed after unlock.
    std::vector<std::shared_ptr<const void>> rollback_garbage;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      // Only publish if no re-mine replaced the session in the meantime. An
      // unpublished import is refused either way: its id never reaches the
      // server's session, so reporting success would mislead the caller.
      if (g_session == session) {
        g_session = std::move(next_session);
        // A mining ticket still holding the replaced session as "published"
        // can no longer roll anything back meaningfully; drop its copies so
        // the old session is freed rather than retained beside the new one.
        forget_mining_rollback_locked(session, rollback_garbage);
      } else {
        response.status = 409;
        response.set_content(error_json(request.has_param("source_id")
            ? "the active session changed during model checking; retry the handoff"
            : "the active session changed during model checking; check the model again"),
                             "application/json");
        return;
      }
    }
    if (!rollback_garbage.empty()) {
      rollback_garbage.clear();
      session.reset();
      minera_release_free_memory();
    }
    // Runs on the imported model echo this id (X-Minera-Imported-Model) so a
    // model replaced while they are pending is detected by the server.
    if (body.size() > 2 && body.front() == '{')
      body.insert(1, "\"imported_model_id\":" + std::to_string(imported_model_id) + ",");
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// On-demand alignment of one model from the most recent mine. Expects a `miner`
// query parameter ("inductive" | "alpha" | "heuristic" | "powl").
void handle_align(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;  // nothing mined yet this run
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  const std::string miner = requested_miner(request);
  try {
    std::optional<minera::PetriNet> converted;
    const auto& selected = select_cached_or_process_tree_net(
        request, *session, miner, converted);
    const auto key_field = model_key_field(request, *session, miner, "alignment_activity_attribute");
    const auto lookup = [&](std::string_view name) {
      if (key_field.hides(name)) return std::string{};
      return audited_has_param(request, std::string(name))
                 ? audited_param_value(request, std::string(name))
                 : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return !key_field.hides(name) && audited_has_param(request, std::string(name));
    };
    auto options = minera::parse_alignment_params(lookup, present);
    options.cancelled = connection_cancel_hook(request);
    // A supplied model aligns with the reference's public default variant
    // (state-equation A*) unless alignment_variant chose another.
    if (miner == "imported" && !present("alignment_variant"))
      options.variant = minera::AlignmentVariant::kStateEquationAStar;
    if (miner == "imported" && !present("alignment_activity_attribute"))
      options.activity_attribute = session->imported_activity_attribute;
    if (miner == "imported" && session->imported_document) {
      if (!present("alignment_initial_marking"))
        options.initial_marking = minera::tools::pnml_marking<int>(session->imported_document->initial_marking);
      if (!present("alignment_final_marking"))
        options.final_marking = minera::tools::pnml_marking<int>(session->imported_document->final_marking);
    }
    std::optional<minera::EventLog> projected_powl_log;
    // An XES frame session aligns the frame's cases (below, round IA), not
    // the miner's prepared log, which a trace without concept:name leaves
    // unavailable to Alpha.
    const minera::EventLog* alignment_log =
        xes_frame_session(*session) ? &require_prepared_log(*session) : &cached_model_log(*session, miner);
    if (miner == "powl" && !present("alignment_activity_attribute")) {
      options.activity_attribute = session->powl_activity_key;
    }
    if (miner == "powl") {
      projected_powl_log = project_powl_activity(
          require_prepared_log(*session), options.activity_attribute,
          session->powl_timestamp_key, session->powl_case_id_key);
      alignment_log = &*projected_powl_log;
    }
    // Round IA: pm4py's alignments of an XES upload's frame read the frame's
    // cases through pandas_utils.get_traces: pandas' sorted groupby of the
    // case column (its TypeError for mixed ids; the rows without a case
    // left out), the Polars copy's groups in first-row order (a null one
    // case), each case's activities in row order (xes_frame_token_replay.hpp).
    std::optional<minera::detail::XesFrameReplayLog> frame_alignment;
    if (xes_frame_session(*session)) {
      try {
        frame_alignment = minera::detail::xes_frame_replay_log(session_selected_view(*session), "case:concept:name",
                                                               options.activity_attribute, false);
        alignment_log = &frame_alignment->log;
      } catch (const std::invalid_argument& error) {
        if (std::string_view(error.what()).find("missing column") == std::string_view::npos) throw;
      }
    }
    // An alignment key of other values than text on an upload's log shape:
    // after the easy-soundness check pm4py's state-equation and Dijkstra
    // alignments read every event's key (KeyError, unhashable dict) and
    // concatenate the first object that is no str (keyed_alignment_error,
    // round HH, observed black-box). Its less-memory variant matches the
    // objects themselves (not modelled here).
    // A CSV upload's frames raise the same (round IC, observed black-box:
    // get_traces reads format_dataframe's typed column).
    if (options.variant != minera::AlignmentVariant::kDijkstraLessMemory)
      if (const auto* shape = session_log_shape(*session) ? session_log_shape(*session) : csv_frame_session_log(*session)) {
        const auto& key = options.activity_attribute;
        const auto keyed = session->active_source->file().format == "xes"
            ? minera::legacy_keyed_activities(*shape, key) : csv_keyed_family(*shape, key);
        if (keyed)
          if (const auto error = keyed_alignment_error(*keyed, key);
              !error.empty() && minera::final_marking_reachable(selected, options.initial_marking, options.final_marking))
            throw std::invalid_argument(error);
      }
    // pm4py's less-memory search matches each event's object with the net's
    // labels by == (a NaN only with the transition it labels itself; round
    // HI, observed black-box): the keyed log's labels, which the net mined
    // under the key carries too. An event without the key or holding None
    // reads None, which no visible transition carries. Only for a net mined
    // under the same key (another key's labels meet these objects otherwise).
    std::optional<minera::EventLog> keyed_alignment_log;
    const std::string& mined_key = miner == "alpha" ? session->alpha_activity_attribute
                                   : miner == "heuristic" ? session->heuristic_activity_attribute
                                                          : std::string();
    if (options.variant == minera::AlignmentVariant::kDijkstraLessMemory && !mined_key.empty() &&
        mined_key == options.activity_attribute)
      if (const auto* shape = session_log_shape(*session)) {
        const bool xes = session->active_source->file().format == "xes";
        auto keyed = xes ? minera::legacy_keyed_activities(*shape, options.activity_attribute)
                         : csv_keyed_family(*shape, options.activity_attribute);
        if (keyed && !keyed->any_dict) {
          const std::string none_label = "None" + std::string(64, '\x1f');
          for (std::size_t t = 0; t < keyed->log.traces.size(); ++t)
            for (std::size_t e = 0; e < keyed->log.traces[t].events.size(); ++e)
              if ((keyed->legacy && keyed->absent[t][e]) || keyed->types[t][e] == "NoneType") {
                keyed->log.traces[t].events[e].activity = none_label;
                options.none_activity = none_label;
              }
          keyed_alignment_log = std::move(keyed->log);
          alignment_log = &*keyed_alignment_log;
          options.activity_attribute = "concept:name";
        }
      }
    // A discovered model aligned with standard costs reads the reference's
    // log alignments too (round HI, observed black-box): each variant's
    // fitness is 1 - floor(cost / 10000) / floor(bwc / 10000), so a silent
    // move's cost of 1 leaves a trace fitting, and the less-memory search
    // prices silent moves and the best-worst cost its own way. Legacy unit
    // costs keep Minera's bundle aligner.
    const bool reference_costs =
        miner == "imported" || options.cost_profile == minera::AlignmentCostProfile::kStandard;
    // pm4py's transition labelled None (an Alpha or Heuristics++ net mined on
    // an XES upload's log shape keyed by an attribute with a valueless value)
    // is silent in the alignments as in the replay (round HJ, observed
    // black-box: a model move on it costs 1).
    std::optional<minera::PetriNet> none_silent;
    if (!mined_key.empty() && session->active_source && session->active_source->file().format == "xes")
      if (const auto* shape = session_log_shape(*session)) none_silent = none_silent_net(selected, *shape, mined_key);
    const minera::PetriNet& aligned_net = none_silent ? *none_silent : selected;
    auto alignment =
        reference_costs
            ? minera::tools::imported_model_alignment(*alignment_log, aligned_net, options)
            : minera::check_alignment(*alignment_log, aligned_net, options);
    // The reference's log alignments check easy soundness before reading
    // the log, so a session without traces fails on a net whose final
    // marking is unreachable as a non-empty log does (round GH, observed
    // black-box: a heuristics net without transitions; round GI: a supplied
    // model too).
    minera::tools::fail_empty_log_alignment_on_unsound_net(alignment, aligned_net, options);
    auto graph = session->graph;
    register_activity_selector_values(graph, *alignment_log,
                                      options.activity_attribute);
    response.set_content(minera::alignment_json(alignment, graph),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_reduce_petri_net(const httplib::Request& request,
                             httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "petri_reduction_initial_marking",
        "petri_reduction_final_marking",
        "petri_reduction_parallel_place_fusion",
        "petri_reduction_abstraction",
        "petri_reduction_preserve_join_bridges"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown Petri reduction parameter: " + key);
    }
    reject_unread_multipart_parts(request, "model");
    const std::string model_xml = request.has_file("model")
                                      ? request.get_file_value("model").content
                                      : request.body;
    if (model_xml.empty())
      throw std::invalid_argument("missing form field: model");
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_petri_net_reduction_params(lookup, present);
    auto document = minera::parse_pnml_document(model_xml);
    if (!present("petri_reduction_initial_marking"))
      options.initial_marking = minera::tools::pnml_marking<std::int64_t>(document.initial_marking);
    if (!present("petri_reduction_final_marking"))
      options.final_marking = minera::tools::pnml_marking<std::int64_t>(document.final_marking);
    response.set_content(
        minera::petri_net_reduction_json(
            minera::reduce_petri_net(document.net, options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_concept_drift(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "drift_variant", "drift_sub_log_size", "drift_window_size",
        "drift_num_permutations", "drift_threshold",
        "drift_max_no_change_points", "drift_seed",
        "drift_include_timestamps", "drift_activity_attribute",
        "drift_timestamp_attribute", "drift_case_id_attribute"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown concept drift parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_concept_drift_params(lookup, present);
    // The route reports partition sizes only, so no sub-log is copied.
    options.materialize_sublogs = false;
    options.cancelled = connection_cancel_hook(request);
    // pm4py reads an upload as its frame and runs BOSE's DataFrame adapter
    // there: keys are frame columns, cases sorted by id, activities typed,
    // change times from the selected case column (round CV).
    const auto& log = require_prepared_log(*session);
    const minera::EventTable* frame = nullptr;
    std::optional<minera::EventTable> upload_frame;
    if (log.dataframe_columns && session->active_source) {
      upload_frame = session->active_source->file().format == "csv"
                         ? formatted_csv_frame_table(*session->active_source)
                         : formatted_xes_frame_table(*session->active_source);
      // read_xes's frame has no column for an attribute nobody carries
      // (round FX: the case column of an upload whose traces are all
      // unnamed is a KeyError).
      if (upload_frame && session->active_source->file().format != "csv")
        minera::detail::drop_xes_frame_columns(*upload_frame, session->active_source->checked_table());
      if (upload_frame) frame = &*upload_frame;
    }
    const auto result = frame ? minera::detect_concept_drift_table(*frame, options)
                              : minera::detect_concept_drift(log, options);
    response.set_content(minera::concept_drift_json(result), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_browser_history(const httplib::Request& request,
                            httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "browser_history_variant", "browser_history_path",
        "browser_history_max_events"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown browser history parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options = minera::parse_browser_history_params(lookup, present);
    response.set_content(
        minera::browser_history_json(
            minera::import_browser_history(options), options.variant),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_windows_events(const httplib::Request& request,
                           httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "windows_events_path", "windows_events_max_events"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown Windows events parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto options = minera::parse_windows_event_log_params(lookup, present);
    response.set_content(minera::windows_event_log_json(
                             minera::import_windows_event_log(options)),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_repository_history(const httplib::Request& request,
                               httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "repository_owner", "repository_name", "repository_api_base_url",
        "repository_max_pages", "repository_max_issues", "repository_max_events"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown repository history parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_repository_history_params(lookup, present);
    const auto authorization = request.get_header_value("Authorization");
    if (!authorization.empty()) {
      constexpr std::string_view prefix = "Bearer ";
      if (authorization.rfind(prefix, 0) != 0 || authorization.size() == prefix.size())
        throw std::invalid_argument("Authorization must contain a non-empty bearer token");
      options.auth_token = authorization.substr(prefix.size());
    }
    options.transport = minera::tools::repository_history_http_transport();
    response.set_content(minera::repository_history_json(
                             minera::import_repository_history(options),
                             options.owner, options.repository),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_workflow_history(const httplib::Request& request,
                             httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {"workflow_max_events"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown workflow history parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    const auto options = minera::parse_workflow_history_params(lookup, present);
    response.set_content(minera::workflow_history_json(
                             minera::import_workflow_history_csv(request.body, options)),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
void handle_enterprise_history(const httplib::Request& request,
                               httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {"enterprise_variant", "enterprise_max_events"};
    for (const auto& [key, value] : request.params) {
      (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown enterprise history parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name); return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    const auto options = minera::parse_enterprise_history_params(lookup, present);
    response.set_content(minera::enterprise_history_json(
        minera::import_enterprise_history_csv(request.body, options), options.variant), "application/json");
  } catch (const std::exception& error) {
    response.status = 400; response.set_content(error_json(error.what()), "application/json");
  }
}
void handle_communication_history(const httplib::Request& request, httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {"communication_variant", "communication_include_reminders", "communication_current_time", "communication_max_items", "communication_max_events"};
    for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown communication history parameter: " + key); }
    const auto lookup = [&](std::string_view name) { const auto key = std::string(name); return request.has_param(key) ? request.get_param_value(key) : std::string{}; };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    const auto options = minera::parse_communication_history_params(lookup, present);
    response.set_content(minera::communication_history_json(minera::import_communication_history_csv(request.body, options), options.variant), "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

bool transformation_source_requested(const httplib::Request& request,
                                      const MinedSession& session) {
  if (request.has_param("source_id") && request.get_param_value("source_id") !=
      std::to_string(session.query_source_id))
    throw std::invalid_argument("the source log changed; refresh the transformation source");
  if (!request.has_param("include_source")) return false;
  const auto value = request.get_param_value("include_source");
  if (value != "true" && value != "false")
    throw std::invalid_argument("include_source must be true or false");
  if (value == "true" && !request.has_param("source_id"))
    throw std::invalid_argument("source_id is required for a transformation workflow");
  return value == "true";
}

std::string transformation_json(const MinedSession& session,
                                std::string result_json,
                                const minera::LabelSplittingResult* split = nullptr,
                                const minera::LabelSplittingOptions* options = nullptr) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  std::string body = "{\"family\":\"LOG_TRANSFORMATION\",\"source_id\":" +
      quote(std::to_string(session.query_source_id)) + ",\"cases\":[";
  for (std::size_t i = 0; i < require_prepared_log(session).traces.size(); ++i) {
    if (i) body += ',';
    const auto& trace = require_prepared_log(session).traces[i];
    body += "{\"index\":" + std::to_string(i) + ",\"case_id\":" + quote(trace.case_id) +
        ",\"event_count\":" + std::to_string(trace.events.size()) + '}';
  }
  body += "],\"result\":" + result_json + ',';
  if (split && options) {
    minera::XesExportOptions export_options;  // nulls omitted, as pm4py writes None/NaN
    body += embedded_xes_fields("transformed_xes",
        [&] { return minera::serialize_xes(split->log, export_options); });
    const bool projected = options->target_key == "activity" || options->target_key == "concept:name";
    std::string activity_attribute = projected ? "concept:name" : options->target_key;
    if (projected) for (const auto& trace : split->log.traces) if (!trace.events.empty()) {
      if (!trace.events.front().activity_source_key.empty()) activity_attribute = trace.events.front().activity_source_key;
      break;
    }
    const auto value = [](const minera::Event& event, const std::string& key) {
      if (key == "activity" || key == "concept:name" ||
          (!event.activity_source_key.empty() && key == event.activity_source_key)) return event.activity;
      const auto* attribute = event.attribute(key);
      return attribute ? *attribute : std::string{};
    };
    body += ",\"activity_attribute\":" + quote(activity_attribute) + ",\"label_rows\":[";
    bool first = true, complete = true;
    for (std::size_t i = 0; i < split->log.traces.size(); ++i) {
      for (std::size_t j = 0; j < split->log.traces[i].events.size(); ++j) {
        if (!first) body += ','; first = false;
        const auto& before = require_prepared_log(session).traces[i].events[j];
        const auto& after = split->log.traces[i].events[j];
        const auto output = value(after, options->target_key);
        complete = complete && !output.empty();
        body += "{\"case_index\":" + std::to_string(i) + ",\"event_index\":" + std::to_string(j) +
            ",\"input\":" + quote(value(before, options->activity_key)) +
            ",\"previous\":" + quote(value(before, options->target_key)) +
            ",\"output\":" + quote(output) + '}';
      }
    }
    body += "],\"complete_activity_field\":" + std::string(complete ? "true" : "false");
  } else body += "\"transformed_xes\":null";
  body += '}';
  std::lock_guard<std::mutex> lock(g_session_mutex);
  if (!g_session || g_session->query_source_id != session.query_source_id)
    throw std::invalid_argument("the source log changed during transformation; run again");
  return body;
}

#include "literal_controls_route.hpp"

void handle_log_to_target(const httplib::Request& request,
                          httplib::Response& response) {
  if (handle_literal_controls_request(request, response, "target")) return;
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "target_variant",       "target_activity_key",
        "target_timestamp_key", "target_enable_padding",
        "target_pad_size",      "target_activities", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown target parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_source = transformation_source_requested(request, *session);
    const auto options = minera::parse_log_to_target_params(lookup, present);
    if (include_source && options.pad_size > 100000)
      throw std::invalid_argument("target padding exceeds the workflow limit of 100000 rows per case");
    const auto result = minera::log_to_target(require_prepared_log(*session), options);
    auto body = minera::log_to_target_json(result);
    if (include_source) body = transformation_json(*session, std::move(body));
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_log_to_features(const httplib::Request& request,
                            httplib::Response& response) {
  if (handle_literal_controls_request(request, response, "features")) return;
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no cached log; run /api/mine first"), "application/json"); return; }
    static const std::set<std::string> allowed = {
        "features_variant", "features_activity_key", "features_case_id_key", "features_timestamp_key",
        "features_start_timestamp_key", "features_resource_key",
        "features_arrival_rate", "features_finish_rate", "features_service_time",
        "features_waiting_time", "features_sojourn_time", "features_diff_start_end", "features_grouper_freq",
        "features_window_seconds",
        "features_default_not_present", "features_event_string_attributes",
        "features_event_numeric_attributes", "features_case_string_attributes",
        "features_case_numeric_attributes", "features_event_attributes",
        "features_case_attributes", "features_event_successor_attributes",
        "features_feature_names", "features_enable_activity_def_representation",
        "features_enable_succ_def_representation", "features_enable_all_extra_features",
        "features_enable_case_duration", "features_add_case_identifier_column",
        "features_enable_times_from_first_occurrence", "features_enable_times_from_last_occurrence",
        "features_enable_direct_paths_times_last_occ", "features_enable_indirect_paths_times_last_occ",
        "features_enable_work_in_progress", "features_enable_resource_workload",
        "features_enable_first_last_activity_index", "features_enable_max_concurrent_events",
        "features_enable_max_concurrent_events_per_activity", "features_epsilon",
        "features_min_num_different_string_values", "features_max_num_different_string_values",
        "feature_variant", "feature_activity_key", "feature_case_id_key", "feature_timestamp_key",
        "feature_start_timestamp_key", "feature_resource_key",
        "feature_arrival_rate", "feature_finish_rate", "feature_service_time",
        "feature_waiting_time", "feature_sojourn_time", "feature_diff_start_end", "feature_grouper_freq",
        "feature_window_seconds",
        "feature_default_not_present", "feature_event_string_attributes",
        "feature_event_numeric_attributes", "feature_case_string_attributes",
        "feature_case_numeric_attributes", "feature_event_attributes",
        "feature_case_attributes", "feature_event_successor_attributes", "feature_feature_names",
        "feature_enable_activity_def_representation", "feature_enable_succ_def_representation",
        "feature_enable_all_extra_features", "feature_enable_case_duration",
        "feature_add_case_identifier_column", "feature_enable_times_from_first_occurrence",
        "feature_enable_times_from_last_occurrence", "feature_enable_direct_paths_times_last_occ",
        "feature_enable_indirect_paths_times_last_occ", "feature_enable_work_in_progress",
        "feature_enable_resource_workload", "feature_enable_first_last_activity_index",
        "feature_enable_max_concurrent_events", "feature_enable_max_concurrent_events_per_activity",
        "feature_epsilon", "feature_min_num_different_string_values",
        "feature_max_num_different_string_values", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown features parameter: " + key); }
    const auto lookup = [&](std::string_view name) { const auto key = std::string(name); return request.has_param(key) ? request.get_param_value(key) : std::string{}; };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    const bool include_source = transformation_source_requested(request, *session);
    auto options = minera::parse_log_to_features_params(lookup, present);
    options.standard_keys = standard_keys_for_session(*session);
    auto body = minera::log_to_features_json(minera::log_to_features(require_prepared_log(*session), options));
    if (include_source) body = transformation_json(*session, std::move(body));
    response.set_content(body, "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

void handle_log_util(const httplib::Request& request,
                     httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "variant", "train_percentage", "seed", "split_input", "prefix_length",
        "activity", "activity_key", "timestamp_key", "activities",
        "feature_min_different_values", "feature_max_different_values",
        "feature_consider_all_attributes", "feature_mandatory_attributes", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown log utility parameter: " + key);
    }
    const bool include_source = transformation_source_requested(request, *session);
    const auto publish = [&](std::string result, const std::vector<PreparationLogView>& outputs = {}) {
      if (include_source) result = preparation_json(*session, std::move(result), outputs);
      response.set_content(result, "application/json");
    };
    const auto value = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto parse_size = [&](std::string_view name, std::size_t limit) {
      const auto text = value(name);
      if (text.empty() || text.front() == '-')
        throw std::invalid_argument(std::string(name) +
                                    " expects a non-negative integer");
      std::size_t parsed = 0;
      const auto result = std::from_chars(text.data(), text.data() + text.size(),
                                          parsed);
      if (result.ec != std::errc{} || result.ptr != text.data() + text.size() ||
          parsed > limit)
        throw std::invalid_argument(std::string(name) + " exceeds the safety limit");
      return parsed;
    };
    const auto split_escaped = [&](std::string_view text,
                                   std::string_view name) {
      std::vector<std::string> values;
      std::string current;
      bool escaped = false;
      for (const char ch : text) {
        if (escaped) {
          if (ch != '\\' && ch != ',')
            throw std::invalid_argument(std::string(name) +
                                        " supports only comma and backslash escapes");
          current.push_back(ch);
          escaped = false;
        } else if (ch == '\\') {
          escaped = true;
        } else if (ch == ',') {
          if (current.empty())
            throw std::invalid_argument(std::string(name) + " contains an empty item");
          values.push_back(std::move(current));
          current.clear();
        } else {
          current.push_back(ch);
        }
      }
      if (escaped || current.empty())
        throw std::invalid_argument(std::string(name) + " contains an invalid item");
      values.push_back(std::move(current));
      return values;
    };
    const auto variant_text = request.has_param("variant")
                                  ? value("variant")
                                  : std::string("split_train_test");
    minera::LogUtilityOptions options;
    if (variant_text == "split_train_test") {
      options.variant = minera::LogUtilityVariant::kSplitTrainTest;
      if (request.has_param("train_percentage")) {
        const auto text = value("train_percentage");
        char* end = nullptr;
        const double parsed = std::strtod(text.c_str(), &end);
        if (text.empty() || std::isspace(static_cast<unsigned char>(text.front())) ||
            end != text.c_str() + text.size() || !std::isfinite(parsed) ||
            parsed < 0.0 || parsed > 1.0)
          throw std::invalid_argument(
              "train_percentage expects a finite number in [0,1]");
        options.train_percentage = parsed;
      }
      if (request.has_param("seed")) options.seed = parse_size("seed", std::numeric_limits<std::size_t>::max());
      auto split_input = minera::SplitTrainTestInput::kDataFrame;
      if (request.has_param("split_input")) {
        const auto kind = value("split_input");
        if (kind == "event_log") split_input = minera::SplitTrainTestInput::kEventLog;
        else if (kind != "dataframe")
          throw std::invalid_argument("split_input expects dataframe or event_log");
      }
      const auto result = minera::split_log_train_test(
          require_prepared_log(*session), options.train_percentage, options.seed, split_input);
      publish(minera::log_train_test_json(result), {{"training", "Training log", &result.training},
                                                  {"testing", "Testing log", &result.testing}});
    } else if (variant_text == "fixed_prefixes") {
      options.variant = minera::LogUtilityVariant::kFixedPrefixes;
      options.prefix_length = parse_size("prefix_length", 100000);
      const auto result = minera::get_log_prefixes(require_prepared_log(*session), options.prefix_length);
      publish(minera::log_prefix_json(result, options.variant), {{"log", "Fixed prefixes", &result}});
    } else if (variant_text == "all_prefixes") {
      if (require_prepared_log(*session).event_count() > 50000)
        throw std::invalid_argument("all_prefixes input exceeds the safety limit");
      const auto result = minera::get_log_with_prefixes(require_prepared_log(*session));
      if (result.log.traces.size() > 100000)
        throw std::invalid_argument("all_prefixes output exceeds the safety limit");
      publish(minera::log_prefix_json(result.log, minera::LogUtilityVariant::kAllPrefixes,
                                     result.change_indexes), {{"log", "All prefixes", &result.log}});
    } else if (variant_text == "until_activity") {
      options.variant = minera::LogUtilityVariant::kUntilActivity;
      options.activity = value("activity");
      options.activity_key = request.has_param("activity_key")
                                 ? value("activity_key")
                                 : "activity";
      options.timestamp_key = request.has_param("timestamp_key")
                                  ? value("timestamp_key")
                                  : "timestamp";
      const auto result = minera::get_log_traces_until_activity(
          require_prepared_log(*session), options.activity, options);
      publish(minera::log_until_activity_json(result), {{"log", "Cases before activity", &result.log}});
    } else if (variant_text == "to_activities") {
      if (!request.has_param("activities"))
        throw std::invalid_argument("activities is required for to_activities");
      options.variant = minera::LogUtilityVariant::kToActivities;
      options.activity_key = request.has_param("activity_key")
                                 ? value("activity_key")
                                 : "activity";
      options.timestamp_key = request.has_param("timestamp_key")
                                  ? value("timestamp_key")
                                  : "timestamp";
      const auto result = minera::get_log_traces_to_activities(
          require_prepared_log(*session), split_escaped(value("activities"), "activities"), options);
      std::vector<PreparationLogView> outputs;
      for (std::size_t i = 0; i < result.logs.size(); ++i)
        outputs.push_back({"target/" + std::to_string(i), result.activities[i], &result.logs[i]});
      publish(minera::log_activity_targets_json(result), outputs);
    } else if (variant_text == "feature_selection") {
      minera::LogFeatureSelectionOptions feature_options;
      if (request.has_param("feature_min_different_values"))
        feature_options.min_different_values =
            parse_size("feature_min_different_values", 100000);
      if (request.has_param("feature_max_different_values"))
        feature_options.max_different_values =
            parse_size("feature_max_different_values", 100000);
      if (feature_options.min_different_values >
          feature_options.max_different_values)
        throw std::invalid_argument("feature minimum exceeds maximum");
      if (request.has_param("feature_consider_all_attributes")) {
        const auto text = value("feature_consider_all_attributes");
        if (text == "true" || text == "1")
          feature_options.consider_all_attributes = true;
        else if (text == "false" || text == "0")
          feature_options.consider_all_attributes = false;
        else
          throw std::invalid_argument(
              "feature_consider_all_attributes expects true or false");
      }
      if (request.has_param("feature_mandatory_attributes"))
        feature_options.mandatory_attributes =
            split_escaped(value("feature_mandatory_attributes"),
                          "feature_mandatory_attributes");
      publish(minera::log_feature_selection_json(minera::select_log_features(require_prepared_log(*session),
                                                                            feature_options)));
    } else {
      throw std::invalid_argument(
          "variant expects split_train_test, fixed_prefixes, all_prefixes, until_activity, to_activities, or feature_selection");
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_embeddings(const httplib::Request& request,
                       httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "embedding_variant", "embedding_provider", "embedding_model", "embedding_attribute_key",
        "embedding_event_id_key", "embedding_dimensions",
        "embedding_max_items", "embedding_keep_cases", "embedding_target",
        "embedding_top_k"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown embedding parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      if (request.has_param(key)) return request.get_param_value(key);
      if (g_embedding_runtime_enabled && key == "embedding_provider")
        return std::string("transformer");
      return std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name)) ||
             (g_embedding_runtime_enabled && name == "embedding_provider");
    };
    const auto options = minera::parse_embedding_params(lookup, present);
    const auto result = minera::to_embeddings(require_prepared_log(*session), options);
    if (request.has_param("embedding_target")) {
      const auto target = request.get_param_value("embedding_target");
      if (target.empty())
        throw std::invalid_argument("embedding_target: expected a value");
      const auto top_k = ocel_query_size(request, "embedding_top_k", 0);
      if (top_k > 10000)
        throw std::invalid_argument("embedding_top_k exceeds the server safety limit");
      const auto matches = minera::embedding_similarity(
          target, result, options, top_k);
      response.set_content(minera::serialize_embedding_similarity_json(
                               target, result, matches, top_k),
                           "application/json");
    } else {
      if (request.has_param("embedding_top_k"))
        throw std::invalid_argument(
            "embedding_top_k requires embedding_target");
      response.set_content(minera::serialize_embeddings_json(result),
                           "application/json");
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// On-demand transformation of the cached session, also used by Transform.
void handle_label_splitting(const httplib::Request& request,
                            httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
    if (!session) { response.status = 409; response.set_content(error_json("no cached log; run /api/mine first"), "application/json"); return; }
    static const std::set<std::string> allowed = {
        "label_splitting_variant", "label_splitting_activity_key",
        "label_splitting_target_key", "label_splitting_prefix_length",
        "label_splitting_suffix_length", "label_splitting_min_edge_weight",
        "label_splitting_activities_suffix", "label_splitting_target_activities", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown label_splitting parameter: " + key); }
    const auto lookup = [&](std::string_view name) { const auto key = std::string(name); return request.has_param(key) ? request.get_param_value(key) : std::string{}; };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    const bool include_source = transformation_source_requested(request, *session);
    const auto options = minera::parse_label_splitting_params(lookup, present);
    const auto result = minera::split_activity_labels(require_prepared_log(*session), options);
    auto body = minera::label_splitting_json(result);
    if (include_source) body = transformation_json(*session, std::move(body), &result, &options);
    response.set_content(body, "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

std::string structural_json(const MinedSession& session, std::string result,
                            const std::string& activity_key,
                            const minera::TrieModel* trie = nullptr,
                            const minera::PetriNet* net = nullptr) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  std::string body = "{\"family\":\"STRUCTURAL_TRANSFORMATION\",\"source_id\":" +
      quote(std::to_string(session.query_source_id)) + ",\"activity_key\":" +
      quote(activity_key) + ",\"result\":" + result + ",\"cases\":[";
  for (std::size_t i = 0; i < require_prepared_log(session).traces.size(); ++i) {
    if (i) body += ',';
    const auto& trace = require_prepared_log(session).traces[i];
    body += "{\"index\":" + std::to_string(i) + ",\"case_id\":" + quote(trace.case_id) +
        ",\"event_count\":" + std::to_string(trace.events.size()) + '}';
  }
  body += "],\"trie\":" + (trie ? minera::trie_json(*trie) : "null") +
      ",\"pnml\":" + (net ? quote(minera::to_pnml(*net, "trie")) : "null") + '}';
  std::lock_guard<std::mutex> lock(g_session_mutex);
  if (!g_session || g_session->query_source_id != session.query_source_id)
    throw std::invalid_argument("the source log changed during structural transformation; run again");
  return body;
}

void handle_trie(const httplib::Request& request,
                 httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "trie_activity_key", "trie_max_path_length", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown trie parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_source = transformation_source_requested(request, *session);
    const auto options = minera::parse_trie_params(lookup, present);
    const auto trie = minera::discover_trie(require_prepared_log(*session), options);
    auto body = minera::trie_json(trie);
    if (include_source) body = structural_json(*session, std::move(body), options.activity_key);
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_trie_to_petri(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "trie_activity_key", "trie_max_path_length", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown trie parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_source = transformation_source_requested(request, *session);
    const auto options = minera::parse_trie_params(lookup, present);
    const auto trie = minera::discover_trie(require_prepared_log(*session), options);
    const auto net = minera::convert_trie_to_petri_net(trie);
    auto body = minera::serialize_trie_petri_net_json(net);
    if (include_source) body = structural_json(*session, std::move(body), options.activity_key, &trie, &net);
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_interval_tree(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "interval_activity_key", "interval_start_timestamp_key",
        "interval_timestamp_key", "interval_epsilon",
        "interval_filter_activity_couple", "interval_query_point",
        "interval_query_start", "interval_query_end", "source_id", "include_source"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown interval parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_source = transformation_source_requested(request, *session);
    const auto options = minera::parse_interval_tree_params(lookup, present);
    const auto intervals =
        minera::discover_open_path_intervals(require_prepared_log(*session), options);
    const auto query = minera::query_open_path_intervals(
        intervals, minera::interval_tree_query_options(options));
    auto body = minera::interval_tree_json(query);
    if (include_source) body = structural_json(*session, std::move(body), options.activity_key);
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_case_relations(const httplib::Request& request,
                           httplib::Response& response) {
  const bool typed = request.has_param("merge_input_format") &&
      request.get_param_value("merge_input_format") == "event_table_json";
  try {
    if (!request.is_multipart_form_data() ||
        !request.has_file("base_log") ||
        !request.has_file("incoming_log") ||
        !request.has_file("case_relations")) {
      throw std::invalid_argument(
          "required multipart fields: base_log, incoming_log, case_relations");
    }
    reject_unread_multipart_parts(request, "base_log", {"incoming_log", "case_relations"});
    static const std::set<std::string> allowed = {
        "merge_variant", "merge_timestamp_key", "merge_case_id_key",
        "merge_left_suffix", "merge_right_suffix", "merge_left_column",
        "merge_right_column", "include_open_log", "include_format_table",
        "merge_input_format", "merge_timestamp_key_json", "merge_case_id_key_json",
        "merge_left_suffix_json", "merge_right_suffix_json",
        "merge_left_column_json", "merge_right_column_json"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown merge parameter: " + key);
    }
    if (request.has_param("merge_input_format") &&
        request.get_param_value("merge_input_format") != "auto" && !typed)
      throw std::invalid_argument("merge_input_format: expected auto or event_table_json");
    if (!typed) for (const auto* name : {"merge_timestamp_key_json", "merge_case_id_key_json",
        "merge_left_suffix_json", "merge_right_suffix_json", "merge_left_column_json",
        "merge_right_column_json"})
      if (request.has_param(name))
        throw std::invalid_argument("JSON merge selectors require merge_input_format=event_table_json");
    if (typed) {
      const auto lookup = [&](std::string_view key) {
        return request.get_param_value(std::string(key));
      };
      const auto present = [&](std::string_view key) {
        return request.has_param(std::string(key));
      };
      const auto options = minera::tools::typed_case_relations_options(lookup, present);
      const auto payload = minera::tools::execute_typed_case_relations_json(
          request.get_file_value("base_log").content,
          request.get_file_value("incoming_log").content,
          request.get_file_value("case_relations").content, options,
          ocel_query_bool(request, "include_format_table", false),
          ocel_query_bool(request, "include_open_log", false));
      response.set_content(payload, "application/json");
      return;
    }
    const auto& base_file = request.get_file_value("base_log");
    const auto& incoming_file = request.get_file_value("incoming_log");
    const auto& relation_file = request.get_file_value("case_relations");
    std::istringstream base_input(base_file.content);
    std::istringstream incoming_input(incoming_file.content);
    std::istringstream relation_input(relation_file.content);
    const auto value = [&](std::string_view key,
                           std::string fallback) {
      return request.has_param(std::string(key))
                 ? request.get_param_value(std::string(key))
                 : std::move(fallback);
    };
    const auto lookup = [&](std::string_view key) {
      return request.has_param(std::string(key))
                 ? request.get_param_value(std::string(key))
                 : std::string{};
    };
    const auto present = [&](std::string_view key) {
      return request.has_param(std::string(key));
    };
    auto options =
        minera::parse_case_relations_params(lookup, present);
    const bool include_open_log = ocel_query_bool(request, "include_open_log", false);
    const bool include_format_table = ocel_query_bool(request, "include_format_table", false);
    const auto publish_merge = [&](const minera::EventTable& table) {
      auto payload = minera::case_relations_json(table, options);
      if (include_open_log || include_format_table) {
        const auto quote = minera::embedding_runtime::detail::escape_json;
        payload.pop_back();
        if (include_format_table)
          payload += ",\"format_table\":" + minera::serialize_event_table_json(table);
        if (include_open_log) try {
          const auto log = minera::case_relations_projected_log(
              minera::tools::relation_open_log_table(table, options.timestamp_key), options);
          std::string activity = "concept:name";
          bool complete = true, first = true;
          for (const auto& trace : log.traces) for (const auto& event : trace.events) {
            const auto key = event.activity_source_key.empty() ? "concept:name" : event.activity_source_key;
            if (first) { activity = key; first = false; }
            complete = complete && !event.activity.empty() && key == activity;
          }
          minera::XesExportOptions export_options;  // nulls omitted, as pm4py writes None/NaN
          payload += ",\"open_log\":{\"xes\":" + quote(minera::serialize_xes(log, export_options)) +
              ",\"case_count\":" + std::to_string(log.trace_count()) +
              ",\"event_count\":" + std::to_string(log.event_count()) +
              ",\"activity_attribute\":" + quote(activity) +
              ",\"complete_activity_field\":" + std::string(complete ? "true" : "false") + '}';
        } catch (const std::exception& error) {
          payload += ",\"open_log\":null,\"open_log_error\":" + quote(error.what());
        }
        payload += '}';
      }
      response.set_content(payload, "application/json");
    };
    const auto left_column = value(
        "merge_left_column", options.case_id_key + options.left_suffix);
    const auto right_column = value(
        "merge_right_column", options.case_id_key + options.right_suffix);
    const bool base_is_xes = looks_like_xes(base_file.filename, base_file.content);
    const bool incoming_is_xes =
        looks_like_xes(incoming_file.filename, incoming_file.content);
    if (!base_is_xes && !incoming_is_xes) {
      // pm4py merges the three files as read_csv reads them (round CY,
      // observed black-box): every row, each column typed by read_csv, the
      // timestamps text; the merge joins and sorts those typed cells.
      options.relation_left_column = left_column;
      options.relation_right_column = right_column;
      const auto relation_table = minera::read_csv_reference_table(relation_input);
      const auto base_table = minera::read_csv_reference_table(base_input);
      const auto incoming_table = minera::read_csv_reference_table(incoming_input);
      if (!request.has_param("merge_timestamp_key")) {
        adapt_case_relations_table_timestamp(options, base_table, incoming_table);
      }
      publish_merge(minera::merge_case_relations(
          base_table, incoming_table, relation_table, options));
    } else {
      std::optional<decltype(minera::import_csv_event_data(base_input))> base_csv;
      std::optional<decltype(minera::import_csv_event_data(incoming_input))> incoming_csv;
      if (!base_is_xes) base_csv = minera::import_csv_event_data(base_input);
      if (!incoming_is_xes) incoming_csv = minera::import_csv_event_data(incoming_input);
      const auto* csv_table = base_csv ? &base_csv->table
                                      : (incoming_csv ? &incoming_csv->table : nullptr);
      const bool explicit_case = request.has_param("merge_case_id_key");
      const bool explicit_timestamp = request.has_param("merge_timestamp_key");
      if (csv_table && !explicit_case)
        options.case_id_key = minera::tools::relation_role_column(
            *csv_table, minera::FirstClassAttributeRole::kCaseId, "case_id");
      if (csv_table && !explicit_timestamp)
        options.timestamp_key = minera::tools::relation_role_column(
            *csv_table, minera::FirstClassAttributeRole::kTimestamp, "timestamp");
      // The relation merger reads the read_xes frame's rows (file order, each
      // row's own trace cells), which the imported traces give one to one.
      auto base_table = base_is_xes
          ? minera::tools::relation_xes_table(minera::import_xes_event_log(base_input), options,
                                            explicit_case, explicit_timestamp)
          : std::move(base_csv->table);
      auto incoming_table = incoming_is_xes
          ? minera::tools::relation_xes_table(minera::import_xes_event_log(incoming_input), options,
                                            explicit_case, explicit_timestamp)
          : std::move(incoming_csv->table);
      if (!base_is_xes) { normalize_csv_timestamp_missingness(base_table); minera::tools::relation_csv_dates(base_table, options.timestamp_key); }
      if (!incoming_is_xes) { normalize_csv_timestamp_missingness(incoming_table); minera::tools::relation_csv_dates(incoming_table, options.timestamp_key); }
      options.relation_left_column = left_column;
      options.relation_right_column = right_column;
      if (base_is_xes && incoming_is_xes) {
        // Two read_xes frames and the relations as read_csv reads them.
        publish_merge(minera::merge_case_relations(
            base_table, incoming_table, minera::read_csv_reference_table(relation_input),
            options));
        return;
      }
      auto relation_table = minera::parse_case_relations_table_csv(relation_input);
      // Keys joining a CSV case-id column follow its typed column; XES keys
      // stay literal.
      minera::type_csv_case_relation_keys(
          relation_table, left_column, right_column,
          !base_is_xes && minera::tools::csv_case_id_key(base_table, options.case_id_key)
              ? &base_table : nullptr,
          !incoming_is_xes && minera::tools::csv_case_id_key(incoming_table, options.case_id_key)
              ? &incoming_table : nullptr,
          options.case_id_key);
      publish_merge(minera::merge_case_relations(
          base_table, incoming_table, relation_table, options));
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(typed
        ? "{\"family\":\"MERGE_CASE_RELATIONS\",\"input_format\":\"event_table_json\",\"error\":" +
            minera::serialize_embedding_workbench_string_json(error.what()) + '}'
        : error_json(error.what()), "application/json");
  }
}

void handle_format_dataframe(const httplib::Request& request,
                             httplib::Response& response) {
  try {
    if (!request.params.empty())
      throw std::invalid_argument("formatter options belong in the JSON request body");
    const auto result = minera::format_dataframe_json(request.body);
    response.status = result.success ? 200 : 400;
    response.set_content(result.body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_timestamp_interleavings(const httplib::Request& request,
                                    httplib::Response& response) {
  try {
    if (!request.is_multipart_form_data() || !request.has_file("left") ||
        !request.has_file("right") || !request.has_file("relations")) {
      throw std::invalid_argument(
          "required multipart fields: left, right, relations");
    }
    reject_unread_multipart_parts(request, "left", {"right", "relations"});
    static const std::set<std::string> allowed = {
        "interleavings_timestamp_key", "interleavings_max_results",
        "interleavings_left_column", "interleavings_right_column"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown timestamp interleavings parameter: " + key);
    }
    const auto& left_file = request.get_file_value("left");
    const auto& right_file = request.get_file_value("right");
    const auto& relation_file = request.get_file_value("relations");
    std::istringstream left_input(left_file.content);
    std::istringstream right_input(right_file.content);
    std::istringstream relation_input(relation_file.content);
    const bool left_xes = looks_like_xes(left_file.filename, left_file.content);
    const bool right_xes = looks_like_xes(right_file.filename, right_file.content);
    const auto left = left_xes ? minera::import_xes_dataframe_log(left_input)
                               : minera::import_csv_event_log(left_input);
    const auto right = right_xes ? minera::import_xes_dataframe_log(right_input)
                                 : minera::import_csv_event_log(right_input);
    const auto value = [&](std::string_view key, std::string fallback) {
      return request.has_param(std::string(key))
                 ? request.get_param_value(std::string(key))
                 : std::move(fallback);
    };
    const auto left_column =
        value("interleavings_left_column", "case_id_LEFT");
    const auto right_column =
        value("interleavings_right_column", "case_id_RIGHT");
    // pm4py's interleavings need datetime columns, so an upload reaches it
    // through format_dataframe (CSV) or read_xes, whose case:concept:name is
    // str on both, and the relations file through read_csv: str cells join
    // by text, numeric columns fail the join as pandas' merge does (rounds
    // CX, CZ; observed black-box).
    const auto side = [](const minera::EventLog& log, bool xes, const std::string& content) {
      return minera::InterleavingsUploadSide{
          log, xes,
          xes ? minera::interleavings_xes_frame_columns(log)
              : minera::interleavings_csv_frame_columns(content)};
    };
    const auto relations = minera::upload_interleavings_relations(
        minera::read_csv_reference_table(relation_input), left_column, right_column,
        side(left, left_xes, left_file.content), side(right, right_xes, right_file.content));
    const auto lookup = [&](std::string_view key) {
      return request.has_param(std::string(key))
                 ? request.get_param_value(std::string(key))
                 : std::string{};
    };
    const auto present = [&](std::string_view key) {
      return request.has_param(std::string(key));
    };
    auto options =
        minera::parse_timestamp_interleavings_params(lookup, present);
    // Uploaded files reach pm4py through format_dataframe or read_xes, whose
    // timestamps are UTC-aware (round CX).
    options.naive_as_utc = true;
    response.set_content(
        minera::timestamp_interleavings_json(
            minera::discover_timestamp_interleavings(left, right, relations,
                                                     options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_random_tree(const httplib::Request& request,
                        httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "random_tree_variant",       "random_tree_rec_depth",
        "random_tree_min_rec_depth", "random_tree_max_rec_depth",
        "random_tree_prob_leaf",     "random_tree_mode",
        "random_tree_min",           "random_tree_max",
        "random_tree_sequence",      "random_tree_choice",
        "random_tree_parallel",      "random_tree_loop",
        "random_tree_or",             "random_tree_silent",
        "random_tree_duplicate",      "random_tree_no_models",
        "random_tree_seed",           "random_tree_activities"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown random-tree parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const auto params = minera::parse_random_tree_params(lookup, present);
    const auto models = minera::generate_random_process_trees(params);
    response.set_content(
        minera::random_tree_json(models, params.variant, params.activities),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Generate independent models, formats and optional logs in one native run.
// This workflow does not read or replace the cached mining session.
void handle_tree_generation(const httplib::Request& request,
                            httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "random_tree_variant", "random_tree_rec_depth", "random_tree_min_rec_depth",
        "random_tree_max_rec_depth", "random_tree_prob_leaf", "random_tree_mode",
        "random_tree_min", "random_tree_max", "random_tree_sequence", "random_tree_choice",
        "random_tree_parallel", "random_tree_loop", "random_tree_or", "random_tree_silent",
        "random_tree_duplicate", "random_tree_no_models", "random_tree_seed", "random_tree_activities",
        "tree_variant", "generate_log", "playout_variant", "playout_traces", "playout_max_steps",
        "playout_seed", "playout_min_length", "playout_max_length", "playout_max_loop_occurrences",
        "playout_max_traces", "playout_return_set_strings", "playout_cap_sampled_loops", "playout_start",
        "playout_case_interval", "playout_event_interval"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key)) throw std::invalid_argument("unknown tree-generation parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key) : std::string{};
    };
    const auto present = [&](std::string_view name) { return request.has_param(std::string(name)); };
    const auto params = minera::parse_random_tree_params(lookup, present);
    const auto conversion = minera::parse_process_tree_petri_net_variant(
        request.has_param("tree_variant") ? request.get_param_value("tree_variant") : "standard");
    const auto with_log = ocel_query_bool(request, "generate_log", false);
    auto playout_options = minera::parse_process_tree_playout_params(lookup, present);
    // The reference playout log has no case ids or timestamps (BASIC has its
    // own fixed ones); giving any of these opts in to Minera's envelope.
    playout_options.add_envelope = request.has_param("playout_start") ||
                                   request.has_param("playout_case_interval") ||
                                   request.has_param("playout_event_interval");
    playout_options.start = ocel_query_number(request, "playout_start", playout_options.start);
    playout_options.case_interval = ocel_query_number(request, "playout_case_interval", playout_options.case_interval);
    playout_options.event_interval = ocel_query_number(request, "playout_event_interval", playout_options.event_interval);
    const auto trees = minera::generate_random_process_trees(params);
    if (with_log) {
      const auto extensive = playout_options.variant == minera::ProcessTreePlayoutVariant::kExtensive;
      const auto length = extensive
          ? playout_options.max_length.value_or(playout_options.max_steps)
          : playout_options.max_steps;
      const auto cases = extensive ? playout_options.max_traces : playout_options.traces;
      if (length > 10000 || cases > 10000 || playout_options.max_loop_occurrences.value_or(0) > 1000 ||
          (length && cases > 1000000 / length) ||
          (length && cases && trees.size() > 1000000 / length / cases))
        throw std::invalid_argument("generated logs exceed the one-million event budget");
    }
    const auto quote = minera::embedding_runtime::detail::escape_json;
    std::ostringstream out;
    out << "{\"family\":\"TREE_GENERATION\",\"tree_variant\":"
        << quote(request.has_param("tree_variant") ? request.get_param_value("tree_variant") : "standard")
        << ",\"generator\":" << minera::random_tree_json(trees, params.variant, params.activities)
        << ",\"models\":[";
    for (std::size_t i = 0; i < trees.size(); ++i) {
      if (i) out << ',';
      const auto& tree = trees[i];
      const auto name = "Generated model " + std::to_string(i);
      std::string ptml, ptml_error, pnml, pnml_error, bpmn, bpmn_error;
      std::string net_json, log_json, xes, playout_error;
      try { ptml = minera::to_ptml(tree, name); }
      catch (const std::exception& error) { ptml_error = error.what(); }
      try {
        const auto net = minera::to_petri_net(tree, conversion);
        pnml = minera::to_pnml(net, name);
        net_json = minera::pnml_document_json(minera::parse_pnml_document(pnml));
      } catch (const std::exception& error) { pnml_error = error.what(); }
      try { bpmn = minera::to_bpmn(tree, name); }
      catch (const std::exception& error) { bpmn_error = error.what(); }
      if (with_log) {
        try {
          const auto generated = minera::process_tree_playout_result(tree, playout_options);
          const auto playout_variant = playout_options.variant == minera::ProcessTreePlayoutVariant::kExtensive
              ? "EXTENSIVE" : playout_options.variant == minera::ProcessTreePlayoutVariant::kBasicPlayout
              ? "BASIC_PLAYOUT" : "TOPBOTTOM";
          minera::LogConversionResult converted; converted.log = generated.log;
          log_json = "{\"family\":\"GENERATED_TREE_PLAYOUT\",\"variant\":" + quote(playout_variant) +
              ",\"return_set_strings\":" + (playout_options.return_set_strings ? "true" : "false") +
              ",\"truncated\":" + (generated.truncated ? "true" : "false") +
              ",\"case_count\":" + std::to_string(generated.log.trace_count()) +
              ",\"event_count\":" + std::to_string(generated.log.event_count()) +
              ",\"log\":" + minera::log_conversion_json(converted) +
              ",\"language\":" + (playout_options.return_set_strings ? minera::serialize_process_tree_playout_json(generated) : "null") + '}';
          xes = minera::to_xes(generated.log, name + " playout");
        } catch (const std::exception& error) { playout_error = error.what(); }
      }
      const auto optional = [&](const char* key, const std::string& value) {
        out << ",\"" << key << "\":" << (value.empty() ? "null" : quote(value));
      };
      out << "{\"model_index\":" << i << ",\"tree\":" << minera::process_tree_json(tree)
          << ",\"net\":" << (net_json.empty() ? "null" : net_json)
          << ",\"playout\":" << (log_json.empty() ? "null" : log_json);
      optional("ptml", ptml); optional("ptml_error", ptml_error);
      optional("pnml", pnml); optional("pnml_error", pnml_error);
      optional("bpmn", bpmn); optional("bpmn_error", bpmn_error);
      optional("playout_xes", xes); optional("playout_error", playout_error);
      out << '}';
    }
    out << "]}";
    response.set_content(out.str(), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Compares Petri-net element usage between the cached session log and an
// uploaded reference log. The multipart field `reference_log` is required;
// `miner` is optional and defaults to inductive.
void handle_compare_petri(const httplib::Request& request,
                          httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  try {
    // Every control this route reads, as a form field or in the query
    // string; any other name was dropped silently (round BT).
    static const std::set<std::string> allowed = {
        "reference_log", "miner", "activity_attribute", "initial_marking", "final_marking",
        "walk_through_hidden_trans", "try_to_reach_final_marking_through_hidden",
        "stop_immediately_unfit", "exhaustive_invisible_exploration", "cleaning_token_flood"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key)) throw std::invalid_argument("unknown compare-petri parameter: " + key);
    }
    for (const auto& [key, value] : request.files) {
      (void)value;
      if (!allowed.contains(key)) throw std::invalid_argument("unknown compare-petri field: " + key);
    }
    if (!request.has_file("reference_log")) {
      response.status = 400;
      response.set_content(error_json("missing form field: reference_log"),
                           "application/json");
      return;
    }
    const auto& reference_file = request.get_file_value("reference_log");
    std::string miner = request.has_param("miner") ? request.get_param_value("miner") : "";
    if (miner.empty() && request.has_file("miner")) miner = request.get_file_value("miner").content;
    if (miner.empty()) miner = "inductive";
    const auto it = session->nets.find(miner);
    if (it == session->nets.end()) {
      response.status = 400;
      response.set_content(error_json("unknown miner: " + miner),
                           "application/json");
      return;
    }
    const auto& source_log = cached_model_log(*session, miner);
    constexpr std::size_t kMaxComparisonTraces = 10'000;
    constexpr std::size_t kMaxComparisonEvents = 1'000'000;
    constexpr std::size_t kMaxComparisonPlaces = 50'000;
    constexpr std::size_t kMaxComparisonTransitions = 10'000;
    constexpr std::size_t kMaxComparisonWork = 500'000'000;
    constexpr std::size_t kSilentRoutingStateCap = 4'096;
    minera::PetriUsageComparisonOptions comparison_options;
    if (miner == "imported" && session->imported_document)
      comparison_options = minera::tools::pnml_comparison_options(
          *session->imported_document, comparison_options);
    const auto comparison_bool = [&](std::string_view name, bool fallback) {
      const auto key = std::string(name);
      std::string value;
      if (request.has_param(key)) {
        value = request.get_param_value(key);
      } else if (request.has_file(key)) {
        value = request.get_file_value(key).content;
      } else {
        return fallback;
      }
      value = lower_ascii(trim_text(value));
      if (value == "true" || value == "1") return true;
      if (value == "false" || value == "0") return false;
      throw std::invalid_argument(
          key + " expects true, false, 1, or 0");
    };
    const auto key_field = model_key_field(request, *session, miner, "activity_attribute");
    if (key_field.hidden) {
      // a CSV alias of the miner's own column reads as the omitted key
    } else if (request.has_param("activity_attribute")) {
      comparison_options.activity_attribute =
          request.get_param_value("activity_attribute");
    } else if (request.has_file("activity_attribute")) {
      comparison_options.activity_attribute =
          request.get_file_value("activity_attribute").content;
    }
    if (trim_text(comparison_options.activity_attribute).empty() &&
        supplies_model_field(request, key_field, "activity_attribute")) {
      throw std::invalid_argument(
          "activity_attribute: expected a non-empty name when supplied");
    }
    // The POWL key projects both logs; a CSV alias of the upload's activity
    // column leaves the replay on the logs' own activity field (round BS:
    // concept:name raised KeyError on every CSV upload with its own headers).
    const std::string powl_key = comparison_options.activity_attribute.empty()
        ? session->powl_activity_key : comparison_options.activity_attribute;
    if (miner == "powl" && comparison_options.activity_attribute.empty() &&
        !csv_activity_alias(*session, "powl", session->powl_activity_key))
      comparison_options.activity_attribute = session->powl_activity_key;
    // The alpha key names a field on the alpha log, except a CSV alias of
    // the upload's activity column, which the log's own activity field holds
    // (round BR: concept:name raised KeyError on a CSV upload's alpha log).
    if (miner == "alpha" && comparison_options.activity_attribute.empty() &&
        !csv_activity_alias(*session, "alpha", session->alpha_activity_attribute))
      comparison_options.activity_attribute = session->alpha_activity_attribute;
    comparison_options.walk_through_hidden_trans = comparison_bool(
        "walk_through_hidden_trans",
        comparison_options.walk_through_hidden_trans);
    comparison_options.try_to_reach_final_marking_through_hidden =
        comparison_bool(
            "try_to_reach_final_marking_through_hidden",
            comparison_options.try_to_reach_final_marking_through_hidden);
    comparison_options.stop_immediately_unfit = comparison_bool(
        "stop_immediately_unfit",
        comparison_options.stop_immediately_unfit);
    comparison_options.exhaustive_invisible_exploration = comparison_bool(
        "exhaustive_invisible_exploration", comparison_options.exhaustive_invisible_exploration);
    comparison_options.cleaning_token_flood = comparison_bool(
        "cleaning_token_flood", comparison_options.cleaning_token_flood);
    const auto selector = comparison_options.activity_attribute;
    minera::EventLog reference;
    bool reference_read = false;
    if (minera::looks_like_xes(reference_file.filename, reference_file.content)) {
      std::istringstream input(reference_file.content);
      minera::XesImportOptions reference_options;
      if (miner == "inductive") {
        reference_options.activity_attribute =
            session->inductive_options.activity_key;
        reference_options.timestamp_attribute =
            session->inductive_options.timestamp_key;
        reference_options.case_attribute =
            session->inductive_options.case_id_key;
      }
      if (!selector.empty() && selector != "concept:name")
        reference_options.activity_attribute = selector;
      reference = minera::import_xes_dataframe_log(input, reference_options);
      reference_read = true;
    } else {
      // A reference CSV with the session upload's own columns reads them as
      // the upload was read (format_dataframe on the same keys, round BR);
      // otherwise the miner's standard keys.
      if (standard_keys_for_session(*session)) {
        const auto& selectors = session->active_source->selectors();
        const std::string_view model_key = miner_activity_key(*session, miner);
        const std::string& wanted = !selector.empty() ? selector : std::string(model_key);
        minera::CsvImportOptions own;
        own.case_id_column = selectors.case_id_key;
        own.timestamp_column = selectors.timestamp_key;
        own.activity_column = wanted == "concept:name" || wanted == "activity"
            ? selectors.activity_key : wanted;
        own.resource_column = selectors.resource_key;
        try {
          std::istringstream own_input(reference_file.content);
          reference = minera::import_csv_event_log(own_input, own);
          reference_read = true;
        } catch (const std::invalid_argument&) {
          // not the upload's columns: the standard keys below
        }
      }
    }
    if (!reference_read) {
      std::istringstream input(reference_file.content);
      minera::CsvImportOptions reference_options;
      reference_options.allow_case_id_aliases = true;
      if (miner == "powl") {
        reference_options.case_id_column = session->powl_case_id_key;
        reference_options.timestamp_column = session->powl_timestamp_key;
      } else if (miner == "inductive") {
        reference_options.case_id_column =
            session->inductive_options.case_id_key;
        reference_options.timestamp_column =
            session->inductive_options.timestamp_key;
        reference_options.activity_column =
            session->inductive_options.activity_key;
      } else if (miner == "alpha") {
        reference_options.activity_column =
            session->alpha_activity_attribute;
      }
      if (!selector.empty() && selector != "activity")
        reference_options.activity_column = selector;
      reference = minera::import_csv_event_log(input, reference_options);
    }
    // An explicit activity key other than the miner's reads both logs under
    // that key (round BQ: the Inductive preparation projected the miner's
    // key over it, and the replay raised KeyError).
    std::optional<minera::EventLog> keyed_inductive_log;
    if (miner == "inductive") {
      keyed_inductive_log = inductive_log_for_key(*session, comparison_options.activity_attribute);
      auto inductive_options = session->inductive_options;
      if (keyed_inductive_log) inductive_options.activity_key = comparison_options.activity_attribute;
      reference = minera::prepare_inductive_event_log(reference, inductive_options);
    } else if (miner == "alpha") {
      minera::AlphaMinerOptions alpha_projection_options;
      alpha_projection_options.activity_attribute =
          comparison_options.activity_attribute;
      reference = minera::normalize_alpha_event_log(
          reference, alpha_projection_options);
    }
    if (source_log.trace_count() > kMaxComparisonTraces ||
        source_log.event_count() > kMaxComparisonEvents ||
        reference.trace_count() > kMaxComparisonTraces ||
        reference.event_count() > kMaxComparisonEvents ||
        it->second.place_count() > kMaxComparisonPlaces ||
        it->second.transitions().size() > kMaxComparisonTransitions) {
      throw std::invalid_argument(
          "Petri usage comparison log exceeds the server safety limits");
    }
    const auto replay_units = source_log.event_count() +
                              reference.event_count() +
                              source_log.trace_count() + reference.trace_count();
    const auto worst_case_scan = replay_units * kSilentRoutingStateCap;
    if (worst_case_scan != 0 &&
        it->second.transitions().size() > kMaxComparisonWork / worst_case_scan) {
      throw std::invalid_argument(
          "Petri usage comparison exceeds the server work budget");
    }
    // The client sends the markings as form fields (round BT: they were read
    // from the query string only, so a form field marking was dropped).
    if (request.has_param("initial_marking") || request.has_file("initial_marking")) {
      comparison_options.initial_marking = parse_playout_marking(request, "initial_marking", true);
      comparison_options.initial_marking_keys.clear();
    }
    if (request.has_param("final_marking") || request.has_file("final_marking")) {
      comparison_options.final_marking = parse_playout_marking(request, "final_marking", true);
      comparison_options.final_marking_keys.clear();
    }
    std::optional<minera::EventLog> projected_powl_log;
    const minera::EventLog* comparison_log =
        keyed_inductive_log ? &*keyed_inductive_log : &cached_model_log(*session, miner);
    if (miner == "powl") {
      projected_powl_log = project_powl_activity(
          require_prepared_log(*session), powl_key,
          session->powl_timestamp_key, session->powl_case_id_key);
      comparison_log = &*projected_powl_log;
      reference = project_powl_activity(
          reference, powl_key,
          session->powl_timestamp_key, session->powl_case_id_key);
    }
    // The session's POWL and heuristics nets replay under pm4py's names
    // (round GF); the POWL replay net's outputs follow its converter, so its
    // output arcs are listed back in the cached net's order (an arc's usage
    // is its transition's).
    const auto& replayed_net = session_replay_net(*session, miner, it->second,
        &comparison_options.place_outgoing_transition_order);
    auto comparison = minera::compare_petri_usage_reference(
        replayed_net, *comparison_log, reference, comparison_options);
    if (&replayed_net != &it->second) {
      std::vector<std::size_t> next_output(it->second.transitions().size(), 0);
      for (auto& arc : comparison.arcs)
        if (arc.kind == minera::PetriArcUsageKind::kOutput && arc.transition < next_output.size()) {
          const auto& outputs = it->second.transitions()[arc.transition].outputs;
          if (next_output[arc.transition] < outputs.size())
            arc.place = outputs[next_output[arc.transition]++];
        }
    }
    response.set_content(minera::petri_usage_comparison_json(comparison),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_precomputed_replay_fitness(const httplib::Request& request,
                                      httplib::Response& response) {
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "input_kind" && key != "fitness_variant")
        throw std::invalid_argument("unknown replay-result fitness parameter: " + key);
    }
    const auto kind = request.has_param("input_kind")
        ? request.get_param_value("input_kind") : std::string("token");
    std::optional<minera::ReplayFitnessVariant> variant;
    if (request.has_param("fitness_variant")) {
      const auto params = minera::parse_evaluation_params(
          [&](std::string_view name) { return name == "fitness_variant"
              ? request.get_param_value("fitness_variant") : std::string{}; },
          [&](std::string_view name) { return name == "fitness_variant"; });
      variant = params.replay_fitness_variant;
    }
    response.set_content(minera::precomputed_replay_fitness_json(
        request.body, kind, variant), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_evaluate(const httplib::Request& request,
                     httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  const std::string miner = audited_param_value(request, "miner");
  try {
    if (audited_has_param(request, "source_id") && audited_param_value(request, "source_id") != std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; refresh the model evaluation source");
    std::optional<minera::PetriNet> converted;
    const auto& selected = select_cached_or_process_tree_net(
        request, *session, miner, converted);
    // The cached model log (the default adapter) reads a CSV activity alias
    // as the omitted key; the flat adapters already read either spelling.
    auto key_field = model_key_field(request, *session, miner, "evaluation_activity_attribute");
    if (audited_has_param(request, "evaluation_input_adapter") &&
        audited_param_value(request, "evaluation_input_adapter") != "log")
      key_field.hidden = false;
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      if (key_field.hides(name)) return std::string{};
      return audited_has_param(request, key) ? audited_param_value(request, key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return !key_field.hides(name) && audited_has_param(request, std::string(name));
    };
    auto params = minera::parse_evaluation_params(lookup, present);
    // Alignment-based fitness and precision stop when the client disconnects.
    params.replay_fitness_options.alignment_options.cancelled = connection_cancel_hook(request);
    params.precision_options.cancelled = connection_cancel_hook(request);
    if (params.replay_fitness_options.decomposed_alignment_options)
      params.replay_fitness_options.decomposed_alignment_options->cancelled = connection_cancel_hook(request);
    const auto adapter = minera::parse_evaluation_input_adapter(lookup, present);
    const auto* evaluation_document = miner == "imported" && session->imported_document && !converted
        ? &*session->imported_document : nullptr;
    std::optional<minera::EventLog> projected_powl_log;
    const bool model_only = params.family == minera::EvaluationFamily::kSimplicity;
    const minera::EventLog* evaluation_log = nullptr;
    if (!model_only && adapter == "log") evaluation_log = &cached_model_log(*session, miner);
    if (!model_only && adapter == "log" && miner == "powl") {
      projected_powl_log = project_powl_activity(
          require_prepared_log(*session), session->powl_activity_key,
          session->powl_timestamp_key, session->powl_case_id_key);
      evaluation_log = &*projected_powl_log;
    }
    const std::string_view model_activity = miner == "inductive"
        ? std::string_view(session->inductive_options.activity_key)
        : miner == "alpha" ? std::string_view(session->alpha_activity_attribute)
        : miner == "heuristic" ? std::string_view(session->heuristic_activity_attribute)
        : miner == "powl" ? std::string_view(session->powl_activity_key)
        : miner == "imported" ? std::string_view(session->imported_activity_attribute)
        : std::string_view("concept:name");
    std::optional<minera::EventLog> evaluation_input;
    if (!model_only && adapter == "log") {
    params = minera::tools::default_evaluation_input_params(
        *evaluation_log, std::move(params),
        present("evaluation_activity_attribute"), model_activity);
    evaluation_input = minera::tools::evaluation_input_log(
        *evaluation_log, params.replay_fitness_options.activity_attribute);
    if (evaluation_input) evaluation_log = &*evaluation_input;
    // pm4py's replay fitness of an XES frame sums the per-case values in
    // case-id order (see session_case_order); the log is read in that order
    // rather than copied.
    if (params.family == minera::EvaluationFamily::kReplayFitness)
      params.replay_fitness_options.trace_order =
          session_case_order(session->active_source.get(), *evaluation_log);
    }
    // An XES upload's log shape whose Alpha or Heuristics++ net is named by a
    // key's legacy objects (round HF): pm4py's evaluation replays the log
    // keyed as that net meets it (legacy_replay_keyed), and its ETConformance
    // precision joins the objects (round HG, observed black-box).
    // A CSV upload's log shape keyed by the miner's own column replays the
    // frame's cells (csv_log_keyed_replay_log, as /api/mine), by another
    // column that column's cells (csv_log_keyed_replay_in).
    // The alignment-based replay fitness (explicit, or picked for an easy-sound
    // net) and the automaton-after-align precision align the keyed log, whose
    // reads fail otherwise than the token replay's (keyed_alignment_error,
    // round HH): the token replay's checks wait until the evaluation shows
    // which replay ran.
    const bool deferred_key_checks =
        (params.family == minera::EvaluationFamily::kReplayFitness &&
         params.replay_fitness_variant != minera::ReplayFitnessVariant::TOKEN_BASED) ||
        (params.family == minera::EvaluationFamily::kPrecision &&
         params.precision_variant == minera::PrecisionVariant::AUTOMATON_AFTER_ALIGN);
    std::optional<minera::FrameKeyedActivities> evaluation_legacy;
    std::optional<minera::EventLog> evaluation_csv_log;
    std::function<void()> token_key_checks;
    std::string evaluation_alignment_key;
    // The POWL net keyed by the log's objects (round HM): pm4py's
    // ETConformance precision joins them as on the Alpha net (round HG).
    if (!model_only && adapter == "log" && miner == "powl" && !session->powl_precision_error.empty() &&
        (!present("evaluation_activity_attribute") ||
         audited_param_value(request, "evaluation_activity_attribute") == session->powl_activity_key) &&
        ((params.family == minera::EvaluationFamily::kPrecision &&
          params.precision_variant != minera::PrecisionVariant::AUTOMATON_AFTER_ALIGN) ||
         params.family == minera::EvaluationFamily::kComposite))
      throw std::invalid_argument(session->powl_precision_error);
    if (!model_only && adapter == "log" && (miner == "alpha" || miner == "heuristic"))
      if (const auto* shape = session_log_shape(*session)) {
        const auto& replay_key = params.replay_fitness_options.activity_attribute;
        evaluation_alignment_key = replay_key;
        const auto model_key = std::string(model_activity);
        if (session->active_source->file().format == "xes") {
          evaluation_legacy = legacy_replay_keyed(*shape, replay_key, model_key, !deferred_key_checks);
          if (evaluation_legacy)
            token_key_checks = [shape, replay_key, keyed = &*evaluation_legacy] {
              check_legacy_replay_keyed(*keyed, *shape, replay_key);
            };
        } else if (replay_key == model_activity) {
          evaluation_legacy = csv_keyed_family(*shape, replay_key);
          if (evaluation_legacy)
            evaluation_csv_log =
                minera::detail::csv_log_keyed_replay_log(*shape, replay_key, nullptr, nullptr, !deferred_key_checks);
          if (!evaluation_csv_log) evaluation_legacy.reset();
          token_key_checks = [shape, replay_key] {
            (void)minera::detail::csv_log_keyed_replay_log(*shape, replay_key);
          };
        } else {
          // Another column's cells meet the net by Python's == (round HG).
          evaluation_legacy = minera::detail::csv_log_keyed_replay_in(*shape, replay_key, model_key, !deferred_key_checks);
          token_key_checks = [shape, replay_key, model_key] {
            (void)minera::detail::csv_log_keyed_replay_in(*shape, replay_key, model_key);
          };
        }
        if (!deferred_key_checks || !evaluation_legacy) token_key_checks = nullptr;
        if (evaluation_legacy) {
          evaluation_log = evaluation_csv_log ? &*evaluation_csv_log : &evaluation_legacy->log;
          for (auto* key : {&params.replay_fitness_options.activity_attribute, &params.precision_options.activity_attribute,
                            &params.generalization_options.activity_attribute, &params.composite_options.activity_attribute})
            *key = "concept:name";
          if (params.family == minera::EvaluationFamily::kReplayFitness)
            params.replay_fitness_options.trace_order = session_case_order(session->active_source.get(), *evaluation_log);
          // Both ETConformance variants (and the composite's precision).
          if ((params.family == minera::EvaluationFamily::kPrecision &&
               params.precision_variant != minera::PrecisionVariant::AUTOMATON_AFTER_ALIGN) ||
              params.family == minera::EvaluationFamily::kComposite)
            if (const auto error = legacy_precision_error(*evaluation_legacy); !error.empty())
              throw std::invalid_argument(error);
        }
      }
    if (!model_only && adapter != "log") {
      overlay_cached_source_selectors(request, *session, params, true);
      if (!present("evaluation_activity_attribute") && session->active_source) {
        const auto& source = *session->active_source;
        const bool original_flat_mining = source.selected_kind() != minera::EventDataKind::kEventLog;
        const auto activity = original_flat_mining || (model_activity != "concept:name" && model_activity != "activity")
            ? std::string(model_activity) : source.selectors().activity_key;
        params.replay_fitness_options.activity_attribute = activity;
        params.precision_options.activity_attribute = activity;
        params.generalization_options.activity_attribute = activity;
        params.composite_options.activity_attribute = activity;
      }
      if (!audited_has_param(request, "evaluation_case_id_attribute") && session->active_source &&
          session->active_source->selected_kind() != minera::EventDataKind::kEventLog) {
        const auto& case_id = miner == "alpha" ? session->alpha_case_id_attribute :
            miner == "heuristic" ? session->heuristic_case_id_attribute :
            miner == "inductive" ? session->inductive_options.case_id_key :
            miner == "powl" ? session->powl_case_id_key : session->active_source->selectors().case_id_key;
        params.replay_fitness_options.case_id_attribute = case_id;
        params.precision_options.case_id_attribute = case_id;
        params.generalization_options.case_id_attribute = case_id;
        params.composite_options.case_id_attribute = case_id;
      }
    }
    // The session's POWL and heuristics nets replay under pm4py's names, and
    // the POWL net's silent paths follow its converter's arc order (round GF).
    std::optional<std::vector<std::vector<std::size_t>>> replay_outgoing;
    const auto& evaluated = session_replay_net(*session, miner, selected, &replay_outgoing);
    if (replay_outgoing)
      for (auto* order : {&params.replay_fitness_options.place_outgoing_transition_order,
                          &params.precision_options.place_outgoing_transition_order,
                          &params.generalization_options.place_outgoing_transition_order,
                          &params.composite_options.place_outgoing_transition_order})
        if (!*order) *order = replay_outgoing;
    minera::ModelEvaluation result;
    result.miner = miner;
    const auto evaluate_input = [&](const auto& input) {
    switch (params.family) {
      case minera::EvaluationFamily::kReplayFitness:
        result.replay_fitness = evaluation_document
            ? minera::evaluate_replay_fitness(
                  input, *evaluation_document, params.replay_fitness_variant,
                  params.replay_fitness_options)
            : minera::evaluate_replay_fitness(
            input, evaluated, params.replay_fitness_variant,
            params.replay_fitness_options);
        break;
      case minera::EvaluationFamily::kPrecision:
        if (evaluation_document && params.precision_variant !=
            minera::PrecisionVariant::ETCONFORMANCE_TOKEN)
          cached_imported_markings(request, *session, miner, params.precision_options,
                                   "evaluation_initial_marking", "evaluation_final_marking");
        // Every variant takes the document entry point: alignment-based
        // precision needs its PNML transition IDs for the reference's
        // name-ordered eventually-enabled scan.
        result.precision = evaluation_document
            ? minera::evaluate_precision(
                  input, *evaluation_document, params.precision_variant,
                  params.precision_options)
            : minera::evaluate_precision(
            input, evaluated, params.precision_variant,
            params.precision_options);
        break;
      case minera::EvaluationFamily::kGeneralization:
        result.generalization = evaluation_document
            ? minera::evaluate_generalization(
                  input, *evaluation_document, params.generalization_variant,
                  params.generalization_options)
            : minera::evaluate_generalization(
            input, evaluated, params.generalization_variant,
            params.generalization_options);
        break;
      case minera::EvaluationFamily::kSimplicity:
        result.simplicity = miner == "imported" && session->imported_document && !converted
            ? minera::evaluate_simplicity(
                  *session->imported_document, params.simplicity_variant,
                  params.simplicity_options)
            : minera::evaluate_simplicity(
                  selected, params.simplicity_variant, params.simplicity_options);
        break;
      case minera::EvaluationFamily::kComposite:
        result.composite = miner == "imported" && session->imported_document && !converted
            ? minera::evaluate_composite(
                  input, *session->imported_document, params.composite_options)
            : minera::evaluate_composite(
                  input, evaluated, params.composite_options);
        break;
    }
    };
    // A BPMN or PTML import has no PNML document: its conversion's initial
    // marking is the one token on its source (pm4py's convert_to_petri_net
    // im), not one token on every input-free place, which a BPMN conversion
    // can leave in dangling gateways or disconnected parts (review V2-3).
    if (miner == "imported" && !evaluation_document && selected.has_source() &&
        params.simplicity_options.initial_marking.empty() &&
        selected.source() < selected.place_count()) {
      params.simplicity_options.initial_marking.assign(selected.place_count(), 0);
      params.simplicity_options.initial_marking[selected.source()] = 1;
    }
    if (model_only) {
      result.simplicity = evaluation_document
          ? minera::evaluate_simplicity(*evaluation_document,params.simplicity_variant,params.simplicity_options)
          : minera::evaluate_simplicity(selected,params.simplicity_variant,params.simplicity_options);
    } else if (adapter == "log") {
      evaluate_input(*evaluation_log);
      if (evaluation_legacy && deferred_key_checks) {
        // pm4py's alignments raise after the net's easy-soundness check; an
        // evaluation that fell back to the token replay checks its keys now.
        const auto unsound = [](const std::string& error) {
          return error == "final marking is unreachable" || error == "model is not easy sound";
        };
        bool aligned = false;
        if (result.replay_fitness) {
          const auto& fitness = *result.replay_fitness;
          if (fitness.variant == minera::ReplayFitnessVariant::TOKEN_BASED) {
            if (token_key_checks) token_key_checks();
          } else {
            aligned = !params.replay_fitness_options.decomposed_alignment_options &&
                      (fitness.computed || !unsound(fitness.error));
          }
        } else if (result.precision) {
          aligned = result.precision->computed || !unsound(result.precision->error);
        }
        if (aligned)
          if (const auto error = keyed_alignment_error(*evaluation_legacy, evaluation_alignment_key); !error.empty())
            throw std::invalid_argument(error);
      }
    } else {
      const auto kind = adapter == "stream" ? minera::EventDataKind::kEventStream :
          adapter == "dataframe" ? minera::EventDataKind::kEventTable : minera::EventDataKind::kLazyEventTable;
      evaluate_input(cached_source_view(*session,kind));
    }
    const auto quote = minera::embedding_runtime::detail::escape_json;
    auto body = minera::model_evaluation_json(result, session->graph_ready ? &session->graph : nullptr);
    body.pop_back();
    body += ",\"input_context\":{\"adapter\":" + quote(model_only ? "model_only" : adapter) +
      ",\"origin\":" + quote(model_only ? "model_only" : "cached_model_log") +
      ",\"source_id\":" + quote(std::to_string(session->query_source_id)) + ",\"dataset\":" + quote(session->dataset) +
      ",\"case_count\":" + (evaluation_log ? std::to_string(evaluation_log->trace_count()) : std::string("null")) + ",\"event_count\":" + (evaluation_log ? std::to_string(evaluation_log->event_count()) : std::string("null")) +
      ",\"activity_attribute\":" + quote(model_only ? "" : params.replay_fitness_options.activity_attribute) +
      ",\"case_id_attribute\":" + quote(model_only ? "" : params.replay_fitness_options.case_id_attribute) + "}}";
    response.set_content(body, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_petri_analysis(const httplib::Request& request,
                           httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  try {
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return audited_has_param(request, key) ? audited_param_value(request, key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return audited_has_param(request, std::string(name));
    };
    auto params = minera::parse_petri_analysis_params(lookup, present);
    cached_imported_markings(request, *session, params.miner, params,
                             "petri_analysis_initial_marking", "petri_analysis_final_marking");
    std::optional<minera::PetriNet> converted;
    const auto& net = select_cached_or_process_tree_net(
        request, *session, params.miner, converted);
    switch (params.family) {
      case minera::PetriAnalysisFamily::kMarkingEquation: {
        minera::MarkingEquationOptions options;
        options.initial_marking = params.initial_marking;
        options.final_marking = params.final_marking;
        options.transition_costs = params.transition_costs;
        options.realizability_limit = params.max_states;
        response.set_content(minera::petri_analysis_json(
                                 minera::solve_marking_equation(net, options)),
                             "application/json");
        return;
      }
      case minera::PetriAnalysisFamily::kExtendedMarkingEquation: {
        std::optional<minera::EventLog> projected_powl_log;
        const minera::EventLog* analysis_log =
            &cached_model_log(*session, params.miner);
        if (params.miner == "powl") {
          projected_powl_log = project_powl_activity(
              require_prepared_log(*session), session->powl_activity_key,
              session->powl_timestamp_key, session->powl_case_id_key);
          analysis_log = &*projected_powl_log;
        }
        if (params.trace_index >= analysis_log->traces.size())
          throw std::invalid_argument(
              "petri_analysis_trace_index: out of range");
        minera::ExtendedMarkingEquationOptions options;
        options.initial_marking = params.initial_marking;
        options.final_marking = params.final_marking;
        options.model_transition_costs = params.model_transition_costs;
        options.synchronous_transition_costs =
            params.synchronous_transition_costs;
        options.log_move_costs = params.log_move_costs;
        options.split_indices = params.split_indices;
        options.max_k_value = params.max_k_value;
        options.full_bootstrap_required = params.full_bootstrap_required;
        options.realizability_limit = params.max_states;
        std::vector<std::string> trace;
        for (const auto& event : analysis_log->traces[params.trace_index].events)
          trace.push_back(event.activity);
        response.set_content(minera::petri_analysis_json(
                                 minera::solve_extended_marking_equation(
                                     trace, net, options)),
                             "application/json");
        return;
      }
      case minera::PetriAnalysisFamily::kWorkflowNet:
        response.set_content(
            minera::petri_analysis_json(minera::check_workflow_net(net)),
            "application/json");
        return;
      case minera::PetriAnalysisFamily::kSoundness:
      case minera::PetriAnalysisFamily::kWoflan: {
        minera::SoundnessOptions options;
        options.variant = params.family == minera::PetriAnalysisFamily::kWoflan
                              ? minera::SoundnessVariant::kWoflan
                              : minera::SoundnessVariant::kSoundness;
        options.initial_marking = params.initial_marking;
        options.final_marking = params.final_marking;
        options.max_states = params.max_states;
        options.invariant_search_limit = params.invariant_search_limit;
        options.diagnostics = params.diagnostics;
        options.return_asap_when_unsound = params.return_asap_when_unsound;
        response.set_content(
            minera::petri_analysis_json(minera::analyze_soundness(net, options)),
            "application/json");
        return;
      }
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_evaluate_emd(const httplib::Request& request,
                         httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  try {
    if (!request.is_multipart_form_data() ||
        !audited_has_file(request, "reference_log")) {
      throw std::invalid_argument("missing form field: reference_log");
    }
    reject_unread_multipart_parts(request, "reference_log");
    const auto parse_boolean = [&](std::string_view name, bool fallback) {
      const auto key = std::string(name);
      if (!audited_has_param(request, key)) return fallback;
      const auto value = audited_param_value(request, key);
      if (value == "true" || value == "1") return true;
      if (value == "false" || value == "0") return false;
      throw std::invalid_argument(key +
                                  " expects true, false, 1, or 0");
    };
    // Select the public default explicitly at the HTTP boundary. The exact
    // native solver remains available through an explicit query selector.
    minera::EmdOptions options;
    options.variant = minera::EmdVariant::PYEMD;
    if (audited_has_param(request, "emd_variant")) {
      const auto value = lower_ascii(audited_param_value(request, "emd_variant"));
      if (value == "exact") {
        options.variant = minera::EmdVariant::EXACT;
      } else if (value == "pyemd") {
        options.variant = minera::EmdVariant::PYEMD;
      } else {
        throw std::invalid_argument(
            "emd_variant expects exact or pyemd");
      }
    }
    options.normalize_masses =
        parse_boolean("normalize_masses", options.normalize_masses);
    options.strict_equal_mass =
        parse_boolean("strict_equal_mass", options.strict_equal_mass);
    options.use_fast_emd =
        parse_boolean("use_fast_emd", options.use_fast_emd);

    const auto& file = request.get_file_value("reference_log");
    std::istringstream input(file.content);
    const auto reference =
        minera::looks_like_xes(file.filename, file.content)
            ? minera::import_xes_dataframe_log(input)
            : minera::import_csv_event_log(input);
    const auto result = minera::evaluate_emd(
        // The reference compares trace-variant probabilities (get_language).
        minera::derive_stochastic_language(require_prepared_log(*session), true),
        minera::derive_stochastic_language(reference, true), options);
    response.set_content(minera::emd_json(result), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// On-demand alignment directly against the latest inductive process tree.
void handle_align_process_tree(const httplib::Request& request,
                               httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  try {
    static const std::set<std::string> allowed = {
        "pt_alignment_variant", "pt_alignment_max_states",
        "pt_alignment_max_time_ms", "pt_alignment_max_total_time_ms",
        "pt_alignment_use_global_cache", "pt_alignment_batch_size",
        "pt_alignment_clear_cache", "pt_alignment_max_trace_length",
        "pt_alignment_max_process_tree_height",
        "pt_alignment_max_trace_time_ms",
        "pt_alignment_max_per_trace_time_ms",
        "pt_alignment_activity_attribute"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown process-tree alignment parameter: " + key);
    }
    const auto key_field = model_key_field(request, *session, "inductive", "pt_alignment_activity_attribute");
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      if (key_field.hides(name)) return std::string{};
      if (request.has_param(key)) return request.get_param_value(key);
      if (request.has_file(key)) return request.get_file_value(key).content;
      return std::string{};
    };
    const auto present = [&](std::string_view name) {
      const auto key = std::string(name);
      return !key_field.hides(name) && (request.has_param(key) || request.has_file(key));
    };
    auto options = minera::parse_process_tree_alignment_params(lookup, present);
    options.cancelled = connection_cancel_hook(request);
    const auto& alignment_log = cached_model_log(*session, "inductive");
    auto result = minera::align_process_tree(alignment_log,
                                             require_process_tree(*session),
                                             options);
    // pm4py's alignments of an XES frame list its cases in case-id order
    // (one entry per trace of the aligned log).
    if (const auto case_order = session_case_order(session->active_source.get(), alignment_log))
      minera::apply_case_order(result.traces, *case_order);
    response.set_content(minera::process_tree_alignment_json(result),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_align_decomposed(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session; { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
  if (!session) { response.status=409; response.set_content(error_json("no mined log; mine a log first"),"application/json"); return; }
  const auto miner = requested_miner(request); const auto it=session->nets.find(miner);
  if (it==session->nets.end()) { response.status=400; response.set_content(error_json("unknown miner: "+miner),"application/json"); return; }
  try {
    static const std::set<std::string> allowed = {
        "miner", "variant", "threshold_border_agreement",
        "max_time_trace", "max_time_total", "max_states",
        "max_total_states", "use_cache", "clear_cache", "log_move_cost",
        "model_move_cost", "tau_move_cost", "tau_model_cost",
        "sync_move_cost", "sync_cost", "activity_log_costs",
        "activity_model_costs", "activity_sync_costs", "initial_marking",
        "final_marking", "activity_attribute"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown decomposed alignment parameter: " + key);
    }
    const auto key_field=model_key_field(request,*session,miner,"activity_attribute"); const auto lookup=[&](std::string_view n){const auto k=std::string(n); if(key_field.hides(n)) return std::string{}; return request.has_param(k)?request.get_param_value(k):std::string{};}; const auto present=[&](std::string_view n){return !key_field.hides(n)&&request.has_param(std::string(n));}; auto o=minera::parse_decomposed_alignment_params(lookup,present); o.cancelled=connection_cancel_hook(request); cached_imported_markings(request, *session, miner, o); std::optional<minera::EventLog> projected_powl_log; const minera::EventLog* alignment_log=&cached_model_log(*session,miner); if(miner=="powl"){if(!present("activity_attribute")) o.activity_attribute=session->powl_activity_key; projected_powl_log=project_powl_activity(require_prepared_log(*session),o.activity_attribute,session->powl_timestamp_key,session->powl_case_id_key); alignment_log=&*projected_powl_log;} const auto r=minera::align_decomposed(*alignment_log,it->second,o); auto body=minera::decomposed_alignment_json(r); reject_nonfinite_alignment_costs(body); response.set_content(std::move(body),"application/json"); }
  catch(const std::exception& e){response.status=400; response.set_content(error_json(e.what()),"application/json");}
}

void handle_align_petri_anti(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session; { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
  if (!session) { response.status=409; response.set_content(error_json("no mined log; mine a log first"),"application/json"); return; }
  const auto miner=requested_miner(request); const auto it=session->nets.find(miner); if(it==session->nets.end()){response.status=400;response.set_content(error_json("unknown miner: "+miner),"application/json");return;}
  try { static const std::set<std::string> allowed = {"miner", "variant", "exponent", "epsilon", "marking_limit", "max_states", "initial_marking", "final_marking", "activity_attribute"}; for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown Petri anti-alignment parameter: " + key); } const auto key_field=model_key_field(request,*session,miner,"activity_attribute"); const auto lookup=[&](std::string_view n){const auto k=std::string(n); if(key_field.hides(n)) return std::string{}; return request.has_param(k)?request.get_param_value(k):std::string{};}; const auto present=[&](std::string_view n){return !key_field.hides(n)&&request.has_param(std::string(n));}; auto o=minera::parse_petri_anti_alignment_params(lookup,present); cached_imported_markings(request, *session, miner, o); std::optional<minera::EventLog> projected_powl_log; const minera::EventLog* alignment_log=&cached_model_log(*session,miner); if(miner=="powl"){if(!present("activity_attribute")) o.activity_attribute=session->powl_activity_key; projected_powl_log=project_powl_activity(require_prepared_log(*session),o.activity_attribute,session->powl_timestamp_key,session->powl_case_id_key); alignment_log=&*projected_powl_log;} const auto r=minera::anti_align_petri(it->second,*alignment_log,o); response.set_content(minera::petri_anti_alignment_json(r),"application/json"); } catch(const std::exception&e){response.status=400;response.set_content(error_json(e.what()),"application/json");}
}

void handle_align_petri_multi(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session; { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
  if (!session) { response.status=409; response.set_content(error_json("no mined log; mine a log first"),"application/json"); return; }
  const auto miner=requested_miner(request); const auto it=session->nets.find(miner); if(it==session->nets.end()){response.status=400;response.set_content(error_json("unknown miner: "+miner),"application/json");return;}
  try { static const std::set<std::string> allowed = {"miner", "variant", "exponent", "marking_limit", "max_states", "initial_marking", "final_marking", "activity_attribute"}; for (const auto& [key, value] : request.params) { (void)value; if (!allowed.contains(key)) throw std::invalid_argument("unknown Petri multi-alignment parameter: " + key); } const auto key_field=model_key_field(request,*session,miner,"activity_attribute"); const auto lookup=[&](std::string_view n){const auto k=std::string(n); if(key_field.hides(n)) return std::string{}; return request.has_param(k)?request.get_param_value(k):std::string{};}; const auto present=[&](std::string_view n){return !key_field.hides(n)&&request.has_param(std::string(n));}; auto o=minera::parse_petri_multi_alignment_params(lookup,present); cached_imported_markings(request, *session, miner, o); std::optional<minera::EventLog> projected_powl_log; const minera::EventLog* alignment_log=&cached_model_log(*session,miner); if(miner=="powl"){if(!present("activity_attribute")) o.activity_attribute=session->powl_activity_key; projected_powl_log=project_powl_activity(require_prepared_log(*session),o.activity_attribute,session->powl_timestamp_key,session->powl_case_id_key); alignment_log=&*projected_powl_log;} const auto r=minera::multi_align_petri(it->second,*alignment_log,o); response.set_content(minera::petri_multi_alignment_json(r),"application/json"); } catch(const std::exception&e){response.status=400;response.set_content(error_json(e.what()),"application/json");}
}

void handle_reduce_process_tree(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session; { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
  if (!session) { response.status=409; response.set_content(error_json("no mined log; mine a log first"),"application/json"); return; }
  try { if(!audited_has_param(request, "trace_index")) throw std::invalid_argument("trace_index: expected a non-negative integer"); const auto text=audited_param_value(request, "trace_index"); std::size_t idx=0; const auto r=std::from_chars(text.data(),text.data()+text.size(),idx); if(r.ec!=std::errc{}||r.ptr!=text.data()+text.size()||idx>=cached_model_log(*session,"inductive").traces.size()) throw std::invalid_argument("trace_index: out of range"); const auto key_field=model_key_field(request,*session,"inductive","activity_key"); const auto lookup=[&](std::string_view n){const auto k=std::string(n);if(key_field.hides(n)) return std::string{};return audited_has_param(request, k)?audited_param_value(request, k):std::string{};}; const auto present=[&](std::string_view n){return !key_field.hides(n)&&audited_has_param(request, std::string(n));}; const auto o=minera::parse_process_tree_reduction_params(lookup,present); const auto keyed=inductive_log_for_key(*session,o.activity_key); const auto& traces=keyed?keyed->traces:cached_model_log(*session,"inductive").traces; if(idx>=traces.size()) throw std::invalid_argument("trace_index: out of range"); const auto reduced=minera::reduce_process_tree(require_process_tree(*session),traces[idx],o); response.set_content(minera::process_tree_reduction_json(reduced,session->graph,idx),"application/json"); } catch(const std::exception&e){response.status=400;response.set_content(error_json(e.what()),"application/json");}
}

void handle_alpha_plus_result(const httplib::Request& request, httplib::Response& response) {
  try {
    static const std::set<std::string> allowed{
        "alpha_activity_attribute", "alpha_remove_unconnected",
        "alpha_max_rows_to_materialize"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key)) throw std::invalid_argument("unknown Alpha+ result parameter: " + key);
    }
    for (const auto& [key, value] : request.files) {
      (void)value;
      if (key != "log" && !allowed.contains(key))
        throw std::invalid_argument("unknown Alpha+ result field: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      if (request.has_param(key)) return request.get_param_value(key);
      if (request.has_file(key)) return request.get_file_value(key).content;
      return std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name)) || request.has_file(std::string(name));
    };
    auto params = minera::parse_mine_params(lookup, present);
    auto options = params.alpha;
    minera::EventLog log;
    if (request.has_file("log") || (!request.is_multipart_form_data() && !request.body.empty())) {
      const auto body = request.has_file("log") ? request.get_file_value("log").content : request.body;
      const auto filename = request.has_file("log") ? request.get_file_value("log").filename : std::string{};
      std::stringstream input(body);
      log = minera::looks_like_xes(filename, body) ? minera::import_xes_dataframe_log(input)
                                                 : minera::import_csv_event_log(input);
    } else {
      std::shared_ptr<const MinedSession> session;
      { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
      if (!session) {
        response.status = 409;
        response.set_content(error_json("no mined log; upload a log or mine one first"), "application/json");
        return;
      }
      overlay_cached_source_selectors(request,*session,params);
      options = params.alpha;
      response.set_content(minera::alpha_plus_result_json(xes_frame_session(*session)
          ? minera::discover_alpha_plus_result_xes_frame(session_selected_view(*session), options)
          : minera::discover_alpha_plus_result(session_selected_view(*session), options)), "application/json");
      return;
    }
    response.set_content(minera::alpha_plus_result_json(
        minera::discover_alpha_plus_result(log, options)), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_align_dfg(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session; { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
  if (!session) { response.status = 409; response.set_content(error_json("no mined log; mine a log first"), "application/json"); return; }
  try {
    static const std::set<std::string> allowed = {
        "dfg_variant", "variant", "dfg_max_states", "dfg_max_time_ms",
        "max_visited_states", "max_time_ms", "dfg_activity_attribute",
        "dfg_timestamp_attribute", "dfg_sync_cost", "dfg_sync_costs",
        "dfg_model_move_cost", "dfg_model_move_costs", "dfg_model_cost",
        "dfg_log_move_cost", "dfg_log_move_costs", "dfg_log_cost",
        "dfg_internal_log_move_cost", "dfg_internal_log_move_costs",
        "dfg_internal_cost", "sync_cost", "sync_costs", "model_move_cost",
        "model_costs", "log_move_cost", "log_costs", "internal_log_move_cost",
        "internal_costs", "projection"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown DFG alignment parameter: " + key);
    }
    const auto lookup = [&](std::string_view n) { const auto key=std::string(n); if (request.has_param(key)) return request.get_param_value(key); if (request.has_file(key)) return request.get_file_value(key).content; return std::string{}; };
    const auto present = [&](std::string_view n) { const auto key=std::string(n); return request.has_param(key) || request.has_file(key); };
    auto options = minera::parse_dfg_alignment_params(lookup, present);
    options.cancelled = connection_cancel_hook(request);
    const auto projection = present("projection") ? lookup("projection") : std::string("none");
    if (projection != "none" && projection != "log" && projection != "metrics") throw std::invalid_argument("projection expects none, log, or metrics");
    minera::DfgStatisticalOptions dopt; dopt.window = 1; dopt.activity_attribute = options.activity_attribute; dopt.timestamp_attribute = options.timestamp_attribute; const auto dfg = minera::discover_frequency_dfg(require_prepared_log(*session), dopt);
    std::map<std::string,std::uint64_t> starts, ends; for (const auto& t:require_prepared_log(*session).traces) if(!t.events.empty()){ const auto* first = minera::dfg_event_field_value(t.events.front(), options.activity_attribute); const auto* last = minera::dfg_event_field_value(t.events.back(), options.activity_attribute); if (!first || !last) throw std::invalid_argument("DFG alignment: event is missing activity attribute '" + options.activity_attribute + "'"); ++starts[*first];++ends[*last]; }
    auto result = minera::align_log_on_dfg(require_prepared_log(*session), dfg, starts, ends, options);
    // pm4py's DFG alignment of an XES frame (algo.conformance.alignments.dfg
    // apply on the read_xes frame) lists its cases in case-id order. The
    // projections read the result by trace position, so they come first.
    const auto case_order = session_case_order(session->active_source.get(), require_prepared_log(*session));
    const auto listed = [&]() -> const minera::DfgAlignmentLogResult& {
      if (case_order) minera::apply_case_order(result.alignments, *case_order);
      return result;
    };
    if (projection == "log") { const auto projected = minera::project_log_on_dfg(require_prepared_log(*session), dfg, starts, ends, result, options); response.set_content(minera::dfg_alignment_json(listed(), nullptr, &projected), "application/json"); }
    else if (projection == "metrics") { const auto metrics = minera::project_alignments_on_dfg(require_prepared_log(*session), dfg, starts, ends, result, options); response.set_content(minera::dfg_alignment_json(listed(), &metrics), "application/json"); }
    else response.set_content(minera::dfg_alignment_json(listed()), "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

void handle_align_edit_distance(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session; { std::lock_guard<std::mutex> lock(g_session_mutex); session = g_session; }
  if (!session) { response.status = 409; response.set_content(error_json("no mined log; mine a log first"), "application/json"); return; }
  try {
    static const std::set<std::string> allowed = {
        "edit_variant", "variant", "anti", "perform_anti_alignment",
        "deviation_cost", "edit_deviation_cost", "edit_activity_attribute",
        "edit_timestamp_attribute", "projection"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown edit-distance parameter: " + key);
    }
    if (!request.is_multipart_form_data() || !request.has_file("reference_log")) throw std::invalid_argument("missing form field: reference_log");
    const auto& file = request.get_file_value("reference_log");
    std::stringstream input(file.content);
    const auto reference = minera::looks_like_xes(file.filename, file.content) ? minera::import_xes_dataframe_log(input) : minera::import_csv_event_log(input);
    const auto lookup = [&](std::string_view n) { const auto key=std::string(n); if (request.has_param(key)) return request.get_param_value(key); if (request.has_file(key)) return request.get_file_value(key).content; return std::string{}; };
    const auto present = [&](std::string_view n) { const auto key=std::string(n); return request.has_param(key) || request.has_file(key); };
    auto options = minera::parse_edit_distance_params(lookup, present);
    options.cancelled = connection_cancel_hook(request);
    if (cached_source_uses_bound_defaults(*session)) {
      const auto& selectors = session->active_source->selectors();
      if (!present("edit_activity_attribute")) options.activity_attribute = selectors.activity_key;
      if (!present("edit_timestamp_attribute")) options.timestamp_attribute = selectors.timestamp_key;
      options.case_id_attribute = selectors.case_id_key;
    }
    const auto projection = present("projection") ? lookup("projection") : std::string("none");
    if (projection != "none" && projection != "log") throw std::invalid_argument("projection expects none or log");
    const auto result =
        minera::align_typed_edit_distance(session_selected_view(*session), minera::EventDataView(reference), options);
    if (projection == "log") { const auto projected = [&]() {
      minera::LogConversionOptions conversion; conversion.case_id_key = options.case_id_attribute;
      const auto projection_source = minera::event_data_to_event_log(session_selected_view(*session), conversion);
      return minera::project_log_on_typed_alignments(projection_source,result,options);
    }(); response.set_content(minera::typed_edit_distance_json(result, options.perform_anti_alignment, &projected), "application/json"); }
    else response.set_content(minera::typed_edit_distance_json(result, options.perform_anti_alignment), "application/json");
  } catch (const std::exception& error) { response.status = 400; response.set_content(error_json(error.what()), "application/json"); }
}

minera::DecisionMiningOptions decision_mining_options(
    const httplib::Request& request, bool allow_table_lookback = false,
    bool allow_workspace = false, const ModelKeyField* key_field = nullptr) {
  static const std::set<std::string> allowed = {
      "miner", "decision_max_depth", "decision_min_split",
      "decision_min_leaf", "decision_max_categories",
      "decision_max_thresholds", "decision_min_gain",
      "decision_include_trace_attributes", "decision_attributes",
      "decision_activity_attribute",
      "process_tree_variant"};
  for (const auto& [key, value] : request.params) {
    (void)value;
    if (!allowed.contains(key) &&
        !(allow_table_lookback && key == "decision_lookback") &&
        !(allow_workspace && (key == "source_id" || key == "include_workspace" ||
                              key == "include_decision_diagnostics")))
      throw std::invalid_argument("unknown decision parameter: " + key);
  }
  minera::DecisionMiningOptions options;
  options.max_depth = ocel_query_size(request, "decision_max_depth",
                                      options.max_depth);
  if (options.max_depth > 64)
    throw std::invalid_argument("decision_max_depth must be at most 64");
  options.min_split = ocel_query_size(request, "decision_min_split",
                                       options.min_split);
  options.min_leaf = ocel_query_size(request, "decision_min_leaf",
                                      options.min_leaf);
  options.max_categories = ocel_query_size(
      request, "decision_max_categories", options.max_categories);
  options.max_thresholds = ocel_query_size(
      request, "decision_max_thresholds", options.max_thresholds);
  options.min_gain = ocel_query_number(request, "decision_min_gain",
                                       options.min_gain);
  options.include_trace_attributes = ocel_query_bool(
      request, "decision_include_trace_attributes",
      options.include_trace_attributes);
  if (request.has_param("decision_attributes"))
    options.attributes = ocel_query_list(request, "decision_attributes");
  if (request.has_param("decision_activity_attribute") &&
      !(key_field && key_field->hides("decision_activity_attribute"))) {
    options.activity_attribute =
        trim_text(request.get_param_value("decision_activity_attribute"));
    if (options.activity_attribute.empty())
      throw std::invalid_argument(
          "decision_activity_attribute: expected a non-empty name");
  }
  return options;
}

std::size_t decision_table_lookback(const httplib::Request& request) {
  const auto lookback = ocel_query_size(request, "decision_lookback", 1);
  if (lookback == 0 || lookback > minera::kMaxDecisionLookback)
    throw std::invalid_argument(
        "decision_lookback must be an integer from 1 through 64");
  return lookback;
}

// On-demand decision mining of one model from the most recent mine: which
// attribute values steer a case down which branch of the net. Expects a
// `miner` query parameter like /api/align.
void handle_decide(const httplib::Request& request,
                   httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;  // nothing mined yet this run
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  const std::string miner = request.get_param_value("miner");
  try {
    std::optional<minera::PetriNet> converted;
    const auto& selected = select_cached_or_process_tree_net(
        request, *session, miner, converted);
    const auto key_field = model_key_field(request, *session, miner, "decision_activity_attribute");
    auto options = decision_mining_options(request, false, false, &key_field);
    const bool use_default_powl_decision_selector =
        miner == "powl" && !supplies_model_field(request, key_field, "decision_activity_attribute");
    if (use_default_powl_decision_selector)
      options.activity_attribute = session->powl_activity_key;
    std::optional<minera::EventLog> projected_powl_log;
    const minera::EventLog* decision_log =
        &cached_model_log(*session, miner);
    if (miner == "powl") {
      projected_powl_log = project_powl_activity(
          require_prepared_log(*session), options.activity_attribute,
          session->powl_timestamp_key, session->powl_case_id_key);
      decision_log = &*projected_powl_log;
    }
    auto decisions = minera::mine_decisions(*decision_log, selected, options);
    decisions.miner = miner;
    response.set_content(minera::decisions_json(decisions),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Exports one model from the most recent mine as standard PNML. Expects a
// `miner` query parameter ("inductive" | "alpha" | "heuristic" | "powl").
void handle_pnml(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;  // nothing mined yet this run
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  const std::string miner = requested_miner(request);
  try {
    std::optional<minera::PetriNet> converted;
    const auto& selected = select_cached_or_process_tree_net(
        request, *session, miner, converted);
    // The standard inductive net exports the reference node names.
    const bool standard_tree_net =
        miner == "inductive" && session->tree_ready &&
        (!audited_has_param(request, "process_tree_variant") ||
         minera::parse_process_tree_petri_net_variant(
             audited_param_value(request, "process_tree_variant")) ==
             minera::ProcessTreePetriNetVariant::kStandard);
    response.set_content(
        miner == "imported" && session->imported_document
            ? minera::to_pnml(*session->imported_document)
        : standard_tree_net
            ? minera::to_pnml(minera::process_tree_pnml_document(session->tree),
                              miner + " net")
            : minera::to_pnml(selected, miner + " net"),
        "application/xml");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Returns the selected process-tree conversion as structured JSON. Omitting
// the selector preserves the standard construction.
void handle_process_tree_petri(const httplib::Request& request,
                               httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "variant" && key != "process_tree_variant")
        throw std::invalid_argument(
            "unknown process-tree conversion parameter: " + key);
    }
    if (request.has_param("variant") &&
        request.has_param("process_tree_variant")) {
      throw std::invalid_argument(
          "variant and process_tree_variant cannot both be supplied");
    }
    const std::string value = request.has_param("process_tree_variant")
                                  ? request.get_param_value("process_tree_variant")
                                  : request.has_param("variant")
                                        ? request.get_param_value("variant")
                                        : std::string{};
    const auto variant =
        minera::parse_process_tree_petri_net_variant(value);
    const auto net = minera::to_petri_net(require_process_tree(*session), variant);
    response.set_content(
        minera::serialize_process_tree_petri_net_json(net, variant),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Exports one model from the most recent mine as BPMN 2.0. The `miner` query
// parameter picks it (default "inductive"). The inductive model converts from
// its block-structured process tree, which maps cleanly onto BPMN; any other
// model ("alpha" | "heuristic" | "powl" | "imported") converts from its workflow net
// by the net's token semantics.
// Exports a process tree as PTML. The default is the inductive tree; a
// selected workflow net is reduced strictly when it is block structured.
void handle_ptml(const httplib::Request& request,
                 httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;  // nothing mined yet this run
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  const auto miner = audited_has_param(request, "miner")
                         ? audited_param_value(request, "miner")
                         : std::string("inductive");
  try {
    if (miner == "inductive") {
      response.set_content(minera::to_ptml(require_process_tree(*session), session->dataset),
                           "application/xml");
      return;
    }
    const auto it = session->nets.find(miner);
    if (it == session->nets.end()) {
      response.status = 400;
      response.set_content(error_json("unknown miner: " + miner),
                           "application/json");
      return;
    }
    // POWL converts from the model itself, as pm4py's
    // convert_to_process_tree(powl); the other miners reduce their nets.
    response.set_content(
        minera::to_ptml(miner == "powl" && session->powl
                            ? minera::to_process_tree(*session->powl)
                            : minera::to_process_tree(it->second),
                        session->dataset + " " + miner),
        "application/xml");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_bpmn(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;  // nothing mined yet this run
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  const std::string miner = audited_has_param(request, "miner")
                                ? audited_param_value(request, "miner")
                                : std::string("inductive");
  try {
    if (miner == "inductive" &&
        !audited_has_param(request, "process_tree_variant")) {
      response.set_content(minera::to_bpmn(require_process_tree(*session), "process"),
                           "application/xml");
      return;
    }
    std::optional<minera::PetriNet> converted;
    const auto& selected = select_cached_or_process_tree_net(
        request, *session, miner, converted);
    response.set_content(minera::to_bpmn(selected, "process"),
                         "application/xml");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

std::string simulation_workspace_json(const minera::MonteCarloResult& result,
    const minera::PetriNet& net, const minera::MonteCarloOptions& options,
    const MinedSession& session, const std::string& miner) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  minera::LogConversionResult simulated;
  simulated.log = result.log;
  minera::PnmlDocument document;
  if (miner == "imported" && session.imported_document)
    document = *session.imported_document;
  document.net = net;
  if (options.initial_marking.empty() && options.final_marking.empty() &&
      miner != "imported") {
    const auto markings = minera::default_workflow_markings(net);
    document.initial_marking = markings.initial;
    document.final_marking = markings.final;
  } else {
    document.initial_marking.clear();
    document.final_marking.clear();
    for (const auto value : options.initial_marking)
      document.initial_marking.push_back(value);
    for (const auto value : options.final_marking)
      document.final_marking.push_back(value);
    if (options.initial_marking.empty()) {
      document.initial_marking.assign(net.place_count(), 0);
      document.initial_marking.at(net.source()) = 1;
    }
    if (options.final_marking.empty()) {
      document.final_marking.assign(net.place_count(), 0);
      document.final_marking.at(net.sink()) = 1;
    }
  }
  document.initial_marking_keys = options.initial_marking_keys;
  document.final_marking_keys = options.final_marking_keys;
  std::string model = "{\"place_count\":" + std::to_string(net.place_count()) +
      ",\"source\":" + std::to_string(net.source()) +
      ",\"sink\":" + std::to_string(net.sink()) + ",\"activities\":[";
  for (std::size_t i = 0; i < net.activities().size(); ++i) {
    if (i) model += ',';
    model += quote(net.activities()[i]);
  }
  model += "],\"transitions\":[";
  const auto indices = [](const std::vector<std::size_t>& values) {
    std::string json = "[";
    for (std::size_t i = 0; i < values.size(); ++i) {
      if (i) json += ',';
      json += std::to_string(values[i]);
    }
    return json + ']';
  };
  for (std::size_t i = 0; i < net.transitions().size(); ++i) {
    if (i) model += ',';
    const auto& t = net.transitions()[i];
    model += "{\"index\":" + std::to_string(i) + ",\"activity\":" +
        (t.activity ? std::to_string(*t.activity) : "null") +
        ",\"inputs\":" + indices(t.inputs) + ",\"outputs\":" + indices(t.outputs) +
        ",\"reset_inputs\":" + indices(t.reset_inputs) +
        ",\"inhibitor_inputs\":" + indices(t.inhibitor_inputs) + '}';
  }
  model += "]}";
  return "{\"family\":\"SIMULATION_WORKSPACE\",\"source_id\":" +
      quote(std::to_string(session.query_source_id)) + ",\"dataset\":" +
      quote(session.dataset) + ",\"miner\":" + quote(miner) +
      ",\"source\":{\"case_count\":" + (session.log_ready ? std::to_string(require_prepared_log(session).trace_count()) : std::string("null")) +
      ",\"event_count\":" + (session.active_source && session.active_source->checked_table_if_available() ? std::to_string(session.active_source->checked_table().rows.size()) : session.log_ready ? std::to_string(require_prepared_log(session).event_count()) : std::string("null")) +
      "},\"result\":" + minera::monte_carlo_json(result) +
      ",\"simulated_log\":" + minera::log_conversion_json(simulated) +
      ',' + embedded_xes_fields("xes", [&] { return minera::to_xes(result.log, miner + " Monte Carlo playout"); }) +
      ",\"model\":" + model + ",\"underlying_pnml\":" +
      quote(minera::to_pnml(document, "simulation underlying model")) + '}';
}

void handle_monte_carlo_json(const httplib::Request& request,
                             httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  const std::string miner = request.has_param("miner")
                                ? request.get_param_value("miner")
                                : std::string("inductive");
  const std::string selected_miner =
      miner == "monte_carlo" ? "inductive" : miner;
  std::optional<minera::PetriNet> converted;
  const auto reject = [&](std::string message) {
    response.status = 400;
    response.set_content(error_json(message), "application/json");
  };
  try {
    reject_unknown_monte_carlo_params(request, true);
    if (request.has_param("source_id") && request.get_param_value("source_id") !=
        std::to_string(session->query_source_id))
      throw std::invalid_argument("the source log changed; refresh the simulation source");
    const bool workspace = ocel_query_bool(request, "include_workspace", false);
    if (workspace && !request.has_param("source_id"))
      throw std::invalid_argument("source_id is required for a simulation workspace");
    const auto key_field = model_key_field(request, *session, selected_miner, "monte_carlo_activity_key");
    const auto lookup = [&](std::string_view name) {
      const std::string key(name);
      if (key_field.hides(name)) return std::string{};
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return !key_field.hides(name) && request.has_param(std::string(name));
    };
    const auto& selected = select_cached_or_process_tree_net(
        request, *session, selected_miner, converted);
    const auto map_record_limit = std::min(
        selected.transitions().size(),
        minera::kMonteCarloRequestMapMaxRecords);
    auto options = minera::parse_monte_carlo_params(
        lookup, present, map_record_limit);
    cached_imported_monte_carlo_context(request, *session, selected_miner, options);
    validate_monte_carlo_server_limits(options, selected);
    options.cancelled = connection_cancel_hook(request);
    std::optional<minera::EventLog> projected_powl_log;
    const minera::EventLog* simulation_log = frame_session_model_log(*session, selected_miner);
    if (selected_miner == "powl") {
      if (!present("monte_carlo_activity_key"))
        options.activity_key = session->powl_activity_key;
      options.falsy_labels = session->powl_falsy_labels;  // round HM
      if (!request.has_param("monte_carlo_timestamp_key"))
        options.timestamp_key = session->powl_timestamp_key;
      projected_powl_log = project_powl_activity(
          require_prepared_log(*session), options.activity_key, options.timestamp_key,
          session->powl_case_id_key);
      simulation_log = &*projected_powl_log;
    }
    default_monte_carlo_activity_key(present("monte_carlo_activity_key"), *simulation_log, options);
    const auto result =
        session_monte_carlo(*session, selected_miner, *simulation_log, selected, options);
    response.set_content(workspace ? simulation_workspace_json(
        result, selected, options, *session, selected_miner) :
        minera::monte_carlo_json(result), "application/json");
  } catch (const std::exception& error) {
    reject(error.what());
  }
}

// Returns the deterministic encoded decision tables for one cached model.
bool decision_workspace_requested(const httplib::Request& request,
                                  const MinedSession& session) {
  if(request.has_param("source_id")&&request.get_param_value("source_id")!=std::to_string(session.query_source_id))
    throw std::invalid_argument("the source log changed; refresh the decision source");
  const bool included=ocel_query_bool(request,"include_workspace",false);
  if(included&&!request.has_param("source_id"))throw std::invalid_argument("source_id is required for a decision workspace");
  return included;
}
std::string decision_workspace_json(const std::string& result,const minera::PetriNet& net,
                                    const MinedSession& session,const std::string& miner,
                                    const std::string& mode) {
  const auto quote=minera::embedding_runtime::detail::escape_json;
  std::string pnml;
  if(miner=="imported"&&session.imported_document){auto document=*session.imported_document;document.net=net;pnml=minera::to_pnml(document,"decision underlying model");}
  else {const auto markings=minera::default_workflow_markings(net);pnml=minera::to_pnml(net,markings.initial,markings.final,"decision underlying model");}
  return "{\"family\":\"DECISION_WORKSPACE\",\"source_id\":"+quote(std::to_string(session.query_source_id))+",\"dataset\":"+quote(session.dataset)+",\"miner\":"+quote(miner)+",\"mode\":"+quote(mode)+",\"source\":{\"case_count\":"+(session.log_ready ? std::to_string(require_prepared_log(session).trace_count()) : std::string("null"))+",\"event_count\":"+(session.active_source && session.active_source->checked_table_if_available() ? std::to_string(session.active_source->checked_table().rows.size()) : session.log_ready ? std::to_string(require_prepared_log(session).event_count()) : std::string("null"))+"},\"result\":"+result+",\"underlying_pnml\":"+quote(pnml)+"}";
}
void handle_decision_tables(const httplib::Request& request,
                            httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  const std::string miner = request.has_param("miner")
                                ? request.get_param_value("miner")
                                : std::string("inductive");
  try {
    std::optional<minera::PetriNet> converted;
    const auto& selected = select_cached_or_process_tree_net(
        request, *session, miner, converted);
    const bool workspace=decision_workspace_requested(request,*session);
    if(request.has_param("include_decision_diagnostics"))throw std::invalid_argument("include_decision_diagnostics requires a guarded model");
    const auto key_field = model_key_field(request, *session, miner, "decision_activity_attribute");
    auto mining = decision_mining_options(request, true, true, &key_field);
    const bool use_default_powl_decision_selector =
        miner == "powl" && !supplies_model_field(request, key_field, "decision_activity_attribute");
    if (use_default_powl_decision_selector)
      mining.activity_attribute = session->powl_activity_key;
    minera::DecisionTableOptions options;
    options.mining = mining;
    options.include_trace_attributes = mining.include_trace_attributes;
    options.attributes = mining.attributes;
    options.lookback = decision_table_lookback(request);
    std::optional<minera::EventLog> projected_powl_log;
    const minera::EventLog* decision_log =
        &cached_model_log(*session, miner);
    if (miner == "powl") {
      projected_powl_log = project_powl_activity(
          require_prepared_log(*session), mining.activity_attribute,
          session->powl_timestamp_key, session->powl_case_id_key);
      decision_log = &*projected_powl_log;
    }
    const auto result =
        minera::mine_decision_tables(*decision_log, selected, options);
    const auto json=minera::serialize_decision_tables_json(result);
    response.set_content(workspace?decision_workspace_json(json,selected,*session,miner,"tables"):json,
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Materializes the learned decision rules as guards on a workflow net from
// the most recent mine. The response keeps the decision-tree diagnostics and
// emits a deterministic data-Petri-net model envelope.
void handle_data_petri_net(const httplib::Request& request,
                           httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  const std::string miner = request.has_param("miner")
                                ? request.get_param_value("miner")
                                : std::string("inductive");
  try {
    std::optional<minera::PetriNet> converted;
    const auto& selected = select_cached_or_process_tree_net(
        request, *session, miner, converted);
    minera::DataPetriNetOptions options;
    const bool workspace=decision_workspace_requested(request,*session);
    const auto key_field = model_key_field(request, *session, miner, "decision_activity_attribute");
    options.decision_options = decision_mining_options(request, true, true, &key_field);
    if(request.has_param("include_decision_diagnostics"))options.include_decision_diagnostics=ocel_query_bool(request,"include_decision_diagnostics",true);
    const bool use_default_powl_decision_selector =
        miner == "powl" && !supplies_model_field(request, key_field, "decision_activity_attribute");
    if (use_default_powl_decision_selector)
      options.decision_options.activity_attribute = session->powl_activity_key;
    options.decision_table_lookback = decision_table_lookback(request);
    std::optional<minera::EventLog> projected_powl_log;
    const minera::EventLog* decision_log =
        &cached_model_log(*session, miner);
    if (miner == "powl") {
      projected_powl_log = project_powl_activity(
          require_prepared_log(*session), options.decision_options.activity_attribute,
          session->powl_timestamp_key, session->powl_case_id_key);
      decision_log = &*projected_powl_log;
    }
    const auto result =
        minera::mine_data_petri_net(*decision_log, selected, options);
    const auto json=minera::serialize_data_petri_net_json(result,miner);
    response.set_content(workspace?decision_workspace_json(json,result.net,*session,miner,"guarded"):json,
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Simulates one model from the most recent mine into a synthetic event log,
// served as XES. The `miner` query parameter picks a Petri model
// ("inductive" | "alpha" | "heuristic" | "powl" | "imported", default
// inductive) or the classic Declare model ("declare"). `traces` defaults to
// 100 for Petri models and 1000 for Declare, capped at 10000. Declare also
// accepts min_length, max_length, and seed; process_tree accepts variant,
// traces, max_steps, seed, min_length, max_length, max_loop_occurrences and
// max_trace_cap; mode=stochastic selects weighted Petri playout and accepts
// stochastic_traces, stochastic_max_steps, stochastic_seed,
// stochastic_transition_weights, stochastic_fit_from_log, and timing controls;
// mode=monte_carlo selects
// the bounded virtual-time simulator and accepts monte_carlo_* controls.
void handle_stochastic_petri(const httplib::Request& request,
                             httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  const std::string miner = request.has_param("miner")
                                ? request.get_param_value("miner")
                                : std::string("inductive");
  const auto it = session->nets.find(miner);
  if (it == session->nets.end()) {
    response.status = 400;
    response.set_content(error_json("unknown miner: " + miner),
                         "application/json");
    return;
  }
  try {
    reject_unknown_stochastic_petri_params(request);
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto options = minera::parse_stochastic_petri_params(lookup, present);
    if (miner == "imported" && session->imported_document &&
        !present("stochastic_petri_initial_marking"))
      options.initial_marking = minera::tools::pnml_marking<std::uint32_t>(
          session->imported_document->initial_marking);
    if (options.max_states > minera::kStochasticPetriMaxGeneratorStates)
      throw std::invalid_argument(
          "stochastic Petri max_states exceeds the dense generator safety limit");
    const auto reachability =
        minera::stochastic_petri_reachability(it->second, options);
    if (options.analysis == minera::StochasticPetriAnalysisVariant::kReachability) {
      response.set_content(minera::serialize_stochastic_petri_json(reachability),
                           "application/json");
    } else if (options.analysis ==
               minera::StochasticPetriAnalysisVariant::kTransient) {
      const auto initial_state =
          options.analysis_initial_state.has_value()
              ? options.analysis_initial_state
              : reachability.initial_state;
      const auto& derived_probabilities = reachability.initial_probabilities;
      const bool has_derived_probabilities =
          !derived_probabilities.empty() &&
          derived_probabilities.size() == reachability.states.size();
      if (options.analysis_initial_probabilities.empty() &&
          !initial_state.has_value() && !has_derived_probabilities)
        throw std::invalid_argument(
            "stochastic Petri transient analysis could not retain the initial state; provide an initial probability vector");
      const auto distribution =
          !options.analysis_initial_probabilities.empty()
              ? minera::stochastic_petri_transient(
                    reachability, options.analysis_time_seconds,
                    options.analysis_initial_probabilities)
              : initial_state.has_value()
                    ? minera::stochastic_petri_transient(
                          reachability, options.analysis_time_seconds,
                          *initial_state)
                    : minera::stochastic_petri_transient(
                          reachability, options.analysis_time_seconds,
                          derived_probabilities);
      response.set_content(
          minera::serialize_stochastic_petri_distribution_json(distribution),
          "application/json");
    } else {
      response.set_content(minera::serialize_stochastic_petri_distribution_json(
                               minera::stochastic_petri_steady_state(reachability)),
                           "application/json");
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_stochastic_map(const httplib::Request& request,
                           httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  try {
    reject_unknown_stochastic_map_params(request);
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto params = minera::parse_stochastic_map_params(lookup, present);
    const auto miner = request.has_param("miner")
                           ? request.get_param_value("miner")
                           : std::string("inductive");
    std::optional<minera::PetriNet> owned_net;
    minera::StochasticMap map;
    std::size_t replayed = 0;
    std::size_t skipped = 0;
    std::string net_json;
    if (params.source == minera::StochasticMapSource::kLog) {
      const auto it = session->nets.find(miner);
      if (it == session->nets.end())
        throw std::invalid_argument("unknown miner: " + miner);
      std::optional<minera::EventLog> projected_powl_log;
      // An XES frame session fits from the frame (round IC, below), which
      // needs no prepared log of the miner's own.
      const minera::EventLog* fit_log = frame_session_model_log(*session, miner);
      if (miner == "powl") {
        projected_powl_log = project_powl_activity(
            require_prepared_log(*session), session->powl_activity_key,
            session->powl_timestamp_key, session->powl_case_id_key);
        fit_log = &*projected_powl_log;
        // pm4py fits the POWL net's map replaying the key it was mined by
        // (round HL, observed black-box: get_map_from_log_and_net under
        // another key fits no transition); the projected log holds the
        // net's names under that key, its concept:name the upload's.
        params.fit.replay.activity_attribute = session->powl_activity_key;
        // Its labels of falsy objects are timed as hidden (round HM).
        params.fit.falsy_labels = session->powl_falsy_labels;
      }
      params.fit.replay = minera::tools::stochastic_map_replay_options(
          params.fit.replay, params.initial_marking,
          miner == "imported" && session->imported_document
              ? &*session->imported_document : nullptr);
      // The session's POWL and heuristics nets replay under pm4py's names
      // (round GF); the map's transitions keep the cached net's indices.
      const auto& replayed_net = session_replay_net(*session, miner, it->second, params.fit.replay);
      // An XES frame session fits as pm4py does on the frame (round IC).
      // (Its events are the session log's, each at its frame row; the
      // miner's own prepared logs number their events otherwise.)
      const auto frame_fit = frame_stochastic_fit(*session, miner, miner == "powl" ? *fit_log : require_prepared_log(*session),
                                                  replayed_net, params.fit.replay);
      if (frame_fit) {
        fit_log = frame_fit->log.get();
        params.fit.activation_sequences = frame_fit->sequences;
      }
      const auto report = minera::fit_stochastic_map_with_report(
          *fit_log, replayed_net, params.fit);
      map = report.map;
      replayed = report.replayed_traces;
      skipped = report.skipped_traces;
      owned_net = it->second;
    } else {
      check_xes_frame_dfg(*session);  // round IE
      // pm4py's frame DFG and performance DFG read an upload's
      // start_timestamp column (rounds GU, GV).
      const auto& log = require_prepared_log(*session);
      const auto frame_dfg_order = session_frame_dfg_order(session->active_source.get(), log);
      auto statistics = dfg_statistics_for_source({}, session->active_source.get());
      statistics.variant = minera::DfgStatisticalVariant::kPerformance;
      const auto performance = minera::discover_dfg_statistics(log, statistics).performance_dfg;
      const auto model = minera::stochastic_map_from_performance_dfg(
          frame_dfg_order ? minera::frame_dfg_graph(require_graph(*session), log, *frame_dfg_order)
                          : require_graph(*session),
          performance, params.performance);
      map = model.map;
      owned_net = model.net;
      net_json = minera::serialize_dfg_petri_net_json(
          model.net, params.performance.conversion.variant);
    }
    if (params.source == minera::StochasticMapSource::kLog &&
        miner == "imported" && session->imported_document &&
        !present("stochastic_map_initial_marking"))
      params.initial_marking = minera::tools::pnml_marking<std::uint32_t>(
          session->imported_document->initial_marking);
    const auto reachability = minera::tools::stochastic_map_reachability(
        *owned_net, map, params.fit, params.initial_marking, params.max_states);
    std::ostringstream out;
    out << "{\"family\":\"STOCHASTIC_MAP\",\"source\":\""
        << (params.source == minera::StochasticMapSource::kLog ? "log"
                                                               : "performance_dfg")
        << "\",\"map\":"
        << minera::serialize_stochastic_map_json(map);
    if (!net_json.empty()) out << ",\"net\":" << net_json;
    if (params.source == minera::StochasticMapSource::kLog)
      out << ",\"diagnostics\":{\"replayed_traces\":"
          << replayed << ",\"skipped_traces\":" << skipped << '}';
    out << ",\"reachability\":"
        << minera::serialize_stochastic_petri_json(reachability) << '}';
    response.set_content(out.str(), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// pm4py plays out 1000 traces whatever the per-trace length cap. The server
// keeps the worst case (traces x per-trace cap) under its 1,000,000-event
// safety budget, so when the caller omits the trace count it shrinks to
// min(default, budget / cap) instead of failing (declared in
// docs/reference-2.7.22-parity.md). An explicit count is checked as given.
constexpr std::size_t kPlayoutEventBudget = 1'000'000;
std::size_t default_playout_traces(std::size_t per_trace_cap,
                                   std::size_t reference_default) {
  if (per_trace_cap == 0) return reference_default;
  return std::max<std::size_t>(
      1, std::min(reference_default, kPlayoutEventBudget / per_trace_cap));
}

void handle_playout(const httplib::Request& request,
                    httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;  // nothing mined yet this run
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  // The page names the mined source it shows; refuse to play out a session
  // that has since been replaced (another tab re-mined a different log).
  if (audited_has_param(request, "source_id") &&
      audited_param_value(request, "source_id") != std::to_string(session->query_source_id)) {
    response.status = 409;
    response.set_content(
        error_json("the mined log changed since this analysis was shown; "
                   "re-open its event log to play out its models"),
        "application/json");
    return;
  }

  const std::string miner = audited_has_param(request, "miner")
                                ? audited_param_value(request, "miner")
                                : std::string("inductive");
  if (audited_has_param(request, "process_tree_variant") &&
      miner != "inductive" && miner != "stochastic" &&
      miner != "monte_carlo") {
    response.status = 400;
    response.set_content(
        error_json("process_tree_variant requires an inductive Petri miner"),
        "application/json");
    return;
  }
  const bool is_declare = miner == "declare";
  const std::string mode = audited_has_param(request, "mode")
                               ? audited_param_value(request, "mode")
                               : std::string{};
  const bool is_stochastic = mode == "stochastic" || miner == "stochastic";
  const bool is_monte_carlo =
      mode == "monte_carlo" || miner == "monte_carlo";
  const bool is_extensive = mode == "extensive";
  if ((audited_has_param(request, "return_elements") ||
       audited_has_param(request, "max_marking_occ")) && !is_extensive) {
    response.status = 400;
    response.set_content(
        error_json("return_elements and max_marking_occ require extensive Petri playout"),
        "application/json");
    return;
  }
  if (audited_has_param(request, "return_visited_elements") &&
      (is_declare || is_stochastic || is_monte_carlo ||
       miner == "process_tree" || miner == "dfg")) {
    response.status = 400;
    response.set_content(
        error_json("return_visited_elements requires basic Petri playout"),
        "application/json");
    return;
  }
  if (audited_has_param(request, "return_set_strings") && miner != "process_tree") {
    response.status = 400;
    response.set_content(
        error_json("return_set_strings requires process-tree extensive playout"),
        "application/json");
    return;
  }
  if (is_monte_carlo) {
    const std::string selected_miner =
        miner == "monte_carlo" ? "inductive" : miner;
    std::optional<minera::PetriNet> converted;
    const auto reject = [&](std::string message) {
      response.status = 400;
      response.set_content(error_json(message), "application/json");
    };
    try {
      reject_unknown_monte_carlo_params(request);
      const auto key_field = model_key_field(request, *session, selected_miner, "monte_carlo_activity_key");
      const auto lookup = [&](std::string_view name) {
        const std::string key(name);
        if (key_field.hides(name)) return std::string{};
        return audited_has_param(request, key) ? audited_param_value(request, key)
                                      : std::string{};
      };
      const auto present = [&](std::string_view name) {
        return !key_field.hides(name) && audited_has_param(request, std::string(name));
      };
      const auto& selected = select_cached_or_process_tree_net(
          request, *session, selected_miner, converted);
      const auto map_record_limit = std::min(
          selected.transitions().size(),
          minera::kMonteCarloRequestMapMaxRecords);
      auto options = minera::parse_monte_carlo_params(
          lookup, present, map_record_limit);
      cached_imported_monte_carlo_context(request, *session, selected_miner, options);
      validate_monte_carlo_server_limits(options, selected);
      std::optional<minera::EventLog> projected_powl_log;
      // As /api/monte-carlo (round ID): an XES frame session's Alpha fits
      // from the session log.
      const minera::EventLog* simulation_log = frame_session_model_log(*session, selected_miner);
      if (selected_miner == "powl") {
        if (!present("monte_carlo_activity_key"))
          options.activity_key = session->powl_activity_key;
        options.falsy_labels = session->powl_falsy_labels;  // round HM
        if (!audited_has_param(request, "monte_carlo_timestamp_key"))
          options.timestamp_key = session->powl_timestamp_key;
        projected_powl_log = project_powl_activity(
            require_prepared_log(*session), options.activity_key, options.timestamp_key,
            session->powl_case_id_key);
        simulation_log = &*projected_powl_log;
      }
      default_monte_carlo_activity_key(present("monte_carlo_activity_key"), *simulation_log, options);
      const auto result =
          session_monte_carlo(*session, selected_miner, *simulation_log, selected, options);
      response.set_content(
          minera::to_xes(result.log, selected_miner + " Monte Carlo playout"),
          "application/xml");
    } catch (const std::exception& error) {
      reject(error.what());
    }
    return;
  }
  if (is_stochastic) {
    const std::string selected_miner = miner == "stochastic" ? "inductive" : miner;
    std::optional<minera::PetriNet> converted;
    const auto reject = [&](std::string message) {
      response.status = 400;
      response.set_content(error_json(message), "application/json");
    };
    try {
      reject_unknown_stochastic_params(request);
      const auto lookup = [&](std::string_view name) {
        const std::string key(name);
        return audited_has_param(request, key) ? audited_param_value(request, key) : std::string{};
      };
      const auto present = [&](std::string_view name) {
        return audited_has_param(request, std::string(name));
      };
      auto options = minera::parse_stochastic_playout_params(lookup, present);
      cached_imported_markings(request, *session, selected_miner, options,
                               "stochastic_initial_marking", "stochastic_final_marking");
      if (!present("stochastic_traces"))
        options.traces = default_playout_traces(options.max_steps, options.traces);
      if (options.traces > 10000 || options.max_steps > 10000) {
        reject("stochastic Petri playout bounds exceed the server safety limits");
        return;
      }
      constexpr std::size_t kMaxGeneratedEvents = 1'000'000;
      if (options.traces != 0 && options.max_steps != 0 &&
          options.traces > kMaxGeneratedEvents / options.max_steps) {
        reject("stochastic Petri playout event budget exceeds the server "
               "safety limit");
        return;
      }
      std::optional<minera::EventLog> projected_powl_log;
      const minera::EventLog* fit_log = nullptr;
      // An XES frame session whose miner prepared no log fits from the
      // session's (frame_session_model_log, as /api/stochastic-map).
      if (options.fit_from_log) fit_log = frame_session_model_log(*session, selected_miner);
      if (options.fit_from_log && selected_miner == "powl") {
        projected_powl_log = project_powl_activity(
            require_prepared_log(*session), session->powl_activity_key,
            session->powl_timestamp_key, session->powl_case_id_key);
        fit_log = &*projected_powl_log;
        // The key the net was mined by, as /api/stochastic-map fits it
        // (round HN: a text key read the log's own key and fitted apart).
        options.fitting_activity_attribute = session->powl_activity_key;
      }
      if (options.return_visited_elements) {
        const auto& selected = select_cached_or_process_tree_net(
            request, *session, selected_miner, converted);
        // The visible budget above does not bound silent firings.
        bound_server_stochastic_playout(options, selected, true, request);
        if (options.fit_from_log)
          fit_session_stochastic_playout(*session, selected_miner, *fit_log, selected, options);
        const auto visited = options.fit_from_log
                                 ? minera::stochastic_playout_visited(
                                       selected, *fit_log, options)
                                 : minera::stochastic_playout_visited(
                                       selected, options);
        check_server_stochastic_visited_peak(
            visited, minera::stochastic_playout_visited_json_bytes(selected, visited), 3);
        response.set_content(
            minera::serialize_stochastic_playout_visited_json(selected,
                                                                visited),
            "application/json");
      } else {
        const auto& selected = select_cached_or_process_tree_net(
            request, *session, selected_miner, converted);
        bound_server_stochastic_playout(options, selected, false, request);
        if (options.fit_from_log)
          fit_session_stochastic_playout(*session, selected_miner, *fit_log, selected, options);
        const auto log = options.fit_from_log
                             ? minera::stochastic_playout(selected,
                                                         *fit_log, options)
                             : minera::stochastic_playout(selected, options);
        response.set_content(
            minera::to_xes(log, selected_miner + " stochastic playout"),
            "application/xml");
      }
    } catch (const std::exception& error) {
      reject(error.what());
    }
    return;
  }
  if (miner == "process_tree") {
    if (audited_has_param(request, "process_tree_variant")) {
      response.status = 400;
      response.set_content(
          error_json("process_tree_variant requires a Petri miner selection"),
          "application/json");
      return;
    }
    const auto lookup = [&](std::string_view name) {
      const std::string key(name.substr(std::string_view("playout_").size()));
      return audited_has_param(request, key) ? audited_param_value(request, key) : std::string{};
    };
    const auto present = [&](std::string_view name) {
      const std::string key(name.substr(std::string_view("playout_").size()));
      return audited_has_param(request, key);
    };
    const auto reject = [&](std::string message) {
      response.status = 400;
      response.set_content(error_json(message), "application/json");
    };
    try {
      auto options = minera::parse_process_tree_playout_params(lookup, present);
      if (options.traces > 10000 || options.max_steps > 10000 ||
          options.max_loop_occurrences.value_or(0) > 100 ||
          options.max_length.value_or(0) > 64) {
        reject("process-tree playout bounds exceed the server safety limits");
        return;
      }
      const auto& tree = require_process_tree(*session);
      if (options.variant == minera::ProcessTreePlayoutVariant::kExtensive) {
        // An omitted max_length or max_loop_occurrences takes the reference
        // default (the tree's shortest word length, half of it); the
        // defaults meet the same limits as explicit values and are refused
        // the same way.
        const auto resolved = minera::resolve_process_tree_extensive_bounds(tree, options);
        if (resolved.max_length > 64 || resolved.max_loop_occurrences > 100) {
          reject("process-tree playout bounds exceed the server safety limits: the default "
                 "max_length, the tree's shortest word length, is " +
                 std::to_string(resolved.max_length) +
                 ", above 64, so no word fits any allowed max_length; use a sampled variant");
          return;
        }
        if (options.max_traces > 10000) {
          if (audited_has_param(request, "max_trace_cap") ||
              audited_has_param(request, "max_traces")) {
            reject("max_trace_cap must not exceed 10000");
            return;
          }
          options.max_traces = 10000;
        }
        // Server bound: the result keeps at most max_traces words (the
        // reference caps only a parallel cut's words) and says truncated.
        options.output_trace_cap = options.max_traces;
      }
      options.cancelled = connection_cancel_hook(request);
      const auto result = minera::process_tree_playout_result(tree, options);
      // The XES download has no truncated member, so the header says it
      // (the JSON answer carries "truncated" as well).
      response.set_header("X-Minera-Truncated", result.truncated ? "true" : "false");
      if (options.return_set_strings) {
        response.set_content(
            minera::serialize_process_tree_playout_json(result),
            "application/json");
      } else {
        response.set_content(minera::to_xes(result.log, "process_tree playout"),
                             "application/xml");
      }
    } catch (const std::exception& error) {
      reject(error.what());
    }
    return;
  }
  std::optional<minera::PetriNet> converted;
  const minera::PetriNet* selected = nullptr;
  if (!is_declare && miner != "dfg") {
    try {
      selected = &select_cached_or_process_tree_net(
          request, *session, miner, converted);
    } catch (const std::exception& error) {
      response.status = 400;
      response.set_content(error_json(error.what()), "application/json");
      return;
    }
  }
  if (miner == "dfg") {
    const auto reject = [&](std::string message) {
      response.status = 400;
      response.set_content(error_json(message), "application/json");
    };
    try {
      const auto lookup = [&](std::string_view name) {
        const auto key = std::string(name);
        return audited_has_param(request, key) ? audited_param_value(request, key)
                                      : std::string{};
      };
      const auto present = [&](std::string_view name) {
        return audited_has_param(request, std::string(name));
      };
      auto options = minera::parse_dfg_playout_params(lookup, present);
      check_xes_frame_dfg(*session);  // round IE
      if (options.traces > 10000 || options.max_events_per_trace > 10000 ||
          options.max_variants > 100000 ||
          options.max_occurrences_per_activity > 100 ||
          options.max_execution_time_ms > 600000) {
        reject("DFG playout bounds exceed the server safety limits");
        return;
      }
      if (options.variant == minera::DfgPlayoutVariant::kPerformance &&
          !present("dfg_playout_traces"))
        options.traces = default_playout_traces(options.max_events_per_trace,
                                                options.traces);
      constexpr std::size_t kMaxGeneratedEvents = 1'000'000;
      if (options.variant == minera::DfgPlayoutVariant::kPerformance &&
          options.traces != 0 && options.max_events_per_trace != 0 &&
          options.traces > kMaxGeneratedEvents /
                              options.max_events_per_trace) {
        reject("DFG performance playout event budget exceeds the server "
               "safety limit");
        return;
      }
      // A caller may omit the native wall-clock bound. Keep the local
      // endpoint responsive on highly cyclic graphs while preserving an
      // explicit zero/unbounded setting for direct native callers.
      if (options.max_execution_time_ms == 0)
        options.max_execution_time_ms = 5000;
      // CSV and XES sources take the DataFrame performance arithmetic.
      const auto dfg_options = dfg_statistics_for_source({}, session->active_source.get());
      auto frequency = minera::discover_frequency_dfg(require_prepared_log(*session), dfg_options);
      // pm4py's frame DFG pairs an upload's rows in its start_timestamp
      // column's order (rounds GU, GV).
      const auto frame_dfg_order =
          session_frame_dfg_order(session->active_source.get(), require_prepared_log(*session));
      if (frame_dfg_order) {
        const auto& log = require_prepared_log(*session);
        frequency.clear();
        for (const auto& pair : minera::frame_dfg_pairs(log, *frame_dfg_order))
          ++frequency[{log.traces[pair.trace].events[pair.previous].activity,
                       log.traces[pair.trace].events[pair.current].activity}];
      }
      minera::DfgActivityCounts starts, ends;
      // The reference's start-activity dict lists activities in first-
      // occurrence order; its PERFORMANCE start choice follows that order.
      for (const auto& trace : require_prepared_log(*session).traces) {
        if (!trace.events.empty()) {
          if (!starts.contains(trace.events.front().activity))
            options.start_activity_order.push_back(trace.events.front().activity);
          ++starts[trace.events.front().activity];
          ++ends[trace.events.back().activity];
        }
      }
      std::optional<minera::DfgPerformance> performance;
      if (options.variant == minera::DfgPlayoutVariant::kPerformance) {
        auto statistics = dfg_options;
        statistics.variant = minera::DfgStatisticalVariant::kPerformance;
        performance = minera::discover_dfg_statistics(require_prepared_log(*session), statistics).performance_dfg;
      }
      const auto result = minera::dfg_playout_result(
          frequency, starts, ends, options,
          performance ? &*performance : nullptr);
      if (options.return_variants &&
          options.variant == minera::DfgPlayoutVariant::kClassic) {
        response.set_content(minera::dfg_playout_json(result),
                             "application/json");
      } else {
        response.set_content(minera::to_xes(result.log, "dfg playout"),
                             "application/xml");
      }
    } catch (const std::exception& error) {
      reject(error.what());
    }
    return;
  }
  if (!is_declare && miner != "dfg" && selected == nullptr) {
    response.status = 400;
    response.set_content(error_json("unknown miner: " + miner),
                         "application/json");
    return;
  }

  const auto reject = [&](std::string message) {
    response.status = 400;
    response.set_content(error_json(message), "application/json");
  };
  const auto parse_bounded =
      [&](std::string_view name, std::uint64_t minimum,
          std::uint64_t maximum) -> std::optional<std::uint64_t> {
    const auto value = audited_param_value(request, std::string(name));
    std::uint64_t parsed = 0;
    const auto result =
        std::from_chars(value.data(), value.data() + value.size(), parsed);
    if (value.empty() || result.ec != std::errc{} ||
        result.ptr != value.data() + value.size() || parsed < minimum ||
        parsed > maximum) {
      reject(std::string(name) + " must be between " +
             std::to_string(minimum) + " and " + std::to_string(maximum));
      return std::nullopt;
    }
    return parsed;
  };
  if (is_declare) {
    if (mode == "extensive") {
      reject("mode=extensive is not supported for Declare playout");
      return;
    }
    try {
      const auto lookup = [&](std::string_view name) {
        return audited_has_param(request, std::string(name))
                   ? audited_param_value(request, std::string(name))
                   : std::string{};
      };
      const auto present = [&](std::string_view name) {
        return audited_has_param(request, std::string(name));
      };
      const auto options = minera::parse_declare_playout_params(lookup, present);
      const auto log = minera::declare_playout([&]() -> const minera::DeclareModel& {
        if (!session->declare_ready) throw std::invalid_argument("the cached Declare model is unavailable");
        if (!session->declare_playout_error.empty()) throw std::invalid_argument(session->declare_playout_error);
        return session->declare;
      }(), options);
      response.set_content(minera::to_xes(log, "declare playout"),
                           "application/xml");
    } catch (const std::exception& error) {
      reject(error.what());
    }
    return;
  }

  if (audited_has_param(request, "min_length") ||
      (audited_has_param(request, "max_length") && mode != "extensive")) {
    reject("min_length and max_length are Declare-only unless max_length "
           "is used with Petri mode=extensive");
    return;
  }
  minera::PlayoutOptions options;
  // pm4py's basic Petri playout generates 1000 traces by default
  // (play_out(net, im, fm) returns 1000 cases); the native struct keeps its
  // historical 100 for the hashed workbench captures.
  options.traces = 1000;
  if (audited_has_param(request, "traces")) {
    const auto parsed = parse_bounded("traces", 1, 10000);
    if (!parsed) return;
    options.traces = static_cast<std::size_t>(*parsed);
  }
  if (audited_has_param(request, "max_steps")) {
    const auto parsed = parse_bounded("max_steps", 0, 10000);
    if (!parsed) return;
    options.max_steps = static_cast<std::size_t>(*parsed);
  }
  if (!audited_has_param(request, "traces"))
    options.traces = default_playout_traces(options.max_steps, options.traces);
  if (audited_has_param(request, "seed")) {
    const auto parsed = parse_bounded(
        "seed", 0, std::numeric_limits<std::uint64_t>::max());
    if (!parsed) return;
    options.seed = *parsed;
  }
  if (mode == "extensive" &&
      (audited_has_param(request, "max_steps") || audited_has_param(request, "seed") ||
       audited_has_param(request, "start") || audited_has_param(request, "case_interval") ||
       audited_has_param(request, "event_interval") ||
       audited_has_param(request, "add_only_if_fm_is_reached") ||
       audited_has_param(request, "fm_leq_accepted") ||
       audited_has_param(request, "return_visited_elements"))) {
    reject("basic Petri playout controls require the default sampling mode");
    return;
  }
  try {
    // The reference envelope (cases "0".., epoch 10,000,000, one second per
    // event) unless the caller asks for its own timing.
    options.add_envelope = audited_has_param(request, "start") ||
                           audited_has_param(request, "case_interval") ||
                           audited_has_param(request, "event_interval");
    // A server-side bound on add_only_if_fm_is_reached resampling; the
    // reference has none.
    options.max_attempts = 100 * options.traces + 1000;
    options.start = ocel_query_number(request, "start", options.start);
    options.case_interval =
        ocel_query_number(request, "case_interval", options.case_interval);
    options.event_interval =
        ocel_query_number(request, "event_interval", options.event_interval);
    if (options.case_interval < 0.0 || options.event_interval < 0.0) {
      reject("case_interval and event_interval must be non-negative");
      return;
    }
    options.add_only_if_fm_is_reached = ocel_query_bool(
        request, "add_only_if_fm_is_reached", false);
    options.fm_leq_accepted =
        ocel_query_bool(request, "fm_leq_accepted", false);
    options.return_visited_elements =
        ocel_query_bool(request, "return_visited_elements", false);
    // A malformed marking is the caller's error (400), not an escaped throw.
    options.initial_marking = parse_playout_marking(request, "initial_marking");
    options.final_marking = parse_playout_marking(request, "final_marking");
  } catch (const std::exception& error) {
    reject(error.what());
    return;
  }
  cached_imported_markings(request, *session, miner, options);

  minera::ExtensivePlayoutOptions extensive;
  if (is_extensive) {
    const auto lookup = [&](std::string_view name) {
      const std::string wire =
          name == "extensive_return_elements" ? "return_elements"
                                               : "max_marking_occ";
      return audited_has_param(request, wire) ? audited_param_value(request, wire)
                                     : std::string{};
    };
    const auto present = [&](std::string_view name) {
      const std::string wire =
          name == "extensive_return_elements" ? "return_elements"
                                               : "max_marking_occ";
      return audited_has_param(request, wire);
    };
    try {
      extensive = minera::parse_extensive_playout_params(lookup, present);
    } catch (const std::exception& error) {
      reject(error.what());
      return;
    }
    // pm4py's extensive playout has no trace cap; keep the native distinct
    // trace budget unless the caller asks for fewer.
    if (audited_has_param(request, "traces")) extensive.max_traces = options.traces;
    extensive.initial_marking = options.initial_marking;
    extensive.final_marking = options.final_marking;
  }

  constexpr std::size_t kMaxGeneratedEvents = 1'000'000;
  if (options.traces != 0 && options.max_steps != 0 &&
      options.traces > kMaxGeneratedEvents / options.max_steps) {
    reject("Petri playout event budget exceeds the server safety limit");
    return;
  }

  // The playout safety bounds (max_attempts, max_firings_per_trace) and the
  // XES writer's refusal of text XML cannot carry are reported as 400 JSON,
  // like the other playout branches.
  try {
  if (options.return_visited_elements) {
    response.set_content(
        minera::serialize_playout_visited_json(
            *selected, minera::playout_visited(*selected, options)),
        "application/json");
    return;
  }

  // mode=extensive enumerates the model's distinct traces (shortest first,
  // capped by `traces` and `max_length`) instead of sampling randomly.
  if (mode == "extensive") {
    if (audited_has_param(request, "max_length")) {
      const auto parsed = parse_bounded("max_length", 1, 1000);
      if (!parsed) return;
      extensive.max_length = static_cast<std::size_t>(*parsed);
    }
    if (extensive.return_elements) {
      response.set_content(
          minera::serialize_extensive_playout_visited_json(
              *selected,
              minera::extensive_playout_visited(*selected, extensive)),
          "application/json");
    } else {
      const auto log = minera::extensive_playout(*selected, extensive);
      response.set_content(minera::to_xes(log, miner + " playout"),
                           "application/xml");
    }
    return;
  }

  const auto log = minera::playout(*selected, options);
  response.set_content(minera::to_xes(log, miner + " playout"),
                       "application/xml");
  } catch (const std::exception& error) {
    reject(error.what());
  }
}

// Exports the most recently mined event log â€” after any server-side filtering
// applied at mine time â€” as standard XES.
void handle_xes(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;  // nothing mined yet this run
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }

  try {
    minera::XesExportOptions options;
    if (audited_has_param(request, "xes_export_variant")) {
      options.variant = minera::parse_xes_export_variant(
          audited_param_value(request, "xes_export_variant"));
    }
    if (audited_has_param(request, "xes_compress")) {
      const auto value = audited_param_value(request, "xes_compress");
      if (value == "true" || value == "1") options.compress = true;
      else if (value == "false" || value == "0") options.compress = false;
      else throw std::invalid_argument(
          "xes_compress: expected true, false, 1, or 0");
    }
    options.infer_metadata =
        ocel_query_bool(request, "xes_infer_metadata", false);
    options.preserve_nulls =
        ocel_query_bool(request, "xes_preserve_nulls", false);
    // A CSV log's download is standard XES: its case_id/activity/timestamp
    // columns go out as concept:name/time:timestamp, the keys pm4py reads as
    // case:concept:name, concept:name and time:timestamp. An XES source
    // keeps its keys.
    options.standard_keys = standard_keys_for_session(*session);
    options.utc_timestamps = options.standard_keys;  // pandas-normalized UTC clock
    const bool compressed = options.compress.value_or(false);
    response.set_content(minera::serialize_xes(require_prepared_log(*session), options),
                         compressed ? "application/gzip" : "application/xml");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_dfg(const httplib::Request& request, httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "noise_threshold" && key != "most_common_paths" &&
          key != "activities_percentage" && key != "paths_percentage" &&
          key != "keep_connected" && key != "keep_all_activities" &&
          key != "to_activity" && key != "from_activity" &&
          key != "contain_activity") {
        throw std::invalid_argument("unknown DFG export parameter: " + key);
      }
    }
    if (request.has_param("most_common_paths") &&
        !request.has_param("noise_threshold")) {
      throw std::invalid_argument(
          "most_common_paths requires noise_threshold");
    }

    const bool keep_all_activities =
        ocel_query_bool(request, "keep_all_activities", false);
    const bool has_paths_percentage = request.has_param("paths_percentage");
    const bool has_keep_connected = request.has_param("keep_connected");
    if (keep_all_activities && !has_paths_percentage && !has_keep_connected) {
      throw std::invalid_argument(
          "keep_all_activities requires paths_percentage or keep_connected");
    }

    // The reference port (algo.filtering.dfg.dfg_filtering) over the mined
    // DFG with the log's real activity counts.
    minera::DfgFilteringRequest filters;
    if (request.has_param("noise_threshold")) {
      filters.noise_threshold = ocel_query_number(request, "noise_threshold", 0.0);
      if (request.has_param("most_common_paths")) {
        std::vector<minera::DfgFilteringEdge> most_common_paths;
        // Labels are literal (review Y1): only the separator padding goes.
        for (const auto& pair : minera::parse_activity_pairs(
                 request.get_param_value("most_common_paths"), true)) {
          most_common_paths.emplace_back(pair.predecessor, pair.successor);
        }
        filters.most_common_paths = std::move(most_common_paths);
      }
    }
    if (request.has_param("activities_percentage")) {
      filters.activities_percentage =
          ocel_query_number(request, "activities_percentage", 0.0);
    }
    if (has_paths_percentage) {
      filters.paths_percentage =
          ocel_query_number(request, "paths_percentage", 0.0);
    }
    if (has_keep_connected) {
      filters.keep_connected = ocel_query_number(request, "keep_connected", 0.0);
    }
    filters.keep_all_activities = keep_all_activities;

    // Labels are literal: an empty value names the activity "" (pm4py takes
    // it as any other label; review Y1).
    const auto query_activity = [&](std::string_view name) {
      return request.get_param_value(std::string(name));
    };
    if (request.has_param("to_activity"))
      filters.to_activity = query_activity("to_activity");
    if (request.has_param("from_activity"))
      filters.from_activity = query_activity("from_activity");
    if (request.has_param("contain_activity"))
      filters.contain_activity = query_activity("contain_activity");
    minera::DfgFilteringData filtered;
    try {
      filtered = minera::apply_dfg_filtering_request(
          minera::dfg_filtering_data_from_graph(require_graph(*session)), filters);
    } catch (const minera::FilteringCommonError& error) {
      throw std::invalid_argument(error.type + ": " + error.message);
    }
    const auto analysis = minera::to_dfg_clean_analysis(filtered);
    response.set_content(minera::to_dfg(analysis), "text/plain");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// pandas' default start key on an upload's frame whose start_timestamp
// column holds no dates (round GV, observed black-box): each row of the DFG
// table (a CSV upload's frame table, by its "@@index", or an XES upload's
// table) ranked as a sort of that column ranks it. nullopt for a column of
// dates or a frame without one.
std::optional<minera::DfgFrameStartRanks> dfg_frame_start_ranks(const MinedSession& session,
                                                                const minera::EventTable& table,
                                                                bool csv_frame) {
  if (!dataframe_performance_source(session.active_source.get())) return std::nullopt;
  const auto& log = session.active_source->checked_log();
  const auto order = minera::frame_dfg_start_order(log);
  if (!order || order->subtraction_error.empty()) return std::nullopt;
  minera::DfgFrameStartRanks result;
  result.error = order->subtraction_error;
  result.business_hours_error = order->business_hours_error;
  result.ranks.assign(table.rows.size(), std::numeric_limits<std::size_t>::max());
  if (csv_frame) {
    const auto& frame = *log.dataframe_columns;
    std::map<std::int64_t, std::size_t> by_index;
    for (std::size_t t = 0; t < log.traces.size(); ++t)
      for (std::size_t e = 0; e < log.traces[t].events.size(); ++e)
        if (const auto input = log.traces[t].events[e].input_order; input < frame.row_index.size())
          by_index[frame.row_index[input]] = order->rank[t][e];
    const auto column = std::find(table.columns.begin(), table.columns.end(), "@@index");
    if (column == table.columns.end()) return std::nullopt;
    const auto at = static_cast<std::size_t>(column - table.columns.begin());
    for (std::size_t row = 0; row < table.rows.size(); ++row) {
      if (at >= table.rows[row].size() || !table.rows[row][at]) continue;
      const auto* index = std::get_if<std::int64_t>(&table.rows[row][at]->typed_value);
      if (!index) continue;
      if (const auto found = by_index.find(*index); found != by_index.end()) result.ranks[row] = found->second;
    }
    return result;
  }
  const auto& rows = session.active_source->representative_row_ordinals();
  if (rows.size() != log.traces.size()) return std::nullopt;
  for (std::size_t t = 0; t < log.traces.size(); ++t)
    for (std::size_t e = 0; e < rows[t].size() && e < order->rank[t].size(); ++e)
      if (rows[t][e] && *rows[t][e] < result.ranks.size()) result.ranks[*rows[t][e]] = order->rank[t][e];
  return result;
}

void handle_dfg_dataframe(const httplib::Request& request,
                          httplib::Response& response) {
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  try {
    static const std::set<std::string> allowed = {
        "dfg_operation", "dfg_measure", "dfg_backend",
        "dfg_activity_attribute", "dfg_target_activity_attribute",
        "dfg_timestamp_attribute", "dfg_start_timestamp_attribute",
        "dfg_cost_attribute", "dfg_case_id_attribute", "dfg_window",
        "dfg_keep_once_per_case", "dfg_performance_aggregation",
        "dfg_business_hours", "dfg_business_hour_slots",
        "dfg_sort_caseid_required", "dfg_sort_timestamp_along_case_id",
        "dfg_reduce_columns", "dfg_workcalendar",
        "dfg_event_index_attribute", "dfg_max_start_column",
        "dfg_min_complete_column", "dfg_overlap_column", "dfg_strict",
        "dfg_keep_first_following"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown dataframe DFG parameter: " +
                                    key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto params = minera::parse_mine_params(lookup, present);
    overlay_cached_source_selectors(request, *session, params, true);
    const auto table_view = cached_source_view(*session,minera::EventDataKind::kEventTable);
    // pandas reads a CSV upload as format_dataframe's frame (round BM), where
    // a cell read_csv reads as NaN is null: the adapters without column
    // reduction drop a row with any (round BN, observed black-box).
    auto frame_table = params.dfg_backend == minera::DfgTableBackend::kPandas
                           ? csv_frame_table(*session) : std::nullopt;
    if (frame_table) mark_csv_nan_cells(*frame_table);
    // pandas names the activities str() of the frame's cells (round BT).
    const minera::EventLog* csv_frame = frame_table ? &session->active_source->checked_log() : nullptr;
    const auto& table = frame_table ? *frame_table : *table_view.table();
    if (params.dfg_operation == minera::DfgTableOperation::kGraph) {
      if (params.dfg_backend == minera::DfgTableBackend::kPandas) {
        const auto frame_start = dfg_frame_start_ranks(*session, table, frame_table.has_value());
        // pandas pairs read_xes' typed case column (round IG).
        const minera::detail::XesFrameCaseTyping typed_cases(!frame_table &&
                                                             xes_frame_dfg_order(session->active_source.get()));
        response.set_content(
            minera::serialize_dfg_dataframe_json(
                minera::discover_pandas_dfg(table, params.dfg_table_options, csv_frame,
                                            frame_start ? &*frame_start : nullptr)),
            "application/json");
      } else {
        const auto lazy_view = cached_source_view(*session,minera::EventDataKind::kLazyEventTable);
        const auto& lazy = *lazy_view.lazy_table();
        response.set_content(
            minera::serialize_dfg_dataframe_json(
                minera::discover_polars_dfg(lazy, params.dfg_table_options)),
            "application/json");
      }
    } else if (params.dfg_operation ==
               minera::DfgTableOperation::kPartialOrder) {
      if (params.dfg_backend == minera::DfgTableBackend::kPandas) {
        response.set_content(
            minera::serialize_dfg_partial_order_json(
                minera::discover_pandas_partial_order(
                    table, params.dfg_table_options)),
            "application/json");
      } else {
        // Polars pairs a CSV upload's rows by the frame's own "@@index"
        // (format_dataframe's order), not by a sort on the start key (round
        // FS, observed black-box).
        auto polars_frame = csv_frame_table(*session);
        if (polars_frame) mark_csv_nan_cells(*polars_frame);
        const auto lazy_view = cached_source_view(*session,minera::EventDataKind::kLazyEventTable);
        const auto frame_lazy = polars_frame ? std::optional<minera::LazyEventTable>(
                                                   minera::LazyEventTable::from_table(*polars_frame))
                                             : std::nullopt;
        const auto& lazy = frame_lazy ? *frame_lazy : *lazy_view.lazy_table();
        response.set_content(
            minera::serialize_dfg_partial_order_json(
                minera::discover_polars_partial_order(
                    lazy, params.dfg_table_options)),
            "application/json");
      }
    } else {
      if (params.dfg_backend == minera::DfgTableBackend::kPandas) {
        response.set_content(
            minera::serialize_dfg_concurrent_events_json(
                minera::discover_pandas_concurrent_events(
                    table, params.dfg_table_options)),
            "application/json");
      } else {
        const auto lazy_view = cached_source_view(*session,minera::EventDataKind::kLazyEventTable);
        const auto& lazy = *lazy_view.lazy_table();
        response.set_content(
            minera::serialize_dfg_concurrent_events_json(
                minera::discover_polars_concurrent_events(
                    lazy, params.dfg_table_options)),
            "application/json");
      }
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_model_exchange(const httplib::Request& request,
                           httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "format", "output", "tree_variant", "dfg_variant",
        "artificial_start_activity", "artificial_end_activity",
        "pnml_infer_initial_marking", "pnml_infer_final_marking",
        "pnml_import_stochastic_map", "pnml_require_workflow_boundaries",
        "pnml_public_marking_semantics"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown model exchange parameter: " + key);
    }
    const auto format = request.get_param_value("format");
    if (format != "pnml" && format != "bpmn" && format != "ptml" && format != "dfg")
      throw std::invalid_argument("format must be pnml, bpmn, ptml or dfg");
    const auto output = request.has_param("output")
        ? request.get_param_value("output") : std::string("inspect");
    if (output != "inspect" && output != "pnml" && output != "bpmn" &&
        output != "ptml" && output != "dfg")
      throw std::invalid_argument("output must be inspect, pnml, bpmn, ptml or dfg");
    const auto body = ocel_request_body(request, "model");
    if (body.empty()) throw std::invalid_argument("missing model document");
    const auto quote = minera::embedding_runtime::detail::escape_json;
    std::optional<minera::PnmlDocument> document;
    std::optional<minera::ProcessTree> tree;
    std::optional<minera::DfgCleanAnalysis> dfg;
    std::string primary, tree_data = "null", arcs = "[]", pnml, canonical;
    std::string conversion_error;
    const auto tree_variant = minera::parse_process_tree_petri_net_variant(
        request.has_param("tree_variant") ? request.get_param_value("tree_variant") : "standard");
    minera::DfgPetriConversionOptions dfg_options;
    if (request.has_param("dfg_variant"))
      dfg_options.variant = minera::parse_dfg_petri_conversion_variant(
          request.get_param_value("dfg_variant"));
    if (request.has_param("artificial_start_activity"))
      dfg_options.artificial_start_activity = request.get_param_value("artificial_start_activity");
    if (request.has_param("artificial_end_activity"))
      dfg_options.artificial_end_activity = request.get_param_value("artificial_end_activity");
    if (format == "pnml") {
      minera::PnmlImportOptions options;
      options.infer_initial_marking = ocel_query_bool(request, "pnml_infer_initial_marking", true);
      options.infer_final_marking = ocel_query_bool(request, "pnml_infer_final_marking", true);
      options.import_stochastic_map = ocel_query_bool(request, "pnml_import_stochastic_map", false);
      options.require_workflow_boundaries = ocel_query_bool(request, "pnml_require_workflow_boundaries", true);
      options.public_marking_semantics = ocel_query_bool(request, "pnml_public_marking_semantics", false);
      document = minera::parse_pnml_document(body, options);
      pnml = canonical = minera::to_pnml(*document);
      primary = minera::pnml_document_json(*document);
    } else if (format == "ptml") {
      tree = minera::parse_ptml(body);
      primary = tree_data = minera::process_tree_json(*tree);
      canonical = minera::to_ptml(*tree);
      pnml = minera::to_pnml(minera::process_tree_pnml_document(*tree, tree_variant));
    } else if (format == "bpmn") {
      const auto net = minera::parse_bpmn(body);
      pnml = minera::to_pnml(net);
      // The native reader exposes a net projection, not a BPMN DOM. Keep the
      // validated original separately from a requested semantic re-export.
      canonical = body;
    } else {
      dfg = minera::parse_dfg(body);
      canonical = minera::to_dfg(*dfg);
      std::ostringstream data;
      data << "{\"family\":\"DFG_DOCUMENT\",\"graph\":[";
      bool first = true;
      for (const auto& [pair, count] : dfg->graph) {
        if (!first) data << ',';
        first = false;
        data << "{\"source\":" << quote(pair.first) << ",\"target\":"
             << quote(pair.second) << ",\"count\":" << count << '}';
      }
      const auto boundaries = [&](const char* name, const auto& values) {
        data << "],\"" << name << "\":[";
        bool start = true;
        for (const auto& [activity, count] : values) {
          if (!start) data << ',';
          start = false;
          data << "{\"activity\":" << quote(activity) << ",\"count\":" << count << '}';
        }
      };
      boundaries("start_activities", dfg->start_activities);
      boundaries("end_activities", dfg->end_activities);
      data << "]}";
      primary = data.str();
      if (output != "inspect" && output != "dfg") {
        try { pnml = minera::to_pnml(minera::convert_dfg_to_petri_net(*dfg, dfg_options)); }
        catch (const std::exception& error) { conversion_error = error.what(); }
      }
    }
    if (!document && !pnml.empty()) {
      // A converted DFG that the PNML reader cannot take back is a failed
      // conversion; the response keeps the DFG data.
      if (format == "dfg") {
        try { document = minera::parse_pnml_document(pnml); }
        catch (const std::exception& error) { conversion_error = error.what(); pnml.clear(); }
      } else {
        document = minera::parse_pnml_document(pnml);
      }
    }
    if (format == "bpmn") primary = minera::pnml_document_json(*document);
    if (document && document->arc_occurrences) {
      std::ostringstream data; data << '[';
      for (std::size_t i = 0; i < document->arc_occurrences->size(); ++i) {
        if (i) data << ',';
        const auto& arc = document->arc_occurrences->at(i);
        data << "{\"id\":" << quote(arc.id) << ",\"place\":" << arc.place
             << ",\"transition\":" << arc.transition
             << ",\"input\":" << (arc.input ? "true" : "false")
             << ",\"type\":\""
             << (arc.type == minera::PetriArcType::kNormal ? "normal" :
                 arc.type == minera::PetriArcType::kReset ? "reset" : "inhibitor")
             << "\",\"weight\":" << (arc.negative_weight && arc.weight ? "-" : "") << arc.weight << '}';
      }
      data << ']'; arcs = data.str();
    }
    std::string exported;
    if (output != "inspect" && conversion_error.empty()) {
      try {
        if (output == format && format != "bpmn") exported = canonical;
        else if (output == "pnml") exported = pnml;
        else if (output == "dfg") throw std::invalid_argument("DFG export requires a DFG input");
        else {
          // These converters consume workflow topology, not arbitrary document markings.
          if (!tree) {
            if (!document) throw std::invalid_argument("no converted workflow net");
            const auto single = [&](const auto& marking, std::size_t boundary) {
              return boundary < marking.size() && marking[boundary] == 1 &&
                  std::all_of(marking.begin(), marking.end(), [&](const auto& count) {
                    return &count == &marking[boundary] || count == 0;
                  });
            };
            if (!single(document->initial_marking, document->net.source()) ||
                !single(document->final_marking, document->net.sink()))
              throw std::invalid_argument("BPMN/PTML conversion requires single source/sink token markings; the full PNML remains available");
            if (document->net.has_extended_arcs() ||
                std::any_of(document->arc_occurrences->begin(), document->arc_occurrences->end(),
                    [](const auto& arc) { return arc.weight != 1 || arc.negative_weight; }))
              throw std::invalid_argument("BPMN/PTML conversion cannot preserve this document's extended or weighted arcs; the full PNML remains available");
          }
          if (output == "bpmn")
            exported = tree ? minera::to_bpmn(*tree) : minera::to_bpmn(document->net);
          else {
            if (!tree) tree = minera::to_process_tree(document->net);
            tree_data = minera::process_tree_json(*tree);
            exported = minera::to_ptml(*tree);
          }
        }
        if (exported.empty()) throw std::invalid_argument("native conversion returned no document");
      } catch (const std::exception& error) { conversion_error = error.what(); exported.clear(); }
    }
    response.set_content(
        "{\"family\":\"MODEL_EXCHANGE\",\"format\":" + quote(format) +
        ",\"output_format\":" + quote(output) + ",\"data\":" + primary +
        ",\"net\":" + (document ? minera::pnml_document_json(*document) : "null") +
        ",\"tree\":" + tree_data + ",\"arcs\":" + arcs +
        ",\"canonical\":" + quote(canonical) +
        ",\"pnml\":" + (pnml.empty() ? "null" : quote(pnml)) +
        ",\"exported\":" + (exported.empty() ? "null" : quote(exported)) +
        ",\"conversion_error\":" + (conversion_error.empty() ? "null" : quote(conversion_error)) + "}",
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_dfg_import(const httplib::Request& request,
                       httplib::Response& response) {
  try {
    const auto body = ocel_request_body(request, "dfg");
    if (body.empty()) throw std::invalid_argument("missing DFG text body");
    response.set_content(
        minera::to_dfg(minera::parse_dfg(body)), "text/plain");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_dfg_precision(const httplib::Request& request,
                          httplib::Response& response) {
  if (handle_literal_controls_request(request, response, "dfg_precision")) return;
  std::shared_ptr<const MinedSession> session;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    session = g_session;
  }
  if (!session) {
    response.status = 409;
    response.set_content(error_json("no mined log; mine a log first"),
                         "application/json");
    return;
  }
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "activity_attribute")
        throw std::invalid_argument("unknown DFG precision parameter: " + key);
    }
    minera::DfgPrecisionOptions options;
    if (request.has_param("activity_attribute"))
      options.activity_attribute = request.get_param_value("activity_attribute");
    if (cached_source_uses_bound_defaults(*session) && !request.has_param("activity_attribute")) options.activity_attribute = session->active_source->selectors().activity_key;
    if (cached_source_uses_bound_defaults(*session)) options.case_id_attribute = session->active_source->selectors().case_id_key;
    // pm4py reads concept:name on a CSV upload's frame as format_dataframe's
    // copy of the selected column; the session's log holds that column under
    // its own header only (round BR: the default key gave every event an
    // empty activity there).
    else if (session->active_source)
      options.activity_attribute = csv_frame_key(*session->active_source, minera::FirstClassAttributeRole::kActivity,
                                                 options.activity_attribute);
    if (options.activity_attribute.empty())
      throw std::invalid_argument("activity_attribute must not be empty");
    const auto body = ocel_request_body(request, "dfg");
    if (body.empty()) throw std::invalid_argument("missing DFG text body");
    response.set_content(
        minera::serialize_dfg_precision_json(
            minera::evaluate_dfg_precision(
                session_selected_view(*session), minera::parse_dfg(body), options)),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_dfg_conversion(const httplib::Request& request,
                           httplib::Response& response) {
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "variant" && key != "artificial_start_activity" &&
          key != "artificial_end_activity") {
        throw std::invalid_argument("unknown DFG conversion parameter: " + key);
      }
    }
    const auto body = ocel_request_body(request, "dfg");
    if (body.empty()) throw std::invalid_argument("missing DFG text body");
    minera::DfgPetriConversionOptions options;
    if (request.has_param("variant")) {
      options.variant = minera::parse_dfg_petri_conversion_variant(
          request.get_param_value("variant"));
    }
    if (request.has_param("artificial_start_activity"))
      options.artificial_start_activity =
          request.get_param_value("artificial_start_activity");
    if (request.has_param("artificial_end_activity"))
      options.artificial_end_activity =
          request.get_param_value("artificial_end_activity");
    const auto net = minera::convert_dfg_to_petri_net(
        minera::parse_dfg(body), options);
    response.set_content(
        minera::serialize_dfg_petri_net_json(net, options.variant),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// Streaming uploads use a fresh monitor per request. Keep the historical
// importer order by default; callers can replay parser-assigned CSV input order.
// The DFG, footprints, temporal and TBR routes skip an event without a case
// id, as live sessions do (the CSV importer marks every id present, so a CSV
// upload keeps all its events); parsed_events still counts every event.
std::vector<const minera::Event*> streaming_events(
    const minera::EventLog& log, const httplib::Request& request) {
  const auto order = request.has_param("streaming_event_order")
      ? request.get_param_value("streaming_event_order") : "imported";
  if (order != "input" && order != "imported")
    throw std::invalid_argument("streaming_event_order must be input or imported");
  std::vector<const minera::Event*> events;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) events.push_back(&event);
  if (order == "input")
    std::stable_sort(events.begin(), events.end(), [](const auto* a, const auto* b) {
      return a->input_order < b->input_order;
    });
  return events;
}

std::string streaming_diagnostics_json(
    std::string payload, const httplib::Request& request,
    std::size_t parsed_events, const std::string& extra = {}) {
  if (!ocel_query_bool(request, "streaming_include_diagnostics", false))
    return payload;
  const auto order = request.has_param("streaming_event_order")
      ? request.get_param_value("streaming_event_order") : "imported";
  payload.pop_back();
  return payload + ",\"input\":{\"event_order\":\"" + order +
      "\",\"parsed_events\":" + std::to_string(parsed_events) + "}" + extra + "}";
}

void handle_streaming_dfg(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "streaming_case_id_column" &&
          key != "streaming_activity_column" &&
          key != "streaming_event_order" &&
          key != "streaming_include_diagnostics") {
        throw std::invalid_argument("unknown streaming DFG parameter: " + key);
      }
    }
    minera::CsvImportOptions import_options;
    import_options.keep_na_first_class_values = true;  // stream reader rows
    if (request.has_param("streaming_case_id_column"))
      import_options.case_id_column =
          request.get_param_value("streaming_case_id_column");
    if (request.has_param("streaming_activity_column"))
      import_options.activity_column =
          request.get_param_value("streaming_activity_column");
    if (import_options.case_id_column.empty() ||
        import_options.activity_column.empty()) {
      throw std::invalid_argument(
          "streaming DFG column names must not be empty");
    }
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing CSV log body");
    std::istringstream input(body);
    const auto log = minera::import_csv_event_log(input, import_options);
    minera::StreamingDfgDiscovery stream(
        {import_options.activity_column, import_options.case_id_column});
    const auto events = streaming_events(log, request);
    for (const auto* event : events)
      if (minera::streaming_monitor_takes_event(*event, minera::StreamingMonitorKind::kDfg)) stream.receive(*event, event->case_id);
    response.set_content(
        streaming_diagnostics_json(
            minera::serialize_streaming_dfg_json(stream.snapshot()), request,
            events.size()),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_streaming_footprints(const httplib::Request& request,
                                 httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "streaming_footprints_case_id_column",
        "streaming_footprints_activity_column",
        "streaming_footprints_activities",
        "streaming_footprints_start_activities",
        "streaming_footprints_end_activities",
        "streaming_footprints_sequence",
        "streaming_footprints_parallel",
        "streaming_footprints_terminate_all", "streaming_event_order",
        "streaming_include_diagnostics"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown streaming footprints parameter: " + key);
    }
    minera::CsvImportOptions import_options;
    import_options.keep_na_first_class_values = true;  // stream reader rows
    if (request.has_param("streaming_footprints_case_id_column"))
      import_options.case_id_column =
          request.get_param_value("streaming_footprints_case_id_column");
    if (request.has_param("streaming_footprints_activity_column"))
      import_options.activity_column =
          request.get_param_value("streaming_footprints_activity_column");
    if (import_options.case_id_column.empty() ||
        import_options.activity_column.empty()) {
      throw std::invalid_argument(
          "streaming footprints column names must not be empty");
    }
    if (!request.has_param("streaming_footprints_activities"))
      throw std::invalid_argument(
          "streaming footprints activities are required");

    const auto split_list = [](std::string_view text) {
      std::set<std::string> result;
      std::size_t begin = 0;
      while (begin <= text.size()) {
        const auto end = text.find(',', begin);
        auto token = text.substr(
            begin, end == std::string_view::npos ? text.size() - begin
                                                   : end - begin);
        const auto left = token.find_first_not_of(' ');
        const auto right = token.find_last_not_of(' ');
        if (left == std::string_view::npos)
          throw std::invalid_argument(
              "streaming footprints activity lists cannot be empty");
        token = token.substr(left, right - left + 1);
        if (token.empty())
          throw std::invalid_argument(
              "streaming footprints activity lists cannot be empty");
        result.emplace(token);
        if (end == std::string_view::npos) break;
        begin = end + 1;
      }
      return result;
    };
    minera::Footprint model;
    model.start_activities_present =
        request.has_param("streaming_footprints_start_activities");
    model.end_activities_present =
        request.has_param("streaming_footprints_end_activities");
    model.activities = split_list(
        request.get_param_value("streaming_footprints_activities"));
    if (request.has_param("streaming_footprints_start_activities"))
      model.start_activities = split_list(
          request.get_param_value("streaming_footprints_start_activities"));
    if (request.has_param("streaming_footprints_end_activities"))
      model.end_activities = split_list(
          request.get_param_value("streaming_footprints_end_activities"));
    if (request.has_param("streaming_footprints_sequence")) {
      for (const auto& pair : minera::parse_activity_pairs(
               request.get_param_value("streaming_footprints_sequence")))
        model.sequence.emplace(pair.predecessor, pair.successor);
    }
    if (request.has_param("streaming_footprints_parallel")) {
      for (const auto& pair : minera::parse_activity_pairs(
               request.get_param_value("streaming_footprints_parallel")))
        model.parallel.emplace(pair.predecessor, pair.successor);
    }
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing CSV log body");
    std::istringstream input(body);
    const auto log = minera::import_csv_event_log(input, import_options);
    minera::StreamingFootprintsConformance monitor(
        std::move(model),
        {import_options.activity_column, import_options.case_id_column});
    const auto events = streaming_events(log, request);
    for (const auto* event : events)
      if (minera::streaming_monitor_takes_event(*event, minera::StreamingMonitorKind::kFootprints)) (void)monitor.receive(*event, event->case_id);
    std::string extra;
    if (ocel_query_bool(request, "streaming_footprints_terminate_all", false)) {
      const auto prefix = monitor.snapshot();
      std::ostringstream terminated;
      terminated << ",\"prefix\":"
                 << minera::serialize_streaming_footprints_json(prefix)
                 << ",\"terminated_cases\":[";
      bool first = true;
      for (const auto& [case_id, state] : prefix.cases) {
        (void)state;
        if (!first) terminated << ',';
        first = false;
        const bool fit = monitor.terminate_case(case_id);
        terminated << "{\"case_id\":"
                   << minera::embedding_runtime::detail::escape_json(case_id)
                   << ",\"is_fit\":" << (fit ? "true" : "false") << '}';
      }
      terminated << ']';
      extra = terminated.str();
    }
    response.set_content(
        streaming_diagnostics_json(
            minera::serialize_streaming_footprints_json(monitor.snapshot()),
            request, events.size(), extra),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

minera::TemporalProfile parse_temporal_profile_parameter(
    std::string_view profile_text, std::string_view parameter_name) {
  if (profile_text.empty()) {
    throw std::invalid_argument(std::string(parameter_name) +
                                " must not be empty");
  }
  minera::TemporalProfile profile;
  std::size_t begin = 0;
  while (begin <= profile_text.size()) {
    const auto end = profile_text.find(',', begin);
    const auto item = profile_text.substr(
        begin, end == std::string_view::npos ? std::string_view::npos
                                             : end - begin);
    const auto arrow = item.find("->");
    const auto first_colon = item.find(':');
    const auto second_colon = item.find(
        ':', first_colon == std::string_view::npos ? 0 : first_colon + 1);
    if (arrow == std::string_view::npos ||
        first_colon == std::string_view::npos ||
        second_colon == std::string_view::npos || arrow == 0 ||
        first_colon <= arrow + 2 || second_colon <= first_colon + 1 ||
        second_colon + 1 >= item.size()) {
      throw std::invalid_argument(
          std::string(parameter_name) +
          " entries must use source->target:mean:stddev");
    }
    const auto mean_text = std::string(
        item.substr(first_colon + 1, second_colon - first_colon - 1));
    const auto stddev_text = std::string(item.substr(second_colon + 1));
    char* mean_end = nullptr;
    char* stddev_end = nullptr;
    const double mean = std::strtod(mean_text.c_str(), &mean_end);
    const double stddev = std::strtod(stddev_text.c_str(), &stddev_end);
    if (mean_end != mean_text.c_str() + mean_text.size() ||
        stddev_end != stddev_text.c_str() + stddev_text.size() ||
        !std::isfinite(mean) || mean < 0.0 || !std::isfinite(stddev) ||
        stddev < 0.0) {
      throw std::invalid_argument(std::string(parameter_name) +
                                  " timings must be finite and non-negative");
    }
    profile.entries.push_back(
        {std::string(item.substr(0, arrow)),
         std::string(item.substr(arrow + 2, first_colon - arrow - 2)), 1,
         mean, stddev});
    if (end == std::string_view::npos) break;
    begin = end + 1;
  }
  return profile;
}

void handle_temporal_conformance(const httplib::Request& request,
                                 httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "temporal_profile",
        "temporal_variant",
        "temporal_activity_attribute",
        "temporal_case_id_attribute",
        "temporal_source_timestamp_attribute",
        "temporal_target_timestamp_attribute",
        "temporal_business_hours",
        "temporal_business_hour_slots",
        "temporal_strict_attributes",
        "temporal_zeta"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key)) {
        throw std::invalid_argument(
            "unknown temporal conformance parameter: " + key);
      }
    }
    if (!request.has_param("temporal_profile")) {
      throw std::invalid_argument("temporal_profile is required");
    }

    std::shared_ptr<const MinedSession> session;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      session = g_session;
    }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }

    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    auto params = minera::parse_mine_params(lookup, present);
    const auto variant = present("temporal_variant")
                             ? request.get_param_value("temporal_variant")
                             : std::string{"log"};
    overlay_cached_source_selectors(request, *session, params, variant == "dataframe");
    auto options = params.temporal_profile;
    // This route is an explicit conformance request, unlike bundled discovery.
    // Preserve the strict standalone component default unless it is overridden.
    if (!present("temporal_strict_attributes")) {
      options.strict_attributes = true;
    }
    mark_frame_index_rows(*session, options);
    const auto profile = parse_temporal_profile_parameter(
        request.get_param_value("temporal_profile"), "temporal_profile");
    minera::TemporalConformanceResult result;
    if (variant == "log") {
      // An XES upload's log shape keyed by an event attribute (round HG, as
      // /api/analyze-behavior's conformance).
      std::optional<minera::EventLog> legacy_temporal;
      if (const auto* shape = session_log_shape(*session)) {
        legacy_temporal = session->active_source->file().format == "xes"
            ? legacy_temporal_conformance_log(*shape, options.activity_attribute)
            : csv_temporal_conformance_log(*shape, options.activity_attribute);
        if (legacy_temporal) options.activity_attribute = "concept:name";
      }
      result = minera::conform_temporal_profile_log(legacy_temporal ? *legacy_temporal : require_prepared_log(*session),
                                                    profile, options);
    } else if (variant == "dataframe") {
      result = minera::conform_temporal_profile_dataframe(
          *cached_source_view(*session,minera::EventDataKind::kEventTable).table(), profile, options);
    } else {
      throw std::invalid_argument(
          "temporal_variant must be log or dataframe");
    }
    response.set_content(minera::temporal_conformance_json(result),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_streaming_temporal(const httplib::Request& request,
                               httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "streaming_temporal_profile",
        "streaming_temporal_case_id_column",
        "streaming_temporal_activity_column",
        "streaming_temporal_start_timestamp_column",
        "streaming_temporal_timestamp_column",
        "streaming_temporal_zeta", "streaming_event_order",
        "streaming_include_diagnostics"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument(
            "unknown streaming temporal parameter: " + key);
    }
    if (!request.has_param("streaming_temporal_profile"))
      throw std::invalid_argument("streaming temporal profile is required");
    auto profile = parse_temporal_profile_parameter(
        request.get_param_value("streaming_temporal_profile"),
        "streaming_temporal_profile");
    minera::CsvImportOptions import_options;
    import_options.keep_na_first_class_values = true;  // stream reader rows
    if (request.has_param("streaming_temporal_case_id_column"))
      import_options.case_id_column =
          request.get_param_value("streaming_temporal_case_id_column");
    if (request.has_param("streaming_temporal_activity_column"))
      import_options.activity_column =
          request.get_param_value("streaming_temporal_activity_column");
    if (request.has_param("streaming_temporal_timestamp_column"))
      import_options.timestamp_column =
          request.get_param_value("streaming_temporal_timestamp_column");
    if (import_options.case_id_column.empty() ||
        import_options.activity_column.empty() ||
        import_options.timestamp_column.empty()) {
      throw std::invalid_argument(
          "streaming temporal column names must not be empty");
    }
    minera::StreamingTemporalOptions options;
    options.activity_attribute = import_options.activity_column;
    options.case_id_attribute = import_options.case_id_column;
    options.timestamp_attribute = import_options.timestamp_column;
    if (request.has_param("streaming_temporal_start_timestamp_column"))
      options.start_timestamp_attribute = request.get_param_value(
          "streaming_temporal_start_timestamp_column");
    options.zeta = ocel_query_number(request, "streaming_temporal_zeta",
                                     options.zeta);
    const auto body = ocel_request_body(request, "log");
    if (body.empty()) throw std::invalid_argument("missing CSV log body");
    std::istringstream input(body);
    const auto log = minera::import_csv_event_log(input, import_options);
    minera::StreamingTemporalConformance monitor(std::move(profile), options);
    const auto events = streaming_events(log, request);
    for (const auto* event : events)
      if (minera::streaming_monitor_takes_event(*event, minera::StreamingMonitorKind::kTemporal)) (void)monitor.receive(*event, event->case_id);
    response.set_content(
        streaming_diagnostics_json(
            minera::serialize_streaming_temporal_json(monitor.snapshot()),
            request, events.size()),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

void handle_streaming_tbr(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "streaming_tbr_variant", "streaming_tbr_case_id_column",
        "streaming_tbr_activity_column", "streaming_tbr_max_invisible",
        "streaming_tbr_stop_immediately", "streaming_tbr_terminate_all",
        "streaming_event_order", "streaming_include_diagnostics"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown streaming TBR parameter: " + key);
    }
    if (!request.is_multipart_form_data() || !request.has_file("model") ||
        !request.has_file("log")) {
      throw std::invalid_argument(
          "streaming TBR requires multipart model and log fields");
    }
    reject_unread_multipart_parts(request, "model", {"log"});
    minera::StreamingTbrOptions options;
    if (request.has_param("streaming_tbr_variant")) {
      const auto variant = request.get_param_value("streaming_tbr_variant");
      if (variant == "forward")
        options.variant = minera::StreamingTbrVariant::kForward;
      else if (variant == "backwards")
        options.variant = minera::StreamingTbrVariant::kBackwards;
      else
        throw std::invalid_argument(
            "streaming_tbr_variant must be forward or backwards");
    }
    minera::CsvImportOptions import_options;
    import_options.keep_na_first_class_values = true;  // stream reader rows
    if (request.has_param("streaming_tbr_case_id_column"))
      import_options.case_id_column =
          request.get_param_value("streaming_tbr_case_id_column");
    if (request.has_param("streaming_tbr_activity_column"))
      import_options.activity_column =
          request.get_param_value("streaming_tbr_activity_column");
    if (import_options.case_id_column.empty() ||
        import_options.activity_column.empty())
      throw std::invalid_argument(
          "streaming TBR column names must not be empty");
    options.case_id_attribute = import_options.case_id_column;
    options.activity_attribute = import_options.activity_column;
    options.maximum_iterations_invisibles = ocel_query_size(
        request, "streaming_tbr_max_invisible",
        options.maximum_iterations_invisibles);
    options.stop_immediately_unfit =
        ocel_query_bool(request, "streaming_tbr_stop_immediately", false);
    const auto model_body = form_field(request, "model");
    const auto log_body = form_field(request, "log");
    if (model_body.empty() || log_body.empty())
      throw std::invalid_argument("streaming TBR model and log cannot be empty");
    const auto net = minera::parse_pnml(model_body);
    std::istringstream input(log_body);
    const auto log = minera::import_csv_event_log(input, import_options);
    minera::StreamingTokenReplay replay(std::move(net), options);
    const auto events = streaming_events(log, request);
    for (const auto* event : events)
      if (minera::streaming_monitor_takes_event(*event, minera::StreamingMonitorKind::kTbr)) (void)replay.receive(*event, event->case_id);
    std::string extra;
    if (ocel_query_bool(request, "streaming_tbr_terminate_all", false)) {
      const auto prefix = replay.snapshot();
      std::ostringstream terminated;
      terminated << ",\"prefix\":"
                 << minera::serialize_streaming_tbr_json(prefix)
                 << ",\"terminated_cases\":[";
      bool first = true;
      for (const auto& [case_id, state] : prefix.cases) {
        (void)state;
        const auto result = replay.terminate_case(case_id);
        if (!result) throw std::logic_error("streaming case disappeared");
        if (!first) terminated << ',';
        first = false;
        terminated << "{\"case_id\":"
                   << minera::embedding_runtime::detail::escape_json(case_id)
                   << ",\"missing\":" << result->missing
                   << ",\"remaining\":" << result->remaining
                   << ",\"is_fit\":" << (result->is_fit ? "true" : "false")
                   << ",\"marking\":[";
        for (std::size_t i = 0; i < result->marking.size(); ++i) {
          if (i) terminated << ',';
          terminated << result->marking[i];
        }
        terminated << "]}";
      }
      terminated << ']';
      extra = terminated.str();
    }
    response.set_content(
        streaming_diagnostics_json(
            minera::serialize_streaming_tbr_json(replay.snapshot()),
            request, events.size(), extra),
        "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

#include "live_stream_routes.hpp"
#include "reader_stream_routes.hpp"
#include "source_acquisition_routes.hpp"

void handle_streaming_declare(const httplib::Request& request,httplib::Response& response) {
  live_response(response,[&]{
    live_params(request,{"streaming_declare_case_id_column","streaming_declare_activity_column","streaming_declare_timestamp_column","streaming_event_order","streaming_include_diagnostics","format"});
    reject_unread_multipart_parts(request, "model", {"log"});
    const auto model_body=form_field(request,"model"),log_body=form_field(request,"log");if(model_body.empty()||log_body.empty())throw std::invalid_argument("Declare replay requires original model and event uploads");
    const auto model=minera::parse_declare_stream_model_json(model_body);minera::DeclareStreamingConformance monitor(model);minera::CsvImportOptions csv;csv.keep_na_first_class_values=true;
    if(request.has_param("streaming_declare_case_id_column"))csv.case_id_column=request.get_param_value("streaming_declare_case_id_column");if(request.has_param("streaming_declare_activity_column"))csv.activity_column=request.get_param_value("streaming_declare_activity_column");if(request.has_param("streaming_declare_timestamp_column"))csv.timestamp_column=request.get_param_value("streaming_declare_timestamp_column");
    const auto format=request.has_param("format")?request.get_param_value("format"):"csv";std::istringstream input(log_body);minera::EventLog log;
    if(format=="csv")log=minera::import_csv_event_log(input,csv);else if(format=="xes")log=minera::import_xes_dataframe_log(input);else throw std::invalid_argument("Declare events require CSV or XES");
    const auto events=streaming_events(log,request);std::ostringstream rows;rows<<'[';for(std::size_t i=0;i<events.size();++i){if(i)rows<<',';rows<<minera::serialize_declare_stream_event_json(monitor.receive(*events[i]));}rows<<']';
    auto result=minera::serialize_declare_streaming_json(monitor.snapshot(),model);result.pop_back();result+=",\"event_results\":"+rows.str()+"}";
    response.set_content(streaming_diagnostics_json(std::move(result),request,events.size()),"application/json");
  });
}

void handle_process_cube(const httplib::Request& request,
                         httplib::Response& response) {
  try {
    static const std::set<std::string> allowed = {
        "x_col", "x_cols", "y_col", "y_cols", "agg_col", "aggregation",
        "max_divisions_x", "max_divisions_y", "x_bins", "y_bins"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown process cube parameter: " + key);
    }
    const auto body = ocel_request_body(request, "table");
    if (body.empty()) throw std::invalid_argument("missing process cube table body");
    minera::ProcessCubeOptions options;
    if (request.has_param("x_col")) options.x_col = request.get_param_value("x_col");
    if (request.has_param("x_cols")) options.x_columns = ocel_query_list(request, "x_cols");
    if (request.has_param("y_col")) options.y_col = request.get_param_value("y_col");
    if (request.has_param("y_cols")) options.y_columns = ocel_query_list(request, "y_cols");
    if (request.has_param("agg_col"))
      options.aggregation_column = request.get_param_value("agg_col");
    if (request.has_param("aggregation"))
      options.aggregation = process_cube_aggregation(
          request.get_param_value("aggregation"));
    options.max_divisions_x = ocel_query_size(
        request, "max_divisions_x", options.max_divisions_x);
    options.max_divisions_y = ocel_query_size(
        request, "max_divisions_y", options.max_divisions_y);
    if (options.max_divisions_x > 10000 || options.max_divisions_y > 10000)
      throw std::invalid_argument(
          "process cube division limits must be from 0 through 10000");
    options.x_bins = process_cube_query_bins(request, "x_bins");
    options.y_bins = process_cube_query_bins(request, "y_bins");
    response.set_content(minera::serialize_process_cube_json(
                             minera::process_cube(
                                 minera::parse_process_cube_table_json(body),
                                 options)),
                         "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// ---- /api route registry -------------------------------------------------
// Every /api route is registered through api_get/api_post so the server
// knows which methods a path serves (for 405 responses) and so a repeated
// scalar control is rejected instead of silently keeping its first value.
std::map<std::string, std::set<std::string>> g_api_route_methods;

// Routes whose own contract owns repeated controls: the exact/original
// workbenches and reference adapters record every submitted part and report
// duplicates inside their structured envelopes, and the live/reader/source
// session routes validate repeats themselves.
bool api_route_owns_repeated_controls(const std::string& path,
                                      const httplib::Request& request) {
  if (path.find("workbench") != std::string::npos) return true;
  for (const std::string_view prefix :
       {"/api/original-", "/api/reference-", "/api/structural-inputs",
        "/api/source-acquisition/", "/api/live-stream/", "/api/stream-reader/",
        "/api/discover-inductive-input", "/api/ocel/conformance",
        "/api/knowledge-injection", "/api/log-query", "/api/llm-context",
        "/api/log-cluster"})
    if (std::string_view(path).starts_with(prefix)) return true;
  // The exact-control adapter of these routes reports duplicates itself.
  if ((path == "/api/mine" || path == "/api/discover-workflow" ||
       path == "/api/discover-workflow-input") &&
      exact_filter_discovery_route::requested(request))
    return true;
  return false;
}

// The first control supplied more than once, counting query parameters and
// multipart fields together (a key in both places is also a repeat).
std::optional<std::string> repeated_request_control(const httplib::Request& request) {
  std::map<std::string, std::size_t> counts;
  for (const auto& [key, value] : request.params) {
    (void)value;
    if (++counts[key] > 1) return key;
  }
  for (const auto& [key, value] : request.files) {
    (void)value;
    if (++counts[key] > 1) return key;
  }
  return std::nullopt;
}

// Adds `token` to the response's Vary list unless it is already named, so the
// CORS (Origin) and compression (Accept-Encoding) variations both reach a cache.
void add_vary(httplib::Response& response, const std::string& token) {
  const auto lower = [](std::string text) {
    std::transform(text.begin(), text.end(), text.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return text;
  };
  std::string merged;
  for (const auto& [name, value] : response.headers) {
    if (lower(name) != "vary") continue;
    std::istringstream items(value);
    for (std::string item; std::getline(items, item, ',');) {
      const auto first = item.find_first_not_of(" \t");
      if (first == std::string::npos) continue;
      item = item.substr(first, item.find_last_not_of(" \t") - first + 1);
      if (item == "*" || lower(item) == lower(token)) return;
    }
    merged += (merged.empty() ? "" : ", ") + value;
  }
  for (auto it = response.headers.begin(); it != response.headers.end();)
    it = lower(it->first) == "vary" ? response.headers.erase(it) : std::next(it);
  response.set_header("Vary", merged.empty() ? token : merged + ", " + token);
}

std::uint64_t current_imported_model_id() {
  std::lock_guard<std::mutex> lock(g_session_mutex);
  return g_session ? g_session->imported_model_id : 0;
}

void reject_stale_imported_model(httplib::Response& response) {
  // Drop what the handler produced (body, downloads, providers) but keep the
  // CORS headers the pre-routing handler set.
  httplib::Response fresh;
  for (const char* name : {"Access-Control-Allow-Origin", "Access-Control-Expose-Headers", "Vary"})
    if (response.has_header(name))
      fresh.set_header(name, response.get_header_value(name));
  // Response's defaulted move-assignment drops a content-provider releaser
  // without running it (a published mining ticket would then never be
  // released), so move the handler's response aside: its destructor runs the
  // releaser, reporting the body as unsent.
  httplib::Response discarded = std::move(response);
  response.content_provider_resource_releaser_ = nullptr;
  response = std::move(fresh);
  response.status = 409;
  response.set_content(
      // The text matches STALE_IMPORTED_MODEL_MESSAGE in the frontend's
      // imported-model-binding.ts, which recognises this refusal.
      error_json("The server's imported model is no longer the one this page checked; "
                 "check the model again, then rerun this request."),
      "application/json");
}

// The session routes that read their controls from the query string one
// lookup at a time (alignments, evaluation, playout, Petri analysis, the
// process-tree reduction and the model and log downloads) dropped a name
// none of them read (round BU: a misspelled or inapplicable control was
// ignored). They run under a FormFieldAudit with lookups that record each
// name (audited_has_param); a successful answer to a request that supplied
// a name the route never consulted on its path is replaced by a 400 naming
// it. The route has run by then, so its own errors keep precedence.
httplib::Server::Handler audited_query_route(httplib::Server::Handler handler) {
  return [handler = std::move(handler)](const httplib::Request& request, httplib::Response& response) {
    FormFieldAuditScope audit;
    handler(request, response);
    // httplib leaves the status at -1 until it frames a handler's answer (200).
    if (response.status != -1 && (response.status < 200 || response.status >= 300)) return;
    const auto name = audit.unconsulted_control(request);
    if (!name) return;
    httplib::Response fresh;
    for (const char* header : {"Access-Control-Allow-Origin", "Access-Control-Expose-Headers", "Vary"})
      if (response.has_header(header)) fresh.set_header(header, response.get_header_value(header));
    httplib::Response discarded = std::move(response);
    response.content_provider_resource_releaser_ = nullptr;
    response = std::move(fresh);
    response.status = 400;
    response.set_content(error_json("unknown or inapplicable " + request.path + " parameter: " + *name),
                         "application/json");
  };
}

// Every /api JSON body leaves as valid UTF-8 (json_utf8.hpp): results that
// carry a log's own bytes (a Latin-1 CSV, WTF-8 surrogates) are repaired. The
// repair must run before httplib frames the response: apply_ranges sets
// Content-Length (and slices a Range request) before the post-routing
// handler runs, so a repair there would grow the body past its declared
// length. Handlers, the pre-routing and the error handler call this; the
// check is a single pass and clean bodies are left untouched.
// XML and text bodies (PNML, BPMN, DFG, CSV exports) take the same U+FFFD
// policy as raw characters (repair_text_utf8), so they stay well-formed UTF-8;
// a body that names another charset, and binary types, are left alone.
// Returns whether the body changed.
bool repair_api_text_body(std::string& body, const std::string& content_type) {
  if (body.empty()) return false;
  std::string type = content_type;
  std::transform(type.begin(), type.end(), type.begin(),
                 [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  if (type.starts_with("application/json")) {
    if (minera::detail::is_clean_utf8(body)) return false;
    body = active_source_safe_json(body);
    return true;
  }
  const auto media = type.substr(0, type.find(';'));
  const bool xml = media == "application/xml" || media == "text/xml" || media.ends_with("+xml");
  if (!xml && !media.starts_with("text/")) return false;
  if (const auto charset = type.find("charset="); charset != std::string::npos) {
    auto name = type.substr(charset + 8);
    name = name.substr(0, name.find_first_of("; "));
    if (!name.empty() && name.front() == '"') name = name.substr(1, name.find('"', 1) - 1);
    if (name != "utf-8" && name != "utf8") return false;
  }
  if (minera::detail::is_clean_text_utf8(body, xml)) return false;
  body = minera::detail::repair_text_utf8(body, xml);
  return true;
}

void repair_api_json_body(httplib::Response& response) {
  repair_api_text_body(response.body, response.get_header_value("Content-Type"));
}

// Handlers answer any std::exception with 400 and its message, so the
// exception's type is gone by the time the route wrapper sees the response.
// The new-handler (which every standard library's throwing operator new calls
// before giving up) therefore throws a std::bad_alloc whose message carries a
// marker, and the wrapper looks for the marker in the 400 body. A failed
// nothrow allocation (new (std::nothrow), std::get_temporary_buffer's size
// probes) may run the new-handler too, but its exception is caught inside
// the allocation and never reaches a response, so it leaves no trace; no
// per-thread state is kept.
constexpr const char* kOutOfMemoryMarker = "std::bad_alloc (minera: out of memory)";

class MarkedOutOfMemory : public std::bad_alloc {
 public:
  const char* what() const noexcept override { return kOutOfMemoryMarker; }
};

void record_allocation_failure() { throw MarkedOutOfMemory(); }

// A 400 that carries the marked out-of-memory message, or exactly the
// message of a std::bad_alloc thrown elsewhere ("std::bad_alloc", MSVC's
// "bad allocation").
bool out_of_memory_response(const httplib::Response& response) {
  if (response.status != 400) return false;
  static const std::string what = std::bad_alloc().what();
  return response.body == error_json(what) ||
         response.body.find(kOutOfMemoryMarker) != std::string::npos;
}

// Running out of memory is the server's condition, not a malformed request.
void report_out_of_memory(httplib::Response& response) {
  if (!out_of_memory_response(response)) return;
  response.status = 503;
  response.set_content(
      error_json("the server ran out of memory for this request; retry with a smaller input "
                 "or give minera_server more memory"),
      "application/json");
}

httplib::Server::Handler api_route_handler(std::string path,
                                           httplib::Server::Handler handler) {
  return [path = std::move(path), handler = std::move(handler)](
             const httplib::Request& request, httplib::Response& response) {
    struct RepairOnExit {
      httplib::Response& response;
      ~RepairOnExit() { try { report_out_of_memory(response); repair_api_json_body(response); } catch (...) {} }
    } repair{response};
    if (!api_route_owns_repeated_controls(path, request)) {
      if (const auto repeated = repeated_request_control(request)) {
        response.status = 400;
        response.set_content(
            error_json("parameter " + *repeated +
                       " is supplied more than once; send each control once"),
            "application/json");
        return;
      }
    }
    // A request on the newly mined source confirms its mining response.
    confirm_mining_source(request);
    // A request bound to an imported model runs only when that model is the
    // server's imported model both before and after the handler: ids are
    // never reused, so the handler's own session snapshot held it too.
    // Mining replaces the session (and so the imported model) by design, so a
    // stale header must not turn a published mine into a 409.
    if (path != "/api/check-model" && path != "/api/mine" &&
        request.has_header("X-Minera-Imported-Model")) {
      const auto expected = request.get_header_value("X-Minera-Imported-Model");
      if (expected != std::to_string(current_imported_model_id())) {
        reject_stale_imported_model(response);
        return;
      }
      handler(request, response);
      if (expected != std::to_string(current_imported_model_id()))
        reject_stale_imported_model(response);
      return;
    }
    handler(request, response);
    // A handler that read or wrote a large body leaves its working set on the
    // allocator's free lists; small requests skip the (process-wide) trim.
    constexpr std::size_t large_body = std::size_t{8} << 20;
    std::size_t uploaded = request.body.size();
    for (const auto& [name, file] : request.files) {(void)name; uploaded += file.content.size();}
    if (uploaded >= large_body || response.body.size() >= large_body)
      minera_release_free_memory();
  };
}

void api_get(httplib::Server& server, const std::string& path,
             httplib::Server::Handler handler) {
  g_api_route_methods[path].insert("GET");
  server.Get(path, api_route_handler(path, std::move(handler)));
}

void api_post(httplib::Server& server, const std::string& path,
              httplib::Server::Handler handler) {
  g_api_route_methods[path].insert("POST");
  server.Post(path, api_route_handler(path, std::move(handler)));
}

// Streaming-body routes read their own upload; they are workbench routes
// whose envelopes own repeated controls, so only the method is recorded.
void api_post(httplib::Server& server, const std::string& path,
              httplib::Server::HandlerWithContentReader handler) {
  g_api_route_methods[path].insert("POST");
  server.Post(path, [handler = std::move(handler)](const httplib::Request& request,
                                                   httplib::Response& response,
                                                   const httplib::ContentReader& reader) {
    handler(request, response, reader);
    report_out_of_memory(response);
    repair_api_json_body(response);
  });
}

// Gives /api error statuses without a body (unknown routes, wrong methods,
// oversized payloads) the same JSON error shape as the handlers' errors.
httplib::Server::HandlerResponse api_error_body(const httplib::Request& request,
                                                httplib::Response& response) {
  if (!request.path.starts_with("/api/") || !response.body.empty())
    return httplib::Server::HandlerResponse::Unhandled;
  std::string message;
  const auto route = g_api_route_methods.find(request.path);
  if (response.status == 404 && route != g_api_route_methods.end() &&
      !route->second.contains(request.method == "HEAD" ? "GET" : request.method)) {
    std::string allow;
    for (const auto& method : route->second) allow += (allow.empty() ? "" : ", ") + method;
    response.status = 405;
    response.set_header("Allow", allow);
    message = "method " + request.method + " is not allowed for " + request.path +
              "; use " + allow;
  } else if (response.status == 404 && route == g_api_route_methods.end()) {
    message = "unknown API route: " + request.path;
  } else if (response.status == 408) {
    message = "the request arrived too slowly: the server reads the request head within " +
              std::to_string(CPPHTTPLIB_HEADER_READ_TIMEOUT_SECOND) + " s and the body within " +
              std::to_string(CPPHTTPLIB_BODY_READ_TIMEOUT_SECOND) + " s, at a minimum average of " +
              std::to_string(CPPHTTPLIB_BODY_MIN_RATE_BYTES_PER_SECOND / 1024) +
              " KiB/s after the first " + std::to_string(CPPHTTPLIB_BODY_MIN_RATE_GRACE_SECOND) +
              " s";
  } else if (response.status == 413) {
    message = "the upload is larger than the " + std::to_string(kMaxRequestPayloadBytes >> 20) +
              (request.path.starts_with("/api/ocel") ? " MiB server limit"
                                                      : " MiB server limit; compress an XES log as .xes.gz");
  } else if (response.status == 414) {
    message = "the request line is longer than the server's " +
              std::to_string(CPPHTTPLIB_REQUEST_URI_MAX_LENGTH) +
              "-byte limit; send long controls in the request body";
  } else if (response.status == 400 && request.has_header("Content-Length") &&
             request.has_header("Transfer-Encoding")) {
    message = "a request must not carry both Transfer-Encoding and Content-Length";
  } else if (response.status == 400 && httplib::detail::has_ambiguous_framing(request.headers)) {
    message = "the request carries Content-Length headers that disagree";
  } else if (response.status == 400 && request.has_header("Content-Length") &&
             !httplib::detail::content_length_is_decimal(
                 request.get_header_value("Content-Length"), false)) {
    message = "the Content-Length header must be a non-negative decimal number";
  } else {
    message = std::string(httplib::status_message(response.status));
    if (message.empty()) message = "HTTP " + std::to_string(response.status);
  }
  response.set_content(error_json(message), "application/json");
  return httplib::Server::HandlerResponse::Handled;
}

int usage(const char* program) {
  std::cerr << "Usage: " << program
            << " [options]\n"
               "  --port <port>      Listen port (default: 8484)\n"
               "  --frontend <dir>   Static frontend directory"
               " (default: src/frontend/dist, relative to the working directory)\n"
               "  --embedding-runtime-url <url> HTTP transformer runtime (POST /embed)\n"
               "  --llm-runtime-url <url> Optional language-model runtime (POST /complete)\n"
               "  --query-runtime-url <url> Optional DuckDB query runtime (POST /query)\n"
               "  --max-xes-decompressed-bytes <n> Highest XES size (plain or after gzip\n"
               "                     expansion) a request may ask for with\n"
               "                     xes_max_decompressed_bytes (default: 2147483648;\n"
               "                     requests default to 268435456)\n"
               "  --mine-memory-budget <bytes> Memory a single /api/mine may plan\n"
               "                     for (suffix K, M, G or T allowed; default: half of\n"
               "                     the physical memory, or of a lower cgroup or\n"
               "                     address-space limit); a larger log gets\n"
               "                     413 MINE_LIMIT before it is parsed\n"
               "  --max-mine-events <n> Most events a single /api/mine accepts\n"
               "                     (default: no limit besides the memory budget)\n"
               "  --allow-origin <origin> Extra browser origin allowed to call /api"
               " (repeatable; the server's own port and the Vite ports 5173/4173"
               " on 127.0.0.1 and localhost are always allowed)\n";
  return 2;
}

// True when another socket already holds 127.0.0.1:<port>: a probe socket with
// the server's own options fails to bind with "address in use" (Windows reports
// a port held under SO_EXCLUSIVEADDRUSE as access denied).
bool loopback_port_in_use(int port) {
  const auto sock = ::socket(AF_INET, SOCK_STREAM, 0);
  if (sock == INVALID_SOCKET) return false;
  httplib::default_socket_options(sock);
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_port = htons(static_cast<std::uint16_t>(port));
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  const bool in_use =
      ::bind(sock, reinterpret_cast<const sockaddr*>(&address),
             sizeof(address)) != 0 &&
#ifdef _WIN32
      (WSAGetLastError() == WSAEADDRINUSE || WSAGetLastError() == WSAEACCES);
#else
      errno == EADDRINUSE;
#endif
  httplib::detail::close_socket(sock);
  return in_use;
}

}  // namespace

int main(int argc, char** argv) {
#if defined(__GLIBC__)
  // Bound the per-thread arenas and map large buffers (logs, response bodies)
  // directly, so memory freed after a request returns to the system. The
  // bound leaves one arena per server thread: the pool, the main and reaper
  // threads, and the helpers of two alignments running side by side (three
  // each, see check_alignment and align_petri_log). Once every arena is
  // taken, glibc hands a new helper an arena another thread is using, and
  // the two then queue on its lock: with four arenas, the searches of one
  // large log spent 47 s in the kernel waiting where they otherwise spend 1 s.
#if defined(M_ARENA_MAX)
  mallopt(M_ARENA_MAX, static_cast<int>(CPPHTTPLIB_THREAD_POOL_COUNT) + 8);
#endif
#if defined(M_MMAP_THRESHOLD)
  mallopt(M_MMAP_THRESHOLD, 1 << 20);
#endif
#endif
  // A failed allocation throws a marked std::bad_alloc, so the route
  // wrapper can answer 503 (report_out_of_memory).
  std::set_new_handler(record_allocation_failure);
  minera::set_analysis_trace_run_id(new_analysis_trace_run_id());
  int port = 8484;
  std::filesystem::path frontend_dir = "src/frontend/dist";
  std::string embedding_runtime_url;

  for (int i = 1; i < argc; ++i) {
    const std::string_view arg = argv[i];
    const auto next = [&]() -> const char* {
      return i + 1 < argc ? argv[++i] : nullptr;
    };

    if (arg == "--port") {
      const auto* value = next();
      if (!value) return usage(argv[0]);
      // The whole value must be the port number; "8484abc" is not 8484.
      const std::string_view text = value;
      const auto parsed = std::from_chars(text.data(), text.data() + text.size(), port);
      if (text.empty() || parsed.ec != std::errc{} ||
          parsed.ptr != text.data() + text.size() || port <= 0 || port > 65535) {
        std::cerr << "error: --port expects an integer from 1 through 65535, got '"
                  << text << "'\n";
        return usage(argv[0]);
      }
    } else if (arg == "--frontend") {
      const auto* value = next();
      if (!value) return usage(argv[0]);
      frontend_dir = value;
    } else if (arg == "--embedding-runtime-url") {
      const auto* value = next();
      if (!value) return usage(argv[0]);
      embedding_runtime_url = value;
    } else if (arg == "--llm-runtime-url") {
      const auto* value = next();
      if (!value) return usage(argv[0]);
      g_llm_runtime_url = value;
    } else if (arg == "--query-runtime-url") {
      const auto* value = next();if(!value)return usage(argv[0]);g_query_runtime_url=value;
    } else if (arg == "--max-xes-decompressed-bytes") {
      const auto* value = next();
      if (!value) return usage(argv[0]);
      const std::string_view text = value;
      std::size_t ceiling = 0;
      const auto parsed = std::from_chars(text.data(), text.data() + text.size(), ceiling);
      const auto floor = minera::XesImportOptions{}.max_decompressed_bytes;
      if (text.empty() || parsed.ec != std::errc{} ||
          parsed.ptr != text.data() + text.size() || ceiling < floor) {
        std::cerr << "error: --max-xes-decompressed-bytes expects a byte count of at least "
                  << floor << " (the per-request default), got '" << text << "'\n";
        return usage(argv[0]);
      }
      minera::set_xes_decompressed_ceiling(ceiling);
    } else if (arg == "--mine-memory-budget" || arg == "--max-mine-events") {
      const auto* value = next();
      if (!value) return usage(argv[0]);
      std::string_view text = value;
      std::uint64_t scale = 1;
      if (arg == "--mine-memory-budget" && !text.empty()) {
        const char unit = static_cast<char>(std::toupper(static_cast<unsigned char>(text.back())));
        const int shift = unit == 'K' ? 10 : unit == 'M' ? 20 : unit == 'G' ? 30 : unit == 'T' ? 40 : 0;
        if (shift != 0) {scale = std::uint64_t{1} << shift; text.remove_suffix(1);}
      }
      std::uint64_t amount = 0;
      const auto parsed = std::from_chars(text.data(), text.data() + text.size(), amount);
      if (text.empty() || parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size() ||
          amount == 0 || amount > UINT64_MAX / scale) {
        std::cerr << "error: " << arg << " expects a positive "
                  << (arg == "--max-mine-events" ? "event count" : "byte count (suffix K, M, G or T allowed)")
                  << ", got '" << value << "'\n";
        return usage(argv[0]);
      }
      (arg == "--max-mine-events" ? g_max_mine_events : g_mine_memory_budget) = amount * scale;
    } else if (arg == "--allow-origin") {
      const auto* value = next();
      if (!value || !*value || std::string_view(value) == "*") return usage(argv[0]);
      std::string origin = value;
      while (origin.ends_with('/')) origin.pop_back();
      // Browsers send Origin (and Host) lowercased and without the scheme's
      // default port, so store the origin in that form to match both.
      std::transform(origin.begin(), origin.end(), origin.begin(),
                     [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
      if (origin.starts_with("http://") && origin.ends_with(":80"))
        origin.resize(origin.size() - 3);
      else if (origin.starts_with("https://") && origin.ends_with(":443"))
        origin.resize(origin.size() - 4);
      g_allowed_origins.insert(origin);
    } else {
      return usage(argv[0]);
    }
  }

  try {
    if (!embedding_runtime_url.empty()) {
      auto callback = minera::embedding_runtime::make_http_provider(embedding_runtime_url);
      minera::set_default_embedding_provider(callback);
      g_embedding_explicit_runtime = std::move(callback);
    }
    g_embedding_runtime_enabled = !embedding_runtime_url.empty();
    if (!g_llm_runtime_url.empty()) minera::llm_runtime::validate_url(g_llm_runtime_url);
    if (!g_query_runtime_url.empty()) minera::llm_runtime::validate_url(g_query_runtime_url);
    for (const auto local_port : {port, 5173, 4173}) {
      g_allowed_origins.insert("http://127.0.0.1:" + std::to_string(local_port));
      g_allowed_origins.insert("http://localhost:" + std::to_string(local_port));
    }
  } catch (const std::exception& error) {
    std::cerr << "error: " << error.what() << '\n';
    return 2;
  }

  httplib::Server server;
  // Bound multipart bodies before the HTTP library buffers or parses them.
  server.set_payload_max_length(kMaxRequestPayloadBytes);
  // JSON, XML and text bodies are repaired before httplib frames them (repair_api_json_body
  // in the route wrappers, the pre-routing and the error handler). This last
  // step is a safety net that keeps the framing honest: a body still holding
  // ill-formed bytes is repaired and its Content-Length recomputed. A Range
  // response (Content-Range) is a slice of the already repaired body and may
  // end inside a character, so it is left exactly as sliced.
  server.set_post_routing_handler([](const httplib::Request& request, httplib::Response& response) {
#if defined(CPPHTTPLIB_ZLIB_SUPPORT)
    // Text and JSON bodies are gzipped for a client that asks, so the
    // representation varies with Accept-Encoding (merged with Vary: Origin).
    if (httplib::detail::can_compress_content_type(response.get_header_value("Content-Type")))
      add_vary(response, "Accept-Encoding");
#endif
    // A gzipped body was repaired before it was compressed (repair_api_json_body).
    if (!request.path.starts_with("/api/") || response.has_header("Content-Range") ||
        response.has_header("Content-Encoding") ||
        !repair_api_text_body(response.body, response.get_header_value("Content-Type")))
      return;
    if (response.has_header("Content-Length")) {
      response.headers.erase("Content-Length");  // set_header adds, not replaces
      response.set_header("Content-Length", std::to_string(response.body.size()));
    }
  });
  server.set_error_handler([](const httplib::Request& request, httplib::Response& response) {
    const auto handled = api_error_body(request, response);
    repair_api_json_body(response);
    return handled;
  });

  // The app is local-first. Browsers attach Origin to cross-origin and
  // same-origin POSTs; only the app's own origins (this port, the Vite dev and
  // preview ports, and any --allow-origin) may call the API, so a page open
  // elsewhere in the browser can neither read responses nor trigger routes.
  // Same-origin GETs carry no Origin, so a DNS-rebinding page would otherwise
  // read the API as if it were the app. The Host header must name this server
  // (or an allowed origin's host), which a rebound attacker host cannot.
  std::set<std::string> allowed_hosts;
  for (const auto& origin : g_allowed_origins) {
    const auto scheme = origin.find("://");
    allowed_hosts.insert(scheme == std::string::npos ? origin : origin.substr(scheme + 3));
  }
  allowed_hosts.insert("[::1]:" + std::to_string(port));
  if (port == 80) allowed_hosts.insert({"127.0.0.1", "localhost", "[::1]"});
  server.set_pre_routing_handler([allowed_hosts](const httplib::Request& request, httplib::Response& response) {
    if (request.path.starts_with("/api/") && request.has_header("Host")) {
      auto host = request.get_header_value("Host");
      std::transform(host.begin(), host.end(), host.begin(),
                     [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
      if (!allowed_hosts.contains(host)) {
        response.status = 421;
        response.set_content(error_json("Host " + host + " is not served by this Minera server"), "application/json");
        repair_api_json_body(response);
        return httplib::Server::HandlerResponse::Handled;
      }
    }
    if (!request.has_header("Origin")) return httplib::Server::HandlerResponse::Unhandled;
    const auto origin = request.get_header_value("Origin");
    add_vary(response, "Origin");
    if (g_allowed_origins.contains(origin)) {
      response.set_header("Access-Control-Allow-Origin", origin);
      response.set_header("Access-Control-Expose-Headers", kExposedResponseHeaders);
      return httplib::Server::HandlerResponse::Unhandled;
    }
    if (!request.path.starts_with("/api/")) return httplib::Server::HandlerResponse::Unhandled;
    response.status = 403;
    response.set_content(error_json("Origin " + origin + " is not allowed to call the Minera API; start the server with --allow-origin to permit it"), "application/json");
    repair_api_json_body(response);
    return httplib::Server::HandlerResponse::Handled;
  });
  const auto preflight = [](const httplib::Request&, httplib::Response& response) {
    response.set_header("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.set_header("Access-Control-Allow-Headers", "Content-Type, X-Minera-Imported-Model");
    response.status = 204;
  };
  server.Options("/api/mine", preflight);
  server.Options("/api/log-query", preflight);
  server.Options("/api/log-query/export", preflight);
  server.Options("/api/reference-log-filter", preflight);
  server.Options("/api/log-cluster", preflight);
  server.Options("/api/llm-context", preflight);
  server.Options("/api/original-log-to-features", preflight);
  server.Options("/api/llm/complete", [](const httplib::Request& request, httplib::Response& response) {
    if (!llm_origin_allowed(request, response)) return;
    response.set_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    response.set_header("Access-Control-Allow-Headers", "Content-Type");
    response.status = 204;
  });
  server.Options("/api/ocel/discover", preflight);
  server.Options("/api/ocel/split", preflight);
  server.Options("/api/ocel/enrich", preflight);
  server.Options("/api/ocel/graph", preflight);
  server.Options("/api/ocel/event-object-graph", preflight);
  server.Options("/api/ocel/flatten", preflight);
  server.Options("/api/ocel/playout", preflight);
  server.Options("/api/ocel/features", preflight);
  server.Options("/api/ocel/statistics", preflight);
  server.Options("/api/ocel/description", preflight);
  server.Options("/api/ocel/filter", preflight);
  server.Options("/api/ocel/sqlite", preflight);
  server.Options("/api/ocel/io", preflight);
  server.Options("/api/ocel/conformance", preflight);
  server.Options("/api/ilp-mine", preflight);
  server.Options("/api/mine-ilp", preflight);
  server.Options("/api/genetic-mine", preflight);
  server.Options("/api/mine-genetic", preflight);
  server.Options("/api/genetic-matrix-convert", preflight);
  server.Options("/api/log-convert", preflight);
  server.Options("/api/organizational-sna", preflight);
  server.Options("/api/sna", preflight);
  server.Options("/api/network-analysis", preflight);
  server.Options("/api/link-analysis", preflight);
  server.Options("/api/roles", preflight);
  server.Options("/api/resource-profiles", preflight);
  server.Options("/api/local-diagnostics", preflight);
  server.Options("/api/clustering", preflight);
  server.Options("/api/profile-clustering", preflight);
  server.Options("/api/clustering/export", preflight);
  server.Options("/api/chaotic-activities", preflight);
  server.Options("/api/passed-time", preflight);
  server.Options("/api/service-time", preflight);
  server.Options("/api/rework", preflight);
  server.Options("/api/cycle-time", preflight);
  server.Options("/api/case-arrival", preflight);
  server.Options("/api/case-statistics", preflight);
  server.Options("/api/attribute-statistics", preflight);
  server.Options("/api/attribute-distribution", preflight);
  server.Options("/api/attribute-kde", preflight);
  server.Options("/api/boundary-activities", preflight);
  server.Options("/api/variant-statistics", preflight);
  server.Options("/api/trace-variant-query", preflight);
  server.Options("/api/anonymize-trace-variants", preflight);
  server.Options("/api/pripel", preflight);
  server.Options("/api/anonymize-pripel", preflight);
  server.Options("/api/concept-drift", preflight);
  server.Options("/api/browser-history", preflight);
  server.Options("/api/windows-events", preflight);
  server.Options("/api/transform-target", preflight);
  server.Options("/api/log-to-features", preflight);
  server.Options("/api/features", preflight);
  server.Options("/api/transform-features", preflight);
  server.Options("/api/log-util", preflight);
  server.Options("/api/embeddings", preflight);
  server.Options("/api/to-embeddings", preflight);
  server.Options("/api/label-splitting", preflight);
  server.Options("/api/transform-label-splitting", preflight);
  server.Options("/api/trie", preflight);
  server.Options("/api/trie-to-petri", preflight);
  server.Options("/api/interval-tree", preflight);
  server.Options("/api/merge-case-relations", preflight);
  server.Options("/api/format-dataframe", preflight);
  server.Options("/api/timestamp-interleavings", preflight);
  server.Options("/api/random-tree", preflight);
  server.Options("/api/generate-trees", preflight);
  server.Options("/api/compare-petri", preflight);
  server.Options("/api/align", preflight);
  server.Options("/api/evaluate", preflight);
  server.Options("/api/petri-analysis", preflight);
  server.Options("/api/evaluate-emd", preflight);
  server.Options("/api/align-process-tree", preflight);
  server.Options("/api/align-decomposed", preflight);
  server.Options("/api/align-petri-anti", preflight);
  server.Options("/api/align-petri-multi", preflight);
  server.Options("/api/reduce-process-tree", preflight);
  server.Options("/api/reduce-petri-net", preflight);
  server.Options("/api/align-dfg", preflight);
  server.Options("/api/discover-alpha-plus", preflight);
  server.Options("/api/discover-constraints", preflight);
  server.Options("/api/discover-graph", preflight);
  server.Options("/api/discover-timing", preflight);
  server.Options("/api/analyze-behavior", preflight);
  server.Options("/api/discover-dfg", preflight);
  server.Options("/api/evaluate-replay-results", preflight);
  server.Options("/api/align-edit-distance", preflight);
  server.Options("/api/decide", preflight);
  server.Options("/api/decision-tables", preflight);
  server.Options("/api/data-petri-net", preflight);
  server.Options("/api/check-model", preflight);
  server.Options("/api/token-replay", preflight);
  server.Options("/api/replay-token-workbench", preflight);
  server.Options("/api/analyze-replay-duration-workbench", preflight);
  server.Options("/api/align-petri-workbench", preflight);
  server.Options("/api/align-graph-workbench", preflight);
  server.Options("/api/discover-inductive-input", preflight);
  server.Options("/api/align-process-tree-workbench", preflight);
  server.Options("/api/align-petri-anti-multi-workbench", preflight);
  server.Options("/api/replay-fitness", preflight);
  server.Options("/api/process-tree-petri", preflight);
  server.Options("/api/playout", preflight);
  server.Options("/api/monte-carlo", preflight);
  server.Options("/api/dfg", preflight);
  server.Options("/api/dfg-dataframe", preflight);
  server.Options("/api/dfg-precision", preflight);
  server.Options("/api/dfg-to-petri", preflight);
  server.Options("/api/process-cube", preflight);
  server.Options("/api/streaming-dfg", preflight);
  server.Options("/api/streaming-footprints", preflight);
  server.Options("/api/streaming-temporal", preflight);
  server.Options("/api/temporal-conformance", preflight);
  server.Options("/api/streaming-tbr", preflight);
  server.Options("/api/streaming-declare", preflight);
  for(const auto* route:{"create","snapshot","append","action","list","source","release"})server.Options(std::string("/api/live-stream/")+route,preflight);
  for(const auto* route:{"create","snapshot","read","action","list","source","export","release"})server.Options(std::string("/api/stream-reader/")+route,preflight);
  auto source_preflight=[&](const httplib::Request& request,httplib::Response& response){preflight(request,response);response.set_header("Access-Control-Allow-Methods","GET, POST, OPTIONS");response.set_header("Access-Control-Allow-Headers","Content-Type, Authorization, X-Minera-Database-Connection");};
  for(const auto* route:{"acquire","snapshot","original","capture","table","export","list","release"})server.Options(std::string("/api/source-acquisition/")+route,source_preflight);
  server.Options("/api/knowledge-injection", preflight);

  api_post(server, "/api/mine", [](const httplib::Request& request,httplib::Response& response){
    // One mine at a time; the slot is freed once the response is prepared.
    MineSlot slot;
    if (!slot.held()) {answer_mine_busy(response); return;}
    t_published_mining_ticket.reset();
    exact_filter_discovery_route::integrated(request,response,"mine",handle_mine);
    deliver_published_mining(request, response);
  });
  api_post(server, "/api/cancel-mine", handle_cancel_mine);
  api_get(server, "/api/mine-progress", handle_mine_progress);
  api_post(server, "/api/mine-ack", handle_mine_ack);
  api_get(server, "/api/active-source", handle_active_source);
  api_get(server, "/api/active-source-file", handle_active_source_file);
  api_get(server, "/api/traces", handle_traces);
  api_post(server, "/api/ocel/discover", handle_ocel_discovery);
  api_post(server, "/api/ocel/split", handle_ocel_split);
  api_post(server, "/api/ocel/enrich", handle_ocel_enrichment);
  api_post(server, "/api/ocel/graph", handle_ocel_graph);
  api_post(server, "/api/ocel/event-object-graph", handle_ocel_event_object_graph);
  api_post(server, "/api/ocel/flatten", handle_ocel_flatten);
  api_post(server, "/api/ocel/playout", handle_ocel_playout);
  api_post(server, "/api/ocel/features", handle_ocel_features);
  api_post(server, "/api/ocel/statistics", handle_ocel_statistics);
  api_post(server, "/api/ocel/description", handle_ocel_description);
  api_post(server, "/api/ocel/filter", handle_ocel_filter);
  api_post(server, "/api/ocel/sqlite", handle_ocel_sqlite);
  api_post(server, "/api/ocel/io", handle_ocel_exchange);
  api_post(server, "/api/ocel/conformance", [](const httplib::Request& request, httplib::Response& response) {
    if(request.has_param("otg_theta_by_relation_json")||request.has_file("otg_theta_by_relation_json"))handle_exact_otg_conformance(request,response);
    else handle_ocel_conformance(request,response);
  });
  api_post(server, "/api/ilp-mine", handle_ilp_mine);
  api_post(server, "/api/mine-ilp", handle_ilp_mine);
  api_post(server, "/api/genetic-mine", handle_genetic_mine);
  api_post(server, "/api/mine-genetic", handle_genetic_mine);
  api_post(server, "/api/genetic-matrix-convert", handle_genetic_matrix_conversion);
  api_post(server, "/api/log-convert", handle_log_conversion);
  api_post(server, "/api/organizational-sna", handle_organizational_sna);
  api_post(server, "/api/sna", handle_organizational_sna);
  api_post(server, "/api/network-analysis", handle_network_analysis);
  api_post(server, "/api/link-analysis", handle_link_analysis);
  api_post(server, "/api/roles", handle_roles);
  api_post(server, "/api/resource-profiles", handle_resource_profiles);
  api_post(server, "/api/knowledge-injection", [](const httplib::Request& request,httplib::Response& response){
    for(const auto& [name,value]:request.params){(void)value;if(minera::knowledge_exact_control(name)){handle_knowledge_exact(request,response);return;}}
    for(const auto& [name,value]:request.files){(void)value;if(minera::knowledge_exact_control(name)){handle_knowledge_exact(request,response);return;}}
    handle_knowledge_injection(request,response);
  });
  api_get(server, "/api/llm/status", handle_llm_status);
  api_post(server, "/api/llm/complete", handle_llm_complete);
  api_get(server, "/api/log-query/schema",handle_log_query_schema);
  api_post(server, "/api/log-query",handle_log_query);
  api_post(server, "/api/log-query/export",handle_log_query_export);
  api_post(server, "/api/log-cluster",handle_log_cluster);
  api_post(server, "/api/llm-context",[](const httplib::Request& request,httplib::Response& response){
    if(request_uses_supplied_case_context(request))handle_supplied_case_context(request,response);
    else if(request_uses_original_model_context(request))handle_original_model_context(request,response);
    else handle_llm_context(request,response);
  });
  api_post(server, "/api/local-diagnostics", handle_local_diagnostics);
  api_post(server, "/api/clustering", handle_clustering);
  api_post(server, "/api/profile-clustering", handle_profile_clustering);
  api_post(server, "/api/clustering/export", handle_clustering_export);
  api_post(server, "/api/chaotic-activities", handle_chaotic_activities);
  api_post(server, "/api/passed-time", handle_passed_time);
  api_post(server, "/api/service-time", handle_service_time);
  api_post(server, "/api/rework", handle_rework);
  api_post(server, "/api/cycle-time", handle_cycle_time);
  api_post(server, "/api/case-arrival", handle_case_arrival);
  api_post(server, "/api/case-statistics", handle_case_statistics);
  api_post(server, "/api/attribute-statistics", handle_attribute_statistics);
  api_post(server, "/api/attribute-distribution", handle_attribute_distribution);
  api_post(server, "/api/attribute-kde", handle_attribute_kde);
  api_post(server, "/api/boundary-activities", handle_boundary_activities);
  api_post(server, "/api/variant-statistics", handle_variant_statistics);
  api_post(server, "/api/trace-variant-query", handle_trace_variant_query);
  api_post(server, "/api/anonymize-trace-variants", handle_trace_variant_query);
  api_post(server, "/api/pripel", handle_pripel);
  api_post(server, "/api/anonymize-pripel", handle_pripel);
  api_post(server, "/api/concept-drift", handle_concept_drift);
  api_post(server, "/api/browser-history", handle_browser_history);
  api_post(server, "/api/windows-events", handle_windows_events);
  api_post(server, "/api/repository-history", handle_repository_history);
  api_post(server, "/api/workflow-history", handle_workflow_history);
  api_post(server, "/api/enterprise-history", handle_enterprise_history);
  api_post(server, "/api/communication-history", handle_communication_history);
  api_post(server, "/api/transform-target", handle_log_to_target);
  api_post(server, "/api/log-to-features", handle_log_to_features);
  api_post(server, "/api/features", handle_log_to_features);
  api_post(server, "/api/transform-features", handle_log_to_features);
  api_post(server, "/api/log-util", handle_log_util);
  api_post(server, "/api/embeddings", handle_embeddings);
  api_post(server, "/api/to-embeddings", handle_embeddings);
  api_post(server, "/api/label-splitting", handle_label_splitting);
  api_post(server, "/api/transform-label-splitting", handle_label_splitting);
  api_get(server, "/api/trie", handle_trie);
  api_get(server, "/api/trie-to-petri", handle_trie_to_petri);
  api_get(server, "/api/interval-tree", handle_interval_tree);
  api_post(server, "/api/merge-case-relations", handle_case_relations);
  api_post(server, "/api/format-dataframe", handle_format_dataframe);
  api_post(server, "/api/timestamp-interleavings", handle_timestamp_interleavings);
  api_get(server, "/api/random-tree", handle_random_tree);
  api_post(server, "/api/generate-trees", handle_tree_generation);
  api_post(server, "/api/compare-petri", handle_compare_petri);
  api_post(server, "/api/align", audited_query_route(handle_align));
  api_post(server, "/api/evaluate", audited_query_route(handle_evaluate));
  api_post(server, "/api/petri-analysis", audited_query_route(handle_petri_analysis));
  api_post(server, "/api/evaluate-emd", audited_query_route(handle_evaluate_emd));
  api_post(server, "/api/align-process-tree", handle_align_process_tree);
  api_post(server, "/api/align-decomposed", handle_align_decomposed);
  api_post(server, "/api/align-petri-anti", handle_align_petri_anti);
  api_post(server, "/api/align-petri-multi", handle_align_petri_multi);
  api_post(server, "/api/reduce-process-tree", audited_query_route(handle_reduce_process_tree));
  api_post(server, "/api/reduce-petri-net", handle_reduce_petri_net);
  api_post(server, "/api/align-dfg", handle_align_dfg);
  api_post(server, "/api/discover-alpha-plus", handle_alpha_plus_result);
  api_post(server, "/api/discover-workflow", [](const httplib::Request& request,httplib::Response& response){exact_filter_discovery_route::integrated(request,response,"discover_workflow",handle_workflow_discovery);});
  api_post(server, "/api/discover-workflow-input", [](const httplib::Request& request,httplib::Response& response){exact_filter_discovery_route::integrated(request,response,"discover_workflow_input",handle_workflow_input_discovery);});
  api_post(server, "/api/discover-inductive-input", handle_inductive_input_discovery);
  api_post(server, "/api/align-process-tree-workbench", handle_process_tree_alignment_workbench);
  api_post(server, "/api/align-petri-anti-multi-workbench", handle_petri_anti_multi_workbench);
  api_post(server, "/api/model-conversion-workbench", [](const httplib::Request& request, httplib::Response& response) {
    if (request_uses_tree_reduction(request)) handle_tree_reduction_workbench(request, response);
    else handle_model_conversion_workbench(request, response);
  });
  api_post(server, "/api/monte-carlo-workbench", handle_monte_carlo_workbench);
  api_post(server, "/api/playout-workbench", handle_playout_workbench);
  api_post(server, "/api/decision-workbench", handle_original_decision_workbench);
  api_post(server, "/api/declare-workbench", handle_original_declare_workbench);
  api_post(server, "/api/log-skeleton-workbench", handle_original_log_skeleton_workbench);
  api_post(server, "/api/footprints-workbench", handle_original_footprints_workbench);
  api_post(server, "/api/genetic-matrix-workbench", handle_original_genetic_matrix_workbench);
  api_post(server, "/api/embedding-workbench", exact_filter_discovery_route::embedding);
  api_post(server, "/api/original-log-to-features", handle_original_features_workbench);
  api_post(server, "/api/original-label-splitting-workbench", handle_original_label_splitting_workbench);
  api_post(server, "/api/original-log-query-workbench", handle_original_log_query_workbench);
  api_post(server, "/api/reference-log-filter", handle_reference_log_filter);
  api_post(server, "/api/reference-table-repetition", handle_table_attribute_repetition);
  api_post(server, "/api/reference-table-between", handle_table_between_filter);
  api_post(server, "/api/reference-table-cases", handle_table_case_filter);
  api_post(server, "/api/reference-table-paths", handle_table_paths_filter);
  api_post(server, "/api/reference-table-timestamp", handle_table_timestamp_filter);
  api_post(server, "/api/reference-table-variants", handle_table_variants_filter);
  api_post(server, "/api/reference-table-attributes", handle_table_attributes_filter);
  api_post(server, "/api/reference-log-attributes", handle_log_attributes_filter);
  api_post(server, "/api/reference-log-variants", handle_log_variants_filter);
  api_post(server, "/api/reference-log-timestamp", handle_log_timestamp_filter);
  api_post(server, "/api/reference-ltl-filter", handle_reference_ltl_filter);
  server.Options("/api/emd-workbench", preflight);
  api_post(server, "/api/emd-workbench", handle_original_emd_workbench);
  server.Options("/api/object-centric-playout-workbench", preflight);
  api_post(server, "/api/object-centric-playout-workbench", handle_original_object_centric_playout_workbench);
  api_post(server, "/api/discover-constraints", handle_constraint_discovery);
  api_post(server, "/api/discover-graph", handle_graph_discovery);
  api_post(server, "/api/discover-timing", handle_timing_discovery);
  api_post(server, "/api/analyze-behavior", handle_behavior_analysis);
  api_post(server, "/api/discover-dfg", handle_dfg_discovery);
  api_post(server, "/api/evaluate-replay-results", handle_precomputed_replay_fitness);
  server.Options("/api/edit-distance-workbench", preflight);
  api_post(server, "/api/edit-distance-workbench", handle_original_edit_distance_workbench);
  api_post(server, "/api/bose-workbench", handle_original_bose_workbench);
  server.Options("/api/discovery-workbench", preflight);
  api_post(server, "/api/discovery-workbench", handle_original_discovery_workbench);
  server.Options("/api/petri-analysis-workbench", preflight);
  api_post(server, "/api/petri-analysis-workbench", handle_original_petri_analysis_workbench);
  server.Options("/api/root-cause-workbench", preflight);
  api_post(server, "/api/root-cause-workbench", handle_original_root_cause_workbench);
  server.Options("/api/anonymization-workbench", preflight);
  api_post(server, "/api/anonymization-workbench", handle_original_anonymization_workbench);
  server.Options("/api/quality-workbench", preflight);
  api_post(server, "/api/quality-workbench", handle_original_quality_workbench);
  server.Options("/api/clustering-workbench", preflight);
  api_post(server, "/api/clustering-workbench", handle_original_clustering_workbench);
  server.Options("/api/organizational-workbench", preflight);
  api_post(server, "/api/organizational-workbench", handle_original_organizational_workbench);
  server.Options("/api/temporal-workbench", preflight);
  api_post(server, "/api/temporal-workbench", handle_original_temporal_workbench);
  api_post(server, "/api/timing-workbench", handle_original_timing_workbench);
  api_post(server, "/api/time-analysis-workbench", handle_original_time_analysis_workbench);
  api_post(server, "/api/structural-inputs", handle_original_structural_inputs);
  api_post(server, "/api/align-edit-distance", handle_align_edit_distance);
  api_post(server, "/api/decide", handle_decide);
  api_post(server, "/api/decision-tables", handle_decision_tables);
  api_post(server, "/api/data-petri-net", handle_data_petri_net);
  api_post(server, "/api/check-model", handle_check_model);
  api_post(server, "/api/token-replay", handle_token_replay);
  api_post(server, "/api/replay-token-workbench", handle_token_replay_workbench);
  api_post(server, "/api/analyze-replay-duration-workbench", handle_replay_duration_workbench);
  api_post(server, "/api/align-petri-workbench", handle_petri_alignment_workbench);
  api_post(server, "/api/align-graph-workbench", [](const httplib::Request& request,httplib::Response& response) {
    const auto operation=request.has_file("operation")?form_field(request,"operation"):request.has_param("operation")?request.get_param_value("operation"):std::string{};
    if(operation=="project_saved_dfg")handle_saved_dfg_projection_workbench(request,response);
    else handle_graph_alignment_workbench(request,response);
  });
  api_post(server, "/api/replay-fitness", handle_replay_fitness);
  api_get(server, "/api/pnml", audited_query_route(handle_pnml));
  api_get(server, "/api/process-tree-petri", handle_process_tree_petri);
  api_get(server, "/api/bpmn", audited_query_route(handle_bpmn));
  api_get(server, "/api/ptml", audited_query_route(handle_ptml));
  api_get(server, "/api/xes", audited_query_route(handle_xes));
  api_get(server, "/api/dfg", handle_dfg);
  api_get(server, "/api/dfg-dataframe", handle_dfg_dataframe);
  api_post(server, "/api/dfg-dataframe", handle_dfg_dataframe);
  api_post(server, "/api/dfg", handle_dfg_import);
  api_post(server, "/api/model-exchange", handle_model_exchange);
  api_post(server, "/api/dfg-precision", handle_dfg_precision);
  api_post(server, "/api/dfg-to-petri", handle_dfg_conversion);
  api_post(server, "/api/process-cube", handle_process_cube);
  api_post(server, "/api/streaming-dfg", handle_streaming_dfg);
  api_post(server, "/api/streaming-footprints", handle_streaming_footprints);
  api_post(server, "/api/streaming-temporal", handle_streaming_temporal);
  api_post(server, "/api/temporal-conformance", handle_temporal_conformance);
  api_post(server, "/api/streaming-tbr", handle_streaming_tbr);
  api_post(server, "/api/streaming-declare", handle_streaming_declare);
  api_post(server, "/api/live-stream/create",handle_live_create);
  api_post(server, "/api/stream-reader/create",handle_reader_create);
  api_post(server, "/api/source-acquisition/acquire",handle_acquire_source);
  api_get(server, "/api/source-acquisition/snapshot",handle_acquired_snapshot);
  api_get(server, "/api/source-acquisition/original",handle_acquired_original);
  api_get(server, "/api/source-acquisition/capture",handle_acquired_capture);
  api_get(server, "/api/source-acquisition/table",handle_acquired_database_table);
  api_get(server, "/api/source-acquisition/export",handle_acquired_export);
  api_post(server, "/api/source-acquisition/export",handle_acquired_export);
  api_get(server, "/api/source-acquisition/list",handle_acquired_list);
  api_post(server, "/api/source-acquisition/release",handle_acquired_release);
  api_get(server, "/api/stream-reader/snapshot",handle_reader_snapshot);
  api_post(server, "/api/stream-reader/read",handle_reader_read);
  api_post(server, "/api/stream-reader/action",handle_reader_action);
  api_get(server, "/api/stream-reader/list",handle_reader_list);
  api_get(server, "/api/stream-reader/source",handle_reader_source);
  api_get(server, "/api/stream-reader/export",handle_reader_export);
  api_post(server, "/api/stream-reader/release",handle_reader_release);
  api_get(server, "/api/live-stream/snapshot",handle_live_snapshot);
  api_post(server, "/api/live-stream/append",handle_live_append);
  api_post(server, "/api/live-stream/action",handle_live_action);
  api_get(server, "/api/live-stream/list",handle_live_list);
  api_get(server, "/api/live-stream/source",handle_live_source);
  api_post(server, "/api/live-stream/release",handle_live_release);
  api_get(server, "/api/playout", audited_query_route(handle_playout));
  api_post(server, "/api/playout", audited_query_route(handle_playout));
  api_get(server, "/api/stochastic-petri", handle_stochastic_petri);
  api_get(server, "/api/stochastic-map", handle_stochastic_map);
  api_get(server, "/api/monte-carlo", handle_monte_carlo_json);
  api_post(server, "/api/monte-carlo", handle_monte_carlo_json);

  api_get(server, "/api/version", [](const httplib::Request&, httplib::Response& response) {
    std::ostringstream out;
    out << "{\"generator\": \"minera " << minera::version_major << '.'
        << minera::version_minor << '.' << minera::version_patch << "\"}";
    response.set_content(out.str(), "application/json");
  });

  const bool has_frontend = std::filesystem::is_directory(frontend_dir);
  if (has_frontend) {
    server.set_mount_point("/", frontend_dir.string());
  }

  // The port belongs to this server alone (the vendored httplib binds without
  // SO_REUSEPORT): a second server on a busy port stops here instead of
  // sharing its connections with the first.
  if (!server.bind_to_port("127.0.0.1", port)) {
    if (loopback_port_in_use(port)) {
      std::cerr << "error: port " << port
                << " is already in use; stop the other server or pass --port\n";
#ifdef _WIN32
      // SO_EXCLUSIVEADDRUSE also keeps the port while a just-stopped
      // server's accepted connections are still closing (TIME_WAIT).
      std::cerr << "note: on Windows a server that has just stopped can hold the port"
                   " for up to a few minutes while its connections close; retry"
                   " shortly or pass another --port\n";
#endif
    } else
      std::cerr << "error: cannot listen on port " << port << '\n';
    return 1;
  }
  std::cout << "minera " << minera::version_major << '.' << minera::version_minor
            << '.' << minera::version_patch << " - listening on http://localhost:"
            << port << '\n';
  if (!has_frontend) {
    std::cout << "note: frontend directory not found (" << frontend_dir.string()
              << "); serving the API only\n";
  }

  // SIGTERM/SIGINT remove in-flight temporary uploads, then end the process
  // as the default action would.
  minera::secure_temp::install_signal_cleanup();
  // Frees live and reader sessions nobody has used for the idle expiry.
  const StreamIdleReaper stream_idle_reaper;
  if (!server.listen_after_bind()) {
    std::cerr << "error: cannot listen on port " << port << '\n';
    return 1;
  }
  return 0;
}
