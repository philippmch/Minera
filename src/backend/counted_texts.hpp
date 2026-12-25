#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <stdexcept>
#include <string_view>
#include <vector>

namespace minera::detail {

// How often each of many texts occurs, in the order they were first met. The
// texts are not copied: they must outlive the table. A column whose every
// value is its own (a time, a policy number) made a node and a copy for each
// of its 864,295 values before (round NB).
class CountedTexts {
 public:
  struct Entry {
    std::string_view text;
    std::uint64_t count = 0;
  };

  static std::size_t hash_of(std::string_view text) { return std::hash<std::string_view>{}(text); }

  // The position of `text` among the entries, met now or before.
  std::size_t at(std::string_view text) { return at(text, hash_of(text)); }
  // The same where its hash is known.
  std::size_t at(std::string_view text, std::size_t hash) {
    if ((entries_.size() + 1) * 2 > slots_.size()) grow();
    for (std::size_t i = hash & (slots_.size() - 1);; i = (i + 1) & (slots_.size() - 1)) {
      auto& slot = slots_[i];
      if (slot.entry == kFree) {
        if (entries_.size() >= kFree) throw std::length_error("too many distinct values");
        slot = {tag(hash), static_cast<std::uint32_t>(entries_.size())};
        entries_.push_back({text, 0});
        hashes_.push_back(hash);
        return slot.entry;
      }
      if (slot.tag == tag(hash) && entries_[slot.entry].text == text) return slot.entry;
    }
  }
  void count(std::size_t entry) { ++entries_[entry].count; }
  [[nodiscard]] const std::vector<Entry>& entries() const { return entries_; }

 private:
  static constexpr std::uint32_t kFree = std::numeric_limits<std::uint32_t>::max();
  struct Slot {
    std::uint32_t tag = 0;
    std::uint32_t entry = kFree;
  };
  // The bits that do not say where the slot is.
  static std::uint32_t tag(std::size_t hash) {
    return static_cast<std::uint32_t>(static_cast<std::uint64_t>(hash) >> 32) ^ static_cast<std::uint32_t>(hash);
  }
  void grow() {
    slots_.assign(slots_.empty() ? 16 : slots_.size() * 4, Slot{});
    for (std::size_t entry = 0; entry < hashes_.size(); ++entry) {
      std::size_t i = hashes_[entry] & (slots_.size() - 1);
      while (slots_[i].entry != kFree) i = (i + 1) & (slots_.size() - 1);
      slots_[i] = {tag(hashes_[entry]), static_cast<std::uint32_t>(entry)};
    }
  }
  std::vector<Entry> entries_;
  std::vector<std::size_t> hashes_;
  std::vector<Slot> slots_;
};

}  // namespace minera::detail
