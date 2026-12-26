#include "minera/step_times.hpp"

#include <algorithm>
#include <cmath>
#include <numeric>
#include <optional>
#include <stdexcept>
#include <string_view>
#include <unordered_map>

#include "minera/cancellation.hpp"
#include "minera/timestamp.hpp"
#include "parallel_parts.hpp"

namespace minera {
namespace {

constexpr std::size_t kParts = 4;
constexpr std::size_t kEventsPerPart = 20'000;
constexpr std::size_t kCasesPerPoll = 256;
constexpr const char* kCancelled = "measuring the time between steps was cancelled";

struct Step {
  double seconds = 0.0;  // since the case's first
  std::uint32_t activity = 0;
};

struct Moments {
  std::uint64_t count = 0;
  double mean = 0.0, squares = 0.0;

  void add(const Moments& other) {
    if (other.count == 0) return;
    const double difference = other.mean - mean;
    const auto together = count + other.count;
    const double share = static_cast<double>(other.count) / static_cast<double>(together);
    squares += other.squares + difference * difference * static_cast<double>(count) * share;
    mean += difference * share;
    count = together;
  }
  void add(double value) { add(Moments{1, value, 0.0}); }
  [[nodiscard]] double deviation() const { return count > 1 ? std::sqrt(squares / static_cast<double>(count - 1)) : 0.0; }
};

// The places of the pairs met, in the order they are met. A table for the
// usual log; a map where the steps are so many that most never meet.
class PairPlaces {
 public:
  explicit PairPlaces(std::size_t width) : width_(width) {
    if (width <= kTableWidth) table_.assign(width * width, 0);
  }
  // The place of a pair; `added` where it is met for the first time.
  std::uint32_t place(std::uint32_t source, std::uint32_t target, bool& added) {
    const auto key = std::uint64_t{source} * width_ + target;
    auto& known = table_.empty() ? map_[key] : table_[static_cast<std::size_t>(key)];
    added = known == 0;
    if (added) {
      keys_.push_back(key);
      known = static_cast<std::uint32_t>(keys_.size());
    }
    return known - 1;
  }
  [[nodiscard]] const std::vector<std::uint64_t>& keys() const { return keys_; }

 private:
  static constexpr std::size_t kTableWidth = 1024;
  std::size_t width_;
  std::vector<std::uint32_t> table_;
  std::unordered_map<std::uint64_t, std::uint32_t> map_;
  std::vector<std::uint64_t> keys_;
};

// The steps of a case that were done, the one done last in front.
class LastDone {
 public:
  explicit LastDone(std::size_t width) : next_(width), before_(width), seconds_(width), done_(width, false) {}

  // Hands `visit` the steps done since `activity` was done last, and that one
  // itself, each with its last time; then `activity` is done.
  template <typename Visit>
  void meet(const Step& step, const Visit& visit) {
    const auto own = step.activity;
    for (auto at = first_; at != kNone; at = next_[at]) {
      visit(at, seconds_[at]);
      if (at == own) break;
    }
    if (done_[own]) {
      if (first_ == own) {
        seconds_[own] = step.seconds;
        return;
      }
      next_[before_[own]] = next_[own];
      if (next_[own] != kNone) before_[next_[own]] = before_[own];
    }
    done_[own] = true;
    next_[own] = first_;
    if (first_ != kNone) before_[first_] = own;
    first_ = own;
    seconds_[own] = step.seconds;
  }
  void clear() {
    for (auto at = first_; at != kNone; at = next_[at]) done_[at] = false;
    first_ = kNone;
  }

 private:
  static constexpr std::uint32_t kNone = 0xFFFFFFFFu;
  std::uint32_t first_ = kNone;
  std::vector<std::uint32_t> next_, before_;
  std::vector<double> seconds_;
  std::vector<char> done_;
};

// The log's cases as numbers.
struct Cases {
  std::vector<std::size_t> offsets{0};  // where each case begins in `steps`
  std::vector<Step> steps;
  std::vector<std::string> activities;
  std::uint64_t left_out = 0;
  bool repeat = false;
};

Cases read_cases(const EventLog& log, const std::function<bool()>& cancelled) {
  struct Read {
    std::vector<std::size_t> sizes;
    std::vector<Step> steps;
    std::unordered_map<std::string_view, std::uint32_t> numbers;
    std::vector<std::string_view> names;
    std::uint64_t left_out = 0;
    bool repeat = false;
  };
  const auto cases = log.traces.size();
  std::vector<Read> parts(kParts);
  const auto from = [&](std::size_t part) { return cases * part / kParts; };
  const auto read = [&](Read& part, std::size_t begin, std::size_t end, const std::function<bool()>& stopped) {
    struct Timed {
      double instant = 0.0;
      std::uint32_t activity = 0;
    };
    std::vector<Timed> timed;
    std::vector<std::size_t> last_case;
    part.sizes.reserve(end - begin);
    for (std::size_t at = begin; at < end; ++at) {
      if ((at - begin) % kCasesPerPoll == 0) throw_if_cancelled(stopped, kCancelled);
      timed.clear();
      for (const auto& event : log.traces[at].events) {
        const bool named = event.activity_state != FirstClassAttributeState::kNull &&
                           (event.activity_state != FirstClassAttributeState::kMissing || !event.activity.empty());
        const auto instant = named ? parse_timestamp(event.timestamp) : std::nullopt;
        if (!instant || !std::isfinite(*instant)) {
          ++part.left_out;
          continue;
        }
        const auto [number, added] = part.numbers.try_emplace(event.activity, static_cast<std::uint32_t>(part.names.size()));
        if (added) {
          part.names.push_back(event.activity);
          last_case.push_back(0);
        }
        if (last_case[number->second] == at + 1) part.repeat = true;
        last_case[number->second] = at + 1;
        timed.push_back({*instant, number->second});
      }
      const auto earlier = [](const Timed& left, const Timed& right) { return left.instant < right.instant; };
      if (!std::is_sorted(timed.begin(), timed.end(), earlier)) std::stable_sort(timed.begin(), timed.end(), earlier);
      part.sizes.push_back(timed.size());
      for (const auto& step : timed) part.steps.push_back({step.instant - timed.front().instant, step.activity});
    }
  };
  detail::in_parallel_parts_polled(
      kParts, log.event_count() >= kEventsPerPart ? 1 : kParts, cancelled,
      [&](std::size_t begin, std::size_t end, const std::function<bool()>& stopped) {
        for (auto part = begin; part < end; ++part) read(parts[part], from(part), from(part + 1), stopped);
      });

  Cases all;
  std::vector<std::string_view> names;
  std::size_t steps = 0;
  for (const auto& part : parts) {
    names.insert(names.end(), part.names.begin(), part.names.end());
    steps += part.steps.size();
    all.left_out += part.left_out;
    all.repeat = all.repeat || part.repeat;
  }
  std::sort(names.begin(), names.end());
  names.erase(std::unique(names.begin(), names.end()), names.end());
  all.activities.assign(names.begin(), names.end());
  all.offsets.reserve(cases + 1);
  all.steps.reserve(steps);
  for (auto& part : parts) {
    std::vector<std::uint32_t> numbers;
    numbers.reserve(part.names.size());
    for (const auto& name : part.names)
      numbers.push_back(static_cast<std::uint32_t>(std::lower_bound(names.begin(), names.end(), name) - names.begin()));
    for (const auto size : part.sizes) all.offsets.push_back(all.offsets.back() + size);
    for (const auto& step : part.steps) all.steps.push_back({step.seconds, numbers[step.activity]});
    part = Read{};
  }
  return all;
}

// The times between the steps of the cases [begin, end), pair by pair.
struct Measured {
  PairPlaces places;
  std::vector<Moments> moments;

  explicit Measured(std::size_t width) : places(width) {}
  Moments& of(std::uint32_t source, std::uint32_t target) {
    bool added = false;
    const auto place = places.place(source, target, added);
    if (added) moments.emplace_back();
    return moments[place];
  }
};

void measure(const Cases& cases, std::size_t begin, std::size_t end, StepTimeMeasure what, Measured& out,
             const std::function<bool()>& stopped) {
  const auto width = cases.activities.size();
  if (what == StepTimeMeasure::kNext) {
    LastDone done(width);
    for (auto at = begin; at < end; ++at) {
      if ((at - begin) % kCasesPerPoll == 0) throw_if_cancelled(stopped, kCancelled);
      for (auto place = cases.offsets[at]; place < cases.offsets[at + 1]; ++place) {
        const auto& step = cases.steps[place];
        done.meet(step, [&](std::uint32_t source, double seconds) { out.of(source, step.activity).add(step.seconds - seconds); });
      }
      done.clear();
    }
    return;
  }
  // All the earlier times of one step lie at one mean and spread before an
  // event: each event adds one group for each different step before it.
  std::vector<Moments> earlier(width);
  std::vector<std::uint32_t> met;
  for (auto at = begin; at < end; ++at) {
    if ((at - begin) % kCasesPerPoll == 0) throw_if_cancelled(stopped, kCancelled);
    for (auto place = cases.offsets[at]; place < cases.offsets[at + 1]; ++place) {
      const auto& step = cases.steps[place];
      for (const auto source : met) {
        const auto& group = earlier[source];
        out.of(source, step.activity).add(Moments{group.count, step.seconds - group.mean, group.squares});
      }
      if (earlier[step.activity].count == 0) met.push_back(step.activity);
      earlier[step.activity].add(step.seconds);
    }
    for (const auto source : met) earlier[source] = Moments{};
    met.clear();
  }
}

// Which times of a pair are usual.
struct Usual {
  double mean = 0.0, reach = 0.0;
  // How far beyond, in seconds: not above 0 where it is usual. A pair whose
  // times are all the same has none that are not.
  [[nodiscard]] double beyond(double seconds) const {
    return reach > 0.0 ? std::abs(seconds - mean) - reach : -1.0;
  }
};

struct Unusual {
  std::uint64_t cases = 0;
  std::vector<std::uint64_t> longer, shorter;
  std::vector<std::size_t> furthest_case;
  std::vector<double> furthest_seconds, furthest_beyond;
  std::vector<UnusualStepTime> each;

  explicit Unusual(std::size_t pairs)
      : longer(pairs), shorter(pairs), furthest_case(pairs), furthest_seconds(pairs), furthest_beyond(pairs, 0.0) {}
};

// `index_of` gives a pair's place among all of them.
template <typename IndexOf>
void find_unusual(const Cases& cases, std::size_t begin, std::size_t end, StepTimeMeasure what, const IndexOf& index_of,
                  const std::vector<Usual>& usual, Unusual& out, bool list, const std::function<bool()>& stopped) {
  const auto width = cases.activities.size();
  LastDone done(width);
  std::vector<double> beyond(usual.size(), 0.0), seconds(usual.size(), 0.0);
  std::vector<std::size_t> found;
  std::vector<double> first(width), last(width);
  std::vector<std::size_t> last_place(width), first_place(width);
  std::vector<std::uint32_t> present;
  std::vector<char> is_present(width, 0);
  const auto take = [&](std::size_t pair, double time) {
    // Of one as much shorter as another is longer, the longer one counts.
    const auto off = usual[pair].beyond(time);
    if (!(off > 0.0) || off <= beyond[pair] + (time > usual[pair].mean ? -1e-6 : beyond[pair] > 0.0 ? 1e-6 : 0.0)) return;
    if (beyond[pair] == 0.0) found.push_back(pair);
    beyond[pair] = off;
    seconds[pair] = time;
  };
  for (auto at = begin; at < end; ++at) {
    if ((at - begin) % kCasesPerPoll == 0) throw_if_cancelled(stopped, kCancelled);
    for (auto place = cases.offsets[at]; place < cases.offsets[at + 1]; ++place) {
      const auto& step = cases.steps[place];
      done.meet(step, [&](std::uint32_t source, double before) { take(index_of(source, step.activity), step.seconds - before); });
      if (what == StepTimeMeasure::kNext) continue;
      if (!is_present[step.activity]) {
        is_present[step.activity] = 1;
        present.push_back(step.activity);
        first[step.activity] = step.seconds;
        first_place[step.activity] = place;
      }
      last[step.activity] = step.seconds;
      last_place[step.activity] = place;
    }
    done.clear();
    // Of every later time the shortest is one to the next time, the longest
    // that from the first time of the one step to the last of the other.
    for (const auto source : present)
      for (const auto target : present)
        if (first_place[source] < last_place[target]) take(index_of(source, target), last[target] - first[source]);
    for (const auto activity : present) is_present[activity] = 0;
    present.clear();
    if (found.empty()) continue;
    ++out.cases;
    if (list) std::sort(found.begin(), found.end());
    for (const auto pair : found) {
      ++(seconds[pair] > usual[pair].mean ? out.longer : out.shorter)[pair];
      if (beyond[pair] > out.furthest_beyond[pair]) {
        out.furthest_beyond[pair] = beyond[pair];
        out.furthest_seconds[pair] = seconds[pair];
        out.furthest_case[pair] = at;
      }
      if (list) out.each.push_back({at, pair, seconds[pair]});
      beyond[pair] = 0.0;
    }
    found.clear();
  }
}

}  // namespace

StepTimes measure_step_times(const EventLog& log, const StepTimeOptions& options, std::vector<UnusualStepTime>* unusual) {
  if (!std::isfinite(options.zeta) || options.zeta <= 0.0)
    throw std::invalid_argument("step times: the number of standard deviations must be above 0");
  if (unusual) unusual->clear();
  auto cases = read_cases(log, options.cancelled);
  const auto width = cases.activities.size();
  const auto count = log.traces.size();
  // Parts of about as many events each; as many whatever the machine, so that
  // the sums are put together alike everywhere.
  const std::size_t parts = cases.steps.size() >= 2 * kEventsPerPart ? kParts : 1;
  std::vector<std::size_t> bounds(parts + 1, count);
  bounds[0] = 0;
  for (std::size_t part = 1; part < parts; ++part)
    bounds[part] = static_cast<std::size_t>(
        std::lower_bound(cases.offsets.begin(), cases.offsets.end() - 1, cases.steps.size() * part / parts) - cases.offsets.begin());
  const auto in_parts = [&](const auto& work) {
    detail::in_parallel_parts_polled(parts, 1, options.cancelled,
                                     [&](std::size_t begin, std::size_t end, const std::function<bool()>& stopped) {
                                       for (auto part = begin; part < end; ++part) work(part, stopped);
                                     });
  };

  std::vector<std::optional<Measured>> measured(parts);
  in_parts([&](std::size_t part, const std::function<bool()>& stopped) {
    measured[part].emplace(width);
    measure(cases, bounds[part], bounds[part + 1], options.measure, *measured[part], stopped);
  });
  auto& all = *measured.front();
  for (std::size_t part = 1; part < parts; ++part) {
    const auto& keys = measured[part]->places.keys();
    for (std::size_t place = 0; place < keys.size(); ++place)
      all.of(static_cast<std::uint32_t>(keys[place] / width), static_cast<std::uint32_t>(keys[place] % width))
          .add(measured[part]->moments[place]);
    measured[part].reset();
  }

  // The pairs by name.
  const auto& keys = all.places.keys();
  std::vector<std::size_t> order(keys.size()), rank(keys.size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  std::sort(order.begin(), order.end(), [&](std::size_t left, std::size_t right) { return keys[left] < keys[right]; });
  StepTimes result;
  result.cases = count;
  result.events_left_out = cases.left_out;
  result.steps_repeat = cases.repeat;
  result.pairs.reserve(order.size());
  std::vector<Usual> usual;
  usual.reserve(order.size());
  for (std::size_t at = 0; at < order.size(); ++at) {
    rank[order[at]] = at;
    const auto& moments = all.moments[order[at]];
    StepTimePair pair;
    pair.source = static_cast<std::uint32_t>(keys[order[at]] / width);
    pair.target = static_cast<std::uint32_t>(keys[order[at]] % width);
    pair.count = moments.count;
    pair.mean_seconds = moments.mean;
    pair.standard_deviation_seconds = moments.deviation();
    // Times are kept to the microsecond: a spread below it is that of the sums.
    if (pair.standard_deviation_seconds < 1e-6) pair.standard_deviation_seconds = 0.0;
    result.pairs.push_back(pair);
    // Nor is a time unusual by less than that.
    usual.push_back({pair.mean_seconds, pair.standard_deviation_seconds > 0.0
                                            ? options.zeta * pair.standard_deviation_seconds + 1e-6 + 1e-12 * pair.mean_seconds
                                            : 0.0});
  }

  std::vector<Unusual> found;
  found.reserve(parts);
  for (std::size_t part = 0; part < parts; ++part) found.emplace_back(result.pairs.size());
  // Reading a table of places does not change it: every pair is known by now.
  std::vector<std::uint32_t> table;
  std::unordered_map<std::uint64_t, std::uint32_t> map;
  const bool dense = width <= 1024;
  if (dense) table.resize(width * width);
  for (std::size_t place = 0; place < keys.size(); ++place)
    (dense ? table[static_cast<std::size_t>(keys[place])] : map[keys[place]]) = static_cast<std::uint32_t>(rank[place]);
  const auto index_of = [&](std::uint32_t source, std::uint32_t target) -> std::size_t {
    const auto key = std::uint64_t{source} * width + target;
    return dense ? table[static_cast<std::size_t>(key)] : map.find(key)->second;
  };
  in_parts([&](std::size_t part, const std::function<bool()>& stopped) {
    find_unusual(cases, bounds[part], bounds[part + 1], options.measure, index_of, usual, found[part], unusual != nullptr, stopped);
  });
  for (const auto& part : found) {
    result.unusual_cases += part.cases;
    for (std::size_t pair = 0; pair < result.pairs.size(); ++pair) {
      result.pairs[pair].longer_cases += part.longer[pair];
      result.pairs[pair].shorter_cases += part.shorter[pair];
    }
    if (unusual) unusual->insert(unusual->end(), part.each.begin(), part.each.end());
  }
  for (std::size_t pair = 0; pair < result.pairs.size(); ++pair) {
    double furthest = 0.0;
    for (const auto& part : found)
      if (part.furthest_beyond[pair] > furthest) {
        furthest = part.furthest_beyond[pair];
        result.pairs[pair].furthest_case = part.furthest_case[pair];
        result.pairs[pair].furthest_seconds = part.furthest_seconds[pair];
      }
  }
  result.activities = std::move(cases.activities);
  return result;
}

}  // namespace minera
