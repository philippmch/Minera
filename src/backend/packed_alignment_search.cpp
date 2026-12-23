#include "packed_alignment_search.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <bit>
#include <cmath>
#include <limits>
#include <queue>
#include <span>
#include <unordered_map>

namespace minera::detail {
namespace {

// Read by the threads of one alignment, set only around one by a test.
std::atomic<bool> g_enabled{true};

constexpr std::uint32_t kNone = std::numeric_limits<std::uint32_t>::max();
constexpr std::uint64_t kOnes = 0x1111111111111111ULL;  // one token on each place of a word
constexpr std::size_t kPlacesPerWord = 16;
constexpr unsigned kMostTokens = 15;
// A workspace whose marking graph outgrew this starts the next trace anew.
constexpr std::size_t kMarkingGraphBytes = std::size_t{256} << 20;
// The table of one search's costs; past it the caller's own search answers.
constexpr std::size_t kRowBytes = std::size_t{512} << 20;
// Round MQ: on a net of more places times transitions than this (some
// hundred steps, wide open) every marking takes a quarter of a kilobyte and
// leads to a hundred others: four searches within their bounds on states
// held 8 GB. A search on such a net stops as at its bound once what it met
// takes this much. Smaller nets keep their bounds.
constexpr std::size_t kLargeNetCells = 200'000;
constexpr std::size_t kLargeNetSearchBytes = std::size_t{256} << 20;
// The guided search solves the marking equation at its first states and then
// now and then, and keeps the weights that raised a bound.
constexpr std::size_t kStatesPerEquation = 200;
constexpr std::size_t kMostEquations = 500;
constexpr std::size_t kLanes = 8;
constexpr std::size_t kWeightBlocks = 8;
constexpr std::size_t kMostWeights = kLanes * kWeightBlocks;
constexpr std::size_t kMostProgramSteps = 2'000;
// Weights kept to tell a deviating trace without a walk.
constexpr std::size_t kMostRootWeights = 64;
// Markings that the silent moves before one visible move may lead through.
constexpr std::size_t kMostSilentMarkings = 2'000;
// Taken off a bound before it is rounded up to a whole cost.
constexpr double kBoundRounding = 1e-5;

// The places of a word that hold a token, one bit each (the low one of four).
constexpr std::uint64_t marked(std::uint64_t word) {
  word |= word >> 2;
  return (word | word >> 1) & kOnes;
}
// The places of a word that hold kMostTokens.
constexpr std::uint64_t full(std::uint64_t word) {
  word &= word >> 2;
  return (word & word >> 1) & kOnes;
}

std::uint64_t mixed(std::uint64_t value) {
  value ^= value >> 32;
  value *= 0xd6e8feb86659fd93ULL;
  return value ^ value >> 32;
}

}  // namespace

class PackedAlignmentSearch::Workspace {
 public:
  explicit Workspace(const PackedAlignmentSearch& search) : s_(search), next_(search.words_) {
    forget_markings();
  }

  std::optional<Outcome> align(const std::vector<std::optional<std::size_t>>& trace, const Limits& limits) {
    if (marking_bytes() > kMarkingGraphBytes) forget_markings();
    // Where the guided search follows, a place with too many tokens stops the
    // others only: they pile up on the way to costs it need not go through.
    const bool sooner = limits.guided != 0 && limits.states_at_last > limits.states;
    bool overflowed = false;
    const auto gave_up = [&] {
      if (!overflow_) return false;
      overflowed = true;
      if (sooner) overflow_ = false;
      return !sooner;
    };
    // A trace with an activity the net lacks has no free run to look for.
    // Nor has one whose steps alone rule it out (the marking equation).
    if (std::all_of(trace.begin(), trace.end(), [](const auto& id) { return id.has_value(); }) &&
        !known_to_deviate(trace)) {
      auto walked = walk(trace, limits.free_walk, false, limits);
      if (!walked && !overflow_ && !must_deviate(trace)) walked = walk(trace, limits.guided_walk, true, limits);
      if (gave_up()) return std::nullopt;
      if (walked) return walked;
    }
    std::optional<Outcome> outcome;
    if (!overflowed) outcome = cost_ordered(trace, limits, limits.states);
    if (gave_up()) return std::nullopt;
    if (!outcome) outcome.emplace().capped = true;
    const auto may_go_on = [&] {
      return outcome->capped && (limits.guided != 0 || limits.late != 0) && !(limits.stopped && limits.stopped());
    };
    if (limits.guided != 0 && may_go_on()) guided_search(trace, limits, limits.guided, *outcome);
    if (limits.late != 0 && may_go_on()) {
      // What this one leaves the cost-ordered search does not settle.
      if (late_search(trace, limits, *outcome)) {
        outcome->late = outcome->capped;
        return outcome;
      }
      guided_search(trace, limits, limits.late, *outcome);
    }
    if (sooner && !overflowed && may_go_on()) {
      auto last = cost_ordered(trace, limits, limits.states_at_last);
      if (last) {
        last->visited += outcome->visited;
        last->arcs += outcome->arcs;
        last->queued = std::max(last->queued, outcome->queued);
        last->closed = std::max(last->closed, outcome->closed);
      }
      return last;
    }
    return outcome;
  }

 private:
  struct Arc {
    std::uint32_t transition, marking;
  };
  struct Record {
    std::uint32_t parent, marking, transition;
    std::uint32_t position : 30;
    std::uint32_t kind : 2;
  };
  // A visible transition with the silent ones fired for it, as late as they
  // can be: silents_[first .. first + count), in order, then `transition`.
  struct LateStep {
    std::uint32_t transition, marking, first, count;
  };
  // A marking's row in the table of this search, when `search` is its number.
  struct Row {
    std::uint32_t search = 0, number = 0;
  };

  struct RootWeights {
    double marking = 0.0;
    MarkingEquationBound::Weights weights;
  };

  // --- the marking graph, kept from trace to trace ---

  void forget_markings() {
    pool_.clear();
    pool_.shrink_to_fit();
    arcs_.clear();
    arcs_.shrink_to_fit();
    first_arc_.clear();
    arc_count_.clear();
    rows_.clear();
    met_in_.clear();
    late_steps_.clear();
    late_steps_.shrink_to_fit();
    silents_.clear();
    silents_.shrink_to_fit();
    first_late_step_.clear();
    late_step_count_.clear();
    ends_.clear();
    slots_.assign(1024, kNone);
    initial_ = intern(s_.initial_.data());
    final_ = intern(s_.final_.data());
  }

  std::size_t marking_bytes() const {
    return pool_.size() * sizeof(std::uint64_t) + arcs_.size() * sizeof(Arc) + first_arc_.size() * 20 +
           slots_.size() * sizeof(std::uint32_t) + late_steps_.size() * sizeof(LateStep) +
           (silents_.size() + 2 * late_step_count_.size()) * sizeof(std::uint32_t);
  }

  std::uint64_t hash(const std::uint64_t* words) const {
    std::uint64_t value = 0x9e3779b97f4a7c15ULL;
    for (std::size_t w = 0; w < s_.words_; ++w) value = mixed(value ^ words[w]);
    return value;
  }

  // `words` is not a row of the pool.
  std::uint32_t intern(const std::uint64_t* words) {
    const std::size_t width = s_.words_;
    std::size_t slot = hash(words) & (slots_.size() - 1);
    for (; slots_[slot] != kNone; slot = (slot + 1) & (slots_.size() - 1))
      if (std::equal(words, words + width, pool_.data() + slots_[slot] * width)) return slots_[slot];
    const auto id = static_cast<std::uint32_t>(first_arc_.size());
    slots_[slot] = id;
    pool_.insert(pool_.end(), words, words + width);
    first_arc_.push_back(0);
    arc_count_.push_back(kNone);
    rows_.emplace_back();
    if (first_arc_.size() * 2 > slots_.size()) {
      std::vector<std::uint32_t> larger(slots_.size() * 2, kNone);
      for (std::uint32_t known = 0; known <= id; ++known) {
        std::size_t place = hash(pool_.data() + known * width) & (larger.size() - 1);
        while (larger[place] != kNone) place = (place + 1) & (larger.size() - 1);
        larger[place] = known;
      }
      slots_ = std::move(larger);
    }
    return id;
  }

  // The enabled transitions of a marking, ascending, with the markings they
  // lead to. Sets overflow_ when a place would hold too many tokens.
  void expand(std::uint32_t marking) {
    if (arc_count_[marking] != kNone) return;
    const std::size_t width = s_.words_;
    row_.assign(pool_.begin() + marking * width, pool_.begin() + (marking + 1) * width);
    fired_ = s_.waiting_on_none_;
    for (std::size_t w = 0; w < width; ++w)
      for (std::uint64_t bits = marked(row_[w]); bits != 0; bits &= bits - 1) {
        const auto place = w * kPlacesPerWord + static_cast<std::size_t>(std::countr_zero(bits)) / 4;
        for (const std::uint32_t t : s_.waiting_on_[place]) {
          const auto& takes = s_.transitions_[t].takes;
          bool enabled = true;
          for (std::size_t k = 0; k < width && enabled; ++k) enabled = (takes[k] & ~marked(row_[k])) == 0;
          if (enabled) fired_.push_back(t);
        }
      }
    std::sort(fired_.begin(), fired_.end());
    const std::size_t first = arcs_.size();
    for (const std::uint32_t t : fired_) {
      const auto& transition = s_.transitions_[t];
      for (std::size_t k = 0; k < width; ++k) {
        const std::uint64_t left = row_[k] - transition.takes[k];
        if ((full(left) & transition.gives[k]) != 0) {
          overflow_ = true;
          arcs_.resize(first);
          return;
        }
        next_[k] = left + transition.gives[k];
      }
      arcs_.push_back({t, intern(next_.data())});
    }
    first_arc_[marking] = first;
    arc_count_[marking] = static_cast<std::uint32_t>(arcs_.size() - first);
  }

  std::vector<int> tokens(std::uint32_t marking) const {
    std::vector<int> result(s_.places_);
    const std::uint64_t* row = pool_.data() + marking * s_.words_;
    for (std::size_t p = 0; p < s_.places_; ++p)
      result[p] = static_cast<int>(row[p / kPlacesPerWord] >> (p % kPlacesPerWord * 4) & kMostTokens);
    return result;
  }

  // --- the product states (marking, trace position) of one search: for each
  // marking it meets a row of the cheapest cost by position ---

  void begin_search(std::size_t length) {
    if (s_.large_ && marking_bytes() > kMarkingGraphBytes) forget_markings();
    if (++search_number_ == 0) {
      std::fill(rows_.begin(), rows_.end(), Row{});
      std::fill(met_in_.begin(), met_in_.end(), 0u);
      search_number_ = 1;
    }
    width_ = length + 1;
    rows_used_ = 0;
    closed_ = 0;
    records_.clear();
    met_ = 0;
    met_arcs_ = 0;
  }

  // Counts a marking's successors as met by this search, on a large net. The
  // count does not depend on what earlier traces left in the graph.
  void meet(std::size_t first, std::size_t end) {
    if (!s_.large_) return;
    met_arcs_ += end - first;
    if (met_in_.size() < rows_.size()) met_in_.resize(rows_.size(), 0);
    for (std::size_t a = first; a < end; ++a) {
      std::uint32_t& last = met_in_[arcs_[a].marking];
      if (last == search_number_) continue;
      last = search_number_;
      ++met_;
    }
  }

  // Whether what this search met on a large net takes all it may, with
  // `row_bytes` for each marking's row.
  bool spent(std::size_t row_bytes) const {
    return s_.large_ && met_ * (s_.words_ * sizeof(std::uint64_t) + 40) + met_arcs_ * sizeof(Arc) +
                                rows_used_ * row_bytes + records_.size() * sizeof(Record) >
                            kLargeNetSearchBytes;
  }

  template <typename Cost>
  static constexpr Cost kUnmet = std::numeric_limits<Cost>::max();

  // The marking's row, or null once the table is as large as it may grow.
  template <typename Cost>
  Cost* row(std::vector<Cost>& costs, std::uint32_t marking) {
    Row& known = rows_[marking];
    if (known.search != search_number_) {
      const std::size_t end = (rows_used_ + 1) * width_;
      if (end * sizeof(Cost) > kRowBytes) {
        overflow_ = true;
        return nullptr;
      }
      known = {search_number_, static_cast<std::uint32_t>(rows_used_++)};
      if (end > costs.size()) costs.resize(std::max(end, costs.size() * 2));
      std::fill_n(costs.data() + (end - width_), width_, kUnmet<Cost>);
    }
    return costs.data() + known.number * width_;
  }

  static Record record(std::uint32_t parent, std::uint32_t marking, std::uint32_t position, std::uint32_t transition,
                       StepKind kind) {
    return {parent, marking, transition, position, static_cast<std::uint32_t>(kind)};
  }

  Outcome outcome_of(std::uint32_t record) const {
    Outcome result;
    std::vector<std::uint32_t> chain;
    for (std::uint32_t r = record; r != kNone; r = records_[r].parent) chain.push_back(r);
    std::reverse(chain.begin(), chain.end());
    result.steps.reserve(chain.size() - 1);
    result.markings.reserve(chain.size());
    for (const std::uint32_t r : chain) {
      result.markings.push_back(tokens(records_[r].marking));
      if (records_[r].parent != kNone) result.steps.push_back({static_cast<StepKind>(records_[r].kind), records_[r].transition});
    }
    return result;
  }

  // The greedy walk over the free moves: furthest into the trace first, then
  // fewest silent moves, then first found.
  std::optional<Outcome> walk(const std::vector<std::optional<std::size_t>>& trace, std::size_t limit, bool guided,
                              const Limits& limits) {
    struct Entry {
      std::uint32_t position, silent, record;
      bool operator<(const Entry& other) const {
        if (position != other.position) return position < other.position;
        if (silent != other.silent) return silent > other.silent;
        return record > other.record;
      }
    };
    const auto length = static_cast<std::uint32_t>(trace.size());
    begin_search(length);
    std::priority_queue<Entry> open;
    records_.push_back(record(kNone, initial_, 0, 0, StepKind::kModel));
    *row(narrow_, initial_) = 0;
    ++closed_;
    open.push({0, 0, 0});
    std::size_t walked = 0, arcs = 0;
    while (!open.empty() && walked < limit && !spent(width_)) {
      const Entry entry = open.top();
      open.pop();
      ++walked;
      const std::uint32_t marking = records_[entry.record].marking, position = entry.position;
      if (position == length && marking == final_) {
        Outcome result = outcome_of(entry.record);
        result.visited = walked;
        result.queued = records_.size();
        result.arcs = arcs;
        result.closed = closed_;
        return result;
      }
      if ((walked & 255u) == 0 && limits.stopped && limits.stopped()) break;
      expand(marking);
      if (overflow_) return std::nullopt;
      const std::vector<char>* helps = guided ? &helpful(trace, position) : nullptr;
      const std::size_t first = first_arc_[marking], end = first + arc_count_[marking];
      meet(first, end);
      for (std::size_t a = first; a < end; ++a) {
        const Arc arc = arcs_[a];
        const auto& transition = s_.transitions_[arc.transition];
        const bool sync = !transition.silent && position < length && transition.activity == *trace[position];
        if (!sync && !transition.silent) continue;
        if (helps && !sync && !(*helps)[arc.transition]) continue;
        ++arcs;
        const std::uint32_t reached = sync ? position + 1 : position;
        std::uint8_t* const met = row(narrow_, arc.marking);
        if (met == nullptr) return std::nullopt;
        if (met[reached] != kUnmet<std::uint8_t>) continue;
        met[reached] = 0;
        ++closed_;
        const std::uint32_t silent = entry.silent + (sync ? 0 : 1);
        records_.push_back(record(entry.record, arc.marking, reached, arc.transition,
                                  sync ? StepKind::kSynchronous : StepKind::kModel));
        open.push({reached, silent, static_cast<std::uint32_t>(records_.size() - 1)});
      }
    }
    return std::nullopt;
  }

  std::optional<Outcome> cost_ordered(const std::vector<std::optional<std::size_t>>& trace, const Limits& limits,
                                      std::size_t states) {
    auto outcome = search(trace, limits, states, narrow_);
    if (!outcome && too_costly_) outcome = search(trace, limits, states, wide_);
    return outcome;
  }

  // The cost-ordered search. Every move costs 0 or 1, so two lists in the
  // order of arrival are its queue: this cost's states and the next one's.
  // nullopt with too_costly_ set when a cost does not fit the table's cells.
  template <typename Cost>
  std::optional<Outcome> search(const std::vector<std::optional<std::size_t>>& trace, const Limits& limits,
                                std::size_t states, std::vector<Cost>& costs) {
    const auto length = static_cast<std::uint32_t>(trace.size());
    begin_search(length);
    now_.clear();
    later_.clear();
    too_costly_ = false;
    records_.push_back(record(kNone, initial_, 0, 0, StepKind::kModel));
    now_.push_back(0);
    *row(costs, initial_) = 0;
    ++closed_;
    std::size_t head = 0, expanded = 0, arcs = 0, queued = 0, popped = 0;
    std::uint32_t cost = 0, goal = kNone;
    const auto push = [&](std::uint32_t parent, std::uint32_t marking, std::uint32_t position, std::uint32_t step_cost,
                          StepKind kind, std::uint32_t transition) {
      ++arcs;
      Cost* const met = row(costs, marking);
      if (met == nullptr) return;
      // Met no earlier in the trace at no higher cost: nothing to gain.
      Cost least = kUnmet<Cost>;
      for (std::size_t p = position; p <= length; ++p) least = std::min(least, met[p]);
      if (least <= cost + step_cost) return;
      if (met[position] == kUnmet<Cost>) ++closed_;
      met[position] = static_cast<Cost>(cost + step_cost);
      records_.push_back(record(parent, marking, position, transition, kind));
      (step_cost == 0 ? now_ : later_).push_back(static_cast<std::uint32_t>(records_.size() - 1));
      ++queued;
    };
    while (expanded < states && records_.size() < limits.records && !spent(width_ * sizeof(Cost))) {
      if (head == now_.size()) {
        if (later_.empty()) break;
        now_.swap(later_);
        later_.clear();
        head = 0;
        if (++cost + 1 >= kUnmet<Cost>) {
          too_costly_ = true;
          return std::nullopt;
        }
      }
      if ((popped++ & 63u) == 0 && limits.stopped && limits.stopped()) break;
      const std::uint32_t current = now_[head++];
      const Record node = records_[current];
      if (cost > row(costs, node.marking)[node.position]) continue;
      if (node.marking == final_ && node.position == length) {
        goal = current;
        break;
      }
      ++expanded;
      expand(node.marking);
      if (overflow_) return std::nullopt;
      const std::size_t first = first_arc_[node.marking], end = first + arc_count_[node.marking];
      meet(first, end);
      for (std::size_t a = first; a < end; ++a) {
        const Arc arc = arcs_[a];
        const auto& transition = s_.transitions_[arc.transition];
        if (transition.silent) {
          push(current, arc.marking, node.position, 0, StepKind::kModel, arc.transition);
          continue;
        }
        push(current, arc.marking, node.position, 1, StepKind::kModel, arc.transition);
        if (node.position < length && trace[node.position] && *trace[node.position] == transition.activity)
          push(current, arc.marking, node.position + 1, 0, StepKind::kSynchronous, arc.transition);
      }
      if (node.position < length) push(current, node.marking, node.position + 1, 1, StepKind::kLog, 0);
      if (overflow_) return std::nullopt;
    }
    Outcome result;
    if (goal != kNone) result = outcome_of(goal);
    result.capped = goal == kNone;
    result.cost = cost;
    result.visited = expanded;
    result.queued = queued;
    result.arcs = arcs;
    result.closed = closed_;
    return result;
  }

  // What a trace of known steps costs at least, by weights of the initial
  // marking.
  static double least_cost(const RootWeights& root, const std::vector<std::optional<std::size_t>>& trace) {
    double cost = root.marking;
    for (const auto& id : trace) cost += root.weights.activity[*id];
    return cost;
  }

  // Whether weights another trace needed already show that this one costs
  // something.
  bool known_to_deviate(const std::vector<std::optional<std::size_t>>& trace) const {
    return std::any_of(roots_.begin(), roots_.end(),
                       [&](const auto& root) { return least_cost(root, trace) > kBoundRounding; });
  }

  // Whether the marking equation shows it; its weights are kept.
  bool must_deviate(const std::vector<std::optional<std::size_t>>& trace) {
    if (roots_.size() >= kMostRootWeights || !s_.program_) return false;
    remaining_.assign(s_.activities_, 0);
    for (const auto& id : trace) ++remaining_[*id];
    if (root_program_.cells.empty()) root_program_ = *s_.program_;
    auto found = solve_equation(initial_, root_program_);
    if (!found) return false;
    RootWeights root{0.0, std::move(*found)};
    const auto start = tokens(initial_);
    for (std::size_t p = 0; p < s_.places_; ++p) root.marking += root.weights.place[p] * (s_.final_tokens_[p] - start[p]);
    if (least_cost(root, trace) <= kBoundRounding) return false;
    roots_.push_back(std::move(root));
    return true;
  }

  // Reads the weights a row has not met: at its own marking, or from the
  // marking `parent` which has met them all and from which `transition` led
  // here, after the silent transitions `before`.
  void read_weights(std::uint32_t marking, std::uint32_t parent, std::uint32_t transition,
                    std::span<const std::uint32_t> before) {
    const std::size_t number = rows_[marking].number, from = weighed_[number], count = weights_.size();
    if (from == count) return;
    for (std::size_t block = from / kLanes; block * kLanes < count; ++block) {
      auto& values = values_[block];
      if (values.size() < (number + 1) * kLanes) values.resize(std::max(number + 1, 2 * number) * kLanes);
      double* const own = values.data() + number * kLanes;
      if (parent != kNone) {
        const double* const known = values.data() + rows_[parent].number * kLanes;
        const auto change = [&](std::uint32_t t) { return changes_.data() + (t * kWeightBlocks + block) * kLanes; };
        const double* const last = change(transition);
        for (std::size_t k = 0; k < kLanes; ++k) own[k] = known[k] - last[k];
        for (const std::uint32_t t : before) {
          const double* const more = change(t);
          for (std::size_t k = 0; k < kLanes; ++k) own[k] -= more[k];
        }
        continue;
      }
      const std::uint64_t* const words = pool_.data() + marking * s_.words_;
      for (std::size_t k = 0; k < kLanes && block * kLanes + k < count; ++k) {
        double value = settled_[block * kLanes + k];
        const auto& place = weights_[block * kLanes + k].place;
        for (std::size_t w = 0; w < s_.words_; ++w)
          for (std::uint64_t bits = marked(words[w]); bits != 0; bits &= bits - 1) {
            const auto shift = static_cast<unsigned>(std::countr_zero(bits));
            value -= place[w * kPlacesPerWord + shift / 4] * static_cast<double>(words[w] >> shift & kMostTokens);
          }
        own[k] = value;
      }
    }
    weighed_[number] = static_cast<std::uint32_t>(count);
  }

  // The least cost left from a state, by the weights found so far.
  std::uint32_t bound(std::uint32_t marking, std::uint32_t position, std::uint32_t parent = kNone,
                      std::uint32_t transition = 0, std::span<const std::uint32_t> before = {}) {
    const std::size_t number = rows_[marking].number;
    if (weighed_.size() <= number) weighed_.resize(std::max(number + 1, weighed_.size() * 2), 0);
    read_weights(marking, parent, transition, before);
    std::array<double, kLanes> most{};
    for (std::size_t block = 0; block * kLanes < weights_.size(); ++block) {
      const double* const own = values_[block].data() + number * kLanes;
      const double* const left = left_.data() + (position * kWeightBlocks + block) * kLanes;
      for (std::size_t k = 0; k < kLanes; ++k) {
        const double value = own[k] + left[k];
        most[k] = most[k] < value ? value : most[k];
      }
    }
    const double least = *std::max_element(most.begin(), most.end());
    return static_cast<std::uint32_t>(std::ceil(std::max(0.0, least - kBoundRounding)));
  }

  // The marking equation at a marking before the events of remaining_.
  std::optional<MarkingEquationBound::Weights> solve_equation(std::uint32_t marking,
                                                              MarkingEquationBound::Program& program) {
    // Rounding errors grow with the steps.
    if (program.steps > kMostProgramSteps) program = *s_.program_;
    auto found = s_.equation_.solve(tokens(marking), remaining_, program);
    if (!found) program = *s_.program_;
    return found;
  }

  // Solves the marking equation at a state and keeps its weights if they
  // bound the state better than those known.
  void weigh(const std::vector<std::optional<std::size_t>>& trace, std::uint32_t marking, std::uint32_t position) {
    ++equations_;
    std::fill(remaining_.begin(), remaining_.end(), 0u);
    for (std::size_t p = position; p < trace.size(); ++p)
      if (trace[p]) ++remaining_[*trace[p]];
    auto found = solve_equation(marking, program_);
    if (!found) return;
    const std::uint32_t before = bound(marking, position);
    // Weights that do not raise the bound are left out again.
    double value = 0.0;
    const auto now = tokens(marking);
    for (std::size_t p = 0; p < s_.places_; ++p) value += found->place[p] * (s_.final_tokens_[p] - now[p]);
    for (std::size_t p = position; p < trace.size(); ++p) value += trace[p] ? found->activity[*trace[p]] : 1.0;
    if (std::ceil(value - kBoundRounding) <= before) return;
    const std::size_t k = weights_.size();
    settled_[k] = 0.0;
    for (std::size_t p = 0; p < s_.places_; ++p) settled_[k] += found->place[p] * s_.final_tokens_[p];
    double left = 0.0;
    for (std::size_t p = trace.size() + 1; p-- > 0;) {
      if (p < trace.size()) left += trace[p] ? found->activity[*trace[p]] : 1.0;
      left_[p * kMostWeights + k] = left;
    }
    for (std::size_t t = 0; t < s_.transitions_.size(); ++t) {
      double change = 0.0;
      for (const std::size_t p : s_.outputs_[t]) change += found->place[p];
      for (const std::size_t p : s_.inputs_[t]) change -= found->place[p];
      changes_[t * kMostWeights + k] = change;
    }
    weights_.push_back(std::move(*found));
  }

  void begin_weights(std::size_t length) {
    weights_.clear();
    weighed_.clear();
    equations_ = 0;
    // Always from the same program: which traces this workspace has met
    // depends on the threads, the answer must not.
    program_ = *s_.program_;
    settled_.assign(kMostWeights, 0.0);
    // Weights not found yet bound nothing.
    left_.assign((length + 1) * kMostWeights, -std::numeric_limits<double>::infinity());
    changes_.resize(s_.transitions_.size() * kMostWeights);
    remaining_.assign(s_.activities_, 0);
  }

  // The cheapest alignment of a trace the cost-ordered search stopped at its
  // bound for: the state with the least cost so far and left goes first, of
  // those the one furthest into the trace. Fills `result` when it finds one
  // and adds what it looked at.
  void guided_search(const std::vector<std::optional<std::size_t>>& trace, const Limits& limits, std::size_t states,
                     Outcome& result) {
    if (!s_.program_) return;
    struct Entry {
      std::uint32_t total, position, cost, record;
      bool operator<(const Entry& other) const {
        if (total != other.total) return total > other.total;
        if (position != other.position) return position < other.position;
        return record < other.record;
      }
    };
    const auto length = static_cast<std::uint32_t>(trace.size());
    begin_search(length);
    begin_weights(trace.size());
    std::priority_queue<Entry> open;
    std::size_t expanded = 0, arcs = 0, equation_at = 0, popped = 0;
    const auto push = [&](std::uint32_t parent, std::uint32_t marking, std::uint32_t position, std::uint32_t cost,
                          StepKind kind, std::uint32_t transition) {
      ++arcs;
      std::uint32_t* const met = row(wide_, marking);
      if (met == nullptr || met[position] <= cost) return;
      if (met[position] == kUnmet<std::uint32_t>) ++closed_;
      met[position] = cost;
      records_.push_back(record(parent, marking, position, transition, kind));
      const std::uint32_t before = parent == kNone || kind == StepKind::kLog ? kNone : records_[parent].marking;
      open.push({cost + bound(marking, position, before, transition), position, cost,
                 static_cast<std::uint32_t>(records_.size() - 1)});
    };
    push(kNone, initial_, 0, 0, StepKind::kModel, 0);
    while (!open.empty() && !overflow_ && expanded < states && records_.size() < limits.records &&
           !spent(width_ * sizeof(std::uint32_t) + kMostWeights * sizeof(double))) {
      if ((popped++ & 63u) == 0 && limits.stopped && limits.stopped()) break;
      Entry entry = open.top();
      open.pop();
      const Record node = records_[entry.record];
      if (entry.cost > row(wide_, node.marking)[node.position]) continue;
      if (node.marking == final_ && node.position == length) {
        Outcome found = outcome_of(entry.record);
        result.capped = false;
        result.cost = entry.cost;
        result.steps = std::move(found.steps);
        result.markings = std::move(found.markings);
        break;
      }
      // Weights found since it was queued can put a state further back.
      std::uint32_t total = entry.cost + bound(node.marking, node.position);
      if (total <= entry.total && weights_.size() < kMostWeights && equations_ < kMostEquations &&
          expanded >= equation_at) {
        equation_at = expanded + std::min(kStatesPerEquation, 1 + expanded);
        weigh(trace, node.marking, node.position);
        total = entry.cost + bound(node.marking, node.position);
      }
      if (total > entry.total) {
        entry.total = total;
        open.push(entry);
        continue;
      }
      ++expanded;
      expand(node.marking);
      if (overflow_) break;
      const std::size_t first = first_arc_[node.marking], end = first + arc_count_[node.marking];
      meet(first, end);
      for (std::size_t a = first; a < end; ++a) {
        const Arc arc = arcs_[a];
        const auto& transition = s_.transitions_[arc.transition];
        push(entry.record, arc.marking, node.position, entry.cost + (transition.silent ? 0 : 1), StepKind::kModel,
             arc.transition);
        if (!transition.silent && node.position < length && trace[node.position] &&
            *trace[node.position] == transition.activity)
          push(entry.record, arc.marking, node.position + 1, entry.cost, StepKind::kSynchronous, arc.transition);
      }
      if (node.position < length)
        push(entry.record, node.marking, node.position + 1, entry.cost + 1, StepKind::kLog, 0);
    }
    result.visited += expanded;
    result.queued = std::max(result.queued, records_.size());
    result.arcs += arcs;
    result.closed = std::max(result.closed, closed_);
    if (overflow_) {
      // Set aside at its bound, as it was; the markings start anew.
      overflow_ = false;
      forget_markings();
    }
  }

  // --- silent moves as late as possible (round MS) ---
  //
  // A net with many splits and joins, as every Heuristics net is, has several
  // silent moves open at once, and the searches above meet each order and
  // each combination of them. But a silent move no later one waits for can be
  // put off, at the same cost, until a visible move needs what it produces.
  // So it is enough to look at the markings right after visible moves: from
  // one of them a step fires a visible transition with just the silent ones
  // it needs. The steps of a marking serve every trace.

  bool enables(const std::uint64_t* marking, std::uint32_t transition) const {
    const auto& takes = s_.transitions_[transition].takes;
    for (std::size_t w = 0; w < s_.words_; ++w)
      if ((takes[w] & ~marked(marking[w])) != 0) return false;
    return true;
  }

  // Fires an enabled transition; false when a place would hold too many.
  bool fire(std::uint64_t* marking, std::uint32_t transition) const {
    const auto& fired = s_.transitions_[transition];
    for (std::size_t w = 0; w < s_.words_; ++w) {
      const std::uint64_t left = marking[w] - fired.takes[w];
      if ((full(left) & fired.gives[w]) != 0) return false;
      marking[w] = left + fired.gives[w];
    }
    return true;
  }

  // The silent transitions that can lead to a visible one, by its number;
  // past the last, those that can lead to the final marking: any.
  const std::vector<std::uint32_t>& silents_before(std::uint32_t visible) {
    const auto [found, fresh] = silents_before_.try_emplace(visible);
    if (!fresh) return found->second;
    std::vector<char> targets(s_.places_, visible == s_.transitions_.size());
    if (visible < s_.transitions_.size())
      for (const std::size_t p : s_.inputs_[visible]) targets[p] = 1;
    const auto helps = s_.helpful_silents(std::move(targets));
    for (std::uint32_t t = 0; t < helps.size(); ++t)
      if (helps[t] != 0 || (visible == s_.transitions_.size() && s_.transitions_[t].silent)) found->second.push_back(t);
    return found->second;
  }

  // Goes through the markings that firing `silents` leads to, nearest first,
  // and calls visit(words, node) until it returns true. The way to a node is
  // silent_way(node). Sets overflow_ when there are too many.
  template <typename Visit>
  void each_silent_marking(std::uint32_t marking, const std::vector<std::uint32_t>& silents, const Visit& visit) {
    const std::size_t width = s_.words_;
    const auto row = [&](std::size_t node) { return silent_pool_.data() + node * width; };
    silent_pool_.assign(pool_.begin() + marking * width, pool_.begin() + (marking + 1) * width);
    silent_from_.assign(1, {kNone, kNone});
    silent_slots_.assign(64, kNone);
    silent_slots_[hash(row(0)) & 63] = 0;
    for (std::uint32_t node = 0; node < silent_from_.size(); ++node) {
      if (visit(row(node), node)) return;
      for (const std::uint32_t t : silents) {
        if (!enables(row(node), t)) continue;
        std::copy_n(row(node), width, next_.data());
        if (silent_from_.size() == kMostSilentMarkings || !fire(next_.data(), t)) {
          overflow_ = true;
          return;
        }
        const auto slot_of = [&](const std::uint64_t* words) {
          std::size_t slot = hash(words) & (silent_slots_.size() - 1);
          while (silent_slots_[slot] != kNone && !std::equal(words, words + width, row(silent_slots_[slot])))
            slot = (slot + 1) & (silent_slots_.size() - 1);
          return slot;
        };
        const std::size_t slot = slot_of(next_.data());
        if (silent_slots_[slot] != kNone) continue;
        silent_slots_[slot] = static_cast<std::uint32_t>(silent_from_.size());
        silent_pool_.insert(silent_pool_.end(), next_.begin(), next_.end());
        silent_from_.push_back({node, t});
        if (silent_from_.size() * 2 <= silent_slots_.size()) continue;
        silent_slots_.assign(silent_slots_.size() * 2, kNone);
        for (std::uint32_t known = 0; known < silent_from_.size(); ++known) silent_slots_[slot_of(row(known))] = known;
      }
    }
  }

  std::vector<std::uint32_t> silent_way(std::uint32_t node) const {
    std::vector<std::uint32_t> way;
    for (; silent_from_[node].first != kNone; node = silent_from_[node].first) way.push_back(silent_from_[node].second);
    std::reverse(way.begin(), way.end());
    return way;
  }

  // Whether `visible` can fire from the marking after all of `way` but one
  // transition, which then fires after it to the same end. One that puts back
  // a token it takes may need the token `visible` took, and stays.
  bool can_wait(std::uint32_t marking, const std::vector<std::uint32_t>& way, std::uint32_t visible) {
    const std::uint64_t* const start = pool_.data() + marking * s_.words_;
    for (std::size_t left_out = 0; left_out < way.size(); ++left_out) {
      const auto& waiting = s_.transitions_[way[left_out]];
      bool returns = false;
      for (std::size_t w = 0; w < s_.words_; ++w) returns = returns || (waiting.takes[w] & waiting.gives[w]) != 0;
      if (returns) continue;
      row_.assign(start, start + s_.words_);
      bool runs = true;
      for (std::size_t k = 0; k < way.size() && runs; ++k)
        runs = k == left_out || (enables(row_.data(), way[k]) && fire(row_.data(), way[k]));
      if (runs && enables(row_.data(), visible)) return true;
    }
    return false;
  }

  // Lists the late steps of a marking. Sets overflow_ when it leads to more
  // than this search covers.
  void expand_late(std::uint32_t marking) {
    if (late_step_count_.size() <= marking) {
      const std::size_t size = std::max<std::size_t>(first_arc_.size(), 2 * late_step_count_.size());
      late_step_count_.resize(size, kNone);
      first_late_step_.resize(size, 0);
    }
    if (late_step_count_[marking] != kNone) return;
    const std::size_t first = late_steps_.size(), width = s_.words_;
    // The visible transitions whose places can all be marked by silent moves,
    // as if none took a token away.
    std::vector<std::uint64_t> reach(width);
    for (std::size_t w = 0; w < width; ++w) reach[w] = marked(pool_[marking * width + w]);
    std::vector<char> fires(s_.transitions_.size(), 0);
    for (bool grown = true; grown;) {
      grown = false;
      for (std::uint32_t t = 0; t < s_.transitions_.size(); ++t) {
        if (fires[t] != 0 || !enables(reach.data(), t)) continue;
        fires[t] = 1;
        if (!s_.transitions_[t].silent) continue;
        grown = true;
        for (std::size_t w = 0; w < width; ++w) reach[w] |= s_.transitions_[t].gives[w];
      }
    }
    for (std::uint32_t t = 0; t < s_.transitions_.size() && !overflow_; ++t) {
      if (fires[t] == 0 || s_.transitions_[t].silent) continue;
      const std::size_t own = late_steps_.size();
      each_silent_marking(marking, silents_before(t), [&](const std::uint64_t* words, std::uint32_t node) {
        if (!enables(words, t)) return false;
        const auto way = silent_way(node);
        if (can_wait(marking, way, t)) return false;
        row_.assign(words, words + width);
        if (!fire(row_.data(), t)) {
          overflow_ = true;
          return true;
        }
        const std::uint32_t reached = intern(row_.data());
        if (std::none_of(late_steps_.begin() + static_cast<std::ptrdiff_t>(own), late_steps_.end(),
                         [&](const LateStep& step) { return step.marking == reached; })) {
          late_steps_.push_back({t, reached, static_cast<std::uint32_t>(silents_.size()),
                                 static_cast<std::uint32_t>(way.size())});
          silents_.insert(silents_.end(), way.begin(), way.end());
        }
        return false;
      });
    }
    if (overflow_) {
      late_steps_.resize(first);
      return;
    }
    first_late_step_[marking] = first;
    late_step_count_[marking] = static_cast<std::uint32_t>(late_steps_.size() - first);
  }

  // The silent moves from a marking to the final one, if they lead there.
  const std::optional<std::vector<std::uint32_t>>& silent_end(std::uint32_t marking) {
    const auto [found, fresh] = ends_.try_emplace(marking);
    if (fresh)
      each_silent_marking(marking, silents_before(static_cast<std::uint32_t>(s_.transitions_.size())),
                          [&](const std::uint64_t* words, std::uint32_t node) {
                            if (!std::equal(words, words + s_.words_, s_.final_.data())) return false;
                            found->second = silent_way(node);
                            return true;
                          });
    return found->second;
  }

  // The alignment that ends in `record` of the late search and then `end`.
  Outcome late_outcome(std::uint32_t record, const std::vector<std::uint32_t>& end) const {
    std::vector<std::uint32_t> chain;
    for (std::uint32_t r = record; records_[r].parent != kNone; r = records_[r].parent) chain.push_back(r);
    std::reverse(chain.begin(), chain.end());
    Outcome result;
    auto marking = tokens(initial_);
    const auto add = [&](StepKind kind, std::uint32_t transition) {
      result.steps.push_back({kind, transition});
      result.markings.push_back(marking);
      if (kind == StepKind::kLog) return;
      for (const std::size_t p : s_.inputs_[transition]) --marking[p];
      for (const std::size_t p : s_.outputs_[transition]) ++marking[p];
    };
    for (const std::uint32_t r : chain) {
      const auto kind = static_cast<StepKind>(records_[r].kind);
      if (kind == StepKind::kLog) {
        add(kind, 0);
        continue;
      }
      const LateStep& step = late_steps_[records_[r].transition];
      for (std::uint32_t k = 0; k < step.count; ++k) add(StepKind::kModel, silents_[step.first + k]);
      add(kind, step.transition);
    }
    for (const std::uint32_t silent : end) add(StepKind::kModel, silent);
    result.markings.push_back(std::move(marking));
    return result;
  }

  // The guided search over the late steps. Between two events the log's moves
  // go before the model's, so none follows a model move: a state reached by
  // one has cells of its own, behind the others of its marking. Fills
  // `result` when it finds the cheapest alignment and adds what it looked at;
  // false when the net is not one for this search.
  bool late_search(const std::vector<std::optional<std::size_t>>& trace, const Limits& limits, Outcome& result) {
    if (!s_.program_ || s_.large_) return false;
    struct Entry {
      std::uint32_t total, position, cost, record;
      bool operator<(const Entry& other) const {
        if (total != other.total) return total > other.total;
        if (position != other.position) return position < other.position;
        return record < other.record;
      }
    };
    const auto length = static_cast<std::uint32_t>(trace.size());
    begin_search(length);
    width_ *= 2;
    // The guided search's weights bound this trace here too.
    if (limits.guided == 0) begin_weights(length);
    weighed_.clear();
    equations_ = 0;
    late_model_.clear();
    std::priority_queue<Entry> open;
    std::size_t expanded = 0, arcs = 0, equation_at = 0, popped = 0;
    const auto behind = [&](bool model) { return model ? length + 1 : 0u; };
    const auto push = [&](std::uint32_t parent, std::uint32_t marking, std::uint32_t position, std::uint32_t cost,
                          StepKind kind, std::uint32_t step) {
      ++arcs;
      const bool model = kind == StepKind::kModel && parent != kNone;
      std::uint32_t* const met = row(wide_, marking);
      if (met == nullptr || met[position] <= cost || met[position + behind(model)] <= cost) return;
      if (met[position + behind(model)] == kUnmet<std::uint32_t>) ++closed_;
      met[position + behind(model)] = cost;
      records_.push_back(record(parent, marking, position, step, kind));
      late_model_.push_back(model);
      std::uint32_t left = 0;
      if (parent == kNone || kind == StepKind::kLog) {
        left = bound(marking, position);
      } else {
        const LateStep& fired = late_steps_[step];
        left = bound(marking, position, records_[parent].marking, fired.transition,
                     std::span(silents_).subspan(fired.first, fired.count));
      }
      open.push({cost + left, position, cost, static_cast<std::uint32_t>(records_.size() - 1)});
    };
    push(kNone, initial_, 0, 0, StepKind::kModel, 0);
    while (!open.empty() && !overflow_ && expanded < limits.late && records_.size() < limits.records) {
      if ((popped++ & 63u) == 0 && limits.stopped && limits.stopped()) break;
      Entry entry = open.top();
      open.pop();
      const Record node = records_[entry.record];
      const bool model = late_model_[entry.record] != 0;
      const std::uint32_t* const met = row(wide_, node.marking);
      if (entry.cost > met[node.position + behind(model)] || (model && entry.cost >= met[node.position])) continue;
      std::uint32_t total = entry.cost + bound(node.marking, node.position);
      if (total <= entry.total && weights_.size() < kMostWeights && equations_ < kMostEquations &&
          expanded >= equation_at) {
        equation_at = expanded + std::min(kStatesPerEquation, 1 + expanded);
        weigh(trace, node.marking, node.position);
        total = entry.cost + bound(node.marking, node.position);
      }
      if (total > entry.total) {
        entry.total = total;
        open.push(entry);
        continue;
      }
      if (node.position == length) {
        if (const auto& end = silent_end(node.marking); end) {
          Outcome found = late_outcome(entry.record, *end);
          result.capped = false;
          result.cost = entry.cost;
          result.steps = std::move(found.steps);
          result.markings = std::move(found.markings);
          break;
        }
      }
      ++expanded;
      expand_late(node.marking);
      if (overflow_) break;
      const std::size_t first = first_late_step_[node.marking], end = first + late_step_count_[node.marking];
      for (std::size_t k = first; k < end; ++k) {
        const LateStep step = late_steps_[k];
        const auto number = static_cast<std::uint32_t>(k);
        push(entry.record, step.marking, node.position, entry.cost + 1, StepKind::kModel, number);
        if (node.position < length && trace[node.position] &&
            *trace[node.position] == s_.transitions_[step.transition].activity)
          push(entry.record, step.marking, node.position + 1, entry.cost, StepKind::kSynchronous, number);
      }
      if (node.position < length && !model)
        push(entry.record, node.marking, node.position + 1, entry.cost + 1, StepKind::kLog, 0);
    }
    result.visited += expanded;
    result.queued = std::max(result.queued, records_.size());
    result.arcs += arcs;
    result.closed = std::max(result.closed, closed_);
    if (!overflow_) return true;
    overflow_ = false;
    forget_markings();
    return false;
  }

  // The silent transitions that can help the event at `position` (or, past
  // the last one, the final marking).
  const std::vector<char>& helpful(const std::vector<std::optional<std::size_t>>& trace, std::uint32_t position) {
    const auto key = position < trace.size() ? static_cast<std::uint32_t>(*trace[position]) : kNone;
    const auto found = helps_.find(key);
    if (found != helps_.end()) return found->second;
    std::vector<char> targets(s_.places_, 0);
    if (key == kNone) {
      for (std::size_t p = 0; p < s_.places_; ++p) targets[p] = s_.final_tokens_[p] > 0;
    } else {
      for (std::size_t t = 0; t < s_.transitions_.size(); ++t)
        if (!s_.transitions_[t].silent && s_.transitions_[t].activity == key)
          for (const std::size_t in : s_.inputs_[t]) targets[in] = 1;
    }
    return helps_.emplace(key, s_.helpful_silents(std::move(targets))).first->second;
  }

  const PackedAlignmentSearch& s_;
  std::vector<std::uint64_t> pool_;     // one row of words per marking
  std::vector<std::uint32_t> slots_;    // open addressing over the rows
  std::vector<std::size_t> first_arc_;  // by marking
  std::vector<std::uint32_t> arc_count_;  // by marking; kNone before expand()
  std::vector<Arc> arcs_;
  std::uint32_t initial_ = 0, final_ = 0;
  std::vector<std::uint64_t> row_, next_;  // expand()'s buffers
  std::vector<std::uint32_t> fired_;
  std::unordered_map<std::uint32_t, std::vector<char>> helps_;
  bool overflow_ = false;

  std::vector<Row> rows_;  // by marking
  std::vector<std::uint32_t> met_in_;  // by marking, on a large net: the last search to meet it
  std::size_t met_ = 0, met_arcs_ = 0;
  std::uint32_t search_number_ = 0;
  std::size_t width_ = 0, rows_used_ = 0;
  std::size_t closed_ = 0;  // distinct product states met
  std::vector<std::uint8_t> narrow_;
  std::vector<std::uint32_t> wide_;
  bool too_costly_ = false;
  std::vector<Record> records_;
  std::vector<std::uint32_t> now_, later_;

  // guided_search()'s weights, read kLanes at a time.
  std::vector<MarkingEquationBound::Weights> weights_;
  std::vector<double> settled_;  // of the final marking
  std::vector<double> left_;     // of the events from a position on
  std::vector<double> changes_;  // by transition: what its firing takes off
  std::array<std::vector<double>, kWeightBlocks> values_;  // kLanes for each row
  std::vector<std::uint32_t> weighed_;  // how many of a row's values are read
  std::vector<std::uint32_t> remaining_;
  MarkingEquationBound::Program program_, root_program_;
  std::size_t equations_ = 0;
  std::vector<RootWeights> roots_;  // kept from trace to trace

  // late_search()'s steps, by marking, and its walk over silent moves.
  std::vector<LateStep> late_steps_;
  std::vector<std::uint32_t> silents_;
  std::vector<std::size_t> first_late_step_;
  std::vector<std::uint32_t> late_step_count_;  // kNone before expand_late()
  std::unordered_map<std::uint32_t, std::optional<std::vector<std::uint32_t>>> ends_;
  std::unordered_map<std::uint32_t, std::vector<std::uint32_t>> silents_before_;
  std::vector<std::uint64_t> silent_pool_;
  std::vector<std::pair<std::uint32_t, std::uint32_t>> silent_from_;  // the node before, and what fired
  std::vector<std::uint32_t> silent_slots_;
  std::vector<char> late_model_;  // by record: a model move led there
};

PackedAlignmentSearch::PackedAlignmentSearch(const PetriNet& net, const std::vector<int>& initial,
                                             const std::vector<int>& final)
    : places_(net.place_count()), words_((net.place_count() + kPlacesPerWord - 1) / kPlacesPerWord),
      final_tokens_(final) {
  if (places_ == 0 || places_ > kMaxPlaces || initial.size() != places_ || final.size() != places_ ||
      net.transitions().size() >= kNone)
    return;
  const auto pack = [&](const std::vector<int>& marking, std::vector<std::uint64_t>& row) {
    row.assign(words_, 0);
    for (std::size_t p = 0; p < places_; ++p) {
      if (marking[p] < 0 || marking[p] > static_cast<int>(kMostTokens)) return false;
      row[p / kPlacesPerWord] |= static_cast<std::uint64_t>(marking[p]) << (p % kPlacesPerWord * 4);
    }
    return true;
  };
  if (!pack(initial, initial_) || !pack(final, final_)) return;
  const auto arcs = [&](const std::vector<std::size_t>& places, std::vector<std::uint64_t>& row) {
    row.assign(words_, 0);
    for (const std::size_t p : places) {
      if (p >= places_) return false;
      const std::uint64_t bit = std::uint64_t{1} << (p % kPlacesPerWord * 4);
      if ((row[p / kPlacesPerWord] & bit) != 0) return false;  // two arcs, a weight of two
      row[p / kPlacesPerWord] |= bit;
    }
    return true;
  };
  waiting_on_.resize(places_);
  for (const auto& source : net.transitions()) {
    if (!source.input_weights.empty() || !source.output_weights.empty() || !source.reset_inputs.empty() ||
        !source.inhibitor_inputs.empty())
      return;
    Transition transition;
    if (!arcs(source.inputs, transition.takes) || !arcs(source.outputs, transition.gives)) return;
    transition.silent = source.silent();
    if (!transition.silent) transition.activity = static_cast<std::uint32_t>(*source.activity);
    const auto id = static_cast<std::uint32_t>(transitions_.size());
    if (source.inputs.empty()) waiting_on_none_.push_back(id);
    else waiting_on_[source.inputs.front()].push_back(id);
    transitions_.push_back(std::move(transition));
    inputs_.push_back(source.inputs);
    outputs_.push_back(source.outputs);
  }
  activities_ = net.activities().size();
  std::vector<MarkingEquationBound::Transition> moves;
  moves.reserve(transitions_.size());
  for (std::size_t t = 0; t < transitions_.size(); ++t)
    moves.push_back({transitions_[t].silent ? std::nullopt : std::optional(transitions_[t].activity), inputs_[t],
                     outputs_[t]});
  large_ = transitions_.size() > kLargeNetCells / places_;
  equation_ = MarkingEquationBound(std::move(moves), activities_, final_tokens_);
  program_ = equation_.start(initial);
  usable_ = true;
}

PackedAlignmentSearch::~PackedAlignmentSearch() = default;

std::vector<char> PackedAlignmentSearch::helpful_silents(std::vector<char> targets) const {
  std::vector<char> helps(transitions_.size(), 0);
  for (bool grown = true; grown;) {
    grown = false;
    for (std::size_t t = 0; t < transitions_.size(); ++t) {
      if (!transitions_[t].silent || helps[t]) continue;
      if (std::none_of(outputs_[t].begin(), outputs_[t].end(), [&](std::size_t p) { return targets[p] != 0; })) continue;
      helps[t] = 1;
      grown = true;
      for (const std::size_t p : inputs_[t]) targets[p] = 1;
    }
  }
  return helps;
}

std::optional<PackedAlignmentSearch::Outcome> PackedAlignmentSearch::align(
    const std::vector<std::optional<std::size_t>>& trace, const Limits& limits) const {
  if (!usable_ || trace.size() >= (std::size_t{1} << 30)) return std::nullopt;
  std::unique_ptr<Workspace> workspace;
  {
    const std::lock_guard<std::mutex> lock(mutex_);
    if (!idle_.empty()) {
      workspace = std::move(idle_.back());
      idle_.pop_back();
    }
  }
  if (!workspace) workspace = std::make_unique<Workspace>(*this);
  auto outcome = workspace->align(trace, limits);
  // A workspace that met an overflow is dropped with its half-built arcs.
  if (outcome) {
    const std::lock_guard<std::mutex> lock(mutex_);
    idle_.push_back(std::move(workspace));
  }
  return outcome;
}

bool packed_alignment_search_enabled() noexcept { return g_enabled.load(std::memory_order_relaxed); }

ScopedPackedAlignmentSearch::ScopedPackedAlignmentSearch(bool enabled) noexcept
    : previous_(g_enabled.exchange(enabled)) {}

ScopedPackedAlignmentSearch::~ScopedPackedAlignmentSearch() { g_enabled.store(previous_); }

}  // namespace minera::detail
