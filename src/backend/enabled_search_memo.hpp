#pragma once

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <optional>
#include <shared_mutex>
#include <string>
#include <unordered_map>

namespace minera::detail {

// Round OE: what the searches for the steps a marking enables found
// (Replayer::flat_forward_search), for the searches that go the same way.
//
// The token precision of a heuristics net of 25,000 hospital stays, each its
// own path, searched 873,233 markings, about 600 firings each, for 6 answers.
//
// Two searches take the same course, step for step, when
//  - the transitions that can fire at all from their markings stand in the
//    same order and join places in the same way, whatever places these are
//    (the `shape`), and
//  - the places those transitions take tokens from hold the same counts.
// Tokens on any other place stay where they are: they are the same amount more
// in every marking of the search, which keeps equal ones equal and others apart.
// The same goes for further tokens on a place that never ran empty in the
// whole search, as each transition needs one token of it.
// Hence an answer is kept under counts written as "at least K" from K on.
class EnabledSearchMemo {
 public:
  // The answer kept for a search of this course: a bit for each step that was
  // still open, in the order the shape has them.
  std::optional<std::uint64_t> find(const std::string& shape, const std::string& counts, std::string& scratch) {
    std::optional<std::uint64_t> found;
    {
      const std::shared_lock<std::shared_mutex> lock(mutex_);
      if (const auto kept = shapes_.find(shape); kept != shapes_.end())
        for (std::size_t k = 0; k < kMost && !found; ++k) {
          const auto& answers = kept->second.by_most[k];
          if (answers.empty()) continue;
          write_capped(counts, k, scratch);
          if (const auto answer = answers.find(scratch); answer != answers.end()) found = answer->second;
        }
    }
    const auto asked = asked_.fetch_add(1, std::memory_order_relaxed) + 1;
    const auto hits = found ? hits_.fetch_add(1, std::memory_order_relaxed) + 1 : hits_.load(std::memory_order_relaxed);
    // Where hardly any search is like one before, looking costs more than it saves.
    if (asked % kTrial == 0 && hits < asked / 8) worthwhile_.store(false, std::memory_order_relaxed);
    return found;
  }

  // `lowest`: per count, the fewest tokens the place held in any marking of
  // the search.
  void keep(const std::string& shape, const std::string& counts, const std::string& lowest, std::uint64_t answer) {
    std::size_t most = 1;
    for (; most < kMost; ++most) {
      bool holds = true;
      for (std::size_t i = 0; holds && i < counts.size(); ++i)
        holds = counts[i] < static_cast<char>(most) ||
                (lowest[i] >= 1 && counts[i] - lowest[i] + 1 <= static_cast<int>(most));
      if (holds) break;
    }
    if (most == kMost) most = 0;  // under the counts as they are
    std::string key;
    write_capped(counts, most, key);
    const std::unique_lock<std::shared_mutex> lock(mutex_);
    if (kept_ >= kMostAnswers) return;
    auto shaped = shapes_.find(shape);
    if (shaped == shapes_.end()) {
      if (shapes_.size() >= kMostShapes) return;
      shaped = shapes_.try_emplace(shape).first;
    }
    if (shaped->second.by_most[most].try_emplace(std::move(key), answer).second) ++kept_;
  }

  [[nodiscard]] bool worthwhile() const noexcept { return worthwhile_.load(std::memory_order_relaxed); }

 private:
  // Answers under counts of "at least 1" to "at least 8" are in by_most[1] to
  // by_most[8], those under the counts as they are in by_most[0].
  static constexpr std::size_t kMost = 9;
  static constexpr std::size_t kTrial = 4096;
  static constexpr std::size_t kMostShapes = 4096;
  static constexpr std::size_t kMostAnswers = std::size_t{1} << 18;

  static void write_capped(const std::string& counts, std::size_t most, std::string& out) {
    out = counts;
    if (most == 0) return;
    for (auto& count : out) count = std::min(count, static_cast<char>(most));
  }

  struct Shape {
    std::unordered_map<std::string, std::uint64_t> by_most[kMost];
  };
  std::shared_mutex mutex_;
  std::unordered_map<std::string, Shape> shapes_;
  std::size_t kept_ = 0;
  std::atomic<std::size_t> asked_{0}, hits_{0};
  std::atomic<bool> worthwhile_{true};
};

}  // namespace minera::detail
