#pragma once

// Round LM-C148: the logs that other pages of the app show.
//
// The server answers from one open log (g_session). With two logs open in two
// tabs, the first tab's views, downloads and checks then came from the log of
// the second. A page therefore names the log it shows with each request,
//
//   X-Minera-Log: RUN_ID.SOURCE_ID   (SOURCE_ID alone where the page does not
//                                     know the run, "none" while it shows no log),
//
// and is answered from that one. A log that another page mines over stays held
// beside the open one, as long as these logs are few and small beside the
// memory there is. A page whose log is gone (let go, or the server started
// again) is told so with a 409 it recognises, and opens its log again. A
// request without the header reads the open log and keeps nothing, as before.

// The logs of other pages, the one last open first (under g_session_mutex).
std::vector<std::shared_ptr<const MinedSession>> g_page_logs;
constexpr std::size_t kMaxPageLogs = 3;
// The text matches PAGE_LOG_GONE_MESSAGE in the frontend's page-log.ts.
constexpr const char* kPageLogGone = "The server no longer holds the log this page shows; open it again.";

struct PageLogRequest {
  bool from_page = false;
  // The log the page shows; 0 (no log has it) for one of an earlier run.
  std::optional<std::uint64_t> source_id;
  bool gone = false;  // the route asked for it and it was not there
};
thread_local PageLogRequest t_page_log;

// The page log of the request this thread answers.
class PageLogScope {
 public:
  explicit PageLogScope(const httplib::Request& request) {
    t_page_log = {};
    if (!request.has_header("X-Minera-Log")) return;
    t_page_log.from_page = true;
    const auto named = request.get_header_value("X-Minera-Log");
    if (named == "none") return;
    t_page_log.source_id = 0;
    const auto run = minera::analysis_trace_run_id() + ".";
    if (named.find('.') != std::string::npos && !named.starts_with(run)) return;
    std::uint64_t id = 0;
    const auto* end = named.data() + named.size();
    const auto [at, error] = std::from_chars(named.data() + (named.starts_with(run) ? run.size() : 0), end, id);
    if (error == std::errc() && at == end) t_page_log.source_id = id;
  }
  ~PageLogScope() { t_page_log = {}; }
  PageLogScope(const PageLogScope&) = delete;
  PageLogScope& operator=(const PageLogScope&) = delete;
};

// With g_session_mutex held: the log with this id, open or of another page.
std::shared_ptr<const MinedSession> held_log_locked(std::uint64_t source_id) {
  if (g_session && g_session->query_source_id == source_id) return g_session;
  for (const auto& log : g_page_logs)
    if (log->query_source_id == source_id) return log;
  return nullptr;
}

// With g_session_mutex held: the log this request is about.
std::shared_ptr<const MinedSession> open_log_locked() {
  if (!t_page_log.source_id) return g_session;
  auto log = held_log_locked(*t_page_log.source_id);
  if (!log) t_page_log.gone = true;
  return log;
}

// With g_session_mutex held: puts `next`, the same log with another model, in
// the place of `log`. False where that one is no longer held.
bool replace_log_locked(const std::shared_ptr<const MinedSession>& log, std::shared_ptr<const MinedSession> next) {
  if (g_session == log) {
    g_session = std::move(next);
    return true;
  }
  const auto found = std::find(g_page_logs.begin(), g_page_logs.end(), log);
  if (found == g_page_logs.end()) return false;
  *found = std::move(next);
  return true;
}

std::uint64_t held_session_bytes(const MinedSession& session);
std::uint64_t mine_memory_budget();

std::uint64_t page_logs_bytes_locked() {
  std::uint64_t bytes = 0;
  for (const auto& log : g_page_logs) bytes += held_session_bytes(*log);
  return bytes;
}

// With g_session_mutex held: keeps the log of a page that did not ask for it
// to be replaced. What is let go for it is moved into `garbage`, destroyed by
// the caller after unlocking.
void keep_page_log_locked(const std::shared_ptr<const MinedSession>& log,
                          std::vector<std::shared_ptr<const void>>& garbage) {
  if (!log || !log->mined_by_page) return;
  g_page_logs.insert(g_page_logs.begin(), log);
  while (!g_page_logs.empty() &&
         (g_page_logs.size() > kMaxPageLogs || page_logs_bytes_locked() > mine_memory_budget() / 8)) {
    garbage.push_back(std::move(g_page_logs.back()));
    g_page_logs.pop_back();
  }
}

// With g_session_mutex held: a page is about to replace its log, which becomes
// the open one if another page's is.
void open_page_log_locked(std::vector<std::shared_ptr<const void>>& garbage) {
  if (!t_page_log.source_id || (g_session && g_session->query_source_id == *t_page_log.source_id)) return;
  const auto found = std::find_if(g_page_logs.begin(), g_page_logs.end(), [](const auto& log) {
    return log->query_source_id == *t_page_log.source_id;
  });
  if (found == g_page_logs.end()) return;
  auto log = std::move(*found);
  g_page_logs.erase(found);
  std::swap(log, g_session);
  keep_page_log_locked(log, garbage);
  garbage.push_back(std::move(log));
}

void answer_page_log_gone(httplib::Response& response);
