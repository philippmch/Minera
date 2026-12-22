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

// The kind of that value where the cell shows it by itself (a text, a typed
// number or bool; a missing cell counts as a float, NaN), without making the
// value; nullopt when it does not, and frame_row_scalar decides (round MN:
// reading a column for its kinds alone copied every text of it).
[[nodiscard]] std::optional<python::Scalar::Kind> frame_row_shown_kind(const Event& event, const std::string& key,
                                                                       const EventAttribute* event_attribute);

}  // namespace minera
