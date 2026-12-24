#undef NDEBUG
// Review LK: the opening answer's size and speed on large logs.
//
// - POST /api/mine with include_traces=false names its long lists by
//   reference: each model's token replay path as {"variant": i, ...}, i its
//   position in the answer's "variants", and each Declare case's broken
//   rules as positions into "declare_deviation_rules". Put back in place
//   they read as the complete answer's (include_traces=true), which keeps
//   the lists as before. Its source summary leaves out the row ordinals
//   ("row_ordinals": "omitted").
// - A log too large for all model checks side by side but small enough for
//   two at a time (--mine-memory-budget) mines the same answer as one run
//   side by side and one run one after another.
//
// Usage: minera_server_review_lk_tests <minera_server>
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

// A small JSON reader: enough for the routes' results.
struct Json {
  enum class Kind { kNull, kBool, kNumber, kString, kArray, kObject } kind = Kind::kNull;
  std::string text;  // a string's value, a number's or boolean's literal
  std::vector<Json> items;
  std::vector<std::pair<std::string, Json>> members;
  const Json& operator[](const std::string& key) const {
    static const Json null;
    for (const auto& [name, value] : members)
      if (name == key) return value;
    return null;
  }
};

struct JsonReader {
  const std::string& s;
  std::size_t i = 0;
  void space() {
    while (i < s.size() && (s[i] == ' ' || s[i] == '\n' || s[i] == '\r' || s[i] == '\t')) ++i;
  }
  std::string string() {
    std::string out;
    for (++i; i < s.size() && s[i] != '"'; ++i) {
      if (s[i] != '\\') {
        out += s[i];
        continue;
      }
      const char c = s[++i];
      if (c == 'n') out += '\n';
      else if (c == 't') out += '\t';
      else if (c == 'r') out += '\r';
      else if (c == 'b') out += '\b';
      else if (c == 'f') out += '\f';
      else if (c == 'u') {
        const auto code = std::stoul(s.substr(i + 1, 4), nullptr, 16);
        i += 4;
        if (code < 0x80) out += static_cast<char>(code);
        else if (code < 0x800) {
          out += static_cast<char>(0xc0 | (code >> 6));
          out += static_cast<char>(0x80 | (code & 0x3f));
        } else {
          out += static_cast<char>(0xe0 | (code >> 12));
          out += static_cast<char>(0x80 | ((code >> 6) & 0x3f));
          out += static_cast<char>(0x80 | (code & 0x3f));
        }
      } else out += c;
    }
    ++i;
    return out;
  }
  Json value() {
    space();
    Json out;
    if (i >= s.size()) return out;
    const char c = s[i];
    if (c == '{') {
      out.kind = Json::Kind::kObject;
      ++i;
      space();
      if (s[i] == '}') { ++i; return out; }
      while (true) {
        space();
        auto key = string();
        space();
        ++i;  // ':'
        auto item = value();
        out.members.emplace_back(std::move(key), std::move(item));
        space();
        if (s[i++] == '}') return out;
      }
    }
    if (c == '[') {
      out.kind = Json::Kind::kArray;
      ++i;
      space();
      if (s[i] == ']') { ++i; return out; }
      while (true) {
        out.items.push_back(value());
        space();
        if (s[i++] == ']') return out;
      }
    }
    if (c == '"') {
      out.kind = Json::Kind::kString;
      out.text = string();
      return out;
    }
    const auto end = s.find_first_of(",]} \n\r\t", i);
    out.text = s.substr(i, end - i);
    i = end;
    out.kind = out.text == "null" ? Json::Kind::kNull
               : out.text == "true" || out.text == "false" ? Json::Kind::kBool : Json::Kind::kNumber;
    return out;
  }
};


// The value written back as JSON with its members in their order, so two
// values compare as text.
std::string dump(const Json& value) {
  switch (value.kind) {
    case Json::Kind::kNull: return "null";
    case Json::Kind::kBool:
    case Json::Kind::kNumber: return value.text;
    case Json::Kind::kString: return "\"" + value.text + "\"";
    case Json::Kind::kArray: {
      std::string out = "[";
      for (std::size_t k = 0; k < value.items.size(); ++k) out += (k ? "," : "") + dump(value.items[k]);
      return out + "]";
    }
    case Json::Kind::kObject: {
      std::string out = "{";
      for (std::size_t k = 0; k < value.members.size(); ++k)
        out += (k ? "," : "") + ("\"" + value.members[k].first + "\":") + dump(value.members[k].second);
      return out + "}";
    }
  }
  return "";
}

Json parse(const std::string& body) {
  JsonReader reader{body};
  return reader.value();
}

using Items = httplib::MultipartFormDataItems;

// Paths that neither the Alpha net nor every Declare rule keep: A then B or
// C, sometimes D, sometimes C twice, sometimes D before B.
std::string xes() {
  std::string text =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n"
      "<string key=\"concept:name\" value=\"lk\"/>\n";
  const std::vector<std::vector<std::string>> paths = {
      {"A", "B", "D"}, {"A", "C", "D"}, {"A", "C", "C", "D"}, {"A", "B"}, {"A", "D", "B"},
      {"A", "B", "D"}, {"A", "C", "D"}, {"A", "E"},           {"A", "B", "D"}, {"A", "D", "B"}};
  int c = 0;
  for (const auto& path : paths) {
    text += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(c++) + "\"/>";
    int minute = 0;
    for (const auto& activity : path)
      text += "<event><string key=\"concept:name\" value=\"" + activity +
              "\"/><date key=\"time:timestamp\" value=\"2024-01-01T00:0" + std::to_string(minute++) +
              ":00.000+00:00\"/></event>";
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

// 240 cases of 5 to 9 events with case, activity, timestamp and resource, no two
// with the same activities (round NO: where cases repeat, side by side takes least).
std::string csv() {
  std::string text = "case_id,activity,timestamp,resource\n";
  const char* steps[] = {"Register", "Check", "Decide", "Notify", "Archive"};
  for (int c = 0; c < 240; ++c) {
    const int length = 5 + c % 5;
    for (int e = 0, digits = c; e < length; ++e, digits /= 3) {
      const auto step = steps[(e + digits % 3) % 5];
      text += "k" + std::to_string(c) + "," + step + ",2024-02-0" + std::to_string(1 + e) + " 0" +
              std::to_string(c % 10) + ":00:00,r" + std::to_string((c + e) % 4) + "\n";
    }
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

// The answer without what names this run and this source.
std::string without_run(std::string body) {
  for (const std::string key : {"\"run_id\":", "\"source_id\":"}) {
    for (auto at = body.find(key); at != std::string::npos; at = body.find(key, at + 1)) {
      auto value = body.find('"', at + key.size());
      const auto end = body.find('"', value + 1);
      body.erase(value, end + 1 - value);
    }
  }
  return body;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const std::string binary = argv[1];
  {
    const auto server = start(binary, {});
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(120, 0);
    const auto mine = [&](bool include_traces) {
      Items items = {{"log", xes(), "lk.xes", "application/octet-stream"},
                     {"include_traces", include_traces ? "true" : "false", "", ""}};
      return client.Post("/api/mine", items);
    };
    const auto full_response = mine(true);
    const auto compact_response = mine(false);
    expect("both answers", full_response && full_response->status == 200 && compact_response &&
                               compact_response->status == 200,
           describe(full_response) + " / " + describe(compact_response));
    if (full_response && compact_response && full_response->status == 200 && compact_response->status == 200) {
      const auto full = parse(full_response->body);
      const auto compact = parse(compact_response->body);
      expect("the complete answer keeps its lists",
             full["declare_deviation_rules"].kind == Json::Kind::kNull &&
                 full["active_source"]["source_row_ordinals"].kind == Json::Kind::kArray,
             full_response->body.substr(0, 200));
      // Declare: each case names its rules by position.
      const auto& rules = compact["declare_deviation_rules"];
      const auto& compact_cases = compact["declare_conformance"].items;
      const auto& full_cases = full["declare_conformance"].items;
      expect("compact Declare lists its rules once", rules.kind == Json::Kind::kArray && !rules.items.empty(),
             dump(rules).substr(0, 200));
      expect("as many Declare cases", compact_cases.size() == full_cases.size() && !full_cases.empty(),
             std::to_string(compact_cases.size()) + " vs " + std::to_string(full_cases.size()));
      std::size_t broken = 0;
      for (std::size_t k = 0; k < std::min(compact_cases.size(), full_cases.size()); ++k) {
        std::string expanded = "[";
        for (std::size_t j = 0; j < compact_cases[k]["deviations"].items.size(); ++j) {
          const auto& item = compact_cases[k]["deviations"].items[j];
          const auto at = static_cast<std::size_t>(std::stoul(item.text));
          expect("a Declare case names a rule by its position", item.kind == Json::Kind::kNumber && at < rules.items.size(),
                 dump(item));
          if (at < rules.items.size()) expanded += (j ? "," : "") + dump(rules.items[at]);
          ++broken;
        }
        expanded += "]";
        expect("Declare case " + std::to_string(k) + " reads as the complete answer's",
               expanded == dump(full_cases[k]["deviations"]) &&
                   dump(compact_cases[k]["dev_fitness"]) == dump(full_cases[k]["dev_fitness"]) &&
                   compact_cases[k]["case_id"].text == full_cases[k]["case_id"].text,
               expanded + " vs " + dump(full_cases[k]["deviations"]));
      }
      expect("some Declare case breaks a rule", broken > 0, std::to_string(broken));
      // Token replay: each path names its place in "variants".
      const auto& variants = compact["variants"].items;
      std::size_t referenced = 0;
      for (const char* model : {"inductive", "alpha", "heuristic", "powl"}) {
        const auto& compact_paths = compact["conformance"][model]["token_replay"]["variants"].items;
        const auto& full_paths = full["conformance"][model]["token_replay"]["variants"].items;
        expect(std::string(model) + ": as many replayed paths", compact_paths.size() == full_paths.size() && !full_paths.empty(),
               std::to_string(compact_paths.size()));
        for (std::size_t k = 0; k < std::min(compact_paths.size(), full_paths.size()); ++k) {
          const auto& path = compact_paths[k];
          std::string activities = dump(path["activities"]);
          if (path["variant"].kind == Json::Kind::kNumber) {
            ++referenced;
            const auto at = static_cast<std::size_t>(std::stoul(path["variant"].text));
            activities = at < variants.size() ? dump(variants[at]["activities"]) : "?";
          }
          expect(std::string(model) + " path " + std::to_string(k) + " reads as the complete answer's",
                 activities == dump(full_paths[k]["activities"]) && dump(path["count"]) == dump(full_paths[k]["count"]) &&
                     dump(path["fitness"]) == dump(full_paths[k]["fitness"]),
                 dump(path) + " vs " + dump(full_paths[k]).substr(0, 200));
        }
      }
      expect("replayed paths are named by reference", referenced > 0, std::to_string(referenced));
      expect("the summary leaves out the row ordinals",
             compact["active_source"]["row_ordinals"].text == "omitted" &&
                 compact["active_source"]["source_row_ordinals"].kind == Json::Kind::kNull &&
                 compact["active_source"]["representative_row_ordinals"].kind == Json::Kind::kNull,
             dump(compact["active_source"]).substr(0, 300));
      expect("the compact answer is smaller", compact_response->body.size() < full_response->body.size(),
             std::to_string(compact_response->body.size()));
    }
    stop(server);
  }
  {
    // 4 columns, every case different, so 6.75 KiB an event side by side, 6 two
    // at a time and 4 one after another (round NO).
    const auto log = csv();
    std::size_t events = 0;
    for (const char c : log) events += c == '\n';
    --events;
    std::vector<std::string> answers;
    for (const std::uint64_t per_event : {std::uint64_t{20} * 1024, std::uint64_t{13} * 512, std::uint64_t{17} * 256}) {
      const auto server = start(binary, {"--mine-memory-budget", std::to_string(per_event * events)});
      httplib::Client client("127.0.0.1", server.port);
      client.set_read_timeout(120, 0);
      Items items = {{"log", log, "lk.csv", "text/csv"}, {"include_traces", "false", "", ""}};
      const auto response = client.Post("/api/mine", items);
      expect("mines within a budget of " + std::to_string(per_event) + " bytes an event",
             response && response->status == 200, describe(response));
      answers.push_back(response ? without_run(response->body) : std::string());
      stop(server);
    }
    expect("two at a time mines the side-by-side answer", answers[1] == answers[0], answers[1].substr(0, 200));
    expect("one after another mines the side-by-side answer", answers[2] == answers[0], answers[2].substr(0, 200));
  }
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LK server checks passed\n";
  return 0;
}
