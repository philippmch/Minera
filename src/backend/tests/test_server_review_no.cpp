#undef NDEBUG
// Review NO: what a log is planned with before it is opened.
//
// - The mine's own state grows with the log's distinct cases, not with its
//   events: 3.1 million events of 705 variants open in 6 GB, but were refused
//   on a 16 GB machine with a plan of 15.8. A log is now refused only when it
//   does not fit with its distinct cases counted either, from a CSV's rows in
//   any order of its cases and from an XES log's traces.
//
// Usage: minera_server_review_no_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdlib>
#include <iostream>
#include <map>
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

using Items = httplib::MultipartFormDataItems;

// 500 cases of 5 events, case, activity and timestamp: all alike, or no two
// with the same activities.
std::string step(int c, int e, bool alike) {
  static const char* const steps[] = {"Register", "Check, again", "Decide", "Notify", "Archive", "Pay", "Close"};
  int digit = c;
  for (int i = 0; i < e; ++i) digit /= 4;
  return steps[(e + (alike ? 0 : digit % 4)) % 7];
}

std::string row(int c, int e, bool alike) {
  return "k" + std::to_string(c) + ",\"" + step(c, e, alike) + "\",2024-02-0" + std::to_string(1 + e) + " 08:00:00\n";
}

// `mixed`: the first event of every case, then the second of every case, ...
// instead of case by case.
std::string csv(bool alike, bool mixed) {
  std::string text = "Order,Step,When\n";
  for (int i = 0; i < 2500; ++i) text += mixed ? row(i % 500, i / 500, alike) : row(i / 5, i % 5, alike);
  return text;
}

std::string xes(bool alike) {
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  for (int c = 0; c < 500; ++c) {
    text += "<trace><string key=\"concept:name\" value=\"k" + std::to_string(c) + "\"/>\n";
    for (int e = 0; e < 5; ++e)
      text += "<event><string key=\"concept:name\" value=\"" + step(c, e, alike) +
              "\"/><date key=\"time:timestamp\" value=\"2024-02-0" + std::to_string(1 + e) + "T08:00:00.000+00:00\"/></event>\n";
    text += "</trace>\n";
  }
  return text + "</log>\n";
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

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  // 2,500 events: 10.2 MB planned one after another (4,096 bytes each), 4.5 MB
  // side by side where all cases are alike. An XES log adds 1,024 to each.
  const auto server = start(argv[1], {"--mine-memory-budget", "8500000"});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  const auto mine = [&](const std::string& text, const std::string& name, const std::string& activity) {
    Items items = {{"log", text, name, "application/octet-stream"}, {"include_traces", "false", "", ""}};
    if (!activity.empty()) {
      items.push_back({"case_column", "Order", "", ""});
      items.push_back({"activity_column", activity, "", ""});
      items.push_back({"timestamp_column", "When", "", ""});
    }
    return client.Post("/api/mine", items);
  };
  const auto opened = [](const httplib::Result& result) {
    return result && result->status == 200 && result->body.find("\"event_count\": 2500") != std::string::npos;
  };
  const auto refused = [](const httplib::Result& result, long long bytes) {
    return result && result->status == 413 && result->body.find("\"family\":\"MINE_LIMIT\"") != std::string::npos &&
           result->body.find("\"estimated_bytes\":" + std::to_string(bytes) + ",") != std::string::npos;
  };
  for (const bool mixed : {false, true}) {
    const std::string order = mixed ? ", its cases mixed" : ", case by case";
    const auto alike = mine(csv(true, mixed), "alike.csv", "Step");
    expect("a table whose cases are alike opens" + order, opened(alike), describe(alike));
    const auto different = mine(csv(false, mixed), "different.csv", "Step");
    expect("one whose cases all differ is refused" + order, refused(different, 2500LL * 4096), describe(different));
  }
  const auto alike = mine(xes(true), "alike.xes", "");
  expect("an XES log whose cases are alike opens", opened(alike), describe(alike));
  // 384 bytes for the name of each of the 500 cases, 77 an event.
  const auto different = mine(xes(false), "different.xes", "");
  expect("one whose cases all differ is refused", refused(different, 2500LL * (4096 + 1024 + 77)), describe(different));
  // Without the column that names the steps every case would look alike; the
  // five texts of "Step" are a further column's then, a byte an event.
  const auto unnamed = mine(csv(true, false), "unnamed.csv", "Nothing");
  expect("without its activity column a table is planned as before", refused(unnamed, 2500LL * (4096 + 1)), describe(unnamed));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review NO server: all checks passed\n";
  return 0;
}
