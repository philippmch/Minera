#undef NDEBUG
// Review KW: logs whose lifecycle transitions are statuses of a step (BPIC
// 2013 incidents: "Accepted" with "In Progress", "Wait - User", ...), and the
// Resources view's network on a log with more people than it can draw.
//
// - activity_with_lifecycle=true names each step "<activity>+<transition>"
//   before every other filter; events without a transition keep their name.
// - With sna_skip_missing_resources=true (what the Resources view sends) a
//   log with more resources than sna_max_resources keeps the ones with the
//   most events and says so; the reference route still refuses.
//
// Usage: minera_server_review_kw_tests <minera_server>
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

const std::string kLog = R"(<?xml version="1.0" encoding="UTF-8"?>
<log xes.version="1.0">
  <trace><string key="concept:name" value="1"/>
    <event><string key="concept:name" value="Queued"/><string key="lifecycle:transition" value="Awaiting Assignment"/><string key="org:resource" value="Ann"/><date key="time:timestamp" value="2024-01-01T08:00:00.000+00:00"/></event>
    <event><string key="concept:name" value="Accepted"/><string key="lifecycle:transition" value="In Progress"/><string key="org:resource" value="Bob"/><date key="time:timestamp" value="2024-01-01T09:00:00.000+00:00"/></event>
    <event><string key="concept:name" value="Accepted"/><string key="lifecycle:transition" value="Wait - User"/><string key="org:resource" value="Bob"/><date key="time:timestamp" value="2024-01-01T10:00:00.000+00:00"/></event>
    <event><string key="concept:name" value="Completed"/><string key="org:resource" value="Cid"/><date key="time:timestamp" value="2024-01-01T11:00:00.000+00:00"/></event>
  </trace>
  <trace><string key="concept:name" value="2"/>
    <event><string key="concept:name" value="Accepted"/><string key="lifecycle:transition" value="In Progress"/><string key="org:resource" value="Bob"/><date key="time:timestamp" value="2024-01-02T09:00:00.000+00:00"/></event>
    <event><string key="concept:name" value="Completed"/><string key="lifecycle:transition" value="Closed"/><string key="org:resource" value="Ann"/><date key="time:timestamp" value="2024-01-02T10:00:00.000+00:00"/></event>
  </trace>
</log>
)";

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

  {
    const Items items = {{"log", kLog, "statuses.xes", "application/octet-stream"},
                         {"include_traces", "false", "", ""},
                         {"activity_with_lifecycle", "true", "", ""}};
    const auto result = client.Post("/api/mine", items);
    expect("steps named by activity and status",
           result && result->status == 200 &&
               result->body.find("\"Accepted+In Progress\"") != std::string::npos &&
               result->body.find("\"Accepted+Wait - User\"") != std::string::npos &&
               result->body.find("\"Completed+Closed\"") != std::string::npos &&
               result->body.find("\"Completed\"") != std::string::npos &&
               result->body.find("\"Accepted\"") == std::string::npos,
           describe(result));
  }
  {
    const Items items = {{"log", kLog, "statuses.xes", "application/octet-stream"},
                         {"include_traces", "false", "", ""},
                         {"activity_with_lifecycle", "true", "", ""},
                         {"remove_activities_json", R"(["Accepted+Wait - User"])", "", ""}};
    const auto result = client.Post("/api/mine", items);
    expect("other filters see the new names",
           result && result->status == 200 &&
               result->body.find("\"Accepted+Wait - User\"") == std::string::npos &&
               result->body.find("\"Accepted+In Progress\"") != std::string::npos,
           describe(result));
  }
  {
    const Items items = {{"log", kLog, "statuses.xes", "application/octet-stream"},
                         {"include_traces", "false", "", ""},
                         {"activity_with_lifecycle", "maybe", "", ""}};
    const auto result = client.Post("/api/mine", items);
    expect("other values are refused", result && result->status == 400, describe(result));
  }
  {
    const Items items = {{"log", kLog, "statuses.xes", "application/octet-stream"},
                         {"include_traces", "false", "", ""}};
    const auto result = client.Post("/api/mine", items);
    expect("mine the log as it is", result && result->status == 200 &&
               result->body.find("\"Accepted+In Progress\"") == std::string::npos, describe(result));
  }
  const std::string route =
      "/api/organizational-sna?sna_variant=handover&sna_activity_attribute=concept%3Aname"
      "&sna_resource_attribute=org%3Aresource&sna_beta=0&sna_metric_normalization=false&sna_max_resources=2";
  {
    const auto result = client.Post(route);
    expect("the reference route refuses more resources than its bound",
           result && result->status == 400 && result->body.find("resource bound exceeded") != std::string::npos,
           describe(result));
  }
  {
    const auto result = client.Post(route + "&sna_skip_missing_resources=true");
    expect("the Resources view keeps the most active people",
           result && result->status == 200 && result->body.find("\"Ann\"") != std::string::npos &&
               result->body.find("\"Bob\"") != std::string::npos &&
               result->body.find("\"Cid\"") == std::string::npos &&
               result->body.find("showing the 2 resources with the most events out of 3") != std::string::npos,
           describe(result));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review KW server checks passed\n";
  return 0;
}
