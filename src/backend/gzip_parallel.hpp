#pragma once

#include <cstddef>
#include <cstdint>
#include <ostream>
#include <streambuf>
#include <string>
#include <string_view>

namespace minera::detail {

// A gzip member of `bytes` compressed at `level` (1-9) in parts on several
// threads (gzip_codec.cpp). Unlike gzip_compress (Python's level 9, byte for
// byte), its bytes are not the reference's; it inflates to the same text.
[[nodiscard]] std::string gzip_compress_parallel(std::string_view bytes, int level);

// The same member, byte for byte, of a text written into it piece by piece:
// what has been written is compressed as soon as there is a part for each
// thread, so the text never stands in memory whole (round PK: the XES of 1.4
// million events took 1.8 GB beside the log, its 34 MB of gzip among them).
class GzipParallelBuffer : public std::streambuf {
 public:
  explicit GzipParallelBuffer(int level);
  // The whole member; nothing may be written afterwards.
  [[nodiscard]] std::string finish();

 protected:
  int_type overflow(int_type ch) override;
  std::streamsize xsputn(const char* text, std::streamsize count) override;

 private:
  void compress(bool last);

  int level_;
  // The 32 KiB before the text still to be compressed (`window_` bytes of
  // them), then that text.
  std::string held_;
  std::size_t window_ = 0;
  std::string member_;
  std::uint32_t crc_ = 0;
  std::uint64_t size_ = 0;
};

}  // namespace minera::detail
