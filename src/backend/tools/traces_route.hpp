// GET /api/traces?source_id=&run_id=: the traces of the active source's analysis on
// demand. A client that mines with include_traces=false gets a mining
// response without the "traces" array (about two thirds of a large body) and
// a "trace_summary" in its place; the views that need the cases fetch them
// here. The "traces" value is the array /api/mine writes inline, byte for
// byte: the same serializer over the session's log and graph.
// Included by minera_server.cpp after active_source_route.hpp.

// A large JSON body, gzipped at the fastest level when the client accepts
// it (httplib would deflate a held body at its slower default level), and
// streamed from a shared buffer as the mining body is.
void deliver_large_json(const httplib::Request& request, httplib::Response& response,
                        std::string body) {
  if (!minera::detail::is_clean_utf8(body)) body = active_source_safe_json(body);
  const std::string type = "application/json";
#if defined(CPPHTTPLIB_ZLIB_SUPPORT)
  response.set_header("Content-Type", type);
  if (gzip_body_for(request, response, body.size())) {
    if (auto compressed = gzip_mining_body(body)) {
      body = std::move(*compressed);
      response.set_header("Content-Encoding", "gzip");
    }
  }
  response.headers.erase("Content-Type");
#else
  (void)request;
#endif
  auto shared = std::make_shared<std::string>(std::move(body));
  const auto size = shared->size();
  response.set_content_provider(size, type,
      [shared](std::size_t offset, std::size_t length, httplib::DataSink& sink) {
        return sink.write(shared->data() + offset, std::min(length, shared->size() - offset));
      },
      [shared](bool) mutable noexcept { shared.reset(); });
}

// Round NV: a big log's cases as numbers, their sections sent one after the other and let go once they are; put
// together only for a client elsewhere that takes them gzipped.
void deliver_case_columns(const httplib::Request& request, httplib::Response& response, minera::CaseColumns columns) {
  const std::string type = "application/octet-stream";
#if defined(CPPHTTPLIB_ZLIB_SUPPORT)
  response.set_header("Content-Type", "application/json");  // what is worth compressing goes by the type
  const bool gzip = gzip_body_for(request, response, columns.size());
  response.headers.erase("Content-Type");
  if (gzip) {
    std::string body;
    body.reserve(columns.size());
    for (const auto& section : columns.sections()) body.append(section.data.get(), section.size);
    if (auto compressed = gzip_mining_body(body)) {
      response.set_header("Content-Encoding", "gzip");
      columns = {};
      auto held = std::make_shared<const std::string>(std::move(*compressed));
      columns.add({std::shared_ptr<const char>(held, held->data()), held->size()});
    }
  }
#else
  (void)request;
#endif
  auto shared = std::make_shared<minera::CaseColumns>(std::move(columns));
  const auto size = shared->size();
  response.set_content_provider(size, type,
      [shared](std::size_t offset, std::size_t length, httplib::DataSink& sink) {
        for (const auto& section : shared->sections()) {
          if (offset < section.size) return sink.write(section.data.get() + offset, std::min(length, section.size - offset));
          offset -= section.size;
        }
        return false;
      },
      [shared](bool) mutable noexcept { shared.reset(); });
}

// The run id every trace summary of this server process carries (see
// set_analysis_trace_run_id): random, so a restarted server whose source ids
// count from 1 again never matches a summary from an earlier run.
std::string new_analysis_trace_run_id() {
  std::random_device device;
  std::uint64_t bits = (static_cast<std::uint64_t>(device()) << 32) ^ device();
  bits ^= static_cast<std::uint64_t>(std::chrono::system_clock::now().time_since_epoch().count());
  static constexpr char digits[] = "0123456789abcdef";
  std::string id(16, '0');
  for (auto& digit : id) { digit = digits[bits & 15U]; bits >>= 4; }
  return id;
}

void handle_traces(const httplib::Request& request, httplib::Response& response) {
  try {
    for (const auto& [key, value] : request.params) {
      (void)value;
      if (key != "source_id" && key != "run_id" && key != "shape" && key != "columns") throw std::invalid_argument("unknown traces parameter: " + key);
    }
    if (!request.has_param("source_id"))
      throw std::invalid_argument("source_id is required for /api/traces");
    if (!request.has_param("run_id"))
      throw std::invalid_argument("run_id is required for /api/traces");
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = open_log_locked(); }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no mined log; mine a log first"), "application/json");
      return;
    }
    const auto& run_id = minera::analysis_trace_run_id();
    if (request.get_param_value("run_id") != run_id) {
      response.status = 409;
      response.set_content(error_json("the backend restarted since this log was mined; mine it again"), "application/json");
      return;
    }
    const auto source_id = std::to_string(session->query_source_id);
    if (request.get_param_value("source_id") != source_id) {
      response.status = 409;
      response.set_content(error_json("the source log changed; reload its traces"), "application/json");
      return;
    }
    // shape=compact: the cases for display (minera::analysis_traces_compact_json).
    const std::string shape = request.has_param("shape") ? request.get_param_value("shape") : "full";
    if (shape != "full" && shape != "compact")
      throw std::invalid_argument("shape must be full or compact");
    // columns=<most>: those as numbers, where they can be told so (round NV): the different values up to which a column's are numbered.
    std::size_t most = 0;
    if (request.has_param("columns")) {
      const auto text = request.get_param_value("columns");
      const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), most);
      if (shape != "compact" || error != std::errc() || end != text.data() + text.size() || most < 1 || most > 65'535)
        throw std::invalid_argument("columns must be a number from 1 to 65535, with shape=compact");
    }
    const auto& log = require_prepared_log(*session);
    const std::string counts = "{\"family\":\"ANALYSIS_TRACES\",\"source_id\":" + active_source_quote(source_id) +
        ",\"run_id\":" + active_source_quote(run_id) +
        ",\"trace_count\":" + std::to_string(log.trace_count()) +
        ",\"event_count\":" + std::to_string(log.event_count());
    if (most) {
      auto columns = minera::analysis_traces_columns(log, require_graph(*session), counts, most);
      if (columns.size()) {
        deliver_case_columns(request, response, std::move(columns));
        return;
      }
    }
    std::string body = shape == "compact"
        ? minera::analysis_traces_compact_json(log, require_graph(*session))
        : minera::analysis_traces_json(log, require_graph(*session));
    const std::string head = counts + (shape == "compact" ? ",\"shape\":\"compact\"" : "") + ",\"traces\":";
    body.reserve(head.size() + body.size() + 1);
    body.insert(0, head);
    body += '}';
    deliver_large_json(request, response, std::move(body));
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
