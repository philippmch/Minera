#pragma once

#include "source_read_cancel.hpp"
#include "minera/csv_untimed_rows.hpp"

// Included in the server implementation namespace. The source owns every
// native view; publication is guarded independently of client cancellation.
// Returns the allocator's free pages to the system (glibc keeps them otherwise).
void minera_release_free_memory() {
#if defined(__GLIBC__)
  malloc_trim(0);
#elif defined(__APPLE__)
  malloc_zone_pressure_relief(nullptr, 0);
#endif
}

// Valid UTF-8 JSON under the shared policy (json_utf8.hpp): WTF-8
// surrogates as \uXXXX escapes, other ill-formed bytes as U+FFFD.
std::string active_source_safe_json(std::string_view input) {
  return minera::detail::repair_json_utf8(input);
}

std::string active_source_quote(std::string_view value) {
  return active_source_safe_json(minera::embedding_runtime::detail::escape_json(value));
}

std::string active_source_shape(minera::EventDataKind kind) {
  switch (kind) {
    case minera::EventDataKind::kEventLog: return "log";
    case minera::EventDataKind::kEventStream: return "stream";
    case minera::EventDataKind::kEventTable: return "dataframe";
    case minera::EventDataKind::kLazyEventTable: return "lazyframe";
  }
  throw std::invalid_argument("invalid native source kind");
}

minera::EventDataKind active_source_kind(std::string_view name) {
  if (name.empty() || name == "log") return minera::EventDataKind::kEventLog;
  if (name == "stream") return minera::EventDataKind::kEventStream;
  if (name == "dataframe") return minera::EventDataKind::kEventTable;
  if (name == "lazyframe") return minera::EventDataKind::kLazyEventTable;
  throw std::invalid_argument("mining_input_shape must be log, stream, dataframe or lazyframe");
}

std::string active_source_field(const httplib::Request& request, std::string_view name) {
  audit_form_field(name);
  const std::string key(name);
  return request.has_file(key) ? form_field(request, key)
      : request.has_param(key) ? request.get_param_value(key) : std::string{};
}

bool active_source_supplied(const httplib::Request& request, std::string_view name) {
  audit_form_field(name);
  return request.has_file(std::string(name)) || request.has_param(std::string(name));
}

// The role whose selected column `value` names (one of `s`'s members).
minera::FirstClassAttributeRole selector_role(const minera::ActiveSourceSelectors& s,
                                              const std::string& value) {
  if (&value == &s.case_id_key) return minera::FirstClassAttributeRole::kCaseId;
  if (&value == &s.activity_key) return minera::FirstClassAttributeRole::kActivity;
  if (&value == &s.timestamp_key) return minera::FirstClassAttributeRole::kTimestamp;
  return minera::FirstClassAttributeRole::kNone;
}

// The completion key pm4py's correlation miner is given on the same input
// (round FS): a supplied text as written, else the formatted frame's
// time:timestamp on a CSV source, else the selected key.
std::string correlation_reference_timestamp_key(const httplib::Request& request,
    const minera::CorrelationMinerOptions& options, bool csv_source) {
  if (active_source_supplied(request, "correlation_timestamp_attribute"))
    return active_source_field(request, "correlation_timestamp_attribute");
  return csv_source ? std::string("time:timestamp") : options.timestamp_attribute;
}

// Unsupplied keys take the source's selected columns. On a CSV source
// (`csv_frame`) a supplied case:concept:name, concept:name or time:timestamp
// reads the selected column, as format_dataframe's copy holds it (round BO,
// csv_frame_key).
template <typename Supplied>
void overlay_active_source_selectors(minera::MineParams& p,
    const minera::ActiveSourceSelectors& s, const Supplied& supplied,
    const std::vector<std::string>* csv_columns = nullptr) {
  const bool csv_frame = csv_columns != nullptr;
  const auto set = [&](std::string_view control, std::string& target, const std::string& value) {
    if (!supplied(control)) target = value;
    else if (csv_frame) target = csv_frame_key(s, selector_role(s, value), target, csv_columns);
  };
  set("alpha_case_id_attribute", p.alpha.case_id_attribute, s.case_id_key);
  set("alpha_activity_attribute", p.alpha.activity_attribute, s.activity_key);
  set("alpha_timestamp_attribute", p.alpha.timestamp_attribute, s.timestamp_key);
  set("heuristic_case_id_attribute", p.heuristic.case_id_attribute, s.case_id_key);
  set("heuristic_activity_attribute", p.heuristic.activity_attribute, s.activity_key);
  set("heuristic_timestamp_attribute", p.heuristic.timestamp_attribute, s.timestamp_key);
  set("inductive_case_id_key", p.inductive.case_id_key, s.case_id_key);
  set("inductive_activity_key", p.inductive.activity_key, s.activity_key);
  set("inductive_timestamp_key", p.inductive.timestamp_key, s.timestamp_key);
  set("powl_case_id_key", p.powl.case_id_key, s.case_id_key);
  set("powl_activity_key", p.powl.activity_key, s.activity_key);
  set("powl_timestamp_key", p.powl.timestamp_key, s.timestamp_key);
  set("token_replay_activity_attribute", p.token_replay.activity_attribute, s.activity_key);
  set("footprints_case_id_attribute", p.footprints.case_id_attribute, s.case_id_key);
  set("footprints_activity_attribute", p.footprints.activity_attribute, s.activity_key);
  set("footprints_timestamp_attribute", p.footprints.timestamp_attribute, s.timestamp_key);
  set("log_skeleton_case_id_key", p.log_skeleton.case_id_key, s.case_id_key);
  set("log_skeleton_activity_attribute", p.log_skeleton.activity_key, s.activity_key);
  set("declare_case_id_key", p.declare_options.case_id_key, s.case_id_key);
  set("declare_activity_attribute", p.declare_options.activity_key, s.activity_key);
  set("declare_conformance_case_id_key", p.declare_conformance_options.case_id_key, s.case_id_key);
  set("declare_activity_attribute", p.declare_conformance_options.activity_key, s.activity_key);
  set("transition_case_id_attribute", p.transition_system.case_id_key, s.case_id_key);
  set("transition_activity_attribute", p.transition_system.activity_key, s.activity_key);
  set("minimum_self_distance_case_id_key", p.minimum_self_distance.case_id_key, s.case_id_key);
  set("minimum_self_distance_activity_key", p.minimum_self_distance.activity_key, s.activity_key);
  set("correlation_case_id_attribute", p.correlation.case_id_attribute, s.case_id_key);
  set("correlation_activity_attribute", p.correlation.activity_attribute, s.activity_key);
  set("correlation_timestamp_attribute", p.correlation.timestamp_attribute, s.timestamp_key);
  set("spectrum_case_id_key", p.spectrum.case_id_attribute, s.case_id_key);
  set("spectrum_activity_key", p.spectrum.activity_attribute, s.activity_key);
  set("spectrum_timestamp_key", p.spectrum.timestamp_attribute, s.timestamp_key);
  set("batch_case_id_attribute", p.batch_options.case_id_attribute, s.case_id_key);
  set("batch_activity_attribute", p.batch_options.activity_attribute, s.activity_key);
  set("batch_timestamp_attribute", p.batch_options.timestamp_attribute, s.timestamp_key);
  set("batch_resource_attribute", p.batch_options.resource_attribute, s.resource_key);
  set("temporal_case_id_attribute", p.temporal_profile.case_id_attribute, s.case_id_key);
  set("temporal_activity_attribute", p.temporal_profile.activity_attribute, s.activity_key);
  if (!supplied("temporal_source_timestamp_attribute") && !supplied("temporal_source_completion_timestamp_attribute"))
    p.temporal_profile.source_timestamp_attribute = s.timestamp_key;
  else if (csv_frame)
    p.temporal_profile.source_timestamp_attribute = csv_frame_key(s, minera::FirstClassAttributeRole::kTimestamp,
                                                                  p.temporal_profile.source_timestamp_attribute,
                                                                  csv_columns);
  if (!supplied("temporal_target_timestamp_attribute") && !supplied("temporal_target_start_timestamp_attribute"))
    p.temporal_profile.target_timestamp_attribute = s.timestamp_key;
  else if (csv_frame)
    p.temporal_profile.target_timestamp_attribute = csv_frame_key(s, minera::FirstClassAttributeRole::kTimestamp,
                                                                  p.temporal_profile.target_timestamp_attribute,
                                                                  csv_columns);
  set("dfg_case_id_attribute", p.dfg_table_options.case_id_attribute, s.case_id_key);
  set("dfg_activity_attribute", p.dfg_table_options.activity_attribute, s.activity_key);
  set("dfg_timestamp_attribute", p.dfg_table_options.timestamp_attribute, s.timestamp_key);
}

bool cached_source_uses_bound_defaults(const MinedSession& session,
    bool explicit_flat = false) {
  return session.active_source && (session.active_source_native_dispatch || explicit_flat);
}

void overlay_cached_source_selectors(const httplib::Request& request,
    const MinedSession& session, minera::MineParams& params,
    bool explicit_flat = false) {
  if (cached_source_uses_bound_defaults(session, explicit_flat))
    overlay_active_source_selectors(params, session.active_source->selectors(),
        [&](std::string_view key) {return active_source_supplied(request, key);},
        session.active_source->file().format == "csv" ? &session.active_source->original_table().columns : nullptr);
}

void overlay_cached_source_selectors(const httplib::Request& request,
    const MinedSession& session, minera::EvaluationParams& params,
    bool explicit_flat = false) {
  if (!cached_source_uses_bound_defaults(session, explicit_flat)) return;
  const auto& selectors = session.active_source->selectors();
  const auto& source = *session.active_source;
  const auto set = [&](std::string_view name, std::string& activity, std::string& case_id) {
    if (!active_source_supplied(request, std::string(name) + "_activity_attribute")) activity = selectors.activity_key;
    else activity = csv_frame_key(source, minera::FirstClassAttributeRole::kActivity, activity);
    if (!active_source_supplied(request, std::string(name) + "_case_id_attribute")) case_id = selectors.case_id_key;
    else case_id = csv_frame_key(source, minera::FirstClassAttributeRole::kCaseId, case_id);
  };
  set("evaluation", params.replay_fitness_options.activity_attribute, params.replay_fitness_options.case_id_attribute);
  set("evaluation", params.precision_options.activity_attribute, params.precision_options.case_id_attribute);
  set("evaluation", params.generalization_options.activity_attribute, params.generalization_options.case_id_attribute);
  set("evaluation", params.composite_options.activity_attribute, params.composite_options.case_id_attribute);
}

void bind_imported_csv_source_selectors(const minera::CsvEventData& data,
    const minera::CsvImportOptions& options,
    const std::map<std::string, std::string>& literal,
    minera::ActiveSourceSelectors& selectors) {
  // The native importer may resolve its standard aliases while retaining the
  // actual physical headers. Bind defaults to that source, without changing
  // the requested importer controls or any literal selector.
  const auto has_column = [&](std::string_view name) {
    return std::find(data.table.columns.begin(), data.table.columns.end(), name) != data.table.columns.end();
  };
  const minera::Trace* first_trace = data.log.traces.empty() ? nullptr : &data.log.traces.front();
  const minera::Event* first_event = nullptr;
  for (const auto& trace : data.log.traces) {
    if (!trace.events.empty()) { first_event = &trace.events.front(); break; }
  }
  const auto bind = [&](std::string_view key, std::string& selected,
      std::string_view imported, std::initializer_list<std::string_view> aliases) {
    if (literal.contains(std::string(key)) || has_column(selected)) return;
    if (std::find(aliases.begin(), aliases.end(), selected) == aliases.end()) return;
    if (std::find(aliases.begin(), aliases.end(), imported) != aliases.end() && has_column(imported)) {
      selected = imported;
      return;
    }
    // Header-only CSV has no role-bearing events. The same exact-first alias
    // order as the native importer still identifies its selected column.
    for (const auto alias : aliases) {
      if (has_column(alias)) { selected = alias; return; }
    }
  };
  if (options.allow_case_id_aliases)
    bind("case_id_key", selectors.case_id_key,
        first_trace ? first_trace->case_id_source_key : std::string_view{},
        {"case_id", "case:concept:name"});
  bind("activity_key", selectors.activity_key,
      first_event ? first_event->activity_source_key : std::string_view{},
      {"activity", "concept:name"});
  bind("timestamp_key", selectors.timestamp_key,
      first_event ? first_event->timestamp_source_key : std::string_view{},
      {"timestamp", "time:timestamp"});
  bind("resource_key", selectors.resource_key,
      first_event ? first_event->resource_source_key : std::string_view{},
      {"resource", "org:resource"});
  bind("lifecycle_key", selectors.lifecycle_key,
      first_event ? first_event->lifecycle_source_key : std::string_view{},
      {"lifecycle", "lifecycle:transition"});
}

// Typed filter values matched as the app shows the cells (round LM-C; Philipp
// on the friendly filters: "do as best"). pm4py compares a typed text with
// the cell text, so "2" never finds a float cell "2.0", "true" never finds
// "True" and "2011-10-11" never finds "2011-10-11 00:00:00". With
// match_shown_values=true (the Filters panel sends it) a value the cells do
// not hold verbatim becomes the cell text it equals as a number, a boolean
// or a date and time; the expert and reference call forms stay strict.
namespace shown_values {

std::optional<double> number(std::string_view text) {
  while (!text.empty() && std::isspace(static_cast<unsigned char>(text.front()))) text.remove_prefix(1);
  while (!text.empty() && std::isspace(static_cast<unsigned char>(text.back()))) text.remove_suffix(1);
  if (text.empty() || text.size() > 64) return std::nullopt;
  for (const char c : text)
    if (!std::isdigit(static_cast<unsigned char>(c)) && c != '.' && c != '-' && c != '+' && c != 'e' && c != 'E') return std::nullopt;
  const std::string copy(text);
  char* end = nullptr;
  const double value = std::strtod(copy.c_str(), &end);
  if (end != copy.c_str() + copy.size() || !std::isfinite(value)) return std::nullopt;
  return value;
}

std::optional<bool> boolean(std::string_view text) {
  std::string lower;
  for (const char c : text) if (!std::isspace(static_cast<unsigned char>(c))) lower += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  if (lower == "true") return true;
  if (lower == "false") return false;
  return std::nullopt;
}

// "YYYY-MM-DD[( |T)HH:MM[:SS[.fff]]][Z|+HH:MM]" as its wall time
// "YYYY-MM-DD HH:MM:SS.fffffffff" and its offset ("" when none).
std::optional<std::pair<std::string, std::string>> instant(std::string_view text) {
  while (!text.empty() && std::isspace(static_cast<unsigned char>(text.front()))) text.remove_prefix(1);
  while (!text.empty() && std::isspace(static_cast<unsigned char>(text.back()))) text.remove_suffix(1);
  const auto digits = [&](std::size_t at, std::size_t n) {
    if (at + n > text.size()) return false;
    for (std::size_t i = 0; i < n; ++i) if (!std::isdigit(static_cast<unsigned char>(text[at + i]))) return false;
    return true;
  };
  if (!digits(0, 4) || text.size() < 10 || text[4] != '-' || !digits(5, 2) || text[7] != '-' || !digits(8, 2)) return std::nullopt;
  std::string wall(text.substr(0, 10));
  std::string clock = "00:00:00", fraction;
  std::size_t at = 10;
  if (at < text.size() && (text[at] == ' ' || text[at] == 'T')) {
    if (!digits(at + 1, 2) || at + 3 >= text.size() || text[at + 3] != ':' || !digits(at + 4, 2)) return std::nullopt;
    clock = std::string(text.substr(at + 1, 5)) + ":00";
    at += 6;
    if (at < text.size() && text[at] == ':') {
      if (!digits(at + 1, 2)) return std::nullopt;
      clock.replace(6, 2, text.substr(at + 1, 2));
      at += 3;
      if (at < text.size() && text[at] == '.') {
        ++at;
        while (at < text.size() && std::isdigit(static_cast<unsigned char>(text[at]))) fraction += text[at++];
      }
    }
  }
  while (!fraction.empty() && fraction.back() == '0') fraction.pop_back();
  std::string offset(text.substr(at));
  if (offset == "Z" || offset == "+00:00" || offset == "-00:00" || offset == "+0000") offset = "+00:00";
  else if (!offset.empty() && !((offset.size() == 6 && (offset[0] == '+' || offset[0] == '-') && offset[3] == ':') ||
                                (offset.size() == 5 && (offset[0] == '+' || offset[0] == '-'))))
    return std::nullopt;
  if (offset.size() == 5) offset.insert(3, ":");
  return std::pair{wall + " " + clock + (fraction.empty() ? "" : "." + fraction), offset};
}

bool equal_as_shown(std::string_view typed, std::string_view cell) {
  if (const auto left = number(typed)) {
    const auto right = number(cell);
    return right && *left == *right;
  }
  if (const auto left = boolean(typed)) {
    const auto right = boolean(cell);
    return right && *left == *right;
  }
  if (const auto left = instant(typed)) {
    const auto right = instant(cell);
    // A value typed without an offset matches the shown wall time whatever the cell's offset.
    return right && left->first == right->first && (left->second.empty() || left->second == right->second);
  }
  return false;
}

// The texts of `key`'s cells in the log: an event attribute of that key, else
// the first-class field read under it (activity, resource, timestamp,
// lifecycle) as the filters read them.
std::set<std::string> cell_texts(const minera::EventLog& log, std::string_view key) {
  std::set<std::string> texts;
  const auto first_class = [&](const minera::Event& event) -> const std::string* {
    const auto is = [&](std::string_view canonical, const std::string& source) {return (source.empty() ? canonical : std::string_view(source)) == key;};
    if ((key.empty() || is("concept:name", event.activity_source_key)) && event.has_activity()) return &event.activity;
    if (is("org:resource", event.resource_source_key) && event.has_resource()) return &event.resource;
    if (is("time:timestamp", event.timestamp_source_key) && event.has_timestamp()) return &event.timestamp;
    if (is("lifecycle:transition", event.lifecycle_source_key) && event.has_lifecycle()) return &event.lifecycle;
    return nullptr;
  };
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) {
      bool found = false;
      for (const auto& entry : event.attributes)
        if (entry.key == key) {if (!entry.is_null) texts.insert(entry.value); found = true; break;}
      if (!found)
        if (const auto* value = first_class(event)) texts.insert(*value);
    }
  return texts;
}

// `typed` as the cell text it equals as shown; itself when the cells hold it
// verbatim or none equals it.
std::string as_cell_text(const std::string& typed, const std::set<std::string>& texts) {
  if (texts.contains(typed)) return typed;
  for (const auto& text : texts)
    if (equal_as_shown(typed, text)) return text;
  return typed;
}

}  // namespace shown_values

// An upload's unfiltered source as one read built it, and the controls that
// read depended on (see import_reuse_key). Round LR: every filter the app
// applies re-sends the upload, which was read again from scratch (9 of a
// filtered re-mine's 31 s on Road Traffic Fines); a read of the same bytes
// under the same controls reuses the source the open read instead.
struct ReusableImport {
  std::shared_ptr<const minera::ActiveEventSource> source;
  std::string key;
  // The rows the read left out for their time (round LM-C5), named again in
  // the reusing mine's answer.
  minera::CsvUntimedRows untimed;
};

// The read controls of an upload mined as a grouped log (format auto, the
// EventLog shape, no literal selectors); empty where reading may depend on
// more (a table, another shape, literal selectors), which never reuse.
std::string import_reuse_key(bool xes, bool allow_legacy_csv_log, bool xes_legacy_log,
                             const minera::MineParams& params) {
#if defined(__GLIBCXX__) && defined(__x86_64__)
  // Every read control is part of the key: a field added to either options
  // struct changes its size here, and belongs in the key below (`input_text`
  // and `cancelled` change nothing that is read).
  static_assert(sizeof(minera::XesImportOptions) == 384, "add the new XES read control to import_reuse_key");
  static_assert(sizeof(minera::CsvImportOptions) == 208, "add the new CSV read control to import_reuse_key");
#endif
  std::string key;
  const auto add = [&](std::string_view part) {
    key += std::to_string(part.size());
    key += ':';
    key += part;
  };
  const auto flag = [&](bool value) { key += value ? '1' : '0'; };
  flag(xes); flag(allow_legacy_csv_log); flag(xes_legacy_log);
  // Whether the read left out rows (CSV, round LM-C5) or events (XES, round
  // LM-C6) without a readable time (csv_untimed_rows.hpp) changes what it holds.
  flag(minera::csv_drop_unreadable_times());
  // So does keeping case ids and activities as written (round LM-C150).
  flag(minera::csv_ids_as_written());
  // And when a step without a start begins (round LM-C258).
  flag(minera::blank_starts_at_end());
  if (xes) {
    const auto& x = params.xes;
    key += std::to_string(static_cast<int>(x.variant));
    add(x.case_attribute); add(x.activity_attribute); add(x.timestamp_attribute);
    add(x.resource_attribute); add(x.lifecycle_attribute);
    flag(x.require_timestamp); flag(x.timestamp_sort); flag(x.reverse_sort); flag(x.keep_offsets);
    add(std::to_string(x.max_traces));
    add(std::to_string(x.attributes_to_read.size()));
    for (const auto& name : x.attributes_to_read) add(name);
    add(std::to_string(x.max_decompressed_bytes));
    flag(x.return_legacy_log_object); flag(x.return_pl_lazyframe);
    flag(x.conversion_case_id_key.has_value()); add(x.conversion_case_id_key.value_or(""));
    flag(x.conversion_case_attribute_prefix.has_value()); add(x.conversion_case_attribute_prefix.value_or(""));
    flag(x.conversion_stream_postprocessing); flag(x.conversion_deepcopy);
    flag(x.conversion_include_case_attributes); flag(x.conversion_compress);
    flag(x.conversion_extensions.has_value());
    if (x.conversion_extensions)
      for (const auto& extension : *x.conversion_extensions) {
        add(extension.name); add(extension.prefix); add(extension.uri);
      }
  } else {
    const auto& c = params.csv;
    add(c.case_id_column); add(c.activity_column); add(c.timestamp_column);
    add(c.resource_column); add(c.lifecycle_column);
    flag(c.require_timestamp_column); flag(c.has_header); flag(c.trim_fields);
    key += c.delimiter;
    flag(c.allow_case_id_aliases); flag(c.keep_na_first_class_values);
    // The legacy-log fallback reads this; a reused source never fell back.
    flag(params.correlation_variants.empty());
  }
  return key;
}

// The filters of a request on a log it gives up, in their order: `filter` (its
// columns named as the log holds them), then the segment, path and LTL ones.
minera::EventLog requested_filters_applied(minera::EventLog&& original, const minera::MineParams& params,
                                           minera::LogFilterOptions filter, bool match_shown_values) {
  if (match_shown_values && filter.attribute_value_repetition && !filter.attribute_value_repetition->value.empty()) {
    auto& repetition = *filter.attribute_value_repetition;
    const auto& named = repetition.attribute_key;
    const std::string key = named == "activity" || named == "concept:name" ? std::string() : named;
    repetition.value = shown_values::as_cell_text(repetition.value, shown_values::cell_texts(original, key));
  }
  auto log = filter.any() ? minera::filter_event_log(std::move(original), filter) : std::move(original);
  if (params.segment_enabled && params.segment) log = minera::filter_segments(log, *params.segment);
  if (params.path_enabled && params.path) log = minera::filter_adjacent_path(log, *params.path);
  if (params.ltl_enabled && params.ltl) {
    auto ltl = *params.ltl;
    if (match_shown_values) {
      const auto texts = shown_values::cell_texts(log, ltl.attribute_key);
      for (auto& value : ltl.attribute_values) value = shown_values::as_cell_text(value, texts);
    }
    log = minera::filter_ltl_event_log(log, ltl);
  }
  return log;
}

// `reuse` offers a source an earlier read built (see ReusableImport): taken
// when it holds the same bytes under the same name and read controls.
// `imported` receives the unfiltered source this call read or reused, with
// its key, where a later read may reuse it. `before_copy` is told how many
// events a filter keeps, and how many of them it copies as they are, the rest
// held with the whole log; no such number where it may change them. It may
// throw.
minera::ActiveEventSource prepare_active_event_source(
    const httplib::Request& request, const std::string& bytes,
    const std::string& dataset, minera::MineParams& params,
    std::string* paired_csv_error = nullptr, bool allow_legacy_csv_log = false, bool xes_legacy_log = false,
    const ReusableImport* reuse = nullptr, ReusableImport* imported = nullptr,
    const std::function<void(std::size_t, std::optional<std::size_t>)>& before_copy = {}) {
  auto format = active_source_field(request, "mining_input_format");
  if (format.empty()) format = "auto";
  if (format != "auto" && format != "table")
    throw std::invalid_argument("mining_input_format must be auto or table");
  const auto kind = active_source_kind(active_source_field(request, "mining_input_shape"));
  const bool xes = format == "auto" && looks_like_xes(dataset, bytes);
  minera::ActiveSourceSelectors selectors;
  if (format != "table") {
    if (xes) {
      selectors = {"case:" + params.xes.case_attribute, params.xes.activity_attribute,
          params.xes.timestamp_attribute, params.xes.resource_attribute, params.xes.lifecycle_attribute};
    } else {
      selectors = {params.csv.case_id_column, params.csv.activity_column,
          params.csv.timestamp_column, params.csv.resource_column, params.csv.lifecycle_column};
    }
  }
  const auto literal = active_source_supplied(request, "mining_selectors_json")
      ? minera::parse_workflow_selector_strings_json(active_source_field(request, "mining_selectors_json"))
      : std::map<std::string, std::string>{};
  for (const auto& [key, value] : literal) {
    if (key == "case_id_key") selectors.case_id_key = value;
    else if (key == "activity_key") selectors.activity_key = value;
    else if (key == "timestamp_key") selectors.timestamp_key = value;
    else if (key == "resource_key") selectors.resource_key = value;
    else if (key == "lifecycle_key") selectors.lifecycle_key = value;
    else throw std::invalid_argument("unsupported literal mining source selector: " + key);
  }
  if (format != "table" && !literal.empty()) {
    if (xes) {
      if (literal.contains("case_id_key")) params.xes.case_attribute = selectors.case_id_key.starts_with("case:") ? selectors.case_id_key.substr(5) : selectors.case_id_key;
      if (literal.contains("activity_key")) params.xes.activity_attribute = selectors.activity_key;
      if (literal.contains("timestamp_key")) params.xes.timestamp_attribute = selectors.timestamp_key;
      if (literal.contains("resource_key")) params.xes.resource_attribute = selectors.resource_key;
      if (literal.contains("lifecycle_key")) params.xes.lifecycle_attribute = selectors.lifecycle_key;
    } else {
      if (literal.contains("case_id_key")) params.csv.case_id_column = selectors.case_id_key;
      if (literal.contains("activity_key")) params.csv.activity_column = selectors.activity_key;
      if (literal.contains("timestamp_key")) params.csv.timestamp_column = selectors.timestamp_key;
      if (literal.contains("resource_key")) params.csv.resource_column = selectors.resource_key;
      if (literal.contains("lifecycle_key")) params.csv.lifecycle_column = selectors.lifecycle_key;
    }
  }
  if (format == "table" || kind != minera::EventDataKind::kEventLog || !literal.empty())
    overlay_active_source_selectors(params, selectors,
        [&](std::string_view key) {return active_source_supplied(request, key);});
  bool fell_back = false;
  const auto import = [&] {
    // Round NU: the source keeps the file's bytes; a large file's are copied
    // while it is read.
    std::future<std::string> copied;
    if (constexpr std::size_t kCopiedBeside = std::size_t{16} << 20; bytes.size() >= kCopiedBeside) {
      try {
        copied = std::async(std::launch::async, [&bytes] { return bytes; });
      } catch (const std::system_error&) {  // no thread to be had
      }
    }
    minera::ActiveSourceFile file{dataset, format == "table" ? "table" : xes ? "xes" : "csv",
                                  copied.valid() ? std::string() : bytes};
    const auto whole_file = [&]() -> minera::ActiveSourceFile&& {
      if (copied.valid()) file.bytes = copied.get();
      return std::move(file);
    };
    if (format == "table")
      return minera::ActiveEventSource::from_table(minera::parse_event_table_json(bytes), whole_file(), selectors, kind);
    SourceReadStream input(bytes);
    // The read-cancel hook also reaches the work after the last slice: the
    // XES parse, the CSV importer's grouping and the source build poll it.
    const auto cancelled = source_read_cancel_hook();
    // An XES input follows pm4py's read_xes frame: its log holds the frame's
    // cases (traces that share a case id are one case, a trace without events
    // is no case) and its table the frame's rows in file order.
    if (xes) {
      auto xes_options = params.xes;
      xes_options.cancelled = cancelled;
      xes_options.share_cells = true;
      xes_options.input_text = &bytes;
      auto imported = minera::import_xes_event_log(input, xes_options);
      // A workbench's EventLog of an XES upload is read_xes' legacy log
      // (round JR, observed black-box): the file's traces as they stand,
      // traces that share a name apart; the frame's columns type its objects.
      if (xes_legacy_log && kind == minera::EventDataKind::kEventLog) {
        imported.dataframe_columns = std::make_shared<minera::DataFrameColumns>(minera::xes_dataframe_columns(imported));
        return minera::ActiveEventSource::from_log(std::move(imported), whole_file(), selectors, kind);
      }
      return minera::ActiveEventSource::from_xes_frame(std::move(imported), whole_file(), selectors, kind, cancelled);
    }
    try {
      auto csv_options = params.csv;
      csv_options.cancelled = cancelled;
      csv_options.share_cells = true;
      csv_options.input_text = &bytes;
      auto data = minera::import_csv_event_data(input, csv_options);
      check_source_read_cancelled();
      bind_imported_csv_source_selectors(data, params.csv, literal, selectors);
      if (kind != minera::EventDataKind::kEventLog || !literal.empty())
        overlay_active_source_selectors(params, selectors,
            [&](std::string_view key) {return active_source_supplied(request, key);}, &data.table.columns);
      return minera::ActiveEventSource::from_csv(std::move(data), whole_file(), selectors, kind, cancelled);
    } catch (const minera::OperationCancelled&) {
      throw;  // a canceled read is not retried as a legacy log
    } catch (const std::exception& error) {
      if (!allow_legacy_csv_log || kind != minera::EventDataKind::kEventLog || !params.correlation_variants.empty()) throw;
      if (paired_csv_error) *paired_csv_error = error.what();
      fell_back = true;
      SourceReadStream legacy(bytes);
      // A valid grouped-log input can have an invalid flat-table schema.
      // Preserve its actual native log instead of silently repairing headers.
      return minera::ActiveEventSource::from_log(minera::import_csv_event_log(legacy, params.csv),
          minera::ActiveSourceFile{dataset, "csv", bytes}, selectors, kind);
    }
  };
  // The fallback to a legacy grouped log (a CSV whose table is refused) is
  // never offered for reuse: its paired-import error belongs to the read.
  const auto reuse_key = format == "auto" && kind == minera::EventDataKind::kEventLog && literal.empty()
      ? import_reuse_key(xes, allow_legacy_csv_log, xes_legacy_log, params) : std::string();
  const bool reusable = !reuse_key.empty() && reuse && reuse->source && reuse->key == reuse_key &&
                        reuse->source->file().name == dataset && reuse->source->file().bytes == bytes;
  auto source = reusable ? *reuse->source : import();
  if (reusable) {
    selectors = source.selectors();
    if (auto* record = minera::csv_untimed_rows_record()) *record = reuse->untimed;
  }
  if (imported && !reuse_key.empty() && !fell_back) {
    const auto* record = minera::csv_untimed_rows_record();
    *imported = ReusableImport{std::make_shared<const minera::ActiveEventSource>(source), reuse_key,
                               record ? *record : minera::CsvUntimedRows{}};
  }
  if (params.filter.any() || (params.segment_enabled && params.segment) ||
      (params.path_enabled && params.path) || (params.ltl_enabled && params.ltl)) {
    std::vector<std::string> referenced{selectors.case_id_key, selectors.activity_key,
        selectors.timestamp_key, selectors.resource_key, selectors.lifecycle_key,
        params.filter.attribute_key, params.filter.case_attribute_key};
    if (params.filter.numeric_attribute) referenced.push_back(params.filter.numeric_attribute->attribute_key);
    if (params.filter.top_activities) referenced.push_back(params.filter.top_activities->attribute_key);
    if (params.filter.relative_attribute_occurrence) referenced.push_back(params.filter.relative_attribute_occurrence->attribute_key);
    if (params.filter.attribute_occurrence_threshold) referenced.push_back(params.filter.attribute_occurrence_threshold->attribute_key);
    if (params.filter.attribute_value_repetition) referenced.push_back(params.filter.attribute_value_repetition->attribute_key);
    if (params.filter.consecutive_activity_grouping) referenced.push_back(params.filter.consecutive_activity_grouping->activity_key);
    if (params.filter.timestamp_case_grouping) {
      referenced.push_back(params.filter.timestamp_case_grouping->activity_key);
      referenced.push_back(params.filter.timestamp_case_grouping->timestamp_key);
    }
    if (params.path) {referenced.push_back(params.path->activity_attribute); referenced.push_back(params.path->timestamp_attribute);}
    if (params.ltl) {referenced.push_back(params.ltl->attribute_key); referenced.push_back(params.ltl->resource_key);}
    // Conservatively reserve every submitted selector string, including keys
    // used by composed segment/path/LTL filters, outside the provenance field.
    // (not the upload itself: every filter copied and hashed the whole file).
    for (const auto& [key, value] : request.files) {
      referenced.push_back(key);
      if (key != "log") referenced.push_back(value.content);
    }
    for (const auto& [key, value] : request.params) {referenced.push_back(key); referenced.push_back(value);}
    // Round MH: the variant filters decided on the cases before they are
    // copied (the pipeline then runs without them on the cases kept).
    bool variants_decided = false;
    const bool composed = (params.segment_enabled && params.segment) || (params.path_enabled && params.path) ||
                          (params.ltl_enabled && params.ltl);
    // Round LM-C35: a Keep or Leave out of the app (cases by id, a case
    // column, a value on any step or one step) copies only the cases it keeps.
    // Round LM-C182: a column the log holds on its cases, where the filter names it on the events (or the other way
    // round), is looked for where it is.
    const auto* unfiltered = source.checked_log_if_available();
    const auto wanted = unfiltered ? minera::with_columns_found(*unfiltered, params.filter) : params.filter;
    // Round PH: steps left out, and nothing asked of what is left.
    const auto steps = composed ? std::nullopt : minera::step_filter(wanted);
    const auto keeps_case = composed ? std::function<bool(const minera::Trace&)>{}
                            : steps ? steps->keeps_case : minera::whole_case_filter(wanted);
    source = source.with_filters([&](minera::EventLog&& original) {
      // The log filters take the tagged log over (a copy first cost a copy
      // of the whole log on every filtered re-mine; round LS: the filter
      // moves the cases it keeps whole instead of copying them).
      const bool shown = active_source_field(request, "match_shown_values") == "true";
      auto filter = variants_decided ? minera::without_variant_pass(wanted) : wanted;
      if (keeps_case || variants_decided) filter = minera::without_decided_values(std::move(filter));
      return requested_filters_applied(std::move(original), params, std::move(filter), shown);
    }, referenced,
    keeps_case,
    // Round MH: and the app's "Most common variants" (or a coverage) only
    // the cases of the variants kept (BPIC 2017's five most common copied
    // all 15,930 cases first).
    composed ? std::function<void(const minera::EventLog&, std::vector<char>&)>{}
             : std::function<void(const minera::EventLog&, std::vector<char>&)>(
                   [&](const minera::EventLog& log, std::vector<char>& kept) {
                     variants_decided = minera::narrow_to_variant_pass(log, wanted, kept);
                   }),
    // Round PG: with whole cases kept or left out there is no more to do.
    [&](std::size_t events) {
      const bool decided = static_cast<bool>(keeps_case) || variants_decided;
      if (before_copy) before_copy(events, decided ? std::optional<std::size_t>(0) : std::nullopt);
      return decided;
    },
    steps ? minera::ActiveEventSource::StepSelection{steps->keeps_event, [&](std::size_t shared, std::size_t copied) {
      if (before_copy) before_copy(shared + copied, copied);
    }} : minera::ActiveEventSource::StepSelection{});
  }
  return source;
}

// The first `rows` rows of a table, with its whole header (columns, dtypes,
// categories, attributes) and the index labels of the rows kept.
minera::EventTable active_source_table_head(const minera::EventTable& table, std::size_t rows) {
  minera::EventTable head;
  head.columns = table.columns;
  head.attributes = table.attributes;
  head.metadata = table.metadata;
  head.dtypes = table.dtypes;
  head.categorical_dtypes = table.categorical_dtypes;
  head.rows.assign(table.rows.begin(), table.rows.begin() + static_cast<std::ptrdiff_t>(std::min(rows, table.rows.size())));
  if (table.index) {
    head.index = minera::EventTableIndex{table.index->kind, table.index->dtype, table.index->names, {}};
    const auto labels = std::min(head.rows.size(), table.index->labels.size());
    head.index->labels.assign(table.index->labels.begin(), table.index->labels.begin() + static_cast<std::ptrdiff_t>(labels));
  }
  return head;
}

// Whole cases from the start of a log until they hold `events` events (at least one case).
minera::EventLog active_source_log_head(const minera::EventLog& log, std::size_t events) {
  minera::EventLog head;
  head.attributes = log.attributes;
  head.metadata = log.metadata;
  head.dataframe_columns = log.dataframe_columns;
  std::size_t kept = 0;
  for (const auto& trace : log.traces) {
    if (!head.traces.empty() && kept >= events) break;
    head.traces.push_back(trace);
    kept += trace.events.size();
  }
  return head;
}

minera::EventStream active_source_stream_head(const minera::EventStream& stream, std::size_t events) {
  minera::EventStream head;
  head.attributes = stream.attributes;
  head.metadata = stream.metadata;
  head.events.assign(stream.events.begin(), stream.events.begin() + static_cast<std::ptrdiff_t>(std::min(events, stream.events.size())));
  return head;
}

std::size_t active_source_log_events(const minera::EventLog* log) {
  std::size_t events = 0;
  if (log) for (const auto& trace : log->traces) events += trace.events.size();
  return events;
}

// The complete snapshot writes every cell of every view several times over
// (typed cells, legacy and native log states, the stream): about 17 KB of
// JSON and 90 KB of peak memory per source row (helpdesk, 21,348 events: a
// 355 MB response, 2 GB, 11 s; BPIC 2012 was OOM-killed at ~14 GB). Above
// this many rows (table rows or events) the complete views are refused with
// a message and the inspector shows the first rows (?rows=N) instead.
constexpr std::size_t kActiveSourceCompleteRowLimit = 20000;

// Counted without building a filtered source's table or the stream (round
// LU: the count built both, and the Query page's preview kept them). The
// stream holds one record per checked table row.
std::size_t active_source_row_count(const minera::ActiveEventSource& source) {
  std::size_t rows = 0;
  if (const auto* table = source.original_table_if_available()) rows = std::max(rows, table->rows.size());
  try {
    rows = std::max(rows, source.checked_table_row_count());
  } catch (const std::invalid_argument&) {
    // No checked table (its flat projection failed), so no stream either.
  }
  for (const auto* log : {source.original_log_if_available(), source.checked_log_if_available()})
    rows = std::max(rows, active_source_log_events(log));
  return rows;
}

bool active_source_complete_available(const minera::ActiveEventSource& source) {
  return active_source_row_count(source) <= kActiveSourceCompleteRowLimit;
}

// A summary snapshot leaves the seven complete source-state copies (tables, logs, stream) as null and marks
// itself "detail":"summary"; the source inspector fetches the complete snapshot from /api/active-source.
// Mining responses embed the summary so their size stays linear in the log with a small constant.
// A preview snapshot (preview_rows set) writes the first rows of each table
// and stream and the first whole cases of each log holding that many events,
// marks itself "detail":"preview" and says how much each view holds in full.
// row_ordinals=false (the app's opening answer, round LK) leaves out each
// row's source row and each case's representative rows, which no view reads
// (12 MB of BPIC 2017's application log); the summary then says
// "row_ordinals":"omitted" instead.
std::string active_source_snapshot_json(const MinedSession& session, bool complete = true,
                                        std::optional<std::size_t> preview_rows = std::nullopt,
                                        bool row_ordinals = true) {
  if (!session.active_source) throw std::invalid_argument("the cached session has no retained original source");
  const auto& source = *session.active_source;
  const auto& s = source.selectors();
  const auto table = [complete, preview_rows](const minera::EventTable* value) -> std::string {
    if (!complete || !value) return "null";
    return preview_rows ? minera::serialize_event_table_input_json(active_source_table_head(*value, *preview_rows))
                        : minera::serialize_event_table_input_json(*value);
  };
  const auto log = [complete, preview_rows](const minera::EventLog* value) -> std::string {
    if (!complete || !value) return "null";
    return preview_rows ? minera::serialize_active_source_log_json(active_source_log_head(*value, *preview_rows))
                        : minera::serialize_active_source_log_json(*value);
  };
  const auto stream = [complete, preview_rows](const minera::EventStream* value) -> std::string {
    if (!complete || !value) return "null";
    return preview_rows ? minera::serialize_active_source_stream_json(active_source_stream_head(*value, *preview_rows))
                        : minera::serialize_active_source_stream_json(*value);
  };
  // A preview writes the checked table's and the stream's first rows,
  // built from those rows alone (round LU).
  std::optional<minera::EventTable> checked_head;
  std::optional<minera::EventStream> stream_head;
  if (complete && preview_rows) {
    try {
      checked_head = source.checked_table_head(*preview_rows);
    } catch (const std::invalid_argument&) {
    }
    stream_head = source.checked_stream_head(*preview_rows);
  }
  std::string preview;
  if (complete && preview_rows) {
    const auto* table_value = source.original_table_if_available();
    std::optional<std::size_t> table_rows;
    if (table_value) table_rows = table_value->rows.size();
    else if (checked_head) table_rows = source.checked_table_row_count();
    const auto* log_value = source.original_log_if_available() ? source.original_log_if_available() : source.checked_log_if_available();
    std::size_t shown_cases = 0, shown_events = 0;
    if (log_value)
      for (const auto& trace : log_value->traces) {
        if (shown_cases && shown_events >= *preview_rows) break;
        ++shown_cases; shown_events += trace.events.size();
      }
    preview = ",\"detail\":\"preview\",\"preview\":{\"rows\":" + std::to_string(*preview_rows) +
        ",\"table_rows\":" + (table_rows ? std::to_string(*table_rows) : "null") +
        ",\"shown_table_rows\":" + (table_rows ? std::to_string(std::min(*preview_rows, *table_rows)) : "null") +
        ",\"log_cases\":" + (log_value ? std::to_string(log_value->traces.size()) : "null") +
        ",\"log_events\":" + (log_value ? std::to_string(active_source_log_events(log_value)) : "null") +
        ",\"shown_cases\":" + (log_value ? std::to_string(shown_cases) : "null") +
        ",\"shown_events\":" + (log_value ? std::to_string(shown_events) : "null") +
        ",\"stream_events\":" + (stream_head ? std::to_string(source.checked_table_row_count()) : "null") +
        ",\"complete_available\":" + (active_source_complete_available(source) ? "true" : "false") + '}';
  }
  // A view equal to an earlier member is written once: later members are
  // {"same_as":"<member>"} references, which the inspector resolves.
  const auto same_as = [](const std::string& value, const std::string& earlier, const char* name) {
    return value != "null" && value == earlier ? "{\"same_as\":\"" + std::string(name) + "\"}" : value;
  };
  const auto input = table(source.original_table_if_available());
  // A summary writes no table, so it does not ask for the checked one either
  // (a filtered source builds its rows on first use, round LS).
  const auto checked = !complete ? std::string("null")
                      : preview_rows ? (checked_head ? minera::serialize_event_table_input_json(*checked_head) : std::string("null"))
                                     : table(source.checked_table_if_available());
  const auto original_log = log(source.original_log_if_available());
  std::string body = "{\"format\":" + active_source_quote(source.file().format == "table" ? "table" : "auto") +
      ",\"detected_format\":" + active_source_quote(source.file().format) +
      ",\"shape\":" + active_source_quote(active_source_shape(source.selected_kind())) +
      ",\"source_id\":" + active_source_quote(std::to_string(session.query_source_id)) +
      ",\"original_dataset\":" + active_source_quote(source.file().name) +
      ",\"original_input_bytes\":" + std::to_string(source.file().bytes.size()) +
      ",\"source_unchanged\":true,\"source_selectors\":{\"case_id_key\":" + active_source_quote(s.case_id_key) +
      ",\"activity_key\":" + active_source_quote(s.activity_key) + ",\"timestamp_key\":" + active_source_quote(s.timestamp_key) +
      ",\"resource_key\":" + active_source_quote(s.resource_key) + ",\"lifecycle_key\":" + active_source_quote(s.lifecycle_key) +
      "},\"input_before\":" + input +
      ",\"input_after\":" + same_as(input, input, "input_before") +
      ",\"checked_table\":" + same_as(checked, input, "input_before") +
      ",\"original_log\":" + original_log +
      ",\"checked_log\":" + same_as(log(source.checked_log_if_available()), original_log, "original_log") +
      // A summary never writes the stream, so it does not build it either: the
      // stream is built on first use and kept (2.4 GB on Road Traffic Fines).
      ",\"prepared_stream\":" + (!complete ? std::string("null")
                                   : preview_rows ? (stream_head ? minera::serialize_active_source_stream_json(*stream_head) : std::string("null"))
                                                  : stream(source.checked_stream_if_available())) +
      ",\"prepared_lazy_table\":" + (source.checked_lazy_if_available() ? same_as(checked, checked, "checked_table") : "null") +
      (complete ? preview : ",\"detail\":\"summary\"") +
      ",\"original_table_origin\":" + active_source_quote(source.original_table_origin()) +
      ",\"paired_csv_import_error\":" + (session.paired_csv_import_error.empty() ? "null" : active_source_quote(session.paired_csv_import_error)) +
      ",\"checked_table_origin\":" + active_source_quote(source.checked_table_origin()) +
      ",\"checked_log_preparation_error\":" + (source.checked_log_preparation_error().empty() ? "null" : active_source_quote(source.checked_log_preparation_error())) +
      ",\"checked_flat_projection_error\":" + (source.checked_flat_projection_error().empty() ? "null" : active_source_quote(source.checked_flat_projection_error()));
  if (!row_ordinals && !complete) body += ",\"row_ordinals\":\"omitted\"";
  else {
  body += ",\"source_row_ordinals\":[";
  for (std::size_t i = 0; i < source.source_row_ordinals().size(); ++i) {if (i) body += ','; body += std::to_string(source.source_row_ordinals()[i]);}
  body += "],\"representative_row_ordinals\":[";
  for (std::size_t i = 0; i < source.representative_row_ordinals().size(); ++i) {
    if (i) body += ','; body += '[';
    const auto& rows = source.representative_row_ordinals()[i];
    for (std::size_t j = 0; j < rows.size(); ++j) {if (j) body += ','; body += rows[j] ? std::to_string(*rows[j]) : "null";}
    body += ']';
  }
  body += ']';
  }
  // Round OA: nor the cells a rename changed (9 MB for one step of a million
  // events), only how many they are.
  const bool changes_left_out = !row_ordinals && !complete && !source.projection_changes().empty();
  if (changes_left_out) body += ",\"projection_change_count\":" + std::to_string(source.projection_changes().size());
  body += ",\"projection_changes\":[";
  for (std::size_t i = 0; i < source.projection_changes().size() && !changes_left_out; ++i) {
    if (i) body += ','; const auto& change = source.projection_changes()[i];
    body += "{\"checked_row\":" + std::to_string(change.checked_row) + ",\"source_row\":" + std::to_string(change.source_row) +
        ",\"column\":" + active_source_quote(change.column) + ",\"removed\":" + (change.removed ? "true" : "false") + '}';
  }
  return active_source_safe_json(body + "]}");
}

minera::LogQueryTable cached_source_query_table(const MinedSession& session) {
  if (!session.active_source) return minera::log_query_table(require_prepared_log(session));
  minera::LogQueryTable result;
  result.table = session.active_source->checked_table();
  result.event_index_column = "__minera_event_index";
  const auto lower = [](std::string text) {for (auto& c : text) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c))); return text;};
  while (std::any_of(result.table.columns.begin(), result.table.columns.end(), [&](const auto& column) {return lower(column) == lower(result.event_index_column);})) result.event_index_column += '_';
  result.table.columns.push_back(result.event_index_column);
  if (!result.table.dtypes.empty()) result.table.dtypes.push_back("int64");
  if (!result.table.categorical_dtypes.empty()) result.table.categorical_dtypes.push_back(std::nullopt);
  for (std::size_t i = 0; i < result.table.rows.size(); ++i) {
    minera::EventAttribute index;
    index.key = result.event_index_column; index.kind = minera::AttributeKind::kInt;
    index.value = std::to_string(i); index.typed_value = static_cast<std::int64_t>(i);
    result.table.rows[i].push_back(std::move(index));
  }
  result.table.validate();
  return result;
}

// The Query view's SQLite answer on the session's source. An active
// source's table is loaded once, read in place (a filtered source's rows
// straight from the original's, without building its own table), and kept
// for later queries (round LU: each query copied the whole table, 10 s and
// 7 GB on Road Traffic Fines, and ran a filtered session out of memory).
minera::LogQueryResult query_session_sqlite(const MinedSession& session, std::string_view sql,
                                            const minera::LogQueryOptions& options) {
  if (!session.active_source) return minera::query_log_sqlite(cached_source_query_table(session), sql, options);
  const auto& source = *session.active_source;
  std::shared_ptr<const minera::LogQueryDatabase> database;
  {
    std::lock_guard<std::mutex> lock(session.query_database->mutex);
    if (!session.query_database->database) {
      minera::LogQueryRows rows;
      rows.columns = source.checked_table_columns();
      rows.row_count = source.checked_table_row_count();
      rows.event_index_column = "__minera_event_index";
      const auto lower = [](std::string text) {for (auto& c : text) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c))); return text;};
      while (std::any_of(rows.columns.begin(), rows.columns.end(), [&](const auto& column) {return lower(column) == lower(rows.event_index_column);})) rows.event_index_column += '_';
      const auto* lazy = source.checked_lazy_if_available();
      if (lazy && lazy->columns() == rows.columns) {
        rows.scan = [lazy](const std::function<void(const minera::EventTable::Row&)>& consume) { lazy->scan(consume); };
      } else {
        const auto& table = source.checked_table();
        rows.scan = [&table](const std::function<void(const minera::EventTable::Row&)>& consume) {
          for (const auto& row : table.rows) consume(row);
        };
      }
      session.query_database->database = std::make_shared<const minera::LogQueryDatabase>(rows, options.table_name);
    }
    database = session.query_database->database;
  }
  return database->query(sql, options);
}

// The query table's columns and row count, read from the checked source
// without building the table (log-query/schema needs nothing else).
struct SourceQuerySchema {
  std::vector<std::string> columns;
  std::string event_index_column;
  std::size_t row_count = 0;
};

SourceQuerySchema source_query_schema(const MinedSession& session) {
  SourceQuerySchema result;
  if (!session.active_source) {
    auto table = cached_source_query_table(session);
    result.columns = std::move(table.table.columns);
    result.event_index_column = std::move(table.event_index_column);
    result.row_count = table.table.rows.size();
    return result;
  }
  // Without building a filtered source's table (round LS: every view asks).
  const auto& source = *session.active_source;
  result.columns = source.checked_table_columns();
  result.event_index_column = "__minera_event_index";
  const auto lower = [](std::string text) {for (auto& c : text) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c))); return text;};
  while (std::any_of(result.columns.begin(), result.columns.end(), [&](const auto& column) {return lower(column) == lower(result.event_index_column);})) result.event_index_column += '_';
  result.columns.push_back(result.event_index_column);
  result.row_count = source.checked_table_row_count();
  return result;
}

std::vector<std::vector<std::size_t>> active_source_trace_table_rows(const MinedSession& session) {
  require_prepared_log(session);
  const auto& source = *session.active_source;
  const auto& ordinals = source.source_row_ordinals();
  if (ordinals.size() != source.checked_table_row_count()) throw std::invalid_argument("checked source row provenance is unavailable");
  // The table's rows by the source row each came from, in table order where
  // several did. An upload's are numbered in turn, so a place is told by the
  // number (round NX: 3 million were kept in two maps).
  std::vector<std::size_t> rows_of(ordinals.size());
  std::iota(rows_of.begin(), rows_of.end(), std::size_t{0});
  const auto by_ordinal = [&](std::size_t a, std::size_t b) { return ordinals[a] < ordinals[b]; };
  if (!std::is_sorted(rows_of.begin(), rows_of.end(), by_ordinal)) std::stable_sort(rows_of.begin(), rows_of.end(), by_ordinal);
  bool in_turn = true;
  for (std::size_t i = 0; in_turn && i < rows_of.size(); ++i) in_turn = ordinals[rows_of[i]] == ordinals[rows_of[0]] + i;
  const auto place_of = [&](std::size_t ordinal) {
    if (in_turn) return rows_of.empty() || ordinal < ordinals[rows_of[0]] ? rows_of.size() : ordinal - ordinals[rows_of[0]];
    return static_cast<std::size_t>(std::lower_bound(rows_of.begin(), rows_of.end(), ordinal, [&](std::size_t row, std::size_t wanted) {
      return ordinals[row] < wanted;
    }) - rows_of.begin());
  };
  std::vector<std::size_t> used(rows_of.size(), 0);
  std::vector<std::vector<std::size_t>> result;
  std::size_t event_count = 0;
  for (const auto& trace : source.representative_row_ordinals()) {
    std::vector<std::size_t> rows;
    rows.reserve(trace.size());
    for (const auto& ordinal : trace) {
      const auto place = ordinal ? place_of(*ordinal) : rows_of.size();
      const auto at = place < rows_of.size() ? place + used[place] : rows_of.size();
      if (at >= rows_of.size() || ordinals[rows_of[at]] != *ordinal)
        throw std::invalid_argument("prepared event provenance is unavailable");
      ++used[place];
      rows.push_back(rows_of[at]); ++event_count;
    }
    result.push_back(std::move(rows));
  }
  if (event_count != session_log(session).event_count() || event_count != ordinals.size())
    throw std::invalid_argument("prepared event provenance does not match checked source rows");
  return result;
}

std::vector<std::size_t> active_source_expanded_table_indices(
    const MinedSession& session, const std::vector<std::size_t>& indices, bool cases) {
  if (!session.active_source) return indices;
  const auto& source = *session.active_source;
  std::vector<bool> selected(source.checked_table_row_count());
  for (auto i : indices) {if (i >= selected.size()) throw std::invalid_argument("selected source row is out of range"); selected[i] = true;}
  if (cases) {
    for (const auto& trace : active_source_trace_table_rows(session)) {
      if (std::any_of(trace.begin(), trace.end(), [&](auto row) {return bool(selected[row]);})) for (auto row : trace) selected[row] = true;
    }
  }
  std::vector<std::size_t> rows;
  for (std::size_t i = 0; i < selected.size(); ++i) if (selected[i]) rows.push_back(i);
  return rows;
}

std::size_t active_source_selected_row_count(const MinedSession& session,
    const std::vector<std::size_t>& indices, bool cases) {
  return session.active_source ? active_source_expanded_table_indices(session, indices, cases).size()
      : minera::filter_query_events(require_prepared_log(session), indices, cases).event_count();
}

std::string active_source_table_json(const MinedSession& session,
    const std::vector<std::size_t>& indices, bool cases) {
  if (!session.active_source) return minera::serialize_event_table_input_json(minera::event_log_to_table(minera::filter_query_events(require_prepared_log(session), indices, cases)));
  auto table = session.active_source->checked_table();
  const auto selected = active_source_expanded_table_indices(session, indices, cases);
  bool identity = selected.size() == table.rows.size();
  for (std::size_t i = 0; identity && i < selected.size(); ++i) identity = selected[i] == i;
  auto rows = std::move(table.rows); table.rows.clear();
  std::vector<minera::EventTableIndexLabel> labels;
  if (!identity && !table.index) {
    table.index = minera::EventTableIndex{};
    for (std::size_t i = 0; i < rows.size(); ++i) {
      minera::EventAttribute label{"", std::to_string(i), minera::AttributeKind::kInt};
      label.typed_value = static_cast<std::int64_t>(i);
      table.index->labels.push_back({std::move(label)});
    }
  }
  if (!identity && table.index && table.index->kind == "RangeIndex") table.index->kind = "Index";
  if (table.index) {labels = std::move(table.index->labels); table.index->labels.clear();}
  for (auto index : selected) {table.rows.push_back(std::move(rows[index])); if (table.index) table.index->labels.push_back(std::move(labels[index]));}
  return minera::serialize_event_table_input_json(table);
}

minera::EventLog select_active_source_rows(const MinedSession& session,
    const std::vector<std::size_t>& indices, bool cases) {
  if (!session.active_source) return minera::filter_query_events(require_prepared_log(session), indices, cases);
  const auto selected = active_source_expanded_table_indices(session, indices, cases);
  std::vector<bool> selected_rows(session.active_source->checked_table_row_count());
  for (auto row : selected) selected_rows[row] = true;
  std::vector<std::size_t> log_indices;
  std::size_t index = 0;
  for (const auto& trace : active_source_trace_table_rows(session)) for (auto row : trace) {
    if (selected_rows[row]) log_indices.push_back(index);
    ++index;
  }
  const auto& log = require_prepared_log(session);
  if (index != log.event_count()) throw std::invalid_argument("prepared event provenance does not match the active log");
  return minera::filter_query_events(log, log_indices, false);
}

std::string active_source_table_json_from_log_indices(const MinedSession& session,
    const std::vector<std::size_t>& indices, bool cases) {
  if (!session.active_source) return active_source_table_json(session, indices, cases);
  std::set<std::size_t> selected(indices.begin(), indices.end());
  std::vector<std::size_t> table_indices;
  std::size_t index = 0;
  for (const auto& trace : active_source_trace_table_rows(session)) for (auto row : trace) {
    if (selected.contains(index)) table_indices.push_back(row);
    ++index;
  }
  if (!selected.empty() && *selected.rbegin() >= index) throw std::invalid_argument("selected log event is out of range");
  return active_source_table_json(session, table_indices, cases);
}

// Round OD: events of a log that came as a CSV file as the rows of that file,
// for the app to open next with the columns the log was opened with.
struct CsvSelection {
  std::string text;
  std::size_t cases = 0, events = 0;
};

// Per row of the checked table: whether it is wanted. Nothing where the log
// has no such rows (another format, a renamed case) or they cannot be told
// apart for certain; an XES file is written then.
// With `renamed` the step of every wanted event is written anew, as that says
// it (null: as it is; round PO).
using RenamedSteps = std::function<const std::string*(std::size_t trace, std::size_t event)>;
std::optional<CsvSelection> active_source_rows_csv(const MinedSession& session, const std::vector<char>& selected,
                                                   const RenamedSteps& renamed = {}) {
  if (!session.active_source || !session.log_ready || session.csv_delimiter == '\0') return std::nullopt;
  const auto& source = *session.active_source;
  const auto* original = source.original_table_if_available();
  if (source.file().format != "csv" || !original) return std::nullopt;
  const auto& ordinals = source.source_row_ordinals();
  if (ordinals.size() != selected.size()) return std::nullopt;
  std::vector<char> wanted(original->rows.size());
  std::vector<const minera::Event*> events(wanted.size());
  std::vector<const std::string*> steps(renamed ? wanted.size() : 0);
  CsvSelection result;
  const auto& log = session_log(session);
  const auto traces = active_source_trace_table_rows(session);
  if (traces.size() != log.traces.size()) return std::nullopt;
  for (std::size_t t = 0; t < traces.size(); ++t) {
    if (traces[t].size() != log.traces[t].events.size()) return std::nullopt;
    const auto before = result.events;
    for (std::size_t e = 0; e < traces[t].size(); ++e) {
      const auto row = traces[t][e];
      if (!selected[row]) continue;
      const auto place = ordinals[row];
      // A row told twice is no row of the file.
      if (place >= wanted.size() || wanted[place]) return std::nullopt;
      wanted[place] = 1;
      events[place] = &log.traces[t].events[e];
      if (renamed) steps[place] = renamed(t, e);
      ++result.events;
    }
    if (result.events != before) ++result.cases;
  }
  minera::CsvRowSelection rows;
  rows.text = source.file().bytes;
  rows.delimiter = session.csv_delimiter;
  rows.left_out = &session.import_untimed.left_out;
  rows.wanted = &wanted;
  const auto& columns = original->columns;
  if (const auto time = std::find(columns.begin(), columns.end(), source.selectors().timestamp_key); time != columns.end())
    rows.time_column = static_cast<std::size_t>(time - columns.begin());
  rows.time = [&](std::size_t row) { return std::string_view(events[row]->timestamp); };
  if (renamed) {
    const auto step = std::find(columns.begin(), columns.end(), source.selectors().activity_key);
    if (step == columns.end()) return std::nullopt;
    rows.renamed_column = static_cast<std::size_t>(step - columns.begin());
    rows.renamed = [&](std::size_t row) { return steps[row]; };
  }
  // A renamed step, person or value has its new name, as the log shows it.
  std::vector<minera::CsvRowSelection::Changed> changed;
  const auto& keys = source.selectors();
  std::map<std::string, std::size_t> places;
  for (std::size_t c = 0; c < columns.size(); ++c) places.emplace(columns[c], c);
  for (const auto& change : source.projection_changes()) {
    if (change.source_row >= wanted.size()) return std::nullopt;
    if (!wanted[change.source_row]) continue;
    const auto place = places.find(change.column);
    if (place == places.end() || change.column == keys.case_id_key || change.column.starts_with("case:")) return std::nullopt;
    const auto& event = *events[change.source_row];
    const std::string* value = change.column == keys.activity_key ? &event.activity
        : change.column == keys.timestamp_key ? &event.timestamp
        : change.column == keys.resource_key ? &event.resource
        : change.column == keys.lifecycle_key ? &event.lifecycle : event.attribute(change.column);
    changed.push_back({change.source_row, place->second, value && !change.removed ? *value : std::string()});
  }
  std::sort(changed.begin(), changed.end(), [](const auto& a, const auto& b) {
    return std::pair(a.row, a.column) < std::pair(b.row, b.column);
  });
  rows.changed = &changed;
  auto text = minera::csv_rows_as_written(rows);
  if (!text) return std::nullopt;
  result.text = std::move(*text);
  return result;
}

struct ActiveMiningTicket {
  std::uint64_t generation = 0;
  std::string id;
  // Atomic so the running mine can poll it between stages without taking
  // g_session_mutex; it is still written under that mutex.
  std::atomic<bool> canceled = false;
  bool native_source_dispatch = false;
  std::shared_ptr<const MinedSession> previous;
  std::shared_ptr<const MinedSession> published;
  // Set once the rollback session was released: the client confirmed it
  // consumed the published response (an ack, or a later request bound to the
  // new source id) or the rollback window after the response was written
  // expired. Until then a cancel restores the previous session, even when the
  // response bytes already reached the socket.
  bool released = false;
  // Set (under g_session_mutex) once POST /api/mine returned for this
  // request, whatever its answer: a cancel then undoes only a published
  // session it may still roll back.
  bool ended = false;
  // When the identity entered g_active_mining_requests (a sequence number,
  // under g_session_mutex): a full table forgets its oldest finished entry.
  std::uint64_t recorded = 0;
  // Round MW: a log mined while the app still asks for its columns
  // (mine_ahead=true): its session is kept aside, so the open log stays as it
  // is, until a request takes it (mined_ahead) or a cancel, another mine or
  // kMinedAheadWindow lets it go. No newer request replaces it by itself.
  bool ahead = false;
  bool claimed = false;  // a request waits for it (under g_session_mutex)
};
// The mine holding the /api/mine slot (see mine_limits.hpp), for its 503.
std::weak_ptr<ActiveMiningTicket> g_running_mine_ticket;  // under g_session_mutex
// The ticket this request thread published, handed to the route wrapper.
thread_local std::shared_ptr<ActiveMiningTicket> t_published_mining_ticket;
std::atomic<std::uint64_t> g_active_mining_generation = 0;
std::map<std::string, std::shared_ptr<ActiveMiningTicket>> g_active_mining_requests;
// The one ticket that may still hold a rollback session (each new mining
// request drops every older rollback).
std::shared_ptr<ActiveMiningTicket> g_rollback_mining_ticket;
// The log mined ahead, kept aside with its answer (under g_session_mutex).
struct MinedAhead {
  std::shared_ptr<ActiveMiningTicket> ticket;
  std::shared_ptr<MinedSession> session;
  std::string body, content_type;
  bool ready = false;  // the answer is here too
};
MinedAhead g_mined_ahead;
// How long it is kept for a page that never comes back for it.
constexpr std::chrono::minutes kMinedAheadWindow{10};
// The last ActiveMiningTicket::recorded handed out (under g_session_mutex).
std::uint64_t g_mining_ticket_records = 0;
// The most identities g_active_mining_requests holds.
constexpr std::size_t kMaxMiningRequestIdentities = 2048;

// With g_session_mutex held: makes room in a full g_active_mining_requests
// by forgetting its oldest entry (other than `keep`) that no later request
// can still act on through its identity: a mine that ended and holds no
// session to roll back, or a cancel recorded for an upload that never
// arrived. A mine still running or still able to roll back stays. False
// when no entry may go.
bool evict_mining_ticket_locked(const std::shared_ptr<ActiveMiningTicket>& keep) {
  auto victim = g_active_mining_requests.end();
  for (auto it = g_active_mining_requests.begin(); it != g_active_mining_requests.end(); ++it) {
    const auto& ticket = it->second;
    if (ticket == keep) continue;
    if (ticket->generation != 0 && !ticket->ended) continue;  // running
    if (ticket->published && !ticket->released) continue;     // may still roll back
    if (victim == g_active_mining_requests.end() || ticket->recorded < victim->second->recorded)
      victim = it;
  }
  if (victim == g_active_mining_requests.end()) return false;
  g_active_mining_requests.erase(victim);
  return true;
}

// Whether a newer source request took this one's place.
bool mining_ticket_replaced(const ActiveMiningTicket& ticket) {
  return !ticket.ahead && ticket.generation != g_active_mining_generation.load();
}

enum class MiningStart {
  kMine,       // mines and becomes the open log
  kAhead,      // mines a log to keep aside
  kTakeAhead,  // becomes the open log from the one kept aside
};

std::shared_ptr<ActiveMiningTicket> begin_active_mining(const httplib::Request& request,
                                                        MiningStart start = MiningStart::kMine) {
  MinedAhead dropped;  // destroyed after the lock is released
  std::vector<std::shared_ptr<const void>> garbage;
  auto ticket = std::make_shared<ActiveMiningTicket>();
  ticket->id = active_source_field(request, "mining_request_id");
  if (!ticket->id.empty()) {
    if (ticket->id.size() != 36) throw std::invalid_argument("mining_request_id must be a UUID");
    for (std::size_t i = 0; i < ticket->id.size(); ++i) {
      const bool dash = i == 8 || i == 13 || i == 18 || i == 23;
      if (dash ? ticket->id[i] != '-' : !std::isxdigit(static_cast<unsigned char>(ticket->id[i])))
        throw std::invalid_argument("mining_request_id must be a UUID");
    }
  }
  std::lock_guard<std::mutex> lock(g_session_mutex);
  const auto existing = ticket->id.empty() ? g_active_mining_requests.end() : g_active_mining_requests.find(ticket->id);
  if (existing != g_active_mining_requests.end() && existing->second->generation != 0)
    throw std::invalid_argument("mining request identity was already used");
  if (existing != g_active_mining_requests.end()) ticket->canceled = existing->second->canceled.load();
  if (start != MiningStart::kTakeAhead) {
    g_running_mine_ticket = ticket;
    dropped = std::exchange(g_mined_ahead, {});
  }
  // A page replaces its own log, not the one another page opened since (page_logs.hpp).
  if (start != MiningStart::kAhead) open_page_log_locked(garbage);
  ticket->previous = g_session;
  if (start == MiningStart::kAhead) {
    if (ticket->id.empty()) throw std::invalid_argument("mine_ahead requires a mining_request_id");
    ticket->ahead = true;
    ticket->generation = std::numeric_limits<std::uint64_t>::max();
    ticket->recorded = ++g_mining_ticket_records;
    g_active_mining_requests[ticket->id] = ticket;
    while (g_active_mining_requests.size() > kMaxMiningRequestIdentities &&
           evict_mining_ticket_locked(ticket)) {}
    return ticket;
  }
  ticket->generation = ++g_active_mining_generation;
  for (auto& [id, previous] : g_active_mining_requests) {
    (void)id;
    previous->previous.reset(); previous->published.reset();
  }
  if (g_rollback_mining_ticket) {
    g_rollback_mining_ticket->previous.reset();
    g_rollback_mining_ticket->published.reset(); g_rollback_mining_ticket.reset();
  }
  if (!ticket->id.empty()) {
    ticket->recorded = ++g_mining_ticket_records;
    g_active_mining_requests[ticket->id] = ticket;
    while (g_active_mining_requests.size() > kMaxMiningRequestIdentities &&
           evict_mining_ticket_locked(ticket)) {}
  }
  return ticket;
}

// Between mining stages: a canceled request, or one a newer source request
// replaced, stops with the answer publish_active_mining would give it at the
// end, so the remaining stages never run. A request that is neither runs on
// unchanged.
void abort_if_mining_canceled(const std::shared_ptr<ActiveMiningTicket>& ticket) {
  static const auto pause = [] {
    // MINERA_MINE_STAGE_PAUSE_MS (tests only) waits at every stage boundary,
    // so a cancel can be sent while a small log is still being mined.
    const char* text = std::getenv("MINERA_MINE_STAGE_PAUSE_MS");
    char* end = nullptr;
    const long value = text ? std::strtol(text, &end, 10) : 0;
    return text && end != text && *end == '\0' && value > 0 && value <= 60000 ? value : 0L;
  }();
  if (pause > 0) std::this_thread::sleep_for(std::chrono::milliseconds(pause));
  if (ticket->canceled.load() || mining_ticket_replaced(*ticket))
    throw std::invalid_argument("mining request was canceled or replaced by a newer source request");
}

void publish_active_mining(const std::shared_ptr<ActiveMiningTicket>& ticket,
    const std::shared_ptr<MinedSession>& session) {
  std::vector<std::shared_ptr<const void>> garbage;
  std::lock_guard<std::mutex> lock(g_session_mutex);
  if (ticket->canceled || mining_ticket_replaced(*ticket))
    throw std::invalid_argument("mining request was canceled or replaced by a newer source request");
  session->mining_request_id = ticket->id;
  session->mined_by_page = t_page_log.from_page;
  session->active_source_native_dispatch = ticket->native_source_dispatch;
  t_published_mining_ticket = ticket;
  if (ticket->ahead) {
    // Its answer joins it in deliver_published_mining.
    ticket->previous.reset();
    g_mined_ahead = {ticket, session, {}, {}, false};
    return;
  }
  if (t_page_log.from_page && g_session && t_page_log.source_id != g_session->query_source_id)
    keep_page_log_locked(g_session, garbage);
  g_session = session; ticket->published = session;
  g_kept_upload = {};
  garbage.push_back(forget_releases_locked());
  g_rollback_mining_ticket = ticket;
}

void release_mining_rollback(const std::shared_ptr<ActiveMiningTicket>& ticket) {
  std::shared_ptr<const MinedSession> previous, published;
  if (ticket->ahead) {
    MinedAhead dropped;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      if (ticket->claimed || g_mined_ahead.ticket != ticket) return;
      dropped = std::exchange(g_mined_ahead, {});
    }
    dropped = {};
    minera_release_free_memory();
    return;
  }
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    if (ticket->canceled || ticket->released) return;
    ticket->released = true;
    previous = std::move(ticket->previous);
    // A released ticket can never restore, so it must not keep the published
    // session alive either: once a later request (check-model) replaced
    // g_session, this reference would be the only owner of a full session.
    published = std::move(ticket->published);
    if (g_rollback_mining_ticket == ticket) g_rollback_mining_ticket.reset();
  }
  // Destroy the replaced sessions outside the lock.
  const bool sole_owner = published && published.use_count() == 1;
  published.reset();
  if (!previous && !sole_owner) return;
  previous.reset();
  minera_release_free_memory();
}

// Called with g_session_mutex held when a request other than mining replaces
// g_session (check-model installs an imported model on a copy of `replaced`).
// A ticket that published `replaced` can no longer restore its previous
// session (cancel-mine requires g_session == published), so it gives up the
// published, previous and clustering references; they are moved into
// `garbage` so the caller destroys them after unlocking.
void forget_mining_rollback_locked(const std::shared_ptr<const MinedSession>& replaced,
    std::vector<std::shared_ptr<const void>>& garbage) {
  const auto forget = [&](const std::shared_ptr<ActiveMiningTicket>& ticket) {
    if (!ticket || !replaced || ticket->published != replaced) return;
    garbage.push_back(std::move(ticket->published)); ticket->published.reset();
    garbage.push_back(std::move(ticket->previous)); ticket->previous.reset();
  };
  for (const auto& [id, ticket] : g_active_mining_requests) {(void)id; forget(ticket);}
  if (g_rollback_mining_ticket && !g_rollback_mining_ticket->published) g_rollback_mining_ticket.reset();
}

// How long a written mining response keeps its rollback session while the
// client has not confirmed it: long enough for a client that fails to read or
// validate the response to cancel, short enough to bound the memory held.
// MINERA_MINING_ROLLBACK_MS overrides it (milliseconds; the contract tests use it).
std::chrono::milliseconds mining_rollback_window() {
  static const auto window = [] {
    std::chrono::milliseconds value(60000);
    if (const char* text = std::getenv("MINERA_MINING_ROLLBACK_MS")) {
      std::uint64_t parsed = 0;
      const auto* end = text + std::strlen(text);
      const auto [at, error] = std::from_chars(text, end, parsed);
      if (error == std::errc() && at == end && *text && parsed <= 86400000) value = std::chrono::milliseconds(parsed);
    }
    return value;
  }();
  return window;
}

// Releases rollback sessions whose window expired. Its state is never
// destroyed, so the detached thread outlives static destruction safely.
struct MiningRollbackReaper {
  std::mutex mutex;
  std::condition_variable wake;
  std::vector<std::pair<std::chrono::steady_clock::time_point, std::weak_ptr<ActiveMiningTicket>>> due;
};

MiningRollbackReaper& mining_rollback_reaper() {
  static MiningRollbackReaper* reaper = [] {
    auto* created = new MiningRollbackReaper;
    std::thread([created] {
      std::unique_lock<std::mutex> lock(created->mutex);
      for (;;) {
        if (created->due.empty()) {created->wake.wait(lock); continue;}
        const auto next = std::min_element(created->due.begin(), created->due.end(),
            [](const auto& a, const auto& b) {return a.first < b.first;})->first;
        if (std::chrono::steady_clock::now() < next) {created->wake.wait_until(lock, next); continue;}
        std::vector<std::shared_ptr<ActiveMiningTicket>> expired;
        // Reserve up front so collecting cannot throw; on allocation failure
        // retry shortly instead of terminating this detached thread.
        try {expired.reserve(created->due.size());}
        catch (...) {created->wake.wait_for(lock, std::chrono::milliseconds(100)); continue;}
        const auto now = std::chrono::steady_clock::now();
        std::erase_if(created->due, [&](const auto& entry) {
          if (entry.first > now) return false;
          if (auto ticket = entry.second.lock()) expired.push_back(std::move(ticket));
          return true;
        });
        lock.unlock();
        for (const auto& ticket : expired) {
          try {release_mining_rollback(ticket);} catch (...) {}
        }
        expired.clear();
        lock.lock();
      }
    }).detach();
    return created;
  }();
  return *reaper;
}

// Never throws: it runs from a content-provider releaser, i.e. inside
// ~Response, where an escaping exception would terminate the server. If the
// rollback cannot be scheduled (allocation or thread-creation failure), it is
// released at once, giving up the cancel window rather than leaking it.
void schedule_mining_rollback_release(const std::shared_ptr<ActiveMiningTicket>& ticket) noexcept {
  try {
    const auto window = ticket->ahead ? std::chrono::milliseconds(kMinedAheadWindow) : mining_rollback_window();
    // A request without an identity can never be canceled.
    if (ticket->id.empty() || window.count() == 0) {release_mining_rollback(ticket); return;}
    auto& reaper = mining_rollback_reaper();
    {
      std::lock_guard<std::mutex> lock(reaper.mutex);
      reaper.due.emplace_back(std::chrono::steady_clock::now() + window, ticket);
    }
    reaper.wake.notify_one();
  } catch (...) {
    try {release_mining_rollback(ticket);} catch (...) {}
  }
}

// A request bound to the published source id proves its client consumed the
// mining response, so the rollback session is released.
void confirm_mining_source(const httplib::Request& request) {
  if (!request.has_param("source_id")) return;
  std::shared_ptr<ActiveMiningTicket> ticket;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    if (!g_rollback_mining_ticket || !g_rollback_mining_ticket->published ||
        request.get_param_value("source_id") != std::to_string(g_rollback_mining_ticket->published->query_source_id)) return;
    ticket = g_rollback_mining_ticket;
  }
  release_mining_rollback(ticket);
}

// A mining response is streamed from a shared body so its completion is
// observable: once it was written (in full or not) the rollback window
// starts, and an acknowledgement, a request on the new source or the window's
// end releases the previous session. Within the window cancel-mine restores
// it. The body bytes are unchanged.
#if defined(CPPHTTPLIB_ZLIB_SUPPORT)
// One gzip member of the whole body. The mining body can pass 100 MB, so it
// is deflated at zlib's fastest level: JSON still shrinks about tenfold, in a
// fraction of the time the default level takes.
// Round LM-C36: a body of 8 MiB or more is deflated in parts on up to four
// threads (gzip_compress_parallel), still one member at the fastest level.
std::optional<std::string> gzip_mining_body(const std::string& body) {
  if (body.size() >= (std::size_t{8} << 20U)) {
    try {
      return minera::detail::gzip_compress_parallel(body, 1);
    } catch (const std::bad_alloc&) {
      return std::nullopt;
    }
  }
  z_stream stream{};
  if (deflateInit2(&stream, Z_BEST_SPEED, Z_DEFLATED, 15 + 16, 8, Z_DEFAULT_STRATEGY) != Z_OK)
    return std::nullopt;
  std::string out;
  // JSON deflates about tenfold; start at an eighth and grow as needed.
  out.resize(body.size() / 8 + (1u << 16));
  std::size_t offset = 0;
  int status = Z_OK;
  while (status == Z_OK) {
    if (stream.avail_in == 0 && offset < body.size()) {
      const auto slice = std::min<std::size_t>(body.size() - offset, 1u << 30);
      stream.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(body.data() + offset));
      stream.avail_in = static_cast<uInt>(slice);
      offset += slice;
    }
    if (out.size() - stream.total_out < (1u << 16)) out.resize(out.size() + (out.size() >> 2) + (1u << 16));
    stream.next_out = reinterpret_cast<Bytef*>(out.data() + stream.total_out);
    stream.avail_out = static_cast<uInt>(std::min<std::size_t>(out.size() - stream.total_out, 1u << 30));
    status = deflate(&stream, offset == body.size() && stream.avail_in == 0 ? Z_FINISH : Z_NO_FLUSH);
    if (status == Z_BUF_ERROR) status = Z_OK;  // no progress possible yet: more room or input
  }
  const auto written = stream.total_out;
  deflateEnd(&stream);
  if (status != Z_STREAM_END) return std::nullopt;
  out.resize(written);
  out.shrink_to_fit();
  return out;
}

// Round LM-C36: whether a body of `size` bytes goes gzipped to this client:
// it accepts gzip, asks for no range, and is not a client on this machine
// talking to the server directly when the body is 1 MiB or more (there gzip
// only costs time: a million events' cases 1.08 -> 1.62 s, in full
// 8.4 -> 10.4 s, and the browser's inflating on top).
bool gzip_body_for(const httplib::Request& request, const httplib::Response& response, std::size_t size) {
  return request.ranges.empty() &&
         httplib::detail::encoding_type(request, response) == httplib::detail::EncodingType::Gzip &&
         !(size >= httplib::detail::kLoopbackIdentityBytes && httplib::detail::is_local_client(request));
}
#endif

void deliver_published_mining(const httplib::Request& request, httplib::Response& response) {
  auto ticket = std::move(t_published_mining_ticket);
  t_published_mining_ticket.reset();
  if (!ticket) return;
  if (ticket->ahead) {
    MinedAhead failed;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      if (g_mined_ahead.ticket == ticket && response.status >= 400) {
        failed = std::exchange(g_mined_ahead, {});
      } else if (g_mined_ahead.ticket == ticket) {
        g_mined_ahead.content_type = response.get_header_value("Content-Type");
        g_mined_ahead.body = std::move(response.body);
        g_mined_ahead.ready = true;
      }
    }
    if (failed.ticket) return;
    response.headers.erase("X-Minera-Kept-Upload");
    response.set_content("{\"family\":\"MINED_AHEAD\",\"request_id\":" + active_source_quote(ticket->id) + "}",
                         "application/json");
    schedule_mining_rollback_release(ticket);
    return;
  }
  if (response.body.empty()) {schedule_mining_rollback_release(ticket); return;}
  // If wrapping the body fails (allocation), the ticket must still start its
  // rollback window, or the previous session stays pinned until the next mine.
  try {
  const auto type = response.get_header_value("Content-Type");
  auto body = std::make_shared<std::string>(std::move(response.body));
  if (type.starts_with("application/json") && !minera::detail::is_clean_utf8(*body))
    *body = active_source_safe_json(*body);
  response.body.clear();
#if defined(CPPHTTPLIB_ZLIB_SUPPORT)
  // httplib compresses only bodies it holds, not this fixed-length provider,
  // so a client that accepts gzip gets the repaired body gzipped here. A
  // Range request keeps the identity body, so its byte offsets stay those
  // of the JSON (httplib honours Range on GET only, so a POST mine has none).
  if (gzip_body_for(request, response, body->size()) && httplib::detail::can_compress_content_type(type)) {
    if (auto compressed = gzip_mining_body(*body)) {
      *body = std::move(*compressed);
      response.set_header("Content-Encoding", "gzip");
    }
  }
#else
  (void)request;
#endif
  // set_content_provider adds the Content-Type header again.
  response.headers.erase("Content-Type");
  const auto size = body->size();
  response.set_content_provider(size, type,
      [body](std::size_t offset, std::size_t length, httplib::DataSink& sink) {
        return sink.write(body->data() + offset, std::min(length, body->size() - offset));
      },
      [ticket, body](bool) mutable noexcept {
        body.reset();
        schedule_mining_rollback_release(ticket);  // noexcept
      });
  } catch (...) {
    if (!response.content_provider_resource_releaser_) schedule_mining_rollback_release(ticket);
    throw;
  }
}

void take_mine_progress(const std::string& from, const std::string& to);  // mine_progress.hpp

// POST /api/mine with mined_ahead=<request id>: the log mined ahead under that
// id becomes the open one and its answer is this request's, waiting for it
// while it is still being mined. 410 when there is none (it failed, was let
// go, or another log was mined since): the app then sends the file.
void take_mined_ahead(const httplib::Request& request, httplib::Response& response) {
  try {
    for (const auto& [name, file] : request.files) {
      (void)file;
      if (name != "log" && name != "mining_request_id" && name != "mined_ahead")
        throw std::invalid_argument("mined_ahead takes no other form field than mining_request_id");
    }
    const auto gone = [&] {
      response.status = 410;
      response.set_content(error_json("no log was mined ahead under this request; send it in the form field log"),
                           "application/json");
    };
    std::shared_ptr<ActiveMiningTicket> ahead;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      const auto found = g_active_mining_requests.find(active_source_field(request, "mined_ahead"));
      if (found != g_active_mining_requests.end() && found->second->ahead && !found->second->canceled &&
          !found->second->claimed && (!found->second->ended || g_mined_ahead.ticket == found->second)) {
        ahead = found->second;
        ahead->claimed = true;
      }
    }
    if (!ahead) return gone();
    const auto stop_ahead = [&] {
      MinedAhead dropped;
      std::lock_guard<std::mutex> lock(g_session_mutex);
      ahead->canceled = true;
      if (g_mined_ahead.ticket == ahead) std::swap(dropped, g_mined_ahead);
    };
    std::shared_ptr<ActiveMiningTicket> ticket;
    try {
      ticket = begin_active_mining(request, MiningStart::kTakeAhead);
    } catch (...) {
      stop_ahead();
      throw;
    }
    // GET /api/mine-progress tells its stages under the asking request.
    take_mine_progress(ahead->id, ticket->id);
    const auto disconnected = connection_cancel_hook(request);
    MinedAhead mined;
    for (;;) {
      if (ticket->canceled || mining_ticket_replaced(*ticket) || disconnected()) {
        stop_ahead();
        {
          std::lock_guard<std::mutex> lock(g_session_mutex);
          ticket->ended = true;
        }
        throw std::invalid_argument("mining request was canceled or replaced by a newer source request");
      }
      {
        std::lock_guard<std::mutex> lock(g_session_mutex);
        if (g_mined_ahead.ticket == ahead) {
          if (g_mined_ahead.ready) {
            mined = std::exchange(g_mined_ahead, {});
            break;
          }
        } else if (ahead->ended) {
          ticket->ended = true;
          return gone();
        }
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    ticket->native_source_dispatch = ahead->native_source_dispatch;
    publish_active_mining(ticket, mined.session);
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      ticket->ended = true;
    }
    if (!mined.session->kept_upload_id.empty())
      response.set_header("X-Minera-Kept-Upload", mined.session->kept_upload_id);
    response.set_content(std::move(mined.body), mined.content_type);
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// The client applied the mining response: its rollback session is released.
void handle_mine_ack(const httplib::Request& request, httplib::Response& response) {
  try {
    const auto id = request.get_param_value("request_id");
    if (id.size() != 36 || request.params.size() != 1 || !request.body.empty())
      throw std::invalid_argument("mine-ack requires a request UUID and an empty body");
    std::shared_ptr<ActiveMiningTicket> ticket;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      const auto found = g_active_mining_requests.find(id);
      if (found != g_active_mining_requests.end() && !found->second->canceled) ticket = found->second;
    }
    if (ticket) release_mining_rollback(ticket);
    response.set_content("{\"family\":\"ACTIVE_SOURCE_ACK\",\"request_id\":" + active_source_quote(id) + ",\"acknowledged\":" + (ticket ? "true" : "false") + "}", "application/json");
  } catch (const std::exception& error) {response.status = 400; response.set_content(error_json(error.what()), "application/json");}
}

void handle_cancel_mine(const httplib::Request& request, httplib::Response& response) {
  try {
    const auto id = request.get_param_value("request_id");
    if (id.size() != 36 || request.params.size() != 1 || !request.body.empty())
      throw std::invalid_argument("cancel-mine requires a request UUID and an empty body");
    // A rolled-back session is destroyed after the lock is released.
    std::shared_ptr<const MinedSession> replaced;
    MinedAhead dropped;
    std::string held;
    // true only when this cancel stops or undoes something: the first cancel
    // of an id not seen yet (it is recorded, so its upload is refused when it
    // arrives), the first cancel of a mine still running and not replaced,
    // or a rollback of a published session. A request that already failed,
    // ended canceled, was replaced, or was applied for good (acknowledged,
    // used, past its rollback window, or superseded by a newer mine) answers
    // false: nothing changed.
    bool canceled = false;
    {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    // A full table forgets its oldest finished entry, as a new mine does.
    if (!g_active_mining_requests.contains(id) &&
        g_active_mining_requests.size() >= kMaxMiningRequestIdentities &&
        !evict_mining_ticket_locked(nullptr))
      throw std::invalid_argument("too many unknown mining request identities");
    auto& ticket = g_active_mining_requests[id];
    if (!ticket) {
      ticket = std::make_shared<ActiveMiningTicket>();
      ticket->id = id;
      ticket->recorded = ++g_mining_ticket_records;
    }
    const bool already = ticket->canceled.load();
    const bool current = ticket->generation != 0 && !mining_ticket_replaced(*ticket);
    if (ticket->generation == 0) canceled = !already;  // its POST has not arrived
    else if (!ticket->ended && !ticket->published) canceled = !already && current;  // still running
    ticket->canceled = true;
    if (g_mined_ahead.ticket == ticket) {
      canceled = !already;
      dropped = std::exchange(g_mined_ahead, {});
      replaced = std::move(dropped.session);
    }
    if (ticket->published && !ticket->released && g_session == ticket->published && current) {
      canceled = true;
      replaced = std::move(g_session);
      g_session = ticket->previous;
      std::erase(g_page_logs, g_session);  // open again, so no longer kept beside it
      // The canceled ticket can never restore again, so it holds nothing.
      ticket->published.reset(); ticket->previous.reset();
      if (g_rollback_mining_ticket == ticket) g_rollback_mining_ticket.reset();
    }
    // The source the backend holds once the cancel is applied, so the UI hands
    // back only the source that is really live, whatever the request order.
    const auto open = open_log_locked();
    held = open ? active_source_quote(std::to_string(open->query_source_id)) : std::string("null");
    }
    if (replaced) {replaced.reset(); minera_release_free_memory();}
    response.set_content("{\"family\":\"ACTIVE_SOURCE_CANCEL\",\"request_id\":" + active_source_quote(id) + ",\"canceled\":" + (canceled ? "true" : "false") + ",\"active_source_id\":" + held + "}", "application/json");
  } catch (const std::exception& error) {response.status = 400; response.set_content(error_json(error.what()), "application/json");}
}

std::shared_ptr<const MinedSession> active_source_session(const httplib::Request& request) {
  std::lock_guard<std::mutex> lock(g_session_mutex);
  const auto open = open_log_locked();
  if (!open || !open->active_source) throw std::invalid_argument("no retained active source; mine an original event dataset first");
  const auto extra = request.has_param("rows") && request.get_param_value_count("rows") == 1 ? 1u : 0u;
  if (!request.has_param("source_id") || request.params.size() != 1 + extra || request.get_param_value("source_id") != std::to_string(open->query_source_id))
    throw std::invalid_argument("the active source changed; refresh its descriptor");
  return open;
}

void handle_active_source(const httplib::Request& request, httplib::Response& response) {
  try {
    const auto session = active_source_session(request);
    std::optional<std::size_t> rows;
    if (request.has_param("rows")) {
      const auto text = request.get_param_value("rows");
      std::size_t value = 0;
      const auto [end, code] = std::from_chars(text.data(), text.data() + text.size(), value);
      if (code != std::errc{} || end != text.data() + text.size() || value == 0 || value > kActiveSourceCompleteRowLimit)
        throw std::invalid_argument("rows must be a whole number from 1 to " + std::to_string(kActiveSourceCompleteRowLimit));
      rows = value;
    } else if (!active_source_complete_available(*session->active_source)) {
      response.status = 413;
      response.set_content(error_json("This source has " + std::to_string(active_source_row_count(*session->active_source)) +
          " rows; its complete native views are shown only up to " + std::to_string(kActiveSourceCompleteRowLimit) +
          " rows. Ask for the first rows with rows=N, or download the original file or the event log as CSV."), "application/json");
      return;
    }
    response.set_content("{\"family\":\"ACTIVE_EVENT_SOURCE\",\"source_id\":" + active_source_quote(std::to_string(session->query_source_id)) + ",\"active_source\":" + active_source_snapshot_json(*session, true, rows) + '}', "application/json");
  } catch (const std::exception& error) {response.status = 400; response.set_content(error_json(error.what()), "application/json");}
}

void handle_active_source_file(const httplib::Request& request, httplib::Response& response) {
  try {
    const auto session = active_source_session(request);
    response.set_content(session->active_source->file().bytes, "application/octet-stream");
  } catch (const std::exception& error) {response.status = 400; response.set_content(error_json(error.what()), "application/json");}
}
