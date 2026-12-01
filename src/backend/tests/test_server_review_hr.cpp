#undef NDEBUG
// Review HR: the log skeleton and Declare workbenches on typed case ids,
// and the footprints conformance under a typed key.
//
// - The log skeleton workbench's conformance_view on an XES upload's frames
//   meets the cases as pm4py's frame grouping does (pandas' sorted groupby,
//   the Polars copy's first appearance); the log shape keeps read_xes' trace
//   order. The derived diagnostics table is pm4py's
//   get_diagnostics_dataframe with its default key: each converted trace's
//   concept:name (a frame's rows grouped by case:concept:name, a float64
//   column's NaN rows apart), paired with the results in the list's order.
// - The Declare workbench on a pandas frame meets the cases as np.unique
//   lists them (numpy's sort of the typed ids, its TypeError, each case the
//   rows from its value's first row on), the derived diagnostics likewise.
// - /api/discover-graph's footprints conformance against the session's
//   heuristics net keyed by a typed attribute or column: log_model,
//   log_extensive and trace_extensive name their pairs and start/end
//   activities by the objects pm4py first met; equal trace footprints share
//   the first one's result.
// - Diagnostics case ids compare by type (an int or str with its value).
//
// Expected values are pm4py 2.7.22 black-box on the same inputs
// (review-harness round-hr: tc/mkhr.py, ct/lswb2.py, ct/dcdiag.py,
// ct/lsdiag.py, ct/fpconf.py).
//
// Usage: minera_server_review_hr_tests <minera_server>
#include <netinet/in.h>
#include <signal.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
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

std::string join(std::vector<std::string> parts, const std::string& by) {
  std::sort(parts.begin(), parts.end());
  std::string out;
  for (std::size_t k = 0; k < parts.size(); ++k) out += (k ? by : "") + parts[k];
  return out;
}

std::string sorted_join(std::vector<std::string> parts, const std::string& by) { return join(std::move(parts), by); }

std::string fixed(const Json& value, int digits) {
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.*f", digits, std::strtod(value.text.c_str(), nullptr));
  return buffer;
}

using Fields = std::vector<std::pair<std::string, std::string>>;

std::string plain(const Json& value) {
  if (value.kind == Json::Kind::kNull) return "None";
  std::string out;
  for (const char c : value.text)
    if (c != '\x1f') out += c;
  return out;
}

std::string error_text(const Json& error) {
  if (error.kind == Json::Kind::kString) return error.text;
  const auto& type = error["type"].text;
  return (type.starts_with("builtins.") ? type.substr(9) + ": " : std::string()) + error["message"].text;
}

std::string norm(std::string message) {
  for (bool changed = true; changed;) {
    changed = false;
    for (const char* prefix : {"inductive miner: ", "Heuristics Miner: ", "powl_activity_key: ", "TypeError: ", "KeyError: ", "ValueError: ",
                               "AttributeError: ", "IndexError: ", "ZeroDivisionError: "})
      if (message.starts_with(prefix)) {
        message = message.substr(std::string(prefix).size());
        changed = true;
      }
  }
  return message;
}

std::string f_digits(const Json& value, int digits) {
  if (value.kind != Json::Kind::kNumber || value.text == "NaN") return "nan";
  return fixed(value, digits);
}

std::string lbl(const Json& value) { return plain(value); }

bool is_csv(const std::string& name) { return name.size() > 4 && name.substr(name.size() - 4) == ".csv"; }

struct Server {
  httplib::Client& client;
  const std::string& name;
  const std::string& content;

  Json parse(const httplib::Result& response) const {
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

  Json upload(const Fields& fields) const {
    httplib::MultipartFormDataItems items = {{"log", content, name, "application/octet-stream"},
                                             {"include_traces", "false", "", ""}};
    if (is_csv(name)) {
      items.push_back({"case_column", "case:concept:name", "", ""});
      items.push_back({"activity_column", "concept:name", "", ""});
      items.push_back({"timestamp_column", "time:timestamp", "", ""});
    }
    for (const auto& [key, value] : fields) items.push_back({key, value, "", ""});
    return parse(client.Post("/api/mine", items));
  }

  Json post(const std::string& route, const Fields& fields) const {
    httplib::Params params;
    for (const auto& [key, value] : fields) params.emplace(key, value);
    return parse(client.Post(route, params));
  }

  Json get(const std::string& route) const { return parse(client.Get(route)); }
  Json workbench(const std::string& route, const std::string& model, const Fields& fields) const {
    httplib::MultipartFormDataItems items = {{"input_file", content, name, "application/octet-stream"},
                                             {"model_file", model, "model.json", "application/json"}};
    if (is_csv(name)) {
      items.push_back({"case_column", "case:concept:name", "", ""});
      items.push_back({"activity_column", "concept:name", "", ""});
      items.push_back({"timestamp_column", "time:timestamp", "", ""});
    }
    for (const auto& [key, value] : fields) items.push_back({key, value, "", ""});
    return parse(client.Post(route, items));
  }

  std::string source_id() const {
    const auto body = parse(client.Get("/api/log-query/schema"));
    return body["source_id"].text;
  }
};

std::string fail(const Json& error) { return "error: " + norm(error_text(error)); }

std::string none_or(const Json& value) { return value.kind == Json::Kind::kNull ? std::string("None") : value.text; }

bool error_set(const Json& value) {
  return value.kind != Json::Kind::kNull && !(value.kind == Json::Kind::kBool && value.text == "false") &&
         !(value.kind == Json::Kind::kString && value.text.empty());
}

std::string move_text(const Json& m) {
  const auto& type = m["type"].text;
  const std::string t = type == "sync" ? "s" : type == "log" ? "l" : type == "model" ? "m" : type;
  const bool silent = m["silent"].kind == Json::Kind::kBool && m["silent"].text == "true";
  return t + ":" + (silent ? std::string("~") : lbl(m["activity_name"]));
}

std::string g10(const Json& value) {
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.10g", std::strtod(value.text.c_str(), nullptr));
  return buffer;
}

// One case's outcome in mkhn.py's canonical form (its srv()).
// The transition system's canonical name of a state (mkho.py's ts_name).
std::string ts_name(const std::string& view, const std::vector<std::pair<std::string, std::string>>& items) {
  std::string out;
  if (view == "multiset") {
    out = "C[";
    for (std::size_t k = 0; k < items.size(); ++k) out += (k ? "," : "") + items[k].first + ":" + items[k].second;
    return out + "]";
  }
  std::vector<std::string> names;
  for (const auto& item : items) names.push_back(item.first);
  if (view == "set") std::sort(names.begin(), names.end());
  out = view == "set" ? "S[" : "L[";
  for (std::size_t k = 0; k < names.size(); ++k) out += (k ? "," : "") + names[k];
  return out + "]";
}
std::string ts_text(std::vector<std::string> states, std::vector<std::string> transitions) {
  return "T " + sorted_join(std::move(states), " ; ") + " | " + sorted_join(std::move(transitions), " ; ");
}
std::string ls_text(std::vector<std::string> rows, const std::vector<std::string>& traces) {
  std::string out = "M " + sorted_join(std::move(rows), " ; ") + " D ";
  for (std::size_t k = 0; k < traces.size(); ++k) out += (k ? " ; " : "") + traces[k];
  return out;
}
std::vector<std::string> split(const std::string& text, char by) {
  std::vector<std::string> out(1);
  for (const char c : text) {
    if (c == by) out.emplace_back();
    else out.back() += c;
  }
  return out;
}
const char* relation_tag(const std::string& relation) {
  if (relation == "equivalence") return "eq";
  if (relation == "always_after") return "aa";
  if (relation == "always_before") return "ab";
  if (relation == "never_together") return "nt";
  return "df";
}
// Python's repr of a sorted list of ints.
std::string int_list(const Json& values) {
  std::vector<long long> numbers;
  for (const auto& item : values.items) numbers.push_back(std::stoll(item.text));
  std::sort(numbers.begin(), numbers.end());
  std::string out = "[";
  for (std::size_t k = 0; k < numbers.size(); ++k) out += (k ? ", " : "") + std::to_string(numbers[k]);
  return out + "]";
}
template <typename Name>
std::vector<std::string> ls_model_rows(const Json& model, const Name& name) {
  std::vector<std::string> rows;
  for (const char* relation : {"equivalence", "always_after", "always_before", "never_together", "directly_follows"})
    for (const auto& pair : model[relation].items)
      rows.push_back(std::string(relation_tag(relation)) + ":" + name(pair["source"]) + "|" + name(pair["target"]));
  for (const auto& [activity, counts] : model["activ_freq"].members) {
    Json key;
    key.kind = Json::Kind::kString;
    key.text = activity;
    rows.push_back("fq:" + name(key) + "=" + int_list(counts));
  }
  return rows;
}
template <typename Name>
std::vector<std::string> ls_traces(const Json& conformance, const Name& name, bool nested) {
  std::vector<std::string> traces;
  for (const auto& trace : conformance.items) {
    std::vector<std::string> rows;
    for (const auto& deviation : trace["deviations"].items) {
      const auto& constraint = deviation["constraint"].text;
      if (constraint == "activ_freq") {
        rows.push_back("fq:" + name(deviation["activity"]) + "=" + deviation["observed_frequency"].text);
        continue;
      }
      const auto& relation = nested ? deviation["relation"] : deviation;
      rows.push_back(std::string(relation_tag(constraint)) + ":" + name(relation["source"]) + "|" + name(relation["target"]));
    }
    std::sort(rows.begin(), rows.end());
    std::string line;
    for (std::size_t k = 0; k < rows.size(); ++k) line += (k ? "," : "") + rows[k];
    traces.push_back(line + "/" + trace["no_dev_total"].text + "/" + trace["no_constr_total"].text);
  }
  return traces;
}
// A frame result's name: a Polars missing activity is the null label.
std::string shown_name(const Json& value) {
  if (value.kind == Json::Kind::kNull || value.text == std::string("\0None", 5)) return "None";
  return plain(value);
}
bool executed(const Json& family) { return family["executed"].kind == Json::Kind::kBool && family["executed"].text == "true"; }
std::string family_error(const Json& family) {
  const auto& error = family["error"];
  if (error.kind == Json::Kind::kNull) return "error: not executed";
  return fail(error);
}
std::string fixed6(const Json& cell) {
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.6f", std::strtod(cell["value"].text.c_str(), nullptr));
  return buffer;
}
// A diagnostics case id by its type (mkhr.py's scase, round HR).
std::string case_text(const Json& cell) {
  const auto& kind = cell["kind"].text;
  if (kind == "date" || kind == "timestamp") return "T";
  if (kind == "boolean" || kind == "bool") return "b";
  if (kind == "float") return "f";
  if (kind == "int") return "i:" + cell["value"].text;
  if (kind == "string") return "s:" + cell["value"].text;
  if (kind == "na" || kind == "none" || kind == "null") return "N";
  return "o";
}
std::string number6(const Json& value) {
  if (value.kind == Json::Kind::kNull) return "None";
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.6f", std::strtod(value.text.c_str(), nullptr));
  return buffer;
}
std::string python_bool(const Json& value) { return value.text == "true" ? "True" : "False"; }
// The derived diagnostics table (mkhr.py's n_diag).
std::string diagnostics(const Json& answer) {
  if (error_set(answer["diagnostics_error"])) return " | G " + fail(answer["diagnostics_error"]);
  std::string out = " | G ";
  bool first = true;
  for (const auto& row : answer["diagnostics"]["rows"].items) {
    out += (first ? "" : " ; ") + case_text(row.items.at(0)) + "/" + row.items.at(1)["value"].text + "/" +
           row.items.at(2)["value"].text + "/" + fixed6(row.items.at(3));
    first = false;
  }
  return out;
}
std::string footprint_text(const Json& f, const std::vector<std::string>& names) {
  const auto nm = [&](const Json& index) {
    const auto at = std::stoul(index.text);
    return at < names.size() ? names[at] : "#" + index.text;
  };
  const auto pairs = [&](const char* key) {
    std::vector<std::string> rows;
    for (const auto& e : f[key].items) rows.push_back(nm(e["source"]) + ">" + nm(e["target"]));
    return sorted_join(rows, ",");
  };
  const auto items = [&](const char* key) {
    std::vector<std::string> rows;
    for (const auto& e : f[key].items) rows.push_back(nm(e));
    return sorted_join(rows, ",");
  };
  std::vector<std::string> dfg;
  for (const auto& e : f["dfg"].items) dfg.push_back(nm(e["source"]) + ">" + nm(e["target"]) + "=" + e["count"].text);
  const auto& min = f["min_trace_length"];
  return "s:" + pairs("sequence") + "|p:" + pairs("parallel") + "|st:" + items("start_activities") + "|en:" +
         items("end_activities") + "|ac:" + items("activities") + "|d:" + sorted_join(dfg, ",") + "|m:" +
         (min.kind == Json::Kind::kNull ? std::string("None") : min.text);
}
// One case's outcome in mkhr.py's canonical form (its srv()).
std::string outcome(const Server& server, const std::string& kind, const std::string& key, const std::string& extra,
                    const std::string& model) {
  const auto parts = split(extra, ':');
  const auto& shape = parts.at(0);
  if (kind == "fp") {
    Fields fields;
    if (shape != "log") fields.emplace_back("mining_input_shape", shape);
    const auto mined = server.upload(fields);
    if (error_set(mined["error"]) && mined["source_id"].kind == Json::Kind::kNull) return fail(mined["error"]);
    const auto found = server.post("/api/discover-graph", {{"family", "footprints"},
                                                           {"source_id", mined["source_id"].text},
                                                           {"footprints_activity_attribute", key},
                                                           {"footprints_discovery_variants", "entire_event_log,trace_by_trace"},
                                                           {"footprints_model", "dfg"}});
    if (error_set(found["error"])) return fail(found["error"]);
    const auto& result = found["result"];
    std::vector<std::string> names;
    for (const auto& activity : result["activities"].items) names.push_back(plain(activity["name"]));
    const auto& discovery = result["footprints"]["discovery"];
    std::string out = "F " + footprint_text(discovery["entire_event_log"], names) + " || ";
    bool first = true;
    for (const auto& trace : discovery["trace_by_trace"].items) {
      out += (first ? "" : " ; ") + footprint_text(trace["footprint"], names);
      first = false;
    }
    return out;
  }
  if (kind == "fc") {
    Fields fields;
    if (shape != "log") fields.emplace_back("mining_input_shape", shape);
    const auto mined = server.upload(fields);
    if (error_set(mined["error"]) && mined["source_id"].kind == Json::Kind::kNull) return fail(mined["error"]);
    const auto found = server.post("/api/discover-graph", {{"family", "footprints"},
                                                           {"source_id", mined["source_id"].text},
                                                           {"footprints_activity_attribute", key},
                                                           {"footprints_discovery_variants", "entire_event_log,trace_by_trace"},
                                                           {"footprints_model", "heuristic"},
                                                           {"footprints_conformance_variants", "log_model,log_extensive,trace_extensive"}});
    if (error_set(found["error"])) return fail(found["error"]);
    const auto& result = found["result"];
    std::vector<std::string> names;
    for (const auto& activity : result["activities"].items) names.push_back(plain(activity["name"]));
    const auto nm = [&](const Json& index) {
      const auto at = std::stoul(index.text);
      return at < names.size() ? names[at] : "#" + index.text;
    };
    const auto pairs = [&](const Json& items) {
      std::vector<std::string> rows;
      for (const auto& e : items.items) rows.push_back(nm(e["source"]) + ">" + nm(e["target"]));
      return sorted_join(rows, ",");
    };
    const auto labels = [&](const Json& items) {
      std::vector<std::string> rows;
      for (const auto& e : items.items) rows.push_back(nm(e));
      return sorted_join(rows, ",");
    };
    const auto extensive = [&](const Json& e) {
      return pairs(e["footprints"]) + "|st:" + labels(e["start_activities"]) + "|en:" + labels(e["end_activities"]) +
             "|aa:" + labels(e["activities_always_happening"]) + "|" + python_bool(e["min_length_fit"]) + "|" +
             python_bool(e["is_footprints_fit"]);
    };
    const auto& conformance = result["footprints"]["conformance"];
    const auto& metrics = result["footprints"]["metrics"];
    std::string out = "V " + pairs(conformance["log_model"]["violations"]) + " | L " + extensive(conformance["log_extensive"]) + " | T ";
    bool first = true;
    for (const auto& trace : conformance["trace_extensive"].items) {
      out += (first ? "" : " ; ") + extensive(trace);
      first = false;
    }
    return out + " | M " + number6(metrics["precision"]) + "/" + number6(metrics["log_fitness"]) + "/" +
           number6(metrics["perc_fit_traces"]);
  }
  if (kind == "lv") {
    const auto answer = server.workbench("/api/log-skeleton-workbench", model,
        {{"operation", "conformance_view"}, {"mining_input_shape", shape}, {"include_diagnostics", "true"},
         {"conformance_options_json", "{\"activity_key\": \"" + key + "\", \"noise_threshold\": " +
                                          (parts.at(1) == "0" ? "0.0" : parts.at(1)) + "}"}});
    if (error_set(answer["error"])) return fail(answer["error"]);
    if (error_set(answer["failure"])) return fail(answer["failure"]);
    const auto traces = ls_traces(answer["result"]["value"], plain, true);
    std::string out = "D ";
    for (std::size_t k = 0; k < traces.size(); ++k) out += (k ? " ; " : "") + traces[k];
    return out + diagnostics(answer);
  }
  const auto answer = server.workbench("/api/declare-workbench", model,
      {{"operation", parts.at(1)}, {"mining_input_shape", shape}, {"include_diagnostics", "true"},
       {"conformance_options_json", "{\"activity_key\": \"" + key + "\"}"}});
  if (error_set(answer["error"])) return fail(answer["error"]);
  if (error_set(answer["failure"])) return fail(answer["failure"]);
  std::string out = "C ";
  bool first = true;
  for (const auto& trace : answer["result"]["value"].items) {
    std::vector<std::string> rows;
    for (const auto& d : trace["deviations"].items)
      rows.push_back(d["template_name"].text + ":" + plain(d["first"]) +
                     (d["binary"].text == "true" ? "|" + plain(d["second"]) : std::string()));
    out += (first ? "" : " ; ") + sorted_join(rows, ",") + "/" + trace["no_dev_total"].text + "/" + trace["no_constr_total"].text;
    first = false;
  }
  return out + diagnostics(answer);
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

  struct Case {
    std::string label, name, content, kind, key, extra, model, expected;
  };
  const std::string f0 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><int key=\"concept:name\" value=\"7\"/><int key=\"T1\" value=\"42\"/><float key=\"T2\" value=\"3\"/><boolean key=\"T3\" value=\"FALSE\"/><date key=\"T4\" value=\"2021-03-01T08:00:00.000+00:00\"/><string key=\"T5\" value=\"x\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:17:38.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:24:50.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"x\"/><int key=\"T1\" value=\"7\"/><float key=\"T2\" value=\"0.0\"/><boolean key=\"T3\" value=\"false\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:28:58.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:36:51.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:43:40.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:48:17.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><date key=\"concept:name\" value=\"2020-12-31T23:59:59.999999+00:00\"/><int key=\"T1\" value=\"42\"/><boolean key=\"T3\" value=\"true\"/><string key=\"T6\" value=\"c1\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:55:25.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:58:02.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n</log>\n";
  const std::string f1 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><boolean key=\"concept:name\" value=\"true\"/><float key=\"T2\" value=\"2.0\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><string key=\"T5\" value=\"x\"/><string key=\"T6\" value=\"\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:20:35.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"102\"/><int key=\"T1\" value=\"7\"/><float key=\"T2\" value=\"0.0\"/><boolean key=\"T3\" value=\"True\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><string key=\"T6\" value=\"x\"/>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:25:33.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:31:08.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:38:45.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:44:19.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><boolean key=\"concept:name\" value=\"false\"/><int key=\"T1\" value=\"0\"/><float key=\"T2\" value=\"3\"/><boolean key=\"T3\" value=\"FALSE\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><boolean key=\"T5\" value=\"FALSE\"/><string key=\"T6\" value=\"\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:46:09.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:51:20.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:56:44.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:04:41.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"106\"/><int key=\"T1\" value=\"3\"/><float key=\"T2\" value=\"NaN\"/><boolean key=\"T3\" value=\"true\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><date key=\"T5\" value=\"2020-12-31T23:59:59.999999+00:00\"/><string key=\"T6\" value=\"x\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:06:13.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:12:13.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:19:41.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:28:31.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"108\"/><int key=\"T1\" value=\"42\"/><float key=\"T2\" value=\"-0.0\"/><boolean key=\"T3\" value=\"false\"/><date key=\"T4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><int key=\"T5\" value=\"-1\"/><string key=\"T6\" value=\"1\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:31:25.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:38:52.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"110\"/><float key=\"T2\" value=\"2.0\"/><boolean key=\"T3\" value=\"True\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><boolean key=\"T5\" value=\"True\"/><string key=\"T6\" value=\"x\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:47:58.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:51:37.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"112\"/><int key=\"T1\" value=\"7\"/><float key=\"T2\" value=\"0.0\"/><boolean key=\"T3\" value=\"FALSE\"/><date key=\"T4\" value=\"2021-03-01T08:00:00.000+00:00\"/><string key=\"T5\" value=\"x\"/><string key=\"T6\" value=\"c1\"/>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T10:00:25.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n</log>\n";
  const std::string f2 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><int key=\"concept:name\" value=\"3\"/><int key=\"T1\" value=\"0\"/><float key=\"T2\" value=\"0.0\"/><date key=\"T5\" value=\"2020-12-31T23:59:59.999999+00:00\"/><string key=\"T6\" value=\"x\"/>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:12:36.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:21:15.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n<trace><date key=\"concept:name\" value=\"2021-03-01T09:00:00.000+01:00\"/><float key=\"T2\" value=\"NaN\"/><boolean key=\"T3\" value=\"true\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><float key=\"T5\" value=\"-0.0\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:21:58.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:26:52.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:27:48.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:29:39.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n</log>\n";
  const std::string f3 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><int key=\"concept:name\" value=\"-1\"/><int key=\"T1\" value=\"-1\"/><float key=\"T2\" value=\"2.0\"/><boolean key=\"T3\" value=\"True\"/><boolean key=\"T5\" value=\"false\"/><string key=\"T6\" value=\"True\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:22:10.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:31:42.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:34:36.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:41:28.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"7\"/><int key=\"T1\" value=\"0\"/><boolean key=\"T3\" value=\"FALSE\"/><date key=\"T4\" value=\"2021-03-01T08:00:00.000+00:00\"/><string key=\"T5\" value=\"1\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:42:18.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:44:58.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"42\"/><int key=\"T1\" value=\"-1\"/><float key=\"T2\" value=\"0.0\"/><boolean key=\"T3\" value=\"false\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><int key=\"T5\" value=\"1\"/><string key=\"T6\" value=\"x\"/>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:48:54.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:53:40.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:57:17.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"0\"/><int key=\"T1\" value=\"7\"/><float key=\"T2\" value=\"2.0\"/><boolean key=\"T3\" value=\"True\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><string key=\"T5\" value=\"c1\"/><string key=\"T6\" value=\"c1\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:05:05.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n</log>\n";
  const std::string f4 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><float key=\"concept:name\" value=\"0.0\"/><date key=\"T4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><string key=\"T5\" value=\"c1\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:16:49.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:21:38.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><float key=\"concept:name\" value=\"NaN\"/><int key=\"T1\" value=\"0\"/><float key=\"T2\" value=\"1.5\"/><boolean key=\"T3\" value=\"FALSE\"/><string key=\"T6\" value=\"\"/>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:28:57.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:37:14.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:40:39.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><float key=\"concept:name\" value=\"3\"/><int key=\"T1\" value=\"0\"/><float key=\"T2\" value=\"0.0\"/><boolean key=\"T3\" value=\"True\"/><int key=\"T5\" value=\"0\"/><string key=\"T6\" value=\"\"/>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:41:54.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:47:22.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"106\"/><int key=\"T1\" value=\"3\"/><float key=\"T2\" value=\"1.5\"/><boolean key=\"T3\" value=\"false\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><date key=\"T5\" value=\"2021-03-01T08:00:00.000+00:00\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:48:22.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><float key=\"concept:name\" value=\"1e3\"/><int key=\"T1\" value=\"0\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><string key=\"T5\" value=\"x\"/><string key=\"T6\" value=\"True\"/>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:54:14.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:01:40.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:10:36.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:12:08.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n<trace><float key=\"concept:name\" value=\"1.5\"/><float key=\"T2\" value=\"1e3\"/><boolean key=\"T3\" value=\"True\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><string key=\"T5\" value=\"1.5\"/><string key=\"T6\" value=\"\"/>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:12:52.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><float key=\"concept:name\" value=\"2.0\"/><int key=\"T1\" value=\"42\"/><float key=\"T2\" value=\"3\"/><boolean key=\"T3\" value=\"FALSE\"/><date key=\"T4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><string key=\"T6\" value=\"True\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:19:35.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:22:28.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:24:17.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:27:13.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"114\"/><float key=\"T2\" value=\"3\"/><boolean key=\"T3\" value=\"FALSE\"/><date key=\"T4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><boolean key=\"T5\" value=\"false\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:28:12.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n</log>\n";
  const std::string f5 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><string key=\"concept:name\" value=\"x\"/><int key=\"T1\" value=\"0\"/><float key=\"T2\" value=\"1.5\"/><boolean key=\"T3\" value=\"True\"/><date key=\"T4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><float key=\"T5\" value=\"0.0\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:11:11.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"True\"/><int key=\"T1\" value=\"1\"/><float key=\"T2\" value=\"2.0\"/><boolean key=\"T3\" value=\"true\"/><date key=\"T4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><string key=\"T5\" value=\"\"/><string key=\"T6\" value=\"1\"/>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:11:47.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:18:50.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:28:40.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"c1\"/><int key=\"T1\" value=\"-1\"/><float key=\"T2\" value=\"0.0\"/><boolean key=\"T3\" value=\"false\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><int key=\"T5\" value=\"7\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:28:49.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n</log>\n";
  const std::string f6 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><float key=\"concept:name\" value=\"0.0\"/><int key=\"T1\" value=\"0\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><string key=\"T6\" value=\"1\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:18:30.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:27:13.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:33:34.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><float key=\"concept:name\" value=\"1.5\"/><int key=\"T1\" value=\"1\"/><float key=\"T2\" value=\"3\"/><boolean key=\"T3\" value=\"true\"/><date key=\"T4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><int key=\"T5\" value=\"42\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:41:36.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"True\"/><int key=\"T1\" value=\"0\"/><float key=\"T2\" value=\"0.0\"/><boolean key=\"T3\" value=\"FALSE\"/><date key=\"T4\" value=\"2021-03-01T08:00:00.000+00:00\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:42:02.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:49:25.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n</log>\n";
  const std::string f7 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><boolean key=\"concept:name\" value=\"True\"/><int key=\"T1\" value=\"0\"/><float key=\"T2\" value=\"2.0\"/><boolean key=\"T3\" value=\"false\"/><boolean key=\"T5\" value=\"true\"/><string key=\"T6\" value=\"1\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:15:03.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:16:23.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><boolean key=\"concept:name\" value=\"false\"/><int key=\"T1\" value=\"3\"/><float key=\"T2\" value=\"1.5\"/><boolean key=\"T3\" value=\"false\"/><date key=\"T5\" value=\"2021-03-01T09:00:00.000+01:00\"/><string key=\"T6\" value=\"True\"/>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:18:32.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:22:58.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:29:37.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:36:46.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n</log>\n";
  const std::string f8 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><string key=\"concept:name\" value=\"1.5\"/><int key=\"T1\" value=\"1\"/><boolean key=\"T3\" value=\"True\"/><date key=\"T4\" value=\"2021-03-01T08:00:00.000+00:00\"/><int key=\"T5\" value=\"42\"/><string key=\"T6\" value=\"x\"/>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:09:17.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:12:57.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"True\"/><int key=\"T1\" value=\"0\"/><boolean key=\"T3\" value=\"true\"/><string key=\"T5\" value=\"1\"/>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:14:49.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:20:11.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:23:52.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n</log>\n";
  const std::string f9 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><string key=\"concept:name\" value=\"1\"/><int key=\"T1\" value=\"-1\"/><boolean key=\"T3\" value=\"true\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><boolean key=\"T5\" value=\"false\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:16:38.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><int key=\"T1\" value=\"-1\"/><boolean key=\"T3\" value=\"true\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><float key=\"T5\" value=\"3\"/><string key=\"T6\" value=\"x\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:25:42.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:32:20.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:36:06.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"\"/><int key=\"T1\" value=\"42\"/><float key=\"T2\" value=\"3\"/><boolean key=\"T3\" value=\"false\"/><date key=\"T4\" value=\"2021-03-01T08:00:00.000+00:00\"/><boolean key=\"T5\" value=\"FALSE\"/><string key=\"T6\" value=\"True\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:41:04.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:41:17.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:50:12.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:54:40.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"106\"/><int key=\"T1\" value=\"7\"/><float key=\"T2\" value=\"1e3\"/><boolean key=\"T3\" value=\"FALSE\"/><float key=\"T5\" value=\"3\"/><string key=\"T6\" value=\"\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:57:21.000+00:00\"/><int key=\"K1\" value=\"2\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:58:57.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"c1\"/><int key=\"T1\" value=\"0\"/><float key=\"T2\" value=\"2.0\"/><date key=\"T4\" value=\"2021-03-01T08:00:00.000+00:00\"/><boolean key=\"T5\" value=\"true\"/><string key=\"T6\" value=\"True\"/>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:05:29.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:08:55.000+00:00\"/><int key=\"K1\" value=\"1\"/></event>\n</trace>\n<trace><int key=\"concept:name\" value=\"110\"/><int key=\"T1\" value=\"-1\"/><float key=\"T2\" value=\"-0.0\"/><boolean key=\"T3\" value=\"false\"/><date key=\"T4\" value=\"2021-03-01T09:00:00.000+01:00\"/><boolean key=\"T5\" value=\"FALSE\"/><string key=\"T6\" value=\"1.5\"/>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T09:11:49.000+00:00\"/><int key=\"K1\" value=\"3\"/></event>\n</trace>\n</log>\n";
  const std::string f10 = "case:concept:name,concept:name,time:timestamp,start_timestamp,K1,K2,K3,K4,K5,K6\nc0,d,2021-03-01 08:08:00,True,p,0.0,2021-03-01 08:00:00,2,True,b\nc0,b,2021-03-01 08:09:00,False,q,0,2021-03-02 09:30:00,,False,1\nc1,c,2021-03-01 08:10:00,True,r,0.0,2021-03-01 08:00:00,3,,a\nc1,a,,True,q,-0,2021-03-02 09:30:00,1,False,\nc1,a,2021-03-01 08:17:00,True,r,0.0,2021-03-01 08:00:00,3,False,a\nc2,c,2021-03-01 08:18:00,True,r,-0,,,True,a\nc2,c,2021-03-01 08:21:00,False,,0.0,,1,True,b\nc2,d,2021-03-01 08:23:00,True,p,1.5,,2,True,1\n";
  const std::string f11 = "case:concept:name,concept:name,time:timestamp,start_timestamp,K1,K2,K3,K4,K5,K6\nc0,c,2021-03-11 18:00:00,1,p,,2021-03-01 08:00:00,1,True,a\nc0,a,2021-03-12 14:00:00,18446744073709551625,,-0,2021-03-01 08:00:00,2,True,1\nc0,a,2021-03-13 10:00:00,2,r,0.0,2021-03-01 08:00:00,3,False,a\nc0,c,2021-03-15 02:00:00,0,,-0.0,2021-03-02 09:30:00,1,False,1\n";
  const std::string f12 = "case:concept:name,concept:name,time:timestamp,start_timestamp,K1,K2,K3,K4,K5,K6\nc0,c,2021-03-11 08:00:00,0,,-0,,3,True,\n";
  const std::string f13 = "case:concept:name,concept:name,time:timestamp,start_timestamp,K1,K2,K3,K4,K5,K6\nc0,d,2021-03-01 08:08:00,True,p,1.5,2021-03-01 08:00:00,2,True,b\nc0,b,2021-03-01 08:09:00,False,q,3.0,2021-03-02 09:30:00,,False,1\nc1,c,2021-03-01 08:10:00,True,r,3.0,2021-03-01 08:00:00,3,,a\nc1,a,,True,q,2.5,2021-03-02 09:30:00,1,False,\nc1,a,2021-03-01 08:17:00,True,r,3.0,2021-03-01 08:00:00,3,False,a\nc2,c,2021-03-01 08:18:00,True,r,2.5,,,True,a\nc2,c,2021-03-01 08:21:00,False,,1.5,,1,True,b\nc2,d,2021-03-01 08:23:00,True,p,,,2,True,1\n";
  const std::string f14 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><string key=\"concept:name\" value=\"c0\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:00:40.000+00:00\"/><int key=\"K1\" value=\"10\"/><float key=\"K2\" value=\"inf\"/><boolean key=\"K3\" value=\"1\"/><date key=\"K4\" value=\"2021-03-01T08:00:00.000+00:00\"/><int key=\"K5\" value=\"-1\"/><string key=\"K6\" value=\"9\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:01:08.000+00:00\"/><int key=\"K1\" value=\"1\"/><float key=\"K2\" value=\"0.0\"/><boolean key=\"K3\" value=\"true\"/><date key=\"K4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><float key=\"K5\" value=\"3.0\"/><string key=\"K6\" value=\"010\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:01:36.000+00:00\"/><int key=\"K1\" value=\"100\"/><float key=\"K2\" value=\"NaN\"/><boolean key=\"K3\" value=\"1\"/><string key=\"K4\"/><float key=\"K5\" value=\"2.5\"/><string key=\"K6\" value=\"B\"/></event>\n</trace>\n</log>\n";
  const std::string f15 = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n<trace><string key=\"concept:name\" value=\"c0\"/>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:00:07.000+00:00\"/><int key=\"K1\" value=\"3\"/><float key=\"K2\" value=\"2.25\"/><boolean key=\"K3\" value=\"True\"/><date key=\"K4\" value=\"2021-03-01T08:00:00.000+00:00\"/><float key=\"K5\" value=\"3.0\"/><string key=\"K6\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"c1\"/>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:00:33.000+00:00\"/><int key=\"K1\" value=\"9223372036854775808\"/><float key=\"K2\" value=\"NaN\"/><boolean key=\"K3\" value=\"true\"/><date key=\"K4\" value=\"2021-03-01T09:00:00.000+01:00\"/><string key=\"K5\"/><string key=\"K6\" value=\"10\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:01:15.000+00:00\"/><int key=\"K1\" value=\"9223372036854775808\"/><float key=\"K2\" value=\"NaN\"/><boolean key=\"K3\" value=\"true\"/><date key=\"K4\" value=\"2021-03-01T09:00:00.000+01:00\"/><int key=\"K5\" value=\"0\"/><string key=\"K6\" value=\"10\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:01:42.000+00:00\"/><int key=\"K1\" value=\"0\"/><float key=\"K2\" value=\"0.0\"/><boolean key=\"K3\" value=\"FALSE\"/><date key=\"K4\" value=\"2021-03-02T08:00:00.000-05:00\"/><int key=\"K5\" value=\"1\"/><string key=\"K6\" value=\"a\"/></event>\n<event><string key=\"concept:name\" value=\"e\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:01:47.000+00:00\"/><int key=\"K1\" value=\"0\"/><float key=\"K2\" value=\"0.0\"/><boolean key=\"K3\" value=\"FALSE\"/><string key=\"K4\"/><int key=\"K5\" value=\"1\"/><string key=\"K6\" value=\"a\"/></event>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:02:18.000+00:00\"/><int key=\"K1\" value=\"18446744073709551615\"/><float key=\"K2\" value=\"inf\"/><string key=\"K3\"/><string key=\"K4\"/><float key=\"K5\" value=\"1.0\"/><string key=\"K6\" value=\"010\"/></event>\n<event><string key=\"concept:name\" value=\"d\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:02:26.000+00:00\"/><int key=\"K1\" value=\"2\"/><float key=\"K2\" value=\"0.5\"/><boolean key=\"K3\" value=\"true\"/><date key=\"K4\" value=\"2020-12-31T23:59:59.999999+00:00\"/><int key=\"K5\" value=\"-1\"/><string key=\"K6\" value=\"-1\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"c2\"/>\n<event><string key=\"concept:name\" value=\"b\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:02:52.000+00:00\"/><int key=\"K1\" value=\"3\"/><float key=\"K2\" value=\"2.25\"/><boolean key=\"K3\" value=\"True\"/><date key=\"K4\" value=\"2021-03-01T08:00:00.000+00:00\"/><float key=\"K5\" value=\"3.0\"/><string key=\"K6\" value=\"\"/></event>\n<event><string key=\"concept:name\" value=\"a\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:03:17.000+00:00\"/><int key=\"K1\" value=\"9223372036854775808\"/><float key=\"K2\" value=\"NaN\"/><boolean key=\"K3\" value=\"true\"/><date key=\"K4\" value=\"2021-03-01T09:00:00.000+01:00\"/><int key=\"K5\" value=\"0\"/><string key=\"K6\" value=\"10\"/></event>\n</trace>\n<trace><string key=\"concept:name\" value=\"c3\"/>\n<event><string key=\"concept:name\" value=\"c\"/><date key=\"time:timestamp\" value=\"2021-03-01T08:03:54.000+00:00\"/><int key=\"K1\" value=\"18446744073709551615\"/><float key=\"K2\" value=\"inf\"/><boolean key=\"K3\" value=\"true\"/><date key=\"K4\" value=\"2021-03-03T10:30:00+02:00\"/><float key=\"K5\" value=\"1.0\"/><string key=\"K6\" value=\"010\"/></event>\n</trace>\n</log>\n";
  const std::string m0 = "{\"activ_freq\": {\"a\": [0, 1], \"c\": [0, 1, 2], \"d\": [0, 3], \"e\": [0, 1]}, \"always_after\": [{\"source\": \"e\", \"target\": \"a\"}], \"always_before\": [{\"source\": \"a\", \"target\": \"e\"}], \"directly_follows\": [{\"source\": \"e\", \"target\": \"a\"}], \"equivalence\": [{\"source\": \"a\", \"target\": \"e\"}, {\"source\": \"e\", \"target\": \"a\"}], \"never_together\": [{\"source\": \"a\", \"target\": \"c\"}, {\"source\": \"a\", \"target\": \"d\"}, {\"source\": \"c\", \"target\": \"a\"}, {\"source\": \"c\", \"target\": \"e\"}, {\"source\": \"d\", \"target\": \"a\"}, {\"source\": \"d\", \"target\": \"e\"}, {\"source\": \"e\", \"target\": \"c\"}, {\"source\": \"e\", \"target\": \"d\"}]}";
  const std::string m1 = "{\"rules\": {\"nonchainsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}], \"noncoexistence\": [{\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}], \"nonsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}]}}";
  const std::string m2 = "{\"activ_freq\": {\"a\": [0, 1, 2], \"b\": [0, 1], \"c\": [0, 1], \"d\": [0, 1, 2], \"e\": [0, 2]}, \"always_after\": [{\"source\": \"c\", \"target\": \"d\"}], \"always_before\": [], \"directly_follows\": [{\"source\": \"c\", \"target\": \"d\"}], \"equivalence\": [{\"source\": \"c\", \"target\": \"d\"}], \"never_together\": [{\"source\": \"a\", \"target\": \"c\"}, {\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"b\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"a\"}, {\"source\": \"c\", \"target\": \"b\"}, {\"source\": \"c\", \"target\": \"e\"}, {\"source\": \"e\", \"target\": \"b\"}, {\"source\": \"e\", \"target\": \"c\"}]}";
  const std::string m3 = "{\"activ_freq\": {\"a\": [0, 1, 2], \"b\": [0, 1], \"c\": [0, 1], \"d\": [0, 1, 2], \"e\": [0, 2]}, \"always_after\": [{\"source\": \"c\", \"target\": \"d\"}], \"always_before\": [], \"directly_follows\": [{\"source\": \"c\", \"target\": \"d\"}], \"equivalence\": [{\"source\": \"c\", \"target\": \"d\"}], \"never_together\": [{\"source\": \"a\", \"target\": \"c\"}, {\"source\": \"a\", \"target\": \"e\"}, {\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"b\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"a\"}, {\"source\": \"c\", \"target\": \"b\"}, {\"source\": \"c\", \"target\": \"e\"}, {\"source\": \"d\", \"target\": \"c\"}, {\"source\": \"d\", \"target\": \"e\"}, {\"source\": \"e\", \"target\": \"b\"}, {\"source\": \"e\", \"target\": \"c\"}]}";
  const std::string m4 = "{\"rules\": {\"absence\": [{\"binary\": false, \"confidence\": 1, \"first\": \"c\", \"second\": \"\", \"support\": 1}, {\"binary\": false, \"confidence\": 1, \"first\": \"e\", \"second\": \"\", \"support\": 1}], \"nonchainsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}], \"noncoexistence\": [{\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}], \"nonsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}]}}";
  const std::string m5 = "{\"activ_freq\": {\"a\": [0, 1], \"b\": [0, 1], \"c\": [0, 1], \"d\": [0, 1], \"e\": [0, 2]}, \"always_after\": [{\"source\": \"b\", \"target\": \"a\"}, {\"source\": \"c\", \"target\": \"d\"}, {\"source\": \"c\", \"target\": \"e\"}, {\"source\": \"d\", \"target\": \"e\"}], \"always_before\": [{\"source\": \"a\", \"target\": \"b\"}, {\"source\": \"c\", \"target\": \"e\"}, {\"source\": \"d\", \"target\": \"c\"}, {\"source\": \"d\", \"target\": \"e\"}], \"directly_follows\": [{\"source\": \"b\", \"target\": \"a\"}, {\"source\": \"c\", \"target\": \"d\"}, {\"source\": \"d\", \"target\": \"e\"}], \"equivalence\": [{\"source\": \"a\", \"target\": \"b\"}, {\"source\": \"b\", \"target\": \"a\"}, {\"source\": \"c\", \"target\": \"d\"}, {\"source\": \"d\", \"target\": \"c\"}], \"never_together\": [{\"source\": \"a\", \"target\": \"c\"}, {\"source\": \"a\", \"target\": \"d\"}, {\"source\": \"a\", \"target\": \"e\"}, {\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"b\", \"target\": \"d\"}, {\"source\": \"b\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"a\"}, {\"source\": \"c\", \"target\": \"b\"}, {\"source\": \"d\", \"target\": \"a\"}, {\"source\": \"d\", \"target\": \"b\"}, {\"source\": \"e\", \"target\": \"a\"}, {\"source\": \"e\", \"target\": \"b\"}]}";
  const std::string m6 = "{\"rules\": {\"nonchainsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"e\", \"support\": 1}], \"noncoexistence\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"e\", \"support\": 1}], \"nonsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"e\", \"support\": 1}]}}";
  const std::string m7 = "{\"activ_freq\": {\"a\": [0, 1, 2], \"b\": [0, 1], \"c\": [0, 1], \"d\": [0, 1], \"e\": [0, 1]}, \"always_after\": [{\"source\": \"b\", \"target\": \"a\"}, {\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"d\", \"target\": \"a\"}, {\"source\": \"d\", \"target\": \"e\"}], \"always_before\": [{\"source\": \"b\", \"target\": \"a\"}], \"directly_follows\": [{\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"d\", \"target\": \"e\"}], \"equivalence\": [{\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"d\", \"target\": \"a\"}, {\"source\": \"d\", \"target\": \"e\"}, {\"source\": \"e\", \"target\": \"a\"}], \"never_together\": [{\"source\": \"b\", \"target\": \"d\"}, {\"source\": \"b\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"d\"}, {\"source\": \"c\", \"target\": \"e\"}, {\"source\": \"d\", \"target\": \"b\"}, {\"source\": \"d\", \"target\": \"c\"}, {\"source\": \"e\", \"target\": \"b\"}, {\"source\": \"e\", \"target\": \"c\"}]}";
  const std::string m8 = "{\"rules\": {\"nonchainsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}], \"noncoexistence\": [{\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}], \"nonsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}]}}";
  const std::string m9 = "{\"rules\": {\"nonchainsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"e\", \"support\": 1}], \"noncoexistence\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"a\", \"support\": 1}], \"nonsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"e\", \"support\": 1}]}}";
  const std::string m10 = "{\"rules\": {\"nonchainsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"d\", \"support\": 1}], \"noncoexistence\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"d\", \"support\": 1}], \"nonsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"d\", \"support\": 1}]}}";
  const std::string m11 = "{\"activ_freq\": {\"a\": [0, 1], \"b\": [0, 1], \"c\": [0, 1], \"d\": [0, 1], \"e\": [0, 1]}, \"always_after\": [{\"source\": \"a\", \"target\": \"d\"}, {\"source\": \"a\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"b\"}], \"always_before\": [{\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"d\", \"target\": \"a\"}, {\"source\": \"d\", \"target\": \"e\"}], \"directly_follows\": [{\"source\": \"a\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"b\"}], \"equivalence\": [{\"source\": \"a\", \"target\": \"d\"}, {\"source\": \"a\", \"target\": \"e\"}, {\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"c\", \"target\": \"b\"}, {\"source\": \"d\", \"target\": \"a\"}, {\"source\": \"d\", \"target\": \"e\"}], \"never_together\": [{\"source\": \"a\", \"target\": \"b\"}, {\"source\": \"a\", \"target\": \"c\"}, {\"source\": \"b\", \"target\": \"a\"}, {\"source\": \"b\", \"target\": \"d\"}, {\"source\": \"b\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"a\"}, {\"source\": \"c\", \"target\": \"d\"}, {\"source\": \"c\", \"target\": \"e\"}, {\"source\": \"d\", \"target\": \"b\"}, {\"source\": \"d\", \"target\": \"c\"}, {\"source\": \"e\", \"target\": \"b\"}, {\"source\": \"e\", \"target\": \"c\"}]}";
  const std::string m12 = "{\"activ_freq\": {\"b\": [1, 3], \"c\": [1]}, \"always_after\": [{\"source\": \"c\", \"target\": \"b\"}], \"always_before\": [], \"directly_follows\": [{\"source\": \"c\", \"target\": \"b\"}], \"equivalence\": [], \"never_together\": []}";
  const std::string m13 = "{\"activ_freq\": {\"b\": [0, 1], \"c\": [0, 1], \"e\": [1, 2]}, \"always_after\": [{\"source\": \"c\", \"target\": \"b\"}], \"always_before\": [{\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"b\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"e\"}], \"directly_follows\": [{\"source\": \"c\", \"target\": \"b\"}], \"equivalence\": [{\"source\": \"b\", \"target\": \"c\"}, {\"source\": \"b\", \"target\": \"e\"}, {\"source\": \"c\", \"target\": \"b\"}, {\"source\": \"c\", \"target\": \"e\"}], \"never_together\": []}";
  const std::string m14 = "{\"rules\": {\"existence\": [{\"binary\": false, \"confidence\": 1, \"first\": \"e\", \"second\": \"\", \"support\": 1}], \"init\": [{\"binary\": false, \"confidence\": 1, \"first\": \"e\", \"second\": \"\", \"support\": 1}], \"nonchainsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"e\", \"support\": 1}], \"nonsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"e\", \"support\": 1}]}}";
  const std::string m15 = "{\"rules\": {\"absence\": [{\"binary\": false, \"confidence\": 1, \"first\": \"e\", \"second\": \"\", \"support\": 1}], \"nonchainsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}], \"noncoexistence\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}], \"nonsuccession\": [{\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"d\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"d\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"c\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"c\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"e\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"a\", \"second\": \"b\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"e\", \"second\": \"a\", \"support\": 1}, {\"binary\": true, \"confidence\": 1, \"first\": \"b\", \"second\": \"d\", \"support\": 1}]}}";
  const std::vector<Case> cases = {
      {"t100000.xes lv concept:name log:0", "t100000.xes", f0, "lv", "concept:name", "log:0", m0, "D /0/11 ; /0/6 ; /0/3 | G i:7/0/11/1.000000 ; s:x/0/6/1.000000 ; T/0/3/1.000000"},
      {"t100000.xes lv concept:name log:0.3", "t100000.xes", f0, "lv", "concept:name", "log:0.3", m0, "D /0/11 ; /0/6 ; /0/3 | G i:7/0/11/1.000000 ; s:x/0/6/1.000000 ; T/0/3/1.000000"},
      {"t100000.xes lv concept:name dataframe:0", "t100000.xes", f0, "lv", "concept:name", "dataframe:0", m0, "error: '<' not supported between instances of 'datetime.datetime' and 'int'"},
      {"t100000.xes lv concept:name dataframe:0.3", "t100000.xes", f0, "lv", "concept:name", "dataframe:0.3", m0, "error: '<' not supported between instances of 'datetime.datetime' and 'int'"},
      {"t100000.xes lv concept:name lazyframe:0", "t100000.xes", f0, "lv", "concept:name", "lazyframe:0", m0, "D /0/11 ; /0/6 ; /0/3 | G s:7/0/11/1.000000 ; s:x/0/6/1.000000 ; s:2020-12-31 23:59:59.999999+00:00/0/3/1.000000"},
      {"t100000.xes lv concept:name lazyframe:0.3", "t100000.xes", f0, "lv", "concept:name", "lazyframe:0.3", m0, "D /0/11 ; /0/6 ; /0/3 | G s:7/0/11/1.000000 ; s:x/0/6/1.000000 ; s:2020-12-31 23:59:59.999999+00:00/0/3/1.000000"},
      {"t100000.xes dc concept:name log:conformance", "t100000.xes", f0, "dc", "concept:name", "log:conformance", m1, "C /0/12 ; /0/12 ; /0/12 | G i:7/0/12/1.000000 ; s:x/0/12/1.000000 ; T/0/12/1.000000"},
      {"t100000.xes dc concept:name log:conformance_view", "t100000.xes", f0, "dc", "concept:name", "log:conformance_view", m1, "C /0/12 ; /0/12 ; /0/12 | G i:7/0/12/1.000000 ; s:x/0/12/1.000000 ; T/0/12/1.000000"},
      {"t100000.xes dc concept:name dataframe:conformance", "t100000.xes", f0, "dc", "concept:name", "dataframe:conformance", m1, "error: '<' not supported between instances of 'int' and 'str'"},
      {"t100000.xes dc concept:name dataframe:conformance_view", "t100000.xes", f0, "dc", "concept:name", "dataframe:conformance_view", m1, "error: '<' not supported between instances of 'int' and 'str'"},
      {"t100000.xes dc concept:name lazyframe:conformance", "t100000.xes", f0, "dc", "concept:name", "lazyframe:conformance", m1, "C /0/12 ; /0/12 ; /0/12 | G s:7/0/12/1.000000 ; s:x/0/12/1.000000 ; s:2020-12-31 23:59:59.999999+00:00/0/12/1.000000"},
      {"t100000.xes dc concept:name lazyframe:conformance_view", "t100000.xes", f0, "dc", "concept:name", "lazyframe:conformance_view", m1, "C /0/12 ; /0/12 ; /0/12 | G s:7/0/12/1.000000 ; s:x/0/12/1.000000 ; s:2020-12-31 23:59:59.999999+00:00/0/12/1.000000"},
      {"t100003.xes lv concept:name log:0", "t100003.xes", f1, "lv", "concept:name", "log:0", m2, "D /0/2 ; /0/6 ; /0/6 ; /0/6 ; /0/8 ; /0/5 ; /0/1 | G b/0/2/1.000000 ; i:102/0/6/1.000000 ; b/0/6/1.000000 ; i:106/0/6/1.000000 ; i:108/0/8/1.000000 ; i:110/0/5/1.000000 ; i:112/0/1/1.000000"},
      {"t100003.xes lv concept:name dataframe:0", "t100003.xes", f1, "lv", "concept:name", "dataframe:0", m2, "D /0/6 ; /0/2 ; /0/6 ; /0/6 ; /0/8 ; /0/5 ; /0/1 | G b/0/6/1.000000 ; i:102/0/2/1.000000 ; b/0/6/1.000000 ; i:106/0/6/1.000000 ; i:108/0/8/1.000000 ; i:110/0/5/1.000000 ; i:112/0/1/1.000000"},
      {"t100003.xes lv concept:name dataframe:0.3", "t100003.xes", f1, "lv", "concept:name", "dataframe:0.3", m3, "D /0/9 ; /0/3 ; /0/9 ; nt:a|e,nt:d|e/2/9 ; nt:d|c/1/10 ; /0/6 ; /0/3 | G b/0/9/1.000000 ; i:102/0/3/1.000000 ; b/0/9/1.000000 ; i:106/2/9/0.777778 ; i:108/1/10/0.900000 ; i:110/0/6/1.000000 ; i:112/0/3/1.000000"},
      {"t100003.xes lv concept:name lazyframe:0", "t100003.xes", f1, "lv", "concept:name", "lazyframe:0", m2, "D /0/2 ; /0/6 ; /0/6 ; /0/6 ; /0/8 ; /0/5 ; /0/1 | G s:True/0/2/1.000000 ; s:102/0/6/1.000000 ; s:False/0/6/1.000000 ; s:106/0/6/1.000000 ; s:108/0/8/1.000000 ; s:110/0/5/1.000000 ; s:112/0/1/1.000000"},
      {"t100003.xes dc concept:name log:conformance", "t100003.xes", f1, "dc", "concept:name", "log:conformance", m4, "C /0/16 ; /0/16 ; nonchainsuccession:b|d,nonsuccession:b|d/2/16 ; absence:e,nonsuccession:a|d/2/16 ; absence:c/1/16 ; /0/16 ; /0/16 | G b/0/16/1.000000 ; i:102/0/16/1.000000 ; b/2/16/0.875000 ; i:106/2/16/0.875000 ; i:108/1/16/0.937500 ; i:110/0/16/1.000000 ; i:112/0/16/1.000000"},
      {"t100003.xes dc concept:name dataframe:conformance", "t100003.xes", f1, "dc", "concept:name", "dataframe:conformance", m4, "C nonchainsuccession:b|d,nonsuccession:b|d/2/16 ; /0/16 ; /0/16 ; absence:e,nonsuccession:a|d/2/16 ; absence:c/1/16 ; /0/16 ; /0/16 | G b/2/16/0.875000 ; i:102/0/16/1.000000 ; b/0/16/1.000000 ; i:106/2/16/0.875000 ; i:108/1/16/0.937500 ; i:110/0/16/1.000000 ; i:112/0/16/1.000000"},
      {"t100003.xes dc concept:name dataframe:conformance_view", "t100003.xes", f1, "dc", "concept:name", "dataframe:conformance_view", m4, "C nonchainsuccession:b|d,nonsuccession:b|d/2/16 ; /0/16 ; /0/16 ; absence:e,nonsuccession:a|d/2/16 ; absence:c/1/16 ; /0/16 ; /0/16 | G b/2/16/0.875000 ; i:102/0/16/1.000000 ; b/0/16/1.000000 ; i:106/2/16/0.875000 ; i:108/1/16/0.937500 ; i:110/0/16/1.000000 ; i:112/0/16/1.000000"},
      {"t100003.xes dc concept:name lazyframe:conformance", "t100003.xes", f1, "dc", "concept:name", "lazyframe:conformance", m4, "C /0/16 ; absence:e,nonsuccession:a|d/2/16 ; absence:c/1/16 ; /0/16 ; /0/16 ; nonchainsuccession:b|d,nonsuccession:b|d/2/16 ; /0/16 | G s:True/0/16/1.000000 ; s:102/2/16/0.875000 ; s:False/1/16/0.937500 ; s:106/0/16/1.000000 ; s:108/0/16/1.000000 ; s:110/2/16/0.875000 ; s:112/0/16/1.000000"},
      {"t100006.xes lv concept:name dataframe:0", "t100006.xes", f2, "lv", "concept:name", "dataframe:0", m5, "error: '<' not supported between instances of 'datetime.datetime' and 'int'"},
      {"t100006.xes dc concept:name dataframe:conformance", "t100006.xes", f2, "dc", "concept:name", "dataframe:conformance", m6, "error: '<' not supported between instances of 'int' and 'datetime.datetime'"},
      {"t100009.xes lv concept:name dataframe:0", "t100009.xes", f3, "lv", "concept:name", "dataframe:0", m7, "D /0/12 ; /0/3 ; /0/5 ; /0/13 | G i:-1/0/12/1.000000 ; i:7/0/3/1.000000 ; i:42/0/5/1.000000 ; i:0/0/13/1.000000"},
      {"t100009.xes dc concept:name dataframe:conformance", "t100009.xes", f3, "dc", "concept:name", "dataframe:conformance", m8, "C /0/10 ; /0/10 ; /0/10 ; /0/10 | G i:-1/0/10/1.000000 ; i:7/0/10/1.000000 ; i:42/0/10/1.000000 ; i:0/0/10/1.000000"},
      {"t100009.xes dc concept:name lazyframe:conformance", "t100009.xes", f3, "dc", "concept:name", "lazyframe:conformance", m8, "error: the case ID column should be of type string."},
      {"t100015.xes dc concept:name dataframe:conformance", "t100015.xes", f4, "dc", "concept:name", "dataframe:conformance", m9, "C nonchainsuccession:b|c,noncoexistence:b|c,noncoexistence:c|b,nonsuccession:b|c/4/32 ; /0/32 ; nonchainsuccession:c|e,noncoexistence:c|e,noncoexistence:e|c,nonsuccession:c|e,nonsuccession:e|d/5/32 ; nonchainsuccession:e|b,nonsuccession:e|b/2/32 ; /0/32 ; /0/32 ; nonchainsuccession:b|d,nonchainsuccession:d|e,noncoexistence:a|b,noncoexistence:b|a,noncoexistence:b|d,noncoexistence:d|b,nonsuccession:b|a,nonsuccession:b|d,nonsuccession:b|e,nonsuccession:d|e/10/32 ; /0/32 | G error: list index out of range"},
      {"t100021.xes dc concept:name log:conformance", "t100021.xes", f5, "dc", "concept:name", "log:conformance", m10, "C /0/6 ; /0/6 ; /0/6 | G s:x/0/6/1.000000 ; s:True/0/6/1.000000 ; s:c1/0/6/1.000000"},
      {"t100024.xes lv concept:name dataframe:0", "t100024.xes", f6, "lv", "concept:name", "dataframe:0", m11, "D /0/18 ; /0/3 ; /0/13 | G f/0/18/1.000000 ; f/0/3/1.000000 ; s:True/0/13/1.000000"},
      {"t100027.xes lv concept:name lazyframe:0", "t100027.xes", f7, "lv", "concept:name", "lazyframe:0", m12, "D /0/4 ; /0/4 | G b/0/4/1.000000 ; b/0/4/1.000000"},
      {"t100033.xes lv concept:name log:0", "t100033.xes", f8, "lv", "concept:name", "log:0", m13, "D /0/1 ; /0/12 | G s:1.5/0/1/1.000000 ; s:True/0/12/1.000000"},
      {"t100033.xes dc concept:name lazyframe:conformance", "t100033.xes", f8, "dc", "concept:name", "lazyframe:conformance", m14, "C /0/7 ; /0/7 | G s:1.5/0/7/1.000000 ; s:True/0/7/1.000000"},
      {"t100036.xes dc concept:name dataframe:conformance", "t100036.xes", f9, "dc", "concept:name", "dataframe:conformance", m15, "error: '<' not supported between instances of 'str' and 'float'"},
      {"z68500.csv fc K1 log", "z68500.csv", f10, "fc", "K1", "log", "", "V nan>p,p>q,r>nan,r>r | L nan>p,p>q,r>nan,r>r|st:p,r|en:|aa:|True|False | T p>q|st:p|en:|aa:|True|False ; r>r|st:r|en:|aa:|True|False ; nan>p,r>nan|st:r|en:|aa:|True|False | M 0.000000/0.333333/0.000000"},
      {"z68500.csv fc K1 dataframe", "z68500.csv", f10, "fc", "K1", "dataframe", "", "V nan>p,p>q,r>nan,r>r | L nan>p,p>q,r>nan,r>r|st:p,r|en:|aa:|True|False | T p>q|st:p|en:|aa:|True|False ; r>r|st:r|en:|aa:|True|False ; nan>p,r>nan|st:r|en:|aa:|True|False | M 0.000000/0.333333/0.000000"},
      {"z68500.csv fc K1 lazyframe", "z68500.csv", f10, "fc", "K1", "lazyframe", "", "V None>p,p>q,r>None,r>r | L None>p,p>q,r>None,r>r|st:p,r|en:|aa:|True|False | T p>q|st:p|en:|aa:|True|False ; r>r|st:r|en:|aa:|True|False ; None>p,r>None|st:r|en:|aa:|True|False | M 0.000000/0.333333/0.000000"},
      {"z68500.csv fc K2 log", "z68500.csv", f10, "fc", "K2", "log", "", "V 0.0>0.0,0.0>1.5 | L 0.0>0.0,0.0>1.5|st:0.0|en:|aa:|True|False | T 0.0>0.0|st:0.0|en:|aa:|True|False ; 0.0>0.0|st:0.0|en:|aa:|True|False ; -0.0>0.0,0.0>1.5|st:-0.0|en:|aa:|True|False | M 0.000000/0.400000/0.000000"},
      {"z68500.csv fc K2 dataframe", "z68500.csv", f10, "fc", "K2", "dataframe", "", "V 0.0>0.0,0.0>1.5 | L 0.0>0.0,0.0>1.5|st:0.0|en:|aa:|True|False | T 0.0>0.0|st:0.0|en:|aa:|True|False ; 0.0>0.0|st:0.0|en:|aa:|True|False ; -0.0>0.0,0.0>1.5|st:-0.0|en:|aa:|True|False | M 0.000000/0.400000/0.000000"},
      {"z68500.csv fc K2 lazyframe", "z68500.csv", f10, "fc", "K2", "lazyframe", "", "V 0.0>0.0,0.0>1.5 | L 0.0>0.0,0.0>1.5|st:0.0|en:|aa:|True|False | T 0.0>0.0|st:0.0|en:|aa:|True|False ; 0.0>0.0|st:0.0|en:|aa:|True|False ; -0.0>0.0,0.0>1.5|st:-0.0|en:|aa:|True|False | M 0.000000/0.400000/0.000000"},
      {"z68500.csv fc K3 log", "z68500.csv", f10, "fc", "K3", "log", "", "V 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,NaT>NaT | L 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,NaT>NaT|st:2021-03-01 08:00:00+00:00,NaT|en:|aa:|True|False | T 2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; NaT>NaT|st:NaT|en:|aa:|True|False | M 0.000000/0.375000/0.000000"},
      {"z68500.csv fc K3 dataframe", "z68500.csv", f10, "fc", "K3", "dataframe", "", "V 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,NaT>NaT | L 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,NaT>NaT|st:2021-03-01 08:00:00+00:00,NaT|en:|aa:|True|False | T 2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; NaT>NaT|st:NaT|en:|aa:|True|False | M 0.000000/0.375000/0.000000"},
      {"z68500.csv fc K3 lazyframe", "z68500.csv", f10, "fc", "K3", "lazyframe", "", "V 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,None>None | L 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,None>None|st:2021-03-01 08:00:00+00:00,None|en:|aa:|True|False | T 2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; None>None|st:None|en:|aa:|True|False | M 0.000000/0.375000/0.000000"},
      {"z68500.csv fc K4 log", "z68500.csv", f10, "fc", "K4", "log", "", "V 1.0>2.0,2.0>nan,3.0>3.0,nan>1.0 | L 1.0>2.0,2.0>nan,3.0>3.0,nan>1.0|st:2.0,3.0,nan|en:|aa:|True|False | T 2.0>nan|st:2.0|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.0>2.0,nan>1.0|st:nan|en:|aa:|True|False | M 0.000000/0.300000/0.000000"},
      {"z68500.csv fc K4 dataframe", "z68500.csv", f10, "fc", "K4", "dataframe", "", "V 1.0>2.0,2.0>nan,3.0>3.0,nan>1.0 | L 1.0>2.0,2.0>nan,3.0>3.0,nan>1.0|st:2.0,3.0,nan|en:|aa:|True|False | T 2.0>nan|st:2.0|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.0>2.0,nan>1.0|st:nan|en:|aa:|True|False | M 0.000000/0.300000/0.000000"},
      {"z68500.csv fc K4 lazyframe", "z68500.csv", f10, "fc", "K4", "lazyframe", "", "V 1.0>2.0,2.0>None,3.0>3.0,None>1.0 | L 1.0>2.0,2.0>None,3.0>3.0,None>1.0|st:2.0,3.0,None|en:|aa:|True|False | T 2.0>None|st:2.0|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.0>2.0,None>1.0|st:None|en:|aa:|True|False | M 0.000000/0.300000/0.000000"},
      {"z68500.csv fc K5 log", "z68500.csv", f10, "fc", "K5", "log", "", "V True>False,True>True,nan>False | L True>False,True>True,nan>False|st:True,nan|en:|aa:|True|False | T True>False|st:True|en:|aa:|True|False ; nan>False|st:nan|en:|aa:|True|False ; True>True|st:True|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"z68500.csv fc K5 dataframe", "z68500.csv", f10, "fc", "K5", "dataframe", "", "V True>False,True>True,nan>False | L True>False,True>True,nan>False|st:True,nan|en:|aa:|True|False | T True>False|st:True|en:|aa:|True|False ; nan>False|st:nan|en:|aa:|True|False ; True>True|st:True|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"z68500.csv fc K5 lazyframe", "z68500.csv", f10, "fc", "K5", "lazyframe", "", "V None>False,True>False,True>True | L None>False,True>False,True>True|st:None,True|en:|aa:|True|False | T True>False|st:True|en:|aa:|True|False ; None>False|st:None|en:|aa:|True|False ; True>True|st:True|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"z68500.csv fc K6 log", "z68500.csv", f10, "fc", "K6", "log", "", "V a>a,a>b,b>1 | L a>a,a>b,b>1|st:a,b|en:|aa:|True|False | T b>1|st:b|en:|aa:|True|False ; a>a|st:a|en:|aa:|True|False ; a>b,b>1|st:a|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"z68500.csv fc K6 dataframe", "z68500.csv", f10, "fc", "K6", "dataframe", "", "V a>a,a>b,b>1 | L a>a,a>b,b>1|st:a,b|en:|aa:|True|False | T b>1|st:b|en:|aa:|True|False ; a>a|st:a|en:|aa:|True|False ; a>b,b>1|st:a|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"z68500.csv fc K6 lazyframe", "z68500.csv", f10, "fc", "K6", "lazyframe", "", "V a>a,a>b,b>1 | L a>a,a>b,b>1|st:a,b|en:|aa:|True|False | T b>1|st:b|en:|aa:|True|False ; a>a|st:a|en:|aa:|True|False ; a>b,b>1|st:a|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"z68501.csv fc K2 log", "z68501.csv", f11, "fc", "K2", "log", "", "V -0.0>0.0,nan>-0.0 | L -0.0>0.0,nan>-0.0|st:nan|en:|aa:|True|False | T -0.0>0.0,nan>-0.0|st:nan|en:|aa:|True|False | M 1.000000/0.250000/0.000000"},
      {"z68501.csv fc K2 dataframe", "z68501.csv", f11, "fc", "K2", "dataframe", "", "V -0.0>0.0,nan>-0.0 | L -0.0>0.0,nan>-0.0|st:nan|en:|aa:|True|False | T -0.0>0.0,nan>-0.0|st:nan|en:|aa:|True|False | M 1.000000/0.250000/0.000000"},
      {"z68501.csv fc K2 lazyframe", "z68501.csv", f11, "fc", "K2", "lazyframe", "", "V -0.0>0.0,None>-0.0 | L -0.0>0.0,None>-0.0|st:None|en:|aa:|True|False | T -0.0>0.0,None>-0.0|st:None|en:|aa:|True|False | M 1.000000/0.250000/0.000000"},
      {"z68502.csv fc K2 log", "z68502.csv", f12, "fc", "K2", "log", "", "V  | L |st:0|en:|aa:|True|False | T |st:0|en:|aa:|True|False | M 1.000000/1.000000/0.000000"},
      {"z68502.csv fc K2 dataframe", "z68502.csv", f12, "fc", "K2", "dataframe", "", "V  | L |st:0|en:|aa:|True|False | T |st:0|en:|aa:|True|False | M 1.000000/1.000000/0.000000"},
      {"z68502.csv fc K2 lazyframe", "z68502.csv", f12, "fc", "K2", "lazyframe", "", "V  | L |st:0|en:|aa:|True|False | T |st:0|en:|aa:|True|False | M 1.000000/1.000000/0.000000"},
      {"s68500.csv fc K1 log", "s68500.csv", f13, "fc", "K1", "log", "", "V nan>p,p>q,r>nan,r>r | L nan>p,p>q,r>nan,r>r|st:p,r|en:|aa:|True|False | T p>q|st:p|en:|aa:|True|False ; r>r|st:r|en:|aa:|True|False ; nan>p,r>nan|st:r|en:|aa:|True|False | M 0.000000/0.333333/0.000000"},
      {"s68500.csv fc K1 dataframe", "s68500.csv", f13, "fc", "K1", "dataframe", "", "V nan>p,p>q,r>nan,r>r | L nan>p,p>q,r>nan,r>r|st:p,r|en:|aa:|True|False | T p>q|st:p|en:|aa:|True|False ; r>r|st:r|en:|aa:|True|False ; nan>p,r>nan|st:r|en:|aa:|True|False | M 0.000000/0.333333/0.000000"},
      {"s68500.csv fc K1 lazyframe", "s68500.csv", f13, "fc", "K1", "lazyframe", "", "V None>p,p>q,r>None,r>r | L None>p,p>q,r>None,r>r|st:p,r|en:|aa:|True|False | T p>q|st:p|en:|aa:|True|False ; r>r|st:r|en:|aa:|True|False ; None>p,r>None|st:r|en:|aa:|True|False | M 0.000000/0.333333/0.000000"},
      {"s68500.csv fc K2 log", "s68500.csv", f13, "fc", "K2", "log", "", "V 1.5>3.0,1.5>nan,2.5>1.5,3.0>3.0 | L 1.5>3.0,1.5>nan,2.5>1.5,3.0>3.0|st:1.5,2.5,3.0|en:|aa:|True|False | T 1.5>3.0|st:1.5|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.5>nan,2.5>1.5|st:2.5|en:|aa:|True|False | M 0.000000/0.222222/0.000000"},
      {"s68500.csv fc K2 dataframe", "s68500.csv", f13, "fc", "K2", "dataframe", "", "V 1.5>3.0,1.5>nan,2.5>1.5,3.0>3.0 | L 1.5>3.0,1.5>nan,2.5>1.5,3.0>3.0|st:1.5,2.5,3.0|en:|aa:|True|False | T 1.5>3.0|st:1.5|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.5>nan,2.5>1.5|st:2.5|en:|aa:|True|False | M 0.000000/0.222222/0.000000"},
      {"s68500.csv fc K2 lazyframe", "s68500.csv", f13, "fc", "K2", "lazyframe", "", "V 1.5>3.0,1.5>None,2.5>1.5,3.0>3.0 | L 1.5>3.0,1.5>None,2.5>1.5,3.0>3.0|st:1.5,2.5,3.0|en:|aa:|True|False | T 1.5>3.0|st:1.5|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.5>None,2.5>1.5|st:2.5|en:|aa:|True|False | M 0.000000/0.222222/0.000000"},
      {"s68500.csv fc K3 log", "s68500.csv", f13, "fc", "K3", "log", "", "V 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,NaT>NaT | L 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,NaT>NaT|st:2021-03-01 08:00:00+00:00,NaT|en:|aa:|True|False | T 2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; NaT>NaT|st:NaT|en:|aa:|True|False | M 0.000000/0.375000/0.000000"},
      {"s68500.csv fc K3 dataframe", "s68500.csv", f13, "fc", "K3", "dataframe", "", "V 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,NaT>NaT | L 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,NaT>NaT|st:2021-03-01 08:00:00+00:00,NaT|en:|aa:|True|False | T 2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; NaT>NaT|st:NaT|en:|aa:|True|False | M 0.000000/0.375000/0.000000"},
      {"s68500.csv fc K3 lazyframe", "s68500.csv", f13, "fc", "K3", "lazyframe", "", "V 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,None>None | L 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00,2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00,None>None|st:2021-03-01 08:00:00+00:00,None|en:|aa:|True|False | T 2021-03-01 08:00:00+00:00>2021-03-02 09:30:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; 2021-03-01 08:00:00+00:00>2021-03-01 08:00:00+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False ; None>None|st:None|en:|aa:|True|False | M 0.000000/0.375000/0.000000"},
      {"s68500.csv fc K4 log", "s68500.csv", f13, "fc", "K4", "log", "", "V 1.0>2.0,2.0>nan,3.0>3.0,nan>1.0 | L 1.0>2.0,2.0>nan,3.0>3.0,nan>1.0|st:2.0,3.0,nan|en:|aa:|True|False | T 2.0>nan|st:2.0|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.0>2.0,nan>1.0|st:nan|en:|aa:|True|False | M 0.000000/0.300000/0.000000"},
      {"s68500.csv fc K4 dataframe", "s68500.csv", f13, "fc", "K4", "dataframe", "", "V 1.0>2.0,2.0>nan,3.0>3.0,nan>1.0 | L 1.0>2.0,2.0>nan,3.0>3.0,nan>1.0|st:2.0,3.0,nan|en:|aa:|True|False | T 2.0>nan|st:2.0|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.0>2.0,nan>1.0|st:nan|en:|aa:|True|False | M 0.000000/0.300000/0.000000"},
      {"s68500.csv fc K4 lazyframe", "s68500.csv", f13, "fc", "K4", "lazyframe", "", "V 1.0>2.0,2.0>None,3.0>3.0,None>1.0 | L 1.0>2.0,2.0>None,3.0>3.0,None>1.0|st:2.0,3.0,None|en:|aa:|True|False | T 2.0>None|st:2.0|en:|aa:|True|False ; 3.0>3.0|st:3.0|en:|aa:|True|False ; 1.0>2.0,None>1.0|st:None|en:|aa:|True|False | M 0.000000/0.300000/0.000000"},
      {"s68500.csv fc K5 log", "s68500.csv", f13, "fc", "K5", "log", "", "V True>False,True>True,nan>False | L True>False,True>True,nan>False|st:True,nan|en:|aa:|True|False | T True>False|st:True|en:|aa:|True|False ; nan>False|st:nan|en:|aa:|True|False ; True>True|st:True|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"s68500.csv fc K5 dataframe", "s68500.csv", f13, "fc", "K5", "dataframe", "", "V True>False,True>True,nan>False | L True>False,True>True,nan>False|st:True,nan|en:|aa:|True|False | T True>False|st:True|en:|aa:|True|False ; nan>False|st:nan|en:|aa:|True|False ; True>True|st:True|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"s68500.csv fc K5 lazyframe", "s68500.csv", f13, "fc", "K5", "lazyframe", "", "V None>False,True>False,True>True | L None>False,True>False,True>True|st:None,True|en:|aa:|True|False | T True>False|st:True|en:|aa:|True|False ; None>False|st:None|en:|aa:|True|False ; True>True|st:True|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"s68500.csv fc K6 log", "s68500.csv", f13, "fc", "K6", "log", "", "V a>a,a>b,b>1 | L a>a,a>b,b>1|st:a,b|en:|aa:|True|False | T b>1|st:b|en:|aa:|True|False ; a>a|st:a|en:|aa:|True|False ; a>b,b>1|st:a|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"s68500.csv fc K6 dataframe", "s68500.csv", f13, "fc", "K6", "dataframe", "", "V a>a,a>b,b>1 | L a>a,a>b,b>1|st:a,b|en:|aa:|True|False | T b>1|st:b|en:|aa:|True|False ; a>a|st:a|en:|aa:|True|False ; a>b,b>1|st:a|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"s68500.csv fc K6 lazyframe", "s68500.csv", f13, "fc", "K6", "lazyframe", "", "V a>a,a>b,b>1 | L a>a,a>b,b>1|st:a,b|en:|aa:|True|False | T b>1|st:b|en:|aa:|True|False ; a>a|st:a|en:|aa:|True|False ; a>b,b>1|st:a|en:|aa:|True|False | M 0.000000/0.285714/0.000000"},
      {"f90200.xes fc K1 log", "f90200.xes", f14, "fc", "K1", "log", "", "V 10>1,1>100 | L 10>1,1>100|st:10|en:|aa:|True|False | T 10>1,1>100|st:10|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K1 dataframe", "f90200.xes", f14, "fc", "K1", "dataframe", "", "V 10>1,1>100 | L 10>1,1>100|st:10|en:|aa:|True|False | T 10>1,1>100|st:10|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K1 lazyframe", "f90200.xes", f14, "fc", "K1", "lazyframe", "", "V 10>1,1>100 | L 10>1,1>100|st:10|en:|aa:|True|False | T 10>1,1>100|st:10|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K2 log", "f90200.xes", f14, "fc", "K2", "log", "", "V 0.0>nan,inf>0.0 | L 0.0>nan,inf>0.0|st:inf|en:|aa:|True|False | T 0.0>nan,inf>0.0|st:inf|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K2 dataframe", "f90200.xes", f14, "fc", "K2", "dataframe", "", "V 0.0>nan,inf>0.0 | L 0.0>nan,inf>0.0|st:inf|en:|aa:|True|False | T 0.0>nan,inf>0.0|st:inf|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K2 lazyframe", "f90200.xes", f14, "fc", "K2", "lazyframe", "", "V 0.0>None,inf>0.0 | L 0.0>None,inf>0.0|st:inf|en:|aa:|True|False | T 0.0>None,inf>0.0|st:inf|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K3 log", "f90200.xes", f14, "fc", "K3", "log", "", "V False>True,True>False | L False>True,True>False|st:False|en:|aa:|True|False | T False>True,True>False|st:False|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K3 dataframe", "f90200.xes", f14, "fc", "K3", "dataframe", "", "V False>True,True>False | L False>True,True>False|st:False|en:|aa:|True|False | T False>True,True>False|st:False|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K3 lazyframe", "f90200.xes", f14, "fc", "K3", "lazyframe", "", "V False>True,True>False | L False>True,True>False|st:False|en:|aa:|True|False | T False>True,True>False|st:False|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K4 log", "f90200.xes", f14, "fc", "K4", "log", "", "V 2020-12-31 23:59:59.999999+00:00>None,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00 | L 2020-12-31 23:59:59.999999+00:00>None,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False | T 2020-12-31 23:59:59.999999+00:00>None,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K4 dataframe", "f90200.xes", f14, "fc", "K4", "dataframe", "", "V 2020-12-31 23:59:59.999999+00:00>NaT,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00 | L 2020-12-31 23:59:59.999999+00:00>NaT,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False | T 2020-12-31 23:59:59.999999+00:00>NaT,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K4 lazyframe", "f90200.xes", f14, "fc", "K4", "lazyframe", "", "V 2020-12-31 23:59:59.999999+00:00>None,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00 | L 2020-12-31 23:59:59.999999+00:00>None,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False | T 2020-12-31 23:59:59.999999+00:00>None,2021-03-01 08:00:00+00:00>2020-12-31 23:59:59.999999+00:00|st:2021-03-01 08:00:00+00:00|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K5 log", "f90200.xes", f14, "fc", "K5", "log", "", "V -1>3.0,3.0>2.5 | L -1>3.0,3.0>2.5|st:-1|en:|aa:|True|False | T -1>3.0,3.0>2.5|st:-1|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K5 dataframe", "f90200.xes", f14, "fc", "K5", "dataframe", "", "V -1.0>3.0,3.0>2.5 | L -1.0>3.0,3.0>2.5|st:-1.0|en:|aa:|True|False | T -1.0>3.0,3.0>2.5|st:-1.0|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K5 lazyframe", "f90200.xes", f14, "fc", "K5", "lazyframe", "", "V -1.0>3.0,3.0>2.5 | L -1.0>3.0,3.0>2.5|st:-1.0|en:|aa:|True|False | T -1.0>3.0,3.0>2.5|st:-1.0|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K6 log", "f90200.xes", f14, "fc", "K6", "log", "", "V 010>B,9>010 | L 010>B,9>010|st:9|en:|aa:|True|False | T 010>B,9>010|st:9|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K6 dataframe", "f90200.xes", f14, "fc", "K6", "dataframe", "", "V 010>B,9>010 | L 010>B,9>010|st:9|en:|aa:|True|False | T 010>B,9>010|st:9|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90200.xes fc K6 lazyframe", "f90200.xes", f14, "fc", "K6", "lazyframe", "", "V 010>B,9>010 | L 010>B,9>010|st:9|en:|aa:|True|False | T 010>B,9>010|st:9|en:|aa:|True|False | M 0.000000/0.250000/0.000000"},
      {"f90205.xes fc K5 log", "f90205.xes", f15, "fc", "K5", "log", "", "V 0>1,1.0>-1,1>1,3.0>0,None>0 | L 0>1,1.0>-1,1>1,3.0>0,None>0|st:1.0,3.0,None|en:|aa:|True|False | T |st:3.0|en:|aa:|True|False ; 0>1,1.0>-1,1>1,None>0|st:None|en:|aa:|True|False ; 3.0>0|st:3.0|en:|aa:|True|False ; |st:1.0|en:|aa:|True|False | M 0.000000/0.333333/0.000000"},
  };
  for (const auto& c : cases) {
    const Server target{client, c.name, c.content};
    check(c.label, outcome(target, c.kind, c.key, c.extra, c.model), c.expected);
  }

  ::kill(server, SIGTERM);
  int status = 0;
  ::waitpid(server, &status, 0);
  if (g_failures) {
    std::cerr << g_failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review HR server checks passed (" << cases.size() << " cases)\n";
  return 0;
}
