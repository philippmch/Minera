// Round OH: large object-centric files are read in parts on several threads,
// JSON and OCEL 2.0 XML from 8 MB on, SQLite too. The log is the one read from
// first to last, and so is what is said about a file with a fault.
//
// Each file is read twice: as it is, and with a detail that has it read in one
// go (a blank in its first element's or its section's tag, no padding in the
// database).

#include "minera/ocel.hpp"
#include "minera/ocel_sqlite.hpp"
#include "minera/ocel_xml.hpp"

#if defined(_WIN32)
#include <winsqlite/winsqlite3.h>
#else
#include <sqlite3.h>
#endif

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <exception>
#include <filesystem>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

std::string two(std::size_t number) { return (number < 10 ? "0" : "") + std::to_string(number); }
std::string time_of(std::size_t minute) {
  return "2024-" + two(1 + minute / 40320) + "-" + two(1 + minute / 1440 % 28) + "T" + two(minute / 60 % 24) + ":" +
         two(minute % 60) + ":00Z";
}

struct Row {
  std::string id, type, time, value;
  std::vector<std::pair<std::string, std::string>> links;  // object, qualifier
};
struct Rows {
  std::vector<Row> objects, events;
};

// Orders of four events and two items each; an order's price changes once.
Rows rows_of(std::size_t orders) {
  Lcg random{7};
  Rows rows;
  const std::vector<std::string> steps = {"place order", "pick & pack", "send", "pay \"now\""};
  const std::string note(60, 'n');
  for (std::size_t i = 0; i < orders; ++i) {
    const auto n = std::to_string(i);
    rows.objects.push_back({"order " + n, "orders", time_of(i), std::to_string(random.next(900)) + ".5",
                            {{"item " + n + "a", "has"}, {"nobody", "has"}}});
    for (const char* part : {"a", "b"}) rows.objects.push_back({"item " + n + part, "items", time_of(i), "1.25", {}});
    for (std::size_t e = 0; e < steps.size(); ++e) {
      Row event{"e" + n + "." + std::to_string(e), steps[e], time_of(i + 7 * e), note + n, {{"order " + n, "order"}}};
      for (const char* part : {"a", "b"})
        if (random.next(3) != 0) event.links.emplace_back("item " + n + part, "item");
      if (event.links.size() > 1 && random.next(5) == 0) event.links.push_back(event.links.back());
      rows.events.push_back(std::move(event));
    }
  }
  return rows;
}

std::string json_text(const std::string& text) {
  std::string out = "\"";
  for (const char c : text) {
    if (c == '"' || c == '\\') out += '\\';
    out += c;
  }
  return out + '"';
}
std::string xml_text(const std::string& text) {
  std::string out = "\"";
  for (const char c : text) {
    if (c == '"') out += "&quot;";
    else if (c == '&') out += "&amp;";
    else out += c;
  }
  return out + '"';
}

// With `whole` the first event begins as no other one does.
std::string json_of(const Rows& rows, bool whole) {
  const auto links = [](const Row& row) {
    std::string out = "\"relationships\":[";
    for (std::size_t i = 0; i < row.links.size(); ++i)
      out += (i ? "," : "") + ("{\"objectId\":" + json_text(row.links[i].first)) +
             ",\"qualifier\":" + json_text(row.links[i].second) + "}";
    return out + "]}";
  };
  std::string out =
      "{\"objectTypes\":[{\"name\":\"orders\",\"attributes\":[{\"name\":\"price\",\"type\":\"float\"}]},"
      "{\"name\":\"items\",\"attributes\":[{\"name\":\"price\",\"type\":\"float\"}]}],\"eventTypes\":[],\"objects\":[";
  for (std::size_t i = 0; i < rows.objects.size(); ++i) {
    const auto& row = rows.objects[i];
    out += (i ? ",\n" : "") + (whole && i == 0 ? std::string("{ ") : std::string("{")) + "\"id\":" + json_text(row.id) +
           ",\"type\":" + json_text(row.type) + ",\"attributes\":[{\"name\":\"price\",\"time\":" + json_text(row.time) +
           ",\"value\":" + row.value + "},{\"name\":\"price\",\"time\":\"2024-12-01T00:00:00Z\",\"value\":2.5}]," + links(row);
  }
  out += "],\"events\":[";
  for (std::size_t i = 0; i < rows.events.size(); ++i) {
    const auto& row = rows.events[i];
    out += (i ? ",\n" : "") + (whole && i == 0 ? std::string("{ ") : std::string("{")) + "\"id\":" + json_text(row.id) +
           ",\"type\":" + json_text(row.type) + ",\"time\":" + json_text(row.time) +
           ",\"attributes\":[{\"name\":\"note\",\"value\":" + json_text(row.value) + "}]," + links(row);
  }
  return out + "]}";
}

// With `whole` the events' section ends in a tag of another form.
std::string xml_of(const Rows& rows, bool whole) {
  const auto links = [](const Row& row) {
    std::string out = "<objects>";
    for (const auto& [object, qualifier] : row.links)
      out += "<relationship object-id=" + xml_text(object) + " qualifier=" + xml_text(qualifier) + "/>";
    return out + "</objects>";
  };
  std::string out =
      "<?xml version='1.0' encoding='UTF-8'?>\n<log><object-types><object-type name=\"orders\"><attributes>"
      "<attribute name=\"price\" type=\"float\"/></attributes></object-type><object-type name=\"items\"><attributes>"
      "<attribute name=\"price\" type=\"float\"/></attributes></object-type></object-types><objects>\n";
  for (const auto& row : rows.objects)
    out += "<object id=" + xml_text(row.id) + " type=" + xml_text(row.type) + "><attributes><attribute name=\"price\" time=" +
           xml_text(row.time) + ">" + row.value +
           "</attribute><attribute name=\"price\" time=\"2024-12-01T00:00:00Z\">2.5</attribute></attributes>" + links(row) +
           "</object>\n";
  out += "</objects><events>\n";
  for (const auto& row : rows.events)
    out += "<event id=" + xml_text(row.id) + " type=" + xml_text(row.type) + " time=" + xml_text(row.time) +
           "><attributes><attribute name=\"note\">" + row.value + "</attribute></attributes>" + links(row) +
           "<!-- <event id=\"no\"> --></event>\n";
  return out + (whole ? "</events ></log>" : "</events></log>");
}

// The log as text, or what is wrong with it.
template <class Read>
std::string read_as_text(const Read& read) {
  try {
    const minera::Ocel log = read();
    return minera::serialize_ocel_json(log, minera::OcelJsonFormat::kStandard);
  } catch (const std::exception& error) {
    return std::string("error: ") + error.what();
  }
}
std::string from_json(const std::string& text) {
  return read_as_text([&] { return minera::parse_ocel_json(text); });
}
std::string from_xml(const std::string& text) {
  return read_as_text([&] { return minera::parse_ocel_xml(text); });
}

void same_log_and_faults() {
  const auto rows = rows_of(11'000);
  const auto json = json_of(rows, false), xml = xml_of(rows, false);
  check(json.size() > (std::size_t{9} << 20) && xml.size() > (std::size_t{9} << 20), "the files are large ones");
  const auto json_log = from_json(json), xml_log = from_xml(xml);
  check(json_log.size() > (std::size_t{5} << 20), "the JSON is read: " + json_log.substr(0, 200));
  check(xml_log.size() > (std::size_t{5} << 20), "the XML is read: " + xml_log.substr(0, 200));
  check(json_log == from_json(json_of(rows, true)), "a large JSON file is the log read in one go");
  check(xml_log == from_xml(xml_of(rows, true)), "a large XML file is the log read in one go");
  // Two faults far apart: the first one in the file is named.
  const auto with = [&](std::size_t object, std::size_t event, const auto& fault) {
    auto changed = rows;
    fault(changed.objects[object], changed.events[event]);
    return changed;
  };
  const std::vector<std::pair<std::string, Rows>> faulty = {
      {"times", with(30'000, 40'000, [](Row&, Row& event) { event.time = "2024-13-01T00:00:00Z"; })},
      {"an object listed twice", with(32'000, 10, [](Row& object, Row& event) {
         object.id = "order 3";
         event.time = "never";
       })},
  };
  for (const auto& [name, changed] : faulty) {
    const auto parts = from_json(json_of(changed, false)), whole = from_json(json_of(changed, true));
    check(parts == whole, "JSON, " + name + ": " + parts.substr(0, 200) + " | " + whole.substr(0, 200));
    const auto xml_parts = from_xml(xml_of(changed, false)), xml_whole = from_xml(xml_of(changed, true));
    check(xml_parts == xml_whole && xml_parts.starts_with("error: "),
          "XML, " + name + ": " + xml_parts.substr(0, 200) + " | " + xml_whole.substr(0, 200));
  }
  // Text that breaks off, and a tag that closes nothing.
  const auto cut_json = from_json(json.substr(0, json.size() - 100));
  check(cut_json.starts_with("error: "), "a JSON file that breaks off: " + cut_json.substr(0, 200));
  auto broken = xml;
  broken.insert(broken.find("\n<event ", broken.size() / 4 * 3), "</event>");
  check(from_xml(broken) == "error: OCEL XML has mismatched closing tag", "a closing tag too many: " + from_xml(broken).substr(0, 200));
}

// What the graphs count on a log whose numbers are known: they are worked out
// on several threads too.
void graphs() {
  const std::size_t orders = 11'000;
  const auto log = minera::parse_ocel_xml(xml_of(rows_of(orders), false));
  const auto graph = minera::discover_ocdfg_classic(log);
  const auto& edges = graph.edges.at("orders");
  check(edges.size() == 3, "an order has its four steps one after the other");
  for (const auto& [names, edge] : edges) {
    check(edge.event_couples.size() == orders && edge.unique_objects.size() == orders,
          names.first + " to " + names.second + ": " + std::to_string(edge.event_couples.size()));
    check(std::is_sorted(edge.event_couples.begin(), edge.event_couples.end()) &&
              std::is_sorted(edge.unique_objects.begin(), edge.unique_objects.end()),
          names.first + " to " + names.second + ": in the order of the ids");
    check(edge.performance.size() == orders && edge.performance.front() == 420 && edge.performance.back() == 420,
          names.first + " to " + names.second + ": seven minutes");
  }
  const auto nets = minera::discover_ocpn(log).petri_nets;
  std::size_t steps = 0;
  for (const auto& transition : nets.at("orders").transitions()) steps += transition.activity ? 1 : 0;
  check(nets.size() == 2 && steps == 4, "a net for each type: " + std::to_string(steps));
  std::size_t interactions = 0;
  for (const auto& edge : minera::discover_otg_classic(log).edges)
    if (edge.relation == "object_interaction") interactions += edge.frequency;
  check(interactions > 2 * orders && interactions <= 3 * orders, "pairs of objects: " + std::to_string(interactions));
}

void sqlite() {
  const auto folder = std::filesystem::temp_directory_path() /
                      ("minera_oh_" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
  std::filesystem::create_directories(folder);
  const auto file = folder / "log.sqlite";
  minera::export_ocel_sqlite(minera::parse_ocel_json(json_of(rows_of(1'500), true)), file);
  const auto read = [&] { return read_as_text([&] { return minera::import_ocel_sqlite(file); }); };
  const auto change = [&](const std::string& sql) {
    sqlite3* db = nullptr;
    check(sqlite3_open(file.string().c_str(), &db) == SQLITE_OK &&
              sqlite3_exec(db, sql.c_str(), nullptr, nullptr, nullptr) == SQLITE_OK,
          sql + ": " + sqlite3_errmsg(db));
    sqlite3_close(db);
  };
  const auto small = read();
  check(small.size() > 500'000, "the database is read: " + small.substr(0, 200));
  change("CREATE TABLE padding(bytes); INSERT INTO padding VALUES(zeroblob(9000000))");
  check(read() == small, "a large database is the log read in one go");
  // Relations taken out of the middle leave gaps between the rows.
  change("DELETE FROM event_object WHERE rowid % 3 = 1 OR rowid BETWEEN 1000 AND 4000");
  const auto large_gaps = read();
  change("DROP TABLE padding; VACUUM");
  check(std::filesystem::file_size(file) < 8'000'000, "the padding is gone");
  check(read() == large_gaps && large_gaps != small, "a large database with gaps is the log read in one go");
  std::error_code ignored;
  std::filesystem::remove_all(folder, ignored);
}

}  // namespace

int main() {
  same_log_and_faults();
  graphs();
  sqlite();
  if (failures == 0) std::cout << "review oh: ok\n";
  return failures == 0 ? 0 : 1;
}
