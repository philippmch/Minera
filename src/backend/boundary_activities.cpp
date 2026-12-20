#include "minera/activity_alias.hpp"
#include "minera/boundary_activities.hpp"
#include "reference_activity_selector.hpp"
#include "xes_frame_route_stats.hpp"
#include "xes_stream_cases.hpp"
#include "xes_stream_statistics.hpp"
#include "minera/frame_keys.hpp"
#include "minera/dataframe_validation.hpp"

#include <stdexcept>
#include <string_view>
#include <algorithm>

namespace minera {
namespace {

const std::string* activity_value(const Event& event, std::string_view key) {
  if (key.empty() || activity_alias_key(key) || key == "concept:name")
    return &event.activity;
  if (key == "timestamp" || key == "time:timestamp") return &event.timestamp;
  if (key == "resource" || key == "org:resource") return &event.resource;
  if (key == "lifecycle" || key == "lifecycle:transition")
    return &event.lifecycle;
  if (const auto* value = event.attribute(key)) return value;
  // A CSV's own header of a selected column (its source key; round BP).
  return reference_selected_field(event, key);
}

}  // namespace

namespace {

SortedBoundaryActivities sorted_counts(const BoundaryActivityCounts& counts) {
  SortedBoundaryActivities result(counts.begin(), counts.end());
  std::sort(result.begin(), result.end(), [](const auto& left, const auto& right) {
    if (left.second != right.second) return left.second > right.second;
    return left.first < right.first;
  });
  return result;
}

}  // namespace

const char* boundary_activities_variant_name(
    BoundaryActivitiesVariant variant) {
  switch (variant) {
    case BoundaryActivitiesVariant::kStart: return "START";
    case BoundaryActivitiesVariant::kEnd: return "END";
    case BoundaryActivitiesVariant::kBoth: return "BOTH";
  }
  throw std::invalid_argument("boundary activities: unknown variant");
}

BoundaryActivitiesResult discover_boundary_activities(
    const EventLog& log, const BoundaryActivitiesOptions& options) {
  BoundaryActivitiesResult result;
  result.variant = options.variant;
  if (options.variant != BoundaryActivitiesVariant::kStart &&
      options.variant != BoundaryActivitiesVariant::kEnd &&
      options.variant != BoundaryActivitiesVariant::kBoth) {
    throw std::invalid_argument("boundary activities: unknown variant");
  }
  const bool include_start = options.variant != BoundaryActivitiesVariant::kEnd;
  const bool include_end = options.variant != BoundaryActivitiesVariant::kStart;
  for (const auto& trace : log.traces) {
    if (trace.events.empty()) continue;
    if (include_start) {
      if (const auto* value = activity_value(trace.events.front(),
                                             options.activity_key))
        if (result.starts[*value]++ == 0) result.start_order.push_back(*value);
    }
    if (include_end) {
      if (const auto* value = activity_value(trace.events.back(),
                                             options.activity_key))
        if (result.ends[*value]++ == 0) result.end_order.push_back(*value);
    }
  }
  return result;
}

BoundaryActivitiesResult discover_boundary_activities_as_uploaded(
    const EventLog& log, const BoundaryActivitiesOptions& options) {
  // An XES upload's frame (round IH): the server ran pm4py's column checks;
  // each case's first and last activity follow read_xes' typed cells.
  if (detail::xes_upload_frame(log)) {
    const auto key = frame_times::activity_column(options.activity_key);
    // Only the two columns read are framed (round LV).
    const frame_times::Frame frame(log, {key, "case:concept:name"});
    if (frame.has(key)) {
      auto typed = detail::xes_frame_boundary(frame, "case:concept:name", key,
                                              options.variant != BoundaryActivitiesVariant::kEnd,
                                              options.variant != BoundaryActivitiesVariant::kStart);
      BoundaryActivitiesResult result;
      result.variant = options.variant;
      result.starts = std::move(typed.starts);
      result.ends = std::move(typed.ends);
      result.start_order = std::move(typed.start_order);
      result.end_order = std::move(typed.end_order);
      return result;
    }
  }
  // Round CW: the frame's case columns too (case:concept:name keys each
  // case by its id); a column the frame lacks fails pm4py's column check
  // (observed black-box on XES uploads, whose frame has only its own keys).
  if (log.dataframe_columns && !options.activity_key.empty() && !activity_alias_key(options.activity_key) &&
      options.activity_key != "concept:name") {
    const auto columns = frame_keys(log, FrameKeyScope::kDataFrame);
    if (!columns.contains(options.activity_key))
      throw std::invalid_argument("the specified activity column is not contained in the dataframe. Available columns: " +
                                  dataframe_available_columns({columns.begin(), columns.end()}));
  }
  if (const auto keyed = frame_keyed_activities(log, options.activity_key, FrameKeyScope::kDataFrame)) {
    if (const auto error = frame_activity_column_error(*keyed); !error.empty())
      throw std::invalid_argument(error);
    auto projected = options;
    projected.activity_key = "concept:name";
    return discover_boundary_activities(keyed->log, projected);
  }
  return discover_boundary_activities(log, options);
}

BoundaryActivityCounts get_start_activities(const EventLog& log,
                                            std::string activity_key) {
  BoundaryActivitiesOptions options;
  options.variant = BoundaryActivitiesVariant::kStart;
  options.activity_key = std::move(activity_key);
  return discover_boundary_activities(log, options).starts;
}

BoundaryActivityCounts get_end_activities(const EventLog& log,
                                          std::string activity_key) {
  BoundaryActivitiesOptions options;
  options.variant = BoundaryActivitiesVariant::kEnd;
  options.activity_key = std::move(activity_key);
  return discover_boundary_activities(log, options).ends;
}

SortedBoundaryActivities get_sorted_start_activities_list(
    const EventLog& log, std::string activity_key) {
  return sorted_counts(get_start_activities(log, std::move(activity_key)));
}

SortedBoundaryActivities get_sorted_end_activities_list(
    const EventLog& log, std::string activity_key) {
  return sorted_counts(get_end_activities(log, std::move(activity_key)));
}

const char* activity_position_summary_variant_name(
    ActivityPositionSummaryVariant variant) {
  switch (variant) {
    case ActivityPositionSummaryVariant::kPandas: return "PANDAS";
    case ActivityPositionSummaryVariant::kLog: return "LOG";
  }
  throw std::invalid_argument("activity position summary: unknown variant");
}

ActivityPositionSummary get_activity_position_summary(
    const EventLog& log, const ActivityPositionSummaryOptions& options) {
  if (options.variant != ActivityPositionSummaryVariant::kPandas &&
      options.variant != ActivityPositionSummaryVariant::kLog)
    throw std::invalid_argument("activity position summary: unknown variant");
  ActivityPositionSummary result;
  result.activity = options.activity;
  result.activity_key = options.activity_key;
  result.variant = options.variant;
  // Positions count every event of the case, also those without the key.
  std::map<std::uint64_t, std::size_t> index;
  for (const auto& trace : log.traces) {
    for (std::size_t position = 0; position < trace.events.size(); ++position) {
      const auto* value = activity_value(trace.events[position], options.activity_key);
      if (!value || *value != options.activity) continue;
      const auto [it, inserted] = index.emplace(position, result.positions.size());
      if (inserted) result.positions.push_back({position, 0});
      ++result.positions[it->second].second;
    }
  }
  if (options.variant == ActivityPositionSummaryVariant::kPandas)
    std::stable_sort(result.positions.begin(), result.positions.end(),
                     [](const auto& left, const auto& right) {
                       return left.second > right.second;
                     });
  return result;
}

// get_start_activities / get_end_activities on an XES upload's EventStream
// (round IM): each glued case's first and last event, skipped when it lacks
// the key (a case: key is absent from every event).
std::optional<BoundaryActivitiesResult> discover_boundary_activities_xes_stream(
    const EventLog& log, const BoundaryActivitiesOptions& options) {
  const auto stream = detail::xes_stream_log(log);
  if (!stream) return std::nullopt;
  const auto key = detail::xes_stream_key(options.activity_key, "activity", "concept:name");
  BoundaryActivitiesResult result;
  result.variant = options.variant;
  const auto count = [&](bool first, std::map<std::string, std::uint64_t>& out,
                         std::vector<std::string>& order) -> bool {
    detail::XesStreamDict<std::uint64_t> counts;
    for (const auto& rows : stream->cases) {
      if (rows.empty()) continue;
      const auto& row = stream->rows[first ? rows.front() : rows.back()];
      const auto cell = detail::xes_stream_event_cell(row, key);
      if (cell.state == LegacyDeclareCell::State::kAbsent) continue;
      if (cell.state != LegacyDeclareCell::State::kValue) return false;
      ++counts.at(detail::xes_stream_object_key(cell.value, &row.event), cell.value);
    }
    for (std::size_t i = 0; i < counts.values.size(); ++i) {
      const auto [it, fresh] = out.try_emplace(counts.names[i], 0);
      if (fresh) order.push_back(counts.names[i]);
      it->second += counts.values[i];
    }
    return true;
  };
  if (options.variant != BoundaryActivitiesVariant::kEnd && !count(true, result.starts, result.start_order))
    return std::nullopt;
  if (options.variant != BoundaryActivitiesVariant::kStart && !count(false, result.ends, result.end_order))
    return std::nullopt;
  return result;
}

}  // namespace minera
