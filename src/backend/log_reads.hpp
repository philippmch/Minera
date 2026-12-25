#pragma once

#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "minera/event_log.hpp"

namespace minera::detail {

// What nearly every miner and check asks each event of a log for: its step's
// name, its instant, and whether its attributes hold the asked key (round NX:
// mining 3 million events, a dozen passes each read all of them from memory
// again; two thirds of the 23 seconds of work went into that). Read once, on
// up to four threads, and then asked as plain numbers.
class LogReads {
 public:
  struct Instant {
    static constexpr std::uint32_t kUntimed = std::numeric_limits<std::uint32_t>::max();
    std::int64_t seconds = 0;
    std::uint32_t nanoseconds = kUntimed;
    [[nodiscard]] bool timed() const noexcept { return nanoseconds != kUntimed; }
  };
  // One way through the steps, with the first case that takes it.
  struct Variant {
    std::size_t first_trace = 0;
    std::uint64_t count = 0;
  };

  explicit LogReads(const EventLog& log);

  // Whether any event's attribute list holds `key`, null cells and the keys
  // attributes were read from (first_class_source_key) included.
  [[nodiscard]] bool keyed(std::string_view key) const { return keys_.contains(key); }

  // Whether every event's activity was read from one column and is a plain
  // text there: neither missing nor null nor a typed cell.
  [[nodiscard]] bool plain_activities() const noexcept { return plain_activities_; }
  // The one column all events' activities were read from: empty for the
  // canonical one. Null where they differ.
  [[nodiscard]] const std::string* activity_source_key() const noexcept { return one_source_ ? &source_key_ : nullptr; }
  // Whether `selector` names the column of plain activities, and no attribute
  // beside them: then an event's step under it is Event::activity.
  [[nodiscard]] bool names_plain_activities(std::string_view selector) const;
  // The same for the selectors that know an event's activity as concept:name
  // too, and that ask its case, time, resource and lifecycle columns beside it.
  [[nodiscard]] bool selects_plain_activities(std::string_view selector) const;

  // Each event's Event::activity (whatever its state) as a place in names(),
  // which lists them as they are first met. Events are numbered through all
  // traces; begin(t) is trace t's first one.
  [[nodiscard]] const std::vector<std::uint32_t>& steps() const noexcept { return steps_; }
  [[nodiscard]] const std::vector<std::string>& names() const noexcept { return names_; }
  [[nodiscard]] std::size_t begin(std::size_t trace) const noexcept { return begins_[trace]; }
  [[nodiscard]] std::size_t end(std::size_t trace) const noexcept { return begins_[trace + 1]; }

  // The distinct ways through the steps as they are first met, and each
  // trace's one.
  [[nodiscard]] const std::vector<Variant>& variants() const noexcept { return variants_; }
  [[nodiscard]] const std::vector<std::uint32_t>& variant_of() const noexcept { return variant_of_; }

  // Each event's Event::timestamp as parse_timestamp_exact reads it.
  [[nodiscard]] const std::vector<Instant>& instants() const noexcept { return instants_; }
  // Whether an event's timestamp is marked null (whatever its text).
  [[nodiscard]] bool null_timestamps() const noexcept { return null_timestamps_; }

 private:
  void find_variants();

  std::set<std::string, std::less<>> keys_, field_keys_;
  bool plain_activities_ = true, one_source_ = true, null_timestamps_ = false;
  std::string source_key_;
  std::vector<std::size_t> begins_;
  std::vector<std::uint32_t> steps_;
  std::vector<std::string> names_;
  std::vector<Variant> variants_;
  std::vector<std::uint32_t> variant_of_;
  std::vector<Instant> instants_;
};

// While one of these lives, log_reads(log) answers for this very object, on
// any thread. The log must stay as it is meanwhile. What it reads is read
// when it is first asked for.
class LogReadsScope {
 public:
  explicit LogReadsScope(const EventLog& log);
  ~LogReadsScope();
  LogReadsScope(const LogReadsScope&) = delete;
  LogReadsScope& operator=(const LogReadsScope&) = delete;

 private:
  const EventLog* log_;
};

// Null where no scope holds the log: the caller reads its events itself.
[[nodiscard]] std::shared_ptr<const LogReads> log_reads(const EventLog& log);

}  // namespace minera::detail
