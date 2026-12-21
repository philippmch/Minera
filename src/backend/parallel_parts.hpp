#pragma once

#include <algorithm>
#include <cstddef>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <exception>
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

#include "root_cause_dates.hpp"

namespace minera::detail {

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
    for (std::size_t t = 1; t < threads; ++t) workers.emplace_back(run, t);
  } catch (...) {
  }
  run(0);
  for (std::size_t t = workers.size() + 1; t < threads; ++t) run(t);
  for (auto& worker : workers) worker.join();
  for (const auto& failure : failures)
    if (failure) std::rethrow_exception(failure);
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
    for (std::size_t t = 0; t < threads; ++t) workers.emplace_back(run, t);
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
