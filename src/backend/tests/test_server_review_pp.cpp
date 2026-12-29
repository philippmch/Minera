#undef NDEBUG
// Review PP: long answers about a big log.
//
// - Links between events come counted, with the first of them, and whole as CSV.
// - Groups of cases come with a letter for each case and their ids as lines.
// - An attribute network cut short keeps its busiest links.
//
// Usage: minera_server_review_pp_tests <minera_server>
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

std::string orders(int cases) {
  std::string text = "Order,Step,When,Clerk\n";
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 4; ++e)
      text += "k" + std::to_string(1000 + c) + "," + std::string(1, static_cast<char>('A' + (c * e) % 5)) + ",2024-02-10T1" + std::to_string(e) +
              ":00:00,p" + std::to_string((c * 7 + e) % 11) + "\n";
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

  const auto links = "/api/link-analysis?link_analysis_keep_first_occurrence=true&" + source;
  const auto whole = client.Post(links);
  expect("every link", has(whole, "\"links\":[") && !has(whole, "\"counted\""), describe(whole));
  const auto some = client.Post(links + "&rows=5");
  expect("the first links and how many", has(some, "\"counted\":{\"links\":900,\"linked_events\":1200,\"cases\":300,\"across_cases\":0,\"pairs\":[{\"source\":\"") &&
         some->body.size() < whole->body.size() / 10, describe(some));
  const auto few = client.Post(links + "&rows=900");
  expect("all of them where they are not more", few && whole && few->body == whole->body, describe(few));
  const auto file = client.Post(links + "&rows=5&output=csv");
  expect("all links as CSV", lines(file) == 901 && has(file, "source_index,source_case_id,source_activity,source_timestamp,source_value,target_index,"), describe(file));
  const auto bound = client.Post(links + "&rows=5&link_analysis_max_links=899");
  expect("a maximum that is asked for holds", bound && bound->status == 400 && bound->body.find("max_links") != std::string::npos, describe(bound));
  expect("more than a million by default", client.Post(links + "&rows=5&link_analysis_max_links=900")->status == 200, "");
  for (const std::string wrong : {"&rows=0", "&output=xml"}) {
    const auto refused = client.Post(links + wrong);
    expect("refused: " + wrong, refused && refused->status == 400, describe(refused));
  }

  const auto groups = "/api/profile-clustering?profile_cluster_count=3&include_cases=true&source_id=" + id;
  const auto records = client.Post(groups);
  expect("groups with their cases", has(records, "\"cases\":[{\"index\":0,\"case_id\":\"k1000\",\"event_count\":4}"), describe(records));
  const auto packed = client.Post(groups + "&packed=true");
  expect("groups packed", has(packed, "\"group_letters\":\"") && has(packed, "\"case_ids\":\"k1000\\nk1001\\n") && has(packed, "\"event_counts\":[4,4,") &&
         !has(packed, "\"labels\"") && packed->body.size() * 2 < records->body.size(), describe(packed));
  const auto letters = packed ? packed->body.substr(packed->body.find("\"group_letters\":\"") + 17) : "";
  expect("a letter a case", letters.find('"') == 300, letters.substr(0, 310));

  const auto network = "/api/network-analysis?network_analysis_source_node_attribute=Clerk&network_analysis_target_node_attribute=Clerk&network_analysis_max_rows=3&" + source;
  const auto first = client.Post(network);
  expect("the first links by name", has(first, "output safety bound applied"), describe(first));
  const auto busiest = client.Post(network + "&busiest=true");
  expect("the busiest links", has(busiest, "the 3 busiest of "), describe(busiest));
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PP server: all checks passed\n";
  return 0;
}
