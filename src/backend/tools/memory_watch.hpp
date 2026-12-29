#pragma once

// Round PK: a request ends before the server does.
//
// Every tool works on the open log, and some hold a copy of it in a form of
// their own: a frame with a cell for every column, a table's rows, an answer
// with a line for every event. On 1.4 million events of 15 columns "Evaluate
// model" passed 9 GB, the kernel ended the server, and the open log with it.
// Opening a log and filtering it are planned beforehand (mine_limits.hpp,
// mine_filter_room.hpp); what a hundred other routes take cannot be. So a
// route's thread looks at the memory each time it has allocated another
// 32 MiB, and where hardly any is left its allocation fails, as it would on a
// machine without overcommitment: the request is answered with 503 in words,
// what it held is freed, and the log stays open.
//
// The refusal is remembered as well (MemoryWatchScope::refused): a text
// stream keeps a std::bad_alloc to itself and drops what follows, so an
// answer written through one was cut short and sent with 200.
//
// Round PN: the threads that share out a request's work (parallel_parts.hpp)
// are watched with it. Whole copies of a log are made on them: on 6.8 million
// events two questions of the Transform view still ended the server.
//
// Not watched: opening and filtering, whose plans know better, and threads a
// request starts by itself, which seldom hold much.

#if defined(__APPLE__)
#include <mach/mach.h>
#endif

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <new>

#include "../parallel_parts.hpp"

constexpr std::size_t kWatchedStep = std::size_t{32} << 20;

struct MemoryWatch {
  bool on = false;
  bool refused = false;   // an allocation of this request has failed
  bool trimmed = false;   // freed memory was given back for this request
  std::size_t since = 0;  // bytes allocated since the last look
  std::atomic<bool>* helpers_refused = nullptr;  // the request's, for its helper threads
};
inline constinit thread_local MemoryWatch t_memory_watch;

// The memory of this machine, and the most a watched request may leave the
// server with: known once the server starts (0: not watched).
inline std::uint64_t g_watched_machine_bytes = 0;
inline std::uint64_t g_watched_server_bytes = 0;

// Read without allocating: they are asked in the middle of an allocation.
#if defined(__linux__)
inline std::uint64_t watched_file_number(const char* path, const char* label) {
  std::FILE* file = std::fopen(path, "r");
  if (!file) return 0;
  char line[256];
  std::uint64_t value = 0;
  const std::size_t length = std::strlen(label);
  while (std::fgets(line, sizeof line, file))
    if (std::strncmp(line, label, length) == 0) {
      value = std::strtoull(line + length, nullptr, 10);
      break;
    }
  std::fclose(file);
  return value;
}
#endif

// What the server holds now; 0 where it cannot be told.
inline std::uint64_t server_memory_bytes() {
#if defined(__linux__)
  return watched_file_number("/proc/self/status", "VmRSS:") * 1024;
#elif defined(__APPLE__)
  task_vm_info_data_t info{};
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if (task_info(mach_task_self(), TASK_VM_INFO, reinterpret_cast<task_info_t>(&info), &count) != KERN_SUCCESS) return 0;
  return info.phys_footprint;
#else
  return 0;  // Windows has no overcommitment: an allocation fails by itself.
#endif
}

// What the machine has left; UINT64_MAX where it cannot be told.
inline std::uint64_t machine_memory_left() {
#if defined(__linux__)
  if (const auto left = watched_file_number("/proc/meminfo", "MemAvailable:")) return left * 1024;
#endif
  return UINT64_MAX;
}

// A sixteenth of the machine, at least 256 MiB and at most 1 GiB, stays free
// for the page that asked and for the answer's way out.
inline std::uint64_t watched_reserve() {
  return std::clamp<std::uint64_t>(g_watched_machine_bytes / 16, std::uint64_t{256} << 20, std::uint64_t{1} << 30);
}

inline bool memory_runs_out(std::uint64_t wanted) {
  if (g_watched_machine_bytes == 0) return false;
  const auto left = machine_memory_left();
  if (left < watched_reserve() || left - watched_reserve() < wanted) return true;
  return server_memory_bytes() + wanted > g_watched_server_bytes;
}

// Watches the thread's allocations while it stands.
class MemoryWatchScope {
 public:
  explicit MemoryWatchScope(bool on) : previous_(t_memory_watch) {
    t_memory_watch = MemoryWatch{on, false, false, 0, &helpers_refused_};
  }
  ~MemoryWatchScope() { t_memory_watch = previous_; }
  MemoryWatchScope(const MemoryWatchScope&) = delete;
  MemoryWatchScope& operator=(const MemoryWatchScope&) = delete;

  // Whether an allocation failed while it stood, here or on a helper thread:
  // what was made since may lack a part.
  [[nodiscard]] bool refused() const { return t_memory_watch.refused || helpers_refused_; }

 private:
  MemoryWatch previous_;
  std::atomic<bool> helpers_refused_{false};
};

// A helper thread is watched as the thread that started it is.
inline void* watched_helpers_of_here() { return t_memory_watch.on ? t_memory_watch.helpers_refused : nullptr; }
inline void watched_helper_begins(void* refused) {
  t_memory_watch = MemoryWatch{true, false, false, 0, static_cast<std::atomic<bool>*>(refused)};
}
inline void watched_helper_ends() {
  if (t_memory_watch.refused) *t_memory_watch.helpers_refused = true;
  t_memory_watch = MemoryWatch{};
}

// Gives freed memory back to the machine, and throws the watched request's
// std::bad_alloc.
inline void (*g_watched_trim)() = nullptr;
inline void (*g_watched_failure)() = nullptr;

// `machine`: the memory the server may count on (a container's limit). It may
// take three quarters of it for a request; the rest is the page's. A test
// gives a smaller one in MINERA_WATCHED_MEMORY_MB.
inline void watch_memory_from_now_on(std::uint64_t machine, void (*trim)(), void (*failure)()) {
  if (const char* told = std::getenv("MINERA_WATCHED_MEMORY_MB"))
    if (const auto megabytes = std::strtoull(told, nullptr, 10)) machine = static_cast<std::uint64_t>(megabytes) << 20;
  g_watched_trim = trim;
  g_watched_failure = failure;
  g_watched_machine_bytes = machine;
  g_watched_server_bytes = machine / 4 * 3;
  minera::detail::g_helper_thread_hooks = {watched_helpers_of_here, watched_helper_begins, watched_helper_ends};
}

inline void* watched_allocation(std::size_t size) {
  if (t_memory_watch.on) {
    t_memory_watch.since += size;
    if (t_memory_watch.since >= kWatchedStep) {
      t_memory_watch.since = 0;
      if (memory_runs_out(size)) {
        // What earlier requests freed may still be with the allocator.
        const bool again = t_memory_watch.trimmed;
        if (!again) {
          t_memory_watch.trimmed = true;
          g_watched_trim();
        }
        if (again || memory_runs_out(size)) {
          t_memory_watch.refused = true;
          g_watched_failure();
        }
      }
    }
  }
  for (;;) {
    if (void* place = std::malloc(size == 0 ? 1 : size)) return place;
    const auto handler = std::get_new_handler();
    if (t_memory_watch.on) t_memory_watch.refused = true;
    if (!handler) throw std::bad_alloc();
    handler();
  }
}

void* operator new(std::size_t size) { return watched_allocation(size); }
void* operator new[](std::size_t size) { return watched_allocation(size); }
// Whoever asks this way goes on without (a sort's buffer): never refused.
void* operator new(std::size_t size, const std::nothrow_t&) noexcept { return std::malloc(size == 0 ? 1 : size); }
void* operator new[](std::size_t size, const std::nothrow_t&) noexcept { return std::malloc(size == 0 ? 1 : size); }
void operator delete(void* place) noexcept { std::free(place); }
void operator delete[](void* place) noexcept { std::free(place); }
void operator delete(void* place, std::size_t) noexcept { std::free(place); }
void operator delete[](void* place, std::size_t) noexcept { std::free(place); }
