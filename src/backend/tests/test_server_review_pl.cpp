#undef NDEBUG
// Review PL: the tools of a big log read what they need of it, not a copy.
//
// - Checks of a model answer the same from the steps alone as from the whole
//   log, which is read where it says more of its activities.
// - The tools that read a table's columns answer the same however many others
//   stand beside those.
//
// Usage: minera_server_review_pl_tests <minera_server>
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

// `cases` cases on several ways; `beside`: columns no tool is asked about.
// `activity`: a column of that name, which may stand for the activities too.
std::string csv(int cases, bool beside, bool activity) {
  std::string text = "Order,Step,When,Clerk";
  if (activity) text += ",activity";
  if (beside) text += ",Amount,Note,Due";
  text += '\n';
  const std::vector<std::vector<std::string>> ways = {
      {"Order", "Check", "Ship", "Bill"}, {"Order", "Ship", "Check", "Bill"}, {"Order", "Check", "Check", "Ship", "Bill"}, {"Order", "Bill"}};
  for (int c = 0; c < cases; ++c) {
    const auto& way = ways[(c + c / 7) % 4];
    for (std::size_t e = 0; e < way.size(); ++e) {
      const auto minute = std::to_string(10 + (c * 13 + static_cast<int>(e)) % 50);
      text += "k" + std::to_string(c) + "," + way[e] + ",2024-02-" + std::to_string(10 + e) + "T08:" + minute + ":00,Clerk " +
              std::to_string((c + static_cast<int>(e)) % 3);
      if (activity) text += "," + way[e];
      if (beside) text += "," + std::to_string(c * 3 % 17) + ".50,note " + std::to_string(c * 5 % 11) + (c % 4 ? ",2024-03-01" : ",");
      text += '\n';
    }
  }
  return text;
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
  const auto plain = start(argv[1], {}), other = start(argv[1], {});
  httplib::Client one("127.0.0.1", plain.port), two("127.0.0.1", other.port);
  one.set_read_timeout(120, 0);
  two.set_read_timeout(120, 0);
  const auto same = [&](const std::string& what, const std::vector<std::string>& paths) {
    for (const auto& path : paths) {
      const bool get = path.starts_with("/api/dfg-dataframe");
      const auto a = get ? one.Get(path) : one.Post(path), b = get ? two.Get(path) : two.Post(path);
      expect(what + " " + path, a && a->status == 200, describe(a));
      const auto x = answer(a), y = answer(b);
      std::size_t at = 0;
      while (at < x.size() && at < y.size() && x[at] == y[at]) ++at;
      expect(what + " " + path + " is the same", x == y,
             x.substr(at < 60 ? 0 : at - 60, 160) + "\n  " + y.substr(at < 60 ? 0 : at - 60, 160));
    }
  };

  // The column "activity" turns the steps alone off: the whole log is read.
  auto a = mine(one, csv(200, false, false), {}), b = mine(two, csv(200, false, true), {});
  expect("a log opens", a && a->status == 200, describe(a));
  expect("a log with the column opens", b && b->status == 200, describe(b));
  std::vector<std::string> checks = {"/api/align-process-tree", "/api/align?miner=inductive", "/api/align-decomposed?miner=inductive"};
  for (const std::string miner : {"inductive", "alpha", "heuristic", "powl"}) checks.push_back("/api/evaluate?miner=" + miner);
  same("steps alone:", checks);

  const std::string table = "dfg_activity_attribute=concept%3Aname&dfg_timestamp_attribute=time%3Atimestamp&dfg_case_id_attribute=case%3Aconcept%3Aname";
  a = mine(one, csv(200, false, false), {});
  b = mine(two, csv(200, true, false), {});
  expect("a wide log opens", b && b->status == 200, describe(b));
  same("columns beside:",
       {"/api/dfg-dataframe?dfg_operation=graph&dfg_measure=frequency&dfg_backend=pandas&dfg_reduce_columns=true&" + table,
        "/api/concept-drift?drift_activity_attribute=concept%3Aname&drift_case_id_attribute=case%3Aconcept%3Aname&drift_timestamp_attribute=time%3Atimestamp&drift_sub_log_size=20&drift_window_size=4&drift_num_permutations=20",
        "/api/evaluate?miner=inductive"});
  stop(plain);
  stop(other);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PL server: all checks passed\n";
  return 0;
}
