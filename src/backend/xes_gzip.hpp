#pragma once

#include <functional>
#include <string>

#include "minera/xes_export.hpp"

namespace minera::detail {

// gzip_compress_parallel(serialize_xes(log, options), level), byte for byte,
// without the document ever standing in memory whole (round PK).
// `options.compress` is not looked at. `made`: as in serialize_xes.
[[nodiscard]] std::string serialize_xes_gzip(const EventLog& log, const XesExportOptions& options, int level,
                                             const std::function<Trace(std::size_t)>& made = {});

}  // namespace minera::detail
