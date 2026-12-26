#undef NDEBUG
// Review OI: an object-centric CSV goes to the server as it is, and one kind
// of its objects opens as a log the server keeps.
//
// - Every route that reads an object-centric log reads pm4py's CSV of one, on
//   its own or compressed, and may keep it as any other (keep_log).
// - /api/ocel/flatten with keep=true answers with the same log and names it
//   in X-Minera-Kept-Upload; /api/mine opens it by that name.
//
// Usage: minera_server_review_oi_tests <minera_server>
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

// The same log as pm4py writes it into a CSV.
std::string log_csv(int orders) {
  std::string out = "ocel:eid,ocel:timestamp,ocel:activity,ocel:type:orders,ocel:type:items\n";
  for (int i = 0; i < orders; ++i) {
    const auto n = std::to_string(i);
    int step = 0;
    for (const char* name : {"place", "send", "pay"}) {
      const auto day = std::to_string(10 + step);
      out += "e" + n + "." + std::to_string(step++) + ",2024-01-" + day + " 10:00:00+00:00," + name + ",['order" + n +
             "'],['item" + n + "']\n";
    }
  }
  return out;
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
    const auto json = log_json(6000), csv = log_csv(6000);
    expect("the CSV is large enough to keep", csv.size() > (1u << 20), std::to_string(csv.size()));
    std::string name;
    for (const std::string route : {"/api/ocel/discover?variant=otg", "/api/ocel/discover?variant=etot",
                                    "/api/ocel/flatten?object_type=orders"}) {
      const auto from_json = ask(client, route, {{"log", json}});
      const auto from_csv = ask(client, route, {{"log", csv}, {"keep_log", "true"}});
      expect(route + " reads a CSV", from_csv && from_json && from_csv->status == 200 && from_csv->body == from_json->body,
             describe(from_csv) + " | " + describe(from_json));
      expect(route + " keeps it", from_csv && from_csv->has_header("X-Minera-Kept-Log"), describe(from_csv));
      if (!from_csv) continue;
      const auto by_name = ask(client, route, {{"kept_log", from_csv->get_header_value("X-Minera-Kept-Log")}});
      expect(route + " by its name", by_name && by_name->body == from_csv->body, describe(by_name));
    }
    const auto fault = ask(client, "/api/ocel/discover?variant=otg",
                           {{"log", "ocel:eid,ocel:timestamp,ocel:activity,ocel:type:orders\ne1,never,place,['o1']\n"}});
    expect("a CSV with a fault", fault && fault->status == 400 && fault->body.find("JSON") == std::string::npos, describe(fault));

    const std::string flatten = "/api/ocel/flatten?object_type=items";
    const auto plain = ask(client, flatten, {{"log", csv}}), kept = ask(client, flatten + "&keep=true", {{"log", csv}});
    expect("a log nobody asked to keep has no name", plain && plain->status == 200 && !plain->has_header("X-Minera-Kept-Upload"),
           describe(plain));
    expect("a kept one is the same log", kept && plain && kept->body == plain->body && kept->has_header("X-Minera-Kept-Upload"),
           describe(kept));
    const httplib::MultipartFormDataItems items = {
        {"log", "", "orders (items).xes", "application/xml"},
        {"kept_upload", kept ? kept->get_header_value("X-Minera-Kept-Upload") : std::string(), "", ""}};
    const auto opened = client.Post("/api/mine", items);
    expect("it opens by its name", opened && opened->status == 200 && opened->body.find("18000") != std::string::npos, describe(opened));
    const auto flag = ask(client, flatten + "&keep=yes", {{"log", csv}});
    expect("keep is a flag", flag && flag->status == 400, describe(flag));
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review oi: ok\n";
  return g_failures == 0 ? 0 : 1;
}
