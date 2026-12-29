#pragma once

#include <cstddef>

#include "minera/event_log.hpp"

namespace minera::detail {

// A case with its first `length` events. All of them are held together with
// the log they come from, without a copy (a write makes one first: round PN,
// a split of 6.8 million events copied each).
inline Trace first_events(const Trace& source, std::size_t length) {
  Trace result;
  copy_trace_context(source, result);
  if (source.events.size() <= length) result.events.share(source.events);
  else result.events.assign(source.events.cbegin(), source.events.cbegin() + static_cast<std::ptrdiff_t>(length));
  return result;
}

inline Trace shared_case(const Trace& source) { return first_events(source, source.events.size()); }

}  // namespace minera::detail
