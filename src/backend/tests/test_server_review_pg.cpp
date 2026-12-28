#undef NDEBUG
// Review PG: a log opens where its overview fits, its models planned apart, and
// a filter that does not fit beside it is refused with the log left open.
//
// - With models_later (the app sends it) a log is refused for what opening it
//   takes, not for what its models would. Without it, it is planned as before.
// - The models of such a log are found where they fit, one after another;
//   where they do not, POST /api/mine-models says what they need (413).
// - A filter is told how much it keeps before anything is copied. Where the
//   cases kept do not fit beside the whole log the answer is 413 in words and
//   the open log stays; the filtered log it replaces goes first.
//
// Usage: minera_server_review_pg_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdlib>
#include <iostream>
#include <map>
#include <string>
#include <thread>
#include <utility>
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

// 500 cases of 5 events, case, activity and timestamp, no two cases with the
// same activities.
std::string csv() {
  static const char* const steps[] = {"Register", "Check", "Decide", "Notify", "Archive", "Pay", "Close"};
  std::string text = "Order,Step,When\n";
  for (int c = 0; c < 500; ++c)
    for (int e = 0, digits = c; e < 5; ++e, digits /= 4)
      text += "k" + std::to_string(c) + "," + steps[(e + digits % 4) % 7] + ",2024-02-0" + std::to_string(1 + e) + " 08:00:00\n";
  return text;
}

std::string json_value(const std::string& body, const std::string& key) {
  const auto at = body.find('"' + key + '"');
  if (at == std::string::npos) return {};
  auto from = body.find_first_not_of(": \"", at + key.size() + 2);
  return body.substr(from, body.find_first_of(",\"}\n", from) - from);
}

bool holds(const httplib::Result& result, int status, const std::string& text) {
  return result && result->status == status && result->body.find(text) != std::string::npos;
}

struct Server {
  pid_t pid = 0;
  int port = 0;
};

Server start(const std::string& binary, const std::vector<std::string>& extra) {
  Server server;
  server.port = free_port();
  std::vector<std::string> args = {binary, "--port", std::to_string(server.port), "--frontend",
                                   "/nonexistent-minera-frontend"};
  args.insert(args.end(), extra.begin(), extra.end());
  std::vector<char*> raw;
  for (auto& arg : args) raw.push_back(arg.data());
  raw.push_back(nullptr);
  if (::posix_spawn(&server.pid, binary.c_str(), nullptr, nullptr, raw.data(), environ) != 0) {
    std::cerr << "cannot start " << binary << '\n';
    std::exit(2);
  }
  httplib::Client client("127.0.0.1", server.port);
  for (int attempt = 0; attempt < 200; ++attempt) {
    if (auto result = client.Get("/api/version"); result && result->status == 200) return server;
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  std::cerr << "FAIL: server answers /api/version\n";
  ::kill(server.pid, SIGTERM);
  std::exit(1);
}

void stop(const Server& server) {
  ::kill(server.pid, SIGTERM);
  int status = 0;
  ::waitpid(server.pid, &status, 0);
}

}  // namespace

using Fields = std::vector<std::pair<std::string, std::string>>;

httplib::Result mine(httplib::Client& client, const std::string& text, const Fields& fields) {
  Items items = {{"log", text, "orders.csv", "text/csv"}, {"include_traces", "false", "", ""},
                 {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""}, {"timestamp_column", "When", "", ""}};
  for (const auto& [name, value] : fields) items.push_back({name, value, "", ""});
  return client.Post("/api/mine", items);
}

std::string cases(int first, int last) {
  std::string ids;
  for (int c = first; c < last; ++c) ids += (c == first ? "k" : ",k") + std::to_string(c);
  return ids;
}

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const Fields later = {{"case_results_by_reference", "true"}, {"models_later", "true"}};
  const std::string pending = "\"models_pending\": true";
  // Opening the 2,500 events is planned at 960 bytes each and 1,024 a case,
  // their models at 32 more for an event and each of the seven steps; the
  // whole mine at 4,096 an event.
  const long long opening = 2500LL * (960 + 205), models = opening + 2500LL * 7 * 32;
  {
    const auto server = start(argv[1], {"--mine-memory-budget", "4000000"});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto whole = mine(client, csv(), {});
    expect("in one piece it is refused as before", holds(whole, 413, "\"estimated_bytes\":" + std::to_string(2500LL * 4096) + ","),
           describe(whole));
    auto fields = later;
    fields.emplace_back("keep_upload", "true");
    const auto opened = mine(client, csv(), fields);
    expect("its overview opens", holds(opened, 200, "\"event_count\": 2500"), describe(opened));
    expect("and says that the models are to come", holds(opened, 200, pending) || holds(opened, 200, "\"models_pending\":true"),
           describe(opened));
    if (g_failures) { stop(server); return 1; }
    const auto kept = opened->get_header_value("X-Minera-Kept-Upload");
    const auto id = json_value(opened->body, "source_id");
    const auto found = client.Post("/api/mine-models?source_id=" + id);
    expect("the models are found one after another", holds(found, 200, "process_tree"), describe(found));

    const auto filter = [&](const std::string& name, const std::string& value, const Fields& more = {}) {
      auto named = later;
      named.insert(named.end(), more.begin(), more.end());
      named.emplace_back("kept_upload", kept);
      named.emplace_back(name, value);
      return mine(client, "", named);
    };
    // A filter that may change what it keeps marks each event.
    const auto lengths = filter("remove_activities", "Close", {{"min_length", "2"}});
    expect("a filter that has to copy most of it is refused",
           holds(lengths, 413, "\"family\":\"FILTER_LIMIT\"") && holds(lengths, 413, "\"events\":2500,") &&
               holds(lengths, 413, "the 2,500 events it keeps need about"),
           describe(lengths));
    const auto still = client.Get("/api/log-query/schema?source_id=" + id);
    expect("the open log stays", still && still->status == 200, describe(still));
    const auto most = filter("remove_case_ids", "k3");
    // Round PH: it holds its events with the whole log.
    expect("one that keeps nearly all of it whole is there", holds(most, 200, "\"event_count\": 2495"), describe(most));
    const auto steps = filter("remove_activities", "Close");
    expect("so is one that leaves out steps", holds(steps, 200, "\"event_count\": 2384"), describe(steps));
    const auto some = filter("keep_case_ids", cases(0, 100));
    expect("one that keeps a fifth is there", holds(some, 200, "\"event_count\": 500"), describe(some));
    // Not beside the fifth, which it replaces: that goes first.
    const auto more = filter("keep_case_ids", cases(100, 400));
    expect("the next one takes its place", holds(more, 200, "\"event_count\": 1500"), describe(more));
    const auto all = filter("keep_case_ids", "");
    expect("without a filter the whole log is back", holds(all, 200, "\"event_count\": 2500"), describe(all));
    stop(server);
  }
  {
    const auto server = start(argv[1], {"--mine-memory-budget", std::to_string((opening + models) / 2)});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto opened = mine(client, csv(), later);
    expect("the overview opens where the models do not fit", holds(opened, 200, "\"event_count\": 2500"), describe(opened));
    const auto found = opened ? client.Post("/api/mine-models?source_id=" + json_value(opened->body, "source_id")) : httplib::Result();
    expect("which is said when they are asked for", holds(found, 413, "the models of this log need about"), describe(found));
    stop(server);
  }
  {
    const auto server = start(argv[1], {"--mine-memory-budget", std::to_string(opening - 1)});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto refused = mine(client, csv(), later);
    expect("a log whose overview does not fit is refused",
           holds(refused, 413, "\"family\":\"MINE_LIMIT\"") &&
               holds(refused, 413, "\"estimated_bytes\":" + std::to_string(opening) + ","),
           describe(refused));
    stop(server);
  }
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PG server: all checks passed\n";
  return 0;
}
