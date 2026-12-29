#include "minera/activity_alias.hpp"
#include "minera/label_splitting.hpp"

#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"
#include "coded_columns.hpp"
#include "frame_cells.hpp"
#include "parallel_parts.hpp"
#include "python_scalar.hpp"
#include "shared_case.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <limits>
#include <map>
#include <numeric>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

namespace minera {
namespace {

// A label as the reference's Python code holds it (round CR). An upload's
// frame column gives typed values (ints, floats, bools, Timestamps) and its
// missing cells as pandas holds them: NaT in a date column, a NaN float that
// is a new object per cell in a float64 column, and the one NaN object in
// any other column. `id` is the dict identity: two labels with equal ids
// are the same dict key and pass `a is b or a == b`.
struct Token {
  python::Scalar value;
  std::string id;
  bool nat = false;
};

Token text_token(std::string text) {
  Token token;
  token.id = "S" + text;
  token.value = python::text(std::move(text));
  return token;
}

bool same(const Token& left, const Token& right) { return left.id == right.id; }

// Python's left < right for two labels that are not the same; raises
// TypeError where Python does (NaT orders with no date and with nothing
// else either way).
bool token_less(const Token& left, const Token& right) {
  if (left.nat || right.nat) {
    const auto date = [](const Token& t) { return t.nat || t.value.kind == python::Scalar::Kind::kDate; };
    if (date(left) && date(right)) return false;
    throw python::TypeError("'<' not supported");
  }
  return python::compare(left.value, right.value) < 0;
}

std::string type_name(const Token& token) {
  return token.nat ? std::string("NaTType") : python::type_name(token.value);
}

std::string display(const Token& token) {
  return token.nat ? std::string("NaT") : python::str(token.value);
}

// Nodes and labels are numbers from here on (round PO: a word for each of
// 6.8 million events beside a copy of the log was refused on 16 GB).
constexpr std::uint32_t kNone = std::numeric_limits<std::uint32_t>::max();

// The labels of the log's events: a number each, one after another.
struct Labels {
  struct Label {
    Token token;
    bool missing = false;
    std::uint32_t same = 0;  // the first label with this one's id
  };
  std::vector<Label> labels;
  std::vector<std::uint32_t> of;           // by event
  std::vector<std::size_t> case_events;    // the first event of each case, and the end
  bool frame = false;                      // read from an upload's frame

  std::uint32_t add(Label label) {
    label.same = first_.try_emplace(label.token.id, static_cast<std::uint32_t>(labels.size())).first->second;
    labels.push_back(std::move(label));
    return static_cast<std::uint32_t>(labels.size() - 1);
  }

 private:
  std::unordered_map<std::string, std::uint32_t> first_;
};

// Labels met one by one. Two of one id can still read differently (1, 1.0
// and True are one dict key).
class LabelNumbers {
 public:
  explicit LabelNumbers(Labels& labels) : labels_(labels) {}
  std::uint32_t operator()(Token token, bool missing) {
    auto name = token.id;
    if (!token.nat && token.value.kind != python::Scalar::Kind::kText) name += '\x1f' + type_name(token) + '\x1f' + display(token);
    const auto [at, added] = known_.try_emplace(std::move(name), static_cast<std::uint32_t>(labels_.labels.size()));
    if (added) labels_.add({std::move(token), missing, 0});
    return at->second;
  }

 private:
  Labels& labels_;
  std::unordered_map<std::string, std::uint32_t> known_;
};

// An activity between the activities around it.
struct Node {
  std::uint32_t label = 0;
  std::vector<std::uint32_t> context;  // labels as they were first met
  std::uint64_t events = 0;
};

using EncodedContext = std::vector<std::uint32_t>;

// How alike a context is to others: 1 less the edit distance's share of the
// longer one. Contexts of up to 64 labels are compared a bit a label (Myers'
// bit-parallel distance; round PR: an activity between 3,000 different
// surroundings compares 4.5 million pairs).
class ContextSimilarity {
 public:
  ContextSimilarity(const EncodedContext& context, std::size_t labels) : context_(context) {
    if (context.empty() || context.size() > 64) return;
    at_.assign(labels, 0);
    for (std::size_t i = 0; i < context.size(); ++i) at_[context[i]] |= std::uint64_t{1} << i;
  }
  double to(const EncodedContext& other) {
    const auto width = std::max(context_.size(), other.size());
    if (width == 0) return 1.0;
    return 1.0 - static_cast<double>(distance(other)) / static_cast<double>(width);
  }

 private:
  std::size_t distance(const EncodedContext& other) {
    if (context_.empty()) return other.size();
    if (at_.empty()) return by_rows(other);
    std::uint64_t up = ~std::uint64_t{0}, down = 0;
    const auto last = std::uint64_t{1} << (context_.size() - 1);
    auto distance = context_.size();
    for (const auto label : other) {
      const auto alike = at_[label];
      const auto still = (((alike & up) + up) ^ up) | alike | down;
      auto more = down | ~(still | up), less = up & still;
      distance += (more & last) != 0;
      distance -= (less & last) != 0;
      more = more << 1 | 1;
      less <<= 1;
      up = less | ~(still | more);
      down = more & still;
    }
    return distance;
  }
  std::size_t by_rows(const EncodedContext& other) {
    row_.resize(other.size() + 1);
    std::iota(row_.begin(), row_.end(), std::size_t{0});
    for (std::size_t i = 1; i <= context_.size(); ++i) {
      std::size_t before = row_[0];
      row_[0] = i;
      for (std::size_t j = 1; j <= other.size(); ++j) {
        const std::size_t substitution = before + (context_[i - 1] == other[j - 1] ? 0 : 1);
        before = row_[j];
        row_[j] = std::min({before + 1, row_[j - 1] + 1, substitution});
      }
    }
    return row_.back();
  }

  const EncodedContext& context_;
  std::vector<std::uint64_t> at_;  // by label, the context's places that hold it
  std::vector<std::size_t> row_;
};

struct Community {
  std::vector<std::size_t> nodes;
  // The graph implementation returns communities sorted by node count while
  // preserving the graph's insertion order for equal-sized communities.
  // Keep that order explicit so the later event-frequency ordering can use
  // the same deterministic tie break.
  std::size_t output_order = 0;
};

// The greedy merging of one activity's nodes (round PR). A merge changes no
// gain of another activity's nodes, so each activity is on its own: which of
// all merges comes first says nothing about what they come to, and each is
// done when its best gain is below zero.
//
// The nodes stand in the order in which ties are decided (Python's order of
// (activity, context)), so the first of several equal gains is the one the
// reference's heap gives. A pair of no edge is worth less than any number.
class ActivityGrouping {
 public:
  static constexpr double kNoEdge = -std::numeric_limits<double>::infinity();

  // `share` holds each node's share of all edges' ends (a_u). gain(i, j) is
  // asked for i > j.
  template <class Gain>
  ActivityGrouping(std::vector<double> share, const Gain& gain)
      : size_(share.size()), a_(std::move(share)), cells_(size_ * size_, kNoEdge), gone_(size_, 0.0), node_(size_), into_(size_), best_(size_) {
    std::iota(node_.begin(), node_.end(), std::size_t{0});
    std::iota(into_.begin(), into_.end(), std::size_t{0});
    detail::in_parallel_tasks(size_, size_ * size_, 100'000, [&](std::size_t i) { gain(size_ - 1 - i, row(size_ - 1 - i)); });
    // The other half, a block at a time.
    constexpr std::size_t kBlock = 64;
    detail::in_parallel_tasks((size_ + kBlock - 1) / kBlock, size_ * size_, 1'000'000, [&](std::size_t block) {
      const auto begin = block * kBlock, end = std::min(size_, begin + kBlock);
      for (std::size_t from = begin; from < size_; from += kBlock)
        for (std::size_t i = from; i < std::min(size_, from + kBlock); ++i)
          for (std::size_t j = begin; j < std::min(end, i); ++j) row(j)[i] = row(i)[j];
    });
    detail::in_parallel_tasks(size_, size_ * size_, 1'000'000, [&](std::size_t u) { look_up_best(u); });
    merge_all();
  }

  // By node, the one its group is named by.
  [[nodiscard]] std::vector<std::size_t> groups() const {
    auto of = into_;
    for (std::size_t i = 0; i < of.size(); ++i)
      while (of[i] != into_[of[i]]) of[i] = into_[of[i]];
    return of;
  }

 private:
  // A node's best edge. Where a merge took it away, `gain` is only what the
  // node's edges are worth at most, and its row is read again when no other
  // node offers more.
  struct Best {
    double gain = kNoEdge;
    std::size_t to = 0;
    bool at_most = false;
  };
  double* row(std::size_t at) { return cells_.data() + at * size_; }

  void look_up_best(std::size_t u) {
    // Compilers compare four numbers at once here. gone_ takes the nodes that
    // went into others out: their gains are left standing in the rows.
    const auto *own = row(u), *gone = gone_.data();
    double lanes[4] = {kNoEdge, kNoEdge, kNoEdge, kNoEdge};
    std::size_t i = 0;
    for (; i + 4 <= size_; i += 4)
      for (std::size_t k = 0; k < 4; ++k) {
        const double value = own[i + k] + gone[i + k];
        lanes[k] = value > lanes[k] ? value : lanes[k];
      }
    for (; i < size_; ++i) lanes[0] = std::max(lanes[0], own[i] + gone[i]);
    const auto gain = std::max({lanes[0], lanes[1], lanes[2], lanes[3]});
    best_[u] = {gain, 0, false};
    if (gain == kNoEdge) return;
    while (own[best_[u].to] + gone[best_[u].to] != gain) ++best_[u].to;
  }

  void merge_all() {
    std::size_t left = size_;
    while (left > 1) {
      std::size_t u = 0;
      while (true) {
        u = 0;
        for (std::size_t i = 1; i < size_; ++i)
          if (best_[i].gain > best_[u].gain) u = i;
        if (!best_[u].at_most) break;
        look_up_best(u);
      }
      // Zero-gain merges are accepted; a negative best gain stops.
      if (!(best_[u].gain >= 0.0)) return;
      const auto v = best_[u].to;
      auto *of_u = row(u), *of_v = row(v);
      gone_[u] = kNoEdge;
      const auto twice_u = 2 * a_[u], twice_v = 2 * a_[v];
      for (std::size_t w = 0; w < size_; ++w) {
        if (w == v || gone_[w] != 0.0) continue;
        auto& best = best_[w];
        const bool lost = best.to == u || best.to == v;
        const bool from_u = of_u[w] != kNoEdge, from_v = of_v[w] != kNoEdge;
        if (!from_u && !from_v) continue;
        const double updated = from_u && from_v ? of_v[w] + of_u[w] : from_u ? of_u[w] - twice_v * a_[w] : of_v[w] - twice_u * a_[w];
        of_v[w] = updated;
        row(w)[v] = updated;
        if (updated > best.gain) best = {updated, v, false};
        else if (lost) best.at_most = true;
        else if (updated == best.gain && !best.at_most && v < best.to) best.to = v;
      }
      a_[v] = a_[v] + a_[u];
      into_[node_[u]] = node_[v];
      best_[u] = {};
      look_up_best(v);
      --left;
      if (size_ > 64 && left * 4 < size_ * 3) close_ranks();
    }
  }

  // Leaves out the nodes that went into others.
  void close_ranks() {
    std::vector<std::size_t> kept;
    std::vector<std::size_t> now(size_, 0);
    for (std::size_t i = 0; i < size_; ++i)
      if (into_[node_[i]] == node_[i]) {
        now[i] = kept.size();
        kept.push_back(i);
      }
    for (std::size_t i = 0; i < kept.size(); ++i) {
      const auto* from = row(kept[i]);
      auto* to = cells_.data() + i * kept.size();
      for (std::size_t j = 0; j < kept.size(); ++j) to[j] = from[kept[j]];
      a_[i] = a_[kept[i]];
      node_[i] = node_[kept[i]];
      gone_[i] = 0.0;
      best_[i] = best_[kept[i]];
      best_[i].to = now[best_[i].to];
    }
    size_ = kept.size();
  }

  std::size_t size_;                // the nodes that stand, and a row's length
  std::vector<double> a_, cells_;
  std::vector<double> gone_;        // by place, kNoEdge for a node that went into another, else 0
  std::vector<std::size_t> node_;   // by place, the node
  std::vector<std::size_t> into_;   // by node, the one it went into
  std::vector<Best> best_;
};

// The nodes of one activity stand together, [first, end) of each group; there
// are edges within a group only.
std::vector<Community> cluster_nodes(const std::vector<Node>& nodes, const std::vector<std::pair<std::size_t, std::size_t>>& groups,
                                     const Labels& labels, double min_edge_weight) {
  const std::size_t n = nodes.size();
  std::vector<EncodedContext> contexts(n);
  for (std::size_t i = 0; i < n; ++i)
    for (const auto label : nodes[i].context) contexts[i].push_back(labels.labels[label].same);
  // Degrees and the total weight are summed in graph adjacency order, as the
  // reference graph library does; the greedy merge order depends on the
  // exact floating-point values.
  std::vector<double> degree(n, 0.0);
  for (const auto& group : groups) {
    const auto first = group.first, end = group.second;
    detail::in_parallel_tasks(end - first, (end - first) * (end - first), 100'000, [&](std::size_t at) {
      const auto i = first + at;
      ContextSimilarity similarity(contexts[i], labels.labels.size());
      double sum = 0.0;
      for (auto j = first; j < end; ++j)
        if (j != i)
          if (const double weight = similarity.to(contexts[j]); weight > min_edge_weight) sum += weight;
      degree[i] = sum;
    });
  }
  double degree_sum = 0.0;
  for (const auto value : degree) degree_sum += value;
  const double total_weight = degree_sum / 2.0;
  std::vector<Community> communities;
  communities.reserve(n);
  for (std::size_t i = 0; i < n; ++i) communities.push_back({{i}, i});
  if (total_weight <= 0.0) return communities;

  // Clauset-Newman-Moore greedy modularity with incrementally updated
  // gains: dq[u][v] starts at 2*q0*w - 2*a_u*a_v (q0 = 1/(2m), a = k*q0).
  // Merging u into v sets dq[v][w] to dq[u][w] + dq[v][w] for common
  // neighbours and subtracts 2*a_x*a_w for a neighbour of only one side x.
  const double q0 = 1.0 / (2.0 * total_weight);
  std::vector<double> a(n);
  for (std::size_t i = 0; i < n; ++i) a[i] = degree[i] * q0;
  // Python's (node_u, node_v) < (node_x, node_y) over (activity, context)
  // nodes; a node is itself (`is`), and two distinct nodes always differ.
  const auto node_less = [&](std::size_t x, std::size_t y) {
    const auto& left = labels.labels[nodes[x].label].token;
    const auto& right = labels.labels[nodes[y].label].token;
    if (!same(left, right)) return token_less(left, right);
    const auto& p = nodes[x].context;
    const auto& q = nodes[y].context;
    for (std::size_t i = 0; i < std::min(p.size(), q.size()); ++i)
      if (labels.labels[p[i]].same != labels.labels[q[i]].same) return token_less(labels.labels[p[i]].token, labels.labels[q[i]].token);
    return p.size() < q.size();
  };
  // A merge of u into v leaves v; communities are indexed by the node left.
  const auto join = [&](std::size_t u, std::size_t v) {
    auto &from = communities[u].nodes, &members = communities[v].nodes;
    members.insert(members.end(), from.begin(), from.end());
    from = {};
  };
  const auto merge_in_turn = [&] {
    constexpr double kNoEdge = std::numeric_limits<double>::quiet_NaN();
    // A group's gains as a square of numbers.
    struct Square {
      std::size_t first = 0, size = 0;
      std::vector<double> cells;
      double* row(std::size_t node) { return cells.data() + (node - first) * size; }
    };
    std::vector<Square> squares;
    std::vector<std::size_t> square_of(n);
    for (const auto& [first, end] : groups) {
      auto& square = squares.emplace_back();
      square.first = first;
      square.size = end - first;
      square.cells.assign(square.size * square.size, kNoEdge);
      for (auto i = first; i < end; ++i) {
        square_of[i] = squares.size() - 1;
        ContextSimilarity similarity(contexts[i], labels.labels.size());
        for (auto j = first; j < end; ++j)
          if (j != i)
            if (const double weight = similarity.to(contexts[j]); weight > min_edge_weight)
              square.row(i)[j - first] = 2 * q0 * weight - 2 * a[i] * a[j];
      }
    }
    std::vector<bool> alive(n, true);
    while (true) {
      // The reference heap pops the largest gain and breaks ties by the
      // smallest ordered pair of node identifiers, (activity, context).
      bool found = false;
      double best_gain = 0.0;
      std::size_t best_u = n, best_v = n;
      const auto pair_less = [&](std::size_t u, std::size_t v, std::size_t x, std::size_t y) {
        if (u != x) return node_less(u, x);
        return v != y && node_less(v, y);
      };
      for (std::size_t u = 0; u < n; ++u) {
        if (!alive[u]) continue;
        auto& square = squares[square_of[u]];
        const auto* row = square.row(u);
        for (std::size_t j = 0; j < square.size; ++j) {
          const auto gain = row[j];
          if (std::isnan(gain)) continue;
          const auto v = square.first + j;
          bool better = !found || gain > best_gain;
          // Round CR: labels Python cannot order raise in the graph library's
          // heap, which words the TypeError its own way.
          if (!better && gain == best_gain) {
            try {
              better = pair_less(u, v, best_u, best_v);
            } catch (const python::TypeError&) {
              throw std::invalid_argument("TypeError: Consider using a tuple, with a priority value that can be compared.");
            }
          }
          if (better) {
            found = true;
            best_gain = gain;
            best_u = u;
            best_v = v;
          }
        }
      }
      // Zero-gain merges are accepted; a negative best gain stops.
      if (!found || best_gain < 0.0) break;
      const auto u = best_u;
      const auto v = best_v;
      auto& square = squares[square_of[u]];
      auto* of_u = square.row(u);
      auto* of_v = square.row(v);
      for (std::size_t j = 0; j < square.size; ++j) {
        const auto w = square.first + j;
        if (w == u || w == v) continue;
        const bool from_u = !std::isnan(of_u[j]), from_v = !std::isnan(of_v[j]);
        if (!from_u && !from_v) continue;
        double updated;
        if (from_u && from_v) updated = of_v[j] + of_u[j];
        else if (from_u) updated = of_u[j] - 2 * a[v] * a[w];
        else updated = of_v[j] - 2 * a[u] * a[w];
        auto* of_w = square.row(w);
        of_v[j] = updated;
        of_w[v - square.first] = updated;
        of_w[u - square.first] = kNoEdge;
      }
      of_v[u - square.first] = kNoEdge;
      std::fill(of_u, of_u + square.size, kNoEdge);
      alive[u] = false;
      a[v] = a[v] + a[u];
      join(u, v);
    }
  };
  // Texts have an order. Other labels are compared pair by pair as they come,
  // for Python may refuse to.
  const bool ordered = std::all_of(labels.labels.begin(), labels.labels.end(), [](const auto& label) {
    return !label.token.nat && label.token.value.kind == python::Scalar::Kind::kText;
  });
  if (ordered) {
    const auto group_nodes = [&](std::size_t g) {
      const auto [first, end] = groups[g];
      std::vector<std::size_t> order(end - first);
      std::iota(order.begin(), order.end(), first);
      std::sort(order.begin(), order.end(), node_less);
      std::vector<double> share;
      for (const auto node : order) share.push_back(a[node]);
      const ActivityGrouping grouping(std::move(share), [&](std::size_t i, double* gains) {
        ContextSimilarity similarity(contexts[order[i]], labels.labels.size());
        for (std::size_t j = 0; j < i; ++j)
          if (const double weight = similarity.to(contexts[order[j]]); weight > min_edge_weight)
            gains[j] = 2 * q0 * weight - 2 * a[order[i]] * a[order[j]];
      });
      const auto left = grouping.groups();
      for (std::size_t i = 0; i < order.size(); ++i)
        if (left[i] != i) join(order[i], order[left[i]]);
    };
    // The largest activities one after another, each on all threads: 8 bytes
    // a pair of nodes.
    constexpr std::size_t kLarge = 4000;
    std::vector<std::size_t> rest;
    std::size_t work = 0;
    for (std::size_t g = 0; g < groups.size(); ++g) {
      const auto size = groups[g].second - groups[g].first;
      if (size > kLarge) {
        group_nodes(g);
      } else {
        rest.push_back(g);
        work += size * size;
      }
    }
    std::stable_sort(rest.begin(), rest.end(), [&](std::size_t x, std::size_t y) {
      return groups[x].second - groups[x].first > groups[y].second - groups[y].first;
    });
    detail::in_parallel_tasks(rest.size(), work, 10'000, [&](std::size_t i) { group_nodes(rest[i]); });
  } else {
    merge_in_turn();
  }
  std::erase_if(communities, [](const Community& community) {
    return community.nodes.empty();
  });
  for (auto& community : communities) std::sort(community.nodes.begin(), community.nodes.end());
  // The Python graph routine returns largest communities first and preserves
  // insertion order for equal cardinalities. The vector remains in insertion
  // order because merges empty only the consumed community.
  std::stable_sort(communities.begin(), communities.end(),
                   [](const Community& left, const Community& right) {
                     return left.nodes.size() > right.nodes.size();
                   });
  for (std::size_t i = 0; i < communities.size(); ++i)
    communities[i].output_order = i;
  return communities;
}

// The labels of a plain log: the activity or the attribute's text ("" when
// the event lacks it).
std::string activity_text(const Event& event, const std::string& key) {
  if (key.empty() || activity_alias_key(key) || key == "concept:name")
    return event.activity;
  if (const auto* value = event.attribute(key)) return *value;
  return {};
}

bool activity_field(const Event& event, const std::string& key) {
  return key.empty() || activity_alias_key(key) || key == "concept:name" ||
         (!event.activity_source_key.empty() && key == event.activity_source_key);
}

// Writes a label into the target: the activity field (its text) or an
// attribute typed as the label's Python value; a missing label leaves a
// missing activity or a null attribute.
void set_label(Event& event, const std::string& key, const Token& label, bool missing) {
  using Kind = python::Scalar::Kind;
  if (activity_field(event, key)) {
    if (missing) {
      event.activity.clear();
      event.activity_state = FirstClassAttributeState::kMissing;
      event.activity_attribute.reset();
      return;
    }
    const auto source = event;
    set_event_activity_context(source, label.value.kind == Kind::kText ? label.value.text : display(label), event);
    return;
  }
  EventAttribute attribute{key, missing ? std::string{} : display(label), AttributeKind::kString};
  if (missing) {
    attribute.is_null = true;
  } else {
    switch (label.value.kind) {
      case Kind::kBool:
        attribute.kind = AttributeKind::kBoolean;
        attribute.typed_value = label.value.boolean;
        break;
      case Kind::kInt:
        attribute.kind = AttributeKind::kInt;
        if (const auto parsed = python::integer_literal(attribute.value); parsed && parsed->digits.size() < 19)
          attribute.typed_value = static_cast<std::int64_t>(std::stoll(attribute.value));
        break;
      case Kind::kFloat:
        attribute.kind = AttributeKind::kFloat;
        attribute.typed_value = label.value.real;
        break;
      case Kind::kDate:
        attribute.kind = AttributeKind::kDate;
        break;
      default: break;
    }
  }
  // A label replaces the selected value, including its old typed payload.
  if (const auto existing = event.attributes.find(key); existing < event.attributes.size())
    event.attributes.set_cell(existing, std::move(attribute));
  else
    event.attributes.push_back(std::move(attribute));
}

// The labels pm4py reads from an upload's frame (round CR, observed
// black-box): the column's Python values, typed, with pandas' missing cells
// (NaT in a date column, a fresh NaN per cell in a float64 column, the one
// NaN object elsewhere). False for a log without a frame view.
bool read_frame_labels(const EventLog& log, const std::string& requested, Labels& labels) {
  if (!log.dataframe_columns) return false;
  const std::string key = requested.empty() || activity_alias_key(requested) ? std::string("concept:name") : requested;
  // A column of texts is read as numbers (round PO). A case without events has
  // no rows, and the frame is another log's then.
  const bool every_case = std::none_of(log.traces.begin(), log.traces.end(), [](const Trace& trace) { return trace.events.empty(); });
  if (every_case && detail::frame_keys_of_log(log, FrameKeyScope::kDataFrame).contains(key)) {
    if (auto coded = detail::coded_columns(log, {key})) {
      auto& column = coded->columns.at(key);
      const bool texts = !column.times && !column.cases && !column.values.empty() &&
                         std::all_of(column.values.begin(), column.values.end(),
                                     [](const python::Scalar& value) { return value.kind == python::Scalar::Kind::kText; });
      if (texts) {
        for (auto& value : column.values) labels.add({text_token(std::move(value.text)), false, 0});
        if (column.missing) {
          Token none;
          none.value = python::real(std::numeric_limits<double>::quiet_NaN());
          none.id = "Fnan";
          const auto number = labels.add({std::move(none), true, 0});
          std::replace(column.codes.begin(), column.codes.end(), detail::CodedColumn::kMissing, number);
        }
        labels.of = std::move(column.codes);
        labels.case_events = std::move(coded->case_rows);
        labels.frame = true;
        return true;
      }
    }
  }
  // Only the label column is framed (Road Traffic Fines' whole frame took
  // 12 s and 5 GB; round LV); frame_keys names every column.
  const auto frame = dataframe_frame_event_log(log, std::set<std::string>{key});
  if (frame.traces.size() != log.traces.size()) return false;
  if (!frame_keys(frame, FrameKeyScope::kDataFrame).contains(key))
    throw std::invalid_argument("KeyError: \"Columns not found: '" + key + "'\"");
  for (std::size_t t = 0; t < frame.traces.size(); ++t)
    if (frame.traces[t].events.size() != log.traces[t].events.size()) return false;
  const auto column = frame_column_type(frame, key);
  LabelNumbers number(labels);
  for (const auto& trace : frame.traces) {
    labels.case_events.push_back(labels.of.size());
    for (const auto& event : trace.events) {
      const auto cell = frame_scalar(frame, trace, event, key, FrameKeyScope::kDataFrame);
      Token token;
      const bool absent = !cell || python::is_missing(*cell);
      if (!absent) {
        token.value = *cell;
        token.id = python::identity(*cell);
      } else if (column && *column == DataFrameColumnType::kDate) {
        token.nat = true;
        token.id = "NaT";
      } else {
        token.value = python::real(std::numeric_limits<double>::quiet_NaN());
        token.id = column && *column == DataFrameColumnType::kFloat64 ? "Fnan#" + std::to_string(labels.of.size()) : "Fnan";
      }
      labels.of.push_back(number(std::move(token), absent));
    }
  }
  labels.case_events.push_back(labels.of.size());
  labels.frame = true;
  return true;
}

Labels read_labels(const EventLog& log, const std::string& key) {
  Labels labels;
  if (read_frame_labels(log, key, labels)) return labels;
  labels = {};
  LabelNumbers number(labels);
  for (const auto& trace : log.traces) {
    labels.case_events.push_back(labels.of.size());
    for (const auto& event : trace.events) labels.of.push_back(number(text_token(activity_text(event, key)), false));
  }
  labels.case_events.push_back(labels.of.size());
  return labels;
}

std::string_view bytes_of(const std::uint32_t* numbers, std::size_t count) {
  return {reinterpret_cast<const char*>(numbers), count * sizeof *numbers};
}

// The literal attribute `activity` (round KE) is a key of its own.
std::string canonical(const std::string& key) {
  return key == "concept:name" || activity_alias_key(key) ? std::string{"concept:name"} : key;
}

}  // namespace

// Cases mostly take one of far fewer ways, and an event's surroundings are
// those of its place on the way: each way is looked at once.
struct LabelSplit::Found {
  Labels labels;
  std::vector<Token> made;                // the labels that splitting makes
  std::vector<std::uint32_t> way_of;      // by case
  std::vector<std::size_t> way_steps;     // the first step of each way in `new_label`, and the end
  std::vector<std::uint32_t> new_label;   // by step of a way: its place in `made`, or kNone
  std::string target;
  bool writes_all = false;                // events keep their old label in the target too
};

LabelSplit::~LabelSplit() = default;

LabelSplit::LabelSplit(const EventLog& log, const LabelSplittingOptions& options) : log_(log), found_(std::make_unique<Found>()) {
  if (options.variant != LabelSplittingVariant::CONTEXTUAL)
    throw std::invalid_argument("label_splitting: unknown variant");
  if (options.activity_key.empty() || options.target_key.empty())
    throw std::invalid_argument("label_splitting: keys must not be empty");
  if (!std::isfinite(options.min_edge_weight))
    throw std::invalid_argument("label_splitting: min_edge_weight must be finite");
  if (options.prefix_length > 4096 || options.suffix_length > 4096)
    throw std::invalid_argument("label_splitting: context lengths are too large");
  const std::set<std::string> targets(options.target_activities.begin(), options.target_activities.end());
  if (targets.size() != options.target_activities.size())
    throw std::invalid_argument("label_splitting: duplicate target activity");

  auto& found = *found_;
  // Round CR: an upload's labels are its frame's typed cells.
  found.labels = read_labels(log, options.activity_key);
  const auto& labels = found.labels;
  found.target = options.target_key;
  // A separate target column starts as a copy of the activity column, so
  // events that are not relabeled keep their original label there. An
  // upload's target holds the frame's typed values.
  found.writes_all = labels.frame || canonical(options.target_key) != canonical(options.activity_key);

  std::vector<std::pair<std::size_t, std::uint64_t>> ways;  // the first case of each, and how many there are
  {
    std::unordered_map<std::string_view, std::uint32_t> known;
    found.way_of.reserve(log.traces.size());
    for (std::size_t t = 0; t < log.traces.size(); ++t) {
      const auto first = labels.case_events[t];
      const auto [at, added] = known.try_emplace(bytes_of(labels.of.data() + first, labels.case_events[t + 1] - first),
                                                 static_cast<std::uint32_t>(ways.size()));
      if (added) ways.emplace_back(t, 0);
      ++ways[at->second].second;
      found.way_of.push_back(at->second);
    }
  }

  // Only a str label can equal a target activity.
  std::vector<char> chosen;
  for (const auto& label : labels.labels)
    chosen.push_back(targets.empty() || (label.token.value.kind == python::Scalar::Kind::kText && !label.token.nat &&
                                         targets.contains(label.token.value.text)));
  std::vector<Node> met;                       // in the order they are met
  std::vector<std::uint32_t> group_of(labels.labels.size(), kNone);
  std::vector<std::vector<std::uint32_t>> groups;  // the nodes of each activity, in the order it is met
  auto& node_of = found.new_label;             // the node of each step first, its label in the end
  {
    std::unordered_map<std::string, std::uint32_t> known;
    std::vector<std::uint32_t> around;
    for (const auto& [first_case, cases] : ways) {
      found.way_steps.push_back(node_of.size());
      const auto* steps = labels.of.data() + labels.case_events[first_case];
      const auto size = labels.case_events[first_case + 1] - labels.case_events[first_case];
      for (std::size_t i = 0; i < size; ++i) {
        if (!chosen[steps[i]]) {
          node_of.push_back(kNone);
          continue;
        }
        const auto begin = i > options.prefix_length ? i - options.prefix_length : 0;
        const auto end = std::min(size, i + options.suffix_length + 1);
        around.assign(1, labels.labels[steps[i]].same);
        for (auto j = begin; j < end; ++j)
          if (j != i) around.push_back(labels.labels[steps[j]].same);
        const auto [at, added] = known.try_emplace(std::string(bytes_of(around.data(), around.size())), static_cast<std::uint32_t>(met.size()));
        if (added) {
          Node node;
          node.label = steps[i];
          for (auto j = begin; j < end; ++j)
            if (j != i) node.context.push_back(steps[j]);
          auto& group = group_of[around.front()];
          if (group == kNone) {
            group = static_cast<std::uint32_t>(groups.size());
            groups.emplace_back();
          }
          groups[group].push_back(at->second);
          met.push_back(std::move(node));
        }
        met[at->second].events += cases;
        node_of.push_back(at->second);
      }
    }
    found.way_steps.push_back(node_of.size());
  }

  // The modularity optimizer sees one graph containing every selected
  // activity. Although the graph has no cross-activity edges, its global
  // edge-weight total is part of every expected-edge term.
  std::vector<Node> nodes;
  std::vector<std::pair<std::size_t, std::size_t>> group_nodes;
  std::vector<std::uint32_t> label_of_met(met.size(), kNone);
  std::vector<std::uint32_t> met_as;
  for (const auto& group : groups) {
    group_nodes.emplace_back(nodes.size(), nodes.size() + group.size());
    for (const auto node : group) {
      nodes.push_back(std::move(met[node]));
      met_as.push_back(node);
    }
  }
  const auto communities = cluster_nodes(nodes, group_nodes, labels, options.min_edge_weight);
  // A community's nodes are of one activity: edges join no others.
  std::vector<std::vector<const Community*>> of_group(groups.size());
  const auto group_of_node = [&](std::size_t node) {
    return group_of[labels.labels[nodes[node].label].same];
  };
  for (const auto& community : communities) of_group[group_of_node(community.nodes.front())].push_back(&community);
  // Round CR: the reference relabels community by community, largest first
  // (the graph library's order), and a split label that is no str fails
  // there: label + suffix is a TypeError (observed black-box).
  for (const auto& community : communities) {
    const auto& activity = labels.labels[nodes[community.nodes.front()].label].token;
    if (of_group[group_of_node(community.nodes.front())].size() < 2) continue;
    if (activity.nat || activity.value.kind != python::Scalar::Kind::kText)
      throw std::invalid_argument("TypeError: unsupported operand type(s) for +: '" + type_name(activity) + "' and 'str'");
  }
  for (auto& own : of_group) {
    if (own.size() < 2) continue;
    const auto events = [&](const Community* community) {
      std::uint64_t sum = 0;
      for (const auto node : community->nodes) sum += nodes[node].events;
      return sum;
    };
    std::vector<std::pair<std::uint64_t, const Community*>> sized;
    for (const auto* community : own) sized.emplace_back(events(community), community);
    std::sort(sized.begin(), sized.end(), [](const auto& left, const auto& right) {
      if (left.first != right.first) return left.first > right.first;
      return left.second->output_order > right.second->output_order;
    });
    const auto& text = labels.labels[nodes[sized.front().second->nodes.front()].label].token.value.text;
    for (std::size_t i = 0; i < sized.size(); ++i) {
      for (const auto node : sized[i].second->nodes) label_of_met[met_as[node]] = static_cast<std::uint32_t>(found.made.size());
      found.made.push_back(text_token(text + options.activities_suffix + std::to_string(i)));
    }
  }
  for (auto& step : node_of)
    if (step != kNone) step = label_of_met[step];

  // What the target says before and after, over all events.
  std::vector<std::string> kept, made;
  for (const auto& label : labels.labels) kept.push_back(label.missing ? std::string{} : display(label.token));
  for (const auto& token : found.made) made.push_back(token.value.text);
  const auto before = [&](const Event& event) -> std::string_view {
    if (activity_field(event, found.target)) return event.activity;
    const auto* attribute = event.attribute(found.target);
    return attribute ? std::string_view(*attribute) : std::string_view{};
  };
  std::atomic<std::uint64_t> changed{0};
  std::atomic<bool> complete{true};
  detail::in_parallel_parts(log.traces.size(), 5000, [&](std::size_t begin, std::size_t end) {
    std::uint64_t own = 0;
    bool full = true;
    for (auto t = begin; t < end; ++t) {
      const auto* step = node_of.data() + found.way_steps[found.way_of[t]];
      const auto* label = labels.of.data() + labels.case_events[t];
      for (const auto& event : log.traces[t].events) {
        const auto old = before(event);
        const std::string_view output = *step != kNone ? std::string_view(made[*step]) : found.writes_all ? std::string_view(kept[*label]) : old;
        own += output != old;
        full = full && !output.empty();
        ++step;
        ++label;
      }
    }
    changed += own;
    if (!full) complete = false;
  });
  changed_ = changed;
  complete_ = complete;
}

Trace LabelSplit::relabelled(std::size_t index) const {
  const auto& source = log_.traces[index];
  const auto& found = *found_;
  auto trace = detail::shared_case(source);
  const auto* step = found.new_label.data() + found.way_steps[found.way_of[index]];
  const auto* number = found.labels.of.data() + found.labels.case_events[index];
  for (std::size_t e = 0; e < source.events.size(); ++e) {
    const bool split = step[e] != kNone;
    if (!split && !found.writes_all) continue;
    const auto& label = found.labels.labels[number[e]];
    const auto& token = split ? found.made[step[e]] : label.token;
    const auto& event = source.events.get()[e];
    // The activity it has already, written as it would be: nothing to do, and
    // the case's events stay those of the log.
    if (token.value.kind == python::Scalar::Kind::kText && !token.nat && activity_field(event, found.target) &&
        event.activity == token.value.text && event.activity_state == FirstClassAttributeState::kPresent &&
        !event.activity_source_key.empty() && !event.activity_attribute) continue;
    set_label(trace.events.vec()[e], found.target, token, !split && label.missing);
  }
  return trace;
}

const std::string* LabelSplit::label(std::size_t trace, std::size_t event) const {
  const auto& found = *found_;
  const auto made = found.new_label[found.way_steps[found.way_of[trace]] + event];
  const auto& old = found.labels.labels[found.labels.of[found.labels.case_events[trace] + event]];
  const auto& token = made != kNone ? found.made[made] : old.token;
  if (token.value.kind != python::Scalar::Kind::kText || token.nat || (made == kNone && old.missing)) return nullptr;
  return &token.value.text;
}

EventLog LabelSplit::first_cases(std::size_t most) const {
  EventLog result;
  copy_event_log_context(log_, result);
  const auto cases = std::min(most, log_.traces.size());
  result.traces.resize(cases);
  detail::in_parallel_parts(cases, 2000, [&](std::size_t begin, std::size_t end) {
    for (auto t = begin; t < end; ++t) result.traces[t] = relabelled(t);
  });
  return result;
}

LabelSplittingResult split_activity_labels(const EventLog& log, const LabelSplittingOptions& options) {
  const LabelSplit split(log, options);
  return {options.variant, split.first_cases(log.traces.size())};
}

}  // namespace minera
