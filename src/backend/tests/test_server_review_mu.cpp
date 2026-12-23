#undef NDEBUG
// Round MU: the analyses of object-centric logs of a real size over the server.
//
// - Features, statistics, descriptions and graphs of a log above 20,000 rows
//   answer their first rows and the sizes of their tables for
//   ?preview_rows=N; without it, and for a small log, they answer whole.
// - A simulated log comes with a model of counts for ?model_summary=true.
// - XML and SQLite may come gzip-compressed, as the app sends them over the
//   upload limit.
//
// Usage: minera_server_review_mu_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <iostream>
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

// `orders` orders of two events each, placed by ten customers.
std::string orders_log(int orders) {
  std::string events, objects;
  for (int i = 0; i < 10; ++i) objects += "{\"id\":\"c" + std::to_string(i) + "\",\"type\":\"customer\"},";
  for (int i = 0; i < orders; ++i) {
    const auto id = std::to_string(i);
    objects += std::string(i ? "," : "") + "{\"id\":\"o" + id + "\",\"type\":\"order\"}";
    const auto event = [&](const char* step, const char* day) {
      return "{\"id\":\"" + (step + id) + "\",\"type\":\"" + step + "\",\"time\":\"2024-01-" + day + "T00:" + std::to_string(10 + i / 60 % 50) + ":" +
             std::to_string(10 + i % 50) + "Z\",\"relationships\":[{\"objectId\":\"o" + id + "\",\"qualifier\":\"\"},{\"objectId\":\"c" +
             std::to_string(i % 10) + "\",\"qualifier\":\"\"}]}";
    };
    events += (i ? "," : "") + event("place", "01") + "," + event("ship", "02");
  }
  return "{\"ocelVersion\":\"2.0\",\"objectTypes\":[{\"name\":\"customer\",\"attributes\":[]},{\"name\":\"order\",\"attributes\":[]}],\"eventTypes\":[{\"name\":"
         "\"place\",\"attributes\":[]},{\"name\":\"ship\",\"attributes\":[]}],\"objects\":[" + objects + "],\"events\":[" + events + "]}";
}

bool has(const httplib::Result& result, const std::string& text) { return result && result->status == 200 && result->body.find(text) != std::string::npos; }

// `text` as a gzip file of stored blocks, which needs no library.
std::string gzip_stored(const std::string& text) {
  std::string out{"\x1f\x8b\x08\0\0\0\0\0\0\x03", 10};
  const auto number = [&](std::uint32_t value, int bytes) {
    for (int i = 0; i < bytes; ++i) out += static_cast<char>(value >> (8 * i) & 0xff);
  };
  for (std::size_t from = 0; from < text.size(); from += 65535) {
    const auto size = static_cast<std::uint32_t>(std::min<std::size_t>(65535, text.size() - from));
    out += static_cast<char>(from + size == text.size());
    number(size, 2);
    number(~size, 2);
    out.append(text, from, size);
  }
  std::uint32_t crc = 0xffffffffu;
  for (const unsigned char byte : text) {
    crc ^= byte;
    for (int bit = 0; bit < 8; ++bit) crc = crc & 1 ? crc >> 1 ^ 0xedb88320u : crc >> 1;
  }
  number(~crc, 4);
  number(static_cast<std::uint32_t>(text.size()), 4);
  return out;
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

  const auto post = [&](const std::string& path, const std::string& log, const char* name = "orders.json") {
    return client.Post("/api/ocel/" + path, httplib::MultipartFormDataItems{{"log", log, name, "application/octet-stream"}});
  };
  const auto large = orders_log(16000), small = orders_log(20);

  // Every analysis: its first rows, the sizes of its tables, and what a row past them holds.
  const struct {
    std::string path, preview, beyond;
  } analyses[] = {
      {"features?variant=events", "\"rows\":50,\"counts\":{\"matrix\":32000}", "ship7000"},
      {"features?variant=events_objects", "\"rows\":50,\"counts\":{\"matrix\":64000}", "ship7000"},
      {"statistics?variant=objects_ot_count", "\"rows\":50,\"counts\":{\"statistics\":64000}", "ship7000"},
      {"statistics?variant=activity_associations", "\"rows\":50,\"counts\":{\"statistics\":64000}", "ship7000"},
      {"statistics?variant=object_type_activity_associations", "\"rows\":50,\"counts\":{\"statistics\":64000}", "ship7000"},
      {"statistics?variant=edge_associations", "\"counts\":{\"statistics\":4},\"list_sizes\":[[\"customer\",\"place\",\"place\",", "ship7000"},
      {"description?variant=variant1", "\"rows\":50,\"counts\":{\"events\":32000,\"objects\":16010}", "o7000"},
      {"description?variant=variant2", "\"rows\":50,\"counts\":{\"events\":32000,\"objects\":16010}", "o7000"},
      {"graph?variant=object_interaction_graph", "\"rows\":50,\"counts\":{\"nodes\":16010,\"edges\":16000}", "o7000"},
      {"event-object-graph?include_df=true", "\"rows\":50,\"counts\":{\"nodes\":48010,\"edges\":", "ship7000"},
  };
  for (const auto& analysis : analyses) {
    const auto first = post(analysis.path + "&preview_rows=50", large);
    expect("the first rows of " + analysis.path, has(first, "\"preview\":{") && has(first, analysis.preview) && !has(first, analysis.beyond) &&
                                                     first->body.size() < 60'000, describe(first) + (first ? first->body.substr(first->body.size() - 200) : ""));
    const auto whole = post(analysis.path, large);
    expect("the whole of " + analysis.path, has(whole, analysis.beyond) && !has(whole, "\"preview\""), describe(whole));
    const auto asked = post(analysis.path + "&preview_rows=5", small), complete = post(analysis.path, small);
    expect("a small log whole in " + analysis.path, asked && complete && asked->status == 200 && asked->body == complete->body, describe(asked));
    const auto many = post(analysis.path + "&preview_rows=10001", small);
    expect("at most 10,000 rows of " + analysis.path, many && many->status == 400, describe(many));
  }

  {
    const std::string playout = "playout?variant=extensive&max_states=2000&include_model=true";
    const auto whole = post(playout, small), counts = post(playout + "&model_summary=true", small);
    expect("a simulated log with its model", has(whole, "\"model\":{") && has(whole, "ship19") && !has(whole, "\"summary\":true"), describe(whole));
    expect("a simulated log with a model of counts", has(counts, "\"model\":{") && has(counts, "\"summary\":true") && !has(counts, "ship19"), describe(counts));
  }

  for (const std::string format : {"xml_standard", "sqlite"}) {
    const auto route = format == "sqlite" ? std::string("sqlite?") : "io?format=" + format + "&";
    const auto exported = post(route + "mode=export", small);
    expect("export to " + format, exported && exported->status == 200, describe(exported));
    if (!exported) continue;
    const auto packed = gzip_stored(exported->body);
    const auto plain = post(route + "mode=import&open_source_only=true", exported->body, "orders");
    const auto compressed = post(route + "mode=import&open_source_only=true", packed, "orders.gz");
    expect("the log from compressed " + format, plain && compressed && compressed->status == 200 && compressed->body == plain->body, describe(compressed));
    const auto cut = post(route + "mode=import&open_source_only=true", packed.substr(0, packed.size() / 2), "orders.gz");
    expect("cut compressed " + format + " is told", cut && cut->status == 400, describe(cut));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
