#undef NDEBUG
// Review MJ: "Check this model" and "Find batches" ask for short answers.
//
// - /api/align with by_reference=true writes each different move once
//   ("move_list") and answers the same figures; false answers in full;
//   another value is refused.
// - /api/discover-timing with batches_only=true answers the batches /api/mine
//   finds with batches=true on the log the server holds, a filtered one too;
//   another value and the table variants are refused.
//
// Usage: minera_server_review_mj_tests <minera_server>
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

// 60 cases over a few days, two people, some steps left out.
std::string csv() {
  const std::vector<std::string> steps = {"Register", "Check", "Decide", "Notify"};
  std::string text = "case_id,activity,timestamp,resource\n";
  for (int c = 0; c < 60; ++c)
    for (int e = 0; e < 4; ++e) {
      if (e == 1 + c % 7) continue;
      const int day = 1 + c / 20 + e, minute = c % 20 * 3;
      text += "k" + std::to_string(c) + "," + steps[static_cast<std::size_t>(e)] + ",2024-03-0" + std::to_string(day) +
              " 09:" + (minute < 10 ? "0" : "") + std::to_string(minute) + ":00," + (c % 3 ? "Ann" : "Bob") + "\n";
    }
  return text;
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

// The JSON value after "<key>": (an object or array, brackets matched).
std::string json_value(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return {};
  auto start = at + key.size() + 3;
  while (start < body.size() && (body[start] == ' ' || body[start] == '\n')) ++start;
  int depth = 0;
  bool text = false;
  for (auto position = start; position < body.size(); ++position) {
    const char c = body[position];
    if (text) {
      if (c == '\\') ++position;
      else if (c == '"') text = false;
      continue;
    }
    if (c == '"') text = true;
    else if (c == '[' || c == '{') ++depth;
    else if (c == ']' || c == '}') {
      if (--depth == 0) return body.substr(start, position + 1 - start);
      if (depth < 0) return body.substr(start, position - start);
    } else if (depth == 0 && (c == ',' || c == '\n')) return body.substr(start, position - start);
  }
  return body.substr(start);
}

// Every number after "<key>": in the text, in order.
std::vector<long> numbers(const std::string& text, const std::string& key) {
  std::vector<long> all;
  const auto name = "\"" + key + "\":";
  for (auto at = text.find(name); at != std::string::npos; at = text.find(name, at + 1))
    all.push_back(std::strtol(text.c_str() + at + name.size(), nullptr, 10));
  return all;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: minera_server_review_mj_tests <minera_server>\n";
    return 2;
  }
  ::signal(SIGPIPE, SIG_IGN);
  const auto server = start(argv[1], {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  const auto log = csv();
  std::string id;
  const auto mine = [&](std::vector<std::pair<std::string, std::string>> fields) {
    httplib::MultipartFormDataItems items{{"log", log, "mj.csv", "text/csv"}, {"include_traces", "false", "", ""}};
    for (auto& [name, value] : fields) items.push_back({name, value, "", ""});
    auto answer = client.Post("/api/mine", items);
    if (answer) {
      const auto source = json_value(answer->body, "source_id");
      id = source.size() > 2 ? source.substr(1, source.size() - 2) : source;
    }
    return answer;
  };
  const auto post = [&](const std::string& path) { return client.Post(path, "", "application/json"); };

  for (const std::string top : {"", "2"}) {
    std::vector<std::pair<std::string, std::string>> fields;
    if (!top.empty()) fields.emplace_back("top_variants", top);
    auto with = fields;
    with.emplace_back("batches", "true");
    with.emplace_back("batch_time_order", "true");
    const auto whole = mine(with);
    expect("the log opens with its batches", whole && whole->status == 200, describe(whole));
    const auto expected = whole ? json_value(whole->body, "batch_discovery") : std::string();
    const auto opened = mine(fields);
    expect("the log opens", opened && opened->status == 200, describe(opened));
    const auto alone = post("/api/discover-timing?family=batches&source_id=" + id + "&batches_only=true&batch_time_order=true");
    expect("the batches alone answer", alone && alone->status == 200, describe(alone));
    if (!alone || alone->status != 200) continue;
    const auto batches = json_value(alone->body, "batch_discovery");
    expect("batches found", numbers(expected, "batch_count").size() >= 4, expected.substr(0, 300));
    for (const auto key : {"batch_count", "event_count", "start", "complete"}) {
      // The events' own bounds are written by name in the mined answer only.
      if (std::string(key) == "start" || std::string(key) == "complete") {
        expect(std::string("batch bounds, ") + key, !numbers(batches, key).empty(), batches.substr(0, 300));
        continue;
      }
      expect(std::string("the same ") + key, numbers(batches, key) == numbers(expected, key), batches.substr(0, 300));
    }
    expect("the cases are listed once", !json_value(batches, "cases").empty(), batches.substr(0, 300));
    expect("no analysis beside them", alone->body.find("\"variants\"") == std::string::npos, describe(alone));
  }
  const auto odd = post("/api/discover-timing?family=batches&source_id=" + id + "&batches_only=yes");
  expect("batches_only=yes is refused", odd && odd->status == 400 &&
                                            odd->body.find("batches_only expects true or false") != std::string::npos,
         describe(odd));
  const auto table = post("/api/discover-timing?family=batches&source_id=" + id + "&batches_only=true&batch_variant=pandas");
  expect("batches_only is for the log variant", table && table->status == 400, describe(table));

  const std::string align = "/api/align?miner=heuristic&max_align_time=30&skip_unaligned=true";
  const auto full = post(align);
  const auto spelled_out = post(align + "&by_reference=false");
  const auto brief = post(align + "&by_reference=true");
  expect("the model is checked", full && full->status == 200, describe(full));
  expect("by_reference=false answers in full", spelled_out && spelled_out->status == 200 &&
                                                   spelled_out->body.find("move_list") == std::string::npos,
         describe(spelled_out));
  expect("by_reference=true answers", brief && brief->status == 200, describe(brief));
  if (full && brief && full->status == 200 && brief->status == 200) {
    for (const auto key : {"computed", "fitness", "precision", "fitting_traces", "trace_count", "total_cost"})
      expect(std::string("the same ") + key, !json_value(full->body, key).empty() &&
                                                 json_value(full->body, key) == json_value(brief->body, key),
             json_value(full->body, key) + " vs " + json_value(brief->body, key));
    expect("moves listed once", brief->body.find("\"move_list\"") != std::string::npos &&
                                    full->body.find("\"move_list\"") == std::string::npos,
           brief->body.substr(0, 300));
    expect("the same variants", numbers(brief->body, "count") == numbers(full->body, "count"), brief->body.substr(0, 300));
  }
  const auto wrong = post(align + "&by_reference=yes");
  expect("by_reference=yes is refused", wrong && wrong->status == 400, describe(wrong));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MJ server checks passed\n";
  return 0;
}
