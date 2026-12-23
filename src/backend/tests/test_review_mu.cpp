// Round MU: cases of many thousands of events (a product, a machine, a person
// as the case) and object-centric logs of a real size.
//
// - The temporal profile of long cases, taken an activity at a time, is that of
//   the walk over every pair of events, for logs and frames, and so are the
//   deviations of its check, in the same order.
// - The feature columns of relations and objects are those counted here in the
//   plain way, and a table or description of its first rows has the rows of
//   the whole one.
// - The first rows of the analyses keep every edge of a graph on nodes that
//   are there, and say how many there were.

#include "../ocel_analysis_preview.hpp"
#include "../temporal_conformance_detail.hpp"
#include "minera/event_log.hpp"
#include "minera/ocel.hpp"
#include "minera/ocel_features.hpp"
#include "minera/temporal_profile.hpp"
#include "minera/timestamp.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <limits>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

namespace {

using namespace minera;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  if (++failures <= 20) std::cerr << "FAIL: " << what << '\n';
}

// A portable generator (the standard distributions differ between libraries).
struct Random {
  std::uint64_t state;
  int operator()(int bound) {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<int>((state >> 33) % static_cast<std::uint64_t>(bound));
  }
};

std::string clock(int millis) {
  char text[64];
  const int second = millis / 1000;
  std::snprintf(text, sizeof text, "2024-01-%02dT%02d:%02d:%02d.%03dZ", 1 + second / 86400, second / 3600 % 24, second / 60 % 60,
                second % 60, millis % 1000);
  return text;
}

// Random cases; `flaws`: now and then a step back in time or a missing time or activity.
EventLog random_log(Random& next, bool flaws) {
  EventLog log;
  const int cases = 1 + next(4), activities = 1 + next(6);
  const bool whole = next(2) == 0;
  std::size_t order = 0;
  for (int c = 0; c < cases; ++c) {
    Trace trace;
    trace.case_id = "c" + std::to_string(next(3) == 0 ? c * 7 : c);
    const int events = next(60);
    int time = next(1000) * 1000;
    for (int e = 0; e < events; ++e) {
      time += next(4) == 0 ? 0 : next(6) == 0 ? next(9000) * 1000 : next(60) * 1000;
      if (!whole) time += next(1000);
      if (flaws && next(30) == 0) time = std::max(0, time - next(5000) * 1000);
      Event event;
      event.case_id = trace.case_id;
      event.activity = std::string(1, static_cast<char>('a' + next(activities)));
      event.timestamp = clock(time);
      event.input_order = order++;
      if (flaws && next(40) == 0) {
        event.timestamp.clear();
        event.timestamp_state = FirstClassAttributeState::kMissing;
      }
      if (flaws && next(40) == 0) {
        event.activity.clear();
        event.activity_state = FirstClassAttributeState::kMissing;
      }
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

EventTable table_of(const EventLog& log) {
  EventTable table;
  table.columns = {"case:concept:name", "concept:name", "time:timestamp"};
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events)
      table.rows.push_back({EventAttribute{"case:concept:name", event.case_id, AttributeKind::kString},
                            EventAttribute{"concept:name", event.activity, AttributeKind::kString},
                            EventAttribute{"time:timestamp", event.timestamp, AttributeKind::kDate}});
  return table;
}

bool close(double left, double right) {
  return std::abs(left - right) <= 1e-9 * std::max({1.0, std::abs(left), std::abs(right)});
}

void check_profiles(const TemporalProfile& fast, const TemporalProfile& slow, const std::string& where) {
  check(fast.entries.size() == slow.entries.size(), where + ": number of pairs");
  if (fast.entries.size() != slow.entries.size()) return;
  for (std::size_t i = 0; i < fast.entries.size(); ++i) {
    const auto &left = fast.entries[i], &right = slow.entries[i];
    check(left.source == right.source && left.target == right.target && left.count == right.count, where + ": pair " + std::to_string(i));
    check(close(left.mean_seconds, right.mean_seconds), where + ": mean " + std::to_string(left.mean_seconds) + " " + std::to_string(right.mean_seconds));
    // The spread of equal durations is a rounding away from none.
    check(std::abs(left.standard_deviation_seconds - right.standard_deviation_seconds) <= 1e-6 * std::max(1.0, right.standard_deviation_seconds),
          where + ": spread " + std::to_string(left.standard_deviation_seconds) + " " + std::to_string(right.standard_deviation_seconds));
  }
}

void check_deviations(const TemporalConformanceResult& fast, const TemporalConformanceResult& slow, const std::string& where) {
  check(fast.size() == slow.size(), where + ": number of cases");
  if (fast.size() != slow.size()) return;
  for (std::size_t t = 0; t < fast.size(); ++t) {
    check(fast[t].size() == slow[t].size(), where + ": deviations " + std::to_string(fast[t].size()) + " " + std::to_string(slow[t].size()));
    for (std::size_t d = 0; d < std::min(fast[t].size(), slow[t].size()); ++d) {
      const auto &left = fast[t][d], &right = slow[t][d];
      check(left.case_id == right.case_id && left.source == right.source && left.target == right.target &&
                left.elapsed_seconds == right.elapsed_seconds &&
                left.standard_deviation_distance == right.standard_deviation_distance,
            where + ": deviation " + std::to_string(d));
    }
  }
}

const detail::TemporalLongCases kUsual{};
const detail::TemporalLongCases kAlways{1, 1};
const detail::TemporalLongCases kNever{std::numeric_limits<std::uint64_t>::max(), std::numeric_limits<std::size_t>::max()};

template <typename Run>
auto with(detail::TemporalLongCases limits, const Run& run) {
  detail::set_temporal_long_cases(limits);
  auto result = run();
  detail::set_temporal_long_cases(kUsual);
  return result;
}

void test_temporal_long_cases() {
  Random next{77};
  std::size_t pairs = 0, deviations = 0;
  for (int round = 0; round < 1500; ++round) {
    const auto log = random_log(next, round % 3 == 0);
    const auto name = "log " + std::to_string(round);
    TemporalProfileOptions options;
    options.strict_attributes = round % 2 == 0 && round % 3 != 0;
    const auto slow = with(kNever, [&] { return discover_temporal_profile(log, options); });
    check_profiles(with(kAlways, [&] { return discover_temporal_profile(log, options); }), slow, name);
    pairs += slow.entries.size();
    options.zeta = round % 5 == 0 ? 0.0 : 0.3 + 0.2 * next(12);
    auto profile = slow;
    // Pairs that never vary, that are not in the profile, and that are far off.
    for (auto& entry : profile.entries)
      if (next(6) == 0) entry.standard_deviation_seconds = 0.0;
      else if (next(6) == 0) entry.mean_seconds *= 1.7;
    if (!profile.entries.empty() && next(3) == 0) profile.entries.erase(profile.entries.begin() + next(static_cast<int>(profile.entries.size())));
    const auto expected = with(kNever, [&] { return conform_temporal_profile_log(log, profile, options); });
    check_deviations(with(kAlways, [&] { return conform_temporal_profile_log(log, profile, options); }), expected, name);
    for (const auto& trace : expected) deviations += trace.size();
    if (round % 3 == 0) continue;
    const auto table = table_of(log);
    const auto frame = with(kNever, [&] { return discover_temporal_profile_dataframe(table, options); });
    check_profiles(with(kAlways, [&] { return discover_temporal_profile_dataframe(table, options); }), frame, name + " as a frame");
    if (frame.entries.empty()) continue;
    check_deviations(with(kAlways, [&] { return conform_temporal_profile_dataframe(table, profile.entries.empty() ? frame : profile, options); }),
                     with(kNever, [&] { return conform_temporal_profile_dataframe(table, profile.entries.empty() ? frame : profile, options); }),
                     name + " as a frame");
  }
  check(pairs > 10'000 && deviations > 100'000, "enough was compared: " + std::to_string(pairs) + ", " + std::to_string(deviations));
}

Ocel random_ocel(Random& next) {
  Ocel log;
  const int objects = 1 + next(12), events = 1 + next(40), activities = 1 + next(4), types = 1 + next(3);
  for (int i = 0; i < objects; ++i) {
    OcelObject object;
    object.id = "o" + std::to_string(i);
    object.type = "type " + std::to_string(next(types));
    log.objects.push_back(object);
  }
  std::int64_t time = 1'700'000'000;
  for (int i = 0; i < events; ++i) {
    time += next(3) * 1800;
    OcelEvent event;
    event.id = "e" + std::to_string(i);
    event.activity = "step " + std::to_string(next(activities));
    const auto minutes = (time / 60) % 1440;
    const auto two = [](std::int64_t value) { return (value < 10 ? "0" : "") + std::to_string(value); };
    event.timestamp = "2024-01-" + two(1 + time / 86400 % 28) + "T" + two(minutes / 60) + ":" + two(minutes % 60) + ":00Z";
    log.events.push_back(event);
    // Some list an object twice.
    for (int k = 1 + next(4); k > 0; --k) {
      const auto& object = log.objects[static_cast<std::size_t>(next(objects))];
      log.relations.push_back({event.id, object.id, ""});
    }
  }
  return log;
}

double column(const OcelFeatureTable& table, std::size_t row, const std::string& name) {
  const auto at = std::find(table.feature_names.begin(), table.feature_names.end(), name);
  if (at == table.feature_names.end()) {
    check(false, "no column " + name);
    return 0.0;
  }
  return table.values[row][static_cast<std::size_t>(at - table.feature_names.begin())];
}

void check_first_rows(const Ocel& log, OcelFeatureVariant variant, OcelFeatureOptions options, std::size_t rows, const std::string& name) {
  const auto whole = extract_ocel_features(log, variant, options);
  options.row_limit = rows;
  const auto first = extract_ocel_features(log, variant, options);
  const auto shown = std::min(rows, whole.row_ids.size());
  check(whole.total_rows == whole.row_ids.size() && first.total_rows == whole.row_ids.size(), name + ": rows in all");
  check(first.feature_names == whole.feature_names, name + ": columns");
  check(std::vector<std::string>(whole.row_ids.begin(), whole.row_ids.begin() + static_cast<std::ptrdiff_t>(shown)) == first.row_ids, name + ": ids");
  check(std::vector<std::vector<double>>(whole.values.begin(), whole.values.begin() + static_cast<std::ptrdiff_t>(shown)) == first.values, name + ": values");
  check(whole.row_types.empty() ? first.row_types.empty() : first.row_types.size() == shown, name + ": types");
}

void test_ocel_features() {
  Random next{77};
  for (int round = 0; round < 200; ++round) {
    const auto log = random_ocel(next);
    const auto name = "object-centric log " + std::to_string(round);
    std::map<std::string, const OcelEvent*> event_of;
    for (const auto& event : log.events) event_of[event.id] = &event;

    const auto table = extract_ocel_features(log, OcelFeatureVariant::kEventsObjects, {});
    std::map<std::string, std::vector<std::string>> before;          // the events of each object so far
    std::map<std::pair<std::string, std::string>, std::vector<std::string>> prefix_of;
    for (std::size_t row = 0; row < log.relations.size(); ++row) {
      const auto& relation = log.relations[row];
      auto& seen = before[relation.object_id];
      const auto [at, added] = prefix_of.try_emplace({relation.event_id, relation.object_id}, seen);
      if (added) seen.push_back(relation.event_id);
      const auto& prefix = at->second;
      check(column(table, row, "@@ev_obj_pref_length") == static_cast<double>(prefix.size()), name + ": prefix length");
      const auto& activity = event_of.at(relation.event_id)->activity;
      double same = 0.0;
      for (const auto& event : prefix) same += event_of.at(event)->activity == activity ? 1.0 : 0.0;
      check(column(table, row, "@@ev_obj_pref_act_" + activity) == same, name + ": prefix activity");
      const double elapsed = prefix.empty() ? 0.0
                                            : *parse_timestamp(event_of.at(relation.event_id)->timestamp) -
                                                  *parse_timestamp(event_of.at(prefix.front())->timestamp);
      check(column(table, row, "@@ev_obj_pref_timediff") == elapsed, name + ": prefix time");
    }

    OcelFeatureOptions all;
    all.include_all_object_features = true;
    all.include_interaction_by_type_features = true;
    const auto objects = extract_ocel_features(log, OcelFeatureVariant::kObjects, all);
    std::map<std::string, std::set<std::string>> together;
    for (const auto& left : log.relations)
      for (const auto& right : log.relations)
        if (left.event_id == right.event_id && left.object_id != right.object_id) together[left.object_id].insert(right.object_id);
    for (std::size_t row = 0; row < log.objects.size(); ++row) {
      const auto& own = together[log.objects[row].id];
      check(column(objects, row, "@@object_general_interaction_graph") == static_cast<double>(own.size()), name + ": objects met");
      const auto& type = log.objects.front().type;
      double of_type = 0.0;
      for (const auto& other : log.objects) of_type += other.type == type && own.contains(other.id) ? 1.0 : 0.0;
      check(column(objects, row, "@@object_interaction_graph_ot_" + type) == of_type, name + ": objects met by type");
    }

    const auto rows = static_cast<std::size_t>(1 + next(20));
    check_first_rows(log, OcelFeatureVariant::kEvents, {}, rows, name + " events");
    check_first_rows(log, OcelFeatureVariant::kObjects, all, rows, name + " objects");
    check_first_rows(log, OcelFeatureVariant::kEventsObjects, {}, rows, name + " relations");
    auto of_type = all;
    of_type.filter_per_type = log.objects.front().type;
    check_first_rows(log, OcelFeatureVariant::kObjects, of_type, rows, name + " objects of a type");

    OcelDescriptionOptions described;
    described.include_timestamps = false;  // an object may have no events
    const auto description = describe_ocel_tuples(log, described);
    described.row_limit = rows;
    const auto first = describe_ocel_tuples(log, described);
    check(first.event_count == log.events.size() && first.object_count == log.objects.size() &&
              first.events.size() == std::min(rows, log.events.size()) && first.objects.size() == std::min(rows, log.objects.size()),
          name + ": described rows");
    check(first.events.empty() || first.events.back().related_objects == description.events[first.events.size() - 1].related_objects, name + ": described events");
    check(first.objects.empty() || first.objects.back().id == description.objects[first.objects.size() - 1].id, name + ": described objects");
  }
}

void test_previews() {
  using namespace ocel_preview;
  Random next{5};
  const auto log = random_ocel(next);
  auto graph = discover_ocel_heterogeneous_graph(log, {});
  keep_first(graph, 7);
  std::set<std::string> nodes;
  for (const auto& node : graph.nodes) nodes.insert(node.id);
  check(graph.edges.size() == 7 && !nodes.empty() && nodes.size() <= 14, "the first edges");
  for (const auto& edge : graph.edges) check(nodes.contains(edge.source) && nodes.contains(edge.target), "an edge between nodes that are there");
  OcelObjectGraph alone;
  alone.object_ids = {"a", "b", "c"};
  keep_first(alone, 2);
  check(alone.object_ids == std::vector<std::string>({"a", "b"}), "the first nodes of a graph without edges");

  auto pairs = activity_associations(log);
  const auto rows = rows_of(pairs);
  keep_first(pairs, rows - 1);
  check(rows == log.relations.size() && rows_of(pairs) == rows - 1, "the first associations");
  auto by_type = object_type_activity_associations(log);
  keep_first(by_type, 5);
  check(rows_of(by_type) == 5, "the first associations by type");

  OcelEdgeAssociations edges;
  auto& metric = edges["an \"order\""][{"a", "b\n"}];
  for (int i = 0; i < 12; ++i) metric.event_couples.emplace_back("e" + std::to_string(i), "f");
  metric.performance = {1.0, 2.0};
  check(keep_first_entries(edges) == ",\"list_sizes\":[[\"an \\\"order\\\"\",\"a\",\"b\\u000a\",12,0,0,0,2,0,0]]" && metric.event_couples.size() == kListed,
        "the sizes of an edge's lists");
  check(with_preview("{\"a\":1}", 3, {{"rows", 9}}, ",\"more\":2") == "{\"a\":1,\"preview\":{\"rows\":3,\"counts\":{\"rows\":9},\"more\":2}}", "the preview's envelope");
}

}  // namespace

int main() {
  test_temporal_long_cases();
  test_ocel_features();
  test_previews();
  if (failures) {
    std::cerr << failures << " checks failed\n";
    return 1;
  }
  std::cout << "round MU: ok\n";
  return 0;
}
