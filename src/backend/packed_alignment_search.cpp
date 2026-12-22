#include "packed_alignment_search.hpp"

#include <algorithm>
#include <atomic>
#include <bit>
#include <limits>
#include <queue>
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
    // A trace with an activity the net lacks has no free run to look for.
    if (std::all_of(trace.begin(), trace.end(), [](const auto& id) { return id.has_value(); })) {
      auto walked = walk(trace, limits.free_walk, false, limits);
      if (!walked && !overflow_) walked = walk(trace, limits.guided_walk, true, limits);
      if (overflow_) return std::nullopt;
      if (walked) return walked;
    }
    auto outcome = search(trace, limits, narrow_);
    if (!outcome && too_costly_) outcome = search(trace, limits, wide_);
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
  // A marking's row in the table of this search, when `search` is its number.
  struct Row {
    std::uint32_t search = 0, number = 0;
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
    slots_.assign(1024, kNone);
    initial_ = intern(s_.initial_.data());
    final_ = intern(s_.final_.data());
  }

  std::size_t marking_bytes() const {
    return pool_.size() * sizeof(std::uint64_t) + arcs_.size() * sizeof(Arc) + first_arc_.size() * 20 +
           slots_.size() * sizeof(std::uint32_t);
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
    if (++search_number_ == 0) {
      std::fill(rows_.begin(), rows_.end(), Row{});
      search_number_ = 1;
    }
    width_ = length + 1;
    rows_used_ = 0;
    closed_ = 0;
    records_.clear();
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
    while (!open.empty() && walked < limit) {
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

  // The cost-ordered search. Every move costs 0 or 1, so two lists in the
  // order of arrival are its queue: this cost's states and the next one's.
  // nullopt with too_costly_ set when a cost does not fit the table's cells.
  template <typename Cost>
  std::optional<Outcome> search(const std::vector<std::optional<std::size_t>>& trace, const Limits& limits,
                                std::vector<Cost>& costs) {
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
    while (expanded < limits.states && records_.size() < limits.records) {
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
  std::uint32_t search_number_ = 0;
  std::size_t width_ = 0, rows_used_ = 0;
  std::size_t closed_ = 0;  // distinct product states met
  std::vector<std::uint8_t> narrow_;
  std::vector<std::uint32_t> wide_;
  bool too_costly_ = false;
  std::vector<Record> records_;
  std::vector<std::uint32_t> now_, later_;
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
