// POST /api/filter-count: how many cases and events of the open log the filters
// of the form would keep, without mining them (round LM-C233). The Filters
// panel asks it while a filter is being set: "Reopened at least twice" was
// applied and mined to learn that no case is left. The request carries the
// filter fields of /api/mine as they would be sent there; they are read on the
// log as it was opened, before any filter.
// Included by minera_server.cpp after step_times_route.hpp.

// Filters that take events off or cut cases need a copy of the log; above this
// many events none is made for a count, and the answer says so.
constexpr std::size_t kFilterCountCopyLimit = 600'000;

// Whether the filters decide each case from its own events alone: tests of
// whole cases, beside events taken off or read under other names. Such a count
// needs a copy of a few cases at a time only, however big the log is.
bool filters_case_by_case(minera::LogFilterOptions rest) {
  // Round LM-C348: a column that looks at the other cases needs all of them at once.
  if (std::any_of(rest.own_columns.begin(), rest.own_columns.end(), [](const auto& column) { return minera::looks_at_other_cases(column); })) return false;
  if (rest.time_mode == minera::TimeFilterMode::events) {
    rest.time_from.clear();
    rest.time_to.clear();
  }
  rest.keep_activities.clear();
  rest.remove_activities.clear();
  rest.keep_resources.clear();
  rest.remove_resources.clear();
  rest.keep_lifecycles.clear();
  rest.remove_lifecycles.clear();
  rest.activity_with_lifecycle = false;
  rest.rename_activities.clear();
  rest.rename_resources.clear();
  rest.rename_values.clear();
  rest.own_columns.clear();
  rest.step_conditions.clear();
  return !rest.any() || minera::whole_case_filter(rest);
}

// {"counted":true,"cases":..,"events":..,"total_cases":..,"total_events":..,
//  "conditions":[cases that meet it by itself, for each condition in turn],
//  "step_conditions":[events that stay by it alone, likewise]}
// or {"counted":false,...} where the answer would take a copy that is too large.
void handle_filter_count(const httplib::Request& request, httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = open_log_locked(); }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no mined log; mine a log first"), "application/json");
      return;
    }
    const auto params = minera::parse_mine_params(
        [&](std::string_view name) { return form_field(request, std::string(name)); },
        [&](std::string_view name) { return request.has_file(std::string(name)); });
    const auto source = session->import_source;
    const auto* log = source ? source->checked_log_if_available() : nullptr;
    if (!log) {
      response.set_content("{\"counted\":false}", "application/json");
      return;
    }
    const auto& traces = log->traces;
    std::size_t total_events = 0;
    for (const auto& trace : traces) total_events += trace.events.size();
    const std::string totals = ",\"total_cases\":" + std::to_string(traces.size()) + ",\"total_events\":" + std::to_string(total_events);
    const auto cancelled = connection_cancel_hook(request);
    const auto poll = [&] { minera::throw_if_cancelled(cancelled, "the count was cancelled: the client disconnected"); };

    const auto wanted = minera::with_columns_found(*log, params.filter);
    const bool composed = (params.segment_enabled && params.segment) || (params.path_enabled && params.path) ||
                          (params.ltl_enabled && params.ltl);
    // The conditions name steps and values as they read after the renames, and the reader's own columns.
    const bool renamed = wanted.activity_with_lifecycle || !wanted.rename_activities.empty() ||
                         !wanted.rename_resources.empty() || !wanted.rename_values.empty() ||
                         !wanted.own_columns.empty();
    const auto test = composed || renamed ? std::function<bool(const minera::Trace&)>{} : minera::whole_case_filter(wanted);
    std::vector<char> kept(traces.size(), 1);
    std::size_t cases = 0, events = 0;
    bool counted = true;
    const bool any = wanted.any() || composed;
    if (test) {
      minera::detail::in_parallel_parts(traces.size(), 1024, [&](std::size_t begin, std::size_t end) {
        for (std::size_t t = begin; t < end; ++t) kept[t] = test(traces[t]);
      });
    }
    if (!any || test || (!composed && minera::narrow_to_variant_pass(*log, wanted, kept))) {
      for (std::size_t t = 0; t < traces.size(); ++t)
        if (kept[t]) {
          ++cases;
          events += traces[t].events.size();
        }
    } else if (!composed && filters_case_by_case(wanted)) {
      constexpr std::size_t kCasesAtOnce = 4096;
      std::atomic<std::size_t> left_cases{0}, left_events{0};
      minera::detail::in_parallel_parts(traces.size(), kCasesAtOnce, [&](std::size_t begin, std::size_t end) {
        for (std::size_t from = begin; from < end; from += kCasesAtOnce) {
          minera::EventLog some;
          some.traces.assign(traces.begin() + static_cast<std::ptrdiff_t>(from),
                             traces.begin() + static_cast<std::ptrdiff_t>(std::min(end, from + kCasesAtOnce)));
          const auto left = minera::filter_event_log(std::move(some), wanted);
          left_cases += left.traces.size();
          std::size_t held = 0;
          for (const auto& trace : left.traces) held += trace.events.size();
          left_events += held;
        }
      });
      cases = left_cases;
      events = left_events;
    } else if (total_events > kFilterCountCopyLimit) {
      counted = false;
    } else {
      poll();
      const auto left = requested_filters_applied(minera::EventLog(*log), params, wanted,
                                                  active_source_field(request, "match_shown_values") == "true");
      cases = left.traces.size();
      for (const auto& trace : left.traces) events += trace.events.size();
    }
    poll();

    // Each condition by itself, so that the one that leaves nothing is seen.
    std::string alone, steps_alone;
    if ((!wanted.case_conditions.empty() || !wanted.step_conditions.empty()) && (!renamed || total_events <= kFilterCountCopyLimit)) {
      std::optional<minera::EventLog> under_new_names;
      if (renamed) {
        minera::LogFilterOptions names;
        names.activity_with_lifecycle = wanted.activity_with_lifecycle;
        names.rename_activities = wanted.rename_activities;
        names.rename_resources = wanted.rename_resources;
        names.rename_values = wanted.rename_values;
        names.own_columns = wanted.own_columns;
        under_new_names = minera::filter_event_log(*log, names);
      }
      const auto& read = under_new_names ? under_new_names->traces : traces;
      for (const auto& group : wanted.case_conditions)
        for (const auto& condition : group) {
          const auto meets = minera::case_condition_test(condition);
          std::atomic<std::size_t> met{0};
          minera::detail::in_parallel_parts(read.size(), 1024, [&](std::size_t begin, std::size_t end) {
            std::size_t part = 0;
            for (std::size_t t = begin; t < end; ++t) part += meets(read[t]) ? 1 : 0;
            met += part;
          });
          poll();
          alone += (alone.empty() ? "" : ",") + std::to_string(met.load());
        }
      if (!wanted.step_conditions.empty()) {
        for (const auto met : minera::events_meeting(under_new_names ? *under_new_names : *log, wanted.step_conditions))
          steps_alone += (steps_alone.empty() ? "" : ",") + std::to_string(met);
        poll();
      }
    }
    std::string body = counted ? "{\"counted\":true,\"cases\":" + std::to_string(cases) + ",\"events\":" + std::to_string(events)
                               : std::string("{\"counted\":false");
    response.set_content(body + totals + ",\"conditions\":[" + alone + "],\"step_conditions\":[" + steps_alone + "]}", "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
