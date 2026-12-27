#undef NDEBUG
// Round LM-C233: POST /api/filter-count (filter_count_route.hpp).
//
// - It says how many cases and events the filters of a form would keep, the
//   same as mining with them does, and how many cases meet each condition.
// - It counts on the log as it was opened, whatever is filtered now, and
//   changes nothing.
//
// Usage: minera_server_review_lmc233_tests <minera_server>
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

// Orders of three steps; every third is approved twice, every fifth goes to Nord, amounts grow with the number.
std::string orders(int count) {
  std::string text = "Order,Step,When,Region,Amount\n";
  for (int i = 1; i <= count; ++i) {
    const auto row = [&](const std::string& step, int hour) {
      text += "o" + std::to_string(i) + "," + step + ",2024-02-01 " + (hour < 10 ? "0" : "") + std::to_string(hour) + ":00:00," +
              (i % 5 == 0 ? "Nord" : "West") + "," + std::to_string(i * 100) + "\n";
    };
    row("Place", 8);
    row("Approve", 9);
    if (i % 3 == 0) row("Approve", 10);
    row("Ship", 11 + i % 10);
  }
  return text;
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

  const Items log{{"log", orders(60), "orders.csv", "text/csv"}, {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""},
                  {"timestamp_column", "When", "", ""}, {"include_traces", "false", "", ""}};
  const auto mine = [&](const Items& filters) {
    Items sent = log;
    sent.insert(sent.end(), filters.begin(), filters.end());
    return client.Post("/api/mine", sent);
  };
  const auto count = [&](const Items& filters) { return client.Post("/api/filter-count", filters); };
  const auto number = [](const httplib::Result& result, const std::string& name) {
    const auto at = result ? result->body.find("\"" + name + "\":") : std::string::npos;
    return at == std::string::npos ? -1 : std::atoi(result->body.c_str() + at + name.size() + 3);
  };
  const auto has = [](const httplib::Result& result, const std::string& text) { return result && result->body.find(text) != std::string::npos; };

  const auto early = count({{"min_length", "1", "", ""}});
  expect("nothing to count before a log is open", early && early->status == 409, describe(early));
  const auto opened = mine({});
  expect("the log opens", opened && opened->status == 200, describe(opened));

  const Items twice{{"case_conditions_json", R"([["1","is","step","Approve","2",""],["1","is","number","Amount","","5500",""],["2","not","value","Region","","Nord"]])", "", ""}};
  // 20 approved twice, 6 of 5500 or more (o55..o60, of which o57 and o60 are both): 24, without Nord's 15, 30, 45, 55 and 60.
  const auto asked = count(twice);
  expect("cases that meet both lines", number(asked, "cases") == 19 && number(asked, "total_cases") == 60, describe(asked));
  expect("the cases of each condition by itself", has(asked, "\"conditions\":[20,6,48]"), describe(asked));

  // The same filters mined keep as many; each is counted on the whole log, not on what is left.
  const std::vector<std::pair<std::string, Items>> several{
      {"conditions", twice},
      {"by the events in a time frame", {{"time_from", "2024-02-01T09:30:00", "", ""}}},
      {"by duration", {{"case_duration_min", "36000", "", ""}}},
      {"by the most common variant", {{"top_variants", "1", "", ""}}},
      {"a step dropped", {{"remove_activities", "Approve", "", ""}}},
      {"a step by its new name", {{"rename_activities_json", R"([["Approve","Release"]])", "", ""}, {"case_conditions_json", R"([["1","is","step","Release","2",""]])", "", ""}}},
  };
  for (const auto& [what, filters] : several) {
    const auto counted = count(filters);
    const auto mined = mine(filters);
    expect(what + ": as many cases as mining keeps", number(counted, "cases") > 0 && number(counted, "cases") == number(mined, "trace_count"), describe(counted) + "\n  " + describe(mined));
    expect(what + ": as many events", number(counted, "events") == number(mined, "event_count"), describe(counted) + "\n  " + describe(mined));
  }
  const auto none = count({{"case_conditions_json", R"([["1","is","step","Approve","3",""]])", "", ""}});
  expect("none are left", number(none, "cases") == 0 && has(none, "\"conditions\":[0]"), describe(none));
  const auto all = count({{"include_traces", "false", "", ""}});
  expect("no filter keeps the log", number(all, "cases") == 60 && number(all, "events") == number(all, "total_events"), describe(all));
  const auto wrong = count({{"case_conditions_json", R"([["1","is","colour","Approve",""]])", "", ""}});
  expect("a condition it does not know is refused", wrong && wrong->status == 400 && has(wrong, "\"error\""), describe(wrong));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
