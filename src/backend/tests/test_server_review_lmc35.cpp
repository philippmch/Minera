#undef NDEBUG
// Round LM-C35 on the app's XES download (GET /api/xes):
// - a log of 131,072 events or more is written on several threads, a round of
//   traces at a time, the parts joined in trace order: every trace reads as it
//   does in a small log written in one pass, and a text XML cannot carry
//   still answers the same error;
// - xes_compress_fast=true (with xes_compress=true) compresses in parts on
//   several threads at zlib's default level: one gzip member that inflates to
//   the plain document byte for byte; without xes_compress it is refused.
//
// Usage: minera_server_review_lmc35_tests <minera_server>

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
#include <vector>

#include "httplib.h"

#if defined(MINERA_TEST_HAS_ZLIB)
#include <zlib.h>
#endif

extern char** environ;

namespace {

int g_failures = 0;

void check(bool condition, const std::string& what) {
  if (condition) return;
  ++g_failures;
  std::cerr << "FAIL: " << what << '\n';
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

int mine(httplib::Client& client, const std::string& csv, const std::string& name) {
  httplib::MultipartFormDataItems items = {{"include_traces", "false", "", ""}, {"log", csv, name, "text/csv"}};
  const auto result = client.Post("/api/mine", items);
  return result ? result->status : -1;
}

struct Answer {
  int status = -1;
  std::string type, body;
};

Answer get(httplib::Client& client, const std::string& path) {
  const auto result = client.Get(path);
  if (!result) return {};
  return {result->status, result->get_header_value("Content-Type"), result->body};
}

// A row's cells, quoted as a CSV writer quotes them.
std::string row(const std::vector<std::string>& cells) {
  std::string line;
  for (std::size_t i = 0; i < cells.size(); ++i) {
    if (i) line += ',';
    line += '"';
    for (const char c : cells[i]) line += c == '"' ? std::string("\"\"") : std::string(1, c);
    line += '"';
  }
  return line + "\n";
}

// `cases` cases of 8 events; case k follows template k % 8 (its texts carry
// quotes, ampersands, angle brackets, tabs, line breaks and non-ASCII), named
// "K<k>". With `bad` >= 0, that case's first note holds U+0001.
std::string log_csv(int cases, int bad = -1) {
  const std::vector<std::string> activities = {"Créer “ordre”", "Check & approve", "A<B>", "Tab\there",
                                               "Line\nbreak", "It's", "日本語", "plain"};
  const std::vector<std::string> notes = {"", "a\r\nb", "x\"y", "€ 5", "Zoë", "<sys>", "&amp;", "ok"};
  std::string csv = "case_id,activity,timestamp,resource,note\n";
  for (int k = 0; k < cases; ++k) {
    const int t = k % 8;
    for (int e = 0; e < 8; ++e) {
      const auto note = k == bad && e == 0 ? std::string("bad\x01text") : notes[(t + e) % 8];
      csv += row({"K" + std::to_string(k), activities[(t + e) % 8],
                  "2023-0" + std::to_string(1 + e) + "-1" + std::to_string(t) + "T10:0" + std::to_string(e) + ":00+01:00",
                  e % 2 ? "Zoë" : "O'Brien", note});
    }
  }
  return csv;
}

// The document's traces by case name; `head` is the text before the first trace.
std::map<std::string, std::string> traces_of(const std::string& xes, std::string& head, bool& ends) {
  std::map<std::string, std::string> traces;
  auto at = xes.find("  <trace>\n");
  head = xes.substr(0, at);
  while (at != std::string::npos) {
    const auto end = xes.find("  </trace>\n", at);
    if (end == std::string::npos) break;
    const auto text = xes.substr(at, end + 11 - at);
    const auto key = text.find("key=\"concept:name\" value=\"K");
    const auto name = key == std::string::npos ? std::string() : text.substr(key + 26, text.find('"', key + 26) - key - 26);
    traces[name] = text;
    at = xes.find("  <trace>\n", end);
    if (at == std::string::npos) ends = xes.compare(end + 11, std::string::npos, "</log>\n") == 0;
  }
  return traces;
}

#if defined(MINERA_TEST_HAS_ZLIB)
// The members of a gzip body inflated, or "?" when zlib refuses it.
std::string inflate_gzip(const std::string& bytes, int& members) {
  std::string out;
  std::size_t offset = 0;
  members = 0;
  while (offset < bytes.size()) {
    z_stream stream{};
    if (inflateInit2(&stream, 15 + 16) != Z_OK) return "?";
    stream.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(bytes.data() + offset));
    stream.avail_in = static_cast<uInt>(bytes.size() - offset);
    char buffer[1 << 16];
    int status = Z_OK;
    while (status == Z_OK) {
      stream.next_out = reinterpret_cast<Bytef*>(buffer);
      stream.avail_out = sizeof buffer;
      status = inflate(&stream, Z_NO_FLUSH);
      out.append(buffer, sizeof buffer - stream.avail_out);
    }
    offset = bytes.size() - stream.avail_in;
    inflateEnd(&stream);
    if (status != Z_STREAM_END) return "?";
    ++members;
  }
  return out;
}
#endif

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
  client.set_read_timeout(300, 0);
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
  const std::string app = "/api/xes?xes_keep_offsets=true&xes_standard_roles=true";

  // A small log (one pass) and a big one (on several threads).
  check(mine(client, log_csv(8), "small.csv") == 200, "the small log opens");
  const auto small = get(client, app);
  check(small.status == 200 && small.type == "application/xml", "small download " + std::to_string(small.status));
  std::string small_head, big_head;
  bool small_ends = false, big_ends = false;
  const auto small_traces = traces_of(small.body, small_head, small_ends);
  check(small_traces.size() == 8 && small_ends, "small log: 8 traces, then </log>");
  check(small.body.find("Zo\xc3\xab") != std::string::npos && small.body.find("&#10;") != std::string::npos &&
            small.body.find("Check &amp; approve") != std::string::npos && small.body.find("A&lt;B&gt;") != std::string::npos,
        "texts escaped and non-ASCII kept");

  const int cases = 20000;  // 160,000 events
  check(mine(client, log_csv(cases), "big.csv") == 200, "the big log opens");
  const auto big = get(client, app);
  check(big.status == 200 && big.type == "application/xml", "big download " + std::to_string(big.status));
  const auto big_traces = traces_of(big.body, big_head, big_ends);
  check(big_traces.size() == static_cast<std::size_t>(cases) && big_ends, "big log: every trace, then </log>: " + std::to_string(big_traces.size()));
  check(big_head == small_head, "the same log header");
  // Every trace as the small log's trace of its template, named by its own case.
  int differing = 0;
  for (int k = 0; k < cases; ++k) {
    const auto name = "K" + std::to_string(k), model_name = "K" + std::to_string(k % 8);
    const auto found = big_traces.find(name);
    auto expected = small_traces.at(model_name);
    expected.replace(expected.find("value=\"" + model_name + "\""), model_name.size() + 8, "value=\"" + name + "\"");
    if (found == big_traces.end() || found->second != expected) ++differing;
  }
  check(differing == 0, std::to_string(differing) + " traces differ from the one-pass text");
  // Trace order: the log's (cases sorted by their id's text, as pm4py's CSV read sorts them) is kept across
  // the parts: "K0", "K1", "K10000", "K19999", "K9999".
  {
    std::vector<std::size_t> starts;
    for (int k : {0, 1, 10000, 19999, 9999}) starts.push_back(big.body.find("value=\"K" + std::to_string(k) + "\"/>"));
    bool ordered = true;
    for (std::size_t i = 1; i < starts.size(); ++i) ordered = ordered && starts[i - 1] < starts[i] && starts[i] != std::string::npos;
    check(ordered, "traces in the log's order");
  }

  // Fast gzip: one member, the same document inside.
  const auto fast = get(client, app + "&xes_compress=true&xes_compress_fast=true");
  check(fast.status == 200 && fast.type == "application/gzip", "fast gzip download " + std::to_string(fast.status) + " " + fast.type);
  check(fast.body.size() > 18 && fast.body.compare(0, 3, "\x1f\x8b\x08") == 0 && fast.body.size() * 10 < big.body.size(),
        "a gzip member, a tenth of the size or less: " + std::to_string(fast.body.size()));
#if defined(MINERA_TEST_HAS_ZLIB)
  int members = 0;
  const auto inflated = inflate_gzip(fast.body, members);
  check(members == 1 && inflated == big.body, "the fast gzip inflates to the plain document");
  // Python's level 9 is unchanged (the reference's bytes) and holds the same document.
  const auto slow = get(client, app + "&xes_compress=true");
  check(slow.status == 200 && inflate_gzip(slow.body, members) == big.body, "level 9 holds the same document");
#endif
  const auto lone = get(client, app + "&xes_compress_fast=true");
  check(lone.status == 400 && lone.body.find("xes_compress_fast needs xes_compress=true") != std::string::npos,
        "fast without compress refused: " + lone.body);
  const auto unknown = get(client, app + "&xes_compress=true&xes_compress_fast=maybe");
  check(unknown.status == 400, "a value besides true/false refused: " + unknown.body);

  // Text XML cannot carry: the same error from a big log as from a small one, plain or compressed.
  check(mine(client, log_csv(8, 3), "bad-small.csv") == 200, "the small log with U+0001 opens");
  const auto bad_small = get(client, app);
  check(bad_small.status == 400 && bad_small.body.find("U+0001") != std::string::npos, "small: " + bad_small.body);
  check(mine(client, log_csv(cases, cases - 5), "bad-big.csv") == 200, "the big log with U+0001 opens");
  const auto bad_big = get(client, app);
  check(bad_big.status == 400 && bad_big.body == bad_small.body, "big: " + bad_big.body);
  const auto bad_fast = get(client, app + "&xes_compress=true&xes_compress_fast=true");
  check(bad_fast.status == 400 && bad_fast.body == bad_small.body, "fast gzip: " + bad_fast.body);

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C35 tests passed\n";
  return 0;
}
