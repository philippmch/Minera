#undef NDEBUG
// Review MN: a group's cases open without being sent back.
//
// - POST /api/clustering/export with keep=true answers the same XES as
//   without it and names the file the server keeps (X-Minera-Kept-Upload).
// - /api/mine with kept_upload=<that name> and an empty "log" part mines what
//   sending the file mines, and so does a re-mine with a filter.
// - A name the server no longer has, or never gave, is answered 410, and the
//   open log stays.
// - POST /api/log-query/export keeps the cases a query finds the same way
//   (review NX).
// - With rows=true a table's cases come as the rows of that table (review OD):
//   opened with the table's columns they are the cases the XES holds, a
//   renamed step under its new name.
//
// Usage: minera_server_review_mn_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdlib>
#include <iostream>
#include <set>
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

// 60 cases over a few days, two people, some steps left out.
std::string csv() {
  const std::vector<std::string> steps = {"Register", "Check", "Decide", "Notify"};
  std::string text = "case_id,activity,timestamp,resource\n";
  for (int c = 0; c < 60; ++c)
    for (int e = 0; e < 4; ++e) {
      if (e == 1 + c % 7) continue;
      const int day = 1 + c / 20 + e, minute = c % 20 * 3;
      text += "k" + std::to_string(c) + "," + steps[static_cast<std::size_t>(e)] + ",2024-03-0" + std::to_string(day) +
              " 09:" + (minute < 10 ? "0" : "") + std::to_string(minute) + ":00," + (c % 3 ? "Ann" : "Bob") + "\n";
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

using Fields = std::vector<std::pair<std::string, std::string>>;

httplib::Result mine(httplib::Client& client, const std::string& content, const std::string& name, const Fields& fields) {
  httplib::MultipartFormDataItems items = {{"log", content, name, "application/octet-stream"}};
  for (const auto& [key, value] : fields) items.push_back({key, value, "", ""});
  return client.Post("/api/mine", items);
}

// The parts of an analysis two mines of one log share.
void expect_same_analysis(const std::string& label, const httplib::Result& kept, const httplib::Result& sent) {
  expect(label + " answers", kept && kept->status == 200, describe(kept));
  expect(label + " (sent) answers", sent && sent->status == 200, describe(sent));
  if (!kept || !sent) return;
  for (const std::string key : {"dataset", "trace_count", "event_count", "activities", "edges", "conformance", "performance",
                                "transition_system", "minimum_self_distances", "traces"})
    expect(label + " same " + key, json_value(kept->body, key) == json_value(sent->body, key) &&
                                       !json_value(kept->body, key).empty(),
           json_value(kept->body, key).substr(0, 300));
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto server = start(argv[1], {});
  {
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(60);
    const Fields columns = {{"case_column", "case_id"}, {"activity_column", "activity"}, {"timestamp_column", "timestamp"},
                            {"resource_column", "resource"}};
    const auto opened = mine(client, csv(), "steps.csv", columns);
    expect("the log opens", opened && opened->status == 200, describe(opened));
    // `keep` empty: the export as before.
    const auto group = [&](const std::string& keep) {
      const auto source = json_value(client.Get("/api/log-query/schema")->body, "source_id");
      const auto id = source.find('"') == std::string::npos ? source : source.substr(1, source.size() - 2);
      const auto clusters = client.Post("/api/profile-clustering?profile_variant=sklearn_profiles&profile_cluster_count=2"
                                        "&include_cases=true&source_id=" + id);
      expect("the cases are grouped", clusters && clusters->status == 200, describe(clusters));
      auto analysis = json_value(clusters->body, "analysis_id");
      if (analysis.starts_with('"')) analysis = analysis.substr(1, analysis.size() - 2);
      return client.Post("/api/clustering/export?analysis_id=" + analysis + "&source_id=" + id + "&selection=c/0&format=xes" +
                         keep);
    };
    const auto plain = group(""), kept = group("&keep=true");
    expect("a group is exported", plain && plain->status == 200 && plain->body.find("<trace>") != std::string::npos,
           describe(plain));
    expect("kept, it is the same file", kept && plain && kept->status == 200 && kept->body == plain->body, describe(kept));
    expect("only a kept file is named", plain && !plain->has_header("X-Minera-Kept-Upload"), describe(plain));
    const auto name = kept ? kept->get_header_value("X-Minera-Kept-Upload") : std::string();
    expect("a kept file is named", !name.empty(), describe(kept));

    const Fields named = {{"kept_upload", name}};
    const auto by_name = mine(client, "", "group 1.xes", named);
    // A re-mine names it again: the open log answers for its bytes.
    const Fields filter = {{"keep_activities", "Register,Decide"}};
    auto named_filter = named;
    named_filter.insert(named_filter.end(), filter.begin(), filter.end());
    const auto filtered = mine(client, "", "group 1.xes", named_filter);
    const auto unfiltered = mine(client, "", "group 1.xes", named);

    const auto unknown = mine(client, "", "group 1.xes", {{"kept_upload", "kept-0"}});
    expect("a name never given is gone", unknown && unknown->status == 410 && unknown->body.find("error") != std::string::npos,
           describe(unknown));
    const auto still = client.Get("/api/log-query/schema");
    expect("the open log stays", still && still->status == 200, describe(still));

    expect_same_analysis("opened by name", by_name, mine(client, kept->body, "group 1.xes", {}));
    expect_same_analysis("filtered by name", filtered, mine(client, kept->body, "group 1.xes", filter));
    expect_same_analysis("opened by name again", unfiltered, by_name);
    const auto after = mine(client, "", "group 1.xes", named);
    expect("after another log it is gone", after && after->status == 410, describe(after));

    // Round NX: the cases a query finds are kept and opened the same way.
    const auto reopened = mine(client, csv(), "steps.csv", columns);
    expect("the log opens again", reopened && reopened->status == 200, describe(reopened));
    const auto queried = [&](const std::string& keep) {
      const auto source = json_value(client.Get("/api/log-query/schema")->body, "source_id");
      const auto id = source.find('"') == std::string::npos ? source : source.substr(1, source.size() - 2);
      return client.Post("/api/log-query/export?engine=sqlite&mode=cases&format=xes&source_id=" + id + keep,
                         "SELECT * FROM dataframe WHERE activity = 'Notify'", "text/plain");
    };
    const auto query_plain = queried(""), query_kept = queried("&keep=true");
    expect("a query's cases are exported", query_plain && query_plain->status == 200 &&
                                               query_plain->body.find("<trace>") != std::string::npos,
           describe(query_plain));
    expect("a query's cases kept are the same file",
           query_kept && query_plain && query_kept->status == 200 && query_kept->body == query_plain->body, describe(query_kept));
    expect("only a query's kept file is named", query_plain && !query_plain->has_header("X-Minera-Kept-Upload"),
           describe(query_plain));
    const auto query_name = query_kept ? query_kept->get_header_value("X-Minera-Kept-Upload") : std::string();
    expect("a query's kept file is named", !query_name.empty(), describe(query_kept));
    const auto query_opened = mine(client, "", "query.xes", {{"kept_upload", query_name}});
    // Round OD: the same cases as the rows of the table.
    const auto table = mine(client, csv(), "steps.csv", columns);
    expect("the log opens once more", table && table->status == 200, describe(table));
    const auto as_rows = queried("&keep=true&rows=true");
    std::string expected = "case_id,activity,timestamp,resource\n";
    {
      const auto text = csv();
      std::vector<std::string> lines;
      for (std::size_t at = 0; at < text.size();) {
        const auto end = text.find('\n', at);
        lines.push_back(text.substr(at, end - at));
        at = end + 1;
      }
      std::set<std::string> cases;
      for (const auto& line : lines)
        if (line.find(",Notify,") != std::string::npos) cases.insert(line.substr(0, line.find(',')));
      for (std::size_t i = 1; i < lines.size(); ++i)
        if (cases.contains(lines[i].substr(0, lines[i].find(',')))) expected += lines[i] + "\n";
    }
    expect("a table's cases are its rows", as_rows && as_rows->status == 200 && as_rows->body == expected &&
                                               as_rows->get_header_value("Content-Type").starts_with("text/csv"),
           describe(as_rows));
    expect("as many as in the XES", as_rows && query_kept &&
               as_rows->get_header_value("X-Minera-Case-Count") == query_kept->get_header_value("X-Minera-Case-Count") &&
               as_rows->get_header_value("X-Minera-Event-Count") == query_kept->get_header_value("X-Minera-Event-Count"),
           describe(as_rows));
    auto rows_named = columns;
    rows_named.emplace_back("kept_upload", as_rows ? as_rows->get_header_value("X-Minera-Kept-Upload") : std::string());
    const auto rows_opened = mine(client, "", "query.csv", rows_named);
    expect_same_analysis("a table's rows by name", rows_opened, mine(client, expected, "query.csv", columns));
    auto renamed = columns;
    renamed.emplace_back("rename_activities_json", R"([["Check","Look"]])");
    const auto other_names = mine(client, csv(), "steps.csv", renamed);
    expect("a step is renamed", other_names && other_names->status == 200, describe(other_names));
    const auto renamed_rows = queried("&keep=true&rows=true");
    auto new_names = expected;
    for (std::size_t at = 0; (at = new_names.find(",Check,", at)) != std::string::npos;) new_names.replace(at, 7, ",Look,");
    expect("renamed steps have their new names", renamed_rows && renamed_rows->status == 200 && renamed_rows->body == new_names,
           describe(renamed_rows));
    expect_same_analysis("a query's cases by name", query_opened, mine(client, query_kept ? query_kept->body : "", "query.xes", {}));
  }
  stop(server);
  if (g_failures) return 1;
  std::cout << "minera_server_review_mn_tests: all checks passed\n";
}
