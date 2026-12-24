// Round LM-C150: the app's open keeps case ids and activities as the file
// writes them (csv_ids_as_written=true), also in a filter that reuses the read;
// the default answers "4711" for "0000004711", as pm4py does.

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

std::string mine(httplib::Client& client, const std::string& log, const std::string& name,
                 const std::vector<std::pair<std::string, std::string>>& fields = {}) {
  httplib::MultipartFormDataItems items;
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

  const std::string csv =
      "case_id,activity,timestamp\n"
      "0000004711,0100,2024-01-01 09:00:00\n"
      "0000004711,0200,2024-01-02 09:00:00\n"
      "0000004712,0100,2024-01-03 09:00:00\n";
  const auto has = [](const std::string& body, const std::string& text) { return body.find(text) != std::string::npos; };
  const auto plain = mine(client, csv, "orders.csv");
  check(has(plain, "\"4711\"") && !has(plain, "0000004711"), "default: numbers " + plain.substr(0, 400));

  const auto app = mine(client, csv, "orders.csv", {{"csv_ids_as_written", "true"}});
  check(has(app, "\"0100\"") && !has(app, "\"100\""), "the steps as written");
  check(has(app, "\"0000004711\"") && has(app, "\"0000004712\"") && !has(app, "\"4711\""), "the cases as written " + app.substr(0, 400));

  // The same file read again without the field is not the read kept from before.
  check(!has(mine(client, csv, "orders.csv", {{"top_variants", "1"}}), "000000471"), "a filter without the field");
  const auto filtered = mine(client, csv, "orders.csv", {{"csv_ids_as_written", "true"}, {"top_variants", "1"}});
  check(has(filtered, "\"000000471"), "a filter with the field");

  check(has(mine(client, csv, "orders.csv", {{"csv_ids_as_written", "yes"}}), "csv_ids_as_written expects true or false"), "a value refused");

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures == 0) std::cout << "server review LM-C150 tests passed\n";
  return g_failures == 0 ? 0 : 1;
}
