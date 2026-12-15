#pragma once

#include "minera/log_conversion.hpp"

namespace minera {

// Raises what event_table_to_event_stream(table, options) would raise (bad
// options, a ragged table, a cancel) without building the stream.
void check_event_table_to_event_stream(const LogConversionTable& table, const LogConversionOptions& options);

}  // namespace minera
