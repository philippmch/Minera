#include "minera/correlation_miner.hpp"
#include "minera/activity_alias.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <optional>
#include <queue>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

#include "minera/directly_follows_graph.hpp"
#include "minera/timestamp.hpp"
#include "correlation_key_objects.hpp"
#include "exact_mean.hpp"
#include "frame_times.hpp"
#include "python_object_set.hpp"
#include "python_scalar.hpp"
#include "scipy_lsap.hpp"

namespace minera {
namespace {

constexpr double kMissingCost = 100000000000.0;
constexpr double kComparisonTolerance = 1.0e-12;

// An instant as (seconds, nanoseconds) since the epoch.
using ExactInstant = std::pair<std::int64_t, std::int64_t>;

struct PreparedEvent {
  std::string activity;
  double start = 0.0;
  double complete = 0.0;
  std::size_t input_index = 0;
  // pm4py sorts the frame's own timestamps, which keep a CSV upload's
  // nanoseconds; the instants it then compares and subtracts are the
  // microsecond-rounded floats above (round FT, observed black-box).
  ExactInstant start_exact{0, 0};
  ExactInstant complete_exact{0, 0};
};

using PreparedEvents = std::vector<PreparedEvent>;
using GroupedEvents = std::map<std::string, PreparedEvents>;

struct PreparedInput {
  PreparedEvents raw_flat;
  std::vector<PreparedEvents> traces;
};

enum class SelectorRole {
  kActivity,
  kTimestamp,
  kResource,
  kLifecycle,
  kCaseId,
};

std::string require_selector(std::string_view selector,
                             std::string_view description) {
  if (selector.empty() ||
      selector.find_first_not_of(" \t\r\n") == std::string_view::npos) {
    throw std::invalid_argument("correlation miner " + std::string(description) +
                                " selector must not be blank");
  }
  return std::string(selector);
}

bool is_alias(SelectorRole role, std::string_view selector) {
  switch (role) {
    case SelectorRole::kActivity:
      return selector == "concept:name" || activity_alias_key(selector);
    case SelectorRole::kTimestamp:
      return selector == "time:timestamp" || selector == "timestamp";
    case SelectorRole::kResource:
      return selector == "org:resource" || selector == "resource";
    case SelectorRole::kLifecycle:
      return selector == "lifecycle:transition" || selector == "lifecycle";
    case SelectorRole::kCaseId:
      return selector == "case:concept:name" || selector == "case_id" ||
             selector == "case:id" || selector == "case";
  }
  return false;
}

std::vector<std::string_view> aliases(SelectorRole role) {
  switch (role) {
    case SelectorRole::kActivity:
      return {"concept:name", "activity"};
    case SelectorRole::kTimestamp:
      return {"time:timestamp", "timestamp"};
    case SelectorRole::kResource:
      return {"org:resource", "resource"};
    case SelectorRole::kLifecycle:
      return {"lifecycle:transition", "lifecycle"};
    case SelectorRole::kCaseId:
      return {"case:concept:name", "case_id", "case:id", "case"};
  }
  return {};
}

bool role_matches(const EventAttribute& field, SelectorRole role) {
  switch (role) {
    case SelectorRole::kActivity:
      return field.first_class_role == FirstClassAttributeRole::kActivity;
    case SelectorRole::kTimestamp:
      return field.first_class_role == FirstClassAttributeRole::kTimestamp;
    case SelectorRole::kResource:
      return field.first_class_role == FirstClassAttributeRole::kResource;
    case SelectorRole::kLifecycle:
      return field.first_class_role == FirstClassAttributeRole::kLifecycle;
    case SelectorRole::kCaseId:
      return field.first_class_role == FirstClassAttributeRole::kCaseId;
  }
  return false;
}

const EventAttribute* role_field(const std::vector<EventAttribute>& fields,
                                 SelectorRole role) {
  const auto found = std::find_if(
      fields.begin(), fields.end(),
      [&](const auto& field) { return role_matches(field, role); });
  return found == fields.end() ? nullptr : &*found;
}

const EventAttribute* source_field(const std::vector<EventAttribute>& fields,
                                   std::string_view selector,
                                   SelectorRole role) {
  const auto found = std::find_if(
      fields.begin(), fields.end(), [&](const auto& field) {
        return role_matches(field, role) &&
               field.first_class_source_key == selector;
      });
  return found == fields.end() ? nullptr : &*found;
}

const EventAttribute* exact_field(const std::vector<EventAttribute>& fields,
                                  std::string_view selector) {
  const auto found = std::find_if(
      fields.begin(), fields.end(),
      [&](const auto& field) { return field.key == selector; });
  return found == fields.end() ? nullptr : &*found;
}

const EventAttribute* select_flat_field(const std::vector<EventAttribute>& fields,
                                        std::string_view selector,
                                        SelectorRole role) {
  if (selector.empty()) return nullptr;

  // An attached source spelling identifies the selected first-class cell.
  if (const auto* selected = source_field(fields, selector, role))
    return selected;

  // A configured flat selector names an exact column before it acts as an
  // alias for another projection.
  if (const auto* selected = exact_field(fields, selector)) return selected;

  const auto projected_alias = [&](SelectorRole projected_role) {
    if (const auto* selected = source_field(fields, selector, projected_role))
      return selected;
    if (!is_alias(projected_role, selector))
      return static_cast<const EventAttribute*>(nullptr);
    if (const auto* selected = role_field(fields, projected_role))
      return selected;
    for (const auto alias : aliases(projected_role)) {
      if (const auto* selected = exact_field(fields, alias)) return selected;
    }
    return static_cast<const EventAttribute*>(nullptr);
  };

  if (const auto* selected = projected_alias(role)) return selected;
  if (role == SelectorRole::kActivity) {
    for (const auto projected_role :
         {SelectorRole::kTimestamp, SelectorRole::kResource,
          SelectorRole::kLifecycle, SelectorRole::kCaseId}) {
      if (const auto* selected = projected_alias(projected_role))
        return selected;
    }
  }
  return nullptr;
}

const EventAttribute* event_attribute(const Event& event,
                                      std::string_view selector) {
  const auto found = std::find_if(
      event.attributes.begin(), event.attributes.end(),
      [&](const auto& field) { return field.key == selector; });
  return found == event.attributes.end() ? nullptr : &*found;
}

std::string require_value(const EventAttribute* field,
                          std::string_view description,
                          std::string_view selector) {
  if (field == nullptr || field->is_null ||
      field->first_class_state == FirstClassAttributeState::kNull) {
    throw std::invalid_argument("correlation miner " + std::string(description) +
                                " selector '" + std::string(selector) +
                                "' is missing or null");
  }
  if (field->value.empty() ||
      field->value.find_first_not_of(" \t\r\n") == std::string::npos) {
    throw std::invalid_argument("correlation miner " + std::string(description) +
                                " selector '" + std::string(selector) +
                                "' is blank");
  }
  return field->value;
}

std::string require_case_value(const EventAttribute* field,
                               std::string_view selector) {
  if (field == nullptr || field->is_null ||
      field->first_class_state == FirstClassAttributeState::kNull) {
    throw std::invalid_argument("correlation miner case-id selector '" +
                                std::string(selector) +
                                "' is missing or null");
  }
  return field->value;
}

std::optional<std::string> first_class_value(
    std::string_view value, FirstClassAttributeState state,
    const std::optional<EventAttribute>& metadata,
    std::string_view selector, std::string_view description) {
  if (state == FirstClassAttributeState::kNull)
    throw std::invalid_argument("correlation miner " + std::string(description) +
                                " selector '" + std::string(selector) +
                                "' is null");
  if (state != FirstClassAttributeState::kMissing || !value.empty()) {
    if (value.empty() ||
        value.find_first_not_of(" \t\r\n") == std::string_view::npos)
      throw std::invalid_argument("correlation miner " +
                                  std::string(description) + " selector '" +
                                  std::string(selector) + "' is blank");
    return std::string(value);
  }
  if (metadata && !metadata->is_null && !metadata->value.empty() &&
      metadata->value.find_first_not_of(" \t\r\n") != std::string_view::npos)
    return metadata->value;
  return std::nullopt;
}

std::string selected_event_value(const Event& event, std::string_view selector,
                                 SelectorRole role,
                                 std::string_view description) {
  const auto canonical = is_alias(role, selector);
  const auto* exact = event_attribute(event, selector);
  const auto source_matches = [&](std::string_view source) {
    return !source.empty() && source == selector;
  };
  if (role == SelectorRole::kActivity &&
      (source_matches(event.activity_source_key) ||
       (canonical && exact == nullptr))) {
    if (const auto value = first_class_value(
            event.activity, event.activity_state, event.activity_attribute,
            selector, description))
      return *value;
  }
  if (role == SelectorRole::kTimestamp &&
      (source_matches(event.timestamp_source_key) ||
       (canonical && exact == nullptr))) {
    if (const auto value = first_class_value(
            event.timestamp, event.timestamp_state, event.timestamp_attribute,
            selector, description))
      return *value;
  }
  if (role == SelectorRole::kCaseId &&
      (source_matches(event.case_id_source_key) ||
       (canonical && exact == nullptr))) {
    if (const auto value = first_class_value(
            event.case_id, event.case_id_state, std::nullopt, selector,
            description))
      return *value;
  }

  // Retained first-class metadata represents the requested projection even
  // when a transformation no longer carries its source spelling separately.
  const std::optional<EventAttribute>* metadata = nullptr;
  if (role == SelectorRole::kActivity) metadata = &event.activity_attribute.as_optional();
  if (role == SelectorRole::kTimestamp) metadata = &event.timestamp_attribute.as_optional();
  if (metadata && *metadata &&
      ((*metadata)->key == selector ||
       (*metadata)->first_class_source_key == selector))
    return require_value(&**metadata, description, selector);

  // An exact generic event attribute wins over cross-projection aliases. For
  // example, an activity column named "resource" must not silently select the
  // event's first-class resource projection.
  if (exact != nullptr) return require_value(exact, description, selector);

  if (role == SelectorRole::kActivity) {
    if (selector == "time:timestamp" || selector == "timestamp" ||
        source_matches(event.timestamp_source_key)) {
      if (const auto value = first_class_value(
              event.timestamp, event.timestamp_state,
              event.timestamp_attribute, selector, description))
        return *value;
    }
    if (selector == "org:resource" || selector == "resource" ||
        source_matches(event.resource_source_key)) {
      if (const auto value = first_class_value(
              event.resource, event.resource_state, event.resource_attribute,
              selector, description))
        return *value;
    }
    if (selector == "lifecycle:transition" || selector == "lifecycle" ||
        source_matches(event.lifecycle_source_key)) {
      if (const auto value = first_class_value(
              event.lifecycle, event.lifecycle_state,
              event.lifecycle_attribute, selector, description))
        return *value;
    }
    if (selector == "case:concept:name" || selector == "case_id" ||
        selector == "case:id" || selector == "case" ||
        source_matches(event.case_id_source_key)) {
      if (const auto value = first_class_value(
              event.case_id, event.case_id_state, std::nullopt, selector,
              description))
        return *value;
    }
  }

  if (role == SelectorRole::kActivity) {
    for (const auto* projected : {&event.timestamp_attribute,
                                  &event.resource_attribute,
                                  &event.lifecycle_attribute}) {
      if (*projected &&
          ((*projected)->key == selector ||
           (*projected)->first_class_source_key == selector))
        return require_value(&**projected, description, selector);
    }
  }

  throw std::invalid_argument("correlation miner " + std::string(description) +
                              " selector '" + std::string(selector) +
                              "' is missing");
}

std::string selected_flat_case(const std::vector<EventAttribute>& fields,
                               std::string_view selector) {
  return require_case_value(
      select_flat_field(fields, selector, SelectorRole::kCaseId), selector);
}

// pm4py's correlation miner reads each instant as Timestamp.timestamp(): a
// cell with nanosecond digits (a CSV frame keeps them) is rounded to the
// microsecond (round BQ, observed black-box); else the parsed seconds.
double python_epoch_seconds(std::string_view raw, double parsed) {
  if (const auto exact = parse_timestamp_exact(raw); exact && exact->nanoseconds % 1000 != 0)
    return frame_times::epoch_seconds(*exact);
  return parsed;
}

struct SelectedInstant {
  double seconds = 0.0;
  ExactInstant exact{0, 0};
};

SelectedInstant selected_instant(std::string_view raw, std::string_view selector,
                                 std::string_view description) {
  const auto parsed = parse_timestamp(raw);
  if (!parsed)
    throw std::invalid_argument("correlation miner " + std::string(description) +
                                " selector '" + std::string(selector) +
                                "' contains an invalid timestamp");
  SelectedInstant result{python_epoch_seconds(raw, *parsed), {0, 0}};
  if (const auto exact = parse_timestamp_exact(raw)) {
    result.exact = {exact->seconds, static_cast<std::int64_t>(exact->nanoseconds)};
  } else {
    const double whole = std::floor(*parsed);
    result.exact = {static_cast<std::int64_t>(whole),
                    static_cast<std::int64_t>(std::llround((*parsed - whole) * 1e9))};
  }
  return result;
}

SelectedInstant selected_timestamp(const std::vector<EventAttribute>& fields,
                                   std::string_view selector,
                                   std::string_view description) {
  const auto raw = require_value(
      select_flat_field(fields, selector, SelectorRole::kTimestamp),
      description, selector);
  return selected_instant(raw, selector, description);
}

SelectedInstant selected_event_timestamp(const Event& event, std::string_view selector,
                                         std::string_view description) {
  const auto raw = selected_event_value(event, selector,
                                        SelectorRole::kTimestamp, description);
  return selected_instant(raw, selector, description);
}

std::string completion_selector(const CorrelationMinerOptions& options) {
  return require_selector(options.timestamp_attribute, "completion timestamp");
}

std::optional<std::string> start_selector(
    const CorrelationMinerOptions& options) {
  if (options.start_timestamp_attribute.empty()) return std::nullopt;
  return require_selector(options.start_timestamp_attribute, "start timestamp");
}

// The classic variants read the activity key's objects (round HI).
bool typed_activities(const CorrelationMinerOptions& options) {
  return options.key_objects && options.variant != CorrelationVariant::kTraceBased;
}

PreparedEvent prepare_event(const Event& event,
                            std::string_view activity_key,
                            std::string_view completion_key,
                            const std::optional<std::string>& start_key,
                            std::size_t input_index) {
  // An empty key: the activity key's objects name the events afterwards
  // (CorrelationMinerOptions::key_objects).
  const auto activity = activity_key.empty() ? std::string() : selected_event_value(
      event, activity_key, SelectorRole::kActivity, "activity");
  const auto complete = selected_event_timestamp(
      event, completion_key, "completion timestamp");
  const auto start = start_key
                         ? selected_event_timestamp(event, *start_key,
                                                    "start timestamp")
                         : complete;
  return {activity, start.seconds, complete.seconds, input_index, start.exact, complete.exact};
}

PreparedEvent prepare_flat_record(
    const EventRecord& record, std::string_view activity_key,
    std::string_view completion_key,
    const std::optional<std::string>& start_key,
    std::size_t input_index) {
  const auto activity = activity_key.empty() ? std::string() : require_value(
      select_flat_field(record.fields, activity_key, SelectorRole::kActivity),
      "activity", activity_key);
  const auto complete = selected_timestamp(
      record.fields, completion_key, "completion timestamp");
  const auto start = start_key
                         ? selected_timestamp(record.fields, *start_key,
                                              "start timestamp")
                         : complete;
  return {activity, start.seconds, complete.seconds, input_index, start.exact, complete.exact};
}

PreparedEvent prepare_flat_row(
    const EventTable& table, const EventTable::Row& row,
    std::string_view activity_key, std::string_view completion_key,
    const std::optional<std::string>& start_key, std::size_t input_index) {
  std::vector<EventAttribute> fields;
  fields.reserve(table.columns.size());
  for (std::size_t index = 0; index < row.size(); ++index) {
    if (!row[index]) continue;
    auto field = *row[index];
    // The table column name is authoritative for source selectors. This also
    // makes manually assembled rows behave like imported rows whose cell key
    // was normalized by the adapter.
    field.key = table.columns[index];
    fields.push_back(std::move(field));
  }
  return prepare_flat_record(
      EventRecord{std::move(fields)}, activity_key, completion_key, start_key,
      input_index);
}

PreparedInput prepare_event_log(const EventLog& log,
                                const CorrelationMinerOptions& options) {
  const auto activity_key = typed_activities(options)
                                ? std::string()
                                : require_selector(options.activity_attribute, "activity");
  const auto completion_key = completion_selector(options);
  const auto start_key = start_selector(options);
  PreparedInput prepared;
  prepared.raw_flat.reserve(log.event_count());
  prepared.traces.reserve(log.traces.size());

  for (std::size_t trace_index = 0; trace_index < log.traces.size();
       ++trace_index) {
    const auto& trace = log.traces[trace_index];
    PreparedEvents prepared_trace;
    prepared_trace.reserve(trace.events.size());
    // Native traces are already the case boundaries. The case selector is a
    // flat-input concern and must not merge two native traces accidentally.
    for (const auto& event : trace.events) {
      auto prepared_event = prepare_event(
          event, activity_key, completion_key, start_key,
          prepared.raw_flat.size());
      prepared.raw_flat.push_back(prepared_event);
      prepared_trace.push_back(std::move(prepared_event));
    }
    prepared.traces.push_back(std::move(prepared_trace));
  }
  return prepared;
}

PreparedInput prepare_event_stream(const EventStream& stream,
                                   const CorrelationMinerOptions& options) {
  const auto activity_key = typed_activities(options)
                                ? std::string()
                                : require_selector(options.activity_attribute, "activity");
  const auto completion_key = completion_selector(options);
  const auto start_key = start_selector(options);
  PreparedInput prepared;
  prepared.raw_flat.reserve(stream.events.size());
  if (options.variant == CorrelationVariant::kTraceBased) {
    const auto case_key = require_selector(options.case_id_attribute,
                                           "case-id");
    std::map<std::string, std::size_t> groups;
    for (std::size_t row_index = 0; row_index < stream.events.size();
         ++row_index) {
      const auto& record = stream.events[row_index];
      const auto case_id = selected_flat_case(record.fields, case_key);
      auto [found, inserted] = groups.emplace(case_id, prepared.traces.size());
      if (inserted) prepared.traces.emplace_back();
      auto event = prepare_flat_record(record, activity_key, completion_key,
                                       start_key, row_index);
      prepared.raw_flat.push_back(event);
      prepared.traces[found->second].push_back(std::move(event));
    }
  } else {
    for (std::size_t row_index = 0; row_index < stream.events.size();
         ++row_index) {
      prepared.raw_flat.push_back(prepare_flat_record(
          stream.events[row_index], activity_key, completion_key, start_key,
          row_index));
    }
  }
  return prepared;
}

bool table_declares_selector(const EventTable& table,
                             std::string_view selector,
                             SelectorRole role) {
  const auto has_column = [&](std::string_view name) {
    return std::find(table.columns.begin(), table.columns.end(), name) !=
           table.columns.end();
  };
  if (has_column(selector)) return true;
  const auto declares_alias = [&](SelectorRole projected_role) {
    if (!is_alias(projected_role, selector)) return false;
    const auto role_aliases = aliases(projected_role);
    return std::any_of(role_aliases.begin(), role_aliases.end(), has_column);
  };
  if (declares_alias(role)) return true;
  if (role == SelectorRole::kActivity) {
    return declares_alias(SelectorRole::kTimestamp) ||
           declares_alias(SelectorRole::kResource) ||
           declares_alias(SelectorRole::kLifecycle) ||
           declares_alias(SelectorRole::kCaseId);
  }
  return false;
}

void validate_empty_table_schema(
    const EventTable& table, std::string_view activity_key,
    std::string_view completion_key,
    const std::optional<std::string>& start_key,
    const CorrelationMinerOptions& options) {
  const auto require_column = [&](std::string_view selector,
                                  SelectorRole role,
                                  std::string_view description) {
    if (!table_declares_selector(table, selector, role)) {
      throw std::invalid_argument(
          "correlation miner " + std::string(description) + " selector '" +
          std::string(selector) + "' is missing from the empty table schema");
    }
  };
  if (!activity_key.empty())
    require_column(activity_key, SelectorRole::kActivity, "activity");
  require_column(completion_key, SelectorRole::kTimestamp,
                 "completion timestamp");
  if (start_key)
    require_column(*start_key, SelectorRole::kTimestamp, "start timestamp");
  if (options.variant == CorrelationVariant::kTraceBased) {
    const auto case_key = require_selector(options.case_id_attribute,
                                           "case-id");
    require_column(case_key, SelectorRole::kCaseId, "case-id");
  }
}

PreparedInput prepare_event_table(const EventTable& table,
                                  const CorrelationMinerOptions& options) {
  table.validate();
  const auto activity_key = typed_activities(options)
                                ? std::string()
                                : require_selector(options.activity_attribute, "activity");
  const auto completion_key = completion_selector(options);
  const auto start_key = start_selector(options);
  if (table.rows.empty())
    validate_empty_table_schema(table, activity_key, completion_key,
                                start_key, options);
  PreparedInput prepared;
  prepared.raw_flat.reserve(table.rows.size());
  if (options.variant == CorrelationVariant::kTraceBased) {
    const auto case_key = require_selector(options.case_id_attribute,
                                           "case-id");
    std::map<std::string, std::size_t> groups;
    for (std::size_t row_index = 0; row_index < table.rows.size();
         ++row_index) {
      const auto& row = table.rows[row_index];
      std::vector<EventAttribute> fields;
      fields.reserve(table.columns.size());
      for (std::size_t index = 0; index < row.size(); ++index) {
        if (!row[index]) continue;
        auto field = *row[index];
        field.key = table.columns[index];
        fields.push_back(std::move(field));
      }
      const auto case_id = selected_flat_case(fields, case_key);
      auto [found, inserted] = groups.emplace(case_id, prepared.traces.size());
      if (inserted) prepared.traces.emplace_back();
      auto event = prepare_flat_record(
          EventRecord{std::move(fields)}, activity_key, completion_key,
          start_key, row_index);
      prepared.raw_flat.push_back(event);
      prepared.traces[found->second].push_back(std::move(event));
    }
  } else {
    for (std::size_t row_index = 0; row_index < table.rows.size();
         ++row_index) {
      prepared.raw_flat.push_back(prepare_flat_row(
          table, table.rows[row_index], activity_key, completion_key, start_key,
          row_index));
    }
  }
  if (options.variant == CorrelationVariant::kClassicSplit) {
    std::stable_sort(prepared.raw_flat.begin(), prepared.raw_flat.end(),
                     [](const auto& left, const auto& right) {
                       if (left.complete_exact != right.complete_exact)
                         return left.complete_exact < right.complete_exact;
                       if (left.start_exact != right.start_exact)
                         return left.start_exact < right.start_exact;
                       return left.input_index < right.input_index;
                     });
  }
  return prepared;
}

struct PairStatistics {
  double precede_succeed_probability = 0.0;
  double duration = 0.0;
};

bool event_less(const PreparedEvent& left, const PreparedEvent& right) {
  if (left.start_exact != right.start_exact) return left.start_exact < right.start_exact;
  if (left.complete_exact != right.complete_exact) {
    return left.complete_exact < right.complete_exact;
  }
  return left.input_index < right.input_index;
}

double mean_or_zero(const std::vector<double>& values) {
  if (values.empty()) return 0.0;
  double total = 0.0;
  for (const double value : values) total += value;
  return total / static_cast<double>(values.size());
}

std::vector<double> fifo_delays(const PreparedEvents& source,
                                const PreparedEvents& target) {
  std::vector<double> delays;
  std::size_t source_index = 0;
  std::size_t target_index = 0;
  while (source_index < source.size()) {
    while (target_index < target.size()) {
      if (source[source_index].complete < target[target_index].start) {
        delays.push_back(target[target_index].start -
                         source[source_index].complete);
        ++target_index;
        break;
      }
      ++target_index;
    }
    ++source_index;
  }
  return delays;
}

std::vector<double> reverse_lifo_delays(const PreparedEvents& source,
                                        const PreparedEvents& target) {
  std::vector<double> delays;
  std::ptrdiff_t source_index =
      static_cast<std::ptrdiff_t>(source.size()) - 1;
  std::ptrdiff_t target_index =
      static_cast<std::ptrdiff_t>(target.size()) - 1;
  while (target_index >= 0) {
    while (source_index >= 0) {
      const auto& source_event =
          source[static_cast<std::size_t>(source_index)];
      const auto& target_event =
          target[static_cast<std::size_t>(target_index)];
      if (source_event.complete < target_event.start) {
        delays.push_back(target_event.start - source_event.complete);
        --source_index;
        break;
      }
      --source_index;
    }
    --target_index;
  }
  return delays;
}

double greedy_duration(const PreparedEvents& source,
                       const PreparedEvents& target) {
  return std::min(mean_or_zero(fifo_delays(source, target)),
                  mean_or_zero(reverse_lifo_delays(source, target)));
}

// pm4py's exact time matching (round FT, observed black-box: spied calls and
// 2,300 random lists): a complete bipartite networkx graph with the source
// completions as nodes 0..n-1 and the target starts as nodes n..n+m-1, an edge
// weighing start - completion when the target starts at or after the source
// completes and sys.maxsize otherwise, solved by networkx's
// minimum_weight_full_matching, i.e. SciPy's linear_sum_assignment on a float64
// matrix whose rows are the sources in list order and whose columns are the
// targets in the order of a CPython set of their node ids. sys.maxsize
// absorbs the small weights added to it, which makes many assignments tie;
// SciPy's own path picks among them. The valid matched pairs are averaged
// with statistics.mean.
double exact_duration(const PreparedEvents& source,
                      const PreparedEvents& target) {
  if (source.empty() || target.empty()) return 0.0;
  constexpr double kSysMaxsize = 9223372036854775807.0;
  const std::size_t n = source.size();
  const std::size_t m = target.size();
  const auto columns = detail::scipy_lsap::cpython_consecutive_int_set_order(n, m);
  std::vector<double> cost(n * m);
  for (std::size_t i = 0; i < n; ++i)
    for (std::size_t c = 0; c < m; ++c) {
      const auto& to = target[columns[c] - n];
      cost[i * m + c] = to.start >= source[i].complete ? to.start - source[i].complete
                                                       : kSysMaxsize;
    }
  std::vector<double> delays;
  for (const auto& [row, column] : detail::scipy_lsap::linear_sum_assignment(cost, n, m)) {
    const auto& to = target[columns[column] - n];
    if (to.start >= source[row].complete) delays.push_back(to.start - source[row].complete);
  }
  return delays.empty() ? 0.0 : detail::exact_mean(delays);
}

// pm4py walks the two start-sorted lists once: for each source in turn it
// moves to the first target that starts after the source completes and counts
// the targets from there, never stepping back, so a source that completes
// before an earlier one (a nested interval, only with a start key) counts
// only the targets after the earlier one's (round FS, observed black-box:
// fuzzed on 2,479 groups; without a start key it is the full count).
double precede_succeed_probability(const PreparedEvents& source,
                                   const PreparedEvents& target) {
  if (source.empty() || target.empty()) return 0.0;
  std::uint64_t valid = 0;
  std::size_t next = 0;
  for (const auto& source_event : source) {
    while (next < target.size() && !(source_event.complete < target[next].start)) ++next;
    valid += static_cast<std::uint64_t>(target.size() - next);
  }
  return static_cast<double>(valid) /
         static_cast<double>(source.size() * target.size());
}

PairStatistics pair_statistics(const PreparedEvents& source,
                               const PreparedEvents& target,
                               bool exact_time_matching) {
  return {precede_succeed_probability(source, target),
          exact_time_matching ? exact_duration(source, target)
                              : greedy_duration(source, target)};
}

GroupedEvents group_events(const PreparedEvents& events) {
  GroupedEvents grouped;
  for (const auto& event : events) {
    grouped[event.activity].push_back(event);
  }
  return grouped;
}

PairStatistics trace_pair_statistics(
    const std::vector<PreparedEvents>& traces,
    const std::string& source_activity,
    const std::string& target_activity) {
  std::uint64_t valid = 0;
  std::uint64_t possible = 0;
  std::vector<double> fifo;
  std::vector<double> reverse_lifo;
  for (const auto& trace : traces) {
    PreparedEvents source;
    PreparedEvents target;
    for (const auto& event : trace) {
      if (event.activity == source_activity) source.push_back(event);
      if (event.activity == target_activity) target.push_back(event);
    }
    if (source.empty() || target.empty()) continue;
    possible += static_cast<std::uint64_t>(source.size() * target.size());
    for (const auto& source_event : source) {
      for (const auto& target_event : target) {
        if (source_event.complete < target_event.start) ++valid;
      }
    }
    const auto trace_fifo = fifo_delays(source, target);
    fifo.insert(fifo.end(), trace_fifo.begin(), trace_fifo.end());
    const auto trace_reverse = reverse_lifo_delays(source, target);
    reverse_lifo.insert(reverse_lifo.end(),
                        trace_reverse.begin(), trace_reverse.end());
  }
  return {
      possible == 0
          ? 0.0
          : static_cast<double>(valid) / static_cast<double>(possible),
      std::min(mean_or_zero(fifo), mean_or_zero(reverse_lifo))};
}

// A transportation cost as pm4py's LP prices it: whole units of the missing
// pair's cost (1e11) and the rest. Kept apart so the rest keeps its own
// precision: summed into one double beside 1e11, rounding left residual
// cycles of tiny negative reduced cost on which Dijkstra never settled
// (round HI, a 3x3 problem with costs near 1e5).
struct FlowCost {
  std::int64_t missing = 0;
  double rest = 0.0;
};

FlowCost operator+(const FlowCost& a, const FlowCost& b) { return {a.missing + b.missing, a.rest + b.rest}; }
FlowCost operator-(const FlowCost& a, const FlowCost& b) { return {a.missing - b.missing, a.rest - b.rest}; }

// a < b by more than the tolerance (missing units compare exactly).
bool cost_below(const FlowCost& a, const FlowCost& b, double tolerance) {
  if (a.missing != b.missing) return a.missing < b.missing;
  return a.rest < b.rest - tolerance;
}

struct FlowEdge {
  int target = 0;
  int reverse = 0;
  std::int64_t capacity = 0;
  FlowCost cost;
  std::int64_t flow = 0;
};

void add_flow_edge(std::vector<std::vector<FlowEdge>>& graph,
                   int source, int target, std::int64_t capacity,
                   FlowCost cost) {
  const auto forward_reverse =
      static_cast<int>(graph[target].size());
  const auto reverse_reverse =
      static_cast<int>(graph[source].size());
  graph[source].push_back(
      {target, forward_reverse, capacity, cost, 0});
  graph[target].push_back(
      {source, reverse_reverse, 0, FlowCost{} - cost, 0});
}

std::vector<std::vector<std::int64_t>> solve_transportation(
    const std::vector<std::int64_t>& supply,
    const std::vector<std::int64_t>& demand,
    const std::vector<std::vector<double>>& costs) {
  const int activity_count = static_cast<int>(supply.size());
  const int source_node = 2 * activity_count;
  const int sink_node = source_node + 1;
  std::vector<std::vector<FlowEdge>> graph(
      static_cast<std::size_t>(sink_node + 1));
  // The tolerance scales with the costs (each at least 1).
  double scale = 1.0;
  for (const auto& row : costs)
    for (const double cost : row)
      if (cost != kMissingCost && std::isfinite(cost)) scale = std::max(scale, std::abs(cost));
  const double tolerance = kComparisonTolerance * scale * 1000.0;
  for (int source = 0; source < activity_count; ++source) {
    add_flow_edge(graph, source_node, source, supply[source], FlowCost{});
    add_flow_edge(graph, activity_count + source, sink_node,
                  demand[source], FlowCost{});
    for (int target = 0; target < activity_count; ++target) {
      const double cost = costs[static_cast<std::size_t>(source)][static_cast<std::size_t>(target)];
      add_flow_edge(
          graph, source, activity_count + target,
          std::numeric_limits<std::int64_t>::max() / 4,
          cost == kMissingCost ? FlowCost{1, 0.0} : FlowCost{0, cost});
    }
  }

  std::int64_t remaining = 0;
  for (const auto count : supply) remaining += count;
  std::vector<FlowCost> potential(graph.size());
  // A bound on relaxations per search: far above what a settling search
  // needs, so a search that never settles fails instead of spinning.
  std::size_t edge_total = 0;
  for (const auto& edges : graph) edge_total += edges.size();
  const std::size_t relaxation_limit = 1000 * (edge_total + 1) * graph.size() + 1000000;
  while (remaining > 0) {
    std::vector<FlowCost> distance(graph.size());
    std::vector<bool> reached(graph.size(), false);
    std::vector<int> previous_node(graph.size(), -1);
    std::vector<int> previous_edge(graph.size(), -1);
    using QueueEntry = std::pair<FlowCost, int>;
    const auto later = [](const QueueEntry& a, const QueueEntry& b) {
      if (a.first.missing != b.first.missing) return a.first.missing > b.first.missing;
      if (a.first.rest != b.first.rest) return a.first.rest > b.first.rest;
      return a.second > b.second;
    };
    std::priority_queue<QueueEntry, std::vector<QueueEntry>, decltype(later)> queue(later);
    distance[source_node] = FlowCost{};
    reached[source_node] = true;
    queue.push({FlowCost{}, source_node});
    std::size_t relaxations = 0;
    while (!queue.empty()) {
      const auto [current_distance, node] = queue.top();
      queue.pop();
      if (cost_below(distance[static_cast<std::size_t>(node)], current_distance, tolerance)) continue;
      for (std::size_t edge_index = 0;
           edge_index < graph[static_cast<std::size_t>(node)].size();
           ++edge_index) {
        const auto& edge =
            graph[static_cast<std::size_t>(node)][edge_index];
        if (edge.capacity <= 0) continue;
        FlowCost reduced =
            edge.cost + potential[static_cast<std::size_t>(node)] -
            potential[static_cast<std::size_t>(edge.target)];
        if (reduced.missing == 0 && reduced.rest < 0.0 && reduced.rest > -tolerance) {
          reduced.rest = 0.0;
        }
        const FlowCost candidate = current_distance + reduced;
        const auto target = static_cast<std::size_t>(edge.target);
        if (!reached[target] || cost_below(candidate, distance[target], tolerance)) {
          if (++relaxations > relaxation_limit)
            throw std::runtime_error("correlation transportation problem did not settle");
          distance[target] = candidate;
          reached[target] = true;
          previous_node[target] = node;
          previous_edge[target] = static_cast<int>(edge_index);
          queue.push({candidate, edge.target});
        }
      }
    }
    if (previous_node[static_cast<std::size_t>(sink_node)] < 0) {
      throw std::runtime_error(
          "correlation transportation problem is infeasible");
    }
    for (std::size_t node = 0; node < graph.size(); ++node) {
      if (reached[node]) potential[node] = potential[node] + distance[node];
    }
    std::int64_t augment = remaining;
    for (int node = sink_node; node != source_node;
         node = previous_node[static_cast<std::size_t>(node)]) {
      const auto& edge =
          graph[static_cast<std::size_t>(
                    previous_node[static_cast<std::size_t>(node)])]
               [static_cast<std::size_t>(
                    previous_edge[static_cast<std::size_t>(node)])];
      augment = std::min(augment, edge.capacity);
    }
    for (int node = sink_node; node != source_node;
         node = previous_node[static_cast<std::size_t>(node)]) {
      const int parent =
          previous_node[static_cast<std::size_t>(node)];
      auto& edge =
          graph[static_cast<std::size_t>(parent)]
               [static_cast<std::size_t>(
                    previous_edge[static_cast<std::size_t>(node)])];
      auto& reverse =
          graph[static_cast<std::size_t>(node)]
               [static_cast<std::size_t>(edge.reverse)];
      edge.capacity -= augment;
      reverse.capacity += augment;
      edge.flow += augment;
      reverse.flow -= augment;
    }
    remaining -= augment;
  }

  std::vector<std::vector<std::int64_t>> flow(
      supply.size(), std::vector<std::int64_t>(demand.size(), 0));
  for (int source = 0; source < activity_count; ++source) {
    for (const auto& edge : graph[static_cast<std::size_t>(source)]) {
      if (edge.target >= activity_count &&
          edge.target < 2 * activity_count && edge.flow > 0) {
        flow[static_cast<std::size_t>(source)]
            [static_cast<std::size_t>(edge.target - activity_count)] +=
            edge.flow;
      }
    }
  }
  return flow;
}


// pm4py's classic variants keyed by objects other than text (round HI,
// observed black-box on legacy EventLogs and DataFrames):
// - classic reads every event's key first (an event without it a KeyError),
//   then builds a set of the objects in the time-sorted stream's order (a
//   dict unhashable) and sorts it with Python's list.sort (a TypeError for
//   text beside a number or a date, or None beside anything). Each activity
//   is the set's object (the first of its equals in time order) and holds
//   the events whose object is == to it, so a NaN or NaT activity has none:
//   those events drop out while the NaN still takes its place in the sort.
// - classic_split on a legacy log walks the events in log order (KeyError
//   or unhashable dict at the first such event), keeps each object's first
//   appearance and sorts those; every NaN is an object of its own with its
//   own event (read_xes makes one float per value). On a frame it first
//   drops the rows whose object is NaN, NaT or None (no row left: ValueError
//   "n must be a positive integer"), then keeps first appearances in the
//   frame's time order.
// Labels are str() of each activity's object (later ones printed alike take
// trailing \x1f); the activities enter the transportation problem in the
// sorted order. classic_split counts a legacy NaN's event, but each chunk
// groups its events by == as classic does, so a NaN activity precedes and
// follows nothing (zero probability and duration with every other).
// Round HJ: /api/analyze-behavior's adapters hand the same objects over
// from the upload's frame (read_xes' DataFrame, format_dataframe of a CSV):
// the log and stream adapters as convert_to_event_log of it (an EventLog
// walk, `legacy`), the dataframe and lazyframe adapters as its rows. A date
// is named datetime.datetime in a TypeError when it is one (a legacy
// object, an object column's cell), else Timestamp; a frame without the
// key's column raises pandas' "not in index" KeyError before any row.
std::string key_type_name(const CorrelationKeyObject& object) {
  if (object.nat) return "NaTType";
  if (object.value.kind == python::Scalar::Kind::kDate) return object.py_datetime ? "datetime.datetime" : "Timestamp";
  return python::type_name(object.value);
}

bool key_missing(const CorrelationKeyObject& object) {
  return object.nat || (object.value.kind == python::Scalar::Kind::kFloat && std::isnan(object.value.real));
}

std::string key_identity(const CorrelationKeyObject& object) {
  if (object.nat) return "T#" + std::to_string(object.object);
  if (key_missing(object)) return "F#" + std::to_string(object.object);
  return python::identity(object.value);
}

bool key_less(const CorrelationKeyObject& a, const CorrelationKeyObject& b) {
  using Kind = python::Scalar::Kind;
  const auto date_like = [](const CorrelationKeyObject& o) { return o.nat || o.value.kind == Kind::kDate; };
  if (date_like(a) && date_like(b)) return !a.nat && !b.nat && python::less(a.value, b.value);
  const bool comparable = (!a.nat && !b.nat && python::is_number(a.value) && python::is_number(b.value)) ||
                          (a.value.kind == Kind::kText && b.value.kind == Kind::kText && !a.nat && !b.nat);
  if (!comparable)
    throw std::invalid_argument("TypeError: '<' not supported between instances of '" + key_type_name(a) +
                                "' and '" + key_type_name(b) + "'");
  return python::less(a.value, b.value);
}

std::string python_key_repr(const std::string& key) {
  // repr() of a str: single quotes unless the text holds one and no double.
  const bool single = key.find('\'') != std::string::npos && key.find('"') == std::string::npos;
  const char quote = single ? '"' : '\'';
  std::string out(1, quote);
  for (const char c : key) {
    if (c == '\\') out += "\\\\";
    else if (c == quote) out += std::string("\\") + quote;
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else if (c == '\t') out += "\\t";
    else out += c;
  }
  return out + quote;
}

struct KeyedActivities {
  std::vector<std::string> order;    // the sorted activities
  std::set<std::string> ungrouped;   // NaN activities a chunk never groups
};

KeyedActivities apply_key_objects(PreparedInput& input, const CorrelationMinerOptions& options) {
  const auto& keyed = *options.key_objects;
  const auto& objects = keyed.objects;
  const bool legacy = keyed.legacy;
  auto& events = input.raw_flat;
  if (!keyed.missing_column)
    for (const auto& event : events)
      if (event.input_index >= objects.size())
        throw std::invalid_argument("correlation miner: the activity key's objects do not cover the input");
  const auto object_of = [&](const PreparedEvent& event) -> const CorrelationKeyObject& {
    return objects[event.input_index];
  };
  const auto key_error = [&] { return std::invalid_argument("KeyError: " + python_key_repr(keyed.key)); };
  if (keyed.missing_column)
    throw std::invalid_argument("KeyError: " + python_key_repr("[" + python_key_repr(keyed.key) + "] not in index"));
  const auto unhashable = [] { return std::invalid_argument("TypeError: unhashable type: 'dict'"); };
  using State = CorrelationKeyObject::State;

  std::vector<std::size_t> members;  // input indices of the activities' objects
  if (options.variant == CorrelationVariant::kClassic) {
    for (const auto& event : events)
      if (object_of(event).state == State::kAbsent) throw key_error();
    for (const auto& event : events)
      if (object_of(event).state == State::kDict) throw unhashable();
    PreparedEvents sorted = events;
    std::stable_sort(sorted.begin(), sorted.end(), event_less);
    std::vector<std::uint64_t> hashes;
    std::vector<std::string> identities;
    hashes.reserve(sorted.size());
    identities.reserve(sorted.size());
    for (const auto& event : sorted) {
      const auto& object = object_of(event);
      std::uint64_t hash = 0;
      if (object.nat) hash = std::uint64_t(1) << 63;  // hash(pd.NaT): the int64 minimum
      else if (const auto h = detail::python_object_hash(object.value)) hash = *h;
      hashes.push_back(hash);
      identities.push_back(key_identity(object));
    }
    for (const auto at : detail::python_hash_set_order(hashes, identities)) members.push_back(sorted[at].input_index);
  } else {
    if (legacy) {
      for (const auto& event : events) {
        const auto state = object_of(event).state;
        if (state == State::kAbsent) throw key_error();
        if (state == State::kDict) throw unhashable();
      }
    } else {
      std::erase_if(events, [&](const PreparedEvent& event) {
        const auto& object = object_of(event);
        return key_missing(object) || object.value.kind == python::Scalar::Kind::kNone;
      });
      if (events.empty()) throw std::invalid_argument("ValueError: n must be a positive integer");
    }
    std::set<std::string> seen;
    for (const auto& event : events)
      if (seen.insert(key_identity(object_of(event))).second) members.push_back(event.input_index);
  }
  python::sort(members, [&](std::size_t a, std::size_t b) { return key_less(objects[a], objects[b]); });

  std::unordered_map<std::string, std::string> label_of;  // identity -> label
  std::map<std::string, std::size_t> printed;
  KeyedActivities out;
  for (const auto member : members) {
    const auto& object = objects[member];
    const auto shown = object.nat ? std::string("NaT") : python::str(object.value);
    auto label = shown + std::string(printed[shown]++, '\x1f');
    // A NaN or NaT activity of the classic variant holds no event.
    if (options.variant == CorrelationVariant::kClassic && key_missing(object)) continue;
    label_of.emplace(key_identity(object), label);
    if (key_missing(object)) out.ungrouped.insert(label);
    out.order.push_back(std::move(label));
  }
  std::erase_if(events, [&](const PreparedEvent& event) { return !label_of.contains(key_identity(object_of(event))); });
  for (auto& event : events) event.activity = label_of.at(key_identity(object_of(event)));
  return out;
}

}  // namespace

CorrelationMinerResult discover_prepared(
    const PreparedInput& input, const CorrelationMinerOptions& options,
    const std::vector<std::string>* activity_order = nullptr,
    const std::set<std::string>* ungrouped = nullptr) {
  if (options.variant == CorrelationVariant::kClassicSplit &&
      options.sample_size == 0) {
    throw std::invalid_argument(
        "correlation miner sample_size must be positive");
  }

  CorrelationMinerResult result;
  result.variant = options.variant;
  const auto& raw_flat = input.raw_flat;
  auto prepared_traces = input.traces;
  if (options.variant == CorrelationVariant::kTraceBased) {
    for (auto& trace : prepared_traces)
      std::stable_sort(trace.begin(), trace.end(), event_less);
  }
  if (raw_flat.empty()) return result;

  PreparedEvents globally_sorted = raw_flat;
  if (options.variant != CorrelationVariant::kTraceBased) {
    std::stable_sort(globally_sorted.begin(), globally_sorted.end(),
                     event_less);
  }
  const auto global_groups = group_events(globally_sorted);
  std::vector<std::string> activities;
  activities.reserve(global_groups.size());
  for (const auto& [activity, events] : global_groups) {
    (void)events;
    activities.push_back(activity);
  }
  if (activity_order) {
    std::map<std::string, std::size_t> rank;
    for (std::size_t index = 0; index < activity_order->size(); ++index)
      rank.emplace((*activity_order)[index], index);
    const auto rank_of = [&](const std::string& activity) {
      const auto found = rank.find(activity);
      return found == rank.end() ? activity_order->size() : found->second;
    };
    std::stable_sort(activities.begin(), activities.end(),
                     [&](const auto& left, const auto& right) { return rank_of(left) < rank_of(right); });
  }

  const std::size_t activity_count = activities.size();
  std::vector<std::int64_t> occurrences(activity_count, 0);
  for (std::size_t index = 0; index < activity_count; ++index) {
    occurrences[index] =
        static_cast<std::int64_t>(
            global_groups.at(activities[index]).size());
    result.activity_counts[activities[index]] =
        static_cast<std::uint64_t>(occurrences[index]);
  }
  std::vector<std::vector<double>> probability(
      activity_count,
      std::vector<double>(activity_count, 0.0));
  std::vector<std::vector<double>> duration(
      activity_count,
      std::vector<double>(activity_count, 0.0));

  if (options.variant == CorrelationVariant::kTraceBased) {
    for (std::size_t source = 0; source < activity_count; ++source) {
      for (std::size_t target = 0; target < activity_count; ++target) {
        if (source == target) continue;
        const auto statistics = trace_pair_statistics(
            prepared_traces, activities[source], activities[target]);
        probability[source][target] =
            statistics.precede_succeed_probability;
        duration[source][target] = statistics.duration;
      }
    }
  } else if (options.variant == CorrelationVariant::kClassicSplit) {
    const std::size_t chunk_count =
        1 + (raw_flat.size() - 1) / options.sample_size;
    for (std::size_t source = 0; source < activity_count; ++source) {
      for (std::size_t target = 0; target < activity_count; ++target) {
        if (source == target) continue;
        if (ungrouped && (ungrouped->contains(activities[source]) || ungrouped->contains(activities[target])))
          continue;
        double probability_total = 0.0;
        double maximum_duration = 0.0;
        for (std::size_t chunk = 0; chunk < chunk_count; ++chunk) {
          const auto begin = raw_flat.begin() +
                             static_cast<std::ptrdiff_t>(
                                 chunk * options.sample_size);
          const auto end = raw_flat.begin() +
                           static_cast<std::ptrdiff_t>(std::min(
                               raw_flat.size(),
                               (chunk + 1) * options.sample_size));
          PreparedEvents events(begin, end);
          std::stable_sort(events.begin(), events.end(), event_less);
          const auto grouped = group_events(events);
          const auto source_group = grouped.find(activities[source]);
          const auto target_group = grouped.find(activities[target]);
          if (source_group == grouped.end() ||
              target_group == grouped.end()) {
            continue;
          }
          const auto statistics = pair_statistics(
              source_group->second, target_group->second,
              options.exact_time_matching);
          probability_total +=
              statistics.precede_succeed_probability;
          maximum_duration =
              std::max(maximum_duration, statistics.duration);
        }
        probability[source][target] =
            probability_total / static_cast<double>(chunk_count);
        duration[source][target] = maximum_duration;
      }
    }
  } else {
    for (std::size_t source = 0; source < activity_count; ++source) {
      for (std::size_t target = 0; target < activity_count; ++target) {
        if (source == target) continue;
        const auto statistics = pair_statistics(
            global_groups.at(activities[source]),
            global_groups.at(activities[target]),
            options.exact_time_matching);
        probability[source][target] =
            statistics.precede_succeed_probability;
        duration[source][target] = statistics.duration;
      }
    }
  }

  std::vector<std::vector<double>> costs(
      activity_count,
      std::vector<double>(activity_count, kMissingCost));
  for (std::size_t source = 0; source < activity_count; ++source) {
    for (std::size_t target = 0; target < activity_count; ++target) {
      if (source == target || probability[source][target] <= 0.0) {
        continue;
      }
      const double value =
          duration[source][target] / probability[source][target] /
          static_cast<double>(
              std::min(occurrences[source], occurrences[target]));
      if (value != 0.0) costs[source][target] = value;
    }
  }

  const auto flow =
      solve_transportation(occurrences, occurrences, costs);
  for (std::size_t source = 0; source < activity_count; ++source) {
    for (std::size_t target = 0; target < activity_count; ++target) {
      const DfgActivityPair pair{
          activities[source], activities[target]};
      result.precede_succeed_probability[pair] =
          probability[source][target];
      result.duration_matrix[pair] = duration[source][target];
      if (flow[source][target] <= 0) continue;
      result.frequency_dfg[pair] =
          static_cast<std::uint64_t>(flow[source][target]);
      result.performance_dfg[pair] = duration[source][target];
    }
  }
  return result;
}

namespace {

// pm4py's trace-based variant projects each trace to its activities and
// completion times under the standard keys (concept:name, time:timestamp)
// before it pairs two activities, so a pairing reads neither another
// completion key nor a start key there: with two or more activities in the
// input that is a KeyError for the key, a TypeError for a start key of
// concept:name (an activity compared with a time); with fewer it never pairs
// (round FS, observed black-box on frames and EventLogs alike). Modeled when
// the caller names pm4py's completion key (reference_timestamp_key).
CorrelationMinerResult discover_keyed(PreparedInput prepared, const CorrelationMinerOptions& options) {
  if (!typed_activities(options)) return discover_prepared(prepared, options);
  const auto keyed = apply_key_objects(prepared, options);
  return discover_prepared(prepared, options, &keyed.order, &keyed.ungrouped);
}

template <typename Input, typename Prepare>
CorrelationMinerResult discover_with_reference_keys(
    const Input& input, const CorrelationMinerOptions& given, Prepare prepare) {
  // The trace-based variant reads concept:name whatever activity key it is
  // given (round HI, observed black-box on EventLogs and frames alike).
  auto options = given;
  if (options.variant == CorrelationVariant::kTraceBased && !options.reference_timestamp_key.empty() &&
      !is_alias(SelectorRole::kActivity, options.activity_attribute))
    options.activity_attribute = "concept:name";
  if (options.variant == CorrelationVariant::kTraceBased &&
      !options.reference_timestamp_key.empty()) {
    const auto& timestamp_key = options.reference_timestamp_key;
    const auto& start_key = options.start_timestamp_attribute;
    const bool start_read = !start_key.empty() && start_key != "time:timestamp";
    if (timestamp_key != "time:timestamp" || start_read) {
      auto projected = options;
      projected.start_timestamp_attribute.clear();
      const auto prepared = prepare(input, projected);
      std::set<std::string> activities;
      for (const auto& event : prepared.raw_flat) activities.insert(event.activity);
      if (activities.size() >= 2) {
        if (timestamp_key != "time:timestamp")
          throw std::invalid_argument("KeyError: '" + timestamp_key + "'");
        if (start_key == "concept:name")
          throw std::invalid_argument(
              "TypeError: '<' not supported between instances of 'float' and 'str'");
        throw std::invalid_argument("KeyError: '" + start_key + "'");
      }
      return discover_prepared(prepared, projected);
    }
  }
  // pm4py's classic variants default the start key to time:timestamp, not to
  // the completion key: with another completion key and no start key, each
  // event starts at its time:timestamp and completes at that key (round FT,
  // observed black-box, frames, streams and EventLogs alike).
  if (options.variant != CorrelationVariant::kTraceBased &&
      !options.reference_timestamp_key.empty() &&
      options.reference_timestamp_key != "time:timestamp" &&
      options.start_timestamp_attribute.empty()) {
    auto started = options;
    started.start_timestamp_attribute = "time:timestamp";
    return discover_keyed(prepare(input, started), started);
  }
  return discover_keyed(prepare(input, options), options);
}

}  // namespace

CorrelationMinerResult discover_correlation_miner(
    const EventLog& log, const CorrelationMinerOptions& options) {
  return discover_with_reference_keys(log, options, prepare_event_log);
}

CorrelationMinerResult discover_correlation_miner(
    const EventStream& stream, const CorrelationMinerOptions& options) {
  return discover_with_reference_keys(stream, options, prepare_event_stream);
}

CorrelationMinerResult discover_correlation_miner(
    const EventTable& table, const CorrelationMinerOptions& options) {
  return discover_with_reference_keys(table, options, prepare_event_table);
}

CorrelationMinerResult discover_correlation_miner(
    const LazyEventTable& table, const CorrelationMinerOptions& options) {
  if (!table.valid())
    throw std::invalid_argument("correlation miner lazy table is invalid");
  return discover_correlation_miner(table.materialize(), options);
}

CorrelationMinerResult discover_correlation_miner(
    const EventDataView& data, const CorrelationMinerOptions& options) {
  switch (data.kind()) {
    case EventDataKind::kEventLog:
      return discover_correlation_miner(*data.log(), options);
    case EventDataKind::kEventStream:
      return discover_correlation_miner(*data.stream(), options);
    case EventDataKind::kEventTable:
      return discover_correlation_miner(*data.table(), options);
    case EventDataKind::kLazyEventTable:
      return discover_correlation_miner(*data.lazy_table(), options);
  }
  throw std::invalid_argument("correlation miner: invalid input kind");
}

void register_correlation_activities(
    DirectlyFollowsGraph& graph,
    const CorrelationVariantsAnalysis& analyses) {
  for (const auto& named : analyses.variants) {
    for (const auto& [activity, count] : named.analysis.activity_counts) {
      (void)count;
      graph.ensure_activity(activity);
    }
  }
}

}  // namespace minera
