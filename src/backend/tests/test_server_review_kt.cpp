#undef NDEBUG
// Review KT: Relate logs' interleavings on everyday dates.
//
// - A related case of the second log that starts before its first-log case
//   pairs the first log's start marker (1677) with an event after 1970,
//   whose elapsed time overflows int64 nanoseconds: pm4py raises, and so
//   does the route by default ("elapsed time overflows nanoseconds").
// - interleavings_skip_unmeasurable=true (sent by the everyday tool) leaves
//   such rows out and answers with the others.
//
// Usage: minera_server_review_kt_tests <minera_server>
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

const std::string kOrders =
    "case_id,activity,timestamp\n"
    "O-1,Create order,2024-03-28 23:00:00\n"
    "O-1,Ship goods,2024-03-30 07:17:46\n";
const std::string kInvoices =
    "case_id,activity,timestamp\n"
    "I-1,Create invoice,2024-03-20 05:37:25\n"
    "I-1,Receive payment,2024-04-01 07:49:17\n";
const std::string kPairs = "case_id_LEFT,case_id_RIGHT\nO-1,I-1\n";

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

  const Items files = {{"left", kOrders, "orders.csv", "text/csv"},
                       {"right", kInvoices, "invoices.csv", "text/csv"},
                       {"relations", kPairs, "pairs.csv", "text/csv"}};
  {
    const auto reference = client.Post("/api/timestamp-interleavings", files);
    expect("reference interleavings fail on the start marker", reference && reference->status == 400 &&
           reference->body.find("elapsed time overflows nanoseconds") != std::string::npos, describe(reference));
    const auto everyday = client.Post("/api/timestamp-interleavings?interleavings_skip_unmeasurable=true", files);
    expect("everyday interleavings answer", everyday && everyday->status == 200, describe(everyday));
    if (everyday && everyday->status == 200) {
      expect("the row to the end marker stays", everyday->body.find("\"source_activity\":\"Receive payment\",\"target_activity\":\"\u25a0\"") != std::string::npos ||
             everyday->body.find("\"source_activity\":\"Receive payment\"") != std::string::npos, describe(everyday));
      expect("no row from the 1677 start marker", everyday->body.find("1677-09-21") == std::string::npos, describe(everyday));
    }
    const auto bad = client.Post("/api/timestamp-interleavings?interleavings_skip_unmeasurable=maybe", files);
    expect("a bad flag is refused", bad && bad->status == 400, describe(bad));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review KT server checks passed\n";
  return 0;
}
