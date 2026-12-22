#pragma once

// The Declare and Declare conformance families as /api/mine runs them on an
// upload (rounds HA to HU); /api/discover-constraints runs the same on a
// frame session (round HV). `run(family, input_kind, call)` as /api/mine's.
struct DeclareFamilySlots {
  minera::DeclareModel& declare;
  bool& ready;
  std::string& playout_error;
  std::optional<std::vector<minera::DeclareConformance>>& conformance;
};
template <class Run>
void run_declare_families(const MinedSession& session, const minera::MineParams& params, const std::string& selected,
                          DeclareFamilySlots slots, const Run& run) {
  std::optional<std::vector<minera::DeclareConformance>> declare_unique_conformance;
  // pm4py's DataFrame Declare reads each case of an XES upload as its slice
  // of the frame's rows (traces that share a name apart in the file), in
  // every shape but the event stream (discover_declare_frame_slices).
  const bool declare_slices = session.active_source->file().format == "xes" &&
      session.active_source->selected_kind() != minera::EventDataKind::kEventStream;
  // Round HB: the conformance against the typed model (pm4py's errors), as
  // the family shows it; the session's list stays on its own model.
  std::optional<minera::DeclareModel> declare_shown;
  std::optional<minera::DeclareShownConformance> declare_shown_conformance;
  std::optional<minera::LazyEventTable> declare_polars_view;
  const bool declare_same_keys =
      params.declare_conformance_options.activity_key == params.declare_options.activity_key &&
      params.declare_conformance_options.case_id_key == params.declare_options.case_id_key;
  // Round HS: pm4py's DataFrame Declare on an XES upload's pandas frame
  // meets the cases as np.unique lists the case column (from_pandas,
  // frame_case_np_unique):
  // numpy's order of the typed case ids or its TypeError, equal values one
  // case (1, 1.0 and True), each NaN of an object column a case of its own.
  // The regrouped table's surrogate case ids sort in that order.
  // Keyed by concept:name; other activity keys keep the typed frame paths
  // of rounds HA and HB.
  // Round HU: from_pandas reads every activity key that way (the key's
  // column beside np.unique's slices of the case column), so a custom key
  // gets np.unique's grouping and TypeError too; its typed model reads the
  // regrouped frame's cells.
  const auto declare_unique_input = [&](const std::string& activity_key) {
    if (!declare_slices || session.active_source->selected_kind() != minera::EventDataKind::kEventTable) return false;
    if (activity_key.empty() || activity_key == "concept:name") return true;
    // The case column as the key keeps its own path (the regrouped frame
    // relabels that column); np.unique's TypeError is raised first below.
    if (activity_key == params.declare_options.case_id_key) return false;
    // dataframe[activity_key] raises its KeyError before np.unique runs.
    const auto view = cached_source_view(session, minera::EventDataKind::kEventTable);
    const auto& columns = view.table()->columns;
    return std::find(columns.begin(), columns.end(), activity_key) != columns.end();
  };
  bool declare_unique_shown = false;
  // Round HY: the frame the typed shown model was mined on (its rules are
  // checked there under another conformance key); csv: format_dataframe's.
  const minera::EventTable* declare_shown_frame = nullptr;
  bool declare_shown_csv = false;
  std::map<std::string, std::optional<minera::EventTable>> declare_unique_tables;
  const auto declare_unique = [&](const std::string& case_id_key) -> const std::optional<minera::EventTable>& {
    auto found = declare_unique_tables.find(case_id_key);
    if (found != declare_unique_tables.end()) return found->second;
    const auto view = cached_source_view(session, minera::EventDataKind::kEventTable);
    auto table = frame_case_np_unique(*view.table(), case_id_key);
    return declare_unique_tables.emplace(case_id_key, std::move(table)).first->second;
  };
  // Round HU: the case column as the activity key (both keys alike) reads
  // np.unique's slices with the column's own cells as the activities.
  std::optional<minera::EventTable> declare_case_keyed;
  const std::string declare_case_copy = "\x01" "declare:case-activity";
  const bool declare_case_key = declare_slices &&
      session.active_source->selected_kind() == minera::EventDataKind::kEventTable &&
      params.declare_options.activity_key == params.declare_options.case_id_key && declare_same_keys &&
      !params.declare_options.considered_activities;
  run("declare", selected, [&](bool& native_returned) {
    if (!declare_case_key && declare_unique_input(params.declare_options.activity_key))
      frame_default_columns_check(*cached_source_view(session, minera::EventDataKind::kEventTable).table());
    if (declare_case_key) {
      const auto view = cached_source_view(session, minera::EventDataKind::kEventTable);
      frame_default_columns_check(*view.table());
      declare_case_keyed = frame_case_np_unique_keyed(*view.table(), params.declare_options.case_id_key,
                                                      declare_case_copy);
    }
    // Round HA: a pandas frame keyed by a typed column shows pm4py's typed
    // model; the session keeps the model on the XES texts it replays.
    // Round HB: a CSV upload's pandas frame reads format_dataframe's typed
    // cells the same way (csv_typed_declare).
    // A CSV upload's Polars frame checks its copy's columns first
    // (csv_polars_declare_view).
    std::optional<minera::DeclareModel> shown;
    if (!declare_slices && csv_typed_declare_input(session, params.declare_options)) {
      if (auto typed = csv_typed_declare(session, params.declare_options)) {
        declare_shown_csv = true;
        slots.playout_error = typed->playout_error;
        shown = std::move(typed->model);
        declare_shown_conformance = std::move(typed->conformance);
      }
    } else if (!declare_slices) {
      declare_polars_view = csv_polars_declare_view(session, params.declare_options);
      if (declare_polars_view)
        shown = minera::discover_declare(minera::EventDataView(*declare_polars_view), params.declare_options);
    }
    if (!declare_slices && shown) {
      try {
        slots.declare = minera::discover_declare(session_selected_view(session), params.declare_options);
      } catch (const minera::OperationCancelled&) {
        throw;
      } catch (const std::exception&) {
        slots.declare = minera::DeclareModel{};
      }
    } else if (declare_case_keyed) {
      auto options = params.declare_options;
      options.activity_key = declare_case_copy;
      std::optional<minera::DeclareModel> typed;
      slots.declare = minera::discover_declare_frame_slices(minera::EventDataView(*declare_case_keyed), options,
                                                               &typed, &declare_shown_conformance);
      shown = std::move(typed);
      declare_unique_shown = true;
    } else if (declare_unique_input(params.declare_options.activity_key) &&
               declare_unique(params.declare_options.case_id_key)) {
      const auto& unique = *declare_unique(params.declare_options.case_id_key);
      const auto& key = params.declare_options.activity_key;
      if (!key.empty() && key != "concept:name") {
        slots.declare = minera::discover_declare_frame_slices(minera::EventDataView(unique), params.declare_options,
                                                                 &shown, &declare_shown_conformance);
        declare_unique_shown = true;
        declare_shown_frame = &unique;
      } else {
        if (session_selected_view(session).kind() == minera::EventDataKind::kEventTable) {
          // The typed model reads the frame's own cells (round HA).
          (void)minera::discover_declare_frame_slices(session_selected_view(session), params.declare_options, &shown, &declare_shown_conformance);
          declare_shown_frame = session_selected_view(session).table();
        }
        slots.declare = minera::discover_declare_frame_slices(minera::EventDataView(unique), params.declare_options);
      }
    } else {
      slots.declare = declare_slices
          ? minera::discover_declare_frame_slices(session_selected_view(session), params.declare_options, &shown, &declare_shown_conformance)
          : minera::discover_declare(session_selected_view(session), params.declare_options);
      if (declare_slices && session_selected_view(session).kind() == minera::EventDataKind::kEventTable)
        declare_shown_frame = session_selected_view(session).table();
    }
    declare_shown = shown;
    slots.ready = true;
    native_returned = true;
    return minera::serialize_active_source_declare_json(shown ? *shown : slots.declare);
  });
  if (slots.ready) run("declare_conformance", selected, [&](bool& native_returned) {
    // Round HY (observed black-box): a conformance keyed otherwise checks the
    // shown model's rules on the same frame under that key: the typed rules
    // on a pandas frame (check_declare_typed_frame_keyed), the model on a
    // CSV upload's Polars copy after its checks of the key's column
    // (csv_polars_declare_view, whose missing column lists pm4py's index
    // columns).
    bool keyed_shown = false;
    if (!declare_same_keys && declare_shown && (declare_shown_frame || declare_shown_csv)) {
      std::optional<minera::EventTable> csv_frame;
      if (!declare_shown_frame) csv_frame = formatted_csv_frame_table(*session.active_source);
      const auto* frame = declare_shown_frame ? declare_shown_frame : (csv_frame ? &*csv_frame : nullptr);
      if (frame) {
        if (auto keyed = minera::check_declare_typed_frame_keyed(*frame, params.declare_options,
                                                                 params.declare_conformance_options)) {
          declare_shown_conformance = std::move(*keyed);
          keyed_shown = true;
        }
      }
    }
    if (!declare_same_keys && !declare_slices) {
      auto options = params.declare_options;
      options.activity_key = params.declare_conformance_options.activity_key;
      options.case_id_key = params.declare_conformance_options.case_id_key;
      auto view = csv_polars_declare_view(session, options);
      if (!view && declare_polars_view && declare_shown) view = declare_polars_view;
      if (view) {
        declare_shown_conformance.emplace();
        try {
          declare_shown_conformance->results = minera::check_declare_conformance(
              minera::EventDataView(*view), declare_shown ? *declare_shown : slots.declare,
              params.declare_conformance_options);
        } catch (const minera::OperationCancelled&) {
          throw;
        } catch (const std::exception& error) {
          declare_shown_conformance->error = error.what();
        }
        keyed_shown = true;
      }
    }
    try {
      // The family's list (round HS); the analysis presentation keeps its
      // one result per trace of the session log.
      slots.conformance = declare_slices
          ? minera::check_declare_conformance_frame_slices(session_selected_view(session), slots.declare, params.declare_conformance_options)
          : minera::check_declare_conformance(session_selected_view(session), slots.declare, params.declare_conformance_options);
      if (declare_case_keyed) {
        auto options = params.declare_conformance_options;
        options.activity_key = declare_case_copy;
        declare_unique_conformance = minera::check_declare_conformance_frame_slices(
            minera::EventDataView(*declare_case_keyed), slots.declare, options);
      } else if (declare_unique_input(params.declare_conformance_options.activity_key) &&
          declare_unique(params.declare_conformance_options.case_id_key))
        declare_unique_conformance = minera::check_declare_conformance_frame_slices(
            minera::EventDataView(*declare_unique(params.declare_conformance_options.case_id_key)), slots.declare,
            params.declare_conformance_options);
    } catch (const minera::OperationCancelled&) {
      throw;
    } catch (const std::exception&) {
      if (!keyed_shown && (!(declare_shown_conformance || declare_polars_view) || !declare_same_keys)) throw;
    }
    if (declare_shown && declare_polars_view && declare_same_keys) {
      declare_shown_conformance.emplace();
      try {
        declare_shown_conformance->results = minera::check_declare_conformance(
            minera::EventDataView(*declare_polars_view), *declare_shown, params.declare_conformance_options);
      } catch (const minera::OperationCancelled&) {
        throw;
      } catch (const std::exception& error) {
        declare_shown_conformance->error = error.what();
      }
    }
    if (declare_shown_conformance && (keyed_shown || (declare_shown && declare_same_keys))) {
      if (!declare_shown_conformance->error.empty()) throw std::invalid_argument(declare_shown_conformance->error);
      native_returned = true;
      // The regrouped frame already lists np.unique's cases in order.
      const auto order = declare_unique_shown ? std::nullopt
                                              : declare_case_order(*session.active_source, session_selected_view(session),
                                                                   params.declare_conformance_options.activity_key,
                                                                   params.declare_conformance_options.case_id_key);
      const auto ordered = in_constraint_order(declare_shown_conformance->results, order);
      return minera::serialize_active_source_declare_json(declare_shown ? *declare_shown : slots.declare, &ordered);
    }
    native_returned = true;
    if (declare_unique_conformance) return minera::serialize_active_source_declare_json(slots.declare, &*declare_unique_conformance);
    const auto ordered = in_constraint_order(*slots.conformance,
        declare_case_order(*session.active_source, session_selected_view(session),
                              params.declare_conformance_options.activity_key,
                              params.declare_conformance_options.case_id_key));
    return minera::serialize_active_source_declare_json(slots.declare, &ordered);
  });
}

// The log skeleton and its conformance families as /api/mine runs them on an
// upload (rounds FY to HT); /api/discover-constraints runs the same on a
// frame session (round HW). `typed_case_key(mapped)` names the case column of
// a CSV upload's typed frame (/api/mine's frame_key).
// The model the conformance family checks, the frame it reads and its
// options (round HX: /api/discover-constraints checks it under another key).
struct LogSkeletonFrameShown {
  std::optional<minera::LogSkeletonModel> model;
  std::optional<minera::EventDataView> view;
  minera::LogSkeletonOptions options;
  std::optional<minera::detail::LogSkeletonFrameObjects> objects;
};
template <class Run, class CaseKey>
void run_log_skeleton_families(const MinedSession& session, const minera::MineParams& params, const std::string& selected,
                               bool xes_frame, std::optional<minera::LogSkeletonModel>& skeleton,
                               std::optional<std::vector<minera::LogSkeletonConformance>>& skeleton_conformance,
                               const CaseKey& typed_case_key, const Run& run, LogSkeletonFrameShown* shown_out = nullptr) {
  const auto data = [&] {return session_selected_view(session);};
  // Round GZ: a typed activity column's model as pm4py labels it (the
  // session's model names each activity by its text, as the log does).
  std::optional<minera::LogSkeletonModel> skeleton_shown;
  std::optional<minera::detail::LogSkeletonFrameObjects> skeleton_objects;
  // pm4py's DataFrame log skeleton and Declare meet an XES frame's cases in
  // case-id order and list their conformance in it (constraint_case_order).
  const auto skeleton_order = [&] {
    return constraint_case_order(*session.active_source, data(),
                                 params.log_skeleton.activity_key, params.log_skeleton.case_id_key);
  };
  // Round HC: a CSV upload's frame keyed by a typed or gapped column reads
  // format_dataframe's typed cells as on an XES upload's frame; the
  // session's model and conformance stay on the texts (the typed model's
  // texts where they fail).
  // Round HW: keyed by time:timestamp (format_dataframe's UTC dates), by a
  // column the frame lacks (pm4py's KeyError or Polars plan error) or, on
  // Polars, by the case column, pm4py reads the typed frame too
  // (csv_typed_frame_view_any_key).
  auto skeleton_typed =
      xes_frame ? std::nullopt : csv_typed_frame_view_any_key(session, params.log_skeleton.activity_key);
  auto skeleton_typed_options = params.log_skeleton;
  if (skeleton_typed)
    skeleton_typed_options.case_id_key =
        typed_case_key(skeleton_typed_options.case_id_key);
  run("log_skeleton", selected, [&](bool& native_returned) {
    if (xes_frame) {
      // A Polars row without an activity is the label None (round FZ).
      skeleton_shown = minera::discover_log_skeleton_xes_frame(data(), params.log_skeleton, true);
      skeleton = minera::log_skeleton_xes_frame_texts(data(), params.log_skeleton, *skeleton_shown);
    } else if (skeleton_typed) {
      skeleton_shown = minera::discover_log_skeleton_xes_frame(*skeleton_typed, skeleton_typed_options, true);
      try {
        const auto order = skeleton_order();
        skeleton = order ? minera::discover_log_skeleton(data(), params.log_skeleton, *order)
                         : minera::discover_log_skeleton(data(), params.log_skeleton);
      } catch (const minera::OperationCancelled&) {
        throw;
      } catch (const std::exception&) {
        skeleton = minera::log_skeleton_xes_frame_texts(*skeleton_typed, skeleton_typed_options, *skeleton_shown);
      }
    } else {
      const auto order = skeleton_order();
      skeleton = order ? minera::discover_log_skeleton(data(), params.log_skeleton, *order)
                       : minera::discover_log_skeleton(data(), params.log_skeleton);
    }
    native_returned = true;
    // Pairs of equal objects printed apart take the first pair met (round
    // HO); the conformance below checks the unrenamed model.
    if (skeleton_shown) {
      skeleton_objects = minera::detail::log_skeleton_xes_frame_objects(
          skeleton_typed ? *skeleton_typed : data(), skeleton_typed ? skeleton_typed_options : params.log_skeleton);
      if (skeleton_objects) {
        auto named = *skeleton_shown;
        std::vector<minera::LogSkeletonConformance> none;
        minera::detail::name_log_skeleton_frame(named, none, *skeleton_objects);
        return minera::serialize_active_source_skeleton_json(named);
      }
    }
    return minera::serialize_active_source_skeleton_json(skeleton_shown ? *skeleton_shown : *skeleton);
  });
  if (skeleton && shown_out && (xes_frame || skeleton_typed)) {
    shown_out->model = skeleton_shown ? *skeleton_shown : *skeleton;
    shown_out->view = skeleton_typed ? *skeleton_typed : data();
    shown_out->options = skeleton_typed ? skeleton_typed_options : params.log_skeleton;
    if (skeleton_shown) shown_out->objects = skeleton_objects;
  } else if (skeleton && shown_out && csv_frame_columns(session)) {
    // A CSV frame keyed by a text column: the model on its texts, the
    // conformance on format_dataframe's typed frame.
    const bool polars = session.active_source->selected_kind() == minera::EventDataKind::kLazyEventTable;
    if (const auto* table = session_typed_frame_table(session, polars)) {
      std::optional<minera::EventDataView> view;
      if (!polars) view = minera::EventDataView(*table);
      else if (const auto* lazy = session_typed_frame_lazy(session)) view = minera::EventDataView(*lazy);
      if (view) {
        shown_out->model = *skeleton;
        shown_out->view = view;
        shown_out->options = params.log_skeleton;
        shown_out->options.case_id_key = typed_case_key(shown_out->options.case_id_key);
      }
    }
  }
  if (skeleton) run("log_skeleton_conformance", selected, [&](bool& native_returned) {
    if (xes_frame || skeleton_typed) {
      // The cases of pm4py's groupby, in its order (round GA). The analysis
      // presentation keeps its one result per trace of the session log.
      const auto& shown = skeleton_shown ? *skeleton_shown : *skeleton;
      const auto frame = minera::check_log_skeleton_conformance_xes_frame(
          skeleton_typed ? *skeleton_typed : data(), shown, skeleton_typed ? skeleton_typed_options : params.log_skeleton);
      native_returned = true;
      // Round KB: an XES upload's key `activity` names an attribute of that
      // name; where some event lacks it the session log has no value there
      // (as for any other key: no presentation conformance).
      const bool literal_gap = xes_frame && params.log_skeleton.activity_key == "activity" &&
                               minera::xes_upload_lacks_literal_activity(session.active_source->checked_log());
      if (!literal_gap)
        try {skeleton_conformance = minera::check_log_skeleton_conformance(data(), *skeleton, params.log_skeleton);}
        catch (const minera::OperationCancelled&) {throw;}
        catch (const std::exception&) {}
      // A frame whose NaN case ids pm4py's groupby drops or splits has
      // another count of cases than the session log (round HT): the
      // presentation checks the session log's traces.
      if (skeleton_conformance && skeleton_conformance->size() != session_log(session).traces.size()) {
        try {skeleton_conformance = minera::check_log_skeleton_conformance(session_log(session), *skeleton, params.log_skeleton);}
        catch (const minera::OperationCancelled&) {throw;}
        catch (const std::exception&) {skeleton_conformance.reset();}
      }
      if (skeleton_objects && skeleton_shown) {
        auto named = *skeleton_shown;
        auto named_frame = frame;
        minera::detail::name_log_skeleton_frame(named, named_frame, *skeleton_objects);
        return minera::serialize_active_source_skeleton_json(named, &named_frame);
      }
      return minera::serialize_active_source_skeleton_json(shown, &frame);
    }
    skeleton_conformance = minera::check_log_skeleton_conformance(data(), *skeleton, params.log_skeleton);
    native_returned = true;
    const auto ordered = in_constraint_order(*skeleton_conformance, skeleton_order());
    auto json = minera::serialize_active_source_skeleton_json(*skeleton, &ordered);
    // An EventStream glues valueless case ids into one case (round IM): the
    // family lists the stream's cases, the analysis presentation checks the
    // session log's traces.
    if (skeleton_conformance->size() != session_log(session).traces.size()) {
      try {
        skeleton_conformance =
            minera::check_log_skeleton_conformance(session_log(session), *skeleton, params.log_skeleton);
      } catch (const minera::OperationCancelled&) {
        throw;
      } catch (const std::exception&) {
        skeleton_conformance.reset();
      }
    }
    return json;
  });
}

// Round JG (observed black-box): pm4py's Alpha, heuristics, temporal profile
// and transition system take an XES upload's EventStream
// (mining_input_shape=stream) through TO_EVENT_LOG: cases glued by their
// case:concept:name object in first appearance, events in stream order, the
// case: keys moved to the trace (xes_stream_log, round IM). Keyed by an
// attribute some event holds as no text or lacks, they then read its legacy
// objects as on the log shape (legacy_keyed_activities, round HF): KeyError
// for an event without the key, labels as Python prints the objects (True,
// a date's str()), 1, 1.0 and True one activity, '1' beside 1 and each NaN
// apart. nullopt for a key every event holds as text (the stream's own path)
// and outside that model.
std::optional<minera::EventLog> xes_stream_keyed_log(const MinedSession& session, const std::string& key) {
  if (!session.active_source || session.active_source->selected_kind() != minera::EventDataKind::kEventStream)
    return std::nullopt;
  const auto& log = require_prepared_log(session);
  if (!log.dataframe_columns || log.dataframe_columns->csv_text) return std::nullopt;
  // The glue reads every event's case:concept:name first: an unnamed trace's
  // event raises KeyError whatever the key.
  const auto glued = minera::detail::xes_stream_log(log);
  if (!glued) return std::nullopt;
  if (key.empty() || key == "concept:name") return std::nullopt;
  // Round KB: the key `activity` reads the attribute of that name as any
  // other key, also where every event holds it.
  if (!legacy_keyed_family(log, key, true)) return std::nullopt;
  minera::EventLog out = log;
  out.traces.clear();
  out.traces.reserve(glued->cases.size());
  for (const auto& rows : glued->cases) {
    auto& trace = out.traces.emplace_back(glued->rows[rows.front()].trace);
    trace.events.clear();
    for (const auto row : rows) trace.events.push_back(glued->rows[row].event);
  }
  return out;
}

// The glued stream's labels as printed: values printed alike but unequal
// ('1' beside 1, each NaN) keep trailing \x1f apart (round JG). String
// values drop it; an object's keys keep it, so that they stay distinct.
std::string xes_stream_printed_json(const std::string& json) {
  static const std::string kSuffix = "\\u001f";
  if (json.find(kSuffix) == std::string::npos) return json;
  std::string out;
  out.reserve(json.size());
  for (std::size_t at = 0; at < json.size();) {
    if (json[at] != '"') {
      out += json[at++];
      continue;
    }
    auto end = at + 1;
    while (end < json.size() && json[end] != '"') end += json[end] == '\\' ? 2 : 1;
    auto token = json.substr(at, end + 1 - at);
    auto next = end + 1;
    while (next < json.size() && (json[next] == ' ' || json[next] == '\n' || json[next] == '\t' || json[next] == '\r')) ++next;
    if (next >= json.size() || json[next] != ':')
      for (auto found = token.find(kSuffix); found != std::string::npos; found = token.find(kSuffix, found))
        token.erase(found, kSuffix.size());
    out += token;
    at = end + 1;
  }
  return out;
}

// Round JG (observed black-box): pm4py's Alpha names a class of equal objects
// (1 and True) after the first it meets in its directly-follows pairs
// (traces of two or more events, in order), then in its start activities
// (the event of a trace of one). `activities` are the net's labels under
// legacy_keyed_activities, which names a class after its first object in
// log order.
std::vector<std::string> xes_stream_alpha_names(const minera::EventLog& glued, const std::string& key,
                                                std::vector<std::string> activities) {
  const auto keyed = legacy_keyed_family(glued, key, true);
  if (!keyed) return activities;
  std::map<std::string, std::string> chosen;  // class label -> printed object
  for (const bool pairs : {true, false})
    for (std::size_t t = 0; t < keyed->log.traces.size(); ++t) {
      const auto& events = keyed->log.traces[t].events;
      if ((events.size() > 1) != pairs) continue;
      for (std::size_t e = 0; e < events.size(); ++e)
        if (!keyed->absent[t][e]) chosen.try_emplace(events[e].activity, keyed->printed[t][e]);
    }
  std::map<std::string, std::size_t> copies;
  for (auto& activity : activities)
    if (const auto found = chosen.find(activity); found != chosen.end())
      activity = found->second + std::string(copies[found->second]++, '\x1f');
  return activities;
}

// pm4py's temporal profile on the glued log reads the source's activity of
// each event but a trace's last, then each later event's where the target
// is not earlier than the source (round JG, observed black-box): an event
// without the key read so raises KeyError, a dict in such a pair TypeError.
// A pair whose times Minera cannot read is read.
void check_xes_stream_temporal_keys(const minera::FrameKeyedActivities& keyed, const std::string& key,
                                    const minera::TemporalProfileOptions& options) {
  const auto configured = [](const std::string& primary, const std::string& alias) {
    const auto& name = primary.empty() ? alias : primary;
    return name.empty() ? std::string("time:timestamp") : name;
  };
  const auto source_key = configured(options.source_timestamp_attribute, options.source_completion_timestamp_attribute);
  const auto target_key = configured(options.target_timestamp_attribute, options.target_start_timestamp_attribute);
  const auto instant = [](const minera::Event& event, const std::string& name)
      -> std::optional<std::pair<std::int64_t, std::int64_t>> {
    const auto cell = minera::legacy_declare_cell(event, name);
    if (cell.state != minera::LegacyDeclareCell::State::kValue ||
        cell.value.kind != minera::python::Scalar::Kind::kDate)
      return std::nullopt;
    return std::pair<std::int64_t, std::int64_t>{cell.value.date.seconds, cell.value.date.nanoseconds};
  };
  for (std::size_t t = 0; t < keyed.absent.size(); ++t) {
    const auto& events = keyed.log.traces[t].events;
    const auto& absent = keyed.absent[t];
    const auto& types = keyed.types[t];
    const auto key_error = [&] { return std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(key)); };
    for (std::size_t i = 0; i + 1 < absent.size(); ++i) {
      if (absent[i]) throw key_error();
      for (std::size_t j = i + 1; j < absent.size(); ++j) {
        const auto source = instant(events[i], source_key), target = instant(events[j], target_key);
        if (source && target && *target < *source) continue;
        if (absent[j]) throw key_error();
        if (types[i] == "dict" || types[j] == "dict") throw std::invalid_argument("TypeError: unhashable type: 'dict'");
      }
    }
  }
}

minera::EventLog xes_frame_converted_log(minera::EventLog log, const std::string& case_column);

// Round JY (observed black-box): /api/mine's minimum self-distances by the
// EventLog variant on an XES upload's frame or stream session. pm4py's
// variant converts its input to an EventLog first: read_xes' frame by case
// id in frame order (the unnamed rows one more case, xes_frame_converted_log)
// with its cells as the frame types them (a float64 column's 1.0, a gap NaN
// that never repeats); the stream glued by its case:concept:name objects (an
// unnamed event's KeyError) with the legacy objects of the log shape
// (keyed_minimum_self_distances). A key no event holds raises KeyError; so
// does `activity` where some event holds no attribute of that name (a frame
// with such a column is left to the alias). A CSV upload's frame and stream
// read the log shape's EventLog. nullopt outside that model.
std::optional<minera::MinimumSelfDistances> xes_shape_minimum_self_distances(
    const MinedSession& session, const minera::MinimumSelfDistanceOptions& options) {
  if (options.variant != minera::MinimumSelfDistanceVariant::kLog || !session.active_source) return std::nullopt;
  const auto kind = session.active_source->selected_kind();
  // Round JZ (observed black-box): on a lazyframe session pm4py converts the
  // LazyFrame by its rows (collect().to_dicts()): every event holds every
  // column (a gap None, one object that repeats), glued by its
  // case:concept:name cell in row order, its cells as the Polars copy holds
  // them (an object column str() of each cell: 1, 1.0 and True apart).
  // frame_keyed_footprints_log reads that EventLog (KeyError for a column
  // the frame lacks or a case: column); a CSV upload reads format_dataframe's
  // Polars copy (typed_csv_frame_table).
  if (kind == minera::EventDataKind::kLazyEventTable) {
    const auto& source = *session.active_source;
    const std::string key = options.activity_key.empty() ? std::string("concept:name") : options.activity_key;
    std::optional<minera::EventLog> keyed;
    std::vector<std::vector<std::string>> printed;
    if (source.file().format == "csv") {
      const auto copy = typed_csv_frame_table(source, true);
      if (!copy) return std::nullopt;
      keyed = table_keyed_frame_log(*copy, true, "case:concept:name", key, &printed);
    } else if (source.file().format == "xes") {
      keyed = frame_keyed_footprints_log(source, "case:concept:name", key, &printed);
    }
    if (!keyed) return std::nullopt;
    auto keyed_options = options;
    keyed_options.activity_key = "concept:name";
    auto distances = minera::MinimumSelfDistanceLogDiscovery::apply(*keyed, keyed_options);
    // The alphabet names a class by its first object in the EventLog's
    // order (traces by first row, events in row order): -0.0 before 0.0.
    std::map<std::string, std::string> first;
    for (std::size_t t = 0; t < keyed->traces.size() && t < printed.size(); ++t)
      for (std::size_t e = 0; e < keyed->traces[t].events.size() && e < printed[t].size(); ++e)
        first.try_emplace(keyed->traces[t].events[e].activity, printed[t][e]);
    for (auto& distance : distances) {
      const auto found = first.find(distance.activity);
      if (found == first.end()) continue;
      const auto end = distance.activity.find_last_not_of('\x1f');
      const auto base = end == std::string::npos ? std::string() : distance.activity.substr(0, end + 1);
      if (base == found->second) continue;
      auto name = found->second + distance.activity.substr(base.size());
      while (name != distance.activity && first.contains(name)) name += '\x1f';
      distance.activity = name;
    }
    return distances;
  }
  if (kind != minera::EventDataKind::kEventStream && kind != minera::EventDataKind::kEventTable) return std::nullopt;
  // A CSV upload's frame and its EventStream convert to the EventLog of the
  // log shape (format_dataframe's cells, cases by id): its distances.
  if (session.active_source->file().format == "csv") {
    const auto& shape = session.active_source->checked_log();
    if (auto distances = keyed_minimum_self_distances(shape, false, options)) return distances;
    return minera::MinimumSelfDistanceLogDiscovery::apply(shape, options);
  }
  const auto& log = require_prepared_log(session);
  if (!log.dataframe_columns || log.dataframe_columns->csv_text) return std::nullopt;
  const auto& key = options.activity_key.empty() ? std::string("concept:name") : options.activity_key;
  const auto key_error = [&] { return std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(key)); };
  const auto held = [&](const minera::EventLog& shape) {
    if (key == "concept:name") return true;
    for (const auto& trace : shape.traces)
      for (const auto& event : trace.events)
        if (key == "activity" ? minera::xes_event_holds_literal_activity(event)
                              : minera::legacy_declare_cell(event, key).state != minera::LegacyDeclareCell::State::kAbsent)
          return true;
    return false;
  };
  minera::EventLog shape;
  if (kind == minera::EventDataKind::kEventStream) {
    const auto glued = minera::detail::xes_stream_log(log);
    if (!glued) return std::nullopt;
    shape = log;
    shape.traces.clear();
    shape.traces.reserve(glued->cases.size());
    for (const auto& rows : glued->cases) {
      auto& trace = shape.traces.emplace_back(glued->rows[rows.front()].trace);
      trace.events.clear();
      for (const auto row : rows) trace.events.push_back(glued->rows[row].event);
    }
    if (!held(shape)) throw key_error();
    if (auto distances = keyed_minimum_self_distances(shape, true, options)) return distances;
  } else {
    shape = xes_frame_converted_log(log, "case:concept:name");
    if (!held(shape)) throw key_error();
    if (auto keyed = minera::frame_keyed_activities(shape, key); keyed && key != "concept:name") {
      // A text cell never equals a number printed alike ('5' beside 5): the
      // number's class takes trailing \x1f; each gap (NaN) is its own label,
      // equal to nothing, so it never repeats (a valueless value's None in an
      // object column repeats).
      std::set<std::string> text;
      std::map<std::string, std::string> renamed;
      std::size_t gaps = 0;
      for (std::size_t t = 0; t < keyed->log.traces.size(); ++t)
        for (std::size_t e = 0; e < keyed->log.traces[t].events.size(); ++e)
          if (keyed->types[t][e].empty() && !keyed->missing[t][e]) text.insert(keyed->log.traces[t].events[e].activity);
      // An object column keeps a valueless value's None: one object, equal
      // to itself (a float64 or str column holds NaN there).
      std::string none = "None";
      while (text.contains(none)) none += '\x1f';
      const bool object_column = keyed->column && *keyed->column == minera::DataFrameColumnType::kObject;
      const auto holds_none = [&](std::size_t t, std::size_t e) {
        if (!object_column) return false;
        const auto cell = minera::legacy_declare_cell(shape.traces[t].events[e], key);
        return cell.state == minera::LegacyDeclareCell::State::kValue &&
               cell.value.kind == minera::python::Scalar::Kind::kNone;
      };
      for (std::size_t t = 0; t < keyed->log.traces.size(); ++t)
        for (std::size_t e = 0; e < keyed->log.traces[t].events.size(); ++e) {
          auto& activity = keyed->log.traces[t].events[e].activity;
          if (keyed->missing[t][e] && holds_none(t, e)) {
            activity = none;
          } else if (keyed->missing[t][e]) {
            activity = "\x1e" + std::to_string(gaps++);
          } else if (!keyed->types[t][e].empty() && text.contains(activity)) {
            auto& name = renamed[activity];
            if (name.empty()) {
              name = activity + '\x1f';
              while (text.contains(name)) name += '\x1f';
            }
            activity = name;
          }
        }
      auto keyed_options = options;
      keyed_options.activity_key = "concept:name";
      return minera::MinimumSelfDistanceLogDiscovery::apply(keyed->log, keyed_options);
    }
  }
  if (key == "activity") return std::nullopt;
  return minera::MinimumSelfDistanceLogDiscovery::apply(shape, options);
}

// An event of the glued stream without the key: pm4py's KeyError (round JG).
// `paired`: only in a trace of two or more events (Alpha and the heuristics
// miners leave a trace of one out, observed black-box).
void check_xes_stream_key_held(const minera::EventLog& glued, const std::string& key, bool paired = false) {
  // Round JX: the key `activity` names an attribute of that name on an XES
  // upload (xes_upload_lacks_literal_activity).
  if (key == "activity") {
    for (const auto& trace : glued.traces)
      if (!paired || trace.events.size() > 1)
        for (const auto& event : trace.events)
          if (!minera::xes_event_holds_literal_activity(event)) throw std::invalid_argument("KeyError: 'activity'");
    return;
  }
  const auto keyed = legacy_keyed_family(glued, key, true);
  if (!keyed || !keyed->any_absent) return;
  for (const auto& trace : keyed->absent)
    if (!paired || trace.size() > 1)
      for (const bool absent : trace)
        if (absent) throw std::invalid_argument("KeyError: " + minera::detail::frame_python_str_repr(key));
}

void handle_active_source_mining(const httplib::Request& request,
    httplib::Response& response, const std::string& dataset,
    const minera::MineParams& params,
    std::shared_ptr<const minera::ActiveEventSource> source,
    const std::shared_ptr<ActiveMiningTicket>& ticket, const std::string& paired_csv_import_error) {
  auto session = std::make_shared<MinedSession>();
  session->active_source = std::move(source);
  session->dataset = dataset;
  session->mine_named_activity_key = request_names_activity_key(request);
  session->paired_csv_import_error = paired_csv_import_error;
  session->log_ready = session->alpha_log_ready = session->inductive_log_ready = false;
  session->tree_ready = session->graph_ready = session->declare_ready = false;
  session->inductive_options = params.inductive;
  session->token_replay = params.token_replay;
  session->alpha_activity_attribute = params.alpha.activity_attribute;
  session->alpha_case_id_attribute = params.alpha.case_id_attribute;
  session->heuristic_activity_attribute = params.heuristic.activity_attribute;
  session->heuristic_case_id_attribute = params.heuristic.case_id_attribute;
  session->powl_activity_key = params.powl.activity_key;
  session->powl_timestamp_key = params.powl.timestamp_key;
  session->powl_case_id_key = params.powl.case_id_key;
  // A CSV upload's DataFrame and LazyFrame families read format_dataframe's
  // row order (session_selected_view; rounds BM and BN).
  const auto data = [&] {return session_selected_view(*session);};
  // Round HC (observed black-box): pm4py's families on format_dataframe's
  // typed frame read its copies case:concept:name and time:timestamp unless
  // the request names a key (the copy's own name included).
  const auto frame_key = [&](std::string_view control, const std::string& mapped, const char* copy) {
    if (!active_source_supplied(request, control)) return std::string(copy);
    return active_source_field(request, control) == copy ? std::string(copy) : mapped;
  };
  std::map<std::string, std::string> records;
  // Each failed family's exception, for the footprints bundle of an XES
  // frame session (round GR).
  auto& family_failures = session->family_failures;
  std::map<std::string, std::string> options_overrides;
  // A client that disconnected stops the request too, before a family and
  // inside the model decorations.
  const auto disconnected = connection_cancel_hook(request);
  // Inside a family, a cancel-mine (or a newer source request) stops the
  // long searches too (mine_progress.hpp).
  const auto cancelled = mining_cancel_hook(ticket, disconnected);
  const auto run = [&](const std::string& family, std::string_view input_kind, const auto& call) {
    // A canceled or superseded request stops before its next family.
    abort_if_mining_canceled(ticket);
    minera::throw_if_cancelled(disconnected, "mining request was cancelled: the client disconnected");
    mine_progress_stage(mine_family_stage_name(family));
    std::string result = "null", error = "null";
    bool native_returned = false;
    try {result = call(native_returned);}
    catch (const minera::OperationCancelled&) {throw;}
    catch (const minera::HeuristicPandasError& e) {
      family_failures[family] = std::current_exception();
      error = "{\"type\":" + active_source_quote(e.reference_type()) + ",\"message\":" + active_source_quote(e.what()) + '}';
    } catch (const std::exception& e) {
      family_failures[family] = std::current_exception();
      if(family=="heuristic_petri_conversion")minera::record_exact_optional_artifact("conversion",e.what(),true);
      error = "{\"type\":\"native_error\",\"message\":" + active_source_quote(e.what()) + '}';
    }
    records[family] = "{\"attempted\":true,\"executed\":" + std::string(native_returned ? "true" : "false") + ",\"native_result_returned\":" + std::string(native_returned ? "true" : "false") + ",\"native_input_kind\":" + active_source_quote(input_kind) +
        ",\"options\":" + (options_overrides.contains(family) ? options_overrides.at(family) : active_source_family_options_json(params, family)) +
        ",\"result\":" + result + ",\"error\":" + error + '}';
  };
  const auto selected = active_source_shape(session->active_source->selected_kind());
  // An XES upload mined as a frame: the families read read_xes's frame, with
  // its gaps and without the columns no value fills (round FY).
  const bool xes_frame = xes_frame_session(*session);
  run("source_log_preparation", "source_conversion", [&](bool& native_returned) {
    // Shared with active_source (which the session keeps), not copied.
    session->log_view = &session->active_source->checked_log(); session->log_ready = true;
    native_returned = true;
    return minera::serialize_active_source_log_json(session_log(*session));
  });
  run("directly_follows_graph", "log", [&](bool& native_returned) {
    session->graph = minera::discover_directly_follows_graph(require_prepared_log(*session));
    session->graph_ready = true;
    native_returned = true;
    return minera::serialize_inductive_native_dfg_json(session->graph);
  });
  std::optional<minera::PetriNet> alpha;
  std::optional<minera::AlphaPlusDiscoveryResult> alpha_plus;
  run("alpha", selected, [&](bool& native_returned) {
    // Alpha+ converts an XES upload's frame to an event log as pm4py's does (round GA).
    // Round JX: on an XES upload's EventStream the key `activity` names an
    // attribute of that name (check_xes_stream_key_held).
    if (params.alpha.short_loops && params.alpha.activity_attribute == "activity")
      if (const auto glued = xes_stream_keyed_log(*session, params.alpha.activity_attribute))
        check_xes_stream_key_held(*glued, params.alpha.activity_attribute);
    if (params.alpha.short_loops) {
      alpha_plus = xes_frame ? minera::discover_alpha_plus_result_xes_frame(data(), params.alpha)
                             : minera::discover_alpha_plus_result(data(), params.alpha);
      alpha = alpha_plus->net;
    }
    // Round GZ: a typed activity column's labels as pm4py's net shows them
    // (the session's net keeps each value's text for replay).
    std::vector<std::string> alpha_display;
    // Round HC: a CSV upload's frame keyed by a typed or gapped column shows
    // pm4py's net on format_dataframe's typed cells (csv_typed_frame_view);
    // the session's net stays on the texts the log replays (the typed net
    // where they fail).
    std::optional<minera::PetriNet> alpha_typed;
    // The start column the frame's Alpha sorts by (round HC): one of other
    // values than dates reads the typed frame too.
    const std::string alpha_start =
        params.alpha.start_timestamp_attribute.empty() ? "start_timestamp" : params.alpha.start_timestamp_attribute;
    // Round JG: an XES upload's EventStream keyed by a typed attribute.
    if (!params.alpha.short_loops)
      if (const auto glued = xes_stream_keyed_log(*session, params.alpha.activity_attribute)) {
        check_xes_stream_key_held(*glued, params.alpha.activity_attribute, true);
        alpha = minera::discover_petri_net(*glued, params.alpha);
        session->nets.emplace("alpha", *alpha);
        native_returned = true;
        auto shown = *alpha;
        shown.set_activities(xes_stream_alpha_names(*glued, params.alpha.activity_attribute, alpha->activities()));
        return xes_stream_printed_json(minera::workflow_input_petri_json(shown));
      }
    if (!params.alpha.short_loops && !xes_frame)
      if (const auto typed = csv_typed_frame_view_any_key(*session, params.alpha.activity_attribute, &alpha_start, true, true)) {
        auto typed_options = params.alpha;
        typed_options.case_id_attribute =
            frame_key("alpha_case_id_attribute", typed_options.case_id_attribute, "case:concept:name");
        typed_options.timestamp_attribute =
            frame_key("alpha_timestamp_attribute", typed_options.timestamp_attribute, "time:timestamp");
        alpha_typed = minera::discover_petri_net_xes_frame(*typed, typed_options, &alpha_display);
        try {
          alpha = minera::discover_petri_net(data(), params.alpha);
        } catch (const minera::OperationCancelled&) {
          throw;
        } catch (const std::exception&) {
          alpha = *alpha_typed;
        }
      }
    if (!params.alpha.short_loops && !alpha)
      alpha = xes_frame ? minera::discover_petri_net_xes_frame(data(), params.alpha, &alpha_display)
                        : minera::discover_petri_net(data(), params.alpha);
    session->nets.emplace("alpha", *alpha);
    native_returned = true;
    if (alpha_typed) {
      if (!alpha_display.empty()) alpha_typed->set_activities(alpha_display);
      return minera::workflow_input_petri_json(*alpha_typed);
    }
    if (!alpha_plus && !alpha_display.empty()) {
      auto shown = *alpha;
      shown.set_activities(alpha_display);
      return minera::workflow_input_petri_json(shown);
    }
    return alpha_plus ? minera::alpha_plus_result_json(*alpha_plus) : minera::workflow_input_petri_json(*alpha);
  });
  run("alpha_log_preparation", selected, [&](bool& native_returned) {
    session->alpha_log = minera::normalize_alpha_event_log(data(), params.alpha);
    session->alpha_log_ready = true;
    native_returned = true;
    return minera::serialize_active_source_log_json(session->alpha_log);
  });
  std::optional<minera::HeuristicsNet> heuristics;
  run("heuristic", selected, [&](bool& native_returned) {
    // An XES upload's frame converts to an EventLog the way pm4py's does (round FZ).
    // A CSV upload's frame raises Heuristics++'s errors as pm4py's does (round GI).
    if (!xes_frame) minera::tools::check_plus_plus_csv_frame(*session->active_source, params.heuristic);
    // Round JG: an XES upload's EventStream keyed by a typed attribute.
    if (const auto glued = xes_stream_keyed_log(*session, params.heuristic.activity_attribute)) {
      check_xes_stream_key_held(*glued, params.heuristic.activity_attribute, true);
      // Its Petri conversion is a family of its own (petri_conversion_type).
      const minera::DeferHeuristicsConversion deferred(true);
      heuristics = minera::discover_heuristics_net(*glued, params.heuristic);
      native_returned = true;
      return xes_stream_printed_json(minera::workflow_input_heuristics_json(*heuristics));
    }
    const auto* csv_columns = csv_frame_columns(*session);
    // Round HC: Heuristics++ keyed by a typed or gapped column of a CSV
    // upload's frame reads format_dataframe's typed cells as on an XES
    // upload's frame (csv_typed_frame_view).
    // A start column of other values than dates likewise.
    // Round HX: either variant keyed by time:timestamp or a column the frame
    // lacks reads it too (csv_typed_frame_view_any_key).
    auto plus_typed = xes_frame ? std::nullopt : csv_heuristics_typed_view(*session, params.heuristic);
    // Round JW: a CSV upload's stream converts to the log shape's log, whose
    // Heuristics++ keyed by a typed or gapped column mines the frame's net
    // (round HD).
    std::optional<minera::EventTable> stream_frame;
    if (!plus_typed && csv_stream_session(*session)) {
      stream_frame = csv_log_plus_frame(*session, params.heuristic);
      if (stream_frame) plus_typed = minera::EventDataView(*stream_frame);
    }
    auto plus_options = params.heuristic;
    if (plus_typed) {
      plus_options.case_id_attribute =
          frame_key("heuristic_case_id_attribute", plus_options.case_id_attribute, "case:concept:name");
      plus_options.timestamp_attribute =
          frame_key("heuristic_timestamp_attribute", plus_options.timestamp_attribute, "time:timestamp");
    }
    // Round JW: a CSV upload's stream converts to the log shape's log.
    const auto heuristic_data = [&] {
      return csv_stream_session(*session) ? minera::EventDataView(session->active_source->checked_log()) : data();
    };
    heuristics = minera::observe_exact_heuristic_call(data(),params.heuristic,[&]{return xes_frame ? minera::discover_heuristics_net_xes_frame(data(), params.heuristic) : plus_typed ? minera::discover_heuristics_net_xes_frame(*plus_typed, plus_options) : csv_columns ? minera::discover_heuristics_net_csv_frame(data(), params.heuristic, *csv_columns) : minera::discover_heuristics_net(heuristic_data(), params.heuristic);});
    if (plus_typed && !stream_frame) keep_csv_frame_presentation(*session, params.heuristic, *heuristics);
    native_returned = true;
    try{auto bytes=minera::workflow_input_heuristics_json(*heuristics);minera::record_exact_optional_artifact("legacy_heuristics_json",bytes);return bytes;}
    catch(const std::exception& e){minera::record_exact_optional_artifact("legacy_heuristics_json",e.what(),true);throw;}
  });
  if (heuristics) run("heuristic_petri_conversion", "heuristics_net", [&](bool& native_returned) {
    auto net = minera::to_petri_net(*heuristics); minera::record_exact_petri_net(net); session->nets.emplace("heuristic", net);
    // Under pm4py's names, for the routes replaying it (round GF).
    if (auto named = heuristics_reference_replay_net(*heuristics, net)) session->replay_nets.emplace("heuristic", std::move(*named));
    native_returned = true;
    try{auto bytes=minera::workflow_input_petri_json(net);minera::record_exact_optional_artifact("legacy_petri_json",bytes);return bytes;}
    catch(const std::exception& e){minera::record_exact_optional_artifact("legacy_petri_json",e.what(),true);throw;}
  });
  run("inductive", selected, [&](bool& native_returned) {
    std::vector<std::string> tree_display;
    // Round HC: a CSV upload's frame keyed by a typed or gapped column shows
    // pm4py's tree on format_dataframe's typed cells; the session's tree
    // stays on the texts (the typed tree where they fail).
    std::optional<minera::ProcessTree> tree_typed;
    if (!xes_frame)
      if (const auto typed = csv_typed_frame_view_any_key(*session, params.inductive.activity_key, nullptr, true, true)) {
        auto typed_options = params.inductive;
        typed_options.case_id_key = frame_key("inductive_case_id_key", typed_options.case_id_key, "case:concept:name");
        typed_options.timestamp_key = frame_key("inductive_timestamp_key", typed_options.timestamp_key, "time:timestamp");
        tree_typed = minera::discover_process_tree_xes_frame(*typed, typed_options, &tree_display);
        try {
          session->tree = minera::discover_process_tree(data(), params.inductive);
        } catch (const minera::OperationCancelled&) {
          throw;
        } catch (const std::exception&) {
          session->tree = *tree_typed;
        }
      }
    if (!tree_typed)
      session->tree = xes_frame ? minera::discover_process_tree_xes_frame(data(), params.inductive, &tree_display)
                                : minera::discover_process_tree(data(), params.inductive);
    session->tree_ready = true;
    native_returned = true;
    if (tree_typed)
      return minera::serialize_inductive_process_tree_json(
          tree_display.empty() ? *tree_typed : minera::ProcessTree(tree_display, tree_typed->root()));
    // Round GZ: the labels pm4py's Polars frame shows; the session's tree
    // keeps the texts the log replays.
    if (!tree_display.empty())
      return minera::serialize_inductive_process_tree_json(minera::ProcessTree(tree_display, session->tree.root()));
    return minera::serialize_inductive_process_tree_json(session->tree);
  });
  run("inductive_log_preparation", selected, [&](bool& native_returned) {
    session->inductive_log = xes_frame ? minera::prepare_inductive_event_log_xes_frame(data(), params.inductive)
                                       : minera::prepare_inductive_event_log(data(), params.inductive);
    session->inductive_log_ready = true;
    native_returned = true;
    return minera::serialize_active_source_log_json(session->inductive_log);
  });
  if (session->tree_ready) run("inductive_petri_conversion", "process_tree", [&](bool& native_returned) {
    auto net = minera::to_petri_net(session->tree); session->nets.emplace("inductive", net);
    native_returned = true;
    return minera::workflow_input_petri_json(net);
  });
  // pm4py's POWL reads a pandas or Polars frame sorted by case and timestamp
  // (round FV); an event stream stays on the log.
  const bool powl_frame = selected == "dataframe" || selected == "lazyframe";
  run("powl", powl_frame ? selected : std::string("log"), [&](bool& native_returned) {
    session->powl = powl_frame ? (xes_frame ? minera::discover_powl_xes_frame(data(), params.powl)
                                            : minera::discover_powl(data(), params.powl))
                               : minera::discover_powl(require_prepared_log(*session), params.powl);
    native_returned = true;
    return minera::serialize_model_conversion_powl_json(*session->powl);
  });
  if (session->powl) run("powl_petri_conversion", "powl", [&](bool& native_returned) {
    auto net = minera::to_petri_net(*session->powl); session->nets.emplace("powl", net);
    // Under pm4py's names, for the routes replaying it (round GF).
    if (auto named = powl_reference_replay_net(*session->powl, net)) session->replay_nets.emplace("powl", std::move(*named));
    native_returned = true;
    return minera::workflow_input_petri_json(net);
  });
  std::optional<minera::TemporalProfile> temporal;
  run("temporal_profile", selected, [&](bool& native_returned) {
    auto temporal_options = params.temporal_profile;
    mark_frame_index_rows(*session, temporal_options);
    // A CSV upload's frame reads its own start column (round GR); no pair
    // of Polars' reaches the flow time: an empty profile (round GS).
    std::string start_name, timestamp_name;
    const auto verdict = xes_frame ? CsvFrameTpVerdict::kRun
                                   : csv_frame_temporal_start(
                                         *session, session->active_source->selected_kind(), temporal_options,
                                         active_source_supplied(request, "temporal_target_timestamp_attribute") ||
                                             active_source_supplied(request, "temporal_target_start_timestamp_attribute"),
                                         &start_name, &timestamp_name);
    const bool temporal_explicit_start =
        active_source_supplied(request, "temporal_target_timestamp_attribute") ||
        active_source_supplied(request, "temporal_target_start_timestamp_attribute");
    // Round HC: a CSV upload's frame keyed by a typed or gapped column
    // reads format_dataframe's typed cells as on an XES upload's frame; the
    // session's profile stays on the texts (the typed one where they fail).
    // Round JG: an XES upload's EventStream keyed by a typed attribute reads
    // the glued log's legacy objects (a pair with an event without the key
    // raises KeyError; equal objects printed apart name an entry after the
    // first pair of them met).
    if (const auto glued = xes_stream_keyed_log(*session, temporal_options.activity_attribute))
      if (auto legacy = legacy_keyed_family(*glued, temporal_options.activity_attribute, true)) {
        check_xes_stream_temporal_keys(*legacy, temporal_options.activity_attribute, temporal_options);
        auto keyed_options = temporal_options;
        keyed_options.activity_attribute = "concept:name";
        auto profile = minera::discover_temporal_profile_named_start(minera::EventDataView(legacy->log), keyed_options,
                                                                     start_name, timestamp_name);
        minera::name_temporal_pairs_as_met(profile, legacy->log, legacy->printed, keyed_options);
        temporal = profile;
        native_returned = true;
        return xes_stream_printed_json(minera::serialize_active_source_temporal_profile_json(profile));
      }
    const auto tp_typed = !xes_frame && verdict == CsvFrameTpVerdict::kRun
                              ? csv_typed_frame_view_any_key(*session, temporal_options.activity_attribute, nullptr, true)
                              : std::nullopt;
    if (tp_typed) {
      auto typed_options = temporal_options;
      typed_options.case_id_attribute =
          frame_key("temporal_case_id_attribute", typed_options.case_id_attribute, "case:concept:name");
      const auto timestamp_copy = [&](std::string_view first, std::string_view second, const std::string& mapped) {
        if (active_source_supplied(request, first))
          return frame_key(first, mapped, "time:timestamp");
        return frame_key(second, mapped, "time:timestamp");
      };
      typed_options.source_timestamp_attribute =
          timestamp_copy("temporal_source_timestamp_attribute", "temporal_source_completion_timestamp_attribute",
                         typed_options.source_timestamp_attribute);
      typed_options.target_timestamp_attribute =
          timestamp_copy("temporal_target_timestamp_attribute", "temporal_target_start_timestamp_attribute",
                         typed_options.target_timestamp_attribute);
      auto shown = minera::discover_temporal_profile_xes_frame(*tp_typed, typed_options, temporal_explicit_start);
      try {
        temporal = minera::discover_temporal_profile_named_start(data(), temporal_options, start_name, timestamp_name);
      } catch (const minera::OperationCancelled&) {
        throw;
      } catch (const std::exception&) {
        temporal = shown;
      }
      native_returned = true;
      return minera::serialize_active_source_temporal_profile_json(minera::temporal_profile_xes_frame_labels(
          *tp_typed, typed_options, temporal_explicit_start, std::move(shown)));
    }
    temporal = xes_frame ? minera::discover_temporal_profile_xes_frame(data(), temporal_options, temporal_explicit_start)
               : verdict == CsvFrameTpVerdict::kEmpty ? minera::TemporalProfile{}
                                                      : minera::discover_temporal_profile_named_start(
                                                            data(), temporal_options, start_name, timestamp_name);
    native_returned = true;
    // Round GZ: a typed activity column's labels as pm4py's frame shows them.
    if (xes_frame)
      return minera::serialize_active_source_temporal_profile_json(
          minera::temporal_profile_xes_frame_labels(data(), temporal_options, temporal_explicit_start, *temporal));
    return minera::serialize_active_source_temporal_profile_json(*temporal);
  });
  std::optional<minera::TransitionSystem> transition;
  run("transition_system", selected, [&](bool& native_returned) {
    // Round HO: a CSV upload's frame keyed by a typed or gapped column reads
    // format_dataframe's typed cells as on an XES upload's frame.
    const auto& transition_key = params.transition_system.activity_attribute.empty()
                                     ? params.transition_system.activity_key
                                     : params.transition_system.activity_attribute;
    // Round JG: an XES upload's EventStream keyed by a typed attribute.
    if (const auto glued = xes_stream_keyed_log(*session, transition_key)) {
      check_xes_stream_key_held(*glued, transition_key);
      if (const auto keyed = transition_keyed_log(*glued, transition_key, true)) {
        auto options = params.transition_system;
        options.activity_attribute = options.activity_key = "concept:name";
        const auto objects = transition_event_objects(*glued, *keyed, true, transition_key);
        transition = objects ? minera::discover_transition_system(*keyed, options, *objects)
                             : minera::discover_transition_system(*keyed, options);
        native_returned = true;
        return xes_stream_printed_json(minera::serialize_active_source_transition_json(*transition));
      }
    }
    const auto transition_typed = xes_frame ? std::nullopt : csv_typed_frame_view_any_key(*session, transition_key);
    transition = xes_frame ? minera::discover_transition_system_xes_frame(data(), params.transition_system)
                 : transition_typed
                     ? minera::discover_transition_system_xes_frame(*transition_typed, params.transition_system)
                     : minera::discover_transition_system(data(), params.transition_system);
    native_returned = true;
    return minera::serialize_active_source_transition_json(*transition);
  });
  std::optional<minera::LogSkeletonModel> skeleton;
  std::optional<std::vector<minera::LogSkeletonConformance>> skeleton_conformance;
  // pm4py's DataFrame log skeleton and Declare meet an XES frame's cases in
  // case-id order and list their conformance in it (constraint_case_order).
  const auto skeleton_order = [&] {
    return constraint_case_order(*session->active_source, data(),
                                 params.log_skeleton.activity_key, params.log_skeleton.case_id_key);
  };
  run_log_skeleton_families(*session, params, selected, xes_frame, skeleton, skeleton_conformance,
                            [&](const std::string& mapped) {
                              return frame_key("log_skeleton_case_id_key", mapped, "case:concept:name");
                            },
                            run);
  std::optional<std::vector<minera::DeclareConformance>> declare_conformance;
  run_declare_families(*session, params, selected,
                       DeclareFamilySlots{session->declare, session->declare_ready, session->declare_playout_error,
                                          declare_conformance},
                       run);
  std::optional<minera::MinimumSelfDistances> distances;
  run("minimum_self_distance", params.minimum_self_distance.variant == minera::MinimumSelfDistanceVariant::kLog ? "log" : params.minimum_self_distance.variant == minera::MinimumSelfDistanceVariant::kPandas ? "dataframe" : "lazyframe", [&](bool& native_returned) {
    // Explicit variant dispatch is the public contract for this family.
    if (auto shaped = xes_shape_minimum_self_distances(*session, params.minimum_self_distance)) {
      distances = std::move(shaped);
      native_returned = true;
      return xes_stream_printed_json(minera::serialize_active_source_distances_json(*distances));
    } else if (params.minimum_self_distance.variant == minera::MinimumSelfDistanceVariant::kLog)
      distances = minera::MinimumSelfDistanceLogDiscovery::apply(require_prepared_log(*session), params.minimum_self_distance);
    // The DataFrame variants read a CSV upload as the frame (round BN).
    // Round KA (observed black-box): keyed by a typed attribute or column
    // they read the frame as /api/analyze-behavior does (pandas' concat
    // TypeError on the first typed cell, Polars' str() labels and None
    // activity), on every session shape.
    else distances = frame_variant_minimum_self_distances(*session, params.minimum_self_distance, msd_key_is_text_copy(request));
    native_returned = true;
    return minera::serialize_active_source_distances_json(*distances);
  });
  std::optional<minera::CorrelationVariantsAnalysis> correlations;
  if (!params.correlation_variants.empty()) run("correlation", selected, [&](bool& native_returned) {
    correlations = analyze_correlation_variants(data(), params.correlation_variants, params.correlation);
    native_returned = true;
    return minera::serialize_active_source_correlation_json(*correlations);
  });
  std::optional<minera::PerformanceSpectrum> spectrum;
  if (!params.spectrum_activities.empty()) run("performance_spectrum", "selected_native_variant", [&](bool& native_returned) {
    spectrum = discover_selected_performance_spectrum(session_log(*session), params.spectrum_activities,
        params.spectrum, session->active_source.get(), session_frame_table(*session),
        params.spectrum.variant == minera::PerformanceSpectrumVariant::kLazyframe ||
                params.spectrum.variant == minera::PerformanceSpectrumVariant::kLazyframeDisconnected
            ? session_frame_lazy(*session) : nullptr);
    native_returned = true;
    return minera::serialize_active_source_spectrum_json(*spectrum);
  });
  std::optional<minera::BatchDiscovery> batches;
  if (params.batches) run("batches", "selected_native_variant", [&](bool& native_returned) {
    batches = discover_selected_batches(session_log(*session), params.batch_options, session->active_source.get(),
                                        session_indexed_frame_table(*session),
                                        params.batch_options.variant == minera::BatchDiscoveryVariant::kPolars
                                            ? session_indexed_frame_lazy(*session) : nullptr);
    native_returned = true;
    return minera::serialize_active_source_batches_json(*batches);
  });
  std::optional<minera::DfgVariantsAnalysis> dfg_variants;
  if (!params.dfg_statistical_variants.empty() || !params.dfg_causal_variants.empty())
    run("dfg_variants", "log", [&](bool& native_returned) {
      dfg_variants = analyze_dfg_variants(require_prepared_log(*session), params.dfg_statistical_variants,
          params.dfg_causal_variants, dfg_statistics_for_source(params.dfg_statistics, session->active_source.get()),
          session->active_source.get());
      native_returned = true;
      return "{\"representation\":\"analysis_presentation\"}";
    });
  std::optional<minera::IntervalEventOverlapCounts> event_overlap;
  std::optional<minera::CaseOverlapCounts> case_overlap;
  std::optional<minera::ConcurrentActivityOverlapResult> concurrent_overlap;
  if (params.overlap) run("overlap", "log", [&](bool& native_returned) {
    const auto& log = require_prepared_log(*session);
    event_overlap = minera::discover_interval_event_overlap_counts(log, params.overlap_options);
    case_overlap = minera::discover_case_overlap_counts(log, params.overlap_options);
    concurrent_overlap = minera::discover_concurrent_activity_overlap(log, params.overlap_options);
    native_returned = true;
    return "{\"representation\":\"analysis_presentation\"}";
  });
  std::optional<minera::PerformanceMetrics> performance;
  // The pandas frame's order, or the Polars copy's on the lazy shape (nulls
  // first, clamped whole-second durations; round GV).
  std::optional<minera::FrameDfgStartOrder> frame_dfg_order;
  std::optional<minera::ResourceNetwork> resources;
  std::optional<std::vector<minera::DurationStats>> durations;
  std::optional<std::vector<minera::EventuallyFollowsEdge>> eventually;
  std::string eventually_error;
  // Round IP (observed black-box): pm4py.discover_dfg on an XES upload's
  // EventStream glues it back by case:concept:name (xes_stream_cases.hpp:
  // cases in first appearance, events in stream order, ids grouped as dict
  // keys, each NaN its own case) before counting the pairs and the start and
  // end activities. The process map takes those flows where they differ
  // from the session graph's; a glue pm4py refuses (an unnamed trace's
  // KeyError, a missing or typed concept:name) keeps the older map.
  std::optional<std::vector<std::vector<std::string>>> stream_cases;
  if (session->log_ready && session->graph_ready && session->active_source &&
      session->active_source->file().format == "xes" &&
      session->active_source->selected_kind() == minera::EventDataKind::kEventStream) {
    try {
      if (const auto glued = minera::detail::xes_stream_log(require_prepared_log(*session))) {
        std::vector<std::vector<std::string>> cases;
        bool modelled = true;
        for (const auto& members : glued->cases) {
          auto& activities = cases.emplace_back();
          for (const auto at : members) {
            const auto cell = minera::detail::xes_stream_event_cell(glued->rows[at], "concept:name");
            if (cell.state != minera::LegacyDeclareCell::State::kValue ||
                cell.value.kind != minera::python::Scalar::Kind::kText) {
              modelled = false;
              break;
            }
            activities.push_back(cell.value.text);
          }
          if (!modelled) break;
        }
        if (modelled) {
          const auto& graph = require_graph(*session);
          std::vector<std::vector<std::string_view>> views;
          for (const auto& activities : cases) views.emplace_back(activities.begin(), activities.end());
          const auto glued_graph = graph.with_flow_from(views);
          bool same = glued_graph.edges().size() == graph.edges().size();
          for (const auto& edge : glued_graph.edges())
            same = same && graph.edge_count(graph.activities()[edge.source], graph.activities()[edge.target]) == edge.count;
          for (const auto& name : graph.activities())
            same = same && glued_graph.start_activity_count(name) == graph.start_activity_count(name) &&
                   glued_graph.end_activity_count(name) == graph.end_activity_count(name);
          if (!same) stream_cases = std::move(cases);
        }
      }
    } catch (const std::exception&) {
    }
  }
  const auto stream_flow = [&](const minera::DirectlyFollowsGraph& graph) {
    std::vector<std::vector<std::string_view>> views;
    for (const auto& activities : *stream_cases) views.emplace_back(activities.begin(), activities.end());
    return graph.with_flow_from(views);
  };
  run("log_statistics_preparation", "log", [&](bool& native_returned) {
    const auto& log = require_prepared_log(*session);
    const auto stream_graph = stream_cases ? std::optional<minera::DirectlyFollowsGraph>(stream_flow(require_graph(*session)))
                                           : std::nullopt;
    const auto& graph = stream_graph ? *stream_graph : require_graph(*session);
    // pm4py's frame DFG reads an upload's start_timestamp column (round GU).
    frame_dfg_order = session_frame_dfg_order(session->active_source.get(), log);
    if (frame_dfg_order)
      performance = minera::compute_performance_metrics(log, minera::frame_dfg_graph(graph, log, *frame_dfg_order),
                                                        true, &*frame_dfg_order);
    else
      performance = minera::compute_performance_metrics(log, graph, dataframe_performance_source(session->active_source.get()));
    // Round IP (observed black-box): pm4py.discover_performance_dfg on an XES
    // upload's EventStream runs the log variant over it, each "trace" an
    // event (a dict): t[0] raises KeyError: 0 at the first event with two or
    // more attributes (the start activities at any non-empty one). The edges
    // stay untimed with that error, as a start column of no dates leaves them.
    if (session->active_source && session->active_source->file().format == "xes" &&
        session->active_source->selected_kind() == minera::EventDataKind::kEventStream) {
      const auto& stream = session->active_source->checked_stream();
      if (std::any_of(stream.events.begin(), stream.events.end(),
                      [](const minera::EventRecord& event) { return !event.fields.empty(); })) {
        performance->edges_error = "KeyError: 0";
        for (auto& edge : performance->edges) edge.stats = minera::DurationStats{};
      }
    }
    resources = minera::discover_resource_network(log);
    durations = minera::compute_variant_durations(log, graph);
    // pm4py's eventually-follows graph on the upload's frame, as /api/mine's
    // default shape reads it (rounds GW, GX); its errors leave it empty.
    if (auto frame_eventually = frame_eventually_follows(session->active_source.get(), log, graph,
                                                         params.eventually_follows)) {
      eventually = std::move(frame_eventually->edges);
      eventually_error = std::move(frame_eventually->error);
    } else {
      eventually = minera::discover_eventually_follows(log, graph, params.eventually_follows);
    }
    // These remain established presentation metrics, not complete raw native
    // snapshots. The full source is independently available in active_source.
    native_returned = true;
    return "{\"representation\":\"analysis_presentation\"}";
  });
  const auto net = [&](const std::string& name) -> const minera::PetriNet* {
    const auto found = session->nets.find(name); return found == session->nets.end() ? nullptr : &found->second;
  };
  std::optional<minera::ModelDecoration> alpha_decoration, inductive_decoration, heuristic_decoration, powl_decoration;
  for (const auto& [name, petri] : session->nets) run(name + "_decoration", "model_prepared_log", [&](bool& native_returned) {
    if (name == "alpha") alpha_decoration = minera::decorate_model(cached_model_log(*session, name), petri, "concept:name", "time:timestamp", cancelled);
    else if (name == "inductive") inductive_decoration = minera::decorate_model(cached_model_log(*session, name), petri, "concept:name", "time:timestamp", cancelled);
    // The heuristics and POWL nets replay under pm4py's names (round GF).
    else if (name == "heuristic") {
      std::optional<std::vector<std::vector<std::size_t>>> outgoing;
      const auto& replay = session_replay_net(*session, name, petri, &outgoing);
      heuristic_decoration = minera::detail::decorate_model(require_prepared_log(*session), replay, params.heuristic.activity_attribute, params.heuristic.timestamp_attribute, cancelled, outgoing);
    } else {
      const auto projected = project_powl_activity(require_prepared_log(*session), params.powl.activity_key, params.powl.timestamp_key, params.powl.case_id_key);
      std::optional<std::vector<std::vector<std::size_t>>> outgoing;
      const auto& replay = session_replay_net(*session, name, petri, &outgoing);
      powl_decoration = minera::detail::decorate_model(projected, replay, params.powl.activity_key, params.powl.timestamp_key, cancelled, outgoing);
    }
    native_returned = true;
    return "{\"representation\":\"analysis_presentation\"}";
  });
  std::optional<minera::FootprintsAnalysis> footprints;
  // The XES frame session's label of a missing activity (round GP, below).
  std::optional<std::string> footprints_missing_label;
  run("footprints", "selected_native_variants", [&](bool& native_returned) {
    if (!xes_frame) {
      if (!session->alpha_log_ready || !session->tree_ready || !session->powl ||
          !net("inductive") || !net("alpha") || !net("heuristic") || !net("powl"))
        throw std::invalid_argument("requested footprint bundle requires successfully discovered source models");
      footprints = analyze_footprints(require_prepared_log(*session), require_graph(*session), session_alpha_log(*session),
          session->tree, *session->powl, *net("inductive"), *net("alpha"), *net("heuristic"), *net("powl"), params.footprints,
          session->active_source.get());
      native_returned = true;
      return "{\"representation\":\"analysis_presentation\"}";
    }
    // On an XES frame session the bundle reads only the models its
    // selection names, as /api/discover-graph does (round GQ; round GD
    // there): a default variant whose model the session lacks is left out.
    auto options = params.footprints;
    const bool explicit_variants = active_source_supplied(request, "footprints_discovery_variants");
    throw_frame_footprints_model_failure(*session, options, explicit_variants);
    if (!explicit_variants) {
      if (!session->tree_ready) options.discovery_variants.erase("process_tree");
      if (!session->powl) options.discovery_variants.erase("powl");
    }
    // pm4py converts an XES session's frame to an EventLog (round GP): a
    // missing activity is one more activity (NaN, Polars None), the traces
    // without a case id one trace.
    footprints_missing_label = session->active_source->selected_kind() == minera::EventDataKind::kLazyEventTable ? "None" : "nan";
    footprints = analyze_footprints_models(require_prepared_log(*session), require_graph(*session),
        session->alpha_log_ready ? &session_alpha_log(*session) : nullptr, session->tree_ready ? &session->tree : nullptr,
        session->powl ? &*session->powl : nullptr, net("inductive"), net("alpha"), net("heuristic"), net("powl"), options,
        session->active_source.get(), nullptr, footprints_missing_label ? &*footprints_missing_label : nullptr);
    native_returned = true;
    return "{\"representation\":\"analysis_presentation\"}";
  });
  std::string analysis = "null", presentation_error = "null";
  if (session->log_ready && session->graph_ready) {
    try {
      auto& graph = session->graph;
      for (const auto& [name, petri] : session->nets) { (void)name; for (const auto& label : petri.activities()) graph.ensure_activity(label); }
      if (session->tree_ready) for (const auto& label : session->tree.activities()) graph.ensure_activity(label);
      if (heuristics) for (const auto& label : heuristics->activities) graph.ensure_activity(label);
      if (session->powl) register_powl_labels(graph, *session->powl);
      // The footprints' label of a missing activity (round GQ, as
      // /api/discover-graph registers it).
      if (footprints && footprints_missing_label) {
        bool missing = false, labelled = false;
        for (const auto& trace : session->active_source->checked_log().traces)
          for (const auto& event : trace.events)
            (!event.has_activity() || event.activity_state == minera::FirstClassAttributeState::kNull ||
                     (event.activity_attribute && event.activity_attribute->is_null)
                 ? missing
                 : labelled) = true;
        if (missing && labelled) graph.ensure_activity(*footprints_missing_label);
      }
      // A custom key's labels (rounds GR, HQ).
      if (footprints && footprints_custom_keys(params.footprints)) register_footprints_activities(graph, *footprints);
      if (temporal) for (const auto& entry : temporal->entries) {graph.ensure_activity(entry.source); graph.ensure_activity(entry.target);}
      if (transition) {
        for (const auto& item : transition->transitions())
          if (const auto shown = minera::transition_activity_shown(item.label)) graph.ensure_activity(*shown);
        // A window names a state by its own objects (round HO).
        for (const auto& state : transition->states())
          for (const auto& activity : state.payload)
            if (const auto shown = minera::transition_activity_shown(activity)) graph.ensure_activity(*shown);
      }
      if (distances) for (const auto& item : *distances) {if (!item.activity_is_null) graph.ensure_activity(item.activity); for (const auto& witness : item.witnesses) graph.ensure_activity(witness);}
      if (correlations) minera::register_correlation_activities(graph, *correlations);
      if (session->declare_ready) for (const auto& [name, rules] : session->declare.rules) { (void)name; for (const auto& rule : rules) {graph.ensure_activity(rule.first); if (rule.binary) graph.ensure_activity(rule.second);} }
      // A keyed log skeleton's labels, as the default shape registers them
      // (round GY: a custom key failed the whole mine's presentation); a
      // Polars frame's missing activity has no graph id.
      if (skeleton) {
        const auto label = [&](const std::string& activity) {
          if (activity != minera::kLogSkeletonNullActivity) graph.ensure_activity(activity);
        };
        for (const auto* relation : {&skeleton->equivalence, &skeleton->always_after, &skeleton->always_before,
                                     &skeleton->never_together, &skeleton->directly_follows})
          for (const auto& pair : *relation) {label(pair.source); label(pair.target);}
        for (const auto& [activity, counts] : skeleton->activ_freq) {(void)counts; label(activity);}
      }
      std::vector<minera::ModelConformance> conformance;
      for (const auto& [name, petri] : session->nets) run(name + "_conformance", "model_prepared_log", [&](bool& native_returned) {
        std::optional<minera::EventLog> projected_powl;
        if (name == "powl") projected_powl = project_powl_activity(require_prepared_log(*session), params.powl.activity_key, params.powl.timestamp_key, params.powl.case_id_key);
        // pm4py replays an XES session's frame with every model's net (round
        // GD, below), so the replay needs no prepared log of the model; the
        // footprints still read it (pm4py's frame footprints sort by time).
        const bool model_log_ready = name == "alpha" ? session->alpha_log_ready
            : name == "inductive" ? session->inductive_log_ready : true;
        const auto& log = projected_powl ? *projected_powl
            : xes_frame && !model_log_ready ? require_prepared_log(*session) : cached_model_log(*session, name);
        auto options = params.token_replay;
        if (!params.token_replay_activity_attribute_supplied)
          options.activity_attribute = name == "alpha" ? params.alpha.activity_attribute : name == "inductive" ? params.inductive.activity_key : name == "heuristic" ? params.heuristic.activity_attribute : params.powl.activity_key;
        options = minera::tools::default_replay_input_options(log, std::move(options), params.token_replay_activity_attribute_supplied);
        // pm4py replays an XES session's frame (round GC): its missing columns raise.
        if (xes_frame) minera::detail::check_xes_frame_replay_columns(data(), options.case_id_attribute, options.activity_attribute);
        options_overrides[name + "_conformance"] = active_source_token_replay_options_json(options);
        options.cancelled = cancelled;
        // The frame's own cases and rows (round GD; xes_frame_token_replay.hpp).
        std::optional<minera::detail::XesFrameReplayLog> frame_log;
        if (xes_frame && name != "heuristic") {
          if (name == "alpha") minera::detail::check_alpha_null_transition_names(petri, data().kind() == minera::EventDataKind::kLazyEventTable);
          frame_log = minera::detail::xes_frame_replay_log(data(), options.case_id_attribute, options.activity_attribute);
        }
        if (xes_frame && name == "heuristic") {
          if (heuristics) minera::detail::check_heuristics_null_transition_names(*heuristics, petri);
          frame_log = minera::detail::xes_frame_replay_log(data(), options.case_id_attribute, options.activity_attribute);
        }
        // pm4py breaks routing ties by the place names of its heuristics and
        // POWL nets and picks a None label's silent transition by their
        // transition names; on the POWL net (p_N, <kind>_N) its silent path
        // search follows the arcs in the order the converter made them
        // (rounds GD and GE), whatever the session's shape (round GF).
        const auto& replay_petri = session_replay_net(*session, name, petri, options);
        const auto& replayed = frame_log ? frame_log->log : log;
        const auto reachability = minera::final_marking_reachability(petri, cancelled);
        // A missing label fires a silent transition: Polars' None (pm4py's
        // match of a null activity), and NaN on Alpha's net, whose only
        // silent transition is the missing label's own (the frame's object).
        auto token_replay = frame_log && (frame_log->polars || name == "alpha")
            ? minera::detail::check_conformance_null_silent(replayed, replay_petri, options)
            : minera::check_conformance(replayed, replay_petri, options);
        auto footprints_check =
            name == "inductive" && session->tree_ready ? minera::detail::check_footprints(log, session->tree, petri, cancelled)
            : name == "powl" && session->powl          ? minera::detail::check_footprints(log, *session->powl, petri, cancelled)
                                                       : minera::check_footprints(log, petri, {}, cancelled);
        conformance.push_back({name, true, std::move(token_replay), std::move(footprints_check), std::nullopt});
        // pm4py lists the frame's cases in the case-id order of the replayed
        // log (the model's own case key; see session_case_order); the frame
        // replay's cases are already in its order.
        if (!frame_log)
          minera::order_trace_diagnostics(conformance.back().token_replay,
              session_case_order(session->active_source.get(), log));
        minera::set_model_soundness(conformance.back(), reachability);
        native_returned = true;
        return "{\"representation\":\"analysis_presentation\"}";
      });
      // The presentation's one result per trace of the session log where the
      // frame's cases count otherwise (NaN case ids, round HT); the family
      // above kept pm4py's list.
      if (declare_conformance && session->declare_ready &&
          declare_conformance->size() != session_log(*session).traces.size()) {
        try {
          declare_conformance = minera::check_declare_conformance(session_log(*session), session->declare,
                                                                  params.declare_conformance_options);
        } catch (const minera::OperationCancelled&) {
          throw;
        } catch (const std::exception&) {
          declare_conformance.reset();
        }
      }
      const auto constraint_order = skeleton_order();
      const minera::AnalysisConstraintCaseOrder constraint_list_order(
          constraint_order ? &*constraint_order : nullptr);
      analysis = minera::analysis_json(dataset, session_log(*session),
          frame_dfg_order ? minera::frame_dfg_graph(graph, require_prepared_log(*session), *frame_dfg_order)
          : stream_cases  ? stream_flow(graph)
                          : graph,
          session->tree_ready ? &session->tree : nullptr, net("alpha"), heuristics ? &*heuristics : nullptr,
          &conformance, performance ? &*performance : nullptr, resources ? &*resources : nullptr,
          durations ? &*durations : nullptr, eventually ? &*eventually : nullptr,
          nullptr, alpha_decoration ? &*alpha_decoration : nullptr, spectrum ? &*spectrum : nullptr,
          net("inductive"), inductive_decoration ? &*inductive_decoration : nullptr,
          net("heuristic"), heuristic_decoration ? &*heuristic_decoration : nullptr,
          temporal ? &*temporal : nullptr, distances ? &*distances : nullptr, transition ? &*transition : nullptr,
          session->powl ? &*session->powl : nullptr, net("powl"), powl_decoration ? &*powl_decoration : nullptr,
          skeleton ? &*skeleton : nullptr, skeleton_conformance ? &*skeleton_conformance : nullptr,
          session->declare_ready ? &session->declare : nullptr, declare_conformance ? &*declare_conformance : nullptr,
          footprints ? &*footprints : nullptr, dfg_variants ? &*dfg_variants : nullptr, correlations ? &*correlations : nullptr,
          batches ? &*batches : nullptr,
          nullptr, nullptr, false, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
          nullptr, 0, nullptr, nullptr,
          event_overlap ? &*event_overlap : nullptr, case_overlap ? &*case_overlap : nullptr,
          concurrent_overlap ? &*concurrent_overlap : nullptr, nullptr, params.minimum_self_distance.variant);
      const auto end = analysis.find_last_not_of(" \t\r\n");
      analysis = analysis.substr(0, end) + ",\"source_id\":" + active_source_quote(std::to_string(session->query_source_id)) +
                 (eventually_error.empty() ? std::string{} : ",\"eventually_follows_error\":" + active_source_quote(eventually_error)) + '}';
    } catch (const std::exception& error) {analysis = "null"; presentation_error = "{\"type\":\"presentation_error\",\"message\":" + active_source_quote(error.what()) + '}';}
  }
  std::string records_json = "{";
  for (const auto& [name, record] : records) {if (records_json.size() != 1) records_json += ','; records_json += active_source_quote(name) + ':' + record;}
  records_json += '}';
  std::string fields = "{";
  for (const auto& [name, field] : request.files) {if (name == "log") continue; if (fields.size() != 1) fields += ','; fields += active_source_quote(name) + ':' + active_source_quote(field.content);}
  for (const auto& [name, field] : request.params) {if (fields.size() != 1) fields += ','; fields += active_source_quote(name) + ':' + active_source_quote(field);}
  fields += '}';
  const auto body = active_source_safe_json("{\"family\":\"ACTIVE_SOURCE_MINING\",\"source_id\":" + active_source_quote(std::to_string(session->query_source_id)) +
      ",\"active_source\":" + active_source_snapshot_json(*session, false) + ",\"analysis\":" + analysis +
      ",\"family_results\":" + records_json + ",\"submitted_controls\":" + fields +
      ",\"inductive_options\":" + minera::serialize_inductive_options_json(params.inductive) +
      (params.filter.sampling ? ",\"sampling\":" + minera::sampling_options_json(*params.filter.sampling) : std::string{}) +
      ",\"error\":" + presentation_error + '}');
  publish_active_mining(ticket, session);
  response.set_content(body, "application/json");
}
