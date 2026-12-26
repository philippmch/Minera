// What the app shows of a large object-centric analysis (round MU): the
// first rows of each table instead of all of them. The whole event-object
// graph of a log of 111,000 events is 137 MB, its edge associations 75 MB.
#pragma once

#include <algorithm>
#include <array>
#include <cstddef>
#include <iterator>
#include <map>
#include <string>
#include <string_view>
#include <unordered_set>
#include <utility>
#include <vector>

#include "minera/ocel_statistics.hpp"
#include "minera/ocel_transform.hpp"

namespace minera::ocel_preview {

using Counts = std::vector<std::pair<std::string, std::size_t>>;

// Tables of at most this many rows come whole.
inline constexpr std::size_t kWholeRows = 20'000;
// Of each list of an edge's events and objects.
inline constexpr std::size_t kListed = 10;
// Round OK: of very many edges (24 object types have 26,000: 40 MB) fewer.
inline constexpr std::size_t listed_of(std::size_t edges) { return edges > 5'000 ? 3 : kListed; }

inline std::size_t total(const Counts& counts) {
  std::size_t rows = 0;
  for (const auto& [table, count] : counts) rows += count;
  return rows;
}

// Puts "preview" at the end of an answer: how many rows it has at most, and
// how many each of its tables has in full.
inline std::string with_preview(std::string json, std::size_t rows, const Counts& counts, std::string_view more = {}) {
  json.pop_back();
  json += ",\"preview\":{\"rows\":" + std::to_string(rows) + ",\"counts\":{";
  bool first = true;
  for (const auto& [table, count] : counts) {
    if (!first) json += ',';
    first = false;
    json += "\"" + table + "\":" + std::to_string(count);
  }
  json += '}';
  json += more;
  json += "}}";
  return json;
}

// Keeps the first `rows` values of a map of collections, and the keys that
// still have some.
template <typename Collections>
void keep_rows(Collections& collections, std::size_t& rows) {
  auto at = collections.begin();
  for (; at != collections.end() && rows != 0; ++at) {
    auto& values = at->second;
    if (values.size() > rows) values.erase(std::next(values.begin(), static_cast<std::ptrdiff_t>(rows)), values.end());
    rows -= values.size();
  }
  collections.erase(at, collections.end());
}

inline std::size_t rows_of(const OcelActivityAssociations& associations) { return association_pair_count(associations); }

inline std::size_t rows_of(const OcelObjectTypeActivityAssociations& associations) {
  std::size_t rows = 0;
  for (const auto& [type, activities] : associations) rows += association_pair_count(activities);
  return rows;
}

inline std::size_t rows_of(const OcelObjectsOtCount& counts) {
  std::size_t rows = 0;
  for (const auto& [event, types] : counts) rows += types.size();
  return rows;
}

inline void keep_first(OcelActivityAssociations& associations, std::size_t rows) { keep_rows(associations, rows); }
inline void keep_first(OcelObjectsOtCount& counts, std::size_t rows) { keep_rows(counts, rows); }
inline void keep_first(OcelObjectTypeActivityAssociations& associations, std::size_t rows) {
  auto type = associations.begin();
  for (; type != associations.end() && rows != 0; ++type) keep_rows(type->second, rows);
  associations.erase(type, associations.end());
}

inline std::string json_text(std::string_view text) {
  constexpr std::string_view kHex = "0123456789abcdef";
  std::string out = "\"";
  for (const char character : text) {
    const auto byte = static_cast<unsigned char>(character);
    if (byte == '"' || byte == '\\') {
      out += '\\';
      out += character;
    } else if (byte < 0x20) {
      out += "\\u00";
      out += kHex[byte >> 4];
      out += kHex[byte & 15];
    } else {
      out += character;
    }
  }
  return out += '"';
}

// How long an edge's lists are: event couples, unique objects, event objects,
// total objects, performance, performance of the event couples and of the
// total objects.
using ListSizes = std::array<std::size_t, 7>;

// The sizes of each edge's lists, in the edges' order, after the edge's object
// type and its two activities.
inline std::string list_sizes_json(const OcelEdgeAssociations& associations, const std::vector<ListSizes>& sizes) {
  std::string json = ",\"list_sizes\":[";
  auto own = sizes.begin();
  for (const auto& [type, edges] : associations)
    for (const auto& [activities, metric] : edges) {
      json += (own == sizes.begin() ? "[" : ",[") + json_text(type) + "," + json_text(activities.first) + "," + json_text(activities.second);
      for (const auto size : *own) json += "," + std::to_string(size);
      json += ']';
      ++own;
    }
  return json + "]";
}

// edge_associations for the app (round OJ): with more than kWholeRows entries
// every edge has the first listed_of(edges) of each list, and `list_sizes` how long
// they are (list_sizes_json); it is empty where the lists are whole.
OcelEdgeAssociations first_edge_associations(const Ocel& log, const OcelEdgeAssociationOptions& options,
                                             std::string& list_sizes);

// The first `rows` edges and the nodes they join; nodes alone where there
// are no edges.
inline void keep_first(OcelObjectGraph& graph, std::size_t rows) {
  if (graph.edges.size() > rows) graph.edges.resize(rows);
  std::unordered_set<std::string_view> joined;
  for (const auto& [source, target] : graph.edges) joined.insert({source, target});
  std::vector<std::string> ids;
  for (auto& id : graph.object_ids)
    if (joined.empty() ? ids.size() < rows : joined.contains(id)) ids.push_back(std::move(id));
  graph.object_ids = std::move(ids);
}

inline void keep_first(OcelHeterogeneousGraph& graph, std::size_t rows) {
  if (graph.edges.size() > rows) graph.edges.resize(rows);
  std::unordered_set<std::string_view> joined;
  for (const auto& edge : graph.edges) joined.insert({edge.source, edge.target});
  std::vector<OcelGraphNode> nodes;
  for (auto& node : graph.nodes)
    if (joined.empty() ? nodes.size() < rows : joined.contains(node.id)) nodes.push_back(std::move(node));
  graph.nodes = std::move(nodes);
}

}  // namespace minera::ocel_preview
