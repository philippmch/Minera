#undef NDEBUG
// Round MT: object-centric logs of a real size over the server.
//
// - Discovery answers counts for ?summary=true (graph and net), and refuses
//   it for the other models.
// - A log posted again is answered as it was, also after another one.
// - Filters, splits and enrichments of a log above 20,000 rows answer their
//   first rows for ?preview_rows=N and one whole result for ?output=K; a
//   small log is answered whole.
// - An XML or SQLite import answers just the log to open for
//   ?open_source_only=true.
// - A log may come gzip-compressed, as the app sends one over the upload limit.
//
// Usage: minera_server_review_mt_tests <minera_server>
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

// The value of the last member `key` of a JSON object.
std::string last_member(const httplib::Result& result, const std::string& key) {
  if (!result || result->status != 200) return {};
  const auto at = result->body.rfind("\"" + key + "\":");
  if (at == std::string::npos) return {};
  const auto from = at + key.size() + 3;
  return result->body.substr(from, result->body.size() - from - 1);
}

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
  const auto large = orders_log(8000), small = orders_log(20);
  expect("the log is kept by the server", large.size() > (1u << 20), std::to_string(large.size()));

  {
    const auto graph = post("discover?variant=ocdfg", large), counts = post("discover?variant=ocdfg&summary=true", large);
    expect("the graph as counts", has(counts, "\"summary\":true") && has(counts, "\"event_couples\":8000") && counts->body.size() < 10'000, describe(counts));
    expect("the graph itself keeps its ids", has(graph, "ship7999") && !has(graph, "\"summary\":true"), describe(graph));
    const auto net = post("discover?variant=ocpn&summary=true", large);
    expect("the net with counts", has(net, "\"summary\":true") && !has(net, "ship7999"), describe(net));
    const auto other = post("discover?variant=otg&summary=true", large);
    expect("no counts of other models", other && other->status == 400, describe(other));
    // Another log in between, and the same one again.
    const auto another = post("discover?variant=ocdfg&summary=true", orders_log(7999));
    expect("another log is read", has(another, "\"event_couples\":7999"), describe(another));
    const auto again = post("discover?variant=ocdfg&summary=true", large);
    expect("the first log again", again && counts && again->body == counts->body, describe(again));
    // A log over the upload limit comes compressed.
    const auto packed = gzip_stored(large);
    const auto inflated = post("discover?variant=ocdfg&summary=true", packed, "orders.json.gz");
    expect("the log compressed", inflated && counts && inflated->status == 200 && inflated->body == counts->body, describe(inflated));
    const auto cut = post("discover?variant=ocdfg&summary=true", packed.substr(0, packed.size() / 2), "orders.json.gz");
    expect("a cut compressed log is told", cut && cut->status == 400, describe(cut));
  }

  {
    const std::string filter = "filter?variant=object_types&types=order&level=1";
    const auto whole = post(filter + "&include_open_source=true", large);
    const auto first = post(filter + "&include_open_source=true&preview_rows=50", large);
    expect("the first rows of a filtered log", has(first, "\"preview\":{\"rows\":50,\"outputs\":[{\"events\":16000,") && !has(first, "\"open_log\"") &&
                                                   has(first, "place0") && !has(first, "place900") && first->body.size() < 60'000, describe(first));
    const auto one = post(filter + "&output=0", large);
    expect("the whole filtered log", one && one->status == 200 && one->body == last_member(whole, "open_log"), describe(one));
    const auto none = post(filter + "&output=1", large);
    expect("a filter has one result", none && none->status == 400, describe(none));
    const auto many = post(filter + "&preview_rows=10001", large);
    expect("at most 10,000 rows", many && many->status == 400, describe(many));
    const auto complete = post(filter + "&include_open_source=true", small), asked = post(filter + "&include_open_source=true&preview_rows=5", small);
    expect("a small log comes whole", asked && complete && asked->status == 200 && asked->body == complete->body, describe(asked));
  }

  {
    const std::string split = "split?variant=ancestors_descendants&object_type=order";
    const auto parts = post(split + "&include_open_source=true&preview_rows=500", large);
    expect("the first parts around orders", has(parts, "\"candidate_count\":8000,\"returned_count\":100,\"truncated\":true") && !has(parts, "\"open_logs\""),
           describe(parts));
    const auto most = post(split + "&max_objects=3&preview_rows=500", large);
    expect("as many parts as asked for", has(most, "\"returned_count\":3,"), describe(most));
    const auto third = post(split + "&output=2", large);
    const auto three = post(split + "&max_objects=3&include_open_source=true", large);
    expect("one part whole", third && three && third->status == 200 && third->body.size() > 1000 &&
                                 three->body.find(third->body) != std::string::npos, describe(third));
    const auto beyond = post(split + "&output=8000", large);
    expect("no part past the last", beyond && beyond->status == 400, describe(beyond));
    const auto components = post("split?variant=connected_components&preview_rows=500", large);
    expect("the parts that share no event", has(components, "\"candidate_count\":10,\"returned_count\":10,\"truncated\":false") &&
                                                has(components, "{\"events\":1600,\"objects\":801,\"relations\":3200,"), describe(components));
  }

  {
    const std::string enrich = "enrich?graphs=object_descendants_graph";
    const auto whole = post(enrich + "&include_open_source=true", large);
    const auto first = post(enrich + "&include_open_source=true&preview_rows=50", large);
    expect("the first rows of an enriched log", has(first, "\"outputs\":[{\"events\":16000,\"objects\":8010,") && !has(first, "\"open_log\""), describe(first));
    const auto one = post(enrich + "&output=0", large);
    expect("the whole enriched log", one && one->status == 200 && one->body == last_member(whole, "open_log"), describe(one));
  }

  for (const std::string format : {"xml_standard", "sqlite"}) {
    const auto route = format == "sqlite" ? std::string("sqlite?") : "io?format=" + format + "&";
    const auto exported = post(route + "mode=export", small);
    expect("export to " + format, exported && exported->status == 200, describe(exported));
    if (!exported) continue;
    const auto both = post(route + "mode=import&include_open_source=true", exported->body, "orders");
    const auto just = post(route + "mode=import&open_source_only=true", exported->body, "orders");
    expect("just the log to open from " + format, just && just->status == 200 && just->body.size() > 1000 && just->body == last_member(both, "open_log"),
           describe(just));
  }
  const auto failed = post("sqlite?mode=import&open_source_only=true", "not a database", "orders.sqlite");
  expect("a broken database is told", failed && failed->status == 400, describe(failed));

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
