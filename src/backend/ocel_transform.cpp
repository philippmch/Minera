#include "minera/ocel_transform.hpp"
#include "minera/timestamp.hpp"
#include "minera/xes_export.hpp"
#include "ocel_changing_values.hpp"
#include "ocel_frame_types.hpp"
#include "ocel_ids.hpp"
#include "ocel_related.hpp"
#include "pandas_to_datetime.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <functional>
#include <iomanip>
#include <iterator>
#include <limits>
#include <map>
#include <mutex>
#include <numeric>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace minera {
namespace {

using Id = std::uint32_t;
using Pair = std::pair<Id, Id>;

void write_json_string(std::ostringstream& out, const std::string& value) {
  out << '"';
  for (const unsigned char c : value) {
    switch (c) {
      case '"': out << "\\\""; break;
      case '\\': out << "\\\\"; break;
      case '\n': out << "\\n"; break;
      case '\r': out << "\\r"; break;
      case '\t': out << "\\t"; break;
      case '\b': out << "\\b"; break;
      case '\f': out << "\\f"; break;
      default:
        if (c < 0x20) {
          const char* hex = "0123456789abcdef";
          out << "\\u00" << hex[(c >> 4) & 0xf] << hex[c & 0xf];
        } else {
          out << static_cast<char>(c);
        }
        break;
    }
  }
  out << '"';
}

void write_json_value(std::ostringstream& out, const OcelValue& value) {
  if (std::holds_alternative<std::nullptr_t>(value)) {
    out << "null";
  } else if (const auto* boolean = std::get_if<bool>(&value)) {
    out << (*boolean ? "true" : "false");
  } else if (const auto* integer = std::get_if<std::int64_t>(&value)) {
    out << *integer;
  } else if (const auto* real = std::get_if<double>(&value)) {
    out.precision(17);
    out << *real;
  } else {
    write_json_string(out, std::get<std::string>(value));
  }
}

void write_json_attributes(std::ostringstream& out,
                           const std::vector<OcelAttribute>& attributes) {
  std::map<std::string, const OcelValue*> values;
  for (const auto& attribute : attributes) values[attribute.key] = &attribute.value;
  out << '{';
  bool first = true;
  for (const auto& [key, value] : values) {
    if (!first) out << ',';
    first = false;
    write_json_string(out, key);
    out << ':';
    write_json_value(out, *value);
  }
  out << '}';
}

std::string variant_name(OcelSplitVariant variant) {
  switch (variant) {
    case OcelSplitVariant::kConnectedComponents:
      return "CONNECTED_COMPONENTS";
    case OcelSplitVariant::kAncestorsDescendants:
      return "ANCESTORS_DESCENDANTS";
  }
  throw std::invalid_argument("unknown OCEL split variant");
}

// A log's relations over numbers. The objects' numbers order as their ids;
// an event id of the relations alone has a number too.
struct SplitSource {
  const Ocel& log;
  ocel_ids::PlaceTable events, object_places;
  std::vector<Id> object_number;          // by place
  std::vector<std::string_view> objects;  // ids by number
  std::vector<Id> row_event, row_object;  // by row of log.events, log.objects
  std::vector<Id> event_of, object_of;    // by relation; kNoPlace for an object the log does not list
  // What a part is cut out by besides, once for all of its parts (number_links).
  std::vector<Id> link_source, link_target, change_object;

  explicit SplitSource(const Ocel& source)
      : log(source), events(source.events.size()), object_places(source.objects.size()) {
    for (const auto& event : log.events) row_event.push_back(events.add(event.id));
    for (const auto& object : log.objects) row_object.push_back(object_places.add(object.id));
    object_number.resize(object_places.size());
    for (const auto place : ocel_ids::by_id(object_places)) {
      object_number[place] = static_cast<Id>(objects.size());
      objects.push_back(object_places.id(place));
    }
    for (auto& object : row_object) object = object_number[object];
    event_of.resize(log.relations.size());
    object_of.resize(log.relations.size());
    detail::in_parallel_parts(log.relations.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (std::size_t i = begin; i < end; ++i) {
        const auto& relation = log.relations[i];
        event_of[i] = i != begin && log.relations[i - 1].event_id == relation.event_id ? event_of[i - 1]
                                                                                       : events.find(relation.event_id);
        object_of[i] = object(relation.object_id);
      }
    });
    for (std::size_t i = 0; i < event_of.size(); ++i)
      if (event_of[i] == ocel_ids::kNoPlace) event_of[i] = events.add(log.relations[i].event_id);
  }
  void number_links() {
    link_source.resize(log.o2o.size());
    link_target.resize(log.o2o.size());
    detail::in_parallel_parts(log.o2o.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (std::size_t i = begin; i < end; ++i) {
        link_source[i] = object(log.o2o[i].source_id);
        link_target[i] = object(log.o2o[i].target_id);
      }
    });
    change_object.resize(log.object_changes.size());
    detail::in_parallel_parts(log.object_changes.size(), 20'000, [&](std::size_t begin, std::size_t end) {
      for (std::size_t i = begin; i < end; ++i) change_object[i] = object(log.object_changes[i].object_id);
    });
  }
  [[nodiscard]] Id object(const std::string& id) const {
    const auto place = object_places.find(id);
    return place == ocel_ids::kNoPlace ? place : object_number[place];
  }
};

// The distinct pairs of a log's objects (left before right) that share an
// event, in order.
class DistinctPairs {
 public:
  void add(Id left, Id right) {
    if (pairs_.size() == compact_at_) {
      compact();
      compact_at_ = std::max(compact_at_, pairs_.size() * 2);
    }
    pairs_.emplace_back(left, right);
  }
  [[nodiscard]] std::vector<Pair> take() {
    compact();
    return std::move(pairs_);
  }

 private:
  void compact() {
    detail::sort_in_parallel(pairs_, std::less<Pair>{});
    pairs_.erase(std::unique(pairs_.begin(), pairs_.end()), pairs_.end());
  }
  std::vector<Pair> pairs_;
  std::size_t compact_at_ = std::size_t{1} << 22;
};

void sort_unique(std::vector<Id>& values) {
  std::sort(values.begin(), values.end());
  values.erase(std::unique(values.begin(), values.end()), values.end());
}

std::vector<Pair> interaction_edges(const SplitSource& source) {
  std::vector<std::vector<Id>> objects(source.events.size());
  for (std::size_t i = 0; i < source.event_of.size(); ++i)
    if (source.object_of[i] != ocel_ids::kNoPlace) objects[source.event_of[i]].push_back(source.object_of[i]);
  DistinctPairs pairs;
  for (auto& members : objects) {
    sort_unique(members);
    for (std::size_t left = 0; left < members.size(); ++left)
      for (std::size_t right = left + 1; right < members.size(); ++right) pairs.add(members[left], members[right]);
  }
  return pairs.take();
}

// The targets of each number, from pairs.
struct Neighbours {
  std::vector<std::size_t> start;
  std::vector<Id> target;
  Neighbours(std::size_t count, const std::vector<Pair>& pairs, bool forward, bool backward) : start(count + 1) {
    for (const auto& [from, to] : pairs) {
      if (forward) ++start[from + 1];
      if (backward) ++start[to + 1];
    }
    for (std::size_t i = 0; i < count; ++i) start[i + 1] += start[i];
    target.resize(start.back());
    auto next = start;
    for (const auto& [from, to] : pairs) {
      if (forward) target[next[from]++] = to;
      if (backward) target[next[to]++] = from;
    }
  }
  [[nodiscard]] std::size_t degree(Id number) const { return start[number + 1] - start[number]; }
  template <class Visit>
  void each(Id number, const Visit& visit) const {
    for (auto i = start[number]; i < start[number + 1]; ++i) visit(target[i]);
  }
};

// The rows of the log that the objects flagged in `selected` keep. With
// `rows`, at most that many events and objects with what belongs to them;
// `counts` gets how many there are. The source's links have to be numbered.
Ocel filter_objects(const SplitSource& source, const std::vector<char>& selected,
                    std::size_t rows = std::numeric_limits<std::size_t>::max(), OcelRowCounts* counts = nullptr) {
  const Ocel& log = source.log;
  Ocel result = ocel_ids::without_rows(log);
  OcelRowCounts count;
  const auto is_selected = [&](Id object) { return object != ocel_ids::kNoPlace && selected[object]; };
  for (std::size_t row = 0; row < log.objects.size(); ++row)
    if (selected[source.row_object[row]] && ++count.objects <= rows) result.objects.push_back(log.objects[row]);
  std::vector<char> related(source.events.size());
  for (std::size_t i = 0; i < source.object_of.size(); ++i)
    if (source.object_of[i] != ocel_ids::kNoPlace && selected[source.object_of[i]]) {
      related[source.event_of[i]] = 1;
      ++count.relations;
    }
  std::vector<char> shown;  // the events of the first rows
  if (rows != std::numeric_limits<std::size_t>::max()) shown.resize(source.events.size());
  for (std::size_t row = 0; row < log.events.size(); ++row)
    if (related[source.row_event[row]] && ++count.events <= rows) {
      result.events.push_back(log.events[row]);
      if (!shown.empty()) shown[source.row_event[row]] = 1;
    }
  if (shown.empty()) result.relations.reserve(count.relations);
  for (std::size_t i = 0; i < source.object_of.size(); ++i)
    if (source.object_of[i] != ocel_ids::kNoPlace && selected[source.object_of[i]] &&
        (shown.empty() || shown[source.event_of[i]]))
      result.relations.push_back(log.relations[i]);
  std::unordered_set<std::string_view> shown_objects;
  if (!shown.empty())
    for (const auto& object : result.objects) shown_objects.insert(object.id);
  for (std::size_t i = 0; i < log.o2o.size(); ++i) {
    if (!is_selected(source.link_source[i]) || !is_selected(source.link_target[i])) continue;
    const auto& relation = log.o2o[i];
    ++count.object_links;
    if (shown.empty() || (result.o2o.size() < rows && shown_objects.contains(relation.source_id)))
      result.o2o.push_back(relation);
  }
  const auto is_related = [&](const std::string& id, const std::vector<char>& flags) {
    const auto event = source.events.find(id);
    return event != ocel_ids::kNoPlace && flags[event];
  };
  for (const auto& relation : log.e2e) {
    const auto& flags = shown.empty() ? related : shown;
    if (is_related(relation.source_id, flags) && is_related(relation.target_id, flags)) result.e2e.push_back(relation);
  }
  for (std::size_t i = 0; i < log.object_changes.size(); ++i)
    if (is_selected(source.change_object[i]) && ++count.object_changes <= rows)
      result.object_changes.push_back(log.object_changes[i]);
  if (counts) *counts = count;
  return result;
}

// filter_objects for every member of a family of disjoint object sets in one
// pass over the log. Each returned Ocel equals filter_objects(log, set).
// `owner` names each object's set, kNoPlace for none.
std::vector<Ocel> filter_disjoint_objects(const SplitSource& source, const std::vector<Id>& owner,
                                          std::size_t sets) {
  const Ocel& log = source.log;
  std::vector<Ocel> result(sets);
  for (auto& set : result) set = ocel_ids::without_rows(log);
  const auto owner_of = [&](const std::string& id) {
    const auto object = source.object(id);
    return object == ocel_ids::kNoPlace ? object : owner[object];
  };
  for (std::size_t row = 0; row < log.objects.size(); ++row)
    if (const auto index = owner[source.row_object[row]]; index != ocel_ids::kNoPlace)
      result[index].objects.push_back(log.objects[row]);
  std::vector<std::vector<Id>> event_sets(source.events.size());  // in order
  for (std::size_t i = 0; i < source.object_of.size(); ++i) {
    if (source.object_of[i] == ocel_ids::kNoPlace) continue;
    const auto index = owner[source.object_of[i]];
    if (index == ocel_ids::kNoPlace) continue;
    result[index].relations.push_back(log.relations[i]);
    auto& indices = event_sets[source.event_of[i]];
    const auto at = std::lower_bound(indices.begin(), indices.end(), index);
    if (at == indices.end() || *at != index) indices.insert(at, index);
  }
  for (std::size_t row = 0; row < log.events.size(); ++row)
    for (const auto index : event_sets[source.row_event[row]]) result[index].events.push_back(log.events[row]);
  for (const auto& relation : log.o2o) {
    const auto index = owner_of(relation.source_id);
    if (index != ocel_ids::kNoPlace && index == owner_of(relation.target_id)) result[index].o2o.push_back(relation);
  }
  for (const auto& relation : log.e2e) {
    const auto from = source.events.find(relation.source_id), to = source.events.find(relation.target_id);
    if (from == ocel_ids::kNoPlace || to == ocel_ids::kNoPlace) continue;
    std::vector<Id> both;
    std::set_intersection(event_sets[from].begin(), event_sets[from].end(), event_sets[to].begin(),
                          event_sets[to].end(), std::back_inserter(both));
    for (const auto index : both) result[index].e2e.push_back(relation);
  }
  for (const auto& change : log.object_changes)
    if (const auto index = owner_of(change.object_id); index != ocel_ids::kNoPlace)
      result[index].object_changes.push_back(change);
  return result;
}

// Each object's component, in the order of the components' first objects;
// kNoPlace for an object that shares no event with another, or whose degree
// centrality is above the bound. Returns how many there are.
std::size_t connected_components(const SplitSource& source, const std::optional<double>& max_degree_centrality,
                                 std::vector<Id>& component) {
  const auto count = source.objects.size();
  const Neighbours adjacency(count, interaction_edges(source), true, true);
  std::vector<char> present(count);
  std::size_t nodes = 0;
  for (Id object = 0; object < count; ++object)
    if (adjacency.degree(object) != 0) {
      present[object] = 1;
      ++nodes;
    }
  if (max_degree_centrality) {
    const double denominator = nodes <= 1 ? 1.0 : static_cast<double>(nodes - 1);
    for (Id object = 0; object < count; ++object)
      if (present[object] && static_cast<double>(adjacency.degree(object)) / denominator > *max_degree_centrality)
        present[object] = 0;
  }
  component.assign(count, ocel_ids::kNoPlace);
  Id components = 0;
  std::vector<Id> stack;
  for (Id start = 0; start < count; ++start) {
    if (!present[start] || component[start] != ocel_ids::kNoPlace) continue;
    component[start] = components;
    stack.push_back(start);
    while (!stack.empty()) {
      const auto object = stack.back();
      stack.pop_back();
      adjacency.each(object, [&](Id next) {
        if (present[next] && component[next] == ocel_ids::kNoPlace) {
          component[next] = components;
          stack.push_back(next);
        }
      });
    }
    ++components;
  }
  return components;
}

struct StartOrder {
  bool related = false;
  bool known = false;
  double timestamp = 0.0;
};

std::vector<StartOrder> object_start_order(const SplitSource& source) {
  const Ocel& log = source.log;
  std::vector<StartOrder> times(source.events.size());
  for (std::size_t row = 0; row < log.events.size(); ++row) {
    const auto parsed = parse_timestamp(log.events[row].timestamp);
    auto& time = times[source.row_event[row]];  // the last row of a repeated id
    time.related = true;
    time.known = parsed.has_value() && std::isfinite(*parsed);
    time.timestamp = time.known ? *parsed : 0.0;
  }
  std::vector<StartOrder> result(source.objects.size());
  for (std::size_t i = 0; i < source.object_of.size(); ++i) {
    if (source.object_of[i] == ocel_ids::kNoPlace) continue;
    const auto& candidate = times[source.event_of[i]];
    if (!candidate.related) continue;  // an event the log does not list
    auto& first = result[source.object_of[i]];
    if (!first.related || (candidate.known && (!first.known || candidate.timestamp < first.timestamp))) first = candidate;
  }
  return result;
}

// The objects before and after each central object.
class AncestorsDescendants {
 public:
  AncestorsDescendants(const SplitSource& source, const std::string& object_type)
      : AncestorsDescendants(source, centers(source, object_type), directed_edges(source, object_type)) {}

  // Round FL: the objects of the type in the objects table's order (a row
  // each), as pm4py lists them and caps them at max_objs; native took them
  // in id order, so a capped split kept other objects and the parts came in
  // another order (observed black-box, fl t5/order.py: an OCEL CSV objects
  // file lists t3, t2, t0, t1).
  const std::vector<Id> center;

  // Flags the objects of the part around `object`.
  [[nodiscard]] std::vector<char> part(Id object) const {
    std::vector<char> selected(count_);
    std::vector<Id> stack;
    selected[object] = 1;
    for (const auto* graph : {&forward_, &backward_}) {
      stack.push_back(object);
      while (!stack.empty()) {
        const auto current = stack.back();
        stack.pop_back();
        graph->each(current, [&](Id next) {
          if (selected[next]) return;
          selected[next] = 1;
          stack.push_back(next);
        });
      }
    }
    return selected;
  }

 private:
  AncestorsDescendants(const SplitSource& source, std::vector<Id> centers, const std::vector<Pair>& edges)
      : center(std::move(centers)),
        count_(source.objects.size()),
        forward_(count_, edges, true, false),
        backward_(count_, edges, false, true) {}

  static std::vector<Id> centers(const SplitSource& source, const std::string& object_type) {
    std::vector<Id> result;
    for (std::size_t row = 0; row < source.log.objects.size(); ++row)
      if (source.log.objects[row].type == object_type) result.push_back(source.row_object[row]);
    return result;
  }

  static std::vector<Pair> directed_edges(const SplitSource& source, const std::string& object_type) {
    const auto starts = object_start_order(source);
    std::vector<char> central(source.objects.size());
    for (const auto object : centers(source, object_type)) central[object] = 1;
    std::vector<Pair> directed;
    for (const auto& [left, right] : interaction_edges(source)) {
      const auto &a = starts[left], &b = starts[right];
      if (!a.related || !b.related) continue;
      // The reference compares first timestamps only. Equal timestamps are a
      // tie (even across different events or relation rows) and are oriented
      // below: lexically smaller -> larger when the smaller endpoint has the
      // selected type, otherwise larger -> smaller when that one has it.
      // Round EG: an object whose events all have a NaT time (an OCEL 2.0
      // SQLite '' or NULL) starts at NaT, which compares neither before, after
      // nor equal to any start: such a pair gets no direction (observed
      // black-box).
      // Round EH: starts of None (Ocel::none_event_times) cannot be compared.
      if (source.log.none_event_times)
        throw std::invalid_argument(
            "TypeError: '<' not supported between instances of 'NoneType' and 'NoneType'");
      if (!a.known || !b.known) continue;
      if (a.timestamp < b.timestamp || (a.timestamp == b.timestamp && central[left])) directed.emplace_back(left, right);
      else if (b.timestamp < a.timestamp || central[right]) directed.emplace_back(right, left);
    }
    return directed;
  }

  std::size_t count_;
  Neighbours forward_, backward_;
};

struct EnrichmentIndex {
  explicit EnrichmentIndex(const Ocel& log) : source(log) {}
  SplitSource source;
  std::vector<std::vector<Id>> objects_of;  // by event row: its distinct objects
  std::vector<std::size_t> first, last;     // by object: its first and last event's row
};

constexpr auto kNoRow = std::numeric_limits<std::size_t>::max();

EnrichmentIndex make_enrichment_index(const Ocel& log,
                                      bool allow_empty_ids = false) {
  EnrichmentIndex result(log);
  const auto& source = result.source;
  // A repeated id has its first row's place.
  for (std::size_t row = 0; row < log.events.size(); ++row)
    if ((!allow_empty_ids && log.events[row].id.empty()) || source.row_event[row] != row)
      throw std::invalid_argument(
          "OCEL enrichment events require unique non-empty ids");
  std::vector<char> seen(source.objects.size());
  for (std::size_t row = 0; row < log.objects.size(); ++row)
    if ((!allow_empty_ids && log.objects[row].id.empty()) || std::exchange(seen[source.row_object[row]], 1))
      throw std::invalid_argument(
          "OCEL enrichment objects require unique non-empty ids");
  result.objects_of.resize(log.events.size());
  for (std::size_t i = 0; i < log.relations.size(); ++i) {
    if (source.event_of[i] >= log.events.size() || source.object_of[i] == ocel_ids::kNoPlace)
      throw std::invalid_argument(
          "OCEL enrichment relation references an unknown id");
    result.objects_of[source.event_of[i]].push_back(source.object_of[i]);
  }
  result.first.assign(source.objects.size(), kNoRow);
  result.last.assign(source.objects.size(), kNoRow);
  for (std::size_t row = 0; row < result.objects_of.size(); ++row) {
    sort_unique(result.objects_of[row]);
    for (const auto object : result.objects_of[row]) {
      if (result.first[object] == kNoRow) result.first[object] = row;
      result.last[object] = row;
    }
  }
  return result;
}

// Round EK: the reference graphs look the event's objects up, a KeyError for
// an event left without relations (observed black-box).
void require_related_events(const EnrichmentIndex& index, bool from_the_end = false) {
  const auto rows = index.objects_of.size();
  for (std::size_t i = 0; i < rows; ++i) {
    const auto row = from_the_end ? rows - 1 - i : i;
    if (index.objects_of[row].empty())
      throw std::out_of_range("KeyError: " + ocel_frame::python_str_repr(index.source.log.events[row].id));
  }
}

std::vector<Pair> enrichment_interaction_graph(const EnrichmentIndex& index) {
  DistinctPairs result;
  for (const auto& objects : index.objects_of)
    for (std::size_t left = 0; left < objects.size(); ++left)
      for (std::size_t right = left + 1; right < objects.size(); ++right)
        result.add(objects[left], objects[right]);
  return result.take();
}

// An object seen before an event to one the event is the first of.
std::vector<Pair> enrichment_descendants_graph(
    const EnrichmentIndex& index, bool require_event_relations = false) {
  if (require_event_relations) require_related_events(index);
  DistinctPairs result;
  for (std::size_t row = 0; row < index.objects_of.size(); ++row)
    for (const auto object : index.objects_of[row]) {
      if (index.first[object] == row) continue;
      for (const auto child : index.objects_of[row])
        if (index.first[child] == row) result.add(object, child);
    }
  return result.take();
}

// The pairs of the objects an event is the first (or the last) of.
std::vector<Pair> pairs_bounded_by_one_event(const EnrichmentIndex& index, const std::vector<std::size_t>& bound) {
  DistinctPairs result;
  std::vector<Id> bounded;
  for (std::size_t row = 0; row < index.objects_of.size(); ++row) {
    bounded.clear();
    for (const auto object : index.objects_of[row])
      if (bound[object] == row) bounded.push_back(object);
    for (std::size_t left = 0; left < bounded.size(); ++left)
      for (std::size_t right = left + 1; right < bounded.size(); ++right)
        result.add(bounded[left], bounded[right]);
  }
  return result.take();
}

std::vector<Pair> enrichment_cobirth_graph(
    const EnrichmentIndex& index, bool require_event_relations = false) {
  if (require_event_relations) require_related_events(index);
  return pairs_bounded_by_one_event(index, index.first);
}

std::vector<Pair> enrichment_codeath_graph(
    const EnrichmentIndex& index, bool require_event_relations = false) {
  if (require_event_relations) require_related_events(index, true);
  return pairs_bounded_by_one_event(index, index.last);
}

std::vector<Pair> enrichment_inheritance_graph(
    const EnrichmentIndex& index, bool require_event_relations = false) {
  // The direct public relation checks last occurrences first, so the first
  // missing relation group is reported in reverse event-table order.
  if (require_event_relations) require_related_events(index, true);
  DistinctPairs result;
  for (std::size_t row = 0; row < index.objects_of.size(); ++row)
    for (const auto source : index.objects_of[row]) {
      if (index.last[source] != row) continue;
      // Two objects of this one event alone would inherit both ways.
      for (const auto target : index.objects_of[row])
        if (source != target && index.first[target] == row && !(index.first[source] == row && index.last[target] == row))
          result.add(source, target);
    }
  return result.take();
}

// Each object's relations in relation order, which is the reference's: by
// time, events at one instant in the order of their relation rows (an OCEL
// SQLite file's event_object table can list them unlike the events; round
// BY). The first row is the creation, the last the termination, the rest
// other. Rows repeating one event and object share one qualifier: other when
// any of them is a middle row, else creation when one is the first row, else
// termination (round BZ, observed black-box on pm4py's enrichment).
// `set(row, text)` takes each relation row's qualifier.
template <class Set>
void lifecycle_qualifiers(const EnrichmentIndex& index, const Set& set) {
  const auto& source = index.source;
  const auto& log = source.log;
  std::vector<std::vector<std::size_t>> rows_by_object(source.objects.size());
  for (std::size_t row = 0; row < log.relations.size(); ++row) rows_by_object[source.object_of[row]].push_back(row);
  // Per event: whether a row is the first, a middle or the last row.
  struct Roles { bool first = false, middle = false; };
  std::vector<Roles> roles(source.events.size());
  for (const auto& rows : rows_by_object) {
    for (const auto row : rows) roles[source.event_of[row]] = {};
    for (std::size_t offset = 0; offset < rows.size(); ++offset) {
      auto& role = roles[source.event_of[rows[offset]]];
      if (offset == 0) role.first = true;
      else if (offset + 1 != rows.size()) role.middle = true;
    }
    for (const auto row : rows) {
      const auto& role = roles[source.event_of[row]];
      set(row, role.middle ? "other" : role.first ? "creation" : "termination");
    }
  }
}

const char* enrichment_graph_name(OcelEnrichmentGraph graph) {
  switch (graph) {
    case OcelEnrichmentGraph::kInteraction: return "object_interaction_graph";
    case OcelEnrichmentGraph::kDescendants: return "object_descendants_graph";
    case OcelEnrichmentGraph::kInheritance: return "object_inheritance_graph";
    case OcelEnrichmentGraph::kCobirth: return "object_cobirth_graph";
    case OcelEnrichmentGraph::kCodeath: return "object_codeath_graph";
  }
  throw std::invalid_argument("unknown OCEL enrichment graph");
}

}  // namespace

namespace {
// Reference OCEL 2.0 computation (ocel20_computation.apply): interaction is
// emitted in both orientations, descendants/cobirth/codeath once in graph
// orientation, and the inheritance label carries the descendants edges (a
// reference quirk). Computed triples are deduplicated among themselves only
// and appended after the untouched original O2O rows.
// `take(source, target, name)` gets each of them, in order; answers how many there are.
template <typename Includes, typename Take>
std::size_t computed_o2o(const EnrichmentIndex& index,
                         const Includes& includes,
                         bool require_event_relations, const Take& take) {
  // Source, target and the graph's name, whose order is this list's.
  static constexpr std::array<OcelEnrichmentGraph, 5> kByName = {
      OcelEnrichmentGraph::kCobirth, OcelEnrichmentGraph::kCodeath, OcelEnrichmentGraph::kDescendants,
      OcelEnrichmentGraph::kInheritance, OcelEnrichmentGraph::kInteraction};
  std::vector<std::tuple<Id, Id, unsigned char>> computed;
  const auto add = [&](const std::vector<Pair>& edges,
                       OcelEnrichmentGraph graph, bool symmetric = false) {
    const auto name = static_cast<unsigned char>(std::find(kByName.begin(), kByName.end(), graph) - kByName.begin());
    computed.reserve(computed.size() + edges.size() * (symmetric ? 2 : 1));
    for (const auto& [source, target] : edges) {
      computed.emplace_back(source, target, name);
      if (symmetric) computed.emplace_back(target, source, name);
    }
  };
  // Fixed dispatch order also preserves the captured first missing-event
  // diagnostic when several selected graph computations would fail.
  if (includes(OcelEnrichmentGraph::kInteraction))
    add(enrichment_interaction_graph(index), OcelEnrichmentGraph::kInteraction,
        true);
  // Both labels use one descendants computation, made where the first of
  // them needs it (the computation is deterministic and has no side effects).
  std::optional<std::vector<Pair>> descendants;
  const auto descendants_graph = [&]() -> const std::vector<Pair>& {
    if (!descendants) descendants = enrichment_descendants_graph(index, require_event_relations);
    return *descendants;
  };
  if (includes(OcelEnrichmentGraph::kDescendants))
    add(descendants_graph(), OcelEnrichmentGraph::kDescendants);
  // The captured OCEL20 composite labels descendants as inheritance.
  // This is specific to the composite; the direct inheritance API retains
  // its independent lifetime relation and reverse-order error contract.
  if (includes(OcelEnrichmentGraph::kInheritance))
    add(descendants_graph(), OcelEnrichmentGraph::kInheritance);
  if (includes(OcelEnrichmentGraph::kCobirth))
    add(enrichment_cobirth_graph(index, require_event_relations),
        OcelEnrichmentGraph::kCobirth);
  if (includes(OcelEnrichmentGraph::kCodeath))
    add(enrichment_codeath_graph(index, require_event_relations),
        OcelEnrichmentGraph::kCodeath);
  detail::sort_in_parallel(computed, std::less<>{});
  for (const auto& [source, target, name] : computed) take(source, target, enrichment_graph_name(kByName[name]), computed.size());
  return computed.size();
}

template <typename Includes>
void append_reference_o2o(Ocel& result, const EnrichmentIndex& index,
                          const Includes& includes,
                          bool require_event_relations) {
  const auto& ids = index.source.objects;
  const auto before = result.o2o.size();
  const auto computed = computed_o2o(index, includes, require_event_relations, [&](Id source, Id target, const char* name, std::size_t count) {
    if (result.o2o.size() == before) result.o2o.reserve(before + count);
    result.o2o.push_back({std::string(ids[source]), std::string(ids[target]), name});
  });
  // Round EY: the computed links' texts make the O2O qualifier column str
  // (object next to typed links); without a computed link it keeps its
  // dtype (observed black-box, probe ey p/e3b.py).
  if (computed != 0) result.o2o_qualifier_dtype = OcelQualifierKind::kStr;
}

// The graphs an enrichment adds. An event without relations (a CSV import or a
// classic JSON keeps it) fails the descendants, inheritance, cobirth and
// codeath graphs as the object graph routes do (round EF; the reference raises
// KeyError on it).
bool enrichment_includes(const OcelEnrichmentOptions& options, OcelEnrichmentGraph graph) {
  switch (graph) {
    case OcelEnrichmentGraph::kInteraction: return options.include_interaction;
    case OcelEnrichmentGraph::kDescendants: return options.include_descendants;
    case OcelEnrichmentGraph::kInheritance: return options.include_inheritance;
    case OcelEnrichmentGraph::kCobirth: return options.include_cobirth;
    case OcelEnrichmentGraph::kCodeath: return options.include_codeath;
  }
  return false;
}

EnrichmentIndex enrichment_index_for(const Ocel& log, const OcelEnrichmentOptions& options) {
  // Round DV: both reference enrichments group the relations by event id
  // first (a degenerate relations frame raises, black-box).
  if (options.include_interaction || options.include_descendants || options.include_inheritance ||
      options.include_cobirth || options.include_codeath || options.include_lifecycle_qualifiers)
    require_ocel_relation_column(log, "ocel:eid");
  return make_enrichment_index(log);
}

// Whether the lifecycle enrichment can write its texts.
void require_lifecycle_input(const Ocel& log) {
  // Round DT: a reference read without relations has float64 relation
  // columns, and the lifecycle enrichment adds a qualifier text to them.
  if (log.relations.empty() && log.untyped_relations)
    throw std::invalid_argument(
        "UFuncTypeError: ufunc 'add' did not contain a loop with signature matching types (dtype('float64'), "
        "dtype('<U2')) -> None");
}
}  // namespace

Ocel enrich_ocel(const Ocel& log, const OcelEnrichmentOptions& options) {
  const auto index = enrichment_index_for(log, options);
  Ocel result = log;
  // O2O rows follow pm4py.ocel_o2o_enrichment, including its quirks.
  append_reference_o2o(result, index, [&](OcelEnrichmentGraph graph) { return enrichment_includes(options, graph); }, true);
  if (options.include_lifecycle_qualifiers) {
    require_lifecycle_input(log);
    lifecycle_qualifiers(index, [&](std::size_t row, const char* text) {
      result.relations[row].qualifier = text;
      result.relations[row].qualifier_kind = OcelQualifierKind::kStr;
    });
    // Round EY: the lifecycle texts leave a str qualifier column, and a
    // frame without rows a float64 one (write_ocel2_sqlite declares it
    // REAL; observed black-box, probe ey p/e3b.py).
    result.relation_qualifier_dtype =
        result.relations.empty() ? OcelQualifierKind::kFloat : OcelQualifierKind::kStr;
  }
  return result;
}

Ocel preview_ocel_enrichment(const Ocel& log, const OcelEnrichmentOptions& options, std::size_t rows, OcelRowCounts& counts) {
  const auto index = enrichment_index_for(log, options);
  Ocel result = ocel_first_rows(log, rows);
  counts = ocel_row_counts(log);
  std::vector<char> shown(index.source.objects.size());
  for (std::size_t row = 0; row < result.objects.size(); ++row) shown[index.source.row_object[row]] = 1;
  const auto& ids = index.source.objects;
  const auto computed = computed_o2o(
      index, [&](OcelEnrichmentGraph graph) { return enrichment_includes(options, graph); }, true,
      [&](Id source, Id target, const char* name, std::size_t) {
        if (result.o2o.size() < rows && shown[source])
          result.o2o.push_back({std::string(ids[source]), std::string(ids[target]), name});
      });
  counts.object_links += computed;
  if (computed != 0) result.o2o_qualifier_dtype = OcelQualifierKind::kStr;
  if (options.include_lifecycle_qualifiers) {
    require_lifecycle_input(log);
    // The relations of the first events, which are the first events' rows.
    std::vector<std::uint32_t> position(log.relations.size(), ocel_ids::kNoPlace);
    std::uint32_t next = 0;
    for (std::size_t row = 0; row < log.relations.size(); ++row)
      if (index.source.event_of[row] < result.events.size()) position[row] = next++;
    lifecycle_qualifiers(index, [&](std::size_t row, const char* text) {
      if (position[row] == ocel_ids::kNoPlace) return;
      result.relations[position[row]].qualifier = text;
      result.relations[position[row]].qualifier_kind = OcelQualifierKind::kStr;
    });
    result.relation_qualifier_dtype = log.relations.empty() ? OcelQualifierKind::kFloat : OcelQualifierKind::kStr;
  }
  return result;
}

Ocel compute_ocel20(
    const Ocel& log,
    const std::optional<std::vector<std::string>>& included_graphs) {
  Ocel result = log;
  const auto includes = [&](OcelEnrichmentGraph graph) {
    return !included_graphs ||
        std::find(included_graphs->begin(), included_graphs->end(),
                  enrichment_graph_name(graph)) != included_graphs->end();
  };
  // Unknown/empty selections do not invoke an unselected graph's validation.
  if (!includes(OcelEnrichmentGraph::kInteraction) &&
      !includes(OcelEnrichmentGraph::kDescendants) &&
      !includes(OcelEnrichmentGraph::kInheritance) &&
      !includes(OcelEnrichmentGraph::kCobirth) &&
      !includes(OcelEnrichmentGraph::kCodeath)) return result;
  const auto index = make_enrichment_index(log, true);
  // Deduplicate only this computation, never the original O2O prefix. A
  // subsequent call intentionally appends another copy of computed triples.
  append_reference_o2o(result, index, includes, true);
  return result;
}

std::string serialize_ocel_enrichment_json(const Ocel& log,
                                           const OcelEnrichmentOptions& options) {
  std::ostringstream out;
  out << "{\"family\":\"OCEL_ENRICHMENT\",\"variant\":\"CLASSIC\",\"graphs\":[";
  bool first = true;
  const auto add = [&](OcelEnrichmentGraph graph, bool enabled) {
    if (!enabled) return;
    if (!first) out << ',';
    first = false;
    write_json_string(out, enrichment_graph_name(graph));
  };
  add(OcelEnrichmentGraph::kInteraction, options.include_interaction);
  add(OcelEnrichmentGraph::kDescendants, options.include_descendants);
  add(OcelEnrichmentGraph::kInheritance, options.include_inheritance);
  add(OcelEnrichmentGraph::kCobirth, options.include_cobirth);
  add(OcelEnrichmentGraph::kCodeath, options.include_codeath);
  out << "],\"lifecycle_qualifiers\":"
      << (options.include_lifecycle_qualifiers ? "true" : "false")
      << ",\"log\":" << serialize_ocel_json(log) << '}';
  return out.str();
}

OcelObjectGraph discover_ocel_object_graph(const Ocel& log,
                                           OcelEnrichmentGraph graph) {
  // Round DV: every reference object graph reads the relations' event id
  // first (black-box).
  require_ocel_relation_column(log, "ocel:eid");
  // Every direct relation treats literal strings, including empty strings,
  // as identities. Enrichment keeps its previous validation policy.
  const bool literal_ids = graph == OcelEnrichmentGraph::kInteraction ||
      graph == OcelEnrichmentGraph::kDescendants ||
      graph == OcelEnrichmentGraph::kInheritance ||
      graph == OcelEnrichmentGraph::kCobirth ||
      graph == OcelEnrichmentGraph::kCodeath;
  const auto index = make_enrichment_index(log, literal_ids);
  OcelObjectGraph result;
  result.graph = graph;
  result.object_ids.reserve(log.objects.size());
  for (const auto& object : log.objects) result.object_ids.push_back(object.id);
  std::sort(result.object_ids.begin(), result.object_ids.end());
  result.object_ids.erase(
      std::unique(result.object_ids.begin(), result.object_ids.end()),
      result.object_ids.end());

  std::vector<Pair> edges;
  switch (graph) {
    case OcelEnrichmentGraph::kInteraction:
      edges = enrichment_interaction_graph(index);
      break;
    case OcelEnrichmentGraph::kDescendants:
      edges = enrichment_descendants_graph(index, true);
      break;
    case OcelEnrichmentGraph::kInheritance:
      edges = enrichment_inheritance_graph(index, true);
      break;
    case OcelEnrichmentGraph::kCobirth:
      edges = enrichment_cobirth_graph(index, true);
      break;
    case OcelEnrichmentGraph::kCodeath:
      edges = enrichment_codeath_graph(index, true);
      break;
    default:
      throw std::invalid_argument("unknown OCEL object graph");
  }
  result.edges.reserve(edges.size());
  for (const auto& [source, target] : edges)
    result.edges.emplace_back(index.source.objects[source], index.source.objects[target]);
  return result;
}

std::string serialize_ocel_object_graph_json(const OcelObjectGraph& graph) {
  std::ostringstream out;
  out << "{\"family\":\"OCEL_OBJECT_GRAPH\",\"variant\":";
  write_json_string(out, enrichment_graph_name(graph.graph));
  out << ",\"object_ids\":[";
  for (std::size_t index = 0; index < graph.object_ids.size(); ++index) {
    if (index != 0) out << ',';
    write_json_string(out, graph.object_ids[index]);
  }
  out << "],\"edges\":[";
  for (std::size_t index = 0; index < graph.edges.size(); ++index) {
    if (index != 0) out << ',';
    out << '[';
    write_json_string(out, graph.edges[index].first);
    out << ',';
    write_json_string(out, graph.edges[index].second);
    out << ']';
  }
  out << "]}";
  return out.str();
}

OcelHeterogeneousGraph discover_ocel_heterogeneous_graph(
    const Ocel& log, const OcelHeterogeneousGraphOptions& options) {
  // Round EP: pm4py selects the relations' event and object ids, which a
  // degenerate relations frame lacks (observed black-box, bank b58: an OCEL
  // CSV whose rows name no object; the two names come in a set's order,
  // which follows the hash seed: declared).
  if (ocel_relations_frame_degenerate(log))
    throw std::invalid_argument("KeyError: \"['ocel:eid', 'ocel:oid'] not in index\"");
  OcelHeterogeneousGraph result;
  result.include_df = options.include_df;
  result.include_object_changes = options.include_object_changes;
  result.nodes.reserve(log.events.size() + log.objects.size() +
                       (options.include_object_changes
                            ? log.object_changes.size()
                            : 0));
  std::map<std::string, std::size_t> node_indices;
  const auto add_node = [&](OcelGraphNode node) {
    const auto [it, inserted] =
        node_indices.emplace(node.id, result.nodes.size());
    if (inserted) {
      result.nodes.push_back(std::move(node));
    } else {
      // Graph node identifiers are keys: preserve first insertion position
      // while letting later records update the node payload.
      result.nodes[it->second] = std::move(node);
    }
  };

  for (const auto& event : log.events) {
    OcelGraphNode node;
    node.id = event.id;
    node.type = "EVENT";
    node.activity = event.activity;
    node.timestamp = event.timestamp;
    node.attributes = event.attributes;
    add_node(std::move(node));
  }
  for (const auto& object : log.objects) {
    OcelGraphNode node;
    node.id = object.id;
    node.type = "OBJECT";
    node.object_type = object.type;
    node.attributes = object.attributes;
    add_node(std::move(node));
  }
  if (options.include_object_changes) {
    for (std::size_t index = 0; index < log.object_changes.size(); ++index) {
      const auto& change = log.object_changes[index];
      OcelGraphNode node;
      node.id = "@@change##" + std::to_string(index);
      node.type = "CHANGE";
      node.object_id = change.object_id;
      node.object_type = change.object_type;
      node.timestamp = change.timestamp;
      node.field = change.field;
      node.value = change.value;
      add_node(std::move(node));
    }
  }

  result.edges.reserve(log.relations.size() + log.o2o.size() +
                       (options.include_df ? log.relations.size() : 0) +
                       (options.include_object_changes
                            ? log.object_changes.size()
                            : 0));
  for (const auto& relation : log.relations) {
    result.edges.push_back(
        {relation.event_id, relation.object_id, "E2O", relation.qualifier, {}, relation.qualifier_kind});
  }
  for (const auto& relation : log.o2o) {
    result.edges.push_back(
        {relation.source_id, relation.target_id, "O2O", relation.qualifier, {}, relation.qualifier_kind});
  }
  if (options.include_df) {
    // Keep the first-seen object order, while retaining every relation's
    // order within its object stream (including repeated event references).
    std::vector<std::string> object_order;
    std::map<std::string, std::vector<std::string>> event_streams;
    for (const auto& relation : log.relations) {
      auto [stream, inserted] = event_streams.try_emplace(relation.object_id);
      if (inserted) object_order.push_back(relation.object_id);
      stream->second.push_back(relation.event_id);
    }
    for (const auto& object_id : object_order) {
      const auto& stream = event_streams.at(object_id);
      for (std::size_t index = 1; index < stream.size(); ++index) {
        result.edges.push_back(
            {stream[index - 1], stream[index], "DF", {}, object_id});
      }
    }
  }
  if (options.include_object_changes) {
    for (std::size_t index = 0; index < log.object_changes.size(); ++index) {
      result.edges.push_back({"@@change##" + std::to_string(index),
                              log.object_changes[index].object_id, "CHANGE", {}, {}});
    }
  }
  return result;
}

std::string serialize_ocel_heterogeneous_graph_json(
    const OcelHeterogeneousGraph& graph) {
  std::ostringstream out;
  out << "{\"family\":\"OCEL_GRAPH\",\"variant\":\"HETEROGENEOUS\""
      << ",\"include_df\":" << (graph.include_df ? "true" : "false")
      << ",\"include_object_changes\":"
      << (graph.include_object_changes ? "true" : "false") << ",\"nodes\":[";
  for (std::size_t index = 0; index < graph.nodes.size(); ++index) {
    if (index != 0) out << ',';
    const auto& node = graph.nodes[index];
    out << "{\"id\":";
    write_json_string(out, node.id);
    out << ",\"type\":";
    write_json_string(out, node.type);
    if (node.type == "EVENT") {
      out << ",\"activity\":";
      write_json_string(out, node.activity);
      out << ",\"timestamp\":";
      write_json_string(out, node.timestamp);
      out << ",\"attributes\":";
      write_json_attributes(out, node.attributes);
    } else if (node.type == "OBJECT") {
      out << ",\"object_type\":";
      write_json_string(out, node.object_type);
      out << ",\"attributes\":";
      write_json_attributes(out, node.attributes);
    } else if (node.type == "CHANGE") {
      out << ",\"object_id\":";
      write_json_string(out, node.object_id);
      out << ",\"object_type\":";
      write_json_string(out, node.object_type);
      out << ",\"timestamp\":";
      write_json_string(out, node.timestamp);
      out << ",\"field\":";
      write_json_string(out, node.field);
      out << ",\"value\":";
      if (node.value) {
        write_json_value(out, *node.value);
      } else {
        out << "null";
      }
    }
    out << '}';
  }
  out << "],\"edges\":[";
  for (std::size_t index = 0; index < graph.edges.size(); ++index) {
    if (index != 0) out << ',';
    const auto& edge = graph.edges[index];
    out << "{\"source\":";
    write_json_string(out, edge.source);
    out << ",\"target\":";
    write_json_string(out, edge.target);
    out << ",\"type\":";
    write_json_string(out, edge.type);
    if (edge.type == "E2O" || edge.type == "O2O") {
      out << ",\"qualifier\":";
      // Round EW: an int or float qualifier (OcelQualifierKind) is the
      // number pm4py's graph carries.
      // Round EX: a bool one a JSON bool.
      if (edge.qualifier_kind == OcelQualifierKind::kBool) out << (edge.qualifier == "True" ? "true" : "false");
      else if (edge.qualifier_kind != OcelQualifierKind::kStr) out << edge.qualifier;
      else write_json_string(out, edge.qualifier);
    } else if (edge.type == "DF") {
      out << ",\"object\":";
      write_json_string(out, edge.object);
    }
    out << '}';
  }
  out << "]}";
  return out.str();
}

namespace {

// Round OI: the flattening as traces made one by one: `take(count, events, make)` gets their number, `events(t)`, how
// many events the t-th has, and `make(t)`, the trace, which any thread may ask for. The whole flattened log of 233,000
// items takes more memory than the log it is made from, so whoever writes it as text asks for a few traces at a time.
// No template: MSVC did not find OcelEvent's members in the lambdas of one (error C2039).
using EventsOfTrace = std::function<std::size_t(std::size_t)>;
using MakeTrace = std::function<Trace(std::size_t)>;
using TakeTraces = std::function<void(std::size_t, const EventsOfTrace&, const MakeTrace&)>;
void flatten_traces(const Ocel& log, const OcelFlattenOptions& options, const TakeTraces& take) {
  const auto all_whitespace = [](std::string_view value) {
    return !value.empty() && std::all_of(
        value.begin(), value.end(), [](unsigned char character) {
          return std::isspace(character) != 0;
        });
  };
  if (options.object_type.empty() || all_whitespace(options.object_type))
    throw std::invalid_argument(
        "OCEL flatten requires a non-empty object type");

  const auto validate_selector = [&](std::string_view selector,
                                     std::string_view name) {
    if (all_whitespace(selector))
      throw std::invalid_argument("OCEL flatten " + std::string(name) +
                                  " selector must not be blank");
  };
  validate_selector(options.event_activity_attribute, "event activity");
  validate_selector(options.event_timestamp_attribute, "event timestamp");

  // Round EL: flattening reads a raw time column (OcelRawTime) of the
  // type's events with pd.to_datetime, which raises pandas' error on the
  // first value it cannot read (observed black-box; the values in log
  // order).
  if ((options.event_timestamp_attribute.empty() || options.event_timestamp_attribute == "ocel:timestamp") &&
      ocel_raw_event_times(log)) {
    namespace ptd = pandas_to_datetime;
    std::unordered_set<std::string_view> typed;
    for (const auto& object : log.objects)
      if (object.type == options.object_type) typed.insert(object.id);
    std::unordered_set<std::string_view> related;
    for (const auto& relation : log.relations)
      if (typed.count(relation.object_id)) related.insert(relation.event_id);
    std::vector<ptd::Cell> cells;
    for (const auto& event : log.events) {
      if (!related.count(event.id)) continue;
      ptd::Cell cell;
      try {
        switch (event.raw_time) {
          case OcelRawTime::kStr: cell.kind = ptd::Cell::Kind::kText; cell.text = event.timestamp; break;
          case OcelRawTime::kInt: cell.kind = ptd::Cell::Kind::kInteger; cell.integer = std::stoll(event.timestamp); break;
          case OcelRawTime::kFloat: cell.kind = ptd::Cell::Kind::kReal; cell.real = std::stod(event.timestamp); break;
          default: break;
        }
      } catch (const std::exception&) {
        cell = {};
      }
      cells.push_back(cell);
    }
    (void)ptd::to_datetime_utc_mixed(cells);
  }

  const auto refuse_ids = [](const auto& rows, const char* what) {
    ocel_ids::PlaceTable ids(rows.size());
    for (const auto& row : rows) {
      if (row.id.empty())
        throw std::invalid_argument(std::string("OCEL flatten ") + what + " require non-empty ids");
      const auto before = ids.size();
      if (ids.add(row.id) != before)
        throw std::invalid_argument(std::string("OCEL flatten ") + what + " require unique ids");
    }
  };
  refuse_ids(log.objects, "objects");
  refuse_ids(log.events, "events");

  // pm4py's readers keep no event and no object of a log without relations,
  // and its flattening then raises on the frames' column types: a log without
  // events cannot be read (the timestamp column is missing), one without
  // objects has no type column, and one without relations merges a str case
  // column with a float64 one (round DS, observed black-box through the OCEL
  // 1.0 and 2.0 JSON readers; a log whose relations miss the type flattens to
  // no trace).
  // Round DT: a file that lists no event fails at read (parse_ocel_json), one
  // that lists no object reads as an objects frame without columns, and a
  // relation-free one as a log without events and objects, which merges like
  // any log without relations.
  require_ocel_object_column(log, "ocel:type");
  // Round DV: a degenerate relations frame (an OCEL CSV import naming no
  // object, an empty playout) has no type to merge on.
  require_ocel_relation_column(log, "ocel:type");
  if (log.untyped_relations && log.events.empty() && !log.objects.empty())
    throw std::invalid_argument("KeyError: 'ocel:timestamp'");
  if (log.untyped_relations && log.objects.empty() && !log.events.empty())
    throw std::invalid_argument("KeyError: 'ocel:type'");
  if (log.untyped_relations && log.relations.empty())
    throw std::invalid_argument(
        "ValueError: You are trying to merge on str and float64 columns for key 'case:concept:name'. If you "
        "wish to proceed you should use pd.concat");

  // Keep relation rows rather than collapsing them: duplicate associations
  // are repeated event occurrences in the flattened log.
  // The tabular left join simply drops relation rows whose event is not
  // present in the event table. Parsed OCEL inputs reject such rows earlier;
  // native callers get the same projection behavior when constructing logs
  // directly.
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto kept_sequences = ocel_ids::sequences_of(log, ids);
  const auto& sequences = *kept_sequences;
  const auto event_row = [&](std::uint32_t relation) { return ids.event_row[ids.event_of[relation]]; };
  // The merge that defines the projection is left-driven by source events;
  // matching object rows follow object-table order, with relation order kept
  // for each object: the objects of the type in the order their first events
  // put them, and the place of each of their events in the whole.
  // Every id is listed once, so an object's place is its row.
  std::vector<std::uint32_t> cases;
  for (std::uint32_t object = 0; object < log.objects.size(); ++object)
    if (log.objects[object].type == options.object_type && sequences.start[object] != sequences.start[object + 1])
      cases.push_back(object);
  std::vector<std::size_t> next(log.events.size() + 1);
  for (const auto object : cases)
    for (auto i = sequences.start[object]; i < sequences.start[object + 1]; ++i) ++next[event_row(sequences.relation[i]) + 1];
  std::partial_sum(next.begin(), next.end(), next.begin());
  std::vector<std::size_t> input_order(sequences.relation.size());
  for (const auto object : cases)
    for (auto i = sequences.start[object]; i < sequences.start[object + 1]; ++i)
      input_order[i] = next[event_row(sequences.relation[i])]++;
  std::sort(cases.begin(), cases.end(), [&](std::uint32_t a, std::uint32_t b) {
    return input_order[sequences.start[a]] < input_order[sequences.start[b]];
  });

  // Round EJ: a value the reference reader holds as a timestamp (a declared
  // date, see ocel_frame::declared_date) is a datetime in pm4py's flattened
  // frame, which its XES exporter writes as <date> in isoformat, whether the
  // frame column is datetime64 or mixed (observed black-box).
  const auto convert_attribute = [](const OcelAttribute& source, bool declared_date = false)
      -> std::optional<EventAttribute> {
    if (std::holds_alternative<std::nullptr_t>(source.value)) return std::nullopt;
    if (declared_date)
      if (const auto* text = ocel_frame::date_value_text(source.value))
        return EventAttribute{source.key, ocel_frame::utc_timestamp_text(*text, 'T', "+00:00", true),
                              AttributeKind::kDate};
    if (const auto* value = std::get_if<bool>(&source.value))
      return EventAttribute{source.key, *value ? "true" : "false",
                            AttributeKind::kBoolean};
    if (const auto* value = std::get_if<std::int64_t>(&source.value))
      return EventAttribute{source.key, std::to_string(*value),
                            AttributeKind::kInt};
    if (const auto* value = std::get_if<double>(&source.value)) {
      // Round EF: a NaN cell is pandas' missing value, left out like a null
      // one; an infinity stays a float, printed as Python prints it.
      if (std::isnan(*value)) return std::nullopt;
      if (std::isinf(*value))
        return EventAttribute{source.key, *value < 0 ? "-inf" : "inf",
                              AttributeKind::kFloat};
      // Round RG: as few digits as read back to the same number: a price of
      // 644.48 stood as 644.48000000000002 in the log its orders open as.
      char written[40];
      for (int digits = std::numeric_limits<double>::digits10;
           digits <= std::numeric_limits<double>::max_digits10; ++digits) {
        *std::to_chars(written, written + sizeof(written) - 1, *value,
                       std::chars_format::general, digits).ptr = '\0';
        if (std::strtod(written, nullptr) == *value) break;
      }
      return EventAttribute{source.key, written, AttributeKind::kFloat};
    }
    return EventAttribute{source.key, std::get<std::string>(source.value),
                          AttributeKind::kString};
  };

  // Round FE: the selectors rename the flattened frame's columns as pm4py's
  // flattening does, rename(columns={activity: "concept:name", timestamp:
  // "time:timestamp"}) on the events frame merged with the "case:"-prefixed
  // objects frame (observed black-box, probe fe t1/flsel.py). Each column
  // keeps its cells: a selected attribute moves to concept:name or
  // time:timestamp (rows without it have none), the columns it does not
  // rename stay (ocel:activity, ocel:timestamp, ocel:eid), a name no column
  // has renames nothing, and the dict literal keeps one selector naming both
  // keys as time:timestamp. pm4py.write_xes prints concept:name as str() of
  // the cell and time:timestamp by the cell's type.
  const std::string activity_column =
      options.event_activity_attribute.empty() ? std::string("ocel:activity") : options.event_activity_attribute;
  const std::string time_column =
      options.event_timestamp_attribute.empty() ? std::string("ocel:timestamp") : options.event_timestamp_attribute;
  const auto renamed = [&](const std::string& column) -> std::string {
    if (column == time_column) return "time:timestamp";
    if (column == activity_column) return "concept:name";
    return column;
  };
  const auto event_columns = ocel_frame::event_frame(log, true);
  const auto object_columns = ocel_frame::object_frame(log, true);
  // write_xes checks the case id column, which a selector naming it renamed.
  if (renamed("case:concept:name") != "case:concept:name") {
    std::vector<std::string> columns = {"ocel:eid", "ocel:timestamp", "ocel:activity", "case:concept:name",
                                        "case:ocel:type"};
    for (const auto& name : event_columns.names())
      if (std::find(columns.begin(), columns.end(), name) == columns.end()) columns.push_back(name);
    for (const auto& name : object_columns.names())
      if (std::find(columns.begin(), columns.end(), "case:" + name) == columns.end()) columns.push_back("case:" + name);
    for (auto& column : columns) column = renamed(column);
    std::sort(columns.begin(), columns.end());
    std::string listed = "[";
    for (std::size_t index = 0; index < columns.size(); ++index)
      listed += (index ? ", " : "") + ocel_frame::python_str_repr(columns[index]);
    throw std::invalid_argument(
        "the specified case ID column is not contained in the dataframe. Available columns: " + listed + "]");
  }
  // The offset every event time shares when it is not zero: an OCEL CSV read
  // keeps such a column as datetime64[us, UTC+02:00], whose str() is the wall
  // clock with that offset (observed black-box: "2024-02-01 02:00:00+02:00"
  // as the activity of ocel:timestamp, round FE); the other readers hold UTC.
  const auto event_offset = [&]() -> std::optional<std::int32_t> {
    std::vector<std::string_view> texts;
    texts.reserve(log.events.size());
    for (const auto& event : log.events)
      if (event.raw_time == OcelRawTime::kNone) texts.emplace_back(event.timestamp);
    return ocel_frame::shared_nonzero_offset(texts);
  }();
  // str() of a frame cell: a datetime as pandas prints it (at `offset` when
  // the column holds one), an int of a float64 column as a float.
  const auto python_cell_text = [](const OcelValue& value, bool date, ocel_frame::Dtype dtype,
                                   std::optional<std::int32_t> offset = std::nullopt) {
    if (date)
      if (const auto* text = ocel_frame::date_value_text(value))
        return ocel_frame::offset_timestamp_text(*text, ' ', offset, std::nullopt);
    if (const auto* integer = std::get_if<std::int64_t>(&value); integer && dtype == ocel_frame::Dtype::kFloat64)
      return ocel_frame::float_repr(static_cast<double>(*integer));
    return ocel_frame::python_str(value);
  };
  // Places one cell of the merged row under its renamed column.
  const auto place = [&](Event& event, const std::string& column, const OcelValue& value, bool date,
                         ocel_frame::Dtype dtype, std::optional<EventAttribute> converted) {
    const auto name = renamed(column);
    if (name == "concept:name") {
      event.activity = python_cell_text(value, date, dtype, column == "ocel:timestamp" ? event_offset : std::nullopt);
      event.activity_state = FirstClassAttributeState::kPresent;
      return;
    }
    if (!converted) return;
    converted->key = name;
    event.attributes.push_back(std::move(*converted));
  };
  const auto date_attribute = [](const std::string& key, const std::string& text) {
    return EventAttribute{key, ocel_frame::utc_timestamp_text(text, 'T', "+00:00"), AttributeKind::kDate};
  };

  // Round PW: the object's changed values (see OcelFlattenOptions::values_over_time). A field that has one value all along
  // is the case's, also where only a change gives it; the others stand on the events, under a name no event attribute has.
  std::optional<ocel_values::Changes> changes;
  std::vector<char> changing;           // by field
  std::vector<std::string> value_names;  // by field: its name on the events
  if (options.values_over_time) {
    changes.emplace(log);
    changing = changes->changing(cases);
    const auto taken = [&](const std::string& name) {
      return name.starts_with("ocel:") || name == "concept:name" || name == "time:timestamp" || renamed(name) != name ||
             event_columns.names().end() != std::find(event_columns.names().begin(), event_columns.names().end(), name) ||
             std::find(value_names.begin(), value_names.end(), name) != value_names.end();
    };
    for (const auto& field : changes->fields()) {
      auto name = field;
      while (taken(name)) name = options.object_type + " " + name;
      value_names.push_back(std::move(name));
    }
  }
  const auto changing_field = [&](const std::string& key) {
    if (!changes) return false;
    for (std::size_t field = 0; field < changing.size(); ++field)
      if (changing[field] && changes->fields()[field] == key) return true;
    return false;
  };
  const auto declared_change_date = [&](const OcelObject& object, const std::string& key, bool text) {
    return !text && ocel_frame::declared_date(log.object_type_attributes, object.type, key);
  };
  // Round LM-C313: see OcelFlattenOptions::related_objects.
  std::optional<ocel_related::Columns> related;
  if (options.related_objects)
    related.emplace(log, ids, sequences, cases, options.object_type,
                    [&](const OcelObject& object, const OcelAttribute& attribute) {
                      return convert_attribute(attribute, declared_change_date(object, attribute.key, attribute.text));
                    },
                    [&](const std::string& name) {
                      const auto among = [&](const auto& names) { return std::find(names.begin(), names.end(), name) != names.end(); };
                      return name.starts_with("ocel:") || name.starts_with("concept:") || name.starts_with("time:") ||
                             among(event_columns.names()) || among(object_columns.names()) || among(value_names) ||
                             (changes && among(changes->fields()));
                    });

  const auto make_trace = [&](std::size_t row) {
    const auto* object = &log.objects[row];
    Trace trace;
    trace.case_id = object->id;
    // Trace attributes use the source object keys. The case id itself is
    // represented by Trace::case_id, so no object-id attribute is duplicated.
    // A column a selector renamed is an event cell instead (Round FE).
    if (renamed("case:ocel:type") == "case:ocel:type")
      trace.attributes.push_back(
          {"ocel:type", object->type, AttributeKind::kString});
    for (const auto& attribute : object->attributes) {
      if (renamed("case:" + attribute.key) != "case:" + attribute.key || changing_field(attribute.key)) continue;
      const auto converted = convert_attribute(
          attribute, !attribute.text && ocel_frame::declared_date(log.object_type_attributes, object->type, attribute.key));
      if (converted) trace.attributes.push_back(*converted);
    }
    if (changes)
      if (const auto [from, to] = changes->of(row); from != to) {
        const auto first = changes->first_values(row);
        for (std::size_t field = 0; field < first.size(); ++field) {
          if (changing[field] || (first[field] != nullptr && !ocel_values::missing(first[field]->value))) continue;
          const auto set = std::find_if(from, to, [&](const ocel_values::Step& step) {
            return step.field == field && !ocel_values::missing(step.change->value);
          });
          if (set == to) continue;
          const auto& key = changes->fields()[field];
          if (auto converted = convert_attribute({key, set->change->value},
                                                 declared_change_date(*object, key, set->change->text)))
            trace.attributes.push_back(std::move(*converted));
        }
      }
    return trace;
  };

  const auto events = [&](std::size_t t) -> std::size_t { return sequences.start[cases[t] + 1] - sequences.start[cases[t]]; };
  take(cases.size(), events, [&](std::size_t t) {
    const auto* object = &log.objects[cases[t]];
    const auto begin = sequences.start[cases[t]], end = sequences.start[cases[t] + 1];
    Trace trace = make_trace(cases[t]);
    if (related) related->add_to(trace, t);
    trace.events.reserve(end - begin);
    // The object's values at the event in hand, by field.
    std::vector<std::optional<EventAttribute>> values(changing.size());
    std::pair<const ocel_values::Step*, const ocel_values::Step*> steps{nullptr, nullptr};
    if (changes) {
      steps = changes->of(cases[t]);
      const auto first = changes->first_values(cases[t]);
      for (std::size_t field = 0; field < values.size(); ++field)
        if (changing[field] && first[field] != nullptr)
          values[field] = convert_attribute({value_names[field], first[field]->value},
                                            declared_change_date(*object, changes->fields()[field], first[field]->text));
    }
    for (auto i = begin; i < end; ++i) {
      const OcelEvent& source = log.events[event_row(sequences.relation[i])];
      const std::string& activity = source.activity;
      Event event;
      event.case_id = object->id;
      event.input_order = input_order[i];
      // The source event id is not represented by an Event field, so retain
      // it explicitly for round-tripping and downstream joins.
      place(event, "ocel:eid", OcelValue(source.id), false, ocel_frame::Dtype::kObject,
            EventAttribute{"ocel:eid", source.id, AttributeKind::kString});
      if (renamed("ocel:timestamp") == "time:timestamp") {
        event.timestamp = source.timestamp;
      } else if (!source.timestamp.empty()) {
        place(event, "ocel:timestamp", OcelValue(source.timestamp), true, ocel_frame::Dtype::kDatetime,
              date_attribute("ocel:timestamp", source.timestamp));
      }
      place(event, "ocel:activity", OcelValue(activity), false, ocel_frame::Dtype::kObject,
            EventAttribute{"ocel:activity", activity, AttributeKind::kString});
      for (const auto& attribute : source.attributes) {
        const bool date = !attribute.text && ocel_frame::declared_date(log.event_type_attributes, activity, attribute.key);
        auto converted = convert_attribute(attribute, date);
        if (!converted) continue;
        place(event, attribute.key, attribute.value, date, event_columns.dtype(attribute.key), std::move(converted));
      }
      // The objects frame's columns a selector renamed.
      if (renamed("case:ocel:type") != "case:ocel:type")
        place(event, "case:ocel:type", OcelValue(object->type), false, ocel_frame::Dtype::kObject,
              EventAttribute{"ocel:type", object->type, AttributeKind::kString});
      for (const auto& attribute : object->attributes) {
        const auto column = "case:" + attribute.key;
        if (renamed(column) == column) continue;
        const bool date = !attribute.text && ocel_frame::declared_date(log.object_type_attributes, object->type, attribute.key);
        auto converted = convert_attribute(attribute, date);
        if (!converted) continue;
        place(event, column, attribute.value, date, object_columns.dtype(attribute.key), std::move(converted));
      }
      if (steps.first != steps.second)
        if (const auto now = parse_timestamp_microseconds(source.timestamp))
          for (; steps.first != steps.second && steps.first->time <= *now; ++steps.first)
            if (const auto field = steps.first->field; changing[field])
              values[field] = convert_attribute({value_names[field], steps.first->change->value},
                                                declared_change_date(*object, changes->fields()[field], steps.first->change->text));
      for (const auto& value : values)
        if (value) event.attributes.push_back(*value);
      if (related) related->add_to(event, event_row(sequences.relation[i]));
      trace.events.push_back(std::move(event));
    }
    return trace;
  });
}

}  // namespace

EventLog flatten_ocel_to_event_log(const Ocel& log,
                                   const OcelFlattenOptions& options) {
  EventLog result;
  flatten_traces(log, options, [&](std::size_t count, const EventsOfTrace&, const MakeTrace& make) {
    result.traces.resize(count);
    detail::in_parallel_parts(count, 2'000, [&](std::size_t begin, std::size_t end) {
      for (auto t = begin; t < end; ++t) result.traces[t] = make(t);
    });
  });
  return result;
}

std::string flatten_ocel_to_xes(const Ocel& log, const OcelFlattenOptions& options, std::string_view name) {
  // What stands before and after the traces is the same whatever they are.
  const auto empty = to_xes(EventLog{}, name);
  constexpr std::string_view kEnd = "</log>\n";
  const auto head = empty.size() - kEnd.size();
  std::string text = empty.substr(0, head);
  flatten_traces(log, options, [&](std::size_t count, const EventsOfTrace& events, const MakeTrace& make) {
    // Part p is of the traces [bounds[p], bounds[p + 1]), of some 10,000 events.
    constexpr std::size_t kEvents = 10'000;
    std::vector<std::size_t> bounds{0};
    for (std::size_t t = 0, held = 0; t < count; ++t) {
      held += events(t);
      if (held < kEvents && t + 1 < count) continue;
      bounds.push_back(t + 1);
      held = 0;
    }
    const auto parts = bounds.size() - 1;
    std::vector<std::string> waiting(parts);  // written before the part ahead of them
    std::vector<bool> written(parts);
    std::size_t next = 0;
    std::mutex mutex;
    detail::in_parallel_tasks(parts, parts, 2, [&](std::size_t part) {
      EventLog traces;
      for (auto t = bounds[part]; t < bounds[part + 1]; ++t) {
        auto& trace = traces.traces.emplace_back(make(t));
        // Round EM: pm4py's flattened frame holds the times as datetime64[ns],
        // which pm4py.write_xes prints with their nanoseconds (a number read as
        // nanoseconds since the epoch keeps them; observed black-box). Round FE:
        // the events' time is set only where ocel:timestamp is time:timestamp.
        for (auto& event : trace.events)
          if (!event.timestamp_attribute && !event.timestamp.empty() && parse_timestamp(event.timestamp)) {
            EventAttribute time{"time:timestamp", event.timestamp, AttributeKind::kDate};
            time.typed_value = NativeDate{event.timestamp, NativeDateResolution::kNanosecond};
            event.timestamp_attribute = std::move(time);
          }
      }
      auto xes = to_xes(traces, name);
      traces = EventLog{};
      const std::lock_guard<std::mutex> lock(mutex);
      waiting[part] = std::move(xes);
      written[part] = true;
      for (; next < parts && written[next]; ++next) {
        const auto body = std::string_view(waiting[next]).substr(head);
        if (next == 0) text.reserve(text.size() + body.size() * (parts + parts / 16 + 1));
        text.append(body.substr(0, body.size() - kEnd.size()));
        waiting[next] = std::string();
      }
    });
  });
  text += kEnd;
  return text;
}

std::string changing_values_json(const Ocel& log) {
  const ocel_values::Changes changes(log);
  std::ostringstream out;
  out << '[';
  std::map<std::string, std::vector<std::uint32_t>> types;
  if (!changes.fields().empty())
    for (std::uint32_t row = 0; row < log.objects.size(); ++row) types[log.objects[row].type].push_back(row);
  bool first = true;
  for (const auto& [type, rows] : types) {
    struct Field {
      std::size_t objects = 0, changed = 0, changes = 0;  // with a value, with two or more of them, times a value gave way to another
      std::map<std::string, std::size_t> last;           // the values the objects end with
      bool many = false;                                 // more different ones than are of interest
    };
    std::vector<Field> fields(changes.fields().size());
    std::vector<std::size_t> times(fields.size());
    std::vector<const OcelValue*> now(fields.size());
    for (const auto row : rows) {
      const auto [from, to] = changes.of(row);
      const auto before = changes.first_values(row);
      for (std::size_t field = 0; field < now.size(); ++field) now[field] = before[field] ? &before[field]->value : nullptr;
      for (auto step = from; step != to; ++step) now[step->field] = &step->change->value;
      changes.each_other_value(row, [&](std::uint32_t field, const ocel_values::Step&) { ++times[field]; });
      for (std::size_t field = 0; field < fields.size(); ++field) {
        auto& about = fields[field];
        about.changes += times[field];
        about.changed += std::exchange(times[field], 0) != 0;
        if (now[field] == nullptr || ocel_values::missing(*now[field])) continue;
        ++about.objects;
        if (about.many) continue;
        ++about.last[ocel_values::shown(*now[field])];
        if (about.last.size() > 1'000) {
          about.many = true;
          about.last.clear();
        }
      }
    }
    for (std::size_t field = 0; field < fields.size(); ++field) {
      const auto& about = fields[field];
      if (about.changed == 0) continue;
      if (!std::exchange(first, false)) out << ',';
      out << "{\"object_type\":";
      write_json_string(out, type);
      out << ",\"attribute\":";
      write_json_string(out, changes.fields()[field]);
      out << ",\"objects\":" << about.objects << ",\"changed\":" << about.changed << ",\"changes\":" << about.changes
          << ",\"last_values\":[";
      std::vector<std::pair<std::string, std::size_t>> last(about.last.begin(), about.last.end());
      std::stable_sort(last.begin(), last.end(), [](const auto& a, const auto& b) { return a.second > b.second; });
      for (std::size_t i = 0; i < std::min<std::size_t>(3, last.size()); ++i) {
        out << (i ? ",[" : "[");
        write_json_string(out, last[i].first);
        out << ',' << last[i].second << ']';
      }
      out << "],\"different_last_values\":" << (about.many ? std::string("null") : std::to_string(about.last.size())) << '}';
    }
  }
  out << ']';
  return out.str();
}

EventLog flatten_ocel_to_event_log(const Ocel& log,
                                   std::string_view object_type) {
  OcelFlattenOptions options;
  options.object_type = std::string(object_type);
  return flatten_ocel_to_event_log(log, options);
}

namespace {
void validate_split_options(const OcelSplitOptions& options) {
  if (options.variant != OcelSplitVariant::kConnectedComponents &&
      options.variant != OcelSplitVariant::kAncestorsDescendants) {
    throw std::invalid_argument("unknown OCEL split variant");
  }
  if (options.max_degree_centrality &&
      (!std::isfinite(*options.max_degree_centrality) ||
       *options.max_degree_centrality < 0.0 ||
       *options.max_degree_centrality > 1.0)) {
    throw std::invalid_argument(
        "OCEL split max_degree_centrality must be in [0,1]");
  }
  if (options.max_objects == 0)
    throw std::invalid_argument("OCEL split max_objects must be positive");
}

// Round EZ: the parts' frames select the log's rows (see
// ocel_frame::hint_subset_rows).
void hint_parts(const Ocel& log, std::vector<Ocel>& parts) {
  std::vector<Ocel*> pointers;
  for (auto& part : parts) pointers.push_back(&part);
  ocel_frame::hint_subset_rows(log, pointers);
}

// The reference builds each component from its events, objects and
// relations only: no O2O rows and no object changes (round BY). Round
// EZ: so its O2O frame is float64 and its changes frame and globals are
// a new OCEL's (observed black-box, review-harness round-ez p/s1.py,
// q/ssw.py: write_ocel2_sqlite declares object_object REAL, the OCEL
// 1.0 writers print the default global scopes).
void keep_component_tables(Ocel& component) {
  component.o2o.clear();
  component.object_changes.clear();
  component.untyped_o2o = true;
  component.o2o_qualifier_dtype.reset();
  component.change_frame_hint = {};
  component.globals.clear();
  component.global_event_scope = false;
  component.global_object_scope = false;
}

void require_ancestors_descendants_input(const Ocel& log, const OcelSplitOptions& options) {
  if (options.object_type.empty())
    throw std::invalid_argument(
        "OCEL ancestors/descendants split requires object_type");
  require_ocel_relation_column(log, "ocel:eid");
  // Round FD: it groups the relations' times (a temporary column may drop
  // them).
  require_ocel_relation_column_kept(log, "ocel:timestamp", true);
}
}  // namespace

OcelSplitResult split_ocel(const Ocel& log, const OcelSplitOptions& options) {
  validate_split_options(options);
  OcelSplitResult result;
  result.variant = options.variant;
  if (options.variant == OcelSplitVariant::kConnectedComponents) {
    // Round DV: a degenerate relations frame (see
    // ocel_relations_frame_degenerate) fails on the event id.
    require_ocel_relation_column(log, "ocel:eid");
    SplitSource source(log);
    if (options.only_part) source.number_links();
    std::vector<Id> component;
    result.candidate_count = connected_components(source, options.max_degree_centrality, component);
    if (options.only_part) {
      std::vector<char> selected(component.size());
      for (std::size_t object = 0; object < component.size(); ++object) selected[object] = component[object] == *options.only_part;
      if (*options.only_part < result.candidate_count) result.logs.push_back(filter_objects(source, selected));
    } else {
      // Connected components are disjoint, so all of them are filtered in a
      // single pass instead of one full log scan per component.
      result.logs = filter_disjoint_objects(source, component, result.candidate_count);
    }
    hint_parts(log, result.logs);
    for (auto& part : result.logs) keep_component_tables(part);
  } else {
    require_ancestors_descendants_input(log, options);
    // Every object of the type is a candidate (each part holds at least its
    // own object); only the parts returned are walked (round LN).
    SplitSource source(log);
    source.number_links();
    const AncestorsDescendants parts(source, options.object_type);
    result.candidate_count = parts.center.size();
    const auto returned = std::min(options.max_objects, parts.center.size());
    for (std::size_t part = 0; part < returned; ++part) {
      if (options.only_part && *options.only_part != part) continue;
      const auto center = parts.center[part];
      result.central_objects.emplace_back(source.objects[center]);
      result.logs.push_back(filter_objects(source, parts.part(center)));
    }
    hint_parts(log, result.logs);
    result.truncated = result.logs.size() < result.candidate_count;
  }
  return result;
}

OcelRowCounts ocel_row_counts(const Ocel& log) {
  return {log.events.size(), log.objects.size(), log.relations.size(), log.o2o.size(), log.object_changes.size()};
}

Ocel ocel_first_rows(const Ocel& log, std::size_t rows) {
  Ocel result = ocel_ids::without_rows(log);
  const auto first = [rows](const auto& from, auto& to) {
    to.assign(from.begin(), from.begin() + static_cast<std::ptrdiff_t>(std::min(rows, from.size())));
  };
  first(log.events, result.events);
  first(log.objects, result.objects);
  first(log.object_changes, result.object_changes);
  std::unordered_set<std::string_view> events, objects;
  for (const auto& event : result.events) events.insert(event.id);
  for (const auto& object : result.objects) objects.insert(object.id);
  for (const auto& relation : log.relations)
    if (events.contains(relation.event_id)) result.relations.push_back(relation);
  for (const auto& relation : log.o2o) {
    if (result.o2o.size() == rows) break;
    if (objects.contains(relation.source_id)) result.o2o.push_back(relation);
  }
  for (const auto& relation : log.e2e)
    if (events.contains(relation.source_id) && events.contains(relation.target_id)) result.e2e.push_back(relation);
  return result;
}

OcelSplitPreview preview_ocel_split(const Ocel& log, const OcelSplitOptions& options, std::size_t rows) {
  validate_split_options(options);
  if (options.variant == OcelSplitVariant::kConnectedComponents) require_ocel_relation_column(log, "ocel:eid");
  else require_ancestors_descendants_input(log, options);
  OcelSplitPreview result;
  result.variant = options.variant;
  SplitSource source(log);
  source.number_links();
  // Each part looks through the whole log, several at a time (round OK).
  const auto each_part = [&](std::size_t parts, const auto& make) {
    result.parts.resize(parts);
    const auto rows_each = std::max<std::size_t>(rows / std::max<std::size_t>(parts, 1), 5);
    detail::in_parallel_tasks(parts, parts * (log.events.size() + log.objects.size() + log.relations.size()), 200'000,
                              [&](std::size_t i) {
                                auto& part = result.parts[i];
                                part.head = filter_objects(source, make(i, part), rows_each, &part.counts);
                              });
  };
  if (options.variant == OcelSplitVariant::kConnectedComponents) {
    std::vector<Id> component;
    result.candidate_count = connected_components(source, options.max_degree_centrality, component);
    each_part(std::min(options.max_objects, result.candidate_count), [&](std::size_t i, OcelSplitPreviewPart&) {
      std::vector<char> selected(component.size());
      for (std::size_t object = 0; object < component.size(); ++object) selected[object] = component[object] == i;
      return selected;
    });
    for (auto& part : result.parts) {
      keep_component_tables(part.head);
      part.counts.object_links = part.counts.object_changes = 0;
    }
  } else {
    const AncestorsDescendants parts(source, options.object_type);
    result.candidate_count = parts.center.size();
    each_part(std::min(options.max_objects, parts.center.size()), [&](std::size_t i, OcelSplitPreviewPart& part) {
      part.central_object = std::string(source.objects[parts.center[i]]);
      return parts.part(parts.center[i]);
    });
  }
  return result;
}

std::string serialize_ocel_split_json(const OcelSplitResult& result) {
  std::ostringstream out;
  out << "{\"family\":\"OCEL_SPLIT\",\"variant\":\""
      << variant_name(result.variant) << "\",\"candidate_count\":"
      << result.candidate_count << ",\"returned_count\":" << result.logs.size()
      << ",\"truncated\":" << (result.truncated ? "true" : "false")
      << ",\"logs\":[";
  for (std::size_t index = 0; index < result.logs.size(); ++index) {
    if (index != 0) out << ',';
    if (result.variant == OcelSplitVariant::kAncestorsDescendants) {
      out << "{\"central_object\":";
      const auto& center = result.central_objects.at(index);
      write_json_string(out, center);
      out << ",\"log\":" << serialize_ocel_json(result.logs[index]);
      out << '}';
    } else {
      out << serialize_ocel_json(result.logs[index]);
    }
  }
  out << "]}";
  return out.str();
}

}  // namespace minera
