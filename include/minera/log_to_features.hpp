#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <variant>
#include <vector>

#include "minera/event_log.hpp"

namespace minera {

enum class LogToFeaturesVariant {
  EVENT_BASED,
  TRACE_BASED,
  TEMPORAL,
  kEventBased = EVENT_BASED,
  kTraceBased = TRACE_BASED,
  kTemporal = TEMPORAL,
};

// A deterministic, native projection of a traditional event log.  Attribute
// names are interpreted as event/case attributes; *_string_attributes are
// one-hot encoded and *_numeric_attributes retain native numeric conversion.
struct LogToFeaturesOptions {
  // The trace projection is the useful general-purpose default; callers that
  // need one row per event can still select EVENT_BASED explicitly.
  LogToFeaturesVariant variant = LogToFeaturesVariant::TRACE_BASED;
  std::string activity_key = "concept:name";
  std::string timestamp_key = "time:timestamp";
  std::string start_timestamp_key;
  std::string resource_key = "org:resource";
  double window_seconds = 604800.0;
  // Calendar frequency for temporal rows (for example "W", "D", "H",
  // "MS", or "Q").  The default is weekly; an empty value keeps the
  // fixed-width window_seconds projection for compatibility.
  std::string grouper_freq = "W";

  std::vector<std::string> event_string_attributes;
  std::vector<std::string> event_numeric_attributes;
  std::vector<std::string> case_string_attributes;
  std::vector<std::string> case_numeric_attributes;
  // Generic lists are accepted as aliases; their type is read from the first
  // occurrence's AttributeKind and falls back to numeric parsing.
  std::vector<std::string> event_attributes;
  std::vector<std::string> case_attributes;
  // Optional categorical/succession representations used by trace-based
  // extraction.  The successor list is an alias-friendly spelling of the
  // reference STR_EVSUCC_ATTRIBUTES setting.
  std::vector<std::string> event_successor_attributes;
  bool enable_activity_def_representation = true;
  bool enable_succ_def_representation = true;

  // Trace-level extra feature families.  enable_all_extra_features enables
  // each omitted numeric family; explicit false overrides suppress a family.
  bool enable_all_extra_features = false;
  bool enable_case_duration = false;
  bool add_case_identifier_column = false;
  // TRACE_BASED only: the rows go to trace_numbers as plain numbers (the
  // case identifier cell, when asked for, stays 0) instead of trace_rows. A
  // trace_rows cell holds a whole attribute beside its number: 100,000
  // cases of Road Traffic Fines took 2.7 GB there, 80 MB as numbers (round
  // LT, case profiles).
  bool numbers_only = false;
  // Round PP, with numbers_only: the rows may come in `packed` in place of
  // trace_numbers, where the log can be read that way (a profile of 600,000
  // cases by 100 features took 500 MB as rows of doubles, 60 MB so).
  bool packed = false;
  // Round NF: takes what is left of the log's frame view once the features
  // are read, to free it when nobody waits for it (0.3 s on 864,295 events).
  // Without one it is freed before the call returns.
  std::function<void(std::shared_ptr<void>)> let_go;
  // Round NQ: a case profile (TRACE_BASED, numbers_only, its attributes
  // inferred, no extra features) of a log with frame columns reads the frame
  // of this many events at a time, not of the whole log at once: 3.1 million
  // events of 14 columns took 5.6 GB for it. 0: always the whole log.
  std::size_t frame_block_events = 32'768;
  // The bytes the features may take, 0 for any number, and what the call
  // throws (std::invalid_argument) when they, or the whole log's frame where
  // the log cannot be read in blocks, would take more.
  std::uint64_t memory_budget = 0;
  std::string over_budget = "log_to_features: memory bound exceeded";
  // Round ON, with numbers_only: where there are more than most_features
  // features, or they would take more than the budget, only this many of the
  // "@value" ones are kept, those most cases have (0: all of them always). A
  // log of 1,500 different steps has 40,000 ways from one to the next, nearly
  // all of them in a handful of its cases.
  std::size_t common_features = 0;
  std::size_t most_features = 2'000;
  bool enable_times_from_first_occurrence = false;
  bool enable_times_from_last_occurrence = false;
  bool enable_direct_paths_times_last_occ = false;
  bool enable_indirect_paths_times_last_occ = false;
  bool enable_work_in_progress = false;
  bool enable_resource_workload = false;
  bool enable_first_last_activity_index = false;
  bool enable_max_concurrent_events = false;
  bool enable_max_concurrent_events_per_activity = false;
  double epsilon = 1e-6;
  std::size_t min_num_different_string_values = 2;
  std::size_t max_num_different_string_values = 500;

  // An explicit feature schema is returned verbatim. Core event/trace columns
  // start at zero; duplicate names populate their variant-specific index.
  std::vector<std::string> feature_names;
  double default_not_present = 0.0;
  // Presence distinguishes omitted lists from explicit empty lists. Event
  // projection infers each omitted group; trace projection infers only when
  // all four ordinary attribute groups are omitted. Nonempty lists are explicit.
  bool event_string_attributes_supplied = false;
  bool event_numeric_attributes_supplied = false;
  bool feature_names_supplied = false;
  bool case_string_attributes_supplied = false;
  bool case_numeric_attributes_supplied = false;
  bool event_successor_attributes_supplied = false;
  // Individual extra-feature overrides distinguish omitted from explicit false.
  bool enable_case_duration_supplied = false;
  bool enable_times_from_first_occurrence_supplied = false;
  bool enable_times_from_last_occurrence_supplied = false;
  bool enable_direct_paths_times_last_occ_supplied = false;
  bool enable_indirect_paths_times_last_occ_supplied = false;
  bool enable_work_in_progress_supplied = false;
  bool enable_resource_workload_supplied = false;
  bool enable_first_last_activity_index_supplied = false;
  bool enable_max_concurrent_events_supplied = false;
  bool enable_max_concurrent_events_per_activity_supplied = false;
  // Omitted: concept:name for TRACE; case:concept:name for calendar TEMPORAL.
  std::optional<std::string> case_id_key;
  // A CSV-sourced log reaches the reference through read_csv,
  // format_dataframe and convert_to_event_log. format_dataframe copies the
  // case, activity and timestamp columns to case:concept:name, concept:name
  // and time:timestamp and keeps the originals, so the trace's case id is
  // its concept:name (which default inference never selects), every event
  // also carries the standard activity and timestamp keys, and a case column
  // without the case: prefix stays an event attribute. The resource column
  // keeps only its own header. Otherwise each keeps its own source key (an
  // XES trace attribute chosen as case id stays an inferable trace
  // attribute, say).
  bool standard_keys = false;
  // Calendar TEMPORAL destinations for derived event-table columns.
  std::string arrival_rate = "@@arrival_rate";
  std::string finish_rate = "@@finish_rate";
  std::string service_time = "@@service_time";
  std::string waiting_time = "@@waiting_time";
  std::string sojourn_time = "@@sojourn_time";
  std::string diff_start_end = "@@diff_start_end";
};

// Calendar buckets with events but no valid cases use an empty rework string.
using TemporalFeatureCell = std::variant<double, std::string>;

struct TemporalFeatureRow {
  double timestamp = 0.0;
  std::vector<TemporalFeatureCell> values;
  // Exact decimal epoch nanoseconds for frequency-based temporal labels.
  std::optional<std::string> timestamp_ns;
};

using LogToFeaturesCell = std::variant<double, EventAttribute>;

// Round PP: a case profile whose features are nearly all marks, 1 where the
// case has the activity, value or succession and 0 where it has not.
struct PackedCaseProfiles {
  std::size_t rows = 0, features = 0;
  std::vector<std::uint8_t> marks;     // row by row; 0 for a feature of `numbers`
  std::vector<std::size_t> numbers;    // the features holding numbers, ascending
  std::vector<double> number_values;   // theirs, row by row

  [[nodiscard]] std::vector<double> row(std::size_t at) const {
    const auto* own = marks.data() + at * features;
    std::vector<double> out(own, own + features);
    for (std::size_t i = 0; i < numbers.size(); ++i) out[numbers[i]] = number_values[at * numbers.size() + i];
    return out;
  }
};

struct LogToFeaturesResult {
  LogToFeaturesVariant variant = LogToFeaturesVariant::TRACE_BASED;
  std::vector<std::string> feature_names;
  // Supplemental projected identifiers; the optional first feature cell retains
  // the selected identifier's native value and attribute metadata.
  std::vector<std::string> case_ids;
  std::vector<std::vector<std::vector<double>>> event_rows;
  std::vector<std::vector<LogToFeaturesCell>> trace_rows;
  std::vector<std::vector<double>> trace_numbers;  // with numbers_only
  std::optional<PackedCaseProfiles> packed;        // with packed, in place of trace_numbers
  std::size_t rarer_left_out = 0;                  // with common_features
  std::vector<TemporalFeatureRow> temporal_rows;
};

[[nodiscard]] LogToFeaturesResult log_to_features(
    const EventLog& log, const LogToFeaturesOptions& options = {});

[[nodiscard]] inline LogToFeaturesResult transform_log_to_features(
    const EventLog& log, const LogToFeaturesOptions& options = {}) {
  return log_to_features(log, options);
}

[[nodiscard]] inline LogToFeaturesResult extract_log_features(
    const EventLog& log, const LogToFeaturesOptions& options = {}) {
  return log_to_features(log, options);
}

// Per-variant entry points: the options' variant is replaced by the named one.
[[nodiscard]] inline LogToFeaturesResult event_based_log_features(
    const EventLog& log, LogToFeaturesOptions options = {}) {
  options.variant = LogToFeaturesVariant::EVENT_BASED;
  return log_to_features(log, options);
}

[[nodiscard]] inline LogToFeaturesResult trace_based_log_features(
    const EventLog& log, LogToFeaturesOptions options = {}) {
  options.variant = LogToFeaturesVariant::TRACE_BASED;
  return log_to_features(log, options);
}

[[nodiscard]] inline LogToFeaturesResult temporal_log_features(
    const EventLog& log, LogToFeaturesOptions options = {}) {
  options.variant = LogToFeaturesVariant::TEMPORAL;
  return log_to_features(log, options);
}

using FeatureExtractionVariant = LogToFeaturesVariant;
using FeatureExtractionOptions = LogToFeaturesOptions;
using FeatureExtractionResult = LogToFeaturesResult;

}  // namespace minera
