#undef NDEBUG
// Round LM-C235: POST /api/own-columns (own_columns_route.hpp).
//
// - It says what columns of the reader's own (own_columns_json) come to on the
//   log as it was opened: the cases with each value, and of numbers their range.
// - The same columns mined are on every case, filters ask about them, and
//   /api/filter-count counts by them.
//
// Usage: minera_server_review_lmc235_tests <minera_server>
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
  const auto post = [&](const char* route, const Items& fields) { return client.Post(route, fields); };
  const auto number = [](const httplib::Result& result, const std::string& name) {
    const auto at = result ? result->body.find("\"" + name + "\":") : std::string::npos;
    return at == std::string::npos ? -1 : std::atoi(result->body.c_str() + at + name.size() + 3);
  };
  const auto has = [](const httplib::Result& result, const std::string& text) { return result && result->body.find(text) != std::string::npos; };
  const auto columns = [](const std::string& rows) { return Items{{"own_columns_json", rows, "", ""}}; };

  const std::string kAgain = R"(["column","Again","rules","No"],["value","Yes"],["when","1","is","step","Approve","2",""])";
  const std::string kHours = R"(["column","Hours","number"],["+","time","step","Place","step","Ship","3600","","",""])";
  const auto early = post("/api/own-columns", columns("[" + kAgain + "]"));
  expect("no column before a log is open", early && early->status == 409, describe(early));
  const auto opened = mine({});
  expect("the log opens", opened && opened->status == 200, describe(opened));

  const auto told = post("/api/own-columns", columns("[" + kAgain + "," + kHours + "]"));
  expect("the cases of each value", has(told, R"({"cases":60,"columns":[{"name":"Again","filled":60,"distinct":2,"values":[["No",40],["Yes",20]]})"), describe(told));
  // Shipped 3 to 12 hours after they were placed, six orders each.
  expect("the range of a number", has(told, R"("name":"Hours","filled":60,"distinct":10,)") && has(told, R"("numbers":{"min":3,"median":7.5,"mean":7.5,"max":12,"sum":450})"), describe(told));

  // Worked out from another of them, and from names given anew.
  Items built = columns("[" + kHours + R"(,["column","Slow","rules"],["value","slow"],["when","1","is","number","Hours","","11",""],["when","2","is","step","Release","",""]])");
  built.push_back({"rename_activities_json", R"([["Approve","Release"]])", "", ""});
  const auto chained = post("/api/own-columns", built);
  expect("a column of a column", has(chained, R"("name":"Slow","filled":12,"distinct":1,"values":[["slow",12]])"), describe(chained));

  // Mined, they are on the cases and can be asked about.
  Items kept = columns("[" + kAgain + "," + kHours + "]");
  kept.push_back({"case_conditions_json", R"([["1","is","value","Again","","Yes"],["2","is","number","case:Hours","","","5"]])", "", ""});
  const auto counted = post("/api/filter-count", kept);
  const auto mined = mine(kept);
  expect("filters ask about them", number(counted, "cases") == 6 && number(mined, "trace_count") == 6, describe(counted) + "\n  " + describe(mined));
  expect("they are the cases' own attributes", has(mined, "\"Again\"") && has(mined, "\"Hours\""), describe(mined));

  // Round LM-C238: a column every step has for itself: 200 steps, 60 of them orders placed.
  const std::string kPart = R"(["step column","Part","rules","rest"],["value","begin"],["when","1","is","first","Place"])";
  const auto steps = post("/api/own-columns", columns("[" + kPart + "," + kAgain + "]"));
  expect("the steps of each value", has(steps, R"({"name":"Part","steps":200,"filled":200,"distinct":2,"values":[["rest",140],["begin",60]]})") &&
         has(steps, R"("name":"Again","filled":60)"), describe(steps));
  const auto of_steps = mine(columns("[" + kPart + "]"));
  expect("they are the steps' own attributes", has(of_steps, R"("key": "Part", "events": 200)"), describe(of_steps));

  // Round LM-C240: only the steps that count: neither a second approval nor the order placed.
  Items some = columns("[" + kPart + "]");
  some.push_back({"step_conditions_json", R"([["1","not","repeated"],["2","is","value","Part","","rest"]])", "", ""});
  const auto left = post("/api/filter-count", some);
  const auto mined_left = mine(some);
  expect("the steps that count, and those by each condition alone",
         number(left, "cases") == 60 && number(left, "events") == 120 && has(left, R"("step_conditions":[180,140])"), describe(left));
  expect("the same mined", number(mined_left, "event_count") == 120, describe(mined_left));

  // Round LM-C348: how many orders of the region came before one: 48 of West, 12 of Nord, in the whole log and not in parts of it.
  const std::string kBefore = R"(["column","Before","number"],["+","earlier","Region","any"])";
  const auto before = post("/api/own-columns", columns("[" + kBefore + "]"));
  expect("the cases before one", has(before, R"("name":"Before","filled":60,"distinct":48,)") && has(before, R"("numbers":{"min":0,)") && has(before, R"("max":47,"sum":1194})"), describe(before));
  Items later = columns("[" + kAgain + "," + kBefore + "]");
  later.push_back({"case_conditions_json", R"([["1","is","number","case:Before","","12",""]])", "", ""});
  const auto later_counted = post("/api/filter-count", later);
  const auto later_mined = mine(later);
  expect("filters ask about them", number(later_counted, "cases") == 36 && number(later_mined, "trace_count") == 36, describe(later_counted) + "\n  " + describe(later_mined));

  // Round LM-C349: how far the last order of the region had come: all were placed at the same moment.
  const auto last_one = post("/api/own-columns", columns(R"([["column","Came to","previous","Region","value","concept:name"],["column","Shipped","previous","Region","step","Ship"]])"));
  expect("the last one of the same region", has(last_one, R"("name":"Came to","filled":58,"distinct":1,"values":[["Place",58]])") && has(last_one, R"("name":"Shipped","filled":58,"distinct":1,"values":[["No",58]])"), describe(last_one));

  // Round LM-C350: and how long it took, where it was over, and how many in a row were placed.
  const auto in_a_row = post("/api/own-columns", columns(R"([["column","Placed","number"],["+","streak","Region","Place"],["column","Took","number"],["+","took","Region","3600"]])"));
  expect("the last ones of the same region", has(in_a_row, R"("name":"Placed","filled":58,"distinct":47,)") && has(in_a_row, R"("name":"Took")"), describe(in_a_row));

  const auto refused = [&](const std::string& what, const std::string& rows) {
    const auto answer = post("/api/own-columns", columns(rows));
    expect(what, answer && answer->status == 400 && has(answer, "\"error\""), describe(answer));
  };
  refused("a name the log has", R"([["column","Region","rules"],["value","x"],["when","1","is","step","Ship","",""]])");
  refused("a kind it does not know", R"([["column","A","colour"]])");
  refused("no conditions", R"([["column","A","rules"],["value","x"]])");
  refused("no column at all", "[]");

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
