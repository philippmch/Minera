#undef NDEBUG
// Review OJ: large object-centric logs are enriched, compared and simulated
// without copies of them, and a causal net is not searched for minutes.
//
// - /api/ocel/enrich with preview_rows gives the first links and how many
//   there are, as the whole answer has them.
// - /api/ocel/conformance tells a log from a saved graph by how it begins.
// - /api/ocel/playout with within_seconds answers with the first runs of a
//   causal net and their number, or with what to do instead.
//
// Usage: minera_server_review_oj_tests <minera_server>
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
  return std::to_string(result->status) + " " + result->body.substr(0, 300);
}

// Orders of three events and two items each.
std::string log_json(int orders) {
  std::string objects, events;
  const auto entry = [](std::string& list, const std::string& text) { list += (list.empty() ? "" : ",") + text; };
  for (int i = 0; i < orders; ++i) {
    const auto n = std::to_string(i);
    entry(objects, "{\"id\":\"order" + n + "\",\"type\":\"orders\",\"attributes\":[],\"relationships\":[]}");
    entry(objects, "{\"id\":\"item" + n + "\",\"type\":\"items\",\"attributes\":[],\"relationships\":[]}");
    int step = 0;
    for (const char* name : {"place", "send", "pay"}) {
      const auto day = std::to_string(10 + step);
      entry(events, "{\"id\":\"e" + n + "." + std::to_string(step++) + "\",\"type\":\"" + name + "\",\"time\":\"2024-01-" + day +
                        "T10:00:00Z\",\"attributes\":[],\"relationships\":[{\"objectId\":\"order" + n +
                        "\",\"qualifier\":\"o\"},{\"objectId\":\"item" + n + "\",\"qualifier\":\"i\"}]}");
    }
  }
  return "{\"objectTypes\":[{\"name\":\"orders\",\"attributes\":[]},{\"name\":\"items\",\"attributes\":[]}],\"eventTypes\":"
         "[{\"name\":\"place\",\"attributes\":[]},{\"name\":\"send\",\"attributes\":[]},{\"name\":\"pay\",\"attributes\":[]}],"
         "\"objects\":[" + objects + "],\"events\":[" + events + "]}";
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

using Fields = std::vector<std::pair<std::string, std::string>>;

httplib::Result ask(httplib::Client& client, const std::string& route, const Fields& fields) {
  httplib::MultipartFormDataItems items;
  for (const auto& [key, value] : fields)
    items.push_back({key, value, key == "log" ? "log.ocel" : "", key == "log" ? "application/octet-stream" : ""});
  return client.Post(route, items);
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto server = start(argv[1], {});
  {
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(60);
    const auto json = log_json(6000);
    const auto contains = [](const httplib::Result& result, const std::string& text) {
      return result && result->body.find(text) != std::string::npos;
    };

    // Each order and its item belong together: a link of every kind for each.
    const auto whole = ask(client, "/api/ocel/enrich", {{"log", json}}), first = ask(client, "/api/ocel/enrich?preview_rows=5", {{"log", json}});
    expect("an enriched log", whole && whole->status == 200, describe(whole));
    std::size_t links = 0;
    if (whole) {
      const std::string link = "\"ocel:o2o\":[";
      for (auto at = whole->body.find(link); at != std::string::npos; at = whole->body.find(link, at + 1))
        for (auto to = whole->body.find("\"ocel:oid\"", at), end = whole->body.find(']', at); to < end;
             to = whole->body.find("\"ocel:oid\"", to + 1))
          ++links;
    }
    expect("its links", links >= 6000, std::to_string(links));
    expect("the first rows of it say how many links there are",
           first && first->status == 200 && first->body.size() < 20000 &&
               contains(first, "\"object_links\":" + std::to_string(links)) && contains(first, "\"events\":18000"),
           std::to_string(links) + " | " + (first ? first->body.substr(first->body.size() < 400 ? 0 : first->body.size() - 400) : ""));

    // Two logs, and a log and a saved graph.
    const auto compare = [&](const std::string& variant, const std::string& other) {
      const httplib::MultipartFormDataItems items = {{"log", json, "a.json", "application/json"},
                                                     {"normative", other, "b.json", "application/json"}};
      return client.Post("/api/ocel/conformance?variant=" + variant, items);
    };
    for (const std::string variant : {"ocdfg", "etot", "otg"}) {
      const auto logs = compare(variant, log_json(50));
      expect("two logs by " + variant, logs && logs->status == 200 && contains(logs, "\"fitness\":"), describe(logs));
      const auto graph = ask(client, "/api/ocel/discover?variant=" + variant, {{"log", log_json(50)}});
      const auto saved = compare(variant, graph ? graph->body : std::string());
      expect("a log and a saved graph by " + variant, saved && logs && saved->status == 200 && saved->body == logs->body,
             describe(saved) + " | " + describe(logs));
      const auto neither = compare(variant, "{\"name\":\"a shopping list\"}");
      expect("neither a log nor a graph by " + variant,
             neither && neither->status == 400 && contains(neither, "neither an object-centric log nor a saved graph"), describe(neither));
      const auto other = ask(client, std::string("/api/ocel/discover?variant=") + (variant == "etot" ? "otg" : "etot"), {{"log", log_json(5)}});
      const auto unfit = compare(variant, other ? other->body : std::string());
      expect("a graph of another kind by " + variant, unfit && unfit->status == 400 && contains(unfit, "This file holds a graph "),
             describe(unfit));
    }

    const std::string playout = "/api/ocel/playout?model=causal_net&variant=extensive";
    const auto small = log_json(3);
    const auto all = ask(client, playout, {{"log", small}}), soon = ask(client, playout + "&within_seconds=30", {{"log", small}});
    expect("every run of a small net", all && all->status == 200 && !contains(all, "partial_sequences"), describe(all));
    expect("is the same within a time", soon && all && soon->body == all->body, describe(soon));
    const auto wrong = ask(client, playout + "&within_seconds=1000", {{"log", small}});
    expect("a time out of range", wrong && wrong->status == 400 && contains(wrong, "within_seconds expects 0 to 120"), describe(wrong));
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review oj: ok\n";
  return g_failures == 0 ? 0 : 1;
}
