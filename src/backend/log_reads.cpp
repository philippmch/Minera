#include "log_reads.hpp"

#include <algorithm>
#include <map>
#include <mutex>
#include <unordered_map>
#include <utility>

#include "key_places.hpp"
#include "minera/activity_alias.hpp"
#include "minera/timestamp.hpp"
#include "parallel_parts.hpp"

namespace minera::detail {
namespace {

constexpr std::size_t kEventsPerThread = 20000;

// What one thread found in its traces, in their order.
struct Part {
  std::size_t first_trace = 0;
  std::vector<const std::string*> names;
  std::set<std::string, std::less<>> keys, field_keys;
  bool plain = true, one_source = true, null_time = false;
  const std::string* source_key = nullptr;
};

}  // namespace

LogReads::LogReads(const EventLog& log) {
  const std::size_t traces = log.traces.size();
  begins_.resize(traces + 1);
  for (std::size_t t = 0; t < traces; ++t) begins_[t + 1] = begins_[t] + log.traces[t].events.size();
  const std::size_t events = begins_[traces];
  steps_.resize(events);
  instants_.resize(events);
  const std::size_t traces_per_thread = std::max<std::size_t>(1, kEventsPerThread * traces / std::max<std::size_t>(1, events));

  std::map<std::size_t, Part> parts;
  std::mutex mutex;
  in_parallel_parts(traces, traces_per_thread, [&](std::size_t first, std::size_t last) {
    Part part;
    part.first_trace = first;
    std::unordered_map<std::string_view, std::uint32_t> codes;
    KeyPlaces<bool> places, sources, fields;
    const auto note = [&](const std::string& key) {
      part.keys.insert(key);
      return true;
    };
    const auto note_field = [&](const std::string& key) {
      part.field_keys.insert(key);
      return true;
    };
    for (std::size_t t = first; t < last; ++t) {
      std::size_t at = begins_[t];
      for (const auto& event : log.traces[t].events) {
        const auto [code, added] = codes.try_emplace(event.activity, static_cast<std::uint32_t>(part.names.size()));
        if (added) part.names.push_back(&event.activity);
        steps_[at] = code->second;
        if (const auto instant = parse_timestamp_exact(event.timestamp))
          instants_[at] = {instant->seconds, instant->nanoseconds};
        if (event.timestamp_state == FirstClassAttributeState::kNull) part.null_time = true;
        if (event.activity_attribute || event.activity_state == FirstClassAttributeState::kNull || !event.has_activity())
          part.plain = false;
        const auto& source = event.activity_source_key.str();
        if (!part.source_key) part.source_key = &source;
        else if (part.source_key != &source && *part.source_key != source) part.one_source = false;
        (void)fields.at(0, event.timestamp_source_key, note_field);
        (void)fields.at(1, event.resource_source_key, note_field);
        (void)fields.at(2, event.lifecycle_source_key, note_field);
        (void)fields.at(6, event.case_id_source_key, note_field);
        if (event.timestamp_attribute) (void)fields.at(3, event.timestamp_attribute->key, note_field);
        if (event.resource_attribute) (void)fields.at(4, event.resource_attribute->key, note_field);
        if (event.lifecycle_attribute) (void)fields.at(5, event.lifecycle_attribute->key, note_field);
        std::size_t place = 0;
        for (const auto& attribute : event.attributes) {
          (void)places.at(place, attribute.key, note);
          if (!attribute.first_class_source_key.empty()) (void)sources.at(place, attribute.first_class_source_key, note);
          ++place;
        }
        ++at;
      }
    }
    const std::lock_guard<std::mutex> lock(mutex);
    parts.emplace(first, std::move(part));
  });

  // The parts' numbers of the steps become the log's, in the order one pass
  // would have met them.
  std::unordered_map<std::string_view, std::uint32_t> codes;
  std::map<std::size_t, std::vector<std::uint32_t>> renamed;
  std::vector<const std::string*> names;
  const std::string* source_key = nullptr;
  for (auto& [first, part] : parts) {
    auto& own = renamed[first];
    own.reserve(part.names.size());
    for (const auto* name : part.names) {
      const auto [code, added] = codes.try_emplace(*name, static_cast<std::uint32_t>(names.size()));
      if (added) names.push_back(name);
      own.push_back(code->second);
    }
    keys_.merge(part.keys);
    field_keys_.merge(part.field_keys);
    plain_activities_ = plain_activities_ && part.plain;
    one_source_ = one_source_ && part.one_source;
    null_timestamps_ = null_timestamps_ || part.null_time;
    if (part.source_key) {
      if (!source_key) source_key = part.source_key;
      else if (*source_key != *part.source_key) one_source_ = false;
    }
  }
  if (source_key && one_source_) source_key_ = *source_key;
  plain_activities_ = plain_activities_ && one_source_;
  names_.reserve(names.size());
  for (const auto* name : names) names_.push_back(*name);
  in_parallel_parts(traces, traces_per_thread, [&](std::size_t first, std::size_t last) {
    // These parts are the ones above; were they not, each trace's own is
    // found by its place.
    for (std::size_t t = first; t < last;) {
      auto next = renamed.upper_bound(t);
      const auto& own = std::prev(next)->second;
      const std::size_t until = next == renamed.end() ? last : std::min(last, next->first);
      for (std::size_t at = begins_[t]; at < begins_[until]; ++at) steps_[at] = own[steps_[at]];
      t = until;
    }
  });
  find_variants();
}

void LogReads::find_variants() {
  const std::size_t traces = begins_.size() - 1;
  variant_of_.resize(traces);
  const auto hash_of = [&](std::size_t t) {
    std::uint64_t hash = 0xcbf29ce484222325ULL ^ (end(t) - begin(t));
    for (std::size_t at = begin(t); at < end(t); ++at) {
      hash = (hash ^ steps_[at]) * 0x9E3779B97F4A7C15ULL;
      hash ^= hash >> 32;
    }
    return static_cast<std::size_t>(hash);
  };
  const auto same = [&](std::size_t a, std::size_t b) {
    return std::equal(steps_.begin() + static_cast<std::ptrdiff_t>(begin(a)), steps_.begin() + static_cast<std::ptrdiff_t>(end(a)),
                      steps_.begin() + static_cast<std::ptrdiff_t>(begin(b)), steps_.begin() + static_cast<std::ptrdiff_t>(end(b)));
  };
  // A trace stands for its variant in these tables, with its hash beside it.
  struct Way {
    std::size_t trace, hash;
  };
  const auto way_hash = [](const Way& way) { return way.hash; };
  const auto way_same = [&](const Way& a, const Way& b) { return a.hash == b.hash && same(a.trace, b.trace); };
  using Ways = std::unordered_map<Way, std::uint32_t, decltype(way_hash), decltype(way_same)>;
  struct Found {
    std::vector<Way> ways;
    std::vector<std::uint64_t> counts;
  };
  std::map<std::size_t, Found> parts;
  std::mutex mutex;
  const std::size_t traces_per_thread =
      std::max<std::size_t>(1, kEventsPerThread * traces / std::max<std::size_t>(1, steps_.size()));
  in_parallel_parts(traces, traces_per_thread, [&](std::size_t first, std::size_t last) {
    Found found;
    Ways ways(64, way_hash, way_same);
    for (std::size_t t = first; t < last; ++t) {
      const Way way{t, hash_of(t)};
      const auto [at, added] = ways.try_emplace(way, static_cast<std::uint32_t>(found.ways.size()));
      if (added) {
        found.ways.push_back(way);
        found.counts.push_back(0);
      }
      ++found.counts[at->second];
      variant_of_[t] = at->second;
    }
    const std::lock_guard<std::mutex> lock(mutex);
    parts.emplace(first, std::move(found));
  });
  if (parts.size() == 1) {
    const auto& found = parts.begin()->second;
    for (std::size_t v = 0; v < found.ways.size(); ++v) variants_.push_back({found.ways[v].trace, found.counts[v]});
    return;
  }
  Ways ways(64, way_hash, way_same);
  std::map<std::size_t, std::vector<std::uint32_t>> renamed;
  for (const auto& [first, found] : parts) {
    auto& own = renamed[first];
    own.reserve(found.ways.size());
    for (std::size_t v = 0; v < found.ways.size(); ++v) {
      const auto [at, added] = ways.try_emplace(found.ways[v], static_cast<std::uint32_t>(variants_.size()));
      if (added) variants_.push_back({found.ways[v].trace, 0});
      variants_[at->second].count += found.counts[v];
      own.push_back(at->second);
    }
  }
  for (auto part = renamed.begin(); part != renamed.end(); ++part) {
    const auto next = std::next(part);
    const std::size_t last = next == renamed.end() ? traces : next->first;
    for (std::size_t t = part->first; t < last; ++t) variant_of_[t] = part->second[variant_of_[t]];
  }
}

bool LogReads::names_plain_activities(std::string_view selector) const {
  if (!plain_activities_) return false;
  return selector == (source_key_.empty() ? std::string_view("concept:name") : std::string_view(source_key_)) && !keyed(selector);
}

bool LogReads::selects_plain_activities(std::string_view selector) const {
  return plain_activities_ && !selector.empty() &&
         (selector == source_key_ || selector == "concept:name" || activity_alias_key(selector)) && !keyed(selector) &&
         !field_keys_.contains(selector);
}

namespace {

struct Held {
  std::size_t scopes = 0;
  std::shared_ptr<std::once_flag> once = std::make_shared<std::once_flag>();
  std::shared_ptr<std::shared_ptr<const LogReads>> reads = std::make_shared<std::shared_ptr<const LogReads>>();
};
struct HeldLogs {
  std::mutex mutex;
  std::map<const EventLog*, Held> logs;
};
HeldLogs& held_logs() {
  static HeldLogs held;
  return held;
}

}  // namespace

LogReadsScope::LogReadsScope(const EventLog& log) : log_(&log) {
  auto& held = held_logs();
  const std::lock_guard<std::mutex> lock(held.mutex);
  ++held.logs[log_].scopes;
}

LogReadsScope::~LogReadsScope() {
  auto& held = held_logs();
  std::shared_ptr<std::shared_ptr<const LogReads>> last;  // let go without the lock
  const std::lock_guard<std::mutex> lock(held.mutex);
  const auto found = held.logs.find(log_);
  if (--found->second.scopes != 0) return;
  last = std::move(found->second.reads);
  held.logs.erase(found);
}

std::shared_ptr<const LogReads> log_reads(const EventLog& log) {
  auto& held = held_logs();
  std::shared_ptr<std::once_flag> once;
  std::shared_ptr<std::shared_ptr<const LogReads>> reads;
  {
    const std::lock_guard<std::mutex> lock(held.mutex);
    const auto found = held.logs.find(&log);
    if (found == held.logs.end()) return nullptr;
    once = found->second.once;
    reads = found->second.reads;
  }
  std::call_once(*once, [&] { *reads = std::make_shared<const LogReads>(log); });
  return *reads;
}

}  // namespace minera::detail
