#pragma once

#include <algorithm>
#include <cstddef>
#include <exception>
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
  std::vector<std::thread> workers;
  workers.reserve(threads - 1);
  for (std::size_t t = 1; t < threads; ++t) workers.emplace_back(run, t);
  run(0);
  for (auto& worker : workers) worker.join();
  for (const auto& failure : failures)
    if (failure) std::rethrow_exception(failure);
}

}  // namespace minera::detail
