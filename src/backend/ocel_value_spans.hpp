// The values an object-centric log's objects have, one after the other, and for how long: what the chart of values over
// time (ocel_value_history.cpp) and what makes them last longer (ocel_value_reasons.cpp) are worked out from.
#pragma once

#include "minera/ocel.hpp"
#include "minera/ocel_value_history.hpp"
#include "minera/timestamp.hpp"
#include "ocel_changing_values.hpp"
#include "ocel_ids.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <deque>
#include <limits>
#include <numeric>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace minera::ocel_spans {

inline constexpr std::int64_t kSecond = 1'000'000, kDay = 86'400 * kSecond;
inline constexpr std::int64_t kNever = std::numeric_limits<std::int64_t>::max();
inline constexpr std::uint32_t kNoValue = ocel_ids::kNoPlace;

inline const double* real_of(const OcelValue& value, double& held) {
  if (const auto* whole = std::get_if<std::int64_t>(&value)) return held = static_cast<double>(*whole), &held;
  return std::get_if<double>(&value);
}

// Numbers for the values of an attribute, by the text they are shown as.
class ValueNames {
 public:
  std::uint32_t of(const OcelValue& value) {
    if (!ocel_values::present(value)) return kNoValue;
    if (const auto* text = std::get_if<std::string>(&value)) return table_.add(*text);
    auto shown = ocel_values::shown(value);
    if (const auto place = table_.find(shown); place != kNoValue) return place;
    made_.push_back(std::move(shown));
    return table_.add(made_.back());
  }
  std::size_t size() const { return table_.size(); }
  std::string_view name(std::uint32_t value) const { return table_.id(value); }

 private:
  ocel_ids::PlaceTable table_;
  std::deque<std::string> made_;  // the table has views of them
};

// When an object is there: from its first event or change on, until the step that ends it.
struct Life {
  std::int64_t from = kNever, last = std::numeric_limits<std::int64_t>::min();
  std::uint32_t last_event = kNoValue;  // its row
  bool over = false;
};

struct Lives {
  std::vector<Life> of;                // by row of the log's objects, of the asked type alone
  std::vector<std::string> ended_by;   // the steps that end them, the most frequent first
  std::int64_t first_event = kNever, last_event = std::numeric_limits<std::int64_t>::min();
  std::vector<std::int64_t> time;      // of the log's events; the least number where it cannot be read
};

inline Lives lives_of(const Ocel& log, const std::vector<std::uint32_t>& rows, const ocel_values::Changes& changes,
                      const std::optional<OcelWholeLog>& whole = std::nullopt) {
  Lives lives;
  lives.of.resize(log.objects.size());
  std::vector<char> asked(log.objects.size());
  for (const auto row : rows) asked[row] = 1;
  constexpr auto kNoTime = std::numeric_limits<std::int64_t>::min();
  lives.time.assign(log.events.size(), kNoTime);
  auto& time = lives.time;
  detail::in_parallel_parts(log.events.size(), 20'000, [&](std::size_t begin, std::size_t end) {
    for (auto row = begin; row < end; ++row)
      if (const auto parsed = parse_timestamp_microseconds(log.events[row].timestamp)) time[row] = *parsed;
  });
  for (const auto at : time) {
    if (at == kNoTime) continue;
    lives.first_event = std::min(lives.first_event, at);
    lives.last_event = std::max(lives.last_event, at);
  }
  ocel_ids::PlaceTable activities;
  std::vector<std::uint32_t> activity(log.events.size());
  for (std::size_t row = 0; row < log.events.size(); ++row) activity[row] = activities.add(log.events[row].activity);

  // How often a step comes, and how often as an object's last: told by the first half of the log where it has enough of
  // them, as many objects are not done yet when a log ends.
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto half = lives.first_event == kNever ? 0 : lives.first_event + (lives.last_event - lives.first_event) / 2;
  struct Count { std::size_t early = 0, all = 0, early_last = 0, all_last = 0; };
  std::vector<Count> counts(activities.size());
  std::vector<std::uint32_t> seen(log.objects.size(), kNoValue);  // an object may stand in an event twice
  for (std::size_t i = 0; i < ids.event_of.size(); ++i) {
    if (!ids.listed(i)) continue;
    const auto object = ids.object_row[ids.object_of[i]], event = ids.event_row[ids.event_of[i]];
    if (!asked[object] || time[event] == kNoTime || seen[object] == event) continue;
    seen[object] = event;
    auto& count = counts[activity[event]];
    ++count.all;
    count.early += time[event] <= half;
    auto& life = lives.of[object];
    life.from = std::min(life.from, time[event]);
    if (life.last_event == kNoValue || time[event] > time[life.last_event] ||
        (time[event] == time[life.last_event] && event > life.last_event))
      life.last_event = event;
  }
  for (const auto row : rows) {
    auto& life = lives.of[row];
    if (life.last_event != kNoValue) {
      life.last = time[life.last_event];
      auto& count = counts[activity[life.last_event]];
      ++count.all_last;
      count.early_last += life.last <= half;
    }
    const auto [from, to] = changes.of(row);
    if (from == to) continue;
    life.from = std::min(life.from, from->time);
    life.last = std::max(life.last, (to - 1)->time);
  }
  std::vector<char> ends(counts.size());
  std::vector<std::pair<std::size_t, std::uint32_t>> ending;
  for (std::uint32_t step = 0; step < counts.size(); ++step) {
    const auto& count = counts[step];
    ends[step] = whole ? std::find(whole->ended_by.begin(), whole->ended_by.end(), activities.id(step)) != whole->ended_by.end()
                 : count.early >= 5 ? count.early_last * 2 >= count.early
                                    : count.all > 0 && count.all_last * 2 >= count.all;
    if (ends[step] && count.all_last) ending.emplace_back(count.all_last, step);
  }
  std::stable_sort(ending.begin(), ending.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  for (const auto& [times, step] : ending) lives.ended_by.emplace_back(activities.id(step));
  for (const auto row : rows)
    if (auto& life = lives.of[row]; life.last_event != kNoValue) life.over = ends[activity[life.last_event]] != 0;
  return lives;
}

inline std::vector<std::uint32_t> rows_of_type(const Ocel& log, const std::string& type) {
  std::vector<std::uint32_t> rows;
  for (std::uint32_t row = 0; row < log.objects.size(); ++row)
    if (log.objects[row].type == type) rows.push_back(row);
  if (rows.empty()) throw std::invalid_argument("The log has no objects of type " + type + ".");
  return rows;
}

// One span for each value an object has, in the order of its life; what a value gives way to follows it.
struct Span {
  std::uint32_t row, value;
  std::int64_t from, to;  // kNever: to the end of the log
  double number;
  bool last;
};
struct Choice { std::size_t ever = 0, first = 0, last = 0; };

struct Told {
  std::vector<Span> spans;
  ValueNames names;
  std::vector<Choice> choices;  // by value: how many objects have it ever, first, last
  Lives lives;
  std::size_t in_log = 0, in_progress = 0, without = 0;
  bool numbers = true, whole = true;
  double least = std::numeric_limits<double>::infinity(), most = -std::numeric_limits<double>::infinity();
  std::int64_t begin = kNever, end = 0;

  // "own": nearly every object has a value of its own (names, dates, numbers of documents).
  enum class Kind { kValues, kNumbers, kOwn };
  Kind kind(const OcelValueHistoryOptions& options) const {
    // A priority of 1 to 5 is counted by its value, a stock is not.
    if (numbers && names.size() != 0 && (!whole || names.size() > 10 || in_log <= options.most_objects)) return Kind::kNumbers;
    if (names.size() <= 50) return Kind::kValues;
    const auto order = by_use();
    std::size_t covered = 0, uses = 0;
    for (std::size_t i = 0; i < order.size(); ++i) {
      uses += choices[order[i]].ever;
      if (i < options.most_values) covered += choices[order[i]].ever;
    }
    return covered * 2 < uses ? Kind::kOwn : Kind::kValues;
  }
  // How many values have a series of their own: never all but one.
  std::size_t shown(const OcelValueHistoryOptions& options) const {
    return names.size() <= options.most_values + 1 ? names.size() : options.most_values;
  }
  // The values by how many objects ever have them.
  std::vector<std::uint32_t> by_use() const {
    std::vector<std::uint32_t> order(names.size());
    std::iota(order.begin(), order.end(), 0u);
    std::stable_sort(order.begin(), order.end(), [&](auto a, auto b) { return choices[a].ever > choices[b].ever; });
    return order;
  }
};

// Throws std::invalid_argument for a type or attribute the log does not have.
inline Told told_of(const Ocel& log, const std::string& object_type, const std::string& wanted,
                    const std::optional<OcelWholeLog>& of = std::nullopt) {
  const auto rows = rows_of_type(log, object_type);
  const ocel_values::Changes changes(log);
  auto lives = lives_of(log, rows, changes, of);

  Told told;
  auto& [spans, names, choices, kept_lives, in_log, in_progress, without, numbers, whole, least, most, begin, end] = told;
  bool known = false;
  end = of && of->until ? std::max(lives.last_event, *of->until) : lives.last_event;
  // A change long before the first event or after the last one (1970, 9999) is no reason for an empty chart.
  const auto reach = lives.first_event == kNever ? kDay * 366 : std::max(kDay, lives.last_event - lives.first_event);
  const auto near = [&](std::int64_t time) {
    return lives.first_event == kNever || (time >= lives.first_event - reach && time <= lives.last_event + reach);
  };
  std::vector<std::uint32_t> had;  // the values of one object
  for (const auto row : rows) {
    const OcelValue* now = nullptr;
    for (const auto& attribute : log.objects[row].attributes)
      if (attribute.key == wanted) {
        now = &attribute.value;
        break;
      }
    known = known || now != nullptr;
    const auto& life = lives.of[row];
    if (life.from == kNever) continue;  // in no event, and nothing changes
    ++in_log;
    in_progress += !life.over;
    if (near(life.from)) begin = std::min(begin, life.from);
    if (near(life.last)) end = std::max(end, life.last);
    const auto over = life.over ? life.last : kNever;
    had.clear();
    const auto open = [&](const OcelValue* value, std::int64_t from) {
      Span span{row, value ? names.of(*value) : kNoValue, from, over, 0, true};
      if (span.value == names.size() - 1 && choices.size() < names.size()) choices.resize(names.size());
      if (span.value != kNoValue) {
        double held;
        if (const auto* number = real_of(*value, held)) {
          span.number = *number;
          least = std::min(least, *number), most = std::max(most, *number);
          whole = whole && std::trunc(*number) == *number;
        } else {
          numbers = false;
        }
        had.push_back(span.value);
      }
      spans.push_back(span);
    };
    open(now, life.from);
    const auto [from, to] = changes.of(row);
    for (auto step = from; step != to; ++step) {
      if (changes.fields()[step->field] != wanted) continue;
      known = true;
      const auto value = names.of(step->change->value);
      auto& before = spans.back();
      if (value == before.value) continue;
      if (step->time <= before.from && before.value == kNoValue) {
        // Its first value, given with its first step.
        spans.pop_back();
      } else {
        before.to = std::max(before.from, step->time);
        before.last = false;
      }
      open(&step->change->value, step->time);
    }
    if (had.empty()) {
      ++without;
      continue;
    }
    ++choices[had.front()].first;
    ++choices[had.back()].last;
    std::sort(had.begin(), had.end());
    had.erase(std::unique(had.begin(), had.end()), had.end());
    for (const auto value : had) ++choices[value].ever;
  }
  if (!known) throw std::invalid_argument("The " + object_type + " objects have no attribute " + wanted + ".");
  kept_lives = std::move(lives);
  return told;
}

}  // namespace minera::ocel_spans
