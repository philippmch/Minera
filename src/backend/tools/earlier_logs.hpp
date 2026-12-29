#pragma once

// Round PI: going back to an earlier filter, or to the whole log.
//
// Taking a filter off mines the upload once more. Its events are still there
// (import_source), but the overview was worked out anew: 2.8 seconds of 6.8
// million parcel scans for an answer the server had given a minute before. A
// log mined from the open upload now keeps the ones it replaced, with their
// answers: a mine with the same settings is answered from them at once, and
// its models too where they were found.
//
// Kept are the whole log, whose events are held anyway, and the last filtered
// ones as long as what they hold beside it stays small (kEarlierShare of the
// memory budget). They go with the log that keeps them, and the filtered ones
// first where a filter needs the room (make_room_for_filter).

// The answer of a mine whose models come later, before it was bound to its
// source (bind_answer_to_session), and the settings it was mined with.
struct KeptOverview {
  std::string settings, body, eventually_error;
};

constexpr std::size_t kMostKeptAnswerBytes = std::size_t{16} << 20;
constexpr std::size_t kMostEarlierFiltered = 3, kMostEarlierWhole = 2;
constexpr std::uint64_t kEarlierShare = 32;

// A mine's settings: every form field but the upload, what names it, and the
// request's own id. The ceiling of an inflated XES file has done its work
// once the file is read.
std::string mine_settings_key(const httplib::Request& request) {
  static const std::set<std::string_view> apart{"log",          "kept_upload", "keep_upload",
                                                "mine_ahead",   "mining_request_id", "xes_max_decompressed_bytes"};
  std::string key;
  for (const auto& [name, file] : request.files) {
    if (apart.contains(name)) continue;
    key += std::to_string(name.size()) + ':' + name + std::to_string(file.content.size()) + ':' + file.content;
  }
  return key;
}

bool holds_whole_log(const MinedSession& session) {
  return session.import_source && session.import_source->checked_log_if_available() == &session_log(session);
}

// What a session's earlier logs hold beside the whole one.
std::uint64_t earlier_logs_bytes(const MinedSession& session) {
  std::uint64_t bytes = 0;
  for (const auto& earlier : session.earlier_logs) bytes += held_beside_import(*earlier);
  return bytes;
}

// The session as it was mined, without what its views have worked out since.
// None where a model of the user's own joined it, or it holds a log of its own.
std::shared_ptr<MinedSession> as_mined(const MinedSession& session) {
  if (!session.kept_overview || !session.import_source || session.imported_model_id != 0 || !session.log_view ||
      !session.alpha_log_view) return nullptr;
  auto kept = std::make_shared<MinedSession>(session);
  kept->clustering = std::make_shared<std::shared_ptr<const ClusteringAnalysis>>();
  kept->csv_frame = std::make_shared<CsvFrameCache>();
  kept->query_database = std::make_shared<MinedSession::QueryDatabaseCache>();
  kept->waiting_work = std::make_shared<MinedSession::WaitingWorkCache>();
  kept->batch_outline = std::make_shared<MinedSession::BatchOutlineCache>();
  kept->profile_features = new_profile_features();
  if (kept->inductive_log_lazy) kept->inductive_log_lazy = std::make_shared<LazyPreparedLog>(kept->inductive_log_lazy->again());
  kept->earlier_logs.clear();
  return kept;
}

// The logs a mine of the same upload can go back to, the last one first.
std::vector<std::shared_ptr<const MinedSession>> earlier_logs_of(const std::shared_ptr<const MinedSession>& previous,
                                                                bool whole_alone = false) {
  std::vector<std::shared_ptr<const MinedSession>> all, kept;
  if (!previous) return kept;
  if (auto last = as_mined(*previous)) all.push_back(std::move(last));
  all.insert(all.end(), previous->earlier_logs.begin(), previous->earlier_logs.end());
  std::size_t whole = 0, filtered = 0;
  auto room = mine_memory_budget() / kEarlierShare;
  for (auto& log : all) {
    if (holds_whole_log(*log)) {
      if (whole++ < kMostEarlierWhole) kept.push_back(std::move(log));
      continue;
    }
    if (whole_alone || filtered == kMostEarlierFiltered) continue;
    const auto bytes = held_beside_import(*log);
    if (bytes > room) continue;
    room -= bytes;
    ++filtered;
    kept.push_back(std::move(log));
  }
  return kept;
}

// Answers a mine of the open upload with an earlier log mined with the same
// settings. False where there is none.
bool answer_from_earlier(httplib::Response& response, MineRun& run,
                         const std::shared_ptr<const minera::ActiveEventSource>& upload) {
  if (run.settings.empty()) return false;
  const auto found = std::find_if(run.earlier.begin(), run.earlier.end(), [&](const auto& log) {
    return same_upload(log->import_source.get(), upload.get()) && log->dataset == run.dataset && log->kept_overview->settings == run.settings;
  });
  if (found == run.earlier.end()) return false;
  run.stage("Writing the response");
  auto session = as_mined(**found);
  session->query_source_id = ++g_query_source_sequence;
  session->kept_upload_id = !run.kept_id.empty() ? run.kept_id : run.keep_upload ? next_kept_upload_id() : std::string();
  for (const auto& log : run.earlier)
    if (log != *found) session->earlier_logs.push_back(log);
  auto body = session->kept_overview->body;
  bind_answer_to_session(body, *session, run, session->kept_overview->eventually_error, ",\"models_pending\":true");
  publish_active_mining(run.ticket, session);
  if (run.keep_upload) response.set_header("X-Minera-Kept-Upload", session->kept_upload_id);
  response.set_content(std::move(body), "application/json");
  return true;
}
