#include "minera/ocel_transform.hpp"
#include "minera/timestamp.hpp"
#include "ocel_frame_types.hpp"
#include "pandas_to_datetime.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <iomanip>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace minera {
namespace {

using ObjectIds = std::set<std::string>;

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

std::map<std::string, std::string> object_types(const Ocel& log) {
  std::map<std::string, std::string> result;
  for (const auto& object : log.objects) result.emplace(object.id, object.type);
  return result;
}

std::map<std::string, const OcelEvent*> events_by_id(const Ocel& log) {
  std::map<std::string, const OcelEvent*> result;
  for (const auto& event : log.events) result[event.id] = &event;
  return result;
}

std::map<std::string, std::vector<std::string>> objects_by_event(
    const Ocel& log, const std::map<std::string, std::string>& types) {
  std::map<std::string, std::vector<std::string>> result;
  for (const auto& relation : log.relations) {
    if (!types.contains(relation.object_id)) continue;
    auto& objects = result[relation.event_id];
    objects.push_back(relation.object_id);
  }
  for (auto& [event_id, objects] : result) {
    (void)event_id;
    std::sort(objects.begin(), objects.end());
    objects.erase(std::unique(objects.begin(), objects.end()), objects.end());
  }
  return result;
}

std::set<std::pair<std::string, std::string>> interaction_edges(
    const Ocel& log, const std::map<std::string, std::string>& types) {
  std::set<std::pair<std::string, std::string>> result;
  for (const auto& [event_id, objects] : objects_by_event(log, types)) {
    (void)event_id;
    for (std::size_t left = 0; left < objects.size(); ++left) {
      for (std::size_t right = left + 1; right < objects.size(); ++right) {
        result.emplace(objects[left], objects[right]);
      }
    }
  }
  return result;
}

// An OCEL without rows that keeps `log`'s globals, catalogs and reference
// frame shape: pm4py's splits subset the frames (round DU: a sublog of an
// XML or activity-first CSV log keeps the activity-first column order, of a
// naive CSV log the naive dtype; black-box through write_ocel_csv and
// filter_ocel_events_timestamp).
Ocel empty_like(const Ocel& log) {
  Ocel result;
  result.globals = log.globals;
  result.global_event_scope = log.global_event_scope;
  result.global_object_scope = log.global_object_scope;
  result.event_type_attributes = log.event_type_attributes;
  result.object_type_attributes = log.object_type_attributes;
  result.table_columns = log.table_columns;
  result.event_activity_first = log.event_activity_first;
  result.untyped_relations = log.untyped_relations;
  result.untyped_o2o = log.untyped_o2o;
  // Round EY: a subset keeps its qualifier columns' dtypes.
  result.relation_qualifier_dtype = log.relation_qualifier_dtype;
  result.o2o_qualifier_dtype = log.o2o_qualifier_dtype;
  result.naive_event_time_unit = log.naive_event_time_unit;
  result.nanosecond_event_times = log.nanosecond_event_times;
  result.none_event_times = log.none_event_times;
  // Round EM: the rows the reader dropped still type the frames.
  result.event_frame_hint = log.event_frame_hint;
  result.object_frame_hint = log.object_frame_hint;
  result.change_frame_hint = log.change_frame_hint;
  return result;
}

Ocel filter_objects(const Ocel& log, const ObjectIds& selected) {
  Ocel result = empty_like(log);
  std::set<std::string> event_ids;
  for (const auto& object : log.objects) {
    if (selected.contains(object.id)) result.objects.push_back(object);
  }
  for (const auto& relation : log.relations) {
    if (!selected.contains(relation.object_id)) continue;
    result.relations.push_back(relation);
    event_ids.insert(relation.event_id);
  }
  for (const auto& event : log.events) {
    if (event_ids.contains(event.id)) result.events.push_back(event);
  }
  for (const auto& relation : log.o2o) {
    if (selected.contains(relation.source_id) &&
        selected.contains(relation.target_id)) {
      result.o2o.push_back(relation);
    }
  }
  for (const auto& relation : log.e2e) {
    if (event_ids.contains(relation.source_id) &&
        event_ids.contains(relation.target_id)) {
      result.e2e.push_back(relation);
    }
  }
  for (const auto& change : log.object_changes) {
    if (selected.contains(change.object_id)) result.object_changes.push_back(change);
  }
  return result;
}

// filter_objects for every member of a family of disjoint object sets in one
// pass over the log. Each returned Ocel equals filter_objects(log, set).
std::vector<Ocel> filter_disjoint_objects(const Ocel& log,
                                          const std::vector<ObjectIds>& sets) {
  std::vector<Ocel> result(sets.size());
  std::unordered_map<std::string_view, std::size_t> owner;
  for (std::size_t index = 0; index < sets.size(); ++index) {
    result[index] = empty_like(log);
    for (const auto& id : sets[index]) owner.emplace(id, index);
  }
  const auto owner_of = [&](const std::string& id) -> std::optional<std::size_t> {
    const auto found = owner.find(id);
    if (found == owner.end()) return std::nullopt;
    return found->second;
  };
  for (const auto& object : log.objects) {
    if (const auto index = owner_of(object.id)) result[*index].objects.push_back(object);
  }
  // Sorted, unique set indices whose event_ids contain each event id.
  std::unordered_map<std::string_view, std::vector<std::size_t>> event_sets;
  for (const auto& relation : log.relations) {
    const auto index = owner_of(relation.object_id);
    if (!index) continue;
    result[*index].relations.push_back(relation);
    auto& indices = event_sets[relation.event_id];
    const auto at = std::lower_bound(indices.begin(), indices.end(), *index);
    if (at == indices.end() || *at != *index) indices.insert(at, *index);
  }
  const auto sets_of = [&](const std::string& id) -> const std::vector<std::size_t>* {
    const auto found = event_sets.find(id);
    return found == event_sets.end() ? nullptr : &found->second;
  };
  for (const auto& event : log.events) {
    if (const auto* indices = sets_of(event.id))
      for (const auto index : *indices) result[index].events.push_back(event);
  }
  for (const auto& relation : log.o2o) {
    const auto source = owner_of(relation.source_id);
    if (source && source == owner_of(relation.target_id))
      result[*source].o2o.push_back(relation);
  }
  for (const auto& relation : log.e2e) {
    const auto* source = sets_of(relation.source_id);
    const auto* target = sets_of(relation.target_id);
    if (!source || !target) continue;
    auto left = source->begin();
    auto right = target->begin();
    while (left != source->end() && right != target->end()) {
      if (*left < *right) {
        ++left;
      } else if (*right < *left) {
        ++right;
      } else {
        result[*left].e2e.push_back(relation);
        ++left;
        ++right;
      }
    }
  }
  for (const auto& change : log.object_changes) {
    if (const auto index = owner_of(change.object_id))
      result[*index].object_changes.push_back(change);
  }
  return result;
}

std::vector<ObjectIds> connected_components(
    const std::set<std::pair<std::string, std::string>>& edges,
    const std::optional<double>& max_degree_centrality) {
  std::map<std::string, std::set<std::string>> adjacency;
  for (const auto& [left, right] : edges) {
    adjacency[left].insert(right);
    adjacency[right].insert(left);
  }
  ObjectIds removed;
  if (max_degree_centrality) {
    const double denominator = adjacency.size() <= 1
                                   ? 1.0
                                   : static_cast<double>(adjacency.size() - 1);
    for (const auto& [object, neighbours] : adjacency) {
      const double centrality =
          static_cast<double>(neighbours.size()) / denominator;
      if (centrality > *max_degree_centrality) removed.insert(object);
    }
    for (const auto& object : removed) adjacency.erase(object);
    for (auto& [object, neighbours] : adjacency) {
      (void)object;
      for (const auto& gone : removed) neighbours.erase(gone);
    }
  }

  std::vector<ObjectIds> result;
  ObjectIds seen;
  for (const auto& [start, neighbours] : adjacency) {
    (void)neighbours;
    if (seen.contains(start)) continue;
    ObjectIds component;
    std::vector<std::string> stack{start};
    seen.insert(start);
    while (!stack.empty()) {
      const auto object = stack.back();
      stack.pop_back();
      component.insert(object);
      for (const auto& next : adjacency.at(object)) {
        if (!seen.contains(next)) {
          seen.insert(next);
          stack.push_back(next);
        }
      }
    }
    if (!component.empty()) result.push_back(std::move(component));
  }
  return result;
}

struct StartOrder {
  bool known = false;
  double timestamp = 0.0;
  std::size_t event_index = 0;
};

std::map<std::string, StartOrder> object_start_order(
    const Ocel& log, const std::map<std::string, std::string>& types,
    const std::map<std::string, const OcelEvent*>& events) {
  std::map<std::string, StartOrder> result;
  for (std::size_t index = 0; index < log.relations.size(); ++index) {
    const auto& relation = log.relations[index];
    if (!types.contains(relation.object_id)) continue;
    const auto event_it = events.find(relation.event_id);
    if (event_it == events.end()) continue;
    const auto parsed = parse_timestamp(event_it->second->timestamp);
    StartOrder candidate;
    candidate.known = parsed.has_value() && std::isfinite(*parsed);
    candidate.timestamp = candidate.known ? *parsed : 0.0;
    candidate.event_index = index;
    const auto old = result.find(relation.object_id);
    const auto earlier = [&](const StartOrder& left, const StartOrder& right) {
      if (left.known && right.known && left.timestamp != right.timestamp)
        return left.timestamp < right.timestamp;
      if (left.known != right.known) return left.known;
      return left.event_index < right.event_index;
    };
    if (old == result.end() || earlier(candidate, old->second))
      result[relation.object_id] = candidate;
  }
  return result;
}

std::vector<std::pair<std::string, ObjectIds>> ancestors_descendants(
    const Ocel& log, const OcelSplitOptions& options) {
  const auto types = object_types(log);
  const auto events = events_by_id(log);
  const auto edges = interaction_edges(log, types);
  const auto starts = object_start_order(log, types, events);
  // Round FL: the objects of the type in the objects table's order (a row
  // each), as pm4py lists them and caps them at max_objs; native took them
  // in id order, so a capped split kept other objects and the parts came in
  // another order (observed black-box, fl t5/order.py: an OCEL CSV objects
  // file lists t3, t2, t0, t1).
  std::vector<std::string> center_order;
  ObjectIds centers;
  for (const auto& object : log.objects) {
    if (object.type != options.object_type) continue;
    center_order.push_back(object.id);
    centers.insert(object.id);
  }
  std::map<std::string, std::set<std::string>> directed;
  for (const auto& [left, right] : edges) {
    const auto left_it = starts.find(left);
    const auto right_it = starts.find(right);
    if (left_it == starts.end() || right_it == starts.end()) continue;
    const auto& a = left_it->second;
    const auto& b = right_it->second;
    // The reference compares first timestamps only. Equal timestamps are a
    // tie (even across different events or relation rows) and are oriented
    // below: lexically smaller -> larger when the smaller endpoint has the
    // selected type, otherwise larger -> smaller when that one has it.
    auto before = [&](const StartOrder& first, const StartOrder& second) {
      return first.known && second.known && first.timestamp < second.timestamp;
    };
    // Round EG: an object whose events all have a NaT time (an OCEL 2.0
    // SQLite '' or NULL) starts at NaT, which compares neither before, after
    // nor equal to any start: such a pair gets no direction (observed
    // black-box).
    // Round EH: starts of None (Ocel::none_event_times) cannot be compared.
    if (log.none_event_times)
      throw std::invalid_argument(
          "TypeError: '<' not supported between instances of 'NoneType' and 'NoneType'");
    if (!a.known || !b.known) continue;
    if (before(a, b)) {
      directed[left].insert(right);
    } else if (before(b, a)) {
      directed[right].insert(left);
    } else if (centers.contains(left)) {
      directed[left].insert(right);
    } else if (centers.contains(right)) {
      directed[right].insert(left);
    }
  }

  // Round LN: the reverse edges once, not once per central object (the
  // order simulation's 2,000 orders took 29 s for five parts).
  std::map<std::string, std::set<std::string>> reverse;
  for (const auto& [source, targets] : directed)
    for (const auto& target : targets) reverse[target].insert(source);
  const std::set<std::string> none;
  const auto neighbours = [&none](const std::map<std::string, std::set<std::string>>& graph,
                                  const std::string& object) -> const std::set<std::string>& {
    const auto found = graph.find(object);
    return found == graph.end() ? none : found->second;
  };
  std::vector<std::pair<std::string, ObjectIds>> result;
  for (const auto& center : center_order) {
    if (result.size() >= options.max_objects) break;
    ObjectIds selected{center};
    std::vector<std::string> forward{center};
    while (!forward.empty()) {
      const auto current = forward.back();
      forward.pop_back();
      for (const auto& next : neighbours(directed, current)) {
        if (selected.insert(next).second) forward.push_back(next);
      }
    }
    std::vector<std::string> backward{center};
    while (!backward.empty()) {
      const auto current = backward.back();
      backward.pop_back();
      for (const auto& previous : neighbours(reverse, current)) {
        if (selected.insert(previous).second) backward.push_back(previous);
      }
    }
    result.emplace_back(center, std::move(selected));
  }
  return result;
}

struct EnrichmentIndex {
  std::vector<std::string> event_order;
  std::map<std::string, std::size_t> event_index;
  std::map<std::string, std::vector<std::string>> objects_by_event;
  std::map<std::string, std::vector<std::size_t>> events_by_object;
};

EnrichmentIndex make_enrichment_index(const Ocel& log,
                                      bool allow_empty_ids = false) {
  EnrichmentIndex result;
  for (std::size_t index = 0; index < log.events.size(); ++index) {
    if ((!allow_empty_ids && log.events[index].id.empty()) ||
        !result.event_index.emplace(log.events[index].id, index).second) {
      throw std::invalid_argument(
          "OCEL enrichment events require unique non-empty ids");
    }
    result.event_order.push_back(log.events[index].id);
  }
  std::set<std::string> object_ids;
  for (const auto& object : log.objects) {
    if ((!allow_empty_ids && object.id.empty()) ||
        !object_ids.insert(object.id).second)
      throw std::invalid_argument(
          "OCEL enrichment objects require unique non-empty ids");
  }

  std::map<std::string, std::set<std::string>> objects_by_event;
  for (const auto& relation : log.relations) {
    if (!result.event_index.contains(relation.event_id) ||
        !object_ids.contains(relation.object_id)) {
      throw std::invalid_argument(
          "OCEL enrichment relation references an unknown id");
    }
    objects_by_event[relation.event_id].insert(relation.object_id);
  }
  for (const auto& event_id : result.event_order) {
    const auto found = objects_by_event.find(event_id);
    if (found == objects_by_event.end()) continue;
    auto& objects = result.objects_by_event[event_id];
    objects.assign(found->second.begin(), found->second.end());
    for (const auto& object_id : objects)
      result.events_by_object[object_id].push_back(result.event_index.at(event_id));
  }
  return result;
}

using ObjectPair = std::pair<std::string, std::string>;

std::set<ObjectPair> enrichment_interaction_graph(const EnrichmentIndex& index) {
  std::set<ObjectPair> result;
  for (const auto& [event_id, objects] : index.objects_by_event) {
    (void)event_id;
    for (std::size_t left = 0; left < objects.size(); ++left)
      for (std::size_t right = left + 1; right < objects.size(); ++right)
        result.emplace(objects[left], objects[right]);
  }
  return result;
}

std::set<ObjectPair> enrichment_descendants_graph(
    const EnrichmentIndex& index, bool require_event_relations = false) {
  std::set<ObjectPair> result;
  std::set<std::string> seen;
  for (const auto& event_id : index.event_order) {
    const auto found = index.objects_by_event.find(event_id);
    if (found == index.objects_by_event.end()) {
      // Round EK: the reference graphs look the event's objects up, a
      // KeyError for an event left without relations (observed black-box).
      if (require_event_relations)
        throw std::out_of_range(
            "KeyError: " + ocel_frame::python_str_repr(event_id));
      continue;
    }
    std::vector<std::string> unseen;
    for (const auto& object : found->second) {
      if (!seen.contains(object)) unseen.push_back(object);
    }
    for (const auto& object : found->second) {
      if (!seen.contains(object)) continue;
      for (const auto& child : unseen) result.emplace(object, child);
    }
    seen.insert(unseen.begin(), unseen.end());
  }
  return result;
}

std::set<ObjectPair> enrichment_cobirth_graph(
    const EnrichmentIndex& index, bool require_event_relations = false) {
  std::set<ObjectPair> result;
  std::set<std::string> seen;
  for (const auto& event_id : index.event_order) {
    const auto found = index.objects_by_event.find(event_id);
    if (found == index.objects_by_event.end()) {
      if (require_event_relations)
        throw std::out_of_range(
            "KeyError: " + ocel_frame::python_str_repr(event_id));
      continue;
    }
    std::vector<std::string> unseen;
    for (const auto& object : found->second)
      if (!seen.contains(object)) unseen.push_back(object);
    for (std::size_t left = 0; left < unseen.size(); ++left)
      for (std::size_t right = left + 1; right < unseen.size(); ++right)
        result.emplace(unseen[left], unseen[right]);
    seen.insert(unseen.begin(), unseen.end());
  }
  return result;
}

std::set<ObjectPair> enrichment_codeath_graph(
    const EnrichmentIndex& index, bool require_event_relations = false) {
  std::set<ObjectPair> result;
  std::set<std::string> seen;
  for (auto event = index.event_order.rbegin(); event != index.event_order.rend();
       ++event) {
    const auto found = index.objects_by_event.find(*event);
    if (found == index.objects_by_event.end()) {
      if (require_event_relations)
        throw std::out_of_range(
            "KeyError: " + ocel_frame::python_str_repr(*event));
      continue;
    }
    std::vector<std::string> unseen;
    for (const auto& object : found->second)
      if (!seen.contains(object)) unseen.push_back(object);
    for (std::size_t left = 0; left < unseen.size(); ++left)
      for (std::size_t right = left + 1; right < unseen.size(); ++right)
        result.emplace(unseen[left], unseen[right]);
    seen.insert(unseen.begin(), unseen.end());
  }
  return result;
}

std::set<ObjectPair> enrichment_inheritance_graph(
    const EnrichmentIndex& index, bool require_event_relations = false) {
  // The direct public relation checks last occurrences first, so the first
  // missing relation group is reported in reverse event-table order.
  if (require_event_relations) {
    for (auto event = index.event_order.rbegin(); event != index.event_order.rend();
         ++event) {
      if (!index.objects_by_event.contains(*event))
        throw std::out_of_range(
            "KeyError: " + ocel_frame::python_str_repr(*event));
    }
  }
  std::set<ObjectPair> result;
  std::map<std::string, std::size_t> first, last;
  for (const auto& [object, events] : index.events_by_object) {
    if (events.empty()) continue;
    first[object] = events.front();
    last[object] = events.back();
  }
  for (const auto& event_id : index.event_order) {
    const auto found = index.objects_by_event.find(event_id);
    if (found == index.objects_by_event.end()) continue;
    const auto event_index = index.event_index.at(event_id);
    for (const auto& source : found->second) {
      if (last[source] != event_index) continue;
      for (const auto& target : found->second) {
        if (source != target && first[target] == event_index)
          result.emplace(source, target);
      }
    }
  }
  std::set<ObjectPair> asymmetric;
  for (const auto& edge : result)
    if (!result.contains({edge.second, edge.first})) asymmetric.insert(edge);
  return asymmetric;
}

// Each object's relations in relation order, which is the reference's: by
// time, events at one instant in the order of their relation rows (an OCEL
// SQLite file's event_object table can list them unlike the events; round
// BY). The first row is the creation, the last the termination, the rest
// other. Rows repeating one event and object share one qualifier: other when
// any of them is a middle row, else creation when one is the first row, else
// termination (round BZ, observed black-box on pm4py's enrichment).
void apply_lifecycle_qualifiers(Ocel& log, const EnrichmentIndex& index) {
  std::map<std::string, std::vector<std::size_t>> rows_by_object;
  for (std::size_t row = 0; row < log.relations.size(); ++row)
    if (index.event_index.contains(log.relations[row].event_id))
      rows_by_object[log.relations[row].object_id].push_back(row);
  for (const auto& [object, rows] : rows_by_object) {
    // Per event: whether a row is the first, a middle or the last row.
    struct Roles { bool first = false, middle = false; };
    std::map<std::string, Roles> roles;
    for (std::size_t offset = 0; offset < rows.size(); ++offset) {
      auto& role = roles[log.relations[rows[offset]].event_id];
      if (offset == 0) role.first = true;
      else if (offset + 1 != rows.size()) role.middle = true;
    }
    for (const auto row : rows) {
      const auto& role = roles.at(log.relations[row].event_id);
      log.relations[row].qualifier = role.middle ? "other" : role.first ? "creation" : "termination";
      log.relations[row].qualifier_kind = OcelQualifierKind::kStr;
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
template <typename Includes>
void append_reference_o2o(Ocel& result, const EnrichmentIndex& index,
                          const Includes& includes,
                          bool require_event_relations) {
  std::set<std::tuple<std::string, std::string, std::string>> computed;
  const auto add = [&](const std::set<ObjectPair>& edges,
                       OcelEnrichmentGraph graph, bool symmetric = false) {
    for (const auto& [source, target] : edges) {
      if (source == target) continue;
      computed.emplace(source, target, enrichment_graph_name(graph));
      if (symmetric)
        computed.emplace(target, source, enrichment_graph_name(graph));
    }
  };
  // Fixed dispatch order also preserves the captured first missing-event
  // diagnostic when several selected graph computations would fail.
  if (includes(OcelEnrichmentGraph::kInteraction))
    add(enrichment_interaction_graph(index), OcelEnrichmentGraph::kInteraction,
        true);
  // Both labels use one descendants computation, made where the first of
  // them needs it (the computation is deterministic and has no side effects).
  std::optional<std::set<ObjectPair>> descendants;
  const auto descendants_graph = [&]() -> const std::set<ObjectPair>& {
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
  for (const auto& [source, target, qualifier] : computed)
    result.o2o.push_back({source, target, qualifier});
  // Round EY: the computed links' texts make the O2O qualifier column str
  // (object next to typed links); without a computed link it keeps its
  // dtype (observed black-box, probe ey p/e3b.py).
  if (!computed.empty()) result.o2o_qualifier_dtype = OcelQualifierKind::kStr;
}
}  // namespace

Ocel enrich_ocel(const Ocel& log, const OcelEnrichmentOptions& options) {
  // Round DV: both reference enrichments group the relations by event id
  // first (a degenerate relations frame raises, black-box).
  if (options.include_interaction || options.include_descendants || options.include_inheritance ||
      options.include_cobirth || options.include_codeath || options.include_lifecycle_qualifiers)
    require_ocel_relation_column(log, "ocel:eid");
  const auto index = make_enrichment_index(log);
  Ocel result = log;
  // O2O rows follow pm4py.ocel_o2o_enrichment, including its quirks. An
  // event without relations (a CSV import or a classic JSON keeps it) fails
  // the descendants, inheritance, cobirth and codeath graphs as the object
  // graph routes do (round EF; the reference raises KeyError on it).
  append_reference_o2o(result, index, [&](OcelEnrichmentGraph graph) {
    switch (graph) {
      case OcelEnrichmentGraph::kInteraction: return options.include_interaction;
      case OcelEnrichmentGraph::kDescendants: return options.include_descendants;
      case OcelEnrichmentGraph::kInheritance: return options.include_inheritance;
      case OcelEnrichmentGraph::kCobirth: return options.include_cobirth;
      case OcelEnrichmentGraph::kCodeath: return options.include_codeath;
    }
    return false;
  }, true);
  if (options.include_lifecycle_qualifiers) {
    // Round DT: a reference read without relations has float64 relation
    // columns, and the lifecycle enrichment adds a qualifier text to them.
    if (result.relations.empty() && result.untyped_relations)
      throw std::invalid_argument(
          "UFuncTypeError: ufunc 'add' did not contain a loop with signature matching types (dtype('float64'), "
          "dtype('<U2')) -> None");
    apply_lifecycle_qualifiers(result, index);
    // Round EY: the lifecycle texts leave a str qualifier column, and a
    // frame without rows a float64 one (write_ocel2_sqlite declares it
    // REAL; observed black-box, probe ey p/e3b.py).
    result.relation_qualifier_dtype =
        result.relations.empty() ? OcelQualifierKind::kFloat : OcelQualifierKind::kStr;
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

  std::set<ObjectPair> edges;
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
  result.edges.assign(edges.begin(), edges.end());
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

EventLog flatten_ocel_to_event_log(const Ocel& log,
                                   const OcelFlattenOptions& options) {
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

  std::map<std::string, const OcelObject*> objects_by_id;
  std::vector<const OcelObject*> selected_objects;
  for (const auto& object : log.objects) {
    if (object.id.empty())
      throw std::invalid_argument(
          "OCEL flatten objects require non-empty ids");
    if (!objects_by_id.emplace(object.id, &object).second)
      throw std::invalid_argument(
          "OCEL flatten objects require unique ids");
    if (object.type == options.object_type) selected_objects.push_back(&object);
  }

  std::map<std::string, const OcelEvent*> events_by_id;
  for (const auto& event : log.events) {
    if (event.id.empty())
      throw std::invalid_argument(
          "OCEL flatten events require non-empty ids");
    if (!events_by_id.emplace(event.id, &event).second)
      throw std::invalid_argument(
          "OCEL flatten events require unique ids");
  }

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
  std::map<std::string, std::size_t> selected_object_rank;
  for (std::size_t rank = 0; rank < selected_objects.size(); ++rank)
    selected_object_rank.emplace(selected_objects[rank]->id, rank);
  struct RelationOccurrence {
    std::size_t object_rank;
    std::size_t relation_index;
  };
  std::map<std::string, std::vector<RelationOccurrence>> relations_by_event;
  for (std::size_t index = 0; index < log.relations.size(); ++index) {
    const auto& relation = log.relations[index];
    const auto object_it = selected_object_rank.find(relation.object_id);
    if (object_it == selected_object_rank.end()) continue;
    // The tabular left join simply drops relation rows whose event is not
    // present in the event table. Parsed OCEL inputs reject such rows earlier;
    // native callers get the same projection behavior when constructing logs
    // directly.
    if (!events_by_id.contains(relation.event_id)) continue;
    relations_by_event[relation.event_id].push_back(
        {object_it->second, index});
  }
  // The merge that defines the projection is left-driven by source events;
  // matching object rows follow object-table order, with relation order kept
  // for each object. A stable sort provides exactly those tie-breakers.
  for (auto& [event_id, occurrences] : relations_by_event) {
    (void)event_id;
    std::stable_sort(
        occurrences.begin(), occurrences.end(),
        [](const RelationOccurrence& left, const RelationOccurrence& right) {
          return left.object_rank < right.object_rank;
        });
  }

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
      std::ostringstream text;
      text << std::setprecision(std::numeric_limits<double>::max_digits10)
           << *value;
      return EventAttribute{source.key, text.str(), AttributeKind::kFloat};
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

  const auto make_trace = [&](const OcelObject* object) {
    Trace trace;
    trace.case_id = object->id;
    // Trace attributes use the source object keys. The case id itself is
    // represented by Trace::case_id, so no object-id attribute is duplicated.
    // A column a selector renamed is an event cell instead (Round FE).
    if (renamed("case:ocel:type") == "case:ocel:type")
      trace.attributes.push_back(
          {"ocel:type", object->type, AttributeKind::kString});
    for (const auto& attribute : object->attributes) {
      if (renamed("case:" + attribute.key) != "case:" + attribute.key) continue;
      const auto converted = convert_attribute(
          attribute, !attribute.text && ocel_frame::declared_date(log.object_type_attributes, object->type, attribute.key));
      if (converted) trace.attributes.push_back(*converted);
    }
    return trace;
  };

  EventLog result;
  std::map<std::string, std::size_t> trace_indices;
  std::size_t input_order = 0;
  for (const auto& source : log.events) {
    const auto grouped = relations_by_event.find(source.id);
    if (grouped == relations_by_event.end()) continue;
    for (const auto& occurrence : grouped->second) {
      const auto* object = selected_objects[occurrence.object_rank];
      const auto [trace_it, inserted] =
          trace_indices.emplace(object->id, result.traces.size());
      if (inserted) result.traces.push_back(make_trace(object));

      Event event;
      event.case_id = object->id;
      event.input_order = input_order++;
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
      place(event, "ocel:activity", OcelValue(source.activity), false, ocel_frame::Dtype::kObject,
            EventAttribute{"ocel:activity", source.activity, AttributeKind::kString});
      for (const auto& attribute : source.attributes) {
        const bool date = !attribute.text && ocel_frame::declared_date(log.event_type_attributes, source.activity, attribute.key);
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
      result.traces[trace_it->second].events.push_back(std::move(event));
    }
  }
  return result;
}

EventLog flatten_ocel_to_event_log(const Ocel& log,
                                   std::string_view object_type) {
  OcelFlattenOptions options;
  options.object_type = std::string(object_type);
  return flatten_ocel_to_event_log(log, options);
}

OcelSplitResult split_ocel(const Ocel& log, const OcelSplitOptions& options) {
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
  OcelSplitResult result;
  result.variant = options.variant;
  if (options.variant == OcelSplitVariant::kConnectedComponents) {
    // Round DV: a degenerate relations frame (see
    // ocel_relations_frame_degenerate) fails on the event id.
    require_ocel_relation_column(log, "ocel:eid");
    const auto types = object_types(log);
    // Connected components are disjoint, so all of them are filtered in a
    // single pass instead of one full log scan per component.
    result.logs = filter_disjoint_objects(
        log, connected_components(interaction_edges(log, types),
                                  options.max_degree_centrality));
    // Round EZ: the components' frames select the log's rows (see
    // ocel_frame::hint_subset_rows).
    std::vector<Ocel*> components;
    for (auto& component : result.logs) components.push_back(&component);
    ocel_frame::hint_subset_rows(log, components);
    // The reference builds each component from its events, objects and
    // relations only: no O2O rows and no object changes (round BY). Round
    // EZ: so its O2O frame is float64 and its changes frame and globals are
    // a new OCEL's (observed black-box, review-harness round-ez p/s1.py,
    // q/ssw.py: write_ocel2_sqlite declares object_object REAL, the OCEL
    // 1.0 writers print the default global scopes).
    for (auto& component : result.logs) {
      component.o2o.clear();
      component.object_changes.clear();
      component.untyped_o2o = true;
      component.o2o_qualifier_dtype.reset();
      component.change_frame_hint = {};
      component.globals.clear();
      component.global_event_scope = false;
      component.global_object_scope = false;
    }
    result.candidate_count = result.logs.size();
  } else {
    if (options.object_type.empty())
      throw std::invalid_argument(
          "OCEL ancestors/descendants split requires object_type");
    require_ocel_relation_column(log, "ocel:eid");
    // Round FD: it groups the relations' times (a temporary column may drop
    // them).
    require_ocel_relation_column_kept(log, "ocel:timestamp", true);
    // Every object of the type is a candidate (each part holds at least its
    // own object); only the parts returned are walked (round LN).
    const auto candidates = ancestors_descendants(log, options);
    result.candidate_count = static_cast<std::size_t>(std::count_if(
        log.objects.begin(), log.objects.end(),
        [&](const OcelObject& object) { return object.type == options.object_type; }));
    for (const auto& [center, component] : candidates) {
      if (result.logs.size() >= options.max_objects) break;
      if (component.empty()) continue;
      result.central_objects.push_back(center);
      result.logs.push_back(filter_objects(log, component));
    }
    // Round EZ: the sublogs' frames select the log's rows (see
    // ocel_frame::hint_subset_rows).
    std::vector<Ocel*> sublogs;
    for (auto& sublog : result.logs) sublogs.push_back(&sublog);
    ocel_frame::hint_subset_rows(log, sublogs);
    result.truncated = result.logs.size() < result.candidate_count;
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
