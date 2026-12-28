#undef NDEBUG
// Round LM-C8 on /api/mine's size plan: LM-C7 counted the long text of CSV
// rows only, so an XES log whose events carry comments or descriptions was
// planned at a KB an attribute whatever its length. Its events' attribute
// values are now measured as a CSV row is (4 bytes for every byte beyond 96
// for the base attributes and 48 for each further one); short values plan as
// before.
//
// Usage: minera_server_review_lmc8_tests <minera_server>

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

  // 100 traces of 3 events; `extra` attributes on every event. Returns the XES and the bytes of its events' values.
  const auto xes = [](const std::vector<std::pair<std::string, std::string>>& extra) {
    std::string log = "<?xml version=\"1.0\"?>\n<log xes.version=\"1.0\">\n";
    long long values = 0;
    for (int c = 0; c < 100; ++c) {
      log += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(c) + "\"/>";
      for (int e = 0; e < 3; ++e) {
        const std::string activity = "A" + std::to_string(e), time = "2024-01-01T0" + std::to_string(e) + ":00:00";
        log += "<event><string key=\"concept:name\" value=\"" + activity + "\"/><date key=\"time:timestamp\" value=\"" + time + "\"/>";
        values += static_cast<long long>(activity.size() + time.size());
        for (const auto& [key, value] : extra) {
          // Either attribute order.
          log += "<string value='" + value + "' key='" + key + "'/>";
          values += static_cast<long long>(value.size());
        }
        log += "</event>";
      }
      log += "</trace>\n";
    }
    return std::pair{log + "</log>\n", values};
  };
  // Every case has the same activities, so an event is planned at 960 bytes and its share of 1,024 a case (round PG;
  // 1,792 before), 1,024 more in an XES log, and each event of the one distinct case at 5,120 more (round NO).
  const auto repeated = [](long long events) {return 960 + (1024 * 100 + events - 1) / events + 1024;};
  constexpr long long distinct = 5120;
  // Short values: the four base attributes, and 384 bytes for each value stored anew: a name a trace and the one
  // amount, 101 in 300 events (round ML; 512 a further attribute before).
  const auto [short_log, short_values] = xes({{"amount", "123.45"}});
  (void)short_values;
  const auto short_plan = mine(client, short_log, "short.xes", {{"xes_keep_offsets", "true"}});
  check(number_after(short_plan, "extra_columns") == 0 && number_after(short_plan, "estimated_bytes") == 300LL * (repeated(300) + 130) + 3 * distinct,
        "short values plan as before: " + short_plan.substr(0, 400));
  // Two comments of 400 characters: about 821 bytes of values an event, 144 planned for (96 for the four base
  // columns, of which the case, activity and time are filled, and 48 for the one further).
  // The two are stored once each beside the traces' names: 102 * 384 bytes and 2 * 368 * 3 over 300 events, 138.
  const std::string text(400, 'x');
  const auto [long_log, long_values] = xes({{"comment", text}, {"note", text}});
  const auto long_plan = mine(client, long_log, "long.xes", {{"xes_keep_offsets", "true"}});
  const long long per_event = long_values / 300, covered = 96 + 48 * 1;
  // The file is held as well: 352 bytes an event and 2 for each of its bytes, past the 1,024 of an XES log (round PG).
  const long long held = 352 + 2 * static_cast<long long>(long_log.size() / 300) - 1024;
  check(per_event > 815 && per_event < 830, "value bytes " + std::to_string(per_event));
  check(number_after(long_plan, "extra_columns") == 1 &&
            number_after(long_plan, "estimated_bytes") == 300LL * (repeated(300) + held + 32 + 138 + 4 * (per_event - covered)) + 3 * distinct,
        "long values plan 4 bytes for every byte beyond: " + long_plan.substr(0, 400));
  check(long_plan.find("\"family\":\"MINE_LIMIT\"") != std::string::npos, "refused with its plan: " + long_plan.substr(0, 200));

  // Round LM-C32: the attributes an event carries on average, its own and its trace's, each planned at 32 bytes
  // and 384 for a value stored anew (round ML; 512 before): 309 of them in these 400 events, 297 bytes an event. 100 traces with two case attributes beside their
  // name and 4 events: a bare first event (name, time) and 3 with 9 fields each. The first trace and its first
  // event alone said 5 keys (1 further column); an event carries 3 + 2 + 27/4 = 11.75, rounded up 12 (8 further).
  {
    std::string log = "<?xml version=\"1.0\"?>\n<log xes.version=\"1.0\">\n";
    for (int c = 0; c < 100; ++c) {
      log += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(c) + "\"/>";
      log += "<string key=\"region\" value=\"r\"/><float key=\"amount\" value=\"1.5\"/>";
      for (int e = 0; e < 4; ++e) {
        log += "<event><string key=\"concept:name\" value=\"A" + std::to_string(e) + "\"/><date key=\"time:timestamp\" value=\"2024-01-01T0" +
               std::to_string(e) + ":00:00\"/>";
        if (e) for (int f = 0; f < 9; ++f) log += "<string key=\"f" + std::to_string(f) + "\" value=\"v\"/>";
        log += "</event>";
      }
      log += "</trace>\n";
    }
    log += "</log>\n";
    const auto plan = mine(client, log, "sparse.xes");
    check(number_after(plan, "extra_columns") == 8 && number_after(plan, "estimated_bytes") == 400LL * (repeated(400) + 32 * 8 + 297) + 4 * distinct,
          "every event's attributes are planned, not the first event's: " + plan.substr(0, 400));
    // A trace attribute written after the trace's events still describes each of them; an empty <event/> carries
    // nothing. 100 traces: name, 4 events of 2 keys and an <event/>, then 6 trace attributes: (1 + 6) * 5 + 8 = 43
    // keys over 5 events, 8.6 an event, rounded up 9 (5 further); 7 values a trace
    // stored anew, 538 bytes an event.
    std::string late = "<?xml version=\"1.0\"?>\n<log xes.version=\"1.0\">\n";
    for (int c = 0; c < 100; ++c) {
      late += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(c) + "\"/>";
      for (int e = 0; e < 4; ++e)
        late += "<event><string key=\"concept:name\" value=\"A\"/><date key=\"time:timestamp\" value=\"2024-01-01T00:00:00\"/></event>";
      late += "<event/>";
      for (int f = 0; f < 6; ++f) late += "<string key=\"t" + std::to_string(f) + "\" value=\"v\"/>";
      late += "</trace>\n";
    }
    late += "</log>\n";
    const auto late_plan = mine(client, late, "late.xes");
    check(number_after(late_plan, "estimated_events") == 500 && number_after(late_plan, "extra_columns") == 5 &&
              number_after(late_plan, "estimated_bytes") == 500LL * (repeated(500) + 32 * 5 + 538) + 5 * distinct,
          "trace attributes after the events count for each event: " + late_plan.substr(0, 400));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C8 tests passed\n";
  return 0;
}
