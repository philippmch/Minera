#undef NDEBUG
// Review MB: the opening's stages beside each other.
//
// - Side by side (the mine memory budget allows it) the log skeleton and
//   Declare run beside the performance stage, the replay logs, the model
//   decorations and the four model checks start there too, and the Alpha
//   and heuristics nets are mined while the Inductive and POWL miners
//   finish. Each is taken at its own stage: the answer is the one a run one
//   after another (or two at a time) gives, and so is the first error when
//   several stages fail: the Alpha miner's and the heuristics miner's before
//   the log skeleton's and Declare's, the log skeleton's before Declare's.
//
// Usage: minera_server_review_mb_tests <minera_server>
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

// 240 cases, 960 events, four columns (round LK's log).

std::string csv() {
  std::string text = "case_id,activity,timestamp,resource\n";
  const char* steps[] = {"Register", "Check", "Decide", "Notify", "Archive"};
  for (int c = 0; c < 240; ++c) {
    const int length = 5 + c % 5;
    for (int e = 0, digits = c; e < length; ++e, digits /= 3) {
      const auto step = steps[(e + digits % 3) % 5];
      text += "k" + std::to_string(c) + "," + step + ",2024-02-0" + std::to_string(1 + e) + " 0" +
              std::to_string(c % 10) + ":00:00,r" + std::to_string((c + e) % 4) + "\n";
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

// The answer without what names this run and this source.
std::string without_run(std::string body) {
  for (const std::string key : {"\"run_id\":", "\"source_id\":"}) {
    for (auto at = body.find(key); at != std::string::npos; at = body.find(key, at + 1)) {
      auto value = body.find('"', at + key.size());
      const auto end = body.find('"', value + 1);
      body.erase(value, end + 1 - value);
    }
  }
  return body;
}

std::string error_of(const httplib::Result& result) {
  if (!result || result->status < 400) return "status " + describe(result);
  return result->body;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: minera_server_review_mb_tests <minera_server>\n";
    return 2;
  }
  ::signal(SIGPIPE, SIG_IGN);
  const std::string binary = argv[1];
  const auto log = csv();
  std::size_t events = 0;
  for (const char c : log) events += c == '\n';
  --events;
  // Side by side, two at a time and one after another (round LK's budgets:
  // 6.75 KiB an event side by side, where no case is like another, 6 two at a
  // time, 4 one after another).
  struct Request {
    std::string label;
    std::vector<std::pair<std::string, std::string>> fields;
    std::string error;  // a word the first error names; empty for an answer
  };
  const std::vector<Request> requests = {
      {"the default open", {}, ""},
      {"keyed opens", {{"token_replay_activity_attribute", "resource"}, {"heuristic_activity_attribute", "resource"}}, ""},
      {"log skeleton and Declare fail", {{"log_skeleton_activity_attribute", "nope1"}, {"declare_activity_attribute", "nope2"}},
       "log skeleton: event activity selector is missing or null: 'nope1'"},
      {"Declare fails", {{"declare_activity_attribute", "nope2"}}, "declare: event activity selector is missing or null: 'nope2'"},
      {"the Alpha miner and Declare fail", {{"alpha_activity_attribute", "nope3"}, {"declare_activity_attribute", "nope2"}},
       "Alpha: event is missing activity attribute 'nope3'"},
      {"the heuristics miner, log skeleton and Declare fail",
       {{"heuristic_activity_attribute", "nope4"}, {"log_skeleton_activity_attribute", "nope1"},
        {"declare_activity_attribute", "nope2"}},
       "Heuristics Miner: event is missing activity attribute 'nope4'"},
  };
  std::vector<std::vector<std::string>> answers(requests.size());
  for (const std::uint64_t per_event : {std::uint64_t{20} * 1024, std::uint64_t{13} * 512, std::uint64_t{17} * 256}) {
    const auto server = start(binary, {"--mine-memory-budget", std::to_string(per_event * events)});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    for (std::size_t r = 0; r < requests.size(); ++r) {
      Items items = {{"log", log, "mb.csv", "text/csv"}, {"include_traces", "false", "", ""}};
      for (const auto& [name, value] : requests[r].fields) items.push_back({name, value, "", ""});
      const auto response = client.Post("/api/mine", items);
      const auto label = requests[r].label + " (" + std::to_string(per_event) + " bytes an event)";
      if (!requests[r].error.empty()) {
        const auto error = error_of(response);
        expect(label + ": the first stage's error", error.find(requests[r].error) != std::string::npos, error);
        answers[r].push_back(error);
      } else {
        answers[r].push_back(response ? std::to_string(response->status) + " " + without_run(response->body)
                                      : std::string("no response"));
      }
    }
    stop(server);
  }
  for (std::size_t r = 0; r < requests.size(); ++r) {
    expect(requests[r].label + ": answers", answers[r][0].rfind("200 ", 0) == 0 || !requests[r].error.empty() ||
                                                 answers[r][0].rfind("400 ", 0) == 0,
           answers[r][0].substr(0, 200));
    expect(requests[r].label + ": two at a time answers as side by side", answers[r][1] == answers[r][0],
           answers[r][1].substr(0, 200) + " vs " + answers[r][0].substr(0, 200));
    expect(requests[r].label + ": one after another answers as side by side", answers[r][2] == answers[r][0],
           answers[r][2].substr(0, 200) + " vs " + answers[r][0].substr(0, 200));
  }
  expect("the default open mines", answers[0][0].rfind("200 ", 0) == 0, answers[0][0].substr(0, 200));
  expect("the keyed open mines", answers[1][0].rfind("200 ", 0) == 0, answers[1][0].substr(0, 200));
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MB server checks passed\n";
  return 0;
}
