#pragma once

// Progress of running POST /api/align requests, for GET /api/align-progress.
//
// The app's Alignments view names its request with progress_id (a UUID it
// makes) and polls the progress while it waits, so a long search shows how
// many cases are aligned instead of a still line (round LG: billing's
// Heuristics net took its full 60 s with nothing to read). The records have
// their own mutex, so a poll answers while the search runs; a poll reads
// two counts and a clock, nothing of the log.

#include <chrono>
#include <cstddef>
#include <cstdio>
#include <functional>
#include <map>
#include <mutex>
#include <stdexcept>
#include <string>

struct AlignProgressRecord {
  std::size_t settled_cases = 0;
  std::size_t total_cases = 0;
  bool counting = false;  // the variant searches have begun
  std::chrono::steady_clock::time_point started{};
};

std::mutex g_align_progress_mutex;
std::map<std::string, AlignProgressRecord> g_align_progress;  // under g_align_progress_mutex

// A progress id: 1..64 characters of letters, digits and '-' (a UUID).
inline bool valid_align_progress_id(const std::string& id) {
  if (id.empty() || id.size() > 64) return false;
  for (const char c : id)
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '-')) return false;
  return true;
}

// Held by a running /api/align that was given a progress id: records it and
// removes the record when the request ends, however it ends. At most 64
// records are kept (a client that sends more polls none of the oldest).
class AlignProgress {
 public:
  explicit AlignProgress(std::string id) : id_(std::move(id)) {
    if (id_.empty()) return;
    std::lock_guard<std::mutex> lock(g_align_progress_mutex);
    if (g_align_progress.size() >= 64 && !g_align_progress.contains(id_)) g_align_progress.erase(g_align_progress.begin());
    g_align_progress[id_] = AlignProgressRecord{0, 0, false, std::chrono::steady_clock::now()};
  }
  ~AlignProgress() {
    if (id_.empty()) return;
    std::lock_guard<std::mutex> lock(g_align_progress_mutex);
    g_align_progress.erase(id_);
  }
  AlignProgress(const AlignProgress&) = delete;
  AlignProgress& operator=(const AlignProgress&) = delete;

  // The callback for AlignmentOptions::progress; empty without an id.
  std::function<void(std::size_t, std::size_t)> callback() const {
    if (id_.empty()) return {};
    return [id = id_](std::size_t settled, std::size_t total) {
      std::lock_guard<std::mutex> lock(g_align_progress_mutex);
      const auto found = g_align_progress.find(id);
      if (found == g_align_progress.end()) return;
      found->second.settled_cases = settled;
      found->second.total_cases = total;
      found->second.counting = true;
    };
  }

 private:
  std::string id_;
};

// GET /api/align-progress?progress_id=ID
//   {"family":"ALIGN_PROGRESS","running":false}
//   {"family":"ALIGN_PROGRESS","running":true,"cases_settled":664,
//    "cases_total":1020,"elapsed_seconds":12.5}
// cases_settled and cases_total are null until the variant searches begin
// (the model's preflight). cases_settled counts the cases aligned or set
// aside; once it reaches cases_total the answer measures precision.
void handle_align_progress(const httplib::Request& request, httplib::Response& response) {
  for (const auto& [name, value] : request.params) {
    (void)value;
    if (name != "progress_id") {
      response.status = 400;
      response.set_content(error_json("align-progress takes only progress_id"), "application/json");
      return;
    }
  }
  const std::string id = request.has_param("progress_id") ? request.get_param_value("progress_id") : std::string{};
  if (!valid_align_progress_id(id)) {
    response.status = 400;
    response.set_content(error_json("align-progress: progress_id must be 1-64 letters, digits or '-'"),
                         "application/json");
    return;
  }
  response.set_header("Cache-Control", "no-store");
  AlignProgressRecord record;
  bool running = false;
  {
    std::lock_guard<std::mutex> lock(g_align_progress_mutex);
    if (const auto found = g_align_progress.find(id); found != g_align_progress.end()) {
      record = found->second;
      running = true;
    }
  }
  if (!running) {
    response.set_content("{\"family\":\"ALIGN_PROGRESS\",\"running\":false}", "application/json");
    return;
  }
  char elapsed[32];
  std::snprintf(elapsed, sizeof elapsed, "%.3f",
                std::chrono::duration<double>(std::chrono::steady_clock::now() - record.started).count());
  std::string body = "{\"family\":\"ALIGN_PROGRESS\",\"running\":true,\"cases_settled\":";
  body += record.counting ? std::to_string(record.settled_cases) : std::string("null");
  body += ",\"cases_total\":";
  body += record.counting ? std::to_string(record.total_cases) : std::string("null");
  body += ",\"elapsed_seconds\":";
  body += elapsed;
  body += '}';
  response.set_content(body, "application/json");
}
