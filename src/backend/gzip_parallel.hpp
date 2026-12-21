#pragma once

#include <string>
#include <string_view>

namespace minera::detail {

// A gzip member of `bytes` compressed at `level` (1-9) in parts on several
// threads (gzip_codec.cpp). Unlike gzip_compress (Python's level 9, byte for
// byte), its bytes are not the reference's; it inflates to the same text.
[[nodiscard]] std::string gzip_compress_parallel(std::string_view bytes, int level);

}  // namespace minera::detail
