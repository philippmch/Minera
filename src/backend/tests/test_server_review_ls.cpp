#undef NDEBUG
// Review LS: a filtered session keeps no copy of its rows, and the views
// after a filter keep the server's memory bounded.
//
// A filter whose cases keep their rows unchanged leaves the filtered table
// unbuilt until a route needs its rows; the routes that only count them (the
// query schema, the timing and behavior summaries) no longer build it. The
// Resources view's network frames only the columns it reads. Each answer
// here equals a fresh server's answer to the same request, and a repeated
// request answers the same.
//
// Usage: minera_server_review_ls_tests <minera_server>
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


using Fields = std::vector<std::pair<std::string, std::string>>;

struct Upload {
  std::string name;
  std::string bytes;
  Fields fields;
};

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

// A wide log with sparse columns (as Road Traffic Fines).
std::string wide_csv(int cases = 400) {
  std::string text = "case_id,activity,timestamp,resource,amount,points,note,case:region\n";
  const char* steps[] = {"Create", "Send", "Notify", "Pay", "Appeal", "Collect"};
  int row = 0;
  for (int c = 0; c < cases; ++c) {
    const int length = 2 + (c * 7) % 5;
    for (int e = 0; e < length; ++e, ++row)
      text += "k" + std::to_string(c) + "," + steps[(e + (c % 4 == 0 ? e : 0)) % 6] + ",2024-0" +
              std::to_string(1 + c % 9) + "-1" + std::to_string(e % 10) + " 0" + std::to_string(e % 10) + ":1" +
              std::to_string(c % 6) + ":00," + (row % 5 == 0 ? std::string() : std::to_string(10 + row % 7)) + "," +
              (row % 3 == 0 ? std::to_string(row % 50) + ".5" : "") + "," + (row % 4 == 0 ? std::to_string(row % 9) : "") +
              "," + (row % 6 == 0 ? "\"a, b\"" : "") + ",north" + std::to_string(c % 3) + "\n";
  }
  return text;
}

std::string field(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return {};
  auto begin = at + key.size() + 3;
  while (begin < body.size() && body[begin] == ' ') ++begin;
  auto end = begin;
  while (end < body.size() && body[end] != ',' && body[end] != '}') ++end;
  return body.substr(begin, end - begin);
}

std::string post(httplib::Client& client, const std::string& path, const std::string& label) {
  const auto result = client.Post(path, "", "text/plain");
  expect(label, result && result->status == 200, describe(result));
  return result ? run_id_free(result->body) : std::string();
}

std::string get(httplib::Client& client, const std::string& path, const std::string& label, bool ids = false) {
  const auto result = client.Get(path);
  expect(label, result && result->status == 200, describe(result));
  return result ? (ids ? result->body : run_id_free(result->body)) : std::string();
}

const std::string kHandover =
    "/api/organizational-sna?sna_variant=handover&sna_activity_attribute=concept%3Aname&"
    "sna_resource_attribute=resource&sna_beta=0&sna_metric_normalization=false&sna_skip_missing_resources=true";
const std::string kJoint =
    "/api/organizational-sna?sna_variant=working_together_pandas&sna_activity_attribute=concept%3Aname&"
    "sna_resource_attribute=resource&sna_beta=0&sna_metric_normalization=false&sna_skip_missing_resources=true";

// The answers of the views the app opens after a filter, on one server.
std::vector<std::string> views(httplib::Client& client) {
  std::vector<std::string> answers;
  const auto schema = get(client, "/api/log-query/schema", "query schema", true);
  answers.push_back(run_id_free(schema));
  auto source = field(schema, "source_id");
  if (source.size() >= 2 && source.front() == '"') source = source.substr(1, source.size() - 2);
  answers.push_back(post(client, "/api/discover-timing?family=spectrum&source_id=" + source +
                                     "&spectrum_variant=log&spectrum_activities=Create%2CSend%2CPay&"
                                     "spectrum_sort_log=true&include_traces=false",
                         "performance spectrum"));
  answers.push_back(post(client, "/api/analyze-behavior?family=temporal_profile&source_id=" + source +
                                     "&variant=log&include_traces=false",
                         "temporal profile"));
  answers.push_back(post(client, kHandover, "handover network"));
  answers.push_back(post(client, kHandover, "handover network again"));
  answers.push_back(post(client, kJoint, "working together"));
  return answers;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const std::string binary = argv[1];
  const auto log = wide_csv();
  const Upload opened{"ls.csv", log, {{"case_column", "case_id"}, {"activity_column", "activity"},
                                      {"timestamp_column", "timestamp"}, {"resource_column", "resource"}}};
  auto filtered = opened;
  filtered.fields.push_back({"top_variants", "2"});
  auto removed = opened;
  removed.fields.push_back({"remove_activities_json", "[\"Send\"]"});

  for (const auto& [label, upload] : std::vector<std::pair<std::string, Upload>>{
           {"variant filter", filtered}, {"activities removed", removed}}) {
    // A fresh server opens the filtered log straight away.
    std::vector<std::string> expected;
    std::string expected_mine;
    {
      const auto server = start(binary, {});
      httplib::Client client("127.0.0.1", server.port);
      client.set_read_timeout(120, 0);
      expected_mine = mine(client, upload);
      expected = views(client);
      stop(server);
    }
    // The app's way: the open, then the filter re-mine on the same server.
    const auto server = start(binary, {});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto whole = mine(client, opened);
    const auto after = mine(client, upload);
    expect(label + ": the filter re-mine answers as a fresh open", after == expected_mine,
           after.substr(0, 200) + "\n  vs " + expected_mine.substr(0, 200));
    const auto answers = views(client);
    for (std::size_t i = 0; i < answers.size(); ++i)
      expect(label + ": view answer " + std::to_string(i) + " as on a fresh server", answers[i] == expected[i],
             answers[i].substr(0, 200) + "\n  vs " + expected[i].substr(0, 200));
    const auto events = field(after, "event_count");
    expect(label + ": the schema counts the filtered events", field(answers[0], "event_count") == events,
           answers[0].substr(0, 200) + " vs " + events);
    expect(label + ": fewer events than the whole log", events != field(whole, "event_count"), events);
    expect(label + ": the timing source counts them too", answers[1].find("\"event_count\":" + events) != std::string::npos,
           answers[1].substr(0, 300));
    expect(label + ": a repeated network answers the same", answers[3] == answers[4], answers[4].substr(0, 200));
    expect(label + ": the network names the resources", answers[3].find("\"resources\":[") != std::string::npos,
           answers[3].substr(0, 200));
    // The inspector's first rows still read the filtered table.
    auto source = field(get(client, "/api/log-query/schema", label + ": schema", true), "source_id");
    if (source.size() >= 2 && source.front() == '"') source = source.substr(1, source.size() - 2);
    const auto preview = get(client, "/api/active-source?source_id=" + source + "&rows=3", label + ": source preview");
    expect(label + ": the preview shows the filtered table", preview.find("\"checked_table\":{") != std::string::npos ||
                                                                 preview.find("\"checked_table\":{\"same_as\"") != std::string::npos,
           preview.substr(0, 300));
    stop(server);
  }
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_server_review_ls_tests: all passed\n";
  return 0;
}
