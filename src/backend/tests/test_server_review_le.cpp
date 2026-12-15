#undef NDEBUG
// Review LE: workflow discovery without the cases.
//
// - POST /api/discover-workflow?include_traces=false (the app's Process
//   models view) leaves the result's "traces" array out and sends
//   "source_xes": null; the model, its exports and every other field are
//   those of the complete response, which stays the default.
// - include_traces takes only true or false.
//
// Usage: minera_server_review_le_tests <minera_server>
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

std::string csv(std::size_t cases, std::size_t events_per_case) {
  std::string text = "case_id,activity,timestamp\n";
  for (std::size_t c = 0; c < cases; ++c)
    for (std::size_t e = 0; e < events_per_case; ++e)
      text += "c" + std::to_string(c) + ",A" + std::to_string(e) + ",2024-01-01 0" + std::to_string(e % 10) + ":00:00\n";
  return text;
}

// The integer after "<key>": in a JSON body, or -1.
[[maybe_unused]] long long int_field(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return -1;
  auto position = at + key.size() + 3;
  while (position < body.size() && body[position] == ' ') ++position;
  return std::atoll(body.c_str() + position);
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

  const auto mine = [&](const std::string& log, const std::string& name, Items extra) {
    Items items = {{"log", log, name, "application/octet-stream"}, {"include_traces", "false", "", ""}};
    items.insert(items.end(), extra.begin(), extra.end());
    return client.Post("/api/mine", items);
  };
  // The text of "<key>": up to the next "," at depth zero (a string or a JSON value).
  const auto field = [](const std::string& body, const std::string& key) {
    const auto at = body.find("\"" + key + "\":");
    if (at == std::string::npos) return std::string{};
    auto from = at + key.size() + 3;
    while (from < body.size() && body[from] == ' ') ++from;  // the analysis is indented
    int depth = 0;
    bool in_string = false;
    for (auto i = from; i < body.size(); ++i) {
      const char c = body[i];
      if (in_string) {
        if (c == '\\') ++i;
        else if (c == '"') in_string = false;
        continue;
      }
      if (c == '"') in_string = true;
      else if (c == '{' || c == '[') ++depth;
      else if (c == '}' || c == ']') {
        if (depth == 0) return body.substr(from, i - from);
        --depth;
      } else if (c == ',' && depth == 0) return body.substr(from, i - from);
    }
    return body.substr(from);
  };
  {
    const auto mined = mine(csv(30, 4), "cases.csv", {});
    const auto id = source_id(mined);
    expect("a CSV opens", mined && mined->status == 200 && !id.empty(), describe(mined));
    for (const std::string family : {"inductive", "powl", "alpha", "heuristic"}) {
      const std::string path = "/api/discover-workflow?family=" + family + "&source_id=" + id;
      const auto full = client.Post(path, "", "application/x-www-form-urlencoded");
      const auto compact = client.Post(path + "&include_traces=false", "", "application/x-www-form-urlencoded");
      const auto named = client.Post(path + "&include_traces=true", "", "application/x-www-form-urlencoded");
      expect(family + ": both answer", full && full->status == 200 && compact && compact->status == 200 &&
                                          named && named->status == 200,
             describe(full) + " | " + describe(compact));
      if (!full || !compact || !named || full->status != 200 || compact->status != 200) continue;
      expect(family + ": the complete response holds the cases",
             full->body.find("\"traces\": [") != std::string::npos && named->body == full->body, describe(full));
      expect(family + ": include_traces=false leaves them out",
             compact->body.find("\"traces\": [") == std::string::npos &&
                 compact->body.find("\"trace_summary\": ") != std::string::npos &&
                 compact->body.size() * 2 < full->body.size(),
             std::to_string(compact->body.size()) + " vs " + std::to_string(full->body.size()));
      for (const std::string key : {"pnml", "bpmn", "ptml", "process_tree", "inductive_petri_net", "powl",
                                    "petri_net", "heuristic_petri_net", "activities", "variants", "trace_count"})
        expect(family + ": " + key + " is unchanged",
               field(compact->body, key) == field(full->body, key) &&
                   (!field(full->body, key).empty() || key == "process_tree" || key == "inductive_petri_net" ||
                    key == "powl" || key == "petri_net" || key == "heuristic_petri_net"),
               field(compact->body, key).substr(0, 120));
      if (family == "inductive" || family == "powl")
        expect(family + ": the adapted source XES is left out",
               field(compact->body, "source_xes") == "null" &&
                   field(full->body, "source_xes").find("<log") != std::string::npos,
               field(compact->body, "source_xes").substr(0, 120));
    }
    for (const std::string family : {"inductive", "heuristic"}) {
      const auto bad = client.Post("/api/discover-workflow?family=" + family + "&source_id=" + id + "&include_traces=no",
                                   "", "application/x-www-form-urlencoded");
      expect(family + ": include_traces=no is refused",
             bad && bad->status == 400 && bad->body.find("include_traces expects true or false") != std::string::npos,
             describe(bad));
    }
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LE server checks passed\n";
  return 0;
}
