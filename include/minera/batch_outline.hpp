#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "minera/event_log.hpp"

namespace minera {

// Round PQ: the batches of a log for a page that lists some of them. "Find
// batches" had all of them out of discover_batches (batches.hpp): 9.9 s, 2.1 GB
// more memory and 167 MB sent for 6.8 million events, of which the page listed
// two hundred batches. And a table in which some rows name nobody ended in
// pm4py's "'<' not supported between instances of 'str' and 'float'".
//
// A batch is what discover_batches finds with `time_ordered` and the log's own
// columns: steps of one name that one person does for at least `min_size`
// different events, each at most `distance` after the one before. The same
// moment of the same case counts once. An event is one moment here, and stays
// as numbers (16 bytes).
//
// Differences: a batch is work on several cases, so one case's step done twice
// in a row is none; events that name nobody are nobody's work, counted apart
// (`nobodys`), and those without a readable time are left out (`untimed`).
// Names are those the log writes ("561", not pandas' "561.0").
struct BatchOutline {
  struct Event {
    std::int64_t time = 0;  // microseconds since 1970
    std::uint32_t trace = 0;
    std::uint32_t event = 0;
  };
  struct Batch {
    std::size_t begin = 0, end = 0;  // places in `events`, in the order of time and case
    std::uint32_t cases = 0;
  };
  struct Pair {
    std::uint32_t activity = 0, resource = 0;  // places in `names`
    std::size_t begin = 0, end = 0;            // places in `batches`, in the order of time
  };
  std::vector<std::string> names;
  std::vector<Pair> pairs;
  std::vector<Batch> batches;
  std::vector<Event> events;
  std::size_t nobodys = 0;
  std::size_t untimed = 0;

  // The pairs with their batches between two times (both included), the most
  // batched events first, then by their names.
  struct Shown {
    std::uint32_t pair = 0;
    std::size_t batches = 0, events = 0;
  };
  struct Listing {
    std::vector<Shown> pairs;
    std::size_t batches = 0, events = 0;
    std::size_t outside = 0;  // batches left out for their time
  };
  [[nodiscard]] Listing listed(std::int64_t from = std::numeric_limits<std::int64_t>::min(),
                               std::int64_t to = std::numeric_limits<std::int64_t>::max()) const;
  [[nodiscard]] bool within(const Batch& batch, std::int64_t from, std::int64_t to) const {
    return events[batch.begin].time >= from && events[batch.end - 1].time <= to;
  }
};

struct BatchOutlineOptions {
  std::int64_t distance = 900'000'000;  // microseconds
  std::size_t min_size = 2;
  std::size_t min_cases = 2;
};

[[nodiscard]] BatchOutline outline_batches(const EventLog& log, const BatchOutlineOptions& options = {},
                                           const std::function<bool()>& cancelled = {});

// Every event of the batches as CSV rows (batch,activity,resource,case,time),
// in the order of `listed`, the times as the log has them. `send` gets the
// text piece by piece and answers false where nobody reads on.
bool write_batches_csv(const EventLog& log, const BatchOutline& outline, std::int64_t from, std::int64_t to,
                       const std::function<bool(std::string_view)>& send);

}  // namespace minera
