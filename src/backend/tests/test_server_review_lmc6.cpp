#undef NDEBUG
// Round LM-C6 on /api/mine:
// - The app compresses a CSV log over the 128 MiB upload limit and names it
//   "<name>.csv.gz"; the server inflates it and reads it under its own name,
//   so the answer is the plain upload's.
// - An XES log whose events carry a date that cannot be read ("unknown") or
//   none at all: with csv_drop_unreadable_times=true (the app's open) those
//   events are left out when the rest of the log has times, and the trace
//   summary names them ("untimed_rows" with "events": true and a case);
//   pm4py keeps them without a time, and the eventually-follows graph then
//   failed ("the timestamp column should not contain any empty value").
//   Without the field the reference answer stays.
//
// Usage: minera_server_review_lmc6_tests <minera_server>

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
#include "../gzip_codec.hpp"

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

const std::string kHead =
    "<?xml version=\"1.0\" encoding=\"UTF-8\" ?>\n"
    "<log xes.version=\"1849-2016\" xmlns=\"http://www.xes-standard.org/\">\n";

std::string event(const std::string& activity, const std::string& date) {
  std::string out = "<event><string key=\"concept:name\" value=\"" + activity + "\"/>";
  if (!date.empty()) out += "<date key=\"time:timestamp\" value=\"" + date + "\"/>";
  return out + "</event>";
}

std::string trace(const std::string& name, const std::string& events) {
  return "<trace><string key=\"concept:name\" value=\"" + name + "\"/>" + events + "</trace>\n";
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

  // A compressed CSV upload reads as the plain one.
  std::string csv = "Order;Step;When\n";
  for (int order = 0; order < 50; ++order)
    for (const char* step : {"Create", "Check", "Ship"})
      csv += "O" + std::to_string(order) + ";" + step + ";2024-01-0" + std::to_string(1 + order % 9) + " 0" +
             std::to_string(order % 10) + ":" + (step[1] == 'r' ? "00" : step[1] == 'h' ? "10" : "20") + ":00\n";
  const std::vector<std::pair<std::string, std::string>> columns = {
      {"delimiter", ";"}, {"case_column", "Order"}, {"activity_column", "Step"}, {"timestamp_column", "When"}};
  const auto plain = mine(client, csv, "orders.csv", columns);
  const auto packed = mine(client, minera::detail::gzip_compress(csv), "orders.csv.gz", columns);
  check(number_after(plain, "event_count") == 150, "plain CSV: 150 events: " + plain.substr(0, 300));
  check(number_after(packed, "event_count") == 150, "compressed CSV: 150 events: " + packed.substr(0, 300));
  check(number_after(packed, "trace_count") == 50, "compressed CSV: 50 cases");
  check(packed.find("\"dataset\": \"orders.csv\"") != std::string::npos ||
            packed.find("\"dataset\":\"orders.csv\"") != std::string::npos,
        "compressed CSV is read under its own name: " + packed.substr(0, 200));
  // A ".csv.gz" whose bytes are not gzip is read as it stands (the CSV reader decides).
  const auto unpacked = mine(client, csv, "orders.csv.gz", columns);
  check(number_after(unpacked, "event_count") == 150, "a plain body under .csv.gz: " + unpacked.substr(0, 200));

  // XES events whose time is unreadable or missing.
  const std::string xes = kHead +
      trace("1", event("a", "2024-01-01T09:00:00.000+01:00") + event("b", "unknown") +
                     event("c", "2024-01-01T11:00:00.000+01:00")) +
      trace("2", event("a", "2024-01-02T09:00:00.000+01:00") + event("b", "") +
                     event("c", "2024-01-02T11:00:00.000+01:00")) +
      trace("3", event("a", "31.02.2024")) + "</log>\n";
  const auto reference = mine(client, xes, "dates.xes");
  check(number_after(reference, "event_count") == 7, "reference keeps the untimed events: " + reference.substr(0, 200));
  check(reference.find("untimed_rows") == std::string::npos, "reference names nothing");
  const auto app = mine(client, xes, "dates.xes", {{"csv_drop_unreadable_times", "true"}, {"xes_keep_offsets", "true"}});
  check(number_after(app, "event_count") == 4, "app leaves out three events: " + app.substr(0, 300));
  check(number_after(app, "trace_count") == 2, "case 3 had no timed event");
  check(app.find("\"untimed_rows\": {\"missing\": 1, \"unreadable\": 2, \"example\": \"unknown\", \"events\": true, "
                 "\"example_case\": \"1\"}") != std::string::npos,
        "summary names the events");
  check(app.find("the timestamp column should not contain any empty value") == std::string::npos,
        "eventually-follows runs");
  // A log without a single time keeps its events.
  const std::string untimed = kHead + trace("1", event("a", "") + event("b", "")) + "</log>\n";
  const auto none = mine(client, untimed, "none.xes", {{"csv_drop_unreadable_times", "true"}});
  check(number_after(none, "event_count") == 2, "a log without times keeps its events: " + none.substr(0, 200));
  check(none.find("untimed_rows") == std::string::npos, "and names nothing");

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "server review LM-C6: ok\n";
  return 0;
}
