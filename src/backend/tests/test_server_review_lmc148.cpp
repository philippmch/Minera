#undef NDEBUG
// Round LM-C148: the logs of several pages at once (page_logs.hpp).
//
// - A request that names the log its page shows (X-Minera-Log) is answered
//   from that one, also after another page opened another log.
// - A page's next log takes the place of its own, not of another page's.
// - A log no longer held, or of an earlier server run, is a 409.
// - Without the header the last log mined is the one, as before.
// - Each log keeps its own clustering (round LM-C151).
//
// Usage: minera_server_review_lmc148_tests <minera_server>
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
  if (const char* pinned = std::getenv("MINERA_TEST_SERVER_PORT"); pinned && *pinned)
    return std::atoi(pinned);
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

// Two short cases whose middle step has this name.
std::string orders(const std::string& step) {
  return "Order,Step,When\no1,Place,2024-02-01 10:00:00\no1," + step + ",2024-02-01 11:00:00\no1,Ship,2024-02-02 09:00:00\n"
         "o2,Place,2024-02-03 10:00:00\no2," + step + ",2024-02-03 12:00:00\no2,Ship,2024-02-04 09:00:00\n";
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const int port = free_port();
  const std::string port_text = std::to_string(port);
  std::vector<std::string> args = {argv[1], "--port", port_text, "--frontend", "/nonexistent-minera-frontend"};
  std::vector<char*> raw;
  for (auto& arg : args) raw.push_back(arg.data());
  raw.push_back(nullptr);
  pid_t server = 0;
  if (::posix_spawn(&server, argv[1], nullptr, nullptr, raw.data(), environ) != 0) {
    std::cerr << "cannot start " << argv[1] << '\n';
    return 2;
  }
  httplib::Client client("127.0.0.1", port);
  client.set_read_timeout(120, 0);
  bool ready = false;
  for (int attempt = 0; attempt < 200 && !ready; ++attempt) {
    if (auto result = client.Get("/api/version"); result && result->status == 200) ready = true;
    else std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  if (!ready) {
    std::cerr << "FAIL: server answers /api/version\n";
    ::kill(server, SIGTERM);
    return 1;
  }

  const auto page = [](const std::string& log) { return log.empty() ? httplib::Headers{} : httplib::Headers{{"X-Minera-Log", log}}; };
  const auto mine = [&](const std::string& step, const std::string& shown) {
    return client.Post("/api/mine", page(shown), Items{{"log", orders(step), step + ".csv", "text/csv"},
        {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""}, {"timestamp_column", "When", "", ""},
        {"include_traces", "false", "", ""}});
  };
  // The text of a string member of an answer.
  const auto member = [](const httplib::Result& result, const std::string& name) {
    const auto body = result ? result->body : std::string();
    auto at = body.rfind("\"" + name + "\":");
    if (at == std::string::npos) return std::string();
    at = body.find('"', at + name.size() + 3);
    return at == std::string::npos ? std::string() : body.substr(at + 1, body.find('"', at + 1) - at - 1);
  };
  const auto log_of = [&](const httplib::Result& result) { return member(result, "run_id") + "." + member(result, "source_id"); };
  // Which log a page's download holds.
  const auto shows = [&](const std::string& shown, const std::string& step) {
    const auto xes = client.Get("/api/xes", page(shown));
    return xes && xes->status == 200 && xes->body.find("\"" + step + "\"") != std::string::npos;
  };
  const auto gone = [&](const std::string& shown) {
    const auto xes = client.Get("/api/xes", page(shown));
    return xes && xes->status == 409 && xes->body.find("no longer holds the log this page shows") != std::string::npos;
  };

  const auto first = mine("Pack", "none");
  expect("the first page opens a log", first && first->status == 200, describe(first));
  const auto second = mine("Bake", "none");
  expect("the second page opens another", second && second->status == 200, describe(second));
  const auto one = log_of(first), two = log_of(second);
  expect("the first page is answered from its log", shows(one, "Pack") && !shows(one, "Bake"), one);
  expect("the second from its own", shows(two, "Bake") && !shows(two, "Pack"), two);
  expect("a request naming none reads the last log", shows("", "Bake"), two);
  const auto id = member(first, "source_id");
  // Round LM-C151: a clustering made on one page stays when the other page makes one.
  const auto cluster = [&](const std::string& shown) {
    return client.Post("/api/profile-clustering?profile_variant=sklearn_profiles&profile_cluster_count=2&include_cases=true&source_id=" +
        shown.substr(shown.find('.') + 1), page(shown), std::string(), "application/json");
  };
  const auto opens = [&](const std::string& shown, const httplib::Result& groups, const std::string& step) {
    const auto xes = client.Post("/api/clustering/export?analysis_id=" + member(groups, "analysis_id") + "&source_id=" +
        shown.substr(shown.find('.') + 1) + "&selection=c/0&format=xes", page(shown), std::string(), "application/json");
    return xes && xes->status == 200 && xes->body.find("\"" + step + "\"") != std::string::npos;
  };
  const auto groups_one = cluster(one), groups_two = cluster(two);
  expect("both pages group their cases", groups_one && groups_one->status == 200 && groups_two && groups_two->status == 200,
         describe(groups_one) + " / " + describe(groups_two));
  expect("a group of the first page opens after the second page's clustering", opens(one, groups_one, "Pack"), describe(groups_one));
  expect("and one of the second", opens(two, groups_two, "Bake"), describe(groups_two));
  expect("a page cannot open the other's groups", !opens(two, groups_one, "Pack"), describe(groups_one));
  const auto again = cluster(one);
  expect("a page's next clustering replaces its own", opens(one, again, "Pack") && !opens(one, groups_one, "Pack"), describe(again));
  const auto schema = client.Get("/api/log-query/schema", page(one));
  expect("a route that names its log says the same one", schema && schema->status == 200 && member(schema, "source_id") == id, describe(schema));

  // The first page opens another log in the place of its own.
  const auto third = mine("Weld", one);
  const auto three = log_of(third);
  expect("the first page shows its new log", shows(three, "Weld"), describe(third));
  expect("the second page keeps its log", shows(two, "Bake"), two);
  expect("the replaced log is gone", gone(one), one);

  // Three logs of other pages are kept beside the open one.
  std::vector<std::string> pages{two, three};
  for (const char* step : {"Sew", "Cut", "Dye"}) pages.push_back(log_of(mine(step, "none")));
  expect("the oldest page's log is let go", gone(two), two);
  expect("the others stay", shows(pages[1], "Weld") && shows(pages[2], "Sew") && shows(pages[3], "Cut") && shows(pages[4], "Dye"), pages[1]);

  expect("a log of an earlier run is gone", gone("earlier-run." + member(third, "source_id")), three);
  expect("so is one that never was", gone("999999"), "999999");
  const auto version = client.Get("/api/version", page(two));
  expect("a route that reads no log answers all the same", version && version->status == 200, describe(version));

  // Requests that name no page keep nothing beside the log they open.
  const auto plain = mine("Glue", "");
  expect("a request without a page opens a log", plain && plain->status == 200, describe(plain));
  const auto last = mine("Fold", "");
  expect("which the next one replaces", last && last->status == 200 && gone(log_of(plain)), describe(last));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
