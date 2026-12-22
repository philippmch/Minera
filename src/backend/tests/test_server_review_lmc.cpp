#undef NDEBUG
// Review LM-C: import and filtering on realistic logs.
//
// - match_shown_values=true (the Filters panel) matches a typed LTL or
//   repetition value against number, boolean and date cells as the app shows
//   them: "35" finds a float cell 35.0, "true" finds True, "2024-01-02" finds
//   midnight of that day. Without it the values stay pm4py's exact texts.
// - The mine size check plans a CSV by the cells its rows fill, an empty cell
//   at a quarter of a filled one (Road Traffic Fines: 16 columns, 8.8 filled a
//   row, was refused on a 16 GB machine though it peaks at 6.5 GB).
//
// Usage: minera_server_review_lmc_tests <minera_server>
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

long long int_field(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return -1;
  auto position = at + key.size() + 3;
  while (position < body.size() && body[position] == ' ') ++position;
  return std::atoll(body.c_str() + position);
}

// Three cases: c1 holds 35.0 then 71.5, c2 71.5 then 35.0, c3 neither.
const std::string kTyped =
    "case_id,activity,timestamp,amount,paid,due\n"
    "c1,Create,2024-01-01 08:00:00,35.0,True,2024-01-02\n"
    "c1,Penalty,2024-01-02 08:00:00,71.5,False,2024-01-03\n"
    "c2,Create,2024-01-01 09:00:00,71.5,False,2024-01-03\n"
    "c2,Penalty,2024-01-02 09:00:00,35.0,True,2024-01-02\n"
    "c3,Create,2024-01-01 10:00:00,12.0,False,2024-01-05\n"
    "c3,Penalty,2024-01-02 10:00:00,,False,2024-01-06\n";

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const int port = free_port();
  const std::string port_text = std::to_string(port);
  std::vector<std::string> args = {argv[1], "--port", port_text, "--frontend", "/nonexistent-minera-frontend",
                                   "--mine-memory-budget", "1200000"};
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

  const auto mine = [&](const std::string& log, Items extra) {
    Items items = {{"log", log, "typed.csv", "text/csv"}, {"include_traces", "false", "", ""}};
    items.insert(items.end(), extra.begin(), extra.end());
    return client.Post("/api/mine", items);
  };
  const auto ltl = [&](const std::string& key, const std::string& values, bool shown) {
    Items extra = {{"ltl_variant", "eventually_follows", "", ""}, {"ltl_attribute_key", key, "", ""},
                   {"ltl_attribute_values", values, "", ""}};
    if (shown) extra.push_back({"match_shown_values", "true", "", ""});
    return mine(kTyped, extra);
  };
  {
    const auto strict = ltl("amount", "35,71.5", false);
    expect("a typed 35 stays pm4py's exact text without match_shown_values",
           strict && strict->status == 200 && int_field(strict->body, "trace_count") == 0, describe(strict));
    const auto shown = ltl("amount", "35,71.5", true);
    expect("a typed 35 finds the float cell 35.0 as shown",
           shown && shown->status == 200 && int_field(shown->body, "trace_count") == 1, describe(shown));
    const auto exact = ltl("amount", "35.0,71.5", true);
    expect("the exact cell text still matches",
           exact && exact->status == 200 && int_field(exact->body, "trace_count") == 1, describe(exact));
    const auto reversed = ltl("amount", "71.50,35", true);
    expect("the order of the values still counts",
           reversed && reversed->status == 200 && int_field(reversed->body, "trace_count") == 1, describe(reversed));
    const auto booleans = ltl("paid", "true,false", true);
    expect("true and false find the True and False cells",
           booleans && booleans->status == 200 && int_field(booleans->body, "trace_count") == 1, describe(booleans));
    const auto dates = ltl("due", "2024-01-02,2024-01-03 00:00", true);
    expect("a date finds the cell of that day",
           dates && dates->status == 200 && int_field(dates->body, "trace_count") == 1, describe(dates));
    const auto none = ltl("amount", "36,71.5", true);
    expect("a value no cell equals matches nothing",
           none && none->status == 200 && int_field(none->body, "trace_count") == 0, describe(none));
    const auto repeated = mine(kTyped, {{"repetition_value", "35", "", ""}, {"repetition_attribute_key", "amount", "", ""},
                                        {"repetition_min", "1", "", ""}, {"match_shown_values", "true", "", ""}});
    expect("a repeated value finds its float cells too",
           repeated && repeated->status == 200 && int_field(repeated->body, "trace_count") == 2, describe(repeated));
  }
  {
    // 300 events, 3 filled columns and 9 empty ones a row.
    std::string sparse = "case_id,activity,timestamp,e1,e2,e3,e4,e5,e6,e7,e8,e9\n";
    for (int c = 0; c < 100; ++c)
      for (int e = 0; e < 3; ++e)
        sparse += "c" + std::to_string(c) + ",A" + std::to_string(e) + ",2024-01-01 0" + std::to_string(e) + ":00:00,,,,,,,,,\n";
    const auto refused = mine(sparse, {});
    expect("a sparse CSV is planned by its filled cells, a column past the four at 32 bytes a cell (round ML)",
           refused && refused->status == 413 && int_field(refused->body, "extra_columns") == 0 &&
               int_field(refused->body, "estimated_bytes") == 300LL * (4608 + 8 * 32),
           describe(refused));
    std::string dense = "case_id,activity,timestamp,e1,e2\n";
    for (int c = 0; c < 100; ++c)
      for (int e = 0; e < 3; ++e)
        dense += "c" + std::to_string(c) + ",A" + std::to_string(e) + ",2024-01-01 0" + std::to_string(e) + ":00:00,x,\"y\"\n";
    const auto planned = mine(dense, {});
    expect("a repeated value counts once: 32 bytes a cell, 384 for each of the two texts (round ML)",
           planned && planned->status == 413 && int_field(planned->body, "extra_columns") == 1 &&
               int_field(planned->body, "estimated_bytes") == 300LL * (4608 + 32 + 3),
           describe(planned));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LM-C server checks passed\n";
  return 0;
}
