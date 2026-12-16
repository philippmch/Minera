#undef NDEBUG
// Review LF: what the server sends and how it groups cases.
//
// - Answers without the cases (include_traces=false: /api/mine and the
//   discovery routes) also leave out "log_attribute_details", the typed and
//   nested form of the log's own attributes; the complete answer keeps it.
// - POST /api/profile-clustering takes profile_scale_numeric=true, which
//   rescales numeric attribute features to 0..1 (the diagnostics say so) so
//   a large amount no longer decides the groups alone; any other value than
//   true or false is refused.
// - POST /api/align with skip_unaligned=true lists, in unaligned_variants,
//   "total_time_reached": true for the cases the total time did not reach.
//
// Usage: minera_server_review_lf_tests <minera_server>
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

// Two paths in turn, an amount that rises case by case, and a log-level
// attribute with nested children.
std::string xes() {
  std::string text =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n"
      "<list key=\"meta_stats\"><values><float key=\"r1\" value=\"1.5\"/><float key=\"r2\" value=\"2.5\"/></values></list>\n"
      "<string key=\"concept:name\" value=\"lf\"/>\n";
  for (int c = 0; c < 8; ++c) {
    text += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(c) + "\"/>";
    const char* second = c % 2 ? "C" : "B";
    int minute = 0;
    for (const char* activity : {"A", second}) {
      text += "<event><string key=\"concept:name\" value=\"" + std::string(activity) +
              "\"/><date key=\"time:timestamp\" value=\"2024-01-01T00:0" + std::to_string(minute++) +
              ":00.000+00:00\"/><float key=\"amount\" value=\"" + std::to_string(c * 10000) + ".0\"/></event>";
    }
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

std::string source_id(const httplib::Result& result) {
  if (!result) return {};
  const std::string key = "\"source_id\":\"";
  const auto at = result->body.find(key);
  if (at == std::string::npos) return {};
  const auto from = at + key.size();
  return result->body.substr(from, result->body.find('"', from) - from);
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
    Items items = {{"log", xes(), "lf.xes", "application/octet-stream"},
                   {"include_traces", include_traces ? "true" : "false", "", ""}};
    return client.Post("/api/mine", items);
  };
  {
    const auto full = mine(true);
    expect("complete mine answer keeps the log attribute details",
           full && full->status == 200 && full->body.find("\"log_attribute_details\"") != std::string::npos &&
               full->body.find("meta_stats") != std::string::npos,
           describe(full));
    const auto compact = mine(false);
    expect("mine answer without the cases leaves the details out",
           compact && compact->status == 200 && compact->body.find("\"log_attribute_details\"") == std::string::npos &&
               compact->body.find("\"log_attributes\"") != std::string::npos,
           describe(compact));
    const std::string id = source_id(compact);
    const auto discover = [&](const std::string& flag) {
      return client.Post("/api/discover-workflow?family=inductive&source_id=" + id + flag, "",
                         "application/x-www-form-urlencoded");
    };
    const auto short_answer = discover("&include_traces=false");
    const auto long_answer = discover("");
    expect("discovery without the cases leaves the details out",
           short_answer && short_answer->status == 200 &&
               short_answer->body.find("\"log_attribute_details\"") == std::string::npos,
           describe(short_answer));
    expect("complete discovery keeps them",
           long_answer && long_answer->status == 200 &&
               long_answer->body.find("\"log_attribute_details\"") != std::string::npos,
           describe(long_answer));

    const auto cluster = [&](const std::string& extra) {
      return client.Post("/api/profile-clustering?profile_cluster_count=2&profile_event_string_attributes=concept%3Aname"
                         "&profile_event_numeric_attributes=amount&source_id=" + id + extra,
                         "", "application/x-www-form-urlencoded");
    };
    const auto raw = cluster("");
    const auto scaled = cluster("&profile_scale_numeric=true");
    expect("raw clustering answers without the note",
           raw && raw->status == 200 && raw->body.find("rescaled") == std::string::npos, describe(raw));
    expect("scaled clustering says so",
           scaled && scaled->status == 200 && scaled->body.find("numeric attributes rescaled to 0..1") != std::string::npos,
           describe(scaled));
    expect("scaled clustering groups the cases by path",
           scaled && (scaled->body.find("[0, 2, 4, 6]") != std::string::npos ||
                      scaled->body.find("[0,2,4,6]") != std::string::npos),
           scaled ? scaled->body.substr(0, 400) : "no response");
    const auto bad = cluster("&profile_scale_numeric=maybe");
    expect("profile_scale_numeric takes only true or false", bad && bad->status == 400, describe(bad));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LF server checks passed\n";
  return 0;
}
