#undef NDEBUG
// Round SL: POST /api/column-values (column_values_route.hpp).
//
// - It lists the values of a column with the cases that have each, the most
//   common first: all of them, not the 25 the answer of a mined log names.
// - A filter on a value keeps as many cases as are told of it, under the names
//   the renames give, whatever is filtered now.
//
// Usage: minera_server_review_sl_tests <minera_server>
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

// Cases of three steps: each vendor V1..V60 has as many as its number says, the second step is done by one of two
// teams and the third by both in every fourth case, amounts run from 0.5 on, and every tenth case has no note.
std::string orders() {
  std::string text = "Order,Step,When,User,Vendor,Team,Amount,Note\n";
  int number = 0;
  for (int vendor = 1; vendor <= 60; ++vendor)
    for (int i = 0; i < vendor; ++i) {
      ++number;
      const auto row = [&](const std::string& step, int hour, const std::string& user, const std::string& team) {
        text += "o" + std::to_string(number) + "," + step + ",2024-02-01 " + (hour < 10 ? "0" : "") + std::to_string(hour) + ":00:00," + user + ",V" +
                std::to_string(vendor) + "," + team + "," + std::to_string(number) + ".5," + (number % 10 ? "n" + std::to_string(number % 3) : "") + "\n";
      };
      row("Place", 8, "ann", "Nord");
      row("Approve", 9, number % 2 ? "bob" : "Bob", "Nord");
      row("Ship", 10, "cid", number % 4 ? "Nord" : "West");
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

  const Items log{{"log", orders(), "orders.csv", "text/csv"}, {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""},
                  {"timestamp_column", "When", "", ""}, {"resource_column", "User", "", ""}, {"include_traces", "false", "", ""}};
  const auto mine = [&](const Items& filters) {
    Items sent = log;
    sent.insert(sent.end(), filters.begin(), filters.end());
    return client.Post("/api/mine", sent);
  };
  const auto values = [&](const std::string& key, const Items& more = {}) {
    Items sent{{"key", key, "", ""}};
    sent.insert(sent.end(), more.begin(), more.end());
    return client.Post("/api/column-values", sent);
  };
  const auto has = [](const httplib::Result& result, const std::string& text) { return result && result->body.find(text) != std::string::npos; };

  const auto early = values("Vendor");
  expect("nothing to list before a log is open", early && early->status == 409, describe(early));
  const auto opened = mine({});
  expect("the log opens", opened && opened->status == 200, describe(opened));

  // 1 + 2 + ... + 60 = 1830 cases.
  const auto vendors = values("Vendor");
  expect("every vendor, the one with the most cases first", has(vendors, R"({"cases":1830,"filled":1830,"distinct":60,"values":[["V60",60],["V59",59],)") && has(vendors, R"(["V1",1]])"), describe(vendors));
  expect("words are no numbers", !has(vendors, "numbers"), describe(vendors));
  const auto few = values("Vendor", {{"limit", "2", "", ""}});
  expect("as many as asked for", has(few, R"("distinct":60,"values":[["V60",60],["V59",59]]})"), describe(few));
  // A case counts once for a value, however many of its steps have it, and for each of its values.
  const auto teams = values("Team");
  expect("a case with two values counts for both", has(teams, R"("values":[["Nord",1830],["West",457]])"), describe(teams));
  const auto notes = values("Note");
  expect("cases without a value are not counted", has(notes, R"("filled":1647,"distinct":3)"), describe(notes));
  const auto amounts = values("Amount", {{"limit", "1", "", ""}});
  expect("numbers say from where to where", has(amounts, R"("distinct":1830,)") && has(amounts, R"("numbers":{"min":1.5,"max":1830.5})"), describe(amounts));
  const auto people = values("org:resource");
  expect("who did the steps", has(people, R"(["ann",1830],["cid",1830],["Bob",915],["bob",915]])"), describe(people));
  const auto merged = values("org:resource", {{"rename_resources_json", R"([["bob","Bob"]])", "", ""}});
  expect("under one name", has(merged, R"("distinct":3,"values":[["Bob",1830],["ann",1830],["cid",1830]])"), describe(merged));
  const auto renamed = values("Team", {{"rename_values_json", R"([["Team","West","Nord"]])", "", ""}});
  expect("two values under one name count a case once", has(renamed, R"("distinct":1,"values":[["Nord",1830]])"), describe(renamed));

  // A filter on a value keeps the cases told of it, and the values told are still those of the whole log.
  const auto kept = mine({{"attribute_conditions_json", R"([["Vendor","","keep","V7"]])", "", ""}});
  expect("a filter keeps as many", has(kept, "\"trace_count\": 7,") || has(kept, "\"trace_count\":7,"), describe(kept));
  const auto after = values("Vendor");
  expect("the same once filtered", vendors && after && after->body == vendors->body, describe(after));

  const auto unknown = values("Colour");
  expect("a column it does not have has no values", has(unknown, R"("filled":0,"distinct":0,"values":[]})"), describe(unknown));
  expect("a column is needed", values("")->status == 400, "");
  expect("a limit is a number", values("Vendor", {{"limit", "few", "", ""}})->status == 400, "");

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
