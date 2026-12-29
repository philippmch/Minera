#pragma once

#include <algorithm>
#include <cstddef>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <exception>
#include <functional>
#include <mutex>
#include <optional>
#include <thread>
#include <utility>
#include <vector>

#include "root_cause_dates.hpp"

namespace minera::detail {

// What a helper thread takes over from the thread that starts it, besides
// the dates' scope: the server watches a request's memory by thread
// (tools/memory_watch.hpp, round PN). `here` is asked on the starting thread
// and its answer given to `begin` on the helper; all null outside the server.
struct HelperThreadHooks {
  void* (*here)() = nullptr;
  void (*begin)(void* of) = nullptr;
  void (*end)() = nullptr;
};
inline constinit HelperThreadHooks g_helper_thread_hooks{};

inline void* helpers_belong_to() { return g_helper_thread_hooks.here ? g_helper_thread_hooks.here() : nullptr; }

class HelperThreadScope {
 public:
  explicit HelperThreadScope(void* of) : on_(of != nullptr) {
    if (on_) g_helper_thread_hooks.begin(of);
  }
  ~HelperThreadScope() {
    if (on_) g_helper_thread_hooks.end();
  }
  HelperThreadScope(const HelperThreadScope&) = delete;
  HelperThreadScope& operator=(const HelperThreadScope&) = delete;

 private:
  bool on_;
};

// Work done on a thread of its own while the caller goes on; take() waits for it and gives its result or raises its
// error. Where `beside` is false, or no thread can start, take() does the work (round PW).
template <typename Result>
class Beside {
 public:
  Beside(bool beside, std::function<Result()> work) : work_(std::move(work)) {
    if (!beside) return;
    try {
      thread_ = std::thread([this, of = helpers_belong_to(), dates = root_cause_nanosecond_dates()] {
        const HelperThreadScope scope(of);
        const RootCauseNanosecondDates named(dates);
        try {
          result_.emplace(work_());
        } catch (...) {
          failure_ = std::current_exception();
        }
      });
    } catch (...) {
    }
  }
  Beside(const Beside&) = delete;
  Beside& operator=(const Beside&) = delete;
  ~Beside() {
    if (thread_.joinable()) thread_.join();
  }

  Result take() {
    if (!thread_.joinable()) return work_();
    thread_.join();
    if (failure_) std::rethrow_exception(failure_);
    return std::move(*result_);
  }

 private:
  std::function<Result()> work_;
  std::optional<Result> result_;
  std::exception_ptr failure_;
  std::thread thread_;
};

// Calls part(begin, end) over [0, count) in contiguous parts, on up to four
// threads when there are at least `per_thread` items for each; the first
// part's error (in item order) is thrown once every part is done. Each
// worker holds the caller's CSV date scope (RootCauseNanosecondDates), so a
// part names dates as the calling thread would (round LT).
template <typename Part>
void in_parallel_parts(std::size_t count, std::size_t per_thread, const Part& part) {
  const std::size_t hardware = std::max(1U, std::thread::hardware_concurrency());
  const std::size_t threads =
      std::min<std::size_t>({4, hardware, std::max<std::size_t>(1, count / std::max<std::size_t>(1, per_thread))});
  if (threads <= 1) {
    part(0, count);
    return;
  }
  const std::size_t size = (count + threads - 1) / threads;
  std::vector<std::exception_ptr> failures(threads);
  const bool nanosecond_dates = root_cause_nanosecond_dates();
  const auto run = [&](std::size_t t) {
    try {
      const RootCauseNanosecondDates dates(nanosecond_dates);
      part(std::min(count, t * size), std::min(count, (t + 1) * size));
    } catch (...) {
      failures[t] = std::current_exception();
    }
  };
  // A thread that cannot start (no memory left for its stack, round ME)
  // leaves its part, and the parts after it, to this thread.
  std::vector<std::thread> workers;
  try {
    workers.reserve(threads - 1);
    for (std::size_t t = 1; t < threads; ++t)
      workers.emplace_back([&run, of = helpers_belong_to(), t] {
        const HelperThreadScope scope(of);
        run(t);
      });
  } catch (...) {
  }
  run(0);
  for (std::size_t t = workers.size() + 1; t < threads; ++t) run(t);
  for (auto& worker : workers) worker.join();
  for (const auto& failure : failures)
    if (failure) std::rethrow_exception(failure);
}

// Calls task(i) for each i in [0, count), handed out one by one to up to four
// threads when the whole is `work` items of which each thread shall have
// `per_thread`: for tasks of unequal size, the largest best first. The error
// of the lowest i is thrown once every task is done (round OH).
template <typename Task>
void in_parallel_tasks(std::size_t count, std::size_t work, std::size_t per_thread, const Task& task) {
  const std::size_t threads = std::min(count, std::min<std::size_t>(4, work / std::max<std::size_t>(1, per_thread)));
  if (threads <= 1) {
    for (std::size_t i = 0; i < count; ++i) task(i);
    return;
  }
  std::atomic<std::size_t> next{0};
  std::vector<std::exception_ptr> failures(count);
  in_parallel_parts(threads, 1, [&](std::size_t, std::size_t) {
    for (std::size_t i = next++; i < count; i = next++) {
      try {
        task(i);
      } catch (...) {
        failures[i] = std::current_exception();
      }
    }
  });
  for (const auto& failure : failures)
    if (failure) std::rethrow_exception(failure);
}

// std::sort, on up to four threads from 100,000 values on (round OH).
// `before` must order any two different values.
template <typename Value, typename Before>
void sort_in_parallel(std::vector<Value>& values, const Before& before) {
  constexpr std::size_t kEach = 50000;
  const auto count = values.size();
  if (count < 2 * kEach) {
    std::sort(values.begin(), values.end(), before);
    return;
  }
  const auto at = [&](std::size_t quarter) { return values.begin() + static_cast<std::ptrdiff_t>(count * quarter / 4); };
  in_parallel_tasks(4, count, kEach, [&](std::size_t i) { std::sort(at(i), at(i + 1), before); });
  std::vector<Value> halves(count);
  const auto half = halves.begin() + static_cast<std::ptrdiff_t>(count / 2);
  in_parallel_tasks(2, count, kEach, [&](std::size_t i) {
    if (i == 0) std::merge(at(0), at(1), at(1), at(2), halves.begin(), before);
    else std::merge(at(2), at(3), at(3), at(4), half, before);
  });
  std::merge(halves.begin(), half, half, halves.end(), values.begin(), before);
}

// in_parallel_parts for work that polls a cancel hook the caller may only
// call on its own thread (the server's hook asks the connection): each part
// gets part(begin, end, stopped), where `stopped` answers whether the
// caller's hook said cancelled; the calling thread polls `cancelled` every
// 50 ms while the parts run on up to four threads, and takes no part
// itself. With one thread the part runs here with `cancelled` itself. The
// first part's error (in item order) is thrown once every part is done
// (round MA).
template <typename Part>
void in_parallel_parts_polled(std::size_t count, std::size_t per_thread, const std::function<bool()>& cancelled,
                              const Part& part) {
  const std::size_t hardware = std::max(1U, std::thread::hardware_concurrency());
  const std::size_t threads =
      std::min<std::size_t>({4, hardware, std::max<std::size_t>(1, count / std::max<std::size_t>(1, per_thread))});
  if (threads <= 1) {
    part(0, count, cancelled);
    return;
  }
  const std::size_t size = (count + threads - 1) / threads;
  std::vector<std::exception_ptr> failures(threads);
  std::atomic<bool> stop{false};
  const std::function<bool()> stopped = [&stop] { return stop.load(std::memory_order_relaxed); };
  std::mutex mutex;
  std::condition_variable signal;
  std::size_t finished = 0;
  // Asked once before the parts start, so a short run still polls it.
  if (cancelled && cancelled()) stop = true;
  const bool nanosecond_dates = root_cause_nanosecond_dates();
  const auto run = [&](std::size_t t) {
    try {
      const RootCauseNanosecondDates dates(nanosecond_dates);
      part(std::min(count, t * size), std::min(count, (t + 1) * size), stopped);
    } catch (...) {
      failures[t] = std::current_exception();
    }
    {
      const std::lock_guard<std::mutex> lock(mutex);
      ++finished;
    }
    signal.notify_one();
  };
  // A thread that cannot start (no memory left for its stack, round ME)
  // leaves its part, and the parts after it, to this thread, which then
  // asks `cancelled` itself.
  std::vector<std::thread> workers;
  try {
    workers.reserve(threads);
    for (std::size_t t = 0; t < threads; ++t)
      workers.emplace_back([&run, of = helpers_belong_to(), t] {
        const HelperThreadScope scope(of);
        run(t);
      });
  } catch (...) {
  }
  for (std::size_t t = workers.size(); t < threads; ++t) {
    try {
      const RootCauseNanosecondDates dates(nanosecond_dates);
      part(std::min(count, t * size), std::min(count, (t + 1) * size), cancelled);
    } catch (...) {
      failures[t] = std::current_exception();
    }
    const std::lock_guard<std::mutex> lock(mutex);
    ++finished;
  }
  {
    std::unique_lock<std::mutex> lock(mutex);
    while (finished < threads) {
      signal.wait_for(lock, std::chrono::milliseconds(50));
      if (finished < threads && !stop && cancelled) {
        lock.unlock();
        const bool said = cancelled();
        lock.lock();
        if (said) stop = true;
      }
    }
  }
  for (auto& worker : workers) worker.join();
  for (const auto& failure : failures)
    if (failure) std::rethrow_exception(failure);
}

}  // namespace minera::detail
