// Round OJ: filters, writers, comparisons and enrichments of large
// object-centric logs work on several threads and without copies of the log.
//
// A large log here is a small one many times over, its ids numbered by copy,
// so what comes out must be what comes out of the small one, as many times.
// The small log takes the ways without threads.

#include "minera/oc_causal_net.hpp"
#include "minera/oc_causal_net_reference_playout.hpp"
#include "minera/ocel.hpp"
#include "minera/ocel_filter.hpp"
#include "minera/ocel_transform.hpp"
#include "minera/ocel_xml.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <functional>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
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

constexpr int kCopies = 6000;

// Two orders of three and two events that share an item, and an item alone;
// one attribute, one link and one change.
std::string part(int copy) {
  const auto id = [&](const char* name) { return "\"" + (name + ("_" + std::to_string(copy))) + "\""; };
  const auto object = [&](const char* name, const char* type, const std::string& attributes, const std::string& links) {
    return "{\"id\":" + id(name) + ",\"type\":\"" + type + "\",\"attributes\":[" + attributes + "],\"relationships\":[" + links + "]}";
  };
  const auto link = [&](const char* name, const char* qualifier) {
    return "{\"objectId\":" + id(name) + ",\"qualifier\":\"" + qualifier + "\"}";
  };
  const auto event = [&](const char* name, const char* type, const char* time, const std::string& links) {
    return "{\"id\":" + id(name) + ",\"type\":\"" + type + "\",\"time\":\"2024-01-" + time +
           ":00+00:00\",\"attributes\":[{\"name\":\"who\",\"value\":\"" + (type[0] == 'p' ? "Ann & Co" : "Bob") + "\"}],\"relationships\":[" + links + "]}";
  };
  const auto price = [](const char* time, const char* value) {
    return std::string("{\"name\":\"price\",\"value\":") + value + ",\"time\":\"" + time + "\"}";
  };
  return object("o1", "orders", price("1970-01-01T00:00:00Z", "10") + "," + price("2024-01-02T10:00:00+00:00", "12"), link("i1", "holds")) + "," +
         object("o2", "orders", price("1970-01-01T00:00:00Z", "7"), "") + "," + object("i1", "items", "", "") + "," + object("i2", "items", "", "") +
         "\n" + event("e1", "place", "01T10:00", link("o1", "order") + "," + link("i1", "item")) + "," +
         event("e2", "send", "03T10:00", link("o1", "order")) + "," + event("e3", "place", "02T09:00", link("o2", "order") + "," + link("i1", "item")) + "," +
         event("e4", "pay", "05T10:00", link("o2", "order")) + "," + event("e5", "pay", "04T10:00", link("o1", "order"));
}
Ocel log_of(int copies) {
  std::string objects, events;
  for (int copy = 0; copy < copies; ++copy) {
    const auto text = part(copy);
    const auto cut = text.find('\n');
    objects += (copy ? "," : "") + text.substr(0, cut);
    events += (copy ? "," : "") + text.substr(cut + 1);
  }
  const std::string who = "\"attributes\":[{\"name\":\"who\",\"type\":\"string\"}]";
  return minera::parse_ocel_json(
      "{\"objectTypes\":[{\"name\":\"orders\",\"attributes\":[{\"name\":\"price\",\"type\":\"float\"}]},{\"name\":\"items\",\"attributes\":[]}],"
      "\"eventTypes\":[{\"name\":\"place\"," + who + "},{\"name\":\"send\"," + who + "},{\"name\":\"pay\"," + who + "}],\"objects\":[" + objects +
      "],\"events\":[" + events + "]}");
}

std::string rows(const Ocel& log) {
  std::string out;
  for (const auto& event : log.events) {
    out += "e " + event.id + ' ' + event.activity + ' ' + event.timestamp + '\n';
    for (const auto& attribute : event.attributes) {
      const auto* text = std::get_if<std::string>(&attribute.value);
      out += "  " + attribute.key + '=' + (text ? *text : "?") + '\n';
    }
  }
  for (const auto& object : log.objects) out += "o " + object.id + ' ' + object.type + '\n';
  for (const auto& relation : log.relations) out += "r " + relation.event_id + ' ' + relation.object_id + ' ' + relation.qualifier + '\n';
  for (const auto& link : log.o2o) out += "l " + link.source_id + ' ' + link.target_id + ' ' + link.qualifier + '\n';
  for (const auto& change : log.object_changes) out += "c " + change.object_id + ' ' + change.field + ' ' + change.timestamp + '\n';
  return out;
}

// The rows without their order.
std::vector<std::string> sorted_rows(const std::string& text) {
  std::vector<std::string> out;
  for (std::size_t at = 0; at < text.size();) {
    const auto end = text.find('\n', at) + 1;
    if (text[at] == ' ' && !out.empty()) out.back() += text.substr(at, end - at);
    else out.push_back(text.substr(at, end - at));
    at = end;
  }
  std::sort(out.begin(), out.end());
  return out;
}

// The rows of a one-copy result, kCopies times.
std::vector<std::string> many(const std::string& one) {
  std::string out;
  for (int copy = 0; copy < kCopies; ++copy) {
    const auto number = "_" + std::to_string(copy);
    for (std::size_t i = 0; i < one.size(); ++i) {
      if (one[i] == '_' && i + 1 < one.size() && one[i + 1] == '0') {
        out += number;
        ++i;
      } else {
        out += one[i];
      }
    }
  }
  return sorted_rows(out);
}

// Whether a filter's rows stand in the order of the log's.
bool in_order(const Ocel& kept, const Ocel& log) {
  const auto within = [](const auto& some, const auto& all, const auto& same) {
    auto at = all.begin();
    for (const auto& row : some) {
      at = std::find_if(at, all.end(), [&](const auto& other) { return same(row, other); });
      if (at == all.end()) return false;
      ++at;
    }
    return true;
  };
  const auto by_id = [](const auto& a, const auto& b) { return a.id == b.id; };
  return within(kept.events, log.events, by_id) && within(kept.objects, log.objects, by_id) &&
         within(kept.relations, log.relations,
                [](const auto& a, const auto& b) { return a.event_id == b.event_id && a.object_id == b.object_id; });
}

void filters(const Ocel& one, const Ocel& large) {
  using Filter = std::function<Ocel(const Ocel&)>;
  const std::vector<std::pair<std::string, Filter>> all = {
      {"object types", [](const Ocel& log) { return minera::filter_ocel_object_types(log, {"items"}, true, 1); }},
      {"object types and what is near", [](const Ocel& log) { return minera::filter_ocel_object_types(log, {"items"}, true, 2); }},
      {"other object types", [](const Ocel& log) { return minera::filter_ocel_object_types(log, {"items"}, false, 1); }},
      {"time", [](const Ocel& log) { return minera::filter_ocel_events_timestamp(log, "2024-01-02T00:00:00Z", "2024-01-04T00:00:00Z"); }},
      {"first events", [](const Ocel& log) { return minera::filter_ocel_start_events_per_object_type(log, "orders"); }},
      {"last events", [](const Ocel& log) { return minera::filter_ocel_end_events_per_object_type(log, "orders"); }},
      {"activities of a type", [](const Ocel& log) { return minera::filter_ocel_activities_connected_object_type(log, "items"); }},
      {"activities by type", [](const Ocel& log) { return minera::filter_ocel_activity_type_matching(log, {{"orders", {"place", "pay"}}}); }},
      {"objects of an event", [](const Ocel& log) { return minera::filter_ocel_events_object_type_counts(log, {{"items", 1}}); }},
      {"component size", [](const Ocel& log) { return minera::filter_ocel_cc_length(log, 3, 9); }},
      {"component with a type", [](const Ocel& log) { return minera::filter_ocel_cc_object_type(log, "orders", true); }},
      {"component with an activity", [](const Ocel& log) { return minera::filter_ocel_cc_activity(log, "send"); }},
  };
  for (const auto& [name, filter] : all) {
    const auto small = rows(filter(one));
    check(!small.empty(), "filter keeps something: " + name);
    const auto kept = filter(large);
    check(sorted_rows(rows(kept)) == many(small), "filter of a large log: " + name);
    check(in_order(kept, large), "order of a filtered log: " + name);
  }
  const auto only = minera::filter_ocel_cc_object(large, "o2_4321");
  check(only.events.size() == 5 && only.objects.size() == 3, "one component of a large log");
}

void writers(const Ocel& large) {
  const auto text = rows(large);
  check(rows(minera::parse_ocel_json(minera::serialize_ocel_json(large, minera::OcelJsonFormat::kStandard))) == text, "OCEL 2.0 JSON");
  minera::OcelXmlExportOptions options;
  options.format = minera::OcelXmlFormat::kStandard;
  std::istringstream xml(minera::serialize_ocel_xml(large, options));
  check(rows(minera::import_ocel_xml(xml)) == text, "OCEL 2.0 XML");
}

void enrichment(const Ocel& large) {
  const minera::OcelEnrichmentOptions options;
  const auto whole = minera::enrich_ocel(large, options);
  minera::OcelRowCounts counts;
  const auto preview = minera::preview_ocel_enrichment(large, options, 50, counts);
  check(rows(preview) == rows(minera::ocel_first_rows(whole, 50)), "first rows of an enriched log");
  check(counts.object_links == whole.o2o.size() && counts.events == whole.events.size() && counts.objects == whole.objects.size(),
        "row counts of an enriched log");
}

void comparison(const Ocel& large) {
  auto other = large;
  for (std::size_t i = 0; i < other.events.size(); i += 7) other.events[i].activity = "check";
  const auto graphs = minera::ocdfg_conformance_json(
      minera::compare_ocdfg(minera::discover_ocdfg_classic(large), minera::discover_ocdfg_classic(other)));
  check(minera::ocdfg_conformance_json(minera::compare_ocdfg(large, other)) == graphs, "two logs compared as their graphs are");
  check(minera::ocdfg_conformance_json(minera::compare_ocdfg(minera::discover_ocdfg_classic(large), other)) == graphs, "a graph and a log");
}

void causal_net(const Ocel& one, const Ocel& large) {
  const auto small = minera::discover_oc_causal_net(one), big = minera::discover_oc_causal_net(large);
  const auto groups = [](const minera::OcCausalNet& net) {
    std::string out;
    for (const auto& activity : net.activities) {
      out += activity.activity + '\n';
      for (const auto* side : {&activity.input_marker_groups, &activity.output_marker_groups})
        for (const auto& group : *side) {
          for (const auto& marker : group.markers)
            out += marker.related_activity + '/' + marker.object_type + ' ' + std::to_string(marker.min_cardinality) + ", ";
          out += '\n';
        }
    }
    return out;
  };
  check(groups(small).find("START_items/items 1, START_orders/orders 1") != std::string::npos, "a first event's markers");
  check(groups(small) == groups(big), "the causal net of a large log");
}

// An object that goes through n activities in any order: n! runs.
minera::OcCausalNet any_order(int n, bool ends) {
  minera::OcCausalNet net;
  net.object_types = {"o"};
  const auto marker = [](const std::string& activity, std::int64_t key) { return minera::OcCausalMarker{activity, "o", 1, 1, key}; };
  minera::OcCausalActivity start, end;
  start.activity = "START_o";
  end.activity = "END_o";
  start.output_marker_groups.emplace_back();
  end.input_marker_groups.emplace_back();
  for (int i = 0; i < n; ++i) {
    minera::OcCausalActivity step;
    step.activity = "step " + std::to_string(i);
    step.input_marker_groups.emplace_back().markers.push_back(marker("START_o", 1));
    step.output_marker_groups.emplace_back().markers.push_back(marker("END_o", 1));
    start.output_marker_groups[0].markers.push_back(marker(step.activity, i + 1));
    end.input_marker_groups[0].markers.push_back(marker(step.activity, i + 1));
    net.activities.push_back(std::move(step));
  }
  if (!ends) end.input_marker_groups[0].markers.push_back(marker("never", n + 1));
  net.activities.push_back(std::move(start));
  net.activities.push_back(std::move(end));
  return net;
}

void first_runs() {
  const std::map<std::string, std::vector<std::string>> objects = {{"o", {"o_0"}}};
  const auto steps = [](const std::vector<minera::OcCausalReferenceSequence>& runs, std::size_t most) {
    std::string out;
    for (std::size_t i = 0; i < runs.size() && i < most; ++i) {
      for (const auto& binding : runs[i]) out += binding.activity + ',';
      out += '\n';
    }
    return out;
  };
  minera::OcCausalReferencePlayoutOptions options;
  bool partial = true;
  const auto all = minera::reference_oc_causal_net_sequences(any_order(6, true), objects, options, &partial);
  check(all.size() == 720 && !partial, "every run of a small net");
  options.max_events = 1000;
  options.partial_after_seconds = 60;
  const auto first = minera::reference_oc_causal_net_sequences(any_order(6, true), objects, options, &partial);
  check(first.size() == 100 && partial && steps(first, 100) == steps(all, 100), "the first runs where there are too many events");
  options.max_events = 0;
  options.partial_after_seconds = options.time_limit_seconds = 0.2;
  std::size_t runs = 0;
  const auto log = minera::reference_oc_causal_net_playout(any_order(24, true), objects, options, &runs);
  check(runs > 0 && runs <= 100 && log.events.size() == runs * 24, "the first runs where there is no time for all");
  try {
    (void)minera::reference_oc_causal_net_sequences(any_order(24, false), objects, options);
    check(false, "a net without a complete run ends with an error");
  } catch (const std::exception& error) {
    check(std::string(error.what()).find("No complete run through the causal net was found within 0 seconds") != std::string::npos, error.what());
  }
}

}  // namespace

int main() {
  try {
    const auto one = log_of(1), large = log_of(kCopies);
    check(large.events.size() == 5u * kCopies && sorted_rows(rows(large)) == many(rows(one)), "the large log is the small one many times");
    filters(one, large);
    writers(large);
    enrichment(large);
    comparison(large);
    causal_net(one, large);
    first_runs();
  } catch (const std::exception& error) {
    std::cerr << "FAIL: " << error.what() << '\n';
    return 1;
  }
  if (failures) return 1;
  std::cout << "review OJ tests passed\n";
  return 0;
}
