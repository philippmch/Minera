#include "minera/inductive_miner.hpp"
#include "minera/cancellation.hpp"
#include "mine_shared_logs_internal.hpp"

#include <algorithm>
#include <cstdlib>
#include <functional>
#include <array>
#include <atomic>
#include <bit>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <limits>
#include <map>
#include <mutex>
#include <numeric>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <utility>
#include <vector>

#include "minera/frame_keys.hpp"
#include "minera/timestamp.hpp"
#include "minera/token_integer.hpp"
#include "fresh_stack.hpp"
#include "inductive/semantics.hpp"
#include "log_reads.hpp"
#include "numpy_object_sort.hpp"
#include "parallel_parts.hpp"
#include "polars_missing_column.hpp"
#include "polars_sort.hpp"
#include "python_scalar.hpp"
#include "xes_frame_columns.hpp"
#include "xes_legacy_cell.hpp"
#include "python_object_set.hpp"
#include "xes_frame_typed.hpp"
#include "xes_frame_activity.hpp"
#include "xes_frame_case_keys.hpp"

namespace minera {
namespace inductive_detail {

using ActId = ActivityId;
using Sublog = WeightedSublog;
using LocalDfg = InductiveDfg;

bool WeightedTrace::empty() const noexcept { return activities.empty(); }

bool InductiveDataStructure::empty() const noexcept {
  return variants.empty();
}

std::size_t InductiveDfg::size() const noexcept { return to_global.size(); }

bool InductiveDfg::has_edge(ActivityId source, ActivityId target) const {
  const auto source_local = to_local.find(source);
  const auto target_local = to_local.find(target);
  return source_local != to_local.end() && target_local != to_local.end() &&
         source_local->second < follows.size() &&
         target_local->second < follows[source_local->second].size() &&
         follows[source_local->second][target_local->second] != 0;
}

bool BaseCaseResult::has_empty() const noexcept { return empty_weight > 0; }

bool BaseCaseResult::all_empty() const noexcept {
  return nonempty_weight == 0;
}

bool EmptyTraceSplitResult::has_empty() const noexcept {
  return empty_weight > 0;
}

bool FallThrough::handled() const noexcept { return node.has_value(); }

// Recomputes the boolean relations the cut detectors use from the raw counts,
// dropping behaviour that falls below the noise threshold:
//   * an edge a->b survives only when its count is greater than `f` times a's
//     strongest outgoing behaviour -- its heaviest outgoing edge or how often
//     the trace ends at a, whichever is larger (so a node always keeps its
//     dominant successor, and an end activity's stray edges count as noise);
//   * an activity counts as a start when its start count clears `f` times the
//     most frequent start; every observed end activity remains an end.
// With f == 0 nothing is dropped: every observed edge and every observed
// start/end is kept, exactly reproducing the classic Inductive Miner.
void apply_noise_filter(LocalDfg& dfg, double f) {
  const std::size_t n = dfg.size();
  dfg.follows.assign(n, std::vector<char>(n, 0));
  dfg.succ.assign(n, {});
  dfg.is_start.assign(n, 0);
  dfg.is_end.assign(n, 0);

  for (std::size_t a = 0; a < n; ++a) {
    // Ending the trace competes as a's dominant behaviour too: without this,
    // a stray outgoing edge of an activity that mostly *ends* traces is its
    // strongest (often only) edge and can never be dropped as noise.
    std::uint64_t max_out = dfg.end_count[a];
    for (std::size_t b = 0; b < n; ++b) {
      max_out = std::max(max_out, dfg.edge_count[a][b]);
    }
    const double cutoff = f * static_cast<double>(max_out);
    for (std::size_t b = 0; b < n; ++b) {
      const std::uint64_t count = dfg.edge_count[a][b];
      if (count > 0 && static_cast<double>(count) > cutoff) {
        dfg.follows[a][b] = 1;
        dfg.succ[a].push_back(b);
      }
    }
  }

  std::uint64_t max_start = 0;
  for (std::size_t a = 0; a < n; ++a) {
    max_start = std::max(max_start, dfg.start_count[a]);
  }
  for (std::size_t a = 0; a < n; ++a) {
    if (dfg.start_count[a] > 0 &&
        static_cast<double>(dfg.start_count[a]) >= f * static_cast<double>(max_start)) {
      dfg.is_start[a] = 1;
    }
    // The infrequent variant filters start activities but preserves every
    // observed end activity. End counts still participate in the outgoing
    // edge baseline above, so stray departures from an end remain removable.
    if (dfg.end_count[a] > 0) dfg.is_end[a] = 1;
  }

  if (f <= 0.0) return;

  // Filtering also changes the graph alphabet. An activity whose incident
  // edges and boundary memberships were all removed must not participate in
  // a cut merely because it occurred in the unfiltered trace. The eventual
  // cut projection drops those invisible events from the original log.
  std::vector<char> visible(n, 0);
  for (std::size_t a = 0; a < n; ++a) {
    visible[a] = dfg.is_start[a] || dfg.is_end[a];
    for (std::size_t b = 0; b < n; ++b) {
      if (dfg.follows[a][b] || dfg.follows[b][a]) visible[a] = 1;
    }
  }
  if (std::all_of(visible.begin(), visible.end(),
                  [](char value) { return value != 0; })) {
    return;
  }

  constexpr std::size_t kMissing = static_cast<std::size_t>(-1);
  std::vector<std::size_t> remap(n, kMissing);
  LocalDfg compact;
  compact.skip = dfg.skip;
  for (std::size_t a = 0; a < n; ++a) {
    if (!visible[a]) continue;
    remap[a] = compact.to_global.size();
    compact.to_local.emplace(dfg.to_global[a], compact.to_global.size());
    compact.to_global.push_back(dfg.to_global[a]);
  }
  compact.edge_count.assign(
      compact.size(), std::vector<std::uint64_t>(compact.size(), 0));
  compact.start_count.assign(compact.size(), 0);
  compact.end_count.assign(compact.size(), 0);
  for (std::size_t a = 0; a < n; ++a) {
    if (remap[a] == kMissing) continue;
    const std::size_t mapped_a = remap[a];
    if (dfg.is_start[a]) compact.start_count[mapped_a] = dfg.start_count[a];
    if (dfg.is_end[a]) compact.end_count[mapped_a] = dfg.end_count[a];
    for (std::size_t b = 0; b < n; ++b) {
      if (remap[b] != kMissing && dfg.follows[a][b]) {
        compact.edge_count[mapped_a][remap[b]] = dfg.edge_count[a][b];
      }
    }
  }
  dfg = std::move(compact);
  apply_noise_filter(dfg, 0.0);
}

// Round JF (observed black-box): pm4py's DFG of a log projected from a
// frame does not count a missing value (NaT, NaN, None: the frame path's
// gap activities) as a start or end activity; its edges stay. Indexed by
// ActId, set while a frame's log is mined (and handed to the workers).
thread_local const std::vector<char>* t_null_activities = nullptr;
// Set while discover_process_tree_xes_frame mines a frame with gap activities.
thread_local bool t_frame_gap_activities = false;
// How many levels of `mine` are at work.
thread_local std::size_t t_levels = 0;

// The DFG of `log` without the activity `skip` (none when kNoSkip): the
// log's own (build_local_dfg) or the one of its split's residual log
// (split_activity(log, skip).second), counted from the log itself. The
// residual's traces are the log's without the activity, merged where they
// become equal (compress sums their counts), so every count is the same.
// Round MC: the activities are marked in a table indexed by their ids and
// each event finds its local id there (a node-based set filled and a hash
// map read per event), and the activity-concurrent fall-through no longer
// splits and compresses the log for each candidate it probes (most of the
// Inductive miner's time on BPIC 2017's applications).
constexpr ActId kNoSkip = std::numeric_limits<ActId>::max();

LocalDfg count_local_dfg(const Sublog& log, ActId skip) {
  LocalDfg dfg;
  // Ids are the log's activity numbers: a table up to the highest id, unless
  // that is much larger than the log (a level of a wide log with few events
  // of its own, or ids a caller made up), where the activities go through a
  // set as before.
  ActId top = 0;
  std::size_t events = 0;
  bool any = false;
  for (const auto& wt : log)
    for (const ActId act : wt.activities)
      if (act != skip) {
        top = std::max(top, act);
        ++events;
        any = true;
      }
  std::vector<std::size_t> local;
  if (any && top < 4 * events + 1024) {
    constexpr std::size_t kAbsent = std::numeric_limits<std::size_t>::max();
    local.assign(top + 1, kAbsent);
    for (const auto& wt : log)
      for (const ActId act : wt.activities)
        if (act != skip) local[act] = 0;
    for (ActId act = 0; act <= top; ++act) {
      if (local[act] == kAbsent) continue;
      local[act] = dfg.to_global.size();
      dfg.to_local.emplace(act, dfg.to_global.size());
      dfg.to_global.push_back(act);
    }
  } else if (any) {
    std::set<ActId> activities;
    for (const auto& wt : log)
      for (const ActId act : wt.activities)
        if (act != skip) activities.insert(act);
    for (const ActId act : activities) {
      dfg.to_local.emplace(act, dfg.to_global.size());
      dfg.to_global.push_back(act);
    }
  }
  const auto local_of = [&](ActId act) { return local.empty() ? dfg.to_local.at(act) : local[act]; };

  const std::size_t n = dfg.size();
  dfg.edge_count.assign(n, std::vector<std::uint64_t>(n, 0));
  dfg.start_count.assign(n, 0);
  dfg.end_count.assign(n, 0);

  const auto counted = [](ActId act) {
    return !t_null_activities || act >= t_null_activities->size() || !(*t_null_activities)[act];
  };
  for (const auto& wt : log) {
    ActId first = kNoSkip, last = kNoSkip;
    for (const ActId act : wt.activities) {
      if (act == skip) continue;
      if (first == kNoSkip) first = act;
      else dfg.edge_count[local_of(last)][local_of(act)] += wt.count;
      last = act;
    }
    if (first == kNoSkip) continue;
    if (counted(first)) dfg.start_count[local_of(first)] += wt.count;
    if (counted(last)) dfg.end_count[local_of(last)] += wt.count;
  }

  apply_noise_filter(dfg, 0.0);
  return dfg;
}

LocalDfg build_local_dfg(const Sublog& log) { return count_local_dfg(log, kNoSkip); }

LocalDfg build_local_dfg(const DirectlyFollowsGraph& graph) {
  LocalDfg dfg;
  const auto& names = graph.activities();
  const std::size_t n = names.size();
  dfg.to_global.resize(n);
  for (std::size_t activity = 0; activity < n; ++activity) {
    dfg.to_global[activity] = activity;
    dfg.to_local.emplace(activity, activity);
  }
  dfg.edge_count.assign(n, std::vector<std::uint64_t>(n, 0));
  dfg.start_count.assign(n, 0);
  dfg.end_count.assign(n, 0);
  for (std::size_t activity = 0; activity < n; ++activity) {
    dfg.start_count[activity] =
        graph.start_activity_count(names[activity]);
    dfg.end_count[activity] = graph.end_activity_count(names[activity]);
  }
  for (const auto& edge : graph.edges()) {
    if (edge.source >= n || edge.target >= n)
      throw std::invalid_argument(
          "Inductive: graph edge activity id is out of range");
    dfg.edge_count[edge.source][edge.target] += edge.count;
  }
  apply_noise_filter(dfg, 0.0);
  return dfg;
}

// Transitive closure of the follows relation, computed lazily: only the
// sequence cut needs it, and an exclusive cut (tried first) often makes it
// unnecessary. Warshall's closure on rows of bits (round MI: a search from
// every activity was most of the miner's time on a log of 400 steps, whose
// fall-throughs ask for it once per activity tried).
std::vector<std::vector<char>> reachability(const LocalDfg& dfg) {
  const std::size_t n = dfg.size();
  const std::size_t words = (n + 63) / 64;
  std::vector<std::uint64_t> rows(n * words, 0);
  for (std::size_t source = 0; source < n; ++source)
    for (const std::size_t t : dfg.succ[source])
      rows[source * words + t / 64] |= std::uint64_t{1} << (t % 64);
  for (std::size_t k = 0; k < n; ++k) {
    const std::uint64_t* through = rows.data() + k * words;
    for (std::size_t i = 0; i < n; ++i) {
      std::uint64_t* row = rows.data() + i * words;
      if (i == k || ((row[k / 64] >> (k % 64)) & 1u) == 0) continue;
      for (std::size_t w = 0; w < words; ++w) row[w] |= through[w];
    }
  }
  std::vector<std::vector<char>> reachable(n, std::vector<char>(n, 0));
  for (std::size_t a = 0; a < n; ++a)
    for (std::size_t b = 0; b < n; ++b)
      reachable[a][b] = static_cast<char>((rows[a * words + b / 64] >> (b % 64)) & 1u);
  return reachable;
}

// Minimal union-find for grouping activities during cut detection.
struct UnionFind {
  std::vector<std::size_t> parent;

  explicit UnionFind(std::size_t n) : parent(n) {
    std::iota(parent.begin(), parent.end(), std::size_t{0});
  }

  std::size_t find(std::size_t x) {
    while (parent[x] != x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  }

  void unite(std::size_t a, std::size_t b) { parent[find(a)] = find(b); }
};

// Collects union-find classes into groups of local ids, ordered by first
// appearance so results are deterministic.
std::vector<std::vector<std::size_t>> classes_to_groups(UnionFind& uf,
                                                        std::size_t n) {
  std::unordered_map<std::size_t, std::size_t> root_to_index;
  std::vector<std::vector<std::size_t>> groups;
  for (std::size_t i = 0; i < n; ++i) {
    const std::size_t root = uf.find(i);
    auto [it, inserted] = root_to_index.emplace(root, groups.size());
    if (inserted) {
      groups.emplace_back();
    }
    groups[it->second].push_back(i);
  }
  return groups;
}

std::vector<std::vector<ActId>> to_global(
    const LocalDfg& dfg,
    const std::vector<std::vector<std::size_t>>& local_groups) {
  std::vector<std::vector<ActId>> groups;
  groups.reserve(local_groups.size());
  for (const auto& local_group : local_groups) {
    std::vector<ActId>& out = groups.emplace_back();
    out.reserve(local_group.size());
    for (const std::size_t loc : local_group) {
      out.push_back(dfg.to_global[loc]);
    }
  }
  return groups;
}

// --- Cut detection ---------------------------------------------------------
//
// Each detector returns the activity partition (in global ids) for its cut, or
// nullopt when the sublog does not exhibit that structure. They are tried in
// the order exclusive -> sequence -> parallel -> loop.

// Exclusive choice: connected components of the undirected directly-follows
// graph. Disconnected activity sets are mutually exclusive alternatives.
std::optional<std::vector<std::vector<ActId>>> exclusive_cut(
    const LocalDfg& dfg) {
  const std::size_t n = dfg.size();
  UnionFind uf(n);
  for (std::size_t a = 0; a < n; ++a) {
    for (const std::size_t b : dfg.succ[a]) {
      uf.unite(a, b);
    }
  }
  auto groups = classes_to_groups(uf, n);
  if (groups.size() < 2) {
    return std::nullopt;
  }
  return to_global(dfg, groups);
}

// Sequence: two activities belong to the same group when reachability between
// them is symmetric (mutually reachable, i.e. on a cycle, or mutually
// unreachable). Distinct groups then admit a strict order and are emitted in
// that order.
std::optional<std::vector<std::vector<ActId>>> sequence_cut(
    const LocalDfg& dfg) {
  const std::size_t n = dfg.size();
  const std::vector<std::vector<char>> reachable =
      CutUtils::reachability(dfg);

  UnionFind uf(n);
  for (std::size_t a = 0; a < n; ++a) {
    for (std::size_t b = a + 1; b < n; ++b) {
      if (static_cast<bool>(reachable[a][b]) ==
          static_cast<bool>(reachable[b][a])) {
        uf.unite(a, b);
      }
    }
  }

  auto local_groups = classes_to_groups(uf, n);
  const std::size_t g = local_groups.size();
  if (g < 2) {
    return std::nullopt;
  }

  std::vector<std::size_t> group_of(n);
  for (std::size_t k = 0; k < g; ++k) {
    for (const std::size_t loc : local_groups[k]) {
      group_of[loc] = k;
    }
  }

  // Reachability lifted to groups. The ordering key is computed from the
  // representative activity's transitive predecessor/successor counts, as in
  // the sequence-cut contract; the local-id tie break keeps equal keys stable.
  std::vector<std::vector<char>> greach(g, std::vector<char>(g, 0));
  for (std::size_t a = 0; a < n; ++a) {
    for (std::size_t b = 0; b < n; ++b) {
      if (reachable[a][b] && group_of[a] != group_of[b]) {
        greach[group_of[a]][group_of[b]] = 1;
      }
    }
  }

  std::vector<std::size_t> order(g);
  std::iota(order.begin(), order.end(), std::size_t{0});
  std::vector<std::size_t> order_key(g, 0);
  for (std::size_t k = 0; k < g; ++k) {
    const auto representative = local_groups[k].front();
    std::size_t predecessors = 0;
    std::size_t successors = 0;
    for (std::size_t activity = 0; activity < n; ++activity) {
      predecessors += static_cast<std::size_t>(reachable[activity][representative]);
      successors += static_cast<std::size_t>(reachable[representative][activity]);
    }
    order_key[k] = predecessors + (n - successors);
  }
  std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) {
    if (order_key[a] != order_key[b]) return order_key[a] < order_key[b];
    return a < b;
  });

  // Reject anything that is not a genuine sequence: no later group may reach an
  // earlier one. Such logs fall through to the parallel/loop detectors.
  for (std::size_t i = 0; i < g; ++i) {
    for (std::size_t j = i + 1; j < g; ++j) {
      if (greach[order[j]][order[i]]) {
        return std::nullopt;
      }
    }
  }

  std::vector<std::vector<std::size_t>> ordered;
  ordered.reserve(g);
  for (const std::size_t k : order) {
    ordered.push_back(std::move(local_groups[k]));
  }
  return to_global(dfg, ordered);
}

// Strict sequence cuts merge groups that can be skipped as a unit. This keeps
// optional middle sections together instead of exposing each skipped group as
// an independent sequence child.
std::optional<std::vector<std::vector<ActId>>> strict_sequence_cut(
    const LocalDfg& dfg) {
  auto global_groups = sequence_cut(dfg);
  if (!global_groups || global_groups->size() < 2) return std::nullopt;

  // Cut detectors expose global activity ids to the recursion.  The
  // reachability and boundary arrays of a projected graph, however, are
  // indexed by its compact local ids, so normalize the groups before doing
  // any graph arithmetic.
  std::vector<std::vector<std::size_t>> groups;
  groups.reserve(global_groups->size());
  for (const auto& global_group : *global_groups) {
    auto& local_group = groups.emplace_back();
    local_group.reserve(global_group.size());
    for (const ActId activity : global_group) {
      local_group.push_back(dfg.to_local.at(activity));
    }
  }

  const std::size_t group_count = groups.size();
  std::vector<std::size_t> group_of(dfg.size());
  for (std::size_t group = 0; group < group_count; ++group) {
    for (const std::size_t activity : groups[group]) {
      group_of[activity] = group;
    }
  }

  constexpr std::int64_t kNegInf = -1;
  const auto kPosInf = static_cast<std::int64_t>(group_count);
  std::vector<std::int64_t> min_from(group_count, kPosInf);
  std::vector<std::int64_t> max_to(group_count, kNegInf);
  std::vector<char> has_start(group_count, 0);
  std::vector<char> has_end(group_count, 0);
  for (std::size_t group = 0; group < group_count; ++group) {
    for (const std::size_t activity : groups[group]) {
      if (dfg.is_start[activity]) {
        min_from[group] = kNegInf;
        has_start[group] = 1;
      }
      if (dfg.is_end[activity]) {
        max_to[group] = kPosInf;
        has_end[group] = 1;
      }
    }
  }
  for (std::size_t source = 0; source < dfg.size(); ++source) {
    for (const std::size_t target : dfg.succ[source]) {
      const auto source_group = group_of[source];
      const auto target_group = group_of[target];
      if (source_group == target_group) continue;
      min_from[target_group] =
          std::min(min_from[target_group], static_cast<std::int64_t>(source_group));
      max_to[source_group] =
          std::max(max_to[source_group], static_cast<std::int64_t>(target_group));
    }
  }

  for (std::size_t pivot = 0; pivot < group_count; ++pivot) {
    bool skippable = false;
    for (std::size_t before = 0; before < pivot && !skippable; ++before) {
      for (std::size_t after = pivot + 1; after < group_count; ++after) {
        if (max_to[before] >= static_cast<std::int64_t>(after)) {
          skippable = true;
          break;
        }
      }
    }
    for (std::size_t after = pivot + 1; after < group_count && !skippable;
         ++after) {
      if (has_start[after]) skippable = true;
    }
    for (std::size_t before = 0; before < pivot && !skippable; ++before) {
      if (has_end[before]) skippable = true;
    }
    if (!skippable) continue;

    for (std::size_t group = pivot; group > 0;) {
      const auto previous = group - 1;
      if (max_to[previous] > static_cast<std::int64_t>(pivot)) break;
      groups[pivot].insert(groups[pivot].end(), groups[previous].begin(),
                           groups[previous].end());
      groups[previous].clear();
      group = previous;
    }
    for (std::size_t group = pivot + 1; group < group_count;) {
      if (min_from[group] < static_cast<std::int64_t>(pivot)) break;
      groups[pivot].insert(groups[pivot].end(), groups[group].begin(),
                           groups[group].end());
      groups[group].clear();
      ++group;
    }
  }

  std::vector<std::vector<ActId>> result;
  for (const auto& local_group : groups) {
    if (local_group.empty()) continue;
    auto& global_group = result.emplace_back();
    global_group.reserve(local_group.size());
    for (const std::size_t activity : local_group) {
      global_group.push_back(dfg.to_global[activity]);
    }
  }
  return result.size() > 1
             ? std::optional<std::vector<std::vector<ActId>>>(std::move(result))
             : std::nullopt;
}

// Parallel: activities that are not concurrent (not connected in both
// directions) must share a branch. Candidate groups without both a trace start
// and a trace end are folded into a neighbouring group, smallest groups first;
// this preserves a valid coarser cut instead of rejecting it outright.
std::optional<std::vector<std::vector<ActId>>> parallel_cut(
    const LocalDfg& dfg) {
  const std::size_t n = dfg.size();
  UnionFind uf(n);
  for (std::size_t a = 0; a < n; ++a) {
    for (std::size_t b = a + 1; b < n; ++b) {
      const bool concurrent = dfg.follows[a][b] && dfg.follows[b][a];
      if (!concurrent) {
        uf.unite(a, b);
      }
    }
  }

  auto local_groups = classes_to_groups(uf, n);
  if (local_groups.size() < 2) {
    return std::nullopt;
  }
  std::stable_sort(local_groups.begin(), local_groups.end(),
                   [](const auto& left, const auto& right) {
                     return left.size() < right.size();
                   });
  std::size_t group = 0;
  while (group < local_groups.size() && local_groups.size() > 1) {
    bool has_start = false;
    bool has_end = false;
    for (const std::size_t loc : local_groups[group]) {
      has_start = has_start || dfg.is_start[loc];
      has_end = has_end || dfg.is_end[loc];
    }
    if (has_start && has_end) {
      ++group;
      continue;
    }

    auto rejected = std::move(local_groups[group]);
    local_groups.erase(local_groups.begin() +
                       static_cast<std::ptrdiff_t>(group));
    const std::size_t target = group == 0 ? 0 : group - 1;
    local_groups[target].insert(local_groups[target].end(), rejected.begin(),
                                rejected.end());
  }
  if (local_groups.size() < 2) return std::nullopt;
  return to_global(dfg, local_groups);
}

// Loop: the body (child 0) holds every start and end activity; the remaining
// connected components are candidate redo paths. A component is a valid redo
// only when it satisfies the formal loop-cut conditions:
//   * the body is left into the redo only from end activities, and the redo
//     returns to the body only at start activities;
//   * every redo entry reached from an end activity is reachable from *all*
//     end activities, and every redo exit reaching a start activity reaches
//     *all* start activities (completeness).
// Components that violate these are folded back into the body until the
// partition is stable; if no redo survives there is no loop cut.
std::optional<std::vector<std::vector<ActId>>> loop_cut(const LocalDfg& dfg) {
  const std::size_t n = dfg.size();
  if (n == 0 || std::none_of(dfg.follows.begin(), dfg.follows.end(),
                             [](const auto& row) {
                               return std::any_of(row.begin(), row.end(),
                                                  [](char value) { return value != 0; });
                             })) {
    return std::nullopt;
  }

  // The body starts with the union of boundary activities. Removing boundary
  // nodes and their incident edges leaves weakly connected redo components.
  std::vector<std::vector<std::size_t>> groups(1);
  for (std::size_t activity = 0; activity < n; ++activity)
    if (dfg.is_start[activity] || dfg.is_end[activity])
      groups.front().push_back(activity);

  std::vector<char> assigned(n, 0);
  for (const auto activity : groups.front()) assigned[activity] = 1;
  std::vector<std::size_t> stack;
  for (std::size_t seed = 0; seed < n; ++seed) {
    if (assigned[seed]) continue;
    groups.emplace_back();
    const auto group = groups.size() - 1;
    stack.assign(1, seed);
    assigned[seed] = 1;
    while (!stack.empty()) {
      const auto current = stack.back();
      stack.pop_back();
      groups[group].push_back(current);
      for (std::size_t next = 0; next < n; ++next) {
        if (!assigned[next] &&
            (dfg.follows[current][next] || dfg.follows[next][current])) {
          assigned[next] = 1;
          stack.push_back(next);
        }
      }
    }
  }

  const auto group_containing = [&](std::size_t activity) {
    for (std::size_t group = 0; group < groups.size(); ++group)
      if (std::find(groups[group].begin(), groups[group].end(), activity) !=
          groups[group].end())
        return group;
    return groups.size();
  };
  const auto merge_into_body = [&](std::size_t group) {
    if (group == 0 || group >= groups.size()) return;
    groups.front().insert(groups.front().end(), groups[group].begin(),
                          groups[group].end());
    groups.erase(groups.begin() + static_cast<std::ptrdiff_t>(group));
  };

  // A start-only activity and every activity it directly enables belong to the
  // do part. The symmetric rule applies to an end-only activity and its direct
  // predecessors. These are deliberately staged before completeness checks.
  for (std::size_t start = 0; start < n; ++start) {
    if (!dfg.is_start[start] || dfg.is_end[start]) continue;
    for (std::size_t target = 0; target < n; ++target) {
      if (!dfg.follows[start][target]) continue;
      const auto left = group_containing(start);
      const auto right = group_containing(target);
      if (left != right) {
        // The body is always group zero; merging the other group into it keeps
        // the boundary component stable even after earlier merges.
        merge_into_body(std::max(left, right));
      }
    }
  }
  for (std::size_t end = 0; end < n; ++end) {
    if (!dfg.is_end[end] || dfg.is_start[end]) continue;
    for (std::size_t source = 0; source < n; ++source) {
      if (!dfg.follows[source][end]) continue;
      const auto left = group_containing(source);
      const auto right = group_containing(end);
      if (left != right) merge_into_body(std::max(left, right));
    }
  }

  // A redo component that reaches one start/end must reach all activities in
  // that boundary set. A failure folds the entire component into the body.
  // Notice that edges from redo to an interior body activity are allowed; only
  // the boundary completeness conditions constrain the loop cut.
  for (std::size_t group = 1; group < groups.size();) {
    bool merge = false;
    for (const auto activity : groups[group]) {
      for (std::size_t start = 0; start < n; ++start) {
        if (!dfg.is_start[start] || !dfg.follows[activity][start]) continue;
        for (std::size_t other = 0; other < n; ++other) {
          if (dfg.is_start[other] && !dfg.follows[activity][other]) {
            merge = true;
            break;
          }
        }
        if (merge) break;
      }
      if (merge) break;
    }
    if (merge) {
      merge_into_body(group);
      continue;
    }
    ++group;
  }
  for (std::size_t group = 1; group < groups.size();) {
    bool merge = false;
    for (const auto activity : groups[group]) {
      for (std::size_t end = 0; end < n; ++end) {
        if (!dfg.is_end[end] || !dfg.follows[end][activity]) continue;
        for (std::size_t other = 0; other < n; ++other) {
          if (dfg.is_end[other] && !dfg.follows[other][activity]) {
            merge = true;
            break;
          }
        }
        if (merge) break;
      }
      if (merge) break;
    }
    if (merge) {
      merge_into_body(group);
      continue;
    }
    ++group;
  }

  groups.erase(std::remove_if(groups.begin(), groups.end(),
                              [](const auto& group) { return group.empty(); }),
               groups.end());
  if (groups.size() < 2) return std::nullopt;
  std::vector<std::vector<std::size_t>> result;
  result.reserve(2);
  result.push_back(std::move(groups.front()));
  result.emplace_back();
  for (std::size_t group = 1; group < groups.size(); ++group)
    result.back().insert(result.back().end(), groups[group].begin(),
                         groups[group].end());
  if (result.back().empty()) return std::nullopt;
  return to_global(dfg, result);
}

bool Cut::valid() const noexcept {
  return groups.size() >= 2 &&
         std::all_of(groups.begin(), groups.end(),
                     [](const auto& group) { return !group.empty(); });
}

ProcessTreeOperator Cut::operation() const noexcept {
  switch (kind) {
    case CutKind::kExclusive:
      return ProcessTreeOperator::kExclusive;
    case CutKind::kSequence:
      return ProcessTreeOperator::kSequence;
    case CutKind::kParallel:
      return ProcessTreeOperator::kParallel;
    case CutKind::kLoop:
      return ProcessTreeOperator::kLoop;
  }
  return ProcessTreeOperator::kExclusive;
}

std::vector<std::vector<char>> CutUtils::reachability(const LocalDfg& dfg) {
  return ::minera::inductive_detail::reachability(dfg);
}

namespace {

template <typename Groups>
std::optional<Cut> make_cut(CutKind kind, Groups groups) {
  Cut cut;
  cut.kind = kind;
  cut.groups = std::move(groups);
  if (!cut.valid()) return std::nullopt;
  return cut;
}

}  // namespace

std::optional<Cut> ExclusiveChoiceCut::detect(const LocalDfg& dfg) {
  auto groups = exclusive_cut(dfg);
  if (!groups) return std::nullopt;
  return make_cut(CutKind::kExclusive, std::move(*groups));
}

std::optional<Cut> SequenceCut::detect(const LocalDfg& dfg) {
  auto groups = sequence_cut(dfg);
  if (!groups) return std::nullopt;
  return make_cut(CutKind::kSequence, std::move(*groups));
}

std::optional<Cut> SequenceCut::detect_strict(const LocalDfg& dfg) {
  auto groups = strict_sequence_cut(dfg);
  if (!groups) return std::nullopt;
  return make_cut(CutKind::kSequence, std::move(*groups));
}

std::optional<Cut> ConcurrencyCut::detect(const LocalDfg& dfg) {
  auto groups = parallel_cut(dfg);
  if (!groups) return std::nullopt;
  return make_cut(CutKind::kParallel, std::move(*groups));
}

std::optional<Cut> LoopCut::detect(const LocalDfg& dfg) {
  auto groups = loop_cut(dfg);
  if (!groups) return std::nullopt;
  return make_cut(CutKind::kLoop, std::move(*groups));
}

std::optional<Cut> CutFactory::find(const LocalDfg& dfg,
                                    const InductiveMinerOptions& options) {
  if (auto cut = ExclusiveChoiceCut::detect(dfg)) return cut;
  if (options.disable_strict_sequence_cut) {
    if (auto cut = SequenceCut::detect(dfg)) return cut;
  } else if (auto cut = SequenceCut::detect_strict(dfg)) {
    return cut;
  }
  if (auto cut = ConcurrencyCut::detect(dfg)) return cut;
  return LoopCut::detect(dfg);
}

// --- Log splitting ---------------------------------------------------------

std::string trace_key(const std::vector<ActId>& activities) {
  std::string key;
  key.reserve(activities.size() * sizeof(ActId));
  for (const ActId act : activities) {
    key.append(reinterpret_cast<const char*>(&act), sizeof(ActId));
  }
  return key;
}

// Merges identical variants so recursion stays proportional to distinct
// behaviour rather than the number of cases routed into a branch.
Sublog compress(Sublog log) {
  std::unordered_map<std::string, std::size_t> index;
  Sublog out;
  out.reserve(log.size());
  for (auto& wt : log) {
    auto [it, inserted] = index.emplace(trace_key(wt.activities), out.size());
    if (inserted) {
      out.push_back(std::move(wt));
    } else {
      out[it->second].count += wt.count;
    }
  }
  return out;
}

using GroupOf = std::unordered_map<ActId, std::size_t>;

GroupOf index_groups(const std::vector<std::vector<ActId>>& groups) {
  GroupOf group_of;
  for (std::size_t i = 0; i < groups.size(); ++i) {
    for (const ActId act : groups[i]) {
      group_of.emplace(act, i);
    }
  }
  return group_of;
}

// Exclusive: a trace is routed to the group holding most of its events, and
// events outside that group are dropped as noise. On an unfiltered cut the
// groups are true components, so every trace lands whole in its own group;
// on a noise-filtered cut a trace may span groups, and projecting it onto the
// winning group is what keeps each sublog's alphabet strictly smaller than
// its parent's -- without it the recursion need not terminate.
std::vector<Sublog> split_exclusive(const Sublog& log,
                                    std::size_t groups,
                                    const GroupOf& group_of) {
  std::vector<Sublog> out(groups);
  std::vector<std::uint64_t> hits(groups);
  for (const auto& wt : log) {
    hits.assign(groups, 0);
    for (const ActId act : wt.activities) {
      const auto group = group_of.find(act);
      if (group != group_of.end()) ++hits[group->second];
    }
    // Sorting the reference candidates by (hit count, group index) descending
    // means ties are deliberately routed to the highest-index group.  Keeping
    // that rule for empty traces as well preserves the same deterministic
    // projection when every group's hit count is zero.
    std::size_t target = 0;
    for (std::size_t group = 1; group < groups; ++group) {
      if (hits[group] >= hits[target]) target = group;
    }
    std::vector<ActId> kept;
    kept.reserve(wt.activities.size());
    for (const ActId act : wt.activities) {
      const auto group = group_of.find(act);
      if (group != group_of.end() && group->second == target) {
        kept.push_back(act);
      }
    }
    out[target].push_back(WeightedTrace{std::move(kept), wt.count});
  }
  for (auto& sublog : out) {
    sublog = compress(std::move(sublog));
  }
  return out;
}

// Parallel projection keeps every event in its corresponding branch.  Unlike
// a sequence cut, concurrent branches are allowed to interleave, so there is
// no split window to infer: each child receives the full subsequence for its
// group.
std::vector<Sublog> split_parallel_projection(const Sublog& log,
                                              std::size_t groups,
                                              const GroupOf& group_of) {
  std::vector<Sublog> out(groups);
  for (const auto& wt : log) {
    std::vector<std::vector<ActId>> parts(groups);
    for (const ActId act : wt.activities) {
      const auto group = group_of.find(act);
      if (group != group_of.end()) parts[group->second].push_back(act);
    }
    for (std::size_t i = 0; i < groups; ++i) {
      out[i].push_back(WeightedTrace{std::move(parts[i]), wt.count});
    }
  }
  for (auto& sublog : out) {
    sublog = compress(std::move(sublog));
  }
  return out;
}

// Sequence projection assigns each trace to ordered windows.  A noisy trace
// may contain an event from a later group before returning to the current
// group; projecting the whole subsequence would duplicate that detour in a
// child and can manufacture a self-loop.  For each group, choose the earliest
// minimum-cost split point after the previous window.  Events from the current
// group lower the cost (they belong in this window), events from groups not yet
// visited raise it, and events from already projected groups are neutral.  The
// selected window contributes only events belonging to the current group;
// empty windows are retained with their original weight.
std::vector<Sublog> split_sequence_projection(
    const Sublog& log, std::size_t groups, const GroupOf& group_of) {
  std::vector<Sublog> out(groups);
  std::vector<char> ignored(groups, 0);
  for (const auto& wt : log) {
    std::size_t split_point = 0;
    std::fill(ignored.begin(), ignored.end(), static_cast<char>(0));
    for (std::size_t group = 0; group < groups; ++group) {
      int least_cost = 0;
      std::size_t new_split_point = split_point;
      int cost = 0;
      for (std::size_t position = split_point; position < wt.activities.size();
           ++position) {
        const auto mapped = group_of.find(wt.activities[position]);
        if (mapped == group_of.end()) continue;
        const std::size_t activity_group = mapped->second;
        if (activity_group == group) {
          --cost;
        } else if (!ignored[activity_group]) {
          ++cost;
        }
        if (cost < least_cost) {
          least_cost = cost;
          new_split_point = position + 1;
        }
      }

      std::vector<ActId> projected;
      projected.reserve(new_split_point - split_point);
      for (std::size_t position = split_point; position < new_split_point;
           ++position) {
        const ActId activity = wt.activities[position];
        const auto mapped = group_of.find(activity);
        if (mapped != group_of.end() && mapped->second == group) {
          projected.push_back(activity);
        }
      }
      out[group].push_back(WeightedTrace{std::move(projected), wt.count});
      split_point = new_split_point;
      ignored[group] = 1;
    }
  }
  for (auto& sublog : out) {
    sublog = compress(std::move(sublog));
  }
  return out;
}

// Loop: split each trace into maximal runs of one group. Body runs (group 0)
// become separate body executions; redo runs feed their redo child.
std::vector<Sublog> split_loop(const Sublog& log,
                               std::size_t groups,
                               const GroupOf& group_of) {
  std::vector<Sublog> out(groups);
  for (const auto& wt : log) {
    std::vector<ActId> visible;
    visible.reserve(wt.activities.size());
    for (const ActId act : wt.activities) {
      if (group_of.find(act) != group_of.end()) visible.push_back(act);
    }
    if (visible.empty()) {
      out[0].push_back(WeightedTrace{{}, wt.count});
      continue;
    }
    std::size_t current = group_of.at(visible.front());
    std::vector<ActId> run;
    for (const ActId act : visible) {
      const std::size_t group = group_of.at(act);
      if (group != current) {
        out[current].push_back(WeightedTrace{std::move(run), wt.count});
        run.clear();
        current = group;
      }
      run.push_back(act);
    }
    out[current].push_back(WeightedTrace{std::move(run), wt.count});
    if (current != 0) {
      out[0].push_back(WeightedTrace{{}, wt.count});
    }
  }
  for (auto& sublog : out) {
    sublog = compress(std::move(sublog));
  }
  return out;
}

// --- Tree assembly ---------------------------------------------------------

// Flattens nested associative operators and drops redundant taus so the tree
// reads cleanly (e.g. X(t, X(a, b)) becomes X(t, a, b)).
ProcessTreeNode make_node(ProcessTreeOperator op,
                          std::vector<ProcessTreeNode> children) {
  const bool associative = op == ProcessTreeOperator::kSequence ||
                           op == ProcessTreeOperator::kExclusive ||
                           op == ProcessTreeOperator::kParallel;
  if (associative) {
    std::vector<ProcessTreeNode> flat;
    bool kept_tau = false;
    for (auto& child : children) {
      if ((op == ProcessTreeOperator::kSequence ||
           op == ProcessTreeOperator::kParallel) &&
          child.op == ProcessTreeOperator::kTau) {
        continue;
      }
      if (child.op == op) {
        for (auto& grandchild : child.children) {
          flat.push_back(std::move(grandchild));
        }
      } else {
        flat.push_back(std::move(child));
      }
    }
    if (op == ProcessTreeOperator::kExclusive) {
      std::vector<ProcessTreeNode> deduped;
      for (auto& child : flat) {
        if (child.op == ProcessTreeOperator::kTau) {
          if (kept_tau) {
            continue;
          }
          kept_tau = true;
        }
        deduped.push_back(std::move(child));
      }
      flat = std::move(deduped);
    }
    children = std::move(flat);
  }

  if (children.empty()) return ProcessTreeNode::tau();

  if (children.size() == 1) {
    return std::move(children.front());
  }

  ProcessTreeNode node;
  node.op = op;
  node.children = std::move(children);
  return node;
}

bool EmptyLogBaseCase::detects(const Sublog& log) {
  return std::all_of(log.begin(), log.end(),
                     [](const WeightedTrace& trace) { return trace.empty(); });
}

BaseCaseResult BaseCase::inspect(const Sublog& log) {
  BaseCaseResult result;
  for (const auto& trace : log) {
    (trace.empty() ? result.empty_weight : result.nonempty_weight) +=
        trace.count;
  }
  return result;
}

ProcessTreeNode BaseCaseFactory::empty() { return ProcessTreeNode::tau(); }

ProcessTreeNode BaseCaseFactory::single(ActivityId activity, bool repeated) {
  if (!repeated) return ProcessTreeNode::leaf(activity);
  ProcessTreeNode node;
  node.op = ProcessTreeOperator::kLoop;
  node.children = {ProcessTreeNode::leaf(activity), ProcessTreeNode::tau()};
  return node;
}

EmptyTraceSplitResult EmptyTraceFallThrough::split(const Sublog& log) {
  const BaseCaseResult counts = BaseCase::inspect(log);
  EmptyTraceSplitResult result;
  result.empty_weight = counts.empty_weight;
  result.nonempty_weight = counts.nonempty_weight;
  if (counts.all_empty()) return result;
  result.nonempty.reserve(log.size());
  for (const auto& trace : log) {
    if (!trace.empty()) result.nonempty.push_back(trace);
  }
  return result;
}

std::optional<ProcessTreeNode> SingleActivityBaseCase::resolve(
    const Sublog& log, const LocalDfg& dfg) {
  if (dfg.size() != 1) return std::nullopt;
  const ActivityId activity = dfg.to_global.front();
  const bool repeated = std::any_of(
      log.begin(), log.end(), [](const WeightedTrace& trace) {
        return trace.activities.size() > 1;
      });
  return BaseCaseFactory::single(activity, repeated);
}

ProcessTreeNode mine(const Sublog& log, double f,
                     const InductiveMinerOptions& options,
                     const ActivityLabels& labels);

ProcessTreeNode build_from_cut(ProcessTreeOperator op,
                               const std::vector<std::vector<ActId>>& groups,
                               const Sublog& log,
                               double f,
                               const InductiveMinerOptions& options,
                               const ActivityLabels& labels) {
  const GroupOf group_of = index_groups(groups);
  std::vector<Sublog> sublogs;
  switch (op) {
    case ProcessTreeOperator::kExclusive:
      sublogs = split_exclusive(log, groups.size(), group_of);
      break;
    case ProcessTreeOperator::kSequence:
      sublogs = split_sequence_projection(log, groups.size(), group_of);
      break;
    case ProcessTreeOperator::kParallel:
      sublogs = split_parallel_projection(log, groups.size(), group_of);
      break;
    case ProcessTreeOperator::kLoop:
      sublogs = split_loop(log, groups.size(), group_of);
      break;
    default:
      break;
  }

  std::vector<ProcessTreeNode> children;
  children.reserve(sublogs.size());
  for (const auto& sublog : sublogs) {
    children.push_back(mine(sublog, f, options, labels));
  }
  return make_node(op, std::move(children));
}

ProcessTreeNode build_from_cut(const Cut& cut, const Sublog& log, double f,
                               const InductiveMinerOptions& options,
                               const ActivityLabels& labels) {
  return build_from_cut(cut.operation(), cut.groups, log, f, options, labels);
}

// Flower model: a loop with a silent body and every activity as a redo path.
// The most permissive fall-through, used when no cut applies.
ProcessTreeNode FlowerFallThrough::build(
    const std::vector<ActId>& activities, const ActivityLabels& labels) {
  std::vector<ActId> ordered = activities;
  std::sort(ordered.begin(), ordered.end(), [&](ActId left, ActId right) {
    if (left < labels.size() && right < labels.size() &&
        labels[left] != labels[right]) {
      return labels[left] < labels[right];
    }
    return left < right;
  });
  if (ordered.empty()) return ProcessTreeNode::tau();

  std::vector<ProcessTreeNode> choices;
  choices.reserve(ordered.size());
  for (const ActId act : ordered) {
    choices.push_back(ProcessTreeNode::leaf(act));
  }
  ProcessTreeNode node;
  node.op = ProcessTreeOperator::kLoop;
  node.children = {
      ProcessTreeNode::tau(),
      make_node(ProcessTreeOperator::kExclusive, std::move(choices))};
  return node;
}

bool has_normal_cut(const LocalDfg& dfg,
                    const InductiveMinerOptions& options) {
  return CutFactory::find(dfg, options).has_value();
}

std::vector<ActId> ordered_activities(const std::vector<ActId>& activities,
                                      const ActivityLabels& labels) {
  std::vector<ActId> ordered = activities;
  std::sort(ordered.begin(), ordered.end(), [&](ActId left, ActId right) {
    if (left < labels.size() && right < labels.size() &&
        labels[left] != labels[right]) {
      return labels[left] < labels[right];
    }
    return left < right;
  });
  return ordered;
}

std::pair<Sublog, Sublog> split_activity(const Sublog& log, ActId candidate) {
  Sublog candidate_log;
  Sublog residual_log;
  candidate_log.reserve(log.size());
  residual_log.reserve(log.size());
  for (const auto& wt : log) {
    std::vector<ActId> selected;
    std::vector<ActId> residual;
    selected.reserve(wt.activities.size());
    residual.reserve(wt.activities.size());
    for (const ActId activity : wt.activities) {
      (activity == candidate ? selected : residual).push_back(activity);
    }
    candidate_log.push_back(
        WeightedTrace{std::move(selected), wt.count});
    residual_log.push_back(WeightedTrace{std::move(residual), wt.count});
  }
  return {compress(std::move(candidate_log)),
          compress(std::move(residual_log))};
}

// One activity beside the rest of the log.
ProcessTreeNode mine_beside(const Sublog& log, ActId activity, double f,
                            const InductiveMinerOptions& options, const ActivityLabels& labels) {
  auto [activity_log, residual_log] = split_activity(log, activity);
  return make_node(ProcessTreeOperator::kParallel,
                   {mine(activity_log, f, options, labels), mine(residual_log, f, options, labels)});
}

// The first activity that happens once in every trace.
std::optional<ActId> once_per_trace_activity(const Sublog& log, const LocalDfg& dfg,
                                             const InductiveMinerOptions& options, const ActivityLabels& labels) {
  if (options.disable_fallthroughs) return std::nullopt;
  const auto candidates = ordered_activities(dfg.to_global, labels);
  for (const ActId candidate : candidates) {
    bool once_per_trace = true;
    for (const auto& wt : log) {
      if (std::count(wt.activities.begin(), wt.activities.end(), candidate) !=
          1) {
        once_per_trace = false;
        break;
      }
    }
    if (once_per_trace) return candidate;
  }
  return std::nullopt;
}

std::optional<ProcessTreeNode> ActivityOncePerTraceFallThrough::apply(
    const Sublog& log, const LocalDfg& dfg, double f,
    const InductiveMinerOptions& options, const ActivityLabels& labels) {
  const auto activity = once_per_trace_activity(log, dfg, options, labels);
  if (!activity) return std::nullopt;
  return mine_beside(log, *activity, f, options, labels);
}

// Round MP: whether a log could still have an ordinary cut once one of its
// activities is left out, on rows of bits. The activity-concurrent
// fall-through asks this of every activity of a level; counting the graph
// without each and running the cut detectors on it took 10 s on a permit log
// with 400 different steps. The relation without an activity is the log's own
// without its row and column, plus the pairs the activity stood between,
// which one pass over the log lists for every activity.
class CutProbe {
 public:
  CutProbe(const Sublog& log, const LocalDfg& dfg)
      : n_(dfg.size()), words_((n_ + 63) / 64), out_(n_ * words_, 0), in_(n_ * words_, 0),
        starts_(words_, 0), ends_(words_, 0), between_(n_), first_after_(n_), last_before_(n_) {
    for (std::size_t a = 0; a < n_; ++a) {
      for (const std::size_t b : dfg.succ[a]) add(out_, in_, a, b);
      if (dfg.is_start[a]) set(starts_.data(), a);
      if (dfg.is_end[a]) set(ends_.data(), a);
    }
    const auto counted = [](ActId act) {
      return !t_null_activities || act >= t_null_activities->size() || !(*t_null_activities)[act];
    };
    std::vector<std::size_t> steps;
    for (const auto& trace : log) {
      if (trace.count == 0) continue;
      const auto& activities = trace.activities;
      steps.clear();
      for (const ActId act : activities) steps.push_back(dfg.to_local.at(act));
      for (std::size_t begin = 0, end = 0; begin < steps.size(); begin = end) {
        for (end = begin + 1; end < steps.size() && steps[end] == steps[begin];) ++end;
        const bool first = begin == 0, last = end == steps.size();
        if (first && last) continue;
        if (first) {
          if (counted(activities[end])) first_after_[steps[begin]].push_back(steps[end]);
        } else if (last) {
          if (counted(activities[begin - 1])) last_before_[steps[begin]].push_back(steps[begin - 1]);
        } else {
          between_[steps[begin]].emplace_back(steps[begin - 1], steps[end]);
        }
      }
    }
    for (auto& pairs : between_) {
      std::sort(pairs.begin(), pairs.end());
      pairs.erase(std::unique(pairs.begin(), pairs.end()), pairs.end());
    }
  }

  // False only when the detectors would find no cut without `left_out` (a
  // local id); true when they find one, or might.
  [[nodiscard]] bool may_have_cut(std::size_t left_out) const {
    Residual graph{out_, in_, starts_, ends_, Row(words_, 0)};
    for (std::size_t a = 0; a < n_; ++a) {
      if (a != left_out) set(graph.nodes.data(), a);
      clear(row(graph.out, a), left_out);
      clear(row(graph.in, a), left_out);
    }
    std::fill_n(row(graph.out, left_out), words_, 0);
    std::fill_n(row(graph.in, left_out), words_, 0);
    clear(graph.starts.data(), left_out);
    clear(graph.ends.data(), left_out);
    for (const auto& [a, b] : between_[left_out]) add(graph.out, graph.in, a, b);
    for (const std::size_t a : first_after_[left_out]) set(graph.starts.data(), a);
    for (const std::size_t a : last_before_[left_out]) set(graph.ends.data(), a);
    if (n_ < 3) return true;
    // Exclusive: more than one weakly connected part.
    if (!one_part(graph.nodes, [&](std::size_t a, std::size_t w) { return row(graph.out, a)[w] | row(graph.in, a)[w]; }))
      return true;
    // Parallel: more than one part when activities not in both orders share one.
    if (!one_part(graph.nodes, [&](std::size_t a, std::size_t w) { return ~(row(graph.out, a)[w] & row(graph.in, a)[w]); }))
      return true;
    return may_loop(graph) || may_sequence(graph);
  }

 private:
  using Row = std::vector<std::uint64_t>;
  struct Residual {
    Row out, in, starts, ends, nodes;
  };
  [[nodiscard]] std::uint64_t* row(Row& rows, std::size_t a) const { return rows.data() + a * words_; }
  [[nodiscard]] const std::uint64_t* row(const Row& rows, std::size_t a) const { return rows.data() + a * words_; }
  static void set(std::uint64_t* bits, std::size_t a) { bits[a / 64] |= std::uint64_t{1} << (a % 64); }
  static void clear(std::uint64_t* bits, std::size_t a) { bits[a / 64] &= ~(std::uint64_t{1} << (a % 64)); }
  [[nodiscard]] static bool has(const std::uint64_t* bits, std::size_t a) { return ((bits[a / 64] >> (a % 64)) & 1u) != 0; }
  void add(Row& out, Row& in, std::size_t a, std::size_t b) const {
    set(row(out, a), b);
    set(row(in, b), a);
  }
  // The lowest activity of `bits`, or n_ for none.
  [[nodiscard]] std::size_t lowest(const Row& bits) const {
    for (std::size_t w = 0; w < words_; ++w)
      if (bits[w] != 0) return w * 64 + static_cast<std::size_t>(std::countr_zero(bits[w]));
    return n_;
  }

  // Takes the part of `left` around its activity `seed` out of it: every
  // activity reached over beside(a, w), the word w of a's neighbours.
  template <class Beside>
  Row part_of(Row& left, std::size_t seed, const Beside& beside) const {
    Row part(words_, 0);
    std::vector<std::size_t> pending{seed};
    clear(left.data(), seed);
    set(part.data(), seed);
    while (!pending.empty()) {
      const std::size_t a = pending.back();
      pending.pop_back();
      for (std::size_t w = 0; w < words_; ++w) {
        std::uint64_t next = left[w] & beside(a, w);
        left[w] &= ~next;
        part[w] |= next;
        for (; next != 0; next &= next - 1)
          pending.push_back(w * 64 + static_cast<std::size_t>(std::countr_zero(next)));
      }
    }
    return part;
  }
  template <class Beside>
  [[nodiscard]] bool one_part(const Row& nodes, const Beside& beside) const {
    Row left = nodes;
    (void)part_of(left, lowest(left), beside);
    return lowest(left) == n_;
  }

  // loop_cut's conditions, each redo part on its own: a part folds into the
  // body when a start-only activity enters it, it enters an end-only one, or
  // one of its activities is beside some but not all starts (or ends).
  [[nodiscard]] bool may_loop(const Residual& graph) const {
    Row left = graph.nodes;
    bool boundary = false;
    for (std::size_t w = 0; w < words_; ++w) {
      const std::uint64_t edge = graph.starts[w] | graph.ends[w];
      boundary = boundary || edge != 0;
      left[w] &= ~edge;
    }
    if (!boundary) return true;
    Row outside = left;
    // Activities next to a start-only or an end-only one belong to the body.
    Row inside(words_, 0);
    for (std::size_t a = 0; a < n_; ++a) {
      const bool start = has(graph.starts.data(), a), end = has(graph.ends.data(), a);
      if (start == end) continue;
      const std::uint64_t* beside = row(start ? graph.out : graph.in, a);
      for (std::size_t w = 0; w < words_; ++w) inside[w] |= beside[w];
    }
    const auto some_not_all = [&](const std::uint64_t* beside, const Row& boundary_set) {
      bool some = false, all = true;
      for (std::size_t w = 0; w < words_; ++w) {
        some = some || (beside[w] & boundary_set[w]) != 0;
        all = all && (boundary_set[w] & ~beside[w]) == 0;
      }
      return some && !all;
    };
    for (std::size_t a = 0; a < n_; ++a)
      if (has(outside.data(), a) &&
          (some_not_all(row(graph.out, a), graph.starts) || some_not_all(row(graph.in, a), graph.ends)))
        set(inside.data(), a);
    for (std::size_t seed = lowest(left); seed != n_; seed = lowest(left)) {
      const Row part = part_of(left, seed, [&](std::size_t a, std::size_t w) {
        return row(graph.out, a)[w] | row(graph.in, a)[w];
      });
      bool folds = false;
      for (std::size_t w = 0; w < words_; ++w) folds = folds || (part[w] & inside[w]) != 0;
      if (!folds) return true;
    }
    return false;
  }

  // Whether sequence_cut would list more than one group: activities that reach
  // each other both ways or not at all share one.
  [[nodiscard]] bool may_sequence(const Residual& graph) const {
    // Activities by the order a depth-first walk leaves them.
    std::vector<std::size_t> finished;
    finished.reserve(n_);
    Row left = graph.nodes;
    std::vector<std::size_t> path;
    for (std::size_t seed = lowest(left); seed != n_; seed = lowest(left)) {
      clear(left.data(), seed);
      path.push_back(seed);
      while (!path.empty()) {
        const std::uint64_t* next = row(graph.out, path.back());
        std::size_t to = n_;
        for (std::size_t w = 0; w < words_ && to == n_; ++w)
          if (const std::uint64_t bits = next[w] & left[w]; bits != 0)
            to = w * 64 + static_cast<std::size_t>(std::countr_zero(bits));
        if (to == n_) {
          finished.push_back(path.back());
          path.pop_back();
        } else {
          clear(left.data(), to);
          path.push_back(to);
        }
      }
    }
    // Parts whose activities reach each other, the ones reaching others first.
    std::vector<Row> parts;
    std::vector<std::size_t> part_at(n_, 0);
    left = graph.nodes;
    for (std::size_t i = finished.size(); i-- > 0;) {
      if (!has(left.data(), finished[i])) continue;
      parts.push_back(part_of(left, finished[i], [&](std::size_t a, std::size_t w) { return row(graph.in, a)[w]; }));
      each(parts.back(), [&](std::size_t a) { part_at[a] = parts.size() - 1; });
    }
    if (parts.size() == 1) return false;
    // What each part reaches, and is reached from, beyond itself.
    const auto beyond = [&](const Row& edges, bool forward) {
      std::vector<Row> result(parts.size(), Row(words_, 0));
      for (std::size_t step = 0; step < parts.size(); ++step) {
        const std::size_t at = forward ? parts.size() - 1 - step : step;
        Row& reached = result[at];
        each(parts[at], [&](std::size_t a) {
          for (std::size_t w = 0; w < words_; ++w)
            for (std::uint64_t bits = row(edges, a)[w] & ~parts[at][w] & ~reached[w]; bits != 0;) {
              const std::size_t to = part_at[w * 64 + static_cast<std::size_t>(std::countr_zero(bits))];
              for (std::size_t v = 0; v < words_; ++v) reached[v] |= parts[to][v] | result[to][v];
              bits &= ~reached[w];
            }
        });
      }
      return result;
    };
    const auto after = beyond(graph.out, true), before = beyond(graph.in, false);
    return !one_part(graph.nodes, [&](std::size_t a, std::size_t w) {
      return ~(after[part_at[a]][w] ^ before[part_at[a]][w]);
    });
  }
  template <class Visit>
  void each(const Row& bits, Visit&& visit) const {
    for (std::size_t w = 0; w < words_; ++w)
      for (std::uint64_t left = bits[w]; left != 0; left &= left - 1)
        visit(w * 64 + static_cast<std::size_t>(std::countr_zero(left)));
  }

  std::size_t n_, words_;
  Row out_, in_, starts_, ends_;
  std::vector<std::vector<std::pair<std::size_t, std::size_t>>> between_;
  std::vector<std::vector<std::size_t>> first_after_, last_before_;
};

// The first activity without which the log has an ordinary cut.
std::optional<ActId> concurrent_activity(const Sublog& log, const LocalDfg& dfg,
                                         const InductiveMinerOptions& options, const ActivityLabels& labels) {
  if (options.disable_fallthroughs) return std::nullopt;
  const auto candidates = ordered_activities(dfg.to_global, labels);
  // A caller's graph may name the activities alone: then each is measured.
  std::optional<CutProbe> probe;
  if (dfg.succ.size() == dfg.size() && dfg.is_start.size() == dfg.size() && dfg.is_end.size() == dfg.size())
    probe.emplace(log, dfg);
  const auto viable_without = [&](ActId candidate) {
    return (!probe || probe->may_have_cut(dfg.to_local.at(candidate))) &&
           has_normal_cut(count_local_dfg(log, candidate), options);
  };

  // Viability checks are independent: projecting a candidate and looking for
  // an ordinary cut only reads the current recursion inputs.  Keep the
  // established serial path for small inputs and make the opt-in path bounded
  // to two workers.  Results are stored by candidate index, so selecting the
  // first viable entry remains deterministic regardless of completion order.
  if (options.multiprocessing && candidates.size() > 20) {
    std::vector<char> viable(candidates.size(), 0);
    std::atomic<std::size_t> next{0};
    const std::size_t worker_count =
        std::min<std::size_t>(2, candidates.size());
    std::vector<std::exception_ptr> errors(worker_count);
    // std::thread rather than std::jthread: Apple's libc++ (and libc++
    // before 20) ships jthread only behind -fexperimental-library. The guard
    // joins whatever started if a later thread fails to start.
    std::vector<std::thread> workers;
    struct JoinAll {
      std::vector<std::thread>& threads;
      ~JoinAll() {
        for (auto& thread : threads)
          if (thread.joinable()) thread.join();
      }
    } join_all{workers};
    workers.reserve(worker_count);
    for (std::size_t worker = 0; worker < worker_count; ++worker) {
      workers.emplace_back([&, worker, nulls = t_null_activities] {
        t_null_activities = nulls;
        try {
          for (;;) {
            const std::size_t index =
                next.fetch_add(1, std::memory_order_relaxed);
            if (index >= candidates.size()) return;
            viable[index] = viable_without(candidates[index]);
          }
        } catch (...) {
          errors[worker] = std::current_exception();
        }
      });
    }
    for (auto& worker : workers) worker.join();
    workers.clear();
    for (const auto& error : errors) {
      if (error) std::rethrow_exception(error);
    }
    for (std::size_t index = 0; index < candidates.size(); ++index) {
      if (viable[index]) return candidates[index];
    }
    return std::nullopt;
  }

  // Round OG: with hundreds of activities they are tried side by side, in
  // their order until one fits: each level of a log of 1,000 steps asks this
  // of up to 1,000 of them, hundreds of levels deep.
  constexpr std::size_t kSideBySide = 200;
  if (candidates.size() >= kSideBySide) {
    std::atomic<std::size_t> next{0}, first{candidates.size()};
    const auto caller = std::this_thread::get_id();
    detail::in_parallel_parts(4, 1, [&, nulls = t_null_activities](std::size_t, std::size_t) {
      const bool here = std::this_thread::get_id() == caller;
      if (!here) t_null_activities = nulls;
      try {
        for (std::size_t index = next++; index < first.load(); index = next++) {
          if (here) throw_if_cancelled(options.cancelled, "inductive discovery was cancelled");
          if (!viable_without(candidates[index])) continue;
          auto lowest = first.load();
          while (index < lowest && !first.compare_exchange_weak(lowest, index)) {}
        }
      } catch (...) {
        first = 0;  // the others stop
        throw;
      }
    });
    if (first.load() == candidates.size()) return std::nullopt;
    return candidates[first.load()];
  }

  for (const ActId candidate : candidates) {
    throw_if_cancelled(options.cancelled, "inductive discovery was cancelled");
    // The residual's DFG, counted without splitting the log (round MC).
    if (viable_without(candidate)) return candidate;
  }
  return std::nullopt;
}

std::optional<ProcessTreeNode> ActivityConcurrentFallThrough::apply(
    const Sublog& log, const LocalDfg& dfg, double f,
    const InductiveMinerOptions& options, const ActivityLabels& labels) {
  const auto activity = concurrent_activity(log, dfg, options, labels);
  if (!activity) return std::nullopt;
  return mine_beside(log, *activity, f, options, labels);
}

Sublog project_silent_loop(const Sublog& log, const LocalDfg& dfg,
                           bool strict) {
  Sublog projected;
  projected.reserve(log.size());
  const auto is_start = [&](ActId activity) {
    const auto local = dfg.to_local.find(activity);
    return local != dfg.to_local.end() && dfg.is_start[local->second];
  };
  const auto is_end = [&](ActId activity) {
    const auto local = dfg.to_local.find(activity);
    return local != dfg.to_local.end() && dfg.is_end[local->second];
  };
  std::uint64_t projected_weight = 0;
  std::uint64_t original_weight = 0;
  for (const auto& wt : log) {
    original_weight += wt.count;
    std::size_t begin = 0;
    for (std::size_t i = 1; i < wt.activities.size(); ++i) {
      const bool split = is_start(wt.activities[i]) &&
                         (!strict || is_end(wt.activities[i - 1]));
      if (!split) continue;
      std::vector<ActId> fragment(
          wt.activities.begin() + static_cast<std::ptrdiff_t>(begin),
          wt.activities.begin() + static_cast<std::ptrdiff_t>(i));
      projected.push_back(WeightedTrace{std::move(fragment), wt.count});
      projected_weight += wt.count;
      begin = i;
    }
    std::vector<ActId> fragment(
        wt.activities.begin() + static_cast<std::ptrdiff_t>(begin),
        wt.activities.end());
    projected.push_back(WeightedTrace{std::move(fragment), wt.count});
    projected_weight += wt.count;
  }
  if (projected_weight <= original_weight) return Sublog{};
  return compress(std::move(projected));
}

Sublog StrictTauLoopFallThrough::project(const Sublog& log,
                                         const LocalDfg& dfg) {
  return project_silent_loop(log, dfg, true);
}

Sublog TauLoopFallThrough::project(const Sublog& log, const LocalDfg& dfg) {
  return project_silent_loop(log, dfg, false);
}

// The fall-throughs in their order. `found` is called once one is known to
// apply, before its parts are mined: `dfg` is not read any more.
template <class Found>
FallThrough apply_fall_through(
    const Sublog& log, const LocalDfg& dfg, double f,
    const InductiveMinerOptions& options, const ActivityLabels& labels, Found&& found) {
  if (options.disable_fallthroughs) return {};
  auto activity = once_per_trace_activity(log, dfg, options, labels);
  if (!activity) activity = concurrent_activity(log, dfg, options, labels);
  if (activity) {
    found();
    return FallThrough{mine_beside(log, *activity, f, options, labels)};
  }
  auto projected = StrictTauLoopFallThrough::project(log, dfg);
  if (projected.empty()) projected = TauLoopFallThrough::project(log, dfg);
  if (projected.empty()) return {};
  found();
  return FallThrough{make_node(
      ProcessTreeOperator::kLoop,
      {mine(projected, f, options, labels), mine(Sublog{}, f, options, labels)})};
}

FallThrough FallThroughFactory::apply(
    const Sublog& log, const LocalDfg& dfg, double f,
    const InductiveMinerOptions& options, const ActivityLabels& labels) {
  return apply_fall_through(log, dfg, f, options, labels, [] {});
}

// Standard Inductive Miner recursion: empty traces are separated first, then
// base cases and the four cut detectors run on the non-empty sublog, followed
// by the remaining fall-throughs. Keeping the empty-trace decision outside the
// cut search preserves the optional skip as one explicit branch.
ProcessTreeNode mine_level(const Sublog& log, double f,
                           const InductiveMinerOptions& options,
                           const ActivityLabels& labels) {
  throw_if_cancelled(options.cancelled, "inductive discovery was cancelled");
  const EmptyTraceSplitResult empty_split =
      EmptyTraceFallThrough::split(log);
  if (EmptyLogBaseCase::detects(log)) {
    return BaseCaseFactory::empty();
  }
  const bool has_empty = empty_split.has_empty();

  // Base case: an empty log (or only empty traces) is a silent step.
  if (empty_split.nonempty_weight == 0) {
    return BaseCaseFactory::empty();
  }

  if (has_empty) {
    const auto total_weight =
        empty_split.empty_weight + empty_split.nonempty_weight;
    // Empty traces are retained when their share is strictly larger than the
    // configured noise threshold. The comparison uses all traces, not only
    // the non-empty denominator; at threshold zero every observed empty trace
    // is therefore part of the discovered language.
    if (static_cast<double>(empty_split.empty_weight) >
        f * static_cast<double>(total_weight)) {
      return make_node(ProcessTreeOperator::kExclusive,
                       {ProcessTreeNode::tau(),
                        mine(empty_split.nonempty, f, options, labels)});
    }
    return mine(empty_split.nonempty, f, options, labels);
  }

  LocalDfg dfg = build_local_dfg(log);
  std::optional<LocalDfg> unfiltered;  // where filtering changed `dfg`
  // Round OG: a graph holds nine bytes for each pair of activities, and a log
  // of 1,000 steps that are nearly all different is taken apart one by one,
  // hundreds of levels deep: they were 3.7 GB for 2,000 events. Nothing reads
  // them once the parts are being mined.
  const auto let_go = [&] {
    dfg = {};
    unfiltered.reset();
  };

  // Base case: a single activity with no empty traces. It is a bare leaf when
  // it always occurs once and a self-loop when it genuinely repeats. Filtering
  // applies to graph relations, not to multiplicity inside a projected trace.
  if (dfg.size() == 1 && !has_empty) {
    if (auto result = SingleActivityBaseCase::resolve(log, dfg)) {
      if (options.disable_fallthroughs &&
          result->op == ProcessTreeOperator::kLoop) {
        return FlowerFallThrough::build(dfg.to_global, labels);
      }
      return std::move(*result);
    }
  }

  // Round OG: a log of steps that are nearly all different is taken apart one
  // by one. What is left after 512 levels stays together, in any order.
  constexpr std::size_t kDeepest = 512;
  if (t_levels > kDeepest) return FlowerFallThrough::build(dfg.to_global, labels);

  const auto try_cuts = [&](const LocalDfg& d) -> std::optional<ProcessTreeNode> {
    if (auto cut = CutFactory::find(d, options)) {
      let_go();
      return build_from_cut(*cut, log, f, options, labels);
    }
    return std::nullopt;
  };

  if (auto node = try_cuts(dfg)) {
    return std::move(*node);
  }

  // IMf: filtering is a fall-through, not a preprocessing step. Cuts are
  // sought on the full relations first, and only a sublog that has no cut
  // gets its weak edges and rare starts dropped for a second attempt; observed
  // end activities remain available to endpoint-aware cuts.
  // Filtering up front can erase structure the unfiltered relations exhibit,
  // collapsing a merely noisy log to a flower.
  if (f > 0.0) {
    unfiltered = dfg;
    apply_noise_filter(dfg, f);
    if (auto node = try_cuts(dfg)) {
      return std::move(*node);
    }
  }

  // Specialized fall-throughs inspect the original unfiltered log.  Filtering
  // is a graph-only retry in the infrequent variant; it must not change the
  // activity projections used by these deterministic repairs.
  const LocalDfg& original_dfg = unfiltered ? *unfiltered : dfg;
  if (auto result = apply_fall_through(log, original_dfg, f, options, labels, let_go);
      result.handled()) {
    return std::move(*result.node);
  }

  // The flower fallback is retained even when specialized fall-throughs are
  // disabled so every non-empty log still produces a process tree.
  return FlowerFallThrough::build(original_dfg.to_global, labels);
}

ProcessTreeNode mine(const Sublog& log, double f,
                     const InductiveMinerOptions& options,
                     const ActivityLabels& labels) {
  struct Level {
    Level() { ++t_levels; }
    ~Level() { --t_levels; }
  } level;
  if (t_levels % detail::kLevelsPerStack != 0) return mine_level(log, f, options, labels);
  return detail::on_fresh_stack([&, nulls = t_null_activities, gaps = t_frame_gap_activities, levels = t_levels] {
    t_null_activities = nulls;
    t_frame_gap_activities = gaps;
    t_levels = levels;
    return mine_level(log, f, options, labels);
  });
}

// --- IMd: recursion over the directly-follows graph -------------------------
//
// The log is read exactly once (build_local_dfg on the whole log); afterwards
// each cut projects the *graph* onto its groups instead of splitting traces,
// so recursion cost depends on the number of activities, not events.

LocalDfg induced_dfg(const LocalDfg& parent,
                     const std::vector<ActId>& group,
                     bool retain_boundaries) {
  LocalDfg sub;
  for (const ActId act : group) {
    sub.to_local.emplace(act, sub.to_global.size());
    sub.to_global.push_back(act);
  }
  const std::size_t m = sub.size();
  sub.edge_count.assign(m, std::vector<std::uint64_t>(m, 0));
  sub.start_count.assign(m, 0);
  sub.end_count.assign(m, 0);

  constexpr std::size_t kOutside = static_cast<std::size_t>(-1);
  std::vector<std::size_t> to_sub(parent.size(), kOutside);
  for (std::size_t i = 0; i < m; ++i) {
    to_sub[parent.to_local.at(sub.to_global[i])] = i;
  }

  for (std::size_t a = 0; a < parent.size(); ++a) {
    if (retain_boundaries && to_sub[a] != kOutside) {
      sub.start_count[to_sub[a]] += parent.start_count[a];
      sub.end_count[to_sub[a]] += parent.end_count[a];
    }
    for (std::size_t b = 0; b < parent.size(); ++b) {
      const std::uint64_t weight = parent.edge_count[a][b];
      if (weight == 0) {
        continue;
      }
      const bool a_in = to_sub[a] != kOutside;
      const bool b_in = to_sub[b] != kOutside;
      if (a_in && b_in) {
        sub.edge_count[to_sub[a]][to_sub[b]] += weight;
      }
    }
  }

  return sub;
}

void finalize_projected_dfg(LocalDfg& dfg) {
  std::vector<char> visible(dfg.size(), 0);
  for (std::size_t activity = 0; activity < dfg.size(); ++activity) {
    visible[activity] = dfg.start_count[activity] > 0 ||
                        dfg.end_count[activity] > 0;
    for (std::size_t other = 0; other < dfg.size(); ++other) {
      if (dfg.edge_count[activity][other] > 0 ||
          dfg.edge_count[other][activity] > 0) {
        visible[activity] = 1;
      }
    }
  }

  constexpr std::size_t kMissing = static_cast<std::size_t>(-1);
  std::vector<std::size_t> remap(dfg.size(), kMissing);
  LocalDfg compact;
  compact.skip = dfg.skip;
  for (std::size_t activity = 0; activity < dfg.size(); ++activity) {
    if (!visible[activity]) continue;
    remap[activity] = compact.to_global.size();
    compact.to_local.emplace(dfg.to_global[activity], compact.to_global.size());
    compact.to_global.push_back(dfg.to_global[activity]);
  }
  compact.edge_count.assign(
      compact.size(), std::vector<std::uint64_t>(compact.size(), 0));
  compact.start_count.assign(compact.size(), 0);
  compact.end_count.assign(compact.size(), 0);
  for (std::size_t activity = 0; activity < dfg.size(); ++activity) {
    if (remap[activity] == kMissing) continue;
    const std::size_t mapped = remap[activity];
    compact.start_count[mapped] = dfg.start_count[activity];
    compact.end_count[mapped] = dfg.end_count[activity];
    for (std::size_t other = 0; other < dfg.size(); ++other) {
      if (remap[other] != kMissing) {
        compact.edge_count[mapped][remap[other]] =
            dfg.edge_count[activity][other];
      }
    }
  }
  dfg = std::move(compact);
  apply_noise_filter(dfg, 0.0);
}

std::vector<LocalDfg> project_sequence_dfg(
    const LocalDfg& parent,
    const std::vector<std::vector<ActId>>& groups) {
  std::vector<std::size_t> group_of(parent.size(), 0);
  for (std::size_t group = 0; group < groups.size(); ++group) {
    for (const ActId activity : groups[group]) {
      group_of[parent.to_local.at(activity)] = group;
    }
  }

  std::vector<char> skippable(groups.size(), 0);
  for (std::size_t activity = 0; activity < parent.size(); ++activity) {
    if (parent.start_count[activity] > 0) {
      for (std::size_t group = 0; group < group_of[activity]; ++group) {
        skippable[group] = 1;
      }
    }
    if (parent.end_count[activity] > 0) {
      for (std::size_t group = group_of[activity] + 1; group < groups.size();
           ++group) {
        skippable[group] = 1;
      }
    }
    for (std::size_t target = 0; target < parent.size(); ++target) {
      if (parent.edge_count[activity][target] == 0) continue;
      for (std::size_t group = group_of[activity] + 1;
           group < group_of[target]; ++group) {
        skippable[group] = 1;
      }
    }
  }

  std::vector<LocalDfg> projected;
  projected.reserve(groups.size());
  for (std::size_t group = 0; group < groups.size(); ++group) {
    LocalDfg sub = induced_dfg(parent, groups[group], false);
    if (group == 0) {
      for (std::size_t activity = 0; activity < parent.size(); ++activity) {
        const auto target = sub.to_local.find(parent.to_global[activity]);
        if (target != sub.to_local.end()) {
          sub.start_count[target->second] += parent.start_count[activity];
        }
      }
    } else {
      for (const ActId source_global : groups[group - 1]) {
        const std::size_t source = parent.to_local.at(source_global);
        for (const ActId target_global : groups[group]) {
          const std::size_t target = parent.to_local.at(target_global);
          sub.start_count[sub.to_local.at(target_global)] +=
              parent.edge_count[source][target];
        }
      }
    }

    if (group + 1 == groups.size()) {
      for (std::size_t activity = 0; activity < parent.size(); ++activity) {
        const auto source = sub.to_local.find(parent.to_global[activity]);
        if (source != sub.to_local.end()) {
          sub.end_count[source->second] += parent.end_count[activity];
        }
      }
    } else {
      for (const ActId source_global : groups[group]) {
        const std::size_t source = parent.to_local.at(source_global);
        for (const ActId target_global : groups[group + 1]) {
          const std::size_t target = parent.to_local.at(target_global);
          sub.end_count[sub.to_local.at(source_global)] +=
              parent.edge_count[source][target];
        }
      }
    }
    sub.skip = skippable[group];
    finalize_projected_dfg(sub);
    projected.push_back(std::move(sub));
  }
  return projected;
}

std::vector<LocalDfg> project_loop_dfg(
    const LocalDfg& parent,
    const std::vector<std::vector<ActId>>& groups) {
  std::vector<LocalDfg> projected;
  projected.reserve(groups.size());
  bool redo_is_skippable = false;
  for (std::size_t source = 0; source < parent.size(); ++source) {
    if (parent.end_count[source] == 0) continue;
    for (std::size_t target = 0; target < parent.size(); ++target) {
      if (parent.start_count[target] > 0 &&
          parent.edge_count[source][target] > 0) {
        redo_is_skippable = true;
      }
    }
  }

  for (std::size_t group = 0; group < groups.size(); ++group) {
    LocalDfg sub = induced_dfg(parent, groups[group], false);
    if (group == 0) {
      for (std::size_t activity = 0; activity < parent.size(); ++activity) {
        const auto local = sub.to_local.find(parent.to_global[activity]);
        if (local != sub.to_local.end()) {
          sub.start_count[local->second] += parent.start_count[activity];
          sub.end_count[local->second] += parent.end_count[activity];
        } else if (parent.start_count[activity] > 0 ||
                   parent.end_count[activity] > 0) {
          sub.skip = true;
        }
      }
    } else {
      for (std::size_t activity = 0; activity < sub.size(); ++activity) {
        sub.start_count[activity] = 1;
        sub.end_count[activity] = 1;
      }
      sub.skip = redo_is_skippable;
    }
    finalize_projected_dfg(sub);
    projected.push_back(std::move(sub));
  }
  return projected;
}

ProcessTreeNode mine_dfg(LocalDfg dfg, double f,
                         const InductiveMinerOptions& options,
                         const ActivityLabels& labels) {
  // Imported graphs may register activities that have no occurrence, edge, or
  // boundary count. Keep those registry entries available to the surrounding
  // model while excluding them from the behavior being mined.
  finalize_projected_dfg(dfg);
  const bool has_graph_content =
      std::any_of(dfg.start_count.begin(), dfg.start_count.end(),
                  [](std::uint64_t count) { return count > 0; }) ||
      std::any_of(dfg.end_count.begin(), dfg.end_count.end(),
                  [](std::uint64_t count) { return count > 0; }) ||
      std::any_of(dfg.edge_count.begin(), dfg.edge_count.end(),
                  [](const auto& row) {
                    return std::any_of(
                        row.begin(), row.end(),
                        [](std::uint64_t count) { return count > 0; });
                  });
  if (dfg.size() == 0 || !has_graph_content) {
    return ProcessTreeNode::tau();
  }

  if (dfg.skip) {
    dfg.skip = false;
    return make_node(
        ProcessTreeOperator::kExclusive,
        {ProcessTreeNode::tau(), mine_dfg(std::move(dfg), f, options, labels)});
  }

  // A graph-recursive single activity is a leaf only when it has no self-edge.
  // A self-edge reaches the graph flower fall-through, whose silent body keeps
  // the graph abstraction's unknown empty-trace behavior explicit.
  if (dfg.size() == 1) {
    if (!dfg.has_edge(dfg.to_global.front(), dfg.to_global.front())) {
      // The reference labels the leaf with the graph's first start activity
      // and fails (IndexError) when the projection left it none.
      const bool starts = (!dfg.is_start.empty() && dfg.is_start.front()) ||
                          (!dfg.start_count.empty() && dfg.start_count.front() > 0);
      if (!starts)
        throw std::out_of_range("IndexError: list index out of range");
      return ProcessTreeNode::leaf(dfg.to_global.front());
    }
    return FlowerFallThrough::build(dfg.to_global, labels);
  }

  const auto build = [&](ProcessTreeOperator op,
                         const std::vector<std::vector<ActId>>& groups) {
    std::vector<LocalDfg> subgraphs;
    if (op == ProcessTreeOperator::kSequence) {
      subgraphs = project_sequence_dfg(dfg, groups);
    } else if (op == ProcessTreeOperator::kLoop) {
      subgraphs = project_loop_dfg(dfg, groups);
    } else {
      subgraphs.reserve(groups.size());
      for (const auto& group : groups) {
        LocalDfg subgraph = induced_dfg(dfg, group, true);
        finalize_projected_dfg(subgraph);
        subgraphs.push_back(std::move(subgraph));
      }
    }

    std::vector<ProcessTreeNode> children;
    children.reserve(subgraphs.size());
    for (auto& subgraph : subgraphs) {
      children.push_back(
          mine_dfg(std::move(subgraph), f, options, labels));
    }
    return make_node(op, std::move(children));
  };

  const auto try_cuts = [&](const LocalDfg& d) -> std::optional<ProcessTreeNode> {
    if (auto cut = CutFactory::find(d, options)) {
      return build(cut->operation(), cut->groups);
    }
    return std::nullopt;
  };

  if (auto node = try_cuts(dfg)) {
    return std::move(*node);
  }

  // Same fall-through order as the log recursion: filtering only when the
  // unfiltered relations exhibit no cut.
  if (f > 0.0) {
    apply_noise_filter(dfg, f);
    if (auto node = try_cuts(dfg)) {
      return std::move(*node);
    }
  }

  return FlowerFallThrough::build(dfg.to_global, labels);
}

// IMd entry: one pass over the (variant-compressed) log builds the root graph,
// then the recursion never touches traces again. Empty traces are invisible to
// a directly-follows graph, so their explicit skip branch is decided here —
// the one place the log itself is still in hand.
ProcessTreeNode mine_dfg_root(const Sublog& log, double f,
                              const InductiveMinerOptions& options,
                              const ActivityLabels& labels) {
  std::uint64_t empty_weight = 0;
  std::uint64_t nonempty_weight = 0;
  for (const auto& wt : log) {
    (wt.activities.empty() ? empty_weight : nonempty_weight) += wt.count;
  }
  if (nonempty_weight == 0) {
    return ProcessTreeNode::tau();
  }

  LocalDfg dfg = build_local_dfg(log);
  // The graph-backed variant carries observed emptiness into the same
  // recursive skip channel used by projected sequence and loop children.
  dfg.skip = empty_weight > 0;
  return mine_dfg(std::move(dfg), f, options, labels);
}

void validate_options(const InductiveMinerOptions& options) {
  if (!std::isfinite(options.noise_threshold) ||
      options.noise_threshold < 0.0 || options.noise_threshold > 1.0) {
    throw std::invalid_argument(
        "inductive miner: noise_threshold must be finite and in [0, 1]");
  }
  if (!InductiveMinerInstances::supports(options.variant)) {
    throw std::invalid_argument("inductive miner: unsupported variant");
  }
  if (options.activity_key.empty() || options.timestamp_key.empty() ||
      options.case_id_key.empty()) {
    throw std::invalid_argument(
        "inductive miner: activity_key, timestamp_key, and case_id_key "
        "must not be empty");
  }
}

std::optional<std::string> event_value(const Event& event, const Trace& trace,
                                       std::string_view key,
                                       bool activity_selector) {
  if (activity_selector && (key == "concept:name" || key == "activity")) {
    if (event.has_activity()) return event.activity;
    return std::nullopt;
  }
  if (!activity_selector &&
      (key == "case:concept:name" || key == "case_id" ||
       key == "concept:name")) {
    if (trace.has_case_id()) return trace.case_id;
    return std::nullopt;
  }
  if (key == "time:timestamp" || key == "timestamp") {
    if (event.has_timestamp()) return event.timestamp;
    return std::nullopt;
  }
  if (key == "org:resource" || key == "resource") {
    if (event.has_resource()) return event.resource;
    return std::nullopt;
  }
  if (!event.activity_source_key.empty() &&
      key == event.activity_source_key && event.has_activity()) {
    return event.activity;
  }
  if (!event.timestamp_source_key.empty() &&
      key == event.timestamp_source_key && event.has_timestamp()) {
    return event.timestamp;
  }
  if (!event.resource_source_key.empty() &&
      key == event.resource_source_key && event.has_resource()) {
    return event.resource;
  }
  if (!trace.case_id_source_key.empty() &&
      key == trace.case_id_source_key && trace.has_case_id()) {
    return trace.case_id;
  }
  if (const auto* value = event.attribute(key)) return *value;
  if (const auto* value = trace.attribute(key)) return *value;
  return std::nullopt;
}

struct SelectedActivity {
  std::string value;
  bool is_null = false;
  std::optional<EventAttribute> attribute;
};

std::optional<SelectedActivity> selected_event_activity(
    const Event& event, const Trace& trace, std::string_view key) {
  const auto native = [](const std::string& value,
                         FirstClassAttributeState state, bool present,
                         const std::optional<EventAttribute>& attribute)
      -> std::optional<SelectedActivity> {
    if (!present) return std::nullopt;
    const bool is_null = state == FirstClassAttributeState::kNull;
    return SelectedActivity{is_null ? std::string{} : value, is_null,
                            attribute};
  };
  if (key == "concept:name" || key == "activity") {
    return native(event.activity, event.activity_state, event.has_activity(),
                  event.activity_attribute);
  }
  if (key == "time:timestamp" || key == "timestamp") {
    return native(event.timestamp, event.timestamp_state, event.has_timestamp(),
                  event.timestamp_attribute);
  }
  if (key == "org:resource" || key == "resource") {
    return native(event.resource, event.resource_state, event.has_resource(),
                  event.resource_attribute);
  }
  if (!event.activity_source_key.empty() && key == event.activity_source_key &&
      event.has_activity()) {
    return native(event.activity, event.activity_state, true,
                  event.activity_attribute);
  }
  if (!event.timestamp_source_key.empty() && key == event.timestamp_source_key &&
      event.has_timestamp()) {
    return native(event.timestamp, event.timestamp_state, true,
                  event.timestamp_attribute);
  }
  if (!event.resource_source_key.empty() && key == event.resource_source_key &&
      event.has_resource()) {
    return native(event.resource, event.resource_state, true,
                  event.resource_attribute);
  }
  if (!trace.case_id_source_key.empty() && key == trace.case_id_source_key &&
      trace.has_case_id()) {
    return native(trace.case_id, trace.case_id_state, true,
                  trace.case_id_attribute);
  }
  for (const AttributeView attributes : {AttributeView(event.attributes), AttributeView(trace.attributes)}) {
    for (const auto& attribute : attributes) {
      if (attribute.key == key)
        return SelectedActivity{
            attribute.is_null ? std::string{} : attribute.value,
            attribute.is_null, attribute};
    }
  }
  return std::nullopt;
}

TokenInteger activity_order_key(std::string_view label) {
  // RFC 1321 MD5 over the UTF-8 label bytes, interpreted as a digest integer.
  static constexpr std::array<std::uint32_t, 64> constants{
      0xd76aa478u, 0xe8c7b756u, 0x242070dbu, 0xc1bdceeeu,
      0xf57c0fafu, 0x4787c62au, 0xa8304613u, 0xfd469501u,
      0x698098d8u, 0x8b44f7afu, 0xffff5bb1u, 0x895cd7beu,
      0x6b901122u, 0xfd987193u, 0xa679438eu, 0x49b40821u,
      0xf61e2562u, 0xc040b340u, 0x265e5a51u, 0xe9b6c7aau,
      0xd62f105du, 0x02441453u, 0xd8a1e681u, 0xe7d3fbc8u,
      0x21e1cde6u, 0xc33707d6u, 0xf4d50d87u, 0x455a14edu,
      0xa9e3e905u, 0xfcefa3f8u, 0x676f02d9u, 0x8d2a4c8au,
      0xfffa3942u, 0x8771f681u, 0x6d9d6122u, 0xfde5380cu,
      0xa4beea44u, 0x4bdecfa9u, 0xf6bb4b60u, 0xbebfbc70u,
      0x289b7ec6u, 0xeaa127fau, 0xd4ef3085u, 0x04881d05u,
      0xd9d4d039u, 0xe6db99e5u, 0x1fa27cf8u, 0xc4ac5665u,
      0xf4292244u, 0x432aff97u, 0xab9423a7u, 0xfc93a039u,
      0x655b59c3u, 0x8f0ccc92u, 0xffeff47du, 0x85845dd1u,
      0x6fa87e4fu, 0xfe2ce6e0u, 0xa3014314u, 0x4e0811a1u,
      0xf7537e82u, 0xbd3af235u, 0x2ad7d2bbu, 0xeb86d391u};
  static constexpr std::array<int, 64> shifts{
      7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
      5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
      4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
      6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21};
  std::vector<std::uint8_t> bytes;
  bytes.reserve(label.size() + 72);
  for (const char byte : label) bytes.push_back(static_cast<std::uint8_t>(byte));
  bytes.push_back(0x80);
  while (bytes.size() % 64 != 56) bytes.push_back(0);
  const auto bits = static_cast<std::uint64_t>(label.size()) * 8;
  for (unsigned index = 0; index < 8; ++index)
    bytes.push_back(static_cast<std::uint8_t>(bits >> (index * 8)));
  std::array<std::uint32_t, 4> state{
      0x67452301u, 0xefcdab89u, 0x98badcfeu, 0x10325476u};
  for (std::size_t offset = 0; offset < bytes.size(); offset += 64) {
    std::array<std::uint32_t, 16> words{};
    for (std::size_t index = 0; index < 16; ++index) {
      for (unsigned byte = 0; byte < 4; ++byte)
        words[index] |= std::uint32_t{bytes[offset + index * 4 + byte]}
                        << (byte * 8);
    }
    auto [a, b, c, d] = state;
    for (std::size_t index = 0; index < 64; ++index) {
      std::uint32_t mixed;
      std::size_t word;
      if (index < 16) {
        mixed = (b & c) | (~b & d);
        word = index;
      } else if (index < 32) {
        mixed = (d & b) | (~d & c);
        word = (5 * index + 1) % 16;
      } else if (index < 48) {
        mixed = b ^ c ^ d;
        word = (3 * index + 5) % 16;
      } else {
        mixed = c ^ (b | ~d);
        word = (7 * index) % 16;
      }
      const auto previous_d = d;
      d = c;
      c = b;
      b += std::rotl(a + mixed + constants[index] + words[word], shifts[index]);
      a = previous_d;
    }
    state[0] += a;
    state[1] += b;
    state[2] += c;
    state[3] += d;
  }
  TokenInteger result;
  for (const auto word : state) {
    for (unsigned byte = 0; byte < 4; ++byte) {
      result *= 256;
      result += static_cast<std::uint8_t>(word >> (byte * 8));
    }
  }
  return result;
}

TokenInteger tree_key(const ProcessTreeNode& node,
                      const std::vector<TokenInteger>& activity_keys) {
  if (node.op == ProcessTreeOperator::kTau) return 0;
  if (node.op == ProcessTreeOperator::kActivity)
    return activity_keys.at(node.activity);
  TokenInteger result;
  for (const auto& child : node.children) result += tree_key(child, activity_keys);
  return result;
}

void canonicalize_tree_children(
    ProcessTreeNode& node, const std::vector<TokenInteger>& activity_keys) {
  for (auto& child : node.children)
    canonicalize_tree_children(child, activity_keys);
  if (node.op != ProcessTreeOperator::kExclusive &&
      node.op != ProcessTreeOperator::kParallel) {
    return;
  }
  std::vector<ProcessTreeNode> flattened;
  flattened.reserve(node.children.size());
  for (auto& child : node.children) {
    if (child.op == node.op) {
      for (auto& grandchild : child.children)
        flattened.push_back(std::move(grandchild));
    } else {
      flattened.push_back(std::move(child));
    }
  }
  std::vector<std::pair<TokenInteger, ProcessTreeNode>> keyed;
  keyed.reserve(flattened.size());
  for (auto& child : flattened)
    keyed.emplace_back(tree_key(child, activity_keys), std::move(child));
  std::stable_sort(keyed.begin(), keyed.end(), [](const auto& left,
                                                const auto& right) {
    return left.first < right.first;
  });
  node.children.clear();
  node.children.reserve(keyed.size());
  for (auto& entry : keyed) node.children.push_back(std::move(entry.second));
}

void canonicalize_tree(ProcessTreeNode& node, const ActivityLabels& labels) {
  std::vector<TokenInteger> activity_keys;
  activity_keys.reserve(labels.size());
  for (const auto& label : labels) activity_keys.push_back(activity_order_key(label));
  canonicalize_tree_children(node, activity_keys);
}

EventLog select_event_log_fields(const EventLog& input,
                                 const InductiveMinerOptions& options) {
  const bool requested_regroup = options.case_id_key != "case:concept:name";
  const bool requested_timestamp = options.timestamp_key != "time:timestamp";
  const bool sort = options.sort_events_by_timestamp;
  EventLog output;
  output.attributes = input.attributes;
  output.metadata = input.metadata;
  output.dataframe_columns = input.dataframe_columns;
  std::unordered_map<std::string, std::size_t> trace_indexes;
  std::vector<char> sortable_traces;

  for (std::size_t trace_index = 0; trace_index < input.traces.size();
       ++trace_index) {
    const auto& source_trace = input.traces[trace_index];

    // An EventLog is already case-grouped.  A custom case selector is an
    // optional projection: use it when the source trace supplies the value,
    // but keep the native grouping when the field is absent.
    bool regroup_trace = requested_regroup;
    if (regroup_trace) {
      const Event empty_event;
      if (source_trace.events.empty()) {
        const auto value = event_value(empty_event, source_trace,
                                       options.case_id_key, false);
        regroup_trace = value.has_value() && !value->empty();
      } else {
        regroup_trace = std::all_of(
            source_trace.events.begin(), source_trace.events.end(),
            [&](const Event& event) {
              const auto value = event_value(event, source_trace,
                                             options.case_id_key, false);
              return value.has_value() && !value->empty();
            });
      }
    }

    // Timestamp projection and sorting are likewise opportunistic for an
    // EventLog.  Missing timestamps do not invalidate a trace that is already
    // ordered by its caller; a supplied complete selector still provides the
    // requested deterministic ordering.
    bool timestamp_available = true;
    if (requested_timestamp) {
      timestamp_available = std::all_of(
          source_trace.events.begin(), source_trace.events.end(),
          [&](const Event& event) {
            const auto value = event_value(event, source_trace,
                                           options.timestamp_key, false);
            return value.has_value() && !value->empty();
          });
    } else if (sort) {
      timestamp_available = std::all_of(
          source_trace.events.begin(), source_trace.events.end(),
          [](const Event& event) { return !event.timestamp.empty(); });
    }
    const bool project_timestamp = requested_timestamp && timestamp_available;

    if (source_trace.events.empty()) {
      if (!regroup_trace) {
        output.traces.push_back(source_trace);
        sortable_traces.push_back(1);
        continue;
      }
      const Event empty_event;
      const auto selected_case =
          event_value(empty_event, source_trace, options.case_id_key, false);
      const bool inserted =
          trace_indexes.emplace(*selected_case, output.traces.size()).second;
      if (inserted) {
        auto trace = source_trace;
        trace.events.clear();
        trace.case_id = *selected_case;
        trace.case_id_state = FirstClassAttributeState::kPresent;
        trace.case_id_source_key = options.case_id_key;
        output.traces.push_back(std::move(trace));
        sortable_traces.push_back(1);
      }
      continue;
    }
    std::size_t output_trace_index = std::numeric_limits<std::size_t>::max();
    std::optional<std::string> native_case;
    for (std::size_t event_index = 0; event_index < source_trace.events.size();
         ++event_index) {
      const auto& source_event = source_trace.events[event_index];
      auto activity =
          selected_event_activity(source_event, source_trace,
                                  options.activity_key);
      if (!activity) {
        throw std::invalid_argument(
            "inductive miner: activity field '" + options.activity_key +
            "' is missing in EventLog trace " +
            std::to_string(trace_index) + " event " +
            std::to_string(event_index));
      }
      auto event = source_event;
      event.activity = activity->value;
      event.activity_state = activity->is_null
                                 ? FirstClassAttributeState::kNull
                                 : FirstClassAttributeState::kPresent;
      event.activity_source_key = options.activity_key;
      event.activity_attribute = activity->attribute;

      if (project_timestamp) {
        const auto timestamp =
            event_value(source_event, source_trace, options.timestamp_key, false);
        event.timestamp = *timestamp;
        event.timestamp_state = FirstClassAttributeState::kPresent;
        event.timestamp_source_key = options.timestamp_key;
      }

      if (regroup_trace) {
        native_case =
            event_value(source_event, source_trace, options.case_id_key, false);
        const auto [it, inserted] =
            trace_indexes.emplace(*native_case, output.traces.size());
        if (inserted) {
          auto trace = source_trace;
          trace.events.clear();
          trace.case_id = *native_case;
          trace.case_id_state = FirstClassAttributeState::kPresent;
          trace.case_id_source_key = options.case_id_key;
          output.traces.push_back(std::move(trace));
          sortable_traces.push_back(1);
        }
        output_trace_index = it->second;
      } else if (output_trace_index == std::numeric_limits<std::size_t>::max()) {
        output_trace_index = output.traces.size();
        output.traces.push_back(source_trace);
        output.traces.back().events.clear();
        sortable_traces.push_back(1);
      }

      auto& target_trace = output.traces[output_trace_index];
      event.case_id = target_trace.case_id;
      event.case_id_state = target_trace.case_id_state;
      event.case_id_source_key = target_trace.case_id_source_key;
      target_trace.events.push_back(std::move(event));
      if (sort && !timestamp_available) {
        sortable_traces[output_trace_index] = 0;
      }
    }
  }
  if (sort) {
    for (std::size_t trace_index = 0; trace_index < output.traces.size();
         ++trace_index) {
      if (!sortable_traces[trace_index] || output.traces[trace_index].events.empty())
        continue;
      auto& trace = output.traces[trace_index];
      bool valid_timestamps = true;
      for (const auto& event : trace.events) {
        if (event.timestamp.empty()) {
          valid_timestamps = false;
          break;
        }
      }
      if (!valid_timestamps) continue;
      for (std::size_t event_index = 0; event_index < trace.events.size();
           ++event_index) {
        if (!parse_timestamp(trace.events[event_index].timestamp)) {
          throw std::invalid_argument(
              "inductive miner: timestamp field '" + options.timestamp_key +
              "' is invalid in EventLog trace " +
              std::to_string(trace_index) + " event " +
              std::to_string(event_index));
        }
      }
      order_events_by_time(trace.events);
    }
  }
  return output;
}

struct IndexedRecord {
  EventRecord record;
  std::size_t input_order = 0;
};

std::vector<IndexedRecord> event_data_records(const EventDataView& data) {
  std::vector<IndexedRecord> records;
  switch (data.kind()) {
    case EventDataKind::kEventStream:
      records.reserve(data.stream()->events.size());
      for (std::size_t i = 0; i < data.stream()->events.size(); ++i)
        records.push_back({data.stream()->events[i], i});
      return records;
    case EventDataKind::kEventTable: {
      const auto& table = *data.table();
      table.validate();
      records.reserve(table.rows.size());
      for (std::size_t row_index = 0; row_index < table.rows.size();
           ++row_index) {
        EventRecord record;
        record.fields.reserve(table.columns.size());
        for (std::size_t column = 0; column < table.columns.size(); ++column) {
          if (!table.rows[row_index][column]) continue;
          auto field = *table.rows[row_index][column];
          field.key = table.columns[column];
          record.fields.push_back(std::move(field));
        }
        records.push_back({std::move(record), row_index});
      }
      return records;
    }
    case EventDataKind::kLazyEventTable: {
      const auto table = data.lazy_table()->materialize();
      EventTable copy = table;
      EventDataView materialized(copy);
      return event_data_records(materialized);
    }
    case EventDataKind::kEventLog:
      break;
  }
  throw std::invalid_argument("inductive miner: unsupported event-data kind");
}

std::string required_record_value(const EventRecord& record,
                                  std::string_view key,
                                  std::string_view role,
                                  std::size_t row) {
  const auto* field = record.field(key);
  // An empty text activity or case id is a value for pandas (round IV,
  // observed black-box: a CSV column read_csv keeps as written holds ''
  // cells).
  const bool empty_label = field && !field->is_null && field->value.empty() &&
                           (role == "activity" || role == "case id") && field->kind == AttributeKind::kString;
  if (!field || field->is_null || (field->value.empty() && !empty_label)) {
    throw std::invalid_argument(
        "inductive miner: " + std::string(role) + " field '" +
        std::string(key) + "' is missing or null at row " +
        std::to_string(row));
  }
  return field->value;
}

// pm4py's project_univariate on the frame of an XES upload (round FY,
// observed black-box), up to the projected activities. pandas selects
// [activity, case, timestamp] (a KeyError names the labels the frame lacks),
// sorts by case and timestamp (missing values last), then np.unique over the
// sorted case column: numpy's stable object argsort raises Python's
// TypeError at its first comparison of a missing case id (NaN) with a named
// one. Polars selects [case, activity, timestamp] (a missing column fails
// the plan) and keeps the rows without a case id as one case, sorted first.
// The miner then sorts the set of activities, so a missing one (NaN, or None
// on Polars) beside a named one raises TypeError; its operands follow the
// set's order, which the hash seed and the objects' addresses decide
// (declared: Minera names the order seed 0 shows most, 'float' first on
// pandas, 'NoneType' first on Polars).
void check_xes_frame_projection(const EventDataView& data, const InductiveMinerOptions& options) {
  const bool polars = data.kind() == EventDataKind::kLazyEventTable;
  std::optional<EventTable> materialized;
  const EventTable* source = polars ? &materialized.emplace(data.lazy_table()->materialize()) : data.table();
  std::optional<EventTable> storage;
  const auto& table = detail::xes_frame_present_columns(*source, storage, polars);
  const auto column_of = [&](const std::string& name) -> std::optional<std::size_t> {
    const auto found = std::find(table.columns.begin(), table.columns.end(), name);
    if (found == table.columns.end()) return std::nullopt;
    return static_cast<std::size_t>(found - table.columns.begin());
  };
  if (polars) {
    for (const auto& key : {options.case_id_key, options.activity_key, options.timestamp_key})
      if (!column_of(key))
        throw std::invalid_argument(
            detail::polars_df_missing_column_error(key, table.columns, {"select", "select", "group_by"}));
  } else if (const auto error = detail::pandas_list_selection_key_error(
                 {options.activity_key, options.case_id_key, options.timestamp_key}, table.columns);
             !error.empty()) {
    throw std::invalid_argument(error);
  }
  // Round HX: the activity key naming the case or timestamp column selects
  // it twice: Polars' DuplicateError; pandas' sort_values([case,
  // timestamp]) over the duplicated label raises ValueError.
  for (const auto* other : {&options.case_id_key, &options.timestamp_key}) {
    if (options.activity_key != *other) continue;
    if (polars)
      throw std::invalid_argument(
          detail::polars_df_duplicate_column_error(*other, table.columns, {"select", "select", "group_by"}));
    throw std::invalid_argument("ValueError: The column label " + detail::frame_python_str_repr(*other) +
                                " is not unique.");
  }
  const auto case_at = *column_of(options.case_id_key);
  const auto activity_at = *column_of(options.activity_key);
  const auto missing = [](const EventTable::Row& row, std::size_t at) {
    return at >= row.size() || !row[at] || row[at]->is_null;
  };
  // Round GN: sort_values([case, timestamp]) over the columns as read_xes
  // types them raises first (xes_frame_typed.hpp).
  // Round HY (observed black-box): np.unique then argsorts the sorted case
  // column; an object or str column's values compare as Python objects
  // (an int beside a str raises as a NaN beside a str does), a numeric or
  // datetime64 column never raises.
  if (!polars) {
    const auto cases = detail::xes_typed_column(table, options.case_id_key, false, true);  // ints past 64 bits (round IN)
    const auto times = detail::xes_typed_column(table, options.timestamp_key, false, true);
    if (cases && times) {
      const auto order = detail::xes_pandas_sort_order({&*cases, &*times});
      const bool objects = cases->dtype == detail::XesFrameDtype::kObject ||
                           cases->dtype == detail::XesFrameDtype::kString ||
                           cases->dtype == detail::XesFrameDtype::kNoneObject;
      if (objects) {
        std::vector<python::Scalar> sorted;
        sorted.reserve(order.size());
        for (const auto row : order) {
          // Round IN (observed black-box): a valueless case key is read_xes'
          // None in an object column (None < None raises), other gaps NaN.
          auto value = row < table.rows.size() && case_at < table.rows[row].size() && table.rows[row][case_at]
                           ? detail::frame_key_cell(&*table.rows[row][case_at], options.case_id_key)
                           : python::none();
          const bool none = cases->dtype != detail::XesFrameDtype::kString && detail::frame_key_is_valueless(value);
          sorted.push_back(none ? python::none()
                           : python::is_missing(value) ? python::real(std::numeric_limits<double>::quiet_NaN())
                                                       : std::move(value));
        }
        try {
          (void)detail::numpy_object_stable_argsort(sorted.size(), [&](std::size_t a, std::size_t b) {
            return python::compare(sorted[a], sorted[b]);
          });
        } catch (const python::TypeError& error) {
          // An object column holds read_xes' datetime.datetime objects.
          std::string message = error.what();
          for (std::size_t at; (at = message.find("'Timestamp'")) != std::string::npos;)
            message.replace(at, 11, "'datetime.datetime'");
          throw std::invalid_argument("TypeError: " + message);
        }
      }
    }
  }
  // Round GZ (observed black-box): an activity column of other values than
  // text sorts its distinct objects (Python's TypeError where two do not
  // order; the operands follow the set's order, which the hash seed
  // decides: declared, Minera sorts them in row order); Polars puts a
  // missing value (None) before the typed one.
  if (const auto typed = detail::xes_frame_activity_column(table, options.activity_key, polars);
      typed && typed->typed) {
    std::vector<python::Scalar> distinct;
    std::set<std::string> seen;
    std::optional<std::string> named_type;
    bool gap = false;
    for (std::size_t r = 0; r < typed->cells.size(); ++r) {
      const auto& cell = typed->cells[r];
      if (cell.nat) continue;
      if (!cell.missing && !named_type) named_type = cell.type;
      gap = gap || cell.missing;
      const auto key = cell.missing && !polars ? "nan#" + std::to_string(r) : python::identity(cell.value);
      if (seen.insert(key).second) distinct.push_back(cell.value);
    }
    if (polars) {
      // Round HY (observed black-box, hash seeds 0-7): a Datetime column is
      // sorted as the set of its objects (None beside UTC datetimes, whose
      // hashes no seed moves): the first pair that does not order, its
      // operands as the set lists them.
      // Round JD (observed black-box): any column so, its texts hashed under
      // PYTHONHASHSEED=0.
      if (gap && named_type) {
        std::vector<python::Scalar> values;
        std::vector<std::string> identities, types;
        for (const auto& cell : typed->cells) {
          if (cell.missing) {
            values.push_back(python::Scalar{});
            identities.emplace_back("N");
            types.emplace_back("NoneType");
          } else {
            values.push_back(cell.value);
            identities.push_back(python::identity(cell.value));
            types.push_back(cell.type);
          }
        }
        if (const auto order = detail::python_object_set_order(values, identities)) {
          auto items = *order;
          python::sort(items, [&](std::size_t a, std::size_t b) {
            if ((values[a].kind == python::Scalar::Kind::kNone) != (values[b].kind == python::Scalar::Kind::kNone))
              throw std::invalid_argument("TypeError: '<' not supported between instances of '" + types[a] +
                                          "' and '" + types[b] + "'");
            return python::compare(values[a], values[b]) < 0;
          });
          return;
        }
      }
      if (gap && named_type)
        throw std::invalid_argument("TypeError: '<' not supported between instances of 'NoneType' and '" +
                                    *named_type + "'");
      return;
    }
    // Round JD (observed black-box): get_alphabet's sorted(set(...)) lists
    // the objects in CPython's set order (PYTHONHASHSEED=0; a NaN hashes by
    // its address, Minera's stand-in slot: declared).
    // Round JE (observed black-box): the set keeps the first of equal
    // objects (int 1, float 1.0, True) in project_univariate's order, the
    // rows sorted by case and timestamp.
    {
      std::vector<std::size_t> rows(typed->cells.size());
      std::iota(rows.begin(), rows.end(), std::size_t{0});
      {
        const auto cases = detail::xes_typed_column(table, options.case_id_key, false, true);
        const auto times = detail::xes_typed_column(table, options.timestamp_key, false, true);
        if (cases && times) {
          auto order = detail::xes_pandas_sort_order({&*cases, &*times});
          if (order.size() == rows.size()) rows = std::move(order);
        }
      }
      std::vector<python::Scalar> values;
      std::vector<std::string> identities;
      for (const auto r : rows) {
        const auto& cell = typed->cells[r];
        if (cell.nat) continue;
        values.push_back(cell.value);
        identities.push_back(cell.missing ? "nan#" + std::to_string(r) : python::identity(cell.value));
      }
      if (const auto order = detail::python_object_set_order(values, identities)) {
        distinct.clear();
        for (const auto index : *order) distinct.push_back(values[index]);
      }
    }
    try {
      python::sort(distinct, [](const python::Scalar& a, const python::Scalar& b) { return python::less(a, b); });
    } catch (const python::TypeError& error) {
      throw std::invalid_argument("TypeError: " + detail::xes_frame_activity_type_error(*typed, error.what()));
    }
    return;
  }
  // Round JE (observed black-box): a column of explicit float NaN values
  // alone is float64 NaN (Polars' copy null): each such cell is missing.
  const auto missing_activity_cell = [&](const EventTable::Row& row, std::size_t at) {
    if (missing(row, at)) return true;
    const auto& cell = *row[at];
    const auto* number = std::get_if<double>(&cell.typed_value);
    return cell.kind == AttributeKind::kFloat && number && std::isnan(*number);
  };
  bool named_activity = false, missing_activity = false;
  for (const auto& row : table.rows) (missing_activity_cell(row, activity_at) ? missing_activity : named_activity) = true;
  // Round JD (observed black-box): Polars' None beside the texts sorts in
  // CPython's set order (None's hash is its fixed address, the texts'
  // PYTHONHASHSEED=0), so the operands follow it; pandas' NaN hashes by its
  // address (declared).
  if (named_activity && missing_activity && polars) {
    std::vector<python::Scalar> values;
    std::vector<std::string> identities;
    for (const auto& row : table.rows) {
      if (missing_activity_cell(row, activity_at)) {
        values.push_back(python::none());
        identities.emplace_back("N");
      } else {
        values.push_back(python::text(row[activity_at]->value));
        identities.push_back("s" + row[activity_at]->value);
      }
    }
    if (const auto order = detail::python_object_set_order(values, identities)) {
      auto items = *order;
      python::sort(items, [&](std::size_t a, std::size_t b) {
        const bool none_a = values[a].kind == python::Scalar::Kind::kNone, none_b = values[b].kind == python::Scalar::Kind::kNone;
        if (none_a != none_b)
          throw std::invalid_argument(std::string("TypeError: '<' not supported between instances of '") +
                                      (none_a ? "NoneType" : "str") + "' and '" + (none_b ? "NoneType" : "str") + "'");
        return none_a ? false : values[a].text < values[b].text;
      });
    }
  }
  if (named_activity && missing_activity)
    throw std::invalid_argument(polars ? "TypeError: '<' not supported between instances of 'NoneType' and 'str'"
                                       : "TypeError: '<' not supported between instances of 'float' and 'str'");
}

EventLog event_data_to_log(const EventDataView& data,
                           const InductiveMinerOptions& options, bool xes_frame = false,
                           const std::vector<std::string>* gap_activities = nullptr) {
  const bool frame = data.kind() == EventDataKind::kEventTable || data.kind() == EventDataKind::kLazyEventTable;
  xes_frame = xes_frame && frame;
  if (xes_frame) check_xes_frame_projection(data, options);
  auto records = event_data_records(data);
  // pm4py's Inductive miner on a Polars frame reads each case's activities
  // after LazyFrame.sort([case, timestamp]), which is unstable: tied events
  // of a case leave their frame order the way the parallel pdqsort moves
  // them (round FU, XES uploads with tied timestamps, observed black-box).
  const bool polars = data.kind() == EventDataKind::kLazyEventTable;
  // Round GN: on an XES upload's frame the sort reads the case and timestamp
  // columns as Polars copies them (xes_frame_typed.hpp); nothing is parsed.
  bool polars_typed = false;
  if (polars && xes_frame) {
    const auto whole = data.lazy_table()->materialize();
    std::optional<EventTable> storage;
    const auto& table = detail::xes_frame_present_columns(whole, storage, true);
    const auto cases = detail::xes_typed_column(table, options.case_id_key, true, true);  // round IE: ints past int64 too
    const auto times = detail::xes_typed_column(table, options.timestamp_key, true, true);
    if (cases && times && times->cells.size() == records.size()) {
      std::vector<IndexedRecord> sorted;
      sorted.reserve(records.size());
      for (const auto i : detail::xes_polars_sort_order({&*cases, &*times})) sorted.push_back(std::move(records[i]));
      records = std::move(sorted);
      polars_typed = true;
    }
  }
  if (polars && !polars_typed) {
    struct Key {
      std::optional<std::string> case_id;
      std::optional<ParsedExactTimestamp> time;
    };
    std::vector<Key> keys;
    keys.reserve(records.size());
    for (const auto& indexed : records) {
      const auto* case_field = indexed.record.field(options.case_id_key);
      const auto* time_field = indexed.record.field(options.timestamp_key);
      keys.push_back({case_field && !case_field->is_null ? std::optional<std::string>(case_field->value)
                                                         : (xes_frame ? std::nullopt : std::optional<std::string>("")),
                      time_field && !time_field->is_null ? parse_timestamp_exact(time_field->value)
                                                         : std::nullopt});
    }
    // A numeric case column (read_csv's int64 or float64, which the input
    // workbenches declare on a CSV upload's Polars copy) sorts by number
    // (round JV, observed black-box).
    bool numeric_case = false;
    if (const auto* lazy = data.lazy_table()) {
      const auto& columns = lazy->columns();
      const auto& dtypes = lazy->dtypes();
      for (std::size_t at = 0; at < columns.size() && at < dtypes.size(); ++at)
        if (columns[at] == options.case_id_key) numeric_case = dtypes[at] == "int64" || dtypes[at] == "float64";
    }
    std::vector<double> numbers;
    if (numeric_case)
      for (const auto& key : keys) numbers.push_back(key.case_id ? std::strtod(key.case_id->c_str(), nullptr) : 0.0);
    std::vector<std::size_t> order(records.size());
    std::iota(order.begin(), order.end(), std::size_t{0});
    polars_sort::sort_unstable(order, [&](std::size_t a, std::size_t b) {
      if (numeric_case && keys[a].case_id && keys[b].case_id) {
        if (numbers[a] != numbers[b]) return numbers[a] < numbers[b];
      } else if (keys[a].case_id != keys[b].case_id) return keys[a].case_id < keys[b].case_id;
      const auto& lhs = keys[a].time;
      const auto& rhs = keys[b].time;
      if (!lhs || !rhs) return !lhs && rhs;
      if (lhs->seconds != rhs->seconds) return lhs->seconds < rhs->seconds;
      return lhs->nanoseconds < rhs->nanoseconds;
    });
    std::vector<IndexedRecord> sorted;
    sorted.reserve(records.size());
    for (const auto i : order) sorted.push_back(std::move(records[i]));
    records = std::move(sorted);
  }
  // Round GN: on pandas the rows of a case follow the timestamp column's
  // Categorical codes (any value kind, a gap last); nothing is parsed.
  std::optional<std::vector<std::size_t>> time_codes;
  if (xes_frame && !polars) {
    std::optional<EventTable> storage;
    const auto& table = detail::xes_frame_present_columns(*data.table(), storage, false);
    if (const auto times = detail::xes_typed_column(table, options.timestamp_key, false, true);
        times && times->cells.size() == records.size())
      time_codes = detail::xes_pandas_codes(*times);
  }
  EventLog log;
  std::unordered_map<std::string, std::size_t> traces;
  // On the frame of an XES upload a row without a case id is a case of its
  // own kind (Polars' null group; on pandas each NaN is a distinct id), and
  // one without a timestamp sorts last (pandas) or first (Polars).
  const auto present = [](const EventRecord& record, std::string_view key) {
    const auto* field = record.field(key);
    return field && !field->is_null ? field : nullptr;
  };
  std::size_t unnamed_rows = 0;
  // Round HY (observed black-box): the cases as np.unique (pandas) or
  // group_by (Polars) read the typed case column: a trace id of float NaN
  // is a gap; the gaps of a float64 or datetime64 column are one case
  // (np.unique's equal_nan), each gap of an object or str column a case of
  // its own (NaN != NaN), Polars' nulls one case; an empty id is an id;
  // Python-equal ids one case.
  std::optional<std::vector<std::optional<std::string>>> frame_case_keys;
  std::vector<bool> frame_case_gap;
  if (xes_frame) {
    std::optional<EventTable> materialized;
    const EventTable* whole = polars ? &materialized.emplace(data.lazy_table()->materialize()) : data.table();
    std::optional<EventTable> storage;
    const auto& table = detail::xes_frame_present_columns(*whole, storage, polars);
    const auto found = std::find(table.columns.begin(), table.columns.end(), options.case_id_key);
    if (found != table.columns.end() && table.rows.size() == records.size()) {
      const auto at = static_cast<std::size_t>(found - table.columns.begin());
      frame_case_keys = detail::xes_frame_case_keys(
          table, at, polars ? detail::XesFrameCaseKeyMode::kPolars : detail::XesFrameCaseKeyMode::kPandasFrame);
      // Round IE: a column of ints past int64 is typed too (a uint64
      // column beside gaps is float64).
      const auto typed = polars ? std::nullopt : detail::xes_typed_column(table, options.case_id_key, false, true);
      const bool equal_gaps = typed && (typed->dtype == detail::XesFrameDtype::kFloat ||
                                        typed->dtype == detail::XesFrameDtype::kNaNFloat ||
                                        typed->dtype == detail::XesFrameDtype::kDatetime);
      frame_case_gap.resize(table.rows.size());
      for (std::size_t r = 0; r < table.rows.size(); ++r) {
        auto& key = (*frame_case_keys)[r];
        frame_case_gap[r] = !key || *key == detail::kXesFrameNullCase;
        if (!polars && !key) key = equal_gaps ? std::string("\x1fnan") : "\x1fnan#" + std::to_string(r);
      }
    }
  }
  for (auto& indexed : records) {
    std::string case_id, timestamp;
    std::string trace_key;
    bool case_present = true;
    if (frame_case_keys && indexed.input_order < frame_case_keys->size()) {
      trace_key = *(*frame_case_keys)[indexed.input_order];
      case_present = !frame_case_gap[indexed.input_order];
      if (case_present) case_id = present(indexed.record, options.case_id_key)->value;
    } else if (xes_frame && !present(indexed.record, options.case_id_key)) {
      trace_key = polars ? std::string("\x1fnull") : "\x1fnan" + std::to_string(unnamed_rows++);
      case_present = false;
    } else {
      case_id = required_record_value(indexed.record, options.case_id_key, "case id", indexed.input_order);
      trace_key = case_id;
    }
    // Round GZ: a gap of a typed pandas column is an object of its own.
    const std::string activity =
        gap_activities && indexed.input_order < gap_activities->size() &&
                !(*gap_activities)[indexed.input_order].empty() && !present(indexed.record, options.activity_key)
            ? (*gap_activities)[indexed.input_order]
            // Round IF: read_xes keeps an empty string value as the label ''.
            : xes_frame && present(indexed.record, options.activity_key) &&
                      present(indexed.record, options.activity_key)->xes_public_shape == XesPublicShape::kNative
                  ? present(indexed.record, options.activity_key)->value
                  : required_record_value(indexed.record, options.activity_key, "activity", indexed.input_order);
    if (time_codes || polars_typed) {
      // Only the codes order the case: the value is kept as it reads.
      if (const auto* field = present(indexed.record, options.timestamp_key)) timestamp = field->value;
    } else if (!xes_frame || present(indexed.record, options.timestamp_key)) {
      timestamp = required_record_value(
          indexed.record, options.timestamp_key, "timestamp", indexed.input_order);
      if (!parse_timestamp(timestamp)) {
        throw std::invalid_argument(
            "inductive miner: timestamp field '" + options.timestamp_key +
            "' is invalid at row " + std::to_string(indexed.input_order));
      }
    }

    auto [trace_it, inserted] = traces.emplace(trace_key, log.traces.size());
    if (inserted) {
      Trace trace;
      trace.case_id = case_id;
      trace.case_id_state = case_present ? FirstClassAttributeState::kPresent : FirstClassAttributeState::kNull;
      trace.case_id_source_key = options.case_id_key;
      log.traces.push_back(std::move(trace));
    }
    auto& trace = log.traces[trace_it->second];
    Event event;
    event.case_id = case_id;
    event.case_id_state = case_present ? FirstClassAttributeState::kPresent : FirstClassAttributeState::kNull;
    event.case_id_source_key = options.case_id_key;
    event.activity = activity;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.activity_source_key = options.activity_key;
    event.timestamp = timestamp;
    event.timestamp_state = timestamp.empty() && xes_frame ? FirstClassAttributeState::kNull : FirstClassAttributeState::kPresent;
    event.timestamp_source_key = options.timestamp_key;
    event.input_order = indexed.input_order;
    trace.events.push_back(std::move(event));
  }
  if (time_codes) {
    for (auto& trace : log.traces)
      std::stable_sort(trace.events.begin(), trace.events.end(), [&](const Event& a, const Event& b) {
        return (*time_codes)[a.input_order] < (*time_codes)[b.input_order];
      });
  } else if (!polars && xes_frame) {
    // sort_values: by timestamp within the case, NaT last, ties in row order.
    for (auto& trace : log.traces)
      std::stable_sort(trace.events.begin(), trace.events.end(), [](const Event& a, const Event& b) {
        const auto x = a.timestamp.empty() ? std::nullopt : parse_timestamp_exact(a.timestamp);
        const auto y = b.timestamp.empty() ? std::nullopt : parse_timestamp_exact(b.timestamp);
        if (!x || !y) return x.has_value() && !y.has_value();
        if (x->seconds != y->seconds) return x->seconds < y->seconds;
        return x->nanoseconds < y->nanoseconds;
      });
  } else if (!polars) {
    for (auto& trace : log.traces) order_events_by_time(trace.events);
  } else {
    // The traces keep the frame order of their first row, as on the other
    // shapes (only the variants reach the miner).
    const auto first_row = [](const Trace& trace) {
      std::size_t first = std::numeric_limits<std::size_t>::max();
      for (const auto& event : trace.events) first = std::min(first, event.input_order);
      return first;
    };
    std::stable_sort(log.traces.begin(), log.traces.end(),
                     [&](const Trace& a, const Trace& b) { return first_row(a) < first_row(b); });
  }
  return log;
}

bool InductiveMinerInstances::supports(InductiveMinerVariant variant) noexcept {
  switch (variant) {
    case InductiveMinerVariant::kLog:
    case InductiveMinerVariant::kImf:
    case InductiveMinerVariant::kDfg:
      return true;
    default:
      return false;
  }
}

std::vector<InductiveMinerVariant> InductiveMinerInstances::all() {
  return {InductiveMinerVariant::kLog, InductiveMinerVariant::kImf,
          InductiveMinerVariant::kDfg};
}

double InductiveMinerInfrequentVariant::threshold(
    const InductiveMinerOptions& options) {
  return options.noise_threshold;
}

ProcessTree InductiveMinerLogVariant::discover(
    const InductiveDataStructure& data, const InductiveMinerOptions& options,
    const ActivityLabels& labels) {
  ProcessTreeNode root = mine(data.variants, 0.0, options, labels);
  canonicalize_tree(root, labels);
  return ProcessTree(labels, std::move(root));
}

ProcessTree InductiveMinerInfrequentVariant::discover(
    const InductiveDataStructure& data, const InductiveMinerOptions& options,
    const ActivityLabels& labels) {
  ProcessTreeNode root = mine(data.variants, threshold(options), options, labels);
  canonicalize_tree(root, labels);
  return ProcessTree(labels, std::move(root));
}

ProcessTree InductiveMinerDfgVariant::discover(
    const InductiveDataStructure& data, const InductiveMinerOptions& options,
    const ActivityLabels& labels) {
  ProcessTreeNode root = mine_dfg_root(data.variants, 0.0, options, labels);
  canonicalize_tree(root, labels);
  return ProcessTree(labels, std::move(root));
}

ProcessTree InductiveMinerDfgVariant::discover(
    const DirectlyFollowsGraph& graph, const InductiveMinerOptions& options) {
  const auto& labels = graph.activities();
  ProcessTreeNode root = mine_dfg(build_local_dfg(graph), 0.0, options, labels);
  canonicalize_tree(root, labels);
  return ProcessTree(graph.activities(), std::move(root));
}

ProcessTree InductiveMinerFramework::discover(
    const InductiveDataStructure& data, const InductiveMinerOptions& options,
    const ActivityLabels& labels) {
  if (data.empty()) return ProcessTree(labels, BaseCaseFactory::empty());
  switch (options.variant) {
    case InductiveMinerVariant::kLog:
      return InductiveMinerLogVariant::discover(data, options, labels);
    case InductiveMinerVariant::kImf:
      return InductiveMinerInfrequentVariant::discover(data, options, labels);
    case InductiveMinerVariant::kDfg:
      return InductiveMinerDfgVariant::discover(data, options, labels);
    default:
      throw std::invalid_argument("inductive miner: unsupported variant");
  }
}

ProcessTree discover_from_event_log(const EventLog& event_log,
                                    const InductiveMinerOptions& options) {
  // Each way through the steps once, where the log was read already (round
  // NX: three passes over 3 million events held the thread the models wait
  // for).
  const auto reads = detail::log_reads(event_log);
  const bool ways_read = reads && reads->plain_activities();
  const std::size_t ways = ways_read ? reads->variants().size() : event_log.traces.size();
  const auto trace_of = [&](std::size_t way) -> const Trace& {
    return event_log.traces[ways_read ? reads->variants()[way].first_trace : way];
  };
  bool has_null = false;
  bool has_string = false;
  bool repeated_null = false;
  for (std::size_t way = 0; way < ways; ++way) {
    const auto& trace = trace_of(way);
    for (const auto& event : trace.events) {
      if (event.activity_state == FirstClassAttributeState::kNull) {
        has_null = true;
        repeated_null = repeated_null || trace.events.size() > 1;
      } else {
        has_string = true;
      }
    }
  }
  if (has_null) {
    // Null and string labels cannot share the ordered discovery alphabet.
    if (has_string)
      throw std::invalid_argument(
          "inductive miner: null and string activity labels are not orderable");
    if (repeated_null)
      throw std::invalid_argument("None cannot be a node");
    return ProcessTree({}, ProcessTreeNode::tau());
  }
  std::set<std::string> alphabet;
  for (std::size_t way = 0; way < ways; ++way)
    for (const auto& event : trace_of(way).events) alphabet.insert(event.activity);
  std::vector<std::string> names(alphabet.begin(), alphabet.end());
  std::unordered_map<std::string, ActId> ids;
  for (ActId id = 0; id < names.size(); ++id) ids.emplace(names[id], id);
  // Round JF: the frame path's gap activities (see t_null_activities).
  std::vector<char> nulls(names.size(), 0);
  bool any_null = false;
  for (ActId id = 0; id < names.size(); ++id)
    if (names[id].starts_with("\x1fNaT") || names[id].starts_with("\x1fnan") || names[id].starts_with("\x1fNone"))
      any_null = nulls[id] = 1;
  struct Restore {
    const std::vector<char>* saved;
    ~Restore() { t_null_activities = saved; }
  } restore{t_null_activities};
  if (any_null && t_frame_gap_activities) t_null_activities = &nulls;

  Sublog sublog;
  std::unordered_map<std::string, std::size_t> variant_index;
  for (std::size_t way = 0; way < ways; ++way) {
    const auto& trace = trace_of(way);
    const std::uint64_t times = ways_read ? reads->variants()[way].count : 1;
    std::vector<ActId> activities;
    activities.reserve(trace.events.size());
    for (const auto& event : trace.events) {
      activities.push_back(ids.at(event.activity));
    }

    auto [vit, vinserted] =
        variant_index.emplace(trace_key(activities), sublog.size());
    if (vinserted) {
      sublog.push_back(WeightedTrace{std::move(activities), times});
    } else {
      sublog[vit->second].count += times;
    }
  }

  return InductiveMinerFramework::discover(
      InductiveDataStructure{std::move(sublog)}, options, names);
}

ProcessTree discover_from_variants(const InductiveMinerVariantLog& variants,
                                   const InductiveMinerOptions& options) {
  std::set<std::string> alphabet;
  for (const auto& variant : variants)
    for (const auto& label : variant.activities) alphabet.insert(label);
  std::vector<std::string> names(alphabet.begin(), alphabet.end());
  std::unordered_map<std::string, ActId> ids;
  for (ActId id = 0; id < names.size(); ++id) ids.emplace(names[id], id);
  Sublog sublog;
  std::unordered_map<std::string, std::size_t> variant_index;
  for (const auto& variant : variants) {
    if (variant.count == 0) continue;
    std::vector<ActId> activities;
    activities.reserve(variant.activities.size());
    for (const auto& label : variant.activities)
      activities.push_back(ids.at(label));
    auto [it, inserted] =
        variant_index.emplace(trace_key(activities), sublog.size());
    if (inserted) {
      sublog.push_back(WeightedTrace{std::move(activities), variant.count});
    } else {
      sublog[it->second].count += variant.count;
    }
  }
  return InductiveMinerFramework::discover(
      InductiveDataStructure{std::move(sublog)}, options, names);
}

}  // namespace inductive_detail

using namespace inductive_detail;

namespace {

// The Inductive miner on an XES upload's log shape keyed by an event
// attribute (round HF, observed black-box): pm4py reads read_xes' legacy
// objects. None sorts with nothing (its type named second, as None leads
// the activity set), nor does text with another kind; a log of None alone
// mines a tau when every trace holds one event, else networkx's DFG fails;
// otherwise the tree is mined and its str() fails on the first leaf that is
// no str (check_xes_frame_tree_str), a column of NaN alone as round HE's
// (each NaN its own object; RecursionErrors of NaN beside other values stay
// declared). nullopt when the log is no such log or the key is text.
struct LegacyInductiveOutcome {
  bool tau = false;
};

InductiveMinerOptions legacy_concept_options(InductiveMinerOptions options) {
  options.activity_key = "concept:name";
  return options;
}

std::optional<LegacyInductiveOutcome> legacy_inductive_outcome(const EventLog& event_log,
                                                               const InductiveMinerOptions& options,
                                                               const std::function<ProcessTree(const EventLog&)>& mine) {
  if (!event_log.dataframe_columns || event_log.dataframe_columns->csv_text) return std::nullopt;
  // Round JX: the key `activity` names an attribute of that name here.
  if (options.activity_key == "activity" && xes_upload_lacks_literal_activity(event_log))
    throw std::invalid_argument("KeyError: 'activity'");
  const auto keyed = legacy_keyed_activities(event_log, options.activity_key);
  if (!keyed) return std::nullopt;
  // Every event's key is read first (KeyError, a key no event holds too),
  // then the activity set hashes them (a dict raises).
  if (keyed->any_absent)
    throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr(options.activity_key));
  if (keyed->any_dict) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
  if (!keyed->non_text) return std::nullopt;
  // sorted() of the activity set: its first comparison of two objects that
  // do not order raises, its operands as the set lists them (hashes under
  // PYTHONHASHSEED=0, None by its address; a NaN's address is declared).
  {
    std::vector<python::Scalar> values;
    std::vector<std::string> identities, types;
    std::size_t fresh = 0;
    for (std::size_t t = 0; t < event_log.traces.size(); ++t)
      for (std::size_t e = 0; e < event_log.traces[t].events.size(); ++e) {
        const auto cell = legacy_declare_cell(event_log.traces[t].events[e], options.activity_key);
        const bool nan = keyed->missing[t][e];
        values.push_back(cell.value);
        identities.push_back(nan ? "nan#" + std::to_string(fresh++) : python::identity(cell.value));
        types.push_back(cell.type);
      }
    if (const auto order = detail::python_object_set_order(values, identities)) {
      std::vector<std::size_t> items = *order;
      python::sort(items, [&](std::size_t a, std::size_t b) {
        try {
          return python::compare(values[a], values[b]) < 0;
        } catch (const python::TypeError&) {
          throw std::invalid_argument("TypeError: '<' not supported between instances of '" + types[a] + "' and '" +
                                      types[b] + "'");
        }
      });
    }
  }
  std::string first_other;  // the first type in log order other than NoneType
  bool none = false, single = true, all_nan = true;
  std::size_t events = 0;
  for (std::size_t t = 0; t < keyed->types.size(); ++t) {
    single = single && keyed->types[t].size() <= 1;
    for (std::size_t e = 0; e < keyed->types[t].size(); ++e) {
      ++events;
      const auto& type = keyed->types[t][e];
      all_nan = all_nan && keyed->missing[t][e];
      if (type == "NoneType") none = true;
      else if (first_other.empty()) first_other = type.empty() ? "str" : type;
    }
  }
  if (none) {
    if (first_other.empty()) {
      if (!single) throw std::invalid_argument("ValueError: None cannot be a node");
      return LegacyInductiveOutcome{true};
    }
    throw std::invalid_argument("TypeError: '<' not supported between instances of '" + first_other +
                                "' and 'NoneType'");
  }
  if (keyed->any_text)
    throw std::invalid_argument("TypeError: '<' not supported between instances of '" + keyed->first_non_text_type +
                                "' and 'str'");
  if (all_nan && events > 0) {
    if (events == 1) throw std::invalid_argument("TypeError: __str__ returned non-string (type float)");
    if (single) throw std::invalid_argument("maximum recursion depth exceeded in comparison");
    throw std::invalid_argument("TypeError: can only concatenate str (not \"float\") to str");
  }
  // The tree's str() fails on the first leaf of pm4py's tree before it is
  // folded and sorted, in the order its cuts list their groups (a component
  // with directly-follows pairs before an activity alone; not modelled,
  // declared). Minera's sorted tree over names ranked by Python's order of
  // the objects (numbers by value, dates by instant) reaches pm4py's first
  // leaf more often than over their printed text (measured), so it mines
  // those ranks when no NaN is among the values.
  auto mined_log = keyed->log;
  if (!keyed->any_missing) {
    std::map<std::string, python::Scalar> value_of;
    for (std::size_t t = 0; t < event_log.traces.size(); ++t)
      for (std::size_t e = 0; e < event_log.traces[t].events.size(); ++e)
        value_of.try_emplace(keyed->log.traces[t].events[e].activity,
                             legacy_declare_cell(event_log.traces[t].events[e], options.activity_key).value);
    std::vector<std::string> names;
    for (const auto& [name, value] : value_of) names.push_back(name);
    bool ordered = true;
    try {
      std::stable_sort(names.begin(), names.end(), [&](const std::string& a, const std::string& b) {
        return python::compare(value_of.at(a), value_of.at(b)) < 0;
      });
    } catch (const python::TypeError&) {
      ordered = false;
    }
    if (ordered) {
      std::map<std::string, std::string> rank_of;
      for (std::size_t i = 0; i < names.size(); ++i) {
        char rank[24];
        std::snprintf(rank, sizeof rank, "%012zu", i);
        rank_of.emplace(names[i], rank);
      }
      for (auto& trace : mined_log.traces)
        for (auto& event : trace.events) event.activity = rank_of.at(event.activity);
    }
  }
  std::map<std::string, std::string> type_of;
  for (std::size_t t = 0; t < keyed->types.size(); ++t)
    for (std::size_t e = 0; e < keyed->types[t].size(); ++e)
      type_of.try_emplace(mined_log.traces[t].events[e].activity, keyed->types[t][e]);
  const auto tree = mine(mined_log);
  const auto type = [&](std::size_t activity) -> std::string {
    if (activity >= tree.activities().size()) return "str";
    const auto found = type_of.find(tree.activities()[activity]);
    return found == type_of.end() || found->second.empty() ? std::string("str") : found->second;
  };
  const auto& root = tree.root();
  if (root.op == ProcessTreeOperator::kActivity) {
    const auto name = type(root.activity);
    if (name != "str") throw std::invalid_argument("TypeError: __str__ returned non-string (type " + name + ")");
    return LegacyInductiveOutcome{};
  }
  std::function<void(const ProcessTreeNode&)> visit = [&](const ProcessTreeNode& node) {
    if (node.op == ProcessTreeOperator::kActivity) {
      const auto name = type(node.activity);
      if (name != "str")
        throw std::invalid_argument("TypeError: can only concatenate str (not \"" + name + "\") to str");
      return;
    }
    for (const auto& child : node.children) visit(child);
  };
  visit(root);
  return LegacyInductiveOutcome{};
}

std::optional<LegacyInductiveOutcome> legacy_inductive_outcome(const EventLog& event_log,
                                                               const InductiveMinerOptions& options) {
  const auto concept_options = legacy_concept_options(options);
  return legacy_inductive_outcome(event_log, options, [&](const EventLog& keyed) {
    return discover_from_event_log(select_event_log_fields(keyed, concept_options), concept_options);
  });
}

}  // namespace

namespace {

// Whether `key` is the text column a CSV upload's activities came from, with
// a value on every row: frame_keyed_activities would copy the log twice only
// to find text (round MY).
bool reads_csv_text_activities(const EventLog& log, const std::string& key) {
  if (!log.dataframe_columns || !log.dataframe_columns->csv_text ||
      log.dataframe_columns->activity_type != DataFrameColumnType::kString || key.empty())
    return false;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events)
      if (event.activity_source_key != key || !event.has_activity() || event.activity.empty()) return false;
  return true;
}

}  // namespace

EventLog prepare_inductive_event_log(const EventLog& event_log,
                                     const InductiveMinerOptions& options) {
  validate_options(options);
  try {
    if (legacy_inductive_outcome(event_log, options)) return select_event_log_fields(event_log, options);
  } catch (const std::invalid_argument& error) {
    throw std::invalid_argument("inductive miner: " + std::string(error.what()));
  }
  // pm4py's Inductive miner keyed by a typed column of an upload's frame
  // reads each activity as the cell's Python object and raises TypeError on
  // any that is no str (round BS).
  if (reads_csv_text_activities(event_log, options.activity_key)) return select_event_log_fields(event_log, options);
  if (const auto keyed = frame_keyed_activities(event_log, options.activity_key); keyed && keyed->non_text)
    throw std::invalid_argument("inductive miner: " + frame_keyed_inductive_error(*keyed));
  return select_event_log_fields(event_log, options);
}

EventLog prepare_inductive_event_log(const EventDataView& data,
                                     const InductiveMinerOptions& options) {
  validate_options(options);
  if (data.kind() == EventDataKind::kEventLog)
    return prepare_inductive_event_log(*data.log(), options);
  return event_data_to_log(data, options);
}

namespace {

// The key the log's activities were read from when prepare_inductive_event_log
// would return the log itself, save that key: its copy names every activity's
// source by the option's key. Null where the copy differs in anything else.
std::optional<std::string> inductive_copy_activity_source(const EventLog& event_log,
                                                          const InductiveMinerOptions& options) {
  // Only the log's own case grouping and time key: a custom one projects.
  if (options.case_id_key != "case:concept:name" || options.timestamp_key != "time:timestamp") return std::nullopt;
  // prepare_inductive_event_log's checks before the selection; whatever
  // they raise, the caller prepares and raises it.
  try {
    validate_options(options);
    (void)legacy_inductive_outcome(event_log, options);
    if (const auto keyed = frame_keyed_activities(event_log, options.activity_key); keyed && keyed->non_text)
      return std::nullopt;
  } catch (const OperationCancelled&) {
    throw;
  } catch (const std::exception&) {
    return std::nullopt;
  }
  // select_event_log_fields keeps each trace and copies each event with its
  // activity selected by the key and its trace's case, then (sorting) orders
  // a trace whose events all carry a time by it, raising on one it cannot
  // read: the copy equals the log when every selected field already holds
  // what it would be set to and every such trace is already in order.
  const bool native_key = options.activity_key == "concept:name" || options.activity_key == "activity";
  decltype(&event_log.traces.front().events.front().activity_source_key) source = nullptr;
  for (const auto& trace : event_log.traces)
    if (!trace.events.empty()) {
      source = &trace.events.front().activity_source_key;
      break;
    }
  const auto stays = [&](const Trace& trace) {
    for (const auto& event : trace.events) {
      if (event.case_id != trace.case_id || event.case_id_state != trace.case_id_state ||
          event.case_id_source_key != trace.case_id_source_key)
        return false;
      if (*source != event.activity_source_key) return false;
      if (native_key) {
        if (!event.has_activity()) return false;
        if (event.activity_state == FirstClassAttributeState::kNull ? !event.activity.empty()
                                                                     : event.activity_state != FirstClassAttributeState::kPresent)
          return false;
      } else {
        const auto activity = selected_event_activity(event, trace, options.activity_key);
        if (!activity || event.activity != activity->value ||
            event.activity_state != (activity->is_null ? FirstClassAttributeState::kNull : FirstClassAttributeState::kPresent) ||
            !(event.activity_attribute == activity->attribute))
          return false;
      }
    }
    if (!options.sort_events_by_timestamp || trace.events.empty()) return true;
    for (const auto& event : trace.events)
      if (event.timestamp.empty()) return true;
    // order_events_by_time on instants that all parse: by instant, then
    // input order; a stable sort leaves an ordered trace as it is.
    std::optional<double> previous;
    std::size_t previous_order = 0;
    for (const auto& event : trace.events) {
      const auto instant = parse_timestamp(event.timestamp);
      if (!instant) return false;
      if (previous && (*instant < *previous || (*instant == *previous && event.input_order < previous_order)))
        return false;
      previous = instant;
      previous_order = event.input_order;
    }
    return true;
  };
  // Round NU: the cases are looked at on several threads (3.1 million events:
  // half a second on one). The first case that does not stay, or raises, is
  // the one that decides, as in one pass.
  std::atomic<std::size_t> decided{event_log.traces.size()};
  std::exception_ptr raised;
  std::mutex deciding;
  detail::in_parallel_parts(event_log.traces.size(), 4096, [&](std::size_t first, std::size_t last) {
    for (std::size_t t = first; t < last && t < decided.load(std::memory_order_relaxed); ++t) {
      std::exception_ptr error;
      try {
        if (stays(event_log.traces[t])) continue;
      } catch (...) {
        error = std::current_exception();
      }
      const std::lock_guard<std::mutex> lock(deciding);
      if (t < decided) {
        decided = t;
        raised = error;
      }
      return;
    }
  });
  if (raised) std::rethrow_exception(raised);
  if (decided < event_log.traces.size()) return std::nullopt;
  return source ? std::string(std::string_view(*source)) : options.activity_key;
}

}  // namespace

bool detail::inductive_event_log_is_prepared(const EventLog& event_log, const InductiveMinerOptions& options) {
  const auto source = inductive_copy_activity_source(event_log, options);
  return source && *source == options.activity_key;
}

std::optional<std::string> detail::inductive_event_log_activity_source(const EventLog& event_log,
                                                                       const InductiveMinerOptions& options) {
  auto source = inductive_copy_activity_source(event_log, options);
  if (!source || *source == options.activity_key) return source;
  if (source->empty() || options.activity_key != "concept:name") return std::nullopt;
  // An attribute of either name would be read in place of the activity.
  // Round NU: on several threads, and a cell the event before has at the same
  // place is not looked at again (3.1 million events: 0.4 s before).
  std::atomic<bool> named{false};
  detail::in_parallel_parts(event_log.traces.size(), 4096, [&](std::size_t first, std::size_t last) {
    struct Place {
      const SharedCell* cell = nullptr;
      CompactString key, source_key;
    };
    std::vector<Place> places;
    for (std::size_t t = first; t < last && !named.load(std::memory_order_relaxed); ++t)
      for (const auto& event : event_log.traces[t].events) {
        std::size_t at = 0;
        for (const auto& cell : event.attributes.cells()) {
          if (at == places.size()) places.emplace_back();
          auto& place = places[at++];
          if (place.cell && cell.shares(*place.cell)) continue;
          const bool known = place.cell && cell->key == place.key && cell->first_class_source_key == place.source_key;
          place.cell = &cell;
          if (known) continue;
          place.key = cell->key;
          place.source_key = cell->first_class_source_key;
          for (const std::string_view name : {std::string_view("concept:name"), std::string_view(*source)})
            if (cell->key == name || cell->first_class_source_key == name) {
              named = true;
              return;
            }
        }
      }
  });
  if (named) return std::nullopt;
  return source;
}

ProcessTree discover_process_tree(const EventLog& event_log,
                                  const InductiveMinerOptions& options) {
  validate_options(options);
  std::optional<LegacyInductiveOutcome> legacy;
  try {
    legacy = legacy_inductive_outcome(event_log, options);
  } catch (const std::invalid_argument& error) {
    throw std::invalid_argument("inductive miner: " + std::string(error.what()));
  }
  if (legacy && legacy->tau) return ProcessTree({}, ProcessTreeNode::tau());
  return discover_from_event_log(prepare_inductive_event_log(event_log, options),
                                 options);
}

ProcessTree detail::discover_process_tree_prepared(const EventLog& event_log,
                                                   const EventLog& prepared,
                                                   const InductiveMinerOptions& options) {
  validate_options(options);
  std::optional<LegacyInductiveOutcome> legacy;
  try {
    legacy = legacy_inductive_outcome(event_log, options);
  } catch (const std::invalid_argument& error) {
    throw std::invalid_argument("inductive miner: " + std::string(error.what()));
  }
  if (legacy && legacy->tau) return ProcessTree({}, ProcessTreeNode::tau());
  return discover_from_event_log(prepared, options);
}

ProcessTree detail::discover_process_tree_view_prepared(const EventLog& prepared,
                                                        const InductiveMinerOptions& options) {
  validate_options(options);
  return discover_from_event_log(prepared, options);
}

ProcessTree discover_process_tree(const DirectlyFollowsGraph& graph,
                                  const InductiveMinerOptions& options) {
  validate_options(options);
  // A graph input has already discarded trace bodies, so it always uses the
  // graph-recursive semantics. Selector values are validated for a uniform
  // public contract but do not affect a graph that has no event columns.
  return InductiveMinerDfgVariant::discover(graph, options);
}

ProcessTree discover_process_tree(const EventDataView& data,
                                  const InductiveMinerOptions& options) {
  validate_options(options);
  if (data.kind() == EventDataKind::kEventLog) {
    return discover_from_event_log(
        prepare_inductive_event_log(*data.log(), options), options);
  }
  return discover_from_event_log(event_data_to_log(data, options), options);
}

EventLog prepare_inductive_event_log_xes_frame(const EventDataView& data,
                                               const InductiveMinerOptions& options) {
  validate_options(options);
  if (data.kind() == EventDataKind::kEventLog)
    return prepare_inductive_event_log(*data.log(), options);
  return event_data_to_log(data, options, true);
}

// Round GZ (observed black-box): pm4py folds the tree it discovered, which
// takes str() of the tree: a leaf's label that is no str fails there (the
// root leaf's __str__ returns it as it is; an operator's string concatenates
// its children's labels, the first leaf in order failing). Each text of the
// frame's activity column is the first object equal to its row's.
static void check_xes_frame_tree_str(const EventDataView& data, const InductiveMinerOptions& options,
                              const ProcessTree& tree, const std::map<std::string, std::string>& gap_types = {}) {
  const bool polars = data.kind() == EventDataKind::kLazyEventTable;
  std::optional<EventTable> materialized, storage;
  const EventTable* source = polars ? &materialized.emplace(data.lazy_table()->materialize()) : data.table();
  const auto& table = detail::xes_frame_present_columns(*source, storage, polars);
  const auto typed = detail::xes_frame_activity_column(table, options.activity_key, polars);
  if (!typed || !typed->typed) return;
  const auto at = static_cast<std::size_t>(std::find(table.columns.begin(), table.columns.end(), options.activity_key) -
                                           table.columns.begin());
  std::map<std::string, std::string> first_type, type_of = gap_types;
  for (std::size_t r = 0; r < table.rows.size() && r < typed->cells.size(); ++r) {
    const auto& cell = typed->cells[r];
    const auto& row = table.rows[r];
    if (cell.missing || at >= row.size() || !row[at]) continue;
    const auto [first, added] = first_type.try_emplace(detail::xes_frame_activity_identity(cell), cell.type);
    (void)added;
    type_of.try_emplace(row[at]->value, first->second);
  }
  const auto type = [&](std::size_t activity) -> std::string {
    if (activity >= tree.activities().size()) return "str";
    const auto found = type_of.find(tree.activities()[activity]);
    return found == type_of.end() ? std::string("str") : found->second;
  };
  const auto& root = tree.root();
  if (root.op == ProcessTreeOperator::kActivity) {
    const auto name = type(root.activity);
    if (name != "str") throw std::invalid_argument("TypeError: __str__ returned non-string (type " + name + ")");
    return;
  }
  std::function<void(const ProcessTreeNode&)> visit = [&](const ProcessTreeNode& node) {
    if (node.op == ProcessTreeOperator::kActivity) {
      const auto name = type(node.activity);
      if (name != "str")
        throw std::invalid_argument("TypeError: can only concatenate str (not \"" + name + "\") to str");
      return;
    }
    for (const auto& child : node.children) visit(child);
  };
  visit(root);
}

// A CSV upload's frame keyed by a column without any value (round HE,
// observed black-box; read_csv's float64 column of NaN, absent-shaped in
// the typed frame): pandas hands each row its own NaN, so a frame of one
// row mines that leaf (whose str() fails), one-row cases recurse without end
// (no NaN is found again) and any longer case concatenates the label; the
// Polars copy holds nulls, so one-row cases mine a tau and a longer case
// fails networkx's DFG ("None cannot be a node"). nullopt for other frames.
static std::optional<ProcessTree> all_gap_activity_tree(const EventDataView& data, const InductiveMinerOptions& options) {
  const bool polars = data.kind() == EventDataKind::kLazyEventTable;
  if (!polars && data.kind() != EventDataKind::kEventTable) return std::nullopt;
  std::optional<EventTable> materialized, storage;
  const EventTable* source = polars ? &materialized.emplace(data.lazy_table()->materialize()) : data.table();
  const auto& table = detail::xes_frame_present_columns(*source, storage, polars);
  const auto column = std::find(table.columns.begin(), table.columns.end(), options.activity_key);
  const auto cases = std::find(table.columns.begin(), table.columns.end(), options.case_id_key);
  if (column == table.columns.end() || cases == table.columns.end() || table.rows.empty()) return std::nullopt;
  const auto at = static_cast<std::size_t>(column - table.columns.begin());
  const auto case_at = static_cast<std::size_t>(cases - table.columns.begin());
  std::unordered_map<std::string, std::size_t> length;
  bool single = true;
  // Round JE (observed black-box): read_xes types a column of explicit
  // float NaN values (with or without gaps) as float64 NaN, which the
  // miners meet as they meet a column of gaps (Polars' copy null).
  const auto explicit_nan = [](const EventAttribute& cell) {
    const auto* number = std::get_if<double>(&cell.typed_value);
    return !cell.is_null && cell.kind == AttributeKind::kFloat && cell.container == AttributeContainerKind::kScalar &&
           !cell.scalar_wrapper && !cell.scalar_children_list && cell.children.empty() && number && std::isnan(*number);
  };
  for (const auto& row : table.rows) {
    if (at < row.size() && row[at] && row[at]->xes_public_shape != XesPublicShape::kAbsent && !explicit_nan(*row[at]))
      return std::nullopt;
    if (case_at >= row.size() || !row[case_at] || row[case_at]->is_null) return std::nullopt;
    single = ++length[row[case_at]->value] == 1 && single;
  }
  if (polars) {
    check_xes_frame_projection(data, options);
    if (!single) throw std::invalid_argument("ValueError: None cannot be a node");
    return ProcessTree({}, ProcessTreeNode::tau());
  }
  check_xes_frame_projection(data, options);
  if (table.rows.size() == 1) throw std::invalid_argument("TypeError: __str__ returned non-string (type float)");
  if (single) throw std::invalid_argument("maximum recursion depth exceeded in comparison");
  throw std::invalid_argument("TypeError: can only concatenate str (not \"float\") to str");
}

ProcessTree discover_process_tree_xes_frame(const EventDataView& data,
                                            const InductiveMinerOptions& options,
                                            std::vector<std::string>* display) {
  validate_options(options);
  if (display) display->clear();
  if (data.kind() == EventDataKind::kEventLog) return discover_process_tree(data, options);
  if (auto tree = all_gap_activity_tree(data, options)) return std::move(*tree);
  std::vector<std::string> gap_activities;
  std::map<std::string, std::string> gap_types;
  if (data.kind() == EventDataKind::kEventTable) {
    std::optional<EventTable> storage;
    const auto& table = detail::xes_frame_present_columns(*data.table(), storage, false);
    // Round GZ: a typed column's gaps reach the miner as objects (a
    // float64 column's NaN each its own, numpy's one NaN of an object
    // column, NaT, None), which then fail str() of the tree.
    check_xes_frame_projection(data, options);
    if (const auto typed = detail::xes_frame_activity_column(table, options.activity_key, false);
        typed && typed->typed) {
      for (std::size_t r = 0; r < typed->cells.size(); ++r) {
        const auto& cell = typed->cells[r];
        if (!cell.missing) continue;
        gap_activities.resize(typed->cells.size());
        if (cell.nat) gap_activities[r] = "\x1fNaT";
        else if (cell.value.kind == python::Scalar::Kind::kNone) gap_activities[r] = "\x1fNone";
        else if (typed->dtype == detail::XesFrameDtype::kFloat) gap_activities[r] = "\x1fnan#" + std::to_string(r);
        else gap_activities[r] = "\x1fnan";
        gap_types.emplace(gap_activities[r], cell.type);
      }
    }
  }
  auto log = event_data_to_log(data, options, true, gap_activities.empty() ? nullptr : &gap_activities);
  inductive_detail::t_frame_gap_activities = !gap_activities.empty();
  struct Reset { ~Reset() { inductive_detail::t_frame_gap_activities = false; } } reset;
  auto tree = discover_from_event_log(log, options);
  check_xes_frame_tree_str(data, options, tree, gap_types);
  if (display && data.kind() == EventDataKind::kLazyEventTable) {
    const auto whole = data.lazy_table()->materialize();
    std::optional<EventTable> storage;
    const auto& table = detail::xes_frame_present_columns(whole, storage, true);
    const auto typed = detail::xes_frame_activity_column(table, options.activity_key, true);
    const auto found = std::find(table.columns.begin(), table.columns.end(), options.activity_key);
    if (typed && typed->dtype == detail::XesFrameDtype::kObject && found != table.columns.end()) {
      const auto at = static_cast<std::size_t>(found - table.columns.begin());
      std::map<std::string, std::string> label_of;
      for (std::size_t r = 0; r < table.rows.size() && r < typed->cells.size(); ++r) {
        const auto& row = table.rows[r];
        if (typed->cells[r].missing || at >= row.size() || !row[at]) continue;
        label_of.try_emplace(row[at]->value, detail::xes_frame_activity_label(typed->cells[r]));
      }
      bool renamed = false;
      for (const auto& name : tree.activities()) {
        const auto label = label_of.find(name);
        display->push_back(label == label_of.end() ? name : label->second);
        renamed = renamed || display->back() != name;
      }
      if (!renamed) display->clear();
    }
  }
  return tree;
}

ProcessTree discover_process_tree(const InductiveMinerVariantLog& variants,
                                  const InductiveMinerOptions& options) {
  validate_options(options);
  return discover_from_variants(variants, options);
}

}  // namespace minera
