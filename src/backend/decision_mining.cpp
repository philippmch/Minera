#include "minera/decision_mining.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_set>
#include <utility>
#include <vector>

#include "minera/conformance.hpp"
#include "decision_choices.hpp"
#include "parallel_parts.hpp"

namespace minera {
namespace {

// Parses a full numeric literal; partial parses ("12 kg") are not numbers.
// "nan" and "inf" parse, but no threshold lies beside them. `text` ends in a
// NUL.
std::optional<double> parse_number(std::string_view text) {
  if (text.empty()) return std::nullopt;
  char* end = nullptr;
  const double value = std::strtod(text.data(), &end);
  if (end != text.data() + text.size() ) return std::nullopt;
  return value;
}

// An attribute's values read as numbers, and their order by it: what the
// split search asks of each value again in every node.
struct NumberedColumn {
  const detail::DecisionColumn* column = nullptr;
  std::vector<double> number;      // by cell; NaN where the text is no finite number
  std::vector<char> text;          // by cell; whether it is no number at all
  std::vector<std::uint32_t> rank; // by cell; order of the finite numbers, then the rest
};

NumberedColumn number_column(const detail::DecisionColumn& column) {
  NumberedColumn out{&column, {}, {}, {}};
  const std::size_t cells = column.values.size() + 1;
  out.number.assign(cells, std::numeric_limits<double>::quiet_NaN());
  out.text.assign(cells, 0);
  std::vector<std::uint32_t> numeric;
  for (std::size_t cell = 1; cell < cells; ++cell) {
    const auto number = parse_number(column.values[cell - 1]);
    if (!number) {
      out.text[cell] = 1;
    } else if (std::isfinite(*number)) {
      out.number[cell] = *number;
      numeric.push_back(static_cast<std::uint32_t>(cell));
    }
  }
  std::sort(numeric.begin(), numeric.end(),
            [&](std::uint32_t a, std::uint32_t b) { return out.number[a] < out.number[b]; });
  out.rank.assign(cells, static_cast<std::uint32_t>(numeric.size()));
  for (std::size_t i = 0; i < numeric.size(); ++i) out.rank[numeric[i]] = static_cast<std::uint32_t>(i);
  return out;
}

double gini_impurity(const std::vector<std::uint64_t>& counts,
                     std::uint64_t total) {
  if (total == 0) return 0.0;
  double impurity = 1.0;
  for (const std::uint64_t count : counts) {
    const double share = static_cast<double>(count) / static_cast<double>(total);
    impurity -= share * share;
  }
  return impurity;
}

struct SplitCandidate {
  double gain = 0.0;
  std::size_t column = 0;
  bool numeric = false;
  std::uint32_t cell = 0;  // equality splits
  double threshold = 0.0;  // threshold splits
};

// Counts of the choices by value and branch, kept between nodes so that only
// the values a node holds are touched.
struct ValueCounts {
  std::vector<std::uint32_t> by_branch;  // cell * branches + branch
  std::vector<std::uint32_t> total;      // by cell
  std::vector<std::uint32_t> met;        // the cells counted
};

// The best binary split of the node's choices on one attribute, judged by
// Gini gain, or nullopt when nothing beats leaving the node a leaf. An
// attribute whose values here are all numbers offers threshold splits at
// midpoints between consecutive distinct ones; every attribute offers
// equality splits on its most frequent values. Choices missing the attribute
// fall to the else side, so a split never needs it to be known everywhere, and
// so do "nan" and "inf" at a threshold.
std::optional<SplitCandidate> best_split_of(const NumberedColumn& numbered, std::size_t column_index,
                                            const std::vector<detail::DecisionChoice>& choices,
                                            const std::vector<std::uint64_t>& node_counts,
                                            double node_impurity, const DecisionMiningOptions& options,
                                            ValueCounts& counts) {
  const auto& column = *numbered.column;
  const auto total = static_cast<std::uint64_t>(choices.size());
  const std::size_t branches = node_counts.size();
  const std::size_t cells = column.values.size() + 1;
  if (counts.total.size() < cells) counts.total.resize(cells, 0);
  if (counts.by_branch.size() < cells * branches) counts.by_branch.resize(cells * branches, 0);
  std::uint64_t present = 0;
  bool all_numeric = true;
  for (const auto& choice : choices) {
    const std::uint32_t cell = column.cell(choice.context);
    if (cell == 0) continue;
    ++present;
    if (counts.total[cell]++ == 0) {
      counts.met.push_back(cell);
      if (numbered.text[cell]) all_numeric = false;
    }
    ++counts.by_branch[cell * branches + choice.branch];
  }

  std::optional<SplitCandidate> best;
  std::vector<std::uint64_t> then_counts(branches), else_counts(branches);
  const auto consider = [&](std::uint64_t then_total, SplitCandidate split) {
    const std::uint64_t else_total = total - then_total;
    if (then_total < options.min_leaf || else_total < options.min_leaf) return;
    for (std::size_t b = 0; b < branches; ++b) {
      else_counts[b] = node_counts[b] - then_counts[b];
    }
    const double weighted =
        (static_cast<double>(then_total) * gini_impurity(then_counts, then_total) +
         static_cast<double>(else_total) * gini_impurity(else_counts, else_total)) /
        static_cast<double>(total);
    split.gain = node_impurity - weighted;
    if (split.gain <= options.min_gain) return;
    if (!best || split.gain > best->gain) best = split;
  };

  if (all_numeric && !counts.met.empty()) {
    std::sort(counts.met.begin(), counts.met.end(),
              [&](std::uint32_t a, std::uint32_t b) { return numbered.rank[a] < numbered.rank[b]; });
    std::size_t boundaries = 0;  // between consecutive distinct numbers
    for (std::size_t i = 0; i + 1 < counts.met.size(); ++i)
      if (numbered.number[counts.met[i]] < numbered.number[counts.met[i + 1]]) ++boundaries;
    const std::size_t step = boundaries > options.max_thresholds
        ? (boundaries + options.max_thresholds - 1) / options.max_thresholds : 1;
    std::uint64_t then_total = 0;
    std::size_t boundary = 0;
    for (std::size_t i = 0; i + 1 < counts.met.size(); ++i) {
      const std::uint32_t cell = counts.met[i];
      then_total += counts.total[cell];
      for (std::size_t b = 0; b < branches; ++b) then_counts[b] += counts.by_branch[cell * branches + b];
      const double here = numbered.number[cell], next = numbered.number[counts.met[i + 1]];
      if (!(here < next)) continue;
      if (boundary++ % step == 0) consider(then_total, {0.0, column_index, true, 0, (here + next) / 2.0});
    }
  }

  // One value everywhere separates nothing.
  if (counts.met.size() >= 2 || present != total) {
    const std::size_t listed = std::min(counts.met.size(), options.max_categories);
    std::partial_sort(counts.met.begin(), counts.met.begin() + static_cast<std::ptrdiff_t>(listed), counts.met.end(),
                      [&](std::uint32_t a, std::uint32_t b) {
                        return counts.total[a] != counts.total[b] ? counts.total[a] > counts.total[b]
                                                                  : column.values[a - 1] < column.values[b - 1];
                      });
    for (std::size_t v = 0; v < listed; ++v) {
      const std::uint32_t cell = counts.met[v];
      for (std::size_t b = 0; b < branches; ++b) then_counts[b] = counts.by_branch[cell * branches + b];
      consider(counts.total[cell], {0.0, column_index, false, cell, 0.0});
    }
  }

  for (const auto cell : counts.met) {
    counts.total[cell] = 0;
    std::fill_n(counts.by_branch.begin() + static_cast<std::ptrdiff_t>(cell * branches), branches, 0);
  }
  counts.met.clear();
  return best;
}

// Grows the trees of a log's decision points.
class TreeBuilder {
 public:
  TreeBuilder(const std::vector<detail::DecisionColumn>& columns, const DecisionMiningOptions& options)
      : options_(options), columns_(columns.size()) {
    detail::in_parallel_parts(columns.size(), 1, [&](std::size_t begin, std::size_t end) {
      for (std::size_t i = begin; i < end; ++i) columns_[i] = number_column(columns[i]);
    });
  }

  // Grows the tree depth-first into `nodes`; returns the new node's index.
  int build(std::vector<detail::DecisionChoice> choices, std::size_t branches, std::size_t depth,
            std::vector<DecisionNode>& nodes) const {
    std::vector<std::uint64_t> counts(branches, 0);
    for (const auto& choice : choices) ++counts[choice.branch];
    const std::uint64_t most = *std::max_element(counts.begin(), counts.end());
    const int index = static_cast<int>(nodes.size());
    nodes.push_back(DecisionNode{std::move(counts), {}, -1, -1});
    if (most == choices.size() || depth >= options_.max_depth || choices.size() < options_.min_split)
      return index;

    const auto split = best_split(choices, nodes.back().branch_counts);
    if (!split) return index;
    const auto& column = columns_[split->column];
    // The threshold itself decides, as for a new case: a midpoint may round
    // to the upper number.
    const auto satisfied = [&](const detail::DecisionChoice& choice) {
      const std::uint32_t cell = column.column->cell(choice.context);
      return split->numeric ? column.number[cell] <= split->threshold : cell == split->cell;
    };
    std::vector<detail::DecisionChoice> then_choices, else_choices;
    for (const auto& choice : choices) (satisfied(choice) ? then_choices : else_choices).push_back(choice);
    std::vector<detail::DecisionChoice>().swap(choices);

    const int then_child = build(std::move(then_choices), branches, depth + 1, nodes);
    const int else_child = build(std::move(else_choices), branches, depth + 1, nodes);
    auto& node = nodes[static_cast<std::size_t>(index)];
    node.split = DecisionSplit{column.column->key, split->numeric,
                               split->numeric ? std::string() : std::string(column.column->values[split->cell - 1]),
                               split->threshold};
    node.then_child = then_child;
    node.else_child = else_child;
    return index;
  }

 private:
  // The best split over all attributes; of equal ones the first attribute's.
  std::optional<SplitCandidate> best_split(const std::vector<detail::DecisionChoice>& choices,
                                           const std::vector<std::uint64_t>& node_counts) const {
    const double impurity = gini_impurity(node_counts, choices.size());
    std::vector<std::optional<SplitCandidate>> found(columns_.size());
    // Columns differ much in work, so each thread takes the next one.
    std::atomic<std::size_t> next{0};
    const std::size_t work = columns_.size() * choices.size();
    detail::in_parallel_parts(std::min<std::size_t>(columns_.size(), 1 + work / kChoicesPerThread), 1,
                              [&](std::size_t, std::size_t) {
      ValueCounts counts;
      for (std::size_t i; (i = next.fetch_add(1)) < columns_.size();)
        found[i] = best_split_of(columns_[i], i, choices, node_counts, impurity, options_, counts);
    });
    std::optional<SplitCandidate> best;
    for (const auto& candidate : found)
      if (candidate && (!best || candidate->gain > best->gain)) best = candidate;
    return best;
  }

  static constexpr std::size_t kChoicesPerThread = 262144;
  const DecisionMiningOptions& options_;
  std::vector<NumberedColumn> columns_;
};

// Whether a leaf's choices are told right: the share of the branch it names.
std::uint64_t told_right(const std::vector<DecisionNode>& nodes) {
  std::uint64_t right = 0;
  for (const auto& node : nodes)
    if (node.then_child < 0) right += *std::max_element(node.branch_counts.begin(), node.branch_counts.end());
  return right;
}

// Display label for one outgoing transition of a decision place: a visible
// transition is its activity; a silent one is described by the visible
// activities it silently leads to (an over-approximating reachability that
// treats each place independently — a label, not a semantics).
std::string branch_label(const PetriNet& net, std::size_t transition) {
  const auto& start = net.transitions()[transition];
  if (!start.silent()) return net.activities()[*start.activity];

  std::vector<char> place_seen(net.place_count(), 0);
  std::vector<std::size_t> stack;
  for (const std::size_t place : start.outputs) {
    if (!place_seen[place]) {
      place_seen[place] = 1;
      stack.push_back(place);
    }
  }
  std::vector<std::string> reachable;
  std::unordered_set<std::string> named;
  bool reaches_sink = false;
  while (!stack.empty()) {
    const std::size_t place = stack.back();
    stack.pop_back();
    if (place == net.sink()) reaches_sink = true;
    for (std::size_t t = 0; t < net.transitions().size(); ++t) {
      const auto& candidate = net.transitions()[t];
      const bool touches =
          std::find(candidate.inputs.begin(), candidate.inputs.end(), place) !=
          candidate.inputs.end();
      if (!touches) continue;
      if (candidate.silent()) {
        for (const std::size_t out : candidate.outputs) {
          if (!place_seen[out]) {
            place_seen[out] = 1;
            stack.push_back(out);
          }
        }
      } else {
        const auto& name = net.activities()[*candidate.activity];
        if (named.insert(name).second) reachable.push_back(name);
      }
    }
  }

  std::string label = "\xE2\x86\x92 ";  // "→ "
  if (reachable.empty()) {
    label += reaches_sink ? "(end)" : "(silent)";
    return label;
  }
  const std::size_t listed = std::min<std::size_t>(reachable.size(), 3);
  for (std::size_t i = 0; i < listed; ++i) {
    if (i > 0) label += ", ";
    label += reachable[i];
  }
  if (reachable.size() > listed) label += ", \xE2\x80\xA6";  // ", …"
  return label;
}

}  // namespace

namespace detail {

void check_decision_mining_options(const DecisionMiningOptions& options) {
  if (options.max_depth > 64)
    throw std::invalid_argument("decision mining max_depth exceeds 64");
  if (options.min_split < 2)
    throw std::invalid_argument("decision mining min_split must be at least 2");
  if (options.min_leaf == 0)
    throw std::invalid_argument("decision mining min_leaf must be positive");
  if (options.max_categories == 0 || options.max_thresholds == 0)
    throw std::invalid_argument("decision mining candidate limits must be positive");
  if (!std::isfinite(options.min_gain) || options.min_gain < 0.0)
    throw std::invalid_argument(
        "decision mining min_gain must be finite and non-negative");
  for (const auto& attribute : options.attributes) {
    if (attribute.empty())
      throw std::invalid_argument("decision mining attributes must be non-empty");
  }
}

std::string decision_branch_label(const PetriNet& net, std::size_t transition) {
  return branch_label(net, transition);
}

DecisionMiningResult mine_decisions(const EventLog& log, const PetriNet& net,
                                    const DecisionMiningOptions& options, const DecisionReplayPaths& paths) {
  DecisionMiningResult result;
  result.trace_count = log.trace_count();
  result.activity_attribute = options.activity_attribute.empty()
                                  ? "concept:name"
                                  : options.activity_attribute;

  result.observed_traces = paths.observed_traces();
  result.replayed_traces = paths.replayed_traces;
  result.aligned_traces = paths.aligned_traces;
  result.alignment_failures = paths.alignment_failures;

  DecisionChoiceOptions scope;
  scope.include_trace_attributes = options.include_trace_attributes;
  scope.attributes = options.attributes;
  auto observed = collect_decision_choices(log, net, paths, scope);
  const TreeBuilder trees(observed.columns, options);
  for (std::size_t d = 0; d < observed.places.size(); ++d) {
    auto& choices = observed.choices[d];
    if (choices.empty()) continue;  // the log never reached this choice
    DecisionPoint point;
    point.place = observed.places[d];
    for (const std::size_t t : observed.outgoing[d]) {
      point.branches.push_back(branch_label(net, t));
    }
    point.observations = choices.size();
    trees.build(std::move(choices), point.branches.size(), 0, point.nodes);

    const auto& root = point.nodes.front().branch_counts;
    point.majority_share =
        static_cast<double>(*std::max_element(root.begin(), root.end())) /
        static_cast<double>(point.observations);
    point.accuracy = static_cast<double>(told_right(point.nodes)) /
                     static_cast<double>(point.observations);
    result.decision_points.push_back(std::move(point));
  }

  // Most-consulted decision points first, so the interesting choices lead.
  std::stable_sort(result.decision_points.begin(), result.decision_points.end(),
                   [](const DecisionPoint& a, const DecisionPoint& b) {
                     return a.observations > b.observations;
                   });
  return result;
}

}  // namespace detail

DecisionMiningResult mine_decisions(const EventLog& log, const PetriNet& net,
                                    const DecisionMiningOptions& options) {
  detail::check_decision_mining_options(options);
  // Every distinct activity variant is replayed once. Deviating variants
  // receive an alignment path, so both clean and non-fitting traces expose
  // the same model-choice observations to the tree learner.
  return detail::mine_decisions(log, net, options,
                                detail::collect_decision_replay_paths(log, net, options.activity_attribute));
}

}  // namespace minera
