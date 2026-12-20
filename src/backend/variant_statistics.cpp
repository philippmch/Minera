#include "minera/activity_alias.hpp"
#include "minera/variant_statistics.hpp"
#include "reference_activity_selector.hpp"

#include "frame_cells.hpp"
#include "minera/frame_keys.hpp"
#include "minera/timestamp.hpp"
#include "polars_case_rows.hpp"
#include "polars_sort.hpp"
#include "xes_frame_route_stats.hpp"
#include "xes_stream_cases.hpp"
#include "xes_stream_statistics.hpp"

#include <algorithm>
#include <numeric>
#include <optional>
#include <map>
#include <stdexcept>
#include <string_view>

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

VariantStatisticsResult ranked_variants(std::map<std::vector<std::string>, std::uint64_t> counts,
                                        const VariantStatisticsOptions& options) {
  std::vector<VariantStatisticsEntry> entries;
  entries.reserve(counts.size());
  for (auto& [activities, count] : counts)
    entries.push_back({std::move(activities), count, 0.0});
  std::sort(entries.begin(), entries.end(), [](const auto& left, const auto& right) {
    if (left.count != right.count) return left.count > right.count;
    return left.activities > right.activities;
  });
  std::uint64_t total = 0;
  for (const auto& entry : entries) total += entry.count;
  if (options.max_variants != 0 && entries.size() > options.max_variants)
    entries.resize(options.max_variants);
  if (total != 0) {
    for (auto& entry : entries)
      entry.probability = static_cast<double>(entry.count) /
                          static_cast<double>(total);
  }
  return {options.activity_key, std::move(entries)};
}

bool numeric_dtype(std::string_view kind) {
  return kind.rfind("int", 0) == 0 || kind.rfind("uint", 0) == 0 || kind.rfind("float", 0) == 0 ||
         kind.rfind("Int", 0) == 0 || kind.rfind("UInt", 0) == 0 || kind.rfind("Float", 0) == 0;
}

bool text_dtype(std::string_view kind) {
  return kind == "str" || kind == "object" || kind == "string" || kind == "String";
}

}  // namespace

const char* variant_statistics_variant_name() noexcept { return "CLASSIC"; }

VariantStatisticsResult discover_variant_statistics(
    const EventLog& log, const VariantStatisticsOptions& options) {
  std::map<std::vector<std::string>, std::uint64_t> counts;
  for (const auto& trace : log.traces) {
    std::vector<std::string> activities;
    activities.reserve(trace.events.size());
    for (const auto& event : trace.events) {
      const auto* value = activity_value(event, options.activity_key);
      if (!value)
        throw std::invalid_argument(
            "variant statistics: event is missing activity attribute '" +
            options.activity_key + "'");
      activities.push_back(*value);
    }
    ++counts[std::move(activities)];
  }
  return ranked_variants(std::move(counts), options);
}

namespace detail {

// pm4py's Polars variants (pandas_numpy_variants_apply_polars): the frame
// sorted by case and timestamp, grouped by case in that order.
PolarsCaseRows polars_case_rows(const LazyEventTable& frame, const std::string& key, bool xes_polars_strings) {
  PolarsCaseRows out;
  auto& table = out.table;
  table = frame.materialize();
  const std::string activity_column =
      key.empty() || activity_alias_key(key) || key == "concept:name" ? "concept:name" : key;
  const auto column_of = [&](const std::string& name) {
    const auto found = std::find(table.columns.begin(), table.columns.end(), name);
    if (found == table.columns.end())
      throw std::invalid_argument("variant statistics: the frame has no column '" + name + "'");
    return static_cast<std::size_t>(found - table.columns.begin());
  };
  const auto case_at = column_of("case:concept:name");
  const auto time_at = column_of("time:timestamp");
  const auto activity_at = column_of(activity_column);
  // An XES upload's Polars copy reads an object column (mixed kinds) as
  // String, each cell spelled by Python's str() (round IH).
  if (xes_polars_strings)
    for (const auto at : {case_at, activity_at}) {
      std::vector<python::Scalar> cells;
      for (const auto& row : table.rows)
        cells.push_back(frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, table.columns[at]));
      const auto column = frame_key_column(std::move(cells));
      if (column.dtype != FrameKeyDtype::kObject) continue;
      if (at == activity_at) out.activity_text = true;
      for (std::size_t row = 0; row < table.rows.size(); ++row)
        if (!frame_key_missing(column.cells[row]) && at < table.rows[row].size() && table.rows[row][at])
          table.rows[row][at]->value = python::str(column.cells[row]);
    }
  const auto dtype = [&](std::size_t at) {
    return at < table.dtypes.size() ? table.dtypes[at] : std::string();
  };
  const bool case_numeric = numeric_dtype(dtype(case_at));
  const bool time_text = text_dtype(dtype(time_at));
  struct Key {
    std::optional<std::string> case_text;
    double case_number = 0;
    std::optional<std::string> time_text;
    std::optional<ParsedExactTimestamp> time;
  };
  const auto present = [](const std::optional<EventAttribute>& cell) { return cell && !cell->is_null; };
  std::vector<Key> keys(table.rows.size());
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    const auto& cells = table.rows[row];
    // pm4py checks the frame's case and activity columns for missing values
    // before it sorts (check_pandas_dataframe_columns).
    if (!present(cells[case_at]))
      throw std::invalid_argument("the case ID column should not contain any empty value.");
    if (!present(cells[activity_at]))
      throw std::invalid_argument("the activity column should not contain any empty value.");
    keys[row].case_text = cells[case_at]->value;
    if (case_numeric) {
      try { keys[row].case_number = std::stod(cells[case_at]->value); } catch (const std::exception&) {}
    }
    if (present(cells[time_at])) {
      keys[row].time_text = cells[time_at]->value;
      if (!time_text) keys[row].time = parse_timestamp_exact(cells[time_at]->value);
    }
  }
  const auto same_case = [&](std::size_t a, std::size_t b) {
    return case_numeric ? keys[a].case_number == keys[b].case_number : *keys[a].case_text == *keys[b].case_text;
  };
  std::vector<std::size_t> order(table.rows.size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  polars_sort::sort_by_keys(order, [&](std::size_t a, std::size_t b) {
    const auto& lhs = keys[a];
    const auto& rhs = keys[b];
    if (!same_case(a, b))
      return case_numeric ? lhs.case_number < rhs.case_number : *lhs.case_text < *rhs.case_text;
    if (time_text || !lhs.time || !rhs.time) {
      const auto& x = time_text || lhs.time ? lhs.time_text : std::optional<std::string>();
      const auto& y = time_text || rhs.time ? rhs.time_text : std::optional<std::string>();
      if (!x || !y) return !x && y;
      return *x < *y;
    }
    if (lhs.time->seconds != rhs.time->seconds) return lhs.time->seconds < rhs.time->seconds;
    return lhs.time->nanoseconds < rhs.time->nanoseconds;
  }, dtype(case_at), dtype(time_at));
  for (std::size_t at = 0; at < order.size();) {
    std::size_t end = at + 1;
    while (end < order.size() && same_case(order[at], order[end])) ++end;
    out.cases.emplace_back(order.begin() + static_cast<std::ptrdiff_t>(at), order.begin() + static_cast<std::ptrdiff_t>(end));
    at = end;
  }
  out.activity_at = activity_at;
  return out;
}

}  // namespace detail

VariantStatisticsResult discover_variant_statistics(
    const LazyEventTable& frame, const VariantStatisticsOptions& options) {
  const auto rows = detail::polars_case_rows(frame, options.activity_key, options.xes_polars_strings);
  std::map<std::vector<std::string>, std::uint64_t> counts;
  for (const auto& members : rows.cases) {
    std::vector<std::string> activities;
    activities.reserve(members.size());
    for (const auto row : members) activities.push_back(rows.table.rows[row][rows.activity_at]->value);
    ++counts[std::move(activities)];
  }
  return ranked_variants(std::move(counts), options);
}

VariantStatisticsResult discover_variant_statistics_as_uploaded(
    const EventLog& log, const VariantStatisticsOptions& options) {
  // An XES upload's frame (round IH): the server ran pm4py's column checks;
  // the variants are np.unique's slices of read_xes' typed cells.
  if (detail::xes_upload_frame(log)) {
    const auto key = frame_times::activity_column(options.activity_key);
    // Only the two columns read are framed (round LV).
    const frame_times::Frame frame(log, {key, "case:concept:name"});
    if (frame.has(key)) {
      std::map<std::vector<std::string>, std::uint64_t> counts;
      for (auto& [activities, count] : detail::xes_frame_variants(frame, "case:concept:name", key))
        counts[std::move(activities)] += count;
      auto result = ranked_variants(std::move(counts), options);
      result.activity_key = options.activity_key;
      return result;
    }
  }
  // pm4py.get_variants checks the key column of the frame first, then reads
  // its cells, the upload's own case column too (round BT), and a CSV
  // upload's case: columns, which format_dataframe's frame holds as columns
  // like any other (round II, observed black-box).
  if (const auto keyed = frame_keyed_activities(log, options.activity_key, FrameKeyScope::kDataFrame)) {
    if (const auto error = frame_activity_column_error(*keyed); !error.empty())
      throw std::invalid_argument(error);
    auto projected = options;
    projected.activity_key = "concept:name";
    auto result = discover_variant_statistics_as_uploaded(keyed->log, projected);
    result.activity_key = options.activity_key;
    return result;
  }
  if (!log.dataframe_columns || log.dataframe_columns->csv_text)
    return discover_variant_statistics(log, options);
  return discover_variant_statistics(frame_slice_cases(log), options);
}

// get_variants on an XES upload's EventStream (round IM): each glued case's
// tuple of activity objects in stream order (KeyError for an event without
// the key), tuples equal in Python counted as one variant named by the
// first case's objects.
std::optional<VariantStatisticsResult> discover_variant_statistics_xes_stream(
    const EventLog& log, const VariantStatisticsOptions& options) {
  const auto stream = detail::xes_stream_log(log);
  if (!stream) return std::nullopt;
  const auto key = detail::xes_stream_key(options.activity_key, "activity", "concept:name");
  std::map<std::vector<std::string>, std::size_t> index;
  std::vector<std::pair<std::vector<std::string>, std::uint64_t>> variants;
  for (const auto& rows : stream->cases) {
    std::vector<std::string> identity, names;
    for (const auto at : rows) {
      const auto& row = stream->rows[at];
      const auto cell = detail::xes_stream_event_cell(row, key);
      if (cell.state == LegacyDeclareCell::State::kAbsent) throw std::invalid_argument(detail::xes_batch_key_error(key));
      if (cell.state != LegacyDeclareCell::State::kValue) return std::nullopt;
      identity.push_back(detail::xes_stream_object_key(cell.value, &row.event));
      names.push_back(python::str(cell.value));
    }
    const auto [it, fresh] = index.try_emplace(std::move(identity), variants.size());
    if (fresh) variants.emplace_back(std::move(names), 0);
    ++variants[it->second].second;
  }
  std::map<std::vector<std::string>, std::uint64_t> counts;
  for (auto& [names, count] : variants) counts[std::move(names)] += count;
  auto result = ranked_variants(std::move(counts), options);
  result.activity_key = options.activity_key;
  return result;
}

}  // namespace minera
