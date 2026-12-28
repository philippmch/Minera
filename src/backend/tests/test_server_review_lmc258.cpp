// Round LM-C258: a step without a start, beside steps that have one, stands
// where it happened when the app opens the log (blank_starts_at_end=true),
// also in a filter that reuses the read and in an XES log; the default puts it
// after all others of its case, as pm4py's DataFrame directly-follows graph does.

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

std::string mine(httplib::Client& client, const std::string& log, const std::string& name,
                 const std::vector<std::pair<std::string, std::string>>& fields = {}) {
  httplib::MultipartFormDataItems items;
  for (const auto& [key, value] : fields) items.push_back({key, value, "", ""});
  items.push_back({"log", log, name, "application/octet-stream"});
  const auto result = client.Post("/api/mine", items);
  return result ? result->body : std::string("no response");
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

  // "Submitted" and "Accepted" are states: they have no start.
  const std::string csv =
      "case_id,activity,timestamp,start_timestamp\n"
      "1,Submitted,2024-01-01 09:00:00,\n"
      "1,Check,2024-01-01 11:00:00,2024-01-01 10:00:00\n"
      "1,Accepted,2024-01-01 12:00:00,\n"
      "2,Submitted,2024-01-02 09:00:00,\n"
      "2,Check,2024-01-02 11:00:00,2024-01-02 10:00:00\n"
      "2,Accepted,2024-01-02 12:00:00,\n";
  // The map's paths, "from>to:count", the steps by their place in the log: Submitted 0, Check 1, Accepted 2.
  const auto paths = [](const std::string& body) {
    const auto begin = body.find("\n  \"edges\": ["), end = body.find(']', begin);
    if (begin == std::string::npos) return body.substr(0, 400);
    const auto edges = body.substr(begin, end - begin);
    std::string found;
    for (const std::string from : {"0", "1", "2"})
      for (const std::string to : {"0", "1", "2"}) {
        const std::string edge = "{\"source\": " + from + ", \"target\": " + to + ", \"count\": ";
        if (const auto at = edges.find(edge); at != std::string::npos)
          found += (found.empty() ? "" : " ") + from + ">" + to + ":" + edges.substr(at + edge.size(), edges.find('}', at) - at - edge.size());
      }
    return found;
  };
  const auto expect = [&](const std::string& body, const std::string& wanted, const std::string& what) {
    check(paths(body) == wanted, what + ": " + paths(body));
  };
  const std::string last = "0>2:2 1>0:2", happened = "0>1:2 1>2:2";
  const std::vector<std::pair<std::string, std::string>> asked = {{"blank_starts_at_end", "true"}};
  expect(mine(client, csv, "loans.csv"), last, "default: last in the case");
  expect(mine(client, csv, "loans.csv", asked), happened, "the app: where they happened");
  // The cases' ways as the map draws them come with it where the log's own order is another.
  const std::string overlap =
      "case_id,activity,timestamp,start_timestamp\n"
      "1,Selected,2024-01-01 10:30:00,\n"
      "1,Call,2024-01-01 11:00:00,2024-01-01 10:00:00\n";
  const auto ways = "\"path_variants\": [{\"activities\": [1, 0], \"count\": 1}]";
  check(mine(client, overlap, "calls.csv", asked).find(ways) != std::string::npos, "the cases' ways");
  check(mine(client, overlap, "calls.csv").find("path_variants") == std::string::npos, "no ways by default");
  check(mine(client, csv, "loans.csv", asked).find("path_variants") == std::string::npos, "no ways where they are the variants");
  // The same file read again is not the read kept from before.
  expect(mine(client, csv, "loans.csv", {{"top_variants", "1"}}), last, "a filter without the field");
  expect(mine(client, csv, "loans.csv", {asked[0], {"top_variants", "1"}}), happened, "a filter with the field");

  std::string xes = "<?xml version=\"1.0\"?><log xes.version=\"1.0\">";
  for (const std::string day : {"01", "02"}) {
    const auto event = [&](const std::string& name, const std::string& hour, const std::string& start) {
      xes += "<event><string key=\"concept:name\" value=\"" + name + "\"/><date key=\"time:timestamp\" value=\"2024-01-" + day + "T" + hour +
             ":00:00+01:00\"/>" + (start.empty() ? "" : "<date key=\"start_timestamp\" value=\"2024-01-" + day + "T" + start + ":00:00+01:00\"/>") + "</event>";
    };
    xes += "<trace><string key=\"concept:name\" value=\"" + day + "\"/>";
    event("Submitted", "09", "");
    event("Check", "11", "10");
    event("Accepted", "12", "");
    xes += "</trace>";
  }
  xes += "</log>";
  expect(mine(client, xes, "loans.xes"), last, "XES, default");
  expect(mine(client, xes, "loans.xes", asked), happened, "XES, the app");
  expect(mine(client, xes, "loans.xes", {asked[0], {"xes_keep_offsets", "true"}}), happened, "XES, the app, with offsets");

  check(mine(client, csv, "loans.csv", {{"blank_starts_at_end", "yes"}}).find("blank_starts_at_end expects true or false") != std::string::npos, "a value refused");

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures == 0) std::cout << "server review LM-C258 tests passed\n";
  return g_failures == 0 ? 0 : 1;
}
