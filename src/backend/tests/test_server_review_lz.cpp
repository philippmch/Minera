#undef NDEBUG
// Review LZ: the opening answer's per-case conformance lists by reference.
//
// - POST /api/mine with include_traces=false and case_results_by_reference=
//   true writes the per-case log skeleton and Declare lists as
//   {"order"?: [trace...], "results": [...], "of_case": [k...]}: each
//   distinct result once, each case naming its own by position, the case
//   ids once in "conformance_case_ids" (by trace). Put back in place they
//   read as the complete answer's lists (include_traces=true), on a CSV log
//   (cases in trace order, no "order") and an XES log (the frame's case-id
//   order). Without the field, or with include_traces=true, the lists are
//   as before; another value is refused.
//
// Usage: minera_server_review_lz_tests <minera_server>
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

// Cases named out of their file order (z9, a1, m5, ...), most of them alike:
// A then B or C, sometimes D, sometimes D before B.
std::string xes() {
  std::string text =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n"
      "<string key=\"concept:name\" value=\"lz\"/>\n";
  const std::vector<std::vector<std::string>> paths = {
      {"A", "B", "D"}, {"A", "C", "D"}, {"A", "B", "D"}, {"A", "B"}, {"A", "D", "B"},
      {"A", "B", "D"}, {"A", "C", "D"}, {"A", "E"},      {"A", "B", "D"}, {"A", "D", "B"}};
  const char* names[] = {"z9", "a1", "m5", "b2", "y8", "c3", "x7", "d4", "w6", "e0"};
  for (std::size_t c = 0; c < paths.size(); ++c) {
    text += "<trace><string key=\"concept:name\" value=\"" + std::string(names[c]) + "\"/>";
    int minute = 0;
    for (const auto& activity : paths[c])
      text += "<event><string key=\"concept:name\" value=\"" + activity +
              "\"/><date key=\"time:timestamp\" value=\"2024-01-01T00:0" + std::to_string(minute++) +
              ":00.000+00:00\"/></event>";
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

// 240 cases of 2 to 6 events with case, activity, timestamp and resource.
std::string csv() {
  std::string text = "case_id,activity,timestamp,resource\n";
  const char* steps[] = {"Register", "Check", "Decide", "Notify", "Archive", "Check"};
  for (int c = 0; c < 240; ++c) {
    const int length = 2 + c % 5;
    for (int e = 0; e < length; ++e) {
      const auto step = steps[(e + (c % 3 == 0 && e > 0 ? 1 : 0)) % 6];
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

// A per-case list as the complete answer writes it, from the by-reference
// form: entry n is trace order[n] with results[of_case[n]], led by its
// trace index (Declare) and case id; Declare's deviations name rules.
std::string expanded(const Json& list, const Json& ids, const Json& rules, bool declare, bool& ordered) {
  const auto& results = list["results"].items;
  const auto& of_case = list["of_case"].items;
  const auto& order = list["order"];
  ordered = order.kind == Json::Kind::kArray;
  std::string out = "[";
  for (std::size_t n = 0; n < of_case.size(); ++n) {
    const auto trace = ordered ? std::stoul(order.items.at(n).text) : n;
    const auto& result = results.at(std::stoul(of_case[n].text));
    out += n ? ",{" : "{";
    if (declare) out += "\"trace_index\":" + std::to_string(trace) + ",";
    out += "\"case_id\":" + dump(ids.items.at(trace));
    for (const auto& [key, value] : result.members) {
      std::string item = dump(value);
      if (declare && key == "deviations") {
        item = "[";
        for (std::size_t j = 0; j < value.items.size(); ++j)
          item += (j ? "," : "") + dump(rules.items.at(std::stoul(value.items[j].text)));
        item += "]";
      }
      out += ",\"" + key + "\":" + item;
    }
    out += "}";
  }
  return out + "]";
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2) {
    std::cerr << "usage: " << argv[0] << " <minera_server>\n";
    return 2;
  }
  const std::string binary = argv[1];
  const auto server = start(binary, {});
  httplib::Client client("127.0.0.1", server.port);
  client.set_read_timeout(120, 0);
  for (const bool is_xes : {false, true}) {
    const std::string label = is_xes ? "XES" : "CSV";
    const auto mine = [&](const std::string& include_traces, const std::string& by_reference) {
      Items items = {{"log", is_xes ? xes() : csv(), is_xes ? "lz.xes" : "lz.csv", "application/octet-stream"},
                     {"include_traces", include_traces, "", ""}};
      if (!is_xes) {
        items.push_back({"case_column", "case_id", "", ""});
        items.push_back({"activity_column", "activity", "", ""});
        items.push_back({"timestamp_column", "timestamp", "", ""});
        items.push_back({"resource_column", "resource", "", ""});
      }
      if (!by_reference.empty()) items.push_back({"case_results_by_reference", by_reference, "", ""});
      return client.Post("/api/mine", items);
    };
    const auto full_response = mine("true", "");
    const auto lk_response = mine("false", "");
    const auto lz_response = mine("false", "true");
    const auto ok = [](const httplib::Result& r) { return r && r->status == 200; };
    expect(label + ": three answers", ok(full_response) && ok(lk_response) && ok(lz_response),
           describe(full_response) + " / " + describe(lk_response) + " / " + describe(lz_response));
    if (!ok(full_response) || !ok(lk_response) || !ok(lz_response)) continue;
    const auto full = parse(full_response->body);
    const auto lk = parse(lk_response->body);
    const auto lz = parse(lz_response->body);
    expect(label + ": without the field the lists are as before",
           lk["conformance_case_ids"].kind == Json::Kind::kNull &&
               lk["declare_conformance"].kind == Json::Kind::kArray &&
               lk["log_skeleton_conformance"].kind == Json::Kind::kArray &&
               dump(lk["log_skeleton_conformance"]) == dump(full["log_skeleton_conformance"]),
           dump(lk["log_skeleton_conformance"]).substr(0, 200));
    const auto& ids = lz["conformance_case_ids"];
    const auto traces = std::stoul(full["trace_count"].text);
    expect(label + ": the case ids once, by trace", ids.kind == Json::Kind::kArray && ids.items.size() == traces,
           dump(ids).substr(0, 200));
    if (ids.items.size() != traces) continue;
    for (const bool declare : {false, true}) {
      const std::string name = declare ? "declare_conformance" : "log_skeleton_conformance";
      const auto& list = lz[name];
      expect(label + " " + name + ": by reference", list.kind == Json::Kind::kObject &&
                                                        list["of_case"].items.size() == traces &&
                                                        !list["results"].items.empty() &&
                                                        list["results"].items.size() < traces,
             dump(list).substr(0, 300));
      if (list.kind != Json::Kind::kObject) continue;
      bool ordered = false;
      const auto text = expanded(list, ids, lz["declare_deviation_rules"], declare, ordered);
      expect(label + " " + name + ": reads as the complete answer's list", text == dump(full[name]),
             text.substr(0, 300) + "\n  vs " + dump(full[name]).substr(0, 300));
      // A CSV log lists its cases in trace order; an XES frame by case id.
      expect(label + " " + name + ": an order only where the list has its own", ordered == is_xes, dump(list["order"]));
    }
    expect(label + ": the answer is smaller", lz_response->body.size() < lk_response->body.size(),
           std::to_string(lz_response->body.size()) + " vs " + std::to_string(lk_response->body.size()));
    if (!is_xes) {
      const auto both = parse(mine("true", "true")->body);
      expect("include_traces=true keeps the lists", both["conformance_case_ids"].kind == Json::Kind::kNull &&
                                                        dump(both["declare_conformance"]) == dump(full["declare_conformance"]),
             dump(both["declare_conformance"]).substr(0, 200));
      const auto refused = mine("false", "yes");
      expect("another value is refused",
             refused && refused->status == 400 &&
                 refused->body.find("case_results_by_reference expects true or false") != std::string::npos,
             describe(refused));
    }
  }
  stop(server);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LZ server checks passed\n";
  return 0;
}
