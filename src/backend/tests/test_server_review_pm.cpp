#undef NDEBUG
// Review PM: groups of people as an organization has them reach the server.
//
// - The groups that roles gave are taken from a form's body where they are too
//   long for a request line, and beside a table without org:group.
// - The answer is the one the request line gets.
// - A body beyond the limit is refused in words.
//
// Usage: minera_server_review_pm_tests <minera_server>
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

using Items = httplib::MultipartFormDataItems;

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

using Fields = std::vector<std::pair<std::string, std::string>>;

httplib::Result mine(httplib::Client& client, const std::string& text, const Fields& fields) {
  Items items = {{"log", text, "orders.csv", "text/csv"}, {"include_traces", "false", "", ""},
                 {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""}, {"timestamp_column", "When", "", ""}};
  for (const auto& [name, value] : fields) items.push_back({name, value, "", ""});
  return client.Post("/api/mine", items);
}

// The answer without the numbers of its log and run.
std::string answer(const httplib::Result& result) {
  if (!result) return "no response";
  std::string text = std::to_string(result->status) + " " + result->body;
  for (const std::string key : {"\"source_id\"", "\"run_id\""})
    for (auto at = text.find(key); at != std::string::npos; at = text.find(key, at + 1))
      text.erase(at + key.size(), text.find_first_of(",}", at) - at - key.size());
  return text;
}

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto server = start(argv[1], {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  std::string text = "Order,Step,When,Clerk\n";
  std::string first = "[", second = "[";
  for (int c = 0; c < 600; ++c) {
    const auto clerk = "Clerk number " + std::to_string(1000 + c);
    text += "k" + std::to_string(c) + ",Order,2024-02-10T08:00:00," + clerk + "\nk" + std::to_string(c) + (c % 2 ? ",Bill" : ",Ship") +
            ",2024-02-11T08:00:00," + clerk + "\n";
    auto& group = c % 2 ? first : second;
    group += (group.size() > 1 ? ",\"" : "\"") + clerk + "\"";
  }
  const auto opened = mine(client, text, {});
  expect("a log opens", opened && opened->status == 200, describe(opened));
  const auto form = [&](const std::string& groups) {
    return httplib::detail::params_to_query_str({{"local_diagnostics_resource_attribute", "Clerk"},
                                                 {"local_diagnostics_group_attribute", "case:concept:name"},
                                                 {"local_diagnostics_groups_json", groups}});
  };
  const std::string path = "/api/local-diagnostics", type = "application/x-www-form-urlencoded";
  const auto large = form("{\"Billing\":" + first + "],\"Shipping\":" + second + "]}");
  expect("the groups are too long for a request line", large.size() > 8192, std::to_string(large.size()));
  const auto all = client.Post(path, large, type);
  expect("the groups of 600 people", all && all->status == 200 && all->body.find("\"Billing\":{\"Bill\":1,\"Order\":0.5") != std::string::npos,
         describe(all));
  const auto few = form("{\"A\":[\"Clerk number 1001\",\"Clerk number 1002\"]}");
  const auto line = client.Post(path + "?" + few), body = client.Post(path, few, type);
  expect("a request line", line && line->status == 200, describe(line));
  expect("a body says the same", answer(line) == answer(body), describe(body));
  const auto beyond = client.Post(path, form("{\"A\":[\"" + std::string(5 << 20, 'x') + "\"]}"), type);
  expect("too many settings", beyond && beyond->status == 413 && beyond->body.find("settings are longer") != std::string::npos, describe(beyond));
  const auto roles = client.Post("/api/roles?roles_resource_attribute=Clerk");
  expect("roles of 600 people", roles && roles->status == 200, describe(roles));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PM server: all checks passed\n";
  return 0;
}
