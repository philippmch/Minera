#undef NDEBUG
// Round LM-C41 on the app's case duration filter (POST /api/mine with
// case_duration_min and the log's step-start column): a CSV log with
// "Beginn" beside the end time counts each case from its first step's start,
// as the app's Timing does. A case Timing listed at 44 hours was left out by
// "at least 42 hours" (first end to last end: 40 h 47 min).
//
// Usage: minera_server_review_lmc41_tests <minera_server>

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
    "A1;Aufnahme;23.03.2024 13:55;2024-03-23 17:27:00\n"
    "A1;Versand;25.03.2024 08:00;2024-03-25 10:14:00\n"
    "A2;Aufnahme;23.03.2024 09:00;2024-03-23 10:00:00\n"
    "A2;Versand;23.03.2024 11:00;2024-03-23 12:00:00\n";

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
      {"delimiter", ";"}, {"case_column", "case_id"}, {"activity_column", "activity"}, {"timestamp_column", "timestamp"}};
  auto with = [&](std::vector<std::pair<std::string, std::string>> more) {
    auto all = columns;
    all.insert(all.end(), more.begin(), more.end());
    return all;
  };
  const auto whole = mine(client, kCsv, columns);
  check(cases(whole, 2), "the log opens with two cases: " + whole.substr(0, 300));
  const auto ends = mine(client, kCsv, with({{"case_duration_min", "151200"}}));
  check(cases(ends, 0), "from the first end no case lasts 42 hours: " + ends.substr(0, 300));
  const auto starts = mine(client, kCsv, with({{"case_duration_min", "151200"}, {"case_duration_start_column", "Beginn"},
                                               {"case_duration_start_day_first", "true"}}));
  check(cases(starts, 1), "from the starts A1 lasts 44 hours: " + starts.substr(0, 300));
  // Without bounds the column changes nothing and is no unknown field.
  const auto plain = mine(client, kCsv, with({{"case_duration_start_column", "Beginn"}}));
  check(cases(plain, 2), "the start column alone is accepted: " + plain.substr(0, 300));
  const auto bad = mine(client, kCsv, with({{"case_duration_min", "3600"}, {"case_duration_start_day_first", "maybe"}}));
  check(bad.rfind("400 ", 0) == 0, "day-first must be true or false: " + bad.substr(0, 300));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C41 tests passed\n";
  return 0;
}
