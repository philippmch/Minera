#undef NDEBUG
// Round LM-C44 on the app's "Rename or merge resources" (POST /api/mine with
// rename_resources_json): "huber" and "Huber " named "Huber" are one person
// in the answer's resources and handovers, the resource filters match the
// new name, and the XES download writes it. Old and new name pairs only; a
// name listed twice is refused.
//
// Usage: minera_server_review_lmc44_tests <minera_server>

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

std::string mine(httplib::Client& client, const std::string& csv,
                 const std::vector<std::pair<std::string, std::string>>& fields) {
  httplib::MultipartFormDataItems items = {{"include_traces", "false", "", ""}};
  for (const auto& [name, value] : fields) items.push_back({name, value, "", ""});
  items.push_back({"log", csv, "steps.csv", "text/csv"});
  const auto result = client.Post("/api/mine", items);
  if (!result) return "no answer";
  return std::to_string(result->status) + " " + result->body;
}

struct Answer {
  int status = -1;
  std::string body;
};

Answer get(httplib::Client& client, const std::string& path) {
  const auto result = client.Get(path);
  if (!result) return {};
  return {result->status, result->body};
}

bool has(const std::string& text, const std::string& part) { return text.find(part) != std::string::npos; }

std::size_t occurrences(const std::string& text, const std::string& part) {
  std::size_t count = 0;
  for (auto at = text.find(part); at != std::string::npos; at = text.find(part, at + part.size())) ++count;
  return count;
}

bool cases(const std::string& answer, int count) {
  return answer.rfind("200 ", 0) == 0 &&
         answer.find("\"trace_count\": " + std::to_string(count) + ",") != std::string::npos;
}

const char* const kCsv =
    "case_id;activity;timestamp;resource\n"
    "P1;Aufnahme;2024-03-23 10:00:00;Huber\n"
    "P1;Prüfung;2024-03-23 11:00:00;huber\n"
    "P1;Freigabe;2024-03-24 09:00:00;Meier\n"
    "P2;Aufnahme;2024-03-23 10:00:00;Huber \n"
    "P2;Prüfung;2024-03-23 12:00:00;\n"
    "P2;Freigabe;2024-03-25 09:00:00;Meier\n"
    "P3;Aufnahme;2024-03-23 10:00:00;Schmid\n"
    "P3;Versand;2024-03-23 15:00:00;Schmid\n";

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

  const std::vector<std::pair<std::string, std::string>> columns = {
      {"delimiter", ";"}, {"case_column", "case_id"}, {"activity_column", "activity"}, {"timestamp_column", "timestamp"},
      {"resource_column", "resource"}};
  auto with = [&](std::vector<std::pair<std::string, std::string>> more) {
    auto all = columns;
    all.insert(all.end(), more.begin(), more.end());
    return all;
  };
  const std::string renames = R"([["huber","Huber"],["Huber ","Huber"]])";

  const auto plain = mine(client, kCsv, columns);
  // The CSV reader trims "Huber " to "Huber"; "huber" stays someone else.
  check(cases(plain, 3) && has(plain, "\"name\": \"huber\", \"event_count\": 1") && has(plain, "\"name\": \"Huber\", \"event_count\": 2"),
        "the log as written: " + plain.substr(0, 300));

  const auto merged = mine(client, kCsv, with({{"rename_resources_json", renames}}));
  check(cases(merged, 3), "renaming keeps every case: " + merged.substr(0, 300));
  check(!has(merged, "\"name\": \"huber\"") && !has(merged, "\"name\": \"Huber \""), "no old name is left in the resources: " + merged.substr(0, 600));
  check(has(merged, "\"name\": \"Huber\", \"event_count\": 3"), "Huber counts the three spellings' events together");
  // The XES download of the renamed log writes the new name.
  const auto xes = get(client, "/api/xes?xes_keep_offsets=true&xes_standard_roles=true");
  check(xes.status == 200 && !has(xes.body, "\"huber\"") && !has(xes.body, "\"Huber \"") &&
            occurrences(xes.body, "<string key=\"org:resource\" value=\"Huber\"/>") == 3,
        "the XES download writes the new name: " + std::to_string(xes.status) + " " + xes.body.substr(0, 600));

  // The new name is what the resource filters match.
  const auto kept = mine(client, kCsv, with({{"rename_resources_json", renames}, {"keep_resources_json", R"(["Huber"])"}}));
  check(cases(kept, 2) && has(kept, "\"name\": \"Huber\", \"event_count\": 3"), "keeping Huber keeps every spelling: " + kept.substr(0, 600));
  const auto dropped = mine(client, kCsv, with({{"rename_resources_json", renames}, {"remove_resources_json", R"(["Huber"])"}}));
  check(cases(dropped, 3) && !has(dropped, "\"name\": \"Huber\"") && !has(dropped, "\"name\": \"huber\""), "dropping Huber drops every spelling: " + dropped.substr(0, 600));
  // Steps and resources renamed together.
  const auto both = mine(client, kCsv, with({{"rename_resources_json", renames}, {"rename_activities_json", R"([["Prüfung","Check"]])"}}));
  check(has(both, "\"name\": \"Check\", \"count\": 2") && has(both, "\"name\": \"Huber\", \"event_count\": 3"), "both renames: " + both.substr(0, 900));

  for (const auto& [bad, why] : std::vector<std::pair<std::string, std::string>>{
           {R"([["huber","Huber"],["huber","Meier"]])", "a name listed twice"},
           {R"([["huber"]])", "a pair of one"},
           {R"([["huber",""]])", "an empty new name"},
           {R"({"huber":"Huber"})", "an object"}}) {
    const auto answer = mine(client, kCsv, with({{"rename_resources_json", bad}}));
    check(answer.rfind("400 ", 0) == 0 && has(answer, "rename_resources_json"), why + " is refused: " + answer.substr(0, 300));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C44 tests passed\n";
  return 0;
}
