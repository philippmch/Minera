#pragma once

#include "minera/event_log.hpp"

#include <cstddef>
#include <cstdint>
#include <string>
#include <utility>
#include <vector>

namespace minera::detail {

// What each attribute's key means to a pass over the events of one log, as
// `look_up(key)` answers it, remembered (round MX). A key's text is held once
// and shared (CompactString), and events mostly hold the same keys in the same
// order, so nearly every key is told by one comparison of addresses, at the
// attribute's place in the event or, where cells before it are missing, in a
// small table by address: a table of 220 columns was searched by name for
// every cell, 48,000 comparisons a row. A text kept as a copy of its own (past
// the shared pool's bound) is looked up each time: its address may be another's
// later. One of these serves one thread, and look_ups that answer alike.
template <class Answer>
class KeyPlaces {
 public:
  template <class LookUp>
  Answer at(std::size_t place, const CompactString& key, const LookUp& look_up) {
    const std::string* text = &key.str();
    if (place < known_.size() && known_[place].first == text) return known_[place].second;
    if (by_address_.empty()) by_address_.resize(kSlots);
    auto& slot = by_address_[(reinterpret_cast<std::uintptr_t>(text) >> 4) * 0x9E3779B97F4A7C15ULL >> (64 - kSlotBits)];
    if (slot.first != text) {
      const CompactString copy(key);
      if (&copy.str() != text) return look_up(*text);
      slot = {text, look_up(*text)};
    }
    if (place < kPlaces) {
      if (place >= known_.size()) known_.resize(place + 1);
      known_[place] = slot;
    }
    return slot.second;
  }

 private:
  using Known = std::pair<const std::string*, Answer>;
  static constexpr std::size_t kPlaces = 4096, kSlotBits = 11, kSlots = std::size_t{1} << kSlotBits;
  std::vector<Known> known_, by_address_;
};

}  // namespace minera::detail
