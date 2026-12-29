// GET /api/batch-outline?source_id=[&from=&to=]: the batches of the open log
// (minera::outline_batches): how many, every pair of a step and a person with
// its counts, and the first batches of the first pairs. With pair=<place> the
// batches [skip, skip + limit) of that pair, with pair=<place>&batch=<place>
// one batch with all its events, with list=csv every event of the batches as a
// table. from and to (seconds since 1970) leave out the batches that do not lie
// between them. What was found is kept with the session (16 bytes an event of
// a batch).
// Round PQ: the page had them all, 167 MB for 6.8 million events.
// Included by minera_server.cpp after waiting_work_route.hpp.

// `events`: how many of its events are listed, their cases and times in turn.
void append_batch(std::string& out, const minera::EventLog& log, const minera::BatchOutline& outline,
                  const minera::BatchOutline::Batch& batch, std::size_t events) {
  const auto count = batch.end - batch.begin;
  out += "{\"start\":";
  append_moment(out, outline.events[batch.begin].time);
  out += ",\"complete\":";
  append_moment(out, outline.events[batch.end - 1].time);
  out += ",\"event_count\":" + std::to_string(count) + ",\"case_count\":" + std::to_string(batch.cases) + ",\"events\":[";
  for (std::size_t i = 0; i < std::min(events, count); ++i) {
    const auto& event = outline.events[batch.begin + i];
    if (i) out += ',';
    out += active_source_quote(step_time_case_name(log, event.trace)) + ',';
    append_moment(out, event.time);
  }
  out += "]}";
}

void append_batches(std::string& out, const minera::EventLog& log, const minera::BatchOutline& outline, std::uint32_t pair,
                    std::int64_t from, std::int64_t to, std::size_t skip, std::size_t limit) {
  constexpr std::size_t kEvents = 50;
  std::size_t place = 0, listed = 0;
  out += '[';
  for (auto at = outline.pairs[pair].begin; at < outline.pairs[pair].end && listed < limit; ++at) {
    const auto& batch = outline.batches[at];
    if (!outline.within(batch, from, to) || place++ < skip) continue;
    if (listed++) out += ',';
    append_batch(out, log, outline, batch, kEvents);
  }
  out += ']';
}

void handle_batch_outline(const httplib::Request& request, httplib::Response& response) {
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "source_id" && key != "from" && key != "to" && key != "pair" && key != "batch" && key != "skip" && key != "limit" && key != "list")
        throw std::invalid_argument("unknown batches parameter: " + key);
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
      response.set_content(error_json("the source log changed; look for its batches again"), "application/json");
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
    const auto moment = [&](const char* name, std::int64_t otherwise) {
      if (!request.has_param(name)) return otherwise;
      const auto text = request.get_param_value(name);
      double seconds = 0.0;
      const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), seconds);
      if (error != std::errc() || end != text.data() + text.size() || !(std::abs(seconds) < 1e12))
        throw std::invalid_argument(std::string(name) + " must be a time in seconds since 1970");
      return static_cast<std::int64_t>(std::llround(seconds * 1e6));
    };
    constexpr std::size_t kMost = 1'000'000'000;
    const auto from = moment("from", std::numeric_limits<std::int64_t>::min());
    const auto to = moment("to", std::numeric_limits<std::int64_t>::max());
    const auto skip = place("skip", 0, kMost), limit = place("limit", 20, 1000);
    const auto pair = place("pair", kMost + 1, kMost), batch = place("batch", kMost + 1, kMost);
    if (request.has_param("list") && request.get_param_value("list") != "csv") throw std::invalid_argument("list must be csv");

    const auto& log = require_prepared_log(*session);
    std::shared_ptr<const minera::BatchOutline> outline;
    {
      auto& kept = *session->batch_outline;
      const std::lock_guard<std::mutex> lock(kept.mutex);
      if (!kept.outline)
        kept.outline = std::make_shared<const minera::BatchOutline>(minera::outline_batches(log, {}, connection_cancel_hook(request)));
      outline = kept.outline;
    }
    if (request.has_param("list")) {
      response.set_chunked_content_provider("text/csv; charset=utf-8", [session, &log, outline, from, to](std::size_t, httplib::DataSink& sink) {
        try {
          if (!minera::write_batches_csv(log, *outline, from, to, [&](std::string_view text) { return sink.write(text.data(), text.size()); }))
            return false;
          sink.done();
          return true;
        } catch (const std::exception&) {
          return false;
        }
      });
      return;
    }

    std::string body = "{\"family\":\"BATCH_OUTLINE\",\"source_id\":" + active_source_quote(source_id);
    const auto listing = outline->listed(from, to);
    if (request.has_param("pair")) {
      if (pair >= listing.pairs.size()) throw std::invalid_argument("there is no such pair of a step and a person");
      const auto number = listing.pairs[pair].pair;
      if (request.has_param("batch")) {
        auto at = outline->pairs[number].begin;
        const auto end = outline->pairs[number].end;
        for (std::size_t left = batch; at < end; ++at)
          if (outline->within(outline->batches[at], from, to) && left-- == 0) break;
        if (at == end) throw std::invalid_argument("there is no such batch");
        body += ",\"batch\":";
        append_batch(body, log, *outline, outline->batches[at], std::numeric_limits<std::size_t>::max());
      } else {
        body += ",\"batches\":";
        append_batches(body, log, *outline, number, from, to, skip, limit);
      }
      response.set_content(body + '}', "application/json");
      return;
    }
    constexpr std::size_t kPairs = 10;
    std::int64_t first = 0, last = 0;
    for (std::size_t at = 0; at < outline->batches.size(); ++at) {
      const auto begin = outline->events[outline->batches[at].begin].time, end = outline->events[outline->batches[at].end - 1].time;
      first = at ? std::min(first, begin) : begin;
      last = at ? std::max(last, end) : end;
    }
    body += ",\"batch_count\":" + std::to_string(listing.batches) + ",\"event_count\":" + std::to_string(listing.events) +
            ",\"nobodys\":" + std::to_string(outline->nobodys) + ",\"untimed\":" + std::to_string(outline->untimed) +
            ",\"outside\":" + std::to_string(listing.outside) + ",\"first\":";
    append_moment(body, first);
    body += ",\"last\":";
    append_moment(body, last);
    body += ",\"names\":[";
    for (std::size_t i = 0; i < outline->names.size(); ++i) {
      if (i) body += ',';
      body += active_source_quote(outline->names[i]);
    }
    // Four numbers a pair: its step and person by name, its batches and events.
    body += "],\"pairs\":[";
    for (std::size_t i = 0; i < listing.pairs.size(); ++i) {
      const auto& shown = listing.pairs[i];
      const auto& named = outline->pairs[shown.pair];
      if (i) body += ',';
      body += std::to_string(named.activity) + ',' + std::to_string(named.resource) + ',' + std::to_string(shown.batches) + ',' +
              std::to_string(shown.events);
    }
    body += "],\"batches\":[";
    for (std::size_t i = 0; i < std::min(kPairs, listing.pairs.size()); ++i) {
      if (i) body += ',';
      append_batches(body, log, *outline, listing.pairs[i].pair, from, to, 0, limit);
    }
    response.set_content(body + "]}", "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
