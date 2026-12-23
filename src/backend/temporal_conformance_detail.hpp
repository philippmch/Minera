#pragma once

#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>

#include "minera/temporal_profile.hpp"

namespace minera::detail {

// How many traces each thread of the temporal profile conformance takes at
// least (round MF: a big log's traces are checked in parts on up to four
// threads). Tests set a small size to walk small logs in parts too; the
// answer is the same either way.
inline constexpr std::size_t kTemporalConformanceTracesPerThread = 2000;
std::size_t temporal_conformance_traces_per_thread() noexcept;
void set_temporal_conformance_traces_per_thread(std::size_t traces) noexcept;

// Round MU: a case of 13,000 events has 93 million pairs. From this many pairs
// in a log on, the profile takes each event's pairs with one earlier activity
// at once (their count, mean and spread), and from this many events in a case
// on, the check looks only at the pairs that can be out of range. Tests lower
// both to compare with the walk over every pair.
struct TemporalLongCases {
  std::uint64_t profile_pairs = 100'000'000;
  std::size_t check_events = 2'000;
};
TemporalLongCases temporal_long_cases() noexcept;
void set_temporal_long_cases(TemporalLongCases limits) noexcept;

// temporal_conformance_json in a compact form (round MF, the app's Behavior
// view): each distinct (source, target) pair once under "pairs", and each
// trace as [case id, pair, elapsed seconds, distance, pair, ...] ([] for a
// trace without deviations), the numbers written as the full form writes
// them. nullopt where a trace's deviations name different cases (the full
// form then answers). Throws as temporal_conformance_json on an invalid
// deviation.
std::optional<std::string> temporal_conformance_compact_json(const TemporalConformanceResult& result);

}  // namespace minera::detail
