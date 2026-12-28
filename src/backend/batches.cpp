#include "minera/activity_alias.hpp"
#include "minera/batches.hpp"

#include <algorithm>
#include <bit>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <functional>
#include <initializer_list>
#include <limits>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>

#include "batches_typed.hpp"
#include "dataframe_frame_in_place.hpp"
#include "frame_cells.hpp"
#include "frame_times.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"
#include "minera/timestamp.hpp"
#include "parallel_parts.hpp"
#include "python_scalar.hpp"
#include "python_str_set.hpp"

namespace minera {
namespace {

enum class SelectorRole { kCase, kActivity, kTimestamp, kResource, kGeneric };

// Scalars are the Python objects of the reference's tuples and group keys:
// bool, int and float compare and hash by exact value (1, 1.0 and True are
// equal, 2**53 and 2**53+1 are not), text is another kind, and comparing the
// two kinds raises. See python_scalar.hpp.
using ScalarValue = python::Scalar;

ScalarValue text_scalar(std::string text) { return python::text(std::move(text)); }

// Python's three-way comparison with the module's error prefix.
int compare_scalars(const ScalarValue& a, const ScalarValue& b) {
  try {
    return python::compare(a, b);
  } catch (const python::TypeError& error) {
    throw std::invalid_argument(std::string("batches: ") + error.what());
  }
}

// Round PL: a value that many events hold once: a case's id, a step's or a
// person's name (an event of 6.8 million took 640 bytes with its own copies of
// them, 200 now).
template <class T>
class Held {
 public:
  Held() = default;
  Held(T value) : value_(std::make_shared<const T>(std::move(value))) {}  // NOLINT: implicit like the value
  [[nodiscard]] bool has_value() const noexcept { return value_ != nullptr; }
  [[nodiscard]] const T& read() const noexcept {
    static const T kNone{};
    return value_ ? *value_ : kNone;
  }
  operator const T&() const noexcept { return read(); }  // NOLINT

 private:
  std::shared_ptr<const T> value_;
};

// The values one part of a log has met, so that its events share them.
template <class T>
class HeldValues {
 public:
  template <class Make>
  const Held<T>& of(const std::string& key, Make&& make) {
    if (last_ && *last_ == key) return *last_value_;
    if (values_.size() >= kMost && !values_.contains(key)) values_.clear();
    const auto [at, added] = values_.try_emplace(key);
    if (added) at->second = Held<T>(make());
    last_ = &at->first;
    last_value_ = &at->second;
    return at->second;
  }

 private:
  static constexpr std::size_t kMost = 65536;
  std::unordered_map<std::string, Held<T>> values_;
  const std::string* last_ = nullptr;
  const Held<T>* last_value_ = nullptr;
};

// A BatchEvent whose texts are held.
struct HeldEvent {
  double start = 0.0;
  double complete = 0.0;
  Held<std::string> case_id;
  std::size_t trace_index = 0;
  std::size_t event_index = 0;
  Held<std::string> event_id;

  HeldEvent() = default;
  HeldEvent(double start_at, double complete_at, Held<std::string> case_text, std::size_t trace, std::size_t event,
            Held<std::string> id)
      : start(start_at), complete(complete_at), case_id(std::move(case_text)), trace_index(trace), event_index(event),
        event_id(std::move(id)) {}
  HeldEvent(BatchEvent&& event)  // NOLINT: implicit
      : HeldEvent(event.start, event.complete, std::move(event.case_id), event.trace_index, event.event_index,
                  event.event_id.empty() ? Held<std::string>() : Held<std::string>(std::move(event.event_id))) {}
  [[nodiscard]] BatchEvent shown() const {
    return {start, complete, case_id.read(), trace_index, event_index, event_id.read()};
  }
};

struct IndexedEvent {
  HeldEvent event;
  // The selected event id, as a typed scalar (None for a null cell) when a
  // table adapter was given an event-id selector.
  Held<ScalarValue> event_id;
  // A pandas NaN case id is a float in the reference's event tuples.
  bool case_nan = false;
  // A NaN in a "str" column is pandas' one np.nan object, the same tuple
  // member in every row; any other NaN is a float of its own row.
  bool case_shared_nan = false;
  bool event_id_shared_nan = false;
  Held<ScalarValue> case_value;
  Held<ScalarValue> activity_value;
  Held<ScalarValue> resource_value;
  // The Polars adapter groups a null resource as its own key.
  bool resource_is_null = false;
  // A CSV frame log's missing activity or resource is NaN: pandas' one
  // np.nan in a text or object column, else a float of its own row (round
  // BO).
  bool activity_shared_nan = false;
  bool resource_shared_nan = false;
  // A CSV frame log's NaN `case:` cell is its trace's one float object, the
  // same in every event of the trace (round FR): the trace's index.
  std::optional<std::size_t> activity_nan_trace;
  std::optional<std::size_t> resource_nan_trace;
  // A CSV frame's NaT activity or resource label (round IL).
  bool activity_nat = false;
  bool resource_nat = false;
  // A CSV frame's NaT case (one object, ordering against dates as neither
  // less nor greater) and a NaN case that is its trace's one float object
  // (round IL).
  bool case_nat = false;
  std::optional<std::size_t> case_nan_trace;
  // A frame's NaT event id (its None stand-in printed 'NaT').
  bool event_id_nat = false;
};

// The row standing for a tuple member's identity: a NaN case of its trace's
// one object is the same in every row of the trace.
constexpr std::size_t kTraceIdentity = std::size_t{1} << 62;
std::size_t case_identity_row(const IndexedEvent& value, std::size_t row) {
  return value.case_nan_trace ? kTraceIdentity + *value.case_nan_trace : row;
}

// Python's `<` of a NaT and another object (round IL): False against a
// date or NaT, else TypeError.
bool nat_less(const ScalarValue& a, bool a_nat, const ScalarValue& b, bool b_nat) {
  const auto& other = a_nat ? b : a;
  const bool other_nat = a_nat ? b_nat : a_nat;
  if (other_nat || other.kind == ScalarValue::Kind::kDate) return false;
  throw std::invalid_argument(std::string("batches: '<' not supported between instances of '") +
                              (a_nat ? std::string("NaTType") : python::type_name(a)) + "' and '" +
                              (b_nat ? std::string("NaTType") : python::type_name(b)) + "'");
}

struct TableSelector {
  std::string name;
  std::optional<std::size_t> column;
  SelectorRole role = SelectorRole::kGeneric;
};

bool is_alias(std::string_view value,
              std::initializer_list<std::string_view> aliases) {
  return std::find(aliases.begin(), aliases.end(), value) != aliases.end();
}

bool is_alias(std::string_view value,
              const std::vector<std::string_view>& aliases) {
  return std::find(aliases.begin(), aliases.end(), value) != aliases.end();
}

std::optional<SelectorRole> selector_role(std::string_view value) {
  if (is_alias(value, {"case:concept:name", "case_id", "case"}))
    return SelectorRole::kCase;
  if (value == "concept:name" || activity_alias_key(value))
    return SelectorRole::kActivity;
  if (is_alias(value, {"time:timestamp", "timestamp"}))
    return SelectorRole::kTimestamp;
  if (is_alias(value, {"org:resource", "resource"}))
    return SelectorRole::kResource;
  return std::nullopt;
}

FirstClassAttributeRole first_class_role(SelectorRole role) {
  switch (role) {
    case SelectorRole::kCase: return FirstClassAttributeRole::kCaseId;
    case SelectorRole::kActivity: return FirstClassAttributeRole::kActivity;
    case SelectorRole::kTimestamp: return FirstClassAttributeRole::kTimestamp;
    case SelectorRole::kResource: return FirstClassAttributeRole::kResource;
    case SelectorRole::kGeneric: return FirstClassAttributeRole::kNone;
  }
  return FirstClassAttributeRole::kNone;
}

std::vector<std::string_view> aliases_for(SelectorRole role) {
  switch (role) {
    case SelectorRole::kCase:
      return {"case:concept:name", "case_id", "case"};
    case SelectorRole::kActivity:
      if (literal_activity_key_flag()) return {"concept:name"};
      return {"concept:name", "activity"};
    case SelectorRole::kTimestamp:
      return {"time:timestamp", "timestamp"};
    case SelectorRole::kResource:
      return {"org:resource", "resource"};
    case SelectorRole::kGeneric:
      return {};
  }
  return {};
}

std::optional<std::size_t> exact_column(const EventTable& table,
                                        std::string_view name) {
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  return static_cast<std::size_t>(found - table.columns.begin());
}

const EventAttribute* row_cell(const EventTable::Row& row,
                               const EventTable& table,
                               const TableSelector& selector) {
  if (selector.column) {
    if (*selector.column >= row.size() || !row[*selector.column]) return nullptr;
    const auto& cell = *row[*selector.column];
    return cell.is_null ? nullptr : &cell;
  }

  const auto role = first_class_role(selector.role);
  const bool allow_role_projection = selector.name.empty() ||
                                     selector_role(selector.name).has_value();
  for (std::size_t index = 0; index < row.size(); ++index) {
    if (!row[index] || row[index]->is_null) continue;
    const auto& cell = *row[index];
    const auto column_name = index < table.columns.size()
                                 ? std::string_view(table.columns[index])
                                 : std::string_view{};
    if ((allow_role_projection && role != FirstClassAttributeRole::kNone &&
         (cell.first_class_role == role ||
          (cell.first_class_role == FirstClassAttributeRole::kNone &&
           is_alias(column_name, aliases_for(selector.role))))) ||
        cell.key == selector.name ||
        cell.first_class_source_key == selector.name ||
        column_name == selector.name) {
      return &cell;
    }
  }
  return nullptr;
}

bool any_selected_cell(const EventTable& table, const TableSelector& selector) {
  for (const auto& row : table.rows)
    if (row_cell(row, table, selector) != nullptr) return true;
  return false;
}

// A log-to-table conversion keeps the original spelling of a first-class
// selector in transport metadata while using a canonical table column for
// the projected value.  Resolve that source spelling only when the metadata
// carries the role requested by the caller; a source key belonging to an
// activity, resource, or timestamp must not silently become a case column.
std::optional<std::size_t> source_projection_column(
    const EventTable& table, std::string_view name, SelectorRole requested_role) {
  const auto expected_role = first_class_role(requested_role);
  if (expected_role == FirstClassAttributeRole::kNone || name.empty())
    return std::nullopt;
  for (const auto& row : table.rows) {
    for (std::size_t index = 0; index < row.size(); ++index) {
      if (!row[index] || row[index]->is_null) continue;
      const auto& cell = *row[index];
      if (cell.first_class_role == expected_role &&
          cell.first_class_source_key == name)
        return index;
    }
  }
  return std::nullopt;
}

TableSelector resolve_selector(const EventTable& table, std::string name,
                               SelectorRole requested_role,
                               std::string_view description,
                               bool required) {
  const auto semantic_role = selector_role(name);
  TableSelector selector{std::move(name), std::nullopt,
                         semantic_role.value_or(requested_role)};
  if (const auto found = exact_column(table, selector.name)) {
    selector.column = found;
    return selector;
  }
  if (semantic_role) {
    for (const auto alias : aliases_for(*semantic_role)) {
      if (const auto found = exact_column(table, alias)) {
        selector.column = found;
        return selector;
      }
    }
  }
  // Flat log adapters retain non-standard first-class source names in cell
  // metadata even when the visible table column is canonical.  Resolve that
  // metadata only with a matching role so an unrelated source key cannot be
  // selected by accident.
  if (const auto found =
          source_projection_column(table, selector.name, requested_role)) {
    selector.column = found;
    return selector;
  }
  // A non-standard selector otherwise names a concrete table column.  Do not
  // infer it from an unrelated first-class role or stale cell metadata after
  // a column rename.
  if (semantic_role && any_selected_cell(table, selector)) return selector;
  if (required) {
    throw std::invalid_argument("batches: missing " + std::string(description) +
                                " column '" + selector.name + "'");
  }
  return selector;
}

std::string attribute_text(const EventAttribute& cell) {
  if (!cell.value.empty()) return cell.value;
  if (const auto* date = std::get_if<NativeDate>(&cell.typed_value))
    return date->value;
  if (const auto* integer = std::get_if<std::int64_t>(&cell.typed_value))
    return std::to_string(*integer);
  if (const auto* unsigned_integer =
          std::get_if<std::uint64_t>(&cell.typed_value))
    return std::to_string(*unsigned_integer);
  if (const auto* floating = std::get_if<double>(&cell.typed_value))
    return std::to_string(*floating);
  if (const auto* boolean = std::get_if<bool>(&cell.typed_value))
    return *boolean ? "true" : "false";
  return {};
}

const std::string* event_value(const Event& event, std::string_view key,
                               std::string_view kind) {
  if (key.empty()) {
    if (kind == "activity") return &event.activity;
    if (kind == "resource") return &event.resource;
    if (kind == "case") return &event.case_id;
    return &event.timestamp;
  }
  if (kind == "activity" &&
      (activity_alias_key(key) || key == "concept:name" ||
       key == event.activity_source_key)) {
    return &event.activity;
  }
  if (kind == "resource" &&
      (key == "resource" || key == "org:resource" ||
       key == event.resource_source_key)) {
    return &event.resource;
  }
  if (kind == "timestamp" &&
      (key == "timestamp" || key == "time:timestamp" ||
       key == event.timestamp_source_key)) {
    return &event.timestamp;
  }
  if (kind == "case" &&
      (key == "case" || key == "case_id" || key == "case:id" ||
       key == "case:concept:name" || key == "concept:name" ||
       key == event.case_id_source_key)) {
    return &event.case_id;
  }
  return event.attribute(key);
}

const std::string* trace_value(const Trace& trace, std::string_view key) {
  if (key.empty() || key == "case_id" || key == "case:id" ||
      key == "case:concept:name" || key == "concept:name" || key == "case") {
    return &trace.case_id;
  }
  return trace.attribute(key);
}

const std::string* log_case_value(const Trace& trace, const Event& event,
                                  std::string_view key) {
  const bool canonical =
      key.empty() || key == "case_id" || key == "case:id" ||
      key == "case:concept:name" || key == "concept:name" || key == "case";
  if (canonical) return trace_value(trace, key);

  // The log variant reads the log as an event stream: a `case:` key is the
  // trace's attribute (round FR, see stream_trace_value).
  if (key.starts_with("case:"))
    if (const auto* value = trace.attribute(key.substr(5))) return value;
  // A custom case selector is an event selector.  A trace-level value remains
  // a useful fallback for logs whose case metadata was imported separately.
  if (const auto* value = event_value(event, key, "case")) return value;
  return trace.attribute(key);
}

const std::string& required_event_value(const Event& event,
                                        std::string_view key,
                                        std::string_view kind) {
  const auto* value = event_value(event, key, kind);
  if (value == nullptr) {
    throw std::invalid_argument("batches: event is missing " +
                                std::string(kind) + " attribute '" +
                                std::string(key) + "'");
  }
  return *value;
}

const std::string& required_case_value(const Trace& trace, const Event& event,
                                       std::string_view key) {
  const auto* value = log_case_value(trace, event, key);
  if (value == nullptr) {
    throw std::invalid_argument("batches: event is missing case-id attribute '" +
                                std::string(key) + "'");
  }
  return *value;
}

void validate_options(const BatchDiscoveryOptions& options) {
  if (options.variant != BatchDiscoveryVariant::kLog &&
      options.variant != BatchDiscoveryVariant::kPandas &&
      options.variant != BatchDiscoveryVariant::kPolars) {
    throw std::invalid_argument("batches: unknown discovery variant");
  }
  // The reference accepts any merge distance and minimum size: a negative
  // distance merges nothing that does not overlap, and a minimum of zero or
  // one keeps every interval.
  if (!std::isfinite(options.merge_distance_seconds)) {
    throw std::invalid_argument("batches: merge distance must be finite");
  }
  if (options.activity_attribute.empty() || options.resource_attribute.empty() ||
      options.timestamp_attribute.empty() || options.case_id_attribute.empty()) {
    throw std::invalid_argument(
        "batches: activity, resource, timestamp, and case-id attributes must not be empty");
  }
}

// The reference's (start, end, events) interval tuples: events is a set of
// (start, complete, case[, id]) tuples, so a repeated event is one member and
// a union keeps the left set's member of two equal ones. `identities` holds
// the members' interned tuple identities (equal tuples share one id; see
// event_identity), so set equality and inclusion are those of the tuples.
// CPython 3.11's table of a set of event tuples (round IK, observed
// black-box): its iteration order is the list a kept batch sorts, which
// decides the operands of a TypeError between unorderable case ids. Sets are
// only built and unioned (no deletions, no dummies): {e} adds one entry to
// an 8-slot table, a.union(b) copies a (set_merge into an empty set) and
// adds b's entries in b's table order; a table grows when fill * 5 >=
// mask * 3. `known` is false when a member's hash is not reproducible (a
// NaN, None or a date: CPython 3.11 hashes those by address or by bytes
// this model does not follow); the batch then keeps its union order.
struct SetTable {
  struct Slot {
    std::size_t member = 0;
    std::uint64_t hash = 0;
  };
  std::vector<std::optional<Slot>> slots = std::vector<std::optional<Slot>>(8);
  std::size_t used = 0;
  bool known = true;
};

void set_insert_clean(std::vector<std::optional<SetTable::Slot>>& table, SetTable::Slot slot) {
  const auto mask = table.size() - 1;
  auto index = static_cast<std::size_t>(slot.hash & mask);
  auto perturb = slot.hash;
  for (;;) {
    const std::size_t probes = index + 9 <= mask ? 9 : 0;
    for (std::size_t offset = 0; offset <= probes; ++offset)
      if (!table[index + offset]) {
        table[index + offset] = slot;
        return;
      }
    perturb >>= 5;
    index = (index * 5 + 1 + static_cast<std::size_t>(perturb)) & mask;
  }
}

void set_table_resize(SetTable& set, std::size_t minused) {
  std::size_t size = 8;
  while (size <= minused) size <<= 1;
  auto old = std::move(set.slots);
  set.slots = std::vector<std::optional<SetTable::Slot>>(size);
  for (const auto& slot : old)
    if (slot) set_insert_clean(set.slots, *slot);
}

// set_add_entry: an equal tuple (same hash, same identity) is not added.
void set_add_entry(SetTable& set, SetTable::Slot slot, const std::vector<std::uint32_t>& identities) {
  const auto mask = set.slots.size() - 1;
  auto index = static_cast<std::size_t>(slot.hash & mask);
  auto perturb = slot.hash;
  for (;;) {
    const std::size_t probes = index + 9 <= mask ? 9 : 0;
    for (std::size_t offset = 0; offset <= probes; ++offset) {
      auto& entry = set.slots[index + offset];
      if (!entry) {
        entry = slot;
        ++set.used;
        if (set.used * 5 >= mask * 3) set_table_resize(set, set.used > 50000 ? set.used * 2 : set.used * 4);
        return;
      }
      if (entry->hash == slot.hash && identities[entry->member] == identities[slot.member]) return;
    }
    perturb >>= 5;
    index = (index * 5 + 1 + static_cast<std::size_t>(perturb)) & mask;
  }
}

// set_merge(into, other).
void set_merge(SetTable& into, const SetTable& other, const std::vector<std::uint32_t>& identities) {
  into.known = into.known && other.known;
  if (other.used == 0) return;
  if ((into.used + other.used) * 5 >= (into.slots.size() - 1) * 3) set_table_resize(into, (into.used + other.used) * 2);
  if (into.used == 0 && into.slots.size() == other.slots.size()) {
    into.slots = other.slots;
    into.used = other.used;
    return;
  }
  if (into.used == 0) {
    for (const auto& slot : other.slots)
      if (slot) set_insert_clean(into.slots, *slot);
    into.used = other.used;
    return;
  }
  for (const auto& slot : other.slots)
    if (slot) set_add_entry(into, *slot, identities);
}

SetTable set_union(const SetTable& left, const SetTable& right, const std::vector<std::uint32_t>& identities) {
  SetTable out;
  if (!left.known || !right.known) {
    out.known = false;
    return out;
  }
  set_merge(out, left, identities);
  set_merge(out, right, identities);
  return out;
}

struct Interval {
  double start = 0.0;
  double end = 0.0;
  std::vector<std::size_t> members;
  std::set<std::uint32_t> identities;
  SetTable table;
};

// Python's tuple comparison: start, then end, then the sets, where a set is
// "less" only when it is a proper subset (equal sets compare equal).
bool interval_less(const Interval& left, const Interval& right) {
  if (left.start != right.start) return left.start < right.start;
  if (left.end != right.end) return left.end < right.end;
  if (left.identities == right.identities) return false;
  if (left.identities.size() >= right.identities.size()) return false;
  return std::includes(right.identities.begin(), right.identities.end(),
                       left.identities.begin(), left.identities.end());
}

// The union of a pair the merge removes: `left` is consumed rather than
// copied, so growing one batch costs only the members it gains.
Interval merged_interval(Interval&& left, const Interval& right,
                         const std::vector<std::uint32_t>& identities) {
  auto table = set_union(left.table, right.table, identities);
  Interval merged{std::min(left.start, right.start),
                  std::max(left.end, right.end), std::move(left.members),
                  std::move(left.identities), std::move(table)};
  for (const auto member : right.members)
    if (merged.identities.insert(identities[member]).second) merged.members.push_back(member);
  return merged;
}

// The interval list the reference rewrites in place. Intervals stay where
// they were created and the list orders handles to them, so removing a pair,
// appending a union and re-sorting move small handles, never the sets.
struct IntervalList {
  std::vector<Interval> pool;
  std::vector<std::uint32_t> order;
  const Interval& operator[](std::size_t position) const { return pool[order[position]]; }
  bool less(std::uint32_t left, std::uint32_t right) const {
    return interval_less(pool[left], pool[right]);
  }
  // Removes the pair at `index` and appends its union, as the reference does.
  void merge_pair(std::size_t index, const std::vector<std::uint32_t>& identities) {
    const auto left = order[index], right = order[index + 1];
    auto merged = merged_interval(std::move(pool[left]), pool[right], identities);
    pool[right] = Interval{};
    order.erase(order.begin() + static_cast<std::ptrdiff_t>(index),
                order.begin() + static_cast<std::ptrdiff_t>(index + 2));
    order.push_back(static_cast<std::uint32_t>(pool.size()));
    pool.push_back(std::move(merged));
  }
};

void sift_down(IntervalList& heap, std::size_t start, std::size_t position) {
  auto& order = heap.order;
  const auto item = order[position];
  while (position > start) {
    const auto parent = (position - 1) / 2;
    if (!heap.less(item, order[parent])) break;
    order[position] = order[parent];
    position = parent;
  }
  order[position] = item;
}

void sift_up(IntervalList& heap, std::size_t position) {
  auto& order = heap.order;
  const auto end = order.size();
  const auto start = position;
  const auto item = order[position];
  auto child = 2 * position + 1;
  while (child < end) {
    const auto right = child + 1;
    if (right < end && !heap.less(order[child], order[right])) child = right;
    order[position] = order[child];
    position = child;
    child = 2 * position + 1;
  }
  order[position] = item;
  sift_down(heap, start, position);
}

// The reference builds one interval per event in input order and heapifies
// the list (Python heapq order) before merging.
// The hash CPython 3.11 gives an event tuple (start, complete, case[, id])
// under PYTHONHASHSEED=0 (xxHash-style tuplehash over the members' hashes),
// nullopt for a member whose hash this model does not reproduce.
constexpr std::uint64_t kTuplePrime1 = 11400714785074694791ULL, kTuplePrime2 = 14029467366897019727ULL,
                        kTuplePrime5 = 2870177450012600261ULL;

std::uint64_t python_tuple_hash(const std::vector<std::uint64_t>& lanes) {
  std::uint64_t acc = kTuplePrime5;
  for (const auto lane : lanes) {
    acc += lane * kTuplePrime2;
    acc = (acc << 31) | (acc >> 33);
    acc *= kTuplePrime1;
  }
  acc += static_cast<std::uint64_t>(lanes.size()) ^ (kTuplePrime5 ^ 3527539ULL);
  if (acc == ~std::uint64_t(0)) return 1546275796;
  return acc;
}

std::optional<std::uint64_t> event_tuple_hash(const IndexedEvent& value) {
  using Kind = ScalarValue::Kind;
  const auto member = [](const ScalarValue& scalar) -> std::optional<std::uint64_t> {
    // An aware datetime (or a Timestamp without nanoseconds) hashes as the
    // tuple (days, seconds, microseconds) of its UTC instant since day one
    // of year 1 (CPython's datetime_hash through timedelta's state).
    if (scalar.kind == Kind::kDate) {
      if (!scalar.date.timezone_aware || scalar.date.nanoseconds % 1000 != 0) return std::nullopt;
      constexpr std::int64_t kDayOne = 719163;  // date(1970, 1, 1).toordinal()
      const std::int64_t days_epoch = scalar.date.seconds >= 0 ? scalar.date.seconds / 86400
                                                                : -((-scalar.date.seconds + 86399) / 86400);
      const std::int64_t seconds = scalar.date.seconds - days_epoch * 86400;
      return python_tuple_hash({python::numeric_hash(python::integer(days_epoch + kDayOne)),
                                python::numeric_hash(python::integer(seconds)),
                                python::numeric_hash(python::integer(scalar.date.nanoseconds / 1000))});
    }
    switch (scalar.kind) {
      case Kind::kBool:
      case Kind::kInt: return python::numeric_hash(scalar);
      case Kind::kFloat:
        if (std::isnan(scalar.real)) return std::nullopt;
        return python::numeric_hash(scalar);
      case Kind::kText: return detail::python_str_hash_seed0(scalar.text);
      default: return std::nullopt;
    }
  };
  std::vector<ScalarValue> items{python::real(value.event.start), python::real(value.event.complete)};
  if (value.case_nan) return std::nullopt;
  items.push_back(value.case_value);
  if (value.event_id.has_value()) {
    if (value.event.event_id.read() == "NaT") return std::nullopt;
    items.push_back(value.event_id);
  }
  std::vector<std::uint64_t> lanes;
  for (const auto& item : items) {
    const auto lane = member(item);
    if (!lane) return std::nullopt;
    lanes.push_back(*lane);
  }
  return python_tuple_hash(lanes);
}

// Whether a group's batches can sort differently by their set order: case
// ids (or event ids) of kinds that do not order against each other (text
// beside numbers, or anything beside None or a date).
bool set_order_matters(const std::vector<IndexedEvent>& values, const std::vector<std::size_t>& rows) {
  using Kind = ScalarValue::Kind;
  const auto kind = [](const ScalarValue& scalar) {
    switch (scalar.kind) {
      case Kind::kBool: case Kind::kInt: case Kind::kFloat: return 0;
      case Kind::kText: return 1;
      default: return 2;
    }
  };
  unsigned cases = 0, ids = 0;  // a bit for each kind met
  for (const auto row : rows) {
    cases |= 1U << (values[row].case_nan ? 0 : kind(values[row].case_value));
    if (values[row].event_id.has_value()) ids |= 1U << kind(values[row].event_id);
  }
  const auto mixed = [](unsigned kinds) { return kinds >= 4U || std::popcount(kinds) > 1; };
  return mixed(cases) || mixed(ids);
}

IntervalList heapified_intervals(const std::vector<IndexedEvent>& values,
                                 const std::vector<std::size_t>& rows,
                                 const std::vector<std::uint32_t>& identities) {
  const bool track = set_order_matters(values, rows);
  if (rows.size() > std::numeric_limits<std::uint32_t>::max() / 2)
    throw std::invalid_argument("batches: too many events in one activity and resource group");
  IntervalList intervals;
  intervals.pool.reserve(rows.size());
  intervals.order.reserve(rows.size());
  for (const auto row : rows) {
    intervals.order.push_back(static_cast<std::uint32_t>(intervals.pool.size()));
    intervals.pool.push_back({values[row].event.start, values[row].event.complete, {row}, {identities[row]}, {}});
    auto& table = intervals.pool.back().table;
    const auto hash = track ? event_tuple_hash(values[row]) : std::nullopt;
    if (hash) set_add_entry(table, SetTable::Slot{row, *hash}, identities);
    else table.known = false;
  }
  for (auto index = intervals.order.size() / 2; index > 0; --index)
    sift_up(intervals, index - 1);
  return intervals;
}

// When the next interval starts strictly before the current end, the pair
// is removed, their union is appended, the list is sorted again (Python's
// sort, which compares the event sets on tied bounds) and the scan starts
// over, until nothing merges. Appending (rather than replacing the pair in
// place) and restarting decide which of two equal events, such as case ids
// 0 and 0.0, a batch keeps: a union keeps its left set's.
void merge_overlapping(IntervalList& intervals,
                       const std::vector<std::uint32_t>& identities) {
  bool changed = true;
  while (changed) {
    changed = false;
    std::size_t index = 0;
    while (index + 1 < intervals.order.size()) {
      if (!(intervals[index + 1].start < intervals[index].end)) {
        ++index;
        continue;
      }
      intervals.merge_pair(index, identities);
      python::sort(intervals.order, [&](std::uint32_t left, std::uint32_t right) {
        return intervals.less(left, right);
      });
      changed = true;
      index = 0;
    }
  }
}

// The reference merges near intervals by scanning adjacent pairs, removing a
// merged pair and heap-pushing the union back into the list, and repeating
// the scan until nothing merges. The list is not re-sorted, so later scans
// see heap order and can join intervals farther apart than the distance.
void merge_near(IntervalList& intervals, double distance,
                const std::vector<std::uint32_t>& identities) {
  bool changed = true;
  while (changed) {
    changed = false;
    std::size_t index = 0;
    while (index + 1 < intervals.order.size()) {
      // A NaN bound merges nothing (`<=` is false; round IK, observed).
      if (!(intervals[index + 1].start - intervals[index].end <= distance)) {
        ++index;
        continue;
      }
      intervals.merge_pair(index, identities);
      sift_down(intervals, 0, intervals.order.size() - 1);
      changed = true;
    }
  }
}

// Time-ordered merge (BatchDiscoveryOptions::time_ordered): the intervals
// sorted by their bounds, then one sweep joins each to the batch before it
// when it overlaps it or starts at most `distance` after its end. A NaN bound
// sorts last and joins nothing.
void merge_in_time_order(IntervalList& intervals, double distance,
                         const std::vector<std::uint32_t>& identities) {
  const auto key = [](double value) { return std::make_pair(std::isnan(value), std::isnan(value) ? 0.0 : value); };
  std::stable_sort(intervals.order.begin(), intervals.order.end(), [&](std::uint32_t left, std::uint32_t right) {
    const auto& a = intervals.pool[left];
    const auto& b = intervals.pool[right];
    return std::make_pair(key(a.start), key(a.end)) < std::make_pair(key(b.start), key(b.end));
  });
  std::vector<std::uint32_t> merged;
  merged.reserve(intervals.order.size());
  for (const auto handle : intervals.order) {
    if (!merged.empty()) {
      auto& last = intervals.pool[merged.back()];
      const auto& next = intervals.pool[handle];
      if (next.start < last.end || next.start - last.end <= distance) {
        last = merged_interval(std::move(last), next, identities);
        intervals.pool[handle] = Interval{};
        continue;
      }
    }
    merged.push_back(handle);
  }
  intervals.order = std::move(merged);
}

// The same batches as heapified_intervals + merge_in_time_order, for a group
// whose set order decides nothing (round MJ). One sweep only ever grows the
// last batch, so a batch is its bounds and member rows, and a repeated event
// is one the batch already holds; no set is kept per event.
struct TimedBatch {
  double start = 0.0;
  double end = 0.0;
  std::vector<std::size_t> members;
};

std::vector<TimedBatch> batches_in_time_order(const std::vector<IndexedEvent>& values,
                                              const std::vector<std::size_t>& rows, double distance,
                                              const std::vector<std::uint32_t>& identities) {
  if (rows.size() > std::numeric_limits<std::uint32_t>::max() / 2)
    throw std::invalid_argument("batches: too many events in one activity and resource group");
  struct Item {
    double start, end;
    std::size_t row;
  };
  std::vector<Item> items;
  items.reserve(rows.size());
  for (const auto row : rows) items.push_back({values[row].event.start, values[row].event.complete, row});
  // heapq.heapify, which decides the order events with the same bounds meet
  // in: sets of one event are never proper subsets of each other.
  const auto less = [](const Item& left, const Item& right) {
    return left.start != right.start ? left.start < right.start : left.end != right.end && left.end < right.end;
  };
  for (auto index = items.size() / 2; index > 0; --index) {
    auto position = index - 1;
    const auto start = position;
    const auto item = items[position];
    for (auto child = 2 * position + 1; child < items.size(); child = 2 * position + 1) {
      if (child + 1 < items.size() && !less(items[child], items[child + 1])) ++child;
      items[position] = items[child];
      position = child;
    }
    for (; position > start; position = (position - 1) / 2) {
      if (!less(item, items[(position - 1) / 2])) break;
      items[position] = items[(position - 1) / 2];
    }
    items[position] = item;
  }
  const auto key = [](double value) { return std::make_pair(std::isnan(value), std::isnan(value) ? 0.0 : value); };
  std::stable_sort(items.begin(), items.end(), [&](const Item& a, const Item& b) {
    if (const auto left = key(a.start), right = key(b.start); left != right) return left < right;
    return key(a.end) < key(b.end);
  });
  std::vector<TimedBatch> out;
  std::unordered_set<std::uint32_t> held;  // of the last batch, once it has a second event
  for (const auto& item : items) {
    if (!out.empty() && (item.start < out.back().end || item.start - out.back().end <= distance)) {
      auto& last = out.back();
      if (last.members.size() == 1) held = {identities[last.members.front()]};
      if (held.insert(identities[item.row]).second) last.members.push_back(item.row);
      last.start = std::min(last.start, item.start);
      last.end = std::max(last.end, item.end);
      continue;
    }
    out.push_back({item.start, item.end, {item.row}});
  }
  return out;
}

// The reference's min() and max() of the sorted events' starts and ends,
// compared with ==: Python's min keeps its first item unless a later one is
// smaller (max: larger), so a NaN bound is kept when it comes first and
// skipped otherwise (round IK, observed black-box; which comes first follows
// the batch's set order, which pm4py does not fix when a bound is NaN).
BatchType classify(const std::vector<BatchEvent>& events) {
  if (events.empty()) return BatchType::kConcurrent;
  double min_start = events.front().start, max_start = min_start;
  double min_complete = events.front().complete, max_complete = min_complete;
  for (const auto& event : events) {
    if (event.start < min_start) min_start = event.start;
    if (event.start > max_start) max_start = event.start;
    if (event.complete < min_complete) min_complete = event.complete;
    if (event.complete > max_complete) max_complete = event.complete;
  }
  const bool equal_starts = min_start == max_start;
  const bool equal_ends = min_complete == max_complete;
  const bool simultaneous = equal_starts && equal_ends;
  if (simultaneous) return BatchType::kSimultaneous;
  if (equal_starts) return BatchType::kBatchingOnStart;
  if (equal_ends) return BatchType::kBatchingOnEnd;

  bool sequential = true;
  for (std::size_t i = 1; i < events.size(); ++i) {
    if (events[i - 1].complete != events[i].start) {
      sequential = false;
      break;
    }
  }
  return sequential ? BatchType::kSequential : BatchType::kConcurrent;
}

// One tuple member's identity, length-prefixed so that no member's text can
// run into the next. A NaN is a float object of its own row, equal to no
// other row's NaN (the reference boxes each float64 cell separately), unless
// it is the np.nan a "str" column holds for every missing cell.
std::string tuple_member(const ScalarValue& value, std::size_t row, bool shared_nan = false) {
  const auto id = value.kind == ScalarValue::Kind::kFloat && std::isnan(value.real)
                      ? (shared_nan ? std::string("Fnan#shared") : "Fnan#" + std::to_string(row))
                      : python::identity(value);
  return std::to_string(id.size()) + ":" + id;
}

// Each event's (start, complete, case[, id]) tuple as a number: equal tuples
// are one set member and share it. Round MM: the bounds are compared as
// numbers and the case is looked up once for a run of its events, not
// printed into a key for each of them.
// Events marked in `alone` (if any) are in no group and get none.
std::vector<std::uint32_t> event_identities(const std::vector<IndexedEvent>& values, bool include_event_id,
                                            const std::vector<char>& alone) {
  constexpr auto kEmpty = std::numeric_limits<std::uint32_t>::max();
  struct Slot {
    double start = 0, complete = 0;
    // Written out: MSVC cannot build the struct in a vector when its
    // initializer names the function's constant.
    std::uint32_t owner = 0, identity = std::numeric_limits<std::uint32_t>::max();
  };
  const auto hash_of = [](double start, double complete, std::uint32_t owner) {
    std::uint64_t hash = owner;
    for (const double bound : {start, complete}) {
      hash = (hash ^ std::hash<double>{}(bound)) * 0x9E3779B97F4A7C15ULL;
      hash ^= hash >> 32;
    }
    return hash;
  };
  std::unordered_map<std::string, std::uint32_t> owners;  // the case[, id]
  // Round MN: one flat table, at most half full (a map's node for each of
  // half a million events took 0.9 s).
  const auto lone = static_cast<std::size_t>(std::count(alone.begin(), alone.end(), char{1}));
  std::vector<Slot> slots(std::bit_ceil(2 * (values.size() - lone) + 2));
  std::vector<std::uint32_t> identities;
  identities.reserve(values.size());
  std::uint32_t next = 0;
  const std::string* last_case = nullptr;
  std::uint32_t last_owner = 0;
  for (std::size_t row = 0; row < values.size(); ++row) {
    const auto& value = values[row];
    if (!alone.empty() && alone[row]) {
      identities.push_back(kEmpty);
      continue;
    }
    // A NaN bound is a float of its own row, equal to no other.
    if (std::isnan(value.event.start) || std::isnan(value.event.complete)) {
      identities.push_back(next++);
      continue;
    }
    const bool plain = !include_event_id && value.case_value.read().kind == ScalarValue::Kind::kText;
    std::uint32_t owner = last_owner;
    if (!plain || !last_case || *last_case != value.case_value.read().text) {
      auto key = tuple_member(value.case_value, case_identity_row(value, row), value.case_shared_nan);
      if (include_event_id) key += tuple_member(value.event_id.read(), row, value.event_id_shared_nan);
      owner = owners.try_emplace(std::move(key), static_cast<std::uint32_t>(owners.size())).first->second;
      last_case = plain ? &value.case_value.read().text : nullptr;
      last_owner = owner;
    }
    auto at = hash_of(value.event.start, value.event.complete, owner) & (slots.size() - 1);
    while (slots[at].identity != kEmpty && (slots[at].owner != owner || slots[at].start != value.event.start ||
                                            slots[at].complete != value.event.complete))
      at = (at + 1) & (slots.size() - 1);
    if (slots[at].identity == kEmpty) slots[at] = {value.event.start, value.event.complete, owner, next++};
    identities.push_back(slots[at].identity);
  }
  return identities;
}

// Whether two tuple members are the same (Python's `is`, then ==): a NaN is
// the float of its own row, so two rows' NaNs differ (and order neither way),
// except the shared np.nan of "str" columns.
bool same_member(const ScalarValue& a, std::size_t row_a, bool shared_a,
                 const ScalarValue& b, std::size_t row_b, bool shared_b) {
  if (row_a == row_b) return true;
  if (a.kind == ScalarValue::Kind::kText && b.kind == ScalarValue::Kind::kText) return a.text == b.text;
  const auto nan = [](const ScalarValue& v) { return v.kind == ScalarValue::Kind::kFloat && std::isnan(v.real); };
  if (nan(a) && nan(b)) return shared_a && shared_b;
  if (nan(a) || nan(b)) return false;
  return python::equal(a, b);
}

// Python's ordering of two event tuples: the first member pair that is not
// the same decides with `<`, and a pair that cannot be ordered raises.
int compare_events(const IndexedEvent& a, std::size_t row_a, const IndexedEvent& b, std::size_t row_b,
                   bool include_event_id) {
  if (a.event.start != b.event.start) return a.event.start < b.event.start ? -1 : 1;
  if (a.event.complete != b.event.complete) return a.event.complete < b.event.complete ? -1 : 1;
  if (!same_member(a.case_value, case_identity_row(a, row_a), a.case_shared_nan, b.case_value,
                   case_identity_row(b, row_b), b.case_shared_nan)) {
    if (a.case_nat || b.case_nat) return nat_less(a.case_value, a.case_nat, b.case_value, b.case_nat) ? -1 : 0;
    return compare_scalars(a.case_value, b.case_value);
  }
  if (!include_event_id) return 0;
  const ScalarValue& id_a = a.event_id;
  const ScalarValue& id_b = b.event_id;
  if (a.event_id_nat && b.event_id_nat) return 0;  // one NaT object
  if (same_member(id_a, row_a, a.event_id_shared_nan, id_b, row_b, b.event_id_shared_nan)) return 0;
  if (a.event_id_nat || b.event_id_nat) return nat_less(id_a, a.event_id_nat, id_b, b.event_id_nat) ? -1 : 0;
  return compare_scalars(id_a, id_b);
}

BatchDiscovery detect_grouped(std::vector<IndexedEvent> values,
                              BatchDiscoveryOptions options,
                              bool include_event_id,
                              const std::string* grouped_error = nullptr) {
  validate_options(options);

  // Group by (activity, resource) as pandas does (python::groupby): labels
  // are the first equal value in each column, groups are ordered by key, and
  // int labels in a level with floats can become floats.
  std::vector<python::Group> groups;
  // Round MN: an event whose activity or resource is a float NaN of its own
  // row matches no other, so its group never reaches two events. It is left
  // out where a batch needs two (most of Road Traffic Fines' 561,470 events
  // name no resource: each was a group of its own).
  std::vector<char> alone;
  const auto own_nan = [](const ScalarValue& scalar, bool shared_nan, const std::optional<std::size_t>& nan_trace) {
    return !shared_nan && !nan_trace && scalar.kind == ScalarValue::Kind::kFloat && std::isnan(scalar.real);
  };
  if (!include_event_id) {
    // The log variant (an EventLog's events, no event ids) groups the
    // events in a dict keyed by (activity, resource): groups in the order
    // their first event comes, each labelled by its first key, and a NaN
    // only matches itself, the same object (round BO, observed black-box).
    std::unordered_map<std::string, std::size_t> index;
    // Two texts by themselves, without printing a key for each event (round
    // MN); a text equals no value of another kind.
    std::map<std::pair<std::string_view, std::string_view>, std::size_t> texts;
    for (std::size_t row = 0; row < values.size(); ++row) {
      const auto& value = values[row];
      if (value.activity_value.read().kind == ScalarValue::Kind::kText && value.resource_value.read().kind == ScalarValue::Kind::kText) {
        const auto [it, added] = texts.try_emplace({value.activity_value.read().text, value.resource_value.read().text}, groups.size());
        if (added) groups.push_back({{value.activity_value, value.resource_value}, {}});
        groups[it->second].rows.push_back(row);
        continue;
      }
      if (options.min_batch_size > 1 && !grouped_error &&
          (own_nan(value.activity_value, value.activity_shared_nan, value.activity_nan_trace) ||
           own_nan(value.resource_value, value.resource_shared_nan, value.resource_nan_trace))) {
        if (alone.empty()) alone.resize(values.size());
        alone[row] = 1;
        continue;
      }
      const auto member = [&](const ScalarValue& scalar, bool shared_nan,
                              const std::optional<std::size_t>& nan_trace) {
        if (nan_trace && !shared_nan && scalar.kind == ScalarValue::Kind::kFloat && std::isnan(scalar.real))
          return "Fnan#trace" + std::to_string(*nan_trace);
        return tuple_member(scalar, row, shared_nan);
      };
      const auto key = member(value.activity_value, value.activity_shared_nan, value.activity_nan_trace) +
                       member(value.resource_value, value.resource_shared_nan, value.resource_nan_trace);
      const auto [it, added] = index.try_emplace(key, groups.size());
      if (added) groups.push_back({{value.activity_value, value.resource_value}, {}});
      groups[it->second].rows.push_back(row);
    }
  } else {
    std::vector<std::vector<ScalarValue>> keys;
    keys.reserve(values.size());
    bool nulls = false;
    for (const auto& value : values) {
      keys.push_back({value.activity_value, value.resource_is_null ? python::none() : value.resource_value.read()});
      nulls = nulls || value.resource_is_null;
    }
    try {
      groups = python::groupby(keys, nulls);
    } catch (const python::TypeError& error) {
      throw std::invalid_argument(std::string("batches: ") + error.what());
    }
  }
  if (grouped_error && !groups.empty()) throw std::invalid_argument(*grouped_error);
  // Polars lists its groups in the order their first row comes, which the
  // final sort meets them in (a null and a text resource of one activity
  // and batch count raise with the first met one first; round II, observed
  // black-box).
  if (options.variant == BatchDiscoveryVariant::kPolars)
    std::stable_sort(groups.begin(), groups.end(), [](const python::Group& left, const python::Group& right) {
      return *std::min_element(left.rows.begin(), left.rows.end()) <
             *std::min_element(right.rows.begin(), right.rows.end());
    });

  // Each event tuple's identity, interned: equal tuples share one id.
  const auto identities = event_identities(values, include_event_id, alone);

  struct KeyedGroup {
    BatchGroup group;
    ScalarValue activity;
    ScalarValue resource;
    // A NaN label's object (round IL): "shared" (np.nan, NaT), its trace's
    // or its row's own float; NaT labels.
    std::string activity_object, resource_object;
    bool activity_nat = false, resource_nat = false;
  };
  std::vector<KeyedGroup> result;
  for (const auto& group : groups) {
    std::vector<Batch> batches;
    const auto keep = [&](std::vector<std::size_t>& ordered, double start, double end) {
      python::sort(ordered, [&](std::size_t left, std::size_t right) {
        return compare_events(values[left], left, values[right], right, include_event_id) < 0;
      });
      Batch batch;
      batch.events.reserve(ordered.size());
      for (const auto member : ordered) batch.events.push_back(values[member].event.shown());
      batch.start = start;
      batch.complete = end;
      batch.type = classify(batch.events);
      batches.push_back(std::move(batch));
    };
    const bool timed = options.time_ordered && !set_order_matters(values, group.rows);
    if (timed) {
      for (auto& batch : batches_in_time_order(values, group.rows, options.merge_distance_seconds, identities))
        if (batch.members.size() >= options.min_batch_size) keep(batch.members, batch.start, batch.end);
    }
    auto intervals = timed ? IntervalList{} : heapified_intervals(values, group.rows, identities);
    if (options.time_ordered) {
      merge_in_time_order(intervals, options.merge_distance_seconds, identities);
    } else {
      merge_overlapping(intervals, identities);
      merge_near(intervals, options.merge_distance_seconds, identities);
    }

    for (const auto handle : intervals.order) {
      const auto& interval = intervals.pool[handle];
      // An interval's events are a set, so repeated events count once and
      // the minimum size applies to the distinct events.
      if (interval.members.size() < options.min_batch_size) continue;
      // The reference sorts a kept batch's event tuples; a number and a text
      // case (or id) with equal bounds cannot be ordered.
      // In its set's iteration order where that is reproducible (round IK).
      auto ordered = interval.members;
      if (interval.table.known && interval.table.used == interval.members.size()) {
        ordered.clear();
        for (const auto& slot : interval.table.slots)
          if (slot) ordered.push_back(slot->member);
      }
      keep(ordered, interval.start, interval.end);
    }
    if (batches.empty()) continue;
    // Batches are listed by start; the reference lists them per type in its
    // final interval order.
    std::stable_sort(batches.begin(), batches.end(),
                     [](const Batch& left, const Batch& right) {
                       return left.start < right.start;
                     });
    BatchGroup out;
    const bool null_resource = group.labels[1].kind == ScalarValue::Kind::kNone;
    const auto& first = values[group.rows.front()];
    out.activity = first.activity_nat ? std::string("NaT") : python::str(group.labels[0]);
    out.resource = null_resource ? std::string{} : first.resource_nat ? std::string("NaT") : python::str(group.labels[1]);
    out.resource_is_null = null_resource;
    out.batch_count = batches.size();
    for (const auto& batch : batches) out.event_count += batch.events.size();
    out.batches = std::move(batches);
    const auto object = [&](bool shared, const std::optional<std::size_t>& trace) {
      if (shared) return std::string("shared");
      if (trace) return "trace#" + std::to_string(*trace);
      return "row#" + std::to_string(group.rows.front());
    };
    result.push_back({std::move(out), group.labels[0], group.labels[1],
                      object(first.activity_shared_nan || first.activity_nat, first.activity_nan_trace),
                      object(first.resource_shared_nan || first.resource_nat, first.resource_nan_trace),
                      first.activity_nat, first.resource_nat});
  }
  // sorted(..., key=(batch count, (activity, resource)), reverse=True): a
  // number and a text, or a null resource and a text one, cannot be compared.
  python::sort_reverse(result, [](const KeyedGroup& left, const KeyedGroup& right) {
    if (left.group.batch_count != right.group.batch_count)
      return left.group.batch_count < right.group.batch_count;
    const auto nan = [](const ScalarValue& v) { return v.kind == ScalarValue::Kind::kFloat && std::isnan(v.real); };
    // Python's tuple comparison: `is`, then ==, then `<`.
    const auto same = [&](const ScalarValue& a, const std::string& a_object, const ScalarValue& b,
                          const std::string& b_object) {
      if (nan(a) && nan(b)) return a_object == b_object;
      return python::equal(a, b);
    };
    const auto less = [&](const ScalarValue& a, bool a_nat, const ScalarValue& b, bool b_nat) {
      if (a_nat || b_nat) return nat_less(a, a_nat, b, b_nat);
      return compare_scalars(a, b) < 0;
    };
    if (!same(left.activity, left.activity_object, right.activity, right.activity_object))
      return less(left.activity, left.activity_nat, right.activity, right.activity_nat);
    if (same(left.resource, left.resource_object, right.resource, right.resource_object)) return false;
    return less(left.resource, left.resource_nat, right.resource, right.resource_nat);
  });
  std::vector<BatchGroup> groups_out;
  groups_out.reserve(result.size());
  for (auto& entry : result) groups_out.push_back(std::move(entry.group));
  return BatchDiscovery{options, options.variant, std::move(groups_out)};
}

// pm4py's log variant reads each instant as Timestamp.timestamp(): a cell
// with nanosecond digits (a CSV frame keeps them) is rounded to the
// microsecond (round BR, observed black-box, as the spectrum's log variants
// in round BQ); other cells are the parsed seconds.
std::optional<double> log_instant(const std::string& text) {
  if (const auto exact = parse_timestamp_exact(text); exact && exact->nanoseconds % 1000 != 0)
    return frame_times::epoch_seconds(*exact);
  return parse_timestamp(text);
}

// A `case:` key of the log variant's events: pm4py reads the EventLog as an
// event stream (convert_to_event_stream), whose events hold every trace
// attribute as case:<key>, the trace's value winning over an event key of
// that name, so a `case:` column of a CSV frame (a trace attribute after
// convert_to_event_log) is a start, activity or resource key there (round FR,
// observed black-box). A CSV frame's trace attribute is its typed cell
// (`frame`, dataframe_frame_event_log's view; the case's first sorted row),
// printed as str() gives it; nullopt when the key names no trace attribute,
// a missing (NaN, NaT) cell an empty text.
std::optional<std::string> stream_trace_value(const Trace& trace, const Trace* frame_trace,
                                              const EventLog* frame, std::string_view key) {
  if (!key.starts_with("case:") || key == "case:concept:name") return std::nullopt;
  const std::string bare(key.substr(5));
  if (frame && frame_trace) {
    if (!frame_trace->attribute(bare)) return std::nullopt;
    static const Event kNoEvent;
    const auto cell = frame_scalar(*frame, *frame_trace, kNoEvent, std::string(key), FrameKeyScope::kDataFrame);
    return cell ? python::str(*cell) : std::string{};
  }
  if (const auto* value = trace.attribute(bare)) return *value;
  return std::nullopt;
}

// `frame_cells`: a missing activity or resource is read as "" here, for
// append_frame_log_events to give its frame cell (NaN). `frame`: a CSV log's
// dataframe_frame_event_log view, whose traces pair with the log's.
void append_log_events(
    const EventLog& log, const BatchDiscoveryOptions& options,
    std::vector<IndexedEvent>& values, bool frame_cells = false,
    const EventLog* frame = nullptr) {
  static const std::string kMissing;
  if (frame && frame->traces.size() != log.traces.size()) frame = nullptr;
  // Each trace's events at their places, the traces in parts on up to four
  // threads (round MN).
  std::vector<std::size_t> offsets;
  offsets.reserve(log.traces.size());
  std::size_t total = values.size();
  for (const auto& trace : log.traces) {
    offsets.push_back(total);
    total += trace.events.size();
  }
  values.resize(total);
  detail::in_parallel_parts(log.traces.size(), 5000, [&](std::size_t begin, std::size_t end) {
    HeldValues<ScalarValue> activities, resources;
    std::optional<std::string> traced;
    const auto read = [&](const Trace& trace, const Trace* frame_trace, const Event& event,
                          std::string_view key, std::string_view kind) -> const std::string& {
      if ((traced = stream_trace_value(trace, frame_trace, frame, key))) {
        if (!traced->empty() || frame_cells) return *traced;
        throw std::invalid_argument("batches: event is missing " + std::string(kind) +
                                    " attribute '" + std::string(key) + "'");
      }
      if (frame_cells)
        if (const auto* value = event_value(event, key, kind)) return *value;
      return frame_cells ? kMissing : required_event_value(event, key, kind);
    };
    for (std::size_t trace_index = begin; trace_index < end; ++trace_index) {
      const auto& trace = log.traces[trace_index];
      const Trace* frame_trace = frame ? &frame->traces[trace_index] : nullptr;
      Held<std::string> case_text;
      Held<ScalarValue> case_scalar;
      for (std::size_t event_index = 0; event_index < trace.events.size();
           ++event_index) {
        const auto& event = trace.events[event_index];
        const auto activity = read(trace, frame_trace, event, options.activity_attribute, "activity");
        const auto resource = read(trace, frame_trace, event, options.resource_attribute, "resource");
        const auto completion_traced =
            stream_trace_value(trace, frame_trace, frame, options.timestamp_attribute);
        const auto& completion_text = completion_traced
            ? *completion_traced
            : required_event_value(event, options.timestamp_attribute, "timestamp");
        const auto complete = log_instant(completion_text);
        if (!complete || !std::isfinite(*complete))
          throw std::invalid_argument(
              "batches: event has an invalid completion timestamp");
        double start = *complete;
        if (!options.start_timestamp_attribute.empty()) {
          const auto start_traced =
              stream_trace_value(trace, frame_trace, frame, options.start_timestamp_attribute);
          const auto* value = start_traced ? &*start_traced : event_value(
              event, options.start_timestamp_attribute, "timestamp");
          if (value == nullptr || value->empty())
            throw std::invalid_argument(
                "batches: configured start timestamp is missing");
          const auto parsed = log_instant(*value);
          if (!parsed || !std::isfinite(*parsed))
            throw std::invalid_argument(
                "batches: configured start timestamp is invalid");
          start = *parsed;
        }
        if (!std::isfinite(start))
          throw std::invalid_argument("batches: non-finite start timestamp");
        // An event that starts after it completes is taken as it is (round BN,
        // observed black-box).
        const auto& case_id = required_case_value(trace, event,
                                                  options.case_id_attribute);
        if (!case_text.has_value() || case_text.read() != case_id) {
          case_text = case_id;
          case_scalar = text_scalar(case_id);
        }
        values[offsets[trace_index] + event_index] =
            IndexedEvent{HeldEvent(start, *complete, case_text, trace_index, event_index, {}), {}, false, false, false,
                         case_scalar, activities.of(activity, [&] { return text_scalar(activity); }),
                         resources.of(resource, [&] { return text_scalar(resource); }), false};
      }
    }
  });
}

// A CSV upload's log as the reference's log variant reads it: pm4py's
// convert_to_event_log of format_dataframe's frame (round BO, observed
// black-box). The resource, and an activity key that names another column
// than the activity's, are the frame's typed cells (a number with a gap in
// its column is a float, "1.0"; a bool is True), a missing one NaN (pandas'
// one np.nan in a text or object column, a float of its own row in a float
// column, so those events never share a group), and an event key the frame
// lacks raises KeyError (but Minera's role names, below). The activity
// column and the case stay text: the routes select the CSV's own columns for
// the frame's text copies concept:name and case:concept:name.
void append_frame_log_events(const EventLog& log, const BatchDiscoveryOptions& options,
                             std::vector<IndexedEvent>& values) {
  // Round MM: only the columns read here are framed (Road Traffic Fines' 16
  // took half of the time and most of the memory).
  std::set<std::string> framed{options.activity_attribute, options.resource_attribute, options.timestamp_attribute,
                               options.start_timestamp_attribute};
  // An alias reads the columns the events' resources were selected from.
  if (options.resource_attribute == "resource" || options.resource_attribute == "org:resource") {
    std::string last;
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events)
        if (event.resource_source_key != last) framed.insert(last = event.resource_source_key.str());
  }
  // Round PL: a first event of each case tells the frame's keys and its case:
  // cells; the events' own cells are framed below, a part of the cases at a
  // time (all of them at once took 600 bytes an event).
  const auto frame = dataframe_frame_part(log, 0, log.traces.size(), &framed, 1);
  // The event stream's keys: the events' columns and the case: ones (round FR).
  const auto keys = frame_keys(frame, FrameKeyScope::kDataFrame);
  // Minera's role names (activity, org:resource, ...) that the frame has no
  // column of keep naming the selected column, or no resource ("") when the
  // upload selects none, as before (declared: pm4py raises KeyError).
  const auto alias = [&](const std::string& key, std::initializer_list<std::string_view> names) {
    return !keys.contains(key) && std::find(names.begin(), names.end(), key) != names.end();
  };
  const bool activity_alias = alias(options.activity_attribute, {"activity", "concept:name"});
  const bool resource_alias = alias(options.resource_attribute, {"resource", "org:resource"});
  // An event is read only when there is one: an empty log raises nothing.
  if (frame.event_count() > 0) {
    if (!options.activity_attribute.empty() && !activity_alias) require_frame_key(keys, options.activity_attribute);
    if (!options.resource_attribute.empty() && !resource_alias) require_frame_key(keys, options.resource_attribute);
    for (const auto* key : {&options.timestamp_attribute, &options.start_timestamp_attribute})
      if (!key->empty() && !alias(*key, {"timestamp", "time:timestamp"})) require_frame_key(keys, *key);
  }
  const auto first = values.size();
  append_log_events(log, options, values, frame.traces.size() == log.traces.size(), &frame);
  if (frame.traces.size() != log.traces.size()) return;
  static const Event kNoEvent;
  const auto case_key = [&](const std::string& key) {
    if (!key.starts_with("case:") || key == "case:concept:name") return false;
    for (const auto& column : log.dataframe_columns->trace_columns)
      if (column.key == key.substr(5)) return true;
    return false;
  };
  // A column's type is the same for all its cells: asked once (a bool column
  // with a gap reads as objects, which is no float either).
  std::map<std::string, bool, std::less<>> float_columns;
  std::mutex float_mutex;
  const auto float_column = [&](const std::string& key) {
    const std::lock_guard<std::mutex> lock(float_mutex);
    const auto [at, added] = float_columns.try_emplace(key, false);
    if (added) at->second = frame_column_type(frame, key) == DataFrameColumnType::kFloat64;
    return at->second;
  };
  const auto typed = [&](std::size_t trace_index, const Trace& trace, const Event& event,
                         const std::string& key, Held<ScalarValue>& held, bool& shared_nan,
                         std::optional<std::size_t>& nan_trace, const EventLog& part, HeldValues<ScalarValue>& texts) {
    // A case: key is the trace's cell, which wins over the event's (round FR).
    const bool traced = key.starts_with("case:") && key != "case:concept:name" &&
                        trace.attribute(key.substr(5));
    if (auto cell = frame_scalar(part, trace, traced ? kNoEvent : event, key,
                                 traced ? FrameKeyScope::kDataFrame : FrameKeyScope::kEventLog)) {
      if (cell->kind == ScalarValue::Kind::kText) {
        const std::string text = cell->text;
        held = texts.of(text, [&] { return std::move(*cell); });
      } else {
        held = std::move(*cell);
      }
    } else {
      static const Held<ScalarValue> kNaN(python::real(std::numeric_limits<double>::quiet_NaN()));
      held = kNaN;
      shared_nan = !float_column(key);
      // A float NaN trace attribute is one object for the trace's events
      // (round FR, observed black-box: they share a group, other traces'
      // NaNs do not).
      if (case_key(key)) nan_trace = trace_index;
    }
  };
  std::vector<std::size_t> rows;  // each trace's first
  rows.reserve(log.traces.size());
  std::size_t next_row = first;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    rows.push_back(next_row);
    next_row += log.traces[t].events.size();
  }
  std::set<std::string> valued{options.activity_attribute, options.resource_attribute};
  if (resource_alias) valued.insert(framed.begin(), framed.end());
  detail::in_parallel_parts(log.traces.size(), 5000, [&](std::size_t begin, std::size_t end) {
    HeldValues<ScalarValue> texts;
    constexpr std::size_t kTracesAtOnce = 2000;
    EventLog part;
    std::size_t part_begin = begin, part_end = begin;
    for (std::size_t t = begin; t < end; ++t) {
      if (t == part_end) {
        part_begin = t;
        part_end = std::min(end, t + kTracesAtOnce);
        part = dataframe_frame_part(log, part_begin, part_end, &valued);
      }
      const auto& trace = part.traces[t - part_begin];
      for (std::size_t e = 0; e < trace.events.size(); ++e) {
        const auto& event = trace.events[e];
        // The log's own event names its selected columns (the frame view's
        // events have no first-class resource).
        const auto& source = log.traces[t].events[e];
        auto& value = values[rows[t] + e];
        const auto& activity_key = options.activity_attribute;
        if (!activity_key.empty() && !activity_alias && activity_key != "concept:name" &&
            activity_key != source.activity_source_key)
          typed(t, trace, event, activity_key, value.activity_value, value.activity_shared_nan,
                value.activity_nan_trace, part, texts);
        // An alias reads the selected resource column's typed cells.
        const auto& resource_key = resource_alias ? source.resource_source_key.str() : options.resource_attribute;
        if (!resource_key.empty() && keys.contains(resource_key))
          typed(t, trace, event, resource_key, value.resource_value, value.resource_shared_nan,
                value.resource_nan_trace, part, texts);
      }
    }
  });
}

std::optional<double> numeric_value(const EventAttribute& cell) {
  if (const auto* integer = std::get_if<std::int64_t>(&cell.typed_value))
    return static_cast<double>(*integer);
  if (const auto* unsigned_integer =
          std::get_if<std::uint64_t>(&cell.typed_value))
    return static_cast<double>(*unsigned_integer);
  if (const auto* floating = std::get_if<double>(&cell.typed_value))
    return *floating;
  return std::nullopt;
}

// A table cell's Python object: typed and lexical bool, int and float cells
// are numbers with their exact value; anything else is its text.
ScalarValue scalar_value(const EventAttribute& cell) {
  auto scalar = python::from_attribute(cell);
  if (scalar.kind == ScalarValue::Kind::kText) scalar.text = attribute_text(cell);
  return scalar;
}

std::vector<IndexedEvent> table_events(const EventTable& table,
                                       const BatchDiscoveryOptions& options) {
  const bool polars = options.variant == BatchDiscoveryVariant::kPolars;
  const bool pandas = options.variant == BatchDiscoveryVariant::kPandas;
  table.validate();
  const auto case_selector = resolve_selector(
      table, options.case_id_attribute, SelectorRole::kCase, "case-id", true);
  const auto activity_selector = resolve_selector(
      table, options.activity_attribute, SelectorRole::kActivity, "activity", true);
  const auto resource_selector = resolve_selector(
      table, options.resource_attribute, SelectorRole::kResource, "resource", true);
  const auto timestamp_selector = resolve_selector(
      table, options.timestamp_attribute, SelectorRole::kTimestamp, "timestamp", true);
  const auto start_selector = options.start_timestamp_attribute.empty()
                                  ? TableSelector{}
                                  : resolve_selector(
                                        table, options.start_timestamp_attribute,
                                        SelectorRole::kTimestamp,
                                        "start timestamp", true);
  // Without an event-id selector the table adapters read a frame's
  // "@@index" column (format_dataframe's) as the event id when it has one, so
  // two rows alike in every other value stay two events (round BN, observed
  // black-box).
  const bool default_event_id = options.event_id_attribute.empty() && exact_column(table, "@@index");
  const auto event_id_selector = default_event_id
                                     ? TableSelector{"@@index", exact_column(table, "@@index"), SelectorRole::kGeneric}
                                     : options.event_id_attribute.empty()
                                     ? TableSelector{}
                                     : resolve_selector(
                                           table, options.event_id_attribute,
                                           SelectorRole::kGeneric, "event id", true);
  const bool event_id_selected = (default_event_id || !options.event_id_attribute.empty()) &&
                                 event_id_selector.column.has_value();
  // pandas' "str" columns hold one np.nan object for every missing cell.
  const auto str_column = [&](const TableSelector& selector) {
    return pandas && selector.column && *selector.column < table.dtypes.size() &&
           table.dtypes[*selector.column] == "str";
  };
  const bool case_str = str_column(case_selector);
  const bool event_id_str = event_id_selected && str_column(event_id_selector);

  // Polars requires a string (or categorical) case column, even when empty.
  // A table typed by the pandas CSV adapter (a mined CSV source) reaches the
  // Polars variant as the frame pl.from_pandas makes of it: its "str",
  // "string" and "object" text columns are String and "category" is
  // Categorical. Numeric cells of an object column are refused per row below.
  if (polars && case_selector.column && *case_selector.column < table.dtypes.size()) {
    const std::string_view dtype = table.dtypes[*case_selector.column];
    const bool text = dtype.starts_with("String") || dtype.starts_with("Utf8") ||
                      dtype.starts_with("Categorical") || dtype.starts_with("Enum") ||
                      dtype == "str" || dtype == "string" || dtype == "object" ||
                      dtype == "category";
    if (!text)
      throw std::invalid_argument(
          "batches: the case ID column should be of type string.");
  }
  // So does its activity column (round BO, observed black-box).
  if (polars && activity_selector.column && *activity_selector.column < table.dtypes.size()) {
    const std::string_view dtype = table.dtypes[*activity_selector.column];
    const bool text = dtype.starts_with("String") || dtype.starts_with("Utf8") ||
                      dtype.starts_with("Categorical") || dtype.starts_with("Enum") ||
                      dtype == "str" || dtype == "string" || dtype == "object" ||
                      dtype == "category";
    if (!text)
      throw std::invalid_argument(
          "batches: the activity column should be of type string.");
  }
  // The pandas adapter reads a datetime column as its integer units divided
  // by 1e9, so a microsecond, millisecond or second column gives seconds
  // scaled down by 1e3, 1e6 or 1e9, and a nanosecond column the int64
  // nanoseconds as a double over 1e9 (round BR: not the exact seconds).
  const auto pandas_scale = [&](const TableSelector& selector)
      -> std::optional<double> {
    if (options.variant != BatchDiscoveryVariant::kPandas || !selector.column ||
        *selector.column >= table.dtypes.size())
      return std::nullopt;
    const std::string_view dtype = table.dtypes[*selector.column];
    if (dtype.starts_with("datetime64[ns")) return 1e9;
    if (dtype.starts_with("datetime64[us")) return 1e6;
    if (dtype.starts_with("datetime64[ms")) return 1e3;
    if (dtype.starts_with("datetime64[s")) return 1.0;
    return std::nullopt;
  };
  const auto rescale = [](double seconds, std::optional<double> units) {
    if (!units) return seconds;
    return static_cast<double>(std::llround(seconds * *units)) / 1e9;
  };
  const auto completion_scale = pandas_scale(timestamp_selector);
  const auto start_scale = options.start_timestamp_attribute.empty()
                               ? std::nullopt
                               : pandas_scale(start_selector);
  // A pandas nanosecond cell: double(int64 nanoseconds) / 1e9.
  const auto pandas_nanoseconds = [&](const std::string& text, std::optional<double> units)
      -> std::optional<double> {
    if (!units || *units != 1e9) return std::nullopt;
    const auto exact = parse_timestamp_exact(text);
    constexpr std::int64_t kBillion = 1000000000;
    if (!exact || exact->seconds > std::numeric_limits<std::int64_t>::max() / kBillion - 1 ||
        exact->seconds < std::numeric_limits<std::int64_t>::min() / kBillion + 1)
      return std::nullopt;
    return static_cast<double>(exact->seconds * kBillion + exact->nanoseconds) / 1e9;
  };
  // The Polars adapter reads a timestamp as its epoch nanoseconds times
  // 1e-9, so second 15 is 15.000000000000002 and batch boundaries follow
  // that value.
  const auto seconds_of = [&](const std::string& text) -> std::optional<double> {
    if (!polars) return parse_timestamp(text);
    const auto exact = parse_timestamp_exact(text);
    if (!exact) return std::nullopt;
    constexpr std::int64_t kBillion = 1000000000;
    if (exact->seconds > std::numeric_limits<std::int64_t>::max() / kBillion - 1 ||
        exact->seconds < std::numeric_limits<std::int64_t>::min() / kBillion + 1)
      return static_cast<double>(exact->seconds) + 1e-9 * static_cast<double>(exact->nanoseconds);
    return static_cast<double>(exact->seconds * kBillion + exact->nanoseconds) * 1e-9;
  };
  std::vector<IndexedEvent> values;
  for (std::size_t row_index = 0; row_index < table.rows.size(); ++row_index) {
    const auto& row = table.rows[row_index];
    const auto* activity_cell = row_cell(row, table, activity_selector);
    const auto* resource_cell = row_cell(row, table, resource_selector);
    const auto* timestamp_cell = row_cell(row, table, timestamp_selector);
    const auto* case_cell = row_cell(row, table, case_selector);
    // pandas drops rows whose activity or resource is missing (NaN), keeps a
    // missing case id as nan and reads NaT as the minimum int64 over 1e9.
    const auto missing = [](const EventAttribute* cell) {
      if (!cell || std::holds_alternative<NativeNA>(cell->typed_value))
        return true;
      const auto number = numeric_value(*cell);
      return number && std::isnan(*number);
    };
    constexpr double kNaT =
        static_cast<double>(std::numeric_limits<std::int64_t>::min()) / 1e9;
    if (pandas && (missing(activity_cell) || missing(resource_cell))) continue;
    // A pd.NA case id stays pd.NA (str "<NA>"; comparing it raises), except
    // in a "str" column, which holds it as np.nan.
    const bool case_na = !case_str && case_cell && std::holds_alternative<NativeNA>(case_cell->typed_value);
    // A "str" column holds every missing cell (None included) as np.nan.
    const bool pandas_case_nan =
        pandas && !case_na && (missing(case_cell) || (case_str && case_cell->is_null));
    // In an object column a missing case is None, not NaN: it orders against
    // nothing but None, so comparing it with another case id raises. Its
    // label stays the declared "nan".
    const bool case_none = pandas_case_nan && !case_cell && case_selector.column &&
                           (*case_selector.column >= table.dtypes.size() ||
                            table.dtypes[*case_selector.column] == "object");
    // Polars groups a null resource as its own key.
    const bool null_resource = polars && !resource_cell;
    if (!activity_cell || (!resource_cell && !null_resource) ||
        (!timestamp_cell && !pandas) || (!case_cell && !pandas_case_nan)) {
      throw std::invalid_argument("batches: a required table cell is missing");
    }
    if (polars && numeric_value(*case_cell))
      throw std::invalid_argument(
          "batches: the case ID column should be of type string.");
    const auto activity = attribute_text(*activity_cell);
    const auto resource = null_resource ? std::string{}
                                        : attribute_text(*resource_cell);
    // str() of the case id: a bool is True/False, a float keeps Python's
    // shortest spelling, a pandas NaN is "nan".
    const auto case_id =
        pandas_case_nan ? std::string("nan") : python::str(scalar_value(*case_cell));
    const auto complete =
        timestamp_cell ? seconds_of(attribute_text(*timestamp_cell))
                       : std::optional<double>{};
    const auto complete_ns =
        timestamp_cell ? pandas_nanoseconds(attribute_text(*timestamp_cell), completion_scale)
                       : std::optional<double>{};
    std::optional<double> start_ns;
    if (timestamp_cell && (!complete || !std::isfinite(*complete)))
      throw std::invalid_argument(
          "batches: table row has an invalid completion timestamp");

    std::optional<double> start = complete;
    if (!options.start_timestamp_attribute.empty()) {
      const auto* start_cell = row_cell(row, table, start_selector);
      // pandas reads a missing start (a blank CSV cell is NaT in the frame)
      // as the smallest datetime (round BN, observed black-box).
      if ((!start_cell || attribute_text(*start_cell).empty()) && pandas) {
        start.reset();
      } else {
        if (!start_cell || attribute_text(*start_cell).empty())
          throw std::invalid_argument(
              "batches: configured start timestamp is missing");
        const auto parsed = seconds_of(attribute_text(*start_cell));
        if (!parsed || !std::isfinite(*parsed))
          throw std::invalid_argument(
              "batches: configured start timestamp is invalid");
        start = parsed;
        start_ns = pandas_nanoseconds(attribute_text(*start_cell), start_scale);
      }
    }
    // An event that starts after it completes is taken as it is (round BN,
    // observed black-box).
    const double completion =
        complete_ns ? *complete_ns : complete ? rescale(*complete, completion_scale) : kNaT;
    const double start_time =
        options.start_timestamp_attribute.empty()
            ? completion
            : start_ns ? *start_ns : (start ? rescale(*start, start_scale) : kNaT);

    // The selected event id stays a typed scalar (a null cell is None) so
    // equal ids of different types are one event and incomparable ids raise.
    std::optional<ScalarValue> event_id;
    bool event_id_shared_nan = false;
    if (event_id_selected) {
      const auto& event_id_cell = *event_id_selector.column < row.size() ? row[*event_id_selector.column] : SharedCell{};
      event_id = event_id_cell ? scalar_value(*event_id_cell) : python::none();
      if (event_id_str && (!event_id_cell || event_id_cell->is_null || missing(&*event_id_cell))) {
        event_id = python::real(std::numeric_limits<double>::quiet_NaN());
        event_id_shared_nan = true;
      }
    }
    BatchEvent batch_event{start_time, completion, case_id, 0, row_index,
                           event_id ? python::str(*event_id) : std::string{}};
    auto case_value = case_none         ? python::none()
                      : pandas_case_nan ? python::real(std::numeric_limits<double>::quiet_NaN())
                                        : scalar_value(*case_cell);
    auto activity_value = scalar_value(*activity_cell);
    auto resource_value = null_resource ? python::none() : scalar_value(*resource_cell);
    values.push_back(IndexedEvent{std::move(batch_event), event_id ? Held<ScalarValue>(std::move(*event_id)) : Held<ScalarValue>(), pandas_case_nan,
                                  pandas_case_nan && case_str, event_id_shared_nan,
                                  std::move(case_value), std::move(activity_value), std::move(resource_value),
                                  null_resource});
  }
  return values;
}

BatchDiscovery discover_table(const EventTable& table,
                              BatchDiscoveryOptions options,
                              BatchDiscoveryVariant variant) {
  options.variant = variant;
  validate_options(options);
  auto values = table_events(table, options);
  return detect_grouped(std::move(values), std::move(options), true);
}

}  // namespace

BatchDiscovery discover_batches(const EventLog& log,
                                BatchDiscoveryOptions options) {
  validate_options(options);
  std::vector<IndexedEvent> values;
  if (log.dataframe_columns && log.dataframe_columns->csv_text)
    append_frame_log_events(log, options, values);
  else
    append_log_events(log, options, values);
  return detect_grouped(std::move(values), std::move(options), false);
}

BatchDiscovery discover_batches(const EventTable& table,
                                BatchDiscoveryOptions options) {
  return discover_table(table, std::move(options), BatchDiscoveryVariant::kPandas);
}

BatchDiscovery discover_batches(const LazyEventTable& table,
                                BatchDiscoveryOptions options) {
  return discover_table(table.materialize(), std::move(options),
                        BatchDiscoveryVariant::kPolars);
}

BatchDiscovery discover_batches_typed(std::vector<BatchTypedEvent> events, BatchDiscoveryOptions options,
                                      const std::string& grouped_error) {
  validate_options(options);
  std::vector<IndexedEvent> values;
  values.reserve(events.size());
  for (auto& typed : events) {
    const auto label = typed.case_nan ? std::string(typed.case_nat ? "NaT" : "nan") : python::str(typed.case_value);
    auto case_value = typed.case_nan ? python::real(std::numeric_limits<double>::quiet_NaN()) : typed.case_value;
    const auto id_text = !typed.event_id ? std::string() :
        !typed.event_id_text.empty() ? typed.event_id_text : python::str(*typed.event_id);
    BatchEvent event{typed.start, typed.complete, label, typed.trace_index, typed.event_index, id_text};
    values.push_back(IndexedEvent{std::move(event),
                                  typed.event_id ? Held<ScalarValue>(*typed.event_id) : Held<ScalarValue>(), typed.case_nan, typed.case_nan && typed.case_shared_nan,
                                  typed.event_id_shared_nan,
                                  std::move(case_value), std::move(typed.activity),
                                  typed.resource_null ? python::none() : std::move(typed.resource), typed.resource_null});
    values.back().activity_nan_trace = typed.activity_nan_trace;
    values.back().resource_nan_trace = typed.resource_nan_trace;
    values.back().activity_shared_nan = typed.activity_shared_nan;
    values.back().resource_shared_nan = typed.resource_shared_nan;
    values.back().activity_nat = typed.activity_nat;
    values.back().resource_nat = typed.resource_nat;
    values.back().case_nat = typed.case_nan && typed.case_nat;
    values.back().case_nan_trace = typed.case_nan ? typed.case_nan_trace : std::nullopt;
    values.back().event_id_nat = typed.event_id && typed.event_id_text == "NaT";
  }
  const bool table = options.variant != BatchDiscoveryVariant::kLog;
  return detect_grouped(std::move(values), std::move(options), table, grouped_error.empty() ? nullptr : &grouped_error);
}

BatchDiscovery BatchLogDiscovery::apply(const EventLog& log,
                                         BatchDiscoveryOptions options) {
  options.variant = BatchDiscoveryVariant::kLog;
  return discover_batches(log, std::move(options));
}

BatchDiscovery BatchPandasDiscovery::apply(const EventTable& table,
                                            BatchDiscoveryOptions options) {
  return discover_table(table, std::move(options), BatchDiscoveryVariant::kPandas);
}

BatchDiscovery BatchPolarsDiscovery::apply(const LazyEventTable& table,
                                            BatchDiscoveryOptions options) {
  return discover_table(table.materialize(), std::move(options),
                        BatchDiscoveryVariant::kPolars);
}

}  // namespace minera
