#undef NDEBUG
// Round LM-C45 on the app's value merges (POST /api/mine with
// rename_values_json, [column, old value, new value] triples): "nord" and
// "NORD" in Region named "Nord" are one value in the answer's cases, the
// attribute and case filters match the new value, and the XES download
// writes it. Also the Resources view's Keep / Leave out: the cases a
// resource worked on, by the attribute filter on org:resource, kept and
// left out side by side on a CSV whose resource column has its own name.
//
// Usage: minera_server_review_lmc45_tests <minera_server>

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
  httplib::MultipartFormDataItems items = {{"include_traces", "true", "", ""}};
  for (const auto& [name, value] : fields) items.push_back({name, value, "", ""});
  items.push_back({"log", csv, "orders.csv", "text/csv"});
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
    "Auftrag;Schritt;Zeit;Bearbeiter;Region\n"
    "P1;Aufnahme;2024-03-23 10:00:00;Huber;Nord\n"
    "P1;Prüfung;2024-03-23 11:00:00;Kaya;nord\n"
    "P2;Aufnahme;2024-03-23 10:00:00;Kaya;NORD\n"
    "P2;Prüfung;2024-03-23 12:00:00;Kaya;NORD\n"
    "P3;Aufnahme;2024-03-23 10:00:00;Huber;Süd\n"
    "P3;Versand;2024-03-23 15:00:00;Meier;Sued\n"
    "P4;Aufnahme;2024-03-24 10:00:00;Meier;\n";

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
      {"delimiter", ";"}, {"case_column", "Auftrag"}, {"activity_column", "Schritt"}, {"timestamp_column", "Zeit"},
      {"resource_column", "Bearbeiter"}};
  auto with = [&](std::vector<std::pair<std::string, std::string>> more) {
    auto all = columns;
    all.insert(all.end(), more.begin(), more.end());
    return all;
  };
  const std::string renames = R"([["Region","nord","Nord"],["Region","NORD","Nord"],["Region","Sued","Süd"]])";

  const auto plain = mine(client, kCsv, columns);
  check(cases(plain, 4) && occurrences(plain, "\"Region\": \"NORD\"") == 2 && occurrences(plain, "\"Region\": \"nord\"") == 1,
        "the log as written: " + plain.substr(0, 300));

  const auto merged = mine(client, kCsv, with({{"rename_values_json", renames}}));
  check(cases(merged, 4), "renaming keeps every case: " + merged.substr(0, 300));
  check(!has(merged, "\"Region\": \"nord\"") && !has(merged, "\"Region\": \"NORD\"") && !has(merged, "\"Region\": \"Sued\""),
        "no old value is left: " + merged.substr(0, 600));
  check(occurrences(merged, "\"Region\": \"Nord\"") == 4 && occurrences(merged, "\"Region\": \"Süd\"") == 2, "the new values in every cell");
  // The XES download of the renamed log writes the new value.
  const auto xes = get(client, "/api/xes?xes_keep_offsets=true&xes_standard_roles=true");
  check(xes.status == 200 && !has(xes.body, "value=\"nord\"") && !has(xes.body, "value=\"NORD\"") &&
            occurrences(xes.body, "<string key=\"Region\" value=\"Nord\"/>") == 4,
        "the XES download writes the new value: " + std::to_string(xes.status) + " " + xes.body.substr(0, 600));

  // The new value is what the attribute filters match.
  const auto kept = mine(client, kCsv, with({{"rename_values_json", renames}, {"attribute_key", "Region"}, {"attribute_mode", "traces"},
                                        {"keep_attribute_values_json", R"(["Nord"])"}}));
  check(cases(kept, 2), "keeping Nord keeps the cases of every spelling: " + kept.substr(0, 300));
  const auto left = mine(client, kCsv, with({{"rename_values_json", renames}, {"attribute_key", "Region"}, {"attribute_mode", "traces"},
                                        {"remove_attribute_values_json", R"(["Süd"])"}}));
  check(cases(left, 3), "leaving out Süd leaves out Sued's case too: " + left.substr(0, 300));
  // Steps, resources and values together.
  const auto all = mine(client, kCsv, with({{"rename_values_json", renames}, {"rename_activities_json", R"([["Prüfung","Check"]])"},
                                       {"rename_resources_json", R"([["Meier","Huber"]])"}}));
  check(has(all, "\"name\": \"Check\", \"count\": 2") && has(all, "\"name\": \"Huber\", \"event_count\": 4") &&
            occurrences(all, "\"Region\": \"Nord\"") == 4,
        "every rename: " + all.substr(0, 900));

  // The Resources view's Keep / Leave out: the cases a resource worked on (the resource column is "Bearbeiter").
  const auto huber = mine(client, kCsv, with({{"attribute_key", "org:resource"}, {"attribute_mode", "traces"}, {"keep_attribute_values_json", R"(["Huber"])"}}));
  check(cases(huber, 2) && has(huber, "\"case_id\": \"P1\"") && has(huber, "\"case_id\": \"P3\""), "the cases Huber worked on: " + huber.substr(0, 300));
  const auto notKaya = mine(client, kCsv, with({{"attribute_key", "org:resource"}, {"attribute_mode", "traces"}, {"keep_attribute_values_json", R"(["Huber"])"},
                                           {"remove_attribute_values_json", R"(["Kaya"])"}}));
  check(cases(notKaya, 1) && has(notKaya, "\"case_id\": \"P3\""), "Huber's cases without Kaya: " + notKaya.substr(0, 300));
  const auto merged_people = mine(client, kCsv, with({{"rename_resources_json", R"([["Meier","Huber"]])"}, {"attribute_key", "org:resource"},
                                                 {"attribute_mode", "traces"}, {"keep_attribute_values_json", R"(["Huber"])"}}));
  check(cases(merged_people, 3), "the cases of a merged resource: " + merged_people.substr(0, 300));

  for (const auto& [bad, why] : std::vector<std::pair<std::string, std::string>>{
           {R"([["Region","nord","Nord"],["Region","nord","Süd"]])", "a value listed twice"},
           {R"([["Region","nord"]])", "a pair"},
           {R"([["Region","nord",""]])", "an empty new value"},
           {R"([["","nord","Nord"]])", "no column"},
           {R"({"nord":"Nord"})", "an object"}}) {
    const auto answer = mine(client, kCsv, with({{"rename_values_json", bad}}));
    check(answer.rfind("400 ", 0) == 0 && has(answer, "rename_values_json"), why + " is refused: " + answer.substr(0, 300));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C45 tests passed\n";
  return 0;
}
