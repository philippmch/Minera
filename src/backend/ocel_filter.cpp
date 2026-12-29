#include "minera/ocel_filter.hpp"
#include "minera/ocel_value_history.hpp"
#include "ocel_changing_values.hpp"
#include "ocel_frame_types.hpp"
#include "ocel_ids.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <ctime>
#include <iomanip>
#include <limits>
#include <locale>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>

#include "minera/timestamp.hpp"

namespace minera {
namespace {

using IdSet = std::unordered_set<std::string>;

// The reference selects with pandas isin, which compares like Python ==:
// booleans, integers and floats meet numerically (1 == 1.0 == True), while
// strings only equal strings and a missing cell (NaN) or None matches nothing
// but the same kind.
bool ocel_python_equal(const OcelValue& left, const OcelValue& right) {
  if (left.index() == right.index()) return left == right;
  const auto number = [](const OcelValue& value) -> std::optional<long double> {
    if (const auto* boolean = std::get_if<bool>(&value)) return *boolean ? 1.0L : 0.0L;
    if (const auto* integer = std::get_if<std::int64_t>(&value))
      return static_cast<long double>(*integer);
    if (const auto* real = std::get_if<double>(&value)) return static_cast<long double>(*real);
    return std::nullopt;
  };
  const auto a = number(left), b = number(right);
  if (!a || !b) return false;
  // An int64 and a double are equal only when the double is that exact
  // integer; long double holds every int64 exactly on the supported targets,
  // and the explicit check keeps the comparison exact elsewhere too.
  const auto* integer = std::get_if<std::int64_t>(&left);
  const auto* real = std::get_if<double>(&right);
  if (!integer) { integer = std::get_if<std::int64_t>(&right); real = std::get_if<double>(&left); }
  if (integer && real)
    return std::isfinite(*real) && *real >= -0x1p63 && *real < 0x1p63 &&
           std::trunc(*real) == *real && *integer == static_cast<std::int64_t>(*real);
  return *a == *b;
}

bool contains_value(const std::vector<OcelValue>& values,
                    const OcelValue& candidate) {
  return std::any_of(values.begin(), values.end(), [&](const OcelValue& value) {
    return ocel_python_equal(value, candidate);
  });
}

// The pandas dtype of the reference frame's column for an attribute, as far
// as it changes how a large integer compares (review Y1-2): a column of
// integers only is int64, and isin casts it to float64 against a float
// value (2^53 + 1 then equals 2.0^53); a missing cell (a record without the
// key, or null) or a float makes it float64, which holds every integer
// rounded to a double; a string or boolean makes it an object column, which
// compares like Python ==.
enum class OcelNumericColumn { kObject, kInteger, kFloat };

template <class Records>
OcelNumericColumn ocel_numeric_column(const Records& records, std::string_view key) {
  bool missing = false, real = false;
  for (const auto& record : records) {
    const OcelValue* value = nullptr;
    for (const auto& attribute : record.attributes)
      if (attribute.key == key) {
        value = &attribute.value;
        break;
      }
    if (!value || std::holds_alternative<std::nullptr_t>(*value)) missing = true;
    else if (std::holds_alternative<double>(*value)) real = true;
    else if (!std::holds_alternative<std::int64_t>(*value)) return OcelNumericColumn::kObject;
  }
  return missing || real ? OcelNumericColumn::kFloat : OcelNumericColumn::kInteger;
}

bool ocel_cell_equal(const OcelValue& cell, const OcelValue& value, OcelNumericColumn column,
                     bool object_list) {
  if (const auto* integer = std::get_if<std::int64_t>(&cell)) {
    if (column == OcelNumericColumn::kFloat)
      return ocel_python_equal(value, OcelValue(static_cast<double>(*integer)));
    if (column == OcelNumericColumn::kInteger && !object_list)
      if (const auto* real = std::get_if<double>(&value))
        return static_cast<double>(*integer) == *real;
  }
  return ocel_python_equal(value, cell);
}

// The values as isin holds them (review Z1-3): a list of ints and floats
// only is float64, so against a numeric column its ints are rounded to
// doubles (2^53 + 1 next to 1.5 is 2.0^53); a list holding a bool, string or
// null is an object array, compared with Python == even against an int64
// column (2^53 + 1 does not equal 2.0^53 there); an object column compares
// every list as given.
struct OcelIsinValues {
  std::vector<OcelValue> values;
  bool object_list = false;
};

OcelIsinValues isin_values(const std::vector<OcelValue>& values, OcelNumericColumn column) {
  OcelIsinValues result{values, false};
  bool integer = false, real = false;
  for (const auto& value : values) {
    if (std::holds_alternative<std::int64_t>(value)) integer = true;
    else if (std::holds_alternative<double>(value)) real = true;
    else result.object_list = true;
  }
  if (result.object_list || !integer || !real || column == OcelNumericColumn::kObject)
    return result;
  for (auto& value : result.values)
    if (const auto* number = std::get_if<std::int64_t>(&value))
      value = static_cast<double>(*number);
  return result;
}

bool has_attribute_value(const std::vector<OcelAttribute>& attributes,
                         std::string_view key,
                         const OcelIsinValues& values,
                         OcelNumericColumn column) {
  for (const auto& attribute : attributes) {
    if (attribute.key != key) continue;
    for (const auto& value : values.values)
      if (ocel_cell_equal(attribute.value, value, column, values.object_list)) return true;
  }
  return false;
}

// Round OJ: a filter flags the rows it selects, of one table; what follows
// from them in the other tables is told by the ids' places, and only the rows
// that stay are copied. Before, each filter copied the whole log (665,000
// events with 4.5 million relations: 0.7 GB) to erase rows from it, and looked
// each id up in sets of strings.
using Flags = std::vector<char>;
constexpr std::size_t kRowsEach = 20'000;  // rows a thread is worth

template <typename Record, typename Predicate>
Flags kept_rows(const std::vector<Record>& records, const Predicate& keep) {
  Flags kept(records.size());
  detail::in_parallel_parts(records.size(), kRowsEach, [&](std::size_t begin, std::size_t end) {
    for (std::size_t row = begin; row < end; ++row) kept[row] = keep(records[row]) ? 1 : 0;
  });
  return kept;
}

template <typename Record>
void copy_kept(const std::vector<Record>& from, const Flags& kept, std::vector<Record>& to) {
  std::vector<std::uint32_t> rows;
  rows.reserve(static_cast<std::size_t>(std::count(kept.begin(), kept.end(), char{1})));
  for (std::size_t row = 0; row < kept.size(); ++row)
    if (kept[row]) rows.push_back(static_cast<std::uint32_t>(row));
  to.resize(rows.size());
  detail::in_parallel_parts(rows.size(), kRowsEach, [&](std::size_t begin, std::size_t end) {
    for (std::size_t i = begin; i < end; ++i) to[i] = from[rows[i]];
  });
}

using ocel_ids::kNoPlace;

// By place: whether one of its rows is flagged.
template <typename Record>
Flags flagged_ids(const std::vector<Record>& records, const Flags& rows, const ocel_ids::PlaceTable& table) {
  Flags ids(table.size());
  // Every id stands once: its place is its row.
  if (table.size() == records.size()) return rows;
  for (std::size_t row = 0; row < records.size(); ++row)
    if (rows[row]) ids[table.find(records[row].id)] = 1;
  return ids;
}
template <typename Record>
Flags rows_of_ids(const std::vector<Record>& records, const Flags& ids, const ocel_ids::PlaceTable& table) {
  if (table.size() == records.size()) return ids;
  Flags rows(records.size());
  for (std::size_t row = 0; row < records.size(); ++row) rows[row] = ids[table.find(records[row].id)];
  return rows;
}

bool none_kept(const Flags& rows) { return std::find(rows.begin(), rows.end(), char{1}) == rows.end(); }

// The rows of `log` flagged in the first three, with the object links, event
// links and object changes between the ids flagged in the last two. An empty
// `event_ids` stands for a log of which nothing stays.
Ocel copy_filtered(const Ocel& log, const ocel_ids::Relations& ids, const Flags& events, const Flags& objects,
                   const Flags& relations, const Flags& event_ids, const Flags& object_ids) {
  auto result = ocel_ids::without_rows(log);
  const auto listed = [](const ocel_ids::PlaceTable& table, const Flags& flags, const std::string& id) {
    const auto place = table.find(id);
    return place != kNoPlace && flags[place];
  };
  copy_kept(log.events, events, result.events);
  copy_kept(log.objects, objects, result.objects);
  copy_kept(log.relations, relations, result.relations);
  copy_kept(log.o2o, kept_rows(log.o2o, [&](const OcelO2oRelation& link) {
              return listed(ids.objects, object_ids, link.source_id) && listed(ids.objects, object_ids, link.target_id);
            }), result.o2o);
  copy_kept(log.e2e, kept_rows(log.e2e, [&](const OcelE2eRelation& link) {
              return listed(ids.events, event_ids, link.source_id) && listed(ids.events, event_ids, link.target_id);
            }), result.e2e);
  const auto changes = kept_rows(log.object_changes, [&](const OcelObjectChange& change) {
    return listed(ids.objects, object_ids, change.object_id);
  });
  copy_kept(log.object_changes, changes, result.object_changes);
  // Round EZ: the filtered log records the source rows it lacks in its frame
  // hints (see ocel_frame::hint_filtered_rows).
  if (ids.events.size() == log.events.size() && ids.objects.size() == log.objects.size())
    ocel_frame::hint_kept_rows(log, result, events, objects, changes);
  else
    ocel_frame::hint_filtered_rows(log, result);
  return result;
}

Ocel nothing_kept(const Ocel& log) {
  auto result = ocel_ids::without_rows(log);
  ocel_frame::hint_filtered_rows(log, result);
  return result;
}

// The flagged events, their relations to listed objects, and those objects.
Ocel propagate_event_filter(const Ocel& log, const Flags& events, const ocel_ids::Relations& ids) {
  if (none_kept(events)) return nothing_kept(log);
  // Round DV: the reference selects the relations by event id once an event
  // remains (a degenerate relations frame then raises; black-box).
  require_ocel_relation_column(log, "ocel:eid");
  const auto event_ids = flagged_ids(log.events, events, ids.events);
  Flags relations(log.relations.size()), object_ids(ids.objects.size());
  for (std::size_t i = 0; i < relations.size(); ++i)
    if (ids.listed(i) && event_ids[ids.event_of[i]]) relations[i] = object_ids[ids.object_of[i]] = 1;
  return copy_filtered(log, ids, events, rows_of_ids(log.objects, object_ids, ids.objects), relations, event_ids,
                       object_ids);
}
Ocel propagate_event_filter(const Ocel& log, const Flags& events) {
  return propagate_event_filter(log, events, ocel_ids::Relations(log));
}

// The flagged objects, their relations to listed events, and those events.
Ocel propagate_object_filter(const Ocel& log, const Flags& objects, const ocel_ids::Relations& ids) {
  if (none_kept(objects)) return nothing_kept(log);
  // Round DV: by object id once an object remains (see above).
  require_ocel_relation_column(log, "ocel:oid");
  const auto object_ids = flagged_ids(log.objects, objects, ids.objects);
  Flags relations(log.relations.size()), event_ids(ids.events.size());
  for (std::size_t i = 0; i < relations.size(); ++i)
    if (ids.listed(i) && object_ids[ids.object_of[i]]) relations[i] = event_ids[ids.event_of[i]] = 1;
  return copy_filtered(log, ids, rows_of_ids(log.events, event_ids, ids.events), objects, relations, event_ids,
                       object_ids);
}
Ocel propagate_object_filter(const Ocel& log, const Flags& objects) {
  return propagate_object_filter(log, objects, ocel_ids::Relations(log));
}

// The flagged relations between listed events and objects, and what they name.
Ocel propagate_relation_filter(const Ocel& log, Flags relations, const ocel_ids::Relations& ids) {
  Flags event_ids(ids.events.size()), object_ids(ids.objects.size());
  bool any_event = false, any_object = false;
  for (std::size_t i = 0; i < relations.size(); ++i) {
    if (!relations[i]) continue;
    if (ids.event_of[i] != kNoPlace) event_ids[ids.event_of[i]] = 1, any_event = true;
    if (ids.object_of[i] != kNoPlace) object_ids[ids.object_of[i]] = 1, any_object = true;
    if (!ids.listed(i)) relations[i] = 0;
  }
  if (!any_event || !any_object) return nothing_kept(log);
  return copy_filtered(log, ids, rows_of_ids(log.events, event_ids, ids.events),
                       rows_of_ids(log.objects, object_ids, ids.objects), relations, event_ids, object_ids);
}

// By place: the first row an id has (Relations names the last one).
template <typename Record>
std::vector<std::uint32_t> first_rows(const std::vector<Record>& records, const ocel_ids::PlaceTable& table,
                                      const std::vector<std::uint32_t>& last) {
  if (table.size() == records.size()) return last;
  std::vector<std::uint32_t> first(table.size());
  for (std::size_t row = records.size(); row-- != 0;)
    first[table.find(records[row].id)] = static_cast<std::uint32_t>(row);
  return first;
}

IdSet string_set(const std::vector<std::string>& values) {
  return {values.begin(), values.end()};
}

std::map<std::string, std::string> object_types_by_id(const Ocel& log) {
  std::map<std::string, std::string> result;
  for (const auto& object : log.objects) result.emplace(object.id, object.type);
  return result;
}

// The listed objects that share events, directly or over others: by place the
// component's number, kNoPlace for an object that shares no event with another.
// Round OJ: joined event by event. The graph of all pairs took 45 to 60 s and
// 3.5 GB for 665,000 events whose products come back in a tenth of them.
struct ObjectComponents {
  std::vector<std::uint32_t> of;
  std::vector<std::size_t> size;  // by number

  ObjectComponents(const Ocel& log, const ocel_ids::Relations& ids) : of(ids.objects.size()) {
    std::iota(of.begin(), of.end(), 0u);
    const auto root = [&](std::uint32_t object) {
      while (of[object] != object) object = of[object] = of[of[object]];
      return object;
    };
    std::vector<std::uint32_t> member(ids.events.size(), kNoPlace);  // one of each event's objects
    std::unordered_map<std::string_view, std::uint32_t> unlisted;    // of an event the log does not list
    for (std::size_t i = 0; i < ids.object_of.size(); ++i) {
      const auto object = ids.object_of[i];
      if (object == kNoPlace) continue;
      auto& other = ids.event_of[i] != kNoPlace
                        ? member[ids.event_of[i]]
                        : unlisted.try_emplace(log.relations[i].event_id, kNoPlace).first->second;
      if (other == kNoPlace) {
        other = object;
        continue;
      }
      const auto a = root(object), b = root(other);
      if (a != b) of[std::max(a, b)] = std::min(a, b);
    }
    std::vector<std::uint32_t> count(of.size()), number(of.size(), kNoPlace);
    for (std::uint32_t object = 0; object < of.size(); ++object) ++count[of[object] = root(object)];
    for (auto& object : of) {
      const auto top = object;
      if (count[top] < 2) {
        object = kNoPlace;
        continue;
      }
      if (number[top] == kNoPlace) {
        number[top] = static_cast<std::uint32_t>(size.size());
        size.push_back(count[top]);
      }
      object = number[top];
    }
  }
  // The rows of the objects of the components flagged in `chosen`.
  [[nodiscard]] Flags rows(const Ocel& log, const ocel_ids::Relations& ids, const Flags& chosen) const {
    Flags selected(of.size());
    for (std::size_t object = 0; object < of.size(); ++object)
      selected[object] = of[object] != kNoPlace && chosen[of[object]];
    return rows_of_ids(log.objects, selected, ids.objects);
  }
};

// The objects reached from `selected` in `level` - 1 steps over shared events,
// in a log whose relations name listed objects alone (round OJ: event by event,
// not over a graph of all pairs). False where an object asked for is not listed.
bool reached_objects(const Ocel& log, const ocel_ids::Relations& ids, const IdSet& selected, std::size_t level,
                     Flags& reached) {
  reached.assign(ids.objects.size(), 0);
  for (const auto& id : selected) {
    const auto place = ids.objects.find(id);
    if (place == kNoPlace) return false;
    reached[place] = 1;
  }
  Flags met(ids.events.size());
  std::unordered_set<std::string_view> unlisted;  // met events the log does not list
  for (std::size_t depth = 1; depth < level; ++depth) {
    for (std::size_t i = 0; i < ids.object_of.size(); ++i) {
      if (!reached[ids.object_of[i]]) continue;
      if (ids.event_of[i] != kNoPlace) met[ids.event_of[i]] = 1;
      else unlisted.insert(log.relations[i].event_id);
    }
    bool changed = false;
    for (std::size_t i = 0; i < ids.object_of.size(); ++i) {
      if (reached[ids.object_of[i]]) continue;
      if (ids.event_of[i] != kNoPlace ? met[ids.event_of[i]] != 0 : unlisted.contains(log.relations[i].event_id))
        reached[ids.object_of[i]] = 2, changed = true;
    }
    for (auto& flag : reached) flag = flag != 0;
    if (!changed) break;
  }
  return true;
}

IdSet expand_object_ids(const Ocel& log, IdSet selected, std::size_t level) {
  if (level <= 1) return selected;
  const auto object_types = object_types_by_id(log);
  // Round EP: the reference's interaction graph has a node for every listed
  // object, related or not, and adds the edges event by event in event id
  // order, each event's objects in relation order. An object the objects
  // table does not list raises KeyError there once it shares an event with
  // another object, whatever was selected (observed black-box).
  std::map<std::string, std::vector<std::string>> by_event;
  for (const auto& relation : log.relations) {
    auto& objects = by_event[relation.event_id];
    if (std::find(objects.begin(), objects.end(), relation.object_id) == objects.end())
      objects.push_back(relation.object_id);
  }
  std::map<std::string, std::set<std::string>> adjacency;
  for (const auto& entry : object_types) adjacency[entry.first];
  for (const auto& [event_id, objects] : by_event) {
    (void)event_id;
    if (objects.size() < 2) continue;
    for (const auto& object_id : objects)
      if (!object_types.contains(object_id))
        throw std::invalid_argument("KeyError: " + ocel_frame::python_str_repr(object_id));
    for (const auto& left : objects) {
      auto& neighbours = adjacency[left];
      neighbours.insert(objects.begin(), objects.end());
      neighbours.erase(left);
    }
  }
  // Round DT: every requested id is then looked up in that graph, so an id
  // the objects table does not list raises KeyError (several such ids: the
  // first in its set order, which varies with the hash seed; native names
  // the smallest). Round EQ: the smallest by code point, whatever the
  // unordered set's iteration order (which differs between standard
  // libraries).
  const std::string* missing = nullptr;
  for (const auto& object_id : selected)
    if (!adjacency.contains(object_id) && (missing == nullptr || object_id < *missing))
      missing = &object_id;
  if (missing != nullptr)
    throw std::invalid_argument("KeyError: " + ocel_frame::python_str_repr(*missing));
  for (std::size_t depth = 1; depth < level; ++depth) {
    const IdSet frontier = selected;
    bool changed = false;
    for (const auto& object_id : frontier) {
      const auto adjacency_it = adjacency.find(object_id);
      if (adjacency_it == adjacency.end()) continue;
      for (const auto& neighbour : adjacency_it->second) {
        changed = selected.insert(neighbour).second || changed;
      }
    }
    if (!changed) break;
  }
  return selected;
}

}  // namespace

namespace {
// Round FA: a column only rows a reader or an earlier filter removed hold
// stays a column of the reference frame (OcelFrameHint, round EM / EZ), so
// the exact attribute filters find it there (observed black-box: pm4py
// filters an object type and then an event attribute only the removed events
// held without a KeyError).
bool frame_hint_has_column(const OcelFrameHint& hint, std::string_view key) {
  if (std::find(hint.columns.begin(), hint.columns.end(), key) != hint.columns.end()) return true;
  return std::any_of(hint.dropped.begin(), hint.dropped.end(),
                     [&](const OcelFrameHintColumn& column) { return column.key == key; });
}

bool event_filter_column_exists(const Ocel& log, std::string_view key) {
  if (key == "ocel:eid" || key == "ocel:activity" || key == "ocel:timestamp")
    return true;
  if (frame_hint_has_column(log.event_frame_hint, key)) return true;
  if (log.table_columns.events)
    return std::find(log.table_columns.events->begin(),
                     log.table_columns.events->end(), key) !=
           log.table_columns.events->end();
  for (const auto& event : log.events)
    for (const auto& attribute : event.attributes)
      if (attribute.key == key) return true;
  return false;
}

// Round EZ: whether the row's value under `key` is a text the reference
// keeps as a str under a date declaration (OcelAttribute::text): it then
// compares as a str, never as a datetime.
bool kept_text_value(const std::vector<OcelAttribute>& attributes, std::string_view key) {
  for (const auto& attribute : attributes)
    if (attribute.key == key) return attribute.text;
  return false;
}

OcelValue event_filter_scalar(const OcelEvent& event, std::string_view key) {
  if (key == "ocel:eid") return event.id;
  if (key == "ocel:activity") return event.activity;
  if (key == "ocel:timestamp") return event.timestamp;
  for (const auto& attribute : event.attributes)
    if (attribute.key == key) return attribute.value;
  // An absent cell in a declared dataframe column is NaN, not explicit None.
  return std::numeric_limits<double>::quiet_NaN();
}

bool event_filter_numeric_integer_equal(std::int64_t integer, double real) {
  return std::isfinite(real) && real >= -0x1p63 && real < 0x1p63 &&
         std::trunc(real) == real && integer == static_cast<std::int64_t>(real);
}

bool event_filter_scalar_equal(const OcelValue& left,
                              const OcelEventAttributeFilterValue& right) {
  if (right.index() >= std::variant_size_v<OcelValue>) return false;
  if (left.index() == right.index()) {
    if (const auto* value = std::get_if<double>(&left)) {
      const double other = std::get<double>(right);
      return *value == other || (std::isnan(*value) && std::isnan(other));
    }
    return std::visit([&](const auto& value) {
      using Value = std::decay_t<decltype(value)>;
      const auto* other = std::get_if<Value>(&right);
      return other && value == *other;
    }, left);
  }
  const auto integer = [](const auto& value) -> std::optional<std::int64_t> {
    if (const auto* number = std::get_if<std::int64_t>(&value)) return *number;
    if (const auto* boolean = std::get_if<bool>(&value)) return *boolean ? 1 : 0;
    return std::nullopt;
  };
  const auto left_integer = integer(left), right_integer = integer(right);
  if (left_integer && right_integer) return *left_integer == *right_integer;
  if (left_integer) {
    const auto* real = std::get_if<double>(&right);
    return real && event_filter_numeric_integer_equal(*left_integer, *real);
  }
  if (right_integer) {
    const auto* real = std::get_if<double>(&left);
    return real && event_filter_numeric_integer_equal(*right_integer, *real);
  }
  return false;
}

bool event_filter_instant_equal(const ParsedExactTimestamp& left,
                                const ParsedExactTimestamp& right) {
  return left.timezone_aware == right.timezone_aware &&
         left.seconds == right.seconds && left.nanoseconds == right.nanoseconds;
}

bool object_filter_column_exists(const Ocel& log, std::string_view key) {
  // A frame without columns (round DT: a file that lists no object) has no
  // id or type either; declared frames with other names keep them.
  if (log.table_columns.objects && log.table_columns.objects->empty()) return false;
  if (key == "ocel:oid" || key == "ocel:type") return true;
  if (frame_hint_has_column(log.object_frame_hint, key)) return true;
  if (log.table_columns.objects)
    return std::find(log.table_columns.objects->begin(),
                     log.table_columns.objects->end(), key) !=
           log.table_columns.objects->end();
  for (const auto& object : log.objects)
    for (const auto& attribute : object.attributes)
      if (attribute.key == key) return true;
  return false;
}

OcelValue object_filter_scalar(const OcelObject& object, std::string_view key) {
  if (key == "ocel:oid") return object.id;
  if (key == "ocel:type") return object.type;
  for (const auto& attribute : object.attributes)
    if (attribute.key == key) return attribute.value;
  return std::numeric_limits<double>::quiet_NaN();
}

bool object_filter_timestamp_column(const Ocel& log, const OcelObject& object,
                                    std::string_view key,
                                    OcelObjectAttributeColumnKind kind) {
  if (kind != OcelObjectAttributeColumnKind::kAutomatic)
    return kind == OcelObjectAttributeColumnKind::kTimestamp;
  const auto type = log.object_type_attributes.find(object.type);
  if (type == log.object_type_attributes.end()) return false;
  const auto attribute = type->second.find(std::string(key));
  return attribute != type->second.end() &&
         (attribute->second.find("date") != std::string::npos ||
          attribute->second.find("time") != std::string::npos);
}

// Round FD: the exact attribute filters pass the values to pandas' isin,
// which matches None, NaT and NaN by the column's dtype (observed
// black-box, pandas 3.0.5): a str column (texts alone) holds every missing
// cell as NaN and matches it with any of the three; an object column keeps
// an explicit None apart from a missing cell's NaN (None matches the one,
// NaN the other, NaT neither); a float64 column matches NaN alone, a
// datetime64 one NaT alone; an int64 or bool column has no missing cell.
// A column of missing cells alone is object when every cell is an explicit
// None (or an all-NULL SQLite column took part), float64 otherwise.
enum class NullColumn { kStr, kObject, kFloat, kDatetime, kNever };
enum class NullValue { kNone, kNaT, kNaN };
std::optional<NullValue> null_value(const OcelEventAttributeFilterValue& value) {
  if (std::holds_alternative<std::nullptr_t>(value)) return NullValue::kNone;
  if (std::holds_alternative<OcelAttributeNaT>(value)) return NullValue::kNaT;
  if (const auto* real = std::get_if<double>(&value); real && std::isnan(*real)) return NullValue::kNaN;
  return std::nullopt;
}
template <typename Records>
NullColumn null_column(const ocel_frame::Columns& frame, const Records& /*records*/, const std::string& key) {
  const auto* stats = frame.stats(key);
  // Round FG: the dropped rows' nulls count too (Columns::all_nulls).
  if (stats == nullptr || stats->present == 0)
    return frame.all_nulls(key) ? NullColumn::kObject : NullColumn::kFloat;
  switch (stats->dtype(frame.rows())) {
    case ocel_frame::Dtype::kDatetime: return NullColumn::kDatetime;
    case ocel_frame::Dtype::kFloat64: return NullColumn::kFloat;
    case ocel_frame::Dtype::kInt64:
    case ocel_frame::Dtype::kBool: return NullColumn::kNever;
    default:
      return stats->has_string && !stats->has_bool && !stats->has_int && !stats->has_float && !stats->has_date() &&
                     !stats->has_none
                 ? NullColumn::kStr
                 : NullColumn::kObject;
  }
}
// Whether a cell (`absent`: the row lacks the attribute) matches a null value.
bool null_cell_match(NullColumn column, NullValue value, const OcelValue& cell, bool absent) {
  const bool none = !absent && std::holds_alternative<std::nullptr_t>(cell);
  const auto* real = absent ? nullptr : std::get_if<double>(&cell);
  const auto* text = absent ? nullptr : std::get_if<std::string>(&cell);
  const bool nan = absent || (real && std::isnan(*real));
  switch (column) {
    case NullColumn::kStr: return absent || none;
    case NullColumn::kObject: return value == NullValue::kNone ? none : value == NullValue::kNaN && nan;
    case NullColumn::kFloat: return value == NullValue::kNaN && (nan || none);
    case NullColumn::kDatetime: return value == NullValue::kNaT && (absent || none || (text && (text->empty() || *text == "NaT")));
    default: return false;
  }
}
// Round FI: isin on a datetime64 column first converts a value list whose
// other values are datetimes of one timezone (naive, or aware at one offset)
// into a datetime array, where None and NaN become NaT: with the column's
// awareness they then match its NaT cells as NaT does. Any other list
// compares value by value, NaT alone matching NaT (observed black-box,
// pandas 3.0.5, fi p/isin.py and p/isin2.py; sweep fi q/xe2.py on o92 and
// q36: [ts, None] kept the events and objects without a time).
// Round FJ: when that array has the other awareness (naive datetimes on an
// aware column, or aware ones of one offset on a naive column) pandas
// finds the two incompatible and matches nothing at all, NaT included
// (observed black-box, fj p/isin5.py; sweep fj q/xe3.py on o95 and q38:
// [naive ts, NaT] kept nothing on an aware column, native kept its NaT
// rows).
// The converted array also holds the datetimes at the column's unit,
// floored (as_unit): a value finer than the column's microseconds matches
// the cell it falls in (fj t4/k1.json, k3.json: read_ocel2_json keeps
// microseconds, so 10:00:00.0000005 matches a 10:00:00 cell).
enum class DatetimeValueList { kAsGiven, kNullsAsNaT, kNothing };
DatetimeValueList datetime_value_list(const std::vector<OcelEventAttributeFilterValue>& values, bool naive_column) {
  std::optional<std::pair<bool, std::int32_t>> zone;
  for (const auto& value : values) {
    if (null_value(value)) continue;
    const auto* stamp = std::get_if<ParsedExactTimestamp>(&value);
    if (stamp == nullptr) return DatetimeValueList::kAsGiven;
    const std::pair<bool, std::int32_t> here{stamp->timezone_aware, stamp->timezone_aware ? stamp->offset_minutes : 0};
    if (zone && *zone != here) return DatetimeValueList::kAsGiven;
    zone = here;
  }
  if (!zone) return DatetimeValueList::kAsGiven;
  return zone->first != naive_column ? DatetimeValueList::kNullsAsNaT : DatetimeValueList::kNothing;
}
// Round FJ: the step (in nanoseconds) of a datetime64 column's unit: the
// readers keep microseconds unless a time text has more than six fraction
// digits (an OCEL CSV time; pandas parses the column at nanoseconds then,
// fj t4/c1.csv), a naive CSV column says its unit.
bool nanosecond_text(std::string_view text) {
  const auto dot = text.find('.');
  if (dot == std::string_view::npos) return false;
  std::size_t digits = 0;
  while (dot + 1 + digits < text.size() && std::isdigit(static_cast<unsigned char>(text[dot + 1 + digits]))) ++digits;
  return digits > 6;
}
template <typename Records>
std::uint32_t datetime_column_step(const Records& records, std::string_view key) {
  for (const auto& record : records)
    for (const auto& attribute : record.attributes)
      if (attribute.key == key)
        if (const auto* text = std::get_if<std::string>(&attribute.value); text && nanosecond_text(*text)) return 1;
  return 1000;
}
std::uint32_t event_time_step(const Ocel& log) {
  if (log.naive_event_time_unit == "ns") return 1;
  if (log.naive_event_time_unit == "s") return 1000000000;
  if (log.naive_event_time_unit == "us") return 1000;
  // Round FK: an aware column at nanoseconds keeps its unit after the rows
  // that made it so are gone (dropped by the reader, filtered, split away).
  if (log.nanosecond_event_times) return 1;
  for (const auto& event : log.events)
    if (nanosecond_text(event.timestamp)) return 1;
  return 1000;
}
std::vector<OcelEventAttributeFilterValue> datetimes_at_step(std::vector<OcelEventAttributeFilterValue> values,
                                                             std::uint32_t step) {
  for (auto& value : values)
    if (auto* stamp = std::get_if<ParsedExactTimestamp>(&value)) stamp->nanoseconds -= stamp->nanoseconds % step;
  return values;
}
bool naive_datetime_column(const ocel_frame::Columns& frame, const std::string& key) {
  const auto* stats = frame.stats(key);
  return stats != nullptr && stats->has_naive_date;
}
bool attribute_absent(const std::vector<OcelAttribute>& attributes, std::string_view key) {
  return std::none_of(attributes.begin(), attributes.end(), [&](const OcelAttribute& attribute) { return attribute.key == key; });
}

// Round FA: whether a candidate of a date-declared column compares as a
// datetime: a timestamp text (or "NaT") and a missing cell (NaT) do; a plain
// text or a number under the key stays a scalar of the reference frame's
// object column, which pm4py's isin compares as it is (observed black-box,
// bank c2/c61: `<string key="z" value=""/>` and `<float key="z">` next to
// `<date>`s of the same object type match "" and 1.5). An explicit column
// kind keeps its comparison.
bool date_like_candidate(const OcelValue& candidate) {
  if (std::holds_alternative<std::nullptr_t>(candidate)) return true;
  if (const auto* real = std::get_if<double>(&candidate)) return std::isnan(*real);
  if (const auto* text = std::get_if<std::string>(&candidate))
    return *text == "NaT" || parse_timestamp_exact(*text).has_value();
  return false;
}

bool attribute_filter_datetime_equal(
    const OcelValue& candidate, const OcelEventAttributeFilterValue& value) {
  const auto* text = std::get_if<std::string>(&candidate);
  if (std::holds_alternative<OcelAttributeNaT>(value)) {
    if (std::holds_alternative<std::nullptr_t>(candidate)) return true;
    if (const auto* real = std::get_if<double>(&candidate)) return std::isnan(*real);
    return text && *text == "NaT";
  }
  const auto* other = std::get_if<ParsedExactTimestamp>(&value);
  const auto instant = text ? parse_timestamp_exact(*text) : std::nullopt;
  return other && instant && event_filter_instant_equal(*instant, *other);
}

bool event_filter_timestamp_column(const Ocel& log, const OcelEvent& event,
                                   std::string_view key,
                                   OcelEventAttributeColumnKind kind) {
  if (kind != OcelEventAttributeColumnKind::kAutomatic)
    return kind == OcelEventAttributeColumnKind::kTimestamp;
  if (key == "ocel:timestamp") return true;
  const auto type = log.event_type_attributes.find(event.activity);
  if (type == log.event_type_attributes.end()) return false;
  const auto attribute = type->second.find(std::string(key));
  return attribute != type->second.end() &&
         (attribute->second.find("date") != std::string::npos ||
          attribute->second.find("time") != std::string::npos);
}

// Round FB: the window on an attribute column compares the events frame's
// column with two aware datetimes (`series >= lower`), which raises unless
// every cell the comparison meets is an aware datetime (observed black-box,
// pandas 3.0.5): an int64, float64 or bool column raises at its first cell
// (a NaN of a float64 column too), a naive datetime64 one for its dtype;
// an object column compares cell by cell in frame order, skipping missing
// cells (None, NaN), and the first text, number, boolean or naive datetime
// raises. Native compared the timestamp texts and skipped everything else.
// A date-declared text counts as a datetime as the frame typing reads it
// (ocel_frame::reference_date_value); the rest of the filter then compares
// the aware ones as before.
void check_event_attribute_window_column(const Ocel& log, std::string_view key) {
  const std::string name(key);
  const auto frame = ocel_frame::event_frame(log, true);
  if (log.events.empty()) {
    // Round FC: a frame without rows compares nothing, save that a naive
    // datetime64 column raises for its dtype; a filter's result keeps its
    // source's dtypes (the frame hint's dropped rows; observed black-box:
    // o73's o2t73_0019 after a negated object type filter keeps no event;
    // pandas 3.0.5 passes an empty int64, float64, bool, object, str or
    // aware datetime64 column).
    const auto* stats = frame.stats(name);
    if (frame.dtype(name) == ocel_frame::Dtype::kDatetime && stats != nullptr && stats->has_naive_date)
      throw std::invalid_argument("TypeError: Invalid comparison between dtype=datetime64[us] and datetime");
    return;
  }
  const auto refuse = [](std::string_view type) {
    throw std::invalid_argument(std::string("TypeError: '>=' not supported between instances of '") +
                                std::string(type) + "' and 'datetime.datetime'");
  };
  const auto naive = [] {
    throw std::invalid_argument("TypeError: can't compare offset-naive and offset-aware datetimes");
  };
  switch (frame.dtype(name)) {
    case ocel_frame::Dtype::kEmpty: {
      // A column of nulls alone: pandas builds it float64 when a row lacks
      // the key (NaN next to None) and object when every row holds a null
      // (observed black-box: o72's o2t72_0040, one null "d" among four
      // events, raises 'float'); an all-NULL SQLite table column is object.
      // Round FC: read_ocel_csv reads its files as str, so its column of
      // nulls is a str one and compares nothing (OcelFrameHint::str_columns;
      // observed black-box: q26's files whose column only empty cells hold).
      if (log.event_frame_hint.str_columns) return;
      // Round FH: the rows a reader or a filter dropped count too: their
      // nulls keep the column object (None), one of them lacking the key
      // makes it float64 (Columns::all_nulls; observed black-box, bank o89's
      // JSON files whose unrelated events hold the column's nulls).
      if (frame.all_nulls(name)) return;
      refuse("float");
      return;
    }
    case ocel_frame::Dtype::kInt64: refuse("int"); return;
    case ocel_frame::Dtype::kFloat64: refuse("float"); return;
    case ocel_frame::Dtype::kBool: refuse("bool"); return;
    case ocel_frame::Dtype::kDatetime:
      if (const auto* stats = frame.stats(name); stats && stats->has_naive_date)
        throw std::invalid_argument("TypeError: Invalid comparison between dtype=datetime64[us] and datetime");
      return;
    case ocel_frame::Dtype::kObject: break;
  }
  for (const auto& event : log.events) {
    const auto found = std::find_if(event.attributes.begin(), event.attributes.end(),
                                    [&](const OcelAttribute& attribute) { return attribute.key == key; });
    if (found == event.attributes.end()) continue;
    const auto* attribute = &*found;
    const auto& value = attribute->value;
    if (std::holds_alternative<std::nullptr_t>(value)) continue;
    if (const auto* real = std::get_if<double>(&value)) {
      if (std::isnan(*real)) continue;
      refuse("float");
    }
    if (std::holds_alternative<bool>(value)) refuse("bool");
    if (std::holds_alternative<std::int64_t>(value)) refuse("int");
    if (!attribute->text && std::get<std::string>(value) == "NaT" &&
        ocel_frame::declared_date(log.event_type_attributes, event.activity, name)) continue;
    if (!ocel_frame::reference_date_value(log.event_type_attributes, event.activity, *attribute)) refuse("str");
    if (ocel_frame::naive_timestamp_text(std::get<std::string>(value))) naive();
  }
}

ParsedExactTimestamp event_filter_timestamp_bound(
    const OcelEventTimestampBound& bound) {
  if (const auto* datetime = std::get_if<ParsedExactTimestamp>(&bound)) {
    auto result = *datetime;
    // The public filter replaces tzinfo with UTC without converting the local
    // clock. Reconstruct that clock from the parsed instant's stored offset.
    const auto delta = std::int64_t{result.offset_minutes} * 60;
    if ((delta > 0 && result.seconds > std::numeric_limits<std::int64_t>::max() - delta) ||
        (delta < 0 && result.seconds < std::numeric_limits<std::int64_t>::min() - delta))
      throw std::invalid_argument("OCEL timestamp bound is out of range");
    result.seconds += delta;
    result.timezone_aware = true;
    result.offset_minutes = 0;
    return result;
  }
  const auto& text = std::get<std::string>(bound);
  const auto invalid = [&]() -> ParsedExactTimestamp {
    throw std::invalid_argument("time data '" + text +
        "' does not match format '%Y-%m-%d %H:%M:%S'");
  };
  std::istringstream input{text};
  input.imbue(std::locale::classic());
  std::tm calendar{};
  calendar.tm_year = std::numeric_limits<int>::min();
  calendar.tm_mon = calendar.tm_mday = calendar.tm_hour =
      calendar.tm_min = calendar.tm_sec = -1;
  input >> std::get_time(&calendar, "%Y-%m-%d %H:%M:%S");
  if (input.fail() || calendar.tm_year == std::numeric_limits<int>::min() ||
      calendar.tm_mon < 0 || calendar.tm_mday < 0 || calendar.tm_hour < 0 ||
      calendar.tm_min < 0 || calendar.tm_sec < 0) return invalid();
  if (input.peek() != std::char_traits<char>::eof()) {
    std::string remaining;
    std::getline(input, remaining, '\0');
    throw std::invalid_argument("unconverted data remains: " + remaining);
  }
  std::ostringstream normalized;
  normalized.imbue(std::locale::classic());
  normalized << std::setfill('0') << std::setw(4) << calendar.tm_year + 1900
             << '-' << std::setw(2) << calendar.tm_mon + 1
             << '-' << std::setw(2) << calendar.tm_mday << 'T'
             << std::setw(2) << calendar.tm_hour << ':'
             << std::setw(2) << calendar.tm_min << ':'
             << std::setw(2) << calendar.tm_sec << 'Z';
  const auto parsed = parse_timestamp_exact(normalized.str());
  return parsed ? *parsed : invalid();
}

bool event_filter_instant_less(const ParsedExactTimestamp& left,
                               const ParsedExactTimestamp& right) {
  return std::tie(left.seconds, left.nanoseconds) <
         std::tie(right.seconds, right.nanoseconds);
}

// Round FJ: the non-exact attribute filters' values (texts, numbers,
// booleans, None) meet the reference frame's column as the exact filters'
// do: None matches by the column's dtype (NullColumn: any missing cell of a
// str column, an explicit None of an object column, nothing in a float64 or
// datetime64 column), and a cell the frame holds as a datetime equals no
// text, number or boolean (observed black-box, pandas 3.0.5, fj p/isin6.py;
// sweep fj q/xn2.py on o95: None kept the events whose time attribute was
// null, and the text of a time kept the rows holding that time).
template <typename Records>
std::optional<NullColumn> plain_filter_null_column(const Ocel& log, const ocel_frame::Columns& frame,
                                                   const Records& records, const std::vector<OcelValue>& values,
                                                   const std::string& key) {
  const bool none = std::any_of(values.begin(), values.end(),
                                [](const OcelValue& value) { return std::holds_alternative<std::nullptr_t>(value); });
  if (!none) return std::nullopt;
  if (log.event_frame_hint.str_columns) return NullColumn::kStr;
  return null_column(frame, records, key);
}
OcelIsinValues without_none(OcelIsinValues values) {
  values.values.erase(std::remove_if(values.values.begin(), values.values.end(),
                                     [](const OcelValue& value) { return std::holds_alternative<std::nullptr_t>(value); }),
                      values.values.end());
  return values;
}
bool plain_attribute_match(const std::vector<OcelAttribute>& attributes, std::string_view key,
                           const std::optional<NullColumn>& nulls, const OcelIsinValues& non_null,
                           OcelNumericColumn column, bool datetime_column) {
  const OcelAttribute* found = nullptr;
  for (const auto& attribute : attributes)
    if (attribute.key == key) {
      found = &attribute;
      break;
    }
  if (nulls && null_cell_match(*nulls, NullValue::kNone, found ? found->value : OcelValue(std::numeric_limits<double>::quiet_NaN()),
                               found == nullptr))
    return true;
  if (found == nullptr) return false;
  if (datetime_column && !found->text && std::holds_alternative<std::string>(found->value) &&
      date_like_candidate(found->value))
    return false;
  return has_attribute_value(attributes, key, non_null, column);
}

}  // namespace

Ocel filter_ocel_event_attribute(const Ocel& log, std::string_view attribute_key,
                                 const std::vector<OcelValue>& values,
                                 bool positive) {
  if (attribute_key.empty()) {
    throw std::invalid_argument("OCEL event attribute key must not be empty");
  }
  // Round DV: an events frame without columns (an empty playout).
  require_ocel_event_column(log, attribute_key);
  const auto column = ocel_numeric_column(log.events, attribute_key);
  const auto column_values = isin_values(values, column);
  const bool canonical = attribute_key == "ocel:eid" || attribute_key == "ocel:activity" || attribute_key == "ocel:timestamp";
  // Round FJ: None by the column's dtype (plain_attribute_match).
  const auto nulls = canonical ? std::nullopt
                               : plain_filter_null_column(log, ocel_frame::event_frame(log, true), log.events, values,
                                                          std::string(attribute_key));
  const auto non_null = nulls ? without_none(column_values) : column_values;
  const auto kept = kept_rows(log.events, [&](const OcelEvent& event) {
    // The id and activity are columns of the reference events frame, so
    // filter_ocel_event_attribute selects on them (ocel:timestamp holds
    // datetimes, which no given value equals, as a missing key matches none).
    const bool matches =
        attribute_key == "ocel:eid" ? contains_value(values, OcelValue(event.id))
        : attribute_key == "ocel:activity" ? contains_value(values, OcelValue(event.activity))
        : canonical ? has_attribute_value(event.attributes, attribute_key, column_values, column)
        : plain_attribute_match(event.attributes, attribute_key, nulls, non_null, column,
                                event_filter_timestamp_column(log, event, attribute_key,
                                                              OcelEventAttributeColumnKind::kAutomatic));
    return positive ? matches : !matches;
  });
  return propagate_event_filter(log, kept);
}

Ocel filter_ocel_event_attribute_exact(
    const Ocel& log, std::string_view attribute_key,
    const std::vector<OcelEventAttributeFilterValue>& values, bool positive,
    OcelEventAttributeColumnKind column_kind) {
  if (!event_filter_column_exists(log, attribute_key))
    throw std::out_of_range("'" + std::string(attribute_key) + "'");
  // Round FD: None, NaT and NaN match by the column's dtype (NullColumn).
  std::optional<NullColumn> nulls;
  const bool null_values = std::any_of(values.begin(), values.end(), [](const auto& value) { return null_value(value).has_value(); });
  const bool datetime_values = std::any_of(values.begin(), values.end(), [](const auto& value) {
    return std::holds_alternative<ParsedExactTimestamp>(value);
  });
  auto datetime_list = DatetimeValueList::kAsGiven;
  std::uint32_t step = 1;
  if (column_kind == OcelEventAttributeColumnKind::kAutomatic && (null_values || datetime_values)) {
    std::optional<NullColumn> column;
    if (attribute_key == "ocel:eid" || attribute_key == "ocel:activity") column = NullColumn::kNever;
    else if (attribute_key == "ocel:timestamp") {
      if (!ocel_raw_event_times(log) && !log.none_event_times) {
        column = NullColumn::kDatetime;
        datetime_list = datetime_value_list(values, !log.naive_event_time_unit.empty());
        step = event_time_step(log);
      }
    } else if (log.event_frame_hint.str_columns) {
      // An OCEL CSV read's columns are str ones (OcelFrameHint::str_columns).
      column = NullColumn::kStr;
    } else {
      const auto frame = ocel_frame::event_frame(log, true);
      column = null_column(frame, log.events, std::string(attribute_key));
      if (column == NullColumn::kDatetime) {
        datetime_list = datetime_value_list(values, naive_datetime_column(frame, std::string(attribute_key)));
        step = datetime_column_step(log.events, attribute_key);
      }
    }
    if (null_values) nulls = column;
  }
  const bool nat_nulls = datetime_list == DatetimeValueList::kNullsAsNaT;
  // Round FJ: the converted array's datetimes at the column's unit.
  const auto used = nat_nulls && step > 1 ? datetimes_at_step(values, step) : values;
  const auto kept = kept_rows(log.events, [&](const OcelEvent& event) {
    if (datetime_list == DatetimeValueList::kNothing) return !positive;
    bool matches = false;
    const auto candidate = event_filter_scalar(event, attribute_key);
    if (nulls) {
      const bool canonical = attribute_key == "ocel:eid" || attribute_key == "ocel:activity" || attribute_key == "ocel:timestamp";
      const bool absent = !canonical && attribute_absent(event.attributes, attribute_key);
      for (const auto& value : values)
        if (const auto kind = null_value(value))
          matches = matches || null_cell_match(*nulls, nat_nulls ? NullValue::kNaT : *kind, candidate, absent);
      if (matches) return matches == positive;
    }
    const auto skip = [&](const OcelEventAttributeFilterValue& value) { return nulls && null_value(value); };
    if (!kept_text_value(event.attributes, attribute_key) &&
        event_filter_timestamp_column(log, event, attribute_key, column_kind) &&
        (column_kind != OcelEventAttributeColumnKind::kAutomatic || date_like_candidate(candidate))) {
      for (const auto& value : used)
        matches = matches || (!skip(value) && attribute_filter_datetime_equal(candidate, value));
    } else {
      for (const auto& value : values)
        matches = matches || (!skip(value) && event_filter_scalar_equal(candidate, value));
    }
    return matches == positive;
  });
  return propagate_event_filter(log, kept);
}

Ocel filter_ocel_events_timestamp_exact(
    const Ocel& log, const OcelEventTimestampBound& from,
    const OcelEventTimestampBound& to, std::string_view timestamp_key, bool reference_frame) {
  const auto lower = event_filter_timestamp_bound(from);
  const auto upper = event_filter_timestamp_bound(to);
  if (!event_filter_column_exists(log, timestamp_key))
    throw std::out_of_range("'" + std::string(timestamp_key) + "'");
  // Round DU: both bounds are aware here (see event_filter_timestamp_bound),
  // so a naive events frame raises (see filter_ocel_events_timestamp).
  if (timestamp_key == "ocel:timestamp" && !log.naive_event_time_unit.empty())
    throw std::invalid_argument("TypeError: Invalid comparison between dtype=datetime64[" +
                                log.naive_event_time_unit + "] and datetime");
  // Round EL: a raw time column (OcelRawTime) compares its first value
  // (observed black-box).
  if (timestamp_key == "ocel:timestamp" && !log.events.empty() && log.events.front().raw_time != OcelRawTime::kNone)
    throw std::invalid_argument(std::string("TypeError: '>=' not supported between instances of '") +
                                ocel_raw_time_type(log.events.front().raw_time) + "' and 'datetime.datetime'");
  if (reference_frame && timestamp_key != "ocel:timestamp") check_event_attribute_window_column(log, timestamp_key);
  const auto kept = kept_rows(log.events, [&](const OcelEvent& event) {
    const auto value = event_filter_scalar(event, timestamp_key);
    const auto* text = std::get_if<std::string>(&value);
    const auto instant = text ? parse_timestamp_exact(*text) : std::nullopt;
    if (!instant) return false;
    if (!instant->timezone_aware)
      throw std::invalid_argument("OCEL timestamp comparison requires timezone-aware source values");
    return !event_filter_instant_less(*instant, lower) &&
           !event_filter_instant_less(upper, *instant);
  });
  return propagate_event_filter(log, kept);
}

Ocel filter_ocel_object_attribute(const Ocel& log,
                                  std::string_view attribute_key,
                                  const std::vector<OcelValue>& values,
                                  bool positive) {
  if (attribute_key.empty()) {
    throw std::invalid_argument("OCEL object attribute key must not be empty");
  }
  if (attribute_key == "ocel:oid" || attribute_key == "ocel:type")
    require_ocel_object_column(log, attribute_key);
  const auto column = ocel_numeric_column(log.objects, attribute_key);
  const auto column_values = isin_values(values, column);
  const bool canonical = attribute_key == "ocel:oid" || attribute_key == "ocel:type";
  // Round FJ: None by the column's dtype (plain_attribute_match).
  const auto nulls = canonical ? std::nullopt
                               : plain_filter_null_column(log, ocel_frame::object_frame(log, true), log.objects, values,
                                                          std::string(attribute_key));
  const auto non_null = nulls ? without_none(column_values) : column_values;
  const auto kept = kept_rows(log.objects, [&](const OcelObject& object) {
    // The id and type are columns of the reference objects frame.
    const bool matches =
        attribute_key == "ocel:oid" ? contains_value(values, OcelValue(object.id))
        : attribute_key == "ocel:type" ? contains_value(values, OcelValue(object.type))
        : plain_attribute_match(object.attributes, attribute_key, nulls, non_null, column,
                                object_filter_timestamp_column(log, object, attribute_key,
                                                               OcelObjectAttributeColumnKind::kAutomatic));
    return positive ? matches : !matches;
  });
  return propagate_object_filter(log, kept);
}

Ocel filter_ocel_object_attribute_exact(
    const Ocel& log, std::string_view attribute_key,
    const std::vector<OcelObjectAttributeFilterValue>& values, bool positive,
    OcelObjectAttributeColumnKind column_kind) {
  if (!object_filter_column_exists(log, attribute_key))
    throw std::out_of_range("'" + std::string(attribute_key) + "'");
  // Round FD: None, NaT and NaN match by the column's dtype (NullColumn).
  std::optional<NullColumn> nulls;
  auto datetime_list = DatetimeValueList::kAsGiven;
  std::uint32_t step = 1;
  const bool null_values = std::any_of(values.begin(), values.end(), [](const auto& value) { return null_value(value).has_value(); });
  const bool datetime_values = std::any_of(values.begin(), values.end(), [](const auto& value) {
    return std::holds_alternative<ParsedExactTimestamp>(value);
  });
  if (column_kind == OcelObjectAttributeColumnKind::kAutomatic && (null_values || datetime_values)) {
    std::optional<NullColumn> column;
    if (attribute_key == "ocel:oid" || attribute_key == "ocel:type") column = NullColumn::kNever;
    // An OCEL CSV read's objects file is read as str too (observed
    // black-box, bank q28; the events frame's hint marks the read).
    else if (log.event_frame_hint.str_columns) column = NullColumn::kStr;
    else {
      const auto frame = ocel_frame::object_frame(log, true);
      column = null_column(frame, log.objects, std::string(attribute_key));
      // Round FI / FJ: a value list of datetimes and nulls (datetime_value_list).
      if (column == NullColumn::kDatetime) {
        datetime_list = datetime_value_list(values, naive_datetime_column(frame, std::string(attribute_key)));
        step = datetime_column_step(log.objects, attribute_key);
      }
    }
    if (null_values) nulls = column;
  }
  const bool nat_nulls = datetime_list == DatetimeValueList::kNullsAsNaT;
  // Round FJ: the converted array's datetimes at the column's unit.
  const auto used = nat_nulls && step > 1 ? datetimes_at_step(values, step) : values;
  const auto kept = kept_rows(log.objects, [&](const OcelObject& object) {
    if (datetime_list == DatetimeValueList::kNothing) return !positive;
    const auto candidate = object_filter_scalar(object, attribute_key);
    if (nulls) {
      const bool canonical = attribute_key == "ocel:oid" || attribute_key == "ocel:type";
      const bool absent = !canonical && attribute_absent(object.attributes, attribute_key);
      bool null_match = false;
      for (const auto& value : values)
        if (const auto kind = null_value(value))
          null_match = null_match || null_cell_match(*nulls, nat_nulls ? NullValue::kNaT : *kind, candidate, absent);
      if (null_match) return positive;
    }
    const auto skip = [&](const OcelObjectAttributeFilterValue& value) { return nulls && null_value(value); };
    const bool datetime = !kept_text_value(object.attributes, attribute_key) &&
                          object_filter_timestamp_column(log, object, attribute_key, column_kind) &&
                          (column_kind != OcelObjectAttributeColumnKind::kAutomatic || date_like_candidate(candidate));
    const bool matches = std::any_of(used.begin(), used.end(), [&](const auto& value) {
      return !skip(value) && (datetime ? attribute_filter_datetime_equal(candidate, value)
                                       : event_filter_scalar_equal(candidate, value));
    });
    return matches == positive;
  });
  return propagate_object_filter(log, kept);
}

Ocel filter_ocel_object_types(const Ocel& log,
                              const std::vector<std::string>& types,
                              bool positive, std::size_t level) {
  require_ocel_object_column(log, "ocel:type");
  const auto selected = string_set(types);
  if (level > 1) {
    IdSet object_ids;
    for (const auto& object : log.objects) {
      if (selected.count(object.type)) object_ids.insert(object.id);
    }
    return filter_ocel_objects(
        log, std::vector<std::string>(object_ids.begin(), object_ids.end()),
        positive, level);
  }
  const auto kept = kept_rows(log.objects, [&](const OcelObject& object) {
    const bool matches = selected.count(object.type) != 0;
    return positive ? matches : !matches;
  });
  return propagate_object_filter(log, kept);
}

Ocel filter_ocel_objects(const Ocel& log,
                         const std::vector<std::string>& object_ids,
                         bool positive, std::size_t level) {
  // Round DV: a deeper level walks the relations from their event ids first.
  if (level > 1) require_ocel_relation_column(log, "ocel:eid");
  require_ocel_object_column(log, "ocel:oid");
  const auto selected = string_set(object_ids);
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto keep = [&](const auto& matches) {
    return kept_rows(log.objects, [&](const OcelObject& object) { return matches(object) == positive; });
  };
  if (level > 1) {
    Flags reached;
    const bool listed = std::find(ids.object_of.begin(), ids.object_of.end(), kNoPlace) == ids.object_of.end();
    if (listed && reached_objects(log, ids, selected, level, reached)) {
      auto rows = rows_of_ids(log.objects, reached, ids.objects);
      if (!positive)
        for (auto& row : rows) row = row == 0;
      return propagate_object_filter(log, rows, ids);
    }
    // An id nobody lists: the graph names it.
    const auto expanded = expand_object_ids(log, selected, level);
    return propagate_object_filter(log, keep([&](const OcelObject& object) { return expanded.contains(object.id); }), ids);
  }
  return propagate_object_filter(log, keep([&](const OcelObject& object) { return selected.contains(object.id); }), ids);
}

Ocel filter_ocel_events(const Ocel& log,
                        const std::vector<std::string>& event_ids,
                        bool positive) {
  // Round DV: an events frame without columns (an empty playout).
  require_ocel_event_column(log, "ocel:eid");
  const auto selected = string_set(event_ids);
  const auto kept = kept_rows(log.events, [&](const OcelEvent& event) {
    const bool matches = selected.count(event.id) != 0;
    return positive ? matches : !matches;
  });
  return propagate_event_filter(log, kept);
}

Ocel filter_ocel_events_timestamp(const Ocel& log, std::string_view from,
                                  std::string_view to) {
  const auto parse_bound = [](std::string_view text, double fallback) {
    if (text.empty()) return fallback;
    const auto parsed = parse_timestamp(text);
    if (!parsed) throw std::invalid_argument("invalid OCEL timestamp bound");
    return *parsed;
  };
  const double lower =
      parse_bound(from, -std::numeric_limits<double>::infinity());
  const double upper =
      parse_bound(to, std::numeric_limits<double>::infinity());
  // Round DV: an empty playout's events frame has no timestamp at all.
  require_ocel_event_column(log, "ocel:timestamp");
  // Round DU: the reference compares the events frame with aware bounds, so
  // a naive frame (an OCEL CSV import without offsets, a playout) raises,
  // empty or not (black-box).
  if (!log.naive_event_time_unit.empty())
    throw std::invalid_argument("TypeError: Invalid comparison between dtype=datetime64[" +
                                log.naive_event_time_unit + "] and datetime");
  // Round EL: a raw time column (OcelRawTime) compares its first value
  // (observed black-box).
  if (!log.events.empty() && log.events.front().raw_time != OcelRawTime::kNone)
    throw std::invalid_argument(std::string("TypeError: '>=' not supported between instances of '") +
                                ocel_raw_time_type(log.events.front().raw_time) + "' and 'datetime.datetime'");
  // Reversed bounds select no event, so the result is an empty OCEL, as in
  // the reference.
  const auto kept = kept_rows(log.events, [&](const OcelEvent& event) {
    const auto instant = parse_timestamp(event.timestamp);
    return instant && *instant >= lower && *instant <= upper;
  });
  return propagate_event_filter(log, kept);
}

Ocel filter_ocel_activity_type_matching(
    const Ocel& log,
    const std::map<std::string, std::vector<std::string>>& allowed) {
  // Round DV: a degenerate relations frame (see ocel_relations_frame_degenerate).
  require_ocel_relation_column(log, "ocel:activity");
  // Round EP: a reference read without relations has float64 relation
  // columns (Ocel::untyped_relations), and the filter adds its separator
  // text to the activity column (black-box).
  if (log.relations.empty() && log.untyped_relations)
    throw std::invalid_argument(
        "UFuncTypeError: ufunc 'add' did not contain a loop with signature matching types (dtype('float64'), "
        "dtype('<U4')) -> None");
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto event_row = first_rows(log.events, ids.events, ids.event_row);
  const auto object_row = first_rows(log.objects, ids.objects, ids.object_row);
  // By object place: the activities its type allows.
  std::vector<const std::vector<std::string>*> allowed_of(ids.objects.size());
  for (std::size_t object = 0; object < allowed_of.size(); ++object)
    if (const auto found = allowed.find(log.objects[object_row[object]].type); found != allowed.end())
      allowed_of[object] = &found->second;
  Flags relations(log.relations.size());
  detail::in_parallel_parts(relations.size(), kRowsEach, [&](std::size_t begin, std::size_t end) {
    for (std::size_t i = begin; i < end; ++i) {
      if (!ids.listed(i)) continue;
      const auto* activities = allowed_of[ids.object_of[i]];
      relations[i] = activities != nullptr &&
                     std::find(activities->begin(), activities->end(),
                               log.events[event_row[ids.event_of[i]]].activity) != activities->end();
    }
  });
  return propagate_relation_filter(log, std::move(relations), ids);
}

std::map<std::string, std::map<std::string, std::size_t>>
ocel_event_object_type_counts(const Ocel& log) {
  std::unordered_map<std::string, std::string> object_types;
  object_types.reserve(log.objects.size());
  for (const auto& object : log.objects) {
    object_types.emplace(object.id, object.type);
  }

  std::map<std::string, std::map<std::string, std::size_t>> result;
  for (const auto& relation : log.relations) {
    const auto object_it = object_types.find(relation.object_id);
    if (object_it == object_types.end()) continue;
    ++result[relation.event_id][object_it->second];
  }
  return result;
}

namespace {
// The events that hold each type of `minimum` at least once and as often as
// `meets` asks, of those with a listed object.
template <typename Minimum, typename Meets>
Ocel keep_object_type_counts(const Ocel& log, const std::map<std::string, Minimum>& minimum, const Meets& meets) {
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto object_row = first_rows(log.objects, ids.objects, ids.object_row);
  Flags event_ids(ids.events.size());
  for (std::size_t i = 0; i < ids.event_of.size(); ++i)
    if (ids.listed(i)) event_ids[ids.event_of[i]] = 1;
  for (const auto& [type, least] : minimum) {
    Flags of_type(ids.objects.size());
    for (std::size_t object = 0; object < of_type.size(); ++object)
      of_type[object] = log.objects[object_row[object]].type == type;
    std::vector<std::uint32_t> count(ids.events.size());
    for (std::size_t i = 0; i < ids.event_of.size(); ++i)
      if (ids.listed(i) && of_type[ids.object_of[i]]) ++count[ids.event_of[i]];
    for (std::size_t event = 0; event < count.size(); ++event)
      if (count[event] == 0 || !meets(count[event], least)) event_ids[event] = 0;
  }
  return propagate_event_filter(log, rows_of_ids(log.events, event_ids, ids.events), ids);
}
}  // namespace

Ocel filter_ocel_events_object_type_counts(
    const Ocel& log,
    const std::map<std::string, std::size_t>& minimum_counts) {
  require_ocel_relation_column(log, "ocel:eid");
  // Round FD: it groups the relations by their type (a temporary column
  // may drop it).
  require_ocel_relation_column_kept(log, "ocel:type", true);
  return keep_object_type_counts(log, minimum_counts,
                                 [](std::size_t count, std::size_t minimum) { return count >= minimum; });
}

namespace {
bool meets_object_type_count(std::size_t count,
                             const OcelObjectTypeCountThreshold& minimum) {
  if (const auto* integer = std::get_if<TokenInteger>(&minimum))
    return TokenInteger{count} >= *integer;
  const double threshold = std::get<double>(minimum);
  if (std::isnan(threshold)) return false;
  if (threshold <= 0.0) return true;
  // Comparing through double(count) would round exact counts above 2^53.
  // Range-check the threshold before converting its integral ceiling.
  if (threshold >= std::ldexp(1.0, std::numeric_limits<std::size_t>::digits))
    return false;
  return count >= static_cast<std::size_t>(std::ceil(threshold));
}
}  // namespace

Ocel filter_ocel_events_object_type_counts_exact(
    const Ocel& log,
    const std::map<std::string, OcelObjectTypeCountThreshold>& minimum_counts) {
  require_ocel_relation_column(log, "ocel:eid");
  // Round FD: it groups the relations by their type (a temporary column
  // may drop it).
  require_ocel_relation_column_kept(log, "ocel:type", true);
  return keep_object_type_counts(log, minimum_counts, meets_object_type_count);
}

namespace {

Ocel filter_ocel_lifecycle_events_per_object_type(const Ocel& log,
                                                   std::string_view object_type,
                                                   bool first) {
  require_ocel_relation_column(log, "ocel:type");
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto object_row = first_rows(log.objects, ids.objects, ids.object_row);
  constexpr auto kNone = std::numeric_limits<std::size_t>::max();
  std::vector<std::size_t> relation_of(ids.objects.size(), kNone);  // each object's first, or last
  for (std::size_t i = 0; i < ids.object_of.size(); ++i)
    if (ids.object_of[i] != kNoPlace && (!first || relation_of[ids.object_of[i]] == kNone)) relation_of[ids.object_of[i]] = i;
  Flags event_ids(ids.events.size());
  for (std::size_t object = 0; object < relation_of.size(); ++object) {
    if (relation_of[object] == kNone || log.objects[object_row[object]].type != object_type) continue;
    if (const auto event = ids.event_of[relation_of[object]]; event != kNoPlace) event_ids[event] = 1;
  }
  return propagate_event_filter(log, rows_of_ids(log.events, event_ids, ids.events), ids);
}

}  // namespace

Ocel filter_ocel_start_events_per_object_type(const Ocel& log,
                                              std::string_view object_type) {
  return filter_ocel_lifecycle_events_per_object_type(log, object_type, true);
}

Ocel filter_ocel_end_events_per_object_type(const Ocel& log,
                                            std::string_view object_type) {
  return filter_ocel_lifecycle_events_per_object_type(log, object_type, false);
}

Ocel filter_ocel_activities_connected_object_type(
    const Ocel& log, std::string_view object_type) {
  require_ocel_relation_column(log, "ocel:type");
  // Round FD: then its activity (a temporary column may drop it).
  require_ocel_relation_column_kept(log, "ocel:activity");
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto event_row = first_rows(log.events, ids.events, ids.event_row);
  const auto object_row = first_rows(log.objects, ids.objects, ids.object_row);
  Flags of_type(ids.objects.size()), connected(ids.events.size());
  for (std::size_t object = 0; object < of_type.size(); ++object)
    of_type[object] = log.objects[object_row[object]].type == object_type;
  for (std::size_t i = 0; i < ids.event_of.size(); ++i)
    if (ids.listed(i) && of_type[ids.object_of[i]]) connected[ids.event_of[i]] = 1;
  std::unordered_set<std::string_view> activities;
  for (std::size_t event = 0; event < connected.size(); ++event)
    if (connected[event]) activities.insert(log.events[event_row[event]].activity);
  Flags event_ids(ids.events.size()), relations(ids.event_of.size());
  for (std::size_t event = 0; event < event_ids.size(); ++event)
    event_ids[event] = activities.contains(log.events[event_row[event]].activity);
  for (std::size_t i = 0; i < relations.size(); ++i)
    relations[i] = ids.event_of[i] != kNoPlace && event_ids[ids.event_of[i]];
  return propagate_relation_filter(log, std::move(relations), ids);
}

namespace {
// The objects of the components that hold one of the objects flagged in `seeds`.
Ocel keep_components_with(const Ocel& log, const ocel_ids::Relations& ids, const Flags& seeds) {
  const ObjectComponents components(log, ids);
  Flags chosen(components.size.size());
  for (std::size_t object = 0; object < seeds.size(); ++object)
    if (seeds[object] && components.of[object] != kNoPlace) chosen[components.of[object]] = 1;
  return propagate_object_filter(log, components.rows(log, ids, chosen), ids);
}
}  // namespace

Ocel filter_ocel_object_values(const Ocel& log, const OcelObjectValueFilter& filter) {
  const bool ranged = filter.at_least || filter.at_most;
  if (ranged ? !filter.values.empty() : filter.values.empty())
    throw std::invalid_argument("The filter needs either values to keep or a lower or upper limit.");
  const ocel_values::Changes changes(log);
  const auto field = static_cast<std::uint32_t>(
      std::find(changes.fields().begin(), changes.fields().end(), filter.attribute) - changes.fields().begin());
  const auto wanted = string_set(filter.values);
  const auto meets = [&](const OcelValue& value) {
    if (!ranged) {
      if (const auto* text = std::get_if<std::string>(&value)) return wanted.contains(*text);
      return wanted.contains(ocel_values::shown(value));
    }
    const auto* whole = std::get_if<std::int64_t>(&value);
    const auto* real = std::get_if<double>(&value);
    if (whole == nullptr && real == nullptr) return false;
    const auto number = whole ? static_cast<double>(*whole) : *real;
    return (!filter.at_least || number >= *filter.at_least) && (!filter.at_most || number <= *filter.at_most);
  };
  // Over the values the object has, one after the other; an empty one says nothing.
  const auto matches = [&](std::size_t row) {
    const OcelValue* last = nullptr;
    bool any = false;
    const auto take = [&](const OcelValue& value) {  // whether that settles it
      if (!ocel_values::present(value)) return false;
      const bool first = last == nullptr;
      last = &value;
      if (filter.moment == OcelValueMoment::kLast || (filter.moment == OcelValueMoment::kFirst && !first)) return false;
      any = any || meets(value);
      return any;
    };
    for (const auto& attribute : log.objects[row].attributes)
      if (attribute.key == filter.attribute) {
        if (take(attribute.value)) return true;
        break;
      }
    if (field < changes.fields().size()) {
      const auto [from, to] = changes.of(row);
      for (auto step = from; step != to; ++step)
        if (step->field == field && take(step->change->value)) return true;
    }
    if (last == nullptr) return !ranged && wanted.contains(std::string());
    return filter.moment == OcelValueMoment::kLast && meets(*last);
  };
  Flags kept(log.objects.size());
  detail::in_parallel_parts(log.objects.size(), 5'000, [&](std::size_t begin, std::size_t end) {
    for (auto row = begin; row < end; ++row)
      if (log.objects[row].type == filter.object_type) kept[row] = matches(row) == filter.positive;
  });
  return ocel_log_of_objects(log, filter.object_type, kept);
}

Ocel ocel_log_of_objects(const Ocel& log, const std::string& object_type, const std::vector<char>& kept) {
  if (kept.size() != log.objects.size()) throw std::invalid_argument("One flag is needed for each object of the log.");
  if (std::none_of(log.objects.begin(), log.objects.end(), [&](const auto& object) { return object.type == object_type; }))
    throw std::invalid_argument("The log has no objects of type " + object_type + ".");
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  Flags events(ids.events.size()), relations(log.relations.size());
  const auto place_of = [&](std::size_t i) { return ids.object_row[ids.object_of[i]]; };
  for (std::size_t i = 0; i < relations.size(); ++i)
    if (ids.listed(i) && kept[place_of(i)] && log.objects[place_of(i)].type == object_type) events[ids.event_of[i]] = 1;
  for (std::size_t i = 0; i < relations.size(); ++i)
    relations[i] = ids.listed(i) && events[ids.event_of[i]] && (kept[place_of(i)] || log.objects[place_of(i)].type != object_type);
  return propagate_relation_filter(log, std::move(relations), ids);
}

Ocel filter_ocel_cc_object(const Ocel& log, std::string_view object_id) {
  require_ocel_relation_column(log, "ocel:eid");
  require_ocel_object_column(log, "ocel:oid");
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto object = ids.objects.find(object_id);
  Flags seeds(ids.objects.size());
  if (object == kNoPlace) return propagate_object_filter(log, Flags(log.objects.size()), ids);
  seeds[object] = 1;
  const ObjectComponents components(log, ids);
  if (components.of[object] != kNoPlace) {
    Flags chosen(components.size.size());
    chosen[components.of[object]] = 1;
    return propagate_object_filter(log, components.rows(log, ids, chosen), ids);
  }
  return propagate_object_filter(log, rows_of_ids(log.objects, seeds, ids.objects), ids);  // it alone
}

Ocel filter_ocel_cc_length(const Ocel& log, std::size_t minimum_size,
                           std::size_t maximum_size) {
  require_ocel_relation_column(log, "ocel:eid");
  require_ocel_object_column(log, "ocel:oid");
  if (minimum_size > maximum_size) {
    throw std::invalid_argument(
        "OCEL connected-component size bounds are reversed");
  }
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const ObjectComponents components(log, ids);
  Flags chosen(components.size.size());
  for (std::size_t i = 0; i < chosen.size(); ++i)
    chosen[i] = components.size[i] >= minimum_size && components.size[i] <= maximum_size;
  return propagate_object_filter(log, components.rows(log, ids, chosen), ids);
}

Ocel filter_ocel_cc_object_type(const Ocel& log, std::string_view object_type,
                                bool positive) {
  require_ocel_object_column(log, "ocel:type");
  require_ocel_relation_column(log, "ocel:eid");
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto object_row = first_rows(log.objects, ids.objects, ids.object_row);
  Flags seeds(ids.objects.size());
  for (std::size_t object = 0; object < seeds.size(); ++object)
    seeds[object] = (log.objects[object_row[object]].type == object_type) == positive;
  return keep_components_with(log, ids, seeds);
}

Ocel filter_ocel_cc_activity(const Ocel& log, std::string_view activity) {
  // Round DV: an empty playout fails on its events frame's activity first.
  require_ocel_event_column(log, "ocel:activity");
  require_ocel_relation_column(log, "ocel:eid");
  require_ocel_object_column(log, "ocel:oid");
  const auto numbered = ocel_ids::relations_of(log);
  const auto& ids = *numbered;
  const auto event_row = first_rows(log.events, ids.events, ids.event_row);
  Flags seeds(ids.objects.size());
  for (std::size_t i = 0; i < ids.event_of.size(); ++i)
    if (ids.listed(i) && log.events[event_row[ids.event_of[i]]].activity == activity) seeds[ids.object_of[i]] = 1;
  return keep_components_with(log, ids, seeds);
}

}  // namespace minera
