#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

#include "minera/event_log.hpp"

namespace minera::detail {

// A log's distinct sequences of one value per event and, trace by trace,
// which one it holds (round MN: 1.6 million events of purchase orders held
// 250,000 sequences of strings where a few thousand differ). `values` point
// into the log; null is a missing value.
struct DistinctValueSequences {
  struct Sequence {
    std::size_t first_trace = 0;
    std::vector<const std::string*> values;
  };
  std::vector<Sequence> sequences;  // in order of first appearance
  std::vector<std::size_t> of_trace;
};

// `value_of(event)` is read once per event in log order, so what it throws
// for the first event without the value is thrown here too.
template <typename ValueOf>
DistinctValueSequences distinct_value_sequences(const EventLog& log, ValueOf&& value_of) {
  DistinctValueSequences result;
  result.of_trace.reserve(log.traces.size());
  std::unordered_multimap<std::uint64_t, std::size_t> known;
  std::vector<const std::string*> values;
  for (std::size_t trace = 0; trace < log.traces.size(); ++trace) {
    values.clear();
    std::uint64_t hash = 0xcbf29ce484222325ULL;
    for (const auto& event : log.traces[trace].events) {
      const std::string* value = value_of(event);
      values.push_back(value);
      hash = (hash ^ (value ? std::hash<std::string_view>{}(*value) : 1U)) * 0x100000001b3ULL;
      hash ^= hash >> 29;
    }
    std::optional<std::size_t> same;
    const auto [first, last] = known.equal_range(hash);
    for (auto it = first; it != last && !same; ++it) {
      const auto& other = result.sequences[it->second].values;
      bool equal = other.size() == values.size();
      for (std::size_t index = 0; equal && index < values.size(); ++index)
        equal = other[index] == values[index] ||
                (other[index] && values[index] && *other[index] == *values[index]);
      if (equal) same = it->second;
    }
    if (!same) {
      same = result.sequences.size();
      known.emplace(hash, *same);
      result.sequences.push_back({trace, values});
    }
    result.of_trace.push_back(*same);
  }
  return result;
}

}  // namespace minera::detail
