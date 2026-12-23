#undef NDEBUG
// Round NB: opening and filtering a big log share more of the work between
// the cores and count what many cases have in common once. The answers are
// those of before.
//
// - Texts are counted in the order they are first met.
// - The footprints of a log come from its distinct paths, each standing for
//   the cases that take it.
// - The attributes' values counted while the log is mined give the answer's
//   own text.
// - The per-case results written by reference in parts name the results the
//   full lists hold, also when the parts find the same ones, in any order.
// - Each case's log skeleton result is the one it has on its own.

#include "minera/analysis_json_traces.hpp"
#include "minera/declare.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"
#include "minera/footprints.hpp"
#include "minera/json_export.hpp"
#include "minera/log_skeleton.hpp"

#include "analysis_json_sections.hpp"
#include "counted_texts.hpp"
#include "footprints_activity_log.hpp"

#include <cstdint>
#include <future>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

namespace {

using namespace minera;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  if (++failures <= 20) std::cerr << "FAIL: " << what << '\n';
}

// A portable generator (the standard distributions differ between libraries).
struct Random {
  std::uint64_t state;
  int operator()(int bound) {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<int>((state >> 33) % static_cast<std::uint64_t>(bound));
  }
};

Event event_of(const std::string& case_id, const std::string& activity, int second) {
  Event event;
  event.case_id = case_id;
  event.case_id_state = FirstClassAttributeState::kPresent;
  event.activity = activity;
  event.activity_state = FirstClassAttributeState::kPresent;
  event.timestamp = std::string("2024-01-01T00:00:") + (second < 10 ? "0" : "") + std::to_string(second) + "Z";
  return event;
}

EventAttribute text_attribute(const std::string& key, const std::string& value) {
  EventAttribute attribute;
  attribute.key = key;
  attribute.value = value;
  return attribute;
}

// Cases of up to `longest` steps out of `steps`, most of them taking a path
// an earlier case took.
EventLog random_log(std::uint64_t seed, std::size_t cases, int steps, int longest, bool attributes) {
  Random random{seed};
  EventLog log;
  std::vector<std::vector<int>> paths;
  for (std::size_t c = 0; c < cases; ++c) {
    std::vector<int> path;
    const bool again = !paths.empty() && random(5) != 0;
    if (again) {
      path = paths[static_cast<std::size_t>(random(static_cast<int>(paths.size())))];
    } else {
      const int length = 1 + random(longest);
      for (int i = 0; i < length; ++i) path.push_back(random(steps));
      if (paths.size() < 200) paths.push_back(path);
    }
    Trace trace;
    trace.case_id = "c" + std::to_string(c);
    if (attributes && random(3) != 0) {
      const int region = random(4);
      trace.attributes.push_back(text_attribute("region", "r" + std::to_string(region)));
    }
    int second = 0;
    for (const int step : path) {
      auto event = event_of(trace.case_id, std::string(1, static_cast<char>('a' + step)), second++);
      if (attributes) {
        const int amount = random(50);
        event.attributes.push_back(text_attribute("amount", std::to_string(amount)));
        // A value of its own for each event.
        event.attributes.push_back(text_attribute("number", std::to_string(c) + "/" + std::to_string(second)));
        if (random(4) == 0) event.attributes.push_back(text_attribute("note", random(2) ? "" : "\"late\""));
      }
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void texts_counted() {
  Random random{5};
  std::vector<std::string> texts;
  for (int i = 0; i < 60000; ++i) {
    const int range = i % 2 ? 40 : 30000;
    texts.push_back(std::to_string(random(range)) + (i % 7 ? "" : "x"));
  }
  detail::CountedTexts counted;
  std::map<std::string, std::uint64_t> expected;
  std::vector<std::string> met;
  for (const auto& text : texts) {
    counted.count(counted.at(text));
    if (++expected[text] == 1) met.push_back(text);
  }
  check(counted.entries().size() == met.size(), "as many texts as there are");
  for (std::size_t i = 0; i < met.size() && i < counted.entries().size(); ++i) {
    check(counted.entries()[i].text == met[i], "text in the order met");
    check(counted.entries()[i].count == expected[met[i]], "count of " + met[i]);
  }
}

void footprints_alike(const Footprint& left, const Footprint& right, const std::string& what) {
  check(left.dfg == right.dfg, what + ": directly-follows counts");
  check(left.sequence == right.sequence && left.parallel == right.parallel, what + ": relations");
  check(left.start_activities == right.start_activities && left.end_activities == right.end_activities,
        what + ": first and last steps");
  check(left.activities == right.activities, what + ": activities");
  check(left.activities_always_happening == right.activities_always_happening, what + ": steps always there");
  check(left.min_trace_length == right.min_trace_length, what + ": shortest case");
}

void footprints_of_distinct_paths() {
  const FootprintsDiscoveryOptions options;
  std::size_t compared = 0;
  for (std::uint64_t seed = 1; seed <= 60; ++seed) {
    const auto log = random_log(seed, seed <= 50 ? 5 + seed * 7 : 25000, 3 + static_cast<int>(seed % 6),
                                1 + static_cast<int>(seed % 9), false);
    const auto what = "log " + std::to_string(seed);
    const auto distinct = prepare_distinct_footprints_log(log, options);
    if (!distinct) continue;
    ++compared;
    std::uint64_t cases = 0;
    for (const auto count : distinct->counts) cases += count;
    check(cases == log.traces.size(), what + ": every case counted");
    const auto whole = prepare_footprints_activity_log(log, options);
    footprints_alike(discover_footprints(whole, options), discover_footprints(*distinct, options), what);
    // The paths of another log as the model: some cases fit, some do not.
    const auto model = discover_footprints(random_log(seed + 1000, 4, 6, 5, false), options);
    for (const bool always : {false, true}) {
      FootprintsTraceExtensiveOptions extensive;
      extensive.enable_act_always_executed = always;
      const auto expected = detail::trace_footprints_fitness(whole, options, model, extensive);
      const auto seen = detail::trace_footprints_fitness(distinct->log, options, model, extensive, &distinct->counts);
      check(seen.perc_fit_traces == expected.perc_fit_traces, what + ": share of fitting cases");
      check(seen.log_fitness == expected.log_fitness, what + ": fitness of the log");
    }
  }
  check(compared == 60, "logs compared: " + std::to_string(compared));

  // Left to the pass over the whole log: an event without an activity, a
  // log of all different paths, another key.
  auto log = random_log(3, 50, 4, 5, false);
  FootprintsDiscoveryOptions other;
  other.activity_attribute = "org:resource";
  check(!prepare_distinct_footprints_log(log, other), "another activity key");
  log.traces[7].events[0].activity.clear();
  log.traces[7].events[0].activity_state = FirstClassAttributeState::kNull;
  check(!prepare_distinct_footprints_log(log, options), "an event without an activity");
  EventLog apart;
  for (int c = 0; c < 3000; ++c) {
    Trace trace;
    trace.case_id = "c" + std::to_string(c);
    trace.events.push_back(event_of(trace.case_id, "step " + std::to_string(c), 0));
    apart.traces.push_back(std::move(trace));
  }
  check(!prepare_distinct_footprints_log(apart, options), "all paths different");
}

struct Mined {
  EventLog log;
  DirectlyFollowsGraph graph;
  LogSkeletonModel skeleton;
  std::vector<LogSkeletonConformance> skeleton_results;
  DeclareModel declare;
  std::vector<DeclareConformance> declare_results;
};

// Mined from its first cases, so the later ones break rules.
Mined mined(EventLog log) {
  Mined out;
  out.graph = discover_directly_follows_graph(log);
  EventLog first;
  first.traces.assign(log.traces.begin(), log.traces.begin() + 30);
  out.skeleton = discover_log_skeleton(first);
  out.skeleton_results = check_log_skeleton_conformance(log, out.skeleton);
  out.declare = discover_declare(first);
  out.declare_results = check_declare_conformance(log, out.declare);
  out.log = std::move(log);
  return out;
}

std::string answer(const Mined& a) {
  return analysis_json("nb", a.log, a.graph, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                       nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                       nullptr, nullptr, nullptr, &a.skeleton, &a.skeleton_results, &a.declare, &a.declare_results);
}

void attribute_lists_ahead() {
  for (std::uint64_t seed = 1; seed <= 8; ++seed) {
    const auto what = "log " + std::to_string(seed);
    const auto a = mined(random_log(seed, seed == 8 ? 12000 : 40 * seed, 5, 6, true));
    const auto expected = answer(a);
    check(expected.find("\"number\"") != std::string::npos, what + ": attributes listed");
    auto text = std::async(std::launch::async, [&] { return detail::analysis_attribute_lists(a.log); });
    {
      const detail::AnalysisAttributeListsAhead ahead(a.log, text);
      check(answer(a) == expected, what + ": answer with the values counted ahead");
      check(answer(a) == expected, what + ": a second answer counts them itself");
    }
    // Those of another log are not taken.
    const auto other = random_log(seed + 50, 40, 5, 6, true);
    auto others = std::async(std::launch::async, [&] { return detail::analysis_attribute_lists(other); });
    {
      const detail::AnalysisAttributeListsAhead ahead(other, others);
      check(answer(a) == expected, what + ": another log's values are left alone");
    }
    check(answer(a) == expected, what + ": answer afterwards");
  }
}

// The text between `from` and the next `to`.
std::string between(const std::string& text, std::size_t at, const std::string& from, const std::string& to) {
  const auto begin = text.find(from, at);
  if (begin == std::string::npos) return {};
  const auto end = text.find(to, begin + from.size());
  return text.substr(begin + from.size(), end - begin - from.size());
}

// A list written by reference, with each case's result put back.
std::vector<std::string> put_back(const std::string& text, const std::string& field) {
  const auto at = text.find("\"" + field + "\": {");
  check(at != std::string::npos, field + " is written by reference");
  if (at == std::string::npos) return {};
  const auto results = between(text, at, "\"results\": [", "], \"of_case\": [");
  std::vector<std::string> distinct;
  const std::string first = "{\"deviations\": ";
  for (std::size_t begin = 0; begin < results.size();) {
    const auto next = results.find(", " + first, begin);
    distinct.push_back(results.substr(begin, next == std::string::npos ? next : next - begin));
    if (next == std::string::npos) break;
    begin = next + 2;
  }
  for (std::size_t k = 0; k < distinct.size(); ++k)
    for (std::size_t j = 0; j < k && k < 200; ++j) check(distinct[j] != distinct[k], field + ": a result twice");
  std::vector<std::string> cases;
  const auto of_case = between(text, at, "\"of_case\": [", "]");
  std::size_t named = 0;
  for (std::size_t begin = 0; begin < of_case.size();) {
    const auto k = static_cast<std::size_t>(std::stoul(of_case.substr(begin)));
    check(k < distinct.size(), field + ": a result that is there");
    // First met first.
    check(k <= named, field + ": results in the order met");
    if (k == named) ++named;
    cases.push_back(k < distinct.size() ? distinct[k].substr(1) : std::string());
    const auto next = of_case.find(", ", begin);
    if (next == std::string::npos) break;
    begin = next + 2;
  }
  return cases;
}

void results_by_reference() {
  // 50,000 cases are written in four parts, 300 in one.
  for (const std::size_t cases : {std::size_t{300}, std::size_t{50000}}) {
    const auto what = std::to_string(cases) + " cases";
    const auto a = mined(random_log(cases + 17, cases, 6, 7, false));
    for (std::size_t t = 0; t < cases; t += 1 + cases / 150) {
      const auto alone = check_log_skeleton_conformance(a.log.traces[t], a.skeleton);
      check(alone.no_dev_total == a.skeleton_results[t].no_dev_total &&
                alone.no_constr_total == a.skeleton_results[t].no_constr_total &&
                alone.dev_fitness == a.skeleton_results[t].dev_fitness &&
                alone.deviations.size() == a.skeleton_results[t].deviations.size(),
            what + ": log skeleton result of case " + std::to_string(t));
    }
    std::vector<std::size_t> reversed(cases);
    for (std::size_t t = 0; t < cases; ++t) reversed[t] = cases - 1 - t;
    for (const bool turned : {false, true}) {
      const AnalysisConstraintCaseOrder order(turned ? &reversed : nullptr);
      const CompactAnalysisLists compact;
      const auto full = answer(a);
      std::string by_reference;
      {
        const CaseResultsByReference scope;
        by_reference = answer(a);
      }
      check(by_reference.size() < full.size() || cases < 1000, what + ": the shorter answer");
      check((by_reference.find("\"order\": [") != std::string::npos) == turned, what + ": the order where it differs");
      for (const std::string field : {"log_skeleton_conformance", "declare_conformance"}) {
        const auto results = put_back(by_reference, field);
        check(results.size() == cases, what + ": " + field + " of every case");
        std::string expected = "\"" + field + "\": [";
        for (std::size_t n = 0; n < results.size(); ++n) {
          const auto t = turned ? reversed[n] : n;
          if (n) expected += ", ";
          expected += field == "declare_conformance" ? "{\"trace_index\": " + std::to_string(t) + ", " : "{";
          expected += "\"case_id\": \"c" + std::to_string(t) + "\", " + results[n];
        }
        expected += "]";
        check(full.find(expected) != std::string::npos, what + ": " + field + " as the full list has them");
      }
    }
  }
}

}  // namespace

int main() {
  texts_counted();
  footprints_of_distinct_paths();
  attribute_lists_ahead();
  results_by_reference();
  if (failures) {
    std::cerr << failures << " checks failed\n";
    return 1;
  }
  std::cout << "round NB: ok\n";
  return 0;
}
