#undef NDEBUG
// Review OH: an object-centric log goes to the server once.
//
// - A file goes as it is, JSON, XML or gzip: every route reads each, and what
//   it answers is the same for one log.
// - keep_log=true asks to keep the log: X-Minera-Kept-Log names it, and
//   kept_log=<that name> stands for the file on every route that reads one.
//   Small logs are read again each time and get no name.
// - A name the server no longer has, or never gave, is answered 410; both a
//   file and a name, or a keep_log that is no flag, 400.
//
// Usage: minera_server_review_oh_tests <minera_server>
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

std::string log_xml(int orders) {
  std::string objects, events;
  for (int i = 0; i < orders; ++i) {
    const auto n = std::to_string(i);
    objects += "<object id=\"order" + n + "\" type=\"orders\"/><object id=\"item" + n + "\" type=\"items\"/>";
    int step = 0;
    for (const char* name : {"place", "send", "pay"}) {
      const auto day = std::to_string(10 + step);
      events += "<event id=\"e" + n + "." + std::to_string(step++) + "\" type=\"" + name + "\" time=\"2024-01-" + day +
                "T10:00:00Z\"><objects><relationship object-id=\"order" + n + "\" qualifier=\"o\"/><relationship object-id=\"item" +
                n + "\" qualifier=\"i\"/></objects></event>";
    }
  }
  return "<log><object-types><object-type name=\"orders\"/><object-type name=\"items\"/></object-types><event-types>"
         "<event-type name=\"place\"/><event-type name=\"send\"/><event-type name=\"pay\"/></event-types><objects>" + objects +
         "</objects><events>" + events + "</events></log>";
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
    const auto json = log_json(3000), xml = log_xml(3000);
    expect("the logs are large enough to keep", json.size() > (1u << 20) && xml.size() > (1u << 20), "");
    const std::vector<std::pair<std::string, Fields>> questions = {
        {"/api/ocel/discover?variant=ocdfg&summary=true", {}},
        {"/api/ocel/discover?variant=ocpn", {}},
        {"/api/ocel/statistics", {}},
        {"/api/ocel/description", {}},
        {"/api/ocel/flatten?object_type=orders", {}},
    };
    std::string name;
    for (const auto& [route, fields] : questions) {
      const auto sent = ask(client, route, {{"log", json}});
      expect(route + " answers", sent && sent->status == 200, describe(sent));
      expect(route + " names no log nobody asked to keep", sent && !sent->has_header("X-Minera-Kept-Log"), describe(sent));
      const auto from_xml = ask(client, route, {{"log", xml}});
      expect(route + " reads XML", from_xml && sent && from_xml->status == 200 && from_xml->body == sent->body, describe(from_xml));
      const auto keep = ask(client, route, {{"log", json}, {"keep_log", "true"}});
      expect(route + " keeps the log", keep && sent && keep->body == sent->body && keep->has_header("X-Minera-Kept-Log"),
             describe(keep));
      if (!keep) continue;
      name = keep->get_header_value("X-Minera-Kept-Log");
      for (const auto& [other, none] : questions) {
        const auto by_name = ask(client, other, {{"kept_log", name}, {"keep_log", "true"}});
        expect(other + " by the name from " + route, by_name && by_name->status == 200, describe(by_name));
        if (other == route)
          expect(route + " by name is the same", by_name && sent && by_name->body == sent->body &&
                                                     by_name->get_header_value("X-Minera-Kept-Log") == name,
                 describe(by_name));
      }
    }
    const std::string route = questions.front().first;
    const auto small = ask(client, route, {{"log", log_json(3)}, {"keep_log", "true"}});
    expect("a small log gets no name", small && small->status == 200 && !small->has_header("X-Minera-Kept-Log"), describe(small));
    const auto still = ask(client, route, {{"kept_log", name}});
    expect("and leaves the kept one", still && still->status == 200, describe(still));
    const auto unknown = ask(client, route, {{"kept_log", "never given"}});
    expect("an unknown name is gone", unknown && unknown->status == 410 && unknown->body.find("form field log") != std::string::npos,
           describe(unknown));
    const auto both = ask(client, route, {{"kept_log", name}, {"log", json}});
    expect("a name and a file", both && both->status == 400, describe(both));
    const auto flag = ask(client, route, {{"log", json}, {"keep_log", "yes"}});
    expect("keep_log is a flag", flag && flag->status == 400, describe(flag));
    const auto next = ask(client, route, {{"log", xml}, {"keep_log", "true"}});
    expect("another log takes its place", next && next->status == 200 && next->has_header("X-Minera-Kept-Log") &&
                                              next->get_header_value("X-Minera-Kept-Log") != name,
           describe(next));
    const auto old = ask(client, route, {{"kept_log", name}});
    expect("the one before is gone", old && old->status == 410, describe(old));
    auto broken = xml;
    broken.resize(broken.size() - 20);
    const auto fault = ask(client, route, {{"log", broken}, {"keep_log", "true"}});
    expect("a file with a fault", fault && fault->status == 400 && !fault->has_header("X-Minera-Kept-Log"), describe(fault));
  }
  stop(server);
  // A log larger than the memory the server may use is refused before it is read.
  const auto poor = start(argv[1], {"--mine-memory-budget", "8M"});
  {
    httplib::Client client("127.0.0.1", poor.port);
    const auto refused = ask(client, "/api/ocel/statistics", {{"log", log_json(6000)}});
    expect("too large for the budget", refused && refused->status == 400 && refused->body.find("--mine-memory-budget") != std::string::npos,
           describe(refused));
  }
  stop(poor);
  if (g_failures == 0) std::cout << "server review oh: ok\n";
  return g_failures == 0 ? 0 : 1;
}
