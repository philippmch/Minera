#include "minera/directly_follows_graph.hpp"

#include <algorithm>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <unordered_map>
#include <utility>

#include "parallel_parts.hpp"

namespace minera {
namespace {

std::uint64_t edge_key(std::size_t source, std::size_t target) {
  constexpr auto max_u32 = static_cast<std::size_t>(
      std::numeric_limits<std::uint32_t>::max());
  if (source > max_u32 || target > max_u32) {
    throw std::overflow_error(
        "Directly-follows graph supports up to 2^32 unique activities");
  }
  return (static_cast<std::uint64_t>(source) << 32U) |
         static_cast<std::uint64_t>(target);
}

std::string variant_key(const std::vector<std::string>& activities) {
  std::string key;
  for (const auto& activity : activities) {
    key.append(std::to_string(activity.size()));
    key.push_back(':');
    key.append(activity);
    key.push_back('|');
  }
  return key;
}

}  // namespace

DirectlyFollowsGraph DirectlyFollowsGraph::from_frequencies(
    const std::vector<std::string>& activities,
    const std::vector<DirectlyFollowsEdge>& edges,
    const std::vector<std::uint64_t>& start_counts,
    const std::vector<std::uint64_t>& end_counts) {
  if (start_counts.size() != activities.size() ||
      end_counts.size() != activities.size())
    throw std::invalid_argument("DFG boundary count widths differ from activities");
  DirectlyFollowsGraph graph;
  for (const auto& activity : activities) {
    if (graph.activity_id(activity))
      throw std::invalid_argument("DFG activity registry contains duplicate labels");
    graph.intern_activity(activity);
  }
  graph.start_activity_counts_ = start_counts;
  graph.end_activity_counts_ = end_counts;
  for (const auto& edge : edges) {
    if (edge.source >= activities.size() || edge.target >= activities.size())
      throw std::invalid_argument("DFG edge refers to an unknown activity index");
    const auto key = edge_key(edge.source, edge.target);
    if (!graph.edge_ids_.emplace(key, graph.edges_.size()).second)
      throw std::invalid_argument("DFG contains duplicate activity pairs");
    graph.edges_.push_back(edge);
  }
  return graph;
}

std::optional<std::size_t> DirectlyFollowsGraph::activity_id(
    std::string_view activity) const {
  // The key is spelled in a buffer of the thread's own (round MC: a string
  // allocated per lookup of a long name; the answer looks names up per
  // deviation, constraint and edge).
  thread_local std::string key;
  key.assign(activity);
  const auto it = activity_ids_.find(key);
  if (it == activity_ids_.end()) {
    return std::nullopt;
  }
  return it->second;
}

std::uint64_t DirectlyFollowsGraph::activity_count(
    std::string_view activity) const {
  const auto id = activity_id(activity);
  return id ? activity_counts_[*id] : 0;
}

std::uint64_t DirectlyFollowsGraph::start_activity_count(
    std::string_view activity) const {
  const auto id = activity_id(activity);
  return id ? start_activity_counts_[*id] : 0;
}

std::uint64_t DirectlyFollowsGraph::end_activity_count(
    std::string_view activity) const {
  const auto id = activity_id(activity);
  return id ? end_activity_counts_[*id] : 0;
}

std::uint64_t DirectlyFollowsGraph::rework_case_count(
    std::string_view activity) const {
  const auto id = activity_id(activity);
  return id ? rework_case_counts_[*id] : 0;
}

std::uint64_t DirectlyFollowsGraph::edge_count(
    std::string_view source,
    std::string_view target) const {
  const auto source_id = activity_id(source);
  const auto target_id = activity_id(target);
  if (!source_id || !target_id) {
    return 0;
  }

  const auto it = edge_ids_.find(edge_key(*source_id, *target_id));
  if (it == edge_ids_.end()) {
    return 0;
  }
  return edges_[it->second].count;
}

DirectlyFollowsGraph DirectlyFollowsGraph::with_edges_from(
    const std::vector<std::vector<std::string_view>>& cases, bool keep_paths) const {
  DirectlyFollowsGraph result = *this;
  result.path_variants_.clear();
  result.edges_.clear();
  result.edge_ids_.clear();
  // Counted in parts on several threads (round OA), each part's edges in the
  // order of their first appearance: added up one part after the other they are
  // in the order of one pass.
  const std::size_t parts = std::clamp<std::size_t>(cases.size() / 8192, 1, 4);
  std::vector<DirectlyFollowsGraph> counted(parts);
  detail::in_parallel_parts(parts, 1, [&](std::size_t first, std::size_t last) {
    for (std::size_t part = first; part < last; ++part)
      for (std::size_t t = cases.size() * part / parts; t < cases.size() * (part + 1) / parts; ++t) {
        std::optional<std::size_t> source;
        for (const auto& activity : cases[t]) {
          const auto target = activity_id(activity);
          if (source && target) counted[part].add_edge(*source, *target);
          source = target;
        }
      }
  });
  for (const auto& part : counted)
    for (const auto& edge : part.edges_) {
      const auto [found, inserted] = result.edge_ids_.emplace(edge_key(edge.source, edge.target), result.edges_.size());
      if (inserted) result.edges_.push_back(DirectlyFollowsEdge{edge.source, edge.target, 0});
      result.edges_[found->second].count += edge.count;
    }
  if (keep_paths) {
    // A case's steps as the bytes of their numbers name its way.
    std::unordered_map<std::string, std::size_t> known;
    std::vector<std::size_t> steps;
    for (const auto& activities : cases) {
      steps.clear();
      for (const auto& activity : activities)
        if (const auto id = activity_id(activity)) steps.push_back(*id);
      const std::string key(reinterpret_cast<const char*>(steps.data()), steps.size() * sizeof(std::size_t));
      const auto [found, inserted] = known.emplace(key, result.path_variants_.size());
      if (inserted) result.path_variants_.push_back({steps, 0});
      ++result.path_variants_[found->second].count;
    }
    std::stable_sort(result.path_variants_.begin(), result.path_variants_.end(),
                     [](const PathVariant& a, const PathVariant& b) { return a.count > b.count; });
  }
  return result;
}

DirectlyFollowsGraph DirectlyFollowsGraph::with_flow_from(
    const std::vector<std::vector<std::string_view>>& cases) const {
  DirectlyFollowsGraph result = with_edges_from(cases);
  std::fill(result.start_activity_counts_.begin(), result.start_activity_counts_.end(), 0);
  std::fill(result.end_activity_counts_.begin(), result.end_activity_counts_.end(), 0);
  for (const auto& activities : cases) {
    if (activities.empty()) continue;
    if (const auto first = activity_id(activities.front())) ++result.start_activity_counts_[*first];
    if (const auto last = activity_id(activities.back())) ++result.end_activity_counts_[*last];
  }
  return result;
}

std::size_t DirectlyFollowsGraph::intern_activity(
    const std::string& activity) {
  // Asked for every deviation of every case, nearly always of a known one: no
  // entry is made to find that out (round NX).
  if (const auto known = activity_ids_.find(activity); known != activity_ids_.end()) return known->second;
  const std::size_t id = activities_.size();
  activity_ids_.emplace(activity, id);
  activities_.push_back(activity);
  activity_counts_.push_back(0);
  start_activity_counts_.push_back(0);
  end_activity_counts_.push_back(0);
  rework_case_counts_.push_back(0);
  return id;
}

void DirectlyFollowsGraph::add_edge(std::size_t source, std::size_t target) {
  const auto key = edge_key(source, target);
  auto [it, inserted] = edge_ids_.emplace(key, edges_.size());
  if (inserted) {
    edges_.push_back(DirectlyFollowsEdge{source, target, 0});
  }
  ++edges_[it->second].count;
}

DirectlyFollowsGraph discover_directly_follows_graph(const EventLog& event_log) {
  // Round NU: the cases are counted in parts on several threads. Everything a
  // graph lists is in the order of its first appearance, so adding the parts'
  // lists up one after the other gives the order of one pass.
  constexpr std::size_t kCasesPerPart = 8192;
  const auto count_part = [&](DirectlyFollowsGraph& graph, std::size_t first, std::size_t last) {
    std::unordered_map<std::string_view, std::size_t> known;  // names lie in the log
    // A case's steps as the bytes of their numbers, and the variant they are:
    // the names are put together only for a variant not seen before.
    std::unordered_map<std::string, std::size_t> known_variants;
    std::vector<std::size_t> activity_ids;
    std::string sequence;
    for (std::size_t t = first; t < last; ++t) {
      const auto& trace = event_log.traces[t];
      if (trace.events.empty()) continue;

      activity_ids.clear();
      sequence.clear();
      for (const auto& event : trace.events) {
        const auto [found, inserted] = known.try_emplace(event.activity, graph.activities_.size());
        if (inserted) graph.intern_activity(event.activity);
        const auto activity_id = found->second;
        ++graph.activity_counts_[activity_id];
        activity_ids.push_back(activity_id);
        for (std::size_t rest = activity_id, byte = 0; byte < 4; ++byte, rest >>= 8U)
          sequence.push_back(static_cast<char>(static_cast<unsigned char>(rest & 0xFFU)));
      }

      ++graph.start_activity_counts_[activity_ids.front()];
      ++graph.end_activity_counts_[activity_ids.back()];
      const auto [variant, new_variant] = known_variants.try_emplace(sequence, graph.variants_.size());
      if (new_variant) {
        std::vector<std::string> names;
        names.reserve(trace.events.size());
        for (const auto& event : trace.events) names.push_back(event.activity);
        graph.variants_.push_back(TraceVariant{std::move(names), 0});
      }
      ++graph.variants_[variant->second].count;

      for (std::size_t i = 1; i < activity_ids.size(); ++i) {
        graph.add_edge(activity_ids[i - 1], activity_ids[i]);
      }

      // Rework: each activity that occurs more than once in this case counts
      // the case once. Sorting groups equal ids into runs to scan.
      std::sort(activity_ids.begin(), activity_ids.end());
      for (std::size_t i = 0; i < activity_ids.size();) {
        std::size_t j = i + 1;
        while (j < activity_ids.size() && activity_ids[j] == activity_ids[i]) {
          ++j;
        }
        if (j - i > 1) {
          ++graph.rework_case_counts_[activity_ids[i]];
        }
        i = j;
      }
    }
  };

  const std::size_t cases = event_log.traces.size();
  const std::size_t parts = std::clamp<std::size_t>(cases / kCasesPerPart, 1, 4);
  std::vector<DirectlyFollowsGraph> counted(parts);
  detail::in_parallel_parts(parts, 1, [&](std::size_t first, std::size_t last) {
    for (std::size_t part = first; part < last; ++part)
      count_part(counted[part], cases * part / parts, cases * (part + 1) / parts);
  });

  DirectlyFollowsGraph graph = std::move(counted.front());
  graph.variant_ids_.reserve(graph.variants_.size());
  for (std::size_t v = 0; v < graph.variants_.size(); ++v)
    graph.variant_ids_.emplace(variant_key(graph.variants_[v].activities), v);
  for (std::size_t part = 1; part < parts; ++part) {
    auto& added = counted[part];
    std::vector<std::size_t> ids;
    ids.reserve(added.activities_.size());
    for (std::size_t a = 0; a < added.activities_.size(); ++a) {
      const auto id = graph.intern_activity(added.activities_[a]);
      ids.push_back(id);
      graph.activity_counts_[id] += added.activity_counts_[a];
      graph.start_activity_counts_[id] += added.start_activity_counts_[a];
      graph.end_activity_counts_[id] += added.end_activity_counts_[a];
      graph.rework_case_counts_[id] += added.rework_case_counts_[a];
    }
    for (const auto& edge : added.edges_) {
      const auto source = ids[edge.source], target = ids[edge.target];
      const auto [found, inserted] = graph.edge_ids_.emplace(edge_key(source, target), graph.edges_.size());
      if (inserted) graph.edges_.push_back(DirectlyFollowsEdge{source, target, 0});
      graph.edges_[found->second].count += edge.count;
    }
    for (auto& variant : added.variants_) {
      const auto [found, inserted] =
          graph.variant_ids_.emplace(variant_key(variant.activities), graph.variants_.size());
      if (inserted) graph.variants_.push_back(TraceVariant{std::move(variant.activities), 0});
      graph.variants_[found->second].count += variant.count;
    }
    added = {};
  }
  return graph;
}

}  // namespace minera
