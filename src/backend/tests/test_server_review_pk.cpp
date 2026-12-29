#undef NDEBUG
// Review PK: a request that needs more memory than there is ends before the
// server does.
//
// - It is answered with 503 in words, and the log is still open.
// - What many cases share comes once where the app asks for that, and in
//   full otherwise.
//
// Usage: minera_server_review_pk_tests <minera_server>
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

// `cases` cases of 5 events on three paths, with `columns` columns beside.
std::string csv(int cases, int columns) {
  std::string text = "Order,Step,When";
  for (int column = 0; column < columns; ++column) text += ",Column " + std::to_string(column);
  text += '\n';
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 5; ++e) {
      text += "k" + std::to_string(c) + ",Step " + std::to_string(e == 2 ? c % 3 : e) + ",2024-02-0" + std::to_string(1 + e) + " 08:00:00";
      for (int column = 0; column < columns; ++column) text += ",value " + std::to_string((c * 31 + e * 7 + column) % 977);
      text += '\n';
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
  const Fields settings = {{"case_results_by_reference", "true"}};
  {
    const auto server = start(argv[1], {});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto mined = mine(client, csv(300, 2), settings);
    expect("a log opens", mined && mined->status == 200, describe(mined));
    const httplib::Headers once = {{"X-Minera-Repeated-Results", "by-reference"}};
    for (const std::string path : {"/api/evaluate?miner=inductive", "/api/align-dfg", "/api/align-process-tree",
                                   "/api/align-decomposed?miner=inductive"}) {
      const auto full = client.Post(path), brief = client.Post(path, once, "", "text/plain");
      expect(path + " in full", full && full->status == 200 && count(full->body, "\"of_case\"") == 0, describe(full));
      expect(path + " once", brief && brief->status == 200 && count(brief->body, "\"of_case\"") >= 1, describe(brief));
      if (full && brief)
        expect(path + " is shorter", brief->body.size() * 4 < full->body.size(),
               std::to_string(brief->body.size()) + " of " + std::to_string(full->body.size()));
    }
    stop(server);
  }
  {
    // A machine of 600 MiB lets a request have 450. The open log takes 215
    // and what is asked after the refusals little more; the table takes 1,050
    // on Linux and less on macOS, where one of two tries came through with
    // the 768 of a machine of 1 GiB.
    ::setenv("MINERA_WATCHED_MEMORY_MB", "600", 1);
    const auto server = start(argv[1], {});
    ::unsetenv("MINERA_WATCHED_MEMORY_MB");
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto mined = mine(client, csv(24'000, 12), settings);
    expect("a wide log opens", mined && mined->status == 200, describe(mined));
    const auto id = mined ? json_value(mined->body, "source_id") : std::string();
    const std::string table = "/api/evaluate?miner=inductive&evaluation_input_adapter=lazyframe";
    for (int time = 0; time < 2; ++time) {
      const auto refused = client.Post(table);
      expect("too large a table is refused", holds(refused, 503, "needs more memory than there is"), describe(refused));
    }
    const auto after = client.Post("/api/align-dfg");
    expect("and the log is still open", after && after->status == 200, describe(after));
    const auto cases = client.Get("/api/traces?shape=compact&source_id=" + id + "&run_id=" + (mined ? json_value(mined->body, "run_id") : ""));
    expect("with its cases", holds(cases, 200, "k23999"), describe(cases));
    stop(server);
  }
  // Wherever the memory ends, an answer is whole or refused: a text stream
  // drops what it has no memory for and says nothing (seen on macOS).
  const auto text = csv(24'000, 12);
  std::size_t refusals = 0;
  for (const int megabytes : {900, 800, 720, 660, 600, 540}) {
    ::setenv("MINERA_WATCHED_MEMORY_MB", std::to_string(megabytes).c_str(), 1);
    const auto server = start(argv[1], {});
    ::unsetenv("MINERA_WATCHED_MEMORY_MB");
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto mined = mine(client, text, settings);
    const auto of = "source_id=" + (mined ? json_value(mined->body, "source_id") + "&run_id=" + json_value(mined->body, "run_id") : "");
    for (const auto& path : std::vector<std::string>{"/api/traces?" + of, "/api/evaluate?miner=inductive&evaluation_input_adapter=lazyframe",
                                                     "/api/evaluate?miner=inductive"}) {
      const auto answer = path.starts_with("/api/traces") ? client.Get(path) : client.Post(path);
      const bool refused = holds(answer, 503, "needs more memory than there is");
      refusals += refused;
      const auto end = answer ? answer->body.find_last_not_of(" \n") : std::string::npos;
      expect(path + " with " + std::to_string(megabytes) + " MB is whole or refused",
             refused || (answer && answer->status == 200 && end != std::string::npos && answer->body[end] == '}' &&
                         answer->body.find("k23999") != std::string::npos),
             describe(answer));
    }
    stop(server);
  }
  expect("some are refused", refusals > 0, std::to_string(refusals));
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PK server: all checks passed\n";
  return 0;
}
