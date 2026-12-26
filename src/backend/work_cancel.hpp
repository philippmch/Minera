// The cancel of the request a thread works for, where the work's own options have no place for it.
#pragma once

#include <functional>

#include "minera/cancellation.hpp"

namespace minera::detail {

[[nodiscard]] inline const std::function<bool()>*& work_cancel_hook() noexcept {
  thread_local const std::function<bool()>* hook = nullptr;
  return hook;
}

// While it lives, the Declare steps and the footprints of each trace that this
// thread starts ask `cancelled` whether to go on (round OJ: they went on to
// their end after a cancel, up to four seconds on two cores). The hook must
// outlive it, and is asked from the threads they share their work with.
class WorkCancelScope {
 public:
  explicit WorkCancelScope(const std::function<bool()>& cancelled) noexcept : previous_(work_cancel_hook()) {
    work_cancel_hook() = &cancelled;
  }
  ~WorkCancelScope() { work_cancel_hook() = previous_; }
  WorkCancelScope(const WorkCancelScope&) = delete;
  WorkCancelScope& operator=(const WorkCancelScope&) = delete;

 private:
  const std::function<bool()>* previous_;
};

// The check for one thread of such work: `hook` is work_cancel_hook() of the thread that started it.
[[nodiscard]] inline CancellationCheck work_cancel_check(const std::function<bool()>* hook, unsigned period) noexcept {
  static const std::function<bool()> never;
  return CancellationCheck(hook ? *hook : never, "the work was cancelled", period);
}

}  // namespace minera::detail
