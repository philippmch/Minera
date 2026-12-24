#undef NDEBUG
// Review MC: the answer's tail of an opening.
//
// - The process map's frame edges (pm4py's frame DFG of an upload) are
//   worked out beside the model checks and decorations the answer waits
//   for, after the last label joins the map, and the map moves into the
//   session instead of being copied: XES and CSV uploads (the CSV with a
//   start_timestamp column) answer alike side by side, two at a time and one
//   after another, and the session's map answers GET /api/dfg alike after
//   each.
//
// Usage: minera_server_review_mc_tests <minera_server>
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

// 180 cases of five to nine events over seven steps, a few repeated.
std::string xes() {
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  const char* steps[] = {"Register request", "Check ticket", "Examine thoroughly", "Examine casually", "Decide",
                         "Reinitiate request", "Pay compensation"};
  for (int c = 0; c < 180; ++c) {
    text += "<trace><string key=\"concept:name\" value=\"case " + std::to_string(c) + "\"/>\n";
    const int length = 5 + c % 5;
    // No case is like another (round NO: where cases repeat, side by side takes least).
    for (int e = 0, digits = c; e < length; ++e, digits /= 3) {
      const auto step = steps[(e + digits % 3) % 7];
      text += "<event><string key=\"concept:name\" value=\"" + std::string(step) +
              "\"/><string key=\"org:resource\" value=\"r" + std::to_string((c + e) % 5) +
              "\"/><date key=\"time:timestamp\" value=\"2024-03-" + (e < 9 ? std::string("0") : std::string()) +
              std::to_string(1 + e) + "T" + (c % 24 < 10 ? "0" : "") + std::to_string(c % 24) + ":15:00.000+00:00\"/></event>\n";
    }
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

std::string csv() {
  std::string text = "case_id,activity,start_timestamp,timestamp\n";
  const char* steps[] = {"Register", "Check", "Decide", "Notify", "Archive"};
  for (int c = 0; c < 200; ++c) {
    const int length = 5 + c % 5;
    for (int e = 0, digits = c; e < length; ++e, digits /= 3) {
      const auto step = steps[(e + digits % 3) % 5];
      const std::string day = "2024-02-0" + std::to_string(1 + e);
      text += "k" + std::to_string(c) + "," + step + "," + day + " 0" + std::to_string(c % 10) + ":00:00," + day +
              " 1" + std::to_string(c % 10) + ":30:00\n";
    }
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

// The answer without what names this run and this source.
std::string without_run(std::string body) {
  for (const std::string key : {"\"run_id\":", "\"source_id\":"}) {
    for (auto at = body.find(key); at != std::string::npos; at = body.find(key, at + 1)) {
      auto value = body.find('"', at + key.size());
      const auto end = body.find('"', value + 1);
      body.erase(value, end + 1 - value);
    }
  }
  return body;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: minera_server_review_mc_tests <minera_server>\n";
    return 2;
  }
  ::signal(SIGPIPE, SIG_IGN);
  const std::string binary = argv[1];
  struct Upload {
    std::string label, name, type, body;
    std::size_t events;
    std::uint64_t added;  // what the format adds to an event's plan
  };
  const std::string xes_text = xes(), csv_text = csv();
  std::size_t xes_events = 0, csv_events = 0;
  for (std::size_t at = xes_text.find("<event>"); at != std::string::npos; at = xes_text.find("<event>", at + 1)) ++xes_events;
  for (const char c : csv_text) csv_events += c == '\n';
  --csv_events;
  const std::vector<Upload> uploads = {{"XES upload", "mc.xes", "application/xml", xes_text, xes_events, 1024},
                                       {"CSV upload with a start column", "mc.csv", "text/csv", csv_text, csv_events, 0}};
  for (const auto& upload : uploads) {
    std::vector<std::string> answers, maps;
    for (const std::uint64_t per_event : {std::uint64_t{20} * 1024, std::uint64_t{13} * 512, std::uint64_t{17} * 256}) {
      const auto server = start(binary, {"--mine-memory-budget", std::to_string((per_event + upload.added) * upload.events)});
      httplib::Client client("127.0.0.1", server.port);
      client.set_read_timeout(120, 0);
      Items items = {{"log", upload.body, upload.name, upload.type}, {"include_traces", "false", "", ""}};
      const auto response = client.Post("/api/mine", items);
      answers.push_back(response ? std::to_string(response->status) + " " + without_run(response->body)
                                 : std::string("no response"));
      const auto map = client.Get("/api/dfg");
      maps.push_back(map ? std::to_string(map->status) + " " + map->body : std::string("no response"));
      stop(server);
    }
    const auto& label = upload.label;
    expect(label + ": mines", answers[0].rfind("200 ", 0) == 0, answers[0].substr(0, 300));
    expect(label + ": the answer has the process map's edges", answers[0].find("\"edges\"") != std::string::npos,
           answers[0].substr(0, 300));
    expect(label + ": two at a time answers as side by side", answers[1] == answers[0],
           answers[1].substr(0, 200) + " vs " + answers[0].substr(0, 200));
    expect(label + ": one after another answers as side by side", answers[2] == answers[0],
           answers[2].substr(0, 200) + " vs " + answers[0].substr(0, 200));
    expect(label + ": the session's map answers", maps[0].rfind("200 ", 0) == 0 && maps[0].find("Check") != std::string::npos,
           maps[0].substr(0, 300));
    expect(label + ": the session's map is the same each time", maps[1] == maps[0] && maps[2] == maps[0],
           maps[1].substr(0, 200) + " vs " + maps[0].substr(0, 200));
  }
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MC server checks passed\n";
  return 0;
}
