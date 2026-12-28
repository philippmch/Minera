#pragma once

#include <string>

#include "minera/xes_export.hpp"

namespace minera::detail {

// gzip_compress_parallel(serialize_xes(log, options), level), byte for byte,
// without the document ever standing in memory whole (round PK).
// `options.compress` is not looked at.
[[nodiscard]] std::string serialize_xes_gzip(const EventLog& log, const XesExportOptions& options, int level);

}  // namespace minera::detail
