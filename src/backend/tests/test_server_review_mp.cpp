#undef NDEBUG
// Review MP: the opening answer's long lists by columns.
//
// - POST /api/mine with include_traces=false and case_results_by_reference=
//   true writes the lists of 64 and more flat records (Declare rules, log
//   skeleton and footprint pairs, the temporal profile, the heuristics net's
//   tables, the transition system's transitions) as {"rows": n, "columns":
//   {key: [...] | {"runs": [value, length, ...]}}}. Written out as rows they
//   are the complete answer's lists, and the answer is far smaller.
//
// Usage: minera_server_review_mp_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <chrono>
#include <cstdint>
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

// Cases that each take some of 60 different steps, in order but for a few.
std::string csv(int cases) {
  std::string text = "case_id,activity,timestamp\n";
  std::uint64_t state = 20261222;
  const auto next = [&](std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  };
  for (int c = 0; c < cases; ++c) {
    std::vector<int> steps;
    for (int s = 0; s < 60; ++s)
      if (next(3) != 0) steps.push_back(s);
    for (std::size_t s = 1; s < steps.size(); ++s)
      if (next(9) == 0) std::swap(steps[s - 1], steps[s]);
    int minute = 0;
    for (const int step : steps) {
      minute += 1 + static_cast<int>(next(9));
      const auto two = [](int value) { return (value < 10 ? "0" : "") + std::to_string(value); };
      text += "k" + std::to_string(c) + ",step \\ " + std::to_string(step) + ",2024-02-" + two(1 + c % 28) + " " +
              two(minute / 60) + ":" + two(minute % 60) + ":00\n";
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

// A list written by columns as the rows it stands for; any other value as it is.
Json by_rows(const Json& value) {
  if (value.kind != Json::Kind::kObject || value.members.size() != 2 || value.members[0].first != "rows" ||
      value.members[1].first != "columns")
    return value;
  Json list;
  list.kind = Json::Kind::kArray;
  list.items.resize(std::stoul(value["rows"].text));
  for (auto& row : list.items) row.kind = Json::Kind::kObject;
  for (const auto& [key, column] : value["columns"].members) {
    std::vector<Json> values = column.items;
    if (column.kind == Json::Kind::kObject) {
      const auto& runs = column["runs"].items;
      for (std::size_t k = 0; k + 1 < runs.size(); k += 2) values.insert(values.end(), std::stoul(runs[k + 1].text), runs[k]);
    }
    expect("a column of " + key + " fills the rows", values.size() == list.items.size(), std::to_string(values.size()));
    values.resize(list.items.size());
    // Round OQ: a column "stats.mean" is the "mean" of the row's record "stats".
    const auto dot = key.find('.');
    for (std::size_t row = 0; row < values.size(); ++row) {
      auto& members = list.items[row].members;
      if (dot == std::string::npos) {
        members.emplace_back(key, values[row]);
        continue;
      }
      if (members.empty() || members.back().first != key.substr(0, dot)) {
        members.emplace_back(key.substr(0, dot), Json{});
        members.back().second.kind = Json::Kind::kObject;
      }
      members.back().second.members.emplace_back(key.substr(dot + 1), values[row]);
    }
  }
  return list;
}

// Compares a part of the two answers; counts the lists written by columns.
void compare(const std::string& path, const Json& full, const Json& compact, int& columns) {
  const auto rows = by_rows(compact);
  if (rows.kind != compact.kind) ++columns;
  if (rows.kind == Json::Kind::kObject && full.kind == Json::Kind::kObject) {
    expect(path + ": the same keys", rows.members.size() == full.members.size(), std::to_string(rows.members.size()));
    for (const auto& [key, value] : rows.members) compare(path + "." + key, full[key], value, columns);
    return;
  }
  const auto left = dump(full), right = dump(rows);
  expect(path + ": reads as the complete answer's", left == right, right.substr(0, 300) + "\n  vs " + left.substr(0, 300));
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const auto mine = [&](const Server& server, bool compact, const std::string& log) {
    httplib::Client client("127.0.0.1", server.port);
    client.set_read_timeout(240, 0);
    Items items = {{"log", log, "mp.csv", "application/octet-stream"},
                   {"case_column", "case_id", "", ""},
                   {"activity_column", "activity", "", ""},
                   {"timestamp_column", "timestamp", "", ""},
                   {"include_traces", compact ? "false" : "true", "", ""}};
    if (compact) items.push_back({"case_results_by_reference", "true", "", ""});
    return client.Post("/api/mine", items);
  };
  const auto server = start(argv[1], {});
  const auto log = csv(40), many = csv(90);
  const auto full_response = mine(server, false, log), compact_response = mine(server, true, log);
  const auto full_many = mine(server, false, many), compact_many = mine(server, true, many);
  stop(server);
  const auto ok = [](const httplib::Result& r) { return r && r->status == 200; };
  expect("two answers", ok(full_response) && ok(compact_response), describe(full_response) + " / " + describe(compact_response));
  if (ok(full_response) && ok(compact_response)) {
    const auto full = parse(full_response->body), compact = parse(compact_response->body);
    int columns = 0;
    for (const char* key : {"declare", "log_skeleton", "temporal_profile", "eventually_follows", "footprints",
                            "heuristics_net", "transition_system", "edges", "activities"})
      compare(key, full[key], compact[key], columns);
    expect("a wide log's lists come by columns", columns >= 25, std::to_string(columns));
    for (const auto& [model, result] : compact["conformance"].members)
      compare(model, full["conformance"][model]["footprints"], result["footprints"], columns);

    // The broken rules by columns: null where a rule has no such step. Each
    // case names its rules by position among them.
    const auto rules = by_rows(compact["declare_deviation_rules"]);
    expect("the broken rules come by columns", compact["declare_deviation_rules"].kind == Json::Kind::kObject && !rules.items.empty(),
           dump(rules).substr(0, 300));
    std::vector<std::string> written;
    for (const auto& rule : rules.items) {
      Json kept;
      kept.kind = Json::Kind::kObject;
      for (const auto& [key, value] : rule.members)
        if (value.kind != Json::Kind::kNull) kept.members.emplace_back(key, value);
      written.push_back(dump(kept));
    }
    const auto& cases = full["declare_conformance"].items;
    const auto& of_case = compact["declare_conformance"]["of_case"].items;
    expect("a result for each case", cases.size() == 40 && of_case.size() == 40, std::to_string(of_case.size()));
    for (std::size_t c = 0; c < cases.size() && c < of_case.size(); ++c) {
      const auto& named = compact["declare_conformance"]["results"].items.at(std::stoul(of_case[c].text))["deviations"].items;
      std::string text = "[";
      for (std::size_t k = 0; k < named.size(); ++k) text += (k ? "," : "") + written.at(std::stoul(named[k].text));
      expect("case " + std::to_string(c) + " breaks the same rules", text + "]" == dump(cases[c]["deviations"]), text.substr(0, 200));
    }
    expect("the answer is far smaller", compact_response->body.size() * 2 < full_response->body.size(),
           std::to_string(compact_response->body.size()) + " vs " + std::to_string(full_response->body.size()));
  }
  // Round OQ: the steps that follow each other, their times and the variants
  // come by columns too, from 64 on.
  expect("two more answers", ok(full_many) && ok(compact_many), describe(full_many) + " / " + describe(compact_many));
  if (ok(full_many) && ok(compact_many)) {
    const auto full = parse(full_many->body), compact = parse(compact_many->body);
    int columns = 0;
    for (const char* key : {"edges", "variants", "performance"}) compare(key, full[key], compact[key], columns);
    expect("all three by columns", columns == 3 && full["variants"].items.size() == 90, std::to_string(columns));
    expect("each path with its times", full["variants"].items.front()["duration"]["mean"].kind == Json::Kind::kNumber,
           dump(full["variants"].items.front()).substr(0, 300));
  }
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MP server checks passed\n";
  return 0;
}
