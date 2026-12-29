#undef NDEBUG
// Review PQ: what the page asks of a big log comes in parts.
//
// - The batches of the log: counted, some listed, more on request, all as CSV.
// - A log a tool made comes compressed where it is a download.
//
// Usage: minera_server_review_pq_tests <minera_server>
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
                                        {"timestamp_column", "When", "", ""}, {"resource_column", "Clerk", "", ""}});
}

std::string source_of(const httplib::Result& mined) {
  if (!mined) return "";
  const auto at = mined->body.find("\"source_id\":\"");
  return at == std::string::npos ? "" : mined->body.substr(at + 13, mined->body.find('"', at + 13) - at - 13);
}

// Four steps a case, the same four minutes in every case; the last names nobody.
std::string orders(int cases) {
  std::string text = "Order,Step,When,Clerk\n";
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 4; ++e)
      text += "k" + std::to_string(1000 + c) + "," + std::string(1, static_cast<char>('A' + (c * e) % 5)) + ",2024-02-10T1" + std::to_string(e) +
              ":00:00," + (e == 3 ? "" : "p" + std::to_string((c * 7 + e) % 11)) + "\n";
  return text;
}

std::size_t lines(const httplib::Result& result) {
  return result ? static_cast<std::size_t>(std::count(result->body.begin(), result->body.end(), '\n')) : 0;
}

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto has = [](const httplib::Result& result, const std::string& text) {
    return result && result->status == 200 && result->body.find(text) != std::string::npos;
  };
  const auto server = start(argv[1], {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  const auto id = source_of(mine(client, orders(300)));
  expect("a log opens", !id.empty(), id);
  const auto source = "source_id=" + id + "&include_source=true";

  // Every clerk does each step for many orders at the same minute.
  const auto route = "/api/batch-outline?source_id=" + id;
  const auto outline = client.Get(route);
  expect("the batches found", has(outline, "\"family\":\"BATCH_OUTLINE\"") && has(outline, "\"nobodys\":5,\"untimed\":0,\"outside\":0,"), describe(outline));
  const auto number = [](const httplib::Result& result, const std::string& name) {
    const auto at = result ? result->body.find("\"" + name + "\":") : std::string::npos;
    return at == std::string::npos ? -1.0 : std::strtod(result->body.c_str() + at + name.size() + 3, nullptr);
  };
  const auto events = number(outline, "event_count");
  expect("with their counts", number(outline, "batch_count") > 10 && events > 500, describe(outline));
  const auto more = client.Get(route + "&pair=0&skip=0&limit=5");
  expect("the batches of a pair", has(more, "\"batches\":[{\"start\":"), describe(more));
  const auto one = client.Get(route + "&pair=0&batch=0");
  expect("one batch whole", has(one, "\"batch\":{\"start\":"), describe(one));
  const auto file = client.Get(route + "&list=csv");
  expect("every event as CSV", has(file, "batch,activity,resource,case,time") && static_cast<double>(lines(file)) == events + 1, describe(file));
  const auto none = client.Get(route + "&from=0&to=1000");
  expect("none between other times", has(none, "\"batch_count\":0,") && number(none, "outside") == number(outline, "batch_count"), describe(none));
  for (const std::string wrong : {"&pair=99999", "&pair=0&batch=99999", "&limit=x", "&from=x", "&list=xml", "&other=1"}) {
    const auto refused = client.Get(route + wrong);
    expect("refused: " + wrong, refused && refused->status == 400, describe(refused));
  }
  const auto stale = client.Get("/api/batch-outline?source_id=99");
  expect("another log's batches", stale && stale->status == 409, describe(stale));

  // A made log as a download: compressed as it is written.
  for (const std::string made : {"/api/label-splitting?label_splitting_target_key=concept:name&source_id=" + id + "&include_source=true&output=log",
                                 "/api/log-util?variant=split_train_test&train_percentage=0.5&seed=1&source_id=" + id + "&include_source=true&output=training"}) {
    const auto plain = client.Post(made);
    const auto packed = client.Post(made + "&gzip=true");
    expect("a made log as text", has(plain, "<log") && plain->get_header_value("Content-Type") == "application/xml", describe(plain));
    expect("a made log compressed", packed && packed->status == 200 && packed->get_header_value("Content-Type") == "application/gzip" &&
           packed->body.compare(0, 2, "\x1f\x8b") == 0 && packed->body.size() * 4 < plain->body.size(), packed ? std::to_string(packed->body.size()) : "none");
    const auto both = client.Post(made + "&gzip=true&keep=true");
    expect("one of the two", both && both->status == 400, describe(both));
  }
  // So are the cases a query keeps.
  const auto kept = [&](const std::string& more) {
    return client.Post("/api/log-query/export?engine=sqlite&format=xes&source_id=" + id + more, "SELECT * FROM dataframe", "text/plain");
  };
  const auto plain = kept("");
  const auto packed = kept("&gzip=true");
  expect("a query's cases compressed", has(plain, "<log") && packed && packed->status == 200 && packed->body.compare(0, 2, "\x1f\x8b") == 0 &&
         packed->get_header_value("X-Minera-Event-Count") == "1200" && packed->body.size() * 4 < plain->body.size(), describe(plain));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PQ server: all checks passed\n";
  return 0;
}
