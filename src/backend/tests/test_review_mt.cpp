// Round MT: object-centric logs of a real size (100,000 events, 50,000
// objects). The graphs, splits, enrichments and associations are worked out
// on numbers instead of ids, and the app gets counts and first rows where it
// got every id and every row.
//
// - Random logs (repeated ids, relations to events and objects that are not
//   there, ties, unreadable times) give the answers they gave before: the
//   pinned digests are those of the code of round MS.
// - The counts of a directly-follows graph are those of the whole graph, of
//   the flows of several object types together as well.
// - The preview of a split has the sizes and the first rows of its parts, and
//   a part asked for alone is the part.

#include "minera/ocel.hpp"
#include "minera/ocel_statistics.hpp"
#include "minera/ocel_transform.hpp"
#include "minera/saw_nets.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <iomanip>
#include <iostream>
#include <limits>
#include <locale>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

namespace {

using namespace minera;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

// A portable generator (the standard distributions differ between libraries).
struct Random {
  std::uint64_t state;
  int operator()(int bound) {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<int>((state >> 33) % static_cast<std::uint64_t>(bound));
  }
};

std::string numbered(const char* prefix, int number) { return prefix + std::to_string(number); }

std::string clock(int second, const char* rest) {
  char text[64];
  std::snprintf(text, sizeof text, "2024-01-01T00:%02d:%02d%s", second / 60, second % 60, rest);
  return text;
}

// `clean`: every id once, every relation to an event and an object of the log.
Ocel random_log(std::uint64_t seed, bool clean) {
  Random random{seed};
  Ocel log;
  const int events = random(25), objects = 1 + random(12), activities = 1 + random(5), types = 1 + random(4);
  const int style = random(6);
  for (int i = 0; i < events; ++i) {
    OcelEvent event;
    event.id = numbered("e", !clean && random(8) == 0 ? random(events) : i);
    event.activity = std::string(1, static_cast<char>('a' + random(activities)));
    if (random(20) == 0) event.activity += "->b";
    const int second = style == 0 ? random(50) : style == 1 ? i + random(2) : i;
    event.timestamp = clock(second, style == 2 && random(2) ? ".5+01:00" : style == 3 ? "" : "+00:00");
    if (!clean && style == 4 && random(6) == 0) event.timestamp.clear();
    if (seed % 3) event.attributes.push_back(OcelAttribute{"color", OcelValue{std::string(1, static_cast<char>('p' + random(3)))}});
    log.events.push_back(event);
  }
  for (int i = 0; i < objects; ++i) {
    OcelObject object;
    object.id = numbered("o", !clean && random(9) == 0 ? random(objects) : i);
    object.type = numbered("t", random(types));
    if (seed % 2) object.attributes.push_back(OcelAttribute{"kind", OcelValue{std::string(random(2) ? "t0" : "x")}});
    log.objects.push_back(object);
  }
  for (int i = 0; i < events; ++i) {
    const int related = random(12) == 0 ? 0 : 1 + random(4);
    std::set<int> taken;
    for (int j = 0; j < related; ++j) {
      const int event = !clean && random(15) == 0 ? random(events + 2) : i;
      const int object = random(objects + (!clean && random(5) == 0));
      if (clean && !taken.insert(object).second) continue;
      log.relations.push_back({numbered("e", event), numbered("o", object), "q"});
    }
  }
  if (random(3))
    for (int left = random(6); left > 0; --left) {
      const int source = random(objects + !clean);
      const int target = random(objects);
      log.o2o.push_back({numbered("o", source), numbered("o", target), "l"});
    }
  return log;
}

std::uint64_t digest(std::uint64_t value, const std::string& text) {
  for (const unsigned char byte : text) value = (value ^ byte) * 1099511628211ULL;
  return (value ^ 0xff) * 1099511628211ULL;
}

template <class Make>
std::string answer(const Make& make) {
  try {
    return make();
  } catch (const std::exception&) {
    return "!";
  }
}

std::uint64_t graph_digest(const Ocel& log) {
  std::uint64_t value = 14695981039346656037ULL;
  const auto add = [&](const auto& make) { value = digest(value, answer(make)); };
  add([&] { return etot_json(discover_etot_classic(log)); });
  add([&] { return otg_json(discover_otg_classic(log)); });
  for (const char* activity : {"", "color"})
    for (const char* type : {"", "kind"}) {
      for (int timing = 0; timing < 3; ++timing) {
        OcdfgDiscoveryOptions options;
        options.compute_edges_performance = timing != 0;
        options.activity_attribute = activity;
        options.object_type_attribute = type;
        if (timing == 2) options.edge_performance_options = OcdfgEdgePerformanceOptions{};
        add([&] { return serialize_ocdfg_json(discover_ocdfg_classic_with_options(log, options)); });
      }
      SawNetDiscoveryOptions saw;
      saw.activity_attribute = activity;
      saw.object_type_attribute = type;
      add([&] { return saw_nets_json(discover_saw_nets(log, saw)); });
      for (const bool replay : {false, true}) {
        OcpnDiscoveryOptions options;
        options.diagnostics_with_token_based_replay = replay;
        options.activity_attribute = activity;
        options.object_type_attribute = type;
        add([&] { return serialize_ocpn_json(discover_ocpn(log, options)); });
      }
    }
  return value;
}

std::string split_text(const OcelSplitResult& result) {
  auto text = serialize_ocel_split_json(result);
  for (const auto& log : result.logs) text += serialize_ocel_json(log, OcelJsonFormat::kStandard);
  return text;
}

std::uint64_t preparation_digest(const Ocel& log) {
  std::uint64_t value = 14695981039346656037ULL;
  const auto add = [&](const auto& make) { value = digest(value, answer(make)); };
  for (const double degree : {-1.0, 0.0, 0.4, 1.0}) {
    OcelSplitOptions options;
    if (degree >= 0) options.max_degree_centrality = degree;
    add([&] { return split_text(split_ocel(log, options)); });
  }
  for (const std::size_t most : {std::size_t{2}, std::numeric_limits<std::size_t>::max()}) {
    OcelSplitOptions options;
    options.variant = OcelSplitVariant::kAncestorsDescendants;
    options.object_type = "t0";
    options.max_objects = most;
    add([&] { return split_text(split_ocel(log, options)); });
  }
  for (int kinds = 0; kinds < 32; ++kinds) {
    OcelEnrichmentOptions options;
    options.include_interaction = kinds & 1;
    options.include_descendants = kinds & 2;
    options.include_inheritance = kinds & 4;
    options.include_cobirth = kinds & 8;
    options.include_codeath = kinds & 16;
    options.include_lifecycle_qualifiers = kinds % 3 == 0;
    add([&] {
      const auto enriched = enrich_ocel(log, options);
      return serialize_ocel_enrichment_json(enriched, options) + serialize_ocel_json(enriched, OcelJsonFormat::kStandard);
    });
  }
  for (const auto graph : {OcelEnrichmentGraph::kInteraction, OcelEnrichmentGraph::kDescendants, OcelEnrichmentGraph::kInheritance,
                           OcelEnrichmentGraph::kCobirth, OcelEnrichmentGraph::kCodeath})
    add([&] { return serialize_ocel_object_graph_json(discover_ocel_object_graph(log, graph)); });
  for (const bool working_hours : {false, true}) {
    OcelEdgeAssociationOptions options;
    options.use_business_hours = working_hours;
    add([&] { return serialize_ocel_statistics_json(log, OcelStatisticsVariant::kEdgeAssociations, options); });
  }
  return value;
}

void same_answers_as_before() {
  std::uint64_t graphs = 14695981039346656037ULL, prepared = graphs;
  for (std::uint64_t seed = 0; seed < 120; ++seed) {
    const auto log = random_log(seed, seed % 4 == 0);
    graphs = digest(graphs, std::to_string(graph_digest(log)));
    prepared = digest(prepared, std::to_string(preparation_digest(log)));
  }
#ifdef MINERA_PRINT_PINS
  std::cout << graphs << ' ' << prepared << '\n';
#else
  check(graphs == 2328419619462809143ULL, "object-centric graphs of random logs changed: " + std::to_string(graphs));
  check(prepared == 917720701279182722ULL, "splits, enrichments or associations of random logs changed: " + std::to_string(prepared));
#endif
}

#ifndef MINERA_PRINT_PINS

// What summarize_ocdfg_json has to write, counted from the whole graph.
std::string counted(const OcdfgGraph& graph) {
  std::ostringstream out;
  out.imbue(std::locale::classic());
  out << std::setprecision(std::numeric_limits<double>::max_digits10);
  const auto quoted = [](const std::string& text) { return "\"" + text + "\""; };
  const auto list = [&](const std::vector<std::string>& values) {
    out << '[';
    for (std::size_t i = 0; i < values.size(); ++i) out << (i ? "," : "") << quoted(values[i]);
    out << ']';
  };
  const auto entries = [&](const auto& map, const auto& write) {
    out << '{';
    const char* comma = "";
    for (const auto& [name, value] : map) {
      out << comma << quoted(name) << ':';
      write(value);
      comma = ",";
    }
    out << '}';
  };
  const auto activity = [&](const OcdfgActivityMetric& metric) {
    out << "{\"events\":" << metric.events.size() << ",\"unique_objects\":" << metric.unique_objects.size()
        << ",\"event_objects\":" << std::set(metric.event_objects.begin(), metric.event_objects.end()).size()
        << ",\"total_objects\":" << std::set(metric.total_objects.begin(), metric.total_objects.end()).size()
        << ",\"links\":" << metric.total_objects.size() << '}';
  };
  const auto activities = [&](const auto& metrics) { entries(metrics, activity); };
  const auto edge = [&](const std::pair<std::string, std::string>& names, const OcdfgEdgeMetric& metric) {
    out << "\"source_activity\":" << quoted(names.first) << ",\"target_activity\":" << quoted(names.second)
        << ",\"event_couples\":" << metric.event_couples.size() << ",\"unique_objects\":" << metric.unique_objects.size()
        << ",\"event_objects\":" << metric.event_objects.size() << ",\"total_objects\":" << metric.total_objects.size()
        << ",\"performance\":";
    auto seconds = metric.performance;
    std::erase_if(seconds, [](double value) { return !std::isfinite(value); });
    double total = 0;
    for (const auto value : seconds) total += value;
    std::sort(seconds.begin(), seconds.end());
    out << "{\"count\":" << seconds.size();
    if (!seconds.empty()) {
      const auto half = seconds.size() / 2;
      out << ",\"total\":" << total << ",\"mean\":" << total / static_cast<double>(seconds.size())
          << ",\"median\":" << (seconds.size() % 2 ? seconds[half] : (seconds[half - 1] + seconds[half]) / 2)
          << ",\"min\":" << seconds.front() << ",\"max\":" << seconds.back();
    }
    out << '}';
  };
  out << "{\"summary\":true,\"activities\":";
  list(graph.activities);
  out << ",\"object_types\":";
  list(graph.object_types);
  out << ",\"activities_indep\":";
  activities(graph.activities_indep);
  out << ",\"activities_ot\":";
  entries(graph.activities_ot, activities);
  out << ",\"type_totals\":";
  entries(graph.activities_ot, [&](const auto& metrics) {
    std::set<std::string> events, objects;
    std::size_t links = 0;
    for (const auto& [name, metric] : metrics) {
      events.insert(metric.events.begin(), metric.events.end());
      objects.insert(metric.unique_objects.begin(), metric.unique_objects.end());
      links += metric.total_objects.size();
    }
    out << "{\"objects\":" << objects.size() << ",\"events\":" << events.size() << ",\"links\":" << links << '}';
  });
  out << ",\"start_activities\":";
  entries(graph.start_activities, activities);
  out << ",\"end_activities\":";
  entries(graph.end_activities, activities);
  out << ",\"edges\":";
  std::map<std::pair<std::string, std::string>, std::vector<std::pair<std::string, const OcdfgEdgeMetric*>>> flows;
  entries(graph.edges, [&](const auto& metrics) {
    out << '{';
    const char* comma = "";
    for (const auto& [names, metric] : metrics) {
      out << comma << quoted(names.first + "->" + names.second) << ":{";
      edge(names, metric);
      out << '}';
      comma = ",";
    }
    out << '}';
  });
  for (const auto& [type, metrics] : graph.edges)
    for (const auto& [names, metric] : metrics) flows[names].emplace_back(type, &metric);
  out << ",\"merged_edges\":[";
  const char* comma = "";
  for (const auto& [names, parts] : flows) {
    std::vector<std::string> types;
    OcdfgEdgeMetric all;
    const auto join = [](auto& target, const auto& part) {
      target.insert(target.end(), part.begin(), part.end());
      std::sort(target.begin(), target.end());
      target.erase(std::unique(target.begin(), target.end()), target.end());
    };
    for (const auto& [type, metric] : parts) {
      types.push_back(type);
      join(all.event_couples, metric->event_couples);
      join(all.unique_objects, metric->unique_objects);
      join(all.event_objects, metric->event_objects);
      join(all.total_objects, metric->total_objects);
      all.performance.insert(all.performance.end(), metric->performance.begin(), metric->performance.end());
    }
    out << comma << "{\"object_types\":";
    list(types);
    out << ',';
    edge(names, all);
    out << '}';
    comma = ",";
  }
  out << "],\"performance_computed\":" << (graph.performance_computed ? "true" : "false") << '}';
  return out.str();
}

void counts_are_those_of_the_graph() {
  for (std::uint64_t seed = 1000; seed < 1120; ++seed) {
    auto log = random_log(seed, seed % 2 == 0);
    // An activity with an arrow in its name has edge keys of its own.
    for (auto& event : log.events) event.activity = event.activity.substr(0, 1);
    for (int variant = 0; variant < 4; ++variant) {
      OcdfgDiscoveryOptions options;
      options.compute_edges_performance = variant != 1;
      if (variant == 2) options.edge_performance_options = OcdfgEdgePerformanceOptions{};
      if (variant == 3) options.object_type_attribute = "kind";
      const auto name = "log " + std::to_string(seed) + " variant " + std::to_string(variant);
      const auto expected = answer([&] { return counted(discover_ocdfg_classic_with_options(log, options)); });
      const auto summary = answer([&] { return summarize_ocdfg_json(log, options); });
      const auto differs = static_cast<std::size_t>(std::mismatch(summary.begin(), summary.end(), expected.begin(), expected.end()).first - summary.begin());
      check(summary == expected, "counts of the graph of " + name + ": " + summary.substr(differs > 60 ? differs - 60 : 0, 120) + " instead of " +
                                     expected.substr(differs > 60 ? differs - 60 : 0, 120));
      if (variant != 0) continue;
      // The net carries the counts of its own graph in place of it and is the same net.
      OcpnDiscoveryOptions net;
      std::string counts_of_net;
      const auto whole = answer([&] {
        const auto made = discover_ocpn(log, net);
        counts_of_net = counted(made.annotations);
        return serialize_ocpn_json(made);
      });
      auto as_counts = net;
      as_counts.annotation_counts_only = true;
      const auto counts = answer([&] { return serialize_ocpn_json(discover_ocpn(log, as_counts)); });
      if (whole == "!" || counts == "!") {
        check(whole == counts, "only one of the nets of " + name + " can be made");
        continue;
      }
      check(counts.find(counts_of_net) != std::string::npos, "the net of " + name + " has the counts");
      const auto at = whole.find("\"annotations\":"), of_counts = counts.find("\"annotations\":");
      check(at != std::string::npos && at == of_counts && whole.substr(0, at) == counts.substr(0, at), "the net of " + name + " is the same");
    }
  }
}

std::string text(const Ocel& log) { return serialize_ocel_json(log, OcelJsonFormat::kStandard) + serialize_ocel_json(log); }

// The rows alone: a preview does not say which columns its source had, nor
// how rows without relations are read again.
std::string rows_text(Ocel log) {
  log.event_frame_hint = {};
  log.object_frame_hint = {};
  log.change_frame_hint = {};
  auto rows = text(log);
  for (const std::string marker : {"\"minera:keepUnrelated\":true,", "\"minera:untypedRelations\":true,", "\"minera:untypedRelations\":false,"})
    for (auto at = rows.find(marker); at != std::string::npos; at = rows.find(marker)) rows.erase(at, marker.size());
  return rows;
}

bool same_counts(const OcelRowCounts& left, const OcelRowCounts& right) {
  return std::tie(left.events, left.objects, left.relations, left.object_links, left.object_changes) ==
         std::tie(right.events, right.objects, right.relations, right.object_links, right.object_changes);
}

void previews_are_the_start_of_the_parts() {
  std::size_t parts_seen = 0;
  for (std::uint64_t seed = 2000; seed < 2150; ++seed) {
    const auto log = random_log(seed, seed % 2 == 0);
    for (int variant = 0; variant < 3; ++variant) {
      OcelSplitOptions options;
      if (variant == 1) options.max_degree_centrality = 0.4;
      if (variant == 2) {
        options.variant = OcelSplitVariant::kAncestorsDescendants;
        options.object_type = "t0";
        options.max_objects = 3;
      }
      const auto name = "log " + std::to_string(seed) + " variant " + std::to_string(variant);
      OcelSplitResult whole;
      OcelSplitPreview all, few;
      const auto made = answer([&] { return whole = split_ocel(log, options), std::string(); });
      const auto previewed = answer([&] { return all = preview_ocel_split(log, options, 1'000'000), few = preview_ocel_split(log, options, 1), std::string(); });
      check(made == previewed, "only one of split and preview of " + name + " fails");
      if (made == "!" || previewed == "!") continue;
      check(all.candidate_count == whole.candidate_count && all.parts.size() == whole.logs.size() && few.parts.size() == whole.logs.size(),
            "the preview of " + name + " has the parts");
      if (all.parts.size() != whole.logs.size() || few.parts.size() != whole.logs.size()) continue;
      for (std::size_t i = 0; i < whole.logs.size(); ++i, ++parts_seen) {
        const auto& part = whole.logs[i];
        const auto label = "part " + std::to_string(i) + " of " + name;
        const auto counts = ocel_row_counts(part);
        check(same_counts(all.parts[i].counts, counts) && same_counts(few.parts[i].counts, counts), "sizes of " + label);
        check(rows_text(all.parts[i].head) == rows_text(part), "every row of " + label);
        check(few.parts[i].head.events.size() == std::min<std::size_t>(5, part.events.size()) &&
                  few.parts[i].head.objects.size() == std::min<std::size_t>(5, part.objects.size()),
              "first rows of " + label);
        if (variant == 2) check(all.parts[i].central_object == whole.central_objects[i], "object of " + label);
        auto only = options;
        only.only_part = i;
        const auto one = split_ocel(log, only);
        check(one.logs.size() == 1 && text(one.logs.front()) == text(part), label + " alone");
      }
      auto beyond = options;
      beyond.only_part = whole.candidate_count;
      check(split_ocel(log, beyond).logs.empty(), "no part past the last of " + name);
    }
    const auto first = ocel_first_rows(log, 4);
    check(first.events.size() == std::min<std::size_t>(4, log.events.size()) && first.objects.size() == std::min<std::size_t>(4, log.objects.size()),
          "first rows of log " + std::to_string(seed));
    if (seed % 2 == 0) check(rows_text(ocel_first_rows(log, 1'000)) == rows_text(log), "all rows of log " + std::to_string(seed));
  }
  check(parts_seen > 300, "the random logs have parts: " + std::to_string(parts_seen));
}

#endif

}  // namespace

int main() {
  same_answers_as_before();
#ifndef MINERA_PRINT_PINS
  counts_are_those_of_the_graph();
  previews_are_the_start_of_the_parts();
#endif
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
