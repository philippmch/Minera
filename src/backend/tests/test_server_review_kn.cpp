#undef NDEBUG
// Review KN: the plain Declare check and simulation ask for small responses.
//
// - X-Minera-Omit-Prepared-Log: 1 on /api/declare-workbench and
//   /api/monte-carlo-workbench leaves the source's prepared tables, logs and
//   stream (and the source XES export) out: on a 4 MB XES log the Declare
//   response fell from about 270 MB to 13 MB. The result is the same.
// - Without the header the responses keep every echo, as before.
//
// Usage: minera_server_review_kn_tests <minera_server>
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

const std::string kLog =
    "case_id,activity,timestamp\n"
    "1,A,2024-01-01T08:00:00Z\n1,B,2024-01-01T09:00:00Z\n"
    "2,A,2024-01-02T08:00:00Z\n2,B,2024-01-02T11:00:00Z\n"
    "3,A,2024-01-03T08:00:00Z\n";
const std::string kRules =
    R"({"rules":{"response":[{"first":"A","second":"B","binary":true,"support":2,"confidence":2}]}})";
const std::string kNet =
    R"(<?xml version="1.0"?><pnml><net id="n" type="http://www.pnml.org/version-2009/grammar/pnmlcoremodel"><page id="g">)"
    R"(<place id="p0"><initialMarking><text>1</text></initialMarking></place><place id="p1"/><place id="p2"/>)"
    R"(<transition id="a"><name><text>A</text></name></transition><transition id="b"><name><text>B</text></name></transition>)"
    R"(<arc id="1" source="p0" target="a"/><arc id="2" source="a" target="p1"/><arc id="3" source="p1" target="b"/><arc id="4" source="b" target="p2"/>)"
    R"(</page><finalmarkings><marking><place idref="p2"><text>1</text></place></marking></finalmarkings></net></pnml>)";

std::string member(const std::string& body, const std::string& from, const std::string& to) {
  const auto start = body.find(from);
  if (start == std::string::npos) return "missing " + from;
  const auto end = body.find(to, start);
  return body.substr(start, end == std::string::npos ? std::string::npos : end - start);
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

  const httplib::Headers light = {{"X-Minera-Omit-Prepared-Log", "1"}};
  {
    const Items declare = {{"model_file", kRules, "rules.json", "application/json"},
                           {"input_file", kLog, "log.csv", "text/csv"},
                           {"operation", "conformance", "", ""},
                           {"include_diagnostics", "true", "", ""}};
    const auto full = client.Post("/api/declare-workbench", declare);
    const auto small = client.Post("/api/declare-workbench", light, declare);
    expect("Declare check answers", full && full->status == 200 && small && small->status == 200, describe(small));
    if (full && small) {
      expect("full Declare response keeps the prepared log", full->body.find("\"prepared_log\":{") != std::string::npos, describe(full));
      expect("light Declare response leaves it out", small->body.find("\"prepared_log\":null") != std::string::npos &&
             small->body.find("\"checked_table\":null") != std::string::npos && small->body.find("\"source_xes\":null") != std::string::npos, describe(small));
      expect("light Declare response is smaller", small->body.size() < full->body.size(), std::to_string(small->body.size()) + " vs " + std::to_string(full->body.size()));
      expect("same Declare result", member(small->body, "\"result\":", ",\"generated_conformance\"") == member(full->body, "\"result\":", ",\"generated_conformance\""),
             member(small->body, "\"result\":", ",\"generated_conformance\""));
      expect("case 3 breaks the response rule", small->body.find("\"is_fit\":false") != std::string::npos, describe(small));
    }
  }
  {
    const Items simulate = {{"model_file", kNet, "net.pnml", "application/xml"},
                            {"log", kLog, "log.csv", "text/csv"},
                            {"operation", "simulate_log", "", ""},
                            {"options_json", R"({"simulations":5,"activity_key":"activity","timestamp_key":"timestamp"})", "", ""}};
    const auto full = client.Post("/api/monte-carlo-workbench", simulate);
    const auto small = client.Post("/api/monte-carlo-workbench", light, simulate);
    expect("simulation answers", full && full->status == 200 && small && small->status == 200, describe(small));
    if (full && small) {
      expect("full simulation response keeps the prepared log", full->body.find("\"prepared_log\":{") != std::string::npos, describe(full));
      expect("light simulation response leaves it out", small->body.find("\"prepared_log\":null") != std::string::npos &&
             small->body.find("\"source_xes\":null") != std::string::npos, describe(small));
      expect("light simulation still returns the generated log", small->body.find("\"generated_xes\":\"") != std::string::npos &&
             small->body.find("\"simulated_cases\":5") != std::string::npos, describe(small));
    }
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review KN server checks passed\n";
  return 0;
}
