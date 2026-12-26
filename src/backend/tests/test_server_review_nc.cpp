#undef NDEBUG
// Round NC: a big log's overview first, its models after it.
//
// - models_later=true on /api/mine answers a big log with "models_pending"
//   and without its models; POST /api/mine-models answers those, and both
//   together are the answer in one piece. Small logs, and requests whose
//   miners name keys of their own, are answered in one piece as before.
// - Routes that read a model wait for it while it is worked out, and say what
//   to do where nobody asked for it. A model of the user's own that joins the
//   log meanwhile stays.
// - Another log stops the work on the one before.
//
// Usage: minera_server_review_nc_tests <minera_server>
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
#include <random>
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

// Cases of a few steps, one of them (`steps` long) going round and round.
std::string rounds(int cases, int steps) {
  std::string text = "Order,Step,When,Who\n";
  for (int i = 0; i < cases; ++i) {
    const int length = i == 1 ? steps : 4 + i % 3;
    for (int j = 0; j < length; ++j) {
      const int minute = j * 7 + i;
      text += "o" + std::to_string(i) + "," + (j == 0 ? "Place" : j == length - 1 ? "Ship" : (i + j) % 2 ? "Check" : "Pay") + ",2024-02-0" +
              std::to_string(1 + minute / 1440) + " " + std::to_string(10 + minute / 60 % 14) + ":" + std::to_string(10 + minute % 50) + ":00,p" +
              std::to_string((i * 7 + j) % 5) + "\n";
    }
  }
  return text;
}

// Many steps in any order: seconds of work for the miners.
std::string shuffled(int cases, int activities) {
  std::mt19937 random(7);
  std::string text = "Order,Step,When,Who\n";
  for (int i = 0; i < cases; ++i)
    for (int j = 0; j < activities; ++j) {
      const auto step = random() % static_cast<unsigned>(activities);
      text += "o" + std::to_string(i) + ",step " + std::to_string(step) + ",2024-02-01 10:" + std::to_string(10 + j % 50) + ":00,p1\n";
    }
  return text;
}

// The members of a JSON object, each with its text.
std::map<std::string, std::string> members(const std::string& text) {
  std::map<std::string, std::string> found;
  int depth = 0;
  std::string key;
  std::size_t from = 0;
  bool value = false;
  const auto keep = [&](std::size_t end) {
    while (end > from && (text[end - 1] == '\n' || text[end - 1] == ' ')) --end;
    if (value) found[key] = text.substr(from, end - from);
    value = false;
  };
  for (std::size_t i = 0; i < text.size(); ++i) {
    const char ch = text[i];
    if (ch == '"') {
      const auto start = i + 1;
      for (++i; i < text.size() && text[i] != '"'; ++i) if (text[i] == '\\') ++i;
      if (depth == 1 && !value) key = text.substr(start, i - start);
    } else if (ch == '{' || ch == '[') ++depth;
    else if (ch == '}' || ch == ']') {
      if (--depth == 0) keep(i);
    } else if (depth == 1 && ch == ',') keep(i);
    else if (depth == 1 && ch == ':' && !value) {
      value = true;
      from = i + 1;
      while (from < text.size() && text[from] == ' ') ++from;
    }
  }
  return found;
}

// The answer apart from what differs between two mines of one log.
std::map<std::string, std::string> analysis(const httplib::Result& result) {
  auto found = members(result ? result->body : std::string());
  for (const char* own : {"source_id", "active_source", "models_pending"}) found.erase(own);
  if (auto summary = found.find("trace_summary"); summary != found.end())
    if (const auto at = summary->second.find("\"run_id\""); at != std::string::npos) summary->second.resize(at);
  return found;
}

std::string difference(const std::map<std::string, std::string>& got, const std::map<std::string, std::string>& expected) {
  for (const auto& [key, text] : expected) {
    const auto found = got.find(key);
    if (found == got.end()) return key + " is missing";
    if (found->second != text) return key + ": " + found->second.substr(0, 150) + " instead of " + text.substr(0, 150);
  }
  for (const auto& [key, text] : got) if (!expected.contains(key)) return key + " is extra";
  return "";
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

  const auto mine = [&](const std::string& log, bool later, Items more = {}) {
    Items items{{"log", log, "orders.csv", "text/csv"},
                {"case_column", "Order", "", ""},
                {"activity_column", "Step", "", ""},
                {"timestamp_column", "When", "", ""},
                {"resource_column", "Who", "", ""},
                {"include_traces", "false", "", ""},
                {"case_results_by_reference", "true", "", ""}};
    if (later) items.push_back({"models_later", "true", "", ""});
    for (auto& item : more) items.push_back(std::move(item));
    return client.Post("/api/mine", items);
  };
  const auto pending = [](const httplib::Result& result) {
    return result && result->status == 200 && members(result->body).contains("models_pending");
  };
  const auto models = [](httplib::Client& from, const std::string& source_id) { return from.Post("/api/mine-models?source_id=" + source_id); };
  const auto source_of = [](const httplib::Result& result) {
    auto id = members(result ? result->body : std::string())["source_id"];
    std::erase(id, '"');
    return id;
  };

  // A small log is answered in one piece.
  const auto small = mine(rounds(30, 6), true), small_whole = mine(rounds(30, 6), false);
  expect("a small log has its models at once", small && small->status == 200 && !pending(small), describe(small));
  expect("as without models_later", difference(analysis(small), analysis(small_whole)).empty(), difference(analysis(small), analysis(small_whole)));
  const auto none = models(client, source_of(small_whole));
  expect("there are no more models to ask for", none && none->status == 400, describe(none));

  // A big one in two, which make the same answer.
  const std::string log = rounds(30, 240);
  const auto whole = mine(log, false);
  expect("the big log in one piece", whole && whole->status == 200 && !pending(whole), describe(whole));
  const auto pnml = client.Get("/api/pnml?miner=inductive");
  expect("a model to import", pnml && pnml->status == 200, describe(pnml));
  const auto aligned = client.Post("/api/align?miner=inductive");
  const auto overview = mine(log, true);
  expect("the big log opens before its models", pending(overview), describe(overview));
  auto together = analysis(overview);
  expect("the overview has no models", !together.contains("process_tree") && !together.contains("conformance") && !together.contains("declare"), describe(overview));
  expect("but its variants and timings", together.contains("variants") && together.contains("performance") && together.contains("trace_summary"), describe(overview));

  const auto early = client.Post("/api/align?miner=inductive");
  expect("a model nobody asked for", early && early->status == 409 && early->body.find("/api/mine-models") != std::string::npos, describe(early));
  const auto cases = client.Get("/api/log-query/schema");
  expect("the log itself can be asked", cases && cases->status == 200, describe(cases));
  const auto other = models(client, "999999");
  expect("another log's models are refused", other && other->status == 409, describe(other));
  const auto imported = client.Post("/api/check-model", pnml ? pnml->body : std::string(), "application/xml");
  expect("a model of one's own meanwhile", imported && imported->status == 200, describe(imported));

  const auto found = models(client, source_of(overview));
  expect("the models", found && found->status == 200, describe(found));
  expect("of the same log", source_of(found) == source_of(overview), source_of(found));
  for (auto& [key, text] : analysis(found)) {
    const auto held = together.find(key);
    expect("what both answers have is the same: " + key, held == together.end() || held->second == text, text.substr(0, 200));
    together[key] = text;
  }
  expect("the overview and the models are the whole answer", difference(together, analysis(whole)).empty(), difference(together, analysis(whole)));
  const auto after = client.Post("/api/align?miner=inductive"), own = client.Post("/api/align?miner=imported");
  expect("the models can be used", after && aligned && after->status == 200 && members(after->body)["average_fitness"] == members(aligned->body)["average_fitness"], describe(after));
  expect("and so can the imported one", own && own->status == 200, describe(own));
  const auto again = models(client, source_of(overview));
  expect("asked for again, they are the same", again && found && again->status == 200 && again->body == found->body, describe(again));

  // A route that reads a model waits for the one on its way.
  const auto waited_for = mine(rounds(30, 241), true);
  expect("the next log opens", pending(waited_for), describe(waited_for));
  httplib::Result waited;
  std::thread waiting([&] {
    httplib::Client second("127.0.0.1", port);
    second.set_read_timeout(120, 0);
    waited = second.Post("/api/align?miner=inductive");
  });
  const auto coming = models(client, source_of(waited_for));
  waiting.join();
  expect("the models come", coming && coming->status == 200, describe(coming));
  expect("and the route that waited for them", waited && waited->status == 200, describe(waited));

  // A miner's own key is read from the request: answered in one piece.
  const auto keyed = mine(log, true, {{"heuristic_activity_attribute", "Who", "", ""}});
  expect("keys of its own", keyed && keyed->status == 200 && !pending(keyed), describe(keyed));

  // Another log stops the work on the one before.
  const auto heavy = mine(shuffled(300, 70), true);
  expect("a log of many steps opens", pending(heavy), describe(heavy));
  httplib::Result stopped;
  std::thread working([&] {
    httplib::Client second("127.0.0.1", port);
    second.set_read_timeout(120, 0);
    stopped = models(second, source_of(heavy));
  });
  std::this_thread::sleep_for(std::chrono::milliseconds(100));
  const auto next = mine(log, true);
  expect("the next log opens meanwhile", pending(next), describe(next));
  working.join();
  expect("the work on the one before ends", stopped && stopped->status != 200 && stopped->body.find("another log was opened") != std::string::npos, describe(stopped));
  const auto last = models(client, source_of(next));
  expect("the next log's models come", last && last->status == 200 && found && members(last->body)["process_tree"] == members(found->body)["process_tree"], describe(last));

  // Round OG: more than 1,000 different steps (a column of remarks taken for
  // the step). The log opens, its models are refused at once, and so is a
  // route that reads one.
  const auto remarks = [](int steps) {
    std::string text = "Order,Step,When,Who\n";
    for (int i = 0; i < steps; ++i)
      text += "o" + std::to_string(i / 5) + ",remark " + std::to_string(i) + ",2024-02-01 1" + std::to_string(i % 5) + ":00:00,p1\n";
    return text;
  };
  const auto wordy = mine(remarks(1001), true);
  expect("a log of 1,001 different steps opens", pending(wordy), describe(wordy));
  const auto refused = models(client, source_of(wordy));
  expect("its models are refused", refused && refused->status == 413 &&
         refused->body.find("this log has 1001 different steps, and models are worked out for up to 1000") != std::string::npos, describe(refused));
  const auto unread = client.Post("/api/align?miner=inductive");
  expect("and so is what reads one", unread && unread->status == 413 && unread->body.find("1001 different steps") != std::string::npos, describe(unread));
  const auto tool = client.Post("/api/discover-workflow?family=inductive&source_id=" + source_of(wordy));
  expect("the Process models page is told too", tool && tool->status == 413 && tool->body.find("1001 different steps") != std::string::npos, describe(tool));
  const auto fitting = mine(remarks(1000), true);
  const auto fitted = models(client, source_of(fitting));
  expect("1,000 different steps have models", fitted && fitted->status == 200, describe(fitted));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
