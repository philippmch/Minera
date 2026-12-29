// GET /api/waiting-work?source_id=[&moment=<seconds since 1970>][&skip=&limit=]:
// how many cases of the open log waited between two steps over time, and the
// ones waiting at a moment (the busiest one, where none is named), the longest
// waiting first (minera::find_waiting_work). With list=csv every wait as a
// table. What was found is kept with the session, so that another moment takes
// no new pass over the log.
// Round PN: the page had every wait of the log out of /api/interval-tree.
// Included by minera_server.cpp after step_times_route.hpp.

void append_moment(std::string& out, std::int64_t microseconds) {
  if (microseconds < 0) {
    out += '-';
    microseconds = -microseconds;
  }
  const auto rest = std::to_string(1'000'000 + microseconds % 1'000'000);
  out += std::to_string(microseconds / 1'000'000) + '.' + rest.substr(1);
}

std::string waiting_work_json(const minera::WaitingWork& work, const minera::EventLog& log, std::int64_t moment, std::size_t skip,
                              std::size_t limit) {
  constexpr std::size_t kHandOffs = 50;
  std::string out = "\"wait_count\":" + std::to_string(work.waits) + ",\"events_left_out\":" + std::to_string(work.events_left_out) +
                    ",\"from\":";
  append_moment(out, work.first);
  out += ",\"to\":";
  append_moment(out, work.last);
  out += ",\"open\":[";
  for (std::size_t i = 0; i < work.open.size(); ++i) {
    if (i) out += ',';
    out += std::to_string(work.open[i]);
  }
  out += "],\"peak\":{\"moment\":";
  append_moment(out, work.peak);
  out += ",\"cases\":" + std::to_string(work.peak_open) + '}';
  const auto waiting = work.at(moment, skip, limit);
  out += ",\"moment\":";
  append_moment(out, moment);
  out += ",\"case_count\":" + std::to_string(waiting.cases) + ",\"hand_off_count\":" + std::to_string(waiting.hand_offs.size()) +
         ",\"hand_offs\":[";
  const auto name = [&](std::uint32_t step) { return active_source_quote(work.activities[step]); };
  for (std::size_t i = 0; i < std::min(kHandOffs, waiting.hand_offs.size()); ++i) {
    const auto& hand_off = waiting.hand_offs[i];
    out += (i ? ",[" : "[") + name(hand_off.from) + ',' + name(hand_off.to) + ',' + std::to_string(hand_off.cases) + ']';
  }
  out += "],\"skip\":" + std::to_string(skip) + ",\"cases\":[";
  for (std::size_t i = 0; i < waiting.shown.size(); ++i) {
    const auto& one = waiting.shown[i];
    out += (i ? ",[" : "[") + active_source_quote(step_time_case_name(log, one.trace)) + ',' + name(one.from) + ',' + name(one.to) + ',';
    append_moment(out, one.since);
    out += ',';
    append_moment(out, one.until);
    out += ']';
  }
  return out + ']';
}

void handle_waiting_work(const httplib::Request& request, httplib::Response& response) {
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "source_id" && key != "moment" && key != "skip" && key != "limit" && key != "list")
        throw std::invalid_argument("unknown waiting work parameter: " + key);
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
      response.set_content(error_json("the source log changed; look at its waits again"), "application/json");
      return;
    }
    const auto& log = require_prepared_log(*session);
    if (request.has_param("list")) {
      if (request.get_param_value("list") != "csv") throw std::invalid_argument("list must be csv");
      response.set_chunked_content_provider("text/csv; charset=utf-8", [session, &log](std::size_t, httplib::DataSink& sink) {
        try {
          if (!minera::write_waits_csv(log, [&](std::string_view text) { return sink.write(text.data(), text.size()); })) return false;
          sink.done();
          return true;
        } catch (const std::exception&) {
          return false;
        }
      });
      return;
    }
    const auto place = [&](const char* name, std::size_t otherwise, std::size_t most) {
      if (!request.has_param(name)) return otherwise;
      const auto text = request.get_param_value(name);
      std::size_t value = 0;
      const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), value);
      if (error != std::errc() || end != text.data() + text.size() || value > most)
        throw std::invalid_argument(std::string(name) + " must be a whole number up to " + std::to_string(most));
      return value;
    };
    const auto skip = place("skip", 0, 1'000'000'000), limit = place("limit", 25, 1000);
    std::optional<std::int64_t> moment;
    if (request.has_param("moment")) {
      const auto text = request.get_param_value("moment");
      double seconds = 0.0;
      const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), seconds);
      if (error != std::errc() || end != text.data() + text.size() || !(std::abs(seconds) < 1e12))
        throw std::invalid_argument("moment must be a time in seconds since 1970");
      moment = std::llround(seconds * 1e6);
    }
    std::shared_ptr<const minera::WaitingWork> work;
    {
      auto& kept = *session->waiting_work;
      const std::lock_guard<std::mutex> lock(kept.mutex);
      if (!kept.work)
        kept.work = std::make_shared<const minera::WaitingWork>(minera::find_waiting_work(log, 240, connection_cancel_hook(request)));
      work = kept.work;
    }
    std::string body = "{\"family\":\"WAITING_WORK\",\"source_id\":" + active_source_quote(source_id) + ',' +
                       waiting_work_json(*work, log, moment.value_or(work->peak), skip, limit) + '}';
    response.set_content(std::move(body), "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
