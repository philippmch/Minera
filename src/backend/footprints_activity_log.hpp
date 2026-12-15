#pragma once

#include "minera/footprints.hpp"

namespace minera {

// prepare_footprints_event_log without the traces' and events' attribute
// lists: the projected activities and cases footprints and the DFG read, at
// a fraction of a big log's size (round KT).
[[nodiscard]] EventLog prepare_footprints_activity_log(const EventLog& log, const FootprintsDiscoveryOptions& options);

}  // namespace minera
