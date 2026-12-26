// The object-centric directly-follows graph over numbers for its events and
// objects: what the discovery builds, and what the graph with every id and
// the short answer of counts are written from (round MT: with 111,000 events
// the graph of ids took 4 s to build and 167 MB to send, of which the app
// shows counts).
#pragma once

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <functional>
#include <map>
#include <numeric>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <vector>

#include "minera/ocel.hpp"
#include "ocel_ids.hpp"
#include "parallel_parts.hpp"

namespace minera::ocdfg_index {

using Id = std::uint32_t;
using Pair = std::pair<Id, Id>;
using Triple = std::array<Id, 3>;
using Names = std::pair<std::string, std::string>;

template <class T>
void sort_unique(std::vector<T>& values) {
  if (!std::is_sorted(values.begin(), values.end())) std::sort(values.begin(), values.end());
  values.erase(std::unique(values.begin(), values.end()), values.end());
}

// Work of unequal size, done on several threads when it is much: each piece
// touches what no other one does. The error of the piece added first is the
// one thrown (round OH).
class Tasks {
 public:
  void add(std::size_t size, std::function<void()> run) {
    work_ += size;
    tasks_.emplace_back(size, std::move(run));
  }
  void run() {
    if (work_ < 40000) {
      for (const auto& task : tasks_) task.second();
      return;
    }
    std::vector<std::size_t> order(tasks_.size());
    std::iota(order.begin(), order.end(), std::size_t{0});
    std::stable_sort(order.begin(), order.end(),
                     [&](std::size_t a, std::size_t b) { return tasks_[a].first > tasks_[b].first; });
    std::vector<std::exception_ptr> failures(tasks_.size());
    detail::in_parallel_tasks(tasks_.size(), work_, 20000, [&](std::size_t i) {
      try {
        tasks_[order[i]].second();
      } catch (...) {
        failures[order[i]] = std::current_exception();
      }
    });
    for (const auto& failure : failures)
      if (failure) std::rethrow_exception(failure);
  }

 private:
  std::size_t work_ = 0;
  std::vector<std::pair<std::size_t, std::function<void()>>> tasks_;
};

struct ActivityMetric {
  std::vector<Id> events, objects;  // distinct, in the order of their ids
  std::vector<Pair> links;          // event and object, a row of the relations each
};

struct EdgeMetric {
  std::vector<Pair> couples;    // distinct
  std::vector<Id> objects;      // distinct
  std::vector<Triple> triples;  // distinct
  std::vector<double> couple_seconds, seconds;  // sorted
  std::size_t first_seen = 0;
};

struct Graph {
  // Numbers order as the ids' texts.
  std::vector<std::string_view> events, objects;
  std::vector<std::string> activities, object_types;
  std::map<std::string, ActivityMetric> activities_indep;
  std::map<std::string, std::map<std::string, ActivityMetric>> activities_ot, start_activities, end_activities;
  std::map<std::string, std::map<Names, EdgeMetric>> edges;
  bool performance_computed = false;
};

// The graph of a log whose events and objects carry their labels, without
// performance. `event_rows` gets each number's row in log.events.
inline Graph build(const Ocel& log, std::vector<Id>& event_rows) {
  Graph graph;
  const auto numbers = ocel_ids::relations_of(log);
  const auto& ids = *numbers;
  const auto kept_sequences = ocel_ids::sequences_of(log, ids);
  const auto& sequences = *kept_sequences;
  const auto numbered = [](const ocel_ids::PlaceTable& table, std::vector<std::string_view>& names) {
    const auto places = ocel_ids::by_id(table);
    std::vector<Id> number(places.size());
    names.reserve(places.size());
    for (Id i = 0; i < places.size(); ++i) {
      number[places[i]] = i;
      names.push_back(table.id(places[i]));
    }
    return number;
  };
  std::vector<Id> event_number, object_number;
  {
    Tasks tasks;
    tasks.add(ids.events.size(), [&] { event_number = numbered(ids.events, graph.events); });
    tasks.add(ids.objects.size(), [&] { object_number = numbered(ids.objects, graph.objects); });
    tasks.run();
  }
  event_rows.resize(event_number.size());
  for (std::size_t place = 0; place < event_number.size(); ++place)
    event_rows[event_number[place]] = ids.event_row[place];

  ocel_ids::PlaceTable activity_names, type_names;
  std::vector<Id> activity_of(ids.events.size()), type_of(ids.objects.size());
  std::vector<Id> row_activity(log.events.size());
  for (std::size_t row = 0; row < log.events.size(); ++row) row_activity[row] = activity_names.add(log.events[row].activity);
  for (const auto& object : log.objects) type_names.add(object.type);
  for (std::size_t place = 0; place < activity_of.size(); ++place) activity_of[place] = row_activity[ids.event_row[place]];
  for (std::size_t place = 0; place < type_of.size(); ++place)
    type_of[place] = type_names.find(log.objects[ids.object_row[place]].type);
  for (const auto place : ocel_ids::by_id(activity_names)) graph.activities.emplace_back(activity_names.id(place));
  for (const auto place : ocel_ids::by_id(type_names)) graph.object_types.emplace_back(type_names.id(place));
  const auto activities = activity_names.size();
  const auto activity_text = [&](Id activity) { return std::string(activity_names.id(activity)); };
  const auto type_text = [&](Id type) { return std::string(type_names.id(type)); };

  // A type's metrics by activity, entered in its map when first asked for.
  using Table = std::vector<std::vector<ActivityMetric*>>;
  const auto metric_of = [&](Table& table, auto& maps, Id type, Id activity) -> ActivityMetric& {
    auto& row = table[type];
    if (row.empty()) row.resize(activities);
    auto*& metric = row[activity];
    if (!metric) metric = &maps[type_text(type)][activity_text(activity)];
    return *metric;
  };
  const auto add = [](ActivityMetric& metric, Id event, Id object) {
    metric.events.push_back(event);
    metric.objects.push_back(object);
    metric.links.emplace_back(event, object);
  };
  // All types together, and each by itself.
  std::vector<ActivityMetric*> indep(activities);
  Table by_type(type_names.size());
  const auto rows = [&](const auto& each) {
    for (std::size_t i = 0; i < log.relations.size(); ++i)
      if (ids.listed(i))
        each(event_number[ids.event_of[i]], object_number[ids.object_of[i]], activity_of[ids.event_of[i]], type_of[ids.object_of[i]]);
  };
  Tasks associating;
  associating.add(log.relations.size(), [&] {
    rows([&](Id event, Id object, Id activity, Id) {
      auto*& metric = indep[activity];
      if (!metric) metric = &graph.activities_indep[activity_text(activity)];
      add(*metric, event, object);
    });
  });
  associating.add(log.relations.size(), [&] {
    rows([&](Id event, Id object, Id activity, Id type) {
      add(metric_of(by_type, graph.activities_ot, type, activity), event, object);
    });
  });
  associating.run();
  // Association lists retain the relation-row multiplicity and order.
  Tasks sorting;
  const auto normalize = [&sorting](auto& metrics) {
    for (auto& [activity, metric] : metrics) {
      sorting.add(metric.events.size(), [&events = metric.events] { sort_unique(events); });
      sorting.add(metric.objects.size(), [&objects = metric.objects] { sort_unique(objects); });
    }
  };
  normalize(graph.activities_indep);
  for (auto& [type, metrics] : graph.activities_ot) normalize(metrics);

  // Each type's objects by themselves, on several threads (round OL).
  struct TypeFlows {
    std::vector<Id> objects;  // places, by id
    std::size_t relations = 0;
    std::map<std::string, ActivityMetric> starts, ends;
    std::map<Names, EdgeMetric> edges;
  };
  std::vector<TypeFlows> flows(type_names.size());
  for (const auto place : ocel_ids::by_id(ids.objects)) {
    const auto relations = sequences.start[place + 1] - sequences.start[place];
    if (relations == 0) continue;
    auto& flow = flows[type_of[place]];
    flow.objects.push_back(place);
    flow.relations += relations;
  }
  const auto follow = [&](TypeFlows& flow) {
    std::vector<ActivityMetric*> starts(activities), ends(activities);
    // By source and target; a table where the activities are few.
    const bool few = activities <= 256;
    std::vector<EdgeMetric*> table(few ? activities * activities : 0);
    std::map<Pair, EdgeMetric*> sparse;
    for (const auto place : flow.objects) {
      const auto first = sequences.start[place], last = sequences.start[place + 1];
      const auto object = object_number[place];
      // Start and end activities take the object's first and last relation in
      // relation order, while the edges follow the event order; the two differ
      // only among events at one instant whose relations an OCEL SQLite file
      // lists in another order (round BZ, observed black-box).
      const auto [lowest, highest] = std::minmax_element(sequences.relation.begin() + first, sequences.relation.begin() + last);
      for (const auto& [relation, metrics, maps] :
           {std::tuple{*lowest, &starts, &flow.starts}, std::tuple{*highest, &ends, &flow.ends}}) {
        const auto event = ids.event_of[relation];
        auto*& metric = (*metrics)[activity_of[event]];
        if (!metric) metric = &(*maps)[activity_text(activity_of[event])];
        add(*metric, event_number[event], object);
      }
      for (auto i = first + 1; i < last; ++i) {
        const auto from = ids.event_of[sequences.relation[i - 1]], to = ids.event_of[sequences.relation[i]];
        const std::size_t order = std::size_t{ids.event_row[to]} * (log.relations.size() + 1) + sequences.relation[i];
        const Pair pair{activity_of[from], activity_of[to]};
        auto*& found = few ? table[pair.first * activities + pair.second] : sparse[pair];
        if (!found) {
          found = &flow.edges[{activity_text(pair.first), activity_text(pair.second)}];
          found->first_seen = order;
        }
        auto& edge = *found;
        edge.first_seen = std::min(edge.first_seen, order);
        edge.couples.emplace_back(event_number[from], event_number[to]);
        edge.objects.push_back(object);
        edge.triples.push_back({event_number[from], event_number[to], object});
      }
    }
  };
  Tasks following;
  for (auto& flow : flows) following.add(flow.relations, [&flow, &follow] { follow(flow); });
  following.run();
  for (Id type = 0; type < flows.size(); ++type) {
    if (flows[type].objects.empty()) continue;
    graph.start_activities.emplace(type_text(type), std::move(flows[type].starts));
    graph.end_activities.emplace(type_text(type), std::move(flows[type].ends));
    if (!flows[type].edges.empty()) graph.edges.emplace(type_text(type), std::move(flows[type].edges));
  }
  for (auto* maps : {&graph.start_activities, &graph.end_activities})
    for (auto& [type, metrics] : *maps) normalize(metrics);
  for (auto& [type, metrics] : graph.edges)
    for (auto& [pair, edge] : metrics) {
      sorting.add(edge.couples.size(), [&couples = edge.couples] { sort_unique(couples); });
      sorting.add(edge.objects.size(), [&objects = edge.objects] { sort_unique(objects); });
      sorting.add(edge.triples.size(), [&triples = edge.triples] { sort_unique(triples); });
    }
  sorting.run();
  return graph;
}

// The graph with every id.
inline OcdfgGraph with_ids(const Graph& graph) {
  OcdfgGraph result;
  result.activities = graph.activities;
  result.object_types = graph.object_types;
  result.performance_computed = graph.performance_computed;
  const auto texts = [](const std::vector<Id>& numbers, const std::vector<std::string_view>& ids) {
    std::vector<std::string> list;
    list.reserve(numbers.size());
    for (const auto number : numbers) list.emplace_back(ids[number]);
    return list;
  };
  const auto activity = [&](const ActivityMetric& metric) {
    OcdfgActivityMetric out;
    out.events = texts(metric.events, graph.events);
    out.unique_objects = texts(metric.objects, graph.objects);
    out.event_objects.reserve(metric.links.size());
    for (const auto& [event, object] : metric.links) out.event_objects.emplace_back(graph.events[event], graph.objects[object]);
    out.total_objects = out.event_objects;
    return out;
  };
  for (const auto& [name, metric] : graph.activities_indep) result.activities_indep.emplace(name, activity(metric));
  const auto nested = [&](const auto& maps, auto& target) {
    for (const auto& [type, metrics] : maps)
      for (const auto& [name, metric] : metrics) target[type].emplace(name, activity(metric));
  };
  nested(graph.activities_ot, result.activities_ot);
  nested(graph.start_activities, result.start_activities);
  nested(graph.end_activities, result.end_activities);
  for (const auto& [type, metrics] : graph.edges)
    for (const auto& [names, metric] : metrics) {
      auto& edge = result.edges[type][names];
      edge.event_couples.reserve(metric.couples.size());
      for (const auto& [from, to] : metric.couples) edge.event_couples.emplace_back(graph.events[from], graph.events[to]);
      edge.unique_objects = texts(metric.objects, graph.objects);
      edge.event_objects.reserve(metric.triples.size());
      for (const auto& [from, to, object] : metric.triples)
        edge.event_objects.emplace_back(graph.events[from], graph.events[to], graph.objects[object]);
      edge.total_objects = edge.event_objects;
      edge.performance_event_couples = metric.couple_seconds;
      edge.performance_total_objects = metric.seconds;
      // Keep the historic field as the total-object projection.
      edge.performance = metric.seconds;
    }
  return result;
}

// The numbers of a graph of ids, for the ways of discovery that build one
// (selectors, working hours). `graph` has to outlive the result.
inline Graph of_ids(const OcdfgGraph& graph) {
  Graph result;
  result.activities = graph.activities;
  result.object_types = graph.object_types;
  result.performance_computed = graph.performance_computed;
  ocel_ids::PlaceTable events, objects;
  const auto activity = [&](const OcdfgActivityMetric& metric) {
    ActivityMetric out;
    for (const auto& event : metric.events) out.events.push_back(events.add(event));
    for (const auto& object : metric.unique_objects) out.objects.push_back(objects.add(object));
    for (const auto& [event, object] : metric.event_objects) out.links.emplace_back(events.add(event), objects.add(object));
    sort_unique(out.events);
    sort_unique(out.objects);
    return out;
  };
  for (const auto& [name, metric] : graph.activities_indep) result.activities_indep.emplace(name, activity(metric));
  const auto nested = [&](const auto& maps, auto& target) {
    for (const auto& [type, metrics] : maps)
      for (const auto& [name, metric] : metrics) target[type].emplace(name, activity(metric));
  };
  nested(graph.activities_ot, result.activities_ot);
  nested(graph.start_activities, result.start_activities);
  nested(graph.end_activities, result.end_activities);
  for (const auto& [type, metrics] : graph.edges)
    for (const auto& [names, metric] : metrics) {
      auto& edge = result.edges[type][names];
      for (const auto& [from, to] : metric.event_couples) edge.couples.emplace_back(events.add(from), events.add(to));
      for (const auto& object : metric.unique_objects) edge.objects.push_back(objects.add(object));
      for (const auto& [from, to, object] : metric.event_objects)
        edge.triples.push_back({events.add(from), events.add(to), objects.add(object)});
      edge.couple_seconds = metric.performance_event_couples;
      edge.seconds = metric.performance;
      sort_unique(edge.couples);
      sort_unique(edge.objects);
      sort_unique(edge.triples);
    }
  for (Id i = 0; i < events.size(); ++i) result.events.push_back(events.id(i));
  for (Id i = 0; i < objects.size(); ++i) result.objects.push_back(objects.id(i));
  return result;
}

}  // namespace minera::ocdfg_index
