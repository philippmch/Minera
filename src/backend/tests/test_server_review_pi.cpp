#undef NDEBUG
// Review PI: a filter taken off, or put on again, is answered from the log it
// was mined for before.
//
// - The answer, its cases and its models are the first ones, under a new
//   source_id; the log mined with other settings is not taken for it.
// - A model of the user's own does not come back with the log.
// - No stage of a mine runs for it, however large the log is.
// - A large body arrives whole, whatever length the request declares.
//
// Usage: minera_server_review_pi_tests <minera_server>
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

// 500 cases of 5 events and 70 different steps, so that the models come later.
std::string csv() {
  std::string text = "Order,Step,When\n";
  for (int c = 0; c < 500; ++c)
    for (int e = 0; e < 5; ++e)
      text += "k" + std::to_string(c) + ",Step " + std::to_string((c * (e + 1) + e) % 70) + ",2024-02-0" + std::to_string(1 + e) +
              " 08:00:00\n";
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

// An answer without the id of its source.
std::string without_id(std::string body, const std::string& id) {
  const std::string named = "\"source_id\":\"" + id + "\"";
  for (auto at = body.find(named); at != std::string::npos; at = body.find(named)) body.erase(at, named.size());
  return body;
}

// What the app reads of an open log: its overview, cases and models.
struct Open {
  std::string id, overview, cases, models;
  bool operator==(const Open& other) const {
    return overview == other.overview && cases == other.cases && models == other.models;
  }
};

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const Fields later = {{"case_results_by_reference", "true"}, {"models_later", "true"}};
  const auto text = csv();
  const auto opened_by = [&](httplib::Client& client) {
    auto fields = later;
    fields.emplace_back("keep_upload", "true");
    return mine(client, text, fields);
  };
  const auto again = [&](httplib::Client& client, const std::string& kept, Fields filter) {
    filter.insert(filter.end(), later.begin(), later.end());
    filter.emplace_back("kept_upload", kept);
    return mine(client, "", filter);
  };
  {
    const auto server = start(argv[1], {});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto read = [&](const std::string& label, const httplib::Result& mined, bool with_models = true) {
      Open open;
      expect(label + ": it opens", holds(mined, 200, "\"models_pending\":true"), describe(mined));
      if (!mined || mined->status != 200) return open;
      open.id = json_value(mined->body, "source_id");
      open.overview = without_id(mined->body, open.id);
      const auto cases = client.Get("/api/traces?source_id=" + open.id + "&run_id=" + json_value(mined->body, "run_id"));
      expect(label + ": its cases are there", cases && cases->status == 200, describe(cases));
      if (cases) open.cases = without_id(cases->body, open.id);
      if (!with_models) return open;
      const auto models = client.Post("/api/mine-models?source_id=" + open.id);
      expect(label + ": its models are found", holds(models, 200, "process_tree"), describe(models));
      if (models) open.models = without_id(models->body, open.id);
      return open;
    };
    const auto first = opened_by(client);
    const auto whole = read("the whole log", first);
    if (g_failures) { stop(server); return 1; }
    const auto kept = first->get_header_value("X-Minera-Kept-Upload");
    const Fields without = {{"remove_activities", "Step 3"}}, fewer = {{"remove_activities", "Step 4"}};
    const auto filtered = read("a filter", again(client, kept, without));
    expect("the filter shows another log", filtered.overview != whole.overview && filtered.cases != whole.cases, filtered.overview.substr(0, 200));
    const auto undone = read("the filter taken off", again(client, kept, {}));
    expect("the whole log is back as it was", undone == whole, undone.overview.substr(0, 300));
    expect("under an id of its own", undone.id != whole.id && undone.id != filtered.id, undone.id);
    const auto other = read("another filter", again(client, kept, fewer));
    expect("is not taken for the first one", other.overview != filtered.overview && other.overview != whole.overview,
           other.overview.substr(0, 300));
    expect("the first filter again", read("the first filter again", again(client, kept, without)) == filtered, "another answer");
    // Its models were never asked for: they are found when they are.
    const Fields third = {{"remove_activities", "Step 5"}};
    const auto unasked = read("a third filter", again(client, kept, third), false);
    expect("the whole log after it", read("the whole log after it", again(client, kept, {})) == whole, "another answer");
    const auto back = read("the third filter again", again(client, kept, third));
    expect("the third filter's log is the same", back.overview == unasked.overview && back.cases == unasked.cases,
           back.overview.substr(0, 300));

    // A model of the user's own belongs to the log it was checked on.
    const auto before = read("the whole log before a check", again(client, kept, {}));
    const auto net = client.Get("/api/pnml?miner=inductive");
    expect("the log's model is written", net && net->status == 200, describe(net));
    const auto checked = client.Post("/api/check-model", net ? net->body : std::string(), "application/xml");
    expect("and checked on it", checked && checked->status == 200, describe(checked));
    const auto after = read("a filter after the check", again(client, kept, without));
    expect("the filter after the check", after == filtered, after.overview.substr(0, 300));
    const auto last = read("the whole log after the check", again(client, kept, {}));
    expect("the whole log after the check is the first one", last == whole && last.id != before.id, last.overview.substr(0, 300));
    const auto imported = client.Get("/api/pnml?miner=imported");
    expect("the checked model did not come back with it", imported && imported->status != 200, describe(imported));

    // A sample is another one each time it is asked for.
    const Fields drawn = {{"sample_cases", "250"}};
    const auto one = again(client, kept, drawn), two = again(client, kept, drawn);
    expect("two samples are drawn", holds(one, 200, "\"sampling\":") && holds(two, 200, "\"sampling\":"), describe(one));
    expect("each by a seed of its own", one && two && json_value(one->body, "seed") != json_value(two->body, "seed"),
           one ? json_value(one->body, "seed") : std::string());

    // More filters than are kept, then none.
    for (int step = 10; step < 16; ++step)
      read("filter " + std::to_string(step), again(client, kept, {{"remove_activities", "Step " + std::to_string(step)}}), false);
    expect("the whole log stays through many filters", read("the whole log at last", again(client, kept, {})) == whole, "another answer");
    stop(server);
  }
  {
    // Every stage waits: a mine has at least three.
    constexpr auto kPause = std::chrono::milliseconds(700);
    ::setenv("MINERA_MINE_STAGE_PAUSE_MS", std::to_string(kPause.count()).c_str(), 1);
    const auto server = start(argv[1], {});
    ::unsetenv("MINERA_MINE_STAGE_PAUSE_MS");
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto timed = [&](const Fields& filter, const std::string& kept) {
      const auto began = std::chrono::steady_clock::now();
      const auto mined = again(client, kept, filter);
      expect("the paused server answers", mined && mined->status == 200, describe(mined));
      return std::chrono::steady_clock::now() - began;
    };
    const auto first = opened_by(client);
    const auto kept = first ? first->get_header_value("X-Minera-Kept-Upload") : std::string();
    const Fields without = {{"remove_activities", "Step 3"}};
    expect("a filter is mined", timed(without, kept) >= 2 * kPause, "no stage of it ran");
    expect("taking it off is not", timed({}, kept) < 2 * kPause, "the log was mined again");
    expect("nor is putting it on again", timed(without, kept) < 2 * kPause, "the filter was mined again");
    stop(server);
  }
  {
    const auto server = start(argv[1], {});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    // Some 6 MB: read in large pieces, with room made for it as it comes.
    std::string large = "Order,Step,When,Note\n";
    for (int row = 0; row < 60000; ++row)
      large += "k" + std::to_string(row / 4) + ",Step " + std::to_string(row % 4) + ",2024-02-0" + std::to_string(1 + row % 4) +
               " 08:00:00,note " + std::to_string(row) + std::string(60, 'n') + "\n";
    const auto whole = mine(client, large, later);
    expect("a large log arrives whole", holds(whole, 200, "\"event_count\": 60000"), describe(whole));
    expect("to its last byte", holds(whole, 200, "\"original_input_bytes\":" + std::to_string(large.size()) + ","), describe(whole));
    stop(server);
  }
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PI server: all checks passed\n";
  return 0;
}
