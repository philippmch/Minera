#undef NDEBUG
// Review OM: /api/step-times answers the time between the steps of the open
// log's cases, and lists the unusual ones; /api/log-query with large=true
// answers more than 16 MB.
//
// Usage: minera_server_review_om_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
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
    const auto none = client.Get("/api/step-times?source_id=1");
    expect("no log open", none && none->status == 409, describe(none));
    // A is followed by B after an hour, in the case "late, one" after a day; one goes back to A.
    std::string log = "case,step,time\n";
    for (int n = 10; n < 40; ++n) {
      const auto id = std::to_string(n);
      log += id + ",A,2024-01-02T10:00:00Z\n" + id + ",B,2024-01-02T11:00:0" + std::to_string(n % 2) + "Z\n";
    }
    log += "\"late, one\",A,2024-01-02T10:00:00Z\n\"late, one\",B,2024-01-03T10:00:00Z\n\"late, one\",A,2024-01-03T11:00:00Z\n";
    const auto mined = ask(client, "/api/mine", {{"log", log}, {"case_column", "case"}, {"activity_column", "step"}, {"timestamp_column", "time"}});
    expect("the log opens", mined && mined->status == 200, describe(mined));
    const auto at = mined ? mined->body.rfind("\"source_id\":\"") : std::string::npos;
    const auto source = at == std::string::npos ? std::string() : mined->body.substr(at + 13, mined->body.find('"', at + 13) - at - 13);
    const auto route = "/api/step-times?source_id=" + source;
    const auto next = client.Get(route);
    expect("measured to the next time",
           next && next->status == 200 && contains(next, "\"measure\":\"next\",\"zeta\":3,\"case_count\":31,\"unusual_case_count\":1,\"events_left_out\":0,\"steps_repeat\":true,\"activities\":[\"A\",\"B\"]") &&
               contains(next, "[0,0,1,90000,0]") && contains(next, "\n[0,1,31,") && contains(next, ",1,0,\"late, one\",86400]") && contains(next, "[1,0,1,3600,0]"),
           describe(next));
    const auto every = client.Get(route + "&measure=every&zeta=6.5");
    expect("measured to every time", every && every->status == 200 && contains(every, "\"measure\":\"every\",\"zeta\":6.5,") && contains(every, "\"unusual_case_count\":0"), describe(every));
    const auto list = client.Get(route + "&list=csv");
    expect("the unusual times listed",
           list && list->status == 200 && list->get_header_value("Content-Type").rfind("text/csv", 0) == 0 &&
               list->body.rfind("case,from,to,time_seconds,typical_seconds,standard_deviation_seconds,standard_deviations_away\n\"late, one\",A,B,86400,", 0) == 0 &&
               std::count(list->body.begin(), list->body.end(), '\n') == 2,
           describe(list));
    for (const std::string wrong : {"&measure=last", "&zeta=0", "&zeta=x", "&list=json", "&more=1"}) {
      const auto refused = client.Get(route + wrong);
      expect("refused: " + wrong, refused && refused->status == 400, describe(refused));
    }
    const auto gone = client.Get("/api/step-times?source_id=999");
    expect("another log", gone && gone->status == 409, describe(gone));
    // 63 rows of 300,000 characters.
    const std::string sql = "SELECT printf('%.*c', 300000, 'x') FROM dataframe";
    const auto refused = client.Post("/api/log-query?engine=sqlite&limit=1000&source_id=" + source, sql, "text/plain");
    expect("more than 16 MB is refused as before", refused && refused->status == 400 && contains(refused, "16777216-byte output limit"), describe(refused));
    const auto large = client.Post("/api/log-query?engine=sqlite&limit=1000&large=true&source_id=" + source, sql, "text/plain");
    expect("and answered with large=true", large && large->status == 200 && large->body.size() > 18'000'000, describe(large));
  }
  stop(server);
  if (g_failures == 0) std::cout << "server review om: ok\n";
  return g_failures == 0 ? 0 : 1;
}
