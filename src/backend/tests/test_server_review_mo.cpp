#undef NDEBUG
// Review MO: logs of long cases open, and prepared logs open without being
// sent back.
//
// - A log whose cases have 150 steps each in another order: the Inductive and
//   POWL models' footprints are complete (they used to stop at a bound and
//   show a fitness far below the model's own) and every check answers.
// - POST /api/log-util and /api/label-splitting with output=<id>&keep=true
//   answer the XES they answer without it and name the file the server keeps;
//   /api/mine opens it by that name.
//
// Usage: minera_server_review_mo_tests <minera_server>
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
  std::string text = "case:concept:name,concept:name,time:timestamp,org:resource\n";
  for (int c = 0; c < 60; ++c)
    for (int e = 0; e < 4; ++e) {
      if (e == 1 + c % 7) continue;
      const int day = 1 + c / 20 + e, minute = c % 20 * 3;
      text += "k" + std::to_string(c) + "," + steps[static_cast<std::size_t>(e)] + ",2024-03-0" + std::to_string(day) +
              " 09:" + (minute < 10 ? "0" : "") + std::to_string(minute) + ":00," + (c % 3 ? "Ann" : "Bob") + "\n";
    }
  return text;
}

// Four cases that each take the same 150 steps in an order of their own.
std::string long_cases() {
  std::string text = "case_id,activity,timestamp,resource\n";
  constexpr int kSteps = 150;
  const int strides[] = {1, 7, 11, 13};
  for (int c = 0; c < 4; ++c)
    for (int e = 0; e < kSteps; ++e) {
      const auto two = [](int value) { return (value < 10 ? "0" : "") + std::to_string(value); };
      text += "k" + std::to_string(c) + ",Step " + std::to_string((e * strides[c] + c) % kSteps) + ",2024-03-0" +
              std::to_string(c + 1) + " " + two(e / 60) + ":" + two(e % 60) + ":00,Ann\n";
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

using Fields = std::vector<std::pair<std::string, std::string>>;

httplib::Result mine(httplib::Client& client, const std::string& content, const std::string& name, const Fields& fields) {
  httplib::MultipartFormDataItems items = {{"log", content, name, "application/octet-stream"}};
  for (const auto& [key, value] : fields) items.push_back({key, value, "", ""});
  return client.Post("/api/mine", items);
}

// The parts of an analysis two mines of one log share.
void expect_same_analysis(const std::string& label, const httplib::Result& kept, const httplib::Result& sent) {
  expect(label + " answers", kept && kept->status == 200, describe(kept));
  expect(label + " (sent) answers", sent && sent->status == 200, describe(sent));
  if (!kept || !sent) return;
  for (const std::string key : {"dataset", "trace_count", "event_count", "activities", "edges", "conformance", "performance",
                                "transition_system", "minimum_self_distances", "traces"})
    expect(label + " same " + key, json_value(kept->body, key) == json_value(sent->body, key) &&
                                       !json_value(kept->body, key).empty(),
           json_value(kept->body, key).substr(0, 300));
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto server = start(argv[1], {});
  {
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(300);
    const Fields columns = {{"case_column", "case_id"}, {"activity_column", "activity"}, {"timestamp_column", "timestamp"},
                            {"resource_column", "resource"}};

    const auto wide = mine(client, long_cases(), "long.csv", columns);
    expect("a log of long cases opens", wide && wide->status == 200, describe(wide));
    if (wide && wide->status == 200) {
      // The checks of the models: the log skeleton has a "conformance" too.
      std::string conformance;
      for (auto at = wide->body.find("\"conformance\":"); at != std::string::npos && conformance.find("token_replay") == std::string::npos;
           at = wide->body.find("\"conformance\":", at + 1))
        conformance = json_value(wide->body.substr(at), "conformance");
      for (const std::string miner : {"inductive", "powl"}) {
        const auto footprints = json_value(json_value(conformance, miner), "footprints");
        expect(miner + " footprints are complete", json_value(footprints, "exhausted") == "false", footprints.substr(0, 300));
        const auto fitness = json_value(footprints, "fitness");
        expect(miner + " allows every step of the log", fitness == "1" || fitness == "1.0", fitness);
      }
      expect("the Heuristics model is checked", !json_value(json_value(conformance, "heuristic"), "token_replay").empty(),
             conformance.substr(0, 300));
    }

    const Fields standard = {{"case_column", "case:concept:name"}, {"activity_column", "concept:name"},
                             {"timestamp_column", "time:timestamp"}, {"resource_column", "org:resource"}};
    const auto open_steps = [&] {
      const auto opened = mine(client, csv(), "steps.csv", standard);
      expect("the log opens", opened && opened->status == 200, describe(opened));
      const auto source = json_value(client.Get("/api/log-query/schema")->body, "source_id");
      return source.find('"') == std::string::npos ? source : source.substr(1, source.size() - 2);
    };
    for (const auto& [label, request] : Fields{
             {"a training log", "/api/log-util?variant=split_train_test&train_percentage=0.5&seed=0&output=training"},
             {"a relabelled log", "/api/label-splitting?label_splitting_variant=contextual&output=log"}}) {
      const auto id = open_steps();
      const auto ask = [&](const std::string& keep) {
        return client.Post(request + "&include_source=true&source_id=" + id + keep);
      };
      const auto plain = ask(""), kept = ask("&keep=true");
      expect(label + " is written", plain && plain->status == 200 && plain->body.find("<trace>") != std::string::npos,
             describe(plain));
      expect(label + ", kept, is the same file", kept && plain && kept->status == 200 && kept->body == plain->body,
             describe(kept));
      expect(label + " is named only when kept",
             plain && kept && !plain->has_header("X-Minera-Kept-Upload") && kept->has_header("X-Minera-Kept-Upload"),
             describe(kept));
      if (!kept || kept->status != 200) continue;
      const auto by_name = mine(client, "", "prepared.xes", {{"kept_upload", kept->get_header_value("X-Minera-Kept-Upload")}});
      expect_same_analysis(label + " opened by name", by_name, mine(client, kept->body, "prepared.xes", {}));
    }
  }
  stop(server);
  if (g_failures) return 1;
  std::cout << "minera_server_review_mo_tests: all checks passed\n";
}
