#undef NDEBUG
// Review LV: prepared and relabelled logs of a big log.
//
// - An app response (include_source) whose output logs hold more than
//   100,000 events in all carries each output's first 200 cases
//   ("preview_case_count") and no XES ("xes_deferred"): Road Traffic Fines'
//   training/test split was 767 MB of JSON, more than a browser reads.
// - The same request with output=<id> answers that output's whole XES, which
//   for a small log is the XES the response embeds.
// - The features table writes its rows as plain numbers (the same JSON).
//
// Usage: minera_server_review_lv_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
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

std::string csv(std::size_t cases, std::size_t events_per_case) {
  std::string text = "case_id,activity,timestamp,cost\n";
  for (std::size_t c = 0; c < cases; ++c)
    for (std::size_t e = 0; e < events_per_case; ++e)
      text += "c" + std::to_string(c) + ",A" + std::to_string((e + c) % 3) + ",2024-01-01 0" + std::to_string(e % 10) +
              ":00:00," + std::to_string(c % 7) + ".5\n";
  return text;
}

// The JSON string value of "<key>": unescaped (\n, \t, \r, \", \\, \/,
// \u00XX), or "" when absent.
std::string string_field(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":\"");
  if (at == std::string::npos) return {};
  std::string out;
  for (auto i = at + key.size() + 4; i < body.size() && body[i] != '"'; ++i) {
    if (body[i] != '\\') { out += body[i]; continue; }
    const char next = body[++i];
    if (next == 'n') out += '\n';
    else if (next == 't') out += '\t';
    else if (next == 'r') out += '\r';
    else if (next == 'u') { out += static_cast<char>(std::stoi(body.substr(i + 1, 4), nullptr, 16)); i += 4; }
    else out += next;
  }
  return out;
}

std::size_t count(const std::string& text, const std::string& part) {
  std::size_t found = 0;
  for (auto at = text.find(part); at != std::string::npos; at = text.find(part, at + part.size())) ++found;
  return found;
}

// The integer after "<key>": in a JSON body, or -1.
long long int_field(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return -1;
  auto position = at + key.size() + 3;
  while (position < body.size() && body[position] == ' ') ++position;
  return std::atoll(body.c_str() + position);
}

std::string source_id(const httplib::Result& result) {
  if (!result) return {};
  const std::string key = "\"source_id\":\"";
  const auto at = result->body.find(key);
  if (at == std::string::npos) return {};
  const auto from = at + key.size();
  return result->body.substr(from, result->body.find('"', from) - from);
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
  client.set_read_timeout(300, 0);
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

  const auto mine = [&](const std::string& log, const std::string& name) {
    Items items = {{"log", log, name, "application/octet-stream"}, {"include_traces", "false", "", ""}};
    return client.Post("/api/mine", items);
  };
  const auto post = [&](const std::string& path) { return client.Post(path, "", "application/x-www-form-urlencoded"); };
  {
    // A small log: whole outputs with their XES, and output=<id> the same XES.
    const auto mined = mine(csv(40, 3), "small.csv");
    const auto id = source_id(mined);
    expect("a small CSV opens", mined && mined->status == 200 && !id.empty(), describe(mined));
    const std::string split = "/api/log-util?variant=split_train_test&seed=3&source_id=" + id + "&include_source=true";
    const auto whole = post(split);
    expect("a small split carries its logs whole",
           whole && whole->status == 200 && whole->body.find("preview_case_count") == std::string::npos &&
               whole->body.find("xes_deferred") == std::string::npos && count(whole->body, "\"events\":[") == 40,
           describe(whole));
    const auto embedded = string_field(whole->body, "xes");
    const auto training = post(split + "&output=training");
    expect("output=training answers the training log's XES, as embedded",
           training && training->status == 200 && training->get_header_value("Content-Type") == "application/xml" &&
               !embedded.empty() && training->body == embedded,
           describe(training));
    const auto missing = post(split + "&output=other");
    expect("an output the result lacks is refused in words",
           missing && missing->status == 400 && missing->body.find("has no output log named other") != std::string::npos,
           describe(missing));
    const auto bare = post("/api/log-util?variant=split_train_test&output=training");
    expect("output without include_source is refused",
           bare && bare->status == 400 && bare->body.find("output requires include_source") != std::string::npos, describe(bare));
    const auto labels = post("/api/label-splitting?source_id=" + id + "&include_source=true");
    expect("a small label split embeds its XES",
           labels && labels->status == 200 && labels->body.find("\"transformed_xes\":\"<?xml") != std::string::npos &&
               labels->body.find("transformed_xes_deferred") == std::string::npos,
           describe(labels));
    const auto label_xes = post("/api/label-splitting?source_id=" + id + "&include_source=true&output=log");
    expect("output=log answers the relabelled XES, as embedded",
           label_xes && label_xes->status == 200 && label_xes->body == string_field(labels->body, "transformed_xes"),
           describe(label_xes));
    // The features table: rows as numbers, the case identifier column typed.
    const auto features = post("/api/log-to-features?features_variant=trace_based");
    expect("the features table writes its rows",
           features && features->status == 200 && features->body.find("\"trace_rows\":[[") != std::string::npos &&
               features->body.find("\"trace_numbers\"") == std::string::npos,
           describe(features));
    const auto identified = post("/api/log-to-features?features_variant=trace_based&features_add_case_identifier_column=true");
    expect("a case identifier column keeps the ids",
           identified && identified->status == 200 && identified->body.find("\"trace_rows\":[[\"c0\",") != std::string::npos,
           describe(identified));
  }
  {
    // 25,001 cases of 4 events: 100,004 events, past the inline limit.
    const auto mined = mine(csv(25001, 4), "big.csv");
    const auto id = source_id(mined);
    expect("a 100,004-event CSV opens", mined && mined->status == 200 && int_field(mined->body, "event_count") == 100004,
           describe(mined));
    const std::string split = "/api/log-util?variant=split_train_test&seed=3&source_id=" + id + "&include_source=true";
    const auto previewed = post(split);
    expect("a big split comes as previews of 200 cases without XES",
           previewed && previewed->status == 200 && count(previewed->body, "\"preview_case_count\":200") == 2 &&
               count(previewed->body, "\"xes\":null,\"xes_error\":null,\"xes_deferred\":true") == 2 &&
               count(previewed->body, "\"events\":[") == 400 && previewed->body.size() < 2'000'000,
           describe(previewed));
    const auto training_cases = int_field(previewed->body, "case_count");
    const auto training = post(split + "&output=training");
    expect("output=training answers the whole training log",
           training && training->status == 200 && training->get_header_value("Content-Type") == "application/xml" &&
               training_cases > 200 && count(training->body, "<trace>") == static_cast<std::size_t>(training_cases),
           describe(training));
    const auto testing = post(split + "&output=testing");
    expect("output=testing answers the rest of the cases",
           testing && testing->status == 200 &&
               count(training->body, "<trace>") + count(testing->body, "<trace>") == 25001,
           describe(testing));
    const auto prefixes = post("/api/log-util?variant=fixed_prefixes&prefix_length=4&source_id=" + id + "&include_source=true");
    expect("big fixed prefixes come as a preview",
           prefixes && prefixes->status == 200 && count(prefixes->body, "\"preview_case_count\":200") == 1 &&
               int_field(prefixes->body, "case_count") == 25001,
           describe(prefixes));
    const auto before = post("/api/log-util?variant=until_activity&activity=A2&source_id=" + id + "&include_source=true");
    // Fewer than 100,000 events come before A2: that output goes whole.
    expect("cases before an activity under the limit go whole",
           before && before->status == 200 && before->body.find("preview_case_count") == std::string::npos &&
               before->body.find("\"xes\":\"<?xml") != std::string::npos &&
               before->body.find("\"elapsed_seconds\":[") != std::string::npos,
           describe(before));
    const auto converted = post("/api/log-convert?log_conversion_variant=to_event_log&source_id=" + id + "&include_source=true");
    expect("a big converted log comes as a preview",
           converted && converted->status == 200 && count(converted->body, "\"preview_case_count\":200") == 1,
           describe(converted));
    const auto converted_xes = post("/api/log-convert?log_conversion_variant=to_event_log&source_id=" + id +
                                    "&include_source=true&output=log");
    expect("its output=log answers the whole log",
           converted_xes && converted_xes->status == 200 && count(converted_xes->body, "<trace>") == 25001,
           describe(converted_xes));
    const auto labels = post("/api/label-splitting?source_id=" + id + "&include_source=true");
    expect("a big label split comes as a preview with its cases' label rows and the number of all",
           labels && labels->status == 200 && labels->body.find("\"preview_case_count\":200") != std::string::npos &&
               labels->body.find("\"transformed_xes\":null,\"transformed_xes_error\":null,\"transformed_xes_deferred\":true") !=
                   std::string::npos &&
               count(labels->body, "\"case_index\":") == 800 && labels->body.find("\"changed_label_count\":") != std::string::npos,
           describe(labels));
    const auto label_xes = post("/api/label-splitting?source_id=" + id + "&include_source=true&output=log");
    expect("its output=log answers the whole relabelled log",
           label_xes && label_xes->status == 200 && count(label_xes->body, "<event>") == 100004, describe(label_xes));
    // The reference calls (no include_source) still answer whole.
    const auto reference = post("/api/log-util?variant=split_train_test&seed=3");
    expect("the reference split still writes both logs whole",
           reference && reference->status == 200 && count(reference->body, "\"events\":[") == 25001 &&
               reference->body.find("preview_case_count") == std::string::npos,
           describe(reference));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LV server checks passed\n";
  return 0;
}
