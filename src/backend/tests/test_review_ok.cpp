// Round OK: large OCEL 1.0 logs, JSON and XML, are read in parts on several
// threads, and an object-centric Petri net without a complete run in reach is
// played out as runs drawn at random.
//
// A large log here is a small one many times over, its ids numbered by copy,
// so what is read must be what is read of the small one, as many times. The
// small log is read the way without parts, and so is a large one with
// anything unusual or faulty in it.

#include "minera/ocel.hpp"
#include "minera/ocel_playout.hpp"
#include "minera/ocel_transform.hpp"
#include "minera/ocel_xml.hpp"
#include "minera/ocpn_reference_playout.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

namespace {

using minera::Ocel;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// About 11 MB of JSON and 40 MB of XML: both are read in parts from 8 MB on.
constexpr int kCopies = 24000;

std::string cell(const minera::OcelAttribute& attribute) {
  return "  " + attribute.key + '=' +
         std::visit(
             [](const auto& value) -> std::string {
               using Value = std::decay_t<decltype(value)>;
               if constexpr (std::is_same_v<Value, std::string>) return "text " + value;
               else if constexpr (std::is_same_v<Value, bool>) return value ? "true" : "false";
               else if constexpr (std::is_arithmetic_v<Value>) return std::to_string(value);
               else return "other";
             },
             attribute.value) +
         '\n';
}

std::string rows(const Ocel& log) {
  std::string out;
  for (const auto& event : log.events) {
    out += "e " + event.id + ' ' + event.activity + ' ' + event.timestamp + '\n';
    for (const auto& attribute : event.attributes) out += cell(attribute);
  }
  for (const auto& object : log.objects) {
    out += "o " + object.id + ' ' + object.type + '\n';
    for (const auto& attribute : object.attributes) out += cell(attribute);
  }
  for (const auto& relation : log.relations) out += "r " + relation.event_id + ' ' + relation.object_id + ' ' + relation.qualifier + '\n';
  for (const auto& link : log.o2o) out += "l " + link.source_id + ' ' + link.target_id + ' ' + link.qualifier + '\n';
  for (const auto& change : log.object_changes) out += "c " + change.object_id + ' ' + change.field + ' ' + change.timestamp + '\n';
  return out;
}

// The rows of a small log many times. A read log has its events by time, so
// those of every copy that happen at once stand together, their relations too;
// the objects stand as in the file.
std::string many(const std::string& one, int copies) {
  std::vector<std::string> groups;
  std::string group, table;
  const auto close = [&] {
    if (!group.empty()) groups.push_back(std::move(group));
    group.clear();
  };
  for (std::size_t at = 0; at < one.size();) {
    const auto end = one.find('\n', at) + 1;
    if (const auto own = one.substr(at, one[at] == 'o' ? 1 : 4); one[at] != ' ' && own != table) {
      close();
      table = own;
    }
    group += one.substr(at, end - at);
    at = end;
  }
  close();
  std::string out;
  for (const auto& text : groups)
    for (int copy = 0; copy < copies; ++copy) {
      const auto number = "_" + std::to_string(copy);
      for (std::size_t i = 0; i < text.size(); ++i) {
        if (text.compare(i, 2, "_0") == 0) {
          out += number;
          ++i;
        } else {
          out += text[i];
        }
      }
    }
  return out;
}

std::string json_of(int copies, const std::string& last_event, const std::string& last_object) {
  std::string events, objects;
  for (int copy = 0; copy < copies; ++copy) {
    const auto n = "_" + std::to_string(copy);
    const auto comma = copy ? "," : "";
    events += comma + ("\"e1" + n) + "\":{\"ocel:activity\":\"place\",\"ocel:timestamp\":\"2024-01-01T10:00:00+00:00\",\"ocel:omap\":[\"o1" + n +
              "\",\"i1" + n + "\"],\"ocel:vmap\":{\"who\":\"Ann \\\"A\\\" & Co\",\"net {value}\":12.5,\"items\":3}},\n" +
              "\"e2" + n + "\": {\"ocel:activity\": \"send, \\u00e9\", \"ocel:timestamp\": \"2024-01-02 11:30:00\", \"ocel:omap\": [\"o1" + n +
              "\"], \"ocel:vmap\": {\"who\": \"}, \\\"e9\\\": {\", \"late\": true}},\n" +
              // An event without objects is not kept.
              "\"e3" + n + "\":{\"ocel:activity\":\"note\",\"ocel:timestamp\":\"2024-01-03T10:00:00Z\",\"ocel:omap\":[],\"ocel:vmap\":{}}";
    objects += comma + ("\"o1" + n) + "\":{\"ocel:type\":\"orders\",\"ocel:ovmap\":{\"price\":" + "10.25,\"land\":\"S\xc3\xa3o\"}},\n\"i1" + n +
               "\":{\"ocel:type\":\"items\",\"ocel:ovmap\":{}},\"lost" + n + "\":{\"ocel:type\":\"items\",\"ocel:ovmap\":{\"price\":1}}";
  }
  return "{\"ocel:global-log\":{\"ocel:version\":\"1.0\",\"ocel:ordering\":\"timestamp\",\"ocel:attribute-names\":[\"who\"],\"ocel:object-types\":"
         "[\"orders\",\"items\"]},\"ocel:global-event\":{\"ocel:activity\":\"__INVALID__\"},\"ocel:global-object\":{\"ocel:type\":\"__INVALID__\"},"
         "\"ocel:events\":{" + events + last_event + "},\"ocel:objects\":{" + objects + last_object + "}}";
}

std::string xml_of(int copies, const std::string& last_event, const std::string& last_object) {
  std::string events, objects;
  const auto omap = [](const std::string& id) { return "        <string key=\"object-id\" value=\"" + id + "\"/>\n"; };
  for (int copy = 0; copy < copies; ++copy) {
    const auto n = "_" + std::to_string(copy);
    events += "    <event>\n      <string key=\"id\" value=\"e1" + n + "\"/>\n      <string key=\"activity\" value=\"place\"/>\n"
              "      <date key=\"timestamp\" value=\"2024-01-01T10:00:00+00:00\"/>\n      <list key=\"omap\">\n" + omap("o1" + n) + omap("i1" + n) +
              "      </list>\n      <list key=\"vmap\">\n        <string key=\"who\" value=\"Ann &quot;A&quot; &amp; Co\"/>\n"
              "        <float key=\"net\" value=\"12.5\"/>\n        <int key=\"items\" value=\"3\"/>\n      </list>\n    </event>\n"
              "    <event><string key=\"id\" value=\"e2" + n + "\"/><string key=\"activity\" value=\"send, &#233;\"/>"
              "<date key=\"timestamp\" value=\"2024-01-02 11:30:00\"/><list key=\"omap\">" + omap("o1" + n) + "</list><list key=\"vmap\">"
              "<string key=\"who\" value=\"&lt;/event&gt;\"/><boolean key=\"late\" value=\"true\"/></list></event>\n";
    objects += "    <object>\n      <string key=\"id\" value=\"o1" + n + "\"/>\n      <string key=\"type\" value=\"orders\"/>\n      <list key=\"ovmap\">\n"
               "        <float key=\"price\" value=\"10.25\"/>\n        <string key=\"land\" value=\"S\xc3\xa3o\"/>\n      </list>\n    </object>\n"
               "    <object><string key=\"id\" value=\"i1" + n + "\"/><string key=\"type\" value=\"items\"/><list key=\"ovmap\"/></object>\n";
  }
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log>\n  <global scope=\"event\"><string key=\"activity\" value=\"__INVALID__\"/></global>\n"
         "  <global scope=\"object\"><string key=\"type\" value=\"__INVALID__\"/></global>\n  <global scope=\"log\">\n"
         "    <list key=\"attribute-names\"><string key=\"attribute-name\" value=\"who\"/></list>\n"
         "    <list key=\"object-types\"><string key=\"object-type\" value=\"orders\"/><string key=\"object-type\" value=\"items\"/></list>\n"
         "    <string key=\"version\" value=\"1.0\"/><string key=\"ordering\" value=\"timestamp\"/>\n  </global>\n  <events>\n" +
         events + last_event + "  </events>\n  <objects>\n" + objects + last_object + "  </objects>\n</log>\n";
}

// What reading a text comes to: its rows, or its fault.
std::string read(const std::function<Ocel(const std::string&)>& parse, const std::string& text, std::size_t* events = nullptr) {
  try {
    const auto log = parse(text);
    if (events) *events = log.events.size();
    return rows(log);
  } catch (const std::exception& error) {
    return std::string("fault: ") + error.what();
  }
}

// A fault without the place in the text it names.
std::string without_place(std::string text) {
  std::erase_if(text, [](char c) { return c >= '0' && c <= '9'; });
  return text;
}

void reading() {
  using Text = std::function<std::string(int, const std::string&, const std::string&)>;
  struct Format {
    std::string name;
    Text text;
    std::function<Ocel(const std::string&)> parse;
    std::vector<std::pair<std::string, std::pair<std::string, std::string>>> ends;  // what stands last: an event, an object
  };
  const auto event_xml = [](const std::string& id, const std::string& time, const std::string& object) {
    return "<event><string key=\"id\" value=\"" + id + "\"/><string key=\"activity\" value=\"end\"/>" +
           (time.empty() ? "" : "<date key=\"timestamp\" value=\"" + time + "\"/>") + "<list key=\"omap\"><string key=\"object-id\" value=\"" + object +
           "\"/></list><list key=\"vmap\"/></event>\n";
  };
  const auto event_json = [](const std::string& id, const std::string& time, const std::string& object) {
    return ",\"" + id + "\":{\"ocel:activity\":\"end\"" + (time.empty() ? "" : ",\"ocel:timestamp\":\"" + time + "\"") + ",\"ocel:omap\":[\"" + object +
           "\"],\"ocel:vmap\":{}}";
  };
  const std::vector<Format> formats = {
      {"JSON", json_of, [](const std::string& text) { return minera::parse_ocel_json(text); },
       {{"plain", {"", ""}},
        {"an event of an unknown object", {event_json("last", "2024-02-01T00:00:00Z", "nobody"), ""}},
        {"an event without a time", {event_json("last", "", "o1_0"), ""}},
        {"an event with a bad time", {event_json("last", "tomorrow", "o1_0"), ""}},
        {"a repeated event", {event_json("e1_0", "2024-02-01T00:00:00Z", "o1_0"), ""}},
        {"a repeated object", {"", ",\"o1_0\":{\"ocel:type\":\"items\",\"ocel:ovmap\":{}}"}},
        {"an object without a type", {"", ",\"odd\":{\"ocel:ovmap\":{}}"}},
        {"text that ends early", {",\"last\":{\"ocel:activity\":", ""}}}},
      {"XML", xml_of, [](const std::string& text) { return minera::parse_ocel_xml(text); },
       {{"plain", {"", ""}},
        {"an event of an unknown object", {event_xml("last", "2024-02-01T00:00:00Z", "nobody"), ""}},
        {"an event without a time", {event_xml("last", "", "o1_0"), ""}},
        {"an event with a bad time", {event_xml("last", "tomorrow", "o1_0"), ""}},
        {"a repeated event", {event_xml("e1_0", "2024-02-01T00:00:00Z", "o1_0"), ""}},
        {"a repeated object", {"", "<object><string key=\"id\" value=\"o1_0\"/><string key=\"type\" value=\"items\"/><list key=\"ovmap\"/></object>\n"}},
        {"an object without a type", {"", "<object><string key=\"id\" value=\"odd\"/><list key=\"ovmap\"/></object>\n"}},
        {"an element that is not closed", {"<event><string key=\"id\" value=\"last\"/>", ""}}}}};
  for (const auto& format : formats)
    for (const auto& [what, end] : format.ends) {
      const auto small = read(format.parse, format.text(1, end.first, end.second));
      const auto text = format.text(kCopies, end.first, end.second);
      check(text.size() > (std::size_t{9} << 20), format.name + ": the log is large");
      std::size_t events = 0;
      const auto large = read(format.parse, text, &events);
      const auto label = format.name + " with " + what;
      if (what == "plain") {
        check(small.find("e2_0 send, \xc3\xa9 ") != std::string::npos && small.find("fault") == std::string::npos, label + ": " + small);
        check(events == 2u * kCopies && large == many(small, kCopies), label + ": the small log many times");
      } else {
        // A fault is the same; where the log is read, it has one line more of what stands last.
        const auto faulty = small.rfind("fault: ", 0) == 0;
        check(faulty == (large.rfind("fault: ", 0) == 0), label + ": " + small.substr(0, 200) + " | " + large.substr(0, 200));
        for (const char* word : {"last", "nobody", "odd"})
          check((small.find(word) == std::string::npos) == (large.find(word) == std::string::npos), label + ": names " + word);
        if (faulty) check(without_place(small) == without_place(large), label + ": " + small.substr(0, 200) + " | " + large.substr(0, 200));
      }
    }
}

void split(const Ocel& large) {
  minera::OcelSplitOptions options;
  options.variant = minera::OcelSplitVariant::kAncestorsDescendants;
  options.object_type = "orders";
  options.max_objects = 60;
  const auto parts = minera::split_ocel(large, options);
  const auto preview = minera::preview_ocel_split(large, options, 1'000'000);
  bool same = parts.logs.size() == 60 && preview.parts.size() == 60 && preview.candidate_count == static_cast<std::size_t>(kCopies);
  for (std::size_t i = 0; same && i < parts.logs.size(); ++i)
    same = preview.parts[i].central_object == parts.central_objects[i] && preview.parts[i].counts.events == parts.logs[i].events.size() &&
           rows(preview.parts[i].head) == rows(parts.logs[i]);
  check(same, "the parts around 60 orders");
}

// An order that is placed, then sent and paid in any order, `extra` more
// steps in any order between, and a customer who is in every one of them.
Ocel order_log(int extra) {
  std::vector<std::string> middle = {"send", "pay"};
  for (int i = 0; i < extra; ++i) middle.push_back("step" + std::to_string(i));
  Ocel log;
  log.objects.push_back({"c", "customer", {}});
  int second = 0;
  std::uint32_t random = 7;
  for (int order = 0; order < 300; ++order) {
    const auto id = "o" + std::to_string(order);
    log.objects.push_back({id, "orders", {}});
    std::vector<std::string> steps = {"place"};
    for (std::size_t i = middle.size() - 1; i > 0; --i) {
      random = random * 1103515245u + 12345u;
      std::swap(middle[i], middle[random / 65536u % (i + 1)]);
    }
    steps.insert(steps.end(), middle.begin(), middle.end());
    steps.push_back("close");
    for (const auto& step : steps) {
      const auto event = "e" + std::to_string(log.events.size());
      char time[32];
      std::snprintf(time, sizeof time, "2024-01-01T%02d:%02d:%02dZ", second / 3600, second / 60 % 60, second % 60);
      ++second;
      log.events.push_back({event, step, time, {}});
      log.relations.push_back({event, id, ""});
      log.relations.push_back({event, "c", ""});
    }
  }
  return log;
}

void simulation() {
  const auto graph = minera::discover_ocpn(order_log(1), {});
  minera::OcpnPlayoutOptions options;
  const auto drawn = minera::ocpn_sampled_playout_result(graph, options, 25);
  check(drawn.sampled_runs == 25 && drawn.trace_exists && drawn.partial_sequences == 0, "25 runs");
  std::map<std::string, std::string> types;
  std::map<std::string, std::vector<std::string>> steps, joined;
  for (const auto& object : drawn.log.objects) types[object.id] = object.type;
  std::map<std::string, std::string> activity;
  for (const auto& event : drawn.log.events) activity[event.id] = event.activity;
  for (const auto& relation : drawn.log.relations) {
    steps[relation.object_id].push_back(activity[relation.event_id]);
    joined[relation.event_id].push_back(types[relation.object_id]);
  }
  check(types.size() == 50 && types["orders_1"] == "orders" && types["customer_25"] == "customer", "an order and a customer in each");
  bool whole = true, together = true;
  for (const auto& [id, own] : steps)
    if (types[id] == "orders") whole = whole && own.size() == 5 && own.front() == "place" && own.back() == "close";
  for (const auto& [event, with] : joined) together = together && with.size() == 2;
  check(whole, "an order runs through its own net");
  check(together && joined.size() == drawn.log.events.size(), "the customer takes part in the orders' steps");
  const auto again = minera::ocpn_sampled_playout_result(graph, options, 25);
  check(rows(again.log) == rows(drawn.log), "the same seed draws the same runs");
  options.seed = 2;
  check(rows(minera::ocpn_sampled_playout_result(graph, options, 25).log) != rows(drawn.log), "another seed draws others");
  check(minera::ocpn_sampled_playout_result({}, options, 25).sampled_runs == 0, "no net, no runs");
  const auto enough = minera::ocpn_sampled_playout_result(graph, options, 100'000);
  check(enough.sampled_runs == 2000 && enough.log.events.size() == 10'000, "enough runs");

  // The search for every run: whole with time enough, and its first ones without.
  options = {};
  options.event_binding = minera::OcpnEventBinding::kReference;
  options.max_bindings_per_activity = 1;
  options.max_traces = 0;
  Ocel orders = order_log(1);
  std::erase_if(orders.relations, [](const auto& relation) { return relation.object_id == "c"; });
  std::erase_if(orders.objects, [](const auto& object) { return object.id == "c"; });
  const auto small = minera::discover_ocpn(orders, {});
  const auto all = minera::ocpn_extensive_playout_result(small, options);
  options.within_seconds = 60;
  const auto soon = minera::ocpn_extensive_playout_result(small, options);
  check(!all.log.events.empty() && soon.partial_sequences == 0 && rows(soon.log) == rows(all.log), "every run where there is time");
  orders = order_log(12);
  std::erase_if(orders.relations, [](const auto& relation) { return relation.object_id == "c"; });
  std::erase_if(orders.objects, [](const auto& object) { return object.id == "c"; });
  const auto wide = minera::discover_ocpn(orders, {});
  const auto first = minera::ocpn_extensive_playout_result(wide, options);
  check(first.partial_sequences > 0 && first.log.events.size() <= 100'000 && first.log.events.size() >= first.partial_sequences,
        "the first runs of too many");
}

}  // namespace

int main() {
  try {
    reading();
    split(minera::parse_ocel_json(json_of(kCopies, "", "")));
    simulation();
  } catch (const std::exception& error) {
    std::cerr << "FAIL: " << error.what() << '\n';
    return 1;
  }
  if (failures) return 1;
  std::cout << "review OK tests passed\n";
  return 0;
}
