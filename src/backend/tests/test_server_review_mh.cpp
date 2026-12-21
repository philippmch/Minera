#undef NDEBUG
// Review MH: the Timing view asks for the spectrum alone, and variant filters
// on a re-mine decide on the cases they keep without copying the others.
//
// - With spectrum_only=true the spectrum answer leaves out the log's analysis
//   (result null) and keeps the native spectrum and the source's counts, as in
//   the full answer; spectrum_only=false answers in full; another value is
//   refused, and batches do not take it.
// - A re-mine with top_variants, alone or after a case filter, keeps as many
//   cases as the most frequent variants of the cases that pass.
//
// Usage: minera_server_review_mh_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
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

// 150 cases with a handful of variants of different frequencies.
struct Case { std::vector<std::string> steps; };
std::vector<Case> cases() {
  const std::vector<std::vector<std::string>> variants = {
      {"Register", "Check", "Decide"},
      {"Register", "Check", "Decide", "Notify"},
      {"Register", "Decide", "Check", "Notify", "Archive"},
      {"Register", "Check", "Check", "Decide", "Notify", "Archive"},
      {"Register", "Archive"}};
  std::vector<Case> all;
  for (int c = 0; c < 150; ++c) {
    const int pick = c % 10 < 4 ? 0 : c % 10 < 7 ? 1 : c % 10 < 9 ? 2 : c % 20 == 9 ? 3 : 4;
    all.push_back({variants[static_cast<std::size_t>(pick)]});
  }
  return all;
}

std::string csv() {
  std::string text = "case_id,activity,timestamp\n";
  const auto all = cases();
  for (std::size_t c = 0; c < all.size(); ++c) {
    for (std::size_t e = 0; e < all[c].steps.size(); ++e) {
      const auto hour = e * 3 + c % 5;
      const auto day = 1 + c % 20;
      text += "k" + std::to_string(c) + "," + all[c].steps[e] + ",2024-03-" + (day < 10 ? "0" : "") + std::to_string(day) +
              " " + (hour < 10 ? "0" : "") + std::to_string(hour) + ":00:00\n";
    }
  }
  return text;
}

// Cases kept by the most frequent `top` variants among cases of at least
// `min_length` steps.
std::size_t expected_top(std::size_t top, std::size_t min_length) {
  std::map<std::vector<std::string>, std::size_t> counts;
  for (const auto& each : cases())
    if (each.steps.size() >= min_length) ++counts[each.steps];
  std::vector<std::size_t> sizes;
  for (const auto& [steps, n] : counts) sizes.push_back(n);
  std::sort(sizes.rbegin(), sizes.rend());
  std::size_t kept = 0;
  for (std::size_t i = 0; i < top && i < sizes.size(); ++i) kept += sizes[i];
  return kept;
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

std::size_t count(const std::string& text, const std::string& needle) {
  std::size_t n = 0;
  for (auto at = text.find(needle); at != std::string::npos; at = text.find(needle, at + 1)) ++n;
  return n;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: minera_server_review_mh_tests <minera_server>\n";
    return 2;
  }
  ::signal(SIGPIPE, SIG_IGN);
  const auto server = start(argv[1], {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  const auto log = csv();
  const auto mine = [&](std::vector<std::pair<std::string, std::string>> fields) {
    httplib::MultipartFormDataItems items{{"log", log, "mh.csv", "text/csv"}, {"include_traces", "false", "", ""}};
    for (auto& [name, value] : fields) items.push_back({name, value, "", ""});
    return client.Post("/api/mine", items);
  };
  const auto mined = mine({});
  expect("the log opens", mined && mined->status == 200, describe(mined));
  expect("all cases", mined && json_value(mined->body, "trace_count") == "150", describe(mined));
  const auto source = mined ? json_value(mined->body, "source_id") : std::string();
  const std::string id = source.size() > 2 ? source.substr(1, source.size() - 2) : source;
  const std::string base = "/api/discover-timing?source_id=" + id +
                           "&family=spectrum&spectrum_variant=log&spectrum_activities=Register,Check,Decide&spectrum_sort_log=true";
  const auto full = client.Post(base, "", "application/json");
  const auto alone = client.Post(base + "&spectrum_only=true", "", "application/json");
  const auto spelled_out = client.Post(base + "&spectrum_only=false", "", "application/json");
  expect("the full spectrum answers", full && full->status == 200, describe(full));
  expect("the spectrum alone answers", alone && alone->status == 200, describe(alone));
  expect("spectrum_only=false answers in full", spelled_out && full && spelled_out->body == full->body, describe(spelled_out));
  if (full && alone && full->status == 200 && alone->status == 200) {
    expect("the full answer keeps the log's analysis", json_value(full->body, "result") != "null", full->body.substr(0, 300));
    expect("the spectrum alone leaves it out", json_value(alone->body, "result") == "null", alone->body.substr(0, 300));
    const auto native = json_value(full->body, "native_result");
    expect("the same native spectrum", json_value(alone->body, "native_result") == native &&
                                           native.find("\"observations\"") != std::string::npos,
           json_value(alone->body, "native_result").substr(0, 300));
    expect("observations of the pattern", count(json_value(native, "observations"), "[") > 10, native.substr(0, 300));
    const auto counts = json_value(full->body, "source");
    expect("the same source counts", json_value(alone->body, "source") == counts &&
                                         json_value(counts, "case_count") == "150",
           counts + " vs " + json_value(alone->body, "source"));
    expect("the spectrum alone is smaller", alone->body.size() * 2 < full->body.size(),
           std::to_string(alone->body.size()) + " vs " + std::to_string(full->body.size()));
  }
  const auto refused = client.Post(base + "&spectrum_only=yes", "", "application/json");
  expect("spectrum_only=yes is refused", refused && refused->status == 400 &&
                                             refused->body.find("spectrum_only expects true or false") != std::string::npos,
         describe(refused));
  const auto batches = client.Post("/api/discover-timing?source_id=" + id + "&family=batches&batch_variant=log&spectrum_only=true",
                                   "", "application/json");
  expect("batches do not take spectrum_only", batches && batches->status == 400 &&
                                                  batches->body.find("spectrum_only") != std::string::npos,
         describe(batches));

  const auto top2 = mine({{"top_variants", "2"}});
  expect("top two variants", top2 && top2->status == 200 && json_value(top2->body, "trace_count") == std::to_string(expected_top(2, 0)),
         describe(top2) + " expected " + std::to_string(expected_top(2, 0)));
  const auto longer = mine({{"min_length", "5"}, {"top_variants", "1"}});
  expect("top variant of the longer cases", longer && longer->status == 200 &&
                                                json_value(longer->body, "trace_count") == std::to_string(expected_top(1, 5)),
         describe(longer) + " expected " + std::to_string(expected_top(1, 5)));
  const auto again = mine({{"top_variants", "2"}});
  expect("the same answer again", again && top2 && again->status == 200 &&
                                      json_value(again->body, "variants") == json_value(top2->body, "variants"),
         describe(again));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MH server checks passed\n";
  return 0;
}
