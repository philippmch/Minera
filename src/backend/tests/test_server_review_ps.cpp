#undef NDEBUG
// Round PS: Conformance where every case takes its own path.
//
// - A list longer than the page shows comes with the cases that deviate most,
//   and whole where the page does not say how many it shows.
// - The anti-, the multi- and the decomposed alignment end when their time is
//   up, in words.
//
// Usage: minera_server_review_ps_tests <minera_server>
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
  const auto& body = result->body;
  return std::to_string(result->status) + " " + body.substr(0, 300) +
         (body.size() > 300 ? "\n  ... " + std::to_string(body.size()) + " bytes, ending " + body.substr(body.size() - 60) : "");
}

using Items = httplib::MultipartFormDataItems;

// `cases` cases on a path of their own each. In order, every step but the
// first is left out by half of them; otherwise steps come as they like and a
// model of them allows nearly everything.
std::string csv(int cases, bool in_order) {
  std::string text = "Order,Step,When\n";
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 10; ++e) {
      if (in_order && e > 0 && (c >> (e - 1)) % 2) continue;
      text += "k" + std::to_string(c) + ",Step " + std::to_string(in_order || (c >> e) % 2 ? e : (c * 7 + e * 5) % 10) + ",2024-02-1" +
              std::to_string(e) + " 08:00:00\n";
    }
  return text;
}

std::string json_value(const std::string& body, const std::string& key) {
  const auto at = body.find('"' + key + '"');
  if (at == std::string::npos) return {};
  auto from = body.find_first_not_of(": \"", at + key.size() + 2);
  return body.substr(from, body.find_first_of(",\"}\n", from) - from);
}

bool holds(const httplib::Result& result, int status, const std::string& text) {
  return result && result->status == status && result->body.find(text) != std::string::npos;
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

}  // namespace

using Fields = std::vector<std::pair<std::string, std::string>>;

httplib::Result mine(httplib::Client& client, const std::string& text, const Fields& fields) {
  Items items = {{"log", text, "orders.csv", "text/csv"}, {"include_traces", "false", "", ""},
                 {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""}, {"timestamp_column", "When", "", ""}};
  for (const auto& [name, value] : fields) items.push_back({name, value, "", ""});
  return client.Post("/api/mine", items);
}

std::size_t count(const std::string& text, const std::string& part) {
  std::size_t found = 0;
  for (auto at = text.find(part); at != std::string::npos; at = text.find(part, at + part.size())) ++found;
  return found;
}

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto server = start(argv[1], {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  const auto mined = mine(client, csv(400, true), {{"case_results_by_reference", "true"}});
  expect("a log opens", mined && mined->status == 200, describe(mined));
  const httplib::Headers once = {{"X-Minera-Repeated-Results", "by-reference"}};
  const auto with = [&](const std::string& entries) {
    auto headers = once;
    headers.emplace("X-Minera-Shown-Results", entries);
    return headers;
  };
  for (const std::string path : {"/api/evaluate?miner=inductive&evaluation_family=composite", "/api/align-dfg", "/api/align-process-tree",
                                 "/api/align-decomposed?miner=inductive"}) {
    const auto all = client.Post(path, once, "", "text/plain"), some = client.Post(path, with("20"), "", "text/plain");
    expect(path + " whole", all && all->status == 200 && count(all->body, "\"shown\": [") == 0, describe(all));
    expect(path + " cut", some && some->status == 200 && count(some->body, "\"entries\": 400, \"shown\": [") >= 1, describe(some));
    if (all && some)
      expect(path + " is shorter", some->body.size() * 3 < all->body.size(),
             std::to_string(some->body.size()) + " of " + std::to_string(all->body.size()));
    for (const std::string entries : {"400", "0", "-3", "many", ""}) {
      const auto same = client.Post(path, with(entries), "", "text/plain");
      expect(path + " with '" + entries + "' is whole", same && all && same->body.size() == all->body.size(), describe(same));
    }
  }
  for (const std::string path : {"/api/align-petri-anti", "/api/align-petri-multi", "/api/align-decomposed"}) {
    const auto wrong = client.Post(path + "?miner=inductive&max_time_ms=soon");
    expect(path + " wants a number", holds(wrong, 400, "max_time_ms: expected a positive integer"), describe(wrong));
  }
  const auto again = mine(client, csv(400, false), {{"case_results_by_reference", "true"}});
  expect("another log opens", again && again->status == 200, describe(again));
  for (const std::string path : {"/api/align-petri-multi", "/api/align-decomposed"}) {
    const auto late = client.Post(path + "?miner=inductive&max_time_ms=1500");
    expect(path + " ends in time", holds(late, 400, "did not finish within 2 seconds"), describe(late));
  }
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "server review PS: all checks passed\n";
  return 0;
}
