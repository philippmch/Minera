#undef NDEBUG
// Review LT: case profiles on big logs.
//
// The app asks to group up to 1,000,000 cases (Road Traffic Fines' 150,370
// group in seconds now); the server takes that bound, and refuses in words
// a log whose frame view would not fit its memory budget (a sparse wide log
// under a small --mine-memory-budget) before building any of it, while the
// same log groups under a larger budget.
//
// Usage: minera_server_review_lt_tests <minera_server>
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
#include <utility>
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

struct Server {
  pid_t pid = 0;
  int port = 0;
};

Server start(const std::string& binary, const std::vector<std::string>& extra) {
  Server server;
  server.port = free_port();
  std::vector<std::string> args = {binary, "--port", std::to_string(server.port), "--frontend",
                                   "/nonexistent-minera-frontend"};
  args.insert(args.end(), extra.begin(), extra.end());
  std::vector<char*> raw;
  for (auto& arg : args) raw.push_back(arg.data());
  raw.push_back(nullptr);
  if (::posix_spawn(&server.pid, binary.c_str(), nullptr, nullptr, raw.data(), environ) != 0) {
    std::cerr << "cannot start " << binary << '\n';
    std::exit(2);
  }
  httplib::Client client("127.0.0.1", server.port);
  for (int attempt = 0; attempt < 200; ++attempt) {
    if (auto result = client.Get("/api/version"); result && result->status == 200) return server;
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  std::cerr << "FAIL: server answers /api/version\n";
  ::kill(server.pid, SIGTERM);
  std::exit(1);
}

void stop(const Server& server) {
  ::kill(server.pid, SIGTERM);
  int status = 0;
  ::waitpid(server.pid, &status, 0);
}



// 400 cases of 5 events over 80 mostly empty columns: cheap to open, but
// every column of every event in the frame view.
std::string sparse_wide_csv() {
  std::string text = "case,activity,time";
  for (int i = 0; i < 80; ++i) text += ",c" + std::to_string(i);
  text += "\n";
  for (int c = 0; c < 400; ++c)
    for (int e = 0; e < 5; ++e) {
      text += "C" + std::to_string(c) + "," + std::string(1, static_cast<char>('A' + (c + e) % 5)) + ",2024-01-0" +
              std::to_string(1 + e) + " 10:00:00";
      for (int i = 0; i < 80; ++i) text += (i == (c * 7 + e * 3) % 80) ? ",x" : ",";
      text += "\n";
    }
  return text;
}

std::string open_and_group(const std::string& binary, const std::string& budget, int& status) {
  const auto server = start(binary, {"--mine-memory-budget", budget});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  Items items = {{"log", sparse_wide_csv(), "wide.csv", "text/csv"},
                 {"include_traces", "false", "", ""},
                 {"case_column", "case", "", ""},
                 {"activity_column", "activity", "", ""},
                 {"timestamp_column", "time", "", ""}};
  const auto opened = client.Post("/api/mine", items);
  expect("open the sparse wide log under " + budget, opened && opened->status == 200, describe(opened));
  const auto schema = client.Get("/api/log-query/schema");
  std::string source;
  if (schema && schema->status == 200) {
    const auto at = schema->body.find("\"source_id\":");
    const auto open = schema->body.find('"', at + 12);
    source = schema->body.substr(open + 1, schema->body.find('"', open + 1) - open - 1);
  }
  const auto grouped = client.Post(
      "/api/profile-clustering?profile_variant=sklearn_profiles&profile_activity_attribute=concept%3Aname&"
      "profile_cluster_count=3&profile_max_traces=1000000&profile_scale_numeric=true&profile_skip_identifiers=true&"
      "include_cases=true&source_id=" + source,
      "", "text/plain");
  status = grouped ? grouped->status : 0;
  stop(server);
  return grouped ? grouped->body : std::string();
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const std::string binary = argv[1];
  int status = 0;
  // Planned at about 51 MiB to open; its frame view at 400 bytes a cell
  // (2,000 events x 85 cells) would take about 65 MiB.
  const auto refused = open_and_group(binary, "60M", status);
  expect("a view past the budget is refused", status == 400, std::to_string(status) + " " + refused.substr(0, 300));
  expect("the refusal names the bound and the log's size",
         refused.find("memory bound exceeded (400 cases, 2000 events)") != std::string::npos, refused.substr(0, 300));
  const auto grouped = open_and_group(binary, "200M", status);
  expect("the same log groups under a larger budget", status == 200, std::to_string(status) + " " + grouped.substr(0, 300));
  expect("a million cases is within the server's bound", grouped.find("safety bound") == std::string::npos,
         grouped.substr(0, 300));
  expect("the grouping answers with its groups", grouped.find("\"PROFILE_CLUSTERING\"") != std::string::npos,
         grouped.substr(0, 300));
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_server_review_lt_tests: all passed\n";
  return 0;
}
