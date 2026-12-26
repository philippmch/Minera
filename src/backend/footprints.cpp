#include "minera/footprints.hpp"
#include "footprints_activity_log.hpp"
#include "minera/activity_alias.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <exception>
#include <numeric>
#include <set>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>

#include "footprints/conformance_evaluation.hpp"
#include "footprints/conformance_log_extensive.hpp"
#include "footprints/conformance_log_model.hpp"
#include "footprints/conformance_trace_extensive.hpp"
#include "footprints/discovery_registry.hpp"
#include "log_reads.hpp"
#include "parallel_parts.hpp"
#include "work_cancel.hpp"
#include "minera/log_conversion.hpp"

namespace minera {
namespace {

void validate_selector(std::string_view value, std::string_view name) {
  if (value.empty() || std::all_of(value.begin(), value.end(), [](char c) {
        return std::isspace(static_cast<unsigned char>(c)) != 0;
      })) {
    throw std::invalid_argument(std::string(name) +
                                " selector must not be empty");
  }
}

void validate_discovery_options(const FootprintsDiscoveryOptions& options) {
  validate_selector(options.activity_attribute, "activity");
  validate_selector(options.case_id_attribute, "case");
  validate_selector(options.timestamp_attribute, "timestamp");
  if (options.start_timestamp_attribute)
    validate_selector(*options.start_timestamp_attribute, "start timestamp");
}

footprints_detail::DiscoveryParameters discovery_parameters(
    const FootprintsDiscoveryOptions& options) {
  validate_discovery_options(options);
  footprints_detail::DiscoveryParameters parameters;
  parameters.activity_key = options.activity_attribute;
  parameters.case_id_key = options.case_id_attribute;
  parameters.timestamp_key = options.timestamp_attribute;
  parameters.start_timestamp_key = options.start_timestamp_attribute;
  parameters.index_key = options.index_attribute;
  parameters.sort_required = options.sort_required;
  parameters.initial_marking = options.initial_marking;
  parameters.transition_names = options.transition_names;
  return parameters;
}

const EventAttribute* find_attribute(
    AttributeView attributes, std::string_view key) {
  const auto found = std::find_if(
      attributes.begin(), attributes.end(), [&](const auto& attribute) {
        return attribute.key == key;
      });
  return found == attributes.end() ? nullptr : &*found;
}

EventAttribute plain_attribute(EventAttribute value, std::string_view key) {
  value.key = std::string(key);
  value.first_class_role = FirstClassAttributeRole::kNone;
  value.first_class_state = FirstClassAttributeState::kMissing;
  value.first_class_source_key.clear();
  return value;
}

EventAttribute text_attribute(std::string_view key, std::string value,
                              AttributeKind kind = AttributeKind::kString) {
  EventAttribute result{std::string(key), std::move(value), kind, false};
  return result;
}

bool canonical_case_selector(std::string_view key) {
  return key == "case:concept:name" || key == "concept:name" ||
         key == "case_id" || key == "case:id";
}

bool canonical_activity_selector(std::string_view key) {
  return key == "concept:name" || activity_alias_key(key);
}

bool canonical_timestamp_selector(std::string_view key) {
  return key == "time:timestamp" || key == "timestamp";
}

std::optional<EventAttribute> selected_event_attribute(
    const Event& event, std::string_view key) {
  // Round KB: an attribute named `activity` is read under that key (pm4py
  // has no alias; Minera's own default reads concept:name where none is).
  if (key == "activity")
    if (const auto* attribute = find_attribute(event.attributes, key)) return plain_attribute(*attribute, key);
  if (canonical_activity_selector(key) ||
      (!event.activity_source_key.empty() && key == event.activity_source_key)) {
    if (!event.has_activity()) {
      return EventAttribute{std::string(key), {}, AttributeKind::kString, true};
    }
    auto result = event.activity_attribute.value_or(
        text_attribute(key, event.activity));
    result.key = std::string(key);
    result.is_null = event.activity_state == FirstClassAttributeState::kNull ||
                     result.is_null;
    return plain_attribute(std::move(result), key);
  }
  if (canonical_timestamp_selector(key) ||
      (!event.timestamp_source_key.empty() &&
       key == event.timestamp_source_key)) {
    if (!event.has_timestamp()) {
      return EventAttribute{std::string(key), {}, AttributeKind::kDate, true};
    }
    auto result = event.timestamp_attribute.value_or(
        text_attribute(key, event.timestamp, AttributeKind::kDate));
    result.key = std::string(key);
    result.is_null = event.timestamp_state == FirstClassAttributeState::kNull ||
                     result.is_null;
    return plain_attribute(std::move(result), key);
  }
  if (const auto* attribute = find_attribute(event.attributes, key))
    return plain_attribute(*attribute, key);
  return std::nullopt;
}

std::optional<EventAttribute> selected_case_attribute(
    const Trace& trace, const Event& event, std::string_view key) {
  if (canonical_case_selector(key) ||
      (!trace.case_id_source_key.empty() && key == trace.case_id_source_key)) {
    if (!trace.has_case_id()) {
      return EventAttribute{std::string(key), {}, AttributeKind::kString, true};
    }
    auto result = trace.case_id_attribute.value_or(
        text_attribute(key, trace.case_id));
    result.key = std::string(key);
    result.is_null = trace.case_id_state == FirstClassAttributeState::kNull ||
                     result.is_null;
    return plain_attribute(std::move(result), key);
  }

  // Exact event columns take precedence for unprefixed selectors.  This is
  // important when a trace-level attribute and a genuine event column share a
  // spelling: the table adapter would expose the event column verbatim.
  if (!key.starts_with("case:")) {
    if (const auto* attribute = find_attribute(event.attributes, key))
      return plain_attribute(*attribute, key);
  }
  if (const auto* attribute = find_attribute(trace.attributes, key))
    return plain_attribute(*attribute, key);
  if (key.starts_with("case:")) {
    const auto unprefixed = key.substr(5);
    if (const auto* attribute = find_attribute(trace.attributes, unprefixed))
      return plain_attribute(*attribute, key);
  }
  if (const auto* attribute = find_attribute(event.attributes, key))
    return plain_attribute(*attribute, key);
  return std::nullopt;
}

std::string unique_case_glue_key(const EventLog& log,
                                 const FootprintsDiscoveryOptions& options) {
  std::set<std::string> occupied{options.activity_attribute,
                                 options.case_id_attribute,
                                 options.timestamp_attribute,
                                 options.index_attribute};
  if (options.start_timestamp_attribute)
    occupied.insert(*options.start_timestamp_attribute);
  for (const auto& trace : log.traces) {
    occupied.insert(trace.case_id_source_key);
    for (const auto& attribute : trace.attributes) occupied.insert(attribute.key);
    for (const auto& event : trace.events) {
      occupied.insert(event.activity_source_key);
      occupied.insert(event.timestamp_source_key);
      occupied.insert(event.resource_source_key);
      occupied.insert(event.lifecycle_source_key);
      for (const auto& attribute : event.attributes)
        occupied.insert(attribute.key);
    }
  }
  std::string candidate = "@@minera_footprints_case_id";
  std::size_t suffix = 0;
  while (occupied.contains(candidate))
    candidate = "@@minera_footprints_case_id_" + std::to_string(++suffix);
  return candidate;
}

bool has_column(const EventTable& table, std::string_view key) {
  return std::find(table.columns.begin(), table.columns.end(), key) !=
         table.columns.end();
}

std::optional<std::string> copy_alias_dtype(const EventTable& table,
                                            std::string_view source_key) {
  const auto source = std::find(table.columns.begin(), table.columns.end(),
                                source_key);
  if (source != table.columns.end()) {
    const auto index = static_cast<std::size_t>(source - table.columns.begin());
    return table.dtypes[index];
  }
  return std::nullopt;
}

void append_alias_column(EventTable& table, std::string_view key,
                         std::string_view source_key,
                         const std::vector<std::optional<EventAttribute>>& cells) {
  if (has_column(table, key)) return;
  if (cells.size() != table.rows.size())
    throw std::logic_error("footprints projection row count mismatch");
  std::optional<std::string> dtype;
  std::optional<EventTableCategoricalDtype> categorical_dtype;
  const bool had_categorical_metadata = !table.categorical_dtypes.empty();
  if (!table.dtypes.empty()) dtype = copy_alias_dtype(table, source_key);
  if (had_categorical_metadata) {
    const auto source = std::find(table.columns.begin(), table.columns.end(),
                                  source_key);
    if (source != table.columns.end()) {
      const auto index =
          static_cast<std::size_t>(source - table.columns.begin());
      categorical_dtype = table.categorical_dtypes[index];
    }
  }
  table.columns.emplace_back(key);
  if (dtype) {
    table.dtypes.push_back(std::move(*dtype));
    if (had_categorical_metadata)
      table.categorical_dtypes.push_back(std::move(categorical_dtype));
    else if (table.dtypes.back() == "category") {
      table.categorical_dtypes.assign(table.columns.size() - 1, std::nullopt);
      table.categorical_dtypes.push_back(std::nullopt);
    }
  } else if (!table.dtypes.empty()) {
    // The selected field has no exact source column in this projection.  Drop
    // the partial declaration rather than guessing a dtype for the alias.
    table.dtypes.clear();
    table.categorical_dtypes.clear();
  }
  for (std::size_t i = 0; i < table.rows.size(); ++i)
    table.rows[i].push_back(cells[i]);
}

std::vector<const Event*> source_events(const EventLog& log) {
  std::vector<const Event*> result;
  result.reserve(log.event_count());
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) result.push_back(&event);
  return result;
}

std::vector<const Trace*> source_traces_for_events(const EventLog& log) {
  std::vector<const Trace*> result;
  result.reserve(log.event_count());
  for (const auto& trace : log.traces)
    for (std::size_t i = 0; i < trace.events.size(); ++i)
      result.push_back(&trace);
  return result;
}

std::vector<std::string> resolve_case_ids_impl(
    const EventLog& log, std::string_view case_id_attribute) {
  validate_selector(case_id_attribute, "case");
  const bool canonical_case = canonical_case_selector(case_id_attribute);
  std::vector<std::string> result;
  result.reserve(log.traces.size());
  for (const auto& trace : log.traces) {
    if (trace.events.empty()) {
      if (canonical_case) {
        result.push_back(trace.case_id);
        continue;
      }
      const Event empty_event;
      const auto selected = selected_case_attribute(
          trace, empty_event, case_id_attribute);
      if (!selected || selected->is_null)
        throw std::invalid_argument("case selector is missing or null");
      result.push_back(selected->value);
      continue;
    }
    // A canonical selector reads the trace alone, the same for each event
    // (round ME: selecting it per event copied a cell for each of BPIC
    // 2017's 771k events, twice per open).
    if (canonical_case) {
      const auto selected = selected_case_attribute(trace, trace.events.front(), case_id_attribute);
      result.push_back(!selected || selected->is_null ? trace.case_id : selected->value);
      continue;
    }
    std::optional<std::string> value;
    for (const auto& event : trace.events) {
      const auto selected =
          selected_case_attribute(trace, event, case_id_attribute);
      if ((!selected || selected->is_null) && canonical_case) {
        if (!value) value = trace.case_id;
        continue;
      }
      if (!selected || selected->is_null)
        throw std::invalid_argument("case selector is missing or null");
      if (!value) value = selected->value;
      if (*value != selected->value)
        throw std::invalid_argument(
            "case selector must be constant within each trace");
    }
    result.push_back(*value);
  }
  return result;
}

}  // namespace

Footprint discover_footprints(const EventLog& log) {
  return discover_footprints(log, FootprintsDiscoveryOptions{});
}

Footprint discover_footprints(const EventLog& log,
                              const FootprintsDiscoveryOptions& options) {
  return footprints_detail::EntireEventLogFootprintsDiscovery::apply(
      log, discovery_parameters(options));
}

std::vector<Footprint> discover_trace_footprints(const EventLog& log) {
  return discover_trace_footprints(log, FootprintsDiscoveryOptions{});
}

std::vector<Footprint> discover_trace_footprints(
    const EventLog& log, const FootprintsDiscoveryOptions& options) {
  return footprints_detail::TraceByTraceFootprintsDiscovery::apply(
      log, discovery_parameters(options));
}

Footprint discover_footprints(const EventTable& table,
                              const FootprintsDiscoveryOptions& options) {
  validate_discovery_options(options);
  return footprints_detail::EntireDataframeFootprintsDiscovery::apply(
      table, discovery_parameters(options));
}

Footprint discover_footprints(const LazyEventTable& table,
                              const FootprintsDiscoveryOptions& options) {
  validate_discovery_options(options);
  return footprints_detail::PolarsLazyframesFootprintsDiscovery::apply(
      table, discovery_parameters(options));
}

namespace {

// `keep_attributes` false: the traces and events leave their attribute lists
// behind (footprints and the DFG read only the projected activity and case),
// so a big log is not copied whole (round KT: 0.6 GB on a 194k-event log).
EventLog project_footprints_event_log(const EventLog& log, const FootprintsDiscoveryOptions& options,
                                      bool keep_attributes) {
  validate_discovery_options(options);
  const auto case_ids = resolve_case_ids_impl(log, options.case_id_attribute);
  EventLog result;
  if (keep_attributes) {
    result = log;
  } else {
    result.attributes = log.attributes;
    result.metadata = log.metadata;
    result.dataframe_columns = log.dataframe_columns;
    // Each event starts empty: the loop below sets its activity and case,
    // all that footprints and the DFG read (round LP: copying the events and
    // then dropping their attributes was half of BPIC 2017's 4 s stage and
    // Road Traffic Fines' open peak).
    result.traces.reserve(log.traces.size());
    for (const auto& source : log.traces) {
      Trace trace;
      trace.case_id = source.case_id;
      trace.case_id_state = source.case_id_state;
      trace.case_id_source_key = source.case_id_source_key;
      trace.case_id_attribute = source.case_id_attribute;
      trace.case_id_source_position = source.case_id_source_position;
      trace.events.resize(source.events.size());
      result.traces.push_back(std::move(trace));
    }
  }
  for (std::size_t trace_index = 0; trace_index < result.traces.size();
       ++trace_index) {
    auto& trace = result.traces[trace_index];
    trace.case_id = case_ids[trace_index];
    const bool canonical_case =
        canonical_case_selector(options.case_id_attribute);
    if (!canonical_case) {
      trace.case_id_state = FirstClassAttributeState::kPresent;
      trace.case_id_source_key = options.case_id_attribute;
    }
    if (!trace.events.empty()) {
      const auto selected_case = selected_case_attribute(
          log.traces[trace_index], log.traces[trace_index].events.front(),
          options.case_id_attribute);
      if (selected_case && !selected_case->is_null) {
        auto projected_case = *selected_case;
        projected_case.key = options.case_id_attribute;
        trace.case_id_attribute = plain_attribute(
            std::move(projected_case), options.case_id_attribute);
      }
    }
    // The activity log of concept:name reads each event's activity in place
    // (round ME): the cell selected_event_attribute copies holds the same
    // text and null state.
    if (!keep_attributes && options.activity_attribute == "concept:name") {
      for (std::size_t event_index = 0; event_index < trace.events.size(); ++event_index) {
        const auto& source_event = log.traces[trace_index].events[event_index];
        if (!source_event.has_activity() || source_event.activity_state == FirstClassAttributeState::kNull ||
            (source_event.activity_attribute && source_event.activity_attribute->is_null))
          throw std::invalid_argument("KeyError: '" + options.activity_attribute + "'");
        auto& event = trace.events[event_index];
        event.activity = source_event.activity_attribute ? source_event.activity_attribute->value : source_event.activity;
        event.activity_state = FirstClassAttributeState::kPresent;
        event.activity_source_key = options.activity_attribute;
      }
      continue;
    }
    for (std::size_t event_index = 0; event_index < trace.events.size();
         ++event_index) {
      const auto& source_event =
          log.traces[trace_index].events[event_index];
      auto selected_activity =
          selected_event_attribute(source_event, options.activity_attribute);
      // pm4py reads event[activity_key] of each event (round IB, observed
      // black-box: a CSV upload's log shape without the key's column).
      if (!selected_activity || selected_activity->is_null)
        throw std::invalid_argument("KeyError: '" + options.activity_attribute + "'");
      auto& event = trace.events[event_index];
      event.activity = std::move(selected_activity->value);
      event.activity_state = FirstClassAttributeState::kPresent;
      event.activity_source_key = options.activity_attribute;
      // The activity log's readers take the activity text alone (its null
      // cells raised above), so its events keep no cell or case of their own.
      if (!keep_attributes) continue;
      selected_activity->value = event.activity;
      selected_activity->key = options.activity_attribute;
      event.activity_attribute = plain_attribute(
          std::move(*selected_activity), options.activity_attribute);
      event.case_id = trace.case_id;
      event.case_id_state = trace.case_id_state;
      event.case_id_source_key = trace.case_id_source_key;
    }
  }
  return result;
}

}  // namespace

EventLog prepare_footprints_event_log(
    const EventLog& log, const FootprintsDiscoveryOptions& options) {
  return project_footprints_event_log(log, options, true);
}

EventLog prepare_footprints_activity_log(const EventLog& log, const FootprintsDiscoveryOptions& options) {
  return project_footprints_event_log(log, options, false);
}

std::optional<DistinctFootprintsLog> prepare_distinct_footprints_log(const EventLog& log,
                                                                     const FootprintsDiscoveryOptions& options) {
  validate_discovery_options(options);
  if (options.activity_attribute != "concept:name" || !canonical_case_selector(options.case_id_attribute))
    return std::nullopt;
  const auto text = [](const Event& event) -> const std::string& {
    return event.activity_attribute ? event.activity_attribute->value : event.activity;
  };
  // The distinct paths' logs, each with the events of the first trace on it.
  const auto of_paths = [&](DistinctFootprintsLog distinct, const std::vector<std::size_t>& first) {
    distinct.log.traces.resize(first.size());
    for (std::size_t p = 0; p < first.size(); ++p) {
      const auto& source = log.traces[first[p]];
      auto& trace = distinct.log.traces[p];
      trace.case_id = source.case_id;
      trace.case_id_state = source.case_id_state;
      trace.events.resize(source.events.size());
      for (std::size_t e = 0; e < source.events.size(); ++e) {
        trace.events[e].activity = text(source.events[e]);
        trace.events[e].activity_state = FirstClassAttributeState::kPresent;
        trace.events[e].activity_source_key = options.activity_attribute;
      }
    }
    return distinct;
  };
  if (const auto reads = detail::log_reads(log); reads && reads->plain_activities()) {
    const auto& ways = reads->variants();
    if (ways.size() > 1000 && ways.size() > log.traces.size() / 2) return std::nullopt;
    DistinctFootprintsLog distinct;
    std::vector<std::size_t> first;
    for (const auto& way : ways) {
      first.push_back(way.first_trace);
      distinct.counts.push_back(way.count);
    }
    return of_paths(std::move(distinct), first);
  }
  // What tells one path from another, asked of each trace on its own.
  std::vector<std::uint64_t> paths(log.traces.size());
  std::atomic<bool> plain{true};
  detail::in_parallel_parts(log.traces.size(), 10000, [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end && plain.load(std::memory_order_relaxed); ++t) {
      std::uint64_t path = log.traces[t].events.size();
      for (const auto& event : log.traces[t].events) {
        if (!event.has_activity() || event.activity_state == FirstClassAttributeState::kNull ||
            (event.activity_attribute && event.activity_attribute->is_null)) {
          plain = false;  // the whole log's pass names the error
          return;
        }
        path = (path ^ std::hash<std::string_view>{}(text(event))) * 0x9E3779B97F4A7C15ULL;
        path ^= path >> 29;
      }
      paths[t] = path;
    }
  });
  if (!plain) return std::nullopt;
  const auto same = [&](const Trace& left, const Trace& right) {
    return std::equal(left.events.begin(), left.events.end(), right.events.begin(), right.events.end(),
                      [&](const Event& a, const Event& b) { return text(a) == text(b); });
  };
  DistinctFootprintsLog distinct;
  std::vector<std::size_t> first;
  std::unordered_multimap<std::uint64_t, std::size_t> known;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto [begin, end] = known.equal_range(paths[t]);
    const auto found = std::find_if(begin, end, [&](const auto& entry) {
      return same(log.traces[first[entry.second]], log.traces[t]);
    });
    if (found != end) {
      ++distinct.counts[found->second];
      continue;
    }
    // Hardly a path is taken twice: nothing is gained.
    if (first.size() >= 1000 && first.size() > log.traces.size() / 2) return std::nullopt;
    known.emplace(paths[t], first.size());
    first.push_back(t);
    distinct.counts.push_back(1);
  }
  return of_paths(std::move(distinct), first);
}

Footprint discover_footprints(const DistinctFootprintsLog& distinct, const FootprintsDiscoveryOptions& options) {
  auto result = discover_footprints(distinct.log, options);
  // Each path's steps count once a trace that takes it.
  for (auto& [pair, count] : result.dfg) count = 0;
  for (std::size_t p = 0; p < distinct.log.traces.size(); ++p) {
    const auto& events = distinct.log.traces[p].events;
    for (std::size_t e = 1; e < events.size(); ++e)
      result.dfg[{events[e - 1].activity, events[e].activity}] += distinct.counts[p];
  }
  return result;
}

EventTable prepare_footprints_event_table(
    const EventLog& log, const FootprintsDiscoveryOptions& options) {
  validate_discovery_options(options);
  // A private grouping key prevents the conversion adapter from replacing a
  // genuine event column whose name is selected as the case identifier.
  LogConversionOptions conversion;
  conversion.case_id_key = unique_case_glue_key(log, options);
  auto table = event_log_to_table(log, conversion);
  table.validate();
  const auto events = source_events(log);
  const auto traces = source_traces_for_events(log);
  if (table.rows.size() != events.size() || events.size() != traces.size())
    throw std::logic_error("footprints projection row count mismatch");

  const auto event_cells = [&](std::string_view key) {
    std::vector<std::optional<EventAttribute>> cells;
    cells.reserve(events.size());
    for (const auto* event : events)
      cells.push_back(selected_event_attribute(*event, key));
    return cells;
  };
  const auto case_cells = [&]() {
    std::vector<std::optional<EventAttribute>> cells;
    cells.reserve(events.size());
    for (std::size_t i = 0; i < events.size(); ++i)
      cells.push_back(selected_case_attribute(*traces[i], *events[i],
                                              options.case_id_attribute));
    return cells;
  };
  const auto activity_source = activity_alias_key(options.activity_attribute)
                                   ? std::string_view{"concept:name"}
                                   : std::string_view{options.activity_attribute};
  const auto timestamp_source = options.timestamp_attribute == "timestamp"
                                    ? std::string_view{"time:timestamp"}
                                    : std::string_view{options.timestamp_attribute};
  append_alias_column(table, options.activity_attribute, activity_source,
                      event_cells(options.activity_attribute));
  append_alias_column(table, options.timestamp_attribute, timestamp_source,
                      event_cells(options.timestamp_attribute));
  append_alias_column(table, options.case_id_attribute, conversion.case_id_key,
                      case_cells());
  if (options.start_timestamp_attribute)
    append_alias_column(
        table, *options.start_timestamp_attribute,
        *options.start_timestamp_attribute == "timestamp"
            ? std::string_view{"time:timestamp"}
            : std::string_view{*options.start_timestamp_attribute},
                        event_cells(*options.start_timestamp_attribute));

  std::vector<std::size_t> order(table.rows.size());
  std::iota(order.begin(), order.end(), 0);
  std::stable_sort(order.begin(), order.end(), [&](std::size_t left,
                                                   std::size_t right) {
    return events[left]->input_order < events[right]->input_order;
  });
  std::vector<EventTable::Row> ordered_rows;
  ordered_rows.reserve(table.rows.size());
  for (const auto index : order)
    ordered_rows.push_back(std::move(table.rows[index]));
  table.rows = std::move(ordered_rows);
  if (table.index) {
    if (table.index->labels.size() != order.size())
      throw std::invalid_argument(
          "footprints projection index label count does not match rows");
    std::vector<EventTableIndexLabel> ordered_labels;
    ordered_labels.reserve(order.size());
    for (const auto index : order)
      ordered_labels.push_back(std::move(table.index->labels[index]));
    table.index->labels = std::move(ordered_labels);
  }
  table.validate();
  return table;
}

LazyEventTable prepare_footprints_lazy_table(
    const EventLog& log, const FootprintsDiscoveryOptions& options) {
  return LazyEventTable::from_table(
      prepare_footprints_event_table(log, options));
}

std::vector<std::string> resolve_footprints_case_ids(
    const EventLog& log, std::string_view case_id_attribute) {
  return resolve_case_ids_impl(log, case_id_attribute);
}

Footprint discover_dfg_footprints(
    const std::map<FootprintPair, std::uint64_t>& dfg) {
  return footprints_detail::DfgFootprintsDiscovery::apply(dfg);
}

Footprint discover_dfg_footprints(const DirectlyFollowsGraph& graph) {
  return footprints_detail::DfgFootprintsDiscovery::apply(graph);
}

FootprintViolations check_footprints_log_model(
    const Footprint& log, const Footprint& model,
    FootprintsLogModelOptions options) {
  return footprints_conformance::LogModelVariant::apply(log, model, options);
}

std::vector<FootprintViolations> check_footprints_log_model(
    const std::vector<Footprint>& log, const Footprint& model,
    FootprintsLogModelOptions options) {
  return footprints_conformance::LogModelVariant::apply_tracewise(log, model,
                                                                    options,
                                                                    options.case_id_attribute);
}

FootprintsExtensiveResult check_footprints_log_extensive(
    const Footprint& log, const Footprint& model) {
  return footprints_conformance::LogExtensiveVariant::apply(log, model);
}

std::vector<FootprintsExtensiveResult> check_footprints_trace_extensive(
    const std::vector<Footprint>& log, const Footprint& model,
    FootprintsTraceExtensiveOptions options) {
  return footprints_conformance::TraceExtensiveVariant::apply(log, model,
                                                                options,
                                                                options.case_id_attribute);
}

double fp_precision(const Footprint& log, const Footprint& model) {
  return footprints_conformance::EvaluationUtility::precision(log, model);
}

double fp_fitness(const Footprint& log, const Footprint& model,
                  const FootprintsExtensiveResult& conformance) {
  return footprints_conformance::EvaluationUtility::fitness(log, model,
                                                              conformance);
}

FootprintsFitnessSummary fp_fitness(
    const std::vector<Footprint>& log, const Footprint& model,
    const std::vector<FootprintsExtensiveResult>& conformance) {
  return footprints_conformance::EvaluationUtility::summarize(log, model,
                                                                conformance);
}

namespace detail {

FootprintsFitnessSummary trace_footprints_fitness(const EventLog& log, const FootprintsDiscoveryOptions& options,
                                                  const Footprint& model,
                                                  const FootprintsTraceExtensiveOptions& trace_options,
                                                  const std::vector<std::uint64_t>* counts) {
  if (counts && counts->size() != log.traces.size())
    throw std::logic_error("footprints fitness needs a count for each trace");
  const auto parameters = discovery_parameters(options);
  // Each part's traces: their footprints first, then their results, as the
  // whole log's are made (all footprints, then all results), so the error
  // raised is the one the whole log's pass raises: the first trace's
  // footprint error, else the first trace's result error.
  struct Part {
    std::size_t fit = 0;
    std::size_t traces = 0;
    Footprint flattened;
    FootprintsExtensiveResult conformance;
    std::exception_ptr discovery_error, result_error;
  };
  constexpr std::size_t kTracesPerPart = 2000;
  const std::size_t count = log.traces.size();
  const std::size_t part_count = std::max<std::size_t>(1, (count + kTracesPerPart - 1) / kTracesPerPart);
  std::vector<Part> parts(part_count);
  const bool literal = literal_activity_key_flag();
  const auto* cancel = work_cancel_hook();
  const auto run = [&](std::size_t first_part, std::size_t end_part) {
    const LiteralActivityKeyScope scope(literal);
    auto check_cancelled = work_cancel_check(cancel, 1);
    for (std::size_t p = first_part; p < end_part; ++p) {
      auto& part = parts[p];
      const std::size_t begin = std::min(count, p * kTracesPerPart), end = std::min(count, (p + 1) * kTracesPerPart);
      std::vector<Footprint> footprints;
      try {
        check_cancelled();
        footprints = footprints_detail::TraceByTraceFootprintsDiscovery::apply(log, parameters, begin, end);
        check_cancelled();
        if (counts)
          for (std::size_t t = begin; t < end; ++t)
            for (auto& [pair, count] : footprints[t - begin].dfg) count *= (*counts)[t];
      } catch (...) {
        part.discovery_error = std::current_exception();
        continue;
      }
      try {
        const auto results = check_footprints_trace_extensive(footprints, model, trace_options);
        check_cancelled();
        for (std::size_t t = 0; t < results.size(); ++t)
          if (results[t].is_footprints_fit) part.fit += counts ? (*counts)[begin + t] : 1;
        part.traces = results.size();
        part.flattened = footprints_conformance::EvaluationUtility::flatten(footprints);
        part.conformance = footprints_conformance::EvaluationUtility::flatten_conformance(results);
      } catch (...) {
        part.result_error = std::current_exception();
      }
    }
  };
  in_parallel_parts(part_count, 2, run);
  for (const auto& part : parts)
    if (part.discovery_error) std::rethrow_exception(part.discovery_error);
  for (const auto& part : parts)
    if (part.result_error) std::rethrow_exception(part.result_error);
  if (count == 0) return FootprintsFitnessSummary{};
  // Unions and (saturating) sums: the parts' flattened footprints and
  // results flatten to the whole log's.
  std::vector<Footprint> flattened;
  std::vector<FootprintsExtensiveResult> conformance;
  flattened.reserve(parts.size());
  conformance.reserve(parts.size());
  std::size_t fit = 0;
  for (auto& part : parts) {
    fit += part.fit;
    flattened.push_back(std::move(part.flattened));
    conformance.push_back(std::move(part.conformance));
  }
  FootprintsFitnessSummary result;
  const auto traces = counts ? std::accumulate(counts->begin(), counts->end(), std::uint64_t{0}) : count;
  result.perc_fit_traces = 100.0 * static_cast<double>(fit) / static_cast<double>(traces);
  result.log_fitness = footprints_conformance::EvaluationUtility::fitness(
      footprints_conformance::EvaluationUtility::flatten(flattened), model,
      footprints_conformance::EvaluationUtility::flatten_conformance(conformance));
  return result;
}

}  // namespace detail

}  // namespace minera
