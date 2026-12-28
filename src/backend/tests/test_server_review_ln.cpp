#undef NDEBUG
// Review LN: what an open log keeps, and opening a second large log.
//
// - A mined CSV whose header names its own columns (case_id, activity, ...)
//   kept a second copy of the log for the Inductive model (it differs from
//   the checked log only in the activity's source key); the copy is now
//   built on the first route that reads it. Alignments on the Inductive
//   model answer the same twice, and after a model import (a copy of the
//   session) as well.
// - The log a new mine replaces stays held while the new one opens, so a
//   cancel can hand it back. When the new log, planned with its checks one
//   after another, does not fit the --mine-memory-budget beside it, it is
//   let go before the new log is read: canceling the new mine afterwards
//   answers active_source_id null instead of the previous source. With room
//   for both the cancel hands the previous source back as before.
//
// Usage: minera_server_review_ln_tests <minera_server>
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

// 240 cases of 2 to 6 events with case, activity, timestamp and resource.
std::string csv(const std::string& name = "k") {
  std::string text = "case_id,activity,timestamp,resource\n";
  const char* steps[] = {"Register", "Check", "Decide", "Notify", "Archive", "Check"};
  for (int c = 0; c < 240; ++c) {
    const int length = 2 + c % 5;
    for (int e = 0; e < length; ++e) {
      const auto step = steps[(e + (c % 3 == 0 && e > 0 ? 1 : 0)) % 6];
      text += name + std::to_string(c) + "," + step + ",2024-02-0" + std::to_string(1 + e) + " 0" +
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

// The first "source_id" the answer names.
std::string source_id(const std::string& body) {
  const std::string key = "\"source_id\":";
  const auto at = body.find(key);
  if (at == std::string::npos) return "";
  const auto open = body.find('"', at + key.size());
  return body.substr(open + 1, body.find('"', open + 1) - open - 1);
}

httplib::Result mine(httplib::Client& client, const std::string& request_id, const std::string& name = "k") {
  Items items = {{"log", csv(name), "ln.csv", "text/csv"},
                 {"case_column", "case_id", "", ""},
                 {"activity_column", "activity", "", ""},
                 {"timestamp_column", "timestamp", "", ""},
                 {"include_traces", "false", "", ""}};
  if (!request_id.empty()) items.push_back({"mining_request_id", request_id, "", ""});
  return client.Post("/api/mine", items);
}

// Mines the log and then another (with a request id; the same one again would be
// read from the open one, round PG), cancels the second and
// returns the cancel's answer, with the first source's id.
std::pair<std::string, std::string> second_mine_canceled(const std::string& binary, const std::vector<std::string>& extra) {
  const auto server = start(binary, extra);
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  const auto first = mine(client, "");
  expect("the first mine", first && first->status == 200, describe(first));
  const auto id = "6b1c3a52-5f7e-4d7a-9c1e-0a5b2e7c4d" + std::to_string(10 + server.port % 90);
  const auto second = mine(client, id, "other");
  expect("the second mine", second && second->status == 200, describe(second));
  const auto cancel = client.Post("/api/cancel-mine?request_id=" + id, "", "text/plain");
  expect("the cancel", cancel && cancel->status == 200, describe(cancel));
  std::pair<std::string, std::string> out{cancel ? cancel->body : "", first ? source_id(first->body) : ""};
  stop(server);
  return out;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const std::string binary = argv[1];
  {
    const auto server = start(binary, {});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto mined = mine(client, "");
    expect("mine", mined && mined->status == 200, describe(mined));
    const auto align = [&] { return client.Post("/api/align?miner=inductive", "", "text/plain"); };
    const auto once = align();
    const auto twice = align();
    expect("alignments on the Inductive model", once && once->status == 200 &&
               once->body.find("\"trace_count\": 240") != std::string::npos,
           describe(once));
    expect("the same alignments again", once && twice && twice->status == 200 && once->body == twice->body,
           describe(twice));
    // A model import copies the session: the Inductive log comes with it.
    const std::string pnml =
        "<?xml version=\"1.0\"?><pnml><net id=\"n\" type=\"http://www.pnml.org/version-2009/grammar/pnmlcoremodel\"><page id=\"p\">"
        "<place id=\"s\"><initialMarking><text>1</text></initialMarking></place><place id=\"e\"/>"
        "<transition id=\"t\"><name><text>Register</text></name></transition>"
        "<arc id=\"a1\" source=\"s\" target=\"t\"/><arc id=\"a2\" source=\"t\" target=\"e\"/></page>"
        "<finalmarkings><marking><place idref=\"e\"><text>1</text></place></marking></finalmarkings></net></pnml>";
    const auto imported = client.Post("/api/check-model", pnml, "application/xml");
    expect("model import", imported && imported->status == 200, describe(imported));
    const auto after = align();
    expect("the same alignments after a model import", once && after && after->status == 200 && once->body == after->body,
           describe(after));
    stop(server);
  }
  {
    // Room for both: the cancel hands the first source back.
    const auto [answer, first] = second_mine_canceled(binary, {});
    expect("with room, the previous source comes back",
           !first.empty() && answer.find("\"active_source_id\":\"" + first + "\"") != std::string::npos,
           answer + " (first " + first + ")");
  }
  {
    // 960 events: 1.2 MB planned, all their cases alike (round PG; 3.9 MB before),
    // 2 MB held; 2.5 MB leaves too little beside the held log, which is let go.
    const auto [answer, first] = second_mine_canceled(binary, {"--mine-memory-budget", "2500000"});
    expect("without room, the previous log was let go",
           answer.find("\"active_source_id\":null") != std::string::npos && answer.find("\"canceled\":true") != std::string::npos,
           answer);
  }
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LN server: all checks passed\n";
  return 0;
}
