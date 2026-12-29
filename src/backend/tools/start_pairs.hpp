#pragma once

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

#include "../parallel_parts.hpp"
#include "../xes_frame_typed.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/eventually_follows.hpp"

namespace minera {

// Round PX: a frame's eventually-follows pairs over a start column of dates,
// counted case by case on several threads. The pair frame itself (every pair
// of every case, 6 million on 768,328 events) is not built.

// A moment to compare: seconds and nanoseconds, or microseconds and none.
struct PairInstant {
  std::int64_t at = 0;
  std::uint32_t rest = 0;
  bool present = false;

  friend bool operator<=(const PairInstant& a, const PairInstant& b) {
    return a.at != b.at ? a.at < b.at : a.rest <= b.rest;
  }
};

struct StartPairRow {
  static constexpr std::size_t kNoActivity = static_cast<std::size_t>(-1);
  std::size_t activity = kNoActivity;  // the graph's
  PairInstant time, start;
};

// The pairs of rows i < j of one case where i's time is at most j's start, by
// the two activities, of the cases rows_of(case, rows) writes in their order.
template <typename RowsOf>
std::vector<EventuallyFollowsEdge> count_start_pairs(std::size_t cases, std::size_t activities, const RowsOf& rows_of) {
  std::map<std::pair<std::size_t, std::size_t>, std::uint64_t> counts;
  std::mutex adding;
  // A table of every pair of activities where that is small, else by pair.
  const bool dense = activities <= 1024;
  detail::in_parallel_parts(cases, 4096, [&](std::size_t begin, std::size_t end) {
    std::vector<std::uint64_t> table(dense ? activities * activities : 0);
    std::unordered_map<std::uint64_t, std::uint64_t> sparse;
    std::vector<StartPairRow> rows;
    for (std::size_t at = begin; at < end; ++at) {
      rows.clear();
      rows_of(at, rows);
      for (std::size_t j = 1; j < rows.size(); ++j) {
        const auto& later = rows[j];
        if (!later.start.present || later.activity == StartPairRow::kNoActivity) continue;
        for (std::size_t i = 0; i < j; ++i) {
          const auto& earlier = rows[i];
          if (!earlier.time.present || earlier.activity == StartPairRow::kNoActivity || !(earlier.time <= later.start))
            continue;
          if (dense) ++table[earlier.activity * activities + later.activity];
          else ++sparse[static_cast<std::uint64_t>(earlier.activity) * activities + later.activity];
        }
      }
    }
    const std::lock_guard<std::mutex> lock(adding);
    for (std::size_t pair = 0; pair < table.size(); ++pair)
      if (table[pair]) counts[{pair / activities, pair % activities}] += table[pair];
    for (const auto& [pair, count] : sparse) counts[{pair / activities, pair % activities}] += count;
  });
  std::vector<EventuallyFollowsEdge> edges;
  edges.reserve(counts.size());
  for (const auto& [pair, count] : counts) edges.push_back({pair.first, pair.second, count});
  return edges;
}

// The activity's place in the graph.
inline std::size_t pair_activity(const DirectlyFollowsGraph& graph, const std::string& name) {
  return graph.activity_id(name).value_or(StartPairRow::kNoActivity);
}

// The same over read_xes' frame, whose rows sort by case, start and timestamp:
// nullopt unless the case column is all text and the other two are dates
// (xes_pandas_tp answers the rest). `activity` names each row's (null: none).
inline std::optional<std::vector<EventuallyFollowsEdge>> count_xes_start_pairs(
    const detail::XesTypedColumn& cases, const detail::XesTypedColumn& times, const detail::XesTypedColumn& starts,
    const std::vector<const std::string*>& activity, const DirectlyFollowsGraph& graph) {
  using detail::XesFrameDtype;
  if (times.dtype != XesFrameDtype::kDatetime || starts.dtype != XesFrameDtype::kDatetime) return std::nullopt;
  const std::size_t count = cases.cells.size();
  // The rows of each case, in the table's order.
  std::unordered_map<std::string_view, std::size_t> slot;
  std::vector<std::vector<std::size_t>> rows;
  std::size_t last = 0;
  for (std::size_t row = 0; row < count; ++row) {
    const auto& cell = cases.cells[row];
    if (cell.kind != detail::PlusCellKind::kText) return std::nullopt;
    if (row == 0 || cell.text != cases.cells[row - 1].text) {
      const auto [it, inserted] = slot.try_emplace(std::string_view(cell.text), rows.size());
      if (inserted) rows.emplace_back();
      last = it->second;
    }
    rows[last].push_back(row);
  }
  return count_start_pairs(rows.size(), graph.activities().size(), [&](std::size_t at, std::vector<StartPairRow>& out) {
    auto& order = rows[at];
    // A gap sorts last; equal keys keep the table's order.
    const auto before = [](const detail::PlusCell& a, const detail::PlusCell& b) -> std::optional<bool> {
      const bool no_a = detail::xes_cell_null(a), no_b = detail::xes_cell_null(b);
      if (no_a || no_b) return no_a == no_b ? std::nullopt : std::optional<bool>(no_b);
      if (a.micros != b.micros) return a.micros < b.micros;
      if (a.nanos != b.nanos) return a.nanos < b.nanos;
      return std::nullopt;
    };
    std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) {
      if (const auto first = before(starts.cells[a], starts.cells[b])) return *first;
      return before(times.cells[a], times.cells[b]).value_or(false);
    });
    const auto instant = [](const detail::PlusCell& cell) {
      return PairInstant{cell.micros, 0, !detail::xes_cell_null(cell)};
    };
    for (const auto row : order)
      out.push_back({activity[row] ? pair_activity(graph, *activity[row]) : StartPairRow::kNoActivity,
                     instant(times.cells[row]), instant(starts.cells[row])});
  });
}

}  // namespace minera
