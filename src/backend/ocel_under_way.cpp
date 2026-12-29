// Round QC: the objects that were under way when an object-centric log begins, as under-way.ts finds the cases of an event
// log: they start with a step most objects of their type come to from another one, no later than that usually takes.
#include "minera/ocel_under_way.hpp"

#include "case_columns.hpp"
#include "minera/timestamp.hpp"
#include "ocel_ids.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <cstdint>
#include <limits>
#include <map>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace minera {
namespace {

constexpr std::size_t kUnderWay = 8;
constexpr double kMore = 3, kUsually = 0.95;
constexpr auto kNoTime = std::numeric_limits<std::int64_t>::min();

struct Moment {
  std::int64_t time;
  std::uint32_t event, step;
  bool operator<(const Moment& other) const { return time != other.time ? time < other.time : event < other.event; }
};

// What the objects of one type do.
struct Type {
  struct Step {
    std::size_t having = 0, starting = 0, at_begin = 0;
    std::vector<std::int64_t> waits;
    std::int64_t within = -1;
  };
  std::vector<Step> steps;
  struct Start { std::int64_t time; std::uint32_t step; };
  std::vector<Start> starts;  // of its objects
};

void write_text(std::ostringstream& out, std::string_view text) {
  std::string quoted;
  detail::append_json_text(quoted, text);
  out << quoted;
}

}  // namespace

std::string ocel_under_way_json(const Ocel& log) {
  std::vector<std::int64_t> time(log.events.size(), kNoTime);
  detail::in_parallel_parts(log.events.size(), 20'000, [&](std::size_t begin, std::size_t end) {
    for (auto row = begin; row < end; ++row)
      if (const auto parsed = parse_timestamp_microseconds(log.events[row].timestamp)) time[row] = *parsed;
  });
  ocel_ids::PlaceTable activities;
  std::vector<std::uint32_t> activity(log.events.size());
  for (std::size_t row = 0; row < log.events.size(); ++row) activity[row] = activities.add(log.events[row].activity);
  const auto ids = ocel_ids::relations_of(log);
  const auto sequences = ocel_ids::sequences_of(log, *ids);

  std::map<std::string_view, std::vector<std::uint32_t>> objects;  // places
  for (std::uint32_t place = 0; place < ids->object_row.size(); ++place) objects[log.objects[ids->object_row[place]].type].push_back(place);

  std::ostringstream out;
  out << '[';
  bool first_type = true;
  std::vector<Moment> own;
  const auto read = [&](std::uint32_t place) {
    own.clear();
    for (auto i = sequences->start[place]; i < sequences->start[place + 1]; ++i) {
      const auto event = ids->event_row[ids->event_of[sequences->relation[i]]];
      // An object may stand in an event twice.
      if (time[event] != kNoTime && (own.empty() || own.back().event != event)) own.push_back({time[event], event, activity[event]});
    }
    if (!std::is_sorted(own.begin(), own.end())) std::sort(own.begin(), own.end());
  };
  std::vector<std::uint32_t> seen(activities.size());
  std::uint32_t turn = 0;
  for (const auto& [name, places] : objects) {
    if (places.size() < 2 * kUnderWay) continue;
    Type type;
    type.steps.resize(activities.size());
    type.starts.reserve(places.size());
    std::int64_t begin = std::numeric_limits<std::int64_t>::max(), end = kNoTime;
    for (const auto place : places) {
      read(place);
      if (own.empty()) continue;
      ++turn;
      for (const auto& moment : own)
        if (std::exchange(seen[moment.step], turn) != turn) ++type.steps[moment.step].having;
      ++type.steps[own.front().step].starting;
      type.starts.push_back({own.front().time, own.front().step});
      begin = std::min(begin, own.front().time);
      end = std::max(end, own.back().time);
    }
    std::size_t halfway = 0;
    std::vector<char> later(type.steps.size());  // steps most come to from another one
    for (std::size_t step = 0; step < type.steps.size(); ++step) {
      const auto& of = type.steps[step];
      later[step] = of.starting > 0 && 2 * of.starting < of.having;
      if (later[step]) halfway += of.starting;
    }
    if (halfway < kUnderWay) continue;
    // How long objects take to come to these steps from the one before.
    for (const auto place : places) {
      read(place);
      for (std::size_t i = 1; i < own.size(); ++i)
        if (later[own[i].step]) type.steps[own[i].step].waits.push_back(own[i].time - own[i - 1].time);
    }
    for (auto& step : type.steps) {
      if (step.waits.empty()) continue;
      const auto at = step.waits.begin() + static_cast<std::ptrdiff_t>(std::min(step.waits.size() - 1, static_cast<std::size_t>(kUsually * static_cast<double>(step.waits.size()))));
      std::nth_element(step.waits.begin(), at, step.waits.end());
      step.within = *at;
    }
    std::size_t under_way = 0;
    for (const auto& start : type.starts)
      if (auto& step = type.steps[start.step]; later[start.step] && step.within >= 0 && start.time - begin <= step.within) {
        ++step.at_begin;
        ++under_way;
      }
    // As many as start with such a step in as long a time later on.
    double usual = 0;
    std::size_t usual_start = 0, most = 0;
    for (std::size_t step = 0; step < type.steps.size(); ++step) {
      const auto& of = type.steps[step];
      const auto rest = static_cast<double>(end - begin) - static_cast<double>(of.within);
      if (of.at_begin > 0 && rest > 0) usual += static_cast<double>(of.starting - of.at_begin) * static_cast<double>(of.within) / rest;
      if (of.starting - of.at_begin > most) most = of.starting - of.at_begin, usual_start = step;
    }
    if (under_way < kUnderWay || static_cast<double>(under_way) < kMore * usual || most == 0) continue;
    if (!std::exchange(first_type, false)) out << ',';
    out << "{\"object_type\":";
    write_text(out, name);
    out << ",\"objects\":" << type.starts.size() << ",\"under_way\":" << under_way << ",\"start\":";
    write_text(out, activities.id(usual_start));
    out << ",\"start_objects\":" << most << '}';
  }
  out << ']';
  return out.str();
}

}  // namespace minera
