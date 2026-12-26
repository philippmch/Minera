// Places for the ids of an object-centric log.
#pragma once

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <numeric>
#include <string_view>
#include <utility>
#include <vector>

#include "minera/ocel.hpp"
#include "parallel_parts.hpp"

namespace minera::ocel_ids {

inline constexpr std::uint32_t kNoPlace = 0xffffffffu;

// Numbers distinct ids 0, 1, 2... in the order they are added. A log names
// each of its events and objects in ten or more relations, and the
// discoveries ask for them by id again and again: numbers once, then arrays
// (round MT). The ids are views: their strings have to stay where they are.
class PlaceTable {
 public:
  explicit PlaceTable(std::size_t expected = 0) {
    std::size_t slots = 16;
    while (slots < expected * 2) slots *= 2;
    slots_.resize(slots);
    ids_.reserve(expected);
  }

  // The id's place, a new one when it has none.
  std::uint32_t add(std::string_view id) {
    if ((ids_.size() + 1) * 2 > slots_.size()) grow();
    const auto hash = std::hash<std::string_view>{}(id);
    auto& slot = slots_[slot_of(id, hash)];
    if (slot.place == kNoPlace) {
      slot = {static_cast<std::uint32_t>(hash >> 32), static_cast<std::uint32_t>(ids_.size())};
      ids_.push_back(id);
    }
    return slot.place;
  }

  [[nodiscard]] std::uint32_t find(std::string_view id) const {
    return slots_[slot_of(id, std::hash<std::string_view>{}(id))].place;
  }
  [[nodiscard]] bool contains(std::string_view id) const { return find(id) != kNoPlace; }
  [[nodiscard]] std::size_t size() const { return ids_.size(); }
  [[nodiscard]] std::string_view id(std::uint32_t place) const { return ids_[place]; }

 private:
  struct Slot {
    std::uint32_t mark = 0;  // the hash's upper half
    std::uint32_t place = kNoPlace;
  };

  // The slot the id has, or the free one it would take.
  [[nodiscard]] std::size_t slot_of(std::string_view id, std::size_t hash) const {
    const auto mark = static_cast<std::uint32_t>(hash >> 32);
    std::size_t at = hash & (slots_.size() - 1);
    while (slots_[at].place != kNoPlace && (slots_[at].mark != mark || ids_[slots_[at].place] != id))
      at = (at + 1) & (slots_.size() - 1);
    return at;
  }

  void grow() {
    std::vector<Slot> old(slots_.size() * 2);
    old.swap(slots_);
    for (const auto& slot : old) {
      if (slot.place == kNoPlace) continue;
      std::size_t at = std::hash<std::string_view>{}(ids_[slot.place]) & (slots_.size() - 1);
      while (slots_[at].place != kNoPlace) at = (at + 1) & (slots_.size() - 1);
      slots_[at] = slot;
    }
  }

  std::vector<Slot> slots_;
  std::vector<std::string_view> ids_;
};

// A log's relations with places for ids. An id the log lists twice has one
// place, and stands for the last row that names it, as in a map filled row
// by row.
struct Relations {
  PlaceTable events, objects;
  std::vector<std::uint32_t> event_row, object_row;    // by place: the row in log.events, log.objects
  std::vector<std::uint32_t> event_of, object_of;      // by relation: a place, or kNoPlace for an id not listed

  explicit Relations(const Ocel& log) : events(log.events.size()), objects(log.objects.size()) {
    const auto number = [](const auto& rows, PlaceTable& table, std::vector<std::uint32_t>& row_of) {
      row_of.reserve(rows.size());
      for (std::size_t row = 0; row < rows.size(); ++row) {
        const auto place = table.add(rows[row].id);
        if (place == row_of.size()) row_of.push_back(0);
        row_of[place] = static_cast<std::uint32_t>(row);
      }
    };
    detail::in_parallel_tasks(2, log.events.size() + log.objects.size(), 50000, [&](std::size_t i) {
      if (i == 0) number(log.events, events, event_row);
      else number(log.objects, objects, object_row);
    });
    event_of.resize(log.relations.size());
    object_of.resize(log.relations.size());
    detail::in_parallel_parts(log.relations.size(), 50000, [&](std::size_t begin, std::size_t end) {
      for (std::size_t i = begin; i < end; ++i) {
        const auto& relation = log.relations[i];
        // Mostly an event's relations stand together.
        event_of[i] = i != begin && log.relations[i - 1].event_id == relation.event_id ? event_of[i - 1]
                                                                                       : events.find(relation.event_id);
        object_of[i] = objects.find(relation.object_id);
      }
    });
  }
  [[nodiscard]] bool listed(std::size_t relation) const {
    return event_of[relation] != kNoPlace && object_of[relation] != kNoPlace;
  }
};

// The places of `table` in the order of their ids' texts.
inline std::vector<std::uint32_t> by_id(const PlaceTable& table) {
  std::vector<std::uint32_t> places(table.size());
  std::iota(places.begin(), places.end(), 0u);
  const auto before = [&](std::uint32_t a, std::uint32_t b) { return table.id(a) < table.id(b); };
  if (!std::is_sorted(places.begin(), places.end(), before)) detail::sort_in_parallel(places, before);
  return places;
}

// Each object's relations, in the order of the log's events (the order of
// the relations among those of one event).
struct ObjectSequences {
  std::vector<std::uint32_t> start;     // by object place, and one past the last
  std::vector<std::uint32_t> relation;  // rows of log.relations

  ObjectSequences(const Relations& ids) : start(ids.objects.size() + 1) {
    const auto rows = static_cast<std::uint32_t>(ids.event_of.size());
    for (std::uint32_t i = 0; i < rows; ++i)
      if (ids.listed(i)) ++start[ids.object_of[i] + 1];
    std::partial_sum(start.begin(), start.end(), start.begin());
    relation.resize(start.back());
    auto next = start;
    for (std::uint32_t i = 0; i < rows; ++i)
      if (ids.listed(i)) relation[next[ids.object_of[i]]++] = i;
    const auto before = [&](std::uint32_t a, std::uint32_t b) {
      const auto row_a = ids.event_row[ids.event_of[a]], row_b = ids.event_row[ids.event_of[b]];
      return row_a != row_b ? row_a < row_b : a < b;
    };
    detail::in_parallel_parts(start.size() - 1, 20000, [&](std::size_t begin, std::size_t end) {
      for (std::size_t object = begin; object < end; ++object) {
        const auto first = relation.begin() + start[object], last = relation.begin() + start[object + 1];
        if (!std::is_sorted(first, last, before)) std::sort(first, last, before);
      }
    });
  }
};

// Round OL: the server keeps the log it was asked about last, and every
// further question numbered its events and objects anew (0.4 s of 665,000
// events). These are kept beside a log that keep_index_of names, from the
// first question on, until forget_index_of: whoever names one makes sure that
// the log neither changes nor goes before. Of any other log they are made for
// the call.
namespace kept {
struct Index {
  const Ocel* log = nullptr;
  std::shared_ptr<const Relations> relations;
  std::shared_ptr<const ObjectSequences> sequences;
};
inline std::mutex mutex;  // held while the numbers are made, too: who asks at the same time waits for them
inline Index index;
}  // namespace kept

inline void keep_index_of(const Ocel& log) {
  std::lock_guard<std::mutex> lock(kept::mutex);
  kept::index = {&log, nullptr, nullptr};
}
inline void forget_index_of(const Ocel* log) {
  kept::Index gone;  // freed without the lock
  std::lock_guard<std::mutex> lock(kept::mutex);
  if (kept::index.log == log) std::swap(gone, kept::index);
}
inline std::shared_ptr<const Relations> relations_of(const Ocel& log) {
  std::unique_lock<std::mutex> lock(kept::mutex);
  if (kept::index.log != &log) {
    lock.unlock();
    return std::make_shared<const Relations>(log);
  }
  if (!kept::index.relations) kept::index.relations = std::make_shared<const Relations>(log);
  return kept::index.relations;
}
// `ids` are those relations_of gave for the log.
inline std::shared_ptr<const ObjectSequences> sequences_of(const Ocel& log, const Relations& ids) {
  std::unique_lock<std::mutex> lock(kept::mutex);
  if (kept::index.log != &log || kept::index.relations.get() != &ids) {
    lock.unlock();
    return std::make_shared<const ObjectSequences>(ids);
  }
  if (!kept::index.sequences) kept::index.sequences = std::make_shared<const ObjectSequences>(ids);
  return kept::index.sequences;
}

// An OCEL without rows that keeps `log`'s globals, catalogs and reference
// frame shape: pm4py's splits subset the frames (round DU: a sublog of an
// XML or activity-first CSV log keeps the activity-first column order, of a
// naive CSV log the naive dtype; black-box through write_ocel_csv and
// filter_ocel_events_timestamp).
inline Ocel without_rows(const Ocel& log) {
  // Names every field of an Ocel, so that a new one is not forgotten here.
  const auto& [events, objects, relations, o2o, e2e, object_changes, globals, event_scope, object_scope, event_types,
               object_types, table_columns, activity_first, untyped_relations, untyped_o2o, relation_dtype, o2o_dtype,
               naive_unit, nanoseconds, none_times, event_hint, object_hint, change_hint] = log;
  (void)events, (void)objects, (void)relations, (void)o2o, (void)e2e, (void)object_changes;
  Ocel result;
  result.globals = globals;
  result.global_event_scope = event_scope;
  result.global_object_scope = object_scope;
  result.event_type_attributes = event_types;
  result.object_type_attributes = object_types;
  result.table_columns = table_columns;
  result.event_activity_first = activity_first;
  result.untyped_relations = untyped_relations;
  result.untyped_o2o = untyped_o2o;
  // Round EY: a subset keeps its qualifier columns' dtypes.
  result.relation_qualifier_dtype = relation_dtype;
  result.o2o_qualifier_dtype = o2o_dtype;
  result.naive_event_time_unit = naive_unit;
  result.nanosecond_event_times = nanoseconds;
  result.none_event_times = none_times;
  // Round EM: the rows the reader dropped still type the frames.
  result.event_frame_hint = event_hint;
  result.object_frame_hint = object_hint;
  result.change_frame_hint = change_hint;
  return result;
}

}  // namespace minera::ocel_ids
