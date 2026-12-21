#undef NDEBUG
// Round LM-C40 on the app's XES download (GET /api/xes with the app's
// xes_keep_offsets=true and xes_standard_roles=true): an XES log downloads as
// a CSV log does. xes_standard_roles was read only for a CSV log, so the
// app's download of every log opened from XES was refused as "unknown or
// inapplicable /api/xes parameter: xes_standard_roles". An XES log keeps its
// own keys with it; a CSV log's resource still goes out as org:resource.
//
// Usage: minera_server_review_lmc40_tests <minera_server>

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

int mine(httplib::Client& client, const std::string& csv, const std::string& name) {
  httplib::MultipartFormDataItems items = {{"include_traces", "false", "", ""}, {"log", csv, name, "text/csv"}};
  const auto result = client.Post("/api/mine", items);
  return result ? result->status : -1;
}

struct Answer {
  int status = -1;
  std::string type, body;
};

Answer get(httplib::Client& client, const std::string& path) {
  const auto result = client.Get(path);
  if (!result) return {};
  return {result->status, result->get_header_value("Content-Type"), result->body};
}

int mine_xes(httplib::Client& client, const std::string& xes, const std::string& name) {
  // As the app opens an XES log: on its own offsets (round LM-C4).
  httplib::MultipartFormDataItems items = {{"include_traces", "false", "", ""}, {"xes_keep_offsets", "true", "", ""}, {"log", xes, name, "application/xml"}};
  const auto result = client.Post("/api/mine", items);
  return result ? result->status : -1;
}

const char* const kXes = R"(<?xml version="1.0" encoding="UTF-8"?>
<log xes.version="1849-2016" xmlns="http://www.xes-standard.org/">
  <trace>
    <string key="concept:name" value="A1"/>
    <event>
      <string key="concept:name" value="Aufnahme"/>
      <string key="Bearbeiter" value="Huber"/>
      <date key="time:timestamp" value="2024-03-23T17:27:00.000+01:00"/>
      <string key="Beginn" value="23.03.2024 13:55"/>
    </event>
    <event>
      <string key="concept:name" value="Versand"/>
      <string key="org:resource" value="Kaya"/>
      <date key="time:timestamp" value="2024-03-25T10:14:00.000+01:00"/>
    </event>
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
  const std::string app = "/api/xes?xes_keep_offsets=true&xes_standard_roles=true";

  check(mine_xes(client, kXes, "steps.xes") == 200, "the XES log opens");
  const auto plain = get(client, app);
  check(plain.status == 200 && plain.type == "application/xml", "XES log, the app's download: " + std::to_string(plain.status) + " " + plain.body.substr(0, 200));
  // Its own keys and texts, its own offsets.
  check(plain.body.find("<string key=\"Bearbeiter\" value=\"Huber\"/>") != std::string::npos &&
            plain.body.find("<string key=\"org:resource\" value=\"Kaya\"/>") != std::string::npos &&
            plain.body.find("<string key=\"Beginn\" value=\"23.03.2024 13:55\"/>") != std::string::npos &&
            plain.body.find("2024-03-23T17:27:00+01:00") != std::string::npos,
        "the XES log's keys, texts and offsets kept: " + plain.body);
  const auto fast = get(client, app + "&xes_compress=true&xes_compress_fast=true");
  check(fast.status == 200 && fast.type == "application/gzip" && fast.body.compare(0, 3, "\x1f\x8b\x08") == 0,
        "XES log, gzipped: " + std::to_string(fast.status));
  // The parameter's own values are still checked.
  const auto bad = get(client, "/api/xes?xes_standard_roles=maybe");
  check(bad.status == 400, "xes_standard_roles=maybe refused: " + bad.body);

  // A CSV log: its resource as org:resource, as before.
  const std::string csv = "case_id,activity,timestamp,resource\nA1,Aufnahme,2024-03-23 17:27:00,Huber\nA1,Versand,2024-03-25 10:14:00,Kaya\n";
  check(mine(client, csv, "steps.csv") == 200, "the CSV log opens");
  const auto table = get(client, app);
  check(table.status == 200 && table.body.find("<string key=\"org:resource\" value=\"Huber\"/>") != std::string::npos,
        "CSV log: resource as org:resource: " + table.body.substr(0, 600));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C40 tests passed\n";
  return 0;
}
