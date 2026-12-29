// The links between a log's events (round PP moved the route here): listed, or
// where there are more than the app shows (`rows=`) counted, with the first of
// them; all of them as a file (`output=csv`).
// Included by minera_server.cpp after transformation_rows.hpp.

bool write_links_csv(const minera::CountedLinks* counted, const minera::LinkAnalysisResult* listed, CsvLines& lines) {
  for (const std::string side : {"source", "target"})
    for (const auto* field : {"_index", "_case_id", "_activity", "_timestamp", "_value"}) lines.text(side + field);
  bool wanted = lines.end_line();
  const auto write = [&](const minera::LinkAnalysisLink& link) {
    for (const auto* event : {&link.source, &link.target}) {
      lines.number(static_cast<double>(event->index));
      lines.text(event->case_id);
      lines.text(event->activity);
      lines.text(event->timestamp);
      lines.text(event->value);
    }
    return wanted = lines.end_line();
  };
  if (counted && wanted) counted->each([&](minera::LinkAnalysisLink&& link) { return write(link); });
  if (listed)
    for (std::size_t i = 0; wanted && i < listed->links.size(); ++i) write(listed->links[i]);
  return wanted;
}

std::string counted_links_json(const minera::CountedLinks& counted, const minera::LinkAnalysisOptions& options, std::size_t most) {
  const auto quote = minera::embedding_runtime::detail::escape_json;
  minera::LinkAnalysisResult first;
  first.options = options;
  first.options.max_links = std::max(options.max_links, most);
  first.event_count = counted.event_count();
  counted.each([&](minera::LinkAnalysisLink&& link) {
    first.links.push_back(std::move(link));
    return first.links.size() < most;
  });
  const auto& all = counted.summary();
  auto body = minera::link_analysis_json(first);
  body.pop_back();
  body += ",\"counted\":{\"links\":" + std::to_string(all.links) + ",\"linked_events\":" + std::to_string(all.linked_events) +
          ",\"cases\":" + std::to_string(all.cases) + ",\"across_cases\":" + std::to_string(all.across_cases) + ",\"pairs\":[";
  // The page draws the 30 most frequent and lists some more.
  for (std::size_t i = 0; i < std::min<std::size_t>(all.pairs.size(), 5000); ++i) {
    if (i) body += ',';
    body += "{\"source\":" + quote(all.pairs[i].source) + ",\"target\":" + quote(all.pairs[i].target) +
            ",\"count\":" + std::to_string(all.pairs[i].links) + '}';
  }
  return body + "]}}";
}

void handle_link_analysis(const httplib::Request& request,
                          httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = open_log_locked(); }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no cached log; run /api/mine first"),
                           "application/json");
      return;
    }
    static const std::set<std::string> allowed = {
        "link_analysis_out_column", "link_analysis_in_column",
        "link_analysis_sorting_column", "link_analysis_index_column",
        "link_analysis_look_forward",
        "link_analysis_keep_first_occurrence", "link_analysis_propagate",
        "link_analysis_max_links", "source_id", "include_source", "rows", "output"};
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (!allowed.contains(key))
        throw std::invalid_argument("unknown link analysis parameter: " + key);
    }
    const auto lookup = [&](std::string_view name) {
      const auto key = std::string(name);
      return request.has_param(key) ? request.get_param_value(key)
                                    : std::string{};
    };
    const auto present = [&](std::string_view name) {
      return request.has_param(std::string(name));
    };
    const bool include_source = transformation_source_requested(request, *session);
    const auto options = minera::parse_link_analysis_params(lookup, present);
    const auto& log = require_prepared_log(*session);
    const bool csv = asked_csv(request, include_source);
    const auto most = asked_rows(request, include_source);
    std::string payload;
    if (csv || most) {
      // Counted, however many there are; the bound holds where it was asked for.
      const auto counted = minera::CountedLinks::of(log, options);
      if (counted && present("link_analysis_max_links") && counted->summary().links > options.max_links)
        throw std::invalid_argument("link analysis exceeded max_links");
      if (csv) {
        auto listed = counted ? nullptr
                              : std::make_shared<const minera::LinkAnalysisResult>(minera::discover_link_analysis(log, options));
        respond_csv_lines(response, [session, counted, listed](CsvLines& lines) { return write_links_csv(counted.get(), listed.get(), lines); });
        return;
      }
      if (counted && counted->summary().links > *most) payload = counted_links_json(*counted, options, *most);
    }
    if (payload.empty()) payload = minera::link_analysis_json(minera::discover_link_analysis(log, options));
    if (include_source) {
      payload.pop_back();
      payload += ",\"source_id\":" + minera::embedding_runtime::detail::escape_json(
          std::to_string(session->query_source_id)) + '}';
      std::lock_guard<std::mutex> lock(g_session_mutex);
      if (!held_log_locked(session->query_source_id))
        throw std::invalid_argument("the source log changed during link analysis; run again");
    }
    response.set_content(payload, "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
