#undef NDEBUG
// Round LM-C36 on how large answers travel:
// - a body of 1 MiB or more goes as it is to a client on this machine even
//   when it accepts gzip (the app's cases of a million events: gzip cost
//   0.6 s on the server and more in the browser, for nothing on loopback);
//   smaller bodies are gzipped as before;
// - a client behind a reverse proxy (X-Forwarded-For, Forwarded, Via) still
//   gets gzip: the cases and the mining body deflated in parts on several
//   threads from 8 MiB, a held body (the XES download) likewise, each one
//   gzip member that inflates to the identity body;
// - a Range request stays identity.
//
// Usage: minera_server_review_lmc36_tests <minera_server>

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
  std::string type, encoding, body;
};

Answer get(httplib::Client& client, const std::string& path, const httplib::Headers& headers = {}) {
  const auto result = client.Get(path, headers);
  if (!result) return {};
  return {result->status, result->get_header_value("Content-Type"), result->get_header_value("Content-Encoding"), result->body};
}

// `cases` cases of 8 events with a note on each.
std::string log_csv(int cases) {
  std::string csv = "case_id,activity,timestamp,resource,note\n";
  for (int k = 0; k < cases; ++k)
    for (int e = 0; e < 8; ++e)
      csv += "C" + std::to_string(k) + ",Step " + std::to_string((k + e) % 11) + ",2023-0" + std::to_string(1 + e) + "-1" +
             std::to_string(k % 10) + "T10:0" + std::to_string(e) + ":00,user" + std::to_string((k * 7 + e) % 13) +
             ",note " + std::to_string(k * 31 % 997) + "\n";
  return csv;
}

// The run id of the last mine's trace summary.
std::string run_id_of(const std::string& body) {
  const auto at = body.find("\"run_id\"");
  if (at == std::string::npos) return {};
  const auto open = body.find('"', body.find(':', at) + 1);
  return body.substr(open + 1, body.find('"', open + 1) - open - 1);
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
  client.set_decompress(false);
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
  const httplib::Headers gzip = {{"Accept-Encoding", "gzip, deflate, br"}};
  const httplib::Headers proxied = {{"Accept-Encoding", "gzip, deflate, br"}, {"X-Forwarded-For", "203.0.113.7"}};
  const httplib::Headers via = {{"Accept-Encoding", "gzip"}, {"Via", "1.1 proxy"}};
#if defined(MINERA_TEST_HAS_ZLIB)
  int members = 0;
#endif

  // A small log: its cases (under 1 MiB) are gzipped for a local client as before.
  {
    httplib::MultipartFormDataItems items = {{"include_traces", "false", "", ""}, {"log", log_csv(20), "small.csv", "text/csv"}};
    const auto mined = client.Post("/api/mine", items);
    check(mined && mined->status == 200, "the small log opens");
    const auto path = "/api/traces?source_id=1&shape=compact&run_id=" + run_id_of(mined ? mined->body : "");
    const auto plain = get(client, path), zipped = get(client, path, gzip);
    check(plain.status == 200 && plain.encoding.empty() && plain.body.size() < (1u << 20), "small cases plain: " + std::to_string(plain.status));
    check(zipped.status == 200 && zipped.encoding == "gzip", "small cases gzipped for a local client: " + zipped.encoding);
#if defined(MINERA_TEST_HAS_ZLIB)
    check(inflate_gzip(zipped.body, members) == plain.body && members == 1, "small cases inflate to the plain body");
#endif
  }

  // A bigger log: compact cases over 1 MiB, full ones over 8 MiB.
  httplib::MultipartFormDataItems items = {{"include_traces", "false", "", ""}, {"log", log_csv(5000), "big.csv", "text/csv"}};
  const auto mined = client.Post("/api/mine", items);
  check(mined && mined->status == 200, "the big log opens");
  const auto run = run_id_of(mined ? mined->body : "");
  for (const std::string shape : {"&shape=compact", ""}) {
    const auto path = "/api/traces?source_id=2&run_id=" + run + shape;
    const auto plain = get(client, path);
    const auto local = get(client, path, gzip);
    check(plain.status == 200 && plain.body.size() >= (1u << 20), "big cases" + shape + ": " + std::to_string(plain.status) + " " + std::to_string(plain.body.size()));
    check(local.status == 200 && local.encoding.empty() && local.body == plain.body,
          "big cases" + shape + " go as they are to a local client that accepts gzip: " + local.encoding);
    for (const auto* headers : {&proxied, &via}) {
      const auto far = get(client, path, *headers);
      check(far.status == 200 && far.encoding == "gzip" && far.body.size() * 4 < plain.body.size(),
            "big cases" + shape + " gzipped behind a proxy: " + far.encoding + " " + std::to_string(far.body.size()));
#if defined(MINERA_TEST_HAS_ZLIB)
      check(inflate_gzip(far.body, members) == plain.body && members == 1, "big cases" + shape + " inflate to the plain body, one member");
#endif
    }
    if (shape.empty()) check(plain.body.size() >= (8u << 20), "the full cases are 8 MiB or more: " + std::to_string(plain.body.size()));
  }
  // A Range request behind a proxy stays an identity slice.
  {
    httplib::Headers ranged = proxied;
    ranged.emplace("Range", "bytes=0-99");
    const auto slice = get(client, "/api/traces?source_id=2&run_id=" + run, ranged);
    const auto plain = get(client, "/api/traces?source_id=2&run_id=" + run);
    check(slice.status == 206 && slice.encoding.empty() && slice.body == plain.body.substr(0, 100), "a range stays identity: " + std::to_string(slice.status));
  }

  // A held body (the plain XES download): as it is for a local client, gzipped behind a proxy.
  {
    const auto plain = get(client, "/api/xes");
    const auto local = get(client, "/api/xes", gzip);
    const auto far = get(client, "/api/xes", proxied);
    check(plain.status == 200 && plain.type == "application/xml" && plain.body.size() >= (8u << 20), "plain XES: " + std::to_string(plain.body.size()));
    check(local.status == 200 && local.encoding.empty() && local.body == plain.body, "local XES as it is: " + local.encoding);
    check(far.status == 200 && far.encoding == "gzip" && far.body.size() * 4 < plain.body.size(), "proxied XES gzipped: " + far.encoding);
#if defined(MINERA_TEST_HAS_ZLIB)
    check(inflate_gzip(far.body, members) == plain.body && members == 1, "proxied XES inflates to the plain document");
#endif
    // The compressed download is not compressed again.
    const auto gz = get(client, "/api/xes?xes_compress=true&xes_compress_fast=true", proxied);
    check(gz.status == 200 && gz.type == "application/gzip" && gz.encoding.empty(), "the .xes.gz download keeps its bytes: " + gz.encoding);
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C36 tests passed\n";
  return 0;
}
