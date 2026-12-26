// GET /api/step-times?source_id=&measure=next|every&zeta=: the typical time
// between every two steps of the open log's cases, and how many cases are
// unusual there (minera::measure_step_times). With list=csv the unusual times
// themselves, one row for each case and pair of steps: the one furthest off.
// Round OM: the Behavior view had this out of the temporal profile and its
// conformance (/api/analyze-behavior), which name every single deviation.
// Included by minera_server.cpp after traces_route.hpp.

// A number in its shortest form.
void append_shortest(std::string& out, double value) {
  char digits[32];
  out.append(digits, std::to_chars(digits, digits + sizeof digits, value).ptr);
}

void append_csv_cell(std::string& out, std::string_view text) {
  if (text.find_first_of(",\"\r\n") == std::string_view::npos) {
    out += text;
    return;
  }
  out += '"';
  for (const char letter : text) {
    if (letter == '"') out += '"';
    out += letter;
  }
  out += '"';
}

std::string step_time_case_name(const minera::EventLog& log, std::size_t index) {
  const auto& trace = log.traces.at(index);
  return trace.case_id.empty() ? "case " + std::to_string(index + 1) : trace.case_id;
}

// {"activities":[name],"pairs":[[source, target, times, mean, deviation, cases
// longer, cases shorter, case furthest off, its time]]}: the last four only
// where some case is unusual.
std::string step_times_json(const minera::StepTimes& times, const minera::EventLog& log) {
  std::string out = "\"case_count\":" + std::to_string(times.cases) + ",\"unusual_case_count\":" + std::to_string(times.unusual_cases) +
                    ",\"events_left_out\":" + std::to_string(times.events_left_out) +
                    ",\"steps_repeat\":" + (times.steps_repeat ? "true" : "false") + ",\"activities\":[";
  for (std::size_t at = 0; at < times.activities.size(); ++at) {
    if (at) out += ',';
    out += active_source_quote(times.activities[at]);
  }
  out += "],\"pairs\":[";
  bool first = true;
  for (const auto& pair : times.pairs) {
    out += first ? "\n[" : ",\n[";
    first = false;
    out += std::to_string(pair.source) + ',' + std::to_string(pair.target) + ',' + std::to_string(pair.count) + ',';
    append_shortest(out, pair.mean_seconds);
    out += ',';
    append_shortest(out, pair.standard_deviation_seconds);
    if (pair.longer_cases || pair.shorter_cases) {
      out += ',' + std::to_string(pair.longer_cases) + ',' + std::to_string(pair.shorter_cases) + ',' +
             active_source_quote(step_time_case_name(log, pair.furthest_case)) + ',';
      append_shortest(out, pair.furthest_seconds);
    }
    out += ']';
  }
  out += "\n]";
  return out;
}

std::string unusual_step_times_csv(const minera::StepTimes& times, const std::vector<minera::UnusualStepTime>& unusual,
                                   const minera::EventLog& log) {
  std::string out = "case,from,to,time_seconds,typical_seconds,standard_deviation_seconds,standard_deviations_away\n";
  // What the rows of a pair have in common.
  std::vector<std::pair<std::string, std::string>> around(times.pairs.size());
  for (const auto& one : unusual) {
    const auto& pair = times.pairs.at(one.pair);
    auto& [names, typical] = around[one.pair];
    if (names.empty()) {
      names = ",";
      append_csv_cell(names, times.activities[pair.source]);
      names += ',';
      append_csv_cell(names, times.activities[pair.target]);
      names += ',';
      typical = ",";
      append_shortest(typical, pair.mean_seconds);
      typical += ',';
      append_shortest(typical, pair.standard_deviation_seconds);
      typical += ',';
    }
    append_csv_cell(out, step_time_case_name(log, one.case_index));
    out += names;
    append_shortest(out, one.seconds);
    out += typical;
    append_shortest(out, (one.seconds - pair.mean_seconds) / pair.standard_deviation_seconds);
    out += '\n';
  }
  return out;
}

void handle_step_times(const httplib::Request& request, httplib::Response& response) {
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "source_id" && key != "measure" && key != "zeta" && key != "list")
        throw std::invalid_argument("unknown step times parameter: " + key);
    }
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = open_log_locked(); }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no mined log; mine a log first"), "application/json");
      return;
    }
    const auto source_id = std::to_string(session->query_source_id);
    if (!request.has_param("source_id") || request.get_param_value("source_id") != source_id) {
      response.status = 409;
      response.set_content(error_json("the source log changed; measure its steps again"), "application/json");
      return;
    }
    minera::StepTimeOptions options;
    const std::string measure = request.has_param("measure") ? request.get_param_value("measure") : "next";
    if (measure != "next" && measure != "every") throw std::invalid_argument("measure must be next or every");
    if (measure == "every") options.measure = minera::StepTimeMeasure::kEvery;
    if (request.has_param("zeta")) {
      const auto text = request.get_param_value("zeta");
      const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), options.zeta);
      if (error != std::errc() || end != text.data() + text.size() || !std::isfinite(options.zeta) || options.zeta <= 0.0)
        throw std::invalid_argument("zeta must be a number above 0");
    }
    const bool list = request.has_param("list");
    if (list && request.get_param_value("list") != "csv") throw std::invalid_argument("list must be csv");
    options.cancelled = connection_cancel_hook(request);
    const auto& log = require_prepared_log(*session);
    std::vector<minera::UnusualStepTime> unusual;
    const auto times = minera::measure_step_times(log, options, list ? &unusual : nullptr);
    if (list) {
      response.set_content(unusual_step_times_csv(times, unusual, log), "text/csv; charset=utf-8");
      return;
    }
    std::string body = "{\"family\":\"STEP_TIMES\",\"source_id\":" + active_source_quote(source_id) + ",\"measure\":\"" + measure +
                       "\",\"zeta\":";
    append_shortest(body, options.zeta);
    body += ',' + step_times_json(times, log) + '}';
    deliver_large_json(request, response, std::move(body));
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
