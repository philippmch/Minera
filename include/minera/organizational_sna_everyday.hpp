#pragma once

#include "minera/organizational_mining.hpp"

namespace minera {

// The Resources view's social network: discover_organizational_sna, except
// that events without the resource attribute are left out of the frame's
// sortability check. pm4py raises "'<' not supported between instances of
// 'float' and 'str'" when a column of names has empty cells (BPIC 2012);
// the network itself already leaves those cells out. A log with more
// resources than options.max_resources (BPIC 2013 incidents: 1,440 people)
// keeps the max_resources with the most events and their ties instead of
// refusing; the diagnostics say so (output_truncated, message).
[[nodiscard]] OrganizationalSnaResult discover_organizational_sna_skipping_missing_resources(
    const EventLog& log, const OrganizationalSnaOptions& options);

}  // namespace minera
