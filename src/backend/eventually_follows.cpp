#include "minera/eventually_follows.hpp"

#include <algorithm>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <utility>

#include "minera/dataframe_columns.hpp"
#include "minera/timestamp.hpp"

namespace minera {
namespace {

// How often each activity follows each other one. Alphabets are mostly small
// (tens to a few hundred), so a counter for every pair stays cheap and keeps
// the increment branch-free. Round OP: page addresses as the steps are tens of
// thousands of activities, whose pairs would take 45 GB; there only the pairs
// that occur are counted.
class PairCounts {
 public:
  explicit PairCounts(std::size_t n) : n_(n), dense_(n <= kMostDense) {
    if (dense_) counts_.assign(n * n, 0);
    else grow(std::size_t{1} << 16);
  }
  void add(std::size_t source, std::size_t target, std::uint64_t times = 1) {
    const std::size_t pair = source * n_ + target;
    if (dense_) {
      counts_[pair] += times;
      return;
    }
    const std::size_t slot = slot_of(pair + 1);
    if (keys_[slot] == 0) {
      if (++used_ * 2 > keys_.size()) {
        --used_;
        grow(keys_.size() * 2);
        add(source, target, times);
        return;
      }
      keys_[slot] = pair + 1;
    }
    counts_[slot] += times;
  }
  std::vector<EventuallyFollowsEdge> edges() const {
    std::vector<EventuallyFollowsEdge> edges;
    if (dense_) {
      for (std::size_t source = 0; source < n_; ++source)
        for (std::size_t target = 0; target < n_; ++target)
          if (const auto count = counts_[source * n_ + target])
            edges.push_back({source, target, count});
      return edges;
    }
    edges.reserve(used_);
    for (std::size_t slot = 0; slot < keys_.size(); ++slot)
      if (keys_[slot] != 0)
        edges.push_back({(keys_[slot] - 1) / n_, (keys_[slot] - 1) % n_, counts_[slot]});
    std::sort(edges.begin(), edges.end(), [](const auto& left, const auto& right) {
      return std::pair(left.source, left.target) < std::pair(right.source, right.target);
    });
    return edges;
  }

 private:
  // 128 MB of counters.
  static constexpr std::size_t kMostDense = 4'096;
  std::size_t slot_of(std::size_t key) const {
    std::size_t slot = (key * 0x9E3779B97F4A7C15ULL) >> shift_;
    while (keys_[slot] != 0 && keys_[slot] != key) slot = (slot + 1) & (keys_.size() - 1);
    return slot;
  }
  void grow(std::size_t size) {
    const auto keys = std::exchange(keys_, std::vector<std::size_t>(size, 0));
    const auto counts = std::exchange(counts_, std::vector<std::uint64_t>(size, 0));
    shift_ = 64;
    for (std::size_t left = size; left > 1; left /= 2) --shift_;
    for (std::size_t old = 0; old < keys.size(); ++old) {
      if (keys[old] == 0) continue;
      const std::size_t slot = slot_of(keys[old]);
      keys_[slot] = keys[old];
      counts_[slot] = counts[old];
    }
  }
  std::size_t n_;
  bool dense_;
  std::size_t used_ = 0;
  int shift_ = 64;
  std::vector<std::size_t> keys_;
  std::vector<std::uint64_t> counts_;
};

// Counts which activities stand behind each one of a case: behind the i-th,
// those from after[i] on (more than i; the next one on where `after` is
// empty). Round OU: a case can have thousands of events, a sensor's or a
// machine's, and its pairs one by one (29 million for 7,600 events) took 14 s
// for 120 cases. Its activities are few: gone through from the end, with how
// often each has been met, a case costs its events times its activities.
class CasePairs {
 public:
  CasePairs(PairCounts& counts, std::size_t activities) : counts_(counts), own_(activities, kNone) {}
  void add(const std::vector<std::size_t>& ids, const std::vector<std::size_t>& after = {}) {
    const auto from = [&](std::size_t i) { return after.empty() ? i + 1 : after[i]; };
    if (ids.size() >= kLongCase) {
      met_.clear();
      for (const auto id : ids)
        if (own_[id] == kNone) {
          own_[id] = met_.size();
          met_.push_back(id);
        }
      const bool few = met_.size() * 4 <= ids.size();
      if (few) sweep(ids, after);
      for (const auto id : met_) own_[id] = kNone;
      if (few) return;
    }
    for (std::size_t i = 0; i < ids.size(); ++i)
      for (std::size_t j = from(i); j < ids.size(); ++j) counts_.add(ids[i], ids[j]);
  }

 private:
  static constexpr std::size_t kNone = static_cast<std::size_t>(-1), kLongCase = 64;
  void sweep(const std::vector<std::size_t>& ids, const std::vector<std::size_t>& after) {
    const std::size_t kinds = met_.size();
    behind_.assign(kinds, 0);
    pairs_.assign(kinds * kinds, 0);
    order_.clear();
    if (!after.empty()) {
      // Those with the fewest events behind them first.
      order_.resize(ids.size());
      for (std::size_t i = 0; i < ids.size(); ++i) order_[i] = i;
      std::sort(order_.begin(), order_.end(),
                [&](std::size_t left, std::size_t right) { return after[left] > after[right]; });
    }
    std::size_t counted = ids.size();
    for (std::size_t at = 0; at < ids.size(); ++at) {
      const std::size_t i = after.empty() ? ids.size() - 1 - at : order_[at];
      for (const std::size_t first = after.empty() ? i + 1 : after[i]; counted > first;)
        ++behind_[own_[ids[--counted]]];
      std::uint64_t* const row = pairs_.data() + own_[ids[i]] * kinds;
      for (std::size_t kind = 0; kind < kinds; ++kind) row[kind] += behind_[kind];
    }
    for (std::size_t source = 0; source < kinds; ++source)
      for (std::size_t target = 0; target < kinds; ++target)
        if (const auto times = pairs_[source * kinds + target]) counts_.add(met_[source], met_[target], times);
  }
  PairCounts& counts_;
  // An activity's number within the case, and the activities by that number.
  std::vector<std::size_t> own_, met_, order_;
  std::vector<std::uint64_t> behind_, pairs_;
};

// An instant as (UTC seconds, nanoseconds). A CSV upload's cells keep their
// nanoseconds, as the Timestamps of pm4py's EventLog of the frame do; other
// logs hold Python datetimes (microseconds).
using Instant = std::pair<std::int64_t, std::int64_t>;

Instant required_time(const Event& event, const std::string& key,
                      const char* role, bool exact) {
  const std::string* text = nullptr;
  if (key.empty() || key == "timestamp" || key == "time:timestamp") {
    text = &event.timestamp;
  } else {
    text = event.attribute(key);
    // The timestamp column under its own header (a CSV upload's) is an
    // attribute of the frame's events too (round FT, observed black-box).
    if (text == nullptr && !event.timestamp_source_key.empty() &&
        key == event.timestamp_source_key)
      text = &event.timestamp;
  }
  if (text == nullptr || text->empty()) {
    throw std::invalid_argument(std::string("eventually follows: event is missing ") +
                                role + " timestamp attribute '" + key + "'");
  }
  if (exact) {
    if (const auto parsed = parse_timestamp_exact(*text))
      return {parsed->seconds, static_cast<std::int64_t>(parsed->nanoseconds)};
  }
  const auto parsed = parse_timestamp_microseconds(*text);
  if (!parsed) {
    throw std::invalid_argument(std::string("eventually follows: invalid ") + role +
                                " timestamp '" + *text + "'");
  }
  auto seconds = *parsed / 1'000'000;
  auto fraction = *parsed % 1'000'000;
  if (fraction < 0) {
    fraction += 1'000'000;
    --seconds;
  }
  return {seconds, fraction * 1'000};
}

}  // namespace

std::vector<EventuallyFollowsEdge> discover_eventually_follows(
    const EventLog& log, const DirectlyFollowsGraph& graph) {
  return discover_eventually_follows(log, graph, EventuallyFollowsOptions{});
}

std::vector<EventuallyFollowsEdge> discover_eventually_follows(
    const EventLog& log, const DirectlyFollowsGraph& graph,
    const EventuallyFollowsOptions& options) {
  const std::size_t n = graph.activities().size();
  PairCounts counts(n);
  CasePairs pairs(counts, n);

  // A completion attribute other than the event time selects the interval
  // semantics with the event time as the start, as the reference's default
  // start key is the event time: pm4py.discover_eventually_follows_graph(log,
  // timestamp_key="x") sorts each case by time:timestamp and counts a pair
  // only when the later event starts at or after the earlier one's "x"
  // (observed black-box).
  const bool builtin_completion = options.timestamp_attribute.empty() ||
                                  options.timestamp_attribute == "timestamp" ||
                                  options.timestamp_attribute == "time:timestamp";
  if (!options.start_timestamp_attribute.empty() || !builtin_completion) {
    const std::string& start_attribute = options.start_timestamp_attribute.empty()
                                             ? std::string("time:timestamp")
                                             : options.start_timestamp_attribute;
    struct Interval {
      Instant start;
      Instant end;
      std::size_t id = 0;
    };
    // Round FT: a CSV upload's starts and completions are ordered and
    // compared at their nanoseconds (observed black-box).
    const bool exact = log.dataframe_columns && log.dataframe_columns->csv_text;
    std::vector<Interval> events;
    std::vector<std::size_t> ids, after;
    for (const auto& trace : log.traces) {
      events.clear();
      events.reserve(trace.events.size());
      for (const auto& event : trace.events) {
        const auto id = graph.activity_id(event.activity);
        if (!id) continue;
        events.push_back({required_time(event, start_attribute, "start", exact),
                          required_time(event, options.timestamp_attribute, "completion", exact),
                          *id});
      }
      std::stable_sort(events.begin(), events.end(),
                       [](const Interval& left, const Interval& right) {
                         return left.start < right.start;
                       });
      ids.clear();
      after.clear();
      for (std::size_t i = 0; i < events.size(); ++i) {
        ids.push_back(events[i].id);
        // In the order of their starts: from the first that starts no
        // earlier than this one ends, all of them.
        after.push_back(static_cast<std::size_t>(
            std::partition_point(events.begin() + static_cast<std::ptrdiff_t>(i) + 1, events.end(),
                                 [&](const Interval& later) { return later.start < events[i].end; }) -
            events.begin()));
      }
      pairs.add(ids, after);
    }
    return counts.edges();
  }

  // The reference sorts every case stably by its timestamp before counting
  // (an event log whose events are out of time order counts in time order).
  // Python datetimes hold microseconds, so ties are compared at that
  // precision. The reference raises KeyError on an untimed event; native keeps
  // the trace order of a trace with an untimed or unreadable timestamp.
  struct TimedId {
    std::int64_t time = 0;
    std::size_t id = 0;
  };
  std::vector<TimedId> timed;
  std::vector<std::size_t> ids;
  for (const auto& trace : log.traces) {
    ids.clear();
    ids.reserve(trace.events.size());
    timed.clear();
    bool all_timed = true;
    for (const auto& event : trace.events) {
      const auto id = graph.activity_id(event.activity);
      if (all_timed) {
        const auto time = event.timestamp.empty()
                              ? std::nullopt
                              : parse_timestamp_microseconds(event.timestamp);
        if (time) {
          if (id) timed.push_back({*time, *id});
        } else {
          all_timed = false;
        }
      }
      if (id) ids.push_back(*id);
    }
    if (all_timed) {
      std::stable_sort(timed.begin(), timed.end(),
                       [](const TimedId& left, const TimedId& right) {
                         return left.time < right.time;
                       });
      for (std::size_t i = 0; i < timed.size(); ++i) ids[i] = timed[i].id;
    }
    pairs.add(ids);
  }
  return counts.edges();
}

}  // namespace minera
