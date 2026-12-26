#pragma once

#include <cstddef>
#include <exception>
#include <optional>
#include <system_error>
#include <thread>
#include <utility>

namespace minera::detail {

// The levels a recursion goes down on one stack before on_fresh_stack takes it
// further: at about 2.5 KB a level, 160 KB.
inline constexpr std::size_t kLevelsPerStack = 64;

// The levels a miner takes a log apart, before it leaves the rest together in
// any order. Whatever reads, copies or lets go of the model goes down as many
// levels on its own stack, so this has to fit into 512 KB with room to spare: 512
// levels did not on macOS (its CI run of round OG).
inline constexpr std::size_t kDeepestLevel = 192;

// work() on a thread of its own, waited for: a recursion that goes hundreds of
// levels deep starts over on a new stack now and then. A thread has 512 KB on
// macOS and 1 MB on Windows, and a miner that took a log of 600 different
// steps apart one by one ended the whole server there (round OG). Whatever is
// thread_local is for `work` to take over. Runs here where no thread can be had.
template <class Work>
auto on_fresh_stack(Work&& work) {
  std::optional<decltype(work())> result;
  std::exception_ptr failure;
  try {
    std::thread thread([&] {
      try {
        result.emplace(work());
      } catch (...) {
        failure = std::current_exception();
      }
    });
    thread.join();
  } catch (const std::system_error&) {
    return work();
  }
  if (failure) std::rethrow_exception(failure);
  return std::move(*result);
}

}  // namespace minera::detail
