#pragma once

// Round NC: a big log's overview first, its models after it.
//
// Finding the models of a log and checking them takes most of a mine: 11 of
// the 13 seconds of 10,000 hospital stays, 3 of the 4 seconds each filter on
// 110,000 claims takes, while the event log, the process map, Timing, Compare,
// the report and most other pages need none of it. With models_later=true
// (the app sends it) POST /api/mine answers such a log without its models:
// "models_pending": true stands in for them and the log is open. The app then
// asks for them with
//
//   POST /api/mine-models?source_id=ID
//
// whose answer holds the "activities" and every member the overview left out
// (process_tree, petri_net, conformance, declare, ...), each as an answer in
// one piece has it. The open log keeps its source_id; it gets the models'
// nets for the routes that read them. A disconnect or another log stops the
// work; asking again starts it anew (also where the answer was lost on its way). A route that needs a model of a log
// whose models are being worked out waits for them.

struct LaterModels {
  minera::MineParams params;
};

// Logs whose models are found within a moment are answered in one piece.
bool models_may_wait(const MineRun& run) {
  constexpr std::uint64_t kEvents = 50000, kDistinctEvents = 10000;
  constexpr std::size_t kActivities = 60, kSteps = 200;
  if (run.include_traces || run.active_source->file().format == "table") return false;
  const auto& log = run.active_source->checked_log();
  std::uint64_t events = 0;
  std::unordered_set<std::string_view> activities;
  for (const auto& trace : log.traces) {
    events += trace.events.size();
    if (events >= kEvents || trace.events.size() >= kSteps) return true;
    for (const auto& event : trace.events) activities.insert(event.activity);
    if (activities.size() >= kActivities) return true;
  }
  return events >= kDistinctEvents && distinct_case_events(log) >= kDistinctEvents;
}

// Round OG: models are worked out for logs of up to this many different steps.
// The rules between steps, the graphs' cells and the nets grow with their
// square, so a column of remarks or ticket subjects taken for the step filled
// 9 GB with 20,000 events; and nobody reads a model of a thousand steps.
constexpr std::size_t kMostModelSteps = 1000;

// What the client is told instead of the models; empty where they can be had.
std::string models_refused(const minera::EventLog& log) {
  std::unordered_set<std::string_view> steps;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) steps.insert(event.activity);
  if (steps.size() <= kMostModelSteps) return {};
  return "this log has " + std::to_string(steps.size()) + " different steps, and models are worked out for up to " +
         std::to_string(kMostModelSteps);
}

// Round PG: the same for a log whose models do not fit the memory the server
// may use, though its overview did.
std::string models_too_large(const MineRun& run, const minera::EventLog& log) {
  const auto& estimate = run.size_estimate;
  const auto budget = mine_memory_budget();
  if (!estimate.known || estimate.bytes_for(estimate.events) <= budget) return {};
  std::uint64_t events = 0, steps = 0;
  for (const auto& trace : log.traces) events += trace.events.size();
  const auto distinct_events = distinct_case_events(log, &steps);
  const auto needed = estimate.models_bytes_for(events, distinct_events, steps);
  if (needed <= budget) return {};
  const auto gigabytes = [](std::uint64_t bytes) {
    const auto tenths = (bytes * 10 + (std::uint64_t{1} << 29)) >> 30;
    return std::to_string(tenths / 10) + "." + std::to_string(tenths % 10) + " GB";
  };
  return "the models of this log need about " + gigabytes(needed) + " of memory, and Minera takes up to " +
         gigabytes(budget) + " here";
}

// How the routes read the open log for its models: the miners' settings.
void keep_model_settings(MinedSession& session, const minera::MineParams& params, const minera::EventLog& log,
                         bool xes_input, const std::string& inductive_log_key) {
  if (!inductive_log_key.empty()) {
    // Every activity was read from this one key, and no attribute is named
    // concept:name: what the scan of the log below finds.
    session.token_replay = params.token_replay;
    session.token_replay.activity_attribute = inductive_log_key;
  } else {
    session.token_replay = minera::tools::default_replay_input_options(
        session_log(session), params.token_replay, params.token_replay_activity_attribute_supplied);
  }
  session.inductive_options = params.inductive;
  session.inductive_log_key = inductive_log_key;
  session.alpha_activity_attribute = params.alpha.activity_attribute;
  session.alpha_short_loops = params.alpha.short_loops;
  session.alpha_case_id_attribute = params.alpha.case_id_attribute;
  session.heuristic_activity_attribute = params.heuristic.activity_attribute;
  session.heuristic_case_id_attribute = params.heuristic.case_id_attribute;
  session.powl_activity_key = params.powl.activity_key;
  session.powl_falsy_labels = minera::powl_falsy_labels(log, params.powl);
  session.powl_precision_error = [&] {
    try {
      if (!minera::powl_keyed_by_log_objects(log, params.powl)) return std::string();
      const auto keyed = xes_input ? legacy_keyed_family(log, params.powl.activity_key, true)
                                   : csv_keyed_family(log, params.powl.activity_key);
      return keyed ? legacy_precision_error(*keyed) : std::string();
    } catch (const std::exception&) {
      return std::string();
    }
  }();
  session.powl_timestamp_key = params.powl.timestamp_key;
  session.powl_case_id_key = params.powl.case_id_key;
}

// The answer of a mine whose models come later.
void answer_overview(const httplib::Request& request, httplib::Response& response, MineRun& run) {
  mine_progress_total(4);
  const auto& log = run.active_source->checked_log();
  const bool xes_input = run.active_source->file().format == "xes";
  auto graph = minera::discover_directly_follows_graph(log);
  run.checkpoint("Performance and resources");
  std::future<std::string> attribute_lists;
  try {
    attribute_lists = std::async(std::launch::async, [&log] { return minera::detail::analysis_attribute_lists(log); });
  } catch (const std::system_error&) {
    // No thread to be had: the answer counts them as it is written.
  }
  auto overview = work_out_overview(run.active_source.get(), log, graph, run.params, true);
  run.checkpoint("Writing the response");
  // How the miners read the log, found while the answer is written.
  const auto read_shape = [&log, &run] {
    const minera::LiteralActivityKeyScope literal_activity(literal_activity_source(*run.active_source));
    return std::pair(minera::detail::inductive_event_log_activity_source(log, run.params.inductive),
                     minera::detail::alpha_event_log_is_normalized(log, run.params.alpha));
  };
  std::future<decltype(read_shape())> shape_ahead;
  try {
    shape_ahead = std::async(std::launch::async, read_shape);
  } catch (const std::system_error&) {
    // Found after the answer is written, then.
  }
  const minera::detail::AnalysisAttributeListsAhead attributes_counted(log, attribute_lists);
  std::string body = minera::analysis_json(run.dataset, log, overview.frame_graph ? *overview.frame_graph : graph,
      nullptr, nullptr, nullptr, nullptr, &overview.performance, &overview.resources, &overview.variant_durations,
      &overview.eventually);
  const auto [source_key, alpha_is_log] = shape_ahead.valid() ? shape_ahead.get() : read_shape();
  const auto session = mined_session(request, run, log, source_key && *source_key == run.params.inductive.activity_key,
                                     alpha_is_log);
  if (!session->alpha_log_view) session->alpha_log = minera::normalize_alpha_event_log(log, run.params.alpha);
  keep_model_settings(*session, run.params, log, xes_input,
      source_key && !session->inductive_log_view && !xes_input && !run.params.token_replay_activity_attribute_supplied
          ? *source_key : std::string());
  session->graph = std::move(graph);
  session->tree_ready = session->declare_ready = false;
  session->models_pending = true;
  session->models_refused = models_refused(log);
  if (session->models_refused.empty()) session->models_refused = models_too_large(run, log);
  session->later_models = std::make_shared<const LaterModels>(LaterModels{run.params});
  if (!run.settings.empty() && body.size() <= kMostKeptAnswerBytes)
    session->kept_overview = std::make_shared<const KeptOverview>(KeptOverview{run.settings, body, overview.eventually_error});
  bind_answer_to_session(body, *session, run, overview.eventually_error, ",\"models_pending\":true");
  publish_active_mining(run.ticket, session);
  if (run.keep_upload) response.set_header("X-Minera-Kept-Upload", session->kept_upload_id);
  response.set_content(std::move(body), "application/json");
  let_go_after_answer(overview);
}

// One log's models are worked out at a time: the ones another log was opened
// over stop at their next poll, and the next ones wait for that.
struct ModelsWork {
  std::mutex mutex;
  std::condition_variable changed;
  bool running = false;
};
ModelsWork& models_work() {
  static ModelsWork work;
  return work;
}

class ModelsSlot {
 public:
  explicit ModelsSlot(const std::function<bool()>& cancelled) {
    auto& work = models_work();
    std::unique_lock<std::mutex> lock(work.mutex);
    while (work.running) {
      work.changed.wait_for(lock, std::chrono::milliseconds(50));
      if (cancelled()) throw minera::OperationCancelled("another log was opened meanwhile");
    }
    work.running = true;
  }
  ~ModelsSlot() {
    auto& work = models_work();
    {
      std::lock_guard<std::mutex> lock(work.mutex);
      work.running = false;
    }
    work.changed.notify_all();
  }
  ModelsSlot(const ModelsSlot&) = delete;
  ModelsSlot& operator=(const ModelsSlot&) = delete;
};

// Whether another log than the one with this id is open. The long stages ask all the time, from several threads: the session's
// lock is taken every 20 ms at most.
std::function<bool()> models_cancel_hook(std::uint64_t source_id, std::function<bool()> disconnected) {
  struct Seen {
    std::atomic<std::int64_t> next{0};
    std::atomic<bool> gone{false};
  };
  return [source_id, disconnected = std::move(disconnected), seen = std::make_shared<Seen>()] {
    if (seen->gone.load()) return true;
    const auto now = std::chrono::steady_clock::now().time_since_epoch() / std::chrono::milliseconds(1);
    auto due = seen->next.load();
    if (now >= due && seen->next.compare_exchange_strong(due, now + 20)) {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      if (!held_log_locked(source_id)) seen->gone = true;
    }
    return seen->gone.load() || (disconnected && disconnected());
  };
}

// Writes a models' answer's last member: the source they belong to.
void bind_models_to_session(std::string& body, const MinedSession& session) {
  const auto body_end = body.find_last_not_of(" \t\r\n");
  if (body_end == std::string::npos || body[body_end] != '}') throw std::logic_error("mining response is not a JSON object");
  body.replace(body_end, std::string::npos, ",\"source_id\":" +
      minera::embedding_runtime::detail::escape_json(std::to_string(session.query_source_id)) + "}");
}

// The models join the open log, which may have been given a model of the
// user's own meanwhile (POST /api/check-model).
void publish_models(MineRun& run, MinedSession& found, std::string body, httplib::Response& response) {
  const auto kept = body.size() <= kMostKeptAnswerBytes ? std::make_shared<const std::string>(body) : nullptr;
  bind_models_to_session(body, *run.models_of);
  std::shared_ptr<const MinedSession> open = run.models_of;
  std::vector<std::shared_ptr<const void>> garbage;
  for (;;) {
    auto next = std::make_shared<MinedSession>(*open);
    next->models_pending = false;
    next->kept_models = kept;
    next->graph = found.graph;
    if (const auto imported = next->nets.find("imported"); imported != next->nets.end())
      for (const auto& activity : imported->second.activities()) next->graph.ensure_activity(activity);
    for (const auto& [name, net] : found.nets) next->nets.insert_or_assign(name, net);
    next->replay_nets = found.replay_nets;
    next->tree = found.tree;
    next->powl = found.powl;
    next->declare = found.declare;
    next->declare_playout_error = found.declare_playout_error;
    next->tree_ready = next->declare_ready = true;
    next->token_replay = found.token_replay;
    std::lock_guard<std::mutex> lock(g_session_mutex);
    const auto held = held_log_locked(run.models_of->query_source_id);
    if (!held)
      throw minera::OperationCancelled("another log was opened meanwhile");
    if (held != open) {
      open = held;
      continue;
    }
    replace_log_locked(open, std::move(next));
    forget_mining_rollback_locked(open, garbage);
    break;
  }
  response.set_content(std::move(body), "application/json");
}

void mine_checked_log(const httplib::Request& request, httplib::Response& response, MineRun& run);

void handle_mine_models(const httplib::Request& request, httplib::Response& response) {
  try {
    if (request.params.size() != 1 || !request.has_param("source_id") || !request.body.empty() || !request.files.empty())
      throw std::invalid_argument("mine-models takes source_id alone");
    std::shared_ptr<const MinedSession> open;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      open = open_log_locked();
    }
    if (!open || request.get_param_value("source_id") != std::to_string(open->query_source_id)) {
      response.status = 409;
      response.set_content(error_json("another log was opened meanwhile"), "application/json");
      return;
    }
    if (!open->later_models) throw std::invalid_argument("this log was answered with its models");
    if (!open->models_refused.empty()) {
      response.status = 413;
      response.set_content(error_json(open->models_refused), "application/json");
      return;
    }
    if (open->kept_models) {
      auto body = *open->kept_models;
      bind_models_to_session(body, *open);
      response.set_content(std::move(body), "application/json");
      return;
    }
    const auto disconnected = connection_cancel_hook(request);
    const auto cancelled = models_cancel_hook(open->query_source_id, disconnected);
    const ModelsSlot slot(cancelled);
    const minera::OmitAnalysisTraces omit_traces(true);
    const minera::CompactAnalysisLists compact_lists(true);
    const minera::CaseResultsByReference case_results(true);
    const XesFrameDtypeMemoScope xes_dtype_memo;
    const minera::LiteralActivityKeyScope literal_activity(literal_activity_source(*open->active_source));
    MineRun run;
    run.params = open->later_models->params;
    run.dataset = open->dataset;
    run.active_source = open->active_source;
    // Nothing cancels or replaces this ticket: the hooks above do.
    run.ticket = std::make_shared<ActiveMiningTicket>();
    run.ticket->ahead = true;
    if (open->import_size) run.size_estimate = *open->import_size;
    // Round PG: the whole log stands beside a filtered one.
    if (open->import_source && open->import_source->checked_log_if_available() != &open->active_source->checked_log())
      run.held_bytes = whole_log_beside(run.size_estimate, open->active_source->checked_log());
    run.disconnected = disconnected;
    run.cancelled = cancelled;
    run.models_of = open;
    open.reset();
    try {
      mine_checked_log(request, response, run);
    } catch (...) {
      // Whichever step was stopped part-way, the answer says why (round OJ).
      if (cancelled()) throw minera::OperationCancelled("another log was opened meanwhile");
      if (run.footprints_error) std::rethrow_exception(run.footprints_error);
      throw;
    }
  } catch (const std::exception& error) {
    response.status = 400;
    response.set_content(error_json(error.what()), "application/json");
  }
}

// The routes that read a model of the open log.
bool route_reads_models(const std::string& path, const httplib::Request& request) {
  static const std::set<std::string> routes{
      "/api/compare-petri", "/api/align", "/api/evaluate", "/api/petri-analysis", "/api/align-process-tree",
      "/api/align-decomposed", "/api/align-petri-anti", "/api/align-petri-multi", "/api/reduce-process-tree",
      "/api/discover-graph", "/api/decide", "/api/decision-tables", "/api/data-petri-net", "/api/pnml",
      "/api/process-tree-petri", "/api/bpmn", "/api/ptml", "/api/playout", "/api/stochastic-petri",
      "/api/stochastic-map", "/api/monte-carlo"};
  // The text about the open log names its model in one kind only.
  if (path == "/api/llm-context")
    return request.get_param_value("variant") == "petri_net" || request.get_file_value("variant").content == "petri_net";
  return routes.contains(path);
}

// Waits while the open log's models are being worked out. False (answered)
// where nobody asked for them: the client opened the log with models_later.
bool wait_for_models(const httplib::Request& request, httplib::Response& response) {
  const auto pending = [] {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    const auto open = open_log_locked();
    return open && open->models_pending;
  };
  if (!pending()) return true;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    const auto open = open_log_locked();
    if (open && open->models_pending && !open->models_refused.empty()) {
      response.status = 413;
      response.set_content(error_json(open->models_refused), "application/json");
      return false;
    }
  }
  const auto disconnected = connection_cancel_hook(request);
  // The request for them may be on its way.
  auto idle_until = std::chrono::steady_clock::now() + std::chrono::seconds(3);
  while (pending() && !(disconnected && disconnected())) {
    auto& work = models_work();
    std::unique_lock<std::mutex> lock(work.mutex);
    const auto now = std::chrono::steady_clock::now();
    if (work.running) idle_until = now + std::chrono::seconds(3);
    else if (now >= idle_until) {
      response.status = 409;
      response.set_content(error_json("the models of this log are not worked out yet; ask for them with POST /api/mine-models first"),
                           "application/json");
      return false;
    }
    work.changed.wait_for(lock, std::chrono::milliseconds(50));
  }
  return true;
}
