#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_set>
#include <unordered_map>
#include <utility>
#include <vector>

#include "minera/powl.hpp"
#include "minera/powl_discovery.hpp"

namespace minera::powl_detail {

// Activity labels of the variant log, interned: each distinct text is held
// once in a pool, and a Label points at it. Equal labels are equal pointers,
// so comparing, hashing and copying a label costs no string work (round LB:
// string copies and compares were most of POWL's time on logs of thousands
// of long variants). Labels order by their text, as the strings did.
class LabelPool {
 public:
  const std::string* intern(std::string_view text) {
    return &*strings_.emplace(text).first;
  }

 private:
  std::unordered_set<std::string> strings_;
};

// The pool of the running discovery (LabelScope); outside one a pool of the
// thread (unit tests building variant logs by hand).
inline thread_local LabelPool* current_label_pool = nullptr;

inline LabelPool& label_pool() {
  if (current_label_pool) return *current_label_pool;
  thread_local LabelPool fallback;
  return fallback;
}

// Opens a pool for one discovery (nested scopes share the outermost); its
// labels must not outlive it (the discovery returns PowlNodes of strings).
class LabelScope {
 public:
  LabelScope() : owner_(current_label_pool == nullptr) {
    if (owner_) current_label_pool = &pool_;
  }
  ~LabelScope() {
    if (owner_) current_label_pool = nullptr;
  }
  LabelScope(const LabelScope&) = delete;
  LabelScope& operator=(const LabelScope&) = delete;

 private:
  bool owner_;
  LabelPool pool_;
};

class Label {
 public:
  Label() : text_(label_pool().intern({})) {}
  Label(std::string_view text) : text_(label_pool().intern(text)) {}  // NOLINT: implicit
  Label(const std::string& text) : text_(label_pool().intern(text)) {}  // NOLINT: implicit
  Label(const char* text) : text_(label_pool().intern(text)) {}  // NOLINT: implicit

  operator const std::string&() const noexcept { return *text_; }  // NOLINT: implicit
  [[nodiscard]] const std::string& str() const noexcept { return *text_; }
  [[nodiscard]] const std::string* id() const noexcept { return text_; }

  friend bool operator==(const Label& left, const Label& right) noexcept { return left.text_ == right.text_; }
  friend bool operator!=(const Label& left, const Label& right) noexcept { return left.text_ != right.text_; }
  friend bool operator==(const Label& left, const std::string& right) noexcept { return *left.text_ == right; }
  friend bool operator==(const std::string& left, const Label& right) noexcept { return left == *right.text_; }
  friend bool operator!=(const Label& left, const std::string& right) noexcept { return *left.text_ != right; }
  friend bool operator!=(const std::string& left, const Label& right) noexcept { return left != *right.text_; }
  friend bool operator<(const Label& left, const Label& right) noexcept {
    return left.text_ != right.text_ && *left.text_ < *right.text_;
  }

 private:
  const std::string* text_;
};

struct LabelHash {
  std::size_t operator()(const Label& label) const noexcept {
    return std::hash<const void*>{}(label.id());
  }
};

using Sequence = std::vector<Label>;

struct SequenceHash {
  std::size_t operator()(const Sequence& sequence) const noexcept {
    std::size_t hash = 1469598103934665603ull;
    for (const auto& activity : sequence) {
      hash ^= reinterpret_cast<std::uintptr_t>(activity.id());
      hash *= 1099511628211ull;
      hash ^= hash >> 29;
    }
    return hash;
  }
};

// The discovery implementation works on a compressed variant log.  This is
// intentionally an internal type: public callers continue to use EventLog.
// Each distinct sequence is held once, in `entries` (first-seen order); the
// index maps a sequence's hash to the entries holding it, so adding a
// variant does not copy its sequence a second time (round LB: projections of
// 15,930 long variants were a third of POWL's time on BPIC 2017).
struct VariantLog {
  using Entry = std::pair<Sequence, std::uint64_t>;

  std::vector<Entry> entries;
  std::unordered_multimap<std::size_t, std::size_t> index;

  [[nodiscard]] bool empty() const noexcept { return entries.empty(); }
  [[nodiscard]] std::size_t size() const noexcept { return entries.size(); }
  [[nodiscard]] auto begin() const noexcept { return entries.begin(); }
  [[nodiscard]] auto end() const noexcept { return entries.end(); }

  // The entry holding `sequence` (whose hash is `hash`), or entries.size().
  [[nodiscard]] std::size_t find(const Sequence& sequence, std::size_t hash) const {
    const auto [first, last] = index.equal_range(hash);
    for (auto it = first; it != last; ++it)
      if (entries[it->second].first == sequence) return it->second;
    return entries.size();
  }
  [[nodiscard]] std::size_t find(const Sequence& sequence) const {
    return find(sequence, SequenceHash{}(sequence));
  }

  // Adds `count` to the entry of `sequence`, appending one if it is new.
  // Returns the entry and whether it was appended (the caller checks the
  // count for overflow when it was not).
  std::pair<std::size_t, bool> add(Sequence sequence, std::uint64_t count) {
    const std::size_t hash = SequenceHash{}(sequence);
    const std::size_t found = find(sequence, hash);
    if (found != entries.size()) return {found, false};
    index.emplace(hash, entries.size());
    entries.emplace_back(std::move(sequence), count);
    return {entries.size() - 1, true};
  }

  friend bool operator==(const VariantLog& left,
                         const VariantLog& right) noexcept {
    if (left.entries.size() != right.entries.size()) return false;
    for (const auto& [sequence, count] : left.entries) {
      const auto found = right.find(sequence);
      if (found == right.entries.size() || right.entries[found].second != count)
        return false;
    }
    return true;
  }
};

using UVCL = VariantLog;

struct State {
  PowlDiscoveryOptions opts;
  std::size_t depth = 0;
  bool probe_only = false;
  // Polled at each recursion and fall-through candidate when set.
  const std::function<bool()>* cancelled = nullptr;
};

struct BaseCaseResult {
  std::uint64_t empty_weight = 0;
  std::uint64_t nonempty_weight = 0;

  [[nodiscard]] bool has_empty() const noexcept {
    return empty_weight != 0;
  }
  [[nodiscard]] bool all_empty() const noexcept {
    return nonempty_weight == 0;
  }
};

class EmptyLogBaseCase {
 public:
  [[nodiscard]] static bool detects(const VariantLog& log);
};

class BaseCaseFactory {
 public:
  [[nodiscard]] static PowlNode empty();
  [[nodiscard]] static PowlNode single(const std::string& activity,
                                       bool repeated);
};

class SingleActivityBaseCase {
 public:
  [[nodiscard]] static std::optional<PowlNode> resolve(
      const VariantLog& log);
};

class BaseCase {
 public:
  [[nodiscard]] static BaseCaseResult inspect(const VariantLog& log);
};

class ExclusiveChoiceCut {
 public:
  [[nodiscard]] static std::optional<PowlNode> detect(const VariantLog& log,
                                                       State& state);
};

class SequenceCut {
 public:
  [[nodiscard]] static std::optional<PowlNode> detect(const VariantLog& log,
                                                       State& state);
};

class ConcurrencyCut {
 public:
  [[nodiscard]] static std::optional<PowlNode> detect(const VariantLog& log,
                                                       State& state);
};

class LoopCut {
 public:
  [[nodiscard]] static std::optional<PowlNode> detect(const VariantLog& log,
                                                       State& state);
};

class CutFactory {
 public:
  [[nodiscard]] static std::optional<PowlNode> find(const VariantLog& log,
                                                     State& state);
};

struct EmptyTraceSplitResult {
  VariantLog nonempty;
  std::uint64_t empty_weight = 0;
  std::uint64_t nonempty_weight = 0;

  [[nodiscard]] bool has_empty() const noexcept {
    return empty_weight != 0;
  }
};

struct FallThrough {
  std::optional<PowlNode> node;

  [[nodiscard]] bool handled() const noexcept { return node.has_value(); }
};

class ActivityConcurrentFallThrough {
 public:
  [[nodiscard]] static std::optional<PowlNode> apply(const VariantLog& log,
                                                      State& state);
};

class ActivityOncePerTraceFallThrough {
 public:
  [[nodiscard]] static std::optional<PowlNode> apply(const VariantLog& log,
                                                      State& state);
};

class EmptyTraceFallThrough {
 public:
  [[nodiscard]] static EmptyTraceSplitResult split(const VariantLog& log);
};

class FlowerFallThrough {
 public:
  [[nodiscard]] static PowlNode build(
      const std::vector<std::string>& activities);
};

class StrictTauLoopFallThrough {
 public:
  [[nodiscard]] static VariantLog project(const VariantLog& log);
};

class TauLoopFallThrough {
 public:
  [[nodiscard]] static VariantLog project(const VariantLog& log);
};

class FallThroughFactory {
 public:
  [[nodiscard]] static FallThrough apply(const VariantLog& log,
                                          State& state);
};

class PowlFiltering {
 public:
  [[nodiscard]] static std::optional<VariantLog> apply(
      const VariantLog& log, const PowlDiscoveryOptions& options);
};

class BruteForcePartialOrderCut {
 public:
  [[nodiscard]] static std::optional<PowlNode> detect(const VariantLog& log,
                                                       State& state);
};

class BruteForceCutFactory {
 public:
  [[nodiscard]] static std::optional<PowlNode> find(const VariantLog& log,
                                                     State& state);
};

class DynamicClusteringFrequencyPartialOrderCut {
 public:
  [[nodiscard]] static std::optional<PowlNode> detect(
      const VariantLog& log, State& state);
};

class DynamicClusteringFrequencyCutFactory {
 public:
  [[nodiscard]] static std::optional<PowlNode> find(const VariantLog& log,
                                                     State& state);
};

class DynamicClusteringPartialOrderCut {
 public:
  [[nodiscard]] static std::optional<PowlNode> detect(const VariantLog& log,
                                                       State& state);
};

class DynamicClusteringCutFactory {
 public:
  [[nodiscard]] static std::optional<PowlNode> find(const VariantLog& log,
                                                     State& state);
};

class MaximalPartialOrderCut {
 public:
  [[nodiscard]] static std::optional<PowlNode> detect(const VariantLog& log,
                                                       State& state);
};

class MaximalCutFactory {
 public:
  [[nodiscard]] static std::optional<PowlNode> find(const VariantLog& log,
                                                     State& state);
};

class PowlTreeVariant {
 public:
  [[nodiscard]] static PowlNode discover(const VariantLog& log, State& state);
};

class PowlBruteForceVariant {
 public:
  [[nodiscard]] static PowlNode discover(const VariantLog& log, State& state);
};

class PowlMaximalVariant {
 public:
  [[nodiscard]] static PowlNode discover(const VariantLog& log, State& state);
};

class PowlDynamicClusteringVariant {
 public:
  [[nodiscard]] static PowlNode discover(const VariantLog& log, State& state);
};

class PowlDynamicClusteringFrequencyVariant {
 public:
  [[nodiscard]] static PowlNode discover(const VariantLog& log, State& state);
};

struct PowlVariantDescriptor {
  PowlDiscoveryVariant variant;
  std::string name;
};

class PowlSelectorRegistry {
 public:
  [[nodiscard]] static const std::vector<PowlVariantDescriptor>& all();
  [[nodiscard]] static bool supports(PowlDiscoveryVariant variant) noexcept;
  [[nodiscard]] static PowlNode discover(const VariantLog& log, State& state);
};

// Round MC: empty when, on `log`, the relations counted in arrays equal the
// ones counted in maps, and each activity's remainder probed from the log
// (its relations counted without the activity) equals the remainder
// projected and counted; otherwise what differed (test_review_mc).
[[nodiscard]] std::string fast_relations_disagreement(const VariantLog& log);

}  // namespace minera::powl_detail
