#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "minera/event_data.hpp"
#include "minera/event_log.hpp"

namespace minera {

struct VariantStatisticsOptions {
  // Empty, "activity", and "concept:name" select Event::activity.
  std::string activity_key = "activity";
  std::size_t max_variants = 0;  // zero means return every variant
  // The LazyFrame variant on an XES upload's Polars copy (round IH): object
  // columns are String there, spelled as Python's str() spells each cell.
  bool xes_polars_strings = false;
};

struct VariantStatisticsEntry {
  std::vector<std::string> activities;
  std::uint64_t count = 0;
  double probability = 0.0;
};

struct VariantStatisticsResult {
  std::string activity_key;
  std::vector<VariantStatisticsEntry> variants;
};

[[nodiscard]] VariantStatisticsResult discover_variant_statistics(
    const EventLog& log, const VariantStatisticsOptions& options = {});

// An upload's variants as pm4py's get_variants counts them on its read_xes
// frame: each case is the frame's rows from its first row on, as many as the
// case has (frame_slice_cases), so an XES case whose <trace> elements repeat
// its name apart from each other counts other cases' rows (round BK, observed
// black-box). Any other log is counted as discover_variant_statistics does.
// A frame's key column passes pm4py's column check first
// (frame_activity_column_error, round BT).
[[nodiscard]] VariantStatisticsResult discover_variant_statistics_as_uploaded(
    const EventLog& log, const VariantStatisticsOptions& options = {});

// A Polars frame's variants as pm4py's get_variants counts them on a
// LazyFrame: rows sorted by case:concept:name and time:timestamp (the
// unstable pdqsort, a missing value first), each case's activities in that
// order (round FV, XES uploads with tied timestamps, observed black-box).
[[nodiscard]] VariantStatisticsResult discover_variant_statistics(
    const LazyEventTable& frame, const VariantStatisticsOptions& options = {});

[[nodiscard]] inline VariantStatisticsResult variant_statistics(
    const EventLog& log, const VariantStatisticsOptions& options = {}) {
  return discover_variant_statistics(log, options);
}

[[nodiscard]] const char* variant_statistics_variant_name() noexcept;

}  // namespace minera
