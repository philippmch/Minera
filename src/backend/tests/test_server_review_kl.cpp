#undef NDEBUG
// Review KL: uploads in Relate logs and Event streams.
//
// - Timestamp interleavings read a CSV log with the columns the app guessed
//   from its header (csv_case_column, csv_activity_column,
//   csv_timestamp_column); without them the importer still looks for
//   case_id, activity and timestamp and says which column it missed.
// - Streaming footprints take their controls from multipart text parts too,
//   so a model mined from a large log is not cut off by the URL limit; a
//   control sent both in the query and in the body is refused.
//
// Usage: minera_server_review_kl_tests <minera_server>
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

const std::string kLeft =
    "case:concept:name,concept:name,time:timestamp\n"
    "L1,Order,2024-01-01T08:00:00Z\n"
    "L1,Ship,2024-01-01T12:00:00Z\n"
    "L2,Order,2024-01-02T08:00:00Z\n"
    "L2,Ship,2024-01-02T15:00:00Z\n";
const std::string kRight =
    "case:concept:name,concept:name,time:timestamp\n"
    "R1,Invoice,2024-01-01T10:00:00Z\n"
    "R1,Pay,2024-01-01T14:00:00Z\n"
    "R2,Invoice,2024-01-02T09:00:00Z\n"
    "R2,Pay,2024-01-02T16:00:00Z\n";
const std::string kRelations = "case_id_LEFT,case_id_RIGHT\nL1,R1\nL2,R2\n";

const std::string kStream =
    "case_id,activity\n"
    "1,A\n1,B\n2,A\n1,C\n2,C\n2,B\n";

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

  const Items logs = {{"left", kLeft, "left.csv", "text/csv"},
                      {"right", kRight, "right.csv", "text/csv"},
                      {"relations", kRelations, "relations.csv", "text/csv"}};
  {
    const auto result = client.Post(
        "/api/timestamp-interleavings?csv_case_column=case%3Aconcept%3Aname"
        "&csv_activity_column=concept%3Aname&csv_timestamp_column=time%3Atimestamp",
        logs);
    expect("interleavings with the CSV header's columns", result && result->status == 200, describe(result));
  }
  {
    const auto result = client.Post("/api/timestamp-interleavings", logs);
    expect("interleavings without column names name the missing column",
           result && result->status == 400 && result->body.find("case_id") != std::string::npos,
           describe(result));
  }

  const std::string model_parts[][2] = {
      {"streaming_footprints_case_id_column", "case_id"},
      {"streaming_footprints_activity_column", "activity"},
      {"streaming_footprints_activities", "A,B,C"},
      {"streaming_footprints_start_activities", "A"},
      {"streaming_footprints_end_activities", "B,C"},
  };
  Items stream = {{"log", kStream, "stream.csv", "text/csv"}};
  for (const auto& [key, value] : model_parts) stream.push_back({key, value, "", ""});
  {
    const auto result = client.Post("/api/streaming-footprints", stream);
    expect("footprints controls in the body", result && result->status == 200, describe(result));
  }
  {
    const auto result = client.Post("/api/streaming-footprints?streaming_footprints_activities=A%2CB", stream);
    expect("footprints control both in query and body is refused",
           result && result->status == 400 && result->body.find("more than once") != std::string::npos,
           describe(result));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review KL server checks passed\n";
  return 0;
}
