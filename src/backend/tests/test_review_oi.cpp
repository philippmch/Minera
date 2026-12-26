// Round OI: large object-centric JSON files are read right into the log, large
// object-centric CSVs on several threads, and one object type's log is written
// a few cases at a time. What comes out is what the ways before gave.
//
// Each file is read twice: as it is, and with a detail that has it read the
// slower way (a blank in its first element, a cell quoted differently).

#include "minera/ocel.hpp"
#include "minera/ocel_csv.hpp"
#include "minera/ocel_transform.hpp"
#include "minera/timestamp.hpp"
#include "minera/xes_export.hpp"

#include <cstdint>
#include <exception>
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
enum class Tables { kFirst, kLast, kTwice };

std::string json_of(const Rows& rows, bool whole, Tables tables) {
  const auto links = [](const Row& row) {
    std::string out = "\"relationships\":[";
    for (std::size_t i = 0; i < row.links.size(); ++i)
      out += (i ? "," : "") + ("{\"objectId\":" + json_text(row.links[i].first)) +
             ",\"qualifier\":" + json_text(row.links[i].second) + "}";
    return out + "]}";
  };
  const auto types = [](const char* price) {
    const auto type = [&](const char* name) {
      return "{\"name\":\"" + std::string(name) + "\",\"attributes\":[{\"name\":\"price\",\"type\":\"" + price + "\"}]}";
    };
    return "\"objectTypes\":[" + type("orders") + "," + type("items") + "],\"eventTypes\":[]";
  };
  std::string out = "{";
  if (tables != Tables::kLast) out += types("string") + ",";
  out += "\"objects\":[";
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
  return out + "]" + (tables == Tables::kFirst ? "" : "," + types("float")) + "}";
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

void json() {
  auto rows = rows_of(9'000);
  const auto same = [&](const std::string& what, Tables tables) {
    const auto text = json_of(rows, false, tables);
    check(text.size() > (std::size_t{8} << 20), "a large file, " + what);
    const auto parts = read_as_text([&] { return minera::parse_ocel_json(text); });
    const auto whole = read_as_text([&] { return minera::parse_ocel_json(json_of(rows, true, tables)); });
    check(parts == whole, "JSON, " + what + ": " + parts.substr(0, 200) + " | " + whole.substr(0, 200));
    return parts;
  };
  check(same("types first", Tables::kFirst).size() > (std::size_t{4} << 20), "the log is read");
  check(same("types last", Tables::kLast).size() > (std::size_t{4} << 20), "the log with its types last is read");
  same("types named twice", Tables::kTwice);
  rows.events[30'000].id = rows.events[20].id;
  rows.objects[20'000].id = rows.objects[3].id;
  same("ids listed twice", Tables::kFirst);
  rows.events[31'000].time = "never";
  check(same("a time that is none", Tables::kFirst).starts_with("error: "), "a time that is none is refused");
}

// A row for each event, the objects of each type in a list as Python writes one.
std::string csv_of(const Rows& rows, bool plain) {
  std::string out = "ocel:eid,ocel:timestamp,ocel:activity,note,ocel:type:orders,ocel:type:items\n";
  bool first = true;
  for (const auto& row : rows.events) {
    std::string cells[2];
    for (const auto& [object, qualifier] : row.links) {
      auto& cell = cells[qualifier == "item"];
      const char* quote = !plain && first ? "\"\"" : "'";
      cell += (cell.empty() ? "" : ", ") + (quote + object) + quote;
      first = false;
    }
    std::string activity;
    for (const char c : row.type) activity += c == '"' ? "\"\"" : std::string(1, c);
    out += row.id + "," + row.time + ",\"" + activity + "\"," + row.value;
    for (const auto& cell : cells) out += cell.empty() ? "," : ",\"[" + cell + "]\"";
    out += '\n';
  }
  return out;
}

void csv() {
  auto rows = rows_of(12'000);
  const auto same = [&](const std::string& what) {
    const auto fast = read_as_text([&] { return minera::parse_ocel_csv(csv_of(rows, true)); });
    const auto slow = read_as_text([&] { return minera::parse_ocel_csv(csv_of(rows, false)); });
    check(fast == slow, "CSV, " + what + ": " + fast.substr(0, 200) + " | " + slow.substr(0, 200));
    return fast;
  };
  check(same("as written").size() > (std::size_t{4} << 20), "the CSV is read");
  auto types = rows;
  std::swap(types, rows);
  rows.events[40'000].links.emplace_back("order 5", "item");
  check(same("an object of two types").starts_with("error: "), "an object of two types is refused");
  rows = types;
  rows.events[41'000].time = "never";
  rows.events[30'000].time = "nor then";
  same("times that are none");
}

void one_type() {
  const auto log = minera::parse_ocel_json(json_of(rows_of(6'000), false, Tables::kFirst));
  for (const char* type : {"orders", "items", "none"}) {
    minera::OcelFlattenOptions options;
    options.object_type = type;
    const auto text = [&](const auto& make) {
      try {
        return std::string(make());
      } catch (const std::exception& error) {
        return std::string("error: ") + error.what();
      }
    };
    const auto parts = text([&] { return minera::flatten_ocel_to_xes(log, options, "a <name>"); });
    const auto whole = text([&] {
      auto flattened = minera::flatten_ocel_to_event_log(log, options);
      for (auto& trace : flattened.traces)
        for (auto& event : trace.events)
          if (!event.timestamp_attribute && !event.timestamp.empty() && minera::parse_timestamp(event.timestamp)) {
            minera::EventAttribute time{"time:timestamp", event.timestamp, minera::AttributeKind::kDate};
            time.typed_value = minera::NativeDate{event.timestamp, minera::NativeDateResolution::kNanosecond};
            event.timestamp_attribute = std::move(time);
          }
      return minera::to_xes(flattened, "a <name>");
    });
    check(parts == whole, std::string("the log of ") + type + ": " + parts.substr(0, 300) + " | " + whole.substr(0, 300));
    if (std::string(type) == "items") check(parts.size() > (std::size_t{3} << 20), "the items' log is written");
  }
}

}  // namespace

int main() {
  json();
  csv();
  one_type();
  if (failures == 0) std::cout << "review oi: ok\n";
  return failures == 0 ? 0 : 1;
}
