#undef NDEBUG
// Review PN: the Transform view's everyday questions on the open log.
//
// - Waiting work: the busiest moment, another one, a page of cases, every wait
//   as CSV, also where times are whole minutes and tie.
// - A table's first rows with their number, and all of them as CSV.
// - Prefixes of every length as a log, and why it cannot be had.
// - The utility's own prefixes of more than 100,000 events go as a preview
//   that says so.
// - A question too large for the machine is refused on its helper threads, and
//   the log stays open.
//
// Usage: minera_server_review_pn_tests <minera_server>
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

}  // namespace

httplib::Result mine(httplib::Client& client, const std::string& text) {
  return client.Post("/api/mine", Items{{"log", text, "orders.csv", "text/csv"}, {"include_traces", "false", "", ""},
                                        {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""},
                                        {"timestamp_column", "When", "", ""}});
}

std::string source_of(const httplib::Result& mined) {
  if (!mined) return "";
  const auto at = mined->body.find("\"source_id\":\"");
  return at == std::string::npos ? "" : mined->body.substr(at + 13, mined->body.find('"', at + 13) - at - 13);
}

// `cases` cases of `steps` steps, a minute apart, all beginning at one time or
// each a hundred microseconds after the one before.
std::string orders(int cases, int steps, bool apart = false) {
  std::string text = "Order,Step,When,Clerk\n";
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < steps; ++e)
      text += "k" + std::to_string(c) + ",Step " + std::to_string(e) + ",2024-02-10T" + std::to_string(10 + e / 60) + ":" +
              std::to_string(100 + e % 60).substr(1) + ":00" + (apart ? "." + std::to_string(10000 + c).substr(1) + "00" : "") + "," + (c % 3 ? "Zoë" : "") + "\n";
  return text;
}

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto has = [](const httplib::Result& result, const std::string& text) {
    return result && result->status == 200 && result->body.find(text) != std::string::npos;
  };
  {
    const auto server = start(argv[1], {});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    expect("no log yet", client.Get("/api/waiting-work?source_id=1")->status == 409, "");
    const auto id = source_of(mine(client, orders(300, 11)));
    expect("a log opens", !id.empty(), id);
    const auto waits = "/api/waiting-work?source_id=" + id;
    const auto first = client.Get(waits);
    expect("the busiest moment", has(first, "\"wait_count\":3000,") && has(first, "\"cases\":300},\"moment\":1707559200.000000,\"case_count\":300,\"hand_off_count\":1,\"hand_offs\":[[\"Step 0\",\"Step 1\",300]],\"skip\":0,\"cases\":[[\"k0\",\"Step 0\",\"Step 1\",1707559200.000000,1707559260.000000]"),
           describe(first));
    const auto later = client.Get(waits + "&moment=1707559330.5&skip=299&limit=25");
    expect("another moment's last case", has(later, "\"case_count\":300") && has(later, "\"skip\":299,\"cases\":[[\"k99\",\"Step 2\",\"Step 3\",1707559320.000000,1707559380.000000]]"),
           describe(later));
    const auto rows = client.Get(waits + "&list=csv");
    expect("every wait", has(rows, "case,finished,waiting_for,since,until,wait_seconds\nk0,Step 0,Step 1,2024-02-10T10:00:00,2024-02-10T10:01:00,60\n") &&
           std::count(rows->body.begin(), rows->body.end(), '\n') == 3001, describe(rows));
    for (const std::string wrong : {"&moment=soon", "&skip=-1", "&limit=5000", "&list=xml", "&other=1"}) {
      const auto refused = client.Get(waits + wrong);
      expect("refused: " + wrong, refused && refused->status == 400, describe(refused));
    }
    expect("another log", client.Get("/api/waiting-work?source_id=999")->status == 409, "");

    const auto convert = "/api/log-convert?log_conversion_variant=to_data_frame&source_id=" + id + "&include_source=true&table_rows=";
    const auto table = client.Post(convert + "2");
    expect("a table's first rows", has(table, ",\"table_row_count\":3300}") && has(table, "Step 1") && !has(table, "Step 2"), describe(table));
    const auto file = client.Post(convert + "2&output=table");
    expect("the whole table", has(file, "Step,When,case:concept:name,Clerk\r\nStep 0,2024-02-10T10:00:00,k0,\r\n"), describe(file));
    expect("all its rows", file && std::count(file->body.begin(), file->body.end(), '\n') == 3301, "");
    for (const std::string wrong : {"20000", "x", "2&output=log"}) {
      const auto refused = client.Post(convert + wrong);
      expect("refused: table_rows=" + wrong, refused && refused->status == 400, describe(refused));
    }

    const auto util = "/api/log-util?source_id=" + id + "&include_source=true&variant=";
    const auto prefixes = client.Post(util + "every_prefix");
    expect("every prefix", has(prefixes, "\"case_count\":3300,\"event_count\":19800,") && has(prefixes, "k299 (first 11)") && has(prefixes, "<log"), describe(prefixes));
    const auto own = client.Post(util + "all_prefixes");
    expect("the utility's own prefixes", own && own->status == 200 && !has(own, "preview_case_count"), describe(own));
    expect("prefixes for the app alone", client.Post("/api/log-util?variant=every_prefix")->status == 400, "");

    const auto long_id = source_of(mine(client, orders(300, 110)));
    const auto long_util = "/api/log-util?source_id=" + long_id + "&include_source=true&variant=";
    const auto preview = client.Post(long_util + "every_prefix");
    expect("a preview of many prefixes", has(preview, "\"case_count\":33000,\"event_count\":1831500,") && has(preview, "\"preview_case_count\":200,\"xes\":null,\"xes_error\":null,\"xes_deferred\":true"), describe(preview));
    const auto shown = client.Post(long_util + "all_prefixes");
    expect("a preview of the utility's own", has(shown, "\"case_count\":66000,") && has(shown, "\"preview_case_count\":200") && shown->body.size() < 20'000'000, describe(shown));
    const auto longer_id = source_of(mine(client, orders(300, 130)));
    const auto longer_util = "/api/log-util?source_id=" + longer_id + "&include_source=true&variant=every_prefix";
    const auto beyond = client.Post(longer_util);
    expect("too many prefixes", has(beyond, "hold 2,554,500 events, more than the 2,000,000 a log made here can have") && !has(beyond, "xes_deferred"), describe(beyond));
    const auto none = client.Post(longer_util + "&output=log");
    expect("are not written", none && none->status == 400 && none->body.find("Give a prefix length") != std::string::npos, describe(none));
    stop(server);
  }
  {
    // A machine of 640 MiB lets a request have 480. The log is opened within
    // 370; its interval tree takes 1,040 on Linux, less on macOS.
    ::setenv("MINERA_WATCHED_MEMORY_MB", "640", 1);
    const auto server = start(argv[1], {});
    ::unsetenv("MINERA_WATCHED_MEMORY_MB");
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto id = source_of(mine(client, orders(3000, 120, true)));
    expect("a log opens on a small machine", !id.empty(), id);
    const auto refused = client.Get("/api/interval-tree?interval_activity_key=Step&interval_start_timestamp_key=When&interval_timestamp_key=When&source_id=" + id);
    expect("a large question is refused", refused && refused->status == 503 && refused->body.find("more memory") != std::string::npos, describe(refused));
    const auto waits = client.Get("/api/waiting-work?source_id=" + id);
    expect("and the log is still open", has(waits, "\"wait_count\":357000,"), describe(waits));
    stop(server);
  }
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PN server: all checks passed\n";
  return 0;
}
