#include "minera/temporal_profile.hpp"
#include "minera/activity_alias.hpp"

#include <algorithm>
#include <atomic>
#include <memory>
#include <exception>
#include <mutex>
#include <thread>
#include <cctype>
#include <charconv>
#include <cmath>
#include <deque>
#include <initializer_list>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <stdexcept>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

#include "minera/cancellation.hpp"
#include "minera/log_conversion.hpp"
#include "minera/timestamp.hpp"
#include "business_hours.hpp"
#include "parallel_parts.hpp"
#include "temporal_conformance_detail.hpp"
#include "exact_stdev.hpp"
#include "dataframe_frame_in_place.hpp"
#include "frame_cells.hpp"
#include "frame_temporal_profile.hpp"
#include "frame_times.hpp"
#include "log_reads.hpp"
#include "polars_sort.hpp"
#include "xes_frame_checks.hpp"
#include "xes_frame_activity.hpp"

namespace minera {
namespace detail {
namespace {
std::atomic<std::size_t> g_temporal_conformance_traces_per_thread{kTemporalConformanceTracesPerThread};
}  // namespace

std::size_t temporal_conformance_traces_per_thread() noexcept {
  return g_temporal_conformance_traces_per_thread.load(std::memory_order_relaxed);
}

namespace {
std::atomic<std::uint64_t> g_temporal_long_profile_pairs{TemporalLongCases{}.profile_pairs};
std::atomic<std::size_t> g_temporal_long_check_events{TemporalLongCases{}.check_events};
}  // namespace

TemporalLongCases temporal_long_cases() noexcept {
  return {g_temporal_long_profile_pairs.load(std::memory_order_relaxed),
          g_temporal_long_check_events.load(std::memory_order_relaxed)};
}

void set_temporal_long_cases(TemporalLongCases limits) noexcept {
  g_temporal_long_profile_pairs.store(limits.profile_pairs, std::memory_order_relaxed);
  g_temporal_long_check_events.store(limits.check_events, std::memory_order_relaxed);
}

void set_temporal_conformance_traces_per_thread(std::size_t traces) noexcept {
  g_temporal_conformance_traces_per_thread.store(traces == 0 ? 1 : traces, std::memory_order_relaxed);
}
}  // namespace detail

namespace {

constexpr double kWeekSeconds = 7.0 * 86400.0;

std::vector<BusinessHourSlot> default_slots() {
  std::vector<BusinessHourSlot> slots;
  slots.reserve(5);
  for (int day = 0; day < 5; ++day) {
    const double start = day * 86400.0 + 7.0 * 3600.0;
    slots.push_back({start, start + 10.0 * 3600.0});
  }
  return slots;
}

std::vector<BusinessHourSlot> normalized_slots(
    const TemporalProfileOptions& options) {
  auto slots = !options.business_hour_slots_explicit &&
                       options.business_hour_slots.empty()
                   ? default_slots()
                   : options.business_hour_slots;
  for (const auto& slot : slots) {
    if (!std::isfinite(slot.start_seconds) || !std::isfinite(slot.end_seconds) ||
        slot.start_seconds < 0.0 || slot.end_seconds > kWeekSeconds ||
        slot.start_seconds >= slot.end_seconds) {
      throw std::invalid_argument(
          "temporal profile: business-hour slots must satisfy 0 <= start < end <= 604800");
    }
  }
  std::sort(slots.begin(), slots.end(), [](const auto& lhs, const auto& rhs) {
    if (lhs.start_seconds != rhs.start_seconds) {
      return lhs.start_seconds < rhs.start_seconds;
    }
    return lhs.end_seconds < rhs.end_seconds;
  });
  std::vector<BusinessHourSlot> merged;
  for (const auto& slot : slots) {
    if (!merged.empty() && merged.back().end_seconds >= slot.start_seconds - 1.0) {
      merged.back().end_seconds = std::max(merged.back().end_seconds,
                                            slot.end_seconds);
    } else {
      merged.push_back(slot);
    }
  }
  return merged;
}

const std::string& configured_attribute(const std::string& primary,
                                        const std::string& alias) {
  return primary.empty() ? alias : primary;
}

std::optional<double> local_wall_instant(std::string_view text);

const std::string* first_class_value(
    const std::string& value, FirstClassAttributeState state) {
  if (state == FirstClassAttributeState::kNull) return nullptr;
  if (state != FirstClassAttributeState::kMissing || !value.empty())
    return &value;
  return nullptr;
}

bool matches_source(std::string_view source_key, std::string_view selector) {
  return !source_key.empty() && source_key == selector;
}

const std::string* selected_event_value(const Event& event,
                                        std::string_view key,
                                        std::string_view role) {
  // Round KB: an attribute named `activity` is read under that key (pm4py
  // has no alias; Minera's default reads concept:name where none is).
  if (role == "activity" && key == "activity")
    for (const auto& attribute : event.attributes)
      if (attribute.key == "activity") return attribute.is_null ? nullptr : &attribute.value;
  if (role == "activity" &&
      (key.empty() || activity_alias_key(key) || key == "concept:name" ||
       matches_source(event.activity_source_key, key))) {
    if (const auto* value =
            first_class_value(event.activity, event.activity_state))
      return value;
    if (event.activity_state != FirstClassAttributeState::kNull &&
        event.activity_attribute && !event.activity_attribute->is_null &&
        (key.empty() || key == event.activity_attribute->key ||
         matches_source(event.activity_source_key, key)))
      return &event.activity_attribute->value;
  }
  if (role == "timestamp" &&
      (key.empty() || key == "timestamp" || key == "time:timestamp" ||
       matches_source(event.timestamp_source_key, key))) {
    if (const auto* value =
            first_class_value(event.timestamp, event.timestamp_state))
      return value;
    if (event.timestamp_state != FirstClassAttributeState::kNull &&
        event.timestamp_attribute && !event.timestamp_attribute->is_null &&
        (key.empty() || key == event.timestamp_attribute->key ||
         matches_source(event.timestamp_source_key, key)))
      return &event.timestamp_attribute->value;
  }
  if (const auto* value = event.attribute(key)) return value;
  // The resource and lifecycle fields are first-class too: a log read from
  // a file keeps org:resource and lifecycle:transition there, not among the
  // attributes, and pm4py reads them as any other key (round BK).
  const auto first_class = [&](std::string_view canonical, const std::string& value,
                               FirstClassAttributeState state, std::string_view source_key,
                               const std::optional<EventAttribute>& attribute) -> const std::string* {
    if (key != canonical && !matches_source(source_key, key) && !(attribute && attribute->key == key))
      return nullptr;
    if (state == FirstClassAttributeState::kNull) return nullptr;
    if (const auto* selected = first_class_value(value, state)) return selected;
    if (attribute && !attribute->is_null) return &attribute->value;
    return nullptr;
  };
  if (const auto* value = first_class("org:resource", event.resource, event.resource_state,
                                      event.resource_source_key, event.resource_attribute))
    return value;
  return first_class("lifecycle:transition", event.lifecycle, event.lifecycle_state,
                     event.lifecycle_source_key, event.lifecycle_attribute);
}

std::optional<std::string> event_activity(
    const Event& event, const TemporalProfileOptions& options) {
  const auto* value = selected_event_value(
      event, options.activity_attribute, "activity");
  if (value != nullptr) return *value;
  if (options.strict_attributes) {
    throw std::invalid_argument(
        "temporal profile: selected activity attribute is missing");
  }
  return std::nullopt;
}

// `python_epoch`: the instant as pm4py's EventLog algorithms read it,
// Timestamp.timestamp() (rounded to the microsecond: a CSV cell with
// nanosecond digits keeps them in the frame's log; round BQ, observed
// black-box); else the parsed seconds.
std::optional<double> event_instant(const Event& event,
                                    const std::string& primary,
                                    const std::string& alias,
                                    bool strict_attributes,
                                    bool python_epoch = false) {
  const auto& attribute_name = configured_attribute(primary, alias);
  const auto* value = selected_event_value(event, attribute_name, "timestamp");
  if (value == nullptr) {
    if (strict_attributes) {
      throw std::invalid_argument(
          "temporal profile: selected timestamp attribute is missing");
    }
    return std::nullopt;
  }
  auto instant = parse_timestamp(*value);
  if (!instant && strict_attributes) {
    throw std::invalid_argument(
        "temporal profile: selected timestamp attribute is invalid");
  }
  if (instant && python_epoch)
    if (const auto exact = parse_timestamp_exact(*value); exact && exact->nanoseconds % 1000 != 0)
      instant = frame_times::epoch_seconds(*exact);
  return instant;
}

// `utc_clock` (round FL): a CSV upload, whose frame holds UTC Timestamps
// (an offset is converted), so pm4py's BusinessHours reads the UTC clock
// there, in the DataFrame and in the converted EventLog alike (observed
// black-box, fl t4/c1.csv); else the text's own wall clock (an XES file
// read by pm4py keeps it).
std::optional<double> event_local_instant(const Event& event,
                                          const std::string& primary,
                                          const std::string& alias,
                                          bool strict_attributes,
                                          bool utc_clock = false) {
  const auto& attribute_name = configured_attribute(primary, alias);
  const auto* value = selected_event_value(event, attribute_name, "timestamp");
  if (value == nullptr) {
    if (strict_attributes) {
      throw std::invalid_argument(
          "temporal profile: selected timestamp attribute is missing");
    }
    return std::nullopt;
  }
  std::optional<double> instant;
  if (!utc_clock) {
    instant = local_wall_instant(*value);
  } else if (const auto micros = parse_timestamp_microseconds(*value)) {
    instant = detail::epoch_seconds_from_microseconds(*micros);
  }
  if (!instant && strict_attributes) {
    throw std::invalid_argument(
        "temporal profile: selected timestamp attribute is invalid");
  }
  return instant;
}

// Business-hour semantics follow the wall-clock treatment: timezone
// offsets are validated but ignored when selecting the weekday and clock
// time. Ordinary durations continue to use the absolute UTC instants above.
std::optional<double> local_wall_instant(std::string_view text) {
  // Round FL: the wall clock in whole microseconds, floored, as pm4py's
  // BusinessHours reads a Timestamp with nanoseconds (a CSV or XES time
  // with more than six fraction digits; rounding the epoch double moved
  // .1234567 up to .123457).
  const auto micros = detail::local_wall_timestamp_microseconds(text);
  if (!micros) return std::nullopt;
  return detail::epoch_seconds_from_microseconds(*micros);
}

// pm4py's BusinessHours on microsecond wall clocks
// (detail::business_elapsed_seconds_microseconds); an epoch double holds its
// microsecond exactly enough for rounding to recover it (review AY1).
double business_elapsed(double source, double target,
                        const std::vector<BusinessHourSlot>& slots) {
  return detail::business_elapsed_seconds_microseconds(std::llround(source * 1e6),
                                                       std::llround(target * 1e6), slots);
}

double elapsed_between(double source, double target,
                       double source_local, double target_local,
                       const TemporalProfileOptions& options,
                       const std::vector<BusinessHourSlot>* slots) {
  if (!options.use_business_hours) return target - source;
  return business_elapsed(source_local, target_local, *slots);
}

void validate_slots(const TemporalProfileOptions& options) {
  if (options.use_business_hours) (void)normalized_slots(options);
}

using ProfileLookup =
    std::map<std::pair<std::string, std::string>,
             const TemporalProfileEntry*>;

ProfileLookup build_profile_lookup(const TemporalProfile& profile) {
  ProfileLookup lookup;
  for (const auto& entry : profile.entries) {
    if (entry.count == 0 || !std::isfinite(entry.mean_seconds) ||
        entry.mean_seconds < 0.0 ||
        !std::isfinite(entry.standard_deviation_seconds) ||
        entry.standard_deviation_seconds < 0.0) {
      throw std::invalid_argument(
          "temporal profile: count must be positive and timing statistics must be finite and non-negative");
    }
    if (!lookup
             .emplace(std::make_pair(entry.source, entry.target), &entry)
             .second) {
      throw std::invalid_argument(
          "temporal profile: duplicate source/target profile entry");
    }
  }
  return lookup;
}

// pm4py's EventLog temporal profile takes a pair's mean and deviation with
// statistics.mean and statistics.stdev over the epoch-second durations:
// exact sums rounded once (round BI, observed black-box; a running Welford
// mean was a few ulps off in most profiles).
using Aggregate = detail::ExactMoments;

struct TemporalTableColumns {
  std::size_t case_id = 0;
  std::size_t activity = 0;
  std::size_t source_timestamp = 0;
  std::size_t target_timestamp = 0;
};

std::optional<std::size_t> exact_table_column(const EventTable& table,
                                              std::string_view name) {
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  return static_cast<std::size_t>(found - table.columns.begin());
}

std::optional<std::size_t> temporal_table_column(
    const EventTable& table, std::string_view selector,
    FirstClassAttributeRole role,
    std::initializer_list<std::string_view> aliases) {
  if (const auto exact = exact_table_column(table, selector)) return exact;
  for (std::size_t index = 0; index < table.columns.size(); ++index) {
    for (const auto& row : table.rows) {
      if (index < row.size() && row[index] &&
          row[index]->first_class_role == role &&
          row[index]->first_class_source_key == selector) {
        return index;
      }
    }
  }
  const bool canonical = std::any_of(
      aliases.begin(), aliases.end(),
      [&](std::string_view alias) { return alias == selector; });
  if (!canonical) return std::nullopt;
  for (const auto alias : aliases) {
    if (const auto exact = exact_table_column(table, alias)) return exact;
  }
  for (std::size_t index = 0; index < table.columns.size(); ++index) {
    for (const auto& row : table.rows) {
      if (index < row.size() && row[index] &&
          row[index]->first_class_role == role) {
        return index;
      }
    }
  }
  return std::nullopt;
}

std::string source_timestamp_key(const TemporalProfileOptions& options) {
  const auto& configured = configured_attribute(
      options.source_timestamp_attribute,
      options.source_completion_timestamp_attribute);
  return configured.empty() ? "time:timestamp" : configured;
}

std::string target_timestamp_key(const TemporalProfileOptions& options) {
  const auto& configured = configured_attribute(
      options.target_timestamp_attribute,
      options.target_start_timestamp_attribute);
  // The target column is independent from the source/completion selector.
  // When only the source is customized, tabular adapters still use their
  // canonical timestamp column for the target/start side.
  return configured.empty() ? "time:timestamp" : configured;
}

TemporalTableColumns temporal_table_columns(
    const EventTable& table, const TemporalProfileOptions& options) {
  if (options.activity_attribute.empty() || options.case_id_attribute.empty()) {
    throw std::invalid_argument(
        "temporal profile: activity and case-id attributes must not be empty");
  }
  table.validate();
  const auto case_id = temporal_table_column(
      table, options.case_id_attribute, FirstClassAttributeRole::kCaseId,
      {"case_id", "case:id", "case:concept:name", "concept:name"});
  const auto activity = temporal_table_column(
      table, options.activity_attribute, FirstClassAttributeRole::kActivity,
      {"activity", "concept:name"});
  const auto source = temporal_table_column(
      table, source_timestamp_key(options),
      FirstClassAttributeRole::kTimestamp,
      {"timestamp", "time:timestamp"});
  auto target = temporal_table_column(
      table, target_timestamp_key(options),
      FirstClassAttributeRole::kTimestamp,
      {"timestamp", "time:timestamp"});
  // pm4py's DataFrame algorithms take the completion column as the start
  // when the frame has no start column (an XES upload whose events all lack
  // it, say); a missing completion column raises (round BL, observed
  // black-box).
  if (!target) target = source;
  if (!case_id || !activity || !source || !target) {
    throw std::invalid_argument(
        "temporal profile: selected dataframe column is missing");
  }
  return {*case_id, *activity, *source, *target};
}

const std::string* table_value(const EventTable::Row& row, std::size_t column) {
  if (column >= row.size() || !row[column] || row[column]->is_null) return nullptr;
  return &row[column]->value;
}

using PairRanks = std::vector<std::vector<std::int64_t>>;

std::int64_t row_order(const EventTable::Row& row, std::size_t column) {
  std::int64_t value = 0;
  if (const auto* cell = table_value(row, column)) std::from_chars(cell->data(), cell->data() + cell->size(), value);
  return value;
}

// The upload's timestamp column, which format_dataframe copies over
// "time:timestamp" (round BL, observed black-box): the column whose cells
// carry the timestamp role, else "time:timestamp" or "timestamp".
std::optional<std::size_t> upload_timestamp_column(const EventTable& table) {
  for (std::size_t index = 0; index < table.columns.size(); ++index)
    for (const auto& row : table.rows)
      if (index < row.size() && row[index] && row[index]->first_class_role == FirstClassAttributeRole::kTimestamp)
        return index;
  return temporal_table_column(table, "time:timestamp", FirstClassAttributeRole::kTimestamp,
                               {"timestamp", "time:timestamp"});
}

struct TemporalTableEvent {
  std::string case_id;
  std::string activity;
  // The completion (source) timestamp; none when the cell is missing (NaT).
  std::optional<std::string> source_timestamp;
  // The start (target) timestamp; none when the cell is missing (NaT).
  std::optional<std::string> target_timestamp;
  double source_instant = 0.0;
  double target_instant = 0.0;
  std::optional<ParsedExactTimestamp> source_exact, target_exact;
  std::size_t row_index = 0;
  // The row's "@@index" (or its frame position within the case).
  std::int64_t rank = 0;
  // The row's format_dataframe timestamp, on a CSV upload's rows.
  std::optional<ParsedExactTimestamp> frame_exact;
  double frame_instant = 0.0;
  // The row's position after Polars' sort (polars_partial_order_table).
  std::int64_t order = 0;
};

// The hidden column that carries each row's position after Polars' sort.
constexpr const char* kPolarsPosition = "__minera_polars_position";

// The table's rows as a log for pm4py's DataFrame algorithms: cases by
// sorted id, each case's rows sorted by the target (start) timestamp, then
// the source (completion) one, then the row. A missing cell is NaN or NaT
// there and never raises (round BL, observed black-box): a row without an
// activity drops out of the groups, a row whose start is NaT sorts last and
// pairs only as a source (so never without an "@@index"), one whose
// completion is NaT sorts after equal starts and pairs only as a target. `first_rows`, when given, receives each
// case's first row in the table (rows that drop out included); `ranks`, when
// given, each kept row's "@@index" per case when the pairs follow it (left
// empty when the sorted position decides). The rows without a case form one
// more case, after the others (pm4py pairs rows by merging the frame with
// itself on the case column, where NaN meets NaN; round BL, observed
// black-box), except on a CSV upload's rows, where format_dataframe drops
// the rows without a case or an activity.
// Round HN: a listener for the pairs pandas' groupby factorizes, as (source
// row, target row) of the frame, set while temporal_profile_xes_frame_labels
// names the classes of equal objects; with it a row without an activity
// pairs too (its partner still counts in the column's factorization).
thread_local const std::function<void(std::size_t, std::size_t)>* g_frame_pair_listener = nullptr;
const std::string kListenedGap = "\x1fminera:listened gap";

EventLog temporal_table_to_log(const EventTable& table,
                               const TemporalProfileOptions& options,
                               std::vector<std::size_t>* first_rows = nullptr,
                               PairRanks* ranks = nullptr, PairRanks* orders = nullptr) {
  const auto columns = temporal_table_columns(table, options);
  const auto order_column = std::find(table.columns.begin(), table.columns.end(), kPolarsPosition);
  const bool has_order = order_column != table.columns.end();
  // pd.to_datetime reads an empty cell as NaT, as a missing one.
  const auto timestamp_value = [](const EventTable::Row& row, std::size_t column) {
    const auto* value = table_value(row, column);
    return value && value->empty() ? nullptr : value;
  };
  // The pair order: on a CSV upload's rows (file order), format_dataframe's:
  // the rows with a timestamp, each case's by that timestamp, then file
  // order (format_dataframe overwrites a CSV's own "@@index" column; round
  // BM, observed black-box); else the table's own "@@index" column.
  const auto index_column = std::find(table.columns.begin(), table.columns.end(), "@@index");
  const auto frame_timestamp = options.frame_index_rows ? upload_timestamp_column(table) : std::nullopt;
  const bool own_index = index_column != table.columns.end() && !frame_timestamp;
  bool ranked = own_index || frame_timestamp.has_value();
  const bool split = columns.source_timestamp != columns.target_timestamp;
  // (no case, id): the rows without a case last.
  using CaseKey = std::pair<bool, std::string>;
  std::map<CaseKey, std::vector<TemporalTableEvent>> grouped;
  std::map<CaseKey, std::size_t> first_row;
  for (std::size_t row_index = 0; row_index < table.rows.size(); ++row_index) {
    const auto& row = table.rows[row_index];
    const auto* case_id = table_value(row, columns.case_id);
    if (case_id == nullptr && frame_timestamp) continue;
    const CaseKey key{case_id == nullptr, case_id ? *case_id : std::string()};
    const auto* activity = table_value(row, columns.activity);
    if (frame_timestamp && activity == nullptr) continue;
    if (activity == nullptr && g_frame_pair_listener && !frame_timestamp) activity = &kListenedGap;
    std::int64_t rank = 0;
    std::optional<ParsedExactTimestamp> frame_exact;
    double frame_instant = 0.0;
    if (frame_timestamp) {
      // format_dataframe drops a row without a timestamp.
      const auto* value = timestamp_value(row, *frame_timestamp);
      const auto instant = value ? parse_timestamp(*value) : std::nullopt;
      if (!instant) continue;
      frame_instant = *instant;
      frame_exact = parse_timestamp_exact(*value);
    } else if (own_index) {
      const auto* cell = table_value(row, static_cast<std::size_t>(index_column - table.columns.begin()));
      const auto [end, error] = cell ? std::from_chars(cell->data(), cell->data() + cell->size(), rank)
                                     : std::from_chars_result{nullptr, std::errc::invalid_argument};
      if (!cell || error != std::errc{} || end != cell->data() + cell->size()) ranked = false;
    }
    first_row.emplace(key, row_index);
    grouped.try_emplace(key);
    const auto* source = timestamp_value(row, columns.source_timestamp);
    const auto* target = timestamp_value(row, columns.target_timestamp);
    if (activity == nullptr || (!split && source == nullptr)) continue;
    const auto target_instant = target ? parse_timestamp(*target) : std::nullopt;
    const auto source_instant = source ? parse_timestamp(*source) : std::nullopt;
    if ((target && !target_instant) || (source && !source_instant)) {
      if (options.strict_attributes) {
        throw std::invalid_argument(
            "temporal profile: selected dataframe timestamp is invalid");
      }
      continue;
    }
    grouped[key].push_back({key.second, *activity,
                                 source ? std::optional<std::string>(*source) : std::nullopt,
                                 target ? std::optional<std::string>(*target) : std::nullopt,
                                 source_instant.value_or(0.0), target_instant.value_or(0.0),
                                 source ? parse_timestamp_exact(*source) : std::nullopt,
                                 target ? parse_timestamp_exact(*target) : std::nullopt, row_index, rank,
                                 frame_exact, frame_instant,
                                 has_order ? row_order(row, static_cast<std::size_t>(order_column - table.columns.begin())) : 0});
  }
  if (frame_timestamp) {
    // Each case's frame positions (the cases' blocks keep their relative
    // order, so the position within a case serves as the "@@index").
    for (auto& [case_id, events] : grouped) {
      const bool exact = std::all_of(events.begin(), events.end(),
                                     [](const TemporalTableEvent& event) { return event.frame_exact.has_value(); });
      std::vector<std::size_t> order(events.size());
      std::iota(order.begin(), order.end(), std::size_t{0});
      std::stable_sort(order.begin(), order.end(), [&](std::size_t left, std::size_t right) {
        const auto& l = events[left];
        const auto& r = events[right];
        if (exact)
          return std::tie(l.frame_exact->seconds, l.frame_exact->nanoseconds, l.row_index) <
                 std::tie(r.frame_exact->seconds, r.frame_exact->nanoseconds, r.row_index);
        return std::tie(l.frame_instant, l.row_index) < std::tie(r.frame_instant, r.row_index);
      });
      for (std::size_t position = 0; position < order.size(); ++position)
        events[order[position]].rank = static_cast<std::int64_t>(position);
    }
    // The frame is sorted by case: its cases' first rows are in id order.
    std::size_t position = 0;
    for (auto& [case_id, first] : first_row) first = position++;
  }

  EventLog log;
  log.traces.reserve(grouped.size());
  for (auto& [key, events] : grouped) {
    const auto& case_id = key.second;
    const bool exact = std::all_of(events.begin(), events.end(), [](const TemporalTableEvent& event) {
      return (event.target_exact || !event.target_timestamp) && (event.source_exact || !event.source_timestamp);
    });
    // Ties keep the frame's row order (format_dataframe's on a CSV upload).
    const auto row_of = [&](const TemporalTableEvent& event) {
      return frame_timestamp ? static_cast<std::int64_t>(event.rank) : static_cast<std::int64_t>(event.row_index);
    };
    std::stable_sort(events.begin(), events.end(),
                     [&](const TemporalTableEvent& left, const TemporalTableEvent& right) {
                       // NaT sorts last (pandas' na_position).
                       const bool left_missing = !left.source_timestamp, right_missing = !right.source_timestamp;
                       const bool left_no_target = !left.target_timestamp, right_no_target = !right.target_timestamp;
                       if (exact) {
                         const auto exact_of = [](const std::optional<ParsedExactTimestamp>& value) {
                           return value ? std::pair(value->seconds, value->nanoseconds)
                                        : std::pair<std::int64_t, std::uint32_t>{0, 0};
                         };
                         return std::make_tuple(left_no_target, exact_of(left.target_exact), left_missing,
                                                exact_of(left.source_exact), row_of(left)) <
                                std::make_tuple(right_no_target, exact_of(right.target_exact), right_missing,
                                                exact_of(right.source_exact), row_of(right));
                       }
                       return std::make_tuple(left_no_target, left.target_instant, left_missing, left.source_instant, row_of(left)) <
                              std::make_tuple(right_no_target, right.target_instant, right_missing, right.source_instant, row_of(right));
                     });
    if (first_rows) first_rows->push_back(first_row.at(key));
    if (ranks && ranked) {
      ranks->emplace_back();
      for (const auto& item : events) ranks->back().push_back(item.rank);
    }
    if (orders && has_order) {
      orders->emplace_back();
      for (const auto& item : events) orders->back().push_back(item.order);
    }
    Trace trace;
    trace.case_id = case_id;
    trace.case_id_state = FirstClassAttributeState::kPresent;
    trace.events.reserve(events.size());
    for (const auto& item : events) {
      Event event;
      event.case_id = case_id;
      event.case_id_state = FirstClassAttributeState::kPresent;
      event.activity = item.activity;
      event.activity_state = FirstClassAttributeState::kPresent;
      if (item.source_timestamp) {
        event.timestamp = *item.source_timestamp;
        event.timestamp_state = FirstClassAttributeState::kPresent;
      } else {
        event.timestamp_state = FirstClassAttributeState::kMissing;
      }
      event.input_order = item.row_index;
      if (item.target_timestamp)
        event.attributes.push_back(
            {"__minera_temporal_target", *item.target_timestamp,
             AttributeKind::kDate});
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

TemporalProfileOptions normalized_table_options(
    const TemporalProfileOptions& options) {
  auto normalized = options;
  normalized.activity_attribute = "concept:name";
  normalized.case_id_attribute = "case:concept:name";
  normalized.source_timestamp_attribute.clear();
  normalized.source_completion_timestamp_attribute.clear();
  normalized.target_timestamp_attribute = "__minera_temporal_target";
  normalized.target_start_timestamp_attribute.clear();
  // temporal_table_to_log keeps a row whose completion is NaT (no value
  // here), which pm4py's DataFrame algorithms skip as a source (round BL).
  normalized.strict_attributes = false;
  return normalized;
}

struct FrameProfileRow {
  std::int64_t seconds = 0;
  std::uint32_t nanoseconds = 0;
  const std::string* activity = nullptr;
  // The target (start) timestamp when it is another column; else the
  // source's.
  std::optional<std::pair<std::int64_t, std::uint32_t>> target;
  // False when the completion (source) is NaT: the row sorts after equal
  // starts and pairs only as a target (round BL).
  bool has_source = true;
  // False when the start (target) is NaT: the row sorts last and pairs only
  // as a source (round BL; with a frame "@@index" it can still pair).
  bool has_target = true;
  // The row's "@@index" when the frame has one (a CSV upload): a row pairs
  // only with rows of a higher one; without it, with the later sorted rows.
  std::optional<std::int64_t> index;
  // The row's position after Polars' sort, when it orders the pairs apart
  // from the index (polars_partial_order_table).
  std::optional<std::int64_t> order;
  // The frame row (the event's input_order), for a pair listener.
  std::size_t row = std::numeric_limits<std::size_t>::max();
};

// Round MU: the moments of the durations between two activities.
struct PairMoments {
  std::uint64_t count = 0;
  double mean = 0.0, squares = 0.0;
};

// One event of a case in time order: the seconds since its case's first one.
struct TimedStep {
  double seconds = 0.0;
  std::uint32_t activity = 0;
};

// The durations from every earlier event of each activity to every later event,
// `width` activities wide (source * width + target). All the earlier events of
// one activity lie at (count, mean, spread) before an event, and moving on in
// time changes only that mean, so each event adds one group per activity rather
// than one duration per earlier event: 20 cases of 13,000 events have 1.9 billion
// durations and 2.7 million groups. Only sums of positive terms are taken.
void add_long_case(const std::vector<TimedStep>& steps, std::size_t width, std::vector<PairMoments>& pairs) {
  std::vector<PairMoments> earlier(width);
  std::vector<std::uint32_t> met;
  for (const auto& step : steps) {
    for (const auto source : met) {
      const auto& group = earlier[source];
      auto& pair = pairs[source * width + step.activity];
      const double mean = step.seconds - group.mean, difference = mean - pair.mean;
      const auto count = pair.count + group.count;
      const double share = static_cast<double>(group.count) / static_cast<double>(count);
      pair.squares += group.squares + difference * difference * static_cast<double>(pair.count) * share;
      pair.mean += difference * share;
      pair.count = count;
    }
    auto& own = earlier[step.activity];
    if (own.count == 0) met.push_back(step.activity);
    ++own.count;
    const double difference = step.seconds - own.mean;
    own.mean += difference / static_cast<double>(own.count);
    own.squares += difference * (step.seconds - own.mean);
  }
}

// The profile of `pairs`, named by `names`, in the order of the names.
TemporalProfile profile_of_long_cases(const std::vector<PairMoments>& pairs,
                                      const std::vector<const std::string*>& names) {
  const std::size_t width = names.size();
  std::vector<std::size_t> by_name(width);
  std::iota(by_name.begin(), by_name.end(), std::size_t{0});
  std::sort(by_name.begin(), by_name.end(),
            [&](std::size_t left, std::size_t right) { return *names[left] < *names[right]; });
  TemporalProfile profile;
  for (const auto source : by_name)
    for (const auto target : by_name) {
      const auto& pair = pairs[source * width + target];
      if (pair.count == 0) continue;
      TemporalProfileEntry entry;
      entry.source = *names[source];
      entry.target = *names[target];
      entry.count = pair.count;
      entry.mean_seconds = pair.mean;
      entry.standard_deviation_seconds =
          pair.count > 1 ? std::sqrt(pair.squares / static_cast<double>(pair.count - 1)) : 0.0;
      profile.entries.push_back(std::move(entry));
    }
  return profile;
}

constexpr std::size_t kLongCaseActivities = 1024;

std::uint64_t pairs_of(std::size_t events) {
  return static_cast<std::uint64_t>(events) * (events == 0 ? 0 : events - 1) / 2;
}

// pm4py's DataFrame arithmetic over cases given by sorted id, each case's rows
// in the frame's row order (stably sorted by timestamp here).
std::pair<std::int64_t, std::uint32_t> target_of(const FrameProfileRow& row) {
  return row.target ? *row.target : std::pair<std::int64_t, std::uint32_t>{row.seconds, row.nanoseconds};
}

TemporalProfile frame_arithmetic_profile(
    std::vector<std::pair<const std::string*, std::vector<FrameProfileRow>*>>& ordered,
    const std::function<bool()>& cancelled, const std::vector<BusinessHourSlot>* slots = nullptr,
    bool whole_seconds = false);

}  // namespace

const TemporalProfileEntry* TemporalProfile::find(const std::string& source,
                                                   const std::string& target) const noexcept {
  // Discovery emits sorted entries, but accepting a manually assembled
  // profile in any order makes the conformance API less surprising.
  for (const auto& entry : entries) {
    if (entry.source == source && entry.target == target) return &entry;
  }
  return nullptr;
}

namespace {

// pm4py reads an event stream as its EventLog: cases in the order of their
// first events, each case's events in stream order; the EventLog algorithm
// (discovery and conformance) runs on that (round BK, observed black-box).
EventLog temporal_stream_log(const EventStream& stream, const TemporalProfileOptions& options) {
  LogConversionOptions conversion;
  if (!options.case_id_attribute.empty()) conversion.case_id_key = options.case_id_attribute;
  return event_data_to_event_log(EventDataView(stream), conversion);
}

}  // namespace

void name_temporal_pairs_as_met(TemporalProfile& profile, const EventLog& log,
                                const std::vector<std::vector<std::string>>& printed,
                                const TemporalProfileOptions& options) {
  const auto trailing = [](const std::string& label) {
    const auto end = label.find_last_not_of('\x1f');
    return label.substr(end == std::string::npos ? 0 : end + 1);
  };
  bool apart = false;
  for (std::size_t t = 0; t < log.traces.size() && t < printed.size() && !apart; ++t)
    for (std::size_t e = 0; e < log.traces[t].events.size() && e < printed[t].size(); ++e) {
      const auto& label = log.traces[t].events[e].activity;
      if (label.substr(0, label.size() - trailing(label).size()) != printed[t][e]) {
        apart = true;
        break;
      }
    }
  if (!apart || profile.entries.empty()) return;
  const auto& source_attribute =
      configured_attribute(options.source_timestamp_attribute, options.source_completion_timestamp_attribute);
  const auto& target_attribute =
      configured_attribute(options.target_timestamp_attribute, options.target_start_timestamp_attribute);
  std::map<std::pair<std::string, std::string>, std::pair<std::string, std::string>> met;
  for (std::size_t t = 0; t < log.traces.size() && t < printed.size(); ++t) {
    const auto& events = log.traces[t].events;
    if (printed[t].size() != events.size()) continue;
    for (std::size_t i = 0; i + 1 < events.size(); ++i) {
      const auto source_time = event_instant(events[i], source_attribute, "", false, true);
      const auto source = event_activity(events[i], options);
      if (!source_time || !source) continue;
      for (std::size_t j = i + 1; j < events.size(); ++j) {
        const auto target_time = event_instant(events[j], target_attribute, "", false, true);
        if (!target_time || *target_time < *source_time) continue;
        const auto target = event_activity(events[j], options);
        if (!target) continue;
        met.try_emplace({*source, *target}, printed[t][i], printed[t][j]);
      }
    }
  }
  // A renamed label never takes another class's (a str "-0.0" beside the
  // float class first met as 0.0): more \x1f keep it apart, printed alike.
  std::map<std::string, std::string> taken;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) taken.try_emplace(event.activity, event.activity);
  const auto rename = [&](const std::string& label, const std::string& shown) {
    auto out = shown + trailing(label);
    while (true) {
      const auto [at, added] = taken.try_emplace(out, label);
      if (added || at->second == label) return out;
      out += '\x1f';
    }
  };
  for (auto& entry : profile.entries)
    if (const auto found = met.find({entry.source, entry.target}); found != met.end()) {
      entry.source = rename(entry.source, found->second.first);
      entry.target = rename(entry.target, found->second.second);
    }
  std::sort(profile.entries.begin(), profile.entries.end(), [](const auto& left, const auto& right) {
    return std::tie(left.source, left.target) < std::tie(right.source, right.target);
  });
}

TemporalProfile discover_temporal_profile_log(
    const EventLog& log, const TemporalProfileOptions& options) {
  return discover_temporal_profile(log, options, {});
}

namespace {

// The EventLog algorithm where the cases hold very many pairs (round MU);
// nullopt where some event has no time or activity, a case is not in time
// order, or there are few enough pairs to take one by one.
std::optional<TemporalProfile> long_log_profile(const EventLog& log, const TemporalProfileOptions& options,
                                                const std::string& time_attribute,
                                                const std::function<bool()>& cancelled, bool python_epoch) {
  std::uint64_t total = 0;
  for (const auto& trace : log.traces) total += pairs_of(trace.events.size());
  if (total == 0 || total < detail::temporal_long_cases().profile_pairs) return std::nullopt;
  // A missing value goes back to the walk, which raises where it meets it.
  auto lenient = options;
  lenient.strict_attributes = false;
  std::unordered_map<std::string, std::uint32_t> ids;
  std::vector<const std::string*> names;
  std::vector<std::vector<TimedStep>> cases(log.traces.size());
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    throw_if_cancelled(cancelled, "temporal profile discovery was cancelled");
    double first = 0.0, previous = 0.0;
    cases[t].reserve(log.traces[t].events.size());
    for (const auto& event : log.traces[t].events) {
      const auto time = event_instant(event, time_attribute, "", false, python_epoch);
      if (!time || !std::isfinite(*time) || (!cases[t].empty() && *time < previous)) return std::nullopt;
      auto activity = event_activity(event, lenient);
      if (!activity) return std::nullopt;
      const auto [at, added] = ids.try_emplace(std::move(*activity), static_cast<std::uint32_t>(names.size()));
      if (added) names.push_back(&at->first);
      if (names.size() > kLongCaseActivities) return std::nullopt;
      if (cases[t].empty()) first = *time;
      previous = *time;
      cases[t].push_back({*time - first, at->second});
    }
  }
  std::vector<PairMoments> pairs(names.size() * names.size());
  for (const auto& steps : cases) add_long_case(steps, names.size(), pairs);
  return profile_of_long_cases(pairs, names);
}

// The EventLog algorithm; with `ranks` (per trace, per event) an event pairs
// with every event of a higher rank, before or after it, as pm4py's DataFrame
// algorithms do with a frame "@@index" (round BL); without, with the later
// events.
// `python_epoch` as in event_instant (the EventLog algorithm; the
// DataFrame fallback keeps the parsed seconds).
TemporalProfile discover_temporal_profile_ranked(
    const EventLog& log, const TemporalProfileOptions& options,
    const std::function<bool()>& cancelled, const PairRanks* ranks,
    bool python_epoch = true) {
  if (options.activity_attribute.empty()) {
    throw std::invalid_argument(
        "temporal profile: activity attribute must not be empty");
  }
  validate_slots(options);
  const auto slots = options.use_business_hours ? normalized_slots(options)
                                                : std::vector<BusinessHourSlot>{};
  const bool utc_clock = log.dataframe_columns && log.dataframe_columns->csv_text;  // round FL
  const auto& source_attribute = configured_attribute(
      options.source_timestamp_attribute,
      options.source_completion_timestamp_attribute);
  const auto& target_attribute = configured_attribute(
      options.target_timestamp_attribute,
      options.target_start_timestamp_attribute);

  if (!ranks && !options.use_business_hours && source_attribute == target_attribute)
    if (auto profile = long_log_profile(log, options, source_attribute, cancelled, python_epoch)) return std::move(*profile);

  // Every ordered event pair of a trace is visited, as the definition asks,
  // but each event's target-side values (instant, activity, local instant)
  // are read once and remembered: they depend on the event alone, and a
  // first read happens at the same point of the walk as before, so a strict
  // read throws where it did. Pairs aggregate under interned activity ids.
  // Round MG: a big log's traces are walked in parts on up to four threads,
  // each part with its own ids and sums, merged by the pairs' names at the
  // end; the sums are exact (detail::ExactMoments), so each pair's
  // statistics are those of the one walk. The first part's error (the
  // first trace's, in log order) is raised.
  struct Part {
    std::unordered_map<std::string, std::uint32_t> activity_ids;
    std::vector<const std::string*> activity_names;
    std::vector<std::vector<std::uint32_t>> dense_slot;
    std::unordered_map<std::uint64_t, std::uint32_t> sparse_slot;
    std::vector<std::pair<std::uint64_t, Aggregate>> pair_aggregates;
  };
  struct TargetSide {
    bool instant_read = false, activity_read = false, local_read = false;
    std::optional<double> instant, local;
    std::optional<std::uint32_t> activity;
  };
  // A pair's slot is 1 + its index in pair_aggregates (0: no duration yet),
  // kept in a dense table for the first kDenseActivities activities and in a
  // hash map beyond, so many distinct activities cannot blow the table up.
  constexpr std::uint32_t kDenseActivities = 2048;
  constexpr std::size_t kPairsPerCancellationPoll = std::size_t{1} << 20;
  const bool literal_activity = literal_activity_key_flag();
  const auto walk = [&](std::size_t first_trace, std::size_t last_trace, Part& part,
                        const std::function<bool()>& poll) {
    const LiteralActivityKeyScope literal(literal_activity);
    auto& activity_ids = part.activity_ids;
    auto& activity_names = part.activity_names;
    const auto intern = [&](std::string activity) {
      const auto [it, added] = activity_ids.try_emplace(
          std::move(activity), static_cast<std::uint32_t>(activity_names.size()));
      if (added) activity_names.push_back(&it->first);
      return it->second;
    };
    const auto aggregate_for = [&](std::uint32_t source, std::uint32_t target) -> Aggregate& {
      const std::uint64_t key = (std::uint64_t{source} << 32) | target;
      std::uint32_t* slot = nullptr;
      if (source < kDenseActivities && target < kDenseActivities) {
        if (part.dense_slot.size() <= source) part.dense_slot.resize(source + 1);
        auto& row = part.dense_slot[source];
        if (row.size() <= target)
          row.resize(std::min<std::size_t>(kDenseActivities, std::max<std::size_t>(target + 1, activity_names.size())), 0);
        slot = &row[target];
      } else {
        slot = &part.sparse_slot[key];
      }
      if (*slot == 0) {
        part.pair_aggregates.push_back({key, Aggregate{}});
        *slot = static_cast<std::uint32_t>(part.pair_aggregates.size());
      }
      return part.pair_aggregates[*slot - 1].second;
    };
    std::vector<TargetSide> targets;
    std::size_t pairs_since_poll = 0;
    for (std::size_t t = first_trace; t < last_trace; ++t) {
      const auto& trace = log.traces[t];
      const auto* rank = ranks && t < ranks->size() && (*ranks)[t].size() == trace.events.size()
                             ? &(*ranks)[t] : nullptr;
      targets.assign(trace.events.size(), TargetSide{});
      for (std::size_t i = 0; i + (rank ? 0 : 1) < trace.events.size(); ++i) {
        pairs_since_poll += trace.events.size() - (rank ? 0 : i);
        if (pairs_since_poll >= kPairsPerCancellationPoll) {
          pairs_since_poll = 0;
          throw_if_cancelled(poll, "temporal profile discovery was cancelled");
        }
        const auto source_time =
            event_instant(trace.events[i], source_attribute, "",
                          options.strict_attributes, python_epoch);
        if (!source_time) continue;
        const auto source_activity = event_activity(trace.events[i], options);
        if (!source_activity) continue;
        const auto source_local =
            options.use_business_hours
                ? event_local_instant(trace.events[i], source_attribute, "",
                                      options.strict_attributes, utc_clock)
                : source_time;
        if (!source_local) continue;
        const std::uint32_t source_id = intern(*source_activity);
        for (std::size_t j = rank ? 0 : i + 1; j < trace.events.size(); ++j) {
          if (rank && (*rank)[j] <= (*rank)[i]) continue;
          auto& target = targets[j];
          if (!target.instant_read) {
            target.instant = event_instant(trace.events[j], target_attribute, "",
                                           options.strict_attributes, python_epoch);
            target.instant_read = true;
          }
          const auto& target_time = target.instant;
          if (!target_time || *target_time < *source_time) continue;
          if (!target.activity_read) {
            const auto target_activity = event_activity(trace.events[j], options);
            if (target_activity) target.activity = intern(*target_activity);
            target.activity_read = true;
          }
          if (!target.activity) continue;
          if (options.use_business_hours && !target.local_read) {
            target.local = event_local_instant(trace.events[j], target_attribute, "",
                                               options.strict_attributes, utc_clock);
            target.local_read = true;
          }
          const auto& target_local =
              options.use_business_hours ? target.local : target_time;
          if (!target_local) continue;
          const double duration = elapsed_between(
              *source_time, *target_time, *source_local, *target_local, options,
              options.use_business_hours ? &slots : nullptr);
          aggregate_for(source_id, *target.activity).add(duration);
        }
      }
    }
  };
  const auto trace_count = log.traces.size();
  const std::size_t threads = std::min<std::size_t>(4, std::max<std::size_t>(1, trace_count / detail::temporal_conformance_traces_per_thread()));
  // (The conformance's part size: tests walk small logs in parts with it.)
  std::vector<Part> parts(threads);
  const std::size_t part_size = (trace_count + threads - 1) / threads;
  const auto part_range = [&](std::size_t first, std::size_t last, const std::function<bool()>& poll) {
    for (std::size_t p = first; p < last; ++p)
      walk(std::min(trace_count, p * part_size), std::min(trace_count, (p + 1) * part_size), parts[p], poll);
  };
  if (threads == 1) part_range(0, 1, cancelled);
  else if (cancelled) detail::in_parallel_parts_polled(threads, 1, cancelled, part_range);
  else detail::in_parallel_parts(threads, 1, [&](std::size_t first, std::size_t last) { part_range(first, last, {}); });
  std::map<std::pair<std::string, std::string>, Aggregate> aggregates;
  for (const auto& part : parts)
    for (const auto& [key, aggregate] : part.pair_aggregates) {
      const auto [at, added] = aggregates.try_emplace(std::make_pair(*part.activity_names[key >> 32],
                                                                     *part.activity_names[key & 0xffffffffu]),
                                                      aggregate);
      if (!added) at->second.merge(aggregate);
    }

  TemporalProfile profile;
  profile.entries.reserve(aggregates.size());
  for (const auto& [key, aggregate] : aggregates) {
    TemporalProfileEntry entry;
    entry.source = key.first;
    entry.target = key.second;
    entry.count = aggregate.count();
    entry.mean_seconds = aggregate.mean();
    entry.standard_deviation_seconds = aggregate.stdev();
    profile.entries.push_back(std::move(entry));
  }
  return profile;
}

}  // namespace

TemporalProfile discover_temporal_profile(
    const EventLog& log, const TemporalProfileOptions& options,
    const std::function<bool()>& cancelled) {
  return discover_temporal_profile_ranked(log, options, cancelled, nullptr);
}

TemporalProfile discover_temporal_profile(
    const EventLog& log, const TemporalProfileOptions& options) {
  return discover_temporal_profile_log(log, options);
}

namespace {
TemporalProfile discover_temporal_profile_table(const EventTable& table, const TemporalProfileOptions& options,
                                                bool whole_seconds, const std::string& polars_start_name = {},
                                                const std::string& polars_timestamp_name = {});
}  // namespace

TemporalProfile discover_temporal_profile_dataframe(
    const EventTable& table, const TemporalProfileOptions& options) {
  return discover_temporal_profile_table(table, options, false);
}

namespace {
// pm4py's temporal profile on a Polars frame with business hours measures
// every pair of the pair frame (the rows of a case with a higher "@@index"
// and a start no earlier than the earlier row's completion) with
// BusinessHours through map_elements, before any join with a profile, and
// Polars refuses the first Python int (detail::polars_business_int), in
// discovery and conformance alike (round FW, observed black-box). The pair
// named is the first in the pair frame's order (later row's position, then
// the earlier's) with one Polars thread; with several it can differ.
void check_polars_business_pairs(const EventTable& table, const TemporalProfileOptions& options,
                                 const std::string& start_name = {}, const std::string& timestamp_name = {}) {
  if (!options.use_business_hours) return;
  const auto slots = normalized_slots(options);
  const auto columns = temporal_table_columns(table, options);
  const auto column_of = [&](std::string_view name) -> std::optional<std::size_t> {
    const auto found = std::find(table.columns.begin(), table.columns.end(), name);
    if (found == table.columns.end()) return std::nullopt;
    return static_cast<std::size_t>(found - table.columns.begin());
  };
  const auto index_at = column_of("@@index");
  const auto position_at = column_of(kPolarsPosition);
  // A CSV upload's frame (frame_index_rows) keeps format_dataframe's
  // "@@index", its row order, which the position follows (round GS).
  if ((!index_at && !options.frame_index_rows) || !position_at) return;
  struct PairRow {
    std::int64_t index = 0, position = 0;
    std::optional<std::int64_t> completion, start;  // microseconds
  };
  const auto integer = [](const std::string* text) -> std::optional<std::int64_t> {
    if (!text) return std::nullopt;
    std::int64_t value = 0;
    const auto [end, error] = std::from_chars(text->data(), text->data() + text->size(), value);
    if (error != std::errc{} || end != text->data() + text->size()) return std::nullopt;
    return value;
  };
  const auto micros = [&](const EventTable::Row& row, std::size_t column) -> std::optional<std::int64_t> {
    const auto* value = table_value(row, column);
    if (!value || value->empty()) return std::nullopt;
    const auto parsed = parse_timestamp_exact(*value);
    if (!parsed) return std::nullopt;
    return parsed->seconds * detail::kMicrosecondsPerSecond + parsed->nanoseconds / 1000;
  };
  std::map<std::string, std::vector<PairRow>> cases;
  for (const auto& row : table.rows) {
    const auto* case_id = table_value(row, columns.case_id);
    const auto position = integer(table_value(row, *position_at));
    const auto index = index_at ? integer(table_value(row, *index_at)) : position;
    if (!case_id || !index || !position) continue;
    cases[*case_id].push_back({*index, *position, micros(row, columns.source_timestamp), micros(row, columns.target_timestamp)});
  }
  std::optional<std::tuple<std::int64_t, std::int64_t, double>> first;
  for (const auto& [case_id, rows] : cases)
    for (const auto& earlier : rows) {
      if (!earlier.completion) continue;
      for (const auto& later : rows) {
        if (earlier.index >= later.index || !later.start || *later.start < *earlier.completion) continue;
        if (first && std::pair(later.position, earlier.position) >= std::pair(std::get<0>(*first), std::get<1>(*first)))
          continue;
        if (!detail::polars_business_int(*earlier.completion, *later.start, slots)) continue;
        first = std::tuple(later.position, earlier.position,
                           detail::business_elapsed_seconds_microseconds(*earlier.completion, *later.start, slots));
      }
    }
  if (!first) return;
  // The routes pass the completion key as the start key when none is given;
  // pm4py then reads its default start key, start_timestamp.
  const auto& start = configured_attribute(options.target_timestamp_attribute, options.target_start_timestamp_attribute);
  const auto timestamp = source_timestamp_key(options);
  // An explicit start key naming the timestamp keeps its name (round GP).
  // A CSV upload's frame names its timestamp copy time:timestamp (round GS).
  throw std::invalid_argument(detail::polars_business_schema_error(
      timestamp_name.empty() ? timestamp : timestamp_name,
      !start_name.empty() ? start_name : start.empty() || start == timestamp ? std::string("start_timestamp") : start,
      std::get<2>(*first)));
}

TemporalProfile discover_temporal_profile_table(const EventTable& table, const TemporalProfileOptions& options,
                                                bool whole_seconds, const std::string& polars_start_name,
                                                const std::string& polars_timestamp_name) {
  PairRanks ranks, orders;
  const auto log = temporal_table_to_log(table, options, nullptr, &ranks, &orders);
  // pm4py's DataFrame discovery (without business hours): Timedelta
  // durations, the compensated mean and Welford's deviation over the cases
  // by sorted id, each sorted by timestamp (round BI, observed black-box;
  // temporal_table_to_log already orders both); with a separate start
  // column, each row's completion against the later rows' starts (round BK).
  const auto columns = temporal_table_columns(table, options);
  // Round FL: with business hours the same pairs, each measured with
  // BusinessHours on the frame's UTC Timestamps at their microsecond.
  validate_slots(options);
  if (whole_seconds) check_polars_business_pairs(table, options, polars_start_name, polars_timestamp_name);
  const auto slots = options.use_business_hours ? normalized_slots(options)
                                                : std::vector<BusinessHourSlot>{};
  {
    const bool split = columns.source_timestamp != columns.target_timestamp;
    std::vector<std::vector<FrameProfileRow>> rows(log.traces.size());
    std::vector<std::pair<const std::string*, std::vector<FrameProfileRow>*>> ordered;
    bool exact = true;
    for (std::size_t t = 0; t < log.traces.size() && exact; ++t) {
      for (const auto& event : log.traces[t].events) {
        const bool has_source = event.timestamp_state != FirstClassAttributeState::kMissing;
        const auto instant = has_source ? parse_timestamp_exact(event.timestamp) : std::nullopt;
        const auto* target_text = split ? selected_event_value(event, "__minera_temporal_target", "timestamp") : nullptr;
        const auto target = target_text ? parse_timestamp_exact(*target_text) : std::nullopt;
        if ((has_source && !instant) || (split && target_text && !target)) {
          exact = false;
          break;
        }
        const auto e = rows[t].size();
        rows[t].push_back({instant ? instant->seconds : 0, instant ? instant->nanoseconds : 0u, &event.activity,
                           split ? std::optional(target ? std::pair<std::int64_t, std::uint32_t>{target->seconds, target->nanoseconds}
                                                        : std::pair<std::int64_t, std::uint32_t>{0, 0})
                                 : std::nullopt,
                           has_source, !split || target.has_value(), ranks.empty() ? std::nullopt : std::optional(ranks[t][e]),
                           orders.empty() ? std::nullopt : std::optional(orders[t][e]), event.input_order});
      }
      ordered.push_back({&log.traces[t].case_id, &rows[t]});
    }
    if (exact) {
      auto profile = frame_arithmetic_profile(ordered, {}, options.use_business_hours ? &slots : nullptr, whole_seconds);
      // Round GP (observed black-box): pandas assigns DataFrame.apply's
      // result over an empty pair frame, a DataFrame, to @@flow_time and
      // fails. A pair whose row lacks the activity counts (groupby drops it
      // only afterwards): the pairs are found again with each missing
      // activity filled in.
      if (options.use_business_hours && !whole_seconds && profile.entries.empty()) {
        auto filled = table;
        for (auto& row : filled.rows) {
          if (columns.activity >= row.size()) row.resize(columns.activity + 1);
          auto& cell = row[columns.activity];
          if (!cell || cell->is_null || cell->value.empty())
            cell = EventAttribute{filled.columns[columns.activity], "\x1f", AttributeKind::kString};
        }
        auto plain = options;
        plain.use_business_hours = false;
        bool paired = true;
        try {
          paired = !discover_temporal_profile_table(filled, plain, false).entries.empty();
        } catch (const std::exception&) {
        }
        if (!paired) throw std::invalid_argument(detail::kPandasBusinessEmptyFlow);
      }
      return profile;
    }
  }
  return discover_temporal_profile_ranked(log, normalized_table_options(options), {},
                                          ranks.empty() ? nullptr : &ranks, false);
}

// pm4py's temporal profile on a Polars frame pairs rows with Polars'
// partial order: LazyFrame.sort([case, start, completion]) (the unstable
// pdqsort, a missing value first; the start is the completion when the frame
// has no start column), a row index after that sort unless the frame has its
// own "@@index", and an inner join on the case column, which never matches a
// missing case (round FV, XES uploads with tied timestamps, observed
// black-box). The table gains that index as its "@@index" column, so the
// DataFrame pairing (every row of a higher index) follows it, the positions
// as a hidden column (the pair frame's order), and loses its rows without a
// case.
EventTable polars_partial_order_table(EventTable table, const TemporalProfileOptions& options) {
  const auto columns = temporal_table_columns(table, options);
  const auto has_column = [&](std::string_view name) {
    return std::find(table.columns.begin(), table.columns.end(), name) != table.columns.end();
  };
  const auto dtype = [&](std::size_t at) {
    return at < table.dtypes.size() ? std::string_view(table.dtypes[at]) : std::string_view();
  };
  const auto numeric = [](std::string_view kind) {
    return kind.rfind("int", 0) == 0 || kind.rfind("uint", 0) == 0 || kind.rfind("float", 0) == 0 ||
           kind.rfind("Int", 0) == 0 || kind.rfind("UInt", 0) == 0 || kind.rfind("Float", 0) == 0;
  };
  {
    const bool case_numeric = numeric(dtype(columns.case_id));
    struct Key {
      const std::string* case_text = nullptr;
      double case_number = 0;
      std::optional<ParsedExactTimestamp> start, completion;
      const std::string* start_text = nullptr;
      const std::string* completion_text = nullptr;
    };
    std::vector<Key> keys(table.rows.size());
    for (std::size_t row = 0; row < table.rows.size(); ++row) {
      auto& key = keys[row];
      key.case_text = table_value(table.rows[row], columns.case_id);
      if (key.case_text && case_numeric) {
        try { key.case_number = std::stod(*key.case_text); } catch (const std::exception&) {}
      }
      key.start_text = table_value(table.rows[row], columns.target_timestamp);
      key.completion_text = table_value(table.rows[row], columns.source_timestamp);
      if (key.start_text && key.start_text->empty()) key.start_text = nullptr;
      if (key.completion_text && key.completion_text->empty()) key.completion_text = nullptr;
      if (key.start_text) key.start = parse_timestamp_exact(*key.start_text);
      if (key.completion_text) key.completion = parse_timestamp_exact(*key.completion_text);
    }
    // -1: lhs first, 1: rhs first, 0: tie; a missing value first.
    const auto time_order = [](const std::string* lt, const std::optional<ParsedExactTimestamp>& l,
                               const std::string* rt, const std::optional<ParsedExactTimestamp>& r) {
      if (!lt || !rt) return lt == rt ? 0 : !lt ? -1 : 1;
      if (l && r) {
        if (l->seconds != r->seconds) return l->seconds < r->seconds ? -1 : 1;
        if (l->nanoseconds != r->nanoseconds) return l->nanoseconds < r->nanoseconds ? -1 : 1;
        return 0;
      }
      return *lt == *rt ? 0 : *lt < *rt ? -1 : 1;
    };
    // A frame with its own "@@index" (format_dataframe's on a CSV upload)
    // stays in its row order: its pairs follow that order (round FV,
    // observed black-box).
    const bool own_index = has_column("@@index") || options.frame_index_rows;
    std::vector<std::size_t> order(table.rows.size());
    std::iota(order.begin(), order.end(), std::size_t{0});
    if (!own_index) polars_sort::sort_unstable(order, [&](std::size_t a, std::size_t b) {
      const auto& l = keys[a];
      const auto& r = keys[b];
      if (!l.case_text || !r.case_text) {
        if (l.case_text || r.case_text) return !l.case_text;
      } else if (case_numeric ? l.case_number != r.case_number : *l.case_text != *r.case_text) {
        return case_numeric ? l.case_number < r.case_number : *l.case_text < *r.case_text;
      }
      if (const int by = time_order(l.start_text, l.start, r.start_text, r.start)) return by < 0;
      return time_order(l.completion_text, l.completion, r.completion_text, r.completion) < 0;
    });
    std::vector<std::size_t> position(order.size());
    for (std::size_t i = 0; i < order.size(); ++i) position[order[i]] = i;
    const auto append = [&](const std::string& name) {
      table.columns.push_back(name);
      if (!table.dtypes.empty()) table.dtypes.push_back("int64");
      if (!table.categorical_dtypes.empty()) table.categorical_dtypes.push_back(std::nullopt);
      for (std::size_t row = 0; row < table.rows.size(); ++row)
        table.rows[row].push_back(EventAttribute{name, std::to_string(position[row]), AttributeKind::kInt});
    };
    if (!own_index) append("@@index");
    // The pair frame lists its pairs by these positions.
    append(kPolarsPosition);
  }
  std::erase_if(table.rows, [&](const EventTable::Row& row) { return table_value(row, columns.case_id) == nullptr; });
  table.index.reset();
  return table;
}
}  // namespace

TemporalProfile discover_temporal_profile(
    const EventStream& stream, const TemporalProfileOptions& options) {
  return discover_temporal_profile_log(temporal_stream_log(stream, options), options);
}

TemporalProfile discover_temporal_profile(
    const EventTable& table, const TemporalProfileOptions& options) {
  return discover_temporal_profile_dataframe(table, options);
}

TemporalProfile discover_temporal_profile(
    const LazyEventTable& table, const TemporalProfileOptions& options) {
  return discover_temporal_profile_table(polars_partial_order_table(table.materialize(), options), options, true);
}

// Round GZ (observed black-box): pm4py adds its start key's column (the
// given key, else start_timestamp) as a copy of the timestamp column when
// the frame lacks it, so an activity key naming it reads the timestamps.
static std::string xes_frame_tp_activity_key(const EventDataView& data, const TemporalProfileOptions& options,
                                      bool explicit_start_key) {
  const auto timestamp = source_timestamp_key(options);
  const std::string start = explicit_start_key
                                ? configured_attribute(options.target_timestamp_attribute,
                                                       options.target_start_timestamp_attribute)
                                : std::string("start_timestamp");
  if (options.activity_attribute == start && !start.empty() && !detail::xes_frame_has_column(data, start) &&
      detail::xes_frame_has_column(data, timestamp))
    return timestamp;
  return options.activity_attribute;
}

void listen_temporal_frame_pairs(const std::function<void(std::size_t, std::size_t)>& listener,
                                 const std::function<void()>& discover) {
  struct Reset {
    const std::function<void(std::size_t, std::size_t)>* previous;
    ~Reset() { g_frame_pair_listener = previous; }
  } reset{g_frame_pair_listener};
  g_frame_pair_listener = &listener;
  discover();
}

// Each row's activity text as the frame's groupby keys it: one text per
// class of equal objects (its first row's), where pandas keeps objects
// printed alike apart (str '1' beside int 1, round JE observed black-box)
// a later class's text takes trailing U+001F; Polars' copy of an object
// column holds str() of each value, so those classes are one there.
static std::vector<std::optional<std::string>> xes_frame_tp_class_texts(const EventTable& table,
                                                                        const detail::XesFrameActivityColumn& column,
                                                                        std::size_t at, bool polars) {
  std::vector<std::optional<std::string>> texts(table.rows.size());
  std::map<std::string, std::string> first_text;
  std::set<std::string> taken;
  for (std::size_t r = 0; r < table.rows.size() && r < column.cells.size(); ++r) {
    const auto& row = table.rows[r];
    if (column.cells[r].missing || at >= row.size() || !row[at]) continue;
    const auto& cell = column.cells[r];
    const auto key = polars && column.dtype == detail::XesFrameDtype::kObject ? "s" + detail::xes_frame_activity_label(cell)
                                                                              : detail::xes_frame_activity_identity(cell);
    const auto [it, added] = first_text.try_emplace(key, row[at]->value);
    if (added)
      while (!taken.insert(it->second).second) it->second += '\x1f';
    texts[r] = it->second;
  }
  return texts;
}

TemporalProfile temporal_profile_xes_frame_labels(const EventDataView& data, const TemporalProfileOptions& options,
                                                  bool explicit_start_key, TemporalProfile profile) {
  const bool polars = data.kind() == EventDataKind::kLazyEventTable;
  if (!polars && data.kind() != EventDataKind::kEventTable) return profile;
  const auto activity = xes_frame_tp_activity_key(data, options, explicit_start_key);
  std::optional<EventTable> materialized, storage;
  const EventTable* source = polars ? &materialized.emplace(data.lazy_table()->materialize()) : data.table();
  const auto& table = detail::xes_frame_present_columns(*source, storage, polars);
  const auto column = detail::xes_frame_activity_column(table, activity, polars);
  if (!column || !column->typed) return profile;
  const auto at = static_cast<std::size_t>(std::find(table.columns.begin(), table.columns.end(), activity) -
                                           table.columns.begin());
  const auto texts = xes_frame_tp_class_texts(table, *column, at, polars);
  std::map<std::string, std::string> label_of;
  for (std::size_t r = 0; r < table.rows.size() && r < column->cells.size(); ++r) {
    if (!texts[r]) continue;
    label_of.try_emplace(*texts[r], detail::xes_frame_activity_label(column->cells[r]));
  }
  // Round HN (observed black-box): pandas' groupby factorizes each column of
  // the pair frame on its own, so a class of equal objects printed apart
  // (0.0 and -0.0) is named by its first source in the pair frame as a
  // source and its first target as a target (cases by sorted id, each
  // case's pairs in order; a pair whose partner has no activity counts).
  std::map<std::string, std::string> source_label, target_label, class_of_text;
  if (!polars) {
    std::vector<std::optional<std::string>> class_of(table.rows.size()), shown(table.rows.size());
    std::map<std::string, std::set<std::string>> shown_of_class;
    for (std::size_t r = 0; r < table.rows.size() && r < column->cells.size(); ++r) {
      const auto& row = table.rows[r];
      if (column->cells[r].missing || at >= row.size() || !row[at]) continue;
      class_of[r] = detail::xes_frame_activity_identity(column->cells[r]);
      shown[r] = detail::xes_frame_activity_label(column->cells[r]);
      shown_of_class[*class_of[r]].insert(*shown[r]);
      if (texts[r]) class_of_text.try_emplace(*texts[r], *class_of[r]);
    }
    // Round JE (observed black-box): a level whose objects are ints beside
    // floats alone becomes a float64 index (python::float_level), so its
    // classes named by an int print as floats; the other level apart.
    bool ints = false, floats = false;
    for (const auto& cell : column->cells) {
      if (cell.missing) continue;
      ints = ints || cell.value.kind == python::Scalar::Kind::kInt;
      floats = floats || cell.value.kind == python::Scalar::Kind::kFloat;
    }
    std::vector<python::Scalar> source_objects, target_objects;
    std::set<std::string> source_seen, target_seen;
    std::map<std::string, python::Scalar> source_value, target_value;
    if ((ints && floats) || std::any_of(shown_of_class.begin(), shown_of_class.end(),
                                        [](const auto& item) { return item.second.size() > 1; })) {
      const std::function<void(std::size_t, std::size_t)> listener = [&](std::size_t i, std::size_t j) {
        if (i < class_of.size() && class_of[i]) {
          if (source_label.try_emplace(*class_of[i], *shown[i]).second) source_value.emplace(*class_of[i], column->cells[i].value);
          if (source_seen.insert(*class_of[i]).second) source_objects.push_back(column->cells[i].value);
        }
        if (j < class_of.size() && class_of[j]) {
          if (target_label.try_emplace(*class_of[j], *shown[j]).second) target_value.emplace(*class_of[j], column->cells[j].value);
          if (target_seen.insert(*class_of[j]).second) target_objects.push_back(column->cells[j].value);
        }
      };
      struct Reset {
        ~Reset() { g_frame_pair_listener = nullptr; }
      } reset;
      g_frame_pair_listener = &listener;
      try {
        (void)discover_temporal_profile_xes_frame(data, options, explicit_start_key);
      } catch (const std::exception&) {
        source_label.clear();
        target_label.clear();
      }
      const auto floated = [](const std::vector<python::Scalar>& objects, std::map<std::string, std::string>& labels,
                              const std::map<std::string, python::Scalar>& values) {
        if (!python::float_level(objects)) return;
        for (auto& [identity, label] : labels)
          if (const auto found = values.find(identity);
              found != values.end() && found->second.kind == python::Scalar::Kind::kInt)
            label = python::str(python::real(std::strtod(python::str(found->second).c_str(), nullptr)));
      };
      floated(source_objects, source_label, source_value);
      floated(target_objects, target_label, target_value);
    }
  }
  const auto name = [&](const std::string& text, const std::map<std::string, std::string>& first) {
    if (const auto at_class = class_of_text.find(text); at_class != class_of_text.end())
      if (const auto found = first.find(at_class->second); found != first.end()) return found->second;
    if (const auto found = label_of.find(text); found != label_of.end()) return found->second;
    return text;
  };
  for (auto& entry : profile.entries) {
    entry.source = name(entry.source, source_label);
    entry.target = name(entry.target, target_label);
  }
  return profile;
}

// Round GZ (observed black-box): pandas groups the event pairs by their
// activities, factorizing each column with safe_sort: numbers and dates of
// a typed column that do not order raise numpy's TypeError there.
// Round JD (observed black-box): each level apart, the source first, its
// distinct objects in the order of the partial-order frame's pairs: the
// frame sorted by case, start and timestamp, each row joined with the later
// rows of its case whose start is not before its timestamp.
static void check_xes_frame_tp_groupby(const EventDataView& data, const TemporalProfileOptions& options) {
  if (data.kind() != EventDataKind::kEventTable) return;
  std::optional<EventTable> storage;
  const auto& table = detail::xes_frame_present_columns(*data.table(), storage, false);
  const auto column_at = [&](const std::string& name) -> std::optional<std::size_t> {
    const auto found = std::find(table.columns.begin(), table.columns.end(), name);
    if (found == table.columns.end()) return std::nullopt;
    return static_cast<std::size_t>(found - table.columns.begin());
  };
  const auto case_at = column_at(options.case_id_attribute);
  const auto completion_at = column_at(source_timestamp_key(options));
  if (!case_at || !completion_at) return;
  const auto start_at = column_at(target_timestamp_key(options)).value_or(*completion_at);
  const auto column = detail::xes_frame_activity_column(table, options.activity_attribute, false);
  if (!column || !column->typed) return;
  using Instant = std::pair<std::int64_t, std::uint32_t>;
  const auto instant = [&](const auto& row, std::size_t at) -> std::optional<Instant> {
    if (at >= row.size() || !row[at] || row[at]->is_null) return std::nullopt;
    const auto parsed = parse_timestamp_exact(row[at]->value);
    if (!parsed) return std::nullopt;
    return Instant{parsed->seconds, parsed->nanoseconds};
  };
  struct Row {
    std::size_t r;
    std::optional<Instant> start, completion;
  };
  std::map<std::string, std::vector<Row>> cases;
  for (std::size_t r = 0; r < table.rows.size() && r < column->cells.size(); ++r) {
    const auto& row = table.rows[r];
    if (*case_at >= row.size() || !row[*case_at] || row[*case_at]->is_null) continue;
    cases[row[*case_at]->value].push_back({r, instant(row, start_at), instant(row, *completion_at)});
  }
  // NaT sorts last.
  const auto before = [](const std::optional<Instant>& a, const std::optional<Instant>& b) {
    if (!a || !b) return a.has_value() && !b.has_value();
    return *a < *b;
  };
  std::vector<python::Scalar> sources, targets;
  std::set<std::string> seen_sources, seen_targets;
  const auto add = [&](std::vector<python::Scalar>& uniques, std::set<std::string>& seen, std::size_t r) {
    const auto& cell = column->cells[r];
    if (!cell.missing && seen.insert(detail::xes_frame_activity_identity(cell)).second) uniques.push_back(cell.value);
  };
  for (auto& [key, rows] : cases) {
    (void)key;
    std::stable_sort(rows.begin(), rows.end(), [&](const Row& a, const Row& b) {
      if (before(a.start, b.start)) return true;
      if (before(b.start, a.start)) return false;
      return before(a.completion, b.completion);
    });
    for (std::size_t i = 0; i < rows.size(); ++i) {
      if (!rows[i].completion) continue;
      for (std::size_t j = i + 1; j < rows.size(); ++j) {
        if (!rows[j].start || *rows[j].start < *rows[i].completion) continue;
        add(sources, seen_sources, rows[i].r);
        add(targets, seen_targets, rows[j].r);
      }
    }
  }
  for (const auto* uniques : {&sources, &targets}) {
    try {
      (void)python::safe_sort_order(*uniques);
    } catch (const python::TypeError& error) {
      throw std::invalid_argument("TypeError: " + detail::xes_frame_activity_type_error(*column, error.what()));
    }
  }
}

static TemporalProfile discover_temporal_profile_xes_frame_pairs(
    const EventDataView& data, const TemporalProfileOptions& requested, bool explicit_start_key);

// The groupby comes last: the frame's other errors (its columns, the pairs'
// time comparisons) come first.
TemporalProfile discover_temporal_profile_xes_frame(
    const EventDataView& data, const TemporalProfileOptions& requested, bool explicit_start_key) {
  const bool polars = data.kind() == EventDataKind::kLazyEventTable;
  if (!polars && data.kind() != EventDataKind::kEventTable)
    return discover_temporal_profile_xes_frame_pairs(data, requested, explicit_start_key);
  auto options = requested;
  options.activity_attribute = xes_frame_tp_activity_key(data, options, explicit_start_key);
  // Round GZ (observed black-box): pandas groups a typed column's equal
  // objects as one activity (ints past 2**53 a float64 column holds as one
  // float, 1 and True), Polars its equal values (an object column's copy
  // holds str() of each): each row's text becomes its group's first text.
  std::optional<EventTable> materialized, storage, merged;
  const EventTable* source = polars ? &materialized.emplace(data.lazy_table()->materialize()) : data.table();
  const auto& table = detail::xes_frame_present_columns(*source, storage, polars);
  if (const auto column = detail::xes_frame_activity_column(table, options.activity_attribute, polars);
      column && (column->typed || detail::xes_frame_activity_nan_only(column))) {
    const auto at = static_cast<std::size_t>(
        std::find(table.columns.begin(), table.columns.end(), options.activity_attribute) - table.columns.begin());
    const auto texts = xes_frame_tp_class_texts(table, *column, at, polars);
    for (std::size_t r = 0; r < table.rows.size() && r < column->cells.size(); ++r) {
      const auto& row = table.rows[r];
      if (at >= row.size() || !row[at]) continue;
      // Round HL (observed black-box): pandas' groupby drops a pair whose
      // activity is NaN (a float column's NaN cell) as it drops a gap; the
      // Polars copy reads that NaN as null and drops it too (round IF).
      if (column->cells[r].missing) {
        if (!row[at]->is_null) {
          if (!merged) merged = table;
          merged->rows[r][at]->is_null = true;
        }
        continue;
      }
      const auto& text = *texts[r];
      if (text == row[at]->value) continue;
      if (!merged) merged = table;
      merged->rows[r][at]->value = text;
    }
  }
  // Round HY (observed black-box): a trace id of float NaN is a gap as a
  // trace without one is: pandas' join on the case index meets every gap
  // with every other (the rows without a case one case), Polars' inner join
  // never matches its nulls.
  if (const auto found = std::find(table.columns.begin(), table.columns.end(), options.case_id_attribute);
      found != table.columns.end()) {
    const auto at = static_cast<std::size_t>(found - table.columns.begin());
    // Polars' String copy of an object column holds str() of each id, so
    // True and 'True' are one case.
    bool polars_text = false;
    std::vector<python::Scalar> cells;
    for (const auto& row : table.rows)
      cells.push_back(detail::frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, table.columns[at]));
    const auto case_dtype = detail::frame_key_column(std::move(cells)).dtype;
    if (polars) polars_text = case_dtype == detail::FrameKeyDtype::kObject;
    for (std::size_t r = 0; r < table.rows.size(); ++r) {
      const auto& row = merged ? merged->rows[r] : table.rows[r];
      if (at >= row.size() || !row[at] || row[at]->is_null) continue;
      const auto value = python::from_attribute(*row[at]);
      if (polars_text && !python::is_missing(value)) {
        const auto spelled = python::str(value);
        if (spelled == row[at]->value) continue;
        if (!merged) merged = table;
        merged->rows[r][at]->value = spelled;
        continue;
      }
      // Round IE: an int of a float64 case column is its float (2**63 and
      // 2**63 + 1 one case).
      if (case_dtype == detail::FrameKeyDtype::kFloat64 && value.kind == python::Scalar::Kind::kInt) {
        const auto spelled = python::str(detail::frame_key_object(value, case_dtype));
        if (!merged) merged = table;
        merged->rows[r][at]->value = spelled;
        continue;
      }
      if (value.kind != python::Scalar::Kind::kFloat || !std::isnan(value.real)) continue;
      if (!merged) merged = table;
      merged->rows[r][at]->is_null = true;
    }
  }
  std::optional<LazyEventTable> merged_lazy;
  if (merged && polars) merged_lazy = LazyEventTable::from_table(*merged);
  auto profile = discover_temporal_profile_xes_frame_pairs(
      merged_lazy ? EventDataView(*merged_lazy) : merged ? EventDataView(*merged) : data, requested, explicit_start_key);
  if (!polars) check_xes_frame_tp_groupby(data, options);
  return profile;
}

static TemporalProfile discover_temporal_profile_xes_frame_pairs(
    const EventDataView& data, const TemporalProfileOptions& requested, bool explicit_start_key) {
  auto options = requested;
  if (data.kind() == EventDataKind::kEventTable || data.kind() == EventDataKind::kLazyEventTable) {
    options.activity_attribute = xes_frame_tp_activity_key(data, options, explicit_start_key);
    // A start key other than the timestamp is read as given (round GB); the
    // routes pass the timestamp when none is given. The timestamp given as
    // the start key reads the same in pandas, while Polars selects it once
    // without the start alias.
    // Without a start key, the frame's own start column is read as if it
    // were given (round GC, observed black-box).
    const auto timestamp = source_timestamp_key(options);
    if (!explicit_start_key && timestamp != "start_timestamp" && detail::xes_frame_has_column(data, "start_timestamp")) {
      auto implicit = options;
      implicit.target_timestamp_attribute = "start_timestamp";
      return discover_temporal_profile_xes_frame(data, implicit, true);
    }
    // Round GP (observed black-box): without a start key pm4py's own start
    // key, start_timestamp, names the timestamp column itself or no column
    // (the timestamp is then its own start), whatever start the route fills
    // in.
    if (!explicit_start_key) {
      options.target_timestamp_attribute = timestamp;
      options.target_start_timestamp_attribute.clear();
    }
    const auto start = configured_attribute(options.target_timestamp_attribute, options.target_start_timestamp_attribute);
    const bool explicit_start =
        !start.empty() && (start != timestamp || (explicit_start_key && data.kind() == EventDataKind::kLazyEventTable));
    // pandas reads a start key naming the timestamp as the timestamp column
    // (round GP), not the frame's start_timestamp column.
    const std::string start_column = explicit_start ? start
        : data.kind() == EventDataKind::kEventTable && explicit_start_key ? timestamp : std::string("start_timestamp");
    detail::XesPandasTpVerdict verdict;
    // Round GP: with business hours pandas measures the kept pairs with
    // BusinessHours row by row (xes_pandas_tp's kPairs).
    std::vector<BusinessHourSlot> business_slots;
    if (options.use_business_hours) business_slots = normalized_slots(options);
    detail::check_xes_frame_columns(data, detail::XesFrameFamily::kTemporalProfile, options.case_id_attribute,
                                    options.activity_attribute, timestamp, start_column, explicit_start, &verdict,
                                    options.use_business_hours ? &business_slots : nullptr);
    // Round HY (observed black-box): keyed by the case column, the pair
    // frame holds the case once (pandas' join index, Polars' join key), so
    // the groupby over [activity, activity_2] raises (Polars' pairs too,
    // grouped in pandas).
    if (options.activity_attribute == options.case_id_attribute && !options.case_id_attribute.empty())
      throw std::invalid_argument("KeyError: \"['" + options.case_id_attribute + "_2'] not in index\"");
    if (verdict.kind == detail::XesPandasTpVerdict::Kind::kPairs) {
      const auto* table = data.table();
      const auto column = std::find(table->columns.begin(), table->columns.end(), options.activity_attribute);
      const auto at = static_cast<std::size_t>(column - table->columns.begin());
      const auto activity = [&](std::size_t row) -> const std::string* {
        if (column == table->columns.end()) return nullptr;
        const auto& cells = table->rows[row];
        if (at >= cells.size() || !cells[at] || cells[at]->is_null) return nullptr;
        return &cells[at]->value;
      };
      // groupby([activity, activity_2]) drops a pair with a missing
      // activity; the mean compensated, the deviation Welford's, in the pair
      // frame's order.
      struct Sums {
        std::uint64_t count = 0;
        double sum = 0.0, compensation = 0.0, mean = 0.0, squares = 0.0;
      };
      std::map<std::pair<std::string, std::string>, Sums> sums;
      for (const auto& [i, j, value] : verdict.pairs) {
        if (g_frame_pair_listener) (*g_frame_pair_listener)(i, j);
        const auto* source = activity(i);
        const auto* target = activity(j);
        if (!source || !target) continue;
        auto& entry = sums[{*source, *target}];
        ++entry.count;
        const double y = value - entry.compensation;
        const double t = entry.sum + y;
        entry.compensation = t - entry.sum - y;
        entry.sum = t;
        const double previous = entry.mean;
        entry.mean += (value - previous) / static_cast<double>(entry.count);
        entry.squares += (value - entry.mean) * (value - previous);
      }
      TemporalProfile profile;
      for (const auto& [key, entry] : sums) {
        TemporalProfileEntry out;
        out.source = key.first;
        out.target = key.second;
        out.count = entry.count;
        out.mean_seconds = entry.sum / static_cast<double>(entry.count);
        out.standard_deviation_seconds =
            entry.count > 1 ? std::sqrt(entry.squares / static_cast<double>(entry.count - 1)) : 0.0;
        profile.entries.push_back(std::move(out));
      }
      return profile;
    }
    // Round GN: typed columns that leave no pair, or one pair measured (a
    // datetime64 start less one object-column date, a TimedeltaArray).
    if (verdict.kind == detail::XesPandasTpVerdict::Kind::kEmpty) return TemporalProfile{};
    if (verdict.kind == detail::XesPandasTpVerdict::Kind::kSingle) {
      const auto* table = data.table();
      const auto column = std::find(table->columns.begin(), table->columns.end(), options.activity_attribute);
      TemporalProfile profile;
      if (column == table->columns.end()) return profile;
      const auto at = static_cast<std::size_t>(column - table->columns.begin());
      const auto activity = [&](std::size_t row) -> const std::string* {
        const auto& cells = table->rows[row];
        if (at >= cells.size() || !cells[at] || cells[at]->is_null) return nullptr;
        return &cells[at]->value;
      };
      const auto* source = activity(verdict.earlier);
      const auto* target = activity(verdict.later);
      if (!source || !target) return profile;
      // get_total_seconds: 86400 * days + seconds + 1e-6 * microseconds.
      const auto micros = verdict.micros;
      auto days = micros / 86400000000LL;
      auto rest = micros % 86400000000LL;
      if (rest < 0) {
        rest += 86400000000LL;
        --days;
      }
      const double seconds = 86400.0 * static_cast<double>(days) + static_cast<double>(rest / 1000000) +
                             1e-6 * static_cast<double>(rest % 1000000);
      TemporalProfileEntry entry;
      entry.source = *source;
      entry.target = *target;
      entry.count = 1;
      entry.mean_seconds = seconds;
      entry.standard_deviation_seconds = 0.0;
      profile.entries.push_back(std::move(entry));
      return profile;
    }
    // Round GN: a dates column's NaN floats, empty lists and valueless
    // values read as NaT (a null in Polars' copy).
    const std::vector<std::string> keys{timestamp, start_column};
    if (data.kind() == EventDataKind::kEventTable) {
      if (const auto gaps = detail::xes_frame_date_gaps_missing(*data.table(), keys))
        return discover_temporal_profile(EventDataView(*gaps), options);
    } else {
      // Polars with an explicit start key naming the timestamp: the UDF's
      // struct names its "_2" copy after it (round GP).
      const std::string start_name = explicit_start && start == timestamp ? timestamp : std::string();
      if (auto gaps = detail::xes_frame_date_gaps_missing(data.lazy_table()->materialize(), keys))
        return discover_temporal_profile_table(polars_partial_order_table(std::move(*gaps), options), options, true,
                                               start_name);
      if (!start_name.empty())
        return discover_temporal_profile_table(polars_partial_order_table(data.lazy_table()->materialize(), options),
                                               options, true, start_name);
    }
  }
  return discover_temporal_profile(data, options);
}

TemporalProfile discover_temporal_profile(
    const EventDataView& data, const TemporalProfileOptions& options) {
  switch (data.kind()) {
    case EventDataKind::kEventLog:
      return discover_temporal_profile_log(*data.log(), options);
    case EventDataKind::kEventStream:
      return discover_temporal_profile(*data.stream(), options);
    case EventDataKind::kEventTable:
      return discover_temporal_profile_dataframe(*data.table(), options);
    case EventDataKind::kLazyEventTable:
      return discover_temporal_profile(*data.lazy_table(), options);
  }
  throw std::invalid_argument("temporal profile: unsupported event-data input");
}

namespace {

// A pandas Timedelta between two exact instants in seconds, as pm4py's
// DataFrame code reads it: days * 86400 + seconds (an int), plus
// microseconds * 1e-6, plus nanoseconds * 1e-9, left to right.
double timedelta_seconds(const ParsedExactTimestamp& source, const ParsedExactTimestamp& target) {
  std::int64_t whole = target.seconds - source.seconds;
  std::int64_t fraction = static_cast<std::int64_t>(target.nanoseconds) - source.nanoseconds;
  if (fraction < 0) {
    fraction += 1000000000;
    --whole;
  }
  return static_cast<double>(whole) + static_cast<double>(fraction / 1000) * 1e-6 +
         static_cast<double>(fraction % 1000) * 1e-9;
}

// The pairs of a long case that can be out of range (round MU), handed to
// `check` in the order of the walk over every pair: the later events of one
// activity lie in time order, so only those before and after the range of the
// activity pair are looked at. The range is taken a little narrow, and `check`
// decides. False, with nothing checked, where an event has no time or activity
// or the case is not in time order.
template <typename TimeOf, typename NameOf, typename InOrder, typename EntryOf, typename Check>
bool check_long_case(std::size_t size, const TimeOf& time_of, const NameOf& name_of, const InOrder& in_order,
                     std::size_t names, const EntryOf& entry_of, double zeta, const Check& check) {
  std::vector<double> times(size);
  std::vector<std::uint32_t> activity(size);
  for (std::size_t k = 0; k < size; ++k) {
    const auto time = time_of(k);
    const auto name = name_of(k);
    if (!time || !std::isfinite(*time) || !name || !in_order(k) || (k > 0 && *time < times[k - 1])) return false;
    times[k] = *time;
    activity[k] = *name;
  }
  std::vector<std::vector<std::uint32_t>> places(names);
  for (std::size_t k = 0; k < size; ++k)
    if (activity[k] < names) places[activity[k]].push_back(static_cast<std::uint32_t>(k));
  std::vector<std::uint32_t> present;
  for (std::uint32_t name = 0; name < names; ++name)
    if (!places[name].empty()) present.push_back(name);
  std::vector<std::size_t> next(names, 0);
  std::vector<std::uint32_t> suspects;
  for (std::size_t i = 0; i + 1 < size; ++i) {
    if (activity[i] >= names) continue;
    ++next[activity[i]];
    suspects.clear();
    for (const auto target : present) {
      const auto* entry = entry_of(activity[i], target);
      if (entry == nullptr) continue;
      const auto& at = places[target];
      const auto from = at.begin() + static_cast<std::ptrdiff_t>(next[target]);
      const double middle = times[i] + entry->mean_seconds, reach = zeta * entry->standard_deviation_seconds;
      const double margin = 1e-3 + 1e-9 * (std::abs(entry->mean_seconds) + std::abs(reach));
      const double low = middle - reach + margin, high = middle + reach - margin;
      if (!(low < high)) {
        suspects.insert(suspects.end(), from, at.end());
        continue;
      }
      const auto before = std::partition_point(from, at.end(), [&](std::uint32_t k) { return times[k] <= low; });
      const auto after = std::partition_point(before, at.end(), [&](std::uint32_t k) { return times[k] < high; });
      suspects.insert(suspects.end(), from, before);
      suspects.insert(suspects.end(), after, at.end());
    }
    std::sort(suspects.begin(), suspects.end());
    for (const auto j : suspects) check(i, j);
  }
  return true;
}

// conform_temporal_profile_log; with `timedelta`, a duration without
// business hours is the pandas Timedelta between the two timestamps
// (pm4py's DataFrame conformance, round BJ, observed black-box) instead of
// the difference of their epoch seconds (its EventLog conformance).
// `ranks` as in discover_temporal_profile_ranked.
TemporalConformanceResult conform_log(const EventLog& log, const TemporalProfile& profile,
                                      const TemporalProfileOptions& options, bool timedelta,
                                      const PairRanks* ranks = nullptr, bool whole_seconds = false,
                                      bool profile_major = false, const PairRanks* orders = nullptr) {
  if (options.activity_attribute.empty()) {
    throw std::invalid_argument(
        "temporal profile: activity attribute must not be empty");
  }
  const auto profile_lookup = build_profile_lookup(profile);
  std::map<std::pair<std::string, std::string>, std::size_t> profile_positions;
  if (profile_major)
    for (std::size_t at = 0; at < profile.entries.size(); ++at)
      profile_positions.try_emplace({profile.entries[at].source, profile.entries[at].target}, at);
  validate_slots(options);
  const auto slots = options.use_business_hours ? normalized_slots(options)
                                                : std::vector<BusinessHourSlot>{};
  // Round FL: the DataFrame conformance (timedelta) reads the frame's UTC
  // Timestamps, as does the EventLog of a CSV upload.
  const bool utc_clock = timedelta || (log.dataframe_columns && log.dataframe_columns->csv_text);
  const auto& source_attribute = configured_attribute(
      options.source_timestamp_attribute,
      options.source_completion_timestamp_attribute);
  const auto& target_attribute = configured_attribute(
      options.target_timestamp_attribute,
      options.target_start_timestamp_attribute);

  TemporalConformanceResult result;
  const bool exact = timedelta && !options.use_business_hours;
  const auto exact_instant = [&](const Event& event, const std::string& attribute) {
    const auto* value = selected_event_value(event, attribute, "timestamp");
    return value == nullptr ? std::nullopt : parse_timestamp_exact(*value);
  };
  // Round MF: each event's activity, instants and profile name are worked
  // out at most once (the same calls, made lazily in the same order, so the
  // first error is the one the pairwise walk met), the pair is looked up by
  // the names' positions in the profile, and a big log's traces are walked
  // in parts on up to four threads (the first trace's error is raised).
  std::unordered_map<std::string_view, std::uint32_t> profile_names;
  for (const auto& [names, entry] : profile_lookup) {
    (void)entry;
    profile_names.try_emplace(names.first, static_cast<std::uint32_t>(profile_names.size()));
    profile_names.try_emplace(names.second, static_cast<std::uint32_t>(profile_names.size()));
  }
  const std::size_t name_count = profile_names.size();
  constexpr std::size_t kTableNames = 1024;
  std::vector<const TemporalProfileEntry*> pair_table;
  std::unordered_map<std::uint64_t, const TemporalProfileEntry*> pair_map;
  if (name_count <= kTableNames) pair_table.assign(name_count * name_count, nullptr);
  for (const auto& [names, entry] : profile_lookup) {
    const std::uint64_t source = profile_names.at(names.first), target = profile_names.at(names.second);
    if (name_count <= kTableNames) pair_table[source * name_count + target] = entry;
    else pair_map.emplace((source << 32) | target, entry);
  }
  const auto pair_entry = [&](std::uint32_t source, std::uint32_t target) -> const TemporalProfileEntry* {
    if (name_count <= kTableNames) return pair_table[static_cast<std::size_t>(source) * name_count + target];
    const auto found = pair_map.find((static_cast<std::uint64_t>(source) << 32) | target);
    return found == pair_map.end() ? nullptr : found->second;
  };
  constexpr std::uint32_t kNoName = std::numeric_limits<std::uint32_t>::max();
  const bool same_instants = source_attribute == target_attribute;
  // A lazily worked-out value of one event: unset until first asked.
  struct Instant {
    bool known = false;
    std::optional<double> value;
  };
  // The member's default is spelled out: MSVC cannot value-construct a local
  // class whose initializer names the enclosing function's constant.
  struct Activity {
    bool known = false;
    const std::string* value = nullptr;
    std::uint32_t name = std::numeric_limits<std::uint32_t>::max();
  };
  // A strict read raises at the first pair that meets a missing value, so a
  // case with one is walked pair by pair.
  const auto lacks_value = [&](const Trace& trace) {
    return std::any_of(trace.events.begin(), trace.events.end(), [&](const Event& event) {
      return selected_event_value(event, options.activity_attribute, "activity") == nullptr ||
             !event_instant(event, source_attribute, "", false, !timedelta);
    });
  };
  const auto conform_trace = [&](std::size_t t, std::vector<TemporalDeviation>& deviations) {
    const auto& trace = log.traces[t];
    const std::size_t size = trace.events.size();
    const auto* rank = ranks && t < ranks->size() && (*ranks)[t].size() == size ? &(*ranks)[t] : nullptr;
    const auto* order = orders && t < orders->size() && (*orders)[t].size() == size ? &(*orders)[t] : rank;
    // On a Polars frame (whole_seconds) the deviations follow the order of
    // the pair frame's join with the profile: by the later row's index, then
    // the earlier row's, or first by the profile's entry when the pair frame
    // has no more rows than the profile (Polars then probes the profile;
    // round FV, observed black-box).
    std::vector<std::tuple<std::size_t, std::int64_t, std::int64_t>> pair_ranks;
    std::vector<std::optional<ParsedExactTimestamp>> exact_sources, exact_targets;
    if (exact) {
      for (const auto& event : trace.events) {
        exact_sources.push_back(exact_instant(event, source_attribute));
        exact_targets.push_back(exact_instant(event, target_attribute));
      }
    }
    std::vector<Activity> activities(size);
    std::vector<Instant> source_times(size), source_locals, target_locals;
    std::vector<Instant> target_times_own;
    if (!same_instants) target_times_own.resize(size);
    auto& target_times = same_instants ? source_times : target_times_own;
    if (options.use_business_hours) {
      source_locals.resize(size);
      if (!same_instants) target_locals.resize(size);
    }
    auto& target_local_memo = same_instants ? source_locals : target_locals;
    const auto activity_of = [&](std::size_t k) -> const Activity& {
      auto& memo = activities[k];
      if (!memo.known) {
        memo.value = selected_event_value(trace.events[k], options.activity_attribute, "activity");
        if (memo.value == nullptr && options.strict_attributes)
          throw std::invalid_argument("temporal profile: selected activity attribute is missing");
        if (memo.value != nullptr)
          if (const auto found = profile_names.find(*memo.value); found != profile_names.end()) memo.name = found->second;
        memo.known = true;
      }
      return memo;
    };
    const auto instant_of = [&](std::vector<Instant>& memo, std::size_t k, const std::string& attribute) {
      if (!memo[k].known) {
        memo[k].value = event_instant(trace.events[k], attribute, "", options.strict_attributes, !timedelta);
        memo[k].known = true;
      }
      return memo[k].value;
    };
    const auto local_of = [&](std::vector<Instant>& memo, std::size_t k, const std::string& attribute) {
      if (!memo[k].known) {
        memo[k].value = event_local_instant(trace.events[k], attribute, "", options.strict_attributes, utc_clock);
        memo[k].known = true;
      }
      return memo[k].value;
    };
    // The pair of events i and j, with event i's values.
    const auto check_pair = [&](std::size_t i, std::size_t j, const std::optional<double>& source_time,
                                const std::optional<double>& source_local, const Activity& source_activity) {
      const auto& target_activity = activity_of(j);
      if (target_activity.value == nullptr) return;
      if (source_activity.name == kNoName || target_activity.name == kNoName) return;
      const auto* entry = pair_entry(source_activity.name, target_activity.name);
      if (entry == nullptr) return;
      const auto target_time = instant_of(target_times, j, target_attribute);
      if (!target_time) return;
      if (exact && exact_sources[i] && exact_targets[j]
              ? std::tie(exact_targets[j]->seconds, exact_targets[j]->nanoseconds) <
                    std::tie(exact_sources[i]->seconds, exact_sources[i]->nanoseconds)
              : *target_time < *source_time)
        return;
      const auto target_local =
          options.use_business_hours ? local_of(target_local_memo, j, target_attribute) : target_time;
      if (!target_local) return;
      // Polars measures the flow with Duration.total_seconds(), whole
      // seconds (round FV); the gap is never negative here.
      const double duration =
          exact && exact_sources[i] && exact_targets[j]
              ? whole_seconds ? static_cast<double>(exact_targets[j]->seconds - exact_sources[i]->seconds -
                                                    (exact_targets[j]->nanoseconds < exact_sources[i]->nanoseconds ? 1 : 0))
                              : timedelta_seconds(*exact_sources[i], *exact_targets[j])
              : elapsed_between(*source_time, *target_time, *source_local, *target_local, options,
                                options.use_business_hours ? &slots : nullptr);
      const double difference = std::abs(duration - entry->mean_seconds);
      double distance = 0.0;
      bool sentinel = false;
      if (entry->standard_deviation_seconds == 0.0) {
        if (difference == 0.0) return;
        // The reference reports the integer sys.maxsize.
        distance = static_cast<double>(
            std::numeric_limits<std::int64_t>::max());
        sentinel = true;
      } else {
        distance = difference / entry->standard_deviation_seconds;
      }
      if (!(distance > options.zeta)) return;
      deviations.push_back({trace.case_id, *source_activity.value,
                            *target_activity.value, duration, distance, sentinel});
      if (whole_seconds && rank)
        pair_ranks.emplace_back(profile_major ? profile_positions.at({*source_activity.value, *target_activity.value}) : 0,
                                (*order)[j], (*order)[i]);
    };
    if (size >= detail::temporal_long_cases().check_events && !rank && same_instants && !options.use_business_hours &&
        !(options.strict_attributes && lacks_value(trace)) &&
        check_long_case(size, [&](std::size_t k) { return instant_of(source_times, k, source_attribute); },
                        [&](std::size_t k) -> std::optional<std::uint32_t> {
                          const auto& activity = activity_of(k);
                          if (activity.value == nullptr) return std::nullopt;
                          return activity.name == kNoName ? static_cast<std::uint32_t>(name_count) : activity.name;
                        },
                        [&](std::size_t k) { return !exact || (exact_sources[k] && (k == 0 || std::tie(exact_sources[k - 1]->seconds, exact_sources[k - 1]->nanoseconds) <= std::tie(exact_sources[k]->seconds, exact_sources[k]->nanoseconds))); },
                        name_count, pair_entry, options.zeta,
                        [&](std::size_t i, std::size_t j) {
                          const auto time = instant_of(source_times, i, source_attribute);
                          check_pair(i, j, time, time, activity_of(i));
                        }))
      return;
    for (std::size_t i = 0; i + (rank ? 0 : 1) < size; ++i) {
      const auto source_time = instant_of(source_times, i, source_attribute);
      if (!source_time) continue;
      const auto& source_activity = activity_of(i);
      if (source_activity.value == nullptr) continue;
      const auto source_local =
          options.use_business_hours ? local_of(source_locals, i, source_attribute) : source_time;
      if (!source_local) continue;
      for (std::size_t j = rank ? 0 : i + 1; j < size; ++j) {
        if (rank && (*rank)[j] <= (*rank)[i]) continue;
        check_pair(i, j, source_time, source_local, source_activity);
      }
    }
    if (whole_seconds && rank && deviations.size() > 1) {
      std::vector<std::size_t> sorted_at(deviations.size());
      std::iota(sorted_at.begin(), sorted_at.end(), std::size_t{0});
      std::stable_sort(sorted_at.begin(), sorted_at.end(),
                       [&](std::size_t left, std::size_t right) { return pair_ranks[left] < pair_ranks[right]; });
      std::vector<TemporalDeviation> sorted;
      sorted.reserve(deviations.size());
      for (const auto at : sorted_at) sorted.push_back(std::move(deviations[at]));
      deviations = std::move(sorted);
    }
  };
  result.resize(log.traces.size());
  const bool literal_activity = literal_activity_key_flag();
  detail::in_parallel_parts(log.traces.size(), detail::temporal_conformance_traces_per_thread(), [&](std::size_t begin, std::size_t end) {
    const LiteralActivityKeyScope literal(literal_activity);
    for (std::size_t t = begin; t < end; ++t) conform_trace(t, result[t]);
  });
  return result;
}

}  // namespace

TemporalConformanceResult conform_temporal_profile_log(
    const EventLog& log, const TemporalProfile& profile,
    const TemporalProfileOptions& options) {
  return conform_log(log, profile, options, false);
}

namespace {

// The rows of pandas' pair frame over temporal_table_to_log's log: the
// pairs of rows of one case where the first comes first (by "@@index" when
// `ranks` hold it, else in the sorted order) and has a completion no later
// than the second's start (NaT on either side pairs nothing).
std::size_t pandas_pair_rows(const EventLog& log, const PairRanks& ranks) {
  const auto instant = [](const Event& event, const std::string& attribute) {
    const auto* value = selected_event_value(event, attribute, "timestamp");
    return value ? parse_timestamp_exact(*value) : std::nullopt;
  };
  const std::string source_attribute, target_attribute = "__minera_temporal_target";
  std::size_t count = 0;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& events = log.traces[t].events;
    const auto* rank = t < ranks.size() && ranks[t].size() == events.size() ? &ranks[t] : nullptr;
    for (std::size_t i = 0; i < events.size(); ++i) {
      const auto completion = instant(events[i], source_attribute);
      if (!completion) continue;
      for (std::size_t j = rank ? 0 : i + 1; j < events.size(); ++j) {
        if (rank && (*rank)[j] <= (*rank)[i]) continue;
        const auto start = instant(events[j], target_attribute);
        if (start && std::tie(completion->seconds, completion->nanoseconds) <= std::tie(start->seconds, start->nanoseconds))
          ++count;
      }
    }
  }
  return count;
}

// pm4py's frame conformance merges the row pairs with the profile's frame on
// the two activity columns; the frame of an empty profile has no columns, so
// pandas raises KeyError on the activity key and Polars a column-not-found
// error, after the frame's own columns were checked (round DS, observed
// black-box; the EventLog conformance lists every case without deviations).
// `merge_dtype`, when set, is the pandas dtype of the frame's activity
// column where it is numeric or datetime: pandas' merge of a non-empty pair
// frame with the profile's frame, whose labels are str, raises its
// ValueError (round HM, observed black-box; an empty profile's KeyError
// comes first, an empty pair frame merges).
TemporalConformanceResult conform_table(const EventTable& table, const TemporalProfile& profile,
                                        const TemporalProfileOptions& options, bool lazy, bool whole_seconds = false,
                                        std::optional<std::size_t> pair_rows = std::nullopt,
                                        const std::string& polars_start_name = {},
                                        const std::string& polars_timestamp_name = {},
                                        const std::string& merge_dtype = {}) {
  std::vector<std::size_t> case_first_rows;
  PairRanks ranks, orders;
  auto log = temporal_table_to_log(table, options, &case_first_rows, &ranks, &orders);
  if (profile.entries.empty()) {
    if (lazy)
      throw std::invalid_argument("unable to find column \"" + options.activity_attribute +
                                  "\"; valid columns: []");
    throw std::invalid_argument("KeyError: '" + options.activity_attribute + "'");
  }
  if (!lazy && !merge_dtype.empty()) {
    // pandas' pair frame keeps the rows whose activity is missing (an XES
    // frame's NaN-only float column, round JI, observed black-box): they
    // count towards the pairs that make the merge raise.
    static const std::function<void(std::size_t, std::size_t)> kIgnorePairs = [](std::size_t, std::size_t) {};
    struct Reset {
      const std::function<void(std::size_t, std::size_t)>* previous;
      ~Reset() { g_frame_pair_listener = previous; }
    } reset{g_frame_pair_listener};
    g_frame_pair_listener = &kIgnorePairs;
    PairRanks gap_ranks;
    const auto gap_log = temporal_table_to_log(table, options, nullptr, &gap_ranks, nullptr);
    if (pandas_pair_rows(gap_log, gap_ranks) > 0)
      throw std::invalid_argument(detail::pandas_profile_merge_error(merge_dtype, options.activity_attribute));
  }
  if (lazy && whole_seconds) {
    validate_slots(options);
    check_polars_business_pairs(table, options, polars_start_name, polars_timestamp_name);
  }
  // pm4py's DataFrame conformance lists the cases in the order of their
  // first rows (an XES upload's frame in file order), not by case id, and
  // takes its durations as pandas Timedeltas (round BJ, observed black-box);
  // each case's rows stay sorted by time. A case is listed even when none of
  // its rows can pair, the rows without a case as one more (round BL).
  std::vector<std::pair<std::size_t, std::size_t>> first_rows;
  first_rows.reserve(log.traces.size());
  for (std::size_t index = 0; index < log.traces.size(); ++index)
    first_rows.emplace_back(case_first_rows[index], index);
  if (!std::is_sorted(first_rows.begin(), first_rows.end())) {
    std::sort(first_rows.begin(), first_rows.end());
    std::vector<Trace> ordered;
    PairRanks ordered_ranks, ordered_orders;
    ordered.reserve(log.traces.size());
    for (const auto& [first, index] : first_rows) {
      ordered.push_back(std::move(log.traces[index]));
      if (!ranks.empty()) ordered_ranks.push_back(std::move(ranks[index]));
      if (!orders.empty()) ordered_orders.push_back(std::move(orders[index]));
    }
    log.traces = std::move(ordered);
    ranks = std::move(ordered_ranks);
    orders = std::move(ordered_orders);
  }
  // Without an "@@index" column (a CSV upload's frame order), the pair frame
  // of a Polars frame counts the pairs of the log's ranked rows.
  if (whole_seconds && !pair_rows && !ranks.empty()) {
    // temporal_table_to_log keeps each row's completion as the event's
    // timestamp and its start as "__minera_temporal_target" (round GS: the
    // configured keys found no start column there, so every CSV frame's
    // pair frame read as empty and the deviations went profile first).
    const std::string source_attribute;
    const std::string target_attribute = "__minera_temporal_target";
    const auto instant = [](const Event& event, const std::string& attribute) {
      const auto* value = selected_event_value(event, attribute, "timestamp");
      return value ? parse_timestamp_exact(*value) : std::nullopt;
    };
    std::size_t count = 0;
    for (std::size_t t = 0; t < log.traces.size(); ++t) {
      const auto& events = log.traces[t].events;
      if (ranks[t].size() != events.size()) continue;
      for (std::size_t i = 0; i < events.size(); ++i) {
        const auto completion = instant(events[i], source_attribute);
        if (!completion) continue;
        for (std::size_t j = 0; j < events.size(); ++j) {
          if (ranks[t][j] <= ranks[t][i]) continue;
          const auto start = instant(events[j], target_attribute);
          if (start && std::tie(completion->seconds, completion->nanoseconds) <= std::tie(start->seconds, start->nanoseconds))
            ++count;
        }
      }
    }
    pair_rows = count;
  }
  return conform_log(log, profile, normalized_table_options(options), true,
                     ranks.empty() ? nullptr : &ranks, whole_seconds,
                     whole_seconds && pair_rows && *pair_rows <= profile.entries.size(),
                     orders.empty() ? nullptr : &orders);
}

// The rows of pm4py's Polars pair frame over a polars_partial_order_table:
// the pairs of rows of one case where the first has the lower "@@index" and
// a completion no later than the second's start; nullopt when an index is
// not an integer.
std::optional<std::size_t> polars_pair_rows(const EventTable& table, const TemporalProfileOptions& options) {
  const auto columns = temporal_table_columns(table, options);
  const auto index_at = std::find(table.columns.begin(), table.columns.end(), "@@index");
  if (index_at == table.columns.end()) return std::nullopt;
  const auto index_column = static_cast<std::size_t>(index_at - table.columns.begin());
  struct PairRow {
    std::int64_t index = 0;
    std::optional<ParsedExactTimestamp> completion, start;
  };
  std::map<std::string, std::vector<PairRow>> cases;
  for (const auto& row : table.rows) {
    const auto* case_id = table_value(row, columns.case_id);
    const auto* index = table_value(row, index_column);
    if (!case_id) continue;
    PairRow item;
    if (!index) return std::nullopt;
    const auto [end, error] = std::from_chars(index->data(), index->data() + index->size(), item.index);
    if (error != std::errc{} || end != index->data() + index->size()) return std::nullopt;
    const auto exact = [&](std::size_t column) -> std::optional<ParsedExactTimestamp> {
      const auto* value = table_value(row, column);
      return value && !value->empty() ? parse_timestamp_exact(*value) : std::nullopt;
    };
    item.completion = exact(columns.source_timestamp);
    item.start = exact(columns.target_timestamp);
    cases[*case_id].push_back(item);
  }
  std::size_t count = 0;
  for (const auto& [case_id, rows] : cases)
    for (const auto& first : rows) {
      if (!first.completion) continue;
      for (const auto& second : rows)
        if (first.index < second.index && second.start &&
            std::tie(first.completion->seconds, first.completion->nanoseconds) <=
                std::tie(second.start->seconds, second.start->nanoseconds))
          ++count;
    }
  return count;
}

// pm4py's conformance on a Polars frame lists a case for every unique case
// value (the missing one too, which Polars' unique() lists in no fixed
// order), pairs rows in Polars' partial order (as the discovery) and
// measures each pair in whole seconds; the inner join on the case column
// never pairs a row without a case, so that case has no deviations (round
// FV, observed black-box). The cases are listed by first row, as the
// DataFrame conformance lists them.
TemporalConformanceResult conform_lazy_table(EventTable table, const TemporalProfile& profile,
                                             const TemporalProfileOptions& options,
                                             const std::string& polars_start_name = {},
                                             const std::string& polars_timestamp_name = {}) {
  const auto columns = temporal_table_columns(table, options);
  std::optional<std::size_t> missing_at;
  {
    std::set<std::string> seen;
    for (const auto& row : table.rows) {
      const auto* value = table_value(row, columns.case_id);
      if (!value) {
        missing_at = seen.size();
        break;
      }
      seen.insert(*value);
    }
  }
  auto paired = polars_partial_order_table(std::move(table), options);
  auto result = conform_table(paired, profile, options, true, true,
                              options.frame_index_rows ? std::nullopt : polars_pair_rows(paired, options),
                              polars_start_name, polars_timestamp_name);
  if (missing_at) result.insert(result.begin() + static_cast<std::ptrdiff_t>(std::min(*missing_at, result.size())),
                                std::vector<TemporalDeviation>{});
  return result;
}

}  // namespace

TemporalConformanceResult conform_temporal_profile_dataframe(
    const EventTable& table, const TemporalProfile& profile,
    const TemporalProfileOptions& options) {
  return conform_table(table, profile, options, false);
}

TemporalConformanceResult conform_temporal_profile_dataframe_merge(
    const EventTable& table, const TemporalProfile& profile, const TemporalProfileOptions& options,
    const std::string& merge_dtype) {
  return conform_table(table, profile, options, false, false, std::nullopt, {}, {}, merge_dtype);
}

TemporalConformanceResult conform_temporal_profile(
    const EventDataView& data, const TemporalProfile& profile,
    const TemporalProfileOptions& options) {
  switch (data.kind()) {
    case EventDataKind::kEventLog:
      return conform_temporal_profile_log(*data.log(), profile, options);
    case EventDataKind::kEventStream:
      return conform_temporal_profile_log(temporal_stream_log(*data.stream(), options), profile,
                                          options);
    case EventDataKind::kEventTable:
      return conform_temporal_profile_dataframe(*data.table(), profile,
                                                options);
    case EventDataKind::kLazyEventTable:
      return conform_lazy_table(data.lazy_table()->materialize(), profile, options);
  }
  throw std::invalid_argument("temporal profile: unsupported event-data input");
}

namespace {

// Polars' conformance without the activity column (round GQ, observed
// black-box): the pairs are measured, then the select of the activity
// columns fails over the joined frame's columns.
std::string polars_conformance_missing_activity(const EventTable& table, const std::string& case_key,
                                                const std::string& activity_key, const std::string& timestamp,
                                                const std::string& start, bool start_held, bool business) {
  const auto has = [&](const std::string& name) {
    return std::find(table.columns.begin(), table.columns.end(), name) != table.columns.end();
  };
  const bool own_start = start == timestamp;
  std::vector<std::string> selected;
  for (const auto& column : table.columns)
    if (column == case_key || column == timestamp || (start_held && !own_start && column == start))
      selected.push_back(column);
  const bool aliased = !own_start && !start_held;
  if (aliased) selected.push_back(start);
  (void)has;
  std::vector<std::string> valid{"@@index"};
  valid.insert(valid.end(), selected.begin(), selected.end());
  valid.push_back("@@index_2");
  for (const auto& column : selected)
    if (column != case_key) valid.push_back(column + "_2");
  valid.push_back("@@flow_time");
  const auto col = [](const std::string& name) { return "col(" + detail::polars_frame_quoted(name) + ")"; };
  std::string message = "unable to find column " + detail::polars_frame_quoted(activity_key) + "; valid columns: [";
  for (std::size_t i = 0; i < valid.size(); ++i) message += (i ? ", " : "") + detail::polars_frame_quoted(valid[i]);
  message += "]";
  if (const auto hint = detail::polars_column_hint(activity_key, valid))
    message += "\n\nDid you mean " + detail::polars_frame_quoted(*hint) + "?";
  const auto later = start + "_2";
  message += "\n\nResolved plan until failure:\n\n\t---> FAILED HERE RESOLVING 'select' <---\n WITH_COLUMNS:\n [";
  message += business ? col(timestamp) + ".as_struct([" + col(later) + "]).python_udf()"
                      : "((" + col(later) + " - " + col(timestamp) + ")).dt.total_seconds()";
  message += ".alias(\"@@flow_time\")] \n  FILTER " + col(timestamp) + " <= " + col(later) +
             "\n  FROM\n    FILTER col(\"@@index\") < col(\"@@index_2\")\n    FROM\n      INNER JOIN:\n";
  std::string sort = "[" + col(case_key) + ", " + col(start) + ", " + col(timestamp) + "]";
  std::string select = "[";
  for (std::size_t i = 0; i < selected.size(); ++i) select += (i ? ", " : "") + col(selected[i]);
  select += "]";
  for (const char* side : {"LEFT", "RIGHT"}) {
    message += "      " + std::string(side) + " PLAN ON: [" + col(case_key) +
               "]\n        ROW INDEX name: @@index, offset: 0\n          SORT BY " + sort + "\n            SELECT " +
               select + "\n";
    std::string pad = "              ";
    if (aliased) {
      message += "               WITH_COLUMNS:\n               [" + col(timestamp) + ".alias(" +
                 detail::polars_frame_quoted(start) + ")] \n";
      pad = "                ";
    }
    message += pad + detail::polars_df_node(table.columns) + "\n";
  }
  message += "      END INNER JOIN\n\nThis error occurred with the following context stack:\n";
  int at = 0;
  for (const char* name : {"select", "join left", "join", "filter", "select"})
    message += "\t[" + std::to_string(++at) + "] '" + name + "'\n";
  return message;
}

}  // namespace

// pm4py's temporal profile conformance on an XES upload's frame shape (round
// GQ, observed black-box on pm4py 2.7.22): the start key resolves as the
// discovery's (discover_temporal_profile_xes_frame), the case column is read
// before anything else (pandas KeyError, Polars' select), then the pairs are
// built, compared and measured as the discovery builds them, with its errors
// (Polars' plan errors at the result's select); the pairs whose activities
// the profile holds deviate as in conform_log, listed per case in the order
// of the cases' first rows.
TemporalConformanceResult conform_temporal_profile_xes_frame(
    const EventDataView& data, const TemporalProfile& profile, const TemporalProfileOptions& requested,
    bool explicit_start_key) {
  const bool polars = data.kind() == EventDataKind::kLazyEventTable;
  if (!polars && data.kind() != EventDataKind::kEventTable) return conform_temporal_profile(data, profile, requested);
  auto options = requested;
  const auto timestamp = source_timestamp_key(options);
  if (!explicit_start_key && timestamp != "start_timestamp" && detail::xes_frame_has_column(data, "start_timestamp")) {
    auto implicit = options;
    implicit.target_timestamp_attribute = "start_timestamp";
    return conform_temporal_profile_xes_frame(data, profile, implicit, true);
  }
  if (!explicit_start_key) {
    options.target_timestamp_attribute = timestamp;
    options.target_start_timestamp_attribute.clear();
  }
  const auto start = configured_attribute(options.target_timestamp_attribute, options.target_start_timestamp_attribute);
  const bool explicit_start =
      !start.empty() && (start != timestamp || (explicit_start_key && polars));
  const std::string start_column = explicit_start ? start
      : !polars && explicit_start_key ? timestamp : std::string("start_timestamp");
  std::optional<EventTable> materialized;
  const EventTable* source = polars ? &materialized.emplace(data.lazy_table()->materialize()) : data.table();
  std::optional<EventTable> storage;
  const auto& present = detail::xes_frame_present_columns(*source, storage, polars);
  const auto has = [&](const std::string& name) {
    return std::find(present.columns.begin(), present.columns.end(), name) != present.columns.end();
  };
  if (!has(options.case_id_attribute)) {
    if (!polars) throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr(options.case_id_attribute));
    throw std::invalid_argument(
        detail::polars_df_missing_column_error(options.case_id_attribute, present.columns, {"select"}, "select"));
  }
  detail::XesPandasTpVerdict verdict;
  std::vector<BusinessHourSlot> business_slots;
  if (options.use_business_hours) business_slots = normalized_slots(options);
  try {
    detail::check_xes_frame_columns(data, detail::XesFrameFamily::kTemporalProfile, options.case_id_attribute,
                                    options.activity_attribute, timestamp, start_column, explicit_start, &verdict,
                                    options.use_business_hours ? &business_slots : nullptr);
  } catch (const std::invalid_argument& error) {
    if (!polars) throw;
    const std::string message = error.what();
    // The discovery's KeyError on the missing activity pair: the
    // conformance measures the pairs first.
    if (!has(options.activity_attribute) && has(timestamp) && message.starts_with("KeyError: "))
      throw std::invalid_argument(polars_conformance_missing_activity(
          present, options.case_id_attribute, options.activity_attribute, timestamp,
          explicit_start ? start : start_column == timestamp ? timestamp : std::string("start_timestamp"),
          explicit_start && has(start), options.use_business_hours));
    throw std::invalid_argument(detail::polars_conformance_plan_error(message));
  }
  // pandas' merge of the pairs with the profile's str labels (round HM).
  // A bool column's cells, and an object column's cells of other objects
  // than str, merge but never equal a str label (round HM, observed
  // black-box: no deviation).
  std::string merge_dtype;
  std::vector<bool> unmatched;
  if (!polars && !profile.entries.empty())
    if (const auto column = detail::xes_frame_activity_column(present, options.activity_attribute, false)) {
      merge_dtype = detail::xes_frame_merge_dtype(*column);
      if (column->dtype == detail::XesFrameDtype::kBool || column->dtype == detail::XesFrameDtype::kObject) {
        unmatched.assign(present.rows.size(), false);
        for (std::size_t r = 0; r < column->cells.size() && r < unmatched.size(); ++r)
          unmatched[r] = !column->cells[r].missing && column->cells[r].type != "str";
        if (std::none_of(unmatched.begin(), unmatched.end(), [](bool u) { return u; })) unmatched.clear();
      }
    }
  if (verdict.kind == detail::XesPandasTpVerdict::Kind::kPairs ||
      verdict.kind == detail::XesPandasTpVerdict::Kind::kSingle ||
      verdict.kind == detail::XesPandasTpVerdict::Kind::kEmpty) {
    if (!merge_dtype.empty() && (verdict.kind == detail::XesPandasTpVerdict::Kind::kSingle ||
                                 (verdict.kind == detail::XesPandasTpVerdict::Kind::kPairs && !verdict.pairs.empty())))
      throw std::invalid_argument(detail::pandas_profile_merge_error(merge_dtype, options.activity_attribute));
    const auto& table = present;
    const auto cases = detail::xes_typed_column(table, options.case_id_attribute, polars);
    const auto column = std::find(table.columns.begin(), table.columns.end(), options.activity_attribute);
    const auto at = static_cast<std::size_t>(column - table.columns.begin());
    const auto activity = [&](std::size_t row) -> const std::string* {
      if (column == table.columns.end()) return nullptr;
      if (row < unmatched.size() && unmatched[row]) return nullptr;
      const auto& cells = table.rows[row];
      if (at >= cells.size() || !cells[at] || cells[at]->is_null) return nullptr;
      return &cells[at]->value;
    };
    // The cases by first row (the rows without a case one more case).
    const auto case_key = [&](std::size_t row) -> std::string {
      if (!cases) return {};
      const auto& cell = cases->cells[row];
      if (detail::xes_cell_null(cell)) return std::string("\x1fnull");
      return cell.kind == detail::PlusCellKind::kText ? "s" + cell.text : "o" + std::to_string(row);
    };
    std::map<std::string, std::size_t> case_of;
    std::vector<std::string> case_ids;
    std::vector<std::size_t> row_case(table.rows.size(), 0);
    for (std::size_t row = 0; row < table.rows.size(); ++row) {
      const auto key = case_key(row);
      const auto [it, inserted] = case_of.emplace(key, case_ids.size());
      if (inserted) case_ids.push_back(cases && cases->cells[row].kind == detail::PlusCellKind::kText ? cases->cells[row].text
                                                                                              : std::string());
      row_case[row] = it->second;
    }
    TemporalConformanceResult result(case_ids.size());
    const auto lookup = build_profile_lookup(profile);
    const auto deviate = [&](std::size_t earlier, std::size_t later, double duration) {
      const auto* source_activity = activity(earlier);
      const auto* target_activity = activity(later);
      if (!source_activity || !target_activity) return;
      const auto found = lookup.find({*source_activity, *target_activity});
      if (found == lookup.end()) return;
      const auto* entry = found->second;
      const double difference = std::abs(duration - entry->mean_seconds);
      double distance = 0.0;
      bool sentinel = false;
      if (entry->standard_deviation_seconds == 0.0) {
        if (difference == 0.0) return;
        distance = static_cast<double>(std::numeric_limits<std::int64_t>::max());
        sentinel = true;
      } else {
        distance = difference / entry->standard_deviation_seconds;
      }
      if (!(distance > options.zeta)) return;
      const auto c = row_case[earlier];
      result[c].push_back({case_ids[c], *source_activity, *target_activity, duration, distance, sentinel});
    };
    if (verdict.kind == detail::XesPandasTpVerdict::Kind::kPairs) {
      for (const auto& [i, j, value] : verdict.pairs) deviate(i, j, value);
    } else if (verdict.kind == detail::XesPandasTpVerdict::Kind::kSingle) {
      const auto micros = verdict.micros;
      auto days = micros / 86400000000LL;
      auto rest = micros % 86400000000LL;
      if (rest < 0) {
        rest += 86400000000LL;
        --days;
      }
      deviate(verdict.earlier, verdict.later,
              86400.0 * static_cast<double>(days) + static_cast<double>(rest / 1000000) +
                  1e-6 * static_cast<double>(rest % 1000000));
    }
    return result;
  }
  const std::vector<std::string> keys{timestamp, start_column};
  if (!polars) {
    const auto gaps = detail::xes_frame_date_gaps_missing(*data.table(), keys);
    const EventDataView view = gaps ? EventDataView(*gaps) : data;
    // With business hours an empty pair frame fails as the discovery's
    // does (round GP there).
    if (options.use_business_hours) {
      try {
        (void)discover_temporal_profile(view, options);
      } catch (const std::invalid_argument& error) {
        if (std::string_view(error.what()) == detail::kPandasBusinessEmptyFlow) throw;
      }
    }
    if (!unmatched.empty()) {
      auto marked = *view.table();
      const auto found = std::find(marked.columns.begin(), marked.columns.end(), options.activity_attribute);
      const auto at = static_cast<std::size_t>(found - marked.columns.begin());
      for (std::size_t r = 0; r < marked.rows.size() && r < unmatched.size(); ++r)
        if (unmatched[r] && at < marked.rows[r].size() && marked.rows[r][at])
          marked.rows[r][at]->value.insert(0, "\x1f");
      return conform_table(marked, profile, options, false, false, std::nullopt, {}, {}, merge_dtype);
    }
    return conform_table(*view.table(), profile, options, false, false, std::nullopt, {}, {}, merge_dtype);
  }
  const std::string start_name = explicit_start && start == timestamp ? timestamp : std::string();
  if (auto gaps = detail::xes_frame_date_gaps_missing(*source, keys))
    return conform_lazy_table(std::move(*gaps), profile, options, start_name);
  return conform_lazy_table(*source, profile, options, start_name);
}

TemporalProfile discover_temporal_profile_named_start(const EventDataView& data,
                                                     const TemporalProfileOptions& options,
                                                     const std::string& polars_start_name,
                                                     const std::string& polars_timestamp_name) {
  if (data.kind() != EventDataKind::kLazyEventTable || (polars_start_name.empty() && polars_timestamp_name.empty()))
    return discover_temporal_profile(data, options);
  return discover_temporal_profile_table(polars_partial_order_table(data.lazy_table()->materialize(), options), options,
                                         true, polars_start_name, polars_timestamp_name);
}

TemporalConformanceResult conform_temporal_profile_named_start(const EventDataView& data,
                                                               const TemporalProfile& profile,
                                                               const TemporalProfileOptions& options,
                                                               const std::string& polars_start_name,
                                                               const std::string& polars_timestamp_name) {
  if (data.kind() != EventDataKind::kLazyEventTable || (polars_start_name.empty() && polars_timestamp_name.empty()))
    return conform_temporal_profile(data, profile, options);
  return conform_lazy_table(data.lazy_table()->materialize(), profile, options, polars_start_name,
                            polars_timestamp_name);
}

std::vector<TemporalDeviation> check_temporal_profile_conformance(
    const EventLog& log, const TemporalProfile& profile,
    const TemporalProfileOptions& options) {
  const auto grouped = conform_temporal_profile_log(log, profile, options);
  std::vector<TemporalDeviation> flattened;
  for (const auto& trace : grouped) {
    flattened.insert(flattened.end(), trace.begin(), trace.end());
  }
  return flattened;
}

namespace {

using FrameCases = std::map<const Trace*, std::vector<FrameProfileRow>>;

// A row's case group: its trace, or none for a row without a case.
const Trace* frame_case(const frame_times::Frame& frame, const FrameRow& row) {
  return frame.cell(row.trace, row.event, "case:concept:name") ? &row.trace : nullptr;
}

// The cases by id, then the rows without a case as one more: pm4py pairs
// rows by merging the frame with itself on the case column, where NaN meets
// NaN (round BL, observed black-box; as temporal_table_to_log).
std::vector<std::pair<const std::string*, std::vector<FrameProfileRow>*>> frame_cases_ordered(FrameCases& cases) {
  static const std::string no_case;
  std::vector<std::pair<const std::string*, std::vector<FrameProfileRow>*>> ordered;
  std::vector<FrameProfileRow>* missing = nullptr;
  for (auto& [trace, rows] : cases) {
    if (trace == nullptr) missing = &rows;
    else ordered.push_back({&trace->case_id, &rows});
  }
  std::stable_sort(ordered.begin(), ordered.end(),
                   [](const auto& left, const auto& right) { return *left.first < *right.first; });
  if (missing) ordered.push_back({&no_case, missing});
  return ordered;
}

// discover_temporal_profile_frame on a built frame; nullopt when a row has no
// timestamp (pm4py raises there). A row without an activity leaves the
// groups (round BL).
std::optional<TemporalProfile> frame_temporal_profile(const frame_times::Frame& frame,
                                                      const std::function<bool()>& cancelled,
                                                      const std::vector<BusinessHourSlot>* slots = nullptr) {
  FrameCases cases;
  for (const auto& row : frame_rows(frame.log())) {
    const auto date = frame.date(row.trace, row.event, "time:timestamp");
    if (!date) return std::nullopt;
    if (!frame.cell(row.trace, row.event, "concept:name")) continue;
    cases[frame_case(frame, row)].push_back({date->seconds, date->nanoseconds, &row.event.activity, std::nullopt});
  }
  auto ordered = frame_cases_ordered(cases);
  return frame_arithmetic_profile(ordered, cancelled, slots);
}

// An event's copy without its attribute list, which a narrowed chunk below
// fills with the cells it reads only.
Event event_without_attributes(const Event& event) {
  // The field list's guard, on libstdc++'s 64-bit layout (libc++'s and
  // MSVC's strings differ in size).
#if defined(__GLIBCXX__) && defined(__x86_64__)
  static_assert(sizeof(Event) == 320, "copy every new Event field below");
#endif
  Event copy;
  copy.case_id = event.case_id;
  copy.activity = event.activity;
  copy.timestamp = event.timestamp;
  copy.resource = event.resource;
  copy.input_order = event.input_order;
  copy.lifecycle = event.lifecycle;
  copy.case_id_state = event.case_id_state;
  copy.activity_state = event.activity_state;
  copy.timestamp_state = event.timestamp_state;
  copy.resource_state = event.resource_state;
  copy.lifecycle_state = event.lifecycle_state;
  copy.case_id_source_key = event.case_id_source_key;
  copy.activity_source_key = event.activity_source_key;
  copy.timestamp_source_key = event.timestamp_source_key;
  copy.resource_source_key = event.resource_source_key;
  copy.lifecycle_source_key = event.lifecycle_source_key;
  copy.activity_attribute = event.activity_attribute;
  copy.timestamp_attribute = event.timestamp_attribute;
  copy.resource_attribute = event.resource_attribute;
  copy.lifecycle_attribute = event.lifecycle_attribute;
  copy.first_class_source_positions = event.first_class_source_positions;
  copy.case_row_attributes = event.case_row_attributes;
  return copy;
}

// chunked_frame_temporal_profile's answer on a CSV upload whose three columns
// are what its events say: the steps as plain text, the case ids, and the
// timestamp column's instants, which framing copies cell by cell and reads
// back (round NX: 3 of the 8 seconds the models of 3 million events took).
// `known` is false where the frame may hold something else, or where the
// pairs are too many or measured in working hours: then it is framed.
struct ReadProfile {
  bool known = false;
  std::optional<TemporalProfile> profile;  // none: a row without a time
};
ReadProfile read_frame_profile(const EventLog& log, const std::function<bool()>& cancelled) {
  if (g_frame_pair_listener || !log.dataframe_columns || !log.dataframe_columns->csv_text) return {};
  std::size_t time_columns = 0;
  for (const auto& column : log.dataframe_columns->columns) {
    if (column.key == "case:concept:name") return {};
    if (column.key != "time:timestamp") continue;
    if (column.role != FirstClassAttributeRole::kTimestamp) return {};
    ++time_columns;
  }
  if (time_columns != 1) return {};
  const auto reads = detail::log_reads(log);
  if (!reads || !reads->plain_activities() || reads->names().size() > 1024 || reads->keyed("time:timestamp") ||
      reads->keyed("case:concept:name"))
    return {};
  const auto& source = *reads->activity_source_key();
  if (source == "time:timestamp" || source == "case:concept:name") return {};
  // A null time beside its text, and an instant the frame cannot print, are
  // the frame's to judge.
  if (reads->null_timestamps()) return {};
  constexpr std::int64_t kFirst = -62135596800, kLast = 253402300799;  // years 1 to 9999
  const auto& instants = reads->instants();
  for (const auto& instant : instants) {
    if (!instant.timed()) return {true, std::nullopt};
    if (instant.seconds < kFirst || instant.seconds > kLast) return {};
  }
  // The cases by id, as frame_cases_ordered lists them.
  std::uint64_t total = 0;
  std::vector<std::uint32_t> order;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    if (!log.traces[t].has_case_id()) return {};
    if (log.traces[t].events.empty()) continue;
    total += pairs_of(log.traces[t].events.size());
    order.push_back(static_cast<std::uint32_t>(t));
  }
  if (total >= detail::temporal_long_cases().profile_pairs) return {};
  const auto by_id = [&](std::uint32_t a, std::uint32_t b) { return log.traces[a].case_id < log.traces[b].case_id; };
  if (!std::is_sorted(order.begin(), order.end(), by_id)) std::stable_sort(order.begin(), order.end(), by_id);

  struct Sums {
    std::uint64_t count = 0;
    double sum = 0.0, compensation = 0.0;  // Kahan
    double mean = 0.0, squares = 0.0;      // Welford
  };
  struct Step {
    std::int64_t seconds;
    std::uint32_t nanoseconds, step;
  };
  const std::size_t width = reads->names().size();
  std::vector<Sums> sums(width * width);
  // A few million pairs at a time: their values are measured by several
  // threads, each its own cases, and summed up by several threads, each its
  // own pairs of steps, in the order one thread would have taken them.
  constexpr std::uint64_t kPairs = 4'000'000;
  std::vector<double> values;
  std::vector<std::uint32_t> pairs;
  std::vector<std::uint64_t> starts;
  for (std::size_t first = 0; first < order.size();) {
    throw_if_cancelled(cancelled, "temporal profile discovery was cancelled");
    starts.assign(1, 0);
    std::size_t last = first;
    while (last < order.size() && (last == first || starts.back() < kPairs))
      starts.push_back(starts.back() + pairs_of(log.traces[order[last++]].events.size()));
    const std::uint64_t held = starts.back();
    values.resize(held);
    pairs.resize(held);
    detail::in_parallel_parts(last - first, 4096, [&](std::size_t from, std::size_t to) {
      std::vector<Step> steps;
      for (std::size_t c = from; c < to; ++c) {
        const std::size_t t = order[first + c];
        steps.clear();
        for (auto at = reads->begin(t); at < reads->end(t); ++at)
          steps.push_back({instants[at].seconds, instants[at].nanoseconds, reads->steps()[at]});
        const auto earlier = [](const Step& a, const Step& b) {
          return a.seconds != b.seconds ? a.seconds < b.seconds : a.nanoseconds < b.nanoseconds;
        };
        if (!std::is_sorted(steps.begin(), steps.end(), earlier)) std::stable_sort(steps.begin(), steps.end(), earlier);
        std::uint64_t at = starts[c];
        for (std::size_t i = 0; i < steps.size(); ++i)
          for (std::size_t j = i + 1; j < steps.size(); ++j, ++at) {
            std::int64_t whole = steps[j].seconds - steps[i].seconds;
            std::int64_t fraction = static_cast<std::int64_t>(steps[j].nanoseconds) - steps[i].nanoseconds;
            if (fraction < 0) {
              fraction += 1000000000;
              --whole;
            }
            values[at] = static_cast<double>(whole) + static_cast<double>(fraction / 1000) * 1e-6 +
                         static_cast<double>(fraction % 1000) * 1e-9;
            pairs[at] = static_cast<std::uint32_t>(steps[i].step * width + steps[j].step);
          }
      }
    });
    detail::in_parallel_parts(held < 200000 ? 1 : 4, 1, [&](std::size_t from, std::size_t to) {
      const std::size_t shares = held < 200000 ? 1 : 4;
      for (std::uint64_t at = 0; at < held; ++at) {
        const auto share = pairs[at] % shares;
        if (share < from || share >= to) continue;
        auto& pair = sums[pairs[at]];
        const double value = values[at];
        ++pair.count;
        const double y = value - pair.compensation;
        const double t = pair.sum + y;
        pair.compensation = t - pair.sum - y;
        pair.sum = t;
        const double previous = pair.mean;
        pair.mean += (value - previous) / static_cast<double>(pair.count);
        pair.squares += (value - pair.mean) * (value - previous);
      }
    });
    first = last;
  }
  std::vector<std::uint32_t> by_name(width);
  std::iota(by_name.begin(), by_name.end(), 0U);
  std::sort(by_name.begin(), by_name.end(), [&](std::uint32_t a, std::uint32_t b) { return reads->names()[a] < reads->names()[b]; });
  ReadProfile read{true, TemporalProfile{}};
  for (const auto from : by_name)
    for (const auto to : by_name) {
      const auto& pair = sums[from * width + to];
      if (pair.count == 0) continue;
      TemporalProfileEntry entry;
      entry.source = reads->names()[from];
      entry.target = reads->names()[to];
      entry.count = pair.count;
      entry.mean_seconds = pair.sum / static_cast<double>(pair.count);
      entry.standard_deviation_seconds =
          pair.count > 1 ? std::sqrt(pair.squares / static_cast<double>(pair.count - 1)) : 0.0;
      read.profile->entries.push_back(std::move(entry));
    }
  return read;
}

// The same on the log itself, framed a few hundred traces at a time: each
// chunk's typed copy is built and dropped in turn, so mining a big upload
// never holds a second copy of the whole log (round KT: ~0.9 GB on BPIC
// 2017's offers). The rows come in the same order as frame_rows' when the
// events are in file order (always on a CSV frame); otherwise the whole
// frame is built as before.
std::optional<TemporalProfile> chunked_frame_temporal_profile(const EventLog& log,
                                                              const std::function<bool()>& cancelled,
                                                              const std::vector<BusinessHourSlot>* slots = nullptr) {
  if (!slots)
    if (auto read = read_frame_profile(log, cancelled); read.known) return std::move(read.profile);
  bool in_file_order = log.dataframe_columns && log.dataframe_columns->csv_text;
  if (!in_file_order) {
    in_file_order = true;
    const Event* previous = nullptr;
    for (const auto& trace : log.traces) {
      for (const auto& event : trace.events) {
        if (previous && event.input_order < previous->input_order) {
          in_file_order = false;
          break;
        }
        previous = &event;
      }
      if (!in_file_order) break;
    }
  }
  // Only the three columns read are framed (round LV).
  if (!in_file_order)
    return frame_temporal_profile(frame_times::Frame(log, {"time:timestamp", "concept:name", "case:concept:name"}),
                                  cancelled, slots);
  const auto cell = [](const EventLog& frame, const Trace& trace, const Event& event,
                       const std::string& key) -> std::optional<python::Scalar> {
    auto value = frame_row_scalar(frame, trace, event, key);
    if (value && python::is_missing(*value)) return std::nullopt;
    return value;
  };
  static const std::string kCase = "case:concept:name";
  static const std::string kActivity = "concept:name";
  static const std::string kTime = "time:timestamp";
  constexpr std::size_t kChunk = 512;
  // Framing a chunk (a typed copy of its traces) is most of the work and
  // each chunk stands alone, so a few threads frame them side by side; the
  // rows are then gathered in chunk order, as one pass would list them
  // (BPIC 2017 application, 770,000 events: about 7 s on one thread).
  const std::size_t chunks = (log.traces.size() + kChunk - 1) / kChunk;
  struct ChunkRows {
    std::vector<std::pair<const Trace*, FrameProfileRow>> rows;
    bool undated = false;
  };
  std::vector<ChunkRows> framed_chunks(chunks);
  // A CSV frame's chunks are framed on the three columns read below only
  // (round LP: framing every column of each event and copying its whole
  // attribute list was most of BPIC 2017's 4.8 s stage; Road Traffic Fines
  // has sixteen columns). A cell of these columns reads the event's own
  // fields or its attributes of the column's key, and the other columns'
  // cells never reach the rows, so the rows are the same.
  const bool narrow = log.dataframe_columns && log.dataframe_columns->csv_text;
  const auto needed = [](const std::string& key) { return key == kCase || key == kActivity || key == kTime; };
  std::shared_ptr<const DataFrameColumns> chunk_columns = log.dataframe_columns;
  if (narrow) {
    auto narrowed = std::make_shared<DataFrameColumns>(*log.dataframe_columns);
    std::erase_if(narrowed->columns, [&](const DataFrameColumn& column) { return !needed(column.key); });
    chunk_columns = std::move(narrowed);
  }
  const auto copy_chunk = [&](EventLog& chunk, std::size_t first, std::size_t last) {
    if (!narrow) {
      chunk.traces.assign(log.traces.begin() + static_cast<std::ptrdiff_t>(first),
                          log.traces.begin() + static_cast<std::ptrdiff_t>(last));
      return;
    }
    chunk.traces.resize(last - first);
    for (std::size_t t = first; t < last; ++t) {
      const auto& source = log.traces[t];
      auto& trace = chunk.traces[t - first];
      copy_trace_context(source, trace);
      trace.events.clear();
      trace.events.reserve(source.events.size());
      for (const auto& event : source.events) {
        auto& copy = trace.events.emplace_back(event_without_attributes(event));
        for (const auto& attribute : event.attributes)
          if (needed(attribute.key)) copy.attributes.push_back(attribute);
      }
    }
  };
  std::atomic<std::size_t> next{0};
  std::atomic<bool> stop{false};
  std::exception_ptr failure;
  std::mutex failure_mutex;
  // Only the calling thread asks `cancelled` (it may read the request's
  // socket); the helpers stop when it does.
  const auto work = [&](bool caller) {
    try {
      EventLog chunk;
      chunk.attributes = log.attributes;
      chunk.metadata = log.metadata;
      for (std::size_t index = next++; index < chunks && !stop; index = next++) {
        if (caller) throw_if_cancelled(cancelled, "temporal profile discovery was cancelled");
        const std::size_t first = index * kChunk, last = std::min(log.traces.size(), first + kChunk);
        auto& out = framed_chunks[index];
        chunk.dataframe_columns = chunk_columns;
        copy_chunk(chunk, first, last);
        frame_event_log_in_place(chunk);
        for (std::size_t t = 0; t < chunk.traces.size() && !out.undated; ++t) {
          const auto& framed = chunk.traces[t];
          const auto& original = log.traces[first + t];
          for (std::size_t e = 0; e < framed.events.size(); ++e) {
            const auto& event = framed.events[e];
            const auto value = cell(chunk, framed, event, kTime);
            if (!value || value->kind != python::Scalar::Kind::kDate) {
              out.undated = true;
              stop = true;
              break;
            }
            if (!cell(chunk, framed, event, kActivity)) continue;
            const Trace* group = cell(chunk, framed, event, kCase) ? &original : nullptr;
            out.rows.push_back({group, {value->date.seconds, value->date.nanoseconds, &original.events[e].activity,
                                        std::nullopt}});
          }
        }
      }
    } catch (...) {
      stop = true;
      const std::lock_guard<std::mutex> lock(failure_mutex);
      if (!failure) failure = std::current_exception();
    }
  };
  const std::size_t threads = std::min<std::size_t>(chunks, std::clamp<std::size_t>(std::thread::hardware_concurrency(), 1, 4));
  std::vector<std::thread> helpers;
  for (std::size_t i = 1; i < threads; ++i) helpers.emplace_back(work, false);
  work(true);
  for (auto& helper : helpers) helper.join();
  if (failure) std::rethrow_exception(failure);
  FrameCases cases;
  for (auto& framed : framed_chunks) {
    if (framed.undated) return std::nullopt;
    for (auto& [group, row] : framed.rows) cases[group].push_back(std::move(row));
  }
  framed_chunks.clear();
  auto ordered = frame_cases_ordered(cases);
  return frame_arithmetic_profile(ordered, cancelled, slots);
}

// The same with other columns: the activity from `activity_key` (text or
// numbers or dates), each row's completion from `source_key` and start from
// `target_key` (round BK, observed black-box); missing cells as pandas reads
// them (round BL). nullopt when the paired activities do not sort or a
// timestamp column holds no dates (pm4py raises or reads the column
// otherwise there).
std::optional<TemporalProfile> frame_temporal_profile(const frame_times::Frame& frame,
                                                      const std::string& activity_key,
                                                      const std::string& source_key,
                                                      const std::string& target_key,
                                                      const std::function<bool()>& cancelled,
                                                      const std::vector<BusinessHourSlot>* slots = nullptr) {
  if (!frame.has(activity_key) || !frame.has(source_key)) return std::nullopt;
  // No start column: the completion column serves (round BL, as
  // temporal_table_columns).
  if (!frame.has(target_key))
    return frame_temporal_profile(frame, activity_key, source_key, source_key, cancelled, slots);
  // One name per activity group: pandas groups values that are == (1, 1.0
  // and True alike), named by str() of the first (pm4py's key, round BL).
  std::map<std::string, std::string> activities;
  std::map<std::string, python::Scalar> labels;
  FrameCases cases;
  if (frame.dtype(source_key) != DataFrameColumnType::kDate || frame.dtype(target_key) != DataFrameColumnType::kDate)
    return std::nullopt;
  const bool indexed = frame.has("@@index");
  for (const auto& row : frame_rows(frame.log())) {
    const auto activity = frame.cell(row.trace, row.event, activity_key);
    if (activity && activity->kind == python::Scalar::Kind::kNone) return std::nullopt;
    const auto source = frame.date(row.trace, row.event, source_key);
    const auto target = source_key == target_key ? source : frame.date(row.trace, row.event, target_key);
    // A NaN activity leaves the groups; a NaT start pairs only as a source
    // and a NaT completion only as a target (round BL, as
    // temporal_table_to_log).
    if (!activity || (!source && source_key == target_key)) continue;
    auto [name, added] = activities.try_emplace(python::identity(*activity));
    if (added) {
      name->second = python::str(*activity);
      labels.try_emplace(name->second, *activity);
    }
    // A CSV upload's frame has format_dataframe's "@@index" (round BL).
    std::optional<std::int64_t> index;
    if (indexed)
      if (const auto cell = frame.cell(row.trace, row.event, "@@index"); cell && cell->kind == python::Scalar::Kind::kInt) {
        std::int64_t value = 0;
        const auto [end, error] = std::from_chars(cell->digits.data(), cell->digits.data() + cell->digits.size(), value);
        if (error == std::errc{} && end == cell->digits.data() + cell->digits.size())
          index = cell->negative ? -value : value;
      }
    cases[frame_case(frame, row)].push_back({source ? source->seconds : 0, source ? source->nanoseconds : 0u, &name->second,
                                 source_key == target_key
                                     ? std::nullopt
                                     : std::optional(target ? std::pair<std::int64_t, std::uint32_t>{target->seconds, target->nanoseconds}
                                                            : std::pair<std::int64_t, std::uint32_t>{0, 0}),
                                 source.has_value(), source_key == target_key || target.has_value(), index});
  }
  auto ordered = frame_cases_ordered(cases);
  auto profile = frame_arithmetic_profile(ordered, cancelled, slots);
  // pandas groups the pairs by the source and the target activity, sorting
  // each level's values: a date beside a number there raises (round BL,
  // observed black-box), and the EventLog algorithm answers instead.
  std::vector<python::Scalar> sources, targets;
  std::set<std::string> seen_sources, seen_targets;
  for (const auto& entry : profile.entries) {
    if (seen_sources.insert(entry.source).second) sources.push_back(labels.at(entry.source));
    if (seen_targets.insert(entry.target).second) targets.push_back(labels.at(entry.target));
  }
  try {
    (void)python::safe_sort_order(sources);
    (void)python::safe_sort_order(targets);
  } catch (const python::TypeError&) {
    return std::nullopt;
  }
  return profile;
}

// frame_arithmetic_profile where the cases hold very many pairs (round MU);
// nullopt where the pairs are not simply each row with the later ones, or are
// few enough to be taken one by one in the reference's order of summing.
template <typename IdOf>
std::optional<TemporalProfile> long_frame_profile(
    const std::vector<std::pair<const std::string*, std::vector<FrameProfileRow>*>>& ordered,
    const std::vector<const std::string*>& names, const IdOf& id_of, const std::function<bool()>& cancelled,
    const std::vector<BusinessHourSlot>* slots, bool whole_seconds) {
  if (slots || g_frame_pair_listener || names.size() > kLongCaseActivities) return std::nullopt;
  std::uint64_t total = 0;
  for (const auto& [case_id, rows] : ordered) total += pairs_of(rows->size());
  if (total == 0 || total < detail::temporal_long_cases().profile_pairs) return std::nullopt;
  const std::size_t width = names.size();
  std::vector<PairMoments> pairs(width * width);
  std::vector<const FrameProfileRow*> sorted;
  std::vector<TimedStep> steps;
  for (const auto& [case_id, rows] : ordered) {
    throw_if_cancelled(cancelled, "temporal profile discovery was cancelled");
    sorted.clear();
    for (const auto& row : *rows) {
      // Polars counts a duration's whole seconds, which add up only where the times have no fractions.
      if (row.target || !row.has_source || !row.has_target || (whole_seconds && row.nanoseconds != 0)) return std::nullopt;
      sorted.push_back(&row);
    }
    std::stable_sort(sorted.begin(), sorted.end(), [](const auto* left, const auto* right) {
      return std::tie(left->seconds, left->nanoseconds) < std::tie(right->seconds, right->nanoseconds);
    });
    const bool ranked = !sorted.empty() && std::all_of(sorted.begin(), sorted.end(), [](const auto* row) { return row->index.has_value(); });
    steps.clear();
    for (std::size_t i = 0; i < sorted.size(); ++i) {
      if (ranked && i > 0 && *sorted[i]->index <= *sorted[i - 1]->index) return std::nullopt;
      steps.push_back({static_cast<double>(sorted[i]->seconds - sorted[0]->seconds) +
                           (static_cast<double>(sorted[i]->nanoseconds) - static_cast<double>(sorted[0]->nanoseconds)) * 1e-9,
                       id_of(sorted[i]->activity)});
    }
    add_long_case(steps, width, pairs);
  }
  return profile_of_long_cases(pairs, names);
}

TemporalProfile frame_arithmetic_profile(
    std::vector<std::pair<const std::string*, std::vector<FrameProfileRow>*>>& ordered,
    const std::function<bool()>& cancelled, const std::vector<BusinessHourSlot>* slots,
    bool whole_seconds) {
  using Row = FrameProfileRow;
  struct Sums {
    std::uint64_t count = 0;
    double sum = 0.0, compensation = 0.0;  // Kahan
    double mean = 0.0, squares = 0.0;      // Welford
  };
  // Each activity name gets a small id once, and the pairs are summed by
  // ids: a string-keyed map built two strings per pair (BPIC 2017: 37
  // million pairs, 12 s of a 45 s open). The sums are taken in the same
  // order, and the entries come out sorted by the names as before.
  std::unordered_map<std::string_view, std::uint32_t> ids;
  std::vector<const std::string*> names;
  const auto id_of = [&](const std::string* name) {
    const auto [at, added] = ids.try_emplace(std::string_view(*name), static_cast<std::uint32_t>(names.size()));
    if (added) names.push_back(name);
    return at->second;
  };
  for (auto& [case_id, rows] : ordered) {
    (void)case_id;
    for (const auto& row : *rows) id_of(row.activity);
  }
  if (auto profile = long_frame_profile(ordered, names, id_of, cancelled, slots, whole_seconds)) return std::move(*profile);
  const std::size_t width = names.size();
  // A dense table up to 1,024 activities (40 MB at most); keyed by the id
  // pair beyond.
  const bool dense = width <= 1024;
  std::vector<Sums> dense_sums(dense ? width * width : 0);
  std::vector<bool> dense_seen(dense ? width * width : 0);
  std::unordered_map<std::uint64_t, Sums> sparse_sums;
  const auto accumulate = [&](std::uint64_t source, std::uint64_t target, double value) {
    Sums* slot = nullptr;
    if (dense && source < width && target < width) {
      dense_seen[source * width + target] = true;
      slot = &dense_sums[source * width + target];
    } else {
      slot = &sparse_sums[(source << 32) | target];
    }
    auto& sums = *slot;
    ++sums.count;
    const double y = value - sums.compensation;
    const double t = sums.sum + y;
    sums.compensation = t - sums.sum - y;
    sums.sum = t;
    const double previous = sums.mean;
    sums.mean += (value - previous) / static_cast<double>(sums.count);
    sums.squares += (value - sums.mean) * (value - previous);
  };
  // On a Polars frame (whole_seconds) the pair frame lists its pairs by the
  // later row's index, then the earlier row's, and the moments follow that
  // order (round FV, observed black-box).
  struct Deferred {
    std::int64_t later = 0, earlier = 0;
    const std::string* source = nullptr;
    const std::string* target = nullptr;
    double value = 0.0;
  };
  std::vector<Deferred> deferred;
  std::vector<std::uint32_t> row_ids;
  std::uint64_t visited = 0;
  for (auto& [case_id, rows] : ordered) {
    (void)case_id;
    // With a separate start column pm4py sorts a case's rows by the start
    // (target) timestamp, then the completion (source) timestamp, and pairs
    // each row with the later ones that start at or after its completion
    // (round BK, observed black-box).
    const auto order = [](const Row& row) {
      const auto target = target_of(row);
      return std::make_tuple(!row.has_target, target.first, target.second, !row.has_source, row.seconds, row.nanoseconds);
    };
    std::stable_sort(rows->begin(), rows->end(),
                     [&](const Row& left, const Row& right) { return order(left) < order(right); });
    // With a frame "@@index" (format_dataframe's, a CSV upload) pm4py pairs
    // a row with the rows of a higher index in this sorted order, before or
    // after it (round BL, observed black-box).
    const bool ranked = !rows->empty() && std::all_of(rows->begin(), rows->end(),
                                                      [](const Row& row) { return row.index.has_value(); });
    row_ids.clear();
    for (const auto& row : *rows) row_ids.push_back(id_of(row.activity));
    for (std::size_t i = 0; i < rows->size(); ++i)
      for (std::size_t j = ranked ? 0 : i + 1; j < rows->size(); ++j) {
        if ((++visited & 0xfffff) == 0) throw_if_cancelled(cancelled, "temporal profile discovery was cancelled");
        if (ranked && *(*rows)[j].index <= *(*rows)[i].index) continue;
        const auto& source = (*rows)[i];
        if (!source.has_source) break;
        if (!(*rows)[j].has_target) continue;
        const auto& [target_seconds, target_nanoseconds] = target_of((*rows)[j]);
        if (std::tie(target_seconds, target_nanoseconds) < std::tie(source.seconds, source.nanoseconds)) continue;
        std::int64_t whole = target_seconds - source.seconds;
        std::int64_t fraction = static_cast<std::int64_t>(target_nanoseconds) - source.nanoseconds;
        if (fraction < 0) {
          fraction += 1000000000;
          --whole;
        }
        // Timedelta: days * 86400 + seconds (an int), + microseconds * 1e-6,
        // + nanoseconds * 1e-9, left to right. With business hours (round
        // FL): BusinessHours on the frame's Timestamps, UTC on a CSV upload
        // (an offset is converted, observed black-box fl t4/c1.csv), each
        // read at its microsecond, floored.
        // Polars measures the flow with Duration.total_seconds(), whole
        // seconds truncated (round FV); the gap is never negative here.
        const double value =
            slots ? detail::business_elapsed_seconds_microseconds(
                        source.seconds * detail::kMicrosecondsPerSecond + source.nanoseconds / 1000,
                        target_seconds * detail::kMicrosecondsPerSecond + target_nanoseconds / 1000, *slots)
                  : whole_seconds ? static_cast<double>(whole)
                  : static_cast<double>(whole) + static_cast<double>(fraction / 1000) * 1e-6 +
                        static_cast<double>(fraction % 1000) * 1e-9;
        if (whole_seconds && ranked) {
          deferred.push_back({(*rows)[j].order.value_or(*(*rows)[j].index), source.order.value_or(*source.index),
                              source.activity, (*rows)[j].activity, value});
        } else {
          if (g_frame_pair_listener) (*g_frame_pair_listener)(source.row, (*rows)[j].row);
          accumulate(row_ids[i], row_ids[j], value);
        }
      }
  }
  std::stable_sort(deferred.begin(), deferred.end(), [](const Deferred& left, const Deferred& right) {
    return std::tie(left.later, left.earlier) < std::tie(right.later, right.earlier);
  });
  for (const auto& pair : deferred) accumulate(id_of(pair.source), id_of(pair.target), pair.value);
  std::vector<std::tuple<const std::string*, const std::string*, const Sums*>> pairs;
  if (dense)
    for (std::size_t source = 0; source < width; ++source)
      for (std::size_t target = 0; target < width; ++target)
        if (dense_seen[source * width + target])
          pairs.emplace_back(names[source], names[target], &dense_sums[source * width + target]);
  for (const auto& [key, sums] : sparse_sums)
    pairs.emplace_back(names[key >> 32], names[key & 0xffffffffu], &sums);
  std::sort(pairs.begin(), pairs.end(), [](const auto& left, const auto& right) {
    const int first = std::get<0>(left)->compare(*std::get<0>(right));
    return first != 0 ? first < 0 : *std::get<1>(left) < *std::get<1>(right);
  });
  TemporalProfile profile;
  profile.entries.reserve(pairs.size());
  for (const auto& [source_name, target_name, sums_pointer] : pairs) {
    const auto& sums = *sums_pointer;
    TemporalProfileEntry entry;
    entry.source = *source_name;
    entry.target = *target_name;
    entry.count = sums.count;
    entry.mean_seconds = sums.sum / static_cast<double>(sums.count);
    entry.standard_deviation_seconds =
        sums.count > 1 ? std::sqrt(sums.squares / static_cast<double>(sums.count - 1)) : 0.0;
    profile.entries.push_back(std::move(entry));
  }
  return profile;
}

}  // namespace

TemporalProfile discover_temporal_profile_frame(const EventLog& log,
                                                const std::function<bool()>& cancelled) {
  auto profile = chunked_frame_temporal_profile(log, cancelled);
  if (!profile) throw std::invalid_argument("the timestamp column should not contain any empty value.");
  return std::move(*profile);
}

std::optional<TemporalProfile> discover_temporal_profile_frame(const EventLog& log, const std::string& activity_key,
                                                               const std::string& timestamp_key,
                                                               const std::function<bool()>& cancelled) {
  return frame_temporal_profile(frame_times::Frame(log, {activity_key, timestamp_key, "@@index", "case:concept:name"}),
                                activity_key, timestamp_key, timestamp_key, cancelled);
}

TemporalProfile discover_temporal_profile_as_uploaded(const EventLog& log,
                                                     const TemporalProfileOptions& options,
                                                     const std::function<bool()>& cancelled) {
  const auto canonical = [](const std::string& primary, const std::string& alias) {
    const auto& key = primary.empty() ? alias : primary;
    return key.empty() || key == "time:timestamp";
  };
  const bool defaults = options.activity_attribute == "concept:name" &&
                        canonical(options.source_timestamp_attribute, options.source_completion_timestamp_attribute) &&
                        canonical(options.target_timestamp_attribute, options.target_start_timestamp_attribute);
  // Round FL: with business hours pm4py's DataFrame discovery pairs the rows
  // as without them and measures each pair with BusinessHours on the frame's
  // Timestamps (UTC on a CSV upload; the EventLog algorithm read each text's
  // own wall clock), then takes the same mean and deviation.
  std::vector<BusinessHourSlot> slots;
  if (options.use_business_hours) slots = normalized_slots(options);
  const auto* business = options.use_business_hours ? &slots : nullptr;
  if (log.dataframe_columns && defaults)
    if (auto profile = chunked_frame_temporal_profile(log, cancelled, business)) return std::move(*profile);
  // Other columns on an upload: pm4py's DataFrame discovery on them, unless
  // a cell is missing or of another type (round BK; BJ1 kept the EventLog
  // algorithm here).
  if (log.dataframe_columns && !defaults && !options.activity_attribute.empty()) {
    const auto key = [](const std::string& primary, const std::string& alias) {
      const auto& configured = primary.empty() ? alias : primary;
      return configured.empty() ? std::string("time:timestamp") : configured;
    };
    const auto source = key(options.source_timestamp_attribute, options.source_completion_timestamp_attribute);
    const auto target = key(options.target_timestamp_attribute, options.target_start_timestamp_attribute);
    // Only the columns read are framed (round LV).
    if (auto profile = frame_temporal_profile(
            frame_times::Frame(log, {options.activity_attribute, source, target, "@@index", "case:concept:name"}),
            options.activity_attribute, source, target, cancelled, business))
      return std::move(*profile);
  }
  return discover_temporal_profile(log, options, cancelled);
}

}  // namespace minera
