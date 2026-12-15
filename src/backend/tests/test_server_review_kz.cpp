#undef NDEBUG
// Review KZ: the Source inspector on large logs.
//
// - GET /api/active-source?source_id=<id>&rows=N writes the first N rows of
//   each table and stream and the first whole cases of each log holding N
//   events, marked "detail":"preview" with what each view holds in full.
// - The complete views of a source above 20,000 rows (about 2 GB of memory
//   to write) are refused with 413 and a message instead of exhausting the
//   server; small sources still get them whole.
//
// Usage: minera_server_review_kz_tests <minera_server>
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

std::string csv(std::size_t cases, std::size_t events_per_case) {
  std::string text = "case_id,activity,timestamp\n";
  for (std::size_t c = 0; c < cases; ++c)
    for (std::size_t e = 0; e < events_per_case; ++e)
      text += "c" + std::to_string(c) + ",A" + std::to_string(e) + ",2024-01-01 0" + std::to_string(e % 10) + ":00:00\n";
  return text;
}

// The integer after "<key>": in a JSON body, or -1.
long long int_field(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return -1;
  auto position = at + key.size() + 3;
  while (position < body.size() && body[position] == ' ') ++position;
  return std::atoll(body.c_str() + position);
}

std::string source_id(const httplib::Result& result) {
  if (!result) return {};
  const std::string key = "\"source_id\":\"";
  const auto at = result->body.find(key);
  if (at == std::string::npos) return {};
  const auto from = at + key.size();
  return result->body.substr(from, result->body.find('"', from) - from);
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

  const auto mine = [&](const std::string& log, const std::string& name, Items extra) {
    Items items = {{"log", log, name, "application/octet-stream"}, {"include_traces", "false", "", ""}};
    items.insert(items.end(), extra.begin(), extra.end());
    return client.Post("/api/mine", items);
  };
  {
    const auto mined = mine(csv(4, 3), "small.csv", {});
    const auto id = source_id(mined);
    expect("a small CSV opens", mined && mined->status == 200 && !id.empty(), describe(mined));
    const auto head = client.Get("/api/active-source?source_id=" + id + "&rows=4");
    expect("a preview shows the first rows",
           head && head->status == 200 && head->body.find("\"detail\":\"preview\"") != std::string::npos &&
               int_field(head->body, "table_rows") == 12 && int_field(head->body, "shown_table_rows") == 4 &&
               int_field(head->body, "log_cases") == 4 && int_field(head->body, "shown_cases") == 2 &&
               int_field(head->body, "shown_events") == 6 && int_field(head->body, "stream_events") == 12 &&
               head->body.find("\"complete_available\":true") != std::string::npos,
           describe(head));
    const auto whole = client.Get("/api/active-source?source_id=" + id);
    expect("a small source still gets its complete views",
           whole && whole->status == 200 && whole->body.find("\"detail\"") == std::string::npos &&
               whole->body.find("\"input_before\":{") != std::string::npos,
           describe(whole));
    for (const std::string bad : {"0", "x", "20001", "-1", "4 "}) {
      const auto refused = client.Get("/api/active-source?source_id=" + id + "&rows=" + httplib::detail::encode_query_param(bad));
      expect("rows=" + bad + " is refused",
             refused && refused->status == 400 && refused->body.find("rows must be a whole number from 1 to 20000") != std::string::npos,
             describe(refused));
    }
    const auto stray = client.Get("/api/active-source?source_id=" + id + "&other=1");
    expect("another parameter is still refused",
           stray && stray->status == 400 && stray->body.find("refresh its descriptor") != std::string::npos, describe(stray));
  }
  {
    const auto mined = mine(csv(2001, 10), "large.csv", {});
    const auto id = source_id(mined);
    expect("a 20,010-event CSV opens", mined && mined->status == 200 && int_field(mined->body, "event_count") == 20010, describe(mined));
    const auto whole = client.Get("/api/active-source?source_id=" + id);
    expect("its complete views are refused with a message",
           whole && whole->status == 413 &&
               whole->body.find("This source has 20010 rows; its complete native views are shown only up to 20000 rows") != std::string::npos,
           describe(whole));
    const auto head = client.Get("/api/active-source?source_id=" + id + "&rows=25");
    expect("its first rows are shown",
           head && head->status == 200 && int_field(head->body, "shown_table_rows") == 25 &&
               int_field(head->body, "shown_cases") == 3 && int_field(head->body, "table_rows") == 20010 &&
               head->body.find("\"complete_available\":false") != std::string::npos,
           describe(head));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review KZ server checks passed\n";
  return 0;
}
