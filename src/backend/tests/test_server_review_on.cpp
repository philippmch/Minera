#undef NDEBUG
// Review ON: the case profiles of a log with thousands of different steps are
// grouped by the features most cases have (profile_common_features), and the
// answer says how many it left out.
//
// Usage: minera_server_review_on_tests <minera_server>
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
    items.push_back({key, value, key == "log" ? "log.csv" : "", key == "log" ? "application/octet-stream" : ""});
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
    // Two kinds of cases, each with a step of its own: 1,200 cases have 1,200 of those, and 2,400 ways to and from them.
    std::string log = "case,step,time\n";
    for (int n = 1000; n < 2200; ++n) {
      const auto id = std::to_string(n);
      log += id + ",Open,2024-01-02T10:00:00Z\n" + id + (n % 2 ? ",Repair" : ",Replace") + ",2024-01-02T11:00:00Z\n" +
             id + ",Remark " + id + ",2024-01-02T12:00:00Z\n" + id + ",Close,2024-01-02T13:00:00Z\n";
    }
    const auto mined = ask(client, "/api/mine", {{"log", log}, {"case_column", "case"}, {"activity_column", "step"}, {"timestamp_column", "time"}});
    expect("the log opens", mined && mined->status == 200, describe(mined));
    const auto at = mined ? mined->body.rfind("\"source_id\":\"") : std::string::npos;
    const auto source = at == std::string::npos ? std::string() : mined->body.substr(at + 13, mined->body.find('"', at + 13) - at - 13);
    const auto grouped = [&](const std::string& more) {
      return client.Post("/api/profile-clustering?profile_engine=reference&profile_cluster_count=2&profile_max_traces=100000&source_id=" + source + more, "", "text/plain");
    };
    const auto all = grouped("");
    expect("every feature unless asked", all && all->status == 200 && !contains(all, "rarer features left out"), describe(all));
    const auto common = grouped("&profile_common_features=20");
    expect("the common ones", common && common->status == 200 && contains(common, "rarer features left out: "), describe(common));
    expect("the other question is answered anew", contains(grouped("&profile_common_features=21"), "rarer features left out: ") && !contains(grouped(""), "rarer features left out"), "");
    for (const std::string wrong : {"0", "-1", "x", ""}) {
      const auto refused = grouped("&profile_common_features=" + wrong);
      expect("refused: " + wrong, refused && refused->status == 400, describe(refused));
    }
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review on: ok\n";
  return g_failures == 0 ? 0 : 1;
}
