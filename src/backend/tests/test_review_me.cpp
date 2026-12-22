// Round ME: the end of a big open on more cores, the same answer.
//
// - analysis_json writes the models' conformance and Declare's sections on
//   threads of their own (detail::AnalysisJsonSectionsBeside(0): always)
//   and splices them in place: the bytes are those of one pass (kNever) on
//   60 random logs with three miners' conformance (one model left
//   uncomputed, some with alignments), the log skeleton and Declare, under
//   eight combinations of omitted traces, compact lists, case results by
//   reference and the two case orders, also written to streams set to
//   fixed and scientific notation.
// - detail::trace_footprints_fitness (the traces in parts on threads) gives
//   fp_fitness(discover_trace_footprints, check_footprints_trace_extensive)
//   bit for bit, and the same first error, on random logs and a 9,000-trace
//   one, for two models and both always-executed settings.
// - check_declare_conformance on a 9,000-trace log (parts on threads) gives
//   each trace's own check, and the first trace's error.
// - np.unique's groups of an all-text case column (counted by distinct text
//   now) match the groups read through Python scalars, on many rows.
// - Pinned (made with -DME_PRINT_PINS against the round before's
//   libminera_core.a): per random log (labels as text, some as numbers,
//   some empty, some missing) the typed Declare log, Declare's model and
//   conformance, the footprints' activity log and case ids under two
//   selectors, the trace footprints fitness and the whole analysis_json
//   with conformance, the log skeleton and Declare in two shapes.

#include "minera/alpha_miner.hpp"
#include "minera/analysis_json_traces.hpp"
#include "minera/conformance.hpp"
#include "minera/declare.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/footprints.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/json_export.hpp"
#include "minera/log_skeleton.hpp"
#include "minera/petri_net.hpp"
#include "minera/xes_event_log_importer.hpp"

#include "../footprints_activity_log.hpp"
#include "../tools/frame_case_groups.hpp"
#ifndef ME_PRINT_PINS
#include "../analysis_json_sections.hpp"
#endif

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <iomanip>
#include <iostream>
#include <optional>
#include <random>
#include <sstream>
#include <string>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

std::uint64_t fnv1a(const std::string& text) {
  std::uint64_t hash = 1469598103934665603ull;
  for (const unsigned char c : text) {
    hash ^= c;
    hash *= 1099511628211ull;
  }
  return hash;
}

std::string two_digits(unsigned value) {
  return (value < 10 ? "0" : "") + std::to_string(value);
}

// A double as glibc writes "%a" ("0x1.8p+1", "0x1p+0", "-nan"), which the pins
// were made with: MSVC writes all 13 hex digits ("0x1.8000000000000p+1") and
// NaN as "-nan(ind)", so the trailing zeros and the brackets go.
std::string number(double value) {
  char text[64];
  std::snprintf(text, sizeof text, "%a", value);
  std::string out(text);
  if (const auto bracket = out.find('('); bracket != std::string::npos) out.erase(bracket);
  const auto exponent = out.find('p'), dot = out.find('.');
  if (exponent != std::string::npos && dot != std::string::npos && dot < exponent) {
    auto end = exponent;
    while (end > dot + 1 && out[end - 1] == '0') --end;
    if (end == dot + 1) end = dot;
    out.erase(end, exponent - end);
  }
  return out;
}

enum class Labels { kText, kNumbers, kEmpty, kMissing };

// A random log read from XES: traces share prefixes, some have a region,
// events a resource. `labels` writes a few labels as numbers, as empty text
// or not at all. `missing_at` drops the label of those traces' first event.
minera::EventLog random_log(std::uint64_t seed, Labels labels, std::uint32_t traces = 0,
                            const std::vector<std::size_t>& missing_at = {}) {
  Lcg rng{seed * 7919 + 31};
  const auto alphabet = 2 + rng.next(7);
  const auto count = traces ? traces : 1 + rng.next(40);
  const auto longest = 1 + rng.next(9);
  std::vector<std::vector<std::string>> all;
  for (std::uint32_t t = 0; t < count; ++t) {
    std::vector<std::string> trace;
    const auto length = 1 + rng.next(longest);
    if (!all.empty() && rng.next(2)) {
      const auto& base = all[rng.next(static_cast<std::uint32_t>(std::min<std::size_t>(all.size(), 50)))];
      trace.assign(base.begin(), base.begin() + rng.next(static_cast<std::uint32_t>(base.size()) + 1));
    }
    while (trace.size() < length) trace.push_back(std::string(1, static_cast<char>('a' + rng.next(alphabet))));
    all.push_back(std::move(trace));
  }
  std::ostringstream xes;
  xes << "<?xml version=\"1.0\"?><log>";
  unsigned second = 0;
  for (std::size_t t = 0; t < all.size(); ++t) {
    xes << "<trace><string key=\"concept:name\" value=\"c" << t << "\"/>";
    if (rng.next(3) == 0) xes << "<string key=\"region\" value=\"r" << rng.next(3) << "\"/>";
    for (std::size_t e = 0; e < all[t].size(); ++e) {
      const auto& activity = all[t][e];
      ++second;
      xes << "<event>";
      const auto odd = rng.next(12);
      const bool missing = std::find(missing_at.begin(), missing_at.end(), t) != missing_at.end() && e == 0;
      if (missing || (labels == Labels::kMissing && odd == 0)) {
      } else if (labels == Labels::kNumbers && odd == 0) {
        xes << "<int key=\"concept:name\" value=\"" << (activity[0] - 'a') << "\"/>";
      } else if (labels == Labels::kEmpty && odd == 0) {
        xes << "<string key=\"concept:name\" value=\"\"/>";
      } else {
        xes << "<string key=\"concept:name\" value=\"" << activity << "\"/>";
      }
      if (rng.next(2)) xes << "<string key=\"org:resource\" value=\"u" << rng.next(4) << "\"/>";
      xes << "<date key=\"time:timestamp\" value=\"2020-01-" << two_digits(1 + second / 86400 % 28) << 'T'
          << two_digits(second / 3600 % 24) << ':' << two_digits(second / 60 % 60) << ':'
          << two_digits(second % 60) << ".000+00:00\"/></event>";
    }
    xes << "</trace>";
  }
  xes << "</log>";
  std::istringstream in(xes.str());
  return minera::import_xes_event_log(in, minera::XesImportOptions{});
}

template <typename F>
std::string or_error(const F& make) {
  try {
    return make();
  } catch (const std::exception& error) {
    return std::string("error ") + error.what();
  }
}

std::vector<std::pair<std::string, minera::PetriNet>> mined_nets(const minera::EventLog& log) {
  std::vector<std::pair<std::string, minera::PetriNet>> nets;
  try { nets.emplace_back("inductive", minera::to_petri_net(minera::discover_process_tree(log))); } catch (const std::exception&) {}
  try { nets.emplace_back("alpha", minera::discover_petri_net(log)); } catch (const std::exception&) {}
  try {
    nets.emplace_back("heuristic", minera::to_petri_net(minera::discover_heuristics_net(log)));
  } catch (const std::exception&) {}
  return nets;
}

std::string dump(const minera::DeclareModel& model) {
  std::string out;
  for (const auto& [family, rules] : model.rules) {
    out += family + ':';
    for (const auto& rule : rules)
      out += rule.first + '>' + rule.second + (rule.binary ? "b" : "u") + std::to_string(rule.support) + '/' +
             std::to_string(rule.confidence) + ',';
    out += '\n';
  }
  return out;
}

std::string dump(const minera::DeclareConformance& result) {
  std::string out;
  for (const auto& deviation : result.deviations)
    out += deviation.template_name + '(' + deviation.first + ',' + deviation.second + (deviation.binary ? "b" : "u") +
           ')';
  return out + ' ' + std::to_string(result.no_constr_total) + ' ' + std::to_string(result.no_dev_total) + ' ' +
         number(result.dev_fitness) + (result.is_fit ? " fit" : " unfit");
}

std::string dump(const std::vector<minera::DeclareConformance>& results) {
  std::string out;
  for (const auto& result : results) out += dump(result) + '\n';
  return out;
}

std::string dump(const minera::EventLog& log) {
  std::string out;
  for (const auto& trace : log.traces) {
    out += trace.case_id + ':';
    for (const auto& event : trace.events)
      out += event.activity + '/' + std::to_string(static_cast<int>(event.activity_state)) + '/' +
             std::string(event.activity_source_key.str()) + (event.has_activity() ? "+" : "-") + ',';
    out += '\n';
  }
  return out;
}

// What fp_fitness reports of the traces one by one, as before the round.
std::string footprints_fitness_text(const minera::EventLog& log, const minera::FootprintsDiscoveryOptions& options,
                                    const minera::Footprint& model,
                                    const minera::FootprintsTraceExtensiveOptions& trace_options) {
  return or_error([&] {
    const auto traces = minera::discover_trace_footprints(log, options);
    const auto results = minera::check_footprints_trace_extensive(traces, model, trace_options);
    const auto fitness = minera::fp_fitness(traces, model, results);
    return number(fitness.perc_fit_traces) + ' ' + number(fitness.log_fitness);
  });
}

#ifndef ME_PRINT_PINS
std::string footprints_fitness_in_parts(const minera::EventLog& log, const minera::FootprintsDiscoveryOptions& options,
                                        const minera::Footprint& model,
                                        const minera::FootprintsTraceExtensiveOptions& trace_options) {
  return or_error([&] {
    const auto fitness = minera::detail::trace_footprints_fitness(log, options, model, trace_options);
    return number(fitness.perc_fit_traces) + ' ' + number(fitness.log_fitness);
  });
}
#endif

// Everything one random log's answer is made of.
struct Analysis {
  minera::EventLog log;
  minera::DirectlyFollowsGraph graph;
  std::vector<minera::ModelConformance> conformance;
  std::optional<minera::LogSkeletonModel> skeleton;
  std::vector<minera::LogSkeletonConformance> skeleton_conformance;
  std::optional<minera::DeclareModel> declare;
  std::vector<minera::DeclareConformance> declare_conformance;
};

Analysis analysis_of(minera::EventLog log, bool alignments) {
  Analysis out;
  out.graph = minera::discover_directly_follows_graph(log);
  for (auto& [name, net] : mined_nets(log)) {
    minera::ModelConformance model;
    model.miner = name;
    try {
      model.token_replay = minera::check_conformance(log, net);
      model.footprints = minera::check_footprints(log, net);
      if (alignments && name == "inductive") model.alignments = minera::check_alignment(log, net);
    } catch (const std::exception& error) {
      model.computed = false;
      model.error = error.what();
    }
    out.conformance.push_back(std::move(model));
  }
  minera::ModelConformance uncomputed;
  uncomputed.miner = "powl";
  uncomputed.computed = false;
  uncomputed.error = "not computed";
  out.conformance.push_back(std::move(uncomputed));
  try {
    out.skeleton = minera::discover_log_skeleton(log);
    out.skeleton_conformance = minera::check_log_skeleton_conformance(log, *out.skeleton);
  } catch (const std::exception&) {
    out.skeleton.reset();
  }
  try {
    out.declare = minera::discover_declare(log);
    out.declare_conformance = minera::check_declare_conformance(log, *out.declare);
  } catch (const std::exception&) {
    out.declare.reset();
  }
  out.log = std::move(log);
  return out;
}

std::string answer(const Analysis& a) {
  return minera::analysis_json("me", a.log, a.graph, nullptr, nullptr, nullptr, &a.conformance, nullptr, nullptr,
                               nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                               nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                               a.skeleton ? &*a.skeleton : nullptr, a.skeleton ? &a.skeleton_conformance : nullptr,
                               a.declare ? &*a.declare : nullptr, a.declare ? &a.declare_conformance : nullptr);
}

void write_answer(std::ostream& out, const Analysis& a) {
  minera::write_analysis_json(out, "me", a.log, a.graph, nullptr, nullptr, nullptr, &a.conformance, nullptr, nullptr,
                              nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                              nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
                              a.skeleton ? &*a.skeleton : nullptr, a.skeleton ? &a.skeleton_conformance : nullptr,
                              a.declare ? &*a.declare : nullptr, a.declare ? &a.declare_conformance : nullptr);
}

Labels labels_of(std::uint64_t seed) { return static_cast<Labels>(seed % 4); }

// The pinned values of one random log, hashed together.
std::uint64_t pinned_hash(std::uint64_t seed) {
  const auto log = random_log(seed, labels_of(seed));
  std::string all;
  all += or_error([&] {
    const auto typed = minera::discover_declare_typed_log(log);
    if (!typed) return std::string("text");
    return dump(typed->model) + dump(typed->conformance.results) + typed->conformance.error + typed->playout_error;
  });
  all += or_error([&] {
    const auto model = minera::discover_declare(log);
    return dump(model) + dump(minera::check_declare_conformance(log, model));
  });
  for (const char* selector : {"case:concept:name", "case:region"}) {
    all += or_error([&] {
      std::string out;
      for (const auto& id : minera::resolve_footprints_case_ids(log, selector)) out += id + ',';
      return out;
    });
  }
  const minera::FootprintsDiscoveryOptions options;
  all += or_error([&] { return dump(minera::prepare_footprints_activity_log(log, options)); });
  for (const auto& [name, net] : mined_nets(log)) {
    try {
      const auto footprint = minera::discover_footprints(net);
      minera::FootprintsTraceExtensiveOptions trace_options;
      all += footprints_fitness_text(log, options, footprint, trace_options);
      all += or_error([&] {
        return footprints_fitness_text(minera::prepare_footprints_activity_log(log, options), options, footprint,
                                       trace_options);
      });
    } catch (const std::exception& error) {
      all += error.what();
    }
  }
  const auto analysis = analysis_of(log, seed % 5 == 0);
  all += answer(analysis);
  {
    const minera::OmitAnalysisTraces omit;
    const minera::CompactAnalysisLists compact;
    const minera::CaseResultsByReference by_reference;
    all += answer(analysis);
  }
  return fnv1a(all);
}

// Round MP: the last answer of three of the logs writes its lists of 64 and
// more rows by columns, so their pins are new; without it all 40 held.
const std::uint64_t kPins[40] = {
#ifndef ME_PRINT_PINS
#include "test_review_me_pins.inc"
#endif
};

void pinned_values_unchanged() {
  for (std::uint64_t seed = 0; seed < 40; ++seed) {
    const auto hash = pinned_hash(seed);
#ifdef ME_PRINT_PINS
    std::printf("  0x%016llxull,\n", static_cast<unsigned long long>(hash));
#else
    check(hash == kPins[seed], "pinned values of random log " + std::to_string(seed));
#endif
  }
}

#ifndef ME_PRINT_PINS
// One answer written in one pass and with its sections beside.
void answers_alike(const Analysis& analysis, const std::string& what) {
  const auto both = [&](const std::function<std::string()>& make) {
    std::string inline_text, beside_text;
    {
      const minera::detail::AnalysisJsonSectionsBeside never(minera::detail::AnalysisJsonSectionsBeside::kNever);
      inline_text = make();
    }
    {
      const minera::detail::AnalysisJsonSectionsBeside always(0);
      beside_text = make();
    }
    return std::make_pair(inline_text, beside_text);
  };
  std::vector<std::size_t> reversed(analysis.log.traces.size()), rotated(analysis.log.traces.size());
  for (std::size_t t = 0; t < reversed.size(); ++t) {
    reversed[t] = reversed.size() - 1 - t;
    rotated[t] = (t + 1) % rotated.size();
  }
  for (int setting = 0; setting < 8; ++setting) {
    const minera::OmitAnalysisTraces omit((setting & 1) != 0);
    const minera::CompactAnalysisLists compact((setting & 2) != 0);
    const minera::CaseResultsByReference by_reference((setting & 2) != 0 && (setting & 4) != 0);
    const minera::AnalysisConstraintCaseOrder constraint_order(setting == 5 ? &reversed : nullptr);
    const minera::AnalysisDeclareCaseOrder declare_order(setting == 4 || setting == 5 ? &rotated : nullptr);
    const auto [one_pass, beside] = both([&] { return answer(analysis); });
    check(one_pass == beside, what + " answer, setting " + std::to_string(setting));
    check(one_pass.find("\"conformance\"") != std::string::npos, what + " has conformance");
  }
  // Streams of other notations: the spliced sections are written as the
  // stream would write them in place.
  const auto streamed = [&](int notation) {
    std::ostringstream out;
    if (notation == 1) out << std::fixed << std::setprecision(3);
    if (notation == 2) out << std::scientific << std::setprecision(12) << std::setw(9) << std::setfill('#');
    write_answer(out, analysis);
    return out.str();
  };
  for (int notation = 0; notation < 3; ++notation) {
    const auto [one_pass, beside] = both([&] { return streamed(notation); });
    check(one_pass == beside, what + " streamed answer, notation " + std::to_string(notation));
  }
}

void answer_sections_beside() {
  std::size_t declare = 0, alignments = 0;
  for (std::uint64_t seed = 0; seed < 60; ++seed) {
    auto analysis = analysis_of(random_log(seed + 100, seed % 3 == 1 ? Labels::kNumbers : Labels::kText),
                                seed % 6 == 0);
    if (analysis.declare) ++declare;
    if (!analysis.conformance.empty() && analysis.conformance.front().alignments) ++alignments;
    answers_alike(analysis, "random log " + std::to_string(seed));
  }
  check(declare > 30, "Declare answers checked");
  check(alignments > 3, "answers with alignments checked");
  // A log of 9,000 traces.
  answers_alike(analysis_of(random_log(7, Labels::kText, 9000), false), "9,000 traces");
}

void footprints_fitness_alike(const minera::EventLog& log, const std::string& what, std::size_t& compared) {
  const minera::FootprintsDiscoveryOptions options;
  std::optional<minera::EventLog> projected;
  try {
    projected = minera::prepare_footprints_activity_log(log, options);
  } catch (const std::exception&) {
  }
  std::vector<minera::Footprint> models;
  for (const auto& [name, net] : mined_nets(projected ? *projected : log)) {
    try {
      models.push_back(minera::discover_footprints(net));
    } catch (const std::exception&) {
    }
  }
  try {
    models.push_back(minera::discover_footprints(minera::discover_process_tree(log)));
  } catch (const std::exception&) {
  }
  for (const auto& model : models)
    for (const bool always : {true, false}) {
      minera::FootprintsTraceExtensiveOptions trace_options;
      trace_options.enable_act_always_executed = always;
      for (const auto* input : {&log, projected ? &*projected : &log}) {
        const auto expected = footprints_fitness_text(*input, options, model, trace_options);
        const auto got = footprints_fitness_in_parts(*input, options, model, trace_options);
        check(expected == got, what + ": " + expected + " vs " + got);
        ++compared;
      }
    }
}

void footprints_fitness_in_parts_alike() {
  std::size_t compared = 0;
  for (std::uint64_t seed = 0; seed < 80; ++seed)
    footprints_fitness_alike(random_log(seed + 300, labels_of(seed)), "random log " + std::to_string(seed),
                             compared);
  footprints_fitness_alike(random_log(9, Labels::kText, 9000), "9,000 traces", compared);
  footprints_fitness_alike(random_log(10, Labels::kText, 9000, {8500, 2100, 6100}), "9,000 traces, labels missing",
                           compared);
  footprints_fitness_alike(minera::EventLog{}, "empty log", compared);
  check(compared > 400, "footprints fitness compared");
}

void declare_in_parts() {
  const auto log = random_log(11, Labels::kText, 9000);
  // Another log's rules, which some traces break.
  const auto model = minera::discover_declare(random_log(12, Labels::kText, 300));
  const auto whole = minera::check_declare_conformance(log, model);
  check(whole.size() == log.traces.size(), "a result per trace");
  bool same = whole.size() == log.traces.size();
  for (std::size_t t = 0; same && t < log.traces.size(); ++t)
    same = dump(whole[t]) == dump(minera::check_declare_conformance(log.traces[t], model));
  check(same, "Declare results in parts are each trace's own");
  std::size_t unfit = 0;
  for (const auto& result : whole) unfit += !result.is_fit;
  check(unfit > 100, "some traces deviate: " + std::to_string(unfit));

  // Traces 7,000 and 3,000 lack a label: the error of the first.
  const auto gapped = random_log(11, Labels::kText, 9000, {7000, 3000});
  const auto error = or_error([&] { return dump(minera::check_declare_conformance(gapped, model)); });
  const auto first = or_error([&] { return dump(minera::check_declare_conformance(gapped.traces[3000], model)); });
  check(error.rfind("error ", 0) == 0 && error == first, "Declare raises the first trace's error: " + error);
  minera::DeclareConformanceOptions options;
  options.activity_key = "org:resource";
  const auto resource_error = or_error([&] { return dump(minera::check_declare_conformance(log, model, options)); });
  check(resource_error.find("org:resource") != std::string::npos, "an event without a resource: " + resource_error);
}

void text_case_groups_counted() {
  std::mt19937 random(5);
  for (int round = 0; round < 40; ++round) {
    minera::EventTable table;
    table.columns = {"case:concept:name", "concept:name"};
    const int distinct = 1 + static_cast<int>(random() % 300);
    const int rows = 1 + static_cast<int>(random() % 5000);
    const bool runs = round % 2 == 0;
    for (int r = 0; r < rows; ++r) {
      const int id = runs ? r * distinct / rows : static_cast<int>(random() % distinct);
      minera::EventTable::Row row(2);
      row[0] = minera::EventAttribute{"case:concept:name", "case " + std::to_string(id),
                                      minera::AttributeKind::kString};
      row[1] = minera::EventAttribute{"concept:name", "a", minera::AttributeKind::kString};
      table.rows.push_back(std::move(row));
    }
    const auto text = frame_case_groups_detail::np_unique_text_groups(table, 0);
    const auto scalar = frame_case_groups_detail::np_unique_scalar_groups(table, 0, "case:concept:name");
    check(text && *text == scalar, "text case groups, round " + std::to_string(round));
  }
}
#endif

}  // namespace

int main() {
  pinned_values_unchanged();
#ifndef ME_PRINT_PINS
  answer_sections_beside();
  footprints_fitness_in_parts_alike();
  declare_in_parts();
  text_case_groups_counted();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review ME tests passed\n";
#endif
  return 0;
}
