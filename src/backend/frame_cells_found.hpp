#pragma once

#include "minera/event_log.hpp"
#include "python_scalar.hpp"

#include <optional>
#include <string>

namespace minera {

// frame_row_scalar with the event's own cell under `key` already found:
// `event_attribute` is the last of event.attributes named `key` (nullptr
// when none is). A caller reading many keys of every row finds each row's
// cells in one pass over its attributes instead of one pass a key (round MG).
[[nodiscard]] std::optional<python::Scalar> frame_row_scalar(const EventLog& frame, const Trace& trace,
                                                             const Event& event, const std::string& key,
                                                             const EventAttribute* event_attribute);

}  // namespace minera
