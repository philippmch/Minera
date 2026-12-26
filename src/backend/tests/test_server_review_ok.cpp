#undef NDEBUG
// Review OK: an object-centric log whose Petri net has no complete run in
// reach is simulated all the same.
//
// - /api/ocel/playout with sample_runs draws runs at random where the search
//   finds none, and leaves every other answer as it is.
// - Of the flows of a log with thousands of them, statistics with
//   preview_rows lists fewer of what stands behind each.
//
// Usage: minera_server_review_ok_tests <minera_server>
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
    const std::string playout = "/api/ocel/playout?model=ocpn&variant=extensive&include_model=true";
    const auto app = playout + "&within_seconds=5&sample_runs=true";

    const auto plain = log_json(20, false);
    const auto all = ask(client, playout, {{"log", plain}}), soon = ask(client, app, {{"log", plain}});
    expect("every run of a net", all && all->status == 200 && contains(all, "\"event_1\""), describe(all));
    expect("stays as it is", all && soon && soon->body == all->body && !contains(soon, "sampled_runs"), describe(soon));

    // An order is placed, sent and paid; an item is paid, sent and placed.
    const auto apart = log_json(28, true);
    const auto none = ask(client, playout, {{"log", apart}}), drawn = ask(client, app, {{"log", apart}});
    expect("no run through the whole net", none && none->status == 200 && contains(none, "\"ocel:events\":{}"), describe(none));
    expect("runs drawn at random", drawn && drawn->status == 200 && contains(drawn, "\"sampled_runs\":100") &&
               contains(drawn, "\"event_binding\":\"shared_activity\"") && contains(drawn, "\"orders_100\"") && contains(drawn, "\"items_100\""),
           describe(drawn));
    const auto exists = ask(client, app + "&exists_trace=true", {{"log", apart}});
    expect("whether there is one is still answered", contains(exists, "\"exists_trace\":false") && !contains(exists, "sampled_runs"), describe(exists));
    const auto wrong = ask(client, playout + "&sample_runs=some", {{"log", apart}});
    expect("a switch that is neither on nor off", wrong && wrong->status == 400, describe(wrong));

    // 100 orders of 200 steps, of 90 kinds in any order: some 7,000 flows.
    std::string objects, events, types;
    for (int kind = 0; kind < 90; ++kind)
      types += (kind ? "," : "") + ("{\"name\":\"step " + std::to_string(kind)) + "\",\"attributes\":[]}";
    unsigned random = 7;
    for (int i = 0; i < 100; ++i) {
      objects += (i ? "," : "") + ("{\"id\":\"order" + std::to_string(i)) + "\",\"type\":\"orders\",\"attributes\":[],\"relationships\":[]}";
      for (int step = 0; step < 200; ++step) {
        random = random * 1103515245u + 12345u;
        const auto two = [](int number) { return (number < 10 ? "0" : "") + std::to_string(number); };
        events += (events.empty() ? "" : ",") + ("{\"id\":\"e" + std::to_string(i)) + "." + std::to_string(step) + "\",\"type\":\"step " +
                  std::to_string(random / 65536u % 90) + "\",\"time\":\"2024-01-01T" + two(step / 60) + ":" + two(step % 60) +
                  ":00Z\",\"attributes\":[],\"relationships\":[{\"objectId\":\"order" + std::to_string(i) + "\",\"qualifier\":\"o\"}]}";
      }
    }
    const auto busy = "{\"objectTypes\":[{\"name\":\"orders\",\"attributes\":[]}],\"eventTypes\":[" + types + "],\"objects\":[" + objects +
                      "],\"events\":[" + events + "]}";
    const auto flows = ask(client, "/api/ocel/statistics?variant=edge_associations&preview_rows=20", {{"log", busy}});
    expect("three of what is behind each of many flows", flows && flows->status == 200 && contains(flows, "\"preview\":{\"rows\":3,"),
           flows ? flows->body.substr(flows->body.find("\"preview\"") == std::string::npos ? 0 : flows->body.find("\"preview\""), 200) : describe(flows));
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review ok: ok\n";
  return g_failures == 0 ? 0 : 1;
}
