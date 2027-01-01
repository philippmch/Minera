// POST /api/column-values: the values of one column of the log as it was
// opened, before any filter, each with the number of cases that have it (round
// SL). The answer of a mined log names the 25 most frequent ones only, so of
// 400 vendors 375 could not be found in the Filters panel, and nothing said how
// many cases a value would keep. A value counts as the filters read it (see
// AttributeMatcher): in a case once, whichever of its steps has it.
// Fields: key (a column as a condition names it, "case:" in front of a case's
// own; org:resource is who did the steps), limit, and the renames of /api/mine.
// Included by minera_server.cpp after own_columns_route.hpp.

// Values named at most, whatever `limit` asks for.
constexpr std::size_t kColumnValuesMost = 100'000;

// {"cases":..,"filled":..,"distinct":..,"values":[["Nord",312],..],"numbers":{"min":..,"max":..}}
// `filled`: the cases with a value; `numbers` only where every value is one.
void handle_column_values(const httplib::Request& request, httplib::Response& response) {
  try {
    std::shared_ptr<const MinedSession> session;
    { std::lock_guard<std::mutex> lock(g_session_mutex); session = open_log_locked(); }
    if (!session) {
      response.status = 409;
      response.set_content(error_json("no mined log; mine a log first"), "application/json");
      return;
    }
    const auto asked_key = form_field(request, "key");
    if (asked_key.empty()) throw std::invalid_argument("key: a column is needed");
    std::size_t limit = kColumnValuesMost;
    if (const auto text = form_field(request, "limit"); !text.empty()) {
      const auto [end, error] = std::from_chars(text.data(), text.data() + text.size(), limit);
      if (error != std::errc() || end != text.data() + text.size()) throw std::invalid_argument("limit must be a whole number");
      limit = std::min(limit, kColumnValuesMost);
    }
    const auto params = minera::parse_mine_params(
        [&](std::string_view name) { return form_field(request, std::string(name)); },
        [&](std::string_view name) { return request.has_file(std::string(name)); });
    const auto source = session->import_source;
    const auto* log = source ? source->checked_log_if_available() : nullptr;
    if (!log) throw std::invalid_argument("the open log holds no cases to read a column of");
    const auto cancelled = connection_cancel_hook(request);
    const auto poll = [&] { minera::throw_if_cancelled(cancelled, "the values were cancelled: the client disconnected"); };

    // The column as a condition on it finds it, and its values as they read after the renames.
    minera::LogFilterOptions named;
    named.attribute_conditions.push_back(minera::AttributeCondition{asked_key, {"x"}, {}, ""});
    const auto key = minera::with_columns_found(*log, std::move(named)).attribute_conditions.front().key;
    std::unordered_map<std::string_view, std::string_view> names;
    if (key == "org:resource") {
      for (const auto& [from, to] : params.filter.rename_resources) names.emplace(from, to);
    } else {
      constexpr std::string_view prefix = "case:";
      const auto bare = std::string_view(key).starts_with(prefix) ? std::string_view(key).substr(prefix.size()) : std::string_view(key);
      for (const auto& rename : params.filter.rename_values)
        if (rename.key == bare || rename.key == key) names.emplace(rename.from, rename.to);
    }

    using Counts = std::unordered_map<std::string_view, std::size_t>;
    const auto& traces = log->traces;
    std::mutex together;
    Counts counts;
    std::size_t filled = 0;
    minera::detail::in_parallel_parts(traces.size(), 4096, [&](std::size_t begin, std::size_t end) {
      Counts part;
      std::size_t with_value = 0;
      std::vector<std::string_view> own;
      for (std::size_t t = begin; t < end; ++t) {
        own.clear();
        for (const auto& event : traces[t].events) {
          const auto* value = minera::dataframe_cell::row_value(traces[t], event, key);
          if (value == nullptr || value->empty()) continue;
          // Most steps repeat the value of the one before.
          if (!own.empty() && own.back() == *value) continue;
          own.push_back(*value);
        }
        if (own.empty()) continue;
        ++with_value;
        if (!names.empty())
          for (auto& value : own)
            if (const auto found = names.find(value); found != names.end()) value = found->second;
        if (own.size() > 1) {
          std::sort(own.begin(), own.end());
          own.erase(std::unique(own.begin(), own.end()), own.end());
        }
        for (const auto value : own) ++part[value];
      }
      const std::lock_guard<std::mutex> lock(together);
      filled += with_value;
      if (counts.empty()) {
        counts = std::move(part);
      } else {
        for (const auto& [value, cases] : part) counts[value] += cases;
      }
    });
    poll();

    double least = std::numeric_limits<double>::infinity(), most = -least;
    bool numeric = !counts.empty();
    for (const auto& [value, held] : counts) {
      (void)held;
      const std::string text(value);
      char* end = nullptr;
      const double number = std::strtod(text.c_str(), &end);
      numeric = text.find_first_not_of("0123456789+-.eE") == std::string::npos && end == text.c_str() + text.size() && std::isfinite(number);
      if (!numeric) break;
      least = std::min(least, number);
      most = std::max(most, number);
    }
    std::vector<std::pair<std::string_view, std::size_t>> values(counts.begin(), counts.end());
    const auto listed = std::min(values.size(), limit);
    std::partial_sort(values.begin(), values.begin() + static_cast<std::ptrdiff_t>(listed), values.end(),
                      [](const auto& a, const auto& b) { return a.second != b.second ? a.second > b.second : a.first < b.first; });
    std::string body = "{\"cases\":" + std::to_string(traces.size()) + ",\"filled\":" + std::to_string(filled) +
                       ",\"distinct\":" + std::to_string(counts.size()) + ",\"values\":[";
    for (std::size_t v = 0; v < listed; ++v)
      body += (v ? ",[" : "[") + active_source_quote(std::string(values[v].first)) + "," + std::to_string(values[v].second) + "]";
    body += "]";
    if (numeric) {
      char text[96];
      std::snprintf(text, sizeof text, ",\"numbers\":{\"min\":%.15g,\"max\":%.15g}", least, most);
      body += text;
    }
    response.set_content(body + "}", "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
