#undef NDEBUG
// Review MK: the upload discovery tools leave a big log's copies out.
//
// - /api/discover-inductive-input and /api/discover-workflow-input with the
//   header X-Minera-Log-Copies-Up-To: N answer the same models for a log of
//   more than N events, without the log's copies (the Inductive tool's answer
//   for BPIC 2012 was 927 MB, more than a browser reads).
// - Up to N events, and without the header, every copy is in the answer.
// - A value that is no number is refused.
//
// Usage: minera_server_review_mk_tests <minera_server>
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

httplib::Result discover(httplib::Client& client, const std::string& path, const std::string& shape,
                         const std::string& copies_up_to) {
  httplib::MultipartFormDataItems items = {{"input", csv(), "log.csv", "text/csv"},
                                           {"input_shape", shape, "", ""},
                                           {"input_format", "auto", "", ""}};
  if (path == "/api/discover-workflow-input") items.push_back({"discovery_family", "heuristic", "", ""});
  for (const auto& [name, column] : std::vector<std::pair<std::string, std::string>>{
           {"case_column", "case_id"}, {"activity_column", "activity"}, {"timestamp_column", "timestamp"}})
    items.push_back({name, column, "", ""});
  httplib::Headers headers;
  if (!copies_up_to.empty()) headers.emplace("X-Minera-Log-Copies-Up-To", copies_up_to);
  return client.Post(path, headers, items);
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
    client.set_read_timeout(60);
    const std::string inductive = "/api/discover-inductive-input", workflow = "/api/discover-workflow-input";
    for (const auto& path : {inductive, workflow})
      for (const std::string shape : {"log", "dataframe"}) {
        const auto name = path + " " + shape;
        const auto whole = discover(client, path, shape, ""), small = discover(client, path, shape, "100000"),
                   brief = discover(client, path, shape, "20");
        expect(name + " answers", whole && whole->status == 200, describe(whole));
        expect(name + " keeps a small log's copies", small && whole && small->body == whole->body, describe(small));
        expect(name + " answers without copies", brief && brief->status == 200, describe(brief));
        if (!whole || !brief) continue;
        for (const std::string key : {"input_context", "native_net", "native_tree", "native_dfg", "native_heuristics",
                                      "pnml", "bpmn", "ptml", "activities", "edges"})
          expect(name + " same " + key, json_value(brief->body, key) == json_value(whole->body, key),
                 json_value(brief->body, key).substr(0, 300));
        const auto traces = [](const std::string& body) {return json_value(json_value(body, "result"), "traces");};
        expect(name + " has traces only in the whole answer",
               traces(whole->body).starts_with("[") && !traces(brief->body).starts_with("["),
               traces(brief->body).substr(0, 300));
        if (shape == "dataframe")
          expect(name + " leaves the table out", json_value(brief->body, "input_before") == "null" &&
                 json_value(brief->body, "input_after") == "null" && json_value(whole->body, "input_after") != "null",
                 json_value(brief->body, "input_before").substr(0, 300));
        if (path == inductive)
          for (const std::string key : {"input_log_error", "prepared_log_error", "source_xes_error"})
            expect(name + " says why in " + key,
                   json_value(brief->body, key).find("left out of the answer, the log has ") != std::string::npos,
                   json_value(brief->body, key));
      }
    const auto refused = discover(client, inductive, "log", "many");
    expect("a limit that is no number is refused",
           refused && refused->status == 400 &&
               refused->body.find("X-Minera-Log-Copies-Up-To expects a number of events") != std::string::npos,
           describe(refused));
  }
  stop(server);
  if (g_failures) return 1;
  std::cout << "minera_server_review_mk_tests: all checks passed\n";
}
