#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <string>
#include <string_view>
#include <vector>

#include "minera/event_log.hpp"

namespace minera {

// Round PN: which cases waited between two steps, and when. The view had every
// wait of the log out of the open-path intervals (interval_tree.hpp): 6.8
// million of them ended the server, 1.4 million stopped the page for seconds,
// and a log whose times are whole minutes had none at all, as pm4py cannot
// order two intervals with the same ends. Here the waits stay as numbers, and
// a moment is asked for by itself.
//
// A case's steps are taken in the order of their times (those at the same time
// in the order of the log); it waits from one to the next where that is later.
// Steps without a name or a readable time are left out. Times are whole
// microseconds since 1970.
struct WaitingWork {
  std::vector<std::string> activities;
  std::vector<std::size_t> offsets{0};  // where each case begins in `steps`
  std::vector<std::uint32_t> steps;     // places in `activities`
  std::vector<std::int64_t> times;      // of the steps
  std::uint64_t waits = 0;
  std::uint64_t events_left_out = 0;

  // The first wait's begin and the last one's end; how many cases waited at
  // the busiest moment of each of `open`'s equal parts of that time, and the
  // busiest moment of all. A wait that ends as another begins is over.
  std::int64_t first = 0, last = 0;
  std::vector<std::uint64_t> open;
  std::int64_t peak = 0;
  std::uint64_t peak_open = 0;

  struct HandOff {
    std::uint32_t from = 0, to = 0;  // places in `activities`
    std::uint64_t cases = 0;
  };
  struct Case {
    std::size_t trace = 0;
    std::uint32_t from = 0, to = 0;
    std::int64_t since = 0, until = 0;
  };
  struct Moment {
    std::uint64_t cases = 0;
    std::vector<HandOff> hand_offs;  // the most cases first, then by name
    std::vector<Case> shown;         // the longest waiting first, then as in the log
  };
  // The cases waiting at `moment` (since <= moment < until): how many, for
  // what, and those at the places [skip, skip + limit).
  [[nodiscard]] Moment at(std::int64_t moment, std::size_t skip, std::size_t limit) const;
};

[[nodiscard]] WaitingWork find_waiting_work(const EventLog& log, std::size_t buckets = 240,
                                            const std::function<bool()>& cancelled = {});

// Every wait as CSV rows (case,finished,waiting_for,since,until,wait_seconds),
// the times as the log has them. `send` gets the text piece by piece and
// answers false where nobody reads on.
bool write_waits_csv(const EventLog& log, const std::function<bool(std::string_view)>& send);

}  // namespace minera
