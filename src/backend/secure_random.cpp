#include "minera/secure_random.hpp"

#include <array>
#include <cstddef>
#include <stdexcept>
#include <utility>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <bcrypt.h>
#else
#include <fstream>
#endif

namespace minera {

namespace {

// What the system is asked for at once: a release of a big log draws millions of values, and asking for each by itself
// took minutes. A file stream reads as much for a single value anyway.
constexpr std::size_t kDrawn = 1024;

struct Drawn {
  std::array<std::uint64_t, kDrawn> values{};
  std::size_t next = kDrawn;
};

void draw(std::array<std::uint64_t, kDrawn>& values) {
#if defined(_WIN32)
  const auto status = BCryptGenRandom(
      nullptr, reinterpret_cast<PUCHAR>(values.data()),
      static_cast<ULONG>(sizeof(values)), BCRYPT_USE_SYSTEM_PREFERRED_RNG);
  if (status != 0)
    throw std::runtime_error("secure random source unavailable");
#else
  std::ifstream source("/dev/urandom", std::ios::in | std::ios::binary);
  if (!source.read(reinterpret_cast<char*>(values.data()), sizeof(values)))
    throw std::runtime_error("secure random source unavailable");
#endif
}

}  // namespace

std::uint64_t secure_random_u64() {
  // One supply for each thread, and no value of it is given out twice or kept.
  static thread_local Drawn drawn;
  if (drawn.next == kDrawn) {
    draw(drawn.values);
    drawn.next = 0;
  }
  return std::exchange(drawn.values[drawn.next++], 0);
}

}  // namespace minera
