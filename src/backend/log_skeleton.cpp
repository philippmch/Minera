#include "minera/log_skeleton.hpp"
#include "minera/activity_alias.hpp"

#include "minera/log_conversion.hpp"
#include "minera/cancellation.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <limits>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <unordered_map>
#include <utility>

#include "polars_missing_column.hpp"
#include "log_skeleton_typed.hpp"
#include "python_list_sort.hpp"
#include "parallel_parts.hpp"
#include "python_scalar.hpp"
#include "pandas_diagnostics_frame.hpp"
#include "xes_frame_columns.hpp"
#include "xes_frame_activity.hpp"
#include "frame_key_column.hpp"
#include "log_reads.hpp"

namespace minera {
namespace {

using Activities = std::vector<std::string>;

void validate_activity_key(std::string_view activity_key) {
  if (activity_key.empty() ||
      std::all_of(activity_key.begin(), activity_key.end(), [](char value) {
        return std::isspace(static_cast<unsigned char>(value)) != 0;
      })) {
    throw std::invalid_argument(
        "log skeleton: activity selector must not be blank");
  }
}

void validate_case_selector_key(std::string_view case_id_key) {
  if (case_id_key.empty() ||
      std::all_of(case_id_key.begin(), case_id_key.end(), [](char value) {
        return std::isspace(static_cast<unsigned char>(value)) != 0;
      })) {
    throw std::invalid_argument(
        "log skeleton: case-id selector must not be blank");
  }
}

bool considered(const LogSkeletonOptions& options, const std::string& name) {
  return (!options.considered_constraints_present &&
          options.considered_constraints.empty()) ||
         std::find(options.considered_constraints.begin(),
                   options.considered_constraints.end(), name) !=
             options.considered_constraints.end();
}

double threshold(std::size_t denominator, double noise) {
  return static_cast<double>(denominator) * (1.0 - noise);
}

const std::string* first_class_value(
    const std::string& value, FirstClassAttributeState state) {
  if (state == FirstClassAttributeState::kNull) return nullptr;
  if (state != FirstClassAttributeState::kMissing || !value.empty())
    return &value;
  return nullptr;
}

const std::string* resolve_event_field(const Event& event,
                                       std::string_view selector) {
  const auto resolve = [](const std::string& value,
                          FirstClassAttributeState state,
                          const std::optional<EventAttribute>& attribute)
      -> const std::string* {
    if (state == FirstClassAttributeState::kNull) return nullptr;
    if (const auto* selected = first_class_value(value, state))
      return selected;
    if (attribute && !attribute->is_null) return &attribute->value;
    return nullptr;
  };

  // The candidates of the best priority: how many, and the first (as
  // declare.cpp's; a list of them was a heap block per event read).
  std::size_t candidates = 0;
  const std::string* first_candidate = nullptr;
  int best_priority = 0;
  const auto consider = [&](int priority, const std::string* value) {
    if (priority < best_priority) return;
    if (priority > best_priority) {
      best_priority = priority;
      candidates = 0;
    }
    if (candidates++ == 0) first_candidate = value;
  };
  const auto consider_first_class =
      [&](std::string_view source_key, const std::string& value,
          FirstClassAttributeState state,
          const std::optional<EventAttribute>& attribute, bool alias) {
        const bool source_match =
            (!source_key.empty() && source_key == selector) ||
            (attribute && attribute->key == selector);
        if (!source_match && !alias) return;
        consider(source_match ? 2 : 1, resolve(value, state, attribute));
      };

  for (const auto& attribute : event.attributes)
    if (attribute.key == selector)
      consider(3, attribute.is_null ? nullptr : &attribute.value);
  consider_first_class(
      event.activity_source_key, event.activity, event.activity_state,
      event.activity_attribute,
      selector == "concept:name" || activity_alias_key(selector));
  consider_first_class(
      event.timestamp_source_key, event.timestamp, event.timestamp_state,
      event.timestamp_attribute,
      selector == "time:timestamp" || selector == "timestamp");
  consider_first_class(
      event.resource_source_key, event.resource, event.resource_state,
      event.resource_attribute,
      selector == "org:resource" || selector == "resource");
  consider_first_class(
      event.lifecycle_source_key, event.lifecycle, event.lifecycle_state,
      event.lifecycle_attribute,
      selector == "lifecycle:transition" || selector == "lifecycle");
  const bool case_source = !event.case_id_source_key.empty() &&
                           event.case_id_source_key == selector;
  const bool case_alias = selector == "case:concept:name" ||
                          selector == "case:id" || selector == "case_id" ||
                          selector == "case";
  // Case provenance belongs to the trace scope. XES commonly uses the same
  // source key for a trace id and an event activity; only use the case value
  // when no event field claimed this selector (including null event cells).
  if ((case_source || case_alias) && candidates == 0)
    consider(0,
             first_class_value(event.case_id, event.case_id_state));

  if (candidates > 1)
    throw std::invalid_argument(
        "log skeleton: event selector is ambiguous: '" +
        std::string(selector) + "'");
  return candidates == 0 ? nullptr : first_candidate;
}

std::string selected_activity(const Event& event, std::string_view activity_key) {
  validate_activity_key(activity_key);
  if (const auto* value = resolve_event_field(event, activity_key)) return *value;
  throw std::invalid_argument(
      "log skeleton: event activity selector is missing or null: '" +
      std::string(activity_key) + "'");
}

// activities_of without copies: each event's selected label in place.
void selected_activities(const Trace& trace, std::string_view activity_key,
                         std::vector<const std::string*>& result) {
  validate_activity_key(activity_key);
  result.clear();
  for (const auto& event : trace.events) {
    const auto* value = resolve_event_field(event, activity_key);
    if (!value)
      throw std::invalid_argument(
          "log skeleton: event activity selector is missing or null: '" +
          std::string(activity_key) + "'");
    result.push_back(value);
  }
}

// The labels of one way through a log's steps (round NX).
void read_labels(const minera::detail::LogReads& reads, const minera::detail::LogReads::Variant& way,
                 std::vector<const std::string*>& result) {
  result.clear();
  for (auto at = reads.begin(way.first_trace); at < reads.end(way.first_trace); ++at)
    result.push_back(&reads.names()[reads.steps()[at]]);
}

Activities activities_of(const Trace& trace, std::string_view activity_key) {
  validate_activity_key(activity_key);
  Activities result;
  result.reserve(trace.events.size());
  for (const auto& event : trace.events)
    result.push_back(selected_activity(event, activity_key));
  return result;
}

int activity_selector_priority(const EventAttribute& field,
                               std::string_view selector) {
  if (field.key == selector) return 3;
  if (!field.first_class_source_key.empty() &&
      field.first_class_source_key == selector)
    return 2;
  const bool activity_alias = selector == "concept:name" || activity_alias_key(selector);
  return activity_alias &&
                 (field.key == "concept:name" || field.key == "activity")
             ? 1
             : 0;
}

int case_selector_priority(const EventAttribute& field,
                           std::string_view selector) {
  if (field.key == selector) return 3;
  if (!field.first_class_source_key.empty() &&
      field.first_class_source_key == selector)
    return 2;
  const bool case_alias = selector == "case:concept:name" ||
                          selector == "case:id" || selector == "case_id" ||
                          selector == "case";
  return case_alias &&
                 (field.key == "case:concept:name" || field.key == "case:id" ||
                  field.key == "case_id" || field.key == "case")
             ? 1
             : 0;
}

template <typename Matcher>
void promote_selected_role(AttributeList& fields,
                           std::string_view selector,
                           FirstClassAttributeRole role,
                           std::string_view field_name, Matcher&& matcher) {
  struct Candidate {
    std::size_t index = 0;
    FirstClassAttributeState state = FirstClassAttributeState::kMissing;
    std::string source_key;
    bool already_projected = false;
  };
  std::vector<Candidate> candidates;
  int best_priority = 0;
  for (std::size_t index = 0; index < fields.size(); ++index) {
    const auto& field = std::as_const(fields)[index];
    const int priority = matcher(field, selector);
    if (priority == 0) continue;
    if (priority > best_priority) {
      best_priority = priority;
      candidates.clear();
    }
    if (priority == best_priority)
      candidates.push_back({index, field.first_class_state,
                            field.first_class_source_key,
                            field.first_class_role !=
                                FirstClassAttributeRole::kNone});
  }
  if (candidates.size() > 1)
    throw std::invalid_argument("log skeleton: " + std::string(field_name) +
                                " selector is ambiguous: " +
                                std::string(selector));
  if (candidates.size() == 1) {
    // A cell that has the role already, alone, stays as it is (and shared).
    const auto& candidate = candidates.front();
    const auto& cells = std::as_const(fields);
    const auto& field = cells[candidate.index];
    if (field.first_class_role == role && candidate.already_projected &&
        field.first_class_state == candidate.state &&
        std::string_view(field.first_class_source_key) ==
            (candidate.source_key == selector ? std::string_view(candidate.source_key) : std::string_view(field.key)) &&
        std::count_if(cells.begin(), cells.end(),
                      [&](const EventAttribute& other) { return other.first_class_role == role; }) == 1)
      return;
  }
  for (std::size_t index = 0; index < fields.size(); ++index) {
    if (std::as_const(fields)[index].first_class_role != role) continue;
    auto& field = fields[index];
    field.first_class_role = FirstClassAttributeRole::kNone;
    field.first_class_state = FirstClassAttributeState::kMissing;
    field.first_class_source_key.clear();
  }
  if (candidates.empty()) return;
  const auto candidate = candidates.front();
  auto& field = fields[candidate.index];
  field.first_class_role = role;
  field.first_class_state =
      candidate.already_projected
          ? candidate.state
          : (field.is_null ? FirstClassAttributeState::kNull
                           : FirstClassAttributeState::kPresent);
  field.first_class_source_key =
      candidate.source_key == selector ? candidate.source_key : field.key.str();
}

void promote_selected(AttributeList& fields,
                      std::string_view activity_key,
                      std::string_view case_id_key) {
  promote_selected_role(fields, activity_key,
                        FirstClassAttributeRole::kActivity, "activity",
                        activity_selector_priority);
  promote_selected_role(fields, case_id_key,
                        FirstClassAttributeRole::kCaseId, "case-id",
                        case_selector_priority);
}

void normalize_row_keys(EventTable::Row& row,
                        const std::vector<std::string>& columns) {
  for (std::size_t index = 0; index < row.size() && index < columns.size();
       ++index)
    if (row[index] && std::as_const(row[index])->key != columns[index]) row[index]->key = columns[index];
}

void promote_selected(EventRecord& record, std::string_view activity_key,
                      std::string_view case_id_key) {
  promote_selected(record.fields, activity_key, case_id_key);
}

void promote_selected(EventStream& stream, std::string_view activity_key,
                      std::string_view case_id_key) {
  for (auto& record : stream.events)
    promote_selected(record, activity_key, case_id_key);
}

void promote_selected(EventTable& table, std::string_view activity_key,
                      std::string_view case_id_key) {
  table.validate();
  for (auto& row : table.rows) {
    normalize_row_keys(row, table.columns);
    AttributeList fields;
    std::vector<std::size_t> indexes;
    fields.reserve(row.size());
    indexes.reserve(row.size());
    for (std::size_t index = 0; index < row.size(); ++index) {
      if (!row[index]) continue;
      indexes.push_back(index);
      fields.push_back_cell(row[index]);
    }
    promote_selected(fields, activity_key, case_id_key);
    for (std::size_t index = 0; index < fields.size(); ++index)
      row[indexes[index]] = fields.take_cell(index);
  }
}

LazyEventTable promoted_selector_table(const LazyEventTable& source,
                                       std::string activity_key,
                                       std::string case_id_key) {
  return LazyEventTable(
      source.columns(),
      [source, activity_key = std::move(activity_key),
       case_id_key = std::move(case_id_key)](
          const LazyEventTable::RowConsumer& consumer) {
        source.scan([&](const LazyEventTable::Row& input) {
          auto row = input;
          normalize_row_keys(row, source.columns());
          AttributeList fields;
          std::vector<std::size_t> indexes;
          fields.reserve(row.size());
          indexes.reserve(row.size());
          for (std::size_t index = 0; index < row.size(); ++index) {
            if (!row[index]) continue;
            indexes.push_back(index);
            fields.push_back_cell(row[index]);
          }
          promote_selected(fields, activity_key, case_id_key);
          for (std::size_t index = 0; index < fields.size(); ++index)
            row[indexes[index]] = fields.take_cell(index);
          if (consumer) consumer(row);
        });
      },
      source.attributes(), source.metadata(), source.row_count(),
      source.dtypes(), source.index(), source.categorical_dtypes());
}

EventLog event_data_log(const EventDataView& data,
                        std::string_view activity_key,
                        std::string_view case_id_key) {
  validate_activity_key(activity_key);
  validate_case_selector_key(case_id_key);
  LogConversionOptions conversion;
  conversion.case_id_key = std::string(case_id_key);
  switch (data.kind()) {
    case EventDataKind::kEventLog:
      return *data.log();
    case EventDataKind::kEventStream: {
      auto stream = *data.stream();
      promote_selected(stream, activity_key, case_id_key);
      return event_data_to_event_log(EventDataView(stream), conversion);
    }
    case EventDataKind::kEventTable: {
      auto table = *data.table();
      promote_selected(table, activity_key, case_id_key);
      return event_data_to_event_log(EventDataView(table), conversion);
    }
    case EventDataKind::kLazyEventTable: {
      auto table = promoted_selector_table(*data.lazy_table(),
                                            std::string(activity_key),
                                            std::string(case_id_key));
      return event_data_to_event_log(EventDataView(table), conversion);
    }
  }
  throw std::invalid_argument("event data: invalid input kind");
}

// A log's distinct activity sequences over interned activities. Activity ids
// follow the names' string order, so ordering ids orders names; variants are
// in first-appearance order, each with its weight (number of traces).
struct InternedVariants {
  std::vector<std::string> names;
  std::vector<std::vector<std::uint32_t>> variants;
  std::vector<std::size_t> weights;
};

struct IdSequenceHash {
  std::size_t operator()(const std::vector<std::uint32_t>& ids) const noexcept {
    std::uint64_t value = 1469598103934665603ull;
    for (const auto id : ids) value = (value ^ id) * 1099511628211ull;
    return static_cast<std::size_t>(value);
  }
};

// Collects variants from activity sequences given one at a time as name
// pointers, then renumbers the activities into string order.
class VariantCollector {
 public:
  void add(const std::vector<const std::string*>& sequence, std::size_t times = 1) {
    scratch_.clear();
    for (const auto* name : sequence) {
      const auto [it, added] =
          ids_.try_emplace(*name, static_cast<std::uint32_t>(names_.size()));
      if (added) names_.push_back(&it->first);
      scratch_.push_back(it->second);
    }
    const auto [it, added] = variant_ids_.try_emplace(scratch_, result_.variants.size());
    if (added) {
      result_.variants.push_back(scratch_);
      result_.weights.push_back(times);
    } else {
      result_.weights[it->second] += times;
    }
  }
  // An activity no trace holds (counted only outside the traces).
  void add_name(const std::string& name) {
    const auto [it, added] = ids_.try_emplace(name, static_cast<std::uint32_t>(names_.size()));
    if (added) names_.push_back(&it->first);
  }
  InternedVariants finish() {
    std::vector<std::uint32_t> order(names_.size());
    for (std::uint32_t id = 0; id < order.size(); ++id) order[id] = id;
    std::sort(order.begin(), order.end(), [&](std::uint32_t left, std::uint32_t right) {
      return *names_[left] < *names_[right];
    });
    std::vector<std::uint32_t> renumber(order.size());
    result_.names.reserve(order.size());
    for (std::uint32_t rank = 0; rank < order.size(); ++rank) {
      renumber[order[rank]] = rank;
      result_.names.push_back(*names_[order[rank]]);
    }
    for (auto& variant : result_.variants)
      for (auto& id : variant) id = renumber[id];
    return std::move(result_);
  }

 private:
  std::unordered_map<std::string, std::uint32_t> ids_;
  std::vector<const std::string*> names_;
  std::unordered_map<std::vector<std::uint32_t>, std::size_t, IdSequenceHash> variant_ids_;
  std::vector<std::uint32_t> scratch_;
  InternedVariants result_;
};

// The reference's relation counts over interned variants. Every count is an
// integer sum, so summing per variant in any order gives the reference's
// value; label pairs are kept in (source, target) order, the order of the
// reference's sorted pair sets. A pair table holds A^2 cells (the reference
// already materialises every never-together pair).
// `outside`: activity counts of rows outside every trace (pandas rows
// without a case id), and with them `all_rows`, the frame's row count, which
// the counts and the frequency threshold then read (round FY).
LogSkeletonModel discover_from_variants(const InternedVariants& input,
                                        const LogSkeletonOptions& options,
                                        const std::map<std::string, std::size_t>* outside = nullptr,
                                        std::optional<std::size_t> all_rows = std::nullopt) {
  validate_activity_key(options.activity_key);
  LogSkeletonModel model;
  const std::size_t n = input.names.size();
  std::vector<std::size_t> all_activs(n, 0);
  std::vector<std::uint32_t> activity_order;
  std::vector<char> seen(n, 0);
  std::size_t events_count = 0;
  for (std::size_t v = 0; v < input.variants.size(); ++v) {
    const auto& trace = input.variants[v];
    const auto weight = input.weights[v];
    events_count += trace.size() * weight;
    for (const auto activity : trace) {
      all_activs[activity] += weight;
      if (!seen[activity]) {
        seen[activity] = 1;
        activity_order.push_back(activity);
      }
    }
  }
  // always_after and always_before read the counts over the traces alone.
  const std::vector<std::size_t> trace_activs = all_activs;
  if (outside) {
    for (const auto& [name, count] : *outside) {
      const auto at = std::lower_bound(input.names.begin(), input.names.end(), name);
      if (at == input.names.end() || *at != name) continue;
      const auto activity = static_cast<std::size_t>(at - input.names.begin());
      all_activs[activity] += count;
    }
    for (std::uint32_t activity = 0; activity < n; ++activity)
      if (!seen[activity]) activity_order.push_back(activity);
  }
  if (all_rows) events_count = *all_rows;

  // Per variant: its distinct activities, their counts, first and last
  // positions.
  std::vector<std::size_t> counts(n, 0), first(n, 0), last(n, 0);
  std::vector<std::uint32_t> present;
  const auto profile = [&](const std::vector<std::uint32_t>& trace) {
    for (const auto a : present) counts[a] = 0;
    present.clear();
    for (std::size_t i = 0; i < trace.size(); ++i) {
      const auto a = trace[i];
      if (counts[a]++ == 0) {
        present.push_back(a);
        first[a] = i;
      }
      last[a] = i;
    }
  };
  const auto kept_pairs = [&](const std::vector<std::size_t>& support,
                              const std::vector<char>& found,
                              const std::vector<std::size_t>& base) {
    std::vector<LogSkeletonPair> kept;
    for (std::size_t a = 0; a < n; ++a)
      for (std::size_t b = 0; b < n; ++b) {
        const auto cell = a * n + b;
        if (found[cell] &&
            support[cell] >= threshold(base[a], options.noise_threshold))
          kept.push_back({input.names[a], input.names[b]});
      }
    return kept;
  };

  {
    std::vector<std::size_t> support(n * n, 0);
    std::vector<char> found(n * n, 0);
    for (std::size_t v = 0; v < input.variants.size(); ++v) {
      profile(input.variants[v]);
      const auto weight = input.weights[v];
      for (const auto a : present)
        for (const auto b : present)
          if (a != b && counts[a] == counts[b]) {
            support[a * n + b] += weight * counts[a];
            found[a * n + b] = 1;
          }
    }
    model.equivalence = kept_pairs(support, found, all_activs);
  }

  for (const bool after : {true, false}) {
    std::vector<std::size_t> support(n * n, 0);
    std::vector<char> found(n * n, 0);
    for (std::size_t v = 0; v < input.variants.size(); ++v) {
      profile(input.variants[v]);
      const auto weight = input.weights[v];
      // (trace[i], trace[j]) over positions i != j, j after i (always_after)
      // or before it (always_before): a label pair occurs in that order
      // exactly when the first a precedes the last b (after), or the last a
      // follows the first b (before).
      for (const auto a : present)
        for (const auto b : present)
          if (after ? first[a] < last[b] : last[a] > first[b]) {
            support[a * n + b] += weight;
            found[a * n + b] = 1;
          }
    }
    if (after) model.always_after = kept_pairs(support, found, trace_activs);
    else model.always_before = kept_pairs(support, found, trace_activs);
  }

  {
    // Every pair of distinct activities starts at its source's count; each
    // variant holding both takes its weight off, and a pair at or below zero
    // is dropped for good.
    std::vector<long long> support(n * n, 0);
    std::vector<char> alive(n * n, 0);
    for (std::size_t a = 0; a < n; ++a)
      for (std::size_t b = 0; b < n; ++b)
        if (a != b) {
          support[a * n + b] = static_cast<long long>(all_activs[a]);
          alive[a * n + b] = 1;
        }
    for (std::size_t v = 0; v < input.variants.size(); ++v) {
      profile(input.variants[v]);
      const auto weight = static_cast<long long>(input.weights[v]);
      for (const auto a : present)
        for (const auto b : present) {
          const auto cell = a * n + b;
          if (a == b || !alive[cell]) continue;
          support[cell] -= weight;
          if (support[cell] <= 0) alive[cell] = 0;
        }
    }
    for (std::size_t a = 0; a < n; ++a)
      for (std::size_t b = 0; b < n; ++b) {
        const auto cell = a * n + b;
        if (alive[cell] &&
            support[cell] >= threshold(all_activs[a], options.noise_threshold))
          model.never_together.push_back({input.names[a], input.names[b]});
      }
  }

  {
    std::vector<std::size_t> support(n * n, 0);
    std::vector<char> found(n * n, 0);
    for (std::size_t v = 0; v < input.variants.size(); ++v) {
      const auto& trace = input.variants[v];
      for (std::size_t i = 1; i < trace.size(); ++i) {
        const auto cell = std::size_t(trace[i - 1]) * n + trace[i];
        support[cell] += input.weights[v];
        found[cell] = 1;
      }
    }
    model.directly_follows = kept_pairs(support, found, all_activs);
  }

  {
    // Histograms in first-seen frequency order, per activity in name order.
    std::vector<std::vector<std::pair<std::size_t, std::size_t>>> support(n);
    for (std::size_t v = 0; v < input.variants.size(); ++v) {
      profile(input.variants[v]);
      const auto weight = input.weights[v];
      for (const auto activity : activity_order) {
        const auto frequency = counts[activity];
        auto& histogram = support[activity];
        auto hit = std::find_if(histogram.begin(), histogram.end(),
                                [&](const auto& entry) {
                                  return entry.first == frequency;
                                });
        if (hit == histogram.end()) histogram.push_back({frequency, weight});
        else hit->second += weight;
      }
    }
    for (std::size_t activity = 0; activity < n; ++activity) {
      auto ranked = support[activity];
      std::stable_sort(ranked.begin(), ranked.end(),
                       [](const auto& left, const auto& right) {
                         if (left.second != right.second)
                           return left.second > right.second;
                         return false;
                       });
      std::size_t cumulative = 0;
      std::vector<std::size_t> allowed;
      for (const auto& [frequency, count] : ranked) {
        allowed.push_back(frequency);
        cumulative += count;
        if (static_cast<double>(cumulative) >=
            threshold(events_count, options.noise_threshold))
          break;
      }
      std::sort(allowed.begin(), allowed.end());
      model.activ_freq.emplace(input.names[activity], std::move(allowed));
    }
  }
  return model;
}

}  // namespace

LogSkeletonModel discover_log_skeleton(const EventLog& log,
                                       const LogSkeletonOptions& options) {
  validate_activity_key(options.activity_key);
  VariantCollector variants;
  std::vector<const std::string*> sequence;
  if (const auto reads = minera::detail::log_reads(log); reads && reads->selects_plain_activities(options.activity_key)) {
    for (const auto& way : reads->variants()) {
      read_labels(*reads, way, sequence);
      variants.add(sequence, way.count);
    }
    return discover_from_variants(variants.finish(), options);
  }
  for (const auto& trace : log.traces) {
    selected_activities(trace, options.activity_key, sequence);
    variants.add(sequence);
  }
  return discover_from_variants(variants.finish(), options);
}

LogSkeletonModel discover_log_skeleton(const EventLog& log,
                                       const LogSkeletonOptions& options,
                                       const std::vector<std::size_t>& trace_order) {
  validate_activity_key(options.activity_key);
  if (trace_order.size() != log.traces.size())
    throw std::invalid_argument("log skeleton: trace order must list every trace once");
  VariantCollector variants;
  std::vector<const std::string*> sequence;
  if (const auto reads = minera::detail::log_reads(log); reads && reads->selects_plain_activities(options.activity_key)) {
    // The ways as this order first meets them, each with its traces in it.
    std::vector<std::size_t> times(reads->variants().size(), 0), met;
    for (const auto index : trace_order) {
      if (index >= log.traces.size())
        throw std::invalid_argument("log skeleton: trace order position out of range");
      const auto way = reads->variant_of()[index];
      if (times[way]++ == 0) met.push_back(way);
    }
    for (const auto way : met) {
      read_labels(*reads, reads->variants()[way], sequence);
      variants.add(sequence, times[way]);
    }
    return discover_from_variants(variants.finish(), options);
  }
  for (const auto index : trace_order) {
    if (index >= log.traces.size())
      throw std::invalid_argument("log skeleton: trace order position out of range");
    selected_activities(log.traces[index], options.activity_key, sequence);
    variants.add(sequence);
  }
  return discover_from_variants(variants.finish(), options);
}

LogSkeletonModel discover_log_skeleton(
    std::initializer_list<Trace> traces, const LogSkeletonOptions& options) {
  EventLog log;
  log.traces.assign(traces.begin(), traces.end());
  return discover_log_skeleton(log, options);
}

LogSkeletonModel discover_log_skeleton(
    const EventStream& stream, const LogSkeletonOptions& options) {
  return discover_log_skeleton(
      event_data_log(EventDataView(stream), options.activity_key,
                     options.case_id_key),
      options);
}

LogSkeletonModel discover_log_skeleton(
    const EventTable& table, const LogSkeletonOptions& options) {
  return discover_log_skeleton(
      event_data_log(EventDataView(table), options.activity_key,
                     options.case_id_key),
      options);
}

LogSkeletonModel discover_log_skeleton(
    const LazyEventTable& table, const LogSkeletonOptions& options) {
  return discover_log_skeleton(
      event_data_log(EventDataView(table), options.activity_key,
                     options.case_id_key),
      options);
}

LogSkeletonModel discover_log_skeleton(const EventDataView& data,
                                       const LogSkeletonOptions& options) {
  if (data.kind() == EventDataKind::kEventLog)
    return discover_log_skeleton(*data.log(), options);
  return discover_log_skeleton(
      event_data_log(data, options.activity_key, options.case_id_key), options);
}

LogSkeletonModel discover_log_skeleton(const EventDataView& data,
                                       const LogSkeletonOptions& options,
                                       const std::vector<std::size_t>& trace_order) {
  if (data.kind() == EventDataKind::kEventLog)
    return discover_log_skeleton(*data.log(), options, trace_order);
  return discover_log_skeleton(
      event_data_log(data, options.activity_key, options.case_id_key), options,
      trace_order);
}

// pm4py's log skeleton discovery on the frame of an XES upload (round FY,
// observed black-box). The traces come from a groupby over the case column
// (pandas: groupby(case)[activity], sorted cases, rows without a case id
// left out, KeyError for a missing case column, then "Column not found" for
// a missing activity column; Polars: select(case, activity).group_by(case,
// maintain_order=True), first-row order, the rows without a case id one
// case, a missing column failing the plan). The activity counts and the row
// count read the whole frame, so on pandas the rows without a case id still
// count their activities, and a missing activity in a trace (NaN, which the
// counts leave out) raises KeyError: nan.
namespace {

// The frame of an XES upload as pm4py's log skeleton groups it (rounds FY,
// GA): the present columns, the case groups (row positions) and, on pandas,
// the activity counts of the rows without a case id.
struct SkeletonFrame {
  std::optional<EventTable> materialized, storage;
  const EventTable* table = nullptr;
  bool polars = false;
  std::size_t case_at = 0, activity_at = 0;
  std::vector<std::vector<std::size_t>> groups;
  std::map<std::string, std::size_t> outside;
  // Round GZ: an activity column of other values than text holds Python
  // objects (xes_frame_activity.hpp); each row's label is str() of the first
  // object equal to its own (groups in order, then the rows without a case).
  std::optional<detail::XesFrameActivityColumn> typed;
  std::vector<std::string> labels;

  const EventAttribute* cell(std::size_t row, std::size_t at) const {
    const auto& values = table->rows[row];
    if (at >= values.size() || !values[at] || values[at]->is_null) return nullptr;
    return &*values[at];
  }
};

void type_skeleton_labels(SkeletonFrame& frame) {
  const auto& cells = frame.typed->cells;
  frame.labels.assign(cells.size(), std::string());
  std::map<std::string, std::string> first;
  // Round JF (observed black-box): pandas keys the model by the objects, so
  // classes printed alike (str '1' beside int 1) stay apart: a later class's
  // text takes trailing U+001F (pairs print it as pm4py does; activ_freq
  // keeps it, as a JSON object holds no two equal keys). Polars' copy of an
  // object column holds str() of each value: one class there.
  std::set<std::string> taken;
  const auto label = [&](std::size_t row) {
    if (cells[row].missing) return;
    const auto [it, added] = first.try_emplace(detail::xes_frame_activity_identity(cells[row]),
                                               detail::xes_frame_activity_label(cells[row]));
    if (added && !frame.polars)
      while (!taken.insert(it->second).second) it->second += '\x1f';
    frame.labels[row] = it->second;
  };
  std::vector<bool> seen(cells.size(), false);
  for (const auto& group : frame.groups)
    for (const auto row : group) {
      seen[row] = true;
      label(row);
    }
  for (std::size_t row = 0; row < cells.size(); ++row)
    if (!seen[row]) label(row);
}

// A date beside other values in a pandas object column is a
// datetime.datetime (read_xes), so numpy's TypeError names it so (round HW,
// as frame_case_groups' HR2 message).
std::vector<python::Group> groupby_object_dates(const std::vector<std::vector<python::Scalar>>& keys) {
  try {
    return python::groupby(keys);
  } catch (const python::TypeError& error) {
    bool date = false, other = false;
    for (const auto& key : keys)
      for (const auto& value : key) {
        if (value.kind == python::Scalar::Kind::kDate) date = true;
        else if (value.kind != python::Scalar::Kind::kFloat || !std::isnan(value.real)) other = true;
      }
    std::string message = error.what();
    if (date && other) {
      const std::string from = "'Timestamp'", to = "'datetime.datetime'";
      for (auto found = message.find(from); found != std::string::npos; found = message.find(from, found + to.size()))
        message.replace(found, from.size(), to);
    }
    throw python::TypeError(message);
  }
}

void read_skeleton_frame(const EventDataView& data, const LogSkeletonOptions& options, SkeletonFrame& frame,
                         bool typed_labels = true) {
  validate_activity_key(options.activity_key);
  validate_case_selector_key(options.case_id_key);
  frame.polars = data.kind() == EventDataKind::kLazyEventTable;
  const EventTable* source =
      frame.polars ? &frame.materialized.emplace(data.lazy_table()->materialize()) : data.table();
  frame.table = &detail::xes_frame_present_columns(*source, frame.storage, frame.polars);
  const auto& table = *frame.table;
  const auto column_of = [&](const std::string& name) -> std::optional<std::size_t> {
    const auto found = std::find(table.columns.begin(), table.columns.end(), name);
    if (found == table.columns.end()) return std::nullopt;
    return static_cast<std::size_t>(found - table.columns.begin());
  };
  const std::string case_key = options.case_id_key;
  const std::string activity_key = options.activity_key;
  if (frame.polars) {
    for (const auto& key : {case_key, activity_key})
      if (!column_of(key))
        throw std::invalid_argument(detail::polars_df_missing_column_error(key, table.columns, {"select", "group_by"}));
    // select(case, activity) of one column twice: DuplicateError, as the
    // transition system's (round HW, observed black-box).
    if (case_key == activity_key) {
      std::string listed = "DF [";
      for (std::size_t i = 0; i < table.columns.size() && i < 4; ++i)
        listed += (i ? ", " : "") + detail::polars_frame_quoted(table.columns[i]);
      if (table.columns.size() > 4) listed += ", ...";
      listed += "]; PROJECT */" + std::to_string(table.columns.size()) + " COLUMNS";
      throw std::invalid_argument(
          "projections contained duplicate output name '" + case_key +
          "'. It's possible that multiple expressions are returning the same default column name. If this is the "
          "case, try renaming the columns with `.alias(\"new_name\")` to avoid duplicate column names.\n\n"
          "Resolved plan until failure:\n\n\t---> FAILED HERE RESOLVING 'group_by' <---\n" + listed +
          "\n\nThis error occurred with the following context stack:\n\t[1] 'select'\n\t[2] 'group_by'\n");
    }
  } else {
    if (!column_of(case_key)) throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr(case_key));
    if (!column_of(activity_key))
      throw std::invalid_argument("KeyError: " + detail::frame_python_str_repr("Column not found: " + activity_key));
  }
  frame.case_at = *column_of(case_key);
  frame.activity_at = *column_of(activity_key);
  if (typed_labels) frame.typed = detail::xes_frame_activity_column(table, activity_key, frame.polars);
  if (frame.typed && ((!frame.typed->typed && !detail::xes_frame_activity_nan_only(frame.typed)) ||
                      frame.typed->cells.size() != table.rows.size()))
    frame.typed.reset();
  if (frame.polars) {
    // Round HW: the Polars copy's case cells (an object column holds str()
    // of each value, so True and "True" are one case; HR2's grouping).
    std::vector<EventTable::Row> case_rows;
    case_rows.reserve(table.rows.size());
    for (const auto& row : table.rows)
      case_rows.push_back({frame.case_at < row.size() ? row[frame.case_at] : SharedCell{}});
    auto copied = detail::diagnostics_records({case_key}, case_rows);
    detail::pandas_frame_records(copied);
    detail::polars_copy_records(copied);
    std::map<std::optional<std::string>, std::size_t> index;
    // Round IN (observed black-box): a float64 column (ints beside a gap,
    // past uint64 too once a None came first) keeps each int's float, so
    // 2**64 and 2**64 + 1 are one case.
    const bool float_cases = detail::frame_key_dtype(table, frame.case_at) == detail::FrameKeyDtype::kFloat64;
    for (std::size_t row = 0; row < table.rows.size(); ++row) {
      auto value = python::from_attribute(copied[row][0]);
      if (float_cases && !python::is_missing(value)) {
        const auto& source = table.rows[row];
        const auto at = frame.case_at;
        if (at < source.size() && source[at] && !source[at]->is_null)
          value = detail::frame_key_object(python::from_attribute(*source[at]), detail::FrameKeyDtype::kFloat64);
      }
      const auto [it, added] = index.emplace(
          python::is_missing(value) ? std::nullopt : std::optional<std::string>(python::identity(value)),
          frame.groups.size());
      if (added) frame.groups.emplace_back();
      frame.groups[it->second].push_back(row);
    }
    if (frame.typed) type_skeleton_labels(frame);
    return;
  }
  std::vector<std::vector<python::Scalar>> keys;
  keys.reserve(table.rows.size());
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    const auto* id = frame.cell(row, frame.case_at);
    keys.push_back({id ? python::from_attribute(*id) : python::real(std::numeric_limits<double>::quiet_NaN())});
  }
  // Round IE: an int of a float64 case column is its float (2**63 and
  // 2**63 + 1 one case).
  const auto case_dtype = detail::frame_key_dtype(table, frame.case_at);
  for (auto& key : keys) key[0] = detail::frame_key_object(key[0], case_dtype);
  for (auto& group : groupby_object_dates(keys)) frame.groups.push_back(std::move(group.rows));
  if (frame.typed) type_skeleton_labels(frame);
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    // A NaN case id is dropped by the groupby too (round HW).
    if (const auto* id = frame.cell(row, frame.case_at)) {
      const auto value = python::from_attribute(*id);
      if (!(value.kind == python::Scalar::Kind::kFloat && std::isnan(value.real))) continue;
    }
    if (frame.typed) {
      if (!frame.typed->cells[row].missing) ++frame.outside[frame.labels[row]];
    } else if (const auto* activity = frame.cell(row, frame.activity_at)) {
      ++frame.outside[activity->value];
    }
  }
}

// A case's activities: a missing one is None on Polars (with `null_labels`)
// and NaN on pandas, which the model's counts leave out (KeyError: nan).
void skeleton_frame_sequence(const SkeletonFrame& frame, const std::vector<std::size_t>& rows,
                             const LogSkeletonOptions& options, bool null_labels,
                             std::vector<const std::string*>& sequence) {
  sequence.clear();
  for (const auto row : rows) {
    if (frame.typed) {
      // Round GZ: pandas' KeyError names the missing object (None, nan or
      // NaT).
      const auto& cell = frame.typed->cells[row];
      if (!cell.missing) {
        sequence.push_back(&frame.labels[row]);
        continue;
      }
      if (!frame.polars)
        throw std::invalid_argument(std::string("KeyError: ") +
                                    (cell.nat ? "NaT" : cell.value.kind == python::Scalar::Kind::kNone ? "None" : "nan"));
    }
    const auto* activity = frame.typed ? nullptr : frame.cell(row, frame.activity_at);
    if (!activity) {
      if (!frame.polars) throw std::invalid_argument("KeyError: nan");
      if (null_labels) {
        sequence.push_back(&kLogSkeletonNullActivity);
        continue;
      }
      throw std::invalid_argument("log skeleton: event activity selector is missing or null: '" +
                                  options.activity_key + "'");
    }
    sequence.push_back(&activity->value);
  }
}

}  // namespace

// pm4py's log skeleton discovery on the frame of an XES upload (round FY,
// observed black-box). The traces come from a groupby over the case column
// (pandas: groupby(case)[activity], sorted cases, rows without a case id
// left out, KeyError for a missing case column, then "Column not found" for
// a missing activity column; Polars: select(case, activity).group_by(case,
// maintain_order=True), first-row order, the rows without a case id one
// case, a missing column failing the plan). The activity counts and the row
// count read the whole frame, so on pandas the rows without a case id still
// count their activities, and a missing activity in a trace (NaN, which the
// counts leave out) raises KeyError: nan.
LogSkeletonModel discover_log_skeleton_xes_frame(const EventDataView& data,
                                                 const LogSkeletonOptions& options, bool null_labels) {
  if (data.kind() != EventDataKind::kEventTable && data.kind() != EventDataKind::kLazyEventTable)
    return discover_log_skeleton(data, options);
  SkeletonFrame frame;
  read_skeleton_frame(data, options, frame);
  VariantCollector variants;
  std::vector<const std::string*> sequence;
  for (const auto& rows : frame.groups) {
    skeleton_frame_sequence(frame, rows, options, null_labels, sequence);
    variants.add(sequence);
  }
  if (frame.polars) return discover_from_variants(variants.finish(), options);
  for (const auto& [name, count] : frame.outside) variants.add_name(name);
  auto model = discover_from_variants(variants.finish(), options, &frame.outside, frame.table->rows.size());
  // Without a trace (every case id missing) pm4py's activ_freq counts none
  // (round HW); never_together still reads the frame's activities.
  if (frame.groups.empty()) model.activ_freq.clear();
  return model;
}

namespace detail {

std::optional<LogSkeletonFrameObjects> log_skeleton_xes_frame_objects(const EventDataView& data,
                                                                     const LogSkeletonOptions& options) {
  if (data.kind() != EventDataKind::kEventTable && data.kind() != EventDataKind::kLazyEventTable) return std::nullopt;
  SkeletonFrame frame;
  try {
    read_skeleton_frame(data, options, frame);
  } catch (const std::exception&) {
    return std::nullopt;
  }
  if (!frame.typed) return std::nullopt;
  LogSkeletonFrameObjects objects;
  for (const auto& rows : frame.groups) {
    auto& labels = objects.labels.emplace_back();
    auto& printed = objects.printed.emplace_back();
    for (const auto row : rows) {
      const auto& cell = frame.typed->cells[row];
      if (cell.missing) {
        labels.push_back(kLogSkeletonNullActivity);
        printed.push_back(kLogSkeletonNullActivity);
        continue;
      }
      labels.push_back(frame.labels[row]);
      printed.push_back(xes_frame_activity_label(cell));
    }
  }
  if (!frame.polars) {
    for (std::size_t row = 0; row < frame.typed->cells.size() && row < frame.labels.size(); ++row)
      if (!frame.typed->cells[row].missing)
        objects.row_first.try_emplace(frame.labels[row], xes_frame_activity_label(frame.typed->cells[row]));
    if (!frame.groups.empty())
      for (const auto row : frame.groups.front())
        if (!frame.typed->cells[row].missing)
          objects.first_case.try_emplace(frame.labels[row], xes_frame_activity_label(frame.typed->cells[row]));
  }
  return objects;
}

}  // namespace detail

LogSkeletonModel log_skeleton_xes_frame_texts(const EventDataView& data, const LogSkeletonOptions& options,
                                              LogSkeletonModel model) {
  if (data.kind() != EventDataKind::kEventTable && data.kind() != EventDataKind::kLazyEventTable) return model;
  SkeletonFrame frame;
  try {
    read_skeleton_frame(data, options, frame);
  } catch (const std::exception&) {
    return model;
  }
  if (!frame.typed) return model;
  // The session log names each activity by its text: the frame mined on
  // the texts (equal objects of distinct texts stay apart there).
  try {
    SkeletonFrame texts;
    read_skeleton_frame(data, options, texts, false);
    VariantCollector variants;
    std::vector<const std::string*> sequence;
    for (const auto& rows : texts.groups) {
      skeleton_frame_sequence(texts, rows, options, true, sequence);
      variants.add(sequence);
    }
    if (texts.polars) return discover_from_variants(variants.finish(), options);
    for (const auto& [name, count] : texts.outside) variants.add_name(name);
    auto shown = discover_from_variants(variants.finish(), options, &texts.outside, texts.table->rows.size());
    if (texts.groups.empty()) shown.activ_freq.clear();
    return shown;
  } catch (const OperationCancelled&) {
    throw;
  } catch (const std::exception&) {
  }
  std::map<std::string, std::string> text_of;
  for (std::size_t row = 0; row < frame.labels.size(); ++row) {
    if (frame.typed->cells[row].missing) continue;
    if (const auto* cell = frame.cell(row, frame.activity_at)) text_of.try_emplace(frame.labels[row], cell->value);
  }
  const auto rename = [&](std::string& label) {
    if (const auto found = text_of.find(label); found != text_of.end()) label = found->second;
  };
  for (auto* pairs : {&model.equivalence, &model.always_after, &model.always_before, &model.never_together,
                      &model.directly_follows})
    for (auto& pair : *pairs) {
      rename(pair.source);
      rename(pair.target);
    }
  std::map<std::string, std::vector<std::size_t>> frequencies;
  for (auto& [label, counts] : model.activ_freq) {
    auto name = label;
    rename(name);
    frequencies.emplace(std::move(name), std::move(counts));
  }
  model.activ_freq = std::move(frequencies);
  return model;
}

std::vector<std::size_t> log_skeleton_case_order(const EventDataView& data,
                                                 const LogSkeletonOptions& options) {
  if (data.kind() == EventDataKind::kEventLog) return case_id_order(*data.log());
  return case_id_order(event_data_log(data, options.activity_key, options.case_id_key));
}

LogSkeletonModel discover_log_skeleton(const LogSkeletonVariantList& input,
                                       const LogSkeletonOptions& options) {
  // The explicit variant-list entry point follows the source API contract:
  // each list entry contributes one trace and its count field is metadata only.
  // Duplicate entries therefore retain their multiplicity through the normal
  // variant aggregation, while an empty entry remains a real empty trace.
  validate_activity_key(options.activity_key);
  VariantCollector variants;
  std::vector<const std::string*> sequence;
  for (const auto& [activities, _count] : input) {
    sequence.clear();
    for (const auto& activity : activities) sequence.push_back(&activity);
    variants.add(sequence);
  }
  return discover_from_variants(variants.finish(), options);
}

namespace {

// A model prepared for checking many traces: labels interned (trace labels
// outside the model get ids as they appear), each pair family's expected
// pairs deduplicated in (source, target) order — the reference's filtered
// set — and the activity-frequency rules by id.
class SkeletonChecker {
 public:
  SkeletonChecker(const LogSkeletonModel& model, const LogSkeletonOptions& options)
      : options_(options) {
    const std::pair<const char*, const std::vector<LogSkeletonPair>*> families[] = {
        {"equivalence", &model.equivalence},
        {"always_after", &model.always_after},
        {"always_before", &model.always_before},
        {"never_together", &model.never_together},
        {"directly_follows", &model.directly_follows}};
    for (std::size_t f = 0; f < kPairFamilies; ++f) {
      families_[f].name = families[f].first;
      families_[f].considered = considered(options, families[f].first);
      if (!families_[f].considered) continue;
      const std::set<LogSkeletonPair> unique(families[f].second->begin(),
                                             families[f].second->end());
      for (const auto& pair : unique)
        families_[f].pairs.push_back({id(pair.source), id(pair.target), pair});
      // The pairs stand by source: a source's own are one after another.
      auto& [name, considered_family, pairs, of_source] = families_[f];
      of_source.assign(names_.size(), {0, 0});
      for (std::size_t first = 0, last = 0; first < pairs.size(); first = last) {
        const auto source = pairs[first].source;
        while (last < pairs.size() && pairs[last].source == source) ++last;
        of_source[source] = {first, last};
      }
    }
    activ_freq_considered_ = considered(options, "activ_freq");
    for (const auto& [activity, allowed] : model.activ_freq)
      activ_freq_.push_back({id(activity), &activity, &allowed});
    rule_of_.assign(names_.size(), nullptr);
    for (const auto& rule : activ_freq_) rule_of_[rule.activity] = rule.allowed;
  }

  // Sort the deviations as pm4py's Python list (round GA): a missing
  // activity (None) among the activity-frequency deviations beside a named
  // one raises TypeError.
  void python_null_order(bool enabled) { python_null_order_ = enabled; }
  // Round HH: each activity's Python type name ("" or "str" for a str) as
  // the trace's events hold it and as the model's keys hold it.
  void python_types(const std::map<std::string, std::string>* trace_types,
                    const std::map<std::string, std::string>* model_types,
                    const std::vector<std::string>* model_order) {
    trace_types_ = trace_types;
    model_types_ = model_types;
    model_order_ = model_order;
    python_null_order_ = true;
  }

  // The trace's labels as ids, interning labels the model does not name.
  void intern(const std::vector<const std::string*>& trace, std::vector<std::uint32_t>& ids) {
    ids.clear();
    for (const auto* name : trace) ids.push_back(id(*name));
  }

  LogSkeletonConformance check(const std::vector<std::uint32_t>& trace) {
    const std::size_t n = names_.size();
    if (counts_.size() < n) {
      counts_.resize(n, 0);
      first_.resize(n, 0);
      last_.resize(n, 0);
      rule_of_.resize(n, nullptr);
    }
    for (const auto a : present_) counts_[a] = 0;
    present_.clear();
    follows_.clear();
    for (std::size_t i = 0; i < trace.size(); ++i) {
      const auto a = trace[i];
      if (counts_[a]++ == 0) {
        present_.push_back(a);
        first_[a] = i;
      }
      last_[a] = i;
      if (i > 0) follows_.push_back((std::uint64_t(trace[i - 1]) << 32) | a);
    }
    std::sort(follows_.begin(), follows_.end());
    const auto in = [&](std::uint32_t a) { return counts_[a] != 0; };
    // Round OG: a rule counts where its first step happened, so only the
    // rules of the trace's own steps are looked at, not all of the model's (a
    // log of 1,000 different steps holds nearly a million: 10,000 cases took
    // 35 s). The deviations are put in order below.

    LogSkeletonConformance result;
    for (std::size_t f = 0; f < kPairFamilies; ++f) {
      const auto& family = families_[f];
      if (!family.considered) continue;
      for (const auto a : present_) {
        if (a >= family.of_source.size()) continue;
        const auto [first_pair, last_pair] = family.of_source[a];
        result.no_constr_total += last_pair - first_pair;
        for (std::size_t p = first_pair; p < last_pair; ++p) {
          const auto& expected = family.pairs[p];
          const auto b = expected.target;
          bool actual = false;
          switch (f) {
            case 0: actual = a != b && in(b) && counts_[a] == counts_[b]; break;
            case 1: actual = in(b) && first_[a] < last_[b]; break;
            case 2: actual = in(b) && last_[a] > first_[b]; break;
            case 3: actual = a != b && in(b); break;
            default:
              actual = std::binary_search(follows_.begin(), follows_.end(),
                                          (std::uint64_t(a) << 32) | b);
          }
          if (f == 3 ? actual : !actual) {
            ++result.no_dev_total;
            LogSkeletonDeviation deviation;
            deviation.constraint = family.name;
            deviation.relation = expected.pair;
            result.deviations.push_back(std::move(deviation));
          }
        }
      }
    }

    if (activ_freq_considered_) {
      std::size_t constraints = 0;
      // trace_skel.get_trace_info returns an activity-frequency Counter; its
      // iteration is over distinct activities, not every event occurrence.
      if (python_null_order_) first_seen_ = present_;
      std::sort(present_.begin(), present_.end(), [&](std::uint32_t left, std::uint32_t right) {
        return *names_[left] < *names_[right];
      });
      for (const auto activity : present_) {
        const auto observed = counts_[activity];
        ++constraints;
        const auto* allowed = rule_of_[activity];
        if (!allowed) {
          ++result.no_dev_total;
          LogSkeletonDeviation deviation;
          deviation.constraint = "activ_freq";
          deviation.activity = *names_[activity];
          // An unknown activity is reported as the absent (zero) model
          // frequency, rather than echoing its observed count.
          deviation.observed_frequency = 0;
          result.deviations.push_back(std::move(deviation));
        } else if (std::find(allowed->begin(), allowed->end(), observed) == allowed->end()) {
          ++result.no_dev_total;
          LogSkeletonDeviation deviation;
          deviation.constraint = "activ_freq";
          deviation.activity = *names_[activity];
          deviation.observed_frequency = observed;
          deviation.allowed_frequencies = *allowed;
          result.deviations.push_back(std::move(deviation));
        }
      }
      for (const auto& rule : activ_freq_) {
        const auto& allowed = *rule.allowed;
        if (!allowed.empty() && allowed.front() > 0 && !in(rule.activity)) {
          ++constraints;
          ++result.no_dev_total;
          LogSkeletonDeviation deviation;
          deviation.constraint = "activ_freq";
          deviation.activity = *rule.name;
          deviation.allowed_frequencies = allowed;
          result.deviations.push_back(std::move(deviation));
        }
      }
      result.no_constr_total += constraints;
      if (python_null_order_) raise_null_order(result);
    }
    std::sort(result.deviations.begin(), result.deviations.end(), [](const auto& a, const auto& b) {
      if (a.constraint != b.constraint) return a.constraint < b.constraint;
      if (a.relation.source != b.relation.source) return a.relation.source < b.relation.source;
      if (a.relation.target != b.relation.target) return a.relation.target < b.relation.target;
      return a.activity < b.activity;
    });
    result.dev_fitness = result.no_constr_total == 0
                             ? 1.0
                             : 1.0 - static_cast<double>(result.no_dev_total) /
                                       static_cast<double>(result.no_constr_total);
    result.is_fit = result.deviations.empty();
    return result;
  }

 private:
  static constexpr std::size_t kPairFamilies = 5;
  struct ExpectedPair {
    std::uint32_t source, target;
    LogSkeletonPair pair;
  };
  struct Family {
    const char* name = "";
    bool considered = false;
    std::vector<ExpectedPair> pairs;
    std::vector<std::pair<std::size_t, std::size_t>> of_source;  // by step: its first pair and the one after its last
  };
  struct FrequencyRule {
    std::uint32_t activity;
    const std::string* name;
    const std::vector<std::size_t>* allowed;
  };

  std::uint32_t id(const std::string& name) {
    const auto [it, added] = ids_.try_emplace(name, static_cast<std::uint32_t>(names_.size()));
    if (added) names_.push_back(&it->first);
    return it->second;
  }

  const LogSkeletonOptions& options_;
  std::unordered_map<std::string, std::uint32_t> ids_;
  std::vector<const std::string*> names_;
  Family families_[kPairFamilies];
  bool activ_freq_considered_ = false;
  bool python_null_order_ = false;
  std::vector<std::uint32_t> first_seen_;

  // pm4py sorts its deviation list with a (constraint, detail) key: one
  // entry per pair family that deviates (family order), then the activity
  // frequencies, the trace's activities in first-occurrence order before the
  // model's absent ones (model order; pm4py's own model order varies from
  // run to run). Two activity-frequency entries compare their activities,
  // and None beside a text raises TypeError for the first such pair that
  // CPython's list.sort meets. Round HH: an activity of another Python type
  // (python_types) compares as Python does: numbers (bool, int, float, NaN)
  // with numbers, dates with dates, text with text, None with nothing.
  void raise_null_order(const LogSkeletonConformance& result) const {
    struct Entry {
      std::string constraint;
      bool frequency = false;
      std::string type;  // Python type name
      int kind = 0;      // what it compares with: 0 text, 1 number, 2 date, -1 nothing
      std::string name;
    };
    const auto kind_of = [](const std::string& type) {
      if (type == "str") return 0;
      if (type == "int" || type == "float" || type == "bool") return 1;
      if (type == "Timestamp" || type == "NaTType" || type == "datetime.datetime") return 2;
      return -1;
    };
    const auto type_of = [&](const std::string& name, const std::map<std::string, std::string>* types) {
      if (name == kLogSkeletonNullActivity) return std::string("NoneType");
      if (types)
        if (const auto found = types->find(name); found != types->end() && !found->second.empty()) return found->second;
      return std::string("str");
    };
    std::vector<Entry> entries;
    for (std::size_t f = 0; f < kPairFamilies; ++f)
      if (std::any_of(result.deviations.begin(), result.deviations.end(),
                      [&](const auto& deviation) { return deviation.constraint == families_[f].name; }))
        entries.push_back({families_[f].name});
    std::set<int> kinds;
    const auto frequency = [&](const std::string& name, const std::map<std::string, std::string>* types) {
      auto type = type_of(name, types);
      const int kind = kind_of(type);
      kinds.insert(kind);
      entries.push_back({"activ_freq", true, std::move(type), kind, name});
    };
    for (const auto activity : first_seen_) {
      const auto* allowed = rule_of_[activity];
      if (!allowed || std::find(allowed->begin(), allowed->end(), counts_[activity]) == allowed->end())
        frequency(*names_[activity], trace_types_);
    }
    const auto absent = [&](const FrequencyRule& rule) {
      if (!rule.allowed->empty() && rule.allowed->front() > 0 && counts_[rule.activity] == 0)
        frequency(*rule.name, model_types_ ? model_types_ : trace_types_);
    };
    if (model_order_) {
      // The model's keys as its discovery met them (an EventLog's
      // first-occurrence order, round HH).
      for (const auto& label : *model_order_)
        for (const auto& rule : activ_freq_)
          if (*rule.name == label) absent(rule);
    } else {
      for (const auto& rule : activ_freq_) absent(rule);
    }
    if (kinds.size() < 2) return;
    // A number's value from its label (str() of the object; trailing \x1f
    // tell apart values printed alike).
    const auto number = [](std::string label) {
      while (!label.empty() && label.back() == '\x1f') label.pop_back();
      if (label == "True") return python::boolean(true);
      if (label == "False") return python::boolean(false);
      if (auto integer = python::integer_literal(label)) return *integer;
      return python::real(std::strtod(label.c_str(), nullptr));
    };
    auto less = [&](const Entry& a, const Entry& b) {
      if (a.constraint != b.constraint) return a.constraint < b.constraint;
      if (a.kind != b.kind || a.kind < 0)
        throw std::invalid_argument("TypeError: '<' not supported between instances of '" + a.type + "' and '" +
                                    b.type + "'");
      if (a.kind == 1) return python::compare(number(a.name), number(b.name)) < 0;
      // NaT orders with no date.
      if (a.kind == 2 && (a.type == "NaTType" || b.type == "NaTType")) return false;
      return a.name < b.name;
    };
    detail::python_list_sort(entries, less);
  }
  const std::map<std::string, std::string>* trace_types_ = nullptr;
  const std::map<std::string, std::string>* model_types_ = nullptr;
  const std::vector<std::string>* model_order_ = nullptr;
  std::vector<FrequencyRule> activ_freq_;
  std::vector<const std::vector<std::size_t>*> rule_of_;
  std::vector<std::size_t> counts_, first_, last_;
  std::vector<std::uint32_t> present_;
  std::vector<std::uint64_t> follows_;
};

}  // namespace

LogSkeletonConformance check_log_skeleton_conformance(
    const std::vector<std::string>& trace, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  SkeletonChecker checker(model, options);
  std::vector<const std::string*> labels;
  labels.reserve(trace.size());
  for (const auto& activity : trace) labels.push_back(&activity);
  std::vector<std::uint32_t> ids;
  checker.intern(labels, ids);
  return checker.check(ids);
}

LogSkeletonConformance check_log_skeleton_conformance(
    const Trace& trace, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  return check_log_skeleton_conformance(
      activities_of(trace, options.activity_key), model, options);
}

namespace {

std::vector<LogSkeletonConformance> check_log_skeleton_conformance_impl(
    const EventLog& log, const LogSkeletonModel& model, const LogSkeletonOptions& options,
    const std::map<std::string, std::string>* trace_types, const std::map<std::string, std::string>* model_types,
    const std::vector<std::string>* model_order) {
  validate_activity_key(options.activity_key);
  // A trace's result depends only on its activity sequence, so each distinct
  // sequence (variant) is checked once; the traces' copies, strings and
  // all, are then made in parts side by side (round NB).
  std::vector<LogSkeletonConformance> distinct;
  std::vector<std::size_t> of_trace;
  of_trace.reserve(log.traces.size());
  SkeletonChecker checker(model, options);
  if (trace_types || model_types) checker.python_types(trace_types, model_types, model_order);
  std::unordered_map<std::vector<std::uint32_t>, std::size_t, IdSequenceHash> checked;
  std::vector<const std::string*> labels;
  std::vector<std::uint32_t> ids;
  const auto reads = minera::detail::log_reads(log);
  const bool ways_read = reads && reads->selects_plain_activities(options.activity_key);
  if (ways_read) {
    distinct.reserve(reads->variants().size());
    for (const auto& way : reads->variants()) {
      read_labels(*reads, way, labels);
      checker.intern(labels, ids);
      distinct.push_back(checker.check(ids));
    }
    of_trace.assign(reads->variant_of().begin(), reads->variant_of().end());
  }
  for (std::size_t t = 0; !ways_read && t < log.traces.size(); ++t) {
    selected_activities(log.traces[t], options.activity_key, labels);
    checker.intern(labels, ids);
    const auto [found, added] = checked.try_emplace(ids, distinct.size());
    if (added) distinct.push_back(checker.check(ids));
    of_trace.push_back(found->second);
  }
  std::vector<LogSkeletonConformance> result(of_trace.size());
  minera::detail::in_parallel_parts(of_trace.size(), 10'000, [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end; ++t) result[t] = distinct[of_trace[t]];
  });
  return result;
}

}  // namespace

std::vector<LogSkeletonConformance> check_log_skeleton_conformance(
    const EventLog& log, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  return check_log_skeleton_conformance_impl(log, model, options, nullptr, nullptr, nullptr);
}

std::vector<LogSkeletonConformance> detail::check_log_skeleton_conformance_typed(
    const EventLog& log, const LogSkeletonModel& model, const LogSkeletonOptions& options,
    const std::map<std::string, std::string>& trace_types, const std::map<std::string, std::string>& model_types,
    const std::vector<std::string>& model_order) {
  return check_log_skeleton_conformance_impl(log, model, options, &trace_types, &model_types, &model_order);
}

std::vector<LogSkeletonConformance> detail::check_log_skeleton_conformance_text_model(
    const LogSkeletonTypedTraces& traces, const LogSkeletonModel& model, const LogSkeletonOptions& options) {
  std::set<std::string> used;
  std::map<std::string, std::string> model_types;
  std::vector<std::string> model_order;
  for (const auto* relation : {&model.equivalence, &model.always_after, &model.always_before,
                               &model.never_together, &model.directly_follows})
    for (const auto& pair : *relation) {
      used.insert(pair.source);
      used.insert(pair.target);
      model_types[pair.source] = model_types[pair.target] = "str";
    }
  for (const auto& [activity, counts] : model.activ_freq) {
    (void)counts;
    used.insert(activity);
    model_types[activity] = "str";
    model_order.push_back(activity);
  }
  for (std::size_t t = 0; t < traces.labels.size(); ++t)
    for (std::size_t e = 0; e < traces.labels[t].size(); ++e)
      if (traces.types[t][e].empty() || traces.types[t][e] == "str") used.insert(traces.printed[t][e]);
  // A str object is its text; any other object a label no text names.
  std::map<std::string, std::string> renamed, shown, trace_types;
  EventLog log;
  log.traces.reserve(traces.labels.size());
  for (std::size_t t = 0; t < traces.labels.size(); ++t) {
    auto& trace = log.traces.emplace_back();
    trace.case_id = std::to_string(t);
    trace.case_id_state = FirstClassAttributeState::kPresent;
    for (std::size_t e = 0; e < traces.labels[t].size(); ++e) {
      std::string label;
      if (traces.types[t][e].empty() || traces.types[t][e] == "str") {
        label = traces.printed[t][e];
      } else {
        const auto [it, added] = renamed.try_emplace(traces.labels[t][e]);
        if (added) {
          it->second = traces.labels[t][e];
          while (used.contains(it->second)) it->second += '\x1f';
          used.insert(it->second);
          auto text = traces.labels[t][e];
          while (!text.empty() && text.back() == '\x1f') text.pop_back();
          shown[it->second] = text;
        }
        label = it->second;
      }
      trace_types.try_emplace(label, traces.types[t][e]);
      Event event;
      event.case_id = trace.case_id;
      event.activity = label;
      event.activity_state = FirstClassAttributeState::kPresent;
      event.input_order = trace.events.size();
      trace.events.push_back(std::move(event));
    }
  }
  auto keyed = options;
  keyed.activity_key = "concept:name";
  auto result = check_log_skeleton_conformance_impl(log, model, keyed, &trace_types, &model_types, &model_order);
  const auto show = [&](std::string& label) {
    if (const auto found = shown.find(label); found != shown.end()) label = found->second;
  };
  // An activity the model lacks is named by its first object in the first
  // trace of the same variant (pm4py checks each variant once, keyed by the
  // tuple of objects first met: -0.0 where that trace meets it before 0.0).
  std::map<std::vector<std::string>, std::size_t> variant_first;
  for (std::size_t t = 0; t < result.size(); ++t) {
    std::map<std::string, std::string> own;
    if (t < log.traces.size()) {
      std::vector<std::string> variant;
      for (const auto& event : log.traces[t].events) variant.push_back(event.activity);
      const auto first = variant_first.try_emplace(std::move(variant), t).first->second;
      for (std::size_t e = 0; e < log.traces[first].events.size(); ++e)
        own.try_emplace(log.traces[first].events[e].activity, traces.printed[first][e]);
    }
    for (auto& deviation : result[t].deviations) {
      if (shown.contains(deviation.activity))
        if (const auto found = own.find(deviation.activity); found != own.end()) {
          deviation.activity = found->second;
          continue;
        }
      show(deviation.activity);
      show(deviation.relation.source);
      show(deviation.relation.target);
    }
  }
  return result;
}

void detail::log_skeleton_frame_check(const EventDataView& data, const LogSkeletonOptions& options) {
  if (data.kind() != EventDataKind::kEventTable && data.kind() != EventDataKind::kLazyEventTable) return;
  SkeletonFrame frame;
  read_skeleton_frame(data, options, frame, false);
}

std::optional<detail::LogSkeletonTypedTraces> detail::log_skeleton_frame_typed_traces(
    const EventDataView& data, const LogSkeletonOptions& options) {
  if (data.kind() != EventDataKind::kEventTable && data.kind() != EventDataKind::kLazyEventTable) return std::nullopt;
  SkeletonFrame frame;
  try {
    read_skeleton_frame(data, options, frame, false);
  } catch (const std::exception&) {
    return std::nullopt;
  }
  const auto column = detail::xes_frame_activity_column(*frame.table, options.activity_key, frame.polars);
  if (!column || column->cells.size() != frame.table->rows.size()) return std::nullopt;
  const bool gaps = std::any_of(column->cells.begin(), column->cells.end(), [](const auto& cell) { return cell.missing; });
  if (!column->typed && !gaps) return std::nullopt;
  LogSkeletonTypedTraces traces;
  // A pandas float64 column's gaps are fresh NaN objects, one class each
  // (a Counter key apiece); labels printed alike get trailing U+001F.
  const bool fresh_nan = !frame.polars && (column->dtype == XesFrameDtype::kFloat || column->dtype == XesFrameDtype::kNaNFloat);
  std::map<std::string, std::string> first;
  std::set<std::string> taken;
  for (const auto& rows : frame.groups) {
    auto& labels = traces.labels.emplace_back();
    auto& types = traces.types.emplace_back();
    auto& printed = traces.printed.emplace_back();
    traces.first_rows.push_back(rows.empty() ? 0 : *std::min_element(rows.begin(), rows.end()));
    for (const auto row : rows) {
      const auto& cell = column->cells[row];
      const auto text = detail::xes_frame_activity_label(cell);
      auto identity = detail::xes_frame_activity_identity(cell);
      if (fresh_nan && cell.missing && !cell.nat) identity = "nan#" + std::to_string(row);
      const auto [it, added] = first.try_emplace(identity, text);
      if (added) {
        while (!taken.insert(it->second).second) it->second += '\x1f';
      }
      labels.push_back(it->second);
      types.push_back(cell.type);
      printed.push_back(text);
    }
  }
  return traces;
}

std::vector<LogSkeletonConformance> detail::check_log_skeleton_conformance_frame_keyed(
    const EventDataView& data, const LogSkeletonModel& model, const LogSkeletonOptions& model_options,
    const LogSkeletonOptions& options) {
  if (data.kind() != EventDataKind::kEventTable && data.kind() != EventDataKind::kLazyEventTable)
    return check_log_skeleton_conformance(data, model, options);
  // The model's objects: each class of the discovery's column named as the
  // discovery names it (its first object in groupby order, then the rows
  // without a case).
  SkeletonFrame mined;
  read_skeleton_frame(data, model_options, mined);
  const bool polars = mined.polars;
  const auto model_column = detail::xes_frame_activity_column(*mined.table, model_options.activity_key, polars);
  if (!model_column || model_column->cells.size() != mined.table->rows.size())
    return check_log_skeleton_conformance(data, model, options);
  std::map<std::string, std::string> label_of, model_types;
  std::vector<std::string> model_order;
  std::set<std::string> used;
  const auto add_model = [&](std::size_t row) {
    const auto& cell = model_column->cells[row];
    std::string label;
    if (cell.missing) {
      if (!polars) return;  // a NaN is no key of the model
      label = kLogSkeletonNullActivity;
    } else {
      label = mined.typed ? mined.labels[row] : detail::xes_frame_activity_label(cell);
    }
    const auto identity = cell.missing ? std::string("None") : detail::xes_frame_activity_identity(cell);
    if (label_of.try_emplace(identity, label).second) {
      model_types.try_emplace(label, cell.missing ? std::string("NoneType") : cell.type);
      model_order.push_back(label);
      used.insert(label);
    }
  };
  {
    std::vector<bool> seen(mined.table->rows.size(), false);
    for (const auto& rows : mined.groups)
      for (const auto row : rows) {
        seen[row] = true;
        add_model(row);
      }
    if (!polars)
      for (std::size_t row = 0; row < seen.size(); ++row)
        if (!seen[row]) add_model(row);
  }
  // The checked column's cases.
  SkeletonFrame checked;
  read_skeleton_frame(data, options, checked, false);
  const auto column = detail::xes_frame_activity_column(*checked.table, options.activity_key, polars);
  if (!column || column->cells.size() != checked.table->rows.size())
    return check_log_skeleton_conformance(data, model, options);
  const bool fresh_nan =
      !polars && (column->dtype == XesFrameDtype::kFloat || column->dtype == XesFrameDtype::kNaNFloat);
  std::map<std::string, std::string> fresh, shown, trace_types;
  EventLog log;
  log.traces.reserve(checked.groups.size());
  for (const auto& rows : checked.groups) {
    auto& trace = log.traces.emplace_back();
    trace.case_id = std::to_string(log.traces.size() - 1);
    trace.case_id_state = FirstClassAttributeState::kPresent;
    for (const auto row : rows) {
      const auto& cell = column->cells[row];
      std::string label, type = cell.type;
      if (cell.missing && polars) {
        label = kLogSkeletonNullActivity;
        type = "NoneType";
        if (!label_of.contains("None")) used.insert(label);
      } else {
        auto identity = detail::xes_frame_activity_identity(cell);
        if (cell.missing && !cell.nat && fresh_nan) identity = "nan#" + std::to_string(row);
        const bool nan = cell.missing && !cell.nat && cell.value.kind == python::Scalar::Kind::kFloat;
        const auto found = nan ? label_of.end() : label_of.find(identity);
        if (found != label_of.end()) {
          label = found->second;
        } else {
          const auto [it, added] = fresh.try_emplace(identity);
          if (added) {
            const auto text = detail::xes_frame_activity_label(cell);
            it->second = text;
            while (used.contains(it->second)) it->second += '\x1f';
            used.insert(it->second);
            shown[it->second] = text;
          }
          label = it->second;
        }
      }
      trace_types.try_emplace(label, type);
      Event event;
      event.case_id = trace.case_id;
      event.activity = label;
      event.activity_state = FirstClassAttributeState::kPresent;
      event.input_order = trace.events.size();
      trace.events.push_back(std::move(event));
    }
  }
  auto keyed = options;
  keyed.activity_key = "concept:name";
  auto result = check_log_skeleton_conformance_impl(log, model, keyed, &trace_types, &model_types, &model_order);
  const auto show = [&](std::string& label) {
    if (const auto found = shown.find(label); found != shown.end()) label = found->second;
  };
  // An activity the model lacks is named by its own object in the first
  // trace of the same variant (pm4py checks each tuple of objects once:
  // -0.0 where that trace meets it before 0.0), as the text model's check.
  std::map<std::vector<std::string>, std::size_t> variant_first;
  for (std::size_t t = 0; t < result.size() && t < log.traces.size(); ++t) {
    std::vector<std::string> variant;
    for (const auto& event : log.traces[t].events) variant.push_back(event.activity);
    const auto first = variant_first.try_emplace(std::move(variant), t).first->second;
    std::map<std::string, std::string> own;
    const auto& rows = checked.groups[first];
    for (std::size_t e = 0; e < rows.size() && e < log.traces[first].events.size(); ++e)
      own.try_emplace(log.traces[first].events[e].activity, detail::xes_frame_activity_label(column->cells[rows[e]]));
    for (auto& deviation : result[t].deviations) {
      if (shown.contains(deviation.activity))
        if (const auto found = own.find(deviation.activity); found != own.end()) {
          deviation.activity = found->second;
          continue;
        }
      show(deviation.activity);
      show(deviation.relation.source);
      show(deviation.relation.target);
    }
  }
  return result;
}

std::vector<LogSkeletonConformance> check_log_skeleton_conformance(
    const EventStream& stream, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  return check_log_skeleton_conformance(
      event_data_log(EventDataView(stream), options.activity_key,
                     options.case_id_key),
      model,
      options);
}

std::vector<LogSkeletonConformance> check_log_skeleton_conformance(
    const EventTable& table, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  return check_log_skeleton_conformance(
      event_data_log(EventDataView(table), options.activity_key,
                     options.case_id_key),
      model,
      options);
}

std::vector<LogSkeletonConformance> check_log_skeleton_conformance(
    const LazyEventTable& table, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  return check_log_skeleton_conformance(
      event_data_log(EventDataView(table), options.activity_key,
                     options.case_id_key),
      model,
      options);
}

std::vector<LogSkeletonConformance> check_log_skeleton_conformance(
    const EventDataView& data, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  if (data.kind() == EventDataKind::kEventLog)
    return check_log_skeleton_conformance(*data.log(), model, options);
  return check_log_skeleton_conformance(
      event_data_log(data, options.activity_key, options.case_id_key), model,
      options);
}

std::vector<LogSkeletonConformance> check_log_skeleton_conformance_xes_frame(
    const EventDataView& data, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  if (data.kind() != EventDataKind::kEventTable && data.kind() != EventDataKind::kLazyEventTable)
    return check_log_skeleton_conformance(data, model, options);
  SkeletonFrame frame;
  read_skeleton_frame(data, options, frame);
  SkeletonChecker checker(model, options);
  checker.python_null_order(frame.polars);
  std::vector<LogSkeletonConformance> result;
  result.reserve(frame.groups.size());
  std::unordered_map<std::vector<std::uint32_t>, std::size_t, IdSequenceHash> checked;
  std::vector<const std::string*> labels;
  std::vector<std::uint32_t> ids;
  for (const auto& rows : frame.groups) {
    skeleton_frame_sequence(frame, rows, options, true, labels);
    checker.intern(labels, ids);
    const auto found = checked.find(ids);
    if (found != checked.end()) {
      result.push_back(result[found->second]);
      continue;
    }
    result.push_back(checker.check(ids));
    checked.emplace(ids, result.size() - 1);
  }
  return result;
}

LogSkeletonVariantConformance check_log_skeleton_conformance(
    const LogSkeletonVariantList& variants, const LogSkeletonModel& model,
    const LogSkeletonOptions& options) {
  validate_activity_key(options.activity_key);
  LogSkeletonVariantConformance result;
  SkeletonChecker checker(model, options);
  std::vector<const std::string*> labels;
  std::vector<std::uint32_t> ids;
  for (const auto& [activities, _count] : variants) {
    labels.clear();
    for (const auto& activity : activities) labels.push_back(&activity);
    checker.intern(labels, ids);
    result[activities] = checker.check(ids);
  }
  return result;
}

namespace {

void validate_case_id_key(std::string_view key, std::string_view context) {
  if (key.empty() ||
      std::all_of(key.begin(), key.end(), [](char value) {
        return std::isspace(static_cast<unsigned char>(value)) != 0;
      }))
    throw std::invalid_argument(std::string(context) +
                                ": case-id selector must not be blank");
}

EventAttribute integer_cell(std::string key, std::int64_t value) {
  EventAttribute result{std::move(key), std::to_string(value),
                        AttributeKind::kInt};
  result.typed_value = value;
  return result;
}

std::int64_t diagnostic_count(std::size_t value) {
  if (value > static_cast<std::size_t>(
                  std::numeric_limits<std::int64_t>::max()))
    throw std::overflow_error(
        "log skeleton diagnostics: count exceeds the int64 table range");
  return static_cast<std::int64_t>(value);
}

EventAttribute floating_cell(std::string key, double value) {
  if (!std::isfinite(value))
    throw std::invalid_argument(
        "log skeleton diagnostics: result fitness must be finite");
  std::ostringstream formatted;
  formatted << std::setprecision(std::numeric_limits<double>::max_digits10)
            << value;
  EventAttribute result{std::move(key), formatted.str(), AttributeKind::kFloat};
  result.typed_value = value;
  return result;
}

// pm4py's get_diagnostics_dataframe (round HR, pandas_diagnostics_frame.hpp):
// the case ids of the converted log's traces, the frame's case_id column in
// pandas' dtype.
EventTable make_diagnostics_table(
    std::vector<EventAttribute> case_ids, const std::vector<LogSkeletonConformance>& results,
    const LogSkeletonDiagnosticsOptions& options) {
  detail::pandas_diagnostics_case_column(case_ids);
  EventTable table;
  // The reference builds its frame from the result rows, so an empty log
  // gives a frame without columns.
  if (!case_ids.empty())
    table.columns = {"case_id", "no_dev_total", "no_constr_total",
                     "dev_fitness"};
  table.rows.reserve(case_ids.size());
  for (std::size_t index = 0; index < case_ids.size() && index < results.size(); ++index) {
    auto case_cell = std::move(case_ids[index]);
    case_cell.key = "case_id";
    case_cell.first_class_role = FirstClassAttributeRole::kCaseId;
    case_cell.first_class_state = FirstClassAttributeState::kPresent;
    case_cell.first_class_source_key = options.case_id_key.value_or("concept:name");
    const auto& result = results[index];
    table.rows.push_back({std::move(case_cell),
                          integer_cell("no_dev_total",
                                       diagnostic_count(result.no_dev_total)),
                          integer_cell("no_constr_total",
                                       diagnostic_count(
                                           result.no_constr_total)),
                          floating_cell("dev_fitness", result.dev_fitness)});
  }
  table.validate();
  return table;
}

std::vector<EventAttribute> diagnostics_case_ids(const EventDataView& data, std::size_t results,
                                                 const LogSkeletonDiagnosticsOptions& options) {
  if (options.case_id_key) validate_case_id_key(*options.case_id_key, "log skeleton diagnostics");
  return detail::diagnostics_view_case_ids(data, results, options.case_id_key, &options.record_traces);
}

}  // namespace

EventTable log_skeleton_conformance_diagnostics(
    const EventLog& log, const std::vector<LogSkeletonConformance>& results,
    const LogSkeletonDiagnosticsOptions& options) {
  return make_diagnostics_table(diagnostics_case_ids(EventDataView(log), results.size(), options), results, options);
}

EventTable log_skeleton_conformance_diagnostics(
    const EventStream& stream,
    const std::vector<LogSkeletonConformance>& results,
    const LogSkeletonDiagnosticsOptions& options) {
  return make_diagnostics_table(diagnostics_case_ids(EventDataView(stream), results.size(), options), results, options);
}

EventTable log_skeleton_conformance_diagnostics(
    const EventTable& table,
    const std::vector<LogSkeletonConformance>& results,
    const LogSkeletonDiagnosticsOptions& options) {
  return make_diagnostics_table(diagnostics_case_ids(EventDataView(table), results.size(), options), results, options);
}

EventTable log_skeleton_conformance_diagnostics(
    const LazyEventTable& table,
    const std::vector<LogSkeletonConformance>& results,
    const LogSkeletonDiagnosticsOptions& options) {
  return make_diagnostics_table(diagnostics_case_ids(EventDataView(table), results.size(), options), results, options);
}

EventTable log_skeleton_conformance_diagnostics(
    const EventDataView& data,
    const std::vector<LogSkeletonConformance>& results,
    const LogSkeletonDiagnosticsOptions& options) {
  return make_diagnostics_table(diagnostics_case_ids(data, results.size(), options), results, options);
}

}  // namespace minera
