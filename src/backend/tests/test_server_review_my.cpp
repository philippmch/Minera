#undef NDEBUG
// Round MY: big logs over the server.
//
// - preview_rows on /api/decision-tables and /api/data-petri-net gives tables
//   too large to encode by attribute, small ones as before; table_csv=PLACE
//   answers a whole table as CSV, for decision tables only.
// - /api/log-query/schema?roles=true names the columns a CSV was opened with;
//   without it, and otherwise, the answer is the one before.
// - /api/discover-inductive-input answers the same for a log whose copies are
//   left out as for one whose copies are listed, but for those.
//
// Usage: minera_server_review_my_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cstdint>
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

// `cases` orders of four events each, handled by forty people, in columns of a spreadsheet's names.
std::string orders(int cases, const char* last = "Ship") {
  std::string text = "Order,Step,When,Who\n";
  for (int i = 0; i < cases; ++i)
    for (int j = 0; j < 4; ++j)
      text += "o" + std::to_string(i) + "," + (j == 0 ? "Place" : j == 1 ? (i % 3 ? "Check" : "Pay") : j == 2 ? (i % 3 ? "Pay" : "Check") : last) +
              ",2024-02-0" + std::to_string(1 + j) + " 10:" + std::to_string(10 + i % 50) + ":00,p" + std::to_string((i * 7 + j * j * 5) % 40) + "\n";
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

  const auto items = [](const std::string& log) {
    return Items{{"log", log, "orders.csv", "text/csv"},
                 {"case_column", "Order", "", ""},
                 {"activity_column", "Step", "", ""},
                 {"timestamp_column", "When", "", ""},
                 {"resource_column", "Who", "", ""},
                 {"include_traces", "false", "", ""}};
  };
  // An order number for each case: thousands of columns once encoded.
  const auto numbered = [](int cases) {
    std::string text = "Order,Step,When,Who,Reference\n";
    for (int i = 0; i < cases; ++i)
      for (int j = 0; j < 3; ++j)
        text += "o" + std::to_string(i) + "," + (j == 0 ? "Place" : j == 1 ? (i % 3 ? "Check" : "Pay") : "Ship") +
                ",2024-02-0" + std::to_string(1 + j) + " 10:" + std::to_string(10 + i % 50) + ":00,p" +
                std::to_string((i * 7 + j * j * 5) % 40) + ",ref " + std::to_string(i) + "\n";
    return text;
  };

  // A small log: a preview changes nothing.
  auto mined = client.Post("/api/mine", items(orders(60)));
  expect("mines the small log", mined && mined->status == 200, describe(mined));
  for (const std::string route : {"/api/decision-tables", "/api/data-petri-net"}) {
    const auto plain = client.Post(route + "?miner=inductive");
    const auto preview = client.Post(route + "?miner=inductive&preview_rows=5");
    expect(route + " answers", plain && plain->status == 200, describe(plain));
    expect(route + " keeps small tables encoded", preview && plain && preview->body == plain->body, describe(preview));
  }

  // The columns the log was opened with.
  const auto before = client.Get("/api/log-query/schema");
  const auto roles = client.Get("/api/log-query/schema?roles=true");
  expect("no roles unless asked for", before && before->body.find("\"roles\"") == std::string::npos, describe(before));
  expect("names the columns", roles && roles->body.find("\"roles\":{\"case\":\"Order\",\"activity\":\"Step\",\"timestamp\":\"When\",\"resource\":\"Who\"}") != std::string::npos, describe(roles));
  expect("the rest is the same", before && roles && roles->body.starts_with(before->body.substr(0, before->body.size() - 1)), describe(roles));

  // A log whose tables are too large.
  mined = client.Post("/api/mine", items(numbered(1700)));
  expect("mines the numbered log", mined && mined->status == 200, describe(mined));
  const auto shown = client.Post("/api/decision-tables?miner=inductive&preview_rows=5");
  expect("a large table by attribute", shown && shown->status == 200 && shown->body.find("\"variant\":\"attributes\"") != std::string::npos &&
         shown->body.find("\"key\":\"Reference\"") != std::string::npos && shown->body.size() < 20000, describe(shown));
  const auto place_at = shown ? shown->body.find("\"place\":") : std::string::npos;
  if (place_at != std::string::npos) {
    const auto place = std::to_string(std::atoi(shown->body.c_str() + place_at + 8));
    const auto csv = client.Post("/api/decision-tables?miner=inductive&table_csv=" + place);
    expect("the whole table as CSV", csv && csv->status == 200 && csv->get_header_value("Content-Type").starts_with("text/csv") &&
           std::count(csv->body.begin(), csv->body.end(), '\n') == 1701, describe(csv));
    const auto guarded = client.Post("/api/data-petri-net?miner=inductive&table_csv=" + place);
    expect("a guarded model has no table to give", guarded && guarded->status == 400, describe(guarded));
  }
  const auto wrong = client.Post("/api/decision-tables?miner=inductive&table_csv=9999");
  expect("no table at a place without a choice", wrong && wrong->status == 400, describe(wrong));
  for (const std::string value : {"-1", "x", ""}) {
    const auto bad = client.Post("/api/decision-tables?miner=inductive&preview_rows=" + value);
    expect("preview_rows=" + value + " is refused", bad && bad->status == 400, describe(bad));
  }

  // The Inductive tool on the same file, its copies of the log listed or not.
  const Items upload{{"input", orders(60), "orders.csv", "text/csv"},
                     {"input_shape", "log", "", ""}, {"input_format", "auto", "", ""}, {"inductive_variant", "log", "", ""},
                     {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""},
                     {"timestamp_column", "When", "", ""}, {"resource_column", "Who", "", ""}};
  const auto listed = client.Post("/api/discover-inductive-input", upload);
  const auto limited = client.Post("/api/discover-inductive-input", httplib::Headers{{"X-Minera-Log-Copies-Up-To", "239"}}, upload);
  const auto enough = client.Post("/api/discover-inductive-input", httplib::Headers{{"X-Minera-Log-Copies-Up-To", "240"}}, upload);
  expect("the Inductive tool answers", listed && listed->status == 200, describe(listed));
  // 241 lines but 240 events: read again so that its cells list as before.
  expect("a log within the limit is listed whole", enough && listed && enough->body == listed->body, describe(enough));
  const auto part = [](const httplib::Result& result, const std::string& from, const std::string& to) {
    if (!result) return std::string();
    const auto begin = result->body.find("\"" + from + "\":"), end = result->body.find("\"" + to + "\":", begin);
    return begin == std::string::npos || end == std::string::npos ? std::string() : result->body.substr(begin, end - begin);
  };
  expect("the same model without the copies", limited && limited->status == 200 && !part(listed, "native_dfg", "prepared_log").empty() &&
         part(limited, "native_dfg", "prepared_log") == part(listed, "native_dfg", "prepared_log") &&
         part(limited, "native_net", "result") == part(listed, "native_net", "result"), describe(limited));
  expect("and none of the copies", limited && limited->body.find("left out of the answer") != std::string::npos &&
         limited->body.size() < listed->body.size() / 2, describe(limited));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
