#undef NDEBUG
// Review KO: a real log's temporal profile can be checked again.
//
// - The Behavior view checks the open log against its own temporal profile.
//   A profile of a real log (receipt.xes: 27 activities, 40 KB) is longer
//   than a URL (414) or a form body (413) may be, both 8 KB, so
//   /api/analyze-behavior's temporal_conformance takes the profile as the
//   JSON request body when temporal_profile_json is not a field.
// - The field still works for small profiles, as before.
//
// Usage: minera_server_review_ko_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <regex>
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

// 40 cases of 30 steps one minute apart; in case 39 the second step comes
// 1,000 minutes after the first.
std::string long_log() {
  std::string csv = "case,act,ts\n";
  char line[96];
  for (int c = 0; c < 40; ++c) {
    int minute = 0;
    for (int a = 0; a < 30; ++a) {
      minute += (c == 39 && a == 1) ? 1000 : 1;
      std::snprintf(line, sizeof line, "%d,Step %02d,2024-01-%02dT%02d:%02d:00Z\n", c, a, 1 + c % 28, minute / 60 % 24, minute % 60);
      csv += line;
    }
  }
  return csv;
}

std::string query(const std::vector<std::pair<std::string, std::string>>& fields) {
  std::string text;
  for (const auto& [key, value] : fields) text += (text.empty() ? "" : "&") + key + "=" + httplib::detail::encode_query_param(value);
  return text;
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

  const httplib::MultipartFormDataItems upload = {{"log", long_log(), "steps.csv", "text/csv"},
                                                  {"include_traces", "false", "", ""},
                                                  {"case_column", "case", "", ""},
                                                  {"activity_column", "act", "", ""},
                                                  {"timestamp_column", "ts", "", ""}};
  const auto mined = client.Post("/api/mine", upload);
  expect("the log opens", mined && mined->status == 200, describe(mined));
  const auto schema = client.Get("/api/log-query/schema");
  std::smatch match;
  const std::string schema_body = schema ? schema->body : std::string();
  const std::regex source_pattern("\"source_id\":\"([^\"]*)\"");
  const std::string source_id = std::regex_search(schema_body, match, source_pattern) ? std::string(match[1]) : "";
  expect("the schema names the source", !source_id.empty(), schema_body.substr(0, 200));

  const auto discovered = client.Post("/api/analyze-behavior?" + query({{"family", "temporal_profile"}, {"source_id", source_id},
                                                                        {"variant", "log"}, {"include_traces", "false"}}), "", "text/plain");
  expect("the profile is discovered", discovered && discovered->status == 200, describe(discovered));
  std::string profile;
  if (discovered && discovered->status == 200) {
    const auto start = discovered->body.find("\"profile\":");
    const auto end = discovered->body.rfind(']');
    if (start != std::string::npos && end != std::string::npos && end > start)
      profile = discovered->body.substr(start + 10, end + 1 - start - 10);
  }
  expect("the profile is longer than a URL may be", profile.size() > 8192, std::to_string(profile.size()) + " bytes");

  const std::string check = "/api/analyze-behavior?" + query({{"family", "temporal_conformance"}, {"source_id", source_id},
                                                               {"variant", "log"}, {"include_traces", "false"}, {"temporal_zeta", "3"}});
  const auto in_body = client.Post(check, profile, "application/json");
  expect("a long profile is checked from the request body", in_body && in_body->status == 200, describe(in_body));
  if (in_body && in_body->status == 200) {
    expect("the slow case is flagged", in_body->body.find("\"case_id\":\"39\"") != std::string::npos &&
           in_body->body.find("\"deviation_count\":0") == std::string::npos, in_body->body.substr(0, 400));
    expect("no other case is flagged", in_body->body.find("\"case_id\":\"38\"") == std::string::npos, in_body->body.substr(0, 400));
  }
  const auto in_url = client.Post(check + "&temporal_profile_json=" + httplib::detail::encode_query_param(profile), "", "text/plain");
  expect("the same profile in the URL is too long", in_url && in_url->status == 414, describe(in_url));

  const std::string small = R"([["Step 00","Step 01",60.0,1.0]])";
  const auto field = client.Post(check + "&temporal_profile_json=" + httplib::detail::encode_query_param(small), "", "text/plain");
  expect("a small profile still works as a field", field && field->status == 200 && field->body.find("\"case_id\":\"39\"") != std::string::npos, describe(field));
  const auto missing = client.Post(check, "", "text/plain");
  expect("no profile at all is an error", missing && missing->status == 400 && missing->body.find("temporal_profile_json is required") != std::string::npos, describe(missing));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review KO server checks passed\n";
  return 0;
}
