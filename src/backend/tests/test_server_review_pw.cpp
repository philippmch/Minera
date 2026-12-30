#undef NDEBUG
// Review PW: the values that change in an object-centric log.
//
// - /api/ocel/discover names them beside the OC-DFG with include_changing_values=true, and changes nothing else.
// - /api/ocel/flatten puts them on the events with values_over_time=true; without it the answer is what it was.
//
// Round LM-C313: and with related_objects=true who did each step.
//
// Usage: minera_server_review_pw_tests <minera_server>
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

const std::string kLog = R"({"objectTypes":[{"name":"parcel","attributes":[{"name":"status","type":"string"}]}],
"eventTypes":[{"name":"sort","attributes":[]},{"name":"send","attributes":[]}],
"objects":[{"id":"p1","type":"parcel","attributes":[{"name":"status","time":"1970-01-01T00:00:00Z","value":"new"},
{"name":"status","time":"2024-01-02T09:00:00Z","value":"sent"}],"relationships":[]}],
"events":[{"id":"e1","type":"sort","time":"2024-01-01T10:00:00Z","attributes":[],"relationships":[{"objectId":"p1","qualifier":"o"}]},
{"id":"e2","type":"send","time":"2024-01-02T10:00:00Z","attributes":[],"relationships":[{"objectId":"p1","qualifier":"o"}]}]})";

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
    const std::string discover = "/api/ocel/discover?variant=ocdfg", flatten = "/api/ocel/flatten?object_type=parcel";
    const auto plain = ask(client, discover, {{"log", kLog}});
    const auto told = ask(client, discover + "&include_changing_values=true", {{"log", kLog}});
    expect("the OC-DFG", plain && plain->status == 200 && plain->body.find("changing_values") == std::string::npos, describe(plain));
    const std::string values = R"("changing_values":[{"object_type":"parcel","attribute":"status","objects":1,"changed":1,"changes":1,"last_values":[["sent",1]],"different_last_values":1}])";
    const auto at = told ? told->body.find(values) : std::string::npos;
    expect("what changes beside it", at != std::string::npos, told ? told->body : "");
    if (at != std::string::npos) {
      auto rest = told->body;
      rest.erase(at - 1, values.size() + 1);
      expect("the rest is as it was", rest == plain->body, rest);
    }
    const auto count = [](const std::string& text, const std::string& what) {
      std::size_t found = 0;
      for (std::size_t from = 0; (from = text.find(what, from)) != std::string::npos; ++from) ++found;
      return found;
    };
    const auto first = ask(client, flatten, {{"log", kLog}});
    expect("the first values", first && first->status == 200 && count(first->body, "value=\"new\"") == 1 && count(first->body, "sent") == 0, describe(first));
    const auto by_step = ask(client, flatten + "&values_over_time=true", {{"log", kLog}});
    expect("the values by step", by_step && by_step->status == 200 && count(by_step->body, "value=\"new\"") == 1 &&
                                     count(by_step->body, "value=\"sent\"") == 1, by_step ? by_step->body : "");
    // Round LM-C313: and who did a step, which is an object of another type.
    auto staffed = kLog;
    staffed.replace(staffed.find("\"objects\":["), 11, R"("objects":[{"id":"Ana","type":"clerk","attributes":[],"relationships":[]},)");
    staffed.insert(staffed.rfind("]}]}"), R"(,{"objectId":"Ana","qualifier":"by"})");
    const std::string by_ana = "<string key=\"org:resource\" value=\"Ana\"";
    const auto alone = ask(client, flatten, {{"log", staffed}}), beside = ask(client, flatten + "&related_objects=true", {{"log", staffed}});
    expect("nobody without related_objects", alone && alone->status == 200 && count(alone->body, "Ana") == 0, describe(alone));
    expect("who sent it with it", beside && beside->status == 200 && count(beside->body, by_ana) == 1, beside ? beside->body : "");
    for (const auto& refused : {discover + "&include_changing_values=yes", flatten + "&values_over_time=yes", flatten + "&related_objects=yes"}) {
      const auto answer = ask(client, refused, {{"log", kLog}});
      expect(refused + " is a flag", answer && answer->status == 400, describe(answer));
    }
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review pw: ok\n";
  return g_failures == 0 ? 0 : 1;
}
