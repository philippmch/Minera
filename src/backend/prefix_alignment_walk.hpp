#pragma once

#include "minera/petri_net.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <span>
#include <utility>
#include <vector>

namespace minera::detail {

// The markings a net can be in right after a prefix of steps, reached with the
// fewest silent firings and with no step left out or put in: what the
// precision by alignments (align_etconformance) asks for each prefix of a log
// (round PU).
//
// It is a search by cost through (marking, steps done), where a silent firing
// costs 1 and a step nothing. A search of its own for each prefix began at the
// first step again each time; here a prefix keeps what its search has found,
// cost by cost, and a longer one goes on from there. The markings found, and
// the number of states counted against `cap`, are those of a search by itself.
//
// The steps are labels, each with the transitions that stand for it. The walk
// holds one prefix at a time: push() makes it a step longer, pop() shorter.
class PrefixAlignmentWalk {
 public:
  using Marking = std::vector<int>;
  using Id = std::uint32_t;
  enum class Outcome {
    kFits,
    kDoesNotFit,  // nor does any longer prefix
    kExhausted,   // more than `cap` states
  };

  // `label_of` names each transition's label, kNone for silent ones and for
  // those no step stands for.
  static constexpr Id kNone = std::numeric_limits<Id>::max();

  PrefixAlignmentWalk(const PetriNet& net, const Marking& initial, std::vector<Id> label_of, std::size_t cap,
                      std::size_t kept_bytes = std::size_t{48} << 20)
      : net_(net), label_of_(std::move(label_of)), cap_(cap), places_(initial.size()),
        kept_(std::max<std::size_t>(64, kept_bytes / (places_ * sizeof(int) + 96))) {
    slots_.assign(1024, kNone);
    auto& root = next_frame();
    root.items.add(intern(initial));
    root.arrived = 1;
  }

  // Steps of the prefix held.
  [[nodiscard]] std::size_t depth() const { return depth_ - 1; }
  // The markings right after its last step, by number; valid until the next
  // push().
  [[nodiscard]] std::span<const Id> markings() const {
    const auto& frame = frames_[depth_ - 1];
    return {frame.items.values.data(), frame.arrived};
  }
  [[nodiscard]] Marking marking(Id id) const {
    const auto* cells = cells_.data() + std::size_t{id} * places_;
    return {cells, cells + places_};
  }
  // Numbers are given anew where this changes: a caller that keeps something
  // by number starts over then.
  [[nodiscard]] std::size_t numbering() const { return numbering_; }

  void pop() { --depth_; }

  // Only the prefix held grows where the step fits.
  [[nodiscard]] Outcome push(Id label) {
    if (hashes_.size() > kept_) forget_unused();
    const std::size_t parent = depth_ - 1;
    auto& frame = next_frame();
    frame.label = label;
    for (std::size_t cost = frames_[parent].first;; ++cost) {
      if (!reach(parent, cost)) return leave(Outcome::kExhausted);
      const auto before = states_up_to(frames_[parent], cost);
      if (before > cap_ || !arrive(frame, frames_[parent], cost) || before + frame.items.values.size() > cap_)
        return leave(Outcome::kExhausted);
      if (!frame.items.values.empty()) {
        frame.first = cost;
        frame.arrived = frame.items.values.size();
        return Outcome::kFits;
      }
      if (frames_[parent].finished && cost >= last_cost(frames_[parent])) return leave(Outcome::kDoesNotFit);
    }
  }

 private:
  // Distinct numbers in the order they came.
  struct IdSet {
    std::vector<Id> values;

    bool add(Id value) {
      if (slots_.empty()) {
        if (std::find(values.begin(), values.end(), value) != values.end()) return false;
        values.push_back(value);
        if (values.size() > kListed) index(64);
        return true;
      }
      auto slot = place(value);
      while (slots_[slot] != kNone) {
        if (slots_[slot] == value) return false;
        slot = (slot + 1) & (slots_.size() - 1);
      }
      slots_[slot] = value;
      values.push_back(value);
      if (values.size() * 2 > slots_.size()) index(slots_.size() * 2);
      return true;
    }
    void clear() {
      values.clear();
      slots_.clear();
    }

   private:
    static constexpr std::size_t kListed = 16;
    [[nodiscard]] std::size_t place(Id value) const {
      return static_cast<std::size_t>((value * 0x9E3779B97F4A7C15ULL) >> 32) & (slots_.size() - 1);
    }
    void index(std::size_t size) {
      slots_.assign(size, kNone);
      for (const auto value : values) {
        auto slot = place(value);
        while (slots_[slot] != kNone) slot = (slot + 1) & (size - 1);
        slots_[slot] = value;
      }
    }
    std::vector<Id> slots_;
  };

  // The search after one step: the markings by their cost. `items` holds those
  // of cost `first`, then those of first + 1, and so on; ends[i] is where the
  // ones of cost first + i end. What follows the last end is one silent firing
  // away from there.
  struct Frame {
    Id label = kNone;
    std::size_t first = 0, arrived = 0;
    IdSet items;
    std::vector<std::size_t> ends;
    // States of this and all shorter prefixes, by cost from `first` on.
    std::vector<std::size_t> states;
    // No marking costs more than the last cost looked at.
    bool finished = false;
  };

  static std::size_t last_cost(const Frame& frame) { return frame.first + frame.ends.size() - 1; }
  static bool looked_at(const Frame& frame, std::size_t cost) {
    return frame.finished || (!frame.ends.empty() && last_cost(frame) >= cost);
  }
  static std::size_t states_up_to(const Frame& frame, std::size_t cost) {
    return cost < frame.first ? 0 : frame.states[std::min(cost - frame.first, frame.states.size() - 1)];
  }

  Frame& next_frame() {
    if (depth_ == frames_.size()) frames_.emplace_back();
    auto& frame = frames_[depth_++];
    frame.label = kNone;
    frame.first = frame.arrived = 0;
    frame.items.clear();
    frame.ends.clear();
    frame.states.clear();
    frame.finished = false;
    return frame;
  }
  Outcome leave(Outcome outcome) {
    --depth_;
    return outcome;
  }

  // Adds the markings `label` leads to from those of `cost` in the shorter
  // prefix.
  bool arrive(Frame& frame, const Frame& shorter, std::size_t cost) {
    if (cost < shorter.first || cost > last_cost(shorter)) return true;
    const auto at = cost - shorter.first;
    for (std::size_t i = at == 0 ? 0 : shorter.ends[at - 1]; i < shorter.ends[at]; ++i) {
      const auto moves = moves_of(shorter.items.values[i]);
      for (auto step = moves.steps; step < moves.end; ++step) {
        if (label_of_[pool_[step].transition] != frame.label) continue;
        if (pool_[step].to == kNone) {
          const auto to = fired(shorter.items.values[i], pool_[step].transition);
          pool_[step].to = to;
        }
        frame.items.add(pool_[step].to);
        if (frame.items.values.size() > cap_) return false;
      }
    }
    return true;
  }

  // Goes on with the searches up to frame `k` until all markings of `cost` in
  // it are known. False where they are too many.
  bool reach(std::size_t k, std::size_t cost) {
    std::size_t from = k;
    if (looked_at(frames_[k], cost)) return true;
    while (from > 0 && !looked_at(frames_[from - 1], cost)) --from;
    for (; from <= k; ++from)
      while (!looked_at(frames_[from], cost))
        if (!next_cost(from)) return false;
    return true;
  }

  bool next_cost(std::size_t k) {
    auto& frame = frames_[k];
    const auto cost = frame.first + frame.ends.size();
    // Those of the first cost are there since the step was made.
    if (!frame.ends.empty() && k > 0 && !arrive(frame, frames_[k - 1], cost)) return false;
    const auto begin = frame.ends.empty() ? 0 : frame.ends.back();
    const auto end = frame.items.values.size();
    frame.ends.push_back(end);
    for (auto i = begin; i < end; ++i) {
      const auto moves = moves_of(frame.items.values[i]);
      for (auto silent = moves.begin; silent < moves.steps; ++silent) frame.items.add(pool_[silent].to);
      if (frame.items.values.size() > cap_) return false;
    }
    const auto states = frame.items.values.size() + (k > 0 ? states_up_to(frames_[k - 1], cost) : 0);
    frame.states.push_back(states);
    frame.finished = frame.items.values.size() == end &&
                     (k == 0 || (frames_[k - 1].finished && cost >= last_cost(frames_[k - 1])));
    return states <= cap_;
  }

  // What a marking enables: silent firings from begin on, steps from `steps`.
  struct Moves {
    std::size_t begin = 0, steps = 0, end = 0;
    bool known = false;
  };
  struct Move {
    Id transition = 0, to = kNone;
  };

  Moves moves_of(Id id) {
    if (moves_.size() < hashes_.size()) moves_.resize(std::max(hashes_.size(), moves_.size() * 2));
    if (moves_[id].known) return moves_[id];
    const auto& transitions = net_.transitions();
    const auto from = marking(id);
    Moves moves;
    moves.known = true;
    moves.begin = pool_.size();
    enabled_.clear();
    for (std::size_t t = 0; t < transitions.size(); ++t) {
      if (!transitions[t].silent() && label_of_[t] == kNone) continue;
      if (!petri_transition_enabled(transitions[t], from)) continue;
      if (transitions[t].silent()) pool_.push_back({static_cast<Id>(t), kNone});
      else enabled_.push_back({static_cast<Id>(t), kNone});
    }
    moves.steps = pool_.size();
    pool_.insert(pool_.end(), enabled_.begin(), enabled_.end());
    moves.end = pool_.size();
    for (auto silent = moves.begin; silent < moves.steps; ++silent) {
      const auto to = fired(id, pool_[silent].transition);
      pool_[silent].to = to;
    }
    if (moves_.size() < hashes_.size()) moves_.resize(std::max(hashes_.size(), moves_.size() * 2));
    return moves_[id] = moves;
  }

  Id fired(Id id, Id transition) {
    auto next = marking(id);
    fire_petri_transition(net_.transitions()[transition], next);
    return intern(next);
  }

  Id intern(const Marking& marking) {
    std::uint64_t hash = 0x9E3779B97F4A7C15ULL;
    for (const auto tokens : marking) {
      hash = (hash ^ static_cast<unsigned>(tokens)) * 0xFF51AFD7ED558CCDULL;
      hash ^= hash >> 32;
    }
    const auto known = [&](Id id) {
      return hashes_[id] == hash &&
             std::equal(marking.begin(), marking.end(), cells_.begin() + static_cast<std::ptrdiff_t>(std::size_t{id} * places_));
    };
    auto slot = static_cast<std::size_t>(hash) & (slots_.size() - 1);
    for (; slots_[slot] != kNone; slot = (slot + 1) & (slots_.size() - 1))
      if (known(slots_[slot])) return slots_[slot];
    const auto id = static_cast<Id>(hashes_.size());
    slots_[slot] = id;
    hashes_.push_back(hash);
    cells_.insert(cells_.end(), marking.begin(), marking.end());
    if (hashes_.size() * 2 > slots_.size()) {
      slots_.assign(slots_.size() * 2, kNone);
      for (Id each = 0; each < hashes_.size(); ++each) {
        auto at = static_cast<std::size_t>(hashes_[each]) & (slots_.size() - 1);
        while (slots_[at] != kNone) at = (at + 1) & (slots_.size() - 1);
        slots_[at] = each;
      }
    }
    return id;
  }

  // Keeps only the markings of the prefix held.
  void forget_unused() {
    const auto cells = std::exchange(cells_, {});
    hashes_.clear();
    slots_.assign(1024, kNone);
    moves_.clear();
    pool_.clear();
    Marking whole(places_);
    for (std::size_t k = 0; k < depth_; ++k) {
      const auto values = frames_[k].items.values;
      frames_[k].items.clear();
      for (const auto id : values) {
        std::copy_n(cells.begin() + static_cast<std::ptrdiff_t>(std::size_t{id} * places_), places_, whole.begin());
        frames_[k].items.add(intern(whole));
      }
    }
    kept_ = std::max(kept_, hashes_.size() * 2);
    ++numbering_;
  }

  const PetriNet& net_;
  std::vector<Id> label_of_;
  std::size_t cap_, places_, kept_, numbering_ = 0;
  std::vector<Frame> frames_;
  std::size_t depth_ = 0;
  // The markings met, each once.
  std::vector<int> cells_;
  std::vector<std::uint64_t> hashes_;
  std::vector<Id> slots_;
  std::vector<Moves> moves_;
  std::vector<Move> pool_, enabled_;
};

}  // namespace minera::detail
