#undef NDEBUG
// Round LM-C7 on /api/mine's size plan: a CSV whose rows hold long text
// (comments, notes, addresses) costs more than the KB a further column is
// planned at (three columns of 490 characters: 14.4 KB an event measured
// side by side, 9 KiB planned one after another), so a log of them could pass
// the plan and run the server out of memory. Every byte of a row beyond the
// text its columns are planned for now adds 4 bytes; short rows plan as before.
//
// Usage: minera_server_review_lmc7_tests <minera_server>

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

void check(bool condition, const std::string& what) {
  if (condition) return;
  ++g_failures;
  std::cerr << "FAIL: " << what << '\n';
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

// The number after "\"key\": " (or "\"key\":") in the body, or -1.
long long number_after(const std::string& body, const std::string& key) {
  auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return -1;
  at += key.size() + 3;
  while (at < body.size() && body[at] == ' ') ++at;
  return std::atoll(body.c_str() + at);
}

std::string mine(httplib::Client& client, const std::string& log, const std::string& name,
                 const std::vector<std::pair<std::string, std::string>>& fields = {}) {
  httplib::MultipartFormDataItems items = {{"include_traces", "false", "", ""}};
  for (const auto& [key, value] : fields) items.push_back({key, value, "", ""});
  items.push_back({"log", log, name, "application/octet-stream"});
  const auto result = client.Post("/api/mine", items);
  return result ? result->body : std::string("no response");
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const int port = free_port();
  const std::string port_text = std::to_string(port);
  // A budget of 1 byte: every mine is refused with its plan, nothing is mined.
  std::vector<std::string> args = {argv[1], "--port", port_text, "--frontend", "/nonexistent-minera-frontend",
                                   "--mine-memory-budget", "1"};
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

  const auto rows = [](const std::string& header, const std::string& extra) {
    std::string csv = header + "\n";
    for (int c = 0; c < 100; ++c)
      for (int e = 0; e < 3; ++e)
        csv += "c" + std::to_string(c) + ",A" + std::to_string(e) + ",2024-01-01 0" + std::to_string(e) + ":00:00" + extra + "\n";
    return csv;
  };
  // Short cells: 32 bytes for each of a column past the four, and 384 for each text that is new, here two in
  // 300 events (round ML; 512 a further column before).
  const auto short_cells = mine(client, rows("case_id,activity,timestamp,amount,region", ",123.45,North"), "short.csv");
  check(number_after(short_cells, "extra_columns") == 1 && number_after(short_cells, "estimated_bytes") == 300LL * (4608 + 32 + 3),
        "short cells plan 32 bytes each: " + short_cells.substr(0, 400));
  // Two text columns of 400 characters: rows of about 829 bytes, 144 planned for (96 + 48 for one further column).
  // The two texts are stored once each: 384 bytes and 3 for each of their bytes past 32, 10 bytes an event.
  const std::string text(400, 'x'), header = "case_id,activity,timestamp,comment,note";
  const auto long_csv = rows(header, "," + text + "," + text);
  const auto long_cells = mine(client, long_csv, "long.csv");
  const long long row = static_cast<long long>(long_csv.size() - header.size()) / 300, covered = 96 + 48 * 1;
  check(row > 820 && row < 835, "row bytes " + std::to_string(row));
  check(number_after(long_cells, "extra_columns") == 1 &&
            number_after(long_cells, "estimated_bytes") == 300LL * (4608 + 32 + 10 + 4 * (row - covered)),
        "long text plans 4 bytes for every byte beyond: " + long_cells.substr(0, 400));
  check(long_cells.find("\"family\":\"MINE_LIMIT\"") != std::string::npos, "refused with its plan: " + long_cells.substr(0, 200));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C7 tests passed\n";
  return 0;
}
