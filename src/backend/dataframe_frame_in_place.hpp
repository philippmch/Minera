#pragma once

#include <cstddef>
#include <limits>
#include <set>
#include <string>

#include "minera/event_log.hpp"

namespace minera {

// dataframe_frame_event_log's view built in place: `log`'s own traces become
// the frame's rows (nothing when the log has no frame columns). Lets a caller
// frame a few traces at a time instead of copying the whole log (round KT).
void frame_event_log_in_place(EventLog& log);

// dataframe_frame_event_log of the traces [first, last) of a log that has
// frame columns, with the wanted event keys alone where given (`all_but`: with
// all others), and the first `most_events` events of each trace (round NQ).
EventLog dataframe_frame_part(const EventLog& log, std::size_t first, std::size_t last,
                              const std::set<std::string>* event_keys = nullptr,
                              std::size_t most_events = std::numeric_limits<std::size_t>::max(),
                              bool all_but = false);

}  // namespace minera
