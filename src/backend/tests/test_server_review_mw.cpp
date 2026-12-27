#undef NDEBUG
// Round MW: big logs over the server.
//
// - keep_upload=true names the upload in X-Minera-Kept-Upload; a filter that
//   sends the name in place of the file answers as one that sends it, and 410
//   once another log is mined.
// - mine_ahead=true mines a log and keeps it aside: the open log stays the
//   open one, until mined_ahead=<its request> makes it so and answers as a
//   mine of the file does. A cancel, another mine or a log that fails leaves
//   410. A mine asked for while one runs ahead makes it stop.
// - The handovers between resources are written by columns where the app asks
//   for its compact lists; as rows otherwise.
//
// Usage: minera_server_review_mw_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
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

// `cases` orders of four events each, handled by forty people, in columns of a spreadsheet's names.
std::string orders(int cases, const char* last = "Ship") {
  std::string text = "Order,Step,When,Who\n";
  for (int i = 0; i < cases; ++i)
    for (int j = 0; j < 4; ++j)
      text += "o" + std::to_string(i) + "," + (j == 0 ? "Place" : j == 1 ? (i % 3 ? "Check" : "Pay") : j == 2 ? (i % 3 ? "Pay" : "Check") : last) +
              ",2024-02-0" + std::to_string(1 + j) + " 10:" + std::to_string(10 + i % 50) + ":00,p" + std::to_string((i * 7 + j * j * 5) % 40) + "\n";
  return text;
}

std::string request_id(int number) {
  const auto text = std::to_string(1000 + number);
  return "00000000-0000-4000-8000-00000000" + text;
}

// The answer without what names this one: the session and the server's run.
std::string plain(std::string body) {
  for (const std::string name : {"\"source_id\"", "\"run_id\""})
    for (std::size_t at = 0; (at = body.find(name, at)) != std::string::npos;) {
      const auto value = body.find('"', at + name.size());
      body.erase(at, body.find('"', value + 1) + 1 - at);
    }
  return body;
}

std::string field(const httplib::Result& result, const std::string& name) {
  if (!result) return {};
  const auto at = result->body.find("\"" + name + "\"");
  if (at == std::string::npos) return {};
  const auto begin = result->body.find('"', at + name.size() + 2) + 1;
  return result->body.substr(begin, result->body.find('"', begin) - begin);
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

  const auto items = [](const std::string& log, const std::vector<std::pair<std::string, std::string>>& fields) {
    Items form{{"log", log, "orders.csv", "text/csv"},
               {"case_column", "Order", "", ""},
               {"activity_column", "Step", "", ""},
               {"timestamp_column", "When", "", ""},
               {"resource_column", "Who", "", ""},
               {"include_traces", "false", "", ""}};
    for (const auto& [name, value] : fields) form.push_back({name, value, "", ""});
    return form;
  };
  const auto mine = [&](const std::string& log, const std::vector<std::pair<std::string, std::string>>& fields) {
    return client.Post("/api/mine", items(log, fields));
  };
  const auto take = [&](const std::string& ahead, const std::string& id) {
    return client.Post("/api/mine", Items{{"log", "", "orders.csv", "text/csv"}, {"mining_request_id", id, "", ""}, {"mined_ahead", ahead, "", ""}});
  };
  const auto open_source = [&](const std::string& source) {
    const auto held = client.Get("/api/active-source?rows=1&source_id=" + source);
    return held && held->status == 200;
  };
  const std::string log = orders(300), other = orders(200, "Send"), compact = "case_results_by_reference";

  // Handovers.
  {
    const auto rows = mine(log, {}), columns = mine(log, {{compact, "true"}});
    expect("handovers as rows", rows && rows->status == 200 && rows->body.find("\"handovers\": [{\"source\": ") != std::string::npos, describe(rows));
    expect("handovers by columns", columns && columns->status == 200 && columns->body.find("\"handovers\": {\"rows\": ") != std::string::npos, describe(columns));
  }

  // A kept upload.
  {
    const auto opened = mine(log, {{"keep_upload", "true"}});
    const auto name = opened ? opened->get_header_value("X-Minera-Kept-Upload") : std::string();
    expect("the upload is named", opened && opened->status == 200 && name.starts_with("kept-"), describe(opened));
    const auto by_name = mine("", {{"kept_upload", name}, {"top_variants", "1"}}), again = mine("", {{"kept_upload", name}, {"min_variant_frequency", "2"}});
    const auto sent = mine(log, {{"top_variants", "1"}});
    expect("a filter by name", by_name && by_name->status == 200 && sent && plain(by_name->body) == plain(sent->body), describe(by_name));
    expect("another one", again && again->status == 200, describe(again));
    const auto gone = mine("", {{"kept_upload", name}});
    expect("a name of a log mined over", gone && gone->status == 410, describe(gone));
    const auto unnamed = mine(log, {});
    expect("an upload nobody asked to keep", unnamed && !unnamed->has_header("X-Minera-Kept-Upload"), describe(unnamed));
    const auto refused = mine(log, {{"keep_upload", "yes"}});
    expect("keep_upload is true or false", refused && refused->status == 400, describe(refused));
  }

  // A log mined ahead.
  {
    const auto open = mine(other, {{"mining_request_id", request_id(1)}});
    const auto open_id = field(open, "source_id");
    expect("a log is open", open && open->status == 200 && open_source(open_id), describe(open));
    const auto ahead = mine(log, {{"mining_request_id", request_id(2)}, {"mine_ahead", "true"}, {"keep_upload", "true"}});
    expect("a log is mined ahead", ahead && ahead->status == 200 && ahead->body.find("MINED_AHEAD") != std::string::npos && ahead->body.size() < 200, describe(ahead));
    expect("the open log stays", open_source(open_id), "it was replaced");
    const auto taken = take(request_id(2), request_id(3));
    expect("it is taken with its name", taken && taken->status == 200 && taken->get_header_value("X-Minera-Kept-Upload").starts_with("kept-"), describe(taken));
    const auto taken_id = field(taken, "source_id");
    expect("and is the open log", open_source(taken_id) && !open_source(open_id), taken_id);
    const auto twice = take(request_id(2), request_id(4));
    expect("once", twice && twice->status == 410, describe(twice));
    const auto filtered = mine("", {{"kept_upload", taken->get_header_value("X-Minera-Kept-Upload")}, {"top_variants", "1"}});
    expect("a filter names its upload", filtered && filtered->status == 200, describe(filtered));
    const auto sent = mine(log, {});
    expect("the answer is a mine's", sent && taken && plain(sent->body) == plain(taken->body), describe(sent));
  }
  {
    // Taken, then canceled: the log open before is back.
    const auto open = mine(other, {{"mining_request_id", request_id(10)}});
    const auto open_id = field(open, "source_id");
    mine(log, {{"mining_request_id", request_id(11)}, {"mine_ahead", "true"}});
    const auto taken = take(request_id(11), request_id(12));
    expect("taken over an open log", taken && taken->status == 200, describe(taken));
    const auto canceled = client.Post("/api/cancel-mine?request_id=" + request_id(12));
    expect("a cancel hands the open log back", field(canceled, "active_source_id") == open_id && open_source(open_id), describe(canceled));
    // Canceled before it is taken: nothing changes.
    mine(log, {{"mining_request_id", request_id(13)}, {"mine_ahead", "true"}});
    const auto dropped = client.Post("/api/cancel-mine?request_id=" + request_id(13));
    expect("a log ahead is let go", dropped && dropped->body.find("\"canceled\":true") != std::string::npos && field(dropped, "active_source_id") == open_id, describe(dropped));
    const auto gone = take(request_id(13), request_id(14));
    expect("and gone", gone && gone->status == 410 && open_source(open_id), describe(gone));
    // Another mine lets it go too.
    mine(log, {{"mining_request_id", request_id(15)}, {"mine_ahead", "true"}});
    mine(other, {{"mining_request_id", request_id(16)}});
    const auto replaced = take(request_id(15), request_id(17));
    expect("another mine replaces it", replaced && replaced->status == 410, describe(replaced));
    // A log that cannot be read.
    const auto failed = client.Post("/api/mine", Items{{"log", log, "orders.csv", "text/csv"}, {"case_column", "Nothing", "", ""}, {"activity_column", "Step", "", ""},
                                                       {"timestamp_column", "When", "", ""}, {"mining_request_id", request_id(18), "", ""}, {"mine_ahead", "true", "", ""}});
    expect("a failure ahead is told", failed && failed->status == 400, describe(failed));
    const auto none = take(request_id(18), request_id(19));
    expect("and not kept", none && none->status == 410, describe(none));
    const auto unnamed = mine(log, {{"mine_ahead", "true"}});
    expect("a log ahead has a request", unnamed && unnamed->status == 400, describe(unnamed));
  }
  {
    // Asked for while it is still being mined, and stopped by another mine.
    const std::string big = orders(30000);
    httplib::Client second("127.0.0.1", port);
    second.set_read_timeout(120, 0);
    httplib::Result ahead;
    std::atomic<bool> done = false;
    std::thread mining;
    int next = 30;
    // Mines `big` ahead and gives its request once it is seen running. A busy machine may be done with it before it is
    // looked at (seen once on a macOS runner): then it is mined again.
    const auto seen_running = [&]() -> std::string {
      for (int attempt = 0; attempt < 10; ++attempt) {
        const auto id = request_id(next++);
        done = false;
        mining = std::thread([&, id] {
          ahead = second.Post("/api/mine", items(big, {{"mining_request_id", id}, {"mine_ahead", "true"}}));
          done = true;
        });
        while (!done) {
          const auto progress = client.Get("/api/mine-progress?request_id=" + id);
          if (progress && progress->body.find("\"request_matches\":true") != std::string::npos) return id;
          std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
        mining.join();
      }
      return {};
    };
    const auto first = seen_running();
    expect("it runs", !first.empty(), "no progress of it");
    if (!first.empty()) {
      const auto taken = take(first, request_id(next++));
      mining.join();
      expect("waited for", ahead && ahead->status == 200 && taken && taken->status == 200 && open_source(field(taken, "source_id")), describe(taken));
    }
    // The same for one that is done before the other mine is asked for.
    bool stopped = false;
    for (int attempt = 0; attempt < 5 && !stopped; ++attempt) {
      if (seen_running().empty()) break;
      auto mined = mine(log, {});
      const bool asked_to_wait = mined && mined->status == 503 && mined->body.find("\"canceling\":true") != std::string::npos;
      for (int i = 0; i < 400 && mined && mined->status == 503; ++i) {
        std::this_thread::sleep_for(std::chrono::milliseconds(50));
        mined = mine(log, {});
      }
      mining.join();
      stopped = asked_to_wait && mined && mined->status == 200 && ahead && ahead->status == 400;
    }
    expect("another mine stops it", stopped, describe(ahead));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  expect("the server stops", WIFEXITED(status) || WIFSIGNALED(status), std::to_string(status));
  if (g_failures) std::cerr << g_failures << " checks failed\n";
  return g_failures ? 1 : 0;
}
