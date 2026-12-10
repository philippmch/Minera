#undef NDEBUG
// Review IZ: pm4py.llm's descriptions and the footprints conformance on CSV
// sessions keyed by typed or text columns.
//
// - /api/llm-context's variants description joins an empty label with its
//   separators (" -> ".join); the DFG description sorts arcs tied on their
//   count by the typed pair (an int source, the shifted float target); the
//   log features of a frame whose activity column holds ints describe it as
//   a number column only; the Declare description prints a rule whose second
//   activity is '' under its first activity alone.
// - /api/discover-graph's footprints on CSV sessions: each NaN of a float key
//   column stays its own activity beside a text model, and a typed key meets
//   a model mined under another typed header by Python's == (1 == 1.0 ==
//   True).
// - Outcomes: an FNV-1a hash of the canonical JSON (numbers at 10
//   significant digits) or of the description's text, or the error.
//
// Expected values are the outcomes that matched pm4py 2.7.22 case by case
// (review-harness round-iz: tc/mkiz.py, ct/llm2.py, ct/llm3.py, ct/fp2.py).
//
// Usage: minera_server_review_iz_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <initializer_list>
#include <iostream>
#include <map>
#include <memory>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "httplib.h"

extern char** environ;

namespace {

int g_failures = 0;

void check(const std::string& label, const std::string& seen, const std::string& expected) {
  if (seen == expected) return;
  ++g_failures;
  std::cerr << "FAIL: " << label << "\n  seen     " << seen << "\n  expected " << expected << '\n';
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

using Fields = std::vector<std::pair<std::string, std::string>>;

std::string norm(std::string message) {
  for (bool changed = true; changed;) {
    changed = false;
    for (const char* prefix : {"TypeError: ", "KeyError: ", "ValueError: ", "AttributeError: ",
                               "IndexError: "})
      if (message.starts_with(prefix)) {
        message = message.substr(std::string(prefix).size());
        changed = true;
      }
  }
  return message;
}
std::string message_of(const Json& error) { return error.kind == Json::Kind::kString ? error.text : error["message"].text; }

std::string join(const std::vector<std::string>& parts, const char* by) {
  std::string out;
  for (std::size_t k = 0; k < parts.size(); ++k) out += (k ? by : "") + parts[k];
  return out;
}
Json parse(const httplib::Result& response) {
  Json out;
  if (!response) {
    out.kind = Json::Kind::kObject;
    Json error;
    error.kind = Json::Kind::kString;
    error.text = "no response";
    out.members.emplace_back("error", error);
    return out;
  }
  JsonReader reader{response->body};
  return reader.value();
}

// mkhv.py's canon: arrays sorted at every level, numbers as JSON text.
// A family's numbers are compared at 10 significant digits: Apple arm64
// builds contract arithmetic into fused multiply-adds, which moves the last
// bits (round IN).
bool g_round_numbers = false;
std::string canon(const Json& v) {
  switch (v.kind) {
    case Json::Kind::kNull: return "null";
    case Json::Kind::kNumber:
      if (g_round_numbers) {
        // json.loads reads an integer "-0" as the int 0.
        if (v.text == "-0") return "0";
        char buffer[40];
        std::snprintf(buffer, sizeof buffer, "%.10g", std::strtod(v.text.c_str(), nullptr));
        return buffer;
      }
      return v.text;
    case Json::Kind::kBool:
    case Json::Kind::kString: return v.text;
    case Json::Kind::kArray: {
      std::vector<std::string> parts;
      for (const auto& item : v.items) parts.push_back(canon(item));
      std::sort(parts.begin(), parts.end());
      return "[" + join(parts, ",") + "]";
    }
    case Json::Kind::kObject: {
      std::vector<std::string> parts;
      for (const auto& [name, item] : v.members) parts.push_back(name + "=" + canon(item));
      return "{" + join(parts, ",") + "}";
    }
  }
  return "";
}
std::vector<std::string> csv_columns(const std::string& content) {
  const auto header = content.substr(0, content.find('\n'));
  std::vector<std::string> columns;
  for (std::size_t from = 0; columns.size() < 3;) {
    const auto comma = header.find(',', from);
    columns.push_back(header.substr(from, comma == std::string::npos ? std::string::npos : comma - from));
    if (comma == std::string::npos) break;
    from = comma + 1;
  }
  columns.resize(3);
  return columns;
}
Json mine(httplib::Client& client, const std::string& name, const std::string& content, const std::string& shape,
          const std::vector<std::pair<std::string, std::string>>& fields) {
  httplib::MultipartFormDataItems items = {{"log", content, name, "application/octet-stream"},
                                           {"include_traces", "false", "", ""}};
  if (!shape.empty()) items.push_back({"mining_input_shape", shape, "", ""});
  if (name.ends_with(".csv")) {
    const auto columns = csv_columns(content);
    items.push_back({"case_column", columns[0], "", ""});
    items.push_back({"activity_column", columns[1], "", ""});
    items.push_back({"timestamp_column", columns[2], "", ""});
  }
  for (const auto& [key, value] : fields) items.push_back({key, value, "", ""});
  return parse(client.Post("/api/mine", items));
}
std::string fnv(const std::string& text) {
  std::uint64_t h = 0xcbf29ce484222325ULL;
  for (const unsigned char b : text) h = (h ^ b) * 0x100000001b3ULL;
  char out[17];
  std::snprintf(out, sizeof out, "%016llx", static_cast<unsigned long long>(h));
  return out;
}
// mkiy.py's outcome: mine `content` on `shape` with `fields`; "fam" hashes
// family_results[fam]'s result, "lfam" the legacy mine's m[fam], "pm" the
// process map, "dfg" POSTs /api/dfg-dataframe?`body`, "st" and "ft" POST
// `body` to /api/attribute-statistics or /api/log-to-features.
std::string outcome(httplib::Client& client, const std::string& name, const std::string& content,
                    const std::string& kind, const std::string& shape, const Fields& fields,
                    const std::string& fam, const std::string& body) {
  const auto m = mine(client, name, content, shape, fields);
  if (m["error"].kind != Json::Kind::kNull && m["source_id"].kind == Json::Kind::kNull)
    return "MINEERR " + norm(message_of(m["error"]));
  g_round_numbers = true;
  struct Reset {
    ~Reset() { g_round_numbers = false; }
  } reset;
  const auto pick = [](const Json& from, std::initializer_list<const char*> names) {
    Json out;
    out.kind = Json::Kind::kObject;
    for (const char* key : names)
      for (const auto& [member, value] : from.members)
        if (member == key) out.members.emplace_back(key, value);
    return out;
  };
  if (kind == "fam") {
    const auto& x = m["family_results"][fam];
    if (x["executed"].text != "true") return "ERR " + norm(message_of(x["error"]));
    return fnv(canon(x["result"]));
  }
  if (kind == "dd" || kind == "gd") {
    if (kind == "dd") {
      // Round IY: /api/discover-dfg (`body`) on the mined source.
      const auto d = parse(client.Post("/api/discover-dfg", body + "&source_id=" + m["source_id"].text,
                                       "application/x-www-form-urlencoded"));
      if (d["error"].kind != Json::Kind::kNull) return "ERR " + norm(message_of(d["error"]));
      const auto& r = d["result"].kind == Json::Kind::kNull ? d : d["result"];
      Json names;
      names.kind = Json::Kind::kArray;
      for (const auto& activity : r["activities"].items) names.items.push_back(activity["name"]);
      Json chosen;
      chosen.kind = Json::Kind::kObject;
      chosen.members.emplace_back("activities", names);
      chosen.members.emplace_back("dfg_variants", r["dfg_variants"]);
      return fnv(canon(chosen));
    }
  }
  if (kind == "gd") {
    // Round IY: /api/discover-graph's footprints (`body`) on the mined source.
    const auto d = parse(client.Post("/api/discover-graph", body + "&source_id=" + m["source_id"].text,
                                     "application/x-www-form-urlencoded"));
    if (d["error"].kind != Json::Kind::kNull) return "ERR " + norm(message_of(d["error"]));
    Json names;
    names.kind = Json::Kind::kArray;
    for (const auto& activity : d["result"]["activities"].items) names.items.push_back(activity["name"]);
    Json chosen;
    chosen.kind = Json::Kind::kObject;
    chosen.members.emplace_back("activities", names);
    chosen.members.emplace_back("footprints", d["result"]["footprints"]);
    return fnv(canon(chosen));
  }
  if (kind == "llm") {
    // Round IZ: /api/llm-context (`body`) on the mined source; the text.
    const auto d = parse(client.Post("/api/llm-context", body + "&source_id=" + m["source_id"].text,
                                     "application/x-www-form-urlencoded"));
    if (d["error"].kind != Json::Kind::kNull) return "ERR " + norm(message_of(d["error"]));
    return fnv(d["text"].text);
  }
  if (kind == "lfam") return fnv(canon(m[fam]));
  if (kind == "pm") {
    Json chosen;
    chosen.kind = Json::Kind::kObject;
    chosen.members.emplace_back("activities", m["activities"]);
    chosen.members.emplace_back("edges", m["edges"]);
    chosen.members.emplace_back("performance", m["performance"]);
    return fnv(canon(chosen));
  }
  if (kind == "dfg") {
    const auto d = parse(client.Post("/api/dfg-dataframe?" + body, "", "application/x-www-form-urlencoded"));
    if (d["error"].kind != Json::Kind::kNull) return "ERR " + norm(message_of(d["error"]));
    return fnv(canon(pick(d, {"frequency", "performance", "cost"})));
  }
  const auto d = parse(client.Post(kind == "st" ? "/api/attribute-statistics" : "/api/log-to-features", body,
                                   "application/x-www-form-urlencoded"));
  if (d["error"].kind != Json::Kind::kNull) return "ERR " + norm(message_of(d["error"]));
  if (kind == "st") {
    std::string text;
    for (const auto& [value, count] : d["values"].members) text += (text.empty() ? "" : ";") + value + "=" + count.text;
    return fnv(text);
  }
  Json chosen;
  chosen.kind = Json::Kind::kObject;
  for (const char* key : {"feature_names", "trace_rows", "event_rows"}) chosen.members.emplace_back(key, d[key]);
  return fnv(canon(chosen));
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
  client.set_url_encode(false);  // the cases' bodies are URL-encoded already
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

  struct Case {
    std::string label, name, content, kind, shape;
    Fields fields;
    std::string fam, body, expected;
  };
  const std::string f0 = "case,act,ts,I,F,S,B,U\nc0,10,2021-03-01 08:42:42+00:00,10,2.5,10,False,10\nc0,10,2021-03-01 07:06:12+00:00,10,2.5,x,False,10\nc0,1,2021-03-01 10:38:27+00:00,1,1.0,x,True,1\nc1,10,2021-03-01 11:25:00+00:00,1,1.0,1,True,1\nc1,1,2021-03-01 09:59:01+00:00,1,1.0,1,True,1\nc1,2,2021-03-01 08:39:26+00:00,2,2.0,2,True,2\nc1,10,2021-03-01 09:03:20+00:00,10,10.0,10,True,10\n";
  const std::string f1 = "case,act,ts,I,F,S,B,U\nc0,10,2021-03-01 09:25:59+00:00,10,10.0,10,False,10\nc0,10,2021-03-01 06:12:50+00:00,10,10.0,10,False,10\nc0,10,2021-03-01 10:16:16+00:00,10,10.0,x,True,10\nc1,10,2021-03-01 06:26:02+00:00,10,10.0,10,False,10\nc1,1,2021-03-01 10:05:31+00:00,1,2.5,x,True,1\nc2,1,2021-03-01 10:30:21+00:00,1,2.5,1,True,1\nc2,1,2021-03-01 08:00:10+00:00,1,1.0,1,True,1\nc2,10,2021-03-01 10:58:44+00:00,10,10.0,10,False,10\nc3,10,2021-03-01 08:51:08+00:00,10,10.0,10,True,10\nc4,1,2021-03-01 10:27:57+00:00,1,1.0,1,True,1\nc4,1,2021-03-01 08:09:26+00:00,1,1.0,1,True,18446744073709551615\n";
  const std::string f2 = "case,act,ts,I,F,S,B,U\nc0,10,2021-03-01 07:58:42+00:00,10,10.0,10,True,10\nc0,10,2021-03-01 09:39:48+00:00,10,10.0,10,False,10\nc1,10,2021-03-01 09:06:49+00:00,10,10.0,10,True,10\nc1,1,2021-03-01 07:13:20+00:00,10,,10,True,10\nc1,1,2021-03-01 06:05:56+00:00,10,10.0,10,False,10\nc1,1,2021-03-01 09:47:04+00:00,1,1.0,1,True,1\nc2,1,2021-03-01 08:25:32+00:00,1,1.0,1,True,1\nc2,1,2021-03-01 07:21:23+00:00,1,1.0,1,True,1\nc2,10,2021-03-01 10:15:57+00:00,10,10.0,10,False,10\nc2,1,2021-03-01 09:47:43+00:00,1,1.0,1,True,1\nc2,1,2021-03-01 10:56:45+00:00,1,1.0,x,True,18446744073709551615\n";
  const std::string f3 = "case,act,ts,I,F,S,B,U\nc0,3,2021-03-01 10:55:48+00:00,3,3.0,x,True,3\nc1,1,2021-03-01 10:21:21+00:00,1,1.0,1,True,1\nc1,3,2021-03-01 07:05:25+00:00,3,3.0,x,True,3\nc1,10,2021-03-01 08:20:56+00:00,10,10.0,10,False,10\n";
  const std::string f4 = "case,act,ts,I,F,S,B,U\nc0,2,2021-03-01 06:53:49+00:00,2,2.0,x,False,2\nc1,3,2021-03-01 06:13:03+00:00,3,3.0,x,False,3\nc1,2,2021-03-01 06:25:03+00:00,2,2.0,2,False,2\nc2,2,2021-03-01 07:50:41+00:00,2,2.5,2,False,2\nc2,2,2021-03-01 07:33:52+00:00,2,2.0,2,True,2\nc2,2,2021-03-01 06:57:56+00:00,2,2.0,x,False,2\nc2,2,2021-03-01 09:02:55+00:00,2,,2,True,2\nc3,2,2021-03-01 07:47:17+00:00,2,2.0,2,False,2\nc3,3,2021-03-01 10:46:23+00:00,2,2.5,2,False,2\nc3,2,2021-03-01 10:12:42+00:00,3,2.5,3,True,3\nc4,3,2021-03-01 10:53:24+00:00,3,3.0,3,False,18446744073709551615\nc4,2,2021-03-01 08:14:17+00:00,2,2.0,2,True,18446744073709551615\nc4,2,2021-03-01 10:12:06+00:00,3,3.0,x,True,3\nc4,3,2021-03-01 08:55:12+00:00,3,3.0,3,True,3\nc4,2,2021-03-01 07:01:13+00:00,2,2.0,2,False,2\nc5,3,2021-03-01 10:27:07+00:00,3,,3,True,3\nc5,2,2021-03-01 11:12:44+00:00,2,,2,True,2\n";
  const std::string f5 = "case,act,ts,I,F,S,B,U\nc0,10,2021-03-01 06:14:50+00:00,10,10.0,10,True,10\nc1,10,2021-03-01 08:19:04+00:00,10,10.0,10,False,10\nc1,10,2021-03-01 10:27:32+00:00,10,10.0,x,False,18446744073709551615\nc1,10,2021-03-01 10:03:37+00:00,10,10.0,10,False,10\nc1,10,2021-03-01 07:04:14+00:00,3,3.0,3,True,18446744073709551615\nc2,3,2021-03-01 09:38:21+00:00,10,2.5,10,False,10\nc2,3,2021-03-01 08:18:50+00:00,3,3.0,3,True,3\nc2,10,2021-03-01 09:58:12+00:00,3,3.0,x,False,18446744073709551615\nc3,10,2021-03-01 09:29:58+00:00,10,10.0,x,False,10\nc3,10,2021-03-01 08:06:04+00:00,10,10.0,10,False,10\nc3,3,2021-03-01 07:42:18+00:00,3,3.0,3,True,3\nc3,10,2021-03-01 06:14:32+00:00,10,,x,True,10\nc4,10,2021-03-01 10:45:22+00:00,10,10.0,x,True,10\nc4,10,2021-03-01 08:37:27+00:00,10,10.0,10,False,10\nc4,3,2021-03-01 06:28:29+00:00,3,3.0,x,False,3\n";
  const std::string f6 = "case,act,ts,I,F,S,B,U\nc0,0,2021-03-01 07:58:17+00:00,0,0.0,0,False,0\nc0,10,2021-03-01 11:03:45+00:00,3,,3,False,3\nc0,3,2021-03-01 11:09:04+00:00,3,3.0,3,False,3\nc0,0,2021-03-01 07:49:49+00:00,0,0.0,0,False,0\nc0,3,2021-03-01 06:42:49+00:00,3,3.0,3,True,18446744073709551615\nc1,0,2021-03-01 06:17:32+00:00,0,0.0,0,False,0\nc1,3,2021-03-01 08:31:20+00:00,3,3.0,3,False,3\nc1,10,2021-03-01 07:36:02+00:00,2,2.0,2,False,2\nc1,3,2021-03-01 06:34:22+00:00,3,3.0,3,False,3\nc2,3,2021-03-01 08:13:49+00:00,3,3.0,3,True,18446744073709551615\nc2,0,2021-03-01 09:39:41+00:00,0,0.0,x,False,0\nc2,2,2021-03-01 08:04:05+00:00,2,2.0,2,False,2\nc2,3,2021-03-01 10:05:38+00:00,3,3.0,x,False,3\nc2,3,2021-03-01 09:02:50+00:00,3,3.0,3,True,3\n";
  const std::string f7 = "case,act,ts,I,F,S,B,U\nc0,2,2021-03-01 11:32:42+00:00,2,2.0,2,True,2\nc0,10,2021-03-01 06:28:58+00:00,2,2.0,2,False,2\nc0,10,2021-03-01 09:39:42+00:00,10,10.0,10,False,18446744073709551615\nc1,10,2021-03-01 06:17:46+00:00,10,10.0,10,False,10\nc1,10,2021-03-01 06:26:11+00:00,10,10.0,10,False,10\nc1,2,2021-03-01 07:55:30+00:00,2,2.0,2,False,2\nc2,2,2021-03-01 06:45:34+00:00,2,2.0,2,False,2\nc3,10,2021-03-01 08:54:43+00:00,3,3.0,3,False,3\n";
  const std::string f8 = "case,act,ts,I,F,S,B,U\nc0,1,2021-03-01 10:19:57+00:00,1,1.0,1,True,1\nc0,1,2021-03-01 11:20:10+00:00,1,2.5,1,True,1\nc0,3,2021-03-01 07:22:05+00:00,3,,3,True,3\nc0,1,2021-03-01 06:33:10+00:00,1,1.0,1,True,18446744073709551615\nc1,3,2021-03-01 06:01:09+00:00,3,3.0,3,True,18446744073709551615\n";
  const std::string f9 = "case,act,ts,I,F,S,B,U\nc0,3,2021-03-01 06:36:36+00:00,3,3.0,3,False,3\nc0,1,2021-03-01 07:06:34+00:00,1,1.0,1,True,1\nc0,10,2021-03-01 08:40:16+00:00,10,10.0,10,True,18446744073709551615\nc1,3,2021-03-01 09:25:20+00:00,1,1.0,1,True,1\nc1,1,2021-03-01 06:47:28+00:00,1,1.0,1,True,1\nc2,1,2021-03-01 10:16:35+00:00,1,1.0,x,True,1\nc2,10,2021-03-01 06:51:33+00:00,10,10.0,10,True,10\nc2,3,2021-03-01 11:23:42+00:00,3,3.0,3,True,3\nc3,3,2021-03-01 09:53:12+00:00,10,10.0,10,False,10\nc4,1,2021-03-01 06:08:25+00:00,1,1.0,1,True,1\nc4,10,2021-03-01 11:32:22+00:00,10,10.0,10,False,10\nc4,10,2021-03-01 11:04:18+00:00,10,10.0,10,True,10\nc4,10,2021-03-01 08:18:39+00:00,10,2.5,10,True,10\nc5,1,2021-03-01 07:47:41+00:00,1,1.0,1,True,1\nc5,10,2021-03-01 08:13:35+00:00,10,10.0,10,True,18446744073709551615\n";
  const std::string f10 = "case,act,ts,I,F,S,B,U\nc0,3,2021-03-01 06:10:40+00:00,3,3.0,3,True,3\nc0,2,2021-03-01 09:39:27+00:00,2,2.0,2,False,2\nc0,1,2021-03-01 10:34:46+00:00,1,2.5,1,True,1\nc0,3,2021-03-01 11:16:13+00:00,3,3.0,x,True,3\nc1,3,2021-03-01 11:26:47+00:00,3,,3,True,18446744073709551615\nc1,2,2021-03-01 11:07:29+00:00,2,,2,False,2\nc1,1,2021-03-01 06:03:50+00:00,1,,x,True,1\nc1,1,2021-03-01 06:44:12+00:00,1,1.0,x,True,1\nc1,3,2021-03-01 10:48:16+00:00,3,3.0,3,True,3\n";
  const std::string f11 = "case,act,ts,I,F,S,B,U\nc0,0,2021-03-01 06:52:58+00:00,0,0.0,x,False,0\nc1,10,2021-03-01 09:42:36+00:00,10,10.0,10,False,10\nc1,10,2021-03-01 10:39:21+00:00,10,10.0,10,True,10\nc1,2,2021-03-01 07:50:23+00:00,2,2.0,2,False,2\nc2,10,2021-03-01 10:07:17+00:00,10,10.0,10,True,10\nc2,10,2021-03-01 08:59:08+00:00,10,10.0,10,False,10\nc2,1,2021-03-01 08:20:23+00:00,2,2.0,2,False,18446744073709551615\nc2,1,2021-03-01 11:05:34+00:00,1,1.0,1,True,1\nc2,1,2021-03-01 08:06:19+00:00,1,1.0,1,True,1\nc3,1,2021-03-01 09:12:12+00:00,1,1.0,1,True,1\nc3,2,2021-03-01 08:45:04+00:00,2,2.0,2,True,2\nc4,2,2021-03-01 07:05:58+00:00,2,2.0,2,False,2\nc4,2,2021-03-01 06:59:29+00:00,2,2.0,x,False,2\nc4,2,2021-03-01 06:11:06+00:00,2,,2,True,2\nc4,1,2021-03-01 08:28:53+00:00,1,1.0,x,True,1\nc4,10,2021-03-01 07:27:26+00:00,0,0.0,0,False,0\nc5,2,2021-03-01 08:47:21+00:00,2,,2,True,2\nc5,2,2021-03-01 09:08:45+00:00,2,,2,False,2\nc5,1,2021-03-01 11:00:19+00:00,1,2.5,1,True,1\nc5,1,2021-03-01 07:46:39+00:00,2,2.0,2,True,2\nc5,10,2021-03-01 11:11:48+00:00,10,2.5,10,True,10\n";
  const std::string f12 = "case,act,ts,I,F,S,B,U\nc0,10,2021-03-01 11:01:17+00:00,10,,10,True,10\nc1,2,2021-03-01 08:34:36+00:00,10,10.0,10,False,10\nc1,10,2021-03-01 08:58:29+00:00,10,10.0,10,True,10\n";
  const std::string f13 = "case,act,ts,I,F,S,B,U\nc0,1,2021-03-01 09:33:52+00:00,1,1.0,1,True,1\nc0,1,2021-03-01 06:37:33+00:00,1,1.0,1,True,1\nc0,1,2021-03-01 08:33:02+00:00,1,2.5,1,True,1\nc1,1,2021-03-01 06:25:26+00:00,1,1.0,1,True,1\nc1,0,2021-03-01 07:15:35+00:00,0,0.0,0,False,0\nc2,1,2021-03-01 06:09:46+00:00,1,1.0,1,True,1\nc2,1,2021-03-01 10:23:21+00:00,1,1.0,1,True,1\nc3,0,2021-03-01 06:24:17+00:00,1,1.0,x,True,1\nc3,0,2021-03-01 06:42:25+00:00,0,2.5,x,False,0\nc3,0,2021-03-01 09:27:04+00:00,0,0.0,0,False,0\nc3,0,2021-03-01 09:47:19+00:00,0,0.0,0,False,0\nc4,0,2021-03-01 10:55:35+00:00,0,0.0,0,False,0\nc4,0,2021-03-01 06:12:10+00:00,0,0.0,0,False,0\nc4,0,2021-03-01 08:19:43+00:00,0,0.0,0,False,0\nc4,1,2021-03-01 09:07:03+00:00,1,1.0,x,True,1\nc5,1,2021-03-01 09:55:19+00:00,1,,1,True,18446744073709551615\nc5,1,2021-03-01 07:14:22+00:00,1,1.0,x,True,1\nc5,1,2021-03-01 08:31:10+00:00,1,1.0,1,True,1\n";
  const std::string f14 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 06:09:19+00:00,,-1,9223372036854775808,-1,18446744073709551615,9223372036854775808\nc1,1,2021-03-01 09:27:05+00:00,,10000000000000000000,,,12345678901234567890,\nc1,2,2021-03-01 07:11:09+00:00,,10000000000000000000,9223372036854775808,,12345678901234567890,<NA>\nc1,3,2021-03-01 08:26:01+00:00,10000000000000000000,10000000000000000000,9223372036854775808,9223372036854775808,0,<NA>\nc1,2,2021-03-01 06:07:41+00:00,,10000000000000000000,<NA>,,NULL,\nc2,4,2021-03-01 10:08:30+00:00,,,nan,-1,0,<NA>\nc2,4,2021-03-01 06:57:50+00:00,,10000000000000000000,9223372036854775808,12345678901234567890,18446744073709551615,\nc2,3,2021-03-01 10:32:06+00:00,,10000000000000000000,9223372036854775808,9223372036854775808,18446744073709551615,<NA>\nc2,3,2021-03-01 06:10:41+00:00,10000000000000000000,10000000000000000000,9223372036854775808,-nan,12345678901234567890,\nc2,4,2021-03-01 09:16:03+00:00,12345678901234567890,-1,,-1,12345678901234567890,12345678901234567890\nc3,1,2021-03-01 06:19:17+00:00,,-1,9223372036854775808,,0,<NA>\nc3,2,2021-03-01 07:33:53+00:00,,,9223372036854775808,,18446744073709551615,18446744073709551615\n";
  const std::string f15 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 07:52:02+00:00,10000000000000000000,9223372036854775808,,<NA>,0,NaN\nc0,2,2021-03-01 11:28:05+00:00,10000000000000000000,9223372036854775808,9223372036854775808,0,,12345678901234567890\nc0,1,2021-03-01 07:09:50+00:00,,-1,12345678901234567890,0,12,12345678901234567890\nc0,3,2021-03-01 06:22:47+00:00,,9223372036854775808,12345678901234567890,NA,NA,\nc0,3,2021-03-01 09:54:37+00:00,,18446744073709551615,,-1,3,12345678901234567890\nc0,3,2021-03-01 09:43:26+00:00,,-1,N/A,-1,12,12345678901234567890\nc1,3,2021-03-01 06:15:43+00:00,10000000000000000000,10000000000000000000,12345678901234567890,0,12,12345678901234567890\nc1,3,2021-03-01 07:18:45+00:00,,9223372036854775808,12345678901234567890,-1,-1,12345678901234567890\nc1,1,2021-03-01 07:58:14+00:00,10000000000000000000,18446744073709551615,12345678901234567890,18446744073709551615,12,12345678901234567890\nc1,4,2021-03-01 09:32:16+00:00,,10000000000000000000,N/A,-1,3,NaN\nc1,2,2021-03-01 08:13:03+00:00,,9223372036854775808,N/A,NA,0,12345678901234567890\nc1,4,2021-03-01 06:16:35+00:00,10000000000000000000,9223372036854775808,N/A,<NA>,3,12345678901234567890\nc2,2,2021-03-01 10:53:06+00:00,10000000000000000000,9223372036854775808,N/A,0,12,12345678901234567890\nc2,2,2021-03-01 10:38:15+00:00,,9223372036854775808,N/A,18446744073709551615,-1,12345678901234567890\nc2,1,2021-03-01 06:04:11+00:00,,-1,12345678901234567890,-1,-1,12345678901234567890\nc2,4,2021-03-01 11:27:45+00:00,10000000000000000000,9223372036854775808,,0,NA,12345678901234567890\nc2,1,2021-03-01 08:54:19+00:00,10000000000000000000,18446744073709551615,9223372036854775808,18446744073709551615,-1,12345678901234567890\n";
  const std::string f16 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 10:13:27+00:00,3,-7,,10000000000000000000,,#N/A\nc1,2,2021-03-01 07:42:26+00:00,10000000000000000000,10000000000000000000,NA,,-1,\nc0,2,2021-03-01 07:11:27+00:00,9223372036854775808,-7,9223372036854775808,10000000000000000000,-1,\nc1,1,2021-03-01 06:51:52+00:00,9223372036854775808,10000000000000000000,,18446744073709551615,,10000000000000000000\nc0,2,2021-03-01 08:03:38+00:00,3,-7,,18446744073709551615,NA,\nc1,1,2021-03-01 06:15:10+00:00,3,10000000000000000000,NA,10000000000000000000,NA,\nc0,2,2021-03-01 07:28:57+00:00,10000000000000000000,-7,12345678901234567890,-9223372036854775808,12,#N/A\nc0,2,2021-03-01 07:55:11+00:00,,10000000000000000000,12345678901234567890,None,12,\nc0,1,2021-03-01 07:18:48+00:00,10000000000000000000,10000000000000000000,9223372036854775808,12345678901234567890,0,10000000000000000000\nc1,2,2021-03-01 08:51:47+00:00,3,-7,NA,10000000000000000000,12,\nc1,3,2021-03-01 08:11:00+00:00,10000000000000000000,10000000000000000000,NA,10000000000000000000,3,\n";
  const std::string f17 = "cid,act,ts,K1,K2,K3,K4,K5,K6\nc0,d,2021-03-01 09:54:13+00:00,10000000000000000000,18446744073709551615,12345678901234567890,12345678901234567890,18446744073709551615,3\nc1,b,2021-03-01 06:08:06+00:00,3,-1,N/A,null,18446744073709551615,3\nc1,d,2021-03-01 10:12:37+00:00,,18446744073709551615,12345678901234567890,18446744073709551615,-7,\nc1,b,2021-03-01 08:31:33+00:00,9223372036854775808,10000000000000000000,10000000000000000000,-9223372036854775808,0,0\nc1,d,2021-03-01 06:18:47+00:00,9223372036854775808,-1,10000000000000000000,-9223372036854775808,null,3\nc1,a,2021-03-01 08:59:00+00:00,,,N/A,-9223372036854775808,0,12345678901234567890\nc2,a,2021-03-01 09:17:14+00:00,10000000000000000000,-1,10000000000000000000,-9223372036854775808,0,\nc2,b,2021-03-01 09:49:35+00:00,,,12345678901234567890,null,10000000000000000000,\nc3,d,2021-03-01 09:13:55+00:00,10000000000000000000,-1,,0,0,12345678901234567890\nc3,c,2021-03-01 09:50:03+00:00,3,-1,10000000000000000000,12345678901234567890,,0\nc3,d,2021-03-01 08:23:15+00:00,3,,10000000000000000000,,-7,12345678901234567890\nc3,c,2021-03-01 07:35:23+00:00,,9223372036854775808,#N/A,0,9223372036854775808,12345678901234567890\nc3,b,2021-03-01 09:18:01+00:00,,9223372036854775808,10000000000000000000,18446744073709551615,18446744073709551615,\nc4,d,2021-03-01 08:10:44+00:00,0,,12345678901234567890,0,10000000000000000000,\nc4,a,2021-03-01 09:24:55+00:00,10000000000000000000,9223372036854775808,12345678901234567890,12345678901234567890,18446744073709551615,\nc4,a,2021-03-01 11:18:21+00:00,10000000000000000000,-1,12345678901234567890,-9223372036854775808,0,12345678901234567890\nc4,b,2021-03-01 08:08:41+00:00,3,,10000000000000000000,null,10000000000000000000,12345678901234567890\nc5,c,2021-03-01 08:45:24+00:00,9223372036854775808,-1,12345678901234567890,12345678901234567890,<NA>,0\nc5,c,2021-03-01 08:11:10+00:00,9223372036854775808,,N/A,-9223372036854775808,10000000000000000000,\n";
  const std::string f18 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,True,2021-03-01 08:40:36+00:00,12345678901234567890,-9223372036854775808,0,0,,10000000000000000000\nc0,False,2021-03-01 10:24:29+00:00,,,None,0,,\nc0,False,2021-03-01 09:31:11+00:00,,,#N/A,9223372036854775808,,0\nc0,True,2021-03-01 06:41:11+00:00,12345678901234567890,12345678901234567890,12345678901234567890,0,,NaN\nc1,True,2021-03-01 06:40:22+00:00,0,-9223372036854775808,#N/A,0,12345678901234567890,NaN\nc1,True,2021-03-01 06:32:48+00:00,0,12345678901234567890,None,-1,18446744073709551615,NaN\nc1,True,2021-03-01 07:09:53+00:00,12345678901234567890,12345678901234567890,12345678901234567890,nan,,<NA>\nc2,False,2021-03-01 08:29:30+00:00,12345678901234567890,12345678901234567890,0,9223372036854775808,,\nc2,True,2021-03-01 06:18:14+00:00,0,,#N/A,#N/A,,9223372036854775808\nc3,False,2021-03-01 11:03:27+00:00,12345678901234567890,,,9223372036854775808,-7,10000000000000000000\nc3,True,2021-03-01 09:55:36+00:00,12345678901234567890,12345678901234567890,,#N/A,18446744073709551615,<NA>\nc4,False,2021-03-01 07:52:32+00:00,0,-9223372036854775808,,#N/A,10000000000000000000,\nc4,False,2021-03-01 06:17:29+00:00,,,,,,10000000000000000000\nc4,True,2021-03-01 09:06:27+00:00,,12345678901234567890,#N/A,#N/A,,9223372036854775808\nc4,False,2021-03-01 07:04:11+00:00,,-9223372036854775808,12345678901234567890,0,10000000000000000000,10000000000000000000\n";
  const std::string f19 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 06:55:28+00:00,0,,10000000000000000000,10000000000000000000,-1,\nc0,2,2021-03-01 09:20:06+00:00,10000000000000000000,,#N/A,10000000000000000000,,0\nc0,1,2021-03-01 09:24:45+00:00,18446744073709551615,,18446744073709551615,0,,12345678901234567890\nc0,3,2021-03-01 11:32:04+00:00,,,18446744073709551615,18446744073709551615,,12345678901234567890\nc1,4,2021-03-01 09:08:10+00:00,18446744073709551615,9223372036854775808,18446744073709551615,nan,,\nc1,4,2021-03-01 08:25:47+00:00,18446744073709551615,10000000000000000000,n/a,18446744073709551615,,12345678901234567890\nc1,2,2021-03-01 08:48:07+00:00,18446744073709551615,9223372036854775808,9223372036854775808,,10000000000000000000,0\nc1,2,2021-03-01 11:18:18+00:00,0,10000000000000000000,10000000000000000000,-1,,12345678901234567890\nc1,1,2021-03-01 08:01:56+00:00,18446744073709551615,,9223372036854775808,nan,,\nc2,3,2021-03-01 10:26:47+00:00,0,,9223372036854775808,NA,,3\nc2,3,2021-03-01 09:58:27+00:00,0,,10000000000000000000,,,12345678901234567890\nc2,2,2021-03-01 06:06:22+00:00,,,18446744073709551615,,,\nc2,1,2021-03-01 09:24:28+00:00,18446744073709551615,10000000000000000000,18446744073709551615,,,\nc2,2,2021-03-01 07:19:45+00:00,,,10000000000000000000,NA,-1,3\nc3,1,2021-03-01 08:16:38+00:00,0,,9223372036854775808,NA,10000000000000000000,\nc4,2,2021-03-01 07:09:59+00:00,0,,NULL,NA,,12345678901234567890\nc4,1,2021-03-01 06:47:23+00:00,18446744073709551615,10000000000000000000,18446744073709551615,10000000000000000000,,0\nc4,4,2021-03-01 09:35:27+00:00,10000000000000000000,,18446744073709551615,0,10000000000000000000,0\nc4,4,2021-03-01 07:39:50+00:00,18446744073709551615,,9223372036854775808,,-1,\nc4,2,2021-03-01 10:07:41+00:00,10000000000000000000,,18446744073709551615,NA,,3\nc4,4,2021-03-01 10:26:43+00:00,0,10000000000000000000,NULL,,10000000000000000000,3\n";
  const std::string f20 = "case,act,ts,I,U,F,B,S,E\nc0,d,2021-03-01 09:05:44+00:00,10,9223372036854775808,10.25,False,9,\nc0,b,2021-03-01 11:22:32+00:00,10,7,,True,,b\nc0,a,2021-03-01 08:00:00+00:00,2,7,1e3,False,,a\nc0,c,2021-03-01 08:38:37+00:00,9,7,-3.0,True,9,\nc0,d,2021-03-01 09:42:46+00:00,2,7,,False,10,\nc1,b,2021-03-01 06:00:00+00:00,2,7,2.5,False,100,a\nc1,d,2021-03-01 10:03:18+00:00,-3,7,-3.0,False,9,\nc2,d,2021-03-01 10:12:24+00:00,-3,7,100.0,False,10,b\nc2,a,2021-03-01 10:39:30+00:00,100,9223372036854775808,-3.0,False,a b,b\nc2,d,2021-03-01 09:31:37+00:00,9,9223372036854775808,100.0,False,x,a\nc2,b,2021-03-01 06:48:11+00:00,2,7,2.5,False,a b,b\nc2,d,2021-03-01 06:29:54+00:00,2,9223372036854775808,-3.0,False,Y,\nc3,a,2021-03-01 07:43:54+00:00,100,7,10.25,True,9,b\nc3,d,2021-03-01 08:43:10+00:00,2,7,9.5,False,100,b\n";
  const std::string f21 = "case,act,ts,I,U,F,B,S,E\nc0,d,2021-03-01 06:00:00+00:00,-12,12345678901234567890,10.25,True,10,\nc0,d,2021-03-01 08:52:03+00:00,10,10000000000000000000,1e3,True,Y,\nc0,c,2021-03-01 07:59:07+00:00,100,12345678901234567890,,False,x,a\nc1,b,2021-03-01 06:00:00+00:00,2,18446744073709551615,-3.0,True,9,a\nc1,d,2021-03-01 07:00:00+00:00,2,12345678901234567890,2.5,False,x,a\nc1,d,2021-03-01 07:34:27+00:00,2,12345678901234567890,100.0,True,a b,b\nc1,d,2021-03-01 10:41:15+00:00,2,7,-3.0,False,100,b\nc2,b,2021-03-01 06:07:10+00:00,2,12345678901234567891,100.0,True,100,\nc2,a,2021-03-01 09:06:53+00:00,2,9223372036854775808,2.5,False,,a\nc2,c,2021-03-01 09:20:33+00:00,-12,18446744073709551615,9.5,False,x,\nc3,d,2021-03-01 06:00:00+00:00,2,9223372036854775808,10.25,True,x,\nc3,c,2021-03-01 07:00:00+00:00,10,10000000000000000000,-3.0,False,,a\nc3,a,2021-03-01 08:00:00+00:00,10,12345678901234567891,9.5,True,,a\nc3,c,2021-03-01 10:29:53+00:00,100,9223372036854775808,,True,,a\nc3,b,2021-03-01 10:20:03+00:00,-12,7,100.0,True,a b,b\nc4,b,2021-03-01 07:21:19+00:00,-12,18446744073709551615,10.25,True,100,\nc4,c,2021-03-01 07:58:45+00:00,100,12345678901234567890,-3.0,False,100,\nc4,a,2021-03-01 09:07:47+00:00,100,10000000000000000000,9.5,True,10,\nc5,a,2021-03-01 08:02:26+00:00,2,12345678901234567891,2.5,True,100,b\nc5,d,2021-03-01 06:42:41+00:00,-12,18446744073709551615,2.5,False,9,\nc5,d,2021-03-01 08:00:00+00:00,100,9223372036854775808,1e3,False,x,\nc5,a,2021-03-01 07:36:59+00:00,10,9223372036854775808,,False,,\nc6,b,2021-03-01 06:23:56+00:00,-12,18446744073709551615,-3.0,False,10,b\n";
  const std::string f22 = "case,act,ts,I,U,F,B,S,E\nc0,d,2021-03-01 06:41:02+00:00,-3,7,1e3,True,x,\nc0,c,2021-03-01 06:54:52+00:00,9,12345678901234567891,-3.0,False,100,\nc0,d,2021-03-01 07:22:17+00:00,2,10000000000000000000,2.5,False,9,\nc0,b,2021-03-01 09:00:00+00:00,2,18446744073709551615,9.5,True,x,\nc1,c,2021-03-01 08:08:03+00:00,10,9223372036854775808,10.25,False,a b,b\nc1,b,2021-03-01 07:00:00+00:00,-3,12345678901234567890,10.25,True,10,\nc1,c,2021-03-01 07:54:24+00:00,100,9223372036854775808,100.0,True,100,\nc1,d,2021-03-01 08:18:55+00:00,2,9223372036854775808,1e3,False,10,b\nc2,b,2021-03-01 06:00:00+00:00,9,12345678901234567891,100.0,True,100,\nc2,b,2021-03-01 07:39:08+00:00,2,9223372036854775808,-3.0,False,9,\nc2,d,2021-03-01 06:45:21+00:00,2,12345678901234567891,1e3,False,10,b\nc2,a,2021-03-01 06:47:06+00:00,9,12345678901234567890,9.5,False,,\nc2,b,2021-03-01 10:00:00+00:00,-3,12345678901234567890,100.0,True,9,\nc3,a,2021-03-01 08:58:54+00:00,10,18446744073709551615,100.0,True,x,b\nc3,a,2021-03-01 11:03:41+00:00,100,9223372036854775808,100.0,True,10,\nc3,b,2021-03-01 07:57:54+00:00,10,12345678901234567890,2.5,False,x,\n";
  const std::string f23 = "case,act,ts,I,U,F,B,S,E\nc0,d,2021-03-01 09:56:03+00:00,2,12345678901234567891,2.5,True,100,\nc0,a,2021-03-01 06:24:53+00:00,11,18446744073709551615,1e3,False,x,c\nc0,c,2021-03-01 09:45:40+00:00,2,9223372036854775808,9.5,False,,c\nc1,b,2021-03-01 08:13:01+00:00,100,18446744073709551615,2.5,True,9,c\nc1,a,2021-03-01 08:24:18+00:00,11,12345678901234567891,10.25,False,a b,\nc2,a,2021-03-01 10:50:17+00:00,100,9223372036854775808,9.5,True,x,\nc3,b,2021-03-01 07:47:43+00:00,100,9223372036854775808,10.25,True,,c\nc4,d,2021-03-01 06:26:28+00:00,10,18446744073709551615,10.25,False,9,c\nc5,b,2021-03-01 10:07:07+00:00,9,18446744073709551615,1e3,True,9,\n";
  const std::string f24 = "case,act,ts,I,U,F,B,S,E\nc0,d,2021-03-01 07:06:33+00:00,9,7,2.5,False,10,a\nc0,b,2021-03-01 06:48:57+00:00,9,18446744073709551615,2.5,True,10,b\nc0,d,2021-03-01 07:36:16+00:00,9,9223372036854775808,9.5,True,a b,\nc1,a,2021-03-01 06:00:00+00:00,9,9223372036854775808,9.5,False,Y,\nc1,c,2021-03-01 09:33:36+00:00,100,7,2.5,False,x,\nc1,a,2021-03-01 11:04:21+00:00,-12,9223372036854775808,9.5,True,a b,\n";
  const std::string f25 = "case,act,ts,I,U,F,B,S,E\nc0,d,2021-03-01 06:57:34+00:00,10,9223372036854775808,9.5,True,9,a\nc0,d,2021-03-01 07:32:03+00:00,-3,12345678901234567890,100.0,True,9,\nc0,a,2021-03-01 08:00:27+00:00,11,9223372036854775808,100.0,True,9,b\nc0,a,2021-03-01 09:00:00+00:00,10,9223372036854775808,9.5,False,10,\nc0,c,2021-03-01 07:17:58+00:00,-3,10000000000000000000,100.0,False,10,\nc1,c,2021-03-01 06:00:00+00:00,10,9223372036854775808,100.0,False,9,a\nc1,c,2021-03-01 08:41:57+00:00,-3,9223372036854775808,9.5,False,10,b\nc1,a,2021-03-01 08:00:00+00:00,-3,10000000000000000000,100.0,False,10,a\nc1,c,2021-03-01 07:50:06+00:00,10,9223372036854775808,100.0,False,9,b\nc2,a,2021-03-01 07:28:34+00:00,11,9223372036854775808,100.0,False,10,a\nc2,a,2021-03-01 10:01:56+00:00,11,9223372036854775808,100.0,True,10,\nc2,b,2021-03-01 08:00:00+00:00,10,10000000000000000000,100.0,False,9,\nc3,a,2021-03-01 06:43:17+00:00,11,10000000000000000000,9.5,True,9,\nc3,c,2021-03-01 07:44:57+00:00,-3,12345678901234567890,100.0,True,9,a\nc4,a,2021-03-01 10:29:15+00:00,-3,9223372036854775808,9.5,False,10,\nc4,a,2021-03-01 09:20:29+00:00,-3,10000000000000000000,9.5,False,10,b\nc4,a,2021-03-01 08:00:00+00:00,-3,9223372036854775808,100.0,True,10,\n";
  const std::string f26 = "case,act,ts,I,U,F,B,S,E\nc0,d,2021-03-01 11:27:21+00:00,11,7,10.25,False,x,c\nc0,d,2021-03-01 07:07:12+00:00,100,9223372036854775808,100.0,True,x,c\nc0,b,2021-03-01 07:14:47+00:00,11,12345678901234567890,100.0,False,Y,c\nc1,a,2021-03-01 11:26:03+00:00,100,10000000000000000000,100.0,False,100,c\nc1,d,2021-03-01 07:00:00+00:00,100,7,10.25,False,Y,\nc1,a,2021-03-01 09:50:32+00:00,100,10000000000000000000,10.25,True,9,\nc1,b,2021-03-01 06:11:22+00:00,11,7,100.0,False,x,c\nc2,c,2021-03-01 06:00:00+00:00,100,9223372036854775808,10.25,True,9,c\nc3,a,2021-03-01 08:09:14+00:00,100,10000000000000000000,100.0,False,Y,c\nc3,c,2021-03-01 10:40:35+00:00,11,7,10.25,False,x,c\nc3,d,2021-03-01 08:00:00+00:00,100,12345678901234567891,10.25,True,9,\nc3,b,2021-03-01 11:11:23+00:00,100,12345678901234567890,100.0,False,9,\nc3,a,2021-03-01 08:49:34+00:00,11,12345678901234567891,10.25,True,100,\n";
  const std::string f27 = "case,act,ts,K1,K2\nc0,D,2021-03-09 17:21:00+00:00,z,7\nc1,D,2021-03-04 11:55:00+00:00,x,7\nc2,A,2021-03-07 11:57:00+00:00,y,2\nc3,C,2021-03-04 13:25:00+00:00,x,\nc4,B,2021-03-07 11:21:00+00:00,y,2\nc5,B,2021-03-01 22:44:00+00:00,x,1\n";
  const std::string f28 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 07:05:54+00:00,,10000000000000000000,12345678901234567890,12345678901234567890,nan,-nan\nc0,2,2021-03-01 09:34:55+00:00,10000000000000000000,12345678901234567890,NaN,-7,,12345678901234567890\nc0,2,2021-03-01 10:49:00+00:00,,10000000000000000000,12345678901234567890,null,nan,12345678901234567890\nc0,1,2021-03-01 11:19:19+00:00,10000000000000000000,-9223372036854775808,12345678901234567890,nan,,12345678901234567890\nc0,2,2021-03-01 11:24:56+00:00,3,-9223372036854775808,12345678901234567890,null,10000000000000000000,12345678901234567890\nc1,3,2021-03-01 08:22:14+00:00,,-9223372036854775808,12345678901234567890,nan,10000000000000000000,12345678901234567890\n";
  const std::string f29 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 06:46:21+00:00,,-7,18446744073709551615,-7,12345678901234567890,n/a\nc1,1,2021-03-01 08:48:17+00:00,12345678901234567890,-7,18446744073709551615,12345678901234567890,12345678901234567890,12345678901234567890\nc1,2,2021-03-01 11:30:55+00:00,3,10000000000000000000,NaN,10000000000000000000,18446744073709551615,NaN\n";
  const std::string f30 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 09:23:52+00:00,0,9223372036854775808,,NaN,#NA,9223372036854775808\nc0,2,2021-03-01 07:15:39+00:00,,,0,nan,<NA>,null\nc0,1,2021-03-01 06:03:30+00:00,9223372036854775808,-9223372036854775808,0,-7,12345678901234567890,NA\nc0,3,2021-03-01 10:34:35+00:00,9223372036854775808,-9223372036854775808,0,0,#NA,NA\nc0,4,2021-03-01 11:30:14+00:00,,,18446744073709551615,nan,#NA,9223372036854775808\nc1,4,2021-03-01 11:02:42+00:00,9223372036854775808,,NULL,nan,12345678901234567890,9223372036854775808\nc1,2,2021-03-01 09:26:59+00:00,9223372036854775808,12345678901234567890,12345678901234567890,,12345678901234567890,NA\nc1,3,2021-03-01 10:06:51+00:00,,-9223372036854775808,0,12345678901234567890,#NA,9223372036854775808\nc2,2,2021-03-01 07:31:59+00:00,0,12345678901234567890,12345678901234567890,12345678901234567890,null,9223372036854775808\nc2,4,2021-03-01 06:28:02+00:00,9223372036854775808,12345678901234567890,NULL,12345678901234567890,12345678901234567890,9223372036854775808\nc3,4,2021-03-01 10:36:29+00:00,0,,18446744073709551615,9223372036854775808,12345678901234567890,null\nc3,4,2021-03-01 09:29:31+00:00,9223372036854775808,12345678901234567890,18446744073709551615,,12345678901234567890,\nc4,2,2021-03-01 07:51:56+00:00,9223372036854775808,9223372036854775808,18446744073709551615,nan,0,9223372036854775808\nc4,4,2021-03-01 09:50:20+00:00,9223372036854775808,12345678901234567890,12345678901234567890,,<NA>,null\nc4,2,2021-03-01 08:25:40+00:00,,,0,9223372036854775808,<NA>,9223372036854775808\n";
  const std::string f31 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 08:31:23+00:00,,-1,12345678901234567890,12345678901234567890,,\nc0,2,2021-03-01 07:47:15+00:00,9223372036854775808,18446744073709551615,9223372036854775808,12345678901234567890,,18446744073709551615\nc0,1,2021-03-01 06:35:42+00:00,9223372036854775808,18446744073709551615,0,-7,,\nc0,1,2021-03-01 10:54:40+00:00,,-1,0,,,18446744073709551615\nc0,1,2021-03-01 08:18:07+00:00,18446744073709551615,-1,12345678901234567890,12345678901234567890,,\nc0,3,2021-03-01 09:40:02+00:00,,18446744073709551615,12345678901234567890,0,,12345678901234567890\nc1,4,2021-03-01 08:10:58+00:00,9223372036854775808,18446744073709551615,,-7,,\nc1,2,2021-03-01 06:38:57+00:00,,-1,0,n/a,,\nc2,4,2021-03-01 09:52:13+00:00,,-1,12345678901234567890,nan,99999999999999999999,\nc2,4,2021-03-01 06:28:47+00:00,,18446744073709551615,12345678901234567890,10000000000000000000,,\nc2,2,2021-03-01 09:10:59+00:00,18446744073709551615,-1,18446744073709551615,12345678901234567890,,18446744073709551615\nc2,1,2021-03-01 10:21:19+00:00,9223372036854775808,18446744073709551615,12345678901234567890,10000000000000000000,,12345678901234567890\nc2,1,2021-03-01 07:15:06+00:00,9223372036854775808,-1,0,n/a,,\nc3,3,2021-03-01 08:04:13+00:00,,-1,9223372036854775808,0,,12345678901234567890\nc3,4,2021-03-01 06:53:55+00:00,9223372036854775808,18446744073709551615,9223372036854775808,-7,1,\nc3,2,2021-03-01 08:44:57+00:00,,-1,9223372036854775808,10000000000000000000,,18446744073709551615\nc3,2,2021-03-01 10:49:42+00:00,,-1,12345678901234567890,10000000000000000000,99999999999999999999,\nc3,4,2021-03-01 07:32:56+00:00,18446744073709551615,18446744073709551615,,10000000000000000000,,\nc4,1,2021-03-01 07:22:48+00:00,9223372036854775808,18446744073709551615,9223372036854775808,n/a,99999999999999999999,\nc4,2,2021-03-01 10:55:04+00:00,18446744073709551615,18446744073709551615,12345678901234567890,-7,1,\nc4,2,2021-03-01 07:34:25+00:00,9223372036854775808,18446744073709551615,0,12345678901234567890,1,12345678901234567890\nc4,3,2021-03-01 10:06:53+00:00,,18446744073709551615,18446744073709551615,n/a,,18446744073709551615\nc4,4,2021-03-01 09:09:09+00:00,18446744073709551615,18446744073709551615,0,10000000000000000000,,\nc4,1,2021-03-01 06:35:29+00:00,9223372036854775808,-1,9223372036854775808,-7,,18446744073709551615\n";
  const std::string f32 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc2,1,2021-03-01 06:11:57+00:00,,10000000000000000000,NA,n/a,N/A,\nc2,2,2021-03-01 10:26:58+00:00,0,10000000000000000000,NA,-1,9223372036854775808,3\nc3,1,2021-03-01 06:50:51+00:00,,-7,NULL,<NA>,#N/A,0\nc3,1,2021-03-01 09:43:53+00:00,,10000000000000000000,9223372036854775808,,None,0\nc3,1,2021-03-01 07:47:40+00:00,0,10000000000000000000,9223372036854775808,10000000000000000000,9223372036854775808,9223372036854775808\nc4,2,2021-03-01 06:24:56+00:00,0,-7,,-1,#N/A,3\nc1,2,2021-03-01 06:00:14+00:00,3,18446744073709551615,NULL,10000000000000000000,None,3\nc0,1,2021-03-01 10:24:53+00:00,9223372036854775808,10000000000000000000,NA,9223372036854775808,#N/A,3\nc5,2,2021-03-01 09:17:21+00:00,0,-7,NULL,-1,None,\nc3,3,2021-03-01 10:03:08+00:00,18446744073709551615,18446744073709551615,9223372036854775808,9223372036854775808,None,9223372036854775808\nc5,3,2021-03-01 11:21:45+00:00,12345678901234567890,-7,9223372036854775808,10000000000000000000,None,3\nc2,4,2021-03-01 11:20:17+00:00,18446744073709551615,18446744073709551615,9223372036854775808,9223372036854775808,#N/A,\nc5,4,2021-03-01 11:28:38+00:00,,18446744073709551615,12345678901234567890,0,#N/A,9223372036854775808\nc2,1,2021-03-01 07:45:23+00:00,,18446744073709551615,NULL,10000000000000000000,None,9223372036854775808\nc5,4,2021-03-01 09:16:48+00:00,,18446744073709551615,9223372036854775808,,18446744073709551615,3\nc5,1,2021-03-01 08:46:12+00:00,,-7,9223372036854775808,9223372036854775808,18446744073709551615,0\nc3,1,2021-03-01 09:51:56+00:00,0,-7,12345678901234567890,9223372036854775808,9223372036854775808,9223372036854775808\nc3,3,2021-03-01 11:33:10+00:00,9223372036854775808,18446744073709551615,NA,,12345678901234567890,9223372036854775808\nc2,1,2021-03-01 09:23:47+00:00,0,-7,NA,,None,9223372036854775808\nc2,3,2021-03-01 09:46:06+00:00,0,-7,,9223372036854775808,18446744073709551615,0\nc5,3,2021-03-01 07:45:47+00:00,0,10000000000000000000,NA,9223372036854775808,#N/A,9223372036854775808\n";
  const std::string f33 = "case,act,ts,K1,K2\nc0,2,2021-03-08 21:59:00+00:00,z,\nc1,3,2021-03-02 22:37:00+00:00,y,1\nc2,4,2021-03-09 20:34:00+00:00,y,1\nc3,2,2021-03-02 10:12:00+00:00,y,2\nc4,1,2021-03-06 16:50:00+00:00,z,2\nc5,4,2021-03-05 12:43:00+00:00,y,7\nc6,2,2021-03-05 16:56:00+00:00,y,2\n";
  const std::string f34 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 10:05:07+00:00,,10000000000000000000,nan,9223372036854775808,,18446744073709551615\nc1,2,2021-03-01 07:48:06+00:00,18446744073709551615,,9223372036854775808,,,18446744073709551615\nc1,3,2021-03-01 10:29:48+00:00,,,,-7,,N/A\nc2,2,2021-03-01 08:41:22+00:00,,,9223372036854775808,0,99999999999999999999,18446744073709551615\nc2,3,2021-03-01 08:24:28+00:00,18446744073709551615,10000000000000000000,9223372036854775808,12345678901234567890,,N/A\nc2,4,2021-03-01 08:18:36+00:00,18446744073709551615,,9223372036854775808,0,1,N/A\nc2,3,2021-03-01 08:57:11+00:00,18446744073709551615,-1,nan,#NA,,18446744073709551615\n";
  const std::string f35 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 10:44:42+00:00,10000000000000000000,9223372036854775808,,-9223372036854775808,,10000000000000000000\nc1,1,2021-03-01 08:10:29+00:00,0,12345678901234567890,,0,1,0\nc1,2,2021-03-01 06:30:00+00:00,,12345678901234567890,10000000000000000000,12345678901234567890,,10000000000000000000\nc2,2,2021-03-01 09:20:35+00:00,,12345678901234567890,n/a,0,99999999999999999999,9223372036854775808\nc2,3,2021-03-01 07:03:58+00:00,3,-1,10000000000000000000,0,,0\nc2,3,2021-03-01 10:14:40+00:00,,-1,,12345678901234567890,,10000000000000000000\nc2,4,2021-03-01 08:33:14+00:00,,9223372036854775808,10000000000000000000,12345678901234567890,,10000000000000000000\nc2,3,2021-03-01 08:23:48+00:00,,9223372036854775808,n/a,0,1,\nc2,2,2021-03-01 08:04:51+00:00,3,-1,n/a,-9223372036854775808,,0\n";
  const std::string f36 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc1,1,2021-03-01 07:51:55+00:00,,10000000000000000000,9223372036854775808,#N/A,-9223372036854775808,NaN\nc0,2,2021-03-01 07:01:23+00:00,0,10000000000000000000,nan,-7,-9223372036854775808,9223372036854775808\nc1,3,2021-03-01 07:16:14+00:00,,12345678901234567890,18446744073709551615,12345678901234567890,-9223372036854775808,9223372036854775808\nc1,2,2021-03-01 10:47:18+00:00,0,-7,nan,,18446744073709551615,9223372036854775808\nc1,2,2021-03-01 10:52:32+00:00,,10000000000000000000,None,12345678901234567890,-9223372036854775808,NaN\nc0,1,2021-03-01 07:15:44+00:00,12345678901234567890,12345678901234567890,12345678901234567890,9223372036854775808,18446744073709551615,N/A\nc0,1,2021-03-01 07:16:55+00:00,,,None,12345678901234567890,-9223372036854775808,9223372036854775808\nc0,3,2021-03-01 10:52:17+00:00,12345678901234567890,,9223372036854775808,0,18446744073709551615,None\nc1,1,2021-03-01 06:18:05+00:00,,10000000000000000000,18446744073709551615,0,-9223372036854775808,9223372036854775808\nc1,3,2021-03-01 07:14:35+00:00,,12345678901234567890,9223372036854775808,0,18446744073709551615,9223372036854775808\n";
  const std::string f37 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 06:49:12+00:00,10000000000000000000,,12345678901234567890,18446744073709551615,0,12345678901234567890\nc1,2,2021-03-01 09:39:19+00:00,,,null,18446744073709551615,0,12345678901234567890\nc2,2,2021-03-01 08:01:12+00:00,10000000000000000000,,10000000000000000000,18446744073709551615,12345678901234567890,#N/A\nc0,3,2021-03-01 06:56:20+00:00,,,12345678901234567890,9223372036854775808,,12345678901234567890\nc0,4,2021-03-01 10:21:31+00:00,,10000000000000000000,12345678901234567890,NaN,,12345678901234567890\n";
  const std::string f38 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 11:19:53+00:00,12345678901234567890,12345678901234567890,<NA>,-1,12345678901234567890,9223372036854775808\nc0,1,2021-03-01 08:05:14+00:00,9223372036854775808,10000000000000000000,0,9223372036854775808,12345678901234567890,\nc0,2,2021-03-01 09:32:28+00:00,,10000000000000000000,NA,0,10000000000000000000,0\nc1,2,2021-03-01 09:51:36+00:00,12345678901234567890,-9223372036854775808,NA,0,12345678901234567890,9223372036854775808\nc2,3,2021-03-01 06:51:37+00:00,9223372036854775808,10000000000000000000,NA,-1,12345678901234567890,null\nc2,2,2021-03-01 06:52:41+00:00,9223372036854775808,12345678901234567890,10000000000000000000,-1,10000000000000000000,12345678901234567890\nc2,1,2021-03-01 09:09:32+00:00,12345678901234567890,12345678901234567890,10000000000000000000,12345678901234567890,12345678901234567890,null\nc3,1,2021-03-01 10:46:05+00:00,,12345678901234567890,9223372036854775808,9223372036854775808,12345678901234567890,9223372036854775808\nc3,2,2021-03-01 06:33:26+00:00,,10000000000000000000,NaN,-1,10000000000000000000,0\nc4,1,2021-03-01 11:01:26+00:00,,10000000000000000000,9223372036854775808,-1,10000000000000000000,9223372036854775808\nc4,3,2021-03-01 09:31:12+00:00,,10000000000000000000,,null,10000000000000000000,9223372036854775808\nc4,2,2021-03-01 11:21:33+00:00,,12345678901234567890,0,0,10000000000000000000,-nan\nc5,2,2021-03-01 09:28:24+00:00,,12345678901234567890,0,-1,12345678901234567890,\nc5,3,2021-03-01 07:56:12+00:00,,12345678901234567890,,,10000000000000000000,9223372036854775808\nc5,3,2021-03-01 10:07:27+00:00,,12345678901234567890,,12345678901234567890,12345678901234567890,0\n";
  const std::string f39 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 10:14:18+00:00,10000000000000000000,,#NA,18446744073709551615,10000000000000000000,18446744073709551615\nc0,2,2021-03-01 10:37:20+00:00,,12345678901234567890,18446744073709551615,,10000000000000000000,0\nc0,1,2021-03-01 07:40:50+00:00,0,9223372036854775808,#NA,NA,#NA,0\nc0,3,2021-03-01 07:41:40+00:00,10000000000000000000,-7,#NA,-1,18446744073709551615,0\nc0,4,2021-03-01 10:03:53+00:00,10000000000000000000,12345678901234567890,#NA,NA,10000000000000000000,0\nc1,3,2021-03-01 06:49:31+00:00,10000000000000000000,,#NA,,0,NA\nc1,1,2021-03-01 11:25:11+00:00,0,9223372036854775808,#NA,18446744073709551615,10000000000000000000,18446744073709551615\nc2,3,2021-03-01 07:26:00+00:00,10000000000000000000,,18446744073709551615,10000000000000000000,18446744073709551615,0\nc2,3,2021-03-01 10:48:33+00:00,0,9223372036854775808,#NA,18446744073709551615,18446744073709551615,0\nc2,3,2021-03-01 06:32:31+00:00,0,12345678901234567890,#NA,0,-9223372036854775808,18446744073709551615\nc2,2,2021-03-01 07:43:52+00:00,0,-7,#NA,0,0,0\nc3,1,2021-03-01 06:16:25+00:00,10000000000000000000,-7,18446744073709551615,18446744073709551615,18446744073709551615,18446744073709551615\nc3,1,2021-03-01 08:58:11+00:00,,-7,#NA,18446744073709551615,,0\nc3,2,2021-03-01 11:22:44+00:00,,-7,#NA,0,,NA\nc3,2,2021-03-01 10:43:30+00:00,10000000000000000000,-7,18446744073709551615,18446744073709551615,18446744073709551615,18446744073709551615\nc3,1,2021-03-01 08:40:38+00:00,10000000000000000000,,#NA,18446744073709551615,0,0\nc4,1,2021-03-01 06:46:24+00:00,10000000000000000000,12345678901234567890,#NA,NA,NULL,18446744073709551615\n";
  const std::string f40 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 10:22:24+00:00,10000000000000000000,9223372036854775808,9223372036854775808,0,12345678901234567890,12345678901234567890\nc0,2,2021-03-01 09:47:42+00:00,,9223372036854775808,9223372036854775808,-7,12345678901234567890,0\nc0,3,2021-03-01 10:03:59+00:00,9223372036854775808,-1,9223372036854775808,18446744073709551615,12345678901234567890,null\nc0,1,2021-03-01 09:43:39+00:00,18446744073709551615,9223372036854775808,-nan,-7,12345678901234567890,0\nc1,3,2021-03-01 08:01:28+00:00,18446744073709551615,-1,9223372036854775808,0,12345678901234567890,12345678901234567890\nc1,1,2021-03-01 08:41:58+00:00,10000000000000000000,9223372036854775808,9223372036854775808,18446744073709551615,12345678901234567890,0\nc2,1,2021-03-01 07:17:31+00:00,9223372036854775808,18446744073709551615,0,,12345678901234567890,12345678901234567890\nc2,2,2021-03-01 06:12:06+00:00,10000000000000000000,18446744073709551615,-nan,None,12345678901234567890,12345678901234567890\nc2,1,2021-03-01 11:29:12+00:00,,-1,<NA>,18446744073709551615,12345678901234567890,12345678901234567890\nc3,3,2021-03-01 07:24:04+00:00,9223372036854775808,10000000000000000000,<NA>,18446744073709551615,12345678901234567890,null\n";
  const std::string f41 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 10:57:13+00:00,10000000000000000000,18446744073709551615,0,18446744073709551615,10000000000000000000,\nc0,2,2021-03-01 09:22:02+00:00,10000000000000000000,18446744073709551615,12345678901234567890,,12345678901234567890,\nc0,3,2021-03-01 11:17:13+00:00,10000000000000000000,,0,,12345678901234567890,9223372036854775808\nc0,3,2021-03-01 11:30:44+00:00,10000000000000000000,,18446744073709551615,,12345678901234567890,12345678901234567890\nc0,4,2021-03-01 10:16:15+00:00,10000000000000000000,,0,N/A,10000000000000000000,12345678901234567890\nc1,1,2021-03-01 08:07:58+00:00,10000000000000000000,,0,18446744073709551615,12345678901234567890,\nc1,2,2021-03-01 10:16:49+00:00,10000000000000000000,18446744073709551615,0,<NA>,12345678901234567890,10000000000000000000\nc1,1,2021-03-01 09:36:53+00:00,10000000000000000000,,0,,12345678901234567890,\nc1,1,2021-03-01 08:06:39+00:00,10000000000000000000,12345678901234567890,<NA>,0,10000000000000000000,\nc1,2,2021-03-01 10:45:43+00:00,10000000000000000000,18446744073709551615,12345678901234567890,<NA>,12345678901234567890,\nc2,3,2021-03-01 06:08:16+00:00,10000000000000000000,,12345678901234567890,18446744073709551615,18446744073709551615,\nc2,3,2021-03-01 07:27:03+00:00,10000000000000000000,18446744073709551615,12345678901234567890,18446744073709551615,12345678901234567890,12345678901234567890\nc2,3,2021-03-01 08:44:31+00:00,10000000000000000000,,18446744073709551615,,18446744073709551615,\nc2,2,2021-03-01 08:27:08+00:00,10000000000000000000,-1,12345678901234567890,N/A,18446744073709551615,\nc2,2,2021-03-01 11:24:48+00:00,,12345678901234567890,12345678901234567890,,18446744073709551615,9223372036854775808\nc2,2,2021-03-01 09:53:09+00:00,10000000000000000000,-1,12345678901234567890,,12345678901234567890,\n";
  const std::string f42 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc4,1.5,2021-03-01 10:41:59+00:00,,9223372036854775808,10000000000000000000,-1,1,9223372036854775808\nc0,2.5,2021-03-01 07:52:41+00:00,,,18446744073709551615,12345678901234567890,99999999999999999999,NULL\nc0,1.5,2021-03-01 10:46:09+00:00,9223372036854775808,,12345678901234567890,18446744073709551615,,9223372036854775808\nc3,3.5,2021-03-01 07:24:00+00:00,18446744073709551615,,12345678901234567890,NULL,,NULL\nc2,1.5,2021-03-01 09:42:29+00:00,,9223372036854775808,N/A,NULL,,NA\nc1,3.5,2021-03-01 11:30:16+00:00,,,18446744073709551615,0,99999999999999999999,9223372036854775808\nc4,4.5,2021-03-01 10:28:41+00:00,12345678901234567890,,10000000000000000000,,99999999999999999999,NA\nc0,1.5,2021-03-01 10:00:42+00:00,12345678901234567890,10000000000000000000,10000000000000000000,n/a,99999999999999999999,NA\nc2,3.5,2021-03-01 08:52:26+00:00,12345678901234567890,9223372036854775808,,n/a,,9223372036854775808\nc4,1.5,2021-03-01 11:32:44+00:00,,,18446744073709551615,n/a,,\nc1,1.5,2021-03-01 07:10:55+00:00,12345678901234567890,18446744073709551615,12345678901234567890,18446744073709551615,,9223372036854775808\nc2,1.5,2021-03-01 07:19:05+00:00,,9223372036854775808,18446744073709551615,12345678901234567890,99999999999999999999,9223372036854775808\nc4,4.5,2021-03-01 08:39:08+00:00,9223372036854775808,,10000000000000000000,,,9223372036854775808\nc0,3.5,2021-03-01 08:13:57+00:00,,,NULL,-1,,9223372036854775808\nc4,2.5,2021-03-01 07:26:16+00:00,,,18446744073709551615,0,99999999999999999999,9223372036854775808\nc3,3.5,2021-03-01 07:28:48+00:00,12345678901234567890,18446744073709551615,18446744073709551615,12345678901234567890,1,9223372036854775808\nc1,2.5,2021-03-01 06:29:02+00:00,18446744073709551615,-9223372036854775808,18446744073709551615,,,9223372036854775808\nc1,4.5,2021-03-01 07:50:18+00:00,9223372036854775808,,10000000000000000000,0,99999999999999999999,9223372036854775808\nc0,3.5,2021-03-01 09:10:16+00:00,12345678901234567890,,12345678901234567890,,,9223372036854775808\nc1,3.5,2021-03-01 07:02:02+00:00,,-9223372036854775808,18446744073709551615,-1,,9223372036854775808\nc4,2.5,2021-03-01 07:33:16+00:00,9223372036854775808,,,18446744073709551615,,NULL\n";
  const std::string f43 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1.5,2021-03-01 10:10:57+00:00,,12345678901234567890,-nan,-9223372036854775808,,10000000000000000000\nc1,1.5,2021-03-01 08:43:47+00:00,,-9223372036854775808,12345678901234567890,18446744073709551615,1,\nc1,2.5,2021-03-01 06:05:46+00:00,9223372036854775808,-9223372036854775808,-nan,,,\nc2,3.5,2021-03-01 10:24:51+00:00,9223372036854775808,18446744073709551615,-nan,-9223372036854775808,,\nc2,3.5,2021-03-01 07:25:53+00:00,9223372036854775808,12345678901234567890,,NA,99999999999999999999,\nc2,1.5,2021-03-01 07:36:20+00:00,12345678901234567890,18446744073709551615,-nan,18446744073709551615,,10000000000000000000\nc2,3.5,2021-03-01 06:55:14+00:00,,10000000000000000000,12345678901234567890,18446744073709551615,,18446744073709551615\n";
  const std::string f44 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1.5,2021-03-01 07:21:54+00:00,9223372036854775808,10000000000000000000,NaN,n/a,9223372036854775808,None\nc0,2.5,2021-03-01 06:43:30+00:00,9223372036854775808,-7,NaN,-7,12345678901234567890,0\nc1,1.5,2021-03-01 06:48:20+00:00,,-7,18446744073709551615,-7,0,0\nc1,3.5,2021-03-01 10:17:45+00:00,9223372036854775808,-7,18446744073709551615,10000000000000000000,12345678901234567890,10000000000000000000\nc1,3.5,2021-03-01 09:31:50+00:00,9223372036854775808,10000000000000000000,NaN,#N/A,,10000000000000000000\n";
  const std::string f45 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc2,1,2021-03-01 09:33:52+00:00,18446744073709551615,9223372036854775808,#NA,18446744073709551615,0,9223372036854775808\nc1,1,2021-03-01 08:19:05+00:00,0,,null,0,12,9223372036854775808\nc1,2,2021-03-01 08:40:33+00:00,12345678901234567890,-9223372036854775808,null,nan,0,9223372036854775808\nc0,2,2021-03-01 09:30:28+00:00,18446744073709551615,18446744073709551615,9223372036854775808,nan,,9223372036854775808\nc1,3,2021-03-01 09:09:57+00:00,,9223372036854775808,12345678901234567890,18446744073709551615,0,null\nc1,2,2021-03-01 07:37:22+00:00,0,9223372036854775808,null,NULL,NA,9223372036854775808\nc0,2,2021-03-01 09:36:03+00:00,12345678901234567890,9223372036854775808,null,18446744073709551615,3,9223372036854775808\nc1,2,2021-03-01 09:20:00+00:00,12345678901234567890,9223372036854775808,null,-7,,9223372036854775808\nc1,3,2021-03-01 06:58:57+00:00,0,12345678901234567890,9223372036854775808,-7,12,9223372036854775808\nc0,4,2021-03-01 07:46:31+00:00,,18446744073709551615,null,18446744073709551615,,9223372036854775808\n";
  const std::string f46 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 06:34:27+00:00,0,-7,0,,0,12345678901234567890\nc0,2,2021-03-01 07:04:23+00:00,9223372036854775808,-7,12345678901234567890,0,10000000000000000000,12345678901234567890\nc0,2,2021-03-01 10:05:28+00:00,12345678901234567890,10000000000000000000,9223372036854775808,,0,12345678901234567890\nc0,3,2021-03-01 09:27:19+00:00,9223372036854775808,-7,12345678901234567890,#N/A,10000000000000000000,12345678901234567890\nc0,2,2021-03-01 06:51:15+00:00,0,10000000000000000000,18446744073709551615,0,10000000000000000000,12345678901234567890\nc1,2,2021-03-01 09:32:53+00:00,3,-7,#NA,18446744073709551615,,12345678901234567890\nc2,2,2021-03-01 06:01:09+00:00,18446744073709551615,-7,18446744073709551615,12345678901234567890,10000000000000000000,12345678901234567890\nc2,3,2021-03-01 08:25:27+00:00,9223372036854775808,10000000000000000000,9223372036854775808,,0,\nc2,4,2021-03-01 11:22:50+00:00,18446744073709551615,-7,12345678901234567890,#N/A,10000000000000000000,\nc2,4,2021-03-01 08:53:21+00:00,3,-7,12345678901234567890,18446744073709551615,0,12345678901234567890\nc2,4,2021-03-01 06:12:11+00:00,,10000000000000000000,9223372036854775808,#N/A,10000000000000000000,\n";
  const std::string f47 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 06:11:23+00:00,,10000000000000000000,NaN,-1,-1,\nc1,2,2021-03-01 06:00:13+00:00,,12345678901234567890,10000000000000000000,10000000000000000000,0,null\nc2,3,2021-03-01 08:27:08+00:00,0,-1,<NA>,10000000000000000000,3,\nc2,1,2021-03-01 09:19:04+00:00,,12345678901234567890,10000000000000000000,null,12,null\nc3,3,2021-03-01 06:42:27+00:00,,12345678901234567890,10000000000000000000,0,NA,-nan\nc3,3,2021-03-01 10:27:36+00:00,0,12345678901234567890,NaN,10000000000000000000,-1,-nan\nc3,3,2021-03-01 09:08:42+00:00,18446744073709551615,12345678901234567890,<NA>,,0,9223372036854775808\nc3,3,2021-03-01 08:12:52+00:00,9223372036854775808,12345678901234567890,18446744073709551615,,12,null\nc3,4,2021-03-01 07:31:33+00:00,10000000000000000000,10000000000000000000,9223372036854775808,0,3,null\n";
  const std::string f48 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc1,True,2021-03-01 09:32:57+00:00,9223372036854775808,12345678901234567890,18446744073709551615,18446744073709551615,99999999999999999999,12345678901234567890\nc2,False,2021-03-01 07:31:04+00:00,3,12345678901234567890,9223372036854775808,18446744073709551615,,12345678901234567890\nc2,True,2021-03-01 06:05:00+00:00,18446744073709551615,12345678901234567890,NaN,10000000000000000000,99999999999999999999,\nc0,False,2021-03-01 08:25:03+00:00,,-7,10000000000000000000,10000000000000000000,99999999999999999999,NA\nc0,False,2021-03-01 11:15:38+00:00,,12345678901234567890,None,0,1,12345678901234567890\nc0,True,2021-03-01 10:24:03+00:00,3,-7,9223372036854775808,-1,,\nc3,True,2021-03-01 07:21:21+00:00,18446744073709551615,12345678901234567890,9223372036854775808,18446744073709551615,99999999999999999999,\nc3,False,2021-03-01 08:44:51+00:00,10000000000000000000,-7,10000000000000000000,-1,,\nc1,False,2021-03-01 07:41:17+00:00,,12345678901234567890,18446744073709551615,0,,12345678901234567890\nc1,True,2021-03-01 06:22:29+00:00,18446744073709551615,-7,0,0,99999999999999999999,NA\nc3,True,2021-03-01 11:27:50+00:00,3,12345678901234567890,9223372036854775808,18446744073709551615,99999999999999999999,NA\n";
  const std::string f49 = "case,act,ts,K1,K2,K3,K4,K5,K6\nc0,1,2021-03-01 10:05:37+00:00,12345678901234567890,10000000000000000000,9223372036854775808,NA,9223372036854775808,null\nc0,1,2021-03-01 08:28:03+00:00,18446744073709551615,9223372036854775808,,N/A,9223372036854775808,9223372036854775808\nc1,1,2021-03-01 09:15:32+00:00,0,9223372036854775808,,NA,,9223372036854775808\nc1,2,2021-03-01 09:16:58+00:00,0,10000000000000000000,nan,10000000000000000000,10000000000000000000,9223372036854775808\nc1,1,2021-03-01 08:01:55+00:00,,10000000000000000000,18446744073709551615,NA,9223372036854775808,9223372036854775808\nc1,1,2021-03-01 07:04:39+00:00,,10000000000000000000,9223372036854775808,NA,9223372036854775808,9223372036854775808\nc0,2,2021-03-01 10:47:52+00:00,12345678901234567890,-1,18446744073709551615,10000000000000000000,9223372036854775808,null\nc0,3,2021-03-01 08:38:56+00:00,18446744073709551615,9223372036854775808,9223372036854775808,N/A,10000000000000000000,\nc0,4,2021-03-01 10:14:50+00:00,,10000000000000000000,n/a,10000000000000000000,9223372036854775808,9223372036854775808\n";
  const std::vector<Case> cases = {
      {"gd b0036.csv log   family=footprints&footprints_activity_attribute=U&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0036.csv", f0, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=U&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "6252953961c1d308"},
      {"gd b0015.csv dataframe   family=footprints&footprints_activity_attribute=S&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0015.csv", f1, "gd", "dataframe", {}, "", "family=footprints&footprints_activity_attribute=S&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "52ac35a00928852e"},
      {"gd b0009.csv dataframe   family=footprints&footprints_activity_attribute=F&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0009.csv", f2, "gd", "dataframe", {}, "", "family=footprints&footprints_activity_attribute=F&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "f3d015a21d6dfd76"},
      {"gd b0007.csv log   family=footprints&footprints_activity_attribute=B&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0007.csv", f3, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=B&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "c3f8423f2207b71e"},
      {"gd b0012.csv dataframe   family=footprints&footprints_activity_attribute=F&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0012.csv", f4, "gd", "dataframe", {}, "", "family=footprints&footprints_activity_attribute=F&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "bd91d50f643568e1"},
      {"gd b0027.csv log   family=footprints&footprints_activity_attribute=U&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0027.csv", f5, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=U&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "51e973e26d9013be"},
      {"gd b0017.csv log   family=footprints&footprints_activity_attribute=S&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0017.csv", f6, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=S&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "72ad7556db9e9bc9"},
      {"gd b0022.csv log   family=footprints&footprints_activity_attribute=I&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0022.csv", f7, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=I&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "2b21d188292d7ae2"},
      {"gd b0028.csv log   family=footprints&footprints_activity_attribute=F&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=inductive&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0028.csv", f8, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=F&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=inductive&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b026352516aa12ec"},
      {"gd b0010.csv log   family=footprints&footprints_activity_attribute=I&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=inductive&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0010.csv", f9, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=I&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=inductive&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "6d4852e70ba0b5ab"},
      {"gd b0010.csv log   family=footprints&footprints_activity_attribute=I&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0010.csv", f9, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=I&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "af3941a5bc774f16"},
      {"gd b0037.csv log   family=footprints&footprints_activity_attribute=B&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=inductive&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0037.csv", f10, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=B&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=inductive&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "27616af6f5b79be5"},
      {"gd b0023.csv log   family=footprints&footprints_activity_attribute=U&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0023.csv", f11, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=U&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "c2294b0a276cc108"},
      {"gd b0004.csv log   family=footprints&footprints_activity_attribute=I&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0004.csv", f12, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=I&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=heuristic&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "ed6f0eb44f00a8d9"},
      {"gd b0022.csv log   family=footprints&footprints_activity_attribute=B&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0022.csv", f7, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=B&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "93e1a256d951e82c"},
      {"gd b0022.csv dataframe   family=footprints&footprints_activity_attribute=B&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0022.csv", f7, "gd", "dataframe", {}, "", "family=footprints&footprints_activity_attribute=B&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=powl&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "659135faa8f36eca"},
      {"gd b0001.csv log   family=footprints&footprints_activity_attribute=S&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=inductive&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "b0001.csv", f13, "gd", "", {}, "", "family=footprints&footprints_activity_attribute=S&footprints_discovery_variants=entire_event_log%2Ctrace_by_trace&footprints_model=inductive&footprints_conformance_variants=log_model%2Clog_extensive%2Ctrace_extensive&footprints_strict=false&footprints_enable_act_always_executed=true", "df39a9bef7b7a161"},
      {"llm v0023.csv dataframe   variant=variants&max_len=10000&activity_attribute=K6&include_performance=true&relative_frequency=false&include_header=true", "v0023.csv", f14, "llm", "dataframe", {}, "", "variant=variants&max_len=10000&activity_attribute=K6&include_performance=true&relative_frequency=false&include_header=true", "80401dac3d722c70"},
      {"llm v0026.csv dataframe   variant=dfg&max_len=10000&activity_attribute=K6&include_performance=false&relative_frequency=true&include_header=false", "v0026.csv", f15, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=K6&include_performance=false&relative_frequency=true&include_header=false", "3606712103464c72"},
      {"llm v0028.csv dataframe   variant=variants&max_len=10000&activity_attribute=K6&include_performance=false&relative_frequency=true&include_header=false", "v0028.csv", f16, "llm", "dataframe", {}, "", "variant=variants&max_len=10000&activity_attribute=K6&include_performance=false&relative_frequency=true&include_header=false", "5de61ba4966469c4"},
      {"llm v0010.csv dataframe   variant=dfg&max_len=10000&activity_attribute=K6&include_performance=true&relative_frequency=false&include_header=true", "v0010.csv", f17, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=K6&include_performance=true&relative_frequency=false&include_header=true", "c5ab85bb8a399d62"},
      {"llm v0063.csv dataframe   variant=variants&max_len=10000&activity_attribute=K4&include_performance=false&relative_frequency=true&include_header=false", "v0063.csv", f18, "llm", "dataframe", {}, "", "variant=variants&max_len=10000&activity_attribute=K4&include_performance=false&relative_frequency=true&include_header=false", "f96797e8bc3d84d4"},
      {"llm v0038.csv dataframe   variant=variants&max_len=10000&activity_attribute=K4&include_performance=false&relative_frequency=true&include_header=false", "v0038.csv", f19, "llm", "dataframe", {}, "", "variant=variants&max_len=10000&activity_attribute=K4&include_performance=false&relative_frequency=true&include_header=false", "afa4e6c516976562"},
      {"llm a0027.csv dataframe   variant=dfg&max_len=10000&activity_attribute=F&include_performance=true&relative_frequency=false&include_header=true", "a0027.csv", f20, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=F&include_performance=true&relative_frequency=false&include_header=true", "ab3cbef677681c66"},
      {"llm a0052.csv dataframe   variant=dfg&max_len=10000&activity_attribute=I&include_performance=false&relative_frequency=true&include_header=false", "a0052.csv", f21, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=I&include_performance=false&relative_frequency=true&include_header=false", "92889d3a316d8c0b"},
      {"llm a0059.csv dataframe   variant=dfg&max_len=10000&activity_attribute=I&include_performance=false&relative_frequency=true&include_header=false", "a0059.csv", f22, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=I&include_performance=false&relative_frequency=true&include_header=false", "48c9b8bfc68397c0"},
      {"llm a0011.csv dataframe   variant=dfg&max_len=10000&activity_attribute=F&include_performance=false&relative_frequency=true&include_header=false", "a0011.csv", f23, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=F&include_performance=false&relative_frequency=true&include_header=false", "2061795dee64577d"},
      {"llm a0034.csv dataframe   variant=dfg&max_len=10000&activity_attribute=U&include_performance=true&relative_frequency=false&include_header=true", "a0034.csv", f24, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=U&include_performance=true&relative_frequency=false&include_header=true", "0d9af90ba870f651"},
      {"llm a0016.csv dataframe   variant=dfg&max_len=10000&activity_attribute=S&include_performance=true&relative_frequency=false&include_header=true", "a0016.csv", f25, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=S&include_performance=true&relative_frequency=false&include_header=true", "4b04efdf03ffb16d"},
      {"llm a0017.csv dataframe   variant=dfg&max_len=10000&activity_attribute=I&include_performance=true&relative_frequency=false&include_header=true", "a0017.csv", f26, "llm", "dataframe", {}, "", "variant=dfg&max_len=10000&activity_attribute=I&include_performance=true&relative_frequency=false&include_header=true", "c4cca3395e339898"},
      {"llm s023.csv dataframe   variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "s023.csv", f27, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "5ab93dd3b8c482c4"},
      {"llm v0019.csv dataframe   variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=true", "v0019.csv", f28, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=true", "32d1be86e94e8094"},
      {"llm v0002.csv dataframe   variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "v0002.csv", f29, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "bcde08e7b9032260"},
      {"llm v0009.csv dataframe   variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "v0009.csv", f30, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "4090cc37db0fc64b"},
      {"llm v0027.csv dataframe   variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "v0027.csv", f31, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "54d1361760954f1a"},
      {"llm v0006.csv dataframe   variant=log_features&max_len=10000&activity_attribute=K1&include_header=true", "v0006.csv", f32, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=K1&include_header=true", "5dc8fbb2a68ef17e"},
      {"llm s018.csv dataframe   variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "s018.csv", f33, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "542264e27ba3587c"},
      {"llm v0018.csv dataframe   variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "v0018.csv", f34, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "480f566ad30f8e25"},
      {"llm v0015.csv dataframe   variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=true", "v0015.csv", f35, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=true", "0d2ed3095b25d87f"},
      {"llm v0026.csv dataframe   variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "v0026.csv", f15, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "00907ee6b28db9c6"},
      {"llm v0031.csv dataframe   variant=log_features&max_len=10000&activity_attribute=K1&include_header=true", "v0031.csv", f36, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=K1&include_header=true", "e5475b349b9bcb29"},
      {"llm v0004.csv dataframe   variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=true", "v0004.csv", f37, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=true", "28ccd3cef70507c9"},
      {"llm v0034.csv dataframe   variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "v0034.csv", f38, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=K1&include_header=false", "de5d08be23c4ba89"},
      {"llm v0004.csv dataframe   variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "v0004.csv", f37, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "87c623e1eaeb04d3"},
      {"llm v0034.csv dataframe   variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "v0034.csv", f38, "llm", "dataframe", {}, "", "variant=log_features&max_len=10000&activity_attribute=concept%3Aname&include_header=false", "89733622deca4eb1"},
      {"llm v0011.csv dataframe   variant=declare&max_len=10000&activity_attribute=K4&include_header=true", "v0011.csv", f39, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K4&include_header=true", "b4eaf5639aa4765a"},
      {"llm v0016.csv dataframe   variant=declare&max_len=10000&activity_attribute=K4&include_header=false", "v0016.csv", f40, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K4&include_header=false", "f771654235dfb3ae"},
      {"llm v0009.csv dataframe   variant=declare&max_len=10000&activity_attribute=K4&include_header=true", "v0009.csv", f30, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K4&include_header=true", "6d0a3fda08efc0a9"},
      {"llm v0038.csv dataframe   variant=declare&max_len=10000&activity_attribute=K6&include_header=false", "v0038.csv", f19, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K6&include_header=false", "6aa17d15ebc00d46"},
      {"llm v0003.csv dataframe   variant=declare&max_len=10000&activity_attribute=K1&include_header=true", "v0003.csv", f41, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K1&include_header=true", "2d954b2b36208bf8"},
      {"llm v0040.csv dataframe   variant=declare&max_len=10000&activity_attribute=K4&include_header=false", "v0040.csv", f42, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K4&include_header=false", "ced9d47764793ff6"},
      {"llm v0059.csv dataframe   variant=declare&max_len=10000&activity_attribute=K6&include_header=false", "v0059.csv", f43, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K6&include_header=false", "736caf26bc1fd805"},
      {"llm v0055.csv dataframe   variant=declare&max_len=10000&activity_attribute=K1&include_header=false", "v0055.csv", f44, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K1&include_header=false", "6a8020bcf6a56544"},
      {"llm v0028.csv dataframe   variant=declare&max_len=10000&activity_attribute=K4&include_header=false", "v0028.csv", f16, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K4&include_header=false", "ae2ca4d372874304"},
      {"llm v0039.csv dataframe   variant=declare&max_len=10000&activity_attribute=K1&include_header=true", "v0039.csv", f45, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K1&include_header=true", "92217f37f902bcc1"},
      {"llm v0001.csv dataframe   variant=declare&max_len=10000&activity_attribute=K4&include_header=false", "v0001.csv", f46, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K4&include_header=false", "18f1a58ef21801d5"},
      {"llm v0036.csv dataframe   variant=declare&max_len=10000&activity_attribute=K6&include_header=true", "v0036.csv", f47, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K6&include_header=true", "5b0c72937bc57a49"},
      {"llm v0060.csv dataframe   variant=declare&max_len=10000&activity_attribute=K6&include_header=true", "v0060.csv", f48, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K6&include_header=true", "f471b06892da077b"},
      {"llm v0014.csv dataframe   variant=declare&max_len=10000&activity_attribute=K1&include_header=false", "v0014.csv", f49, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K1&include_header=false", "254696be0fd6b8f9"},
      {"llm v0039.csv dataframe   variant=declare&max_len=10000&activity_attribute=K6&include_header=true", "v0039.csv", f45, "llm", "dataframe", {}, "", "variant=declare&max_len=10000&activity_attribute=K6&include_header=true", "bb4cefeae851344f"},
  };
  for (const auto& c : cases) {
    const auto seen = outcome(client, c.name, c.content, c.kind, c.shape, c.fields, c.fam, c.body);
    check(c.label, seen, c.expected);
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review IZ server checks passed (" << cases.size() << " cases)\n";
  return 0;
}
