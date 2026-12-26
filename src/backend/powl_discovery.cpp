#include "minera/activity_alias.hpp"
#include "minera/powl_discovery.hpp"

#include <algorithm>
#include <atomic>
#include <bit>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <numeric>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "powl/semantics.hpp"
#include "minera/cancellation.hpp"
#include "minera/frame_keys.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/timestamp.hpp"
#include "frame_cells.hpp"
#include "fresh_stack.hpp"
#include "log_reads.hpp"
#include "parallel_parts.hpp"
#include "polars_missing_column.hpp"
#include "python_object_set.hpp"
#include "xes_legacy_cell.hpp"

namespace minera {
namespace {

using powl_detail::Sequence;
using powl_detail::State;
using powl_detail::UVCL;

void add_checked(std::uint64_t& dst, std::uint64_t value) {
  if (std::numeric_limits<std::uint64_t>::max() - dst < value)
    throw std::overflow_error("POWL counter overflow");
  dst += value;
}

void add_variant(UVCL& log, Sequence sequence, std::uint64_t count) {
  const auto [entry, inserted] = log.add(std::move(sequence), count);
  if (!inserted) add_checked(log.entries[entry].second, count);
}

void validate_options(const PowlDiscoveryOptions& options);

std::string selected_activity(const Event& event,
                              const PowlDiscoveryOptions& options);

bool canonical_activity_key(std::string_view key) {
  return key.empty() || key == "concept:name" || activity_alias_key(key);
}

bool canonical_timestamp_key(std::string_view key) {
  return key.empty() || key == "time:timestamp" || key == "timestamp";
}

bool canonical_case_id_key(std::string_view key) {
  return key.empty() || key == "case:concept:name";
}

bool equivalent_first_class_key(std::string_view source,
                                std::string_view selector) {
  if (source == selector) return true;
  const auto same_pair = [&](std::string_view short_name,
                             std::string_view qualified_name) {
    return (source == short_name && selector == qualified_name) ||
           (source == qualified_name && selector == short_name);
  };
  return same_pair("activity", "concept:name") ||
         same_pair("resource", "org:resource") ||
         same_pair("timestamp", "time:timestamp") ||
         same_pair("lifecycle", "lifecycle:transition");
}

void set_projected_attribute(Event& event, std::string_view key,
                             const std::string& value) {
  if (const auto at = event.attributes.find(key); at < event.attributes.size()) {
    auto& attribute = event.attributes[at];
    attribute.value = value;
    attribute.is_null = false;
    return;
  }
  EventAttribute attribute;
  attribute.key = std::string(key);
  attribute.value = value;
  event.attributes.push_back(std::move(attribute));
}

std::string selected_timestamp(const Event& event,
                               const PowlDiscoveryOptions& options) {
  if (canonical_timestamp_key(options.timestamp_key)) return event.timestamp;
  if (event.timestamp_source_key == options.timestamp_key) {
    if (event.timestamp_state == FirstClassAttributeState::kNull ||
        (event.timestamp_state == FirstClassAttributeState::kMissing &&
         event.timestamp.empty())) {
      throw std::invalid_argument(
          "powl_timestamp_key: event is missing a non-null attribute '" +
          options.timestamp_key + "'");
    }
    return event.timestamp;
  }
  if (const auto* value = event.attribute(options.timestamp_key))
    return *value;
  throw std::invalid_argument(
      "powl_timestamp_key: event is missing a non-null attribute '" +
      options.timestamp_key + "'");
}

std::string selected_case_id(const Event& event, const Trace& trace,
                             const PowlDiscoveryOptions& options) {
  if (options.case_id_key == "case_id") {
    if (event.case_id.empty())
      throw std::invalid_argument(
          "powl_case_id_key: event is missing a non-null attribute '" +
          options.case_id_key + "'");
    return event.case_id;
  }
  if (event.case_id_source_key == options.case_id_key) {
    if (event.case_id_state == FirstClassAttributeState::kNull ||
        (event.case_id_state == FirstClassAttributeState::kMissing &&
         event.case_id.empty())) {
      throw std::invalid_argument(
          "powl_case_id_key: event is missing a non-null attribute '" +
          options.case_id_key + "'");
    }
    if (event.case_id.empty())
      throw std::invalid_argument(
          "powl_case_id_key: selected case attribute '" +
          options.case_id_key + "' is empty");
    return event.case_id;
  }
  if (const auto* value = event.attribute(options.case_id_key)) {
    if (value->empty())
      throw std::invalid_argument(
          "powl_case_id_key: selected case attribute '" +
          options.case_id_key + "' is empty");
    return *value;
  }
  if (trace.case_id_source_key == options.case_id_key) {
    if (trace.case_id_state == FirstClassAttributeState::kNull ||
        (trace.case_id_state == FirstClassAttributeState::kMissing &&
         trace.case_id.empty())) {
      throw std::invalid_argument(
          "powl_case_id_key: trace is missing a non-null attribute '" +
          options.case_id_key + "'");
    }
    if (trace.case_id.empty())
      throw std::invalid_argument(
          "powl_case_id_key: selected case attribute '" +
          options.case_id_key + "' is empty");
    return trace.case_id;
  }
  if (const auto* value = trace.attribute(options.case_id_key)) {
    if (value->empty())
      throw std::invalid_argument(
          "powl_case_id_key: selected case attribute '" +
          options.case_id_key + "' is empty");
    return *value;
  }
  throw std::invalid_argument(
      "powl_case_id_key: event is missing a non-null attribute '" +
      options.case_id_key + "'");
}

struct PowlEventWithTime {
  Event event;
  std::optional<double> timestamp;
};

void project_powl_event(Event& event, const PowlDiscoveryOptions& options,
                        std::optional<double>* timestamp) {
  if (!canonical_activity_key(options.activity_key)) {
    const auto activity = selected_activity(event, options);
    event.activity = activity;
    set_projected_attribute(event, options.activity_key, activity);
  }
  if (!canonical_timestamp_key(options.timestamp_key)) {
    const auto value = selected_timestamp(event, options);
    const auto parsed = parse_timestamp(value);
    if (!parsed || !std::isfinite(*parsed))
      throw std::invalid_argument(
          "powl_timestamp_key: event has an invalid timestamp attribute '" +
          options.timestamp_key + "'");
    event.timestamp = value;
    event.timestamp_state = FirstClassAttributeState::kPresent;
    event.timestamp_source_key = options.timestamp_key;
    set_projected_attribute(event, options.timestamp_key, value);
    if (timestamp != nullptr) *timestamp = *parsed;
  }
}

EventLog normalize_powl_event_log_impl(const EventLog& event_log,
                                       const PowlDiscoveryOptions& options) {
  const bool custom_activity = !canonical_activity_key(options.activity_key);
  const bool custom_timestamp = !canonical_timestamp_key(options.timestamp_key);
  const bool custom_case_id = !canonical_case_id_key(options.case_id_key);
  if (!custom_activity && !custom_timestamp && !custom_case_id)
    return event_log;

  EventLog normalized;
  copy_event_log_context(event_log, normalized);

  if (!custom_case_id) {
    normalized.traces = event_log.traces;
    for (auto& trace : normalized.traces) {
      std::vector<PowlEventWithTime> projected;
      projected.reserve(trace.events.size());
      for (auto& event : trace.events) {
        PowlEventWithTime item;
        item.event = std::move(event);
        project_powl_event(item.event, options, &item.timestamp);
        projected.push_back(std::move(item));
      }
      if (custom_timestamp) {
        std::stable_sort(
            projected.begin(), projected.end(),
            [](const PowlEventWithTime& left, const PowlEventWithTime& right) {
              return *left.timestamp < *right.timestamp;
            });
      }
      trace.events.clear();
      trace.events.reserve(projected.size());
      for (auto& item : projected) trace.events.push_back(std::move(item.event));
    }
    return normalized;
  }

  struct Group {
    std::string case_id;
    Trace trace;
    std::vector<PowlEventWithTime> events;
    std::size_t first_seen = 0;
  };
  std::vector<Group> groups;
  std::unordered_map<std::string, std::size_t> group_index;
  std::size_t ordinal = 0;
  const auto get_group = [&](const std::string& case_id,
                             const Trace& source_trace) -> Group& {
    const auto found = group_index.find(case_id);
    if (found != group_index.end()) return groups[found->second];
    Group group;
    group.case_id = case_id;
    group.trace = source_trace;
    group.trace.case_id = case_id;
    group.trace.case_id_state = FirstClassAttributeState::kPresent;
    group.trace.case_id_source_key = options.case_id_key;
    group.trace.events.clear();
    group.first_seen = ordinal;
    groups.push_back(std::move(group));
    group_index.emplace(case_id, groups.size() - 1);
    return groups.back();
  };

  for (const auto& source_trace : event_log.traces) {
    if (source_trace.events.empty()) {
      const auto case_id = selected_case_id(
          Event{}, source_trace, options);
      (void)get_group(case_id, source_trace);
      ++ordinal;
      continue;
    }
    for (const auto& source_event : source_trace.events) {
      const auto case_id = selected_case_id(source_event, source_trace, options);
      auto& group = get_group(case_id, source_trace);
      PowlEventWithTime item;
      item.event = source_event;
      ++ordinal;
      project_powl_event(item.event, options, &item.timestamp);
      item.event.case_id = case_id;
      item.event.case_id_state = FirstClassAttributeState::kPresent;
      item.event.case_id_source_key = options.case_id_key;
      group.events.push_back(std::move(item));
    }
  }

  for (auto& group : groups) {
    if (!custom_timestamp) continue;
    std::stable_sort(
        group.events.begin(), group.events.end(),
        [](const PowlEventWithTime& left, const PowlEventWithTime& right) {
          return *left.timestamp < *right.timestamp;
        });
  }
  std::stable_sort(
      groups.begin(), groups.end(), [](const Group& left, const Group& right) {
        if (left.case_id != right.case_id) return left.case_id < right.case_id;
        return left.first_seen < right.first_seen;
      });

  normalized.traces.reserve(groups.size());
  for (auto& group : groups) {
    group.trace.events.clear();
    group.trace.events.reserve(group.events.size());
    for (auto& item : group.events) group.trace.events.push_back(std::move(item.event));
    normalized.traces.push_back(std::move(group.trace));
  }
  return normalized;
}

std::string selected_activity(const Event& event,
                              const PowlDiscoveryOptions& options) {
  if (options.activity_key == "concept:name" ||
      activity_alias_key(options.activity_key)) {
    return event.activity;
  }
  bool first_class_match = false;
  const auto first_class_value = [&]() -> const std::string* {
    const auto select = [&](std::string_view source_key,
                            FirstClassAttributeState state,
                            const std::string& value) -> const std::string* {
      if (!equivalent_first_class_key(source_key, options.activity_key))
        return nullptr;
      first_class_match = true;
      return state == FirstClassAttributeState::kNull ||
                     (state == FirstClassAttributeState::kMissing &&
                      value.empty())
                 ? nullptr
                 : &value;
    };
    if (const auto* value = select(event.activity_source_key,
                                   event.activity_state, event.activity))
      return value;
    if (const auto* value = select(event.timestamp_source_key,
                                   event.timestamp_state, event.timestamp))
      return value;
    if (const auto* value = select(event.resource_source_key,
                                   event.resource_state, event.resource))
      return value;
    if (const auto* value = select(event.lifecycle_source_key,
                                   event.lifecycle_state, event.lifecycle))
      return value;
    if (const auto* value = select(event.case_id_source_key,
                                   event.case_id_state, event.case_id))
      return value;
    return nullptr;
  }();
  if (first_class_match) {
    if (first_class_value != nullptr) return *first_class_value;
    throw std::invalid_argument(
        "powl_activity_key: event is missing a non-null attribute '" +
        options.activity_key + "'");
  }
  if (const auto* value = event.attribute(options.activity_key))
    return *value;
  throw std::invalid_argument(
      "powl_activity_key: event is missing a non-null attribute '" +
      options.activity_key + "'");
}

UVCL make_uvcl(const EventLog& log, const PowlDiscoveryOptions& options) {
  UVCL out;
  // Each way through the steps once, where the log was read already (round NX).
  if (options.activity_key == "concept:name" || activity_alias_key(options.activity_key))
    if (const auto reads = detail::log_reads(log)) {
      for (const auto& way : reads->variants()) {
        Sequence seq;
        seq.reserve(reads->end(way.first_trace) - reads->begin(way.first_trace));
        for (std::size_t e = reads->begin(way.first_trace); e < reads->end(way.first_trace); ++e)
          seq.push_back(reads->names()[reads->steps()[e]]);
        add_variant(out, std::move(seq), way.count);
      }
      return out;
    }
  for (const auto& trace : log.traces) {
    Sequence seq;
    seq.reserve(trace.events.size());
    for (const auto& event : trace.events)
      seq.push_back(selected_activity(event, options));
    add_variant(out, std::move(seq), 1);
  }
  return out;
}

// The distinct activities of the log, sorted. Collected by label (a sorted
// set of strings compared every event of every variant).
// Round MC: the labels' addresses go into a flat open-addressing table (a
// node-based set allocated and hashed per event).
std::vector<std::string> activities(const UVCL& log) {
  std::vector<const std::string*> slots(64, nullptr);
  std::size_t used = 0;
  const auto slot_of = [](const std::string* text, std::size_t mask) {
    return static_cast<std::size_t>((reinterpret_cast<std::uintptr_t>(text) >> 4) * 0x9E3779B97F4A7C15ull >> 20) & mask;
  };
  const std::string* last = nullptr;
  for (const auto& [seq, count] : log) {
    (void)count;
    for (const auto& activity : seq) {
      const std::string* text = activity.id();
      if (text == last) continue;
      last = text;
      std::size_t mask = slots.size() - 1;
      std::size_t at = slot_of(text, mask);
      while (slots[at] != nullptr && slots[at] != text) at = (at + 1) & mask;
      if (slots[at] == text) continue;
      slots[at] = text;
      if (++used * 2 <= slots.size()) continue;
      std::vector<const std::string*> grown(slots.size() * 2, nullptr);
      mask = grown.size() - 1;
      for (const auto* kept : slots) {
        if (kept == nullptr) continue;
        std::size_t to = slot_of(kept, mask);
        while (grown[to] != nullptr) to = (to + 1) & mask;
        grown[to] = kept;
      }
      slots.swap(grown);
    }
  }
  std::vector<std::string> values;
  values.reserve(used);
  for (const auto* text : slots)
    if (text != nullptr) values.push_back(*text);
  std::sort(values.begin(), values.end());
  return values;
}

UVCL without_empty(const UVCL& log) {
  UVCL out;
  for (const auto& [seq, count] : log)
    if (!seq.empty()) add_variant(out, seq, count);
  return out;
}

// Bits for pairs of activities, by position: a row of bits per activity.
class BitRows {
 public:
  BitRows() = default;
  explicit BitRows(std::size_t rows) : BitRows(rows, rows) {}
  BitRows(std::size_t rows, std::size_t columns) : words_((columns + 63) / 64), bits_(rows * words_, 0) {}

  [[nodiscard]] std::size_t words() const noexcept { return words_; }
  [[nodiscard]] std::uint64_t* row(std::size_t r) noexcept { return bits_.data() + r * words_; }
  [[nodiscard]] const std::uint64_t* row(std::size_t r) const noexcept { return bits_.data() + r * words_; }
  [[nodiscard]] bool at(std::size_t r, std::size_t c) const noexcept { return ((row(r)[c / 64] >> (c % 64)) & 1u) != 0; }
  void set(std::size_t r, std::size_t c) noexcept { row(r)[c / 64] |= std::uint64_t{1} << (c % 64); }
  void clear(std::size_t r, std::size_t c) noexcept { row(r)[c / 64] &= ~(std::uint64_t{1} << (c % 64)); }

 private:
  std::size_t words_ = 0;
  std::vector<std::uint64_t> bits_;
};

template <class Visit>
void for_each_bit(const std::uint64_t* words, std::size_t count, const Visit& visit) {
  for (std::size_t w = 0; w < count; ++w)
    for (std::uint64_t bits = words[w]; bits != 0; bits &= bits - 1)
      visit(w * 64 + static_cast<std::size_t>(std::countr_zero(bits)));
}

// What the cuts read of a log: which activity directly follows which, and
// which start and end its cases. Activities go by their position in the
// sorted activities.
//
// Round MO: the pairs were counted in maps keyed by two names (the counts
// themselves were never read), with the eventually-follows pairs and each
// activity's neighbours beside them, for every level and again for every
// activity left out: 15 s of POWL on 6 cases of 300 steps.
struct Relations {
  std::size_t count = 0;                                      // activities
  std::vector<std::pair<std::size_t, std::size_t>> edges;     // each pair once
  std::vector<char> is_start, is_end;
  std::size_t starts = 0, ends = 0;                           // how many of them
};

// A variant log with its activities (sorted), its events as positions in
// them (one array for all variants), and its relations.
struct Measured {
  std::vector<std::string> acts;
  std::vector<std::uint32_t> ids;
  std::vector<std::size_t> offsets;  // where each variant's ids begin, and the end
  Relations relations;
};

Measured measure(const UVCL& log) {
  Measured m;
  m.acts = activities(log);
  const std::size_t n = m.acts.size();

  // The labels' positions in a flat table keyed by their addresses.
  std::size_t size = 16;
  while (size < 2 * (n + 1)) size *= 2;
  std::vector<std::pair<const std::string*, std::uint32_t>> slots(size, {nullptr, 0});
  const auto slot_of = [mask = size - 1](const std::string* text) {
    return static_cast<std::size_t>((reinterpret_cast<std::uintptr_t>(text) >> 4) * 0x9E3779B97F4A7C15ull >> 20) & mask;
  };
  for (std::size_t i = 0; i < n; ++i) {
    const std::string* text = powl_detail::Label(m.acts[i]).id();
    std::size_t at = slot_of(text);
    while (slots[at].first != nullptr) at = (at + 1) & (size - 1);
    slots[at] = {text, static_cast<std::uint32_t>(i)};
  }

  std::size_t events = 0;
  for (const auto& entry : log) events += entry.first.size();
  m.ids.reserve(events);
  m.offsets.reserve(log.size() + 1);
  m.offsets.push_back(0);

  auto& r = m.relations;
  r.count = n;
  r.is_start.assign(n, 0);
  r.is_end.assign(n, 0);
  BitRows follows(n);
  for (const auto& entry : log) {
    const std::size_t begin = m.ids.size();
    for (const auto& activity : entry.first) {
      std::size_t at = slot_of(activity.id());
      while (slots[at].first != activity.id()) at = (at + 1) & (size - 1);
      const std::uint32_t id = slots[at].second;
      if (m.ids.size() > begin && !follows.at(m.ids.back(), id)) {
        follows.set(m.ids.back(), id);
        r.edges.emplace_back(m.ids.back(), id);
      }
      m.ids.push_back(id);
    }
    m.offsets.push_back(m.ids.size());
    if (m.ids.size() == begin) continue;
    r.is_start[m.ids[begin]] = 1;
    r.is_end[m.ids.back()] = 1;
  }
  r.starts = static_cast<std::size_t>(std::count(r.is_start.begin(), r.is_start.end(), 1));
  r.ends = static_cast<std::size_t>(std::count(r.is_end.begin(), r.is_end.end(), 1));
  return m;
}

// Which activity occurs somewhere after which in a case of the log.
struct EventuallyFollows {
  BitRows after;   // row a: what comes after a
  BitRows before;  // row a: what comes before a
};

EventuallyFollows eventually_follows(const Measured& m) {
  const std::size_t n = m.relations.count;
  EventuallyFollows out{BitRows(n), BitRows(n)};
  const std::size_t words = out.before.words();
  std::vector<std::uint64_t> met(words);
  for (std::size_t v = 0; v + 1 < m.offsets.size(); ++v) {
    std::fill(met.begin(), met.end(), 0);
    for (std::size_t e = m.offsets[v]; e < m.offsets[v + 1]; ++e) {
      const std::uint32_t id = m.ids[e];
      std::uint64_t* row = out.before.row(id);
      for (std::size_t w = 0; w < words; ++w) row[w] |= met[w];
      met[id / 64] |= std::uint64_t{1} << (id % 64);
    }
  }
  for (std::size_t a = 0; a < n; ++a)
    for_each_bit(out.before.row(a), words, [&](std::size_t b) { out.after.set(b, a); });
  return out;
}

// The log with only the activities whose `keep` is set.
UVCL project(const UVCL& log, const Measured& m, const std::vector<char>& keep) {
  UVCL out;
  std::size_t event = 0;
  for (const auto& [sequence, count] : log) {
    Sequence kept;
    for (const auto& activity : sequence)
      if (keep[m.ids[event++]]) kept.push_back(activity);
    add_variant(out, std::move(kept), count);
  }
  return out;
}

PowlNode flower(const std::vector<std::string>& acts) {
  if (acts.empty()) return PowlNode::silent();
  std::vector<PowlNode> leaves;
  for (const auto& a : acts) leaves.push_back(PowlNode::transition(a));
  PowlNode redo_node = leaves.size() == 1 ? std::move(leaves.front())
                                         : PowlNode::xor_node(std::move(leaves));
  // The flower always executes one visible branch before allowing a redo.
  // This keeps the empty trace out of the fallback language.
  return PowlNode::loop(std::move(redo_node), PowlNode::silent());
}

// Discovery may produce nested partial orders while projecting a cut.  The
// model's final normalization flattens a nested order when its boundary is
// unambiguous, while retaining an order with multiple entry/exit choices as
// one node.  This mirrors the structural simplification used by the model
// object without changing its language.
PowlNode simplify_powl(PowlNode node);

PowlNode simplify_powl(PowlNode node) {
  if (node.kind() == PowlNodeKind::kTransition)
    return PowlNode::transition(node.label(), node.frequency());
  if (node.kind() == PowlNodeKind::kSilent) return PowlNode::silent();

  if (node.kind() == PowlNodeKind::kLoop) {
    return PowlNode::loop(simplify_powl(node.children()[0]),
                          simplify_powl(node.children()[1]));
  }

  if (node.kind() == PowlNodeKind::kXor) {
    std::vector<PowlNode> children;
    children.reserve(node.children().size());
    for (const auto& child : node.children()) {
      auto simplified = simplify_powl(child);
      if (simplified.kind() == PowlNodeKind::kXor) {
        for (auto& nested : simplified.children())
          children.push_back(simplify_powl(nested));
      } else {
        children.push_back(std::move(simplified));
      }
    }
    if (children.size() == 2) {
      const auto merge_optional_loop = [&](const PowlNode& optional,
                                           const PowlNode& loop) -> std::optional<PowlNode> {
        if (optional.kind() != PowlNodeKind::kSilent ||
            loop.kind() != PowlNodeKind::kLoop)
          return std::nullopt;
        if (loop.children()[0].kind() == PowlNodeKind::kSilent)
          return PowlNode::loop(loop.children()[0], loop.children()[1]);
        if (loop.children()[1].kind() == PowlNodeKind::kSilent)
          return PowlNode::loop(loop.children()[1], loop.children()[0]);
        return std::nullopt;
      };
      if (auto merged = merge_optional_loop(children[0], children[1]))
        return std::move(*merged);
      if (auto merged = merge_optional_loop(children[1], children[0]))
        return std::move(*merged);
    }
    return PowlNode::xor_node(std::move(children));
  }

  // Strict partial orders are normalized after all children have been
  // simplified.  A connected nested order can be spliced into its parent
  // only when it has one start and one end; disconnected orders can always be
  // flattened because no parent edge needs a boundary representative.
  std::vector<PowlNode> simplified_children;
  simplified_children.reserve(node.children().size());
  for (const auto& child : node.children())
    simplified_children.push_back(simplify_powl(child));

  struct Placement {
    std::size_t start = 0;
    std::size_t end = 0;
    bool flattened = false;
  };
  std::vector<std::pair<std::size_t, std::size_t>> order;
  std::vector<bool> flatten(node.children().size(), false);
  for (std::size_t i = 0; i < node.children().size(); ++i) {
    bool connected = false;
    for (std::size_t j = 0; j < node.children().size(); ++j)
      if (i != j && (node.has_edge(i, j) || node.has_edge(j, i))) {
        connected = true;
        break;
      }
    const auto& child = simplified_children[i];
    flatten[i] =
        child.kind() == PowlNodeKind::kStrictPartialOrder &&
        (!connected || (child.start_nodes().size() == 1 &&
                        child.end_nodes().size() == 1));
  }

  // The reference normalization emits retained children first and appends
  // the children of flattened nested orders afterward.  Keep that ordering so
  // serialized node indices remain deterministic across equivalent models.
  std::vector<PowlNode> output_children;
  output_children.reserve(simplified_children.size());
  std::vector<Placement> output_placements(node.children().size());
  for (std::size_t i = 0; i < node.children().size(); ++i) {
    const auto& child = simplified_children[i];
    if (!flatten[i]) {
      const auto index = output_children.size();
      output_children.push_back(child);
      output_placements[i] = {index, index, false};
    }
  }
  for (std::size_t i = 0; i < node.children().size(); ++i) {
    if (!flatten[i]) continue;
    const auto& child = simplified_children[i];
    const auto offset = output_children.size();
    for (const auto& nested : child.children()) output_children.push_back(nested);
    for (const auto [a, b] : child.order()) order.emplace_back(offset + a, offset + b);
    const auto starts = child.start_nodes();
    const auto ends = child.end_nodes();
    output_placements[i] = {
        starts.size() == 1 ? offset + starts.front() : offset,
        ends.size() == 1 ? offset + ends.front() : offset,
        true};
  }
  for (const auto [a, b] : node.order()) {
    const auto source = output_placements[a].flattened ? output_placements[a].end
                                                        : output_placements[a].start;
    const auto target = output_placements[b].flattened ? output_placements[b].start
                                                        : output_placements[b].start;
    if (source != target) order.emplace_back(source, target);
  }
  return PowlNode::strict_partial_order(std::move(output_children), order);
}

PowlNode discover_rec(const UVCL&, State&);

PowlNode recurse(const UVCL& log, State& s) {
  if (s.depth % detail::kLevelsPerStack == detail::kLevelsPerStack - 1)
    return detail::on_fresh_stack([&, pool = &powl_detail::label_pool()] {
      powl_detail::current_label_pool = pool;
      return discover_rec(log, s);
    });
  return discover_rec(log, s);
}

struct UnionFind {
  std::vector<std::size_t> parent;
  explicit UnionFind(std::size_t n) : parent(n) {
    std::iota(parent.begin(), parent.end(), std::size_t{0});
  }
  std::size_t find(std::size_t x) {
    while (parent[x] != x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  }
  void unite(std::size_t a, std::size_t b) {
    a = find(a);
    b = find(b);
    if (a == b) return;
    if (b < a) std::swap(a, b);
    parent[b] = a;
  }
};

// The groups left when every two of `n` nodes without a bit in `apart` (which
// is symmetric) are put together: listed by their smallest member, members
// ascending.
std::vector<std::vector<std::size_t>> components_unless(const BitRows& apart, std::size_t n) {
  const std::size_t words = apart.words();
  std::vector<std::uint64_t> left(words, ~std::uint64_t{0});
  if (n % 64 != 0) left[words - 1] = (std::uint64_t{1} << (n % 64)) - 1;
  std::vector<std::vector<std::size_t>> out;
  for (std::size_t root = 0; root < n; ++root) {
    if (((left[root / 64] >> (root % 64)) & 1u) == 0) continue;
    left[root / 64] &= ~(std::uint64_t{1} << (root % 64));
    std::vector<std::size_t> members{root};
    for (std::size_t p = 0; p < members.size(); ++p) {
      const std::uint64_t* row = apart.row(members[p]);
      for (std::size_t w = 0; w < words; ++w) {
        const std::uint64_t joined = left[w] & ~row[w];
        if (joined == 0) continue;
        left[w] &= ~joined;
        for_each_bit(&joined, 1, [&](std::size_t bit) { members.push_back(w * 64 + bit); });
      }
    }
    std::sort(members.begin(), members.end());
    out.push_back(std::move(members));
  }
  return out;
}

// The groups of activities no directly-follows pair connects, by their
// smallest member: which group each activity is in, and how many there are.
struct Grouping {
  std::vector<std::size_t> of;
  std::size_t groups = 0;
};

std::optional<Grouping> xor_groups(const Relations& r) {
  if (r.count < 2) return std::nullopt;
  UnionFind uf(r.count);
  for (const auto& [a, b] : r.edges) uf.unite(a, b);
  Grouping out{std::vector<std::size_t>(r.count, 0), 0};
  // A group's root is its smallest member, so it is numbered first.
  for (std::size_t a = 0; a < r.count; ++a) {
    const std::size_t root = uf.find(a);
    out.of[a] = root == a ? out.groups++ : out.of[root];
  }
  if (out.groups < 2) return std::nullopt;
  return out;
}

std::optional<PowlNode> make_xor(const UVCL& log, State& s, const Measured& m) {
  const auto cut = xor_groups(m.relations);
  if (!cut) return std::nullopt;
  // Exclusive-choice projection assigns each trace to the component with the
  // largest activity overlap.  A trace belongs to one branch only; projecting
  // it independently onto every component would manufacture optional silent
  // branches and change the discovered language.
  std::vector<UVCL> projected(cut->groups);
  std::vector<std::size_t> overlap(cut->groups);
  std::size_t begin = 0;
  for (const auto& [sequence, count] : log) {
    std::fill(overlap.begin(), overlap.end(), 0);
    for (std::size_t i = 0; i < sequence.size(); ++i) ++overlap[cut->of[m.ids[begin + i]]];
    std::size_t selected = 0;
    std::size_t selected_count = 0;
    for (std::size_t index = 0; index < cut->groups; ++index) {
      // The source implementation resolves equal overlaps in favor of the
      // later component after sorting by (overlap, index) descending.
      if (overlap[index] >= selected_count) {
        selected = index;
        selected_count = overlap[index];
      }
    }
    Sequence branch;
    for (std::size_t i = 0; i < sequence.size(); ++i)
      if (cut->of[m.ids[begin + i]] == selected) branch.push_back(sequence[i]);
    begin += sequence.size();
    add_variant(projected[selected], std::move(branch), count);
  }
  std::vector<PowlNode> children;
  children.reserve(projected.size());
  for (auto& child_log : projected)
    children.push_back(recurse(child_log, s));
  return PowlNode::xor_node(std::move(children));
}

// The activities that reach one another through directly-follows pairs,
// numbered so that a pair between two of these components goes from the
// higher number to the lower (Tarjan's algorithm, without recursion).
Grouping strong_components(const Relations& r) {
  const std::size_t n = r.count;
  std::vector<std::size_t> first(n + 1, 0);
  for (const auto& edge : r.edges) ++first[edge.first + 1];
  for (std::size_t a = 0; a < n; ++a) first[a + 1] += first[a];
  std::vector<std::size_t> target(r.edges.size()), next(first.begin(), first.end() - 1);
  for (const auto& [a, b] : r.edges) target[next[a]++] = b;
  std::copy(first.begin(), first.end() - 1, next.begin());

  constexpr std::size_t kNone = std::numeric_limits<std::size_t>::max();
  Grouping out{std::vector<std::size_t>(n, kNone), 0};
  std::vector<std::size_t> order(n, kNone), low(n, 0), open, path;
  std::size_t visited = 0;
  for (std::size_t root = 0; root < n; ++root) {
    if (order[root] != kNone) continue;
    path.push_back(root);
    while (!path.empty()) {
      const std::size_t a = path.back();
      if (order[a] == kNone) {
        order[a] = low[a] = visited++;
        open.push_back(a);
      }
      bool deeper = false;
      while (next[a] < first[a + 1]) {
        const std::size_t b = target[next[a]];
        if (order[b] == kNone) {
          path.push_back(b);
          deeper = true;
          break;
        }
        ++next[a];
        if (out.of[b] == kNone) low[a] = std::min(low[a], low[b]);
      }
      if (deeper) continue;
      path.pop_back();
      if (low[a] != order[a]) continue;
      for (std::size_t b = kNone; b != a;) {
        b = open.back();
        open.pop_back();
        out.of[b] = out.groups;
      }
      ++out.groups;
    }
  }
  return out;
}

std::optional<Grouping> sequence_groups(const Relations& r) {
  const std::size_t n = r.count;
  if (n < 2) return std::nullopt;

  // Build the transitive predecessor/successor relation of the directly
  // follows graph. Sequence groups are merged while a pair of groups has
  // either evidence in both directions or no evidence in either direction.
  // This preserves optional/skippable stages instead of forcing them into a
  // topological level solely because their direct graph is acyclic.
  //
  // Activities that reach one another are always merged, so the relation is
  // taken between those components.
  const auto strong = strong_components(r);
  const std::size_t parts = strong.groups;
  if (parts < 2) return std::nullopt;
  std::vector<std::size_t> size(parts, 0);
  for (const auto part : strong.of) ++size[part];
  BitRows reach(parts);
  std::vector<std::vector<std::size_t>> onward(parts);
  for (const auto& [a, b] : r.edges)
    if (strong.of[a] != strong.of[b] && !reach.at(strong.of[a], strong.of[b])) {
      reach.set(strong.of[a], strong.of[b]);
      onward[strong.of[a]].push_back(strong.of[b]);
    }
  const std::size_t words = reach.words();
  for (std::size_t part = 0; part < parts; ++part)
    for (const auto to : onward[part])
      for (std::size_t w = 0; w < words; ++w) reach.row(part)[w] |= reach.row(to)[w];
  // How many activities each one reaches, and is reached from.
  std::vector<std::size_t> successor_count(parts), predecessor_count(parts);
  for (std::size_t part = 0; part < parts; ++part) successor_count[part] = predecessor_count[part] = size[part] - 1;
  BitRows apart = reach;
  for (std::size_t part = 0; part < parts; ++part)
    for_each_bit(reach.row(part), words, [&](std::size_t to) {
      successor_count[part] += size[to];
      predecessor_count[to] += size[part];
      apart.set(to, part);
    });

  // Merging groups until no pair of groups has a merge witness yields the
  // connected components of the pairwise merge relation.
  const auto merged = components_unless(apart, parts);
  const std::size_t group_count = merged.size();
  if (group_count < 2) return std::nullopt;
  std::vector<std::size_t> merged_of(parts, 0);
  for (std::size_t g = 0; g < group_count; ++g)
    for (const auto part : merged[g]) merged_of[part] = g;
  // Groups are disjoint, so (score, first activity) is a total order and the
  // sorted sequence does not depend on the order the groups were formed in.
  struct Place {
    std::size_t score, first, group;
  };
  std::vector<Place> places(group_count, Place{0, n, 0});
  for (std::size_t a = n; a-- > 0;) {
    const std::size_t part = strong.of[a];
    places[merged_of[part]] = {predecessor_count[part] + (n - successor_count[part]), a, merged_of[part]};
  }
  std::sort(places.begin(), places.end(), [](const Place& left, const Place& right) {
    return left.score != right.score ? left.score < right.score : left.first < right.first;
  });
  std::vector<std::size_t> position(group_count, 0);
  for (std::size_t i = 0; i < group_count; ++i) position[places[i].group] = i;
  std::vector<std::size_t> owner(n, 0);
  for (std::size_t a = 0; a < n; ++a) owner[a] = position[merged_of[strong.of[a]]];

  // Strict sequence repair merges groups that can be skipped. The direct DFG
  // is used for the repair while the transitive relation above determines the
  // initial sequence ordering.
  std::vector<std::ptrdiff_t> min_from(group_count, static_cast<std::ptrdiff_t>(group_count));
  std::vector<std::ptrdiff_t> max_to(group_count, -1);
  for (std::size_t a = 0; a < n; ++a) {
    if (r.is_start[a]) min_from[owner[a]] = -1;
    if (r.is_end[a]) max_to[owner[a]] = static_cast<std::ptrdiff_t>(group_count);
  }
  for (const auto& [a, b] : r.edges) {
    min_from[owner[b]] = std::min(min_from[owner[b]], static_cast<std::ptrdiff_t>(owner[a]));
    max_to[owner[a]] = std::max(max_to[owner[a]], static_cast<std::ptrdiff_t>(owner[b]));
  }
  // Which groups a case can pass by, with the groups as they stand during the
  // repair pass: a pair, a start or an end lies across them.
  std::vector<std::ptrdiff_t> across(group_count + 1);
  bool stale = true;
  const auto skippable = [&](std::size_t pivot) {
    if (stale) {
      stale = false;
      std::fill(across.begin(), across.end(), 0);
      for (const auto& [a, b] : r.edges) {
        if (owner[a] + 1 >= owner[b]) continue;
        ++across[owner[a] + 1];
        --across[owner[b]];
      }
      for (std::size_t a = 0; a < n; ++a) {
        if (r.is_start[a]) {
          ++across[0];
          --across[owner[a]];
        }
        if (r.is_end[a]) {
          ++across[owner[a] + 1];
          --across[group_count];
        }
      }
      for (std::size_t i = 1; i <= group_count; ++i) across[i] += across[i - 1];
    }
    return across[pivot] > 0;
  };
  for (std::size_t pivot = 0; pivot < group_count; ++pivot) {
    if (!skippable(pivot)) continue;
    std::size_t low = pivot, high = pivot + 1;
    while (low > 0 && max_to[low - 1] <= static_cast<std::ptrdiff_t>(pivot)) --low;
    while (high < group_count && min_from[high] >= static_cast<std::ptrdiff_t>(pivot)) ++high;
    if (low == pivot && high == pivot + 1) continue;
    for (auto& o : owner)
      if (o >= low && o < high) o = pivot;
    stale = true;
  }
  // The groups that still have activities, numbered in their order.
  std::vector<std::size_t> now(group_count, 0);
  for (const auto o : owner) now[o] = 1;
  std::size_t kept = 0;
  for (auto& number : now)
    if (number != 0) number = kept++;
  if (kept < 2) return std::nullopt;
  for (auto& o : owner) o = now[o];
  return Grouping{std::move(owner), kept};
}

std::optional<PowlNode> make_sequence(const UVCL& log, State& s, const Measured& m) {
  const auto cut = sequence_groups(m.relations);
  if (!cut) return std::nullopt;
  // Split each trace at the same least-cost boundaries as the strict sequence
  // projection: entering the current group reduces cost, while an event from
  // a not-yet-seen group increases it. Empty projected traces are retained.
  std::vector<UVCL> projected_logs(cut->groups);
  std::vector<std::size_t> event_group;
  std::size_t begin = 0;
  for (const auto& [sequence, count] : log) {
    event_group.resize(sequence.size());
    for (std::size_t i = 0; i < sequence.size(); ++i)
      event_group[i] = cut->of[m.ids[begin + i]];
    begin += sequence.size();
    std::size_t split_point = 0;
    for (std::size_t index = 0; index < cut->groups; ++index) {
      std::ptrdiff_t cost = 0;
      std::ptrdiff_t least_cost = 0;
      std::size_t new_split_point = split_point;
      for (std::size_t position = split_point; position < sequence.size();
           ++position) {
        if (event_group[position] == index) {
          --cost;
        } else if (event_group[position] > index) {
          ++cost;
        }
        if (cost < least_cost) {
          least_cost = cost;
          new_split_point = position + 1;
        }
      }
      Sequence child;
      for (std::size_t position = split_point; position < new_split_point;
           ++position)
        if (event_group[position] == index) child.push_back(sequence[position]);
      add_variant(projected_logs[index], std::move(child), count);
      split_point = new_split_point;
    }
  }
  std::vector<PowlNode> children;
  children.reserve(projected_logs.size());
  for (auto& child_log : projected_logs)
    children.push_back(recurse(child_log, s));
  return PowlNode::sequence(std::move(children));
}

std::optional<std::vector<std::vector<std::size_t>>> concurrency_groups(const Relations& r) {
  const std::size_t n = r.count;
  if (n < 2) return std::nullopt;

  // Groups are merged whenever any pair lacks the two-way DFG evidence
  // required for concurrency. The merge fixpoint is the set of connected
  // components of that incompatibility relation. An activity that no other
  // follows is merged with all of them.
  std::vector<char> followed(n, 0);
  for (const auto& [a, b] : r.edges)
    if (a != b) followed[a] = 1;
  if (std::find(followed.begin(), followed.end(), 0) != followed.end()) return std::nullopt;
  BitRows follows(n), both(n);
  for (const auto& [a, b] : r.edges) {
    follows.set(a, b);
    if (!follows.at(b, a)) continue;
    both.set(a, b);
    both.set(b, a);
  }
  auto groups = components_unless(both, n);
  if (groups.size() < 2) return std::nullopt;
  std::sort(groups.begin(), groups.end(), [](const auto& left, const auto& right) {
    if (left.size() != right.size()) return left.size() < right.size();
    return left.front() < right.front();
  });

  // A branch that cannot both start and finish is a skippable fragment. The
  // strict cut absorbs it into its adjacent branch, retaining a valid
  // concurrent partition instead of rejecting the cut outright.
  std::size_t index = 0;
  while (index < groups.size() && groups.size() > 1) {
    bool contains_start = false;
    bool contains_end = false;
    for (const auto a : groups[index]) {
      contains_start = contains_start || r.is_start[a];
      contains_end = contains_end || r.is_end[a];
    }
    if (contains_start && contains_end) {
      ++index;
      continue;
    }
    const auto fragment = std::move(groups[index]);
    groups.erase(groups.begin() + static_cast<std::ptrdiff_t>(index));
    auto& into = index == 0 ? groups.front() : groups[index - 1];
    into.insert(into.end(), fragment.begin(), fragment.end());
  }
  if (groups.size() < 2) return std::nullopt;
  return groups;
}

// The child of each group: discovered from the log projected onto it.
std::vector<PowlNode> discover_groups(const UVCL& log, State& s, const Measured& m,
                                      const std::vector<std::vector<std::size_t>>& groups) {
  std::vector<PowlNode> children;
  children.reserve(groups.size());
  for (const auto& group : groups) {
    std::vector<char> keep(m.relations.count, 0);
    for (const auto a : group) keep[a] = 1;
    children.push_back(recurse(project(log, m, keep), s));
  }
  return children;
}

std::optional<PowlNode> make_concurrency(const UVCL& log, State& s, const Measured& m) {
  const auto groups = concurrency_groups(m.relations);
  if (!groups) return std::nullopt;
  return PowlNode::concurrency(discover_groups(log, s, m, *groups));
}

// Whether each activity is on the loop's do side; nullopt without a loop.
std::optional<std::vector<char>> loop_do_side(const Relations& r) {
  if (r.edges.empty()) return std::nullopt;
  const std::size_t n = r.count;

  // The do group starts with all boundary activities. Remove those nodes and
  // their incident edges before finding weakly connected redo components.
  const auto boundary = [&](std::size_t a) { return r.is_start[a] || r.is_end[a]; };
  UnionFind uf(n);
  for (const auto& [a, b] : r.edges)
    if (!boundary(a) && !boundary(b)) uf.unite(a, b);
  // By component root: the component was absorbed into the do group.
  std::vector<char> absorbed(n, 0);
  const auto absorb = [&](std::size_t a) {
    if (!boundary(a)) absorbed[uf.find(a)] = 1;
  };

  // A non-terminal start and a non-initial end expose adjacent components that
  // must be absorbed into the do group before completeness is checked.
  //
  // A redo component with a return edge to one possible start must return to
  // every possible start, and one reached from one possible end must be
  // reached from every possible end. Otherwise it is merged into do.
  std::vector<std::size_t> to_starts(n, 0), from_ends(n, 0);
  for (const auto& [a, b] : r.edges) {
    if (r.is_start[a] && !r.is_end[a]) absorb(b);
    if (r.is_end[b] && !r.is_start[b]) absorb(a);
    if (r.is_start[b]) ++to_starts[a];
    if (r.is_end[a]) ++from_ends[b];
  }
  for (std::size_t a = 0; a < n; ++a)
    if ((to_starts[a] != 0 && to_starts[a] != r.starts) || (from_ends[a] != 0 && from_ends[a] != r.ends))
      absorb(a);

  std::vector<char> on_do(n, 0);
  std::size_t do_count = 0;
  for (std::size_t a = 0; a < n; ++a)
    if (boundary(a) || absorbed[uf.find(a)]) {
      on_do[a] = 1;
      ++do_count;
    }
  if (do_count == 0 || do_count == n) return std::nullopt;
  return on_do;
}

std::optional<PowlNode> make_loop(const UVCL& log, State& s, const Measured& m) {
  const auto on_do = loop_do_side(m.relations);
  if (!on_do) return std::nullopt;
  // The loop cut has exactly one do group and one merged redo group. Project
  // by alternating maximal slices, retaining empty trailing do slices.
  UVCL do_log;
  UVCL redo_log;
  std::size_t event = 0;
  for (const auto& [sequence, count] : log) {
    Sequence do_slice;
    Sequence redo_slice;
    const auto flush = [&, count = count](UVCL& into, Sequence& slice) {
      if (slice.empty()) return;
      add_variant(into, std::move(slice), count);
      slice.clear();
    };
    for (const auto& activity : sequence) {
      if ((*on_do)[m.ids[event++]]) {
        flush(redo_log, redo_slice);
        do_slice.push_back(activity);
      } else {
        flush(do_log, do_slice);
        redo_slice.push_back(activity);
      }
    }
    flush(redo_log, redo_slice);
    // The loop projection retains an empty trailing do slice.
    add_variant(do_log, std::move(do_slice), count);
  }
  return PowlNode::loop(recurse(do_log, s), recurse(redo_log, s));
}

// Whether a log with these relations has one of the four cuts.
bool has_normal_cut(const Relations& r) {
  return r.count >= 2 && (xor_groups(r) || sequence_groups(r) || concurrency_groups(r) || loop_do_side(r));
}

std::vector<std::vector<std::vector<std::size_t>>> enumerate_partitions(std::size_t n, std::size_t k) {
  using Partition = std::vector<std::vector<std::size_t>>;
  using Nodes = std::vector<std::size_t>;

  // Generate set partitions in the stable first-element order used by the
  // discovery cut. Each recursive step either keeps the first element as a
  // singleton block or inserts it into each existing block from left to
  // right. The block order is observable in serialized models.
  std::function<std::vector<Partition>(const Nodes&, std::size_t)> generate =
      [&](const Nodes& nodes, std::size_t groups) {
        std::vector<Partition> result;
        if (groups == 0 || nodes.empty() || groups > nodes.size()) return result;
        if (groups == 1) {
          result.push_back({nodes});
          return result;
        }
        if (nodes.size() == groups) {
          Partition singletons;
          singletons.reserve(groups);
          for (const auto node : nodes) singletons.push_back({node});
          result.push_back(std::move(singletons));
          return result;
        }

        const auto first = nodes.front();
        Nodes remainder(nodes.begin() + 1, nodes.end());
        for (auto partition : generate(remainder, groups - 1)) {
          partition.insert(partition.begin(), {first});
          result.push_back(std::move(partition));
        }
        for (auto partition : generate(remainder, groups)) {
          for (std::size_t block = 0; block < partition.size(); ++block) {
            auto with_first = partition;
            with_first[block].insert(with_first[block].begin(), first);
            result.push_back(std::move(with_first));
          }
        }
        return result;
      };

  Nodes nodes(n);
  std::iota(nodes.begin(), nodes.end(), 0);
  return generate(nodes, k);
}

struct BlockRelation {
  bool forward = false;
  bool reverse = false;
  bool valid = true;
};

// How the activities `x` stand to a block of activities (`block`, as bits).
BlockRelation block_relation(const EventuallyFollows& efg, const std::vector<std::size_t>& x,
                             const std::uint64_t* block) {
  bool f_all = true, r_all = true, f_any = false, r_any = false;
  const std::size_t words = efg.after.words();
  for (const auto i : x) {
    const std::uint64_t* after = efg.after.row(i);
    const std::uint64_t* before = efg.before.row(i);
    for (std::size_t w = 0; w < words; ++w) {
      f_all = f_all && (block[w] & ~after[w]) == 0;
      r_all = r_all && (block[w] & ~before[w]) == 0;
      f_any = f_any || (block[w] & after[w]) != 0;
      r_any = r_any || (block[w] & before[w]) != 0;
    }
  }
  // A block pair is valid only when all cross evidence agrees.  Both-way
  // evidence is an unordered/concurrent pair; partial/conflicting evidence
  // cannot be represented by a strict PO edge.
  if (f_all && !r_any) return {true, false, true};
  if (!f_any && r_all) return {false, true, true};
  if (f_all && r_all) return {false, false, true};
  return {false, false, false};
}

// The order between the blocks of a valid partition, pair by pair (the pairs
// of the first block first); nullopt when the partition is not valid.
std::optional<std::vector<std::pair<std::size_t, std::size_t>>> partition_order(
    const Relations& r, const EventuallyFollows& efg, const std::vector<std::vector<std::size_t>>& blocks) {
  const std::size_t n = r.count;
  if (blocks.size() < 2) return std::nullopt;
  std::vector<std::size_t> block_of(n, blocks.size());
  for (std::size_t b = 0; b < blocks.size(); ++b) for (const auto i : blocks[b]) {
    if (i >= n || block_of[i] != blocks.size()) return std::nullopt;
    block_of[i] = b;
  }
  if (std::any_of(block_of.begin(), block_of.end(), [&](std::size_t b) { return b == blocks.size(); })) return std::nullopt;
  BitRows members(blocks.size(), n);
  for (std::size_t a = 0; a < n; ++a) members.set(block_of[a], a);
  std::vector<std::pair<std::size_t, std::size_t>> order;
  BitRows graph(blocks.size());
  for (std::size_t x = 0; x < blocks.size(); ++x) for (std::size_t y = x + 1; y < blocks.size(); ++y) {
    const auto rel = block_relation(efg, blocks[x], members.row(y));
    if (!rel.valid) return std::nullopt;
    if (rel.forward) { graph.set(x, y); order.emplace_back(x, y); }
    if (rel.reverse) { graph.set(y, x); order.emplace_back(y, x); }
  }
  // The generated relation must itself be a strict partial order.  A DAG is
  // not sufficient: missing transitive edges would be silently added by the
  // model constructor and could accept a partition whose evidence does not
  // support the resulting order.  (A cycle fails here too: following it back
  // to a block asks that the block come before itself.)
  std::vector<char> incoming(blocks.size(), 0), outgoing(blocks.size(), 0);
  for (const auto& [x, y] : order) {
    outgoing[x] = 1;
    incoming[y] = 1;
    for (std::size_t w = 0; w < graph.words(); ++w)
      if ((graph.row(y)[w] & ~graph.row(x)[w]) != 0) return std::nullopt;
  }
  // Every order-minimal block must contain a DFG start and every
  // order-maximal block a DFG end (the partition validity criterion).
  for (std::size_t i = 0; i < blocks.size(); ++i) {
    bool has_start = false, has_end = false;
    for (const auto a : blocks[i]) {
      has_start = has_start || r.is_start[a];
      has_end = has_end || r.is_end[a];
    }
    if (!outgoing[i] && !has_end) return std::nullopt;
    if (!incoming[i] && !has_start) return std::nullopt;
  }
  return order;
}

struct DynamicOrderResult {
  std::vector<std::vector<std::size_t>> groups;
  std::vector<std::pair<std::size_t, std::size_t>> order;
};

bool activity_group_less(const std::vector<std::size_t>& left,
                         const std::vector<std::size_t>& right) {
  return std::lexicographical_compare(left.begin(), left.end(), right.begin(),
                                      right.end());
}

std::optional<DynamicOrderResult> dynamic_cluster_order(
    const UVCL& log, const Measured& m, bool weighted,
    double order_frequency_ratio) {
  using Groups = std::vector<std::vector<std::size_t>>;

  const std::size_t activity_count = m.relations.count;
  // Plain clustering reads which activity occurs after which; the weighted
  // form counts the log's events (by number, round MK) anew every round.
  const auto efg = weighted ? EventuallyFollows{} : eventually_follows(m);

  std::function<std::optional<DynamicOrderResult>(Groups)> generate =
      [&](Groups groups) -> std::optional<DynamicOrderResult> {
    std::sort(groups.begin(), groups.end(), activity_group_less);
    if (groups.size() < 2) return std::nullopt;
    const std::size_t n = groups.size();

    // The two dynamic variants differ only in how directional support is
    // measured: plain clustering uses presence, while frequency clustering
    // counts each direction once per trace and then applies multiplicity.
    std::vector<std::vector<bool>> any(
        n, std::vector<bool>(n, false));
    std::vector<std::vector<std::uint64_t>> frequencies(
        n, std::vector<std::uint64_t>(n, 0));
    std::vector<std::size_t> cluster_of(activity_count, n);
    for (std::size_t cluster = 0; cluster < n; ++cluster)
      for (const auto activity : groups[cluster]) cluster_of[activity] = cluster;

    if (weighted) {
      // Each direction once per trace: at an event, from every group met
      // before it.
      std::vector<std::size_t> counted(n * n, 0), met_in(n, 0), met;
      std::size_t trace = 0;
      for (const auto& entry : log) {
        const auto count = entry.second;
        const std::size_t begin = m.offsets[trace++];
        met.clear();
        for (std::size_t e = begin; e < m.offsets[trace]; ++e) {
          const auto target_group = cluster_of[m.ids[e]];
          for (const auto source_group : met) {
            auto& last = counted[source_group * n + target_group];
            if (last == trace) continue;
            last = trace;
            add_checked(frequencies[source_group][target_group], count);
          }
          if (met_in[target_group] == trace) continue;
          met_in[target_group] = trace;
          met.push_back(target_group);
        }
      }
      for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < n; ++j)
          any[i][j] = frequencies[i][j] != 0;
    } else {
      for (std::size_t i = 0; i < n; ++i) {
        for (std::size_t j = i + 1; j < n; ++j) {
          for (const auto left : groups[i]) {
            for (const auto right : groups[j]) {
              any[i][j] = any[i][j] || efg.after.at(left, right);
              any[j][i] = any[j][i] || efg.before.at(left, right);
            }
          }
        }
      }
    }

    std::vector<std::vector<bool>> edges(
        n, std::vector<bool>(n, false));
    for (std::size_t i = 0; i < n; ++i) {
      for (std::size_t j = i + 1; j < n; ++j) {
        if (weighted) {
          if (std::numeric_limits<std::uint64_t>::max() -
                  frequencies[i][j] < frequencies[j][i])
            throw std::overflow_error("POWL dynamic frequency overflow");
          const auto total = frequencies[i][j] + frequencies[j][i];
          if (total != 0) {
            const auto forward = static_cast<double>(frequencies[i][j]) /
                                 static_cast<double>(total);
            const auto reverse = static_cast<double>(frequencies[j][i]) /
                                 static_cast<double>(total);
            edges[i][j] = forward >= order_frequency_ratio;
            edges[j][i] = reverse >= order_frequency_ratio;
          }
        } else {
          if (any[i][j] && !any[j][i]) edges[i][j] = true;
          if (any[j][i] && !any[i][j]) edges[j][i] = true;
        }
      }
    }

    // Dynamic clustering removes both source groups and appends their
    // concatenation.  The next round re-sorts groups, but the concatenation
    // order remains part of the deterministic projected structure.
    const auto merge_by_activity = [](Groups& target,
                                      std::size_t left_activity,
                                      std::size_t right_activity) {
      std::size_t left = target.size();
      std::size_t right = target.size();
      for (std::size_t index = 0; index < target.size(); ++index) {
        if (std::find(target[index].begin(), target[index].end(),
                      left_activity) != target[index].end())
          left = index;
        if (std::find(target[index].begin(), target[index].end(),
                      right_activity) != target[index].end())
          right = index;
      }
      if (left == target.size() || right == target.size() || left == right)
        return false;
      std::vector<std::size_t> merged;
      merged.reserve(target[left].size() + target[right].size());
      merged.insert(merged.end(), target[left].begin(), target[left].end());
      merged.insert(merged.end(), target[right].begin(), target[right].end());
      if (left > right) std::swap(left, right);
      target.erase(target.begin() + static_cast<std::ptrdiff_t>(right));
      target.erase(target.begin() + static_cast<std::ptrdiff_t>(left));
      target.push_back(std::move(merged));
      return true;
    };

    // Close the relation transitively.  If the missing edge is contradicted
    // by reverse evidence, merge the two endpoint groups and rebuild from
    // the new partition; this is the key dynamic-clustering repair.
    for (;;) {
      bool added = false;
      for (std::size_t i = 0; i < n && !added; ++i) {
        for (std::size_t j = 0; j < n && !added; ++j) {
          if (i == j || !edges[i][j]) continue;
          for (std::size_t k = 0; k < n; ++k) {
            if (k == i || k == j || !edges[j][k] || edges[i][k]) continue;
            const bool reverse_evidence = weighted
                                              ? (frequencies[k][i] != 0 ||
                                                 frequencies[i][k] != 0)
                                              : any[k][i];
            if (reverse_evidence) {
              auto merged = groups;
              if (!merge_by_activity(merged, groups[i].front(),
                                     groups[k].front()))
                return std::nullopt;
              return generate(std::move(merged));
            }
            edges[i][k] = true;
            added = true;
            break;
          }
        }
      }
      if (!added) break;
    }

    // A two-cycle is not a strict partial order.  Merge the first conflicting
    // pair and regenerate the order on the coarser partition.
    for (std::size_t i = 0; i < n; ++i) {
      for (std::size_t j = i + 1; j < n; ++j) {
        if (!edges[i][j] || !edges[j][i]) continue;
        auto merged = groups;
        if (!merge_by_activity(merged, groups[i].front(), groups[j].front()))
          return std::nullopt;
        return generate(std::move(merged));
      }
    }

    // Activities with no eventual-follows evidence in either direction are a
    // choice and are coarsened before the next order attempt.
    bool choice_merge = false;
    Groups choice_groups = groups;
    for (std::size_t i = 0; i < n; ++i) {
      for (std::size_t j = i + 1; j < n; ++j) {
        if (edges[i][j] || edges[j][i] || any[i][j] || any[j][i]) continue;
        choice_merge =
            merge_by_activity(choice_groups, groups[i].front(),
                              groups[j].front()) || choice_merge;
      }
    }
    if (choice_merge) return generate(std::move(choice_groups));

    // Finally coarsen equal predecessor/successor neighborhoods.  The
    // two-node case intentionally keeps its observable unordered PO even
    // though both singleton neighborhoods are equal.
    std::vector<std::set<std::size_t>> predecessors(
        n), successors(n);
    for (std::size_t i = 0; i < n; ++i)
      for (std::size_t j = 0; j < n; ++j) {
        if (edges[j][i]) predecessors[i].insert(j);
        if (edges[i][j]) successors[i].insert(j);
    }
    Groups equal_groups = groups;
    bool equal_merge = false;
    for (std::size_t i = 0; i < n; ++i) {
      for (std::size_t j = i + 1; j < n; ++j) {
        if (predecessors[i] != predecessors[j] ||
            successors[i] != successors[j])
          continue;
        equal_merge =
            merge_by_activity(equal_groups, groups[i].front(),
                              groups[j].front()) || equal_merge;
      }
    }
    if (equal_merge && equal_groups.size() > 1)
      return generate(std::move(equal_groups));

    DynamicOrderResult result;
    result.groups = std::move(groups);
    for (std::size_t i = 0; i < n; ++i)
      for (std::size_t j = 0; j < n; ++j)
        if (edges[i][j]) result.order.emplace_back(i, j);
    return result;
  };

  Groups initial;
  for (std::size_t i = 0; i < activity_count; ++i)
    initial.push_back({i});
  return generate(std::move(initial));
}

std::optional<PowlNode> make_po_impl(const UVCL& log, State& s, const Measured& m) {
  const Relations& r = m.relations;
  const auto n = r.count;
  if (n < 2) return std::nullopt;
  if (s.opts.variant == PowlDiscoveryVariant::kBruteForce && s.opts.brute_force_activity_limit && n > s.opts.brute_force_activity_limit)
    throw std::runtime_error("POWL brute-force activity limit exceeded");
  std::vector<std::vector<std::size_t>> groups;
  std::vector<std::pair<std::size_t, std::size_t>> order;
  if (s.opts.variant == PowlDiscoveryVariant::kBruteForce) {
    // Each level materializes all S(n, k) partitions of the activities into k
    // groups (Stirling numbers of the second kind), which passes gigabytes
    // within a few levels of 20-40 activities. A level whose partitions would
    // pass kBruteForceLevelBytes is refused before it is generated (the
    // reference keeps enumerating; see the parity doc's POWL entry).
    constexpr std::uint64_t kBruteForceLevelBytes = std::uint64_t{1} << 30;
    constexpr auto kSaturated = std::numeric_limits<std::uint64_t>::max();
    std::vector<std::uint64_t> stirling(n + 1, 0);  // S(size, j) for the current size
    stirling[0] = 1;
    for (std::size_t size = 1; size <= n; ++size)
      for (std::size_t j = size; j >= 1; --j) {
        const auto& previous = stirling[j - 1];
        const auto scaled = stirling[j] > kSaturated / j ? kSaturated : stirling[j] * j;
        stirling[j] = scaled > kSaturated - previous ? kSaturated : scaled + previous;
        if (j == 1) stirling[0] = 0;
      }
    const auto efg = eventually_follows(m);
    for (std::size_t k = n; k >= 2 && groups.empty(); --k) {
      // A partition holds k block vectors and n node ids; the recursion keeps
      // about as many again alive while it builds the level.
      const std::uint64_t per_partition = 2 * (24 + 40 * static_cast<std::uint64_t>(k) + 8 * n);
      if (stirling[k] > kBruteForceLevelBytes / per_partition)
        throw std::runtime_error(
            "POWL brute force would enumerate " +
            (stirling[k] == kSaturated ? std::string("more than 1.8e19") : std::to_string(stirling[k])) +
            " partitions of " + std::to_string(n) + " activities into " + std::to_string(k) +
            " groups, more than its memory bound allows; use powl_variant maximal or dynamic_clustering, "
            "or filter the log to fewer activities");
      for (const auto& g : enumerate_partitions(n, k)) if (auto found = partition_order(r, efg, g)) { groups = g; order = std::move(*found); break; }
      if (k == 2) break;
    }
  } else if (s.opts.variant == PowlDiscoveryVariant::kMaximal) {
    // Maximal groups are based only on the one-way relation, never on raw
    // bidirectional EFG neighbourhoods: activities that the same others come
    // only before, and the same others only after, form one.
    const auto efg = eventually_follows(m);
    const std::size_t words = efg.after.words();
    std::map<std::vector<std::uint64_t>, std::size_t> neighborhoods;
    for (std::size_t i = 0; i < n; ++i) {
      std::vector<std::uint64_t> one_way(2 * words);
      for (std::size_t w = 0; w < words; ++w) {
        one_way[w] = efg.before.row(i)[w] & ~efg.after.row(i)[w];
        one_way[words + w] = efg.after.row(i)[w] & ~efg.before.row(i)[w];
      }
      const auto [found, inserted] = neighborhoods.try_emplace(std::move(one_way), groups.size());
      if (inserted) groups.emplace_back();
      groups[found->second].push_back(i);
    }
    if (auto found = partition_order(r, efg, groups)) order = std::move(*found);
    else groups.clear();
  } else {
    const bool weighted = s.opts.variant == PowlDiscoveryVariant::kDynamicClustering;
    const auto dynamic = dynamic_cluster_order(
        log, m, weighted, s.opts.order_frequency_ratio);
    if (dynamic) {
      groups = dynamic->groups;
      order = dynamic->order;
    }
  }
  if (groups.size() < 2) return std::nullopt;
  return PowlNode::strict_partial_order(discover_groups(log, s, m, groups), order);
}

std::uint64_t weighted_cardinality(const UVCL& log) {
  std::uint64_t total = 0;
  for (const auto& [sequence, count] : log) {
    (void)sequence;
    add_checked(total, count);
  }
  return total;
}

// One activity concurrent with the rest of the log.
PowlNode beside_the_rest(const UVCL& log, State& s, const Measured& m, std::size_t activity) {
  std::vector<std::size_t> rest(m.relations.count);
  std::iota(rest.begin(), rest.end(), std::size_t{0});
  rest.erase(rest.begin() + static_cast<std::ptrdiff_t>(activity));
  return PowlNode::concurrency(discover_groups(log, s, m, {{activity}, std::move(rest)}));
}

std::optional<PowlNode> activity_once_fall_through(const UVCL& log, State& s, const Measured& m) {
  const std::size_t n = m.relations.count;
  if (n < 2) return std::nullopt;
  // In how many variants each activity occurs exactly once.
  std::vector<std::size_t> once(n, 0), times(n, 0);
  for (std::size_t v = 0; v + 1 < m.offsets.size(); ++v) {
    for (std::size_t e = m.offsets[v]; e < m.offsets[v + 1]; ++e) ++times[m.ids[e]];
    for (std::size_t e = m.offsets[v]; e < m.offsets[v + 1]; ++e) {
      if (times[m.ids[e]] == 1) ++once[m.ids[e]];
      times[m.ids[e]] = 0;
    }
  }
  const auto found = std::find(once.begin(), once.end(), log.size());
  if (found == once.end()) return std::nullopt;
  return beside_the_rest(log, s, m, static_cast<std::size_t>(found - once.begin()));
}

// The relations of a log without one of its activities, for every activity
// in turn, from the log's own (`without`): a pair of two others stays, and
// where a case had the activity, what came before it is followed by what
// came after.
//
// Round MO: each remainder was counted from all of the log's events (round
// MC), or projected first on a log of many activities and few events.
class Remainders {
 public:
  explicit Remainders(const Measured& m)
      : relations_(m.relations), known_(m.relations.count), joins_(m.relations.count) {
    constexpr std::uint32_t kNone = std::numeric_limits<std::uint32_t>::max();
    for (const auto& [a, b] : relations_.edges) known_.set(a, b);
    for (std::size_t v = 0; v + 1 < m.offsets.size(); ++v) {
      const std::size_t end = m.offsets[v + 1];
      for (std::size_t e = m.offsets[v]; e < end;) {
        const std::uint32_t id = m.ids[e];
        const std::uint32_t before = e == m.offsets[v] ? kNone : m.ids[e - 1];
        while (e < end && m.ids[e] == id) ++e;
        const std::uint32_t after = e == end ? kNone : m.ids[e];
        if (before == kNone && after == kNone) continue;
        auto& joins = joins_[id];
        if (joins.empty() || joins.back() != std::pair{before, after}) joins.emplace_back(before, after);
      }
    }
  }

  // The activities after `gone` move up one.
  const Relations& without(std::size_t gone) {
    constexpr std::uint32_t kNone = std::numeric_limits<std::uint32_t>::max();
    const auto moved = [&](std::size_t a) { return a - (a > gone ? 1 : 0); };
    auto& r = rest_;
    r.count = relations_.count - 1;
    r.edges.clear();
    r.is_start.assign(r.count, 0);
    r.is_end.assign(r.count, 0);
    for (std::size_t a = 0; a < relations_.count; ++a) {
      if (a == gone) continue;
      r.is_start[moved(a)] = relations_.is_start[a];
      r.is_end[moved(a)] = relations_.is_end[a];
    }
    for (const auto& [a, b] : relations_.edges)
      if (a != gone && b != gone) r.edges.emplace_back(moved(a), moved(b));
    added_.clear();
    for (const auto& [before, after] : joins_[gone]) {
      if (before == kNone) {
        r.is_start[moved(after)] = 1;
      } else if (after == kNone) {
        r.is_end[moved(before)] = 1;
      } else if (!known_.at(before, after)) {
        known_.set(before, after);
        added_.emplace_back(before, after);
        r.edges.emplace_back(moved(before), moved(after));
      }
    }
    for (const auto& [before, after] : added_) known_.clear(before, after);
    r.starts = static_cast<std::size_t>(std::count(r.is_start.begin(), r.is_start.end(), 1));
    r.ends = static_cast<std::size_t>(std::count(r.is_end.begin(), r.is_end.end(), 1));
    return r;
  }

 private:
  const Relations& relations_;
  BitRows known_;
  // For each activity, what stood before and after it in the cases.
  std::vector<std::vector<std::pair<std::uint32_t, std::uint32_t>>> joins_;
  std::vector<std::pair<std::uint32_t, std::uint32_t>> added_;
  Relations rest_;
};

std::optional<PowlNode> activity_concurrent_fall_through(const UVCL& log, State& s, const Measured& m) {
  const std::size_t n = m.relations.count;
  if (n < 2) return std::nullopt;
  // Round OG: with hundreds of activities they are tried side by side, in
  // their order until one fits (as the Inductive Miner does).
  constexpr std::size_t kSideBySide = 200;
  std::atomic<std::size_t> next{0}, first{n};
  const auto caller = std::this_thread::get_id();
  detail::in_parallel_parts(n >= kSideBySide ? 4 : 1, 1, [&](std::size_t, std::size_t) {
    const bool here = std::this_thread::get_id() == caller;
    try {
      Remainders remainders(m);
      for (std::size_t candidate = next++; candidate < first.load(); candidate = next++) {
        if (here && s.cancelled) throw_if_cancelled(*s.cancelled, "POWL discovery was cancelled");
        if (!has_normal_cut(remainders.without(candidate))) continue;
        auto lowest = first.load();
        while (candidate < lowest && !first.compare_exchange_weak(lowest, candidate)) {}
      }
    } catch (...) {
      first = 0;  // the others stop
      throw;
    }
  });
  if (first.load() == n) return std::nullopt;
  return beside_the_rest(log, s, m, first.load());
}

UVCL split_tau_loop(const UVCL& log, bool strict) {
  std::unordered_set<powl_detail::Label, powl_detail::LabelHash> starts, ends;
  for (const auto& entry : log) {
    if (entry.first.empty()) continue;
    starts.insert(entry.first.front());
    ends.insert(entry.first.back());
  }

  UVCL projected;
  for (const auto& [sequence, count] : log) {
    if (sequence.empty()) {
      add_variant(projected, sequence, count);
      continue;
    }
    std::size_t begin = 0;
    for (std::size_t i = 1; i < sequence.size(); ++i) {
      if (starts.count(sequence[i]) == 0) continue;
      if (strict && ends.count(sequence[i - 1]) == 0) continue;
      Sequence segment(sequence.begin() + static_cast<std::ptrdiff_t>(begin),
                       sequence.begin() + static_cast<std::ptrdiff_t>(i));
      add_variant(projected, segment, count);
      begin = i;
    }
    Sequence segment(sequence.begin() + static_cast<std::ptrdiff_t>(begin),
                     sequence.end());
    add_variant(projected, std::move(segment), count);
  }
  return projected;
}

std::optional<PowlNode> tau_loop_fall_through(const UVCL& log, State& s,
                                              bool strict) {
  const auto projected = split_tau_loop(log, strict);
  if (weighted_cardinality(projected) <= weighted_cardinality(log))
    return std::nullopt;
  return PowlNode::loop(recurse(projected, s), PowlNode::silent());
}

std::optional<UVCL> filtered_log(const UVCL& log,
                                 const PowlDiscoveryOptions& options) {
  // Dynamic filtering is independent of the decreasing-factor threshold.
  // A zero threshold disables only the decreasing-factor policy; the dynamic
  // policy still removes the least frequent variants as in the reference.
  if ((options.filtering_type == PowlFilteringType::kDecreasingFactor &&
       options.filtering_threshold == 0.0) ||
      log.size() < 2)
    return std::nullopt;
  UVCL filtered;
  if (options.filtering_type == PowlFilteringType::kDynamic) {
    std::uint64_t minimum = std::numeric_limits<std::uint64_t>::max();
    for (const auto& [sequence, count] : log) {
      (void)sequence;
      minimum = std::min(minimum, count);
    }
    for (const auto& [sequence, count] : log)
      if (count != minimum) add_variant(filtered, sequence, count);
  } else {
    std::vector<std::pair<Sequence, std::uint64_t>> ranked(log.begin(),
                                                           log.end());
    std::stable_sort(
        ranked.begin(), ranked.end(),
        [](const auto& left, const auto& right) {
          return left.second > right.second;
        });
    if (!ranked.empty()) {
      add_variant(filtered, ranked.front().first, ranked.front().second);
      auto previous_retained = ranked.front().second;
      for (std::size_t i = 1; i < ranked.size(); ++i) {
        // The reference rounds decreasing_factor * prev_var_count to a
        // double and compares the integer count with it; counts below 2^53
        // convert exactly. A long double product skipped that rounding on
        // x86 only (e.g. 3 * (1/3) is 1.0 in double but just below 1 there).
        if (static_cast<double>(ranked[i].second) >
            options.filtering_threshold *
                static_cast<double>(previous_retained)) {
          add_variant(filtered, ranked[i].first, ranked[i].second);
          previous_retained = ranked[i].second;
        } else {
          break;
        }
      }
    }
  }
  if (filtered.empty() || filtered == log) return std::nullopt;
  return filtered;
}

}  // namespace

namespace powl_detail {

namespace {

class VariantOverride {
 public:
  VariantOverride(State& state, PowlDiscoveryVariant variant)
      : state_(state), original_(state.opts.variant) {
    state_.opts.variant = variant;
  }

  VariantOverride(const VariantOverride&) = delete;
  VariantOverride& operator=(const VariantOverride&) = delete;

  ~VariantOverride() { state_.opts.variant = original_; }

 private:
  State& state_;
  PowlDiscoveryVariant original_;
};

}  // namespace

bool EmptyLogBaseCase::detects(const VariantLog& log) {
  return std::all_of(log.begin(), log.end(),
                     [](const auto& entry) { return entry.first.empty(); });
}

BaseCaseResult BaseCase::inspect(const VariantLog& log) {
  BaseCaseResult result;
  for (const auto& [sequence, count] : log) {
    (sequence.empty() ? result.empty_weight : result.nonempty_weight) += count;
  }
  return result;
}

PowlNode BaseCaseFactory::empty() { return PowlNode::silent(); }

PowlNode BaseCaseFactory::single(const std::string& activity, bool repeated) {
  if (!repeated) return PowlNode::transition(activity);
  return PowlNode::loop(PowlNode::transition(activity), PowlNode::silent());
}

std::optional<PowlNode> SingleActivityBaseCase::resolve(
    const VariantLog& log) {
  if (log.size() != 1) return std::nullopt;
  const auto& sequence = log.begin()->first;
  if (sequence.size() > 1) return std::nullopt;
  if (sequence.empty()) return std::nullopt;
  return BaseCaseFactory::single(sequence.front(), false);
}

std::optional<PowlNode> ExclusiveChoiceCut::detect(const VariantLog& log,
                                                    State& state) {
  return make_xor(log, state, measure(log));
}

std::optional<PowlNode> SequenceCut::detect(const VariantLog& log,
                                            State& state) {
  return make_sequence(log, state, measure(log));
}

std::optional<PowlNode> ConcurrencyCut::detect(const VariantLog& log,
                                               State& state) {
  return make_concurrency(log, state, measure(log));
}

std::optional<PowlNode> LoopCut::detect(const VariantLog& log, State& state) {
  return make_loop(log, state, measure(log));
}

std::optional<PowlNode> BruteForcePartialOrderCut::detect(
    const VariantLog& log, State& state) {
  const VariantOverride override(state, PowlDiscoveryVariant::kBruteForce);
  return make_po_impl(log, state, measure(log));
}

std::optional<PowlNode> BruteForceCutFactory::find(const VariantLog& log,
                                                   State& state) {
  return BruteForcePartialOrderCut::detect(log, state);
}

std::optional<PowlNode> DynamicClusteringFrequencyPartialOrderCut::detect(
    const VariantLog& log, State& state) {
  const VariantOverride override(state, PowlDiscoveryVariant::kDynamicClustering);
  return make_po_impl(log, state, measure(log));
}

std::optional<PowlNode> DynamicClusteringFrequencyCutFactory::find(
    const VariantLog& log, State& state) {
  return DynamicClusteringFrequencyPartialOrderCut::detect(log, state);
}

std::optional<PowlNode> DynamicClusteringPartialOrderCut::detect(
    const VariantLog& log, State& state) {
  const VariantOverride override(state,
                                 PowlDiscoveryVariant::kDynamicClusteringPlain);
  return make_po_impl(log, state, measure(log));
}

std::optional<PowlNode> DynamicClusteringCutFactory::find(
    const VariantLog& log, State& state) {
  return DynamicClusteringPartialOrderCut::detect(log, state);
}

std::optional<PowlNode> MaximalPartialOrderCut::detect(const VariantLog& log,
                                                       State& state) {
  const VariantOverride override(state, PowlDiscoveryVariant::kMaximal);
  return make_po_impl(log, state, measure(log));
}

std::optional<PowlNode> MaximalCutFactory::find(const VariantLog& log,
                                                State& state) {
  return MaximalPartialOrderCut::detect(log, state);
}

std::optional<PowlNode> CutFactory::find(const VariantLog& log, State& state) {
  std::optional<PowlNode> cut;
  // The cuts, and the partial-order cut after them, read the same relations
  // of the same log (round MC: the partial-order cut counted them again).
  const auto measured = measure(log);
  switch (state.opts.variant) {
    case PowlDiscoveryVariant::kTree:
    case PowlDiscoveryVariant::kBruteForce:
    case PowlDiscoveryVariant::kMaximal: {
      cut = make_xor(log, state, measured);
      if (!cut) cut = make_sequence(log, state, measured);
      if (!cut) cut = make_concurrency(log, state, measured);
      if (!cut && !log.empty()) cut = make_loop(log, state, measured);
      break;
    }
    case PowlDiscoveryVariant::kDynamicClustering:
    case PowlDiscoveryVariant::kDynamicClusteringPlain: {
      cut = make_xor(log, state, measured);
      if (!cut && !log.empty()) cut = make_loop(log, state, measured);
      break;
    }
  }
  if (cut) return cut;

  // As the variant's factory (BruteForceCutFactory and the others) finds it:
  // each sets the variant the state already has.
  switch (state.opts.variant) {
    case PowlDiscoveryVariant::kBruteForce:
    case PowlDiscoveryVariant::kMaximal:
    case PowlDiscoveryVariant::kDynamicClustering:
    case PowlDiscoveryVariant::kDynamicClusteringPlain:
      return make_po_impl(log, state, measured);
    case PowlDiscoveryVariant::kTree:
      return std::nullopt;
  }
  return std::nullopt;
}

EmptyTraceSplitResult EmptyTraceFallThrough::split(const VariantLog& log) {
  const auto counts = BaseCase::inspect(log);
  EmptyTraceSplitResult result;
  result.empty_weight = counts.empty_weight;
  result.nonempty_weight = counts.nonempty_weight;
  if (!counts.all_empty()) result.nonempty = without_empty(log);
  return result;
}

std::optional<PowlNode> ActivityOncePerTraceFallThrough::apply(
    const VariantLog& log, State& state) {
  return activity_once_fall_through(log, state, measure(log));
}

std::optional<PowlNode> ActivityConcurrentFallThrough::apply(
    const VariantLog& log, State& state) {
  return activity_concurrent_fall_through(log, state, measure(log));
}

PowlNode FlowerFallThrough::build(
    const std::vector<std::string>& activity_names) {
  return flower(activity_names);
}

VariantLog StrictTauLoopFallThrough::project(const VariantLog& log) {
  return split_tau_loop(log, true);
}

VariantLog TauLoopFallThrough::project(const VariantLog& log) {
  return split_tau_loop(log, false);
}

FallThrough FallThroughFactory::apply(const VariantLog& log, State& state) {
  {
    // As ActivityOncePerTraceFallThrough and ActivityConcurrentFallThrough
    // apply, one after the other.
    const auto measured = measure(log);
    if (auto node = activity_once_fall_through(log, state, measured))
      return FallThrough{std::move(node)};
    if (auto node = activity_concurrent_fall_through(log, state, measured))
      return FallThrough{std::move(node)};
  }
  const auto strict = StrictTauLoopFallThrough::project(log);
  if (weighted_cardinality(strict) > weighted_cardinality(log)) {
    return FallThrough{PowlNode::loop(recurse(strict, state),
                                      PowlNode::silent())};
  }
  const auto relaxed = TauLoopFallThrough::project(log);
  if (weighted_cardinality(relaxed) > weighted_cardinality(log)) {
    return FallThrough{PowlNode::loop(recurse(relaxed, state),
                                      PowlNode::silent())};
  }
  return {};
}

std::optional<VariantLog> PowlFiltering::apply(
    const VariantLog& log, const PowlDiscoveryOptions& options) {
  return filtered_log(log, options);
}

PowlNode PowlTreeVariant::discover(const VariantLog& log, State& state) {
  const VariantOverride override(state, PowlDiscoveryVariant::kTree);
  return discover_rec(log, state);
}

PowlNode PowlBruteForceVariant::discover(const VariantLog& log, State& state) {
  const VariantOverride override(state, PowlDiscoveryVariant::kBruteForce);
  return discover_rec(log, state);
}

PowlNode PowlMaximalVariant::discover(const VariantLog& log, State& state) {
  const VariantOverride override(state, PowlDiscoveryVariant::kMaximal);
  return discover_rec(log, state);
}

PowlNode PowlDynamicClusteringVariant::discover(const VariantLog& log,
                                                State& state) {
  const VariantOverride override(state,
                                 PowlDiscoveryVariant::kDynamicClusteringPlain);
  return discover_rec(log, state);
}

PowlNode PowlDynamicClusteringFrequencyVariant::discover(
    const VariantLog& log, State& state) {
  const VariantOverride override(state, PowlDiscoveryVariant::kDynamicClustering);
  return discover_rec(log, state);
}

const std::vector<PowlVariantDescriptor>& PowlSelectorRegistry::all() {
  static const std::vector<PowlVariantDescriptor> descriptors = {
      {PowlDiscoveryVariant::kTree, "TREE"},
      {PowlDiscoveryVariant::kBruteForce, "BRUTE_FORCE"},
      {PowlDiscoveryVariant::kMaximal, "MAXIMAL"},
      {PowlDiscoveryVariant::kDynamicClustering, "DYNAMIC_CLUSTERING"},
  };
  return descriptors;
}

bool PowlSelectorRegistry::supports(PowlDiscoveryVariant variant) noexcept {
  switch (variant) {
    case PowlDiscoveryVariant::kTree:
    case PowlDiscoveryVariant::kBruteForce:
    case PowlDiscoveryVariant::kMaximal:
    case PowlDiscoveryVariant::kDynamicClustering:
    case PowlDiscoveryVariant::kDynamicClusteringPlain:
      return true;
  }
  return false;
}

PowlNode PowlSelectorRegistry::discover(const VariantLog& log, State& state) {
  switch (state.opts.variant) {
    case PowlDiscoveryVariant::kTree:
      return PowlTreeVariant::discover(log, state);
    case PowlDiscoveryVariant::kBruteForce:
      return PowlBruteForceVariant::discover(log, state);
    case PowlDiscoveryVariant::kMaximal:
      return PowlMaximalVariant::discover(log, state);
    case PowlDiscoveryVariant::kDynamicClustering:
      return PowlDynamicClusteringFrequencyVariant::discover(log, state);
    case PowlDiscoveryVariant::kDynamicClusteringPlain:
      return PowlDynamicClusteringVariant::discover(log, state);
  }
  return PowlNode::silent();
}


// Round MC's check (test_review_mc): the fast forms against the plain ones.
std::string fast_relations_disagreement(const VariantLog& log) {
  // As sets of names, the way the log reads.
  using Names = std::set<std::string>;
  using Pairs = std::set<std::pair<std::string, std::string>>;
  struct Named {
    Names acts, starts, ends;
    Pairs dfg, efg;
    bool operator==(const Named&) const = default;
  };
  const auto plain = [](const VariantLog& of, const std::string* without) {
    Named out;
    for (const auto& entry : of) {
      std::vector<std::string> steps;
      for (const auto& activity : entry.first)
        if (!without || activity.str() != *without) steps.push_back(activity.str());
      for (std::size_t i = 0; i < steps.size(); ++i) {
        out.acts.insert(steps[i]);
        if (i > 0) out.dfg.emplace(steps[i - 1], steps[i]);
        for (std::size_t j = 0; j < i; ++j) out.efg.emplace(steps[j], steps[i]);
      }
      if (steps.empty()) continue;
      out.starts.insert(steps.front());
      out.ends.insert(steps.back());
    }
    return out;
  };
  const auto named = [](const Relations& r, const std::vector<std::string>& acts) {
    Named out;
    out.acts.insert(acts.begin(), acts.end());
    for (std::size_t a = 0; a < r.count; ++a) {
      if (r.is_start[a]) out.starts.insert(acts[a]);
      if (r.is_end[a]) out.ends.insert(acts[a]);
    }
    for (const auto& [a, b] : r.edges) out.dfg.emplace(acts[a], acts[b]);
    return out;
  };
  // The sequence cut's groups, as the pairwise merges define them.
  const auto merged_pairwise = [](const Named& of) {
    const std::vector<std::string> acts(of.acts.begin(), of.acts.end());
    Pairs reach = of.dfg;
    for (const auto& k : acts)
      for (const auto& i : acts)
        if (reach.count({i, k}))
          for (const auto& j : acts)
            if (reach.count({k, j})) reach.emplace(i, j);
    UnionFind uf(acts.size());
    for (std::size_t a = 0; a < acts.size(); ++a)
      for (std::size_t b = a + 1; b < acts.size(); ++b)
        if (reach.count({acts[a], acts[b]}) == reach.count({acts[b], acts[a]})) uf.unite(a, b);
    std::size_t groups = 0;
    for (std::size_t a = 0; a < acts.size(); ++a) groups += uf.find(a) == a ? 1 : 0;
    return groups;
  };

  const auto measured = measure(log);
  const auto& acts = measured.acts;
  auto expected = plain(log, nullptr);
  if (measured.relations.edges.size() != expected.dfg.size()) return "a pair counted twice";
  const auto efg = eventually_follows(measured);
  auto found = named(measured.relations, acts);
  for (std::size_t a = 0; a < acts.size(); ++a)
    for (std::size_t b = 0; b < acts.size(); ++b) {
      if (efg.after.at(a, b)) found.efg.emplace(acts[a], acts[b]);
      if (efg.after.at(a, b) != efg.before.at(b, a)) return "what comes after against what comes before";
    }
  if (!(found == expected)) return "relations of the log";
  if (sequence_groups(measured.relations) && merged_pairwise(expected) < 2) return "sequence groups";
  if (acts.size() < 2) return {};
  Remainders remainders(measured);
  for (std::size_t index = 0; index < acts.size(); ++index) {
    auto rest_acts = acts;
    rest_acts.erase(rest_acts.begin() + static_cast<std::ptrdiff_t>(index));
    const auto& rest = remainders.without(index);
    auto without = plain(log, &acts[index]);
    without.efg.clear();
    if (rest.edges.size() != without.dfg.size() || !(named(rest, rest_acts) == without))
      return "relations without " + acts[index];
    std::vector<char> keep(acts.size(), 1);
    keep[index] = 0;
    const auto projected = measure(project(log, measured, keep));
    if (projected.acts != rest_acts || !(named(projected.relations, projected.acts) == without))
      return "relations of the projection without " + acts[index];
    if (has_normal_cut(rest) != has_normal_cut(projected.relations)) return "cut without " + acts[index];
  }
  return {};
}
}  // namespace powl_detail

namespace {

PowlNode discover_rec(const UVCL& raw, State& s) {
  if (s.cancelled) throw_if_cancelled(*s.cancelled, "POWL discovery was cancelled");
  ++s.depth;
  auto finish = [&](PowlNode n) { --s.depth; return n; };
  if (raw.empty()) return finish(powl_detail::BaseCaseFactory::empty());
  // Read in place (round MC: each level copied its log, and copied it again
  // to split off empty traces it did not have).
  const UVCL& log = raw;
  if (powl_detail::EmptyLogBaseCase::detects(log))
    return finish(powl_detail::BaseCaseFactory::empty());
  const auto acts0 = activities(log);
  if (acts0.empty()) return finish(powl_detail::BaseCaseFactory::empty());
  // EmptyTraceFallThrough::split, its non-empty traces taken only when used.
  if (const auto weights = powl_detail::BaseCase::inspect(log);
      weights.has_empty() && !weights.all_empty()) {
    const auto nonempty = without_empty(log);
    if (!nonempty.empty())
      return finish(PowlNode::xor_node({PowlNode::silent(), recurse(nonempty, s)}));
  }
  if (const auto base = powl_detail::SingleActivityBaseCase::resolve(log))
    return finish(std::move(*base));

  // Round OG: a log of 600 steps that are nearly all different is taken apart
  // one by one, more than 512 levels deep, and had no model for it. What is
  // left at that depth stays together, in any order.
  constexpr std::size_t kDeepest = 512;
  if (s.depth > kDeepest) return finish(powl_detail::FlowerFallThrough::build(acts0));

  auto cut = powl_detail::CutFactory::find(log, s);
  if (cut) return finish(std::move(*cut));

  if (const auto filtered = powl_detail::PowlFiltering::apply(log, s.opts))
    return finish(recurse(*filtered, s));

  if (auto fall_through = powl_detail::FallThroughFactory::apply(log, s);
      fall_through.handled())
    return finish(std::move(*fall_through.node));
  return finish(powl_detail::FlowerFallThrough::build(activities(log)));
}

void validate_options(const PowlDiscoveryOptions& o) {
  if (o.filtering_type != PowlFilteringType::kDecreasingFactor && o.filtering_type != PowlFilteringType::kDynamic)
    throw std::invalid_argument("invalid POWL filtering type");
  if (o.variant != PowlDiscoveryVariant::kTree && o.variant != PowlDiscoveryVariant::kBruteForce && o.variant != PowlDiscoveryVariant::kMaximal && o.variant != PowlDiscoveryVariant::kDynamicClustering && o.variant != PowlDiscoveryVariant::kDynamicClusteringPlain)
    throw std::invalid_argument("invalid POWL discovery variant");
  if (!std::isfinite(o.filtering_threshold) || o.filtering_threshold < 0.0 || o.filtering_threshold >= 1.0)
    throw std::invalid_argument("POWL filtering threshold must satisfy 0 <= t < 1");
  if (!std::isfinite(o.order_frequency_ratio) || o.order_frequency_ratio <= 0.5 || o.order_frequency_ratio > 1.0)
    throw std::invalid_argument("POWL order frequency ratio must satisfy 0.5 < ratio <= 1");
  const auto nonempty = [](const std::string& value) {
    return value.find_first_not_of(" \t\r\n") != std::string::npos;
  };
  if (!nonempty(o.activity_key))
    throw std::invalid_argument("powl_activity_key must not be empty");
  if (!nonempty(o.timestamp_key))
    throw std::invalid_argument("powl_timestamp_key must not be empty");
  if (!nonempty(o.case_id_key))
    throw std::invalid_argument("powl_case_id_key must not be empty");
}

}  // namespace

PowlNode discover_powl(const EventLog& event_log, const PowlDiscoveryOptions& options) {
  return discover_powl(event_log, options, {});
}

namespace {

// pm4py's POWL discovery on an upload's log shape keyed by an attribute or
// column of other objects than text (round HK, observed black-box): it reads
// each event's object (an XES upload's read_xes legacy objects, each NaN its
// own float; a CSV upload's convert_to_event_log cells, a float64 column's
// gaps one NaN each, NaT in a date column), an event without the key raising
// KeyError and a dict TypeError, then sorts the set of the objects (CPython's
// set order, the first comparison of two kinds that do not order raising) and
// mines them in that order, objects equal as dict keys (True, 1 and 1.0;
// 0.0 and -0.0) one activity. The log with each activity named by its
// object's rank (which Minera's text order then follows), the log named
// str() of each object as the net is shown (distinct objects printed alike
// take trailing \x1f), and the shown name of each rank; nullopt for a log
// without frame columns, a key every event holds as text, or objects
// outside the model.
struct PowlKeyedLogs {
  EventLog ranked, shown;
  std::unordered_map<std::string, std::string> shown_of;
  // The shown names of the falsy objects (0, 0.0, -0.0, False, '').
  std::vector<std::string> falsy;
};

std::optional<PowlKeyedLogs> powl_log_shape_keyed(const EventLog& event_log, const PowlDiscoveryOptions& options) {
  const auto& key = options.activity_key;
  if (canonical_activity_key(key) || !event_log.dataframe_columns) return std::nullopt;
  struct Object {
    python::Scalar value;
    bool nat = false;
    std::size_t fresh = 0;  // a NaN of its own
    std::string type;
  };
  std::vector<std::vector<Object>> objects(event_log.traces.size());
  std::size_t fresh = 0;
  bool typed = false;
  const auto missing_key = [&] {
    return std::invalid_argument("powl_activity_key: KeyError: " + detail::frame_python_str_repr(key));
  };
  if (!event_log.dataframe_columns->csv_text) {
    for (std::size_t t = 0; t < event_log.traces.size(); ++t)
      for (const auto& event : event_log.traces[t].events) {
        const auto cell = legacy_declare_cell(event, key);
        using State = LegacyDeclareCell::State;
        if (cell.state == State::kUnmodelled) return std::nullopt;
        if (cell.state == State::kAbsent) throw missing_key();
        if (cell.state == State::kDict) throw std::invalid_argument("powl_activity_key: TypeError: unhashable type: 'dict'");
        Object object{cell.value, false, 0, cell.type};
        if (cell.value.kind != python::Scalar::Kind::kText) typed = true;
        if (cell.value.kind == python::Scalar::Kind::kFloat && std::isnan(cell.value.real)) object.fresh = ++fresh;
        objects[t].push_back(std::move(object));
      }
  } else {
    const auto frame = dataframe_frame_event_log(event_log);
    if (frame.traces.size() != event_log.traces.size() || !frame_keys(frame, FrameKeyScope::kEventLog).contains(key))
      return std::nullopt;
    const auto column = frame_column_type(frame, key);
    for (std::size_t t = 0; t < frame.traces.size(); ++t) {
      if (frame.traces[t].events.size() != event_log.traces[t].events.size()) return std::nullopt;
      for (const auto& event : frame.traces[t].events) {
        Object object;
        if (const auto value = frame_scalar(frame, frame.traces[t], event, key, FrameKeyScope::kEventLog)) {
          object.value = *value;
          object.type = value->kind == python::Scalar::Kind::kDate ? "Timestamp" : python::type_name(*value);
          if (value->kind != python::Scalar::Kind::kText) typed = true;
        } else if (column == DataFrameColumnType::kDate) {
          object.nat = true;
          object.type = "NaTType";
          typed = true;
        } else {
          object.value = python::real(std::numeric_limits<double>::quiet_NaN());
          object.type = "float";
          if (column == DataFrameColumnType::kFloat64) object.fresh = ++fresh;
          typed = true;
        }
        objects[t].push_back(std::move(object));
      }
    }
  }
  if (!typed) return std::nullopt;
  // The distinct objects in log order.
  std::vector<const Object*> classes;
  std::vector<std::string> identities;
  std::vector<std::uint64_t> hashes;
  std::unordered_map<std::string, std::size_t> class_of;
  const auto identity = [](const Object& object) {
    if (object.nat) return std::string("NaT");
    auto id = python::identity(object.value);
    if (object.fresh) id += "#" + std::to_string(object.fresh);
    return id;
  };
  for (const auto& trace : objects)
    for (const auto& object : trace) {
      const auto id = identity(object);
      if (class_of.contains(id)) continue;
      std::uint64_t hash = static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::min());
      if (!object.nat) {
        const auto h = detail::python_object_hash(object.value);
        if (!h) return std::nullopt;
        hash = *h;
      }
      class_of.emplace(id, classes.size());
      classes.push_back(&object);
      identities.push_back(id);
      hashes.push_back(hash);
    }
  auto order = detail::python_hash_set_order(hashes, identities);
  try {
    python::sort(order, [&](std::size_t x, std::size_t y) {
      const auto& a = *classes[x];
      const auto& b = *classes[y];
      const auto unorderable = [&] {
        return python::TypeError("'<' not supported between instances of '" + a.type + "' and '" + b.type + "'");
      };
      if (a.nat || b.nat) {
        const auto date = [](const Object& o) { return o.nat || o.value.kind == python::Scalar::Kind::kDate; };
        if (date(a) && date(b)) return false;
        throw unorderable();
      }
      try {
        return python::compare(a.value, b.value) < 0;
      } catch (const python::TypeError&) {
        throw unorderable();
      }
    });
  } catch (const python::TypeError& error) {
    throw std::invalid_argument(std::string("powl_activity_key: TypeError: ") + error.what());
  }
  PowlKeyedLogs out;
  std::vector<std::string> rank_of(classes.size()), shown_of(classes.size());
  for (std::size_t i = 0; i < order.size(); ++i) {
    char rank[24];
    std::snprintf(rank, sizeof rank, "%012zu", i);
    rank_of[order[i]] = rank;
  }
  std::unordered_map<std::string, std::size_t> printed;
  for (std::size_t c = 0; c < classes.size(); ++c) {
    const auto text = classes[c]->nat ? std::string("NaT") : python::str(classes[c]->value);
    shown_of[c] = text + std::string(printed[text]++, '\x1f');
    out.shown_of.emplace(rank_of[c], shown_of[c]);
    if (!classes[c]->nat) {
      const auto& value = classes[c]->value;
      using Kind = python::Scalar::Kind;
      const bool falsy = (value.kind == Kind::kBool && !value.boolean) ||
                         (value.kind == Kind::kInt && value.digits == "0") ||
                         (value.kind == Kind::kFloat && value.real == 0.0) ||
                         (value.kind == Kind::kText && value.text.empty());
      if (falsy) out.falsy.push_back(shown_of[c]);
    }
  }
  out.ranked = event_log;
  out.shown = event_log;
  for (std::size_t t = 0; t < event_log.traces.size(); ++t)
    for (std::size_t e = 0; e < event_log.traces[t].events.size(); ++e) {
      const auto c = class_of.at(identity(objects[t][e]));
      for (auto* log : {&out.ranked, &out.shown}) {
        auto& event = log->traces[t].events[e];
        event.activity = log == &out.ranked ? rank_of[c] : shown_of[c];
        event.activity_state = FirstClassAttributeState::kPresent;
        event.activity_source_key.clear();
        event.activity_attribute.reset();
      }
    }
  return out;
}

PowlNode relabel_powl(const PowlNode& node, const std::unordered_map<std::string, std::string>& label_of) {
  std::vector<PowlNode> children;
  for (const auto& child : node.children()) children.push_back(relabel_powl(child, label_of));
  switch (node.kind()) {
    case PowlNodeKind::kTransition: {
      const auto found = label_of.find(node.label());
      return PowlNode::transition(found == label_of.end() ? node.label() : found->second, node.frequency());
    }
    case PowlNodeKind::kSilent: return PowlNode::silent();
    case PowlNodeKind::kXor: return PowlNode::xor_node(std::move(children));
    case PowlNodeKind::kLoop: return PowlNode::loop(std::move(children.at(0)), std::move(children.at(1)));
    case PowlNodeKind::kStrictPartialOrder: return PowlNode::strict_partial_order(std::move(children), node.order());
  }
  return node;
}

// pm4py's POWL discovery keyed by a typed column of an upload's frame names
// each activity str() of the cell, and raises TypeError when it sorts text
// beside another type (round BS): the frame-keyed log under concept:name, or
// nullopt for the log's own activities.
std::optional<EventLog> powl_frame_keyed_log(const EventLog& event_log,
                                             const PowlDiscoveryOptions& options) {
  auto keyed = frame_keyed_activities(event_log, options.activity_key);
  if (!keyed || !keyed->non_text) return std::nullopt;
  const auto error = frame_keyed_powl_error(*keyed);
  if (!error.empty()) throw std::invalid_argument("powl_activity_key: " + error);
  return std::move(keyed->log);
}

PowlDiscoveryOptions powl_concept_name_options(PowlDiscoveryOptions options) {
  options.activity_key = "concept:name";
  return options;
}

}  // namespace

PowlNode discover_powl(const EventLog& event_log, const PowlDiscoveryOptions& options,
                       const std::function<bool()>& cancelled) {
  validate_options(options);
  if (const auto keyed = powl_log_shape_keyed(event_log, options))
    return relabel_powl(discover_powl(keyed->ranked, powl_concept_name_options(options), cancelled), keyed->shown_of);
  if (const auto keyed = powl_frame_keyed_log(event_log, options))
    return discover_powl(*keyed, powl_concept_name_options(options), cancelled);
  State state{options, 0};
  if (cancelled) state.cancelled = &cancelled;
  // The variant log's labels live in this discovery's pool.
  const powl_detail::LabelScope labels;
  // Canonical keys keep the log as it is: read it without a copy (round KJ).
  std::optional<EventLog> normalized_storage;
  const bool identity = canonical_activity_key(options.activity_key) &&
                        canonical_timestamp_key(options.timestamp_key) &&
                        canonical_case_id_key(options.case_id_key);
  const EventLog& normalized =
      identity ? event_log : normalized_storage.emplace(normalize_powl_event_log_impl(event_log, options));
  const auto log = make_uvcl(normalized, options);
  if (options.variant == PowlDiscoveryVariant::kBruteForce &&
      options.brute_force_activity_limit != 0 &&
      activities(log).size() > options.brute_force_activity_limit) {
    throw std::runtime_error("POWL brute-force activity limit exceeded");
  }
  return simplify_powl(powl_detail::PowlSelectorRegistry::discover(log, state));
}

bool powl_keyed_by_log_objects(const EventLog& event_log, const PowlDiscoveryOptions& options) {
  return powl_log_shape_keyed(event_log, options).has_value();
}

std::vector<std::string> powl_falsy_labels(const EventLog& event_log, const PowlDiscoveryOptions& options) {
  auto keyed = powl_log_shape_keyed(event_log, options);
  return keyed ? std::move(keyed->falsy) : std::vector<std::string>{};
}

namespace {

// The projected log of a POWL net keyed by typed objects names each event as
// the net's transitions are named; the session routes that read the POWL key
// of it (alignments, evaluation, stochastic map, Monte Carlo, ...) meet those
// names as pm4py's routes meet the objects themselves (round HL, observed
// black-box: the less-memory alignments read the key's objects, equal to the
// transitions' labels by ==). The key's attribute becomes plain text holding
// the event's name.
EventLog powl_keyed_projection(EventLog projected, const std::string& key) {
  for (auto& trace : projected.traces)
    for (auto& event : trace.events) {
      EventAttribute shown;
      shown.key = key;
      shown.value = event.activity;
      event.attributes.upsert(std::move(shown));
    }
  return projected;
}

}  // namespace

bool powl_normalization_is_identity(const EventLog& event_log, const PowlDiscoveryOptions& options) {
  validate_options(options);
  if (!canonical_activity_key(options.activity_key) || !canonical_timestamp_key(options.timestamp_key) ||
      !canonical_case_id_key(options.case_id_key))
    return false;
  return !powl_log_shape_keyed(event_log, options) && !powl_frame_keyed_log(event_log, options);
}

EventLog normalize_powl_event_log(const EventLog& event_log,
                                  const PowlDiscoveryOptions& options) {
  validate_options(options);
  if (const auto keyed = powl_log_shape_keyed(event_log, options))
    return powl_keyed_projection(normalize_powl_event_log_impl(keyed->shown, powl_concept_name_options(options)),
                                 options.activity_key);
  if (const auto keyed = powl_frame_keyed_log(event_log, options))
    return normalize_powl_event_log_impl(*keyed, powl_concept_name_options(options));
  return normalize_powl_event_log_impl(event_log, options);
}

namespace {

bool powl_frame_view(const EventDataView& data) {
  return data.kind() == EventDataKind::kEventTable || data.kind() == EventDataKind::kLazyEventTable;
}

// pm4py's POWL projects a frame with project_univariate: sort by case and
// timestamp, then each case's activities (Polars: LazyFrame.sort, unstable;
// pandas: sort_values, stable). The Inductive miner reads a frame the same
// way, so its projection supplies the log; the result keeps the selected
// fields under the canonical keys.
EventLog powl_frame_log(const EventDataView& data, const PowlDiscoveryOptions& options, bool xes_frame = false) {
  InductiveMinerOptions projection;
  projection.activity_key = options.activity_key;
  projection.timestamp_key = options.timestamp_key;
  projection.case_id_key = options.case_id_key;
  return xes_frame ? prepare_inductive_event_log_xes_frame(data, projection)
                   : prepare_inductive_event_log(data, projection);
}

PowlDiscoveryOptions powl_canonical_keys(PowlDiscoveryOptions options) {
  options.activity_key = "concept:name";
  options.timestamp_key = "time:timestamp";
  options.case_id_key = "case:concept:name";
  return options;
}

}  // namespace

PowlNode discover_powl(const EventDataView& data, const PowlDiscoveryOptions& options,
                       const std::function<bool()>& cancelled) {
  validate_options(options);
  if (!powl_frame_view(data)) {
    if (data.kind() != EventDataKind::kEventLog)
      throw std::invalid_argument("POWL discovery reads an event log or a frame");
    return discover_powl(*data.log(), options, cancelled);
  }
  return discover_powl(powl_frame_log(data, options), powl_canonical_keys(options), cancelled);
}

EventLog normalize_powl_event_log(const EventDataView& data, const PowlDiscoveryOptions& options) {
  validate_options(options);
  if (!powl_frame_view(data)) {
    if (data.kind() != EventDataKind::kEventLog)
      throw std::invalid_argument("POWL discovery reads an event log or a frame");
    return normalize_powl_event_log(*data.log(), options);
  }
  return normalize_powl_event_log(powl_frame_log(data, options), powl_canonical_keys(options));
}

// The same on the frame of an XES upload: the Inductive miner's XES frame
// projection (gaps and missing columns as pm4py's project_univariate; round
// FY).
PowlNode discover_powl_xes_frame(const EventDataView& data, const PowlDiscoveryOptions& options,
                                 const std::function<bool()>& cancelled) {
  validate_options(options);
  if (!powl_frame_view(data)) return discover_powl(data, options, cancelled);
  return discover_powl(powl_frame_log(data, options, true), powl_canonical_keys(options), cancelled);
}

EventLog normalize_powl_event_log_xes_frame(const EventDataView& data, const PowlDiscoveryOptions& options) {
  validate_options(options);
  if (!powl_frame_view(data)) return normalize_powl_event_log(data, options);
  return normalize_powl_event_log(powl_frame_log(data, options, true), powl_canonical_keys(options));
}

}  // namespace minera
