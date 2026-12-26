// The times of a simulated object-centric log, taken from the log its model comes from (round OL).
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <limits>
#include <numeric>
#include <optional>
#include <random>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "minera/ocel_playout.hpp"
#include "minera/random.hpp"
#include "minera/timestamp.hpp"
#include "ocel_ids.hpp"
#include "parallel_parts.hpp"

namespace minera {
namespace {

using ocel_ids::kNoPlace;

// A step of one kind of object: from one activity to the next (kNoPlace: its first).
struct Step {
  std::uint32_t type = 0, from = kNoPlace, to = 0;
  bool operator==(const Step&) const = default;
};
struct StepHash {
  std::size_t operator()(const Step& step) const {
    return ((std::size_t{step.type} * 1000003u) ^ step.from) * 1000003u ^ step.to;
  }
};

}  // namespace

OcelRunShape ocel_run_shape(const Ocel& log) {
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  ocel_ids::PlaceTable activities, types;
  std::vector<std::uint32_t> activity_of(ids.events.size()), type_of(ids.objects.size());
  for (std::size_t place = 0; place < activity_of.size(); ++place)
    activity_of[place] = activities.add(log.events[ids.event_row[place]].activity);
  for (std::size_t place = 0; place < type_of.size(); ++place)
    type_of[place] = types.add(log.objects[ids.object_row[place]].type);
  // An event's relations need not stand together in the log.
  std::vector<std::pair<std::uint64_t, std::uint32_t>> pairs;  // (event, type), object
  pairs.reserve(ids.event_of.size());
  for (std::size_t i = 0; i < ids.event_of.size(); ++i)
    if (ids.listed(i))
      pairs.emplace_back(std::uint64_t{ids.event_of[i]} << 32 | type_of[ids.object_of[i]], ids.object_of[i]);
  if (!std::is_sorted(pairs.begin(), pairs.end())) detail::sort_in_parallel(pairs, std::less<>{});
  std::vector<std::map<std::size_t, std::size_t>> counts(activities.size() * types.size());
  for (std::size_t from = 0; from < pairs.size();) {
    std::size_t to = from + 1, objects = 1;
    for (; to < pairs.size() && pairs[to].first == pairs[from].first; ++to) objects += pairs[to].second != pairs[to - 1].second;
    const auto event = static_cast<std::uint32_t>(pairs[from].first >> 32), type = static_cast<std::uint32_t>(pairs[from].first);
    ++counts[activity_of[event] * types.size() + type][objects];
    from = to;
  }
  OcelRunShape result;
  for (std::size_t i = 0; i < counts.size(); ++i)
    if (!counts[i].empty())
      result.objects_per_event.emplace(std::pair{std::string(activities.id(static_cast<std::uint32_t>(i / types.size()))),
                               std::string(types.id(static_cast<std::uint32_t>(i % types.size())))},
                     std::move(counts[i]));

  // An object's events, and the different activities among them.
  pairs.erase(std::unique(pairs.begin(), pairs.end()), pairs.end());
  std::vector<double> events_of(types.size()), steps_of(types.size());
  std::vector<std::uint64_t> steps;  // object, activity
  steps.reserve(pairs.size());
  for (const auto& [event_and_type, object] : pairs) {
    ++events_of[static_cast<std::uint32_t>(event_and_type)];
    steps.push_back(std::uint64_t{object} << 32 | activity_of[event_and_type >> 32]);
  }
  detail::sort_in_parallel(steps, std::less<>{});
  steps.erase(std::unique(steps.begin(), steps.end()), steps.end());
  for (const auto step : steps) ++steps_of[type_of[step >> 32]];
  for (std::uint32_t type = 0; type < types.size(); ++type)
    if (events_of[type] > 2 * steps_of[type]) result.repeating.emplace(types.id(type));
  return result;
}

bool pace_ocel_playout(OcpnPlayoutResult& playout, const Ocel& log, std::uint64_t seed) {
  auto& simulated = playout.log;
  const auto& run_starts = playout.run_starts;
  if (simulated.events.empty() || run_starts.empty() || run_starts.front() != 0) return false;

  // The log's events by time, and each object's own ones.
  constexpr double kNoTime = std::numeric_limits<double>::quiet_NaN();
  std::vector<double> times(log.events.size(), kNoTime);
  detail::in_parallel_parts(log.events.size(), 20'000, [&](std::size_t begin, std::size_t end) {
    for (std::size_t i = begin; i < end; ++i)
      if (const auto time = parse_timestamp(log.events[i].timestamp)) times[i] = *time;
  });
  ocel_ids::PlaceTable activities, types;
  std::vector<std::uint32_t> activity_of(log.events.size()), type_of;
  double begins = kNoTime;
  for (std::size_t i = 0; i < log.events.size(); ++i) {
    activity_of[i] = activities.add(log.events[i].activity);
    if (!std::isnan(times[i]) && !(begins <= times[i])) begins = times[i];
  }
  if (std::isnan(begins)) return false;
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  type_of.resize(ids.objects.size());
  for (std::size_t place = 0; place < type_of.size(); ++place)
    type_of[place] = types.add(log.objects[ids.object_row[place]].type);

  // Of the kinds of objects in an event the one with the fewest events of its
  // own tells the wait: an order's next step says more than that of the
  // employee, who does the next order's in between.
  std::vector<double> events_each(types.size()), objects_each(types.size());
  for (const auto type : type_of) ++objects_each[type];
  for (std::size_t i = 0; i < log.relations.size(); ++i)
    if (ids.listed(i)) ++events_each[type_of[ids.object_of[i]]];
  for (std::size_t type = 0; type < events_each.size(); ++type) events_each[type] /= std::max(1.0, objects_each[type]);

  // The steps the simulated objects take, and what the log's own waited there.
  std::unordered_map<std::string_view, std::size_t> object_number;
  std::vector<std::uint32_t> simulated_type;
  for (const auto& object : simulated.objects)
    if (object_number.emplace(object.id, simulated_type.size()).second) simulated_type.push_back(types.find(object.type));
  std::unordered_map<std::string_view, std::size_t> event_number;
  for (std::size_t i = 0; i < simulated.events.size(); ++i) event_number.emplace(simulated.events[i].id, i);
  std::vector<std::vector<std::size_t>> with(simulated.events.size());
  for (const auto& relation : simulated.relations) {
    const auto event = event_number.find(relation.event_id);
    const auto object = object_number.find(relation.object_id);
    if (event == event_number.end() || object == object_number.end()) continue;
    auto& objects = with[event->second];
    if (std::find(objects.begin(), objects.end(), object->second) == objects.end()) objects.push_back(object->second);
  }
  std::unordered_map<Step, std::vector<double>, StepHash> waits;
  std::vector<std::uint32_t> last(simulated_type.size(), kNoPlace);
  std::optional<std::uint32_t> arriving;  // the kind of object whose first events set the pace of new runs
  for (std::size_t i = 0; i < simulated.events.size(); ++i) {
    const auto activity = activities.find(simulated.events[i].activity);
    if (activity == kNoPlace) continue;
    for (const auto object : with[i]) {
      const auto type = simulated_type[object];
      if (type == kNoPlace) continue;
      if (last[object] != kNoPlace) waits.try_emplace({type, last[object], activity});
      else if (!arriving || events_each[type] < events_each[*arriving]) arriving = type;
      last[object] = activity;
    }
  }
  std::vector<double> arrivals;
  {
    const auto kept_sequences = ocel_ids::sequences_of(log, ids);
    const auto& sequences = *kept_sequences;
    std::vector<std::pair<double, std::uint32_t>> own;
    for (std::size_t object = 0; object < type_of.size(); ++object) {
      const auto type = type_of[object];
      own.clear();
      for (auto at = sequences.start[object]; at < sequences.start[object + 1]; ++at) {
        const auto row = ids.event_row[ids.event_of[sequences.relation[at]]];
        if (!std::isnan(times[row])) own.emplace_back(times[row], row);
      }
      if (own.empty()) continue;
      if (!std::is_sorted(own.begin(), own.end())) std::sort(own.begin(), own.end());
      if (type == arriving) arrivals.push_back(own.front().first);
      for (std::size_t k = 1; k < own.size(); ++k) {
        if (own[k].second == own[k - 1].second) continue;  // related twice to one event
        const auto step = waits.find({type, activity_of[own[k - 1].second], activity_of[own[k].second]});
        if (step != waits.end()) step->second.push_back(static_cast<double>(own[k].first - own[k - 1].first));
      }
    }
  }
  std::sort(arrivals.begin(), arrivals.end());

  std::mt19937_64 random(seed);
  const auto pick = [&](const auto& values) { return values[rng::below(random, values.size())]; };
  // Where the log has no such step (objects whose steps meet only in the
  // simulated run): a wait of any of the steps taken.
  std::vector<double> any;
  for (const auto& [step, values] : waits)
    if (!values.empty()) {
      auto middle = values;
      std::nth_element(middle.begin(), middle.begin() + static_cast<std::ptrdiff_t>(middle.size() / 2), middle.end());
      any.push_back(middle[middle.size() / 2]);
    }
  if (any.empty()) return false;
  std::sort(any.begin(), any.end());
  const double usual = any[any.size() / 2];

  std::fill(last.begin(), last.end(), kNoPlace);
  std::vector<double> until(simulated_type.size(), kNoTime), at(simulated.events.size());
  double run_begins = arrivals.empty() ? begins : arrivals.front();
  std::size_t run = 0;
  for (std::size_t i = 0; i < simulated.events.size(); ++i) {
    while (run + 1 < run_starts.size() && run_starts[run + 1] <= i) {
      ++run;
      if (arrivals.size() > 1) {
        const auto next = rng::below(random, arrivals.size() - 1);
        run_begins += arrivals[next + 1] - arrivals[next];
      }
    }
    const auto activity = activities.find(simulated.events[i].activity);
    double earliest = run_begins;
    const std::vector<double>* told = nullptr;
    double since = 0, least = std::numeric_limits<double>::infinity();
    bool goes_on = false;
    for (const auto object : with[i]) {
      if (last[object] == kNoPlace) continue;
      goes_on = true;
      earliest = std::max(earliest, until[object]);
      const auto type = simulated_type[object];
      if (type == kNoPlace || events_each[type] >= least) continue;
      const auto step = waits.find({type, last[object], activity});
      if (step == waits.end() || step->second.empty()) continue;
      told = &step->second;
      since = until[object];
      least = events_each[type];
    }
    at[i] = told ? std::max(earliest, since + pick(*told)) : goes_on ? earliest + usual : earliest;
    for (const auto object : with[i]) {
      last[object] = activity;
      until[object] = at[i];
    }
  }

  // Events as they come, each still after what its objects did before.
  std::vector<std::size_t> order(at.size());
  std::iota(order.begin(), order.end(), std::size_t{0});
  std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return at[a] < at[b]; });
  std::vector<OcelEvent> events;
  events.reserve(order.size());
  for (const auto i : order) {
    events.push_back(std::move(simulated.events[i]));
    events.back().timestamp = format_timestamp(at[i]);
  }
  simulated.events = std::move(events);
  playout.run_starts.clear();
  return playout.times_from_log = true;
}

}  // namespace minera
