#undef NDEBUG
// Round LM-C46 on the Resources view's Keep / Leave out of a handover
// (POST /api/mine with keep_handovers_json / remove_handovers_json, [from,
// to] resource pairs): the cases where Huber handed work to Kaya, as the
// handover table counts them, kept or left out, beside the resource renames,
// a resource's own Keep and a step dropped; the refusals in words. Also the
// value merges the Filters form's attribute picker now offers.
//
// Usage: minera_server_review_lmc46_tests <minera_server>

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
    "P1;Prüfung;2024-03-23 11:00:00;Kaya;Nord\n"
    "P2;Aufnahme;2024-03-23 10:00:00;Kaya;nord\n"
    "P2;Prüfung;2024-03-23 12:00:00;huber;nord\n"
    "P3;Aufnahme;2024-03-23 10:00:00;Huber;Süd\n"
    "P3;Notiz;2024-03-23 11:00:00;;Süd\n"
    "P3;Prüfung;2024-03-23 12:00:00;Kaya;Süd\n"
    "P4;Aufnahme;2024-03-24 10:00:00;Huber;Ost\n"
    "P4;Prüfung;2024-03-24 11:00:00;Huber;Ost\n"
    "P4;Versand;2024-03-24 12:00:00;Kaya;Ost\n"
    "P4;Versand;2024-03-24 13:00:00;Kaya;Ost\n"
    "P5;Aufnahme;2024-03-25 10:00:00;Huber;Ost\n"
    "P5;Prüfung;2024-03-25 11:00:00;\"Schulz, Anna\";Ost\n"
    "P5;Versand;2024-03-25 12:00:00;Kaya;Ost\n";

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

  const auto plain = mine(client, kCsv, columns);
  check(cases(plain, 5) && has(plain, "\"total_handovers\": 7"), "the log as written: " + plain.substr(0, 300));

  // Huber -> Kaya: P1 and P4 (P2 goes the other way, P3 has an event without a resource between, P5 has Schulz, Anna between).
  const auto kept = mine(client, kCsv, with({{"keep_handovers_json", R"([["Huber","Kaya"]])"}}));
  check(cases(kept, 2) && has(kept, "\"case_id\": \"P1\"") && has(kept, "\"case_id\": \"P4\""), "the cases where Huber handed over to Kaya: " + kept.substr(0, 400));
  const auto left = mine(client, kCsv, with({{"remove_handovers_json", R"([["Huber","Kaya"]])"}}));
  check(cases(left, 3) && !has(left, "\"case_id\": \"P1\"") && !has(left, "\"case_id\": \"P4\""), "those cases left out: " + left.substr(0, 400));
  // A resource name with a comma.
  const auto schulz = mine(client, kCsv, with({{"keep_handovers_json", R"([["Schulz, Anna","Kaya"]])"}}));
  check(cases(schulz, 1) && has(schulz, "\"case_id\": \"P5\""), "a name with a comma: " + schulz.substr(0, 400));
  // Kept and left out side by side.
  const auto both = mine(client, kCsv, with({{"keep_handovers_json", R"([["Huber","Kaya"],["Huber","Schulz, Anna"]])"},
                                        {"remove_handovers_json", R"([["Kaya","Kaya"]])"}}));
  check(cases(both, 2) && has(both, "\"case_id\": \"P1\"") && has(both, "\"case_id\": \"P5\""), "kept and left out together: " + both.substr(0, 400));
  // After a resource merge: "huber" in P2 named "Huber" hands over as Huber.
  const auto renamed = mine(client, kCsv, with({{"rename_resources_json", R"([["huber","Huber"]])"}, {"keep_handovers_json", R"([["Kaya","Huber"]])"}}));
  check(cases(renamed, 1) && has(renamed, "\"case_id\": \"P2\""), "the handover of a merged resource: " + renamed.substr(0, 400));
  // Beside a value's Leave out (the attribute filter in case mode): the whole-case test.
  const auto with_resource = mine(client, kCsv, with({{"keep_handovers_json", R"([["Huber","Kaya"]])"}, {"attribute_key", "Region"},
                                                 {"attribute_mode", "traces"}, {"remove_attribute_values_json", R"(["Ost"])"}}));
  check(cases(with_resource, 1) && has(with_resource, "\"case_id\": \"P1\""), "beside a value left out: " + with_resource.substr(0, 400));
  // With the step without a resource dropped, P3 hands over from Huber to Kaya.
  const auto dropped = mine(client, kCsv, with({{"keep_handovers_json", R"([["Huber","Kaya"]])"}, {"remove_activities_json", R"(["Notiz"])"}}));
  check(cases(dropped, 3) && has(dropped, "\"case_id\": \"P3\""), "judged once the step is dropped: " + dropped.substr(0, 400));

  // The Filters form's value merge of lookalike values (rename_values_json) with an attribute value left out.
  const auto values = mine(client, kCsv, with({{"rename_values_json", R"([["Region","nord","Nord"]])"}, {"attribute_key", "Region"},
                                          {"attribute_mode", "traces"}, {"remove_attribute_values_json", R"(["Nord"])"}}));
  check(cases(values, 3) && !has(values, "\"case_id\": \"P1\"") && !has(values, "\"case_id\": \"P2\""), "the merged value left out: " + values.substr(0, 400));

  for (const auto& [bad, why] : std::vector<std::pair<std::string, std::string>>{
           {R"([["Huber"]])", "one name"},
           {R"([["Huber",""]])", "an empty name"},
           {R"({"Huber":"Kaya"})", "an object"}}) {
    for (const std::string name : {"keep_handovers_json", "remove_handovers_json"}) {
      const auto answer = mine(client, kCsv, with({{name, bad}}));
      check(answer.rfind("400 ", 0) == 0 && has(answer, name), why + " in " + name + " is refused: " + answer.substr(0, 300));
    }
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "minera_server review LM-C46 tests passed\n";
  return 0;
}
