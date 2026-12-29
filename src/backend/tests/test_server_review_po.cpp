#undef NDEBUG
// Review PO: tables and logs the Transform view makes of a big log.
//
// - A feature table and prediction targets come with the rows of their first
//   cases and how many there are, and whole as CSV.
// - A log split by label, a training part and cut cases open as the rows of
//   the table they came from, where the XES of a big one is refused.
//
// Usage: minera_server_review_po_tests <minera_server>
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

// Every case is one of five ways; "Check" stands in two surroundings, so it is split.
std::string orders(int cases) {
  const char* ways[5][4] = {{"Create", "Check", "Pay", "Close"}, {"Create", "Check", "Ship", "Close"}, {"Appeal", "Review", "Check", "Collect"},
                            {"Appeal", "Review", "Check", "Refund"}, {"Create", "Send, notify", "Pay", "Close"}};
  std::string text = "Order,Step,When,Clerk\n";
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 4; ++e) {
      const std::string step = ways[c % 5][e];
      text += "k" + std::to_string(1000 + c) + "," + (step.find(',') == std::string::npos ? step : '"' + step + '"') + ",2024-02-10T1" + std::to_string(e) +
              ":00:00," + (c % 3 ? "Zoë" : "") + "\n";
    }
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
  const auto text = orders(300);
  const auto id = source_of(mine(client, text));
  expect("a log opens", !id.empty(), id);
  const auto source = "source_id=" + id + "&include_source=true";

  const auto targets = "/api/transform-target?target_variant=next_activity&target_activity_key=concept%3Aname&target_timestamp_key=time%3Atimestamp&" + source;
  const auto whole = client.Post(targets);
  expect("targets", has(whole, "\"trace_count\":300") && !has(whole, "\"shown\""), describe(whole));
  const auto first = client.Post(targets + "&rows=10");
  expect("the first cases' targets", has(first, "\"shown\":{\"case_count\":300,\"event_count\":1200,\"empty_case_count\":0,\"row_count\":1200}") &&
         has(first, "\"k1001\"") && !has(first, "\"k1003\""), describe(first));
  const auto file = client.Post(targets + "&output=csv");
  expect("all targets as CSV", has(file, "source_case_position,source_case_id,event_position,row_kind,") && lines(file) == 1201, describe(file));

  const auto features = "/api/log-to-features?features_variant=trace_based&features_activity_key=concept%3Aname&features_timestamp_key=time%3Atimestamp&features_resource_key=Clerk&" + source;
  const auto some = client.Post(features + "&rows=7");
  expect("the first cases' features", has(some, "\"case_count\":300,") && has(some, "\"row_count\":300}") && has(some, "\"k1006\"") && !has(some, "\"k1007\""), describe(some));
  const auto table = client.Post(features + "&output=csv");
  expect("all features as CSV", lines(table) == 301 && has(table, "\n299,k1299,"), describe(table));
  for (const std::string wrong : {"&rows=0", "&rows=x", "&output=xml"}) {
    const auto refused = client.Post(features + wrong);
    expect("refused: " + wrong, refused && refused->status == 400, describe(refused));
  }
  expect("rows for the app alone", client.Post("/api/transform-target?target_variant=next_activity&rows=10")->status == 400, "");

  const auto labels = "/api/label-splitting?label_splitting_variant=contextual&label_splitting_activity_key=concept%3Aname&label_splitting_target_key=concept%3Aname&" + source;
  const auto split = client.Post(labels);
  expect("labels are split", has(split, "Check_"), describe(split));
  const auto xes = client.Post(labels + "&output=log&keep=true");
  expect("as XES", has(xes, "<log") && xes->has_header("X-Minera-Kept-Upload"), describe(xes));
  const auto rows = client.Post(labels + "&output=log&keep=true&table=true");
  expect("as rows of the table", has(rows, "Order,Step,When,Clerk\nk1000,") && rows->get_header_value("Content-Type").starts_with("text/csv") &&
         rows->has_header("X-Minera-Kept-Upload") && lines(rows) == 1201 && has(rows, "Check_1,2024-02-10T11:00:00,") && has(rows, ",Zoë\n"), describe(rows));
  // Both are the same log.
  const auto as_rows = client.Post("/api/mine", Items{{"kept_upload", rows->get_header_value("X-Minera-Kept-Upload"), "", ""}, {"log", "", "orders.csv", "text/csv"},
                                                      {"include_traces", "false", "", ""}, {"case_column", "Order", "", ""}, {"activity_column", "Step", "", ""},
                                                      {"timestamp_column", "When", "", ""}});
  expect("the rows open", has(as_rows, "Check_0") && has(as_rows, "Check_1"), describe(as_rows));

  const auto again = source_of(mine(client, text));
  const auto util = "/api/log-util?source_id=" + again + "&include_source=true&keep=true&table=true&variant=";
  const auto training = client.Post(util + "split_train_test&train_percentage=0.8&seed=3&output=training");
  const auto testing = client.Post(util + "split_train_test&train_percentage=0.8&seed=3&output=testing");
  expect("both parts as rows", has(training, "Order,Step,When,Clerk\n") && has(testing, "Order,Step,When,Clerk\n") && lines(training) > lines(testing) &&
         lines(training) + lines(testing) == 1202, describe(training));
  const auto cut = client.Post(util + "fixed_prefixes&prefix_length=2&output=log");
  expect("cut cases as rows", has(cut, "k1004,\"Send, notify\",") && lines(cut) == 601 && !has(cut, "Close"), describe(cut));
  // Prefixes of every length are cases the table does not have.
  const auto prefixes = client.Post(util + "every_prefix&output=log");
  expect("new cases as XES", has(prefixes, "<log") && has(prefixes, "k1000 (first 1)"), describe(prefixes));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PO server: all checks passed\n";
  return 0;
}
