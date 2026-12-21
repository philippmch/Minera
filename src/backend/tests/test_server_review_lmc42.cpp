#undef NDEBUG
// Round LM-C42 on the app's path wait filter (POST /api/mine with
// path_predecessor/path_successor, a wait bound and the log's step-start
// column): a CSV log with "Beginn" beside the end time measures the wait from
// the end of one step to the start of the next, as the app's Process map and
// Timing show it. "Aufnahme -> Prüfung waiting at least 6 hours" kept a case
// whose Prüfung started 3 hours after Aufnahme ended (7 hours end to end).
//
// Usage: minera_server_review_lmc42_tests <minera_server>

#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdlib>
#include <iostream>
#include <map>
#include <string>
#include <thread>
#include <vector>

#include "httplib.h"


extern char** environ;

namespace {

int g_failures = 0;

void check(bool condition, const std::string& what) {
  if (condition) return;
  ++g_failures;
  std::cerr << "FAIL: " << what << '\n';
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

std::string mine(httplib::Client& client, const std::string& csv,
                 const std::vector<std::pair<std::string, std::string>>& fields) {
  httplib::MultipartFormDataItems items = {{"include_traces", "false", "", ""}};
  for (const auto& [name, value] : fields) items.push_back({name, value, "", ""});
  items.push_back({"log", csv, "steps.csv", "text/csv"});
  const auto result = client.Post("/api/mine", items);
  if (!result) return "no answer";
  return std::to_string(result->status) + " " + result->body;
}

bool cases(const std::string& answer, int count) {
  return answer.rfind("200 ", 0) == 0 &&
         answer.find("\"trace_count\": " + std::to_string(count) + ",") != std::string::npos;
}

const char* const kCsv =
    "case_id;activity;Beginn;timestamp\n"
    "P1;Aufnahme;23.03.2024 09:00;2024-03-23 10:00:00\n"
    "P1;Prüfung;23.03.2024 13:00;2024-03-23 17:00:00\n"
    "P2;Aufnahme;23.03.2024 09:00;2024-03-23 10:00:00\n"
    "P2;Prüfung;23.03.2024 18:00;2024-03-23 19:00:00\n";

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

  const std::vector<std::pair<std::string, std::string>> columns = {
      {"delimiter", ";"}, {"case_column", "case_id"}, {"activity_column", "activity"}, {"timestamp_column", "timestamp"},
      {"path_predecessor", "Aufnahme"}, {"path_successor", "Prüfung"}};
  auto with = [&](std::vector<std::pair<std::string, std::string>> more) {
    auto all = columns;
    all.insert(all.end(), more.begin(), more.end());
    return all;
  };
  const auto ends = mine(client, kCsv, with({{"path_min_performance", "21600"}}));
  check(cases(ends, 2), "end to end both cases wait 6 hours or more: " + ends.substr(0, 300));
  const auto starts = mine(client, kCsv, with({{"path_min_performance", "21600"}, {"path_start_column", "Beginn"},
                                               {"path_start_day_first", "true"}}));
  check(cases(starts, 1), "to Prüfung's start only P2 waits 6 hours (8): " + starts.substr(0, 300));
  const auto quick = mine(client, kCsv, with({{"path_max_performance", "10800"}, {"path_start_column", "Beginn"},
                                              {"path_start_day_first", "true"}}));
  check(cases(quick, 1), "P1 waits 3 hours to Prüfung's start: " + quick.substr(0, 300));
  const auto bad = mine(client, kCsv, with({{"path_min_performance", "3600"}, {"path_start_day_first", "maybe"}}));
  check(bad.rfind("400 ", 0) == 0, "day-first must be true or false: " + bad.substr(0, 300));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C42 tests passed\n";
  return 0;
}
