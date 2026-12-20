#undef NDEBUG
// Review LR: a re-mine of the same upload reuses the read the open made.
//
// The app re-sends the upload with every filter or miner setting it applies,
// and each re-mine read the file again from scratch (9 of a filtered re-mine's
// 31 s on Road Traffic Fines). A re-mine of the same bytes under the same name
// and read controls now reuses the source the previous mine read. Every
// answer here must equal a fresh server's answer to the same request alone:
// the same log filtered, the same log under other read controls (another
// activity column, another CSV delimiter, XES offsets kept), a different file
// under the same name, the unfiltered log again after a filter, and a log
// whose unreadable times the app's open leaves out (and names) filtered.
//
// Usage: minera_server_review_lr_tests <minera_server>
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


// 300 cases of 2 to 6 events; `step` names the activity column's header.
std::string csv(const std::string& step = "activity", char delimiter = ',', int cases = 300) {
  const std::string d(1, delimiter);
  std::string text = "case_id" + d + step + d + "timestamp" + d + "resource" + d + "phase\n";
  const char* steps[] = {"Register", "Check", "Decide", "Notify", "Archive", "Check"};
  for (int c = 0; c < cases; ++c) {
    const int length = 2 + c % 5;
    for (int e = 0; e < length; ++e) {
      const auto name = steps[(e + (c % 3 == 0 && e > 0 ? 1 : 0)) % 6];
      text += "k" + std::to_string(c) + d + name + d + "2024-02-0" + std::to_string(1 + e) + " 0" +
              std::to_string(c % 10) + ":00:00" + d + "r" + std::to_string((c + e) % 4) + d +
              "p" + std::to_string(e % 2) + "\n";
    }
  }
  return text;
}

std::string xes() {
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  for (int c = 0; c < 40; ++c) {
    text += "<trace><string key=\"concept:name\" value=\"t" + std::to_string(c) + "\"/>\n";
    for (int e = 0; e < 2 + c % 3; ++e)
      text += "<event><string key=\"concept:name\" value=\"" + std::string(e % 2 ? "B" : "A") +
              std::to_string(e) + "\"/><date key=\"time:timestamp\" value=\"2010-1" + std::to_string(e % 3) +
              "-16T10:0" + std::to_string(e) + ":20.000+0" + std::to_string(1 + e % 2) + ":00\"/></event>\n";
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

using Fields = std::vector<std::pair<std::string, std::string>>;

struct Upload {
  std::string name;
  std::string bytes;
  Fields fields;
};

Upload csv_upload(const std::string& bytes, Fields extra = {}, const std::string& activity = "activity") {
  Fields fields = {{"case_column", "case_id"}, {"activity_column", activity}, {"timestamp_column", "timestamp"},
                   {"resource_column", "resource"}};
  fields.insert(fields.end(), extra.begin(), extra.end());
  return {"lr.csv", bytes, fields};
}

std::string run_id_free(std::string body) {
  for (const std::string key : {"\"run_id\":", "\"source_id\":", "\"run_id\": ", "\"source_id\": "}) {
    for (std::size_t at = body.find(key); at != std::string::npos; at = body.find(key, at + 1)) {
      const auto open = body.find('"', at + key.size());
      const auto close = body.find('"', open + 1);
      if (open == std::string::npos || close == std::string::npos) break;
      body.erase(open + 1, close - open - 1);
    }
  }
  return body;
}

std::string mine(httplib::Client& client, const Upload& upload) {
  Items items = {{"log", upload.bytes, upload.name, upload.name.ends_with(".xes") ? "application/xml" : "text/csv"},
                 {"include_traces", "false", "", ""}};
  for (const auto& [key, value] : upload.fields) items.push_back({key, value, "", ""});
  const auto result = client.Post("/api/mine", items);
  expect("mine " + upload.name, result && result->status == 200, describe(result));
  return result ? run_id_free(result->body) : std::string();
}

std::string fresh(const std::string& binary, const Upload& upload) {
  const auto server = start(binary, {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  auto body = mine(client, upload);
  stop(server);
  return body;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const std::string binary = argv[1];
  const auto log = csv();
  const auto opened = csv_upload(log);
  // Round LM-C5's open leaves out rows whose time is unreadable or empty and
  // names them; a reused read names them again.
  auto untimed = log;
  for (const auto& [time, with] : std::vector<std::pair<std::string, std::string>>{
           {"2024-02-01 05:00:00", "unknown"}, {"2024-02-02 07:00:00", ""}})
    untimed.replace(untimed.find(time), time.size(), with);
  // The steps an app session takes on one server, each against its own fresh answer.
  const std::vector<std::pair<std::string, Upload>> steps = {
      {"the open", opened},
      {"a variant filter", csv_upload(log, {{"top_variants", "2"}})},
      {"another filter on that", csv_upload(log, {{"remove_resources_json", "[\"r1\"]"}})},
      {"steps named with their status", csv_upload(log, {{"activity_with_lifecycle", "true"}})},
      {"the log again without filters", opened},
      {"another activity column", csv_upload(log, {}, "phase")},
      {"a semicolon file under the same name", csv_upload(csv("activity", ';'), {{"delimiter", ";"}})},
      {"another file under the same name", csv_upload(csv("activity", ',', 120))},
      {"the first file once more", opened},
      {"an XES log", {"lr.xes", xes(), {}}},
      {"the XES log filtered", {"lr.xes", xes(), {{"top_variants", "1"}}}},
      {"the XES log on its own clock", {"lr.xes", xes(), {{"xes_keep_offsets", "true"}}}},
      {"the XES log on the reference clock again", {"lr.xes", xes(), {}}},
      {"a log with unreadable times left out", csv_upload(untimed, {{"csv_drop_unreadable_times", "true"}})},
      {"that log filtered", csv_upload(untimed, {{"csv_drop_unreadable_times", "true"}, {"top_variants", "2"}})},
  };
  std::vector<std::string> expected;
  for (const auto& [label, upload] : steps) expected.push_back(fresh(binary, upload));
  const auto server = start(binary, {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  for (std::size_t i = 0; i < steps.size(); ++i) {
    const auto body = mine(client, steps[i].second);
    expect(steps[i].first + " answers as on a fresh server", !body.empty() && body == expected[i],
           body.substr(0, 200) + "\n  vs " + expected[i].substr(0, 200));
  }
  // The other read controls give other answers (the steps above compare
  // something that changed).
  expect("another activity column changes the answer", expected[5] != expected[0], "same answer");
  expect("another file changes the answer", expected[7] != expected[0], "same answer");
  expect("XES offsets change the answer", expected[11] != expected[9], "same answer");
  for (const std::size_t at : {13, 14})
    expect(steps[at].first + " names the rows left out", expected[at].find("\"untimed_rows\"") != std::string::npos,
           expected[at].substr(0, 200));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_server_review_lr_tests: all passed\n";
  return 0;
}
