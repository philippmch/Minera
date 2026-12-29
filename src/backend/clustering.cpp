#include "minera/activity_alias.hpp"
#include "minera/clustering.hpp"
#include "reference_activity_selector.hpp"
#include "minera/log_to_features.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <unordered_set>
#include <iomanip>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <numeric>
#include <random>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <unordered_map>
#include <utility>
#include "full_double.hpp"
#include "parallel_parts.hpp"
#include "minera/random.hpp"

namespace minera {
namespace {
constexpr std::size_t kHardGroups = 100000;
constexpr std::size_t kHardNodes = 200000;

using Sequence = std::vector<std::string>;
struct Variant { Sequence seq; std::size_t count = 0; };
using Profile = std::vector<Variant>;

std::string json_quote(const std::string& s) {
  std::ostringstream o; o << '"';
  for (unsigned char c : s) {
    if (c == '\\' || c == '"') o << '\\' << c;
    else if (c < 0x20) o << "\\u00" << std::hex << std::setw(2)
                              << std::setfill('0') << static_cast<int>(c)
                              << std::dec << std::setfill(' ');
    else o << c;
  }
  return o << '"', o.str();
}

double levenshtein(const Sequence& a, const Sequence& b) {
  if (a.empty() && b.empty()) return 0.0;
  std::vector<std::size_t> prev(b.size() + 1), cur(b.size() + 1);
  std::iota(prev.begin(), prev.end(), 0);
  for (std::size_t i = 1; i <= a.size(); ++i) {
    cur[0] = i;
    for (std::size_t j = 1; j <= b.size(); ++j)
      cur[j] = std::min({cur[j - 1] + 1, prev[j] + 1,
                         prev[j - 1] + static_cast<std::size_t>(a[i - 1] != b[j - 1])});
    prev.swap(cur);
  }
  const auto n = std::max(a.size(), b.size());
  return n ? static_cast<double>(prev[b.size()]) / static_cast<double>(n) : 0.0;
}

using Counts = std::map<std::string, double>;

const std::string& selected_activity(const Event& event,
                                     std::string_view selector,
                                     std::string_view family) {
  if (selector.empty() || activity_alias_key(selector) ||
      selector == "concept:name") {
    return event.activity;
  }
  if (selector == "time:timestamp" || selector == "timestamp") {
    return event.timestamp;
  }
  if (selector == "org:resource" || selector == "resource") {
    return event.resource;
  }
  if (selector == "lifecycle:transition" || selector == "lifecycle") {
    return event.lifecycle;
  }
  if (const auto* value = event.attribute(selector)) return *value;
  // A CSV's own header of a selected column (its source key; round BP).
  if (const auto* value = reference_selected_field(event, selector)) return *value;
  throw std::invalid_argument(std::string(family) +
                              ": event is missing activity attribute '" +
                              std::string(selector) + "'");
}

Counts activity_counts(const Sequence& seq) {
  Counts c; for (const auto& s : seq) ++c[s]; return c;
}
Counts succession_counts(const Sequence& seq) {
  Counts c; for (std::size_t i = 1; i < seq.size(); ++i) ++c[seq[i - 1] + "\x1f" + seq[i]]; return c;
}
double cosine_distance(const Counts& a, const Counts& b,
                       bool empty_pair_is_distance = false) {
  if (a.empty() && b.empty()) return empty_pair_is_distance ? 1.0 : 0.0;
  double aa = 0, bb = 0, ab = 0;
  auto i = a.begin(), j = b.begin();
  while (i != a.end() || j != b.end()) {
    if (j == b.end() || (i != a.end() && i->first < j->first)) { aa += i->second*i->second; ++i; }
    else if (i == a.end() || j->first < i->first) { bb += j->second*j->second; ++j; }
    else { aa += i->second*i->second; bb += j->second*j->second; ab += i->second*j->second; ++i; ++j; }
  }
  if (aa == 0.0 && bb == 0.0)
    return empty_pair_is_distance ? 1.0 : 0.0;
  if (aa == 0.0 || bb == 0.0) return 1.0;
  // The reference divides by the product of the two norms; the rounding of
  // sqrt(aa) * sqrt(bb) decides near-tie merges.
  const double sim = ab / (std::sqrt(aa) * std::sqrt(bb));
  return std::clamp(1.0 - sim, 0.0, 1.0);
}

template <typename Distance>
double dmm_distance(const Profile& a, const Profile& b, Distance distance) {
  if (a.empty() || b.empty()) return a.empty() == b.empty() ? 0.0 : 1.0;

  const Profile* max_profile = &a;
  const Profile* min_profile = &b;
  if (a.size() < b.size()) {
    max_profile = &b;
    min_profile = &a;
  }

  std::vector<std::vector<double>> distances(
      max_profile->size(), std::vector<double>(min_profile->size(), 1.0));
  for (std::size_t i = 0; i < max_profile->size(); ++i) {
    for (std::size_t j = 0; j < min_profile->size(); ++j)
      distances[i][j] = distance((*max_profile)[i], (*min_profile)[j]);
  }

  std::vector<bool> matched(min_profile->size(), false);
  double sum = 0.0;
  double weight = 0.0;
  for (std::size_t i = 0; i < max_profile->size(); ++i) {
    std::size_t best_index = 0;
    double best = distances[i][0];
    for (std::size_t j = 1; j < min_profile->size(); ++j) {
      if (distances[i][j] < best) {
        best = distances[i][j];
        best_index = j;
      }
    }
    const double pair_weight =
        static_cast<double>((*max_profile)[i].count) *
        static_cast<double>((*min_profile)[best_index].count);
    if (best <= 1e-8) {
      matched[best_index] = true;
      weight += pair_weight * 2.0;
      sum += best * pair_weight * 2.0;
    } else {
      weight += pair_weight;
      sum += best * pair_weight;
    }
  }
  for (std::size_t j = 0; j < min_profile->size(); ++j) {
    if (matched[j]) continue;
    std::size_t best_index = 0;
    double best = distances[0][j];
    for (std::size_t i = 1; i < max_profile->size(); ++i) {
      if (distances[i][j] < best) {
        best = distances[i][j];
        best_index = i;
      }
    }
    const double pair_weight =
        static_cast<double>((*max_profile)[best_index].count) *
        static_cast<double>((*min_profile)[j].count);
    weight += pair_weight;
    sum += best * pair_weight;
  }
  return weight > 0.0 ? std::clamp(sum / weight, 0.0, 1.0) : 0.0;
}

Profile profile(const std::vector<const Trace*>& traces, double percent,
                std::string_view activity_attribute) {
  // Variant statistics retain first-seen order for equal frequencies.  The
  // order is observable by the minimum-matching distance when two candidates
  // have the same distance, so a lexical map iteration would change the
  // clustering tree for otherwise equivalent logs.
  std::map<Sequence, std::size_t> indices;
  Profile p;
  p.reserve(traces.size());
  for (const auto* t : traces) {
    Sequence sequence;
    sequence.reserve(t->events.size());
    for (const auto& event : t->events)
      sequence.push_back(selected_activity(event, activity_attribute,
                                            "clustering"));
    const auto [it, inserted] = indices.emplace(sequence, p.size());
    if (inserted) {
      p.push_back({std::move(sequence), 1});
    } else {
      ++p[it->second].count;
    }
  }
  std::stable_sort(p.begin(), p.end(), [](const Variant& a, const Variant& b) {
    return a.count > b.count;
  });
  if (percent >= 1.0 || p.empty()) return p;
  std::size_t total = 0, keep = 0;
  for (const auto& v : p) {
    if (static_cast<double>(total + v.count) / traces.size() > percent) break;
    total += v.count;
    ++keep;
  }
  p.resize(keep); return p;
}

double pair_distance(const Profile& a, const Profile& b,
                     TraceAttributeClusteringVariant variant, double alpha) {
  if (a.empty() || b.empty()) return a.empty() == b.empty() ? 0.0 : 1.0;
  auto vector_component = [&](const Variant& x, const Variant& y,
                              bool succession) {
    if (succession) {
      return cosine_distance(succession_counts(x.seq),
                              succession_counts(y.seq), true);
    }
    return cosine_distance(activity_counts(x.seq), activity_counts(y.seq));
  };
  auto one = [&](const Variant& x, const Variant& y) {
    if (variant == TraceAttributeClusteringVariant::kAvgLeven || variant == TraceAttributeClusteringVariant::kDmmLeven)
      return levenshtein(x.seq, y.seq);
    const auto act = vector_component(x, y, false);
    const auto suc = vector_component(x, y, true);
    return std::clamp(act * alpha + suc * (1.0 - alpha), 0.0, 1.0);
  };
  const bool dmm = variant == TraceAttributeClusteringVariant::kDmmLeven || variant == TraceAttributeClusteringVariant::kDmmVec;
  if (variant == TraceAttributeClusteringVariant::kDfg) {
    double act = 0, suc = 0; Counts ac, bc, as, bs;
    for (const auto& x : a) { for (const auto& [k,v] : activity_counts(x.seq)) ac[k] += v*x.count; for (const auto& [k,v] : succession_counts(x.seq)) as[k] += v*x.count; }
    for (const auto& x : b) { for (const auto& [k,v] : activity_counts(x.seq)) bc[k] += v*x.count; for (const auto& [k,v] : succession_counts(x.seq)) bs[k] += v*x.count; }
    act = cosine_distance(ac, bc); suc = cosine_distance(as, bs, true); return std::clamp(act*alpha + suc*(1-alpha),0.0,1.0);
  }
  if (variant == TraceAttributeClusteringVariant::kDmmVec) {
    const auto act = dmm_distance(a, b, [&](const Variant& x, const Variant& y) {
      return vector_component(x, y, false);
    });
    // The reference reports a zero succession distance when both groups list
    // the same variants, ordered by descending frequency and then descending
    // sequence (frequencies themselves are not compared), even when every
    // pair would otherwise compare two traces without successions.
    const auto listed = [](const Profile& profile) {
      std::vector<const Variant*> order;
      for (const auto& variant : profile) order.push_back(&variant);
      std::sort(order.begin(), order.end(), [](const Variant* x, const Variant* y) {
        return x->count != y->count ? x->count > y->count : x->seq > y->seq;
      });
      std::vector<Sequence> sequences;
      for (const auto* variant : order) sequences.push_back(variant->seq);
      return sequences;
    };
    const auto suc = listed(a) == listed(b)
        ? 0.0
        : dmm_distance(a, b, [&](const Variant& x, const Variant& y) {
            return vector_component(x, y, true);
          });
    return std::clamp(act * alpha + suc * (1.0 - alpha), 0.0, 1.0);
  }
  if (dmm) {
    // The directional minimum-matching distance first matches every variant
    // on the larger side to its nearest variant on the smaller side. Exact
    // matches consume that smaller-side variant and receive a doubled weight;
    // only unmatched smaller-side variants are then matched in reverse. This
    // keeps duplicate exact variants from being counted as two independent
    // penalties while preserving the reference frequency weighting.
    return dmm_distance(a, b, one);
  } else {
    double sum = 0.0;
    double weight = 0.0;
    for (const auto& x : a) for (const auto& y : b) {
      sum += one(x,y)*x.count*y.count;
      weight += static_cast<double>(x.count)*y.count;
    }
    return weight > 0 ? std::clamp(sum / weight, 0.0, 1.0) : 0.0;
  }
}

struct Cluster { std::vector<std::size_t> members; std::string name; TraceAttributeClusteringNode node; };
}

std::vector<TraceAttributeClusteringGroup> trace_attribute_clustering_groups(
    const EventLog& log, const std::string& trace_attribute) {
  if (trace_attribute.empty()) throw std::invalid_argument("clustering: trace_attribute must not be empty");
  std::map<std::string, std::size_t> indices;
  std::vector<TraceAttributeClusteringGroup> groups;
  const auto key = trace_attribute.rfind("case:", 0) == 0
      ? trace_attribute.substr(5) : trace_attribute;
  const bool case_id_selector = key == "concept:name" || key == "id" ||
                                key == "case:id" || key == "case_id";
  // Round CS: on an upload pm4py clusters convert_to_event_log's traces of
  // the frame: every trace holds every case: column, typed as the frame
  // holds it, and a group is a Python dict key named str() of its value.
  // A float column's NaN cells are distinct float objects (one group each,
  // whose sublog is that trace alone: the filter matches by identity), the
  // NaN of a text or object column is one object (one group), NaT likewise
  // (observed black-box).
  if (log.dataframe_columns && !case_id_selector) {
    const DataFrameColumn* column = nullptr;
    for (const auto& candidate : log.dataframe_columns->trace_columns)
      if (candidate.key == key) column = &candidate;
    if (!column) return groups;
    const auto view = dataframe_frame_event_log(log);
    FrameNames numbers;
    for (std::size_t i = 0; i < view.traces.size(); ++i) {
      const auto& trace = view.traces[i];
      // read_xes has no row for a trace without events.
      if (trace.events.empty()) continue;
      const EventAttribute* cell = nullptr;
      for (const auto& attribute : trace.attributes)
        if (attribute.key == key) cell = &attribute;
      if (!cell) continue;
      const auto value = frame_attribute_value(*cell);
      std::string identity, name;
      if (value.missing()) {
        name = column->type == DataFrameColumnType::kDate ? "NaT" : "nan";
        identity = column->type == DataFrameColumnType::kFloat64 ? "nan#" + std::to_string(i) : "missing";
      } else if (value.value_class == FrameValueClass::kNumber) {
        name = numbers.name(value);
        identity = "n:" + name;
      } else {
        name = value.text;
        identity = (value.value_class == FrameValueClass::kDate ? "d:" : "t:") + value.text;
      }
      const auto [it, inserted] = indices.emplace(identity, groups.size());
      if (inserted) groups.push_back({name, {}});
      groups[it->second].trace_indices.push_back(i);
    }
    return groups;
  }
  for (std::size_t i = 0; i < log.traces.size(); ++i) {
    const auto& trace = log.traces[i];
    const auto* value = case_id_selector ? &trace.case_id : trace.attribute(trace_attribute);
    if (!value) value = trace.attribute(key);
    if (!value && trace_attribute.rfind("case:", 0) != 0)
      value = trace.attribute("case:" + trace_attribute);
    if (!value) continue;
    const auto [it, inserted] = indices.emplace(*value, groups.size());
    if (inserted) groups.push_back({*value, {}});
    groups[it->second].trace_indices.push_back(i);
  }
  return groups;
}

TraceAttributeClusteringResult discover_trace_attribute_clustering(const EventLog& log, const TraceAttributeClusteringOptions& o) {
  if (o.trace_attribute.empty()) throw std::invalid_argument("clustering: trace_attribute must not be empty");
  if (!std::isfinite(o.alpha) || o.alpha < 0 || o.alpha > 1) throw std::invalid_argument("clustering: alpha must be in [0,1]");
  if (!std::isfinite(o.percent) || o.percent <= 0 || o.percent > 1) throw std::invalid_argument("clustering: percent must be in (0,1]");
  if (o.max_groups == 0 || o.max_groups > kHardGroups || o.max_output_nodes == 0 || o.max_output_nodes > kHardNodes) throw std::invalid_argument("clustering: safety bound exceeded");
  if (o.variant == TraceAttributeClusteringVariant::kDfg && !o.dfg_extension)
    throw std::invalid_argument("clustering: the reference DFG variant is not callable");
  TraceAttributeClusteringResult r; r.diagnostics.trace_count = log.traces.size();
  // Attribute values are discovered in input order.  Keep a separate lookup
  // map so grouping remains linear without imposing lexical output order.
  struct TraceGroup {
    std::string name;
    std::vector<const Trace*> traces;
  };
  std::vector<TraceGroup> groups;
  for (const auto& membership : trace_attribute_clustering_groups(log, o.trace_attribute)) {
    groups.push_back({membership.name, {}});
    for (const auto index : membership.trace_indices)
      groups.back().traces.push_back(&log.traces[index]);
  }
  if (groups.size() > o.max_groups) throw std::invalid_argument("clustering: group bound exceeded");
  r.diagnostics.group_count = groups.size();
  std::vector<std::string> names; std::vector<Profile> profiles;
  for (const auto& group : groups) {
    names.push_back(group.name);
    // The DFG distance is defined over each complete group sublog.  Its
    // reference evaluator accepts the percentage setting for API symmetry,
    // but does not use it to discard trace variants.  Keep the sampling
    // control for the other distance families only.
    profiles.push_back(profile(
        group.traces, o.variant == TraceAttributeClusteringVariant::kDfg
                          ? 1.0
                          : o.percent,
        o.activity_attribute));
    r.leaf_names.push_back(group.name);
  }
  if (groups.empty()) {
    r.tree = {"root", {}, 0.0, 0, true};
    r.diagnostics.node_count = 1;
    r.diagnostics.computed = true;
    r.diagnostics.message = log.traces.empty() ? "empty event log" : "no matching trace attribute groups";
    return r;
  }
  // The reference linkage needs at least two observations.
  if (groups.size() == 1)
    throw std::invalid_argument("clustering: at least two trace attribute groups are required");
  const std::size_t n = names.size();
  std::vector<std::vector<double>> d(n, std::vector<double>(n, 0.0));
  for (std::size_t i = 0; i < n; ++i)
    for (std::size_t j = i + 1; j < n; ++j)
      d[i][j] = d[j][i] =
          pair_distance(profiles[i], profiles[j], o.variant, o.alpha);
  for (std::size_t i = 0; i < n; ++i)
    for (std::size_t j = i + 1; j < n; ++j) r.distances.push_back(d[i][j]);
  // Average linkage by the nearest-neighbour chain, as the reference's
  // hierarchical clustering library does: the chain starts at the first
  // active cluster, a neighbour must be strictly closer to replace the
  // current one, and a merged cluster takes the larger slot. The merges are
  // then stably sorted by distance and relabelled.
  struct Merge { std::size_t left, right; double distance; };
  std::vector<Merge> merges;
  std::vector<std::size_t> size(n);
  for (std::size_t i = 0; i < n; ++i) size[i] = 1;
  std::vector<std::size_t> chain;
  for (std::size_t k = 0; k + 1 < n; ++k) {
    if (chain.empty())
      for (std::size_t i = 0; i < n; ++i)
        if (size[i]) { chain.push_back(i); break; }
    std::size_t x = 0, y = 0;
    double current = 0.0;
    while (true) {
      x = chain.back();
      bool have = chain.size() >= 2;
      y = have ? chain[chain.size() - 2] : 0;
      current = have ? d[x][y] : std::numeric_limits<double>::infinity();
      for (std::size_t i = 0; i < n; ++i) {
        if (!size[i] || i == x) continue;
        if (d[x][i] < current) { current = d[x][i]; y = i; }
      }
      if (chain.size() >= 2 && y == chain[chain.size() - 2]) break;
      chain.push_back(y);
    }
    chain.resize(chain.size() - 2);
    if (x > y) std::swap(x, y);
    const double nx = static_cast<double>(size[x]);
    const double ny = static_cast<double>(size[y]);
    merges.push_back({x, y, current});
    size[y] += size[x];
    size[x] = 0;
    for (std::size_t i = 0; i < n; ++i) {
      if (!size[i] || i == y) continue;
      d[i][y] = d[y][i] = (nx * d[i][x] + ny * d[i][y]) / (nx + ny);
    }
  }
  std::stable_sort(merges.begin(), merges.end(), [](const Merge& a, const Merge& b) {
    return a.distance < b.distance;
  });
  std::vector<std::size_t> parent(2 * n - 1);
  for (std::size_t i = 0; i < parent.size(); ++i) parent[i] = i;
  const std::function<std::size_t(std::size_t)> find = [&](std::size_t v) {
    while (parent[v] != v) v = parent[v] = parent[parent[v]];
    return v;
  };
  std::vector<Cluster> cs(2 * n - 1);
  for (std::size_t i = 0; i < n; ++i) {
    cs[i].members = {i};
    cs[i].name = names[i];
    cs[i].node = {names[i], {}, 0.0, groups[i].traces.size(), true, i};
  }
  std::size_t node_count = n;
  for (std::size_t k = 0; k < merges.size(); ++k) {
    auto a = find(merges[k].left), b = find(merges[k].right);
    if (a > b) std::swap(a, b);
    const auto label = n + k;
    parent[a] = parent[b] = label;
    Cluster merged;
    merged.members = cs[a].members;
    merged.members.insert(merged.members.end(), cs[b].members.begin(),
                          cs[b].members.end());
    std::sort(merged.members.begin(), merged.members.end());
    std::vector<std::string> member_names;
    member_names.reserve(merged.members.size());
    for (const auto member : merged.members) member_names.push_back(names[member]);
    std::sort(member_names.begin(), member_names.end());
    merged.name = std::accumulate(
        member_names.begin(), member_names.end(), std::string{},
        [](std::string joined, const std::string& name) {
          if (!joined.empty()) joined.push_back('-');
          joined += name;
          return joined;
        });
    merged.node.name = merged.name;
    merged.node.distance = merges[k].distance;
    merged.node.size = cs[a].node.size + cs[b].node.size;
    merged.node.children = {std::move(cs[a].node), std::move(cs[b].node)};
    merged.node.leaf = false;
    cs[label] = std::move(merged);
    if (++node_count > o.max_output_nodes) {
      r.diagnostics.output_truncated = true;
      throw std::invalid_argument("clustering: output node bound exceeded");
    }
  }
  r.tree = std::move(cs.back().node);
  // Leaves are listed left to right through the final tree.
  r.leaf_names.clear();
  const std::function<void(const TraceAttributeClusteringNode&)> collect =
      [&](const TraceAttributeClusteringNode& node) {
        if (node.children.empty()) r.leaf_names.push_back(node.name);
        for (const auto& child : node.children) collect(child);
      };
  collect(r.tree);
  if (!r.tree.leaf) r.tree.name = "root";
  r.diagnostics.node_count = node_count;
  r.diagnostics.computed = true;
  r.diagnostics.message = "ok";
  return r;
}

std::string trace_attribute_clustering_json(const TraceAttributeClusteringResult& r) {
  std::vector<std::string> leaves;
  std::size_t node_count = 0;
  const bool empty_root = r.diagnostics.group_count == 0 && r.leaf_names.empty() &&
      r.tree.leaf && r.tree.size == 0 && r.tree.children.empty();
  std::function<void(const TraceAttributeClusteringNode&)> validate = [&](const auto& node) {
    ++node_count;
    if (!std::isfinite(node.distance) || node.distance < 0.0)
      throw std::invalid_argument("clustering: malformed result node");
    if (node.leaf) {
      if (!node.children.empty() || (node.size == 0 && !empty_root))
        throw std::invalid_argument("clustering: malformed result leaf");
      if (!empty_root) leaves.push_back(node.name);
    } else if (node.children.empty()) {
      throw std::invalid_argument("clustering: internal result node has no children");
    }
    for (const auto& child : node.children) validate(child);
  };
  validate(r.tree);
  auto listed = r.leaf_names;
  std::sort(listed.begin(), listed.end());
  std::sort(leaves.begin(), leaves.end());
  if (leaves != listed ||
      r.diagnostics.group_count != r.leaf_names.size() ||
      r.diagnostics.node_count != node_count)
    throw std::invalid_argument("clustering: inconsistent result diagnostics");
  std::function<void(std::ostringstream&, const TraceAttributeClusteringNode&)> emit = [&](auto& o, const auto& n){ o << "{\"name\":" << json_quote(n.name) << ",\"distance\":" << std::setprecision(17) << n.distance << ",\"size\":" << n.size << ",\"leaf\":" << (n.leaf?"true":"false") << ",\"children\":["; for(std::size_t i=0;i<n.children.size();++i){if(i)o<<',';emit(o,n.children[i]);} o << "]}"; };
  std::ostringstream out;
  out << "{\"family\":\"TRACE_ATTRIBUTE_CLUSTERING\",\"tree\":";
  emit(out, r.tree);
  out << ",\"leaf_names\":[";
  for (std::size_t i = 0; i < r.leaf_names.size(); ++i) {
    if (i) out << ',';
    out << json_quote(r.leaf_names[i]);
  }
  out << "],\"diagnostics\":{\"computed\":"
      << (r.diagnostics.computed ? "true" : "false")
      << ",\"output_truncated\":"
      << (r.diagnostics.output_truncated ? "true" : "false")
      << ",\"trace_count\":" << r.diagnostics.trace_count
      << ",\"group_count\":" << r.diagnostics.group_count
      << ",\"node_count\":" << r.diagnostics.node_count
      << ",\"message\":" << json_quote(r.diagnostics.message) << "}}";
  return out.str();
}

namespace {

const EventAttribute* profile_event_attribute(const Event& event,
                                              const std::string& key) {
  for (const auto& attribute : event.attributes)
    if (!attribute.is_null && attribute.key == key) return &attribute;
  return nullptr;
}

const EventAttribute* profile_trace_attribute(const Trace& trace,
                                              const std::string& key) {
  for (const auto& attribute : trace.attributes)
    if (!attribute.is_null && attribute.key == key) return &attribute;
  return nullptr;
}

bool profile_numeric_kind(AttributeKind kind) {
  return kind == AttributeKind::kInt || kind == AttributeKind::kFloat ||
         kind == AttributeKind::kBoolean;
}

double profile_number(const std::string& value, const std::string& key) {
  try {
    std::size_t end = 0;
    const double number = ::minera::detail::stod(value, &end);
    if (end != value.size() || !std::isfinite(number)) throw std::invalid_argument("bad");
    return number;
  } catch (...) {
    if (value == "true" || value == "TRUE" || value == "True") return 1.0;
    if (value == "false" || value == "FALSE" || value == "False") return 0.0;
    throw std::invalid_argument("profile clustering: invalid numeric attribute " + key);
  }
}

void validate_profile_names(const std::vector<std::string>& names,
                            const char* kind) {
  std::set<std::string> seen;
  for (const auto& name : names) {
    if (name.empty() || !seen.insert(name).second)
      throw std::invalid_argument(std::string("profile clustering: invalid ") + kind);
  }
}

struct ProfileRows {
  std::vector<std::string> names;
  std::vector<std::vector<double>> rows;
};

ProfileRows profile_rows(const EventLog& log,
                         const ProfileClusteringOptions& options) {
  const std::string activity_key = options.activity_attribute.empty()
                                       ? "concept:name"
                                       : options.activity_attribute;
  std::set<std::string> trace_keys, event_keys;
  std::map<std::string, AttributeKind> trace_kinds, event_kinds;
  for (const auto& trace : log.traces) {
    for (const auto& attribute : trace.attributes) {
      if (attribute.is_null) continue;
      trace_keys.insert(attribute.key);
      trace_kinds.emplace(attribute.key, attribute.kind);
    }
    for (const auto& event : trace.events) {
      for (const auto& attribute : event.attributes) {
        if (attribute.is_null) continue;
        event_keys.insert(attribute.key);
        event_kinds.emplace(attribute.key, attribute.kind);
      }
    }
  }
  const auto complete_trace = [&](const std::string& key) {
    return std::all_of(log.traces.begin(), log.traces.end(), [&](const auto& trace) {
      return profile_trace_attribute(trace, key) != nullptr;
    });
  };
  const auto complete_event = [&](const std::string& key) {
    return std::all_of(log.traces.begin(), log.traces.end(), [&](const auto& trace) {
      return std::any_of(trace.events.begin(), trace.events.end(), [&](const auto& event) {
        return profile_event_attribute(event, key) != nullptr;
      });
    });
  };
  const auto distinct_trace = [&](const std::string& key) {
    std::set<std::string> values;
    for (const auto& trace : log.traces) {
      const auto* attribute = profile_trace_attribute(trace, key);
      values.insert(attribute ? attribute->value : "UNDEFINED");
    }
    return values;
  };
  const auto distinct_event = [&](const std::string& key) {
    std::set<std::string> values;
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events)
        if (const auto* attribute = profile_event_attribute(event, key))
          values.insert(attribute->value);
    return values;
  };

  auto trace_strings = options.trace_string_attributes;
  auto event_strings = options.event_string_attributes;
  auto trace_numbers = options.trace_numeric_attributes;
  auto event_numbers = options.event_numeric_attributes;
  if (trace_strings.empty() && trace_numbers.empty()) {
    for (const auto& key : trace_keys) {
      if (!complete_trace(key)) continue;
      const auto kind = trace_kinds.at(key);
      if (!profile_numeric_kind(kind) && distinct_trace(key).size() < 12.5)
        trace_strings.push_back(key);
    }
    for (const auto& key : trace_keys) {
      if (!complete_trace(key)) continue;
      if (profile_numeric_kind(trace_kinds.at(key))) trace_numbers.push_back(key);
    }
  }
  if (event_strings.empty() && event_numbers.empty()) {
    for (const auto& key : event_keys) {
      if (!complete_event(key)) continue;
      const auto kind = event_kinds.at(key);
      if (!profile_numeric_kind(kind) && distinct_event(key).size() < 12.5)
        event_strings.push_back(key);
    }
    for (const auto& key : event_keys) {
      if (!complete_event(key)) continue;
      if (profile_numeric_kind(event_kinds.at(key))) event_numbers.push_back(key);
    }
  }
  std::sort(trace_strings.begin(), trace_strings.end());
  std::sort(event_strings.begin(), event_strings.end());
  std::sort(trace_numbers.begin(), trace_numbers.end());
  std::sort(event_numbers.begin(), event_numbers.end());
  validate_profile_names(trace_strings, "trace string attributes");
  validate_profile_names(event_strings, "event string attributes");
  validate_profile_names(trace_numbers, "trace numeric attributes");
  validate_profile_names(event_numbers, "event numeric attributes");

  std::set<std::string> names;
  if (options.include_activity_representation) {
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events)
        names.insert("event:" + activity_key + "@" +
                     selected_activity(event, activity_key, "profile clustering"));
    if (std::any_of(log.traces.begin(), log.traces.end(),
                    [](const auto& trace) { return trace.events.empty(); }))
      names.insert("event:" + activity_key + "@UNDEFINED");
  }
  for (const auto& key : trace_strings)
    for (const auto& value : distinct_trace(key))
      names.insert("trace:" + key + "@" + value);
  for (const auto& key : event_strings) {
    for (const auto& value : distinct_event(key))
      names.insert("event:" + key + "@" + value);
    if (std::any_of(log.traces.begin(), log.traces.end(), [&](const auto& trace) {
          return std::none_of(trace.events.begin(), trace.events.end(), [&](const auto& event) {
            return profile_event_attribute(event, key) != nullptr;
          });
        }))
      names.insert("event:" + key + "@UNDEFINED");
  }
  std::vector<std::string> ordered_names;
  for (const auto& key : trace_strings)
    for (const auto& value : distinct_trace(key))
      ordered_names.push_back("trace:" + key + "@" + value);
  for (const auto& key : event_strings) {
    if (options.include_activity_representation && key == activity_key)
      continue;
    for (const auto& value : distinct_event(key))
      ordered_names.push_back("event:" + key + "@" + value);
  }
  for (const auto& key : trace_numbers) ordered_names.push_back("trace:" + key);
  for (const auto& key : event_numbers) ordered_names.push_back("event:" + key);
  if (options.include_activity_representation) {
    std::set<std::string> activity_names;
    for (const auto& name : names)
      if (name.rfind("event:" + activity_key + "@", 0) == 0)
        activity_names.insert(name);
    const auto numeric_begin = ordered_names.begin() +
                               static_cast<std::ptrdiff_t>(
                                   ordered_names.size() - trace_numbers.size() -
                                   event_numbers.size());
    ordered_names.insert(numeric_begin, activity_names.begin(), activity_names.end());
  }
  if (options.include_succession_representation) {
    std::set<std::string> successions;
    for (const auto& trace : log.traces) {
      if (trace.events.size() < 2) {
        successions.insert("succession:" + activity_key + "@UNDEFINED");
        continue;
      }
      for (std::size_t i = 1; i < trace.events.size(); ++i)
        successions.insert(
            "succession:" + activity_key + "@" +
            selected_activity(trace.events[i - 1], activity_key,
                              "profile clustering") +
            "#" + selected_activity(trace.events[i], activity_key,
                                     "profile clustering"));
    }
    ordered_names.insert(ordered_names.end(), successions.begin(), successions.end());
  }
  if (!options.feature_names.empty()) {
    validate_profile_names(options.feature_names, "feature names");
    ordered_names = options.feature_names;
  }
  if (ordered_names.size() > options.max_features)
    throw std::invalid_argument("profile clustering: feature bound exceeded");
  std::unordered_map<std::string, std::size_t> index;
  for (std::size_t i = 0; i < ordered_names.size(); ++i) index[ordered_names[i]] = i;
  ProfileRows result;
  result.names = ordered_names;
  result.rows.reserve(log.traces.size());
  const auto set = [&](std::vector<double>& row, const std::string& name, double value) {
    const auto it = index.find(name);
    if (it != index.end()) row[it->second] = value;
  };
  for (const auto& trace : log.traces) {
    std::vector<double> row(ordered_names.size(), 0.0);
    for (const auto& key : trace_strings) {
      const auto* attribute = profile_trace_attribute(trace, key);
      set(row, "trace:" + key + "@" + (attribute ? attribute->value : "UNDEFINED"), 1.0);
    }
    for (const auto& key : event_strings) {
      bool found = false;
      for (const auto& event : trace.events)
        if (const auto* attribute = profile_event_attribute(event, key)) {
          set(row, "event:" + key + "@" + attribute->value, 1.0);
          found = true;
        }
      if (!found) set(row, "event:" + key + "@UNDEFINED", 1.0);
    }
    for (const auto& key : trace_numbers) {
      const auto* attribute = profile_trace_attribute(trace, key);
      if (!attribute) throw std::invalid_argument("profile clustering: missing numeric trace attribute " + key);
      set(row, "trace:" + key, profile_number(attribute->value, key));
    }
    for (const auto& key : event_numbers) {
      const EventAttribute* last = nullptr;
      for (const auto& event : trace.events)
        if (const auto* attribute = profile_event_attribute(event, key)) last = attribute;
      if (!last) throw std::invalid_argument("profile clustering: missing numeric event attribute " + key);
      set(row, "event:" + key, profile_number(last->value, key));
    }
    if (options.include_activity_representation) {
      if (trace.events.empty())
        set(row, "event:" + activity_key + "@UNDEFINED", 1.0);
      for (const auto& event : trace.events)
        set(row, "event:" + activity_key + "@" +
                     selected_activity(event, activity_key,
                                       "profile clustering"),
            1.0);
    }
    if (options.include_succession_representation) {
      if (trace.events.size() < 2)
        set(row, "succession:" + activity_key + "@UNDEFINED", 1.0);
      for (std::size_t i = 1; i < trace.events.size(); ++i)
        set(row, "succession:" + activity_key + "@" +
                     selected_activity(trace.events[i - 1], activity_key,
                                       "profile clustering") +
                     "#" + selected_activity(trace.events[i], activity_key,
                                              "profile clustering"),
            1.0);
    }
    result.rows.push_back(std::move(row));
  }
  return result;
}

double profile_squared_distance(const std::vector<double>& left,
                                const std::vector<double>& right) {
  double result = 0.0;
  for (std::size_t i = 0; i < left.size(); ++i) {
    const double difference = left[i] - right[i];
    result += difference * difference;
  }
  return result;
}

std::uint64_t profile_splitmix64(std::uint64_t& state) {
  state += 0x9e3779b97f4a7c15ULL;
  std::uint64_t value = state;
  value = (value ^ (value >> 30)) * 0xbf58476d1ce4e5b9ULL;
  value = (value ^ (value >> 27)) * 0x94d049bb133111ebULL;
  return value ^ (value >> 31);
}

double profile_uniform01(std::uint64_t& state) {
  constexpr double denominator = 9007199254740992.0;
  return (static_cast<double>(profile_splitmix64(state) >> 11) + 0.5) /
         denominator;
}

std::vector<std::size_t> profile_kmeans_plus_plus(
    const std::vector<std::vector<double>>& rows, std::size_t cluster_count,
    std::uint64_t seed) {
  std::vector<std::size_t> centers(cluster_count, 0);
  std::uint64_t random_state = seed;
  centers[0] = std::min(
      rows.size() - 1,
      static_cast<std::size_t>(profile_uniform01(random_state) * rows.size()));

  std::vector<double> nearest(rows.size(), std::numeric_limits<double>::infinity());
  for (std::size_t center = 1; center < cluster_count; ++center) {
    double potential = 0.0;
    for (std::size_t row = 0; row < rows.size(); ++row) {
      nearest[row] = std::min(
          nearest[row], profile_squared_distance(rows[row], rows[centers[center - 1]]));
      potential += nearest[row];
    }

    if (!(potential > 0.0) || !std::isfinite(potential)) {
      std::set<std::size_t> selected(centers.begin(), centers.begin() +
                                                   static_cast<std::ptrdiff_t>(center));
      auto candidate = std::size_t{0};
      while (candidate < rows.size() && selected.contains(candidate)) ++candidate;
      centers[center] = candidate < rows.size() ? candidate : centers[center - 1];
      continue;
    }

    const double target = profile_uniform01(random_state) * potential;
    double cumulative = 0.0;
    std::size_t selected = rows.size() - 1;
    for (std::size_t row = 0; row < rows.size(); ++row) {
      cumulative += nearest[row];
      if (target < cumulative) {
        selected = row;
        break;
      }
    }
    centers[center] = selected;
  }
  return centers;
}

}  // namespace

ProfileClusteringResult discover_profile_clustering(
    const EventLog& log, const ProfileClusteringOptions& options) {
  if (options.variant != ProfileClusteringVariant::kSklearnProfiles)
    throw std::invalid_argument("profile clustering: unsupported variant");
  if (options.cluster_count == 0 || options.max_iterations == 0 ||
      options.max_traces == 0 || options.max_features == 0)
    throw std::invalid_argument("profile clustering: bounds must be positive");
  if (!std::isfinite(options.tolerance) || options.tolerance < 0.0)
    throw std::invalid_argument("profile clustering: tolerance must be finite and non-negative");
  if (log.traces.size() > options.max_traces)
    throw std::invalid_argument("profile clustering: trace bound exceeded");
  ProfileClusteringResult result;
  result.variant = options.variant;
  result.diagnostics.trace_count = log.traces.size();
  if (log.traces.empty()) {
    result.diagnostics.computed = true;
    result.diagnostics.message = "empty event log";
    return result;
  }
  if (options.cluster_count > log.traces.size())
    throw std::invalid_argument("profile clustering: cluster_count exceeds trace count");
  const auto features = profile_rows(log, options);
  result.feature_names = features.names;
  result.diagnostics.feature_count = features.names.size();
  result.diagnostics.cluster_count = options.cluster_count;
  if (features.names.empty())
    throw std::invalid_argument("profile clustering: feature representation is empty");
  const std::size_t k = options.cluster_count;
  result.centroids.assign(k, std::vector<double>(features.names.size(), 0.0));
  const auto centers = profile_kmeans_plus_plus(features.rows, k, options.seed);
  for (std::size_t c = 0; c < k; ++c) result.centroids[c] = features.rows[centers[c]];
  result.labels.assign(features.rows.size(), 0);
  for (std::size_t iteration = 0; iteration < options.max_iterations; ++iteration) {
    bool labels_changed = false;
    for (std::size_t row = 0; row < features.rows.size(); ++row) {
      int best = 0;
      double distance = profile_squared_distance(features.rows[row], result.centroids[0]);
      for (std::size_t c = 1; c < k; ++c) {
        const double candidate = profile_squared_distance(features.rows[row], result.centroids[c]);
        if (candidate < distance - 1e-12) {
          distance = candidate;
          best = static_cast<int>(c);
        }
      }
      if (result.labels[row] != best) labels_changed = true;
      result.labels[row] = best;
    }
    std::vector<std::vector<double>> sums(k, std::vector<double>(features.names.size(), 0.0));
    std::vector<std::size_t> counts(k, 0);
    for (std::size_t row = 0; row < features.rows.size(); ++row) {
      const std::size_t cluster = static_cast<std::size_t>(result.labels[row]);
      ++counts[cluster];
      for (std::size_t feature = 0; feature < features.names.size(); ++feature)
        sums[cluster][feature] += features.rows[row][feature];
    }
    double shift = 0.0;
    for (std::size_t c = 0; c < k; ++c) {
      if (counts[c] == 0) continue;
      for (std::size_t feature = 0; feature < features.names.size(); ++feature)
        sums[c][feature] /= static_cast<double>(counts[c]);
      shift = std::max(shift, profile_squared_distance(result.centroids[c], sums[c]));
    }
    result.centroids = std::move(sums);
    result.diagnostics.iterations = iteration + 1;
    if (!labels_changed || shift <= options.tolerance * options.tolerance) {
      result.diagnostics.converged = true;
      break;
    }
  }
  result.clusters.clear();
  result.clusters.resize(k);
  for (std::size_t row = 0; row < result.labels.size(); ++row) {
    result.clusters[static_cast<std::size_t>(result.labels[row])].push_back(row);
  }
  result.inertia = 0.0;
  for (std::size_t row = 0; row < features.rows.size(); ++row)
    result.inertia += profile_squared_distance(
        features.rows[row], result.centroids[static_cast<std::size_t>(result.labels[row])]);
  result.diagnostics.computed = true;
  result.diagnostics.message = result.diagnostics.converged ? "converged" : "iteration limit";
  return result;
}

namespace {

std::string profile_clustering_text(const ProfileClusteringResult& result, bool packed) {
  if (result.variant != ProfileClusteringVariant::kSklearnProfiles)
    throw std::invalid_argument("profile clustering: unsupported result variant");
  const auto rows = result.labels.size();
  const auto dimensions = result.feature_names.size();
  if (!std::isfinite(result.inertia) || result.inertia < 0.0 ||
      result.centroids.size() != result.clusters.size() ||
      result.diagnostics.trace_count != rows ||
      result.diagnostics.feature_count != dimensions ||
      result.diagnostics.cluster_count != result.clusters.size())
    throw std::invalid_argument("profile clustering: inconsistent result diagnostics");
  std::vector<bool> seen(rows, false);
  for (std::size_t cluster = 0; cluster < result.clusters.size(); ++cluster) {
    if (result.centroids[cluster].size() != dimensions ||
        !std::all_of(result.centroids[cluster].begin(), result.centroids[cluster].end(),
                     [](double value) { return std::isfinite(value); }))
      throw std::invalid_argument("profile clustering: malformed centroid");
    for (const auto row : result.clusters[cluster]) {
      if (row >= rows || seen[row] || result.labels[row] != static_cast<int>(cluster))
        throw std::invalid_argument("profile clustering: invalid cluster partition");
      seen[row] = true;
    }
  }
  if (!std::all_of(seen.begin(), seen.end(), [](bool value) { return value; }))
    throw std::invalid_argument("profile clustering: incomplete cluster partition");
  std::ostringstream out;
  const std::string variant = "sklearn_profiles";
  out << "{\"family\":\"PROFILE_CLUSTERING\",\"variant\":";
  if (packed) {
    if (result.clusters.size() > kGroupLetters.size())
      throw std::invalid_argument("profile clustering: too many groups for one letter each");
    std::string letters(rows, ' ');
    std::ranges::transform(result.labels, letters.begin(), [](int label) { return kGroupLetters[static_cast<std::size_t>(label)]; });
    out << json_quote(variant) << ",\"group_letters\":\"" << letters;
    out << "\",\"feature_names\":[";
  } else {
    out << json_quote(variant) << ",\"labels\":[";
    for (std::size_t i = 0; i < result.labels.size(); ++i) {
      if (i != 0) out << ',';
      out << result.labels[i];
    }
    out << "],\"clusters\":[";
    for (std::size_t cluster = 0; cluster < result.clusters.size(); ++cluster) {
      if (cluster != 0) out << ',';
      out << '[';
      for (std::size_t i = 0; i < result.clusters[cluster].size(); ++i) {
        if (i != 0) out << ',';
        out << result.clusters[cluster][i];
      }
      out << ']';
    }
    out << "],\"feature_names\":[";
  }
  for (std::size_t i = 0; i < result.feature_names.size(); ++i) {
    if (i != 0) out << ',';
    out << json_quote(result.feature_names[i]);
  }
  out << "],\"inertia\":" << std::setprecision(17) << result.inertia
      << ",\"diagnostics\":{\"computed\":"
      << (result.diagnostics.computed ? "true" : "false")
      << ",\"converged\":" << (result.diagnostics.converged ? "true" : "false")
      << ",\"trace_count\":" << result.diagnostics.trace_count
      << ",\"feature_count\":" << result.diagnostics.feature_count
      << ",\"cluster_count\":" << result.diagnostics.cluster_count
      << ",\"iterations\":" << result.diagnostics.iterations
      << ",\"message\":" << json_quote(result.diagnostics.message) << "}}";
  return out.str();
}

}  // namespace

std::string profile_clustering_json(const ProfileClusteringResult& result) {
  return profile_clustering_text(result, false);
}

std::string packed_profile_clustering_json(const ProfileClusteringResult& result) {
  return profile_clustering_text(result, true);
}

namespace {

double dot(const std::vector<double>& a, const std::vector<double>& b) {
  double sum = 0.0;
  for (std::size_t k = 0; k < a.size(); ++k) sum += a[k] * b[k];
  return sum;
}

// Rows are worked on up to four threads where each row's value is its own
// (the same numbers in any order); sums over the rows run in row order for
// each feature on its own, so there the features are shared out.
constexpr std::size_t kRowsPerThread = 8192;

template <typename Part>
void by_features(std::size_t rows, std::size_t features, const Part& part) {
  detail::in_parallel_parts(features, rows * features >= (std::size_t{1} << 20) ? 1 : features, part);
}

// `add(sum, feature, value)` for every row in order, where a row's sums, one
// for each feature, begin at sums_of(row).
template <typename SumsOf, typename Add>
void over_rows(const PackedFeatureRows& rows, const SumsOf& sums_of, const Add& add) {
  by_features(rows.rows, rows.features, [&](std::size_t from, std::size_t to) {
    const auto& wide = rows.wide;
    const auto wide_from = static_cast<std::size_t>(std::lower_bound(wide.begin(), wide.end(), from) - wide.begin());
    const auto wide_to = static_cast<std::size_t>(std::lower_bound(wide.begin(), wide.end(), to) - wide.begin());
    for (std::size_t i = 0; i < rows.rows; ++i) {
      double* const sum = sums_of(i);
      const auto* const code = rows.codes_of(i);
      const auto* const number = rows.wide_of(i);
      std::size_t j = from;
      for (std::size_t w = wide_from; w <= wide_to; ++w) {
        const std::size_t until = w < wide_to ? wide[w] : to;
        for (; j < until; ++j) add(sum[j], j, rows.values[2 * j + code[j]]);
        if (w < wide_to) {
          add(sum[j], j, number[w]);
          ++j;
        }
      }
    }
  });
}

std::vector<double> feature_means(const PackedFeatureRows& rows) {
  std::vector<double> mean(rows.features, 0.0);
  over_rows(rows, [&](std::size_t) { return mean.data(); },
            [](double& sum, std::size_t, double value) { sum += value; });
  for (auto& value : mean) value /= static_cast<double>(rows.rows);
  return mean;
}

bool same_rows(const PackedFeatureRows& rows, std::size_t a, std::size_t b) {
  return std::equal(rows.codes_of(a), rows.codes_of(a) + rows.features, rows.codes_of(b)) &&
         std::equal(rows.wide_of(a), rows.wide_of(a) + rows.wide.size(), rows.wide_of(b));
}

// `take(row, sum)` for the rows [first, last), where a row's sum adds up, in
// feature order, `terms` of its code for a feature of two values and
// `wide_term(w, value)` for the w-th wide one. Four rows go side by side: the
// additions of one row wait for each other, those of four do not.
template <typename WideTerm, typename Take>
void row_sums(const PackedFeatureRows& rows, const std::vector<double>& terms, std::size_t first, std::size_t last,
              const WideTerm& wide_term, const Take& take) {
  constexpr std::size_t kTogether = 4;
  const double* const term = terms.data();
  for (std::size_t i = first; i < last; i += kTogether) {
    // The last rows go beside copies of the last one.
    const std::uint8_t* code[kTogether];
    const double* cell[kTogether];
    for (std::size_t r = 0; r < kTogether; ++r) {
      code[r] = rows.codes_of(std::min(i + r, last - 1));
      cell[r] = rows.wide_of(std::min(i + r, last - 1));
    }
    double s0 = 0.0, s1 = 0.0, s2 = 0.0, s3 = 0.0;
    const auto narrow = [&](std::size_t from, std::size_t to) {
      for (std::size_t j = from; j < to; ++j) {
        const double* const both = term + 2 * j;
        s0 += both[code[0][j]];
        s1 += both[code[1][j]];
        s2 += both[code[2][j]];
        s3 += both[code[3][j]];
      }
    };
    std::size_t from = 0;
    for (std::size_t w = 0; w < rows.wide.size(); ++w) {
      narrow(from, rows.wide[w]);
      s0 += wide_term(w, cell[0][w]);
      s1 += wide_term(w, cell[1][w]);
      s2 += wide_term(w, cell[2][w]);
      s3 += wide_term(w, cell[3][w]);
      from = rows.wide[w] + 1;
    }
    narrow(from, rows.features);
    const double sums[kTogether] = {s0, s1, s2, s3};
    for (std::size_t r = 0; r < kTogether && i + r < last; ++r) take(i + r, sums[r]);
  }
}

// `take(row, dot(a, row))` for the rows [first, last); `terms` are a's
// products with the two values of each feature (see products_of).
template <typename Take>
void dots(const PackedFeatureRows& rows, const std::vector<double>& a, const std::vector<double>& terms,
          std::size_t first, std::size_t last, const Take& take) {
  row_sums(rows, terms, first, last,
           [&](std::size_t w, double value) { return a[rows.wide[w]] * value; }, take);
}

std::vector<double> products_of(const PackedFeatureRows& rows, const std::vector<double>& a) {
  std::vector<double> terms(2 * rows.features);
  for (std::size_t j = 0; j < 2 * rows.features; ++j) terms[j] = a[j / 2] * rows.values[j];
  return terms;
}

ReferenceKMeansResult packed_kmeans_labels(const PackedFeatureRows& given,
                                           const ReferenceProfileClusteringOptions& options) {
  ReferenceKMeansResult result;
  // Decisions closer than this to a tie depend on the reference's BLAS
  // rounding rather than on the data.
  const auto near = [](double a, double b) {
    return std::fabs(a - b) <= 1e-9 * (1.0 + std::max(std::fabs(a), std::fabs(b)));
  };
  const std::size_t n = given.rows, k = options.cluster_count;
  if (k == 0) throw std::invalid_argument("k-means: cluster_count must be positive");
  if (n < k) throw std::invalid_argument("k-means: fewer samples than clusters");
  const std::size_t d = given.features;

  // Centre the features, then derive the tolerance from their variances.
  PackedFeatureRows rows = given;
  const auto mean = feature_means(given);
  for (std::size_t j = 0; j < 2 * d; ++j) rows.values[j] -= mean[j / 2];
  for (std::size_t at = 0; at < rows.wide_values.size(); ++at) rows.wide_values[at] -= mean[rows.wide[at % rows.wide.size()]];
  const auto centres_of = feature_means(rows);
  std::vector<double> squares_of(d, 0.0);
  over_rows(rows, [&](std::size_t) { return squares_of.data(); }, [&](double& sum, std::size_t j, double value) {
    sum += (value - centres_of[j]) * (value - centres_of[j]);
  });
  double variance_sum = 0.0;
  for (std::size_t j = 0; j < d; ++j) variance_sum += squares_of[j] / static_cast<double>(n);
  const double tolerance = d ? variance_sum / static_cast<double>(d) * options.tolerance : 0.0;

  std::vector<double> norms(n), squares(2 * d);
  for (std::size_t j = 0; j < 2 * d; ++j) squares[j] = rows.values[j] * rows.values[j];
  detail::in_parallel_parts(n, kRowsPerThread, [&](std::size_t first, std::size_t last) {
    row_sums(rows, squares, first, last, [](std::size_t, double value) { return value * value; },
             [&](std::size_t i, double sum) { norms[i] = sum; });
  });
  const auto squared_distances = [&](std::size_t centre) {
    std::vector<double> out(n);
    const auto own = rows.row(centre);
    const auto terms = products_of(rows, own);
    detail::in_parallel_parts(n, kRowsPerThread, [&](std::size_t first, std::size_t last) {
      dots(rows, own, terms, first, last, [&](std::size_t i, double product) {
        out[i] = std::max(-2.0 * product + norms[centre] + norms[i], 0.0);
      });
    });
    return out;
  };

  // k-means++ seeding.
  rng::NumpyRandomState engine(options.seed);
  std::vector<double> cdf(n);
  double running = 0.0;
  for (std::size_t i = 0; i < n; ++i) cdf[i] = running += 1.0 / static_cast<double>(n);
  for (auto& value : cdf) value /= cdf.back();
  const double first = engine.random_sample();
  if (near(first * static_cast<double>(n), std::round(first * static_cast<double>(n))))
    result.tie_dependent = true;
  const auto first_centre = static_cast<std::size_t>(
      std::upper_bound(cdf.begin(), cdf.end(), first) - cdf.begin());
  std::vector<std::vector<double>> centres{rows.row(std::min(first_centre, n - 1))};
  auto closest = squared_distances(std::min(first_centre, n - 1));
  double potential = std::accumulate(closest.begin(), closest.end(), 0.0);
  const auto trials = 2 + static_cast<std::size_t>(std::log(static_cast<double>(k)));
  for (std::size_t c = 1; c < k; ++c) {
    std::vector<double> draws(trials);
    for (auto& draw : draws) draw = engine.random_sample() * potential;
    std::vector<double> cumulative(n);
    running = 0.0;
    for (std::size_t i = 0; i < n; ++i) cumulative[i] = running += closest[i];
    std::optional<double> best_potential;
    std::size_t best_centre = 0;
    std::vector<double> best_closest;
    for (const double draw : draws) {
      const auto position = static_cast<std::size_t>(
          std::lower_bound(cumulative.begin(), cumulative.end(), draw) - cumulative.begin());
      if ((position < n && near(cumulative[position], draw)) ||
          (position > 0 && near(cumulative[position - 1], draw)))
        result.tie_dependent = true;
      const auto candidate = std::min<std::size_t>(position, n - 1);
      auto distances = squared_distances(candidate);
      for (std::size_t i = 0; i < n; ++i) distances[i] = std::min(closest[i], distances[i]);
      const double candidate_potential = std::accumulate(distances.begin(), distances.end(), 0.0);
      if (best_potential && !same_rows(rows, candidate, best_centre) &&
          near(candidate_potential, *best_potential))
        result.tie_dependent = true;
      if (!best_potential || candidate_potential < *best_potential) {
        best_potential = candidate_potential;
        best_centre = candidate;
        best_closest = std::move(distances);
      }
    }
    potential = *best_potential;
    closest = std::move(best_closest);
    centres.push_back(rows.row(best_centre));
  }

  // Lloyd iterations.
  const auto assign = [&](const std::vector<std::vector<double>>& current) {
    std::vector<double> centre_norms(k);
    for (std::size_t c = 0; c < k; ++c) centre_norms[c] = dot(current[c], current[c]);
    std::vector<std::vector<double>> terms;
    for (const auto& centre : current) terms.push_back(products_of(rows, centre));
    std::vector<std::size_t> labels(n);
    std::atomic<bool> ties{false};
    detail::in_parallel_parts(n, kRowsPerThread, [&](std::size_t first, std::size_t last) {
      bool tie = false;
      // The distances of a few rows at a time, so that a row is still at hand
      // for the next centre.
      constexpr std::size_t kRowsAtOnce = 16;
      std::vector<double> held(kRowsAtOnce * k);
      for (std::size_t i = first; i < last; ++i) {
        const std::size_t within = (i - first) % kRowsAtOnce;
        if (within == 0)
          for (std::size_t c = 0; c < k; ++c)
            dots(rows, current[c], terms[c], i, std::min(last, i + kRowsAtOnce), [&](std::size_t row, double product) {
              held[(row - i) * k + c] = centre_norms[c] - 2.0 * product;
            });
        const double* const distances = held.data() + within * k;
        double best = distances[0];
        for (std::size_t c = 1; c < k; ++c) {
          const double distance = distances[c];
          if (distance < best) {
            best = distance;
            labels[i] = c;
          }
        }
        for (std::size_t c = 0; c < k; ++c)
          if (c != labels[i] && near(distances[c], best)) tie = true;
      }
      if (tie) ties.store(true, std::memory_order_relaxed);
    });
    if (ties.load()) result.tie_dependent = true;
    return labels;
  };
  std::vector<std::size_t> labels, previous(n, k);
  bool strict = false;
  for (std::size_t iteration = 0; iteration < options.max_iterations; ++iteration) {
    labels = assign(centres);
    std::vector<std::vector<double>> sums(k, std::vector<double>(d, 0.0));
    std::vector<std::size_t> weights(k, 0);
    for (const auto label : labels) ++weights[label];
    over_rows(rows, [&](std::size_t i) { return sums[labels[i]].data(); },
              [](double& sum, std::size_t, double value) { sum += value; });
    // Empty clusters take the points farthest from their centres.
    std::vector<std::size_t> empty;
    for (std::size_t c = 0; c < k; ++c)
      if (weights[c] == 0) empty.push_back(c);
    if (!empty.empty()) {
      std::vector<double> far(n);
      for (std::size_t i = 0; i < n; ++i) {
        const auto row = rows.row(i);
        const auto& centre = centres[labels[i]];
        double sum = 0.0;
        for (std::size_t j = 0; j < d; ++j) sum += (row[j] - centre[j]) * (row[j] - centre[j]);
        far[i] = sum;
      }
      std::vector<std::size_t> order(n);
      std::iota(order.begin(), order.end(), 0);
      std::stable_sort(order.begin(), order.end(),
                       [&](std::size_t a, std::size_t b) { return far[a] > far[b]; });
      for (std::size_t e = 0; e < empty.size() && e < n; ++e) {
        const auto point = order[e];
        --weights[labels[point]];
        ++weights[empty[e]];
        const auto row = rows.row(point);
        for (std::size_t j = 0; j < d; ++j) {
          sums[labels[point]][j] -= row[j];
          sums[empty[e]][j] = row[j];
        }
      }
    }
    double shift = 0.0;
    for (std::size_t c = 0; c < k; ++c) {
      double squares = 0.0;
      for (std::size_t j = 0; j < d; ++j) {
        if (weights[c]) sums[c][j] /= static_cast<double>(weights[c]);
        squares += (sums[c][j] - centres[c][j]) * (sums[c][j] - centres[c][j]);
      }
      const double norm = std::sqrt(squares);
      shift += norm * norm;
    }
    centres = std::move(sums);
    result.iterations = iteration + 1;
    if (labels == previous) {
      strict = true;
      result.converged = true;
      break;
    }
    if (near(shift, tolerance)) result.tie_dependent = true;
    if (shift <= tolerance) {
      result.converged = true;
      break;
    }
    previous = labels;
  }
  if (!strict) labels = assign(centres);
  result.labels = std::move(labels);
  return result;
}

}  // namespace

std::vector<double> PackedFeatureRows::row(std::size_t at) const {
  std::vector<double> out(features);
  const auto* const code = codes_of(at);
  for (std::size_t j = 0; j < features; ++j) out[j] = values[2 * j + code[j]];
  for (std::size_t w = 0; w < wide.size(); ++w) out[wide[w]] = wide_of(at)[w];
  return out;
}

PackedFeatureRows pack_feature_rows(const std::vector<std::vector<double>>& rows) {
  PackedFeatureRows out;
  const std::size_t n = rows.size(), d = rows.empty() ? 0 : rows.front().size();
  out.rows = n;
  out.features = d;
  auto codes = std::make_shared<std::vector<std::uint8_t>>(n * d);
  out.values.resize(2 * d);
  std::vector<std::uint8_t> many(d, 0);
  by_features(n, d, [&](std::size_t from, std::size_t to) {
    if (n == 0) return;
    std::vector<std::uint8_t> two(to - from, 0);
    for (std::size_t j = from; j < to; ++j) out.values[2 * j] = out.values[2 * j + 1] = rows.front()[j];
    for (std::size_t i = 0; i < n; ++i) {
      const double* const row = rows[i].data();
      std::uint8_t* const code = codes->data() + i * d;
      for (std::size_t j = from; j < to; ++j) {
        if (row[j] == out.values[2 * j]) continue;
        if (!two[j - from]) {
          two[j - from] = 1;
          out.values[2 * j + 1] = row[j];
        }
        if (row[j] == out.values[2 * j + 1]) code[j] = 1;
        else many[j] = 1;
      }
    }
  });
  for (std::size_t j = 0; j < d; ++j)
    if (many[j]) out.wide.push_back(j);
  const auto& wide = out.wide;
  out.wide_values.resize(n * wide.size());
  if (!wide.empty())
    detail::in_parallel_parts(n, kRowsPerThread, [&](std::size_t first, std::size_t last) {
      for (std::size_t i = first; i < last; ++i)
        for (std::size_t w = 0; w < wide.size(); ++w) {
          (*codes)[i * d + wide[w]] = 0;
          out.wide_values[i * wide.size() + w] = rows[i][wide[w]];
        }
    });
  out.codes = std::move(codes);
  return out;
}

ReferenceKMeansResult reference_kmeans_labels(
    const std::vector<std::vector<double>>& rows, const ReferenceProfileClusteringOptions& options) {
  return packed_kmeans_labels(pack_feature_rows(rows), options);
}

ReferenceProfileClusteringResult reference_profile_clustering(
    const EventLog& log, const ReferenceProfileClusteringOptions& options) {
  if (log.traces.size() < options.cluster_count)
    throw std::invalid_argument("profile clustering: fewer traces than clusters");
  const auto features = trace_based_log_features(log);
  std::vector<std::vector<double>> rows;
  for (const auto& trace : features.trace_rows) {
    std::vector<double> row;
    for (const auto& cell : trace)
      row.push_back(std::holds_alternative<double>(cell) ? std::get<double>(cell) : 0.0);
    rows.push_back(std::move(row));
  }
  const auto kmeans = reference_kmeans_labels(rows, options);
  ReferenceProfileClusteringResult result;
  result.tie_dependent = kmeans.tie_dependent;
  result.clusters.resize(options.cluster_count);
  for (std::size_t i = 0; i < kmeans.labels.size(); ++i)
    result.clusters[kmeans.labels[i]].push_back(i);
  result.clusters.erase(std::remove_if(result.clusters.begin(), result.clusters.end(),
                                       [](const auto& members) { return members.empty(); }),
                        result.clusters.end());
  return result;
}

namespace {

LogToFeaturesOptions reference_profile_features(const ProfileClusteringOptions& options) {
  // The reference hands its parameters to the TRACE_BASED log-to-features
  // extraction unchanged, after defaulting both representation switches to
  // true; each Minera flag is the corresponding reference parameter.
  LogToFeaturesOptions features;
  features.variant = LogToFeaturesVariant::TRACE_BASED;
  features.activity_key = options.activity_attribute;
  features.enable_activity_def_representation = options.include_activity_representation;
  features.enable_succ_def_representation = options.include_succession_representation;
  features.case_string_attributes = options.trace_string_attributes;           // str_tr_attr
  features.case_string_attributes_supplied = !options.trace_string_attributes.empty();
  features.event_string_attributes = options.event_string_attributes;          // str_ev_attr
  features.event_string_attributes_supplied = !options.event_string_attributes.empty();
  features.case_numeric_attributes = options.trace_numeric_attributes;         // num_tr_attr
  features.case_numeric_attributes_supplied = !options.trace_numeric_attributes.empty();
  features.event_numeric_attributes = options.event_numeric_attributes;        // num_ev_attr
  features.event_numeric_attributes_supplied = !options.event_numeric_attributes.empty();
  features.feature_names = options.feature_names;                              // feature_names
  features.feature_names_supplied = !options.feature_names.empty();
  features.standard_keys = options.standard_keys;
  return features;
}

// The numeric features that only number the rows or cases (see
// ProfileClusteringOptions::skip_identifiers): pandas' "@@index" and
// "@@case_index" columns, and an attribute whose value is a whole number,
// different in every case (at least 20 of them). They are taken out of the
// features and named in `dropped` (attribute keys, in feature order).
void drop_identifier_features(LogToFeaturesResult& features, std::vector<std::string>& dropped) {
  const auto& names = features.feature_names;
  std::vector<char> drop(names.size(), 0);
  for (std::size_t j = 0; j < names.size(); ++j) {
    const auto colon = names[j].find(':');
    if (colon == std::string::npos) continue;
    const auto key = names[j].substr(colon + 1);
    const auto prefix = names[j].substr(0, colon);
    if (prefix != "event" && prefix != "trace") continue;
    if (key == "@@index" || key == "@@case_index") {
      drop[j] = 1;
      continue;
    }
    if (key.find('@') != std::string::npos || features.trace_numbers.size() < 20) continue;
    std::unordered_set<double> seen;
    bool identifier = true;
    for (const auto& row : features.trace_numbers) {
      const auto* value = j < row.size() ? &row[j] : nullptr;
      if (!value || !std::isfinite(*value) || *value != std::floor(*value) || !seen.insert(*value).second) {
        identifier = false;
        break;
      }
    }
    if (identifier) drop[j] = 1;
  }
  if (std::none_of(drop.begin(), drop.end(), [](char d) { return d != 0; })) return;
  std::vector<std::string> kept_names;
  for (std::size_t j = 0; j < names.size(); ++j) {
    if (drop[j]) dropped.push_back(names[j].substr(names[j].find(':') + 1));
    else kept_names.push_back(names[j]);
  }
  for (auto& row : features.trace_numbers) {
    std::size_t out = 0;
    for (std::size_t j = 0; j < row.size(); ++j)
      if (j >= drop.size() || !drop[j]) row[out++] = row[j];
    row.resize(out);
  }
  features.feature_names = std::move(kept_names);
}

// The numeric attribute features some cases lack (NaN: the attribute is
// absent from every event of the case, or its cell was blank), which
// scikit-learn refuses. With skip_identifiers (the app's grouping) they are
// taken out and named in `dropped` rather than failing the whole grouping
// (round LL: one blank resource number sent a log back to activities only).
void drop_gapped_features(LogToFeaturesResult& features, std::vector<std::string>& dropped) {
  const auto& names = features.feature_names;
  std::vector<char> drop(names.size(), 0);
  for (const auto& row : features.trace_numbers)
    for (std::size_t j = 0; j < row.size() && j < drop.size(); ++j) {
      if (!std::isfinite(row[j])) drop[j] = 1;
    }
  if (std::none_of(drop.begin(), drop.end(), [](char d) { return d != 0; })) return;
  std::vector<std::string> kept_names;
  for (std::size_t j = 0; j < names.size(); ++j) {
    if (!drop[j]) {
      kept_names.push_back(names[j]);
      continue;
    }
    const auto colon = names[j].find(':');
    dropped.push_back(colon == std::string::npos ? names[j] : names[j].substr(colon + 1));
  }
  for (auto& row : features.trace_numbers) {
    std::size_t out = 0;
    for (std::size_t j = 0; j < row.size(); ++j)
      if (j >= drop.size() || !drop[j]) row[out++] = row[j];
    row.resize(out);
  }
  features.feature_names = std::move(kept_names);
}

// What read_profile_clustering_features does to rows of numbers, done to marks
// (round PP): only the few features that hold numbers may number the cases,
// have gaps or need another scale, and the table is packed already.
void pack_case_profiles(LogToFeaturesResult& features, const ProfileClusteringOptions& options,
                        ProfileClusteringFeatures& result) {
  auto& table = *features.packed;
  auto& names = features.feature_names;
  const auto n = table.rows, width = table.features, count = table.numbers.size();
  const auto number_at = [&](std::size_t row, std::size_t i) -> double& { return table.number_values[row * count + i]; };
  std::vector<char> drop(width, 0);
  // As drop_identifier_features and then drop_gapped_features.
  for (std::size_t i = 0; i < count; ++i) {
    const auto feature = table.numbers[i];
    const auto& name = names[feature];
    const auto key = name.substr(name.find(':') + 1);
    bool identifier = key == "@@index" || key == "@@case_index", gapped = false;
    if (!identifier && key.find('@') == std::string::npos && n >= 20) {
      std::unordered_set<double> seen;
      identifier = true;
      for (std::size_t row = 0; row < n && identifier; ++row) {
        const auto value = number_at(row, i);
        identifier = std::isfinite(value) && value == std::floor(value) && seen.insert(value).second;
      }
    }
    for (std::size_t row = 0; row < n && !gapped; ++row) gapped = !std::isfinite(number_at(row, i));
    if (options.skip_identifiers && (identifier || gapped)) {
      drop[feature] = 1;
      (identifier ? result.identifiers : result.gapped).push_back(key);
    } else if (gapped) {
      throw std::invalid_argument("profile clustering: features contain NaN or infinity");
    }
  }
  if (options.scale_numeric)
    for (std::size_t i = 0; i < count; ++i) {
      const auto feature = table.numbers[i];
      if (drop[feature] || names[feature].find('@') != std::string::npos || n == 0) continue;
      double low = std::numeric_limits<double>::infinity(), high = -low;
      for (std::size_t row = 0; row < n; ++row) {
        low = std::min(low, number_at(row, i));
        high = std::max(high, number_at(row, i));
      }
      const double span = high - low;
      for (std::size_t row = 0; row < n; ++row)
        number_at(row, i) = span > 0.0 && std::isfinite(span) ? (number_at(row, i) - low) / span : 0.0;
    }
  // pack_feature_rows: a feature's first value is the first row's.
  auto& packed = result.rows;
  std::vector<std::size_t> kept;
  std::vector<std::size_t> number_of(width, count);
  for (std::size_t i = 0; i < count; ++i) number_of[table.numbers[i]] = i;
  for (std::size_t j = 0; j < width; ++j)
    if (!drop[j]) kept.push_back(j);
  const auto d = kept.size();
  packed.rows = n;
  packed.features = d;
  packed.values.resize(2 * d);
  auto codes = std::make_shared<std::vector<std::uint8_t>>(n * d);
  if (n) {
    std::vector<char> varies(d, 0);
    std::mutex merging;
    const auto* const marks = table.marks.data();
    detail::in_parallel_parts(n, kRowsPerThread, [&](std::size_t first, std::size_t last) {
      std::vector<std::uint8_t> other(d, 0);
      for (std::size_t row = first; row < last; ++row) {
        const auto* const from = marks + row * width;
        auto* const to = codes->data() + row * d;
        for (std::size_t j = 0; j < d; ++j) {
          to[j] = from[kept[j]] ^ marks[kept[j]];
          other[j] |= to[j];
        }
      }
      const std::lock_guard<std::mutex> lock(merging);
      for (std::size_t j = 0; j < d; ++j) varies[j] = varies[j] || other[j];
    });
    for (std::size_t j = 0; j < d; ++j) {
      const auto i = number_of[kept[j]];
      if (i == count) {
        packed.values[2 * j] = marks[kept[j]];
        packed.values[2 * j + 1] = varies[j] ? 1 - marks[kept[j]] : marks[kept[j]];
        continue;
      }
      const double value = number_at(0, i);
      double second = value;
      bool two = false, many = false;
      for (std::size_t row = 0; row < n && !many; ++row) {
        const auto own = number_at(row, i);
        if (own == value) continue;
        if (!two) {
          two = true;
          second = own;
        }
        many = own != second;
      }
      packed.values[2 * j] = value;
      packed.values[2 * j + 1] = second;
      if (many) packed.wide.push_back(j);
      else if (two)
        for (std::size_t row = 0; row < n; ++row) (*codes)[row * d + j] = number_at(row, i) != value;
    }
    const auto wide = packed.wide.size();
    packed.wide_values.resize(n * wide);
    for (std::size_t w = 0; w < wide; ++w)
      for (std::size_t row = 0; row < n; ++row)
        packed.wide_values[row * wide + w] = number_at(row, number_of[kept[packed.wide[w]]]);
  }
  packed.codes = std::move(codes);
  for (const auto j : kept) result.feature_names.push_back(std::move(names[j]));
}

std::string join_names(const std::vector<std::string>& names) {
  std::string out;
  for (const auto& name : names) out += (out.empty() ? "" : ", ") + name;
  return out;
}

}  // namespace

namespace {

void check_reference_profile_request(const EventLog& log, const ProfileClusteringOptions& options,
                                     const ReferenceProfileClusteringOptions& kmeans) {
  if (options.variant != ProfileClusteringVariant::kSklearnProfiles)
    throw std::invalid_argument("profile clustering: unsupported variant");
  if (kmeans.cluster_count == 0 || kmeans.max_iterations == 0)
    throw std::invalid_argument("profile clustering: bounds must be positive");
  if (!std::isfinite(kmeans.tolerance) || kmeans.tolerance < 0.0)
    throw std::invalid_argument("profile clustering: tolerance must be finite and non-negative");
  if (log.traces.size() > options.max_traces)
    throw std::invalid_argument("profile clustering: trace bound exceeded");
  if (log.traces.size() < kmeans.cluster_count)
    throw std::invalid_argument("profile clustering: fewer traces than clusters");
}

ProfileClusteringFeatures read_profile_clustering_features(
    const EventLog& log, const ProfileClusteringOptions& options,
    const std::function<void(std::shared_ptr<void>)>& let_go = {}) {
  auto feature_options = reference_profile_features(options);
  feature_options.numbers_only = true;
  feature_options.packed = true;
  feature_options.let_go = let_go;
  feature_options.memory_budget = options.memory_budget;
  feature_options.over_budget = "profile clustering: memory bound exceeded (" + std::to_string(log.traces.size()) +
                                " cases, " + std::to_string(log.event_count()) + " events)";
  feature_options.common_features = options.common_features;
  auto features = log_to_features(log, feature_options);
  if (features.feature_names.size() > options.max_features)
    throw std::invalid_argument("profile clustering: feature bound exceeded");
  ProfileClusteringFeatures result;
  result.extracted = features.feature_names.size();
  result.rarer = features.rarer_left_out;
  if (features.packed) {
    pack_case_profiles(features, options, result);
    return result;
  }
  if (options.skip_identifiers) {
    drop_identifier_features(features, result.identifiers);
    drop_gapped_features(features, result.gapped);
  }
  auto& rows = features.trace_numbers;
  for (const auto& row : rows)
    for (const double value : row)
      // scikit-learn rejects such input with ValueError.
      if (!std::isfinite(value))
        throw std::invalid_argument("profile clustering: features contain NaN or infinity");
  if (options.scale_numeric) {
    // Numeric attribute features carry no "@value" part; presence features
    // are already 0/1.
    for (std::size_t j = 0; j < features.feature_names.size(); ++j) {
      if (features.feature_names[j].find('@') != std::string::npos) continue;
      double low = std::numeric_limits<double>::infinity();
      double high = -std::numeric_limits<double>::infinity();
      for (const auto& row : rows) {
        if (j >= row.size()) continue;
        low = std::min(low, row[j]);
        high = std::max(high, row[j]);
      }
      const double span = high - low;
      for (auto& row : rows)
        if (j < row.size()) row[j] = span > 0.0 && std::isfinite(span) ? (row[j] - low) / span : 0.0;
    }
  }
  result.rows = pack_feature_rows(rows);
  result.feature_names = std::move(features.feature_names);
  if (let_go) let_go(std::make_shared<LogToFeaturesResult>(std::move(features)));
  return result;
}

ProfileClusteringResult cluster_profile_features(const ProfileClusteringFeatures& features,
                                                 const ProfileClusteringOptions& options,
                                                 const ReferenceProfileClusteringOptions& kmeans) {
  const auto& [names, rows, identifiers, gapped, extracted, rarer] = features;
  if (extracted > options.max_features)
    throw std::invalid_argument("profile clustering: feature bound exceeded");
  const auto fitted = packed_kmeans_labels(rows, kmeans);

  ProfileClusteringResult result;
  result.variant = options.variant;
  result.feature_names = names;
  // Sublogs in ascending k-means label order, empty labels omitted; a
  // trace's label is the index of its sublog.
  std::vector<std::vector<std::size_t>> by_label(kmeans.cluster_count);
  for (std::size_t i = 0; i < fitted.labels.size(); ++i) by_label[fitted.labels[i]].push_back(i);
  result.labels.assign(fitted.labels.size(), 0);
  for (auto& members : by_label) {
    if (members.empty()) continue;
    const auto label = static_cast<int>(result.clusters.size());
    for (const auto i : members) result.labels[i] = label;
    result.clusters.push_back(std::move(members));
  }
  const std::size_t d = result.feature_names.size();
  // A cluster's sums run over its cases in log order.
  result.centroids.assign(result.clusters.size(), std::vector<double>(d, 0.0));
  over_rows(rows, [&](std::size_t i) { return result.centroids[static_cast<std::size_t>(result.labels[i])].data(); },
            [](double& sum, std::size_t, double value) { sum += value; });
  for (std::size_t c = 0; c < result.clusters.size(); ++c) {
    auto& centre = result.centroids[c];
    for (auto& value : centre) value /= static_cast<double>(result.clusters[c].size());
    for (const auto i : result.clusters[c]) {
      const auto row = rows.row(i);
      for (std::size_t j = 0; j < d; ++j) result.inertia += (row[j] - centre[j]) * (row[j] - centre[j]);
    }
  }
  result.diagnostics.computed = true;
  result.diagnostics.converged = fitted.converged;
  result.diagnostics.trace_count = rows.rows;
  result.diagnostics.feature_count = d;
  result.diagnostics.cluster_count = result.clusters.size();
  result.diagnostics.iterations = fitted.iterations;
  result.diagnostics.message =
      std::string("reference SKLEARN_PROFILES: KMeans(n_clusters=") +
      std::to_string(kmeans.cluster_count) + ", random_state=" + std::to_string(kmeans.seed) +
      ") on TRACE_BASED features" +
      (options.scale_numeric ? "; numeric attributes rescaled to 0..1" : "") +
      (identifiers.empty() ? std::string() : "; identifier columns left out: " + join_names(identifiers)) +
      (gapped.empty() ? std::string() : "; columns with gaps left out: " + join_names(gapped)) +
      (rarer == 0 ? std::string() : "; rarer features left out: " + std::to_string(rarer)) +
      (fitted.tie_dependent ? "; a decision sat on a distance tie, which the reference "
                              "breaks by its BLAS rounding" : "");
  return result;
}

// Everything the feature table depends on besides the log.
std::string profile_features_key(const ProfileClusteringOptions& options) {
  std::string key;
  const auto text = [&](const std::string& value) {
    key += std::to_string(value.size());
    key += ':';
    key += value;
  };
  const auto list = [&](const std::vector<std::string>& values) {
    key += std::to_string(values.size());
    key += '[';
    for (const auto& value : values) text(value);
  };
  text(options.activity_attribute);
  for (const bool flag : {options.include_activity_representation, options.include_succession_representation,
                          options.standard_keys, options.scale_numeric, options.skip_identifiers})
    key += flag ? '1' : '0';
  text(std::to_string(options.common_features));
  list(options.trace_string_attributes);
  list(options.event_string_attributes);
  list(options.trace_numeric_attributes);
  list(options.event_numeric_attributes);
  list(options.feature_names);
  return key;
}

}  // namespace

ProfileClusteringResult reference_profile_clustering_result(
    const EventLog& log, const ProfileClusteringOptions& options,
    const ReferenceProfileClusteringOptions& kmeans) {
  check_reference_profile_request(log, options, kmeans);
  return cluster_profile_features(read_profile_clustering_features(log, options), options, kmeans);
}

ProfileClusteringResult reference_profile_clustering_result(
    const EventLog& log, const ProfileClusteringOptions& options,
    const ReferenceProfileClusteringOptions& kmeans, ProfileFeatureCache& cache) {
  check_reference_profile_request(log, options, kmeans);
  const auto key = profile_features_key(options);
  std::shared_ptr<const ProfileClusteringFeatures> features;
  {
    const std::lock_guard<std::mutex> lock(cache.mutex);
    if (cache.features && cache.key == key) features = cache.features;
  }
  if (!features) {
    features = std::make_shared<const ProfileClusteringFeatures>(read_profile_clustering_features(log, options, cache.let_go));
    const std::lock_guard<std::mutex> lock(cache.mutex);
    // A table past the bound is worked out again on each request.
    if (features->rows.bytes() <= ProfileFeatureCache::kMaxBytes) {
      cache.key = key;
      cache.features = features;
    } else {
      cache.features.reset();
    }
  }
  return cluster_profile_features(*features, options, kmeans);
}

}  // namespace minera
