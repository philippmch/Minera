#undef NDEBUG
// Review KY: filtering as a user does it.
//
// - admitted_variants_json keeps (or removes) the cases of whole variants
//   given as activity lists, so names may hold commas (the Variants list's
//   "Keep only these cases"); it conflicts with admitted_variants.
// - Keeping the cases that contain an activity is the attribute filter on
//   concept:name over whole cases, on CSV and XES uploads alike.
// - A selection filter's checked table is the source rows it kept, in source
//   order (the projection no longer converts both logs to prove it).
// - A .xes.gz inflates (through zlib where the build has it) and a broken one
//   says what is wrong.
//
// Usage: minera_server_review_ky_tests <minera_server>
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

const std::string kCsv =
    "case_id,activity,timestamp,resource\n"
    "1,Register,2024-01-01 08:00:00,Ann\n"
    "1,\"Check, sign\",2024-01-01 09:00:00,Bob\n"
    "1,Pay,2024-01-01 10:00:00,Cid\n"
    "2,Register,2024-01-02 08:00:00,Ann\n"
    "2,Pay,2024-01-02 09:00:00,Cid\n"
    "3,Register,2024-01-03 08:00:00,Ann\n"
    "3,\"Check, sign\",2024-01-03 09:00:00,Bob\n"
    "3,Pay,2024-01-03 10:00:00,Cid\n"
    "4,Register,2024-01-04 08:00:00,Ann\n"
    "4,Reject,2024-01-04 09:00:00,Bob\n";

const std::string kXes = R"(<?xml version="1.0" encoding="UTF-8"?>
<log xes.version="1.0">
  <trace><string key="concept:name" value="a"/>
    <event><string key="concept:name" value="Register"/><date key="time:timestamp" value="2024-01-01T08:00:00.000+00:00"/></event>
    <event><string key="concept:name" value="Pay"/><date key="time:timestamp" value="2024-01-01T09:00:00.000+00:00"/></event>
  </trace>
  <trace><string key="concept:name" value="b"/>
    <event><string key="concept:name" value="Register"/><date key="time:timestamp" value="2024-01-02T08:00:00.000+00:00"/></event>
    <event><string key="concept:name" value="Reject"/><date key="time:timestamp" value="2024-01-02T09:00:00.000+00:00"/></event>
  </trace>
  <trace><string key="concept:name" value="c"/>
    <event><string key="concept:name" value="Register"/><date key="time:timestamp" value="2024-01-03T08:00:00.000+00:00"/></event>
    <event><string key="concept:name" value="Pay"/><date key="time:timestamp" value="2024-01-03T09:00:00.000+00:00"/></event>
  </trace>
</log>
)";

// The integer after "<key>": in a JSON body, or -1.
long long int_field(const std::string& body, const std::string& key) {
  const auto at = body.find("\"" + key + "\":");
  if (at == std::string::npos) return -1;
  auto position = at + key.size() + 3;
  while (position < body.size() && body[position] == ' ') ++position;
  return std::atoll(body.c_str() + position);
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

  const auto mine = [&](const std::string& log, const std::string& name, Items extra) {
    Items items = {{"log", log, name, "application/octet-stream"}, {"include_traces", "false", "", ""}};
    items.insert(items.end(), extra.begin(), extra.end());
    return client.Post("/api/mine", items);
  };
  {
    const auto result = mine(kCsv, "log.csv", {{"admitted_variants_json", R"([["Register","Check, sign","Pay"]])", "", ""}});
    expect("keep a variant whose activity has a comma",
           result && result->status == 200 && int_field(result->body, "trace_count") == 2 &&
               int_field(result->body, "event_count") == 6,
           describe(result));
  }
  {
    const auto result = mine(kCsv, "log.csv", {{"admitted_variants_json", R"([["Register","Check, sign","Pay"],["Register","Reject"]])", "", ""},
                                               {"admitted_variants_positive", "false", "", ""}});
    expect("remove two variants", result && result->status == 200 && int_field(result->body, "trace_count") == 1, describe(result));
  }
  {
    const auto result = mine(kCsv, "log.csv", {{"admitted_variants_json", R"([["Pay"]])", "", ""}, {"admitted_variants", "Pay", "", ""}});
    expect("both variant fields are refused",
           result && result->status == 400 && result->body.find("conflicts by presence with admitted_variants") != std::string::npos,
           describe(result));
  }
  for (const std::string bad : {R"(["Pay"])", R"([["Pay"],)", R"([[1]])", R"([["Pay"]] x)", "[]"}) {
    const auto result = mine(kCsv, "log.csv", {{"admitted_variants_json", bad, "", ""}});
    expect("a malformed variant list is refused: " + bad,
           result && result->status == 400 && result->body.find("admitted_variants_json") != std::string::npos,
           describe(result));
  }
  for (const auto& [log, name] : {std::pair{kCsv, std::string("log.csv")}, std::pair{kXes, std::string("log.xes")}}) {
    const auto keep = mine(log, name, {{"attribute_key", "concept:name", "", ""}, {"attribute_mode", "traces", "", ""},
                                       {"keep_attribute_values_json", R"(["Reject"])", "", ""}});
    expect("keep the cases that contain an activity (" + name + ")",
           keep && keep->status == 200 && int_field(keep->body, "trace_count") == 1, describe(keep));
    const auto drop = mine(log, name, {{"attribute_key", "concept:name", "", ""}, {"attribute_mode", "traces", "", ""},
                                       {"remove_attribute_values_json", R"(["Reject"])", "", ""}});
    expect("remove the cases that contain an activity (" + name + ")",
           drop && drop->status == 200 && int_field(drop->body, "trace_count") == (name == "log.csv" ? 3 : 2), describe(drop));
  }
  {
    const auto result = mine(kXes, "log.xes", {{"attribute_key", "concept:name", "", ""}, {"attribute_mode", "traces", "", ""},
                                               {"keep_attribute_values_json", R"(["Pay"])", "", ""}});
    std::string source_id;
    if (result) {
      const std::string key = "\"source_id\":\"";
      const auto at = result->body.find(key);
      if (at != std::string::npos) {
        const auto from = at + key.size();
        source_id = result->body.substr(from, result->body.find('"', from) - from);
      }
    }
    const auto source = client.Get("/api/active-source?source_id=" + source_id);
    expect("a selection keeps its source rows in order",
           result && result->status == 200 && source && source->status == 200 &&
               source->body.find("\"source_row_ordinals\":[0,1,4,5]") != std::string::npos &&
               source->body.find("\"projection_changes\":[]") != std::string::npos,
           describe(source));
  }
  {
    // Round OA: the app's answer says how many cells a rename changed; the
    // source itself lists them.
    const auto brief = mine(kXes, "log.xes", {{"rename_activities_json", R"([["Pay","Paid"]])", "", ""}});
    std::string source_id;
    if (brief) {
      const std::string key = "\"source_id\":\"";
      if (const auto at = brief->body.find(key); at != std::string::npos)
        source_id = brief->body.substr(at + key.size(), brief->body.find('"', at + key.size()) - at - key.size());
    }
    const auto source = client.Get("/api/active-source?source_id=" + source_id);
    std::size_t listed = 0;
    if (source)
      for (std::size_t at = 0; (at = source->body.find("\"removed\":", at)) != std::string::npos; ++at) ++listed;
    expect("a rename's changed cells are counted, and listed on request",
           brief && brief->status == 200 && source && source->status == 200 && listed > 0 &&
               brief->body.find("\"projection_change_count\":" + std::to_string(listed) + ",\"projection_changes\":[]") != std::string::npos &&
               source->body.find("\"projection_change_count\"") == std::string::npos,
           describe(brief) + " / " + describe(source));
    const auto whole = client.Post("/api/mine", Items{{"log", kXes, "log.xes", "application/octet-stream"},
                                                      {"rename_activities_json", R"([["Pay","Paid"]])", "", ""}});
    expect("an answer with its cases lists them as before",
           whole && whole->status == 200 && whole->body.find("\"projection_changes\":[{\"checked_row\":") != std::string::npos,
           describe(whole));
  }
  {
    std::string gzip;
    {
      // A stored-block gzip member written by hand is still a valid member.
      const auto crc = [](const std::string& bytes) {
        unsigned value = 0xffffffffU;
        for (const unsigned char byte : bytes) {
          value ^= byte;
          for (int bit = 0; bit < 8; ++bit) value = (value >> 1U) ^ (0xedb88320U & (0U - (value & 1U)));
        }
        return value ^ 0xffffffffU;
      };
      const auto u32 = [](std::string& out, unsigned value) {for (int shift = 0; shift < 32; shift += 8) out.push_back(static_cast<char>((value >> shift) & 0xffU));};
      gzip = std::string("\x1f\x8b\x08\x00\x00\x00\x00\x00\x00\xff", 10);
      gzip.push_back('\x01');
      const auto size = static_cast<unsigned>(kXes.size());
      gzip.push_back(static_cast<char>(size & 0xffU)); gzip.push_back(static_cast<char>((size >> 8U) & 0xffU));
      gzip.push_back(static_cast<char>(~size & 0xffU)); gzip.push_back(static_cast<char>((~size >> 8U) & 0xffU));
      gzip += kXes;
      u32(gzip, crc(kXes));
      u32(gzip, size);
    }
    const auto ok = mine(gzip, "log.xes.gz", {});
    expect("a .xes.gz opens", ok && ok->status == 200 && int_field(ok->body, "trace_count") == 3, describe(ok));
    auto broken = gzip;
    broken[broken.size() - 8] = static_cast<char>(broken[broken.size() - 8] ^ 0x5a);
    const auto bad = mine(broken, "log.xes.gz", {});
    expect("a broken .xes.gz says so",
           bad && bad->status >= 400 && bad->body.find("gzip data checksum does not match") != std::string::npos, describe(bad));
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review KY server checks passed\n";
  return 0;
}
