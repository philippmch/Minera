#pragma once

#include "minera/event_log.hpp"

namespace minera {

// dataframe_frame_event_log's view built in place: `log`'s own traces become
// the frame's rows (nothing when the log has no frame columns). Lets a caller
// frame a few traces at a time instead of copying the whole log (round KT).
void frame_event_log_in_place(EventLog& log);

}  // namespace minera
