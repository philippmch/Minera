#include "minera/waiting_work.hpp"

#include <algorithm>
#include <limits>
#include <mutex>
#include <optional>
#include <unordered_map>
#include <utility>

#include "minera/cancellation.hpp"
#include "minera/timestamp.hpp"
#include "parallel_parts.hpp"

namespace minera {
namespace {

constexpr std::size_t kParts = 4;
constexpr std::size_t kEventsPerPart = 20'000;
constexpr std::size_t kCasesPerPoll = 256;
constexpr const char* kCancelled = "finding the waits was cancelled";

struct Timed {
  std::int64_t time = 0;  // microseconds since 1970
  const Event* event = nullptr;
};

// The time in whole microseconds; none where they do not reach.
std::optional<std::int64_t> microseconds(const std::string& text) {
  const auto date = parse_timestamp_exact(text);
  constexpr std::int64_t kReach = std::numeric_limits<std::int64_t>::max() / 4'000'000;
  if (!date || date->seconds > kReach || date->seconds < -kReach) return std::nullopt;
  return date->seconds * 1'000'000 + static_cast<std::int64_t>(date->nanoseconds) / 1000;
}

// A case's steps in the order of their times; how many events were left out.
std::uint64_t timed_steps(const Trace& trace, std::vector<Timed>& timed) {
  timed.clear();
  std::uint64_t left_out = 0;
  for (const auto& event : trace.events) {
    const bool named = event.activity_state != FirstClassAttributeState::kNull &&
                       (event.activity_state != FirstClassAttributeState::kMissing || !event.activity.empty());
    const auto time = named && event.has_timestamp() ? microseconds(event.timestamp) : std::nullopt;
    if (time) timed.push_back({*time, &event});
    else ++left_out;
  }
  const auto earlier = [](const Timed& left, const Timed& right) { return left.time < right.time; };
  if (!std::is_sorted(timed.begin(), timed.end(), earlier)) std::stable_sort(timed.begin(), timed.end(), earlier);
  return left_out;
}

void append_cell(std::string& out, std::string_view text) {
  if (text.find_first_of(",\"\r\n") == std::string_view::npos) {
    out += text;
    return;
  }
  out += '"';
  for (const char letter : text) {
    if (letter == '"') out += '"';
    out += letter;
  }
  out += '"';
}

void append_seconds(std::string& out, std::int64_t microseconds) {
  out += std::to_string(microseconds / 1'000'000);
  if (const auto rest = microseconds % 1'000'000) {
    auto digits = std::to_string(1'000'000 + rest).substr(1);
    digits.erase(digits.find_last_not_of('0') + 1);
    out += '.' + digits;
  }
}

// How many cases wait over time, from the waits' begins and ends in order.
void find_curve(WaitingWork& work, std::size_t buckets, const std::vector<std::int64_t>& begins,
                const std::vector<std::int64_t>& ends) {
  work.first = begins.front();
  work.last = ends.back();
  work.open.assign(buckets, 0);
  const auto span = static_cast<double>(work.last - work.first);
  std::uint64_t open = 0;
  std::size_t begun = 0, ended = 0;
  for (std::size_t bucket = 0; bucket < buckets; ++bucket) {
    const auto until = bucket + 1 == buckets
                           ? std::numeric_limits<std::int64_t>::max()
                           : work.first + static_cast<std::int64_t>(span * static_cast<double>(bucket + 1) / static_cast<double>(buckets));
    auto most = open;
    while (ended < ends.size()) {
      const bool begins_next = begun < begins.size() && begins[begun] < ends[ended];
      const auto time = begins_next ? begins[begun] : ends[ended];
      if (time >= until) break;
      if (!begins_next) {
        ++ended;
        --open;
        continue;
      }
      ++begun;
      ++open;
      // The cases that start to wait at one moment are met together.
      most = std::max(most, open);
      if (open > work.peak_open) {
        work.peak_open = open;
        work.peak = time;
      }
    }
    work.open[bucket] = most;
  }
}

}  // namespace

WaitingWork find_waiting_work(const EventLog& log, std::size_t buckets, const std::function<bool()>& cancelled) {
  struct Read {
    std::vector<std::size_t> sizes;
    std::vector<std::uint32_t> steps;
    std::vector<std::int64_t> times, begins, ends;
    std::unordered_map<std::string_view, std::uint32_t> numbers;
    std::vector<std::string_view> names;
    std::uint64_t left_out = 0;
  };
  const auto cases = log.traces.size();
  std::vector<Read> parts(kParts);
  const auto from = [&](std::size_t part) { return cases * part / kParts; };
  const auto read = [&](Read& part, std::size_t begin, std::size_t end, const std::function<bool()>& stopped) {
    std::vector<Timed> timed;
    part.sizes.reserve(end - begin);
    for (std::size_t at = begin; at < end; ++at) {
      if ((at - begin) % kCasesPerPoll == 0) throw_if_cancelled(stopped, kCancelled);
      part.left_out += timed_steps(log.traces[at], timed);
      part.sizes.push_back(timed.size());
      for (std::size_t i = 0; i < timed.size(); ++i) {
        const std::string_view name = timed[i].event->activity;
        const auto [number, added] = part.numbers.try_emplace(name, static_cast<std::uint32_t>(part.names.size()));
        if (added) part.names.push_back(name);
        part.steps.push_back(number->second);
        part.times.push_back(timed[i].time);
        if (i == 0 || timed[i - 1].time == timed[i].time) continue;
        part.begins.push_back(timed[i - 1].time);
        part.ends.push_back(timed[i].time);
      }
    }
  };
  detail::in_parallel_parts_polled(
      kParts, log.event_count() >= kEventsPerPart ? 1 : kParts, cancelled,
      [&](std::size_t begin, std::size_t end, const std::function<bool()>& stopped) {
        for (auto part = begin; part < end; ++part) read(parts[part], from(part), from(part + 1), stopped);
      });

  WaitingWork work;
  std::vector<std::string_view> names;
  std::size_t steps = 0, waits = 0;
  for (const auto& part : parts) {
    names.insert(names.end(), part.names.begin(), part.names.end());
    steps += part.steps.size();
    waits += part.begins.size();
    work.events_left_out += part.left_out;
  }
  std::sort(names.begin(), names.end());
  names.erase(std::unique(names.begin(), names.end()), names.end());
  work.activities.assign(names.begin(), names.end());
  work.waits = waits;
  work.offsets.reserve(cases + 1);
  work.steps.reserve(steps);
  work.times.reserve(steps);
  std::vector<std::int64_t> begins, ends;
  begins.reserve(waits);
  ends.reserve(waits);
  for (auto& part : parts) {
    std::vector<std::uint32_t> numbers;
    numbers.reserve(part.names.size());
    for (const auto& name : part.names)
      numbers.push_back(static_cast<std::uint32_t>(std::lower_bound(names.begin(), names.end(), name) - names.begin()));
    for (const auto size : part.sizes) work.offsets.push_back(work.offsets.back() + size);
    for (const auto step : part.steps) work.steps.push_back(numbers[step]);
    work.times.insert(work.times.end(), part.times.begin(), part.times.end());
    begins.insert(begins.end(), part.begins.begin(), part.begins.end());
    ends.insert(ends.end(), part.ends.begin(), part.ends.end());
    part = Read{};
  }
  if (waits == 0 || buckets == 0) return work;
  throw_if_cancelled(cancelled, kCancelled);
  detail::sort_in_parallel(begins, std::less<std::int64_t>{});
  throw_if_cancelled(cancelled, kCancelled);
  detail::sort_in_parallel(ends, std::less<std::int64_t>{});
  find_curve(work, buckets, begins, ends);
  return work;
}

WaitingWork::Moment WaitingWork::at(std::int64_t moment, std::size_t skip, std::size_t limit) const {
  const auto cases = offsets.size() - 1;
  std::vector<Case> waiting;
  std::mutex mutex;
  detail::in_parallel_parts(cases, 20'000, [&](std::size_t begin, std::size_t end) {
    std::vector<Case> own;
    for (auto at = begin; at < end; ++at) {
      const auto first_step = times.begin() + static_cast<std::ptrdiff_t>(offsets[at]);
      const auto end_step = times.begin() + static_cast<std::ptrdiff_t>(offsets[at + 1]);
      // Its first step after the moment ends the wait, the one before began it.
      const auto next = std::upper_bound(first_step, end_step, moment);
      if (next == first_step || next == end_step) continue;
      const auto place = static_cast<std::size_t>(next - times.begin());
      own.push_back({at, steps[place - 1], steps[place], times[place - 1], times[place]});
    }
    const std::lock_guard<std::mutex> lock(mutex);
    waiting.insert(waiting.end(), own.begin(), own.end());
  });
  Moment result;
  result.cases = waiting.size();
  std::unordered_map<std::uint64_t, std::uint64_t> counts;
  for (const auto& one : waiting) ++counts[(std::uint64_t{one.from} << 32) | one.to];
  for (const auto& [key, count] : counts)
    result.hand_offs.push_back({static_cast<std::uint32_t>(key >> 32), static_cast<std::uint32_t>(key), count});
  std::sort(result.hand_offs.begin(), result.hand_offs.end(), [](const HandOff& left, const HandOff& right) {
    if (left.cases != right.cases) return left.cases > right.cases;
    return std::pair{left.from, left.to} < std::pair{right.from, right.to};
  });
  const auto longer = [](const Case& left, const Case& right) {
    return left.since != right.since ? left.since < right.since : left.trace < right.trace;
  };
  skip = std::min(skip, waiting.size());
  const auto shown_end = skip + std::min(limit, waiting.size() - skip);
  std::partial_sort(waiting.begin(), waiting.begin() + static_cast<std::ptrdiff_t>(shown_end), waiting.end(), longer);
  result.shown.assign(waiting.begin() + static_cast<std::ptrdiff_t>(skip), waiting.begin() + static_cast<std::ptrdiff_t>(shown_end));
  return result;
}

bool write_waits_csv(const EventLog& log, const std::function<bool(std::string_view)>& send) {
  constexpr std::size_t kPiece = std::size_t{1} << 20;
  std::string out = "case,finished,waiting_for,since,until,wait_seconds\n";
  std::vector<Timed> timed;
  for (std::size_t at = 0; at < log.traces.size(); ++at) {
    const auto& trace = log.traces[at];
    (void)timed_steps(trace, timed);
    for (std::size_t i = 1; i < timed.size(); ++i) {
      if (timed[i - 1].time == timed[i].time) continue;
      append_cell(out, trace.case_id.empty() ? "case " + std::to_string(at + 1) : trace.case_id);
      for (const std::string_view cell : {std::string_view(timed[i - 1].event->activity), std::string_view(timed[i].event->activity),
                                          std::string_view(timed[i - 1].event->timestamp), std::string_view(timed[i].event->timestamp)}) {
        out += ',';
        append_cell(out, cell);
      }
      out += ',';
      append_seconds(out, timed[i].time - timed[i - 1].time);
      out += '\n';
    }
    if (out.size() < kPiece) continue;
    if (!send(out)) return false;
    out.clear();
  }
  return out.empty() || send(out);
}

}  // namespace minera
