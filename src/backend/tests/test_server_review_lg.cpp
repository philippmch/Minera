#undef NDEBUG
// Review LG: what the server sends while and after it aligns.
//
// - POST /api/align takes progress_id (1-64 letters, digits or '-'), and
//   GET /api/align-progress?progress_id=ID answers whether that request is
//   running and how many of the log's cases it has aligned or set aside;
//   for an id no running request holds it answers "running": false. Any
//   other parameter, or a malformed id, is refused.
// - The opening answer without the cases (include_traces=false) leaves out
//   a token replay path's "activity_names" when every step's id names it;
//   the complete answer keeps them.
//
// Usage: minera_server_review_lg_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdlib>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

#include "httplib.h"

extern char** environ;

namespace {

int g_failures = 0;

void expect(const std::string& label, bool ok, const std::string& detail) {
  if (ok) return;
  ++g_failures;
  std::cerr << "FAIL: " << label << "\n  " << detail << '\n';
}

int free_port() {
  if (const char* pinned = std::getenv("MINERA_TEST_SERVER_PORT"); pinned && *pinned)
    return std::atoi(pinned);
  const int socket_fd = ::socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = 0;
  if (::bind(socket_fd, reinterpret_cast<sockaddr*>(&address), sizeof address) != 0) std::abort();
  socklen_t length = sizeof address;
  ::getsockname(socket_fd, reinterpret_cast<sockaddr*>(&address), &length);
  const int port = ntohs(address.sin_port);
  ::close(socket_fd);
  return port;
}

std::string describe(const httplib::Result& result) {
  if (!result) return "no response";
  return std::to_string(result->status) + " " + result->body.substr(0, 300);
}

using Items = httplib::MultipartFormDataItems;

// Paths that the mined models do not all replay: A then B or C, sometimes
// D, sometimes C twice.
std::string xes() {
  std::string text =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n"
      "<string key=\"concept:name\" value=\"lg\"/>\n";
  const std::vector<std::vector<std::string>> paths = {
      {"A", "B", "D"}, {"A", "C", "D"}, {"A", "C", "C", "D"}, {"A", "B"}, {"A", "D", "B"}, {"A", "B", "D"}};
  int c = 0;
  for (const auto& path : paths) {
    text += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(c++) + "\"/>";
    int minute = 0;
    for (const auto& activity : path)
      text += "<event><string key=\"concept:name\" value=\"" + activity +
              "\"/><date key=\"time:timestamp\" value=\"2024-01-01T00:0" + std::to_string(minute++) +
              ":00.000+00:00\"/></event>";
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

std::size_t count_of(const std::string& text, const std::string& needle) {
  std::size_t n = 0;
  for (auto at = text.find(needle); at != std::string::npos; at = text.find(needle, at + 1)) ++n;
  return n;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const int port = free_port();
  const std::string port_text = std::to_string(port);
  std::vector<std::string> args = {argv[1], "--port", port_text, "--frontend", "/nonexistent-minera-frontend"};
  std::vector<char*> raw;
  for (auto& arg : args) raw.push_back(arg.data());
  raw.push_back(nullptr);
  pid_t server = 0;
  if (::posix_spawn(&server, argv[1], nullptr, nullptr, raw.data(), environ) != 0) {
    std::cerr << "cannot start " << argv[1] << '\n';
    return 2;
  }
  httplib::Client client("127.0.0.1", port);
  client.set_read_timeout(120, 0);
  bool ready = false;
  for (int attempt = 0; attempt < 200 && !ready; ++attempt) {
    if (auto result = client.Get("/api/version"); result && result->status == 200) ready = true;
    else std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  if (!ready) {
    std::cerr << "FAIL: server answers /api/version\n";
    ::kill(server, SIGTERM);
    return 1;
  }

  const auto mine = [&](bool include_traces) {
    Items items = {{"log", xes(), "lg.xes", "application/octet-stream"},
                   {"include_traces", include_traces ? "true" : "false", "", ""}};
    return client.Post("/api/mine", items);
  };
  {
    const auto full = mine(true);
    expect("complete mine answer names each replayed path",
           full && full->status == 200 && count_of(full->body, "\"activity_names\"") > 0, describe(full));
    const auto compact = mine(false);
    expect("mine answer without the cases leaves the names to the ids",
           compact && compact->status == 200 && compact->body.find("\"token_replay\"") != std::string::npos &&
               compact->body.find("\"variants\"") != std::string::npos &&
               count_of(compact->body, "\"activity_names\"") == 0,
           describe(compact));
  }
  {
    const auto align = client.Post("/api/align?miner=inductive&progress_id=0f1e2d3c-aaaa-bbbb-cccc-0123456789ab", "",
                                   "application/x-www-form-urlencoded");
    expect("align takes a progress id",
           align && align->status == 200 && align->body.find("\"computed\": true") != std::string::npos,
           describe(align));
    const auto bad = client.Post("/api/align?miner=inductive&progress_id=not%20an%20id", "",
                                 "application/x-www-form-urlencoded");
    expect("align refuses a malformed progress id", bad && bad->status == 400, describe(bad));
    const auto idle = client.Get("/api/align-progress?progress_id=0f1e2d3c-aaaa-bbbb-cccc-0123456789ab");
    expect("a finished request is no longer running",
           idle && idle->status == 200 && idle->body == "{\"family\":\"ALIGN_PROGRESS\",\"running\":false}",
           describe(idle));
    const auto missing = client.Get("/api/align-progress");
    expect("align-progress needs an id", missing && missing->status == 400, describe(missing));
    const auto extra = client.Get("/api/align-progress?progress_id=abc&stage=1");
    expect("align-progress takes only progress_id", extra && extra->status == 400, describe(extra));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LG server checks passed\n";
  return 0;
}
