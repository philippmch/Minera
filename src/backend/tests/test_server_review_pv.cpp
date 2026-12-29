#undef NDEBUG
// Review PV: a prepared object-centric log that the app opens stays with the server.
//
// - open_output=true beside output reads the prepared log as it is answered:
//   X-Minera-Kept-Output names it, and every answer about that name is the one
//   about the file. It takes the place of the log it was made of.
// - Without the flag, or for a small log, there is no name; the flag needs
//   output, and is a flag.
//
// Usage: minera_server_review_pv_tests <minera_server>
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
    const std::string header = "X-Minera-Kept-Output", overview = "/api/ocel/discover?variant=ocdfg&summary=true";
    const std::vector<std::string> preparations = {
        "/api/ocel/filter?variant=object_types&types=orders",
        "/api/ocel/enrich?lifecycle_qualifiers=true",
    };
    const std::vector<std::string> questions = {overview, "/api/ocel/discover?variant=ocpn", "/api/ocel/statistics",
                                                "/api/ocel/flatten?object_type=orders"};
    for (const auto& preparation : preparations) {
      const auto source = ask(client, overview, {{"log", json}, {"keep_log", "true"}});
      const auto name = source ? source->get_header_value("X-Minera-Kept-Log") : std::string();
      expect("the log is kept", !name.empty(), describe(source));
      const auto plain = ask(client, preparation + "&output=0", {{"kept_log", name}});
      expect(preparation, plain && plain->status == 200 && plain->body.size() > (1u << 20) && !plain->has_header(header), describe(plain));
      const auto opened = ask(client, preparation + "&output=0&open_output=true", {{"kept_log", name}});
      expect(preparation + " opened is the same file", opened && plain && opened->status == 200 && opened->body == plain->body &&
                                                           opened->has_header(header), describe(opened));
      if (!opened || !plain) continue;
      const auto output = opened->get_header_value(header);
      std::vector<std::string> by_name;
      for (const auto& question : questions) {
        const auto answer = ask(client, question, {{"kept_log", output}, {"keep_log", "true"}});
        expect(question + " by the name", answer && answer->status == 200, describe(answer));
        by_name.push_back(answer ? answer->body : "");
      }
      const auto before = ask(client, overview, {{"kept_log", name}});
      expect("the log it was made of made room", before && before->status == 410, describe(before));
      for (std::size_t i = 0; i < questions.size(); ++i) {
        const auto answer = ask(client, questions[i], {{"log", plain->body}});
        expect(questions[i] + " answers alike", answer && answer->body == by_name[i], describe(answer));
      }
    }
    const auto small = ask(client, preparations.front() + "&output=0&open_output=true", {{"log", log_json(3)}});
    expect("a small log gets no name", small && small->status == 200 && !small->has_header(header), describe(small));
    const auto alone = ask(client, preparations.front() + "&open_output=true", {{"log", json}});
    expect("open_output needs output", alone && alone->status == 400, describe(alone));
    const auto flag = ask(client, preparations.front() + "&output=0&open_output=yes", {{"log", json}});
    expect("open_output is a flag", flag && flag->status == 400, describe(flag));
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review pv: ok\n";
  return g_failures == 0 ? 0 : 1;
}
