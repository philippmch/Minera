#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

#include "minera/event_log.hpp"

namespace minera {

// Round OM: the time between the steps of a log's cases, and the cases where
// it is unusual, in one answer: what the Behavior view shows. The temporal
// profile of temporal_profile.hpp lists every single deviation, 200 MB for a
// log whose cases have hundreds of steps.

// Which times between two steps count.
enum class StepTimeMeasure {
  // From a step to the next time the other one comes; where the first is done
  // again before that, from the last time it was.
  kNext,
  // From a step to every later time the other one comes, as the temporal
  // profile has it. In a case that goes round a loop a hundred times this is
  // mostly how long the case took.
  kEvery,
};

struct StepTimeOptions {
  StepTimeMeasure measure = StepTimeMeasure::kNext;
  // A time further from the mean than this many standard deviations is unusual.
  double zeta = 3.0;
  std::function<bool()> cancelled;
};

struct StepTimePair {
  std::uint32_t source = 0, target = 0;  // places in StepTimes::activities
  std::uint64_t count = 0;
  double mean_seconds = 0.0;
  double standard_deviation_seconds = 0.0;
  // The cases with an unusual time between the two, each counted once: by the
  // one furthest from the mean.
  std::uint64_t longer_cases = 0, shorter_cases = 0;
  // The case furthest off of all (its place in the log), and its time.
  std::size_t furthest_case = 0;
  double furthest_seconds = 0.0;
};

struct StepTimes {
  std::vector<std::string> activities;  // in the order of their names
  std::vector<StepTimePair> pairs;      // by source, then target
  std::uint64_t cases = 0;
  std::uint64_t unusual_cases = 0;
  // Events left out, as they have no activity or no readable time.
  std::uint64_t events_left_out = 0;
  // Whether some case has a step more than once: else both measures agree.
  bool steps_repeat = false;
};

// An unusual time of a case: the one furthest from the mean of its pair.
struct UnusualStepTime {
  std::size_t case_index = 0;
  std::size_t pair = 0;  // its place in StepTimes::pairs
  double seconds = 0.0;
};

// Each case's steps are taken in the order of their times (those at the same
// time in the order of the log). `unusual`, where given, is filled with each
// case's unusual times, case by case in the order of the log and by pair.
[[nodiscard]] StepTimes measure_step_times(const EventLog& log, const StepTimeOptions& options = {},
                                           std::vector<UnusualStepTime>* unusual = nullptr);

}  // namespace minera
