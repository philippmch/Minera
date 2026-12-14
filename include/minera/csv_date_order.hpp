#pragma once

#include <string_view>

namespace minera {

// What a numeric A/B/C date cell ("26.01.2026", "01/26/2026 07:31 PM") says
// about the order of its first two numbers: kDayFirst when the first can only
// be a day (13..31) and the second a month, kMonthFirst for the mirror, and
// kNone when both readings fit or the cell is no such date.
enum class DateOrderEvidence { kNone, kDayFirst, kMonthFirst };

DateOrderEvidence numeric_date_order_evidence(std::string_view text);

// While alive, the CSV timestamp parser reads ambiguous numeric dates
// (both leading numbers at most 12) day-first instead of month-first.
class ScopedDayFirstDates {
 public:
  explicit ScopedDayFirstDates(bool day_first);
  ~ScopedDayFirstDates();
  ScopedDayFirstDates(const ScopedDayFirstDates&) = delete;
  ScopedDayFirstDates& operator=(const ScopedDayFirstDates&) = delete;

 private:
  bool previous_;
};

}  // namespace minera
