// POST /api/own-columns: what the reader's own columns (own_columns_json, see
// parse_mine_params) come to on the log as it was opened, before any filter
// (round LM-C235): their values with how many cases have each, and of numbers
// the least, the median, the mean, the largest and the sum. Of a column of
// steps (round LM-C238) the steps are counted, "steps" of them in all. The app asks it
// while a column is being put together, so that a rule no case meets, or a
// margin with the wrong sign, is seen before the column is added.
// Included by minera_server.cpp after filter_count_route.hpp.

// Of a column with more values than this the most frequent ones are named.
constexpr std::size_t kOwnColumnValues = 200;

// Whether a column is worked out from one of the columns before it.
bool reads_own_column(const std::vector<minera::OwnColumn>& columns) {
  std::set<std::string> before;
  const auto own = [&](const std::string& key) { return before.contains(key) || (key.starts_with("case:") && before.contains(key.substr(5))); };
  const auto moment = [&](const minera::CaseMoment& of) { return of.kind == minera::CaseMoment::Kind::column && own(of.name); };
  for (const auto& column : columns) {
    if (own(column.key) || own(column.among)) return true;
    for (const auto& term : column.terms)
      if (own(term.key) || moment(term.from) || moment(term.to)) return true;
    for (const auto& rule : column.rules)
      for (const auto& group : rule.when)
        for (const auto& condition : group)
          if (own(condition.key) || own(condition.other_key) || moment(condition.moment) || moment(condition.against)) return true;
    before.insert(column.name);
  }
  return false;
}

// {"cases":..,"columns":[{"name":..,"filled":..,"distinct":..,"values":[["Yes",312],..],
//   "numbers":{"min":..,"median":..,"mean":..,"max":..,"sum":..}},..]}
void handle_own_columns(const httplib::Request& request, httplib::Response& response) {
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
    if (params.filter.own_columns.empty()) throw std::invalid_argument("own_columns_json: a column is needed");
    const auto source = session->import_source;
    const auto* log = source ? source->checked_log_if_available() : nullptr;
    if (!log) throw std::invalid_argument("the open log holds no cases to work a column out for");
    const auto cancelled = connection_cancel_hook(request);
    const auto poll = [&] { minera::throw_if_cancelled(cancelled, "the columns were cancelled: the client disconnected"); };

    // Only what the columns are worked out from: the names given anew.
    minera::LogFilterOptions wanted;
    wanted.activity_with_lifecycle = params.filter.activity_with_lifecycle;
    wanted.rename_activities = params.filter.rename_activities;
    wanted.rename_resources = params.filter.rename_resources;
    wanted.rename_values = params.filter.rename_values;
    const bool renamed = wanted.any();
    wanted.own_columns = params.filter.own_columns;
    wanted = minera::with_columns_found(*log, std::move(wanted));

    const auto& traces = log->traces;
    const auto& columns = wanted.own_columns;
    // Where the steps of each case begin among all steps, for the columns that have a value for each.
    const bool on_steps = std::any_of(columns.begin(), columns.end(), [](const auto& column) { return column.each_step; });
    std::vector<std::size_t> steps_before(on_steps ? traces.size() + 1 : 0);
    for (std::size_t t = 0; t + 1 < steps_before.size(); ++t) steps_before[t + 1] = steps_before[t] + traces[t].events.size();
    std::vector<std::vector<std::optional<std::string>>> cells;
    for (const auto& column : columns) cells.emplace_back(column.each_step ? steps_before.back() : traces.size());
    if (!renamed && !on_steps && !reads_own_column(columns)) {
      std::vector<std::function<std::optional<minera::EventAttribute>(const minera::Trace&, std::size_t)>> values;
      for (const auto& column : columns) values.push_back(minera::own_column_values(*log, column));
      std::atomic<std::size_t> held{columns.size()};
      minera::detail::in_parallel_parts(traces.size(), 1024, [&](std::size_t begin, std::size_t end) {
        for (std::size_t t = begin; t < end; ++t)
          for (std::size_t c = 0; c < values.size(); ++c) {
            if (traces[t].attribute(columns[c].name) || (!traces[t].events.empty() && traces[t].events.front().attribute(columns[c].name))) held = c;
            if (const auto cell = values[c](traces[t], t)) cells[c][t] = cell->value;
          }
      });
      if (held.load() < columns.size())
        throw std::invalid_argument("own column \"" + columns[held.load()].name + "\": the log has a column of this name already");
    } else {
      // Round LM-C348: a column that looks at the other cases needs all of them at once.
      const std::size_t kCasesAtOnce = std::any_of(columns.begin(), columns.end(), [](const auto& column) { return minera::looks_at_other_cases(column); }) ? std::max<std::size_t>(traces.size(), 1) : 4096;
      minera::detail::in_parallel_parts(traces.size(), kCasesAtOnce, [&](std::size_t begin, std::size_t end) {
        for (std::size_t from = begin; from < end; from += kCasesAtOnce) {
          minera::EventLog some;
          some.traces.assign(traces.begin() + static_cast<std::ptrdiff_t>(from),
                             traces.begin() + static_cast<std::ptrdiff_t>(std::min(end, from + kCasesAtOnce)));
          const auto with = minera::filter_event_log(std::move(some), wanted);
          for (std::size_t t = 0; t < with.traces.size(); ++t)
            for (std::size_t c = 0; c < columns.size(); ++c) {
              if (!columns[c].each_step) {
                if (const auto* value = with.traces[t].attribute(columns[c].name)) cells[c][from + t] = *value;
                continue;
              }
              const auto& events = with.traces[t].events;
              for (std::size_t e = 0; e < events.size(); ++e)
                if (const auto* value = events[e].attribute(columns[c].name)) cells[c][steps_before[from + t] + e] = *value;
            }
        }
      });
    }
    poll();

    std::string body = "{\"cases\":" + std::to_string(traces.size()) + ",\"columns\":[";
    for (std::size_t c = 0; c < columns.size(); ++c) {
      std::unordered_map<std::string_view, std::size_t> counts;
      std::vector<double> numbers;
      std::size_t filled = 0;
      const bool numeric = columns[c].kind == minera::OwnColumn::Kind::number;
      for (const auto& cell : cells[c]) {
        if (!cell) continue;
        ++filled;
        ++counts[*cell];
        if (numeric) numbers.push_back(std::strtod(cell->c_str(), nullptr));
      }
      std::vector<std::pair<std::string_view, std::size_t>> values(counts.begin(), counts.end());
      std::sort(values.begin(), values.end(), [](const auto& a, const auto& b) { return a.second != b.second ? a.second > b.second : a.first < b.first; });
      body += (c ? "," : "") + std::string("{\"name\":") + active_source_quote(columns[c].name) + (columns[c].each_step ? ",\"steps\":" + std::to_string(cells[c].size()) : std::string()) + ",\"filled\":" + std::to_string(filled) +
              ",\"distinct\":" + std::to_string(values.size()) + ",\"values\":[";
      for (std::size_t v = 0; v < std::min(values.size(), kOwnColumnValues); ++v)
        body += (v ? "," : "") + std::string("[") + active_source_quote(std::string(values[v].first)) + "," + std::to_string(values[v].second) + "]";
      body += "]";
      if (!numbers.empty()) {
        std::sort(numbers.begin(), numbers.end());
        const auto half = numbers.size() / 2;
        const double sum = std::accumulate(numbers.begin(), numbers.end(), 0.0);
        const auto written = [](double value) {
          char text[64];
          std::snprintf(text, sizeof text, "%.10g", value);
          return std::string(text);
        };
        body += ",\"numbers\":{\"min\":" + written(numbers.front()) +
                ",\"median\":" + written(numbers.size() % 2 ? numbers[half] : (numbers[half - 1] + numbers[half]) / 2) +
                ",\"mean\":" + written(sum / static_cast<double>(numbers.size())) + ",\"max\":" + written(numbers.back()) +
                ",\"sum\":" + written(sum) + "}";
      }
      body += "}";
    }
    response.set_content(body + "]}", "application/json");
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}
