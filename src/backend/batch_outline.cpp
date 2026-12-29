#include "minera/batch_outline.hpp"

#include <algorithm>
#include <limits>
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
constexpr const char* kCancelled = "finding batches was cancelled";

std::optional<std::int64_t> microseconds(const std::string& text) {
  const auto date = parse_timestamp_exact(text);
  constexpr std::int64_t kReach = std::numeric_limits<std::int64_t>::max() / 4'000'000;
  if (!date || date->seconds > kReach || date->seconds < -kReach) return std::nullopt;
  return date->seconds * 1'000'000 + static_cast<std::int64_t>(date->nanoseconds) / 1000;
}

bool names_nobody(std::string_view resource) {
  return std::all_of(resource.begin(), resource.end(),
                     [](char letter) { return letter == ' ' || letter == '\t' || letter == '\n' || letter == '\r'; });
}

struct PairKey {
  std::string_view activity, resource;
  bool operator==(const PairKey&) const = default;
};
struct PairHash {
  std::size_t operator()(const PairKey& key) const noexcept {
    const std::hash<std::string_view> hash;
    return hash(key.activity) * 0x9E3779B97F4A7C15ULL ^ hash(key.resource);
  }
};

// What one thread reads: its events, each with the number the pair of its step
// and its person has there.
struct Read {
  std::vector<BatchOutline::Event> events;
  std::vector<std::uint32_t> pairs;
  std::vector<PairKey> keys;
  std::size_t untimed = 0;
};

// The batches of one pair's events, which are put in order and moved together:
// those of the batches first.
struct Found {
  std::vector<BatchOutline::Batch> batches;  // places counted from the pair's first event
  std::size_t kept = 0;
};

Found find_batches(const EventLog& log, BatchOutline::Event* events, std::size_t count, const BatchOutlineOptions& options) {
  using Event = BatchOutline::Event;
  const auto name = [&](const Event& event) -> std::string_view { return log.traces[event.trace].case_id; };
  std::sort(events, events + count, [&](const Event& left, const Event& right) {
    if (left.time != right.time) return left.time < right.time;
    if (left.trace != right.trace)
      if (const auto order = name(left).compare(name(right)); order != 0) return order < 0;
    return std::pair(left.trace, left.event) < std::pair(right.trace, right.event);
  });
  Found found;
  std::vector<std::uint32_t> traces;
  for (std::size_t begin = 0; begin < count;) {
    const auto to = found.kept;
    std::size_t at = begin;
    for (; at < count; ++at) {
      if (at > begin) {
        const auto &last = events[at - 1], &next = events[at];
        // Unsigned, as two times may lie further apart than their type reaches.
        if (static_cast<std::uint64_t>(next.time) - static_cast<std::uint64_t>(last.time) > static_cast<std::uint64_t>(options.distance)) break;
        // The same moment of the same case is one event of the batch.
        if (next.time == last.time && (next.trace == last.trace || name(next) == name(last))) continue;
      }
      events[found.kept++] = events[at];
    }
    traces.clear();
    for (auto i = to; i < found.kept; ++i) traces.push_back(events[i].trace);
    std::sort(traces.begin(), traces.end());
    const auto cases = static_cast<std::size_t>(std::unique(traces.begin(), traces.end()) - traces.begin());
    if (found.kept - to < options.min_size || cases < options.min_cases) found.kept = to;
    else found.batches.push_back({to, found.kept, static_cast<std::uint32_t>(cases)});
    begin = at;
  }
  return found;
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

}  // namespace

BatchOutline outline_batches(const EventLog& log, const BatchOutlineOptions& options, const std::function<bool()>& cancelled) {
  using Event = BatchOutline::Event;
  const auto cases = log.traces.size();
  std::vector<Read> parts(kParts);
  const auto from = [&](std::size_t part) { return cases * part / kParts; };
  const auto read = [&](Read& part, std::size_t begin, std::size_t end, const std::function<bool()>& stopped) {
    std::unordered_map<PairKey, std::uint32_t, PairHash> numbers;
    std::size_t events = 0;
    for (auto at = begin; at < end; ++at) events += log.traces[at].events.size();
    part.events.reserve(events);
    part.pairs.reserve(events);
    for (auto at = begin; at < end; ++at) {
      if ((at - begin) % kCasesPerPoll == 0) throw_if_cancelled(stopped, kCancelled);
      const auto& trace = log.traces[at];
      for (std::size_t e = 0; e < trace.events.size(); ++e) {
        const auto& event = trace.events[e];
        const auto time = event.has_timestamp() ? microseconds(event.timestamp) : std::nullopt;
        if (!time) {
          ++part.untimed;
          continue;
        }
        PairKey key{event.activity, event.resource};
        if (names_nobody(key.resource)) key.resource = {};
        const auto [number, added] = numbers.try_emplace(key, static_cast<std::uint32_t>(part.keys.size()));
        if (added) part.keys.push_back(key);
        part.events.push_back({*time, static_cast<std::uint32_t>(at), static_cast<std::uint32_t>(e)});
        part.pairs.push_back(number->second);
      }
    }
  };
  detail::in_parallel_parts_polled(
      kParts, log.event_count() >= kEventsPerPart ? 1 : kParts, cancelled,
      [&](std::size_t begin, std::size_t end, const std::function<bool()>& stopped) {
        for (auto part = begin; part < end; ++part) read(parts[part], from(part), from(part + 1), stopped);
      });

  // The events of each pair side by side.
  BatchOutline outline;
  std::unordered_map<PairKey, std::uint32_t, PairHash> numbers;
  std::vector<PairKey> keys;
  std::vector<std::size_t> starts;
  for (auto& part : parts) {
    outline.untimed += part.untimed;
    std::vector<std::uint32_t> whole;
    whole.reserve(part.keys.size());
    for (const auto& key : part.keys) {
      const auto [number, added] = numbers.try_emplace(key, static_cast<std::uint32_t>(keys.size()));
      if (added) {
        keys.push_back(key);
        starts.push_back(0);
      }
      whole.push_back(number->second);
    }
    for (auto& pair : part.pairs) ++starts[pair = whole[pair]];
  }
  std::size_t total = 0;
  for (auto& start : starts) total += std::exchange(start, total);
  std::vector<Event> events(total);
  auto next = starts;
  for (auto& part : parts) {
    for (std::size_t i = 0; i < part.events.size(); ++i) events[next[part.pairs[i]]++] = part.events[i];
    part = Read{};
  }
  throw_if_cancelled(cancelled, kCancelled);

  std::vector<Found> found(keys.size());
  detail::in_parallel_tasks(keys.size(), total, kEventsPerPart, [&](std::size_t pair) {
    const auto end = pair + 1 < starts.size() ? starts[pair + 1] : total;
    found[pair] = find_batches(log, events.data() + starts[pair], end - starts[pair], options);
  });
  throw_if_cancelled(cancelled, kCancelled);

  std::unordered_map<std::string_view, std::uint32_t> names;
  const auto name = [&](std::string_view text) {
    const auto [number, added] = names.try_emplace(text, static_cast<std::uint32_t>(outline.names.size()));
    if (added) outline.names.emplace_back(text);
    return number->second;
  };
  std::size_t batches = 0, kept = 0;
  for (std::size_t pair = 0; pair < keys.size(); ++pair) {
    if (keys[pair].resource.empty()) {
      outline.nobodys += found[pair].batches.size();
      continue;
    }
    batches += found[pair].batches.size();
    kept += found[pair].kept;
  }
  outline.batches.reserve(batches);
  outline.events.reserve(kept);
  for (std::size_t pair = 0; pair < keys.size(); ++pair) {
    if (keys[pair].resource.empty() || found[pair].batches.empty()) continue;
    const auto first = outline.events.size(), first_batch = outline.batches.size();
    for (auto batch : found[pair].batches) {
      batch.begin += first;
      batch.end += first;
      outline.batches.push_back(batch);
    }
    const auto begin = events.begin() + static_cast<std::ptrdiff_t>(starts[pair]);
    outline.events.insert(outline.events.end(), begin, begin + static_cast<std::ptrdiff_t>(found[pair].kept));
    outline.pairs.push_back({name(keys[pair].activity), name(keys[pair].resource), first_batch, outline.batches.size()});
  }
  return outline;
}

BatchOutline::Listing BatchOutline::listed(std::int64_t from, std::int64_t to) const {
  Listing listing;
  for (std::size_t pair = 0; pair < pairs.size(); ++pair) {
    Shown shown{static_cast<std::uint32_t>(pair), 0, 0};
    for (auto at = pairs[pair].begin; at < pairs[pair].end; ++at) {
      if (!within(batches[at], from, to)) {
        ++listing.outside;
        continue;
      }
      ++shown.batches;
      shown.events += batches[at].end - batches[at].begin;
    }
    if (shown.batches == 0) continue;
    listing.batches += shown.batches;
    listing.events += shown.events;
    listing.pairs.push_back(shown);
  }
  std::sort(listing.pairs.begin(), listing.pairs.end(), [&](const Shown& left, const Shown& right) {
    if (left.events != right.events) return left.events > right.events;
    if (left.batches != right.batches) return left.batches > right.batches;
    const auto &a = pairs[left.pair], &b = pairs[right.pair];
    if (const auto order = names[a.activity].compare(names[b.activity]); order != 0) return order < 0;
    return names[a.resource] < names[b.resource];
  });
  return listing;
}

bool write_batches_csv(const EventLog& log, const BatchOutline& outline, std::int64_t from, std::int64_t to,
                       const std::function<bool(std::string_view)>& send) {
  constexpr std::size_t kPiece = std::size_t{1} << 20;
  std::string out = "batch,activity,resource,case,time\n";
  std::size_t number = 0;
  for (const auto& shown : outline.listed(from, to).pairs) {
    const auto& pair = outline.pairs[shown.pair];
    std::string named = ",";
    append_cell(named, outline.names[pair.activity]);
    named += ',';
    append_cell(named, outline.names[pair.resource]);
    named += ',';
    for (auto at = pair.begin; at < pair.end; ++at) {
      const auto& batch = outline.batches[at];
      if (!outline.within(batch, from, to)) continue;
      const auto first = std::to_string(++number);
      for (auto i = batch.begin; i < batch.end; ++i) {
        const auto& event = outline.events[i];
        const auto& trace = log.traces[event.trace];
        out += first;
        out += named;
        append_cell(out, trace.case_id);
        out += ',';
        append_cell(out, trace.events[event.event].timestamp);
        out += '\n';
      }
      if (out.size() < kPiece) continue;
      if (!send(out)) return false;
      out.clear();
    }
  }
  return out.empty() || send(out);
}

}  // namespace minera
