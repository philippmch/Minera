#undef NDEBUG
// Review OL: /api/ocel/playout with like_log answers a simulated log like the
// one its model comes from, for a Petri net and a causal net, and refuses the
// settings of a search beside it.
//
// Usage: minera_server_review_ol_tests <minera_server>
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

// Orders of three events, each with its item. With `apart`, an item goes
// through the steps the other way round, with three orders: no order and item,
// one of each, can take every step together.
std::string log_json(int orders, bool apart) {
  std::string objects, events;
  const auto entry = [](std::string& list, const std::string& text) { list += (list.empty() ? "" : ",") + text; };
  for (int i = 0; i < orders; ++i) {
    const auto n = std::to_string(i);
    entry(objects, "{\"id\":\"order" + n + "\",\"type\":\"orders\",\"attributes\":[],\"relationships\":[]}");
    entry(objects, "{\"id\":\"item" + n + "\",\"type\":\"items\",\"attributes\":[],\"relationships\":[]}");
    int step = 0;
    for (const std::string name : {"place", "send", "pay"}) {
      const auto minute = std::to_string(10 + step);
      const auto item = apart ? "item" + std::to_string((i + orders - (name == "place" ? 2 : name == "send" ? 1 : 0)) % orders) : "item" + n;
      entry(events, "{\"id\":\"e" + n + "." + std::to_string(step++) + "\",\"type\":\"" + name + "\",\"time\":\"2024-01-" +
                        (i % 28 + 1 < 10 ? "0" : "") + std::to_string(i % 28 + 1) + "T10:" + minute +
                        ":00Z\",\"attributes\":[],\"relationships\":[{\"objectId\":\"order" + n +
                        "\",\"qualifier\":\"o\"},{\"objectId\":\"" + item + "\",\"qualifier\":\"i\"}]}");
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
    const auto contains = [](const httplib::Result& result, const std::string& text) {
      return result && result->body.find(text) != std::string::npos;
    };
    // An order is placed, sent and paid; an item is paid, sent and placed: no run through the whole net.
    const auto log = log_json(28, true);
    for (const std::string model : {"ocpn", "causal_net"}) {
      const auto route = "/api/ocel/playout?model=" + model + "&variant=extensive&include_model=true&include_open_source=true&like_log=true";
      const auto drawn = ask(client, route, {{"log", log}});
      expect(model + ": 100 runs with the log's times",
             drawn && drawn->status == 200 && contains(drawn, "\"sampled_runs\":100") && contains(drawn, "\"times_from_log\":true") &&
                 contains(drawn, model == "ocpn" ? "\"family\":\"OCEL_PLAYOUT\"" : "\"family\":\"OC_CAUSAL_NET_PLAYOUT\"") &&
                 contains(drawn, "\"open_log\":{") && contains(drawn, "\"model\":{"),
             describe(drawn));
      // The places of the net are activities of the causal net, not of its log.
      const auto events = drawn ? drawn->body.find("\"ocel:activity\":\"orders_") : 0;
      expect(model + ": only steps of the log", events == std::string::npos, describe(drawn));
      const auto few = ask(client, route + "&max_traces=7&seed=3", {{"log", log}});
      expect(model + ": as many runs as asked for", contains(few, "\"sampled_runs\":7,"), describe(few));
      const auto both = ask(client, route + "&event_binding=reference", {{"log", log}});
      expect(model + ": not together with a setting of the search",
             both && both->status == 400 && contains(both, "like_log does not go with event_binding"), describe(both));
    }
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review ol: ok\n";
  return g_failures == 0 ? 0 : 1;
}
