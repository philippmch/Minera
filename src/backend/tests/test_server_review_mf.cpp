#undef NDEBUG
// Review MF: the views a big log opens on answer sooner.
//
// - The Behavior view's timing check sends conformance_only=true: the answer
//   then leaves out the log's analysis and the native copy of the
//   deviations, and writes them compactly (each pair once, each trace as
//   [case, pair, elapsed, distance, ...]); the full answer is unchanged,
//   and the compact one names the same deviations. Another value is refused.
// - The Process models view's Inductive discovery answers the same on a log
//   that needs no preparation and on one keyed by another attribute.
//
// Usage: minera_server_review_mf_tests <minera_server>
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

// 120 cases of three to six steps over a few days; a few cases take far
// longer between their steps, so the timing check finds deviations.
std::string csv() {
  std::string text = "case_id,activity,timestamp,team\n";
  const char* steps[] = {"Register", "Check", "Decide", "Notify", "Archive", "Check"};
  for (int c = 0; c < 120; ++c) {
    const int length = 3 + c % 4;
    for (int e = 0; e < length; ++e) {
      const int hour = e * (c % 17 == 0 ? 9 : 2) + c % 3;
      const std::string day = "2024-02-" + std::string(1 + hour / 24 < 10 ? "0" : "") + std::to_string(1 + hour / 24);
      text += "k" + std::to_string(c) + "," + steps[(e + (c % 5 == 0 && e > 0 ? 1 : 0)) % 6] + "," + day + " " +
              (hour % 24 < 10 ? "0" : "") + std::to_string(hour % 24) + ":" + (c % 6 < 1 ? "0" : "") +
              std::to_string(c % 6 * 10) + ":00," + (e % 2 ? "north" : "south") + "\n";
    }
  }
  return text;
}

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

// The JSON value after "<key>": (an object or array, brackets matched).
std::string json_value(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return {};
  const auto start = at + key.size() + 3;
  int depth = 0;
  bool text = false;
  for (auto position = start; position < body.size(); ++position) {
    const char c = body[position];
    if (text) {
      if (c == '\\') ++position;
      else if (c == '"') text = false;
      continue;
    }
    if (c == '"') text = true;
    else if (c == '[' || c == '{') ++depth;
    else if (c == ']' || c == '}') {
      if (--depth == 0) return body.substr(start, position + 1 - start);
    } else if (depth == 0 && (c == ',' || c == '}')) return body.substr(start, position - start);
  }
  return body.substr(start);
}

std::size_t count(const std::string& text, const std::string& needle) {
  std::size_t n = 0;
  for (auto at = text.find(needle); at != std::string::npos; at = text.find(needle, at + 1)) ++n;
  return n;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: minera_server_review_mf_tests <minera_server>\n";
    return 2;
  }
  ::signal(SIGPIPE, SIG_IGN);
  const auto server = start(argv[1], {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  const auto mined = client.Post("/api/mine", httplib::MultipartFormDataItems{{"log", csv(), "mf.csv", "text/csv"},
                                                                             {"include_traces", "false", "", ""}});
  expect("the log opens", mined && mined->status == 200, describe(mined));
  const auto source = mined ? json_value(mined->body, "source_id") : std::string();
  const std::string id = source.size() > 2 ? source.substr(1, source.size() - 2) : source;
  const std::string base = "/api/analyze-behavior?source_id=" + id + "&variant=log&include_traces=false";
  const auto profile_answer = client.Post(base + "&family=temporal_profile", "", "application/json");
  expect("the temporal profile answers", profile_answer && profile_answer->status == 200, describe(profile_answer));
  const auto profile = profile_answer ? json_value(profile_answer->body, "profile") : std::string();
  expect("the profile has pairs", profile.size() > 20, profile.substr(0, 200));

  const auto full = client.Post(base + "&family=temporal_conformance&temporal_zeta=1", profile, "application/json");
  const auto compact =
      client.Post(base + "&family=temporal_conformance&temporal_zeta=1&conformance_only=true", profile, "application/json");
  const auto spelled_out =
      client.Post(base + "&family=temporal_conformance&temporal_zeta=1&conformance_only=false", profile, "application/json");
  expect("the full check answers", full && full->status == 200, describe(full));
  expect("the compact check answers", compact && compact->status == 200, describe(compact));
  expect("conformance_only=false answers in full", spelled_out && full && spelled_out->status == 200 &&
                                                        json_value(spelled_out->body, "conformance") == json_value(full->body, "conformance") &&
                                                        json_value(spelled_out->body, "native_result") == json_value(full->body, "native_result"),
         describe(spelled_out));
  if (full && compact && full->status == 200 && compact->status == 200) {
    const auto full_conformance = json_value(full->body, "conformance");
    const auto compact_conformance = json_value(compact->body, "conformance");
    const auto deviations = count(full_conformance, "\"case_id\":");
    expect("the check finds deviations", deviations > 5, full_conformance.substr(0, 300));
    expect("the full answer keeps the log's analysis and the native deviations",
           json_value(full->body, "result") != "null" && json_value(full->body, "native_result") != "null",
           full->body.substr(0, 300));
    expect("the compact answer leaves them out",
           json_value(compact->body, "result") == "null" && json_value(compact->body, "native_result") == "null",
           compact->body.substr(0, 300));
    expect("the compact answer lists the pairs once", compact_conformance.find("\"pairs\":[[") != std::string::npos &&
                                                          compact_conformance.find("\"case_id\"") == std::string::npos,
           compact_conformance.substr(0, 300));
    expect("both count the same deviations",
           json_value(compact_conformance, "deviation_count") == json_value(full_conformance, "deviation_count") &&
               json_value(full_conformance, "deviation_count") == std::to_string(deviations),
           json_value(compact_conformance, "deviation_count") + " vs " + json_value(full_conformance, "deviation_count"));
    // Each trace's case is named once in the compact form, before its deviations.
    for (const std::string case_id : {"k0", "k17", "k34", "k51"}) {
      const bool in_full = full_conformance.find("\"case_id\":\"" + case_id + "\"") != std::string::npos;
      const bool in_compact = compact_conformance.find("[\"" + case_id + "\",") != std::string::npos;
      expect("case " + case_id + " deviates in both forms or neither", in_full == in_compact,
             std::to_string(in_full) + " vs " + std::to_string(in_compact));
    }
    expect("the compact answer is smaller", compact->body.size() * 3 < full->body.size(),
           std::to_string(compact->body.size()) + " vs " + std::to_string(full->body.size()));
  }
  const auto refused =
      client.Post(base + "&family=temporal_conformance&temporal_zeta=1&conformance_only=yes", profile, "application/json");
  expect("conformance_only=yes is refused", refused && refused->status == 400 &&
                                                refused->body.find("conformance_only expects true or false") != std::string::npos,
         describe(refused));
  const auto profile_only = client.Post(base + "&family=temporal_profile&conformance_only=true", "", "application/json");
  expect("conformance_only belongs to the check alone", profile_only && profile_only->status == 400, describe(profile_only));

  // The Process models view's Inductive discovery, twice and keyed by another column.
  const std::string discover = "/api/discover-workflow?family=inductive&inductive_variant=log&source_id=" + id +
                               "&discovery_tree_variant=standard&include_traces=false";
  const auto first = client.Post(discover, "", "text/plain");
  const auto second = client.Post(discover, "", "text/plain");
  expect("the Inductive discovery answers", first && first->status == 200 && first->body.find("\"process_tree\"") != std::string::npos,
         describe(first));
  expect("the Inductive discovery answers the same again", first && second && first->body == second->body, describe(second));
  const auto keyed = client.Post(discover + "&inductive_activity_key=team", "", "text/plain");
  expect("the Inductive discovery keyed by another column answers", keyed && keyed->status == 200 &&
                                                                        keyed->body.find("north") != std::string::npos,
         describe(keyed));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MF server checks passed\n";
  return 0;
}
