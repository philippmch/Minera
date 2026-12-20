#undef NDEBUG
// Review LU: the Query page on the session's table.
//
// The SQLite table is loaded on the first query and kept with the session:
// later queries answer from it, a filter (a new session) and another log get
// their own table, and the source preview's first rows come without building
// the whole views. Each answer is checked against what the log holds.
//
// Usage: minera_server_review_lu_tests <minera_server>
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



// Two logs: `cases` cases of 3 to 5 events, activities A..E.
std::string csv(int cases, const std::string& prefix) {
  std::string text = "case,activity,time,amount\n";
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 3 + c % 3; ++e)
      text += prefix + std::to_string(c) + "," + std::string(1, static_cast<char>('A' + (c + e) % 5)) +
              ",2024-01-0" + std::to_string(1 + e) + " 1" + std::to_string(c % 10) + ":00:00," +
              (e % 2 ? std::to_string(c + e) : std::string()) + "\n";
  return text;
}

int events(int cases) {
  int total = 0;
  for (int c = 0; c < cases; ++c) total += 3 + c % 3;
  return total;
}

std::string source_id(httplib::Client& client) {
  const auto schema = client.Get("/api/log-query/schema");
  if (!schema || schema->status != 200) return "";
  const auto at = schema->body.find("\"source_id\":");
  const auto open = schema->body.find('"', at + 12);
  return schema->body.substr(open + 1, schema->body.find('"', open + 1) - open - 1);
}

httplib::Result open(httplib::Client& client, const std::string& text, const Items& extra = {}) {
  Items items = {{"log", text, "log.csv", "text/csv"},
                 {"include_traces", "false", "", ""},
                 {"case_column", "case", "", ""},
                 {"activity_column", "activity", "", ""},
                 {"timestamp_column", "time", "", ""}};
  items.insert(items.end(), extra.begin(), extra.end());
  return client.Post("/api/mine", items);
}

httplib::Result query(httplib::Client& client, const std::string& source, const std::string& sql) {
  return client.Post("/api/log-query?engine=sqlite&limit=1000&source_id=" + source, sql, "text/plain");
}

bool has(const httplib::Result& result, const std::string& text) {
  return result && result->status == 200 && result->body.find(text) != std::string::npos;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto server = start(argv[1], {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  const std::string count = "SELECT COUNT(*) AS n FROM \"dataframe\"";

  expect("open the first log", open(client, csv(60, "a")).operator bool(), "no response");
  const auto first = source_id(client);
  const auto counted = query(client, first, count);
  expect("the first query counts the first log's events", has(counted, "[[" + std::to_string(events(60)) + "]]"),
         describe(counted));
  const auto again = query(client, first, "SELECT \"case\" FROM \"dataframe\" WHERE __minera_event_index = 4");
  expect("a later query reads the same table", has(again, "[[\"a1\"]]"), describe(again));
  const auto refused = query(client, first, "DELETE FROM \"dataframe\"");
  expect("a write is refused", refused && refused->status == 400, describe(refused));
  const auto after = query(client, first, count);
  expect("the table is whole after a refused write", has(after, "[[" + std::to_string(events(60)) + "]]"),
         describe(after));
  const auto wrong = query(client, "999", count);
  expect("another source's id is refused", wrong && wrong->status == 400, describe(wrong));

  // A filter is a new session with its own table (the cases of length 3).
  const auto filtered = open(client, csv(60, "a"), {{"min_length", "3", "", ""}, {"max_length", "3", "", ""}});
  expect("filter the first log", filtered && filtered->status == 200, describe(filtered));
  const auto narrowed = source_id(client);
  expect("the filtered log has its own source", narrowed != first, narrowed);
  const auto kept = query(client, narrowed, count);
  expect("the filtered table holds the kept events", has(kept, "[[60]]"), describe(kept));
  const auto lengths = query(client, narrowed,
                             "SELECT MAX(n) FROM (SELECT COUNT(*) AS n FROM \"dataframe\" GROUP BY \"case\")");
  expect("each kept case has three events", has(lengths, "[[3]]"), describe(lengths));
  const auto preview = client.Get("/api/active-source?rows=5&source_id=" + narrowed);
  expect("the filtered preview answers", preview && preview->status == 200 &&
                                             preview->body.find("\"detail\":\"preview\"") != std::string::npos,
         describe(preview));
  expect("the preview counts the filtered table's rows",
         preview && preview->body.find("\"stream_events\":60") != std::string::npos, describe(preview));
  const auto exported = client.Post("/api/log-query/export?engine=sqlite&mode=events&format=json&source_id=" + narrowed,
                                    "SELECT __minera_event_index FROM \"dataframe\" WHERE __minera_event_index < 9",
                                    "text/plain");
  expect("an export selects from the filtered table",
         exported && exported->status == 200 && exported->get_header_value("X-Minera-Event-Count") == "9",
         describe(exported));

  // A model import copies the session and shares its table.
  const std::string pnml = "<?xml version=\"1.0\"?><pnml><net id=\"n\" type=\"http://www.pnml.org/version-2009/grammar/pnmlcoremodel\"><page id=\"p\">"
      "<place id=\"i\"><initialMarking><text>1</text></initialMarking></place><place id=\"o\"/>"
      "<transition id=\"t\"><name><text>A</text></name></transition>"
      "<arc id=\"a1\" source=\"i\" target=\"t\"/><arc id=\"a2\" source=\"t\" target=\"o\"/></page>"
      "<finalmarkings><marking><place idref=\"o\"><text>1</text></place></marking></finalmarkings></net></pnml>";
  const auto imported = client.Post("/api/check-model?source_id=" + narrowed, pnml, "application/xml");
  expect("import a model", imported && imported->status == 200, describe(imported));
  const auto same = query(client, source_id(client), count);
  expect("the table after a model import", has(same, "[[60]]"), describe(same));

  // Another log gets its own table.
  expect("open a second log", open(client, csv(25, "b")).operator bool(), "no response");
  const auto second = source_id(client);
  const auto recounted = query(client, second, count);
  expect("the second log's table", has(recounted, "[[" + std::to_string(events(25)) + "]]"), describe(recounted));
  const auto named = query(client, second, "SELECT \"case\" FROM \"dataframe\" LIMIT 1");
  expect("the second log's cases", has(named, "[[\"b0\"]]"), describe(named));
  const auto stale = query(client, first, count);
  expect("the first log's id is refused after another opened", stale && stale->status == 400, describe(stale));

  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_server_review_lu_tests: all passed\n";
  return 0;
}
