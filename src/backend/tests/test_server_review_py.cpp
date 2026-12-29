#undef NDEBUG
// Round PY: the values of an object-centric log's objects over time.
//
// - /api/ocel/object-values lists the attributes by type, and answers with one of them over time.
// - /api/ocel/filter?variant=object_values keeps the objects by a value they have, had or end with.
//
// - Round QA: variant=object_value_group keeps those a difference between values speaks of.
//
// Usage: minera_server_review_py_tests <minera_server>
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

// Round QA: two parcels of two depots.
const std::string kDepots = R"({"objectTypes":[{"name":"parcel","attributes":[{"name":"status","type":"string"},{"name":"depot","type":"string"}]}],
"eventTypes":[{"name":"sort","attributes":[]},{"name":"send","attributes":[]}],
"objects":[{"id":"p1","type":"parcel","attributes":[{"name":"status","time":"1970-01-01T00:00:00Z","value":"new"},
{"name":"depot","time":"1970-01-01T00:00:00Z","value":"Ulm"},{"name":"status","time":"2024-01-02T10:00:00Z","value":"sent"}],"relationships":[]},
{"id":"p2","type":"parcel","attributes":[{"name":"status","time":"1970-01-01T00:00:00Z","value":"new"},
{"name":"depot","time":"1970-01-01T00:00:00Z","value":"Kiel"},{"name":"status","time":"2024-01-02T11:00:00Z","value":"sent"}],"relationships":[]}],
"events":[{"id":"e1","type":"sort","time":"2024-01-01T10:00:00Z","attributes":[],"relationships":[{"objectId":"p1","qualifier":"o"}]},
{"id":"e2","type":"send","time":"2024-01-02T10:00:00Z","attributes":[],"relationships":[{"objectId":"p1","qualifier":"o"}]},
{"id":"e3","type":"sort","time":"2024-01-01T11:00:00Z","attributes":[],"relationships":[{"objectId":"p2","qualifier":"o"}]},
{"id":"e4","type":"send","time":"2024-01-02T11:00:00Z","attributes":[],"relationships":[{"objectId":"p2","qualifier":"o"}]}]})";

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
    const std::string values = "/api/ocel/object-values", one = values + "?object_type=parcel&attribute_key=status";
    const auto says = [&](const std::string& label, const std::string& route, int status, const std::string& text) {
      const auto result = ask(client, route, {{"log", kLog}});
      expect(label, result && result->status == status && result->body.find(text) != std::string::npos, describe(result));
    };
    says("the attributes", values, 200, R"("attributes":[{"attribute":"status","numbers":false,"different":2,"changes":1}])");
    says("one of them over time", one, 200, R"("choices":[["new",1,1,0],["sent",1,0,1]])");
    says("a type without an attribute", values + "?object_type=parcel", 400, "go together");
    says("what they begin with and give way to", one + "&reasons=true", 200,
         R"({"value":"new","times":1,"left":1,"begins":[["sort",1]],"next":[["sent",1]]})");
    says("reasons for no attribute", values + "?reasons=true", 400, "reasons need an object_type");
    says("a parameter it does not know", one + "&most=3", 400, "unknown OCEL object values parameter: most");
    says("an attribute the type does not have", values + "?object_type=parcel&attribute_key=weight", 400, "have no attribute weight");
    const std::string filter = "/api/ocel/filter?variant=object_values&object_type=parcel&attribute_key=status";
    says("ends as sent", filter + "&values_json=%5B%22sent%22%5D", 200, R"("e1")");
    says("does not end as new", filter + "&values_json=%5B%22new%22%5D", 200, R"("ocel:events":{})");
    says("was new", filter + "&values_json=%5B%22new%22%5D&moment=ever", 200, R"("e1")");
    says("a moment it does not know", filter + "&values_json=%5B%22new%22%5D&moment=once", 400, "moment expects");
    says("a limit that is no number", filter + "&at_least=many", 400, "at_least expects a number");
    says("nothing to keep", filter, 400, "needs either values to keep");
    const auto grouped = [&](const std::string& label, const std::string& fields, int status, const std::string& with, const std::string& without) {
      const auto result = ask(client, "/api/ocel/filter?variant=object_value_group&object_type=parcel&attribute_key=status" + fields, {{"log", kDepots}});
      expect(label, result && result->status == status && result->body.find(with) != std::string::npos &&
                        (without.empty() || result->body.find(without) == std::string::npos), describe(result));
    };
    grouped("those of one depot", "&value=new&by_attribute=depot&by_name=Kiel", 200, R"("e3")", R"("e1")");
    grouped("that went on to a value", "&value=new&by_attribute=depot&by_name=Ulm&next=sent", 200, R"("e2")", R"("e4")");
    grouped("none that wait still", "&value=new&by_attribute=depot&by_name=Ulm&still=true", 200, R"("ocel:events":{})", R"("e1")");
    grouped("no such depot", "&value=new&by_attribute=depot&by_name=Bonn", 400, "no such group", "");
    grouped("no way to part them", "&value=new&by_name=Kiel", 400, "by_type or by_attribute", "");
    grouped("no group", "&value=new&by_attribute=depot", 400, "either by_name or", "");
    grouped("a name and a limit", "&value=new&by_attribute=depot&by_name=Kiel&by_from=3", 400, "either by_name or", "");
    grouped("still and next", "&value=new&by_attribute=depot&by_name=Kiel&next=sent&still=true", 400, "do not go together", "");
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review PY: all checks passed\n";
  return g_failures == 0 ? 0 : 1;
}
