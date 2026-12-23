#pragma once

#include <cstdint>
#include <optional>
#include <string_view>
#include <utility>
#include <vector>

namespace minera {

// Round LM-C42: a moment as an instant (seconds since the epoch) and the
// wall-clock time it was written in (the instant plus its offset; a naive
// time as written), the form the step-start readings share.
struct StepClockPoint {
  double instant = 0.0;
  double wall = 0.0;
};

// An event's own timestamp as a clock point, or nothing when it is no time.
[[nodiscard]] std::optional<StepClockPoint> event_clock_point(std::string_view timestamp);

// A step's start cell ("23.03.2024 13:55", "2024-03-23 13:55", an ISO time
// with or without an offset) on the clock of its own event, as the case
// duration filter of round LM-C41 reads it: a time with an offset is that
// instant, one without is read on the event's own clock, numeric dates read
// day first when `day_first`. Nothing when the cell reads as no time.
[[nodiscard]] std::optional<StepClockPoint> step_start_clock_point(
    std::string_view cell, bool day_first, std::string_view own_timestamp);

// Working seconds between two clock points in weekly slots (seconds from
// Monday 00:00 on each point's own wall clock); 0 when `last` is not later.
// `days_off` as for working_seconds_between.
[[nodiscard]] double working_seconds_between_clock_points(
    const StepClockPoint& first, const StepClockPoint& last,
    const std::vector<std::pair<double, double>>& slots,
    const std::vector<std::int64_t>& days_off = {});

}  // namespace minera
