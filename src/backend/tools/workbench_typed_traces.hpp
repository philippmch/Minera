#pragma once

// The objects a workbench source holds under `key`, as pm4py's conformance
// meets them, when they are other than text (an XES upload's typed
// attributes, a CSV column read_csv types or a gap): the log skeleton
// workbench (round HP) and the Declare workbench (round HQ) check them
// against a JSON model whose labels are text, where only a str object
// matches a label (observed black-box). The stream answers as the log.
// `submitted` is the key as the request named it (before csv_frame_key).
// nullopt where every object is text, the key is blank (the selector keeps
// its own validation error) or the source is no XES or CSV upload.
std::optional<minera::detail::LogSkeletonTypedTraces> workbench_typed_traces(
    const minera::ActiveEventSource& source, const std::string& key, const std::string& submitted,
    const std::string& case_key, std::optional<minera::EventTable>& typed_table,
    std::optional<minera::LazyEventTable>& typed_lazy) {
  if (key.find_first_not_of(" \t\r\n\f\v") == std::string::npos) return std::nullopt;
  const auto kind = source.selected_kind();
  const bool csv = source.file().format == "csv";
  if (!csv && source.file().format != "xes") return std::nullopt;
  minera::LogSkeletonOptions options;
  options.activity_key = key;
  options.case_id_key = case_key;
  if (kind == minera::EventDataKind::kEventLog || kind == minera::EventDataKind::kEventStream) {
    // A stream whose log is unavailable keeps its own path.
    const auto* checked = kind == minera::EventDataKind::kEventLog ? &source.checked_log() : source.checked_log_if_available();
    if (!checked) return std::nullopt;
    const auto& log = *checked;
    auto keyed = csv ? csv_keyed_family(log, key) : legacy_keyed_family(log, key, true);
    if (!keyed) return std::nullopt;
    if (keyed->any_absent) throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(key));
    if (keyed->any_dict) throw std::invalid_argument("TypeError: unhashable type: 'dict'");
    minera::detail::LogSkeletonTypedTraces traces;
    for (std::size_t t = 0; t < keyed->log.traces.size(); ++t) {
      auto& labels = traces.labels.emplace_back();
      for (const auto& event : keyed->log.traces[t].events) labels.push_back(event.activity);
      traces.types.push_back(t < keyed->types.size() ? keyed->types[t] : std::vector<std::string>(labels.size(), "str"));
      traces.printed.push_back(t < keyed->printed.size() && keyed->printed[t].size() == labels.size() ? keyed->printed[t] : labels);
    }
    return traces;
  }
  const bool polars = kind == minera::EventDataKind::kLazyEventTable;
  if (!csv) {
    return polars ? minera::detail::log_skeleton_frame_typed_traces(minera::EventDataView(source.checked_lazy()), options)
                  : minera::detail::log_skeleton_frame_typed_traces(minera::EventDataView(source.checked_table()), options);
  }
  const auto& selectors = source.selectors();
  if (submitted == "case:concept:name" || submitted == "concept:name" || submitted == "time:timestamp" ||
      submitted == selectors.case_id_key || submitted == selectors.activity_key ||
      csv_frame_replaced_column(source, submitted))
    return std::nullopt;
  typed_table = typed_csv_frame_table(source, polars);
  if (!typed_table) return std::nullopt;
  if (!polars) return minera::detail::log_skeleton_frame_typed_traces(minera::EventDataView(*typed_table), options);
  typed_lazy = minera::LazyEventTable::from_table(*typed_table);
  return minera::detail::log_skeleton_frame_typed_traces(minera::EventDataView(*typed_lazy), options);
}
