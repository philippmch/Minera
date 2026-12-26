// Keep assertions live even in NDEBUG (Release) builds: this file *is* the
// test, so its asserts must never compile away. Must precede <cassert>.
#undef NDEBUG

#include "../exact_mean.hpp"
#include "../exact_stdev.hpp"
#include "../performance_arithmetic.hpp"
#include "minera/alpha_miner.hpp"
#include "minera/attribute_statistics.hpp"
#include "minera/bpmn.hpp"
#include "minera/cancellation.hpp"
#include "minera/conformance.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/declare.hpp"
#include "minera/decision_mining.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/dfg_alignment.hpp"
#include "minera/dfg_variants.hpp"
#include "minera/edit_distance_alignment.hpp"
#include "minera/eventually_follows.hpp"
#include "minera/footprints.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/ilp_miner.hpp"
#include "minera/genetic_miner.hpp"
#include "minera/organizational_mining.hpp"
#include "minera/trace_variant_query.hpp"
#include "minera/pripel.hpp"
#include "minera/json_export.hpp"
#include "minera/log_filter.hpp"
#include "minera/log_conversion.hpp"
#include "minera/log_skeleton.hpp"
#include "minera/model_decoration.hpp"
#include "minera/petri_net.hpp"
#include "minera/performance_spectrum.hpp"
#include "minera/playout.hpp"
#include "minera/pnml.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/powl.hpp"
#include "minera/powl_discovery.hpp"
#include "minera/ptml.hpp"
#include "minera/process_tree.hpp"
#include "minera/process_tree_alignment.hpp"
#include "minera/timestamp.hpp"
#include "minera/temporal_profile.hpp"
#include "minera/temporal_profile_json.hpp"
#include "minera/transition_system.hpp"
#include "minera/minimum_self_distance.hpp"
#include "minera/xes_event_log_importer.hpp"
#include "minera/xes_export.hpp"

#include <cstdio>
#include <algorithm>
#include <array>
#include <bit>
#include <cassert>
#include <cstdint>
#include <cmath>
#include <exception>
#include <filesystem>
#include "minera/case_relations.hpp"
#include <fstream>
#include <initializer_list>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <iostream>
#include <sstream>
#include <string>
#include <type_traits>
#include <utility>
#include <vector>

#include "../tools/mine_stage_names.hpp"

namespace {

std::uint64_t exact_mean_bits(double value) {
  return std::bit_cast<std::uint64_t>(value);
}

std::uint64_t exact_stdev_bits(double value) {
  return std::bit_cast<std::uint64_t>(value);
}

void exact_mean_matches_python_statistics_goldens() {
  // Expected bits were generated with the public Python 3 stdlib call
  // statistics.mean, then frozen here so this native test has no runtime
  // dependency on Python.  The generated matrix exercises every subset of a
  // small signed basis and adds a deterministic cancellation term to every
  // even subset.
  const std::array<double, 4> basis = {1.0, -2.0, 4.0, -8.0};
  const std::array<std::uint64_t, 15> matrix_expected = {
      0x3ff0000000000000, 0xc008000000000000, 0xbfe0000000000000,
      0x3ff8000000000000, 0x4004000000000000, 0xbfe5555555555555,
      0x3ff0000000000000, 0xc012000000000000, 0xc00c000000000000,
      0xc012aaaaaaaaaaab, 0xc008000000000000, 0xbffaaaaaaaaaaaab,
      0xbff0000000000000, 0xc004000000000000, 0xbff4000000000000};
  for (std::size_t mask = 1; mask <= basis.size() * 3 + 3; ++mask) {
    std::vector<double> values;
    for (std::size_t index = 0; index < basis.size(); ++index) {
      if ((mask & (std::size_t{1} << index)) != 0)
        values.push_back(basis[index]);
    }
    if ((mask & 1u) == 0) values.push_back(-basis[mask % basis.size()]);
    assert(exact_mean_bits(minera::detail::exact_mean(values)) ==
           matrix_expected[mask - 1]);
  }

  const double max_finite = std::numeric_limits<double>::max();
  const double min_subnormal = std::numeric_limits<double>::denorm_min();
  struct Golden {
    std::vector<double> values;
    std::uint64_t expected_bits;
  };
  const std::vector<Golden> focused = {
      {{}, 0x0000000000000000},
      {{0.123456, 0.234567, 0.345678}, 0x3fce064a9cdc4439},
      {{1.0, 2.0, 2.0}, 0x3ffaaaaaaaaaaaab},
      {{1.0, std::nextafter(1.0, 2.0)}, 0x3ff0000000000000},
      {{std::nextafter(1.0, 2.0),
        std::nextafter(std::nextafter(1.0, 2.0), 2.0)},
       0x3ff0000000000002},
      {{std::nextafter(std::numeric_limits<double>::min(), 0.0),
        std::numeric_limits<double>::min()}, 0x0010000000000000},
      {{max_finite, max_finite, -max_finite}, 0x7fd5555555555555},
      {{1e308, -1e308, 3.0}, 0x3ff0000000000000},
      {{-1.0, -2.0, 4.0}, 0x3fd5555555555555},
      {{min_subnormal, 0.0}, 0x0000000000000000},
      {{-min_subnormal, 0.0}, 0x8000000000000000},
      {{min_subnormal, min_subnormal, 0.0}, 0x0000000000000001},
      {{min_subnormal, 0.0, 0.0}, 0x0000000000000000},
      {{max_finite, -max_finite, min_subnormal},
       0x0000000000000000},
      {{std::ldexp(1.0, 1000), std::ldexp(1.0, 999),
        -std::ldexp(1.0, 998), std::ldexp(1.0, 998)},
       0x7e58000000000000},
      {{-max_finite, -max_finite, max_finite}, 0xffd5555555555555}};
  for (const auto& golden : focused) {
    assert(exact_mean_bits(minera::detail::exact_mean(golden.values)) ==
           golden.expected_bits);
  }

  const auto positive_infinity = std::numeric_limits<double>::infinity();
  const auto negative_infinity = -positive_infinity;
  assert(std::isinf(minera::detail::exact_mean({positive_infinity, 1.0})) &&
         minera::detail::exact_mean({positive_infinity, 1.0}) > 0.0);
  assert(std::isinf(minera::detail::exact_mean({negative_infinity, 1.0})) &&
         minera::detail::exact_mean({negative_infinity, 1.0}) < 0.0);
  assert(std::isnan(minera::detail::exact_mean(
      {positive_infinity, negative_infinity})));
  assert(std::isnan(minera::detail::exact_mean(
      {std::numeric_limits<double>::quiet_NaN(), 1.0})));
}

void exact_stdev_matches_python_statistics_goldens() {
  const double min_subnormal = std::numeric_limits<double>::denorm_min();
  const double max_finite = std::numeric_limits<double>::max();
  const std::vector<std::pair<std::vector<double>, std::uint64_t>> goldens = {
      {{}, 0x0000000000000000},
      {{1.0}, 0x0000000000000000},
      {{0.123456, 0.234567, 0.345678}, 0x3fbc71c53f39d1b3},
      {{1000000000000001.0 / 1e6, 1000000000000002.0 / 1e6},
       0x3ea974b2334f2346},
      {{1000000000000001.0 / 1e6, 1000000000000002.0 / 1e6,
        1000000000000003.0 / 1e6},
       0x3eb10282531bc6ad},
      {{max_finite, 0.0}, 0x7fe6a09e667f3bcc},
      {{1e308, -1e308, 3.0}, 0x7fe1ccf385ebc8a0},
      {{min_subnormal, 0.0}, 0x0000000000000001},
      {{0.0, 0.0, 0.0, min_subnormal}, 0x0000000000000000},
      {{0.0, 0.0, 0.0, 3.0 * min_subnormal}, 0x0000000000000002},
      {{0.0, 0.0, 0.0, 5.0 * min_subnormal}, 0x0000000000000002},
      {{-std::ldexp(1.0, -53), -std::ldexp(1.0, -53),
        -std::ldexp(1.0, -53), 1.0},
       0x3fe0000000000000},
      {{-std::ldexp(1.0, -53), -std::ldexp(1.0, -53),
        -std::ldexp(1.0, -53), std::nextafter(1.0, 2.0)},
       0x3fe0000000000002},
  };
  for (const auto& [values, expected_bits] : goldens)
    assert(exact_stdev_bits(minera::detail::exact_stdev(values)) ==
           expected_bits);

  assert(std::isnan(minera::detail::exact_stdev(
      {std::numeric_limits<double>::quiet_NaN(), 1.0})));
  assert(std::isnan(minera::detail::exact_stdev(
      {std::numeric_limits<double>::infinity(), 1.0})));
}

void process_tree_alignment_json_carries_failure_and_moves() {
  minera::ProcessTreeAlignmentResult result;
  result.variant = minera::ProcessTreeAlignmentVariant::kMilp;
  result.computed = false;
  result.completed = false;
  result.exhausted = true;
  result.diagnostics.message = std::string("quote \"") + " and slash " +
                              std::string(1, '\\');
  minera::ProcessTreeTraceAlignment trace;
  trace.trace = {"a"};
  trace.completed = true;
  trace.timed_out = false;
  trace.moves.push_back({minera::ProcessTreeAlignmentMoveType::kSynchronous,
                         "a", "a", "a"});
  trace.moves.push_back({minera::ProcessTreeAlignmentMoveType::kLog,
                         "x", "", "x"});
  trace.moves.push_back({minera::ProcessTreeAlignmentMoveType::kModel,
                         "", "b", "b"});
  result.traces.push_back(std::move(trace));
  const auto json = minera::process_tree_alignment_json(result);
  assert(json.find("\"family\": \"PROCESS_TREE\"") != std::string::npos);
  assert(json.find("\"variant\": \"MILP\"") != std::string::npos);
  assert(json.find("\"trace\": [\"a\"]") != std::string::npos);
  assert(json.find("\"timed_out\": false") != std::string::npos);
  assert(json.find("\"type\": \"sync\"") != std::string::npos);
  assert(json.find("\"type\": \"log\"") != std::string::npos);
  assert(json.find("\"type\": \"model\"") != std::string::npos);
  assert(json.find("quote \\\" and slash") != std::string::npos);
}

minera::EventLog temporal_log(std::initializer_list<std::vector<std::string>> rows) {
  minera::EventLog log;
  std::size_t case_no = 0;
  for (const auto& row : rows) {
    minera::Trace trace;
    trace.case_id = std::to_string(case_no++);
    for (std::size_t i = 0; i < row.size(); ++i) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = i == 0 ? "A" : (i == 1 ? "B" : "C");
      event.timestamp = row[i];
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void temporal_profile_json_retains_native_moments_and_unrestricted_labels() {
  const auto json = R"([["a:b,c->quote\"\u2603\uD83D\uDE80","end",0.12345678901234567,1.0000000000000002]])";
  const auto profile = minera::parse_temporal_profile_json(json);
  assert(profile.entries.size() == 1);
  assert(profile.entries[0].source == "a:b,c->quote\"\xE2\x98\x83\xF0\x9F\x9A\x80");
  const auto decoded = minera::parse_temporal_profile_json(
      minera::temporal_profile_json(profile));
  assert(decoded.entries[0].source == profile.entries[0].source);
  assert(decoded.entries[0].target == profile.entries[0].target);
  assert(decoded.entries[0].mean_seconds == profile.entries[0].mean_seconds);
  assert(decoded.entries[0].standard_deviation_seconds ==
         profile.entries[0].standard_deviation_seconds);
  assert(minera::parse_temporal_profile_json("[]").entries.empty());
  for (const auto invalid : {"{}", "[[1,\"b\",1,2]]", "[[\"a\",\"b\",true,2]]",
       "[[\"a\",\"b\",01,2]]", "[[\"a\",\"b\",+1,2]]", "[[\"a\",\"b\",1.,2]]",
       "[[\"a\",\"b\",-1,2]]", "[[\"a\",\"b\",1,1e400]]",
       "[[\"a\",\"b\",1,2,3]]", "[[\"a\",\"b\",1,2]] trailing",
       "[[\"\\ud800\",\"b\",1,2]]"}) {
    bool rejected = false;
    try { (void)minera::parse_temporal_profile_json(invalid); }
    catch (const std::invalid_argument&) { rejected = true; }
    assert(rejected);
  }
}

void temporal_profile_discovers_all_pairs_and_stats() {
  const auto log = temporal_log({{"2026-01-01T00:00:00", "2026-01-01T00:00:10",
                                  "2026-01-01T00:00:30"},
                                 {"2026-01-01T00:00:00", "2026-01-01T00:00:20",
                                  "2026-01-01T00:00:40"}});
  const auto profile = minera::discover_temporal_profile(log);
  const auto* ac = profile.find("A", "C");
  assert(ac != nullptr && ac->count == 2 && ac->mean_seconds == 35.0);
  assert(std::abs(ac->standard_deviation_seconds -
                  std::sqrt(50.0)) < 1e-9);
  assert(profile.find("A", "B") != nullptr);
  assert(profile.find("B", "C") != nullptr);

  const auto graph = minera::discover_directly_follows_graph(log);
  const auto without_profile = minera::analysis_json("temporal", log, graph);
  assert(without_profile.find("\"temporal_profile\"") == std::string::npos);
  const auto json = minera::analysis_json("temporal", log, graph, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, &profile);
  assert(json.find("\"temporal_profile\": [") != std::string::npos);
  assert(json.find(
             "{\"source\": 0, \"target\": 2, \"count\": 2, \"mean_seconds\": 35") !=
         std::string::npos);
  const auto deviation_begin = json.find("\"standard_deviation_seconds\": ",
      json.find("{\"source\": 0, \"target\": 2,"));
  assert(deviation_begin != std::string::npos);
  assert(std::stod(json.substr(deviation_begin + 30)) ==
         ac->standard_deviation_seconds);
  const auto ab_position = json.find("{\"source\": 0, \"target\": 1,");
  const auto ac_position = json.find("{\"source\": 0, \"target\": 2,");
  assert(ab_position < ac_position);

  const auto expect_profile_rejected =
      [&](const minera::TemporalProfile& invalid) {
        std::ostringstream partial;
        bool threw = false;
        try {
          minera::write_analysis_json(
              partial, "temporal", log, graph,
              /*tree=*/nullptr, /*net=*/nullptr, /*heuristics=*/nullptr,
              /*conformance=*/nullptr, /*performance=*/nullptr,
              /*resources=*/nullptr, /*variant_durations=*/nullptr,
              /*eventually_follows=*/nullptr, /*decisions=*/nullptr,
              /*petri_decoration=*/nullptr, /*spectrum=*/nullptr,
              /*inductive_net=*/nullptr, /*inductive_decoration=*/nullptr,
              /*heuristic_petri=*/nullptr, /*heuristic_decoration=*/nullptr,
              &invalid);
        } catch (const std::invalid_argument&) {
          threw = true;
        }
        assert(threw);
        assert(partial.str().empty());
      };

  minera::TemporalProfile unresolved;
  unresolved.entries = {{"A", "B", 1, 1.0, 0.0},
                        {"missing", "A", 1, 1.0, 0.0}};
  expect_profile_rejected(unresolved);

  const std::vector<minera::TemporalProfileEntry> invalid_entries = {
      {"A", "B", 0, 1.0, 0.0},
      {"A", "B", 1, -1.0, 0.0},
      {"A", "B", 1, std::numeric_limits<double>::quiet_NaN(), 0.0},
      {"A", "B", 1, std::numeric_limits<double>::infinity(), 0.0},
      {"A", "B", 1, 1.0, -1.0},
      {"A", "B", 1, 1.0, std::numeric_limits<double>::infinity()}};
  for (const auto& invalid_entry : invalid_entries) {
    minera::TemporalProfile invalid;
    invalid.entries.push_back(invalid_entry);
    expect_profile_rejected(invalid);
  }
  minera::TemporalProfile duplicate;
  duplicate.entries = {{"A", "B", 1, 1.0, 0.0},
                       {"A", "B", 1, 2.0, 0.0}};
  expect_profile_rejected(duplicate);
  minera::TemporalProfile reversed;
  reversed.entries = {{"B", "C", 1, 1.0, 0.0},
                      {"A", "B", 1, 1.0, 0.0}};
  expect_profile_rejected(reversed);
}

void minimum_self_distance_discovers_distances_and_witnesses() {
  minera::EventLog log;
  log.traces = {
      {"t1", {{"", "A", "", "", 0}, {"", "B", "", "", 1},
               {"", "A", "", "", 2}, {"", "C", "", "", 3},
               {"", "A", "", "", 4}}},
      {"t2", {{"", "A", "", "", 0}, {"", "A", "", "", 1}}},
      {"t3", {{"", "X", "", "", 0}, {"", "Y", "", "", 1},
               {"", "X", "", "", 2}, {"", "Z", "", "", 3},
               {"", "X", "", "", 4}}},
      {"t4", {{"", "", "", "", 0}, {"", "ü", "", "", 1},
               {"", "", "", "", 2}, {"", "ü", "", "", 3}}},
      {"t5", {{"", "Q", "", "", 0}, {"", "R", "", "", 1},
               {"", "R", "", "", 2}, {"", "Q", "", "", 3}}},
  };
  // Explicitly distinguish a present empty activity value from a missing
  // first-class activity field.
  log.traces[3].events[0].activity_state =
      minera::FirstClassAttributeState::kPresent;
  log.traces[3].events[2].activity_state =
      minera::FirstClassAttributeState::kPresent;
  const auto result = minera::discover_minimum_self_distances(log);
  minera::MinimumSelfDistanceOptions pandas_options;
  pandas_options.variant = minera::MinimumSelfDistanceVariant::kPandas;
  const auto pandas_result =
      minera::discover_minimum_self_distances(log, pandas_options);
  minera::MinimumSelfDistanceOptions polars_options;
  polars_options.variant = minera::MinimumSelfDistanceVariant::kPolars;
  const auto polars_result =
      minera::discover_minimum_self_distances(log, polars_options);
  assert(pandas_result.size() == result.size() &&
         polars_result.size() == result.size());
  assert(result.size() == 6);
  assert(result[0].activity.empty() && result[0].distance == 1);
  assert((result[0].witnesses == std::vector<std::string>{"ü"}));
  assert(result[1].activity == "A" && result[1].distance == 0);
  assert(result[1].witnesses.empty());
  assert(result[2].activity == "Q" && result[2].distance == 2);
  assert((result[2].witnesses == std::vector<std::string>{"R"}));
  assert(result[3].activity == "R" && result[3].distance == 0);
  assert(result[3].witnesses.empty());
  assert(result[4].activity == "X" && result[4].distance == 1);
  assert((result[4].witnesses == std::vector<std::string>{"Y", "Z"}));
  assert(result[5].activity == "ü" && result[5].distance == 1);
  assert(result[5].witnesses.size() == 1 && result[5].witnesses[0].empty());
  assert(minera::discover_minimum_self_distances({}).empty());
}

void minimum_self_distance_supports_custom_activity_and_case_columns() {
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "native-trace";
  trace.events = {
      {"c1", "native-a", "", "", 0, {{"phase", "A"}, {"case_ref", "c1"}}},
      {"c2", "native-x", "", "", 1, {{"phase", "X"}, {"case_ref", "c2"}}},
      {"c1", "native-y", "", "", 2, {{"phase", "Y"}, {"case_ref", "c1"}}},
      {"c1", "native-a", "", "", 3, {{"phase", "A"}, {"case_ref", "c1"}}},
      {"c2", "native-q", "", "", 4, {{"phase", "Q"}, {"case_ref", "c2"}}},
      {"c1", "native-z", "", "", 5, {{"phase", "Z"}, {"case_ref", "c1"}}},
      {"c1", "native-a", "", "", 6, {{"phase", "A"}, {"case_ref", "c1"}}},
  };
  log.traces.push_back(trace);
  minera::MinimumSelfDistanceOptions custom;
  custom.activity_key = "phase";
  custom.case_id_key = "case_ref";
  const auto expected =
      minera::discover_minimum_self_distances(log, custom);
  assert(expected.size() == 1);
  assert(expected.front().activity == "A");
  assert(expected.front().distance == 1);
  assert((expected.front().witnesses ==
          std::vector<std::string>{"Y", "Z"}));
  for (const auto variant : {minera::MinimumSelfDistanceVariant::kPandas,
                             minera::MinimumSelfDistanceVariant::kPolars}) {
    custom.variant = variant;
    const auto actual = minera::discover_minimum_self_distances(log, custom);
    assert(actual.size() == expected.size());
    assert(actual.front().activity == expected.front().activity &&
           actual.front().distance == expected.front().distance &&
           actual.front().witnesses == expected.front().witnesses);
  }

  trace.events[2].attributes = {{"phase", "A"}, {"case_ref", "c1"}};
  trace.events[3].attributes = {{"phase", "A"}, {"case_ref", "c1"}};
  log.traces.front() = trace;
  custom.variant = minera::MinimumSelfDistanceVariant::kLog;
  const auto zero = minera::discover_minimum_self_distances(log, custom);
  assert(zero.size() == 1 && zero.front().distance == 0 &&
         zero.front().witnesses.empty());

  custom.activity_key = "missing";
  bool threw = false;
  try {
    (void)minera::discover_minimum_self_distances(log, custom);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
}

void minimum_self_distance_json_resolves_ids_and_validates_before_writing() {
  minera::EventLog log;
  log.traces = {{"t", {{"", "A", "", "", 0}, {"", "B", "", "", 1},
                         {"", "A", "", "", 2}}}};
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto distances = minera::discover_minimum_self_distances(log);
  const auto json = minera::analysis_json("test", log, graph, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, &distances);
  assert(json.find("\"minimum_self_distances\": [{\"activity\": 0, \"distance\": 1, \"witnesses\": [1]}]") !=
         std::string::npos);
  assert(json.find("\"minimum_self_distance_variant\": \"log\"") !=
         std::string::npos);
  assert(minera::analysis_json("test", log, graph).find(
             "minimum_self_distances") == std::string::npos);
  const auto expect_rejected =
      [&](const minera::MinimumSelfDistances& invalid) {
        std::ostringstream stream;
        bool threw = false;
        try {
          minera::write_analysis_json(
              stream, "test", log, graph,
              /*tree=*/nullptr, /*net=*/nullptr, /*heuristics=*/nullptr,
              /*conformance=*/nullptr, /*performance=*/nullptr,
              /*resources=*/nullptr, /*variant_durations=*/nullptr,
              /*eventually_follows=*/nullptr, /*decisions=*/nullptr,
              /*petri_decoration=*/nullptr, /*spectrum=*/nullptr,
              /*inductive_net=*/nullptr, /*inductive_decoration=*/nullptr,
              /*heuristic_petri=*/nullptr, /*heuristic_decoration=*/nullptr,
              /*temporal_profile=*/nullptr, &invalid);
        } catch (const std::invalid_argument&) {
          threw = true;
        }
        assert(threw);
        assert(stream.str().empty());
      };
  expect_rejected({{"missing", 1, {"B"}}});
  expect_rejected({{"B", 1, {"A"}}, {"A", 1, {"B"}}});
  expect_rejected({{"A", 1, {"B"}}, {"A", 1, {"B"}}});
  expect_rejected({{"A", 0, {"B"}}});
  expect_rejected({{"A", 1, {}}});
  expect_rejected({{"A", 1, {"A"}}});
  expect_rejected({{"A", 1, {"missing"}}});
}

void minimum_self_distance_json_preserves_null_values() {
  minera::EventLog log;
  auto graph = minera::discover_directly_follows_graph(log);
  graph.ensure_activity("");
  graph.ensure_activity("A");
  const minera::MinimumSelfDistances distances{
      {"", 1, {""}, true, false}, {"A", 1, {}, false, true}};
  const auto json = minera::analysis_json(
      "null-msd", log, graph, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, &distances);
  assert(json.find("\"minimum_self_distances\": [{\"activity\": null, \"distance\": 1, \"witnesses\": [0]}, {\"activity\": 1, \"distance\": 1, \"witnesses\": [null]}]") != std::string::npos);
}

void temporal_profile_scales_to_many_activities() {
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "many";
  constexpr std::size_t activity_count = 130;
  trace.events.reserve(activity_count);
  for (std::size_t i = 0; i < activity_count; ++i) {
    minera::Event event;
    event.case_id = trace.case_id;
    event.activity = "activity_" + std::to_string(i);
    event.timestamp = minera::format_timestamp(static_cast<double>(i) * 60.0);
    trace.events.push_back(std::move(event));
  }
  log.traces.push_back(std::move(trace));

  const auto profile = minera::discover_temporal_profile(log);
  assert(profile.entries.size() == activity_count * (activity_count - 1) / 2);
  const auto deviations =
      minera::check_temporal_profile_conformance(log, profile);
  assert(deviations.empty());
}

void temporal_profile_rejects_or_skips_bad_timestamps_and_checks_deviations() {
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "case";
  trace.events = {{"case", "A", "2026-01-01T00:00:00"},
                  {"case", "B", "2026-01-01T00:00:10"},
                  {"case", "C", "not-a-time"},
                  {"case", "D", "2025-12-31T23:00:00"}};
  log.traces.push_back(trace);
  bool threw = false;
  try {
    (void)minera::discover_temporal_profile(log);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
  minera::TemporalProfileOptions permissive;
  permissive.strict_attributes = false;
  const auto profile = minera::discover_temporal_profile(log, permissive);
  assert(profile.find("A", "B") != nullptr);
  assert(profile.find("A", "D") == nullptr);
  minera::TemporalProfile fixed;
  fixed.entries.push_back({"A", "B", 1, 10.0, 0.0});
  auto deviations =
      minera::check_temporal_profile_conformance(log, fixed, permissive);
  assert(deviations.empty());
  trace.events[1].timestamp = "2026-01-01T00:00:11";
  log.traces[0] = trace;
  deviations =
      minera::check_temporal_profile_conformance(log, fixed, permissive);
  assert(deviations.size() == 1 &&
         deviations[0].distance() == static_cast<double>(
             std::numeric_limits<std::int64_t>::max()));
}

void temporal_profile_supports_attributes_business_hours_and_validation() {
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "attrs";
  minera::Event a{"attrs", "A", "bad"};
  a.attributes.push_back({"done", "2026-01-05T07:00:00+02:00", minera::AttributeKind::kDate});
  a.attributes.push_back({"canonical", "2026-01-05T09:00:00+02:00", minera::AttributeKind::kDate});
  minera::Event b{"attrs", "B", "bad"};
  b.attributes.push_back({"started", "2026-01-05T08:00:00+02:00", minera::AttributeKind::kDate});
  b.attributes.push_back({"canonical_target", "2026-01-05T17:00:00+02:00", minera::AttributeKind::kDate});
  trace.events = {a, b};
  log.traces.push_back(trace);
  minera::TemporalProfileOptions options;
  options.source_completion_timestamp_attribute = "done";
  options.target_start_timestamp_attribute = "started";
  options.use_business_hours = true;
  const auto profile = minera::discover_temporal_profile(log, options);
  assert(profile.find("A", "B")->mean_seconds == 3600.0);
  options.source_timestamp_attribute = "canonical";
  options.target_timestamp_attribute = "canonical_target";
  const auto canonical = minera::discover_temporal_profile(log, options);
  assert(canonical.find("A", "B")->mean_seconds == 28800.0);
  options.business_hour_slots = {{0.0, 1800.0}, {1800.0, 3600.0}};
  const auto custom = minera::discover_temporal_profile(log, options);
  assert(custom.find("A", "B")->mean_seconds == 0.0);
  options.zeta = 0.0;
  const auto zero_zeta =
      minera::check_temporal_profile_conformance(log, profile, options);
  assert(zero_zeta.size() == 1);
  options.zeta = 6.0;
  options.business_hour_slots = {{-1.0, 1.0}};
  bool threw = false;
  try { (void)minera::discover_temporal_profile(log, options); }
  catch (const std::invalid_argument&) { threw = true; }
  assert(threw);
}

void temporal_profile_business_hours_handle_multiweek_and_before_epoch() {
  minera::TemporalProfileOptions options;
  options.use_business_hours = true;
  const auto monday_span = temporal_log(
      {{"2026-01-05T07:00:00", "2026-01-19T08:00:00"}});
  const auto before_epoch = temporal_log(
      {{"1969-12-22T07:00:00", "1970-01-05T08:00:00"}});
  const auto first = minera::discover_temporal_profile(monday_span, options);
  const auto second = minera::discover_temporal_profile(before_epoch, options);
  assert(first.find("A", "B")->mean_seconds == 363600.0);
  assert(second.find("A", "B")->mean_seconds == 363600.0);

  const auto minute_only =
      temporal_log({{"2026-01-05T16:00", "2026-01-05T17:00"}});
  const auto at_close =
      temporal_log({{"2026-01-05T17:00:00", "2026-01-05T18:00:00"}});
  const auto weekend =
      temporal_log({{"2026-01-10T08:00:00", "2026-01-10T09:00:00"}});
  assert(minera::discover_temporal_profile(minute_only, options)
             .find("A", "B")
             ->mean_seconds == 3600.0);
  assert(minera::discover_temporal_profile(at_close, options)
             .find("A", "B")
             ->mean_seconds == 0.0);
  assert(minera::discover_temporal_profile(weekend, options)
             .find("A", "B")
             ->mean_seconds == 0.0);
}

void temporal_profile_validates_profiles_and_zeta_boundary() {
  const auto log = temporal_log({{"2026-01-01T00:00:00", "2026-01-01T00:00:16"},
                                 {"2026-01-01T00:00:00", "2026-01-01T00:00:16.1"}});
  minera::TemporalProfile profile;
  profile.entries.push_back({"A", "B", 2, 10.0, 1.0});
  minera::TemporalProfileOptions options;
  options.zeta = 6.0;
  auto deviations = minera::check_temporal_profile_conformance(log, profile, options);
  assert(deviations.size() == 1);
  profile.entries.push_back({"A", "B", 1, 10.0, 1.0});
  bool threw = false;
  try { (void)minera::check_temporal_profile_conformance(log, profile); }
  catch (const std::invalid_argument&) { threw = true; }
  assert(threw);
  profile.entries.pop_back();
  profile.entries[0].standard_deviation_seconds = -1.0;
  threw = false;
  try { (void)minera::check_temporal_profile_conformance(log, profile); }
  catch (const std::invalid_argument&) { threw = true; }
  assert(threw);
  profile.entries[0].standard_deviation_seconds = std::numeric_limits<double>::quiet_NaN();
  threw = false;
  try { (void)minera::check_temporal_profile_conformance(log, profile); }
  catch (const std::invalid_argument&) { threw = true; }
  assert(threw);
}

void imported_first_class_selectors_reach_temporal_behavioral_adapters() {
  std::istringstream input(
      "case_ref,phase,occurred_at\n"
      "c1,A,1970-01-01T00:00:00Z\n"
      "c1,B,1970-01-01T00:00:10Z\n"
      "c1,A,1970-01-01T00:00:20Z\n");
  minera::CsvImportOptions import_options;
  import_options.case_id_column = "case_ref";
  import_options.activity_column = "phase";
  import_options.timestamp_column = "occurred_at";
  import_options.require_timestamp_column = true;
  const auto log = minera::import_csv_event_log(input, import_options);
  assert(log.traces.size() == 1 && log.traces.front().events.size() == 3);

  minera::MinimumSelfDistanceOptions msd_options;
  msd_options.activity_key = "phase";
  msd_options.case_id_key = "case_ref";
  const auto distances =
      minera::discover_minimum_self_distances(log, msd_options);
  assert(distances.size() == 1 && distances.front().activity == "A");
  assert(distances.front().distance == 1);
  assert((distances.front().witnesses == std::vector<std::string>{"B"}));

  minera::TransitionSystemOptions transition_options;
  transition_options.window = 1;
  transition_options.activity_attribute = "phase";
  transition_options.case_id_attribute = "case_ref";
  const auto transition =
      minera::discover_transition_system(log, transition_options);
  assert(transition.transition_count() == 3);

  minera::TemporalProfileOptions temporal_options;
  temporal_options.activity_attribute = "phase";
  temporal_options.source_timestamp_attribute = "occurred_at";
  temporal_options.target_timestamp_attribute = "occurred_at";
  const auto profile =
      minera::discover_temporal_profile_log(log, temporal_options);
  assert(profile.find("A", "B") != nullptr);
  assert(profile.find("A", "B")->mean_seconds == 10.0);

  minera::PerformanceSpectrumOptions spectrum_options;
  spectrum_options.activity_attribute = "phase";
  spectrum_options.timestamp_attribute = "occurred_at";
  spectrum_options.case_id_attribute = "case_ref";
  const auto spectrum = minera::discover_performance_spectrum_log(
      log, {"A", "B"}, spectrum_options);
  assert(!spectrum.observations.empty());
  assert(spectrum.observations.front().case_id == "c1");

  const auto table = minera::event_log_to_table(log);
  const auto table_distances = minera::MinimumSelfDistancePandasDiscovery::apply(
      table, msd_options);
  assert(table_distances == distances);
  const auto table_transition =
      minera::discover_transition_system(table, transition_options);
  assert(table_transition.transition_count() == 3);
  temporal_options.case_id_attribute = "case_ref";
  const auto table_profile =
      minera::discover_temporal_profile_dataframe(table, temporal_options);
  assert(table_profile.find("A", "B") != nullptr);
  const auto table_spectrum =
      minera::discover_performance_spectrum_dataframe(
          table, {"A", "B"}, spectrum_options);
  assert(!table_spectrum.observations.empty());
}

std::filesystem::path write_temp_log(const std::string& content) {
  auto path = std::filesystem::temp_directory_path() / "minera_core_test.csv";
  std::ofstream output(path);
  output << content;
  return path;
}

void imports_csv_and_discovers_directly_follows_graph() {
  const auto path = write_temp_log(
      "case_id,activity,timestamp\n"
      "1,A,2026-01-01T00:00:00\n"
      "1,B,2026-01-01T00:01:00\n"
      "2,A,2026-01-01T00:00:00\n"
      "2,C,2026-01-01T00:01:00\n"
      "2,B,2026-01-01T00:02:00\n");

  const auto log = minera::import_csv_event_log(path);
  assert(log.trace_count() == 2);
  assert(log.event_count() == 5);

  const auto graph = minera::discover_directly_follows_graph(log);
  assert(graph.activities().size() == 3);
  assert(graph.edges().size() == 3);
  assert(graph.activity_count("A") == 2);
  assert(graph.activity_count("B") == 2);
  assert(graph.activity_count("C") == 1);
  assert(graph.start_activity_count("A") == 2);
  assert(graph.end_activity_count("B") == 2);
  assert(graph.edge_count("A", "B") == 1);
  assert(graph.edge_count("A", "C") == 1);
  assert(graph.edge_count("C", "B") == 1);
  assert(graph.edge_count("B", "A") == 0);
  assert(graph.variants().size() == 2);
}

void preserves_multiline_csv_fields_and_original_table_order() {
  std::istringstream input("case_id,activity,timestamp,payload,case:note\r\n"
      "z,B,2024-01-01T00:00:10Z,\"line 1\r\nline \"\"2\"\", tail\",\"case\r\nnote\"\r\n"
      "a,A,2024-01-01T00:00:00Z,\"first\nsecond\",other\n"
      "z,A,2024-01-01T00:00:00Z,last,same");
  const auto imported = minera::import_csv_event_data(input);
  assert(imported.table.rows.size() == 3 && imported.log.event_count() == 3);
  assert(imported.table.rows[0][3]->value == "line 1\r\nline \"2\", tail");
  assert(imported.table.rows[1][3]->value == "first\nsecond");
  // Cases follow the reference's sorted case ids: "a" then "z".
  assert(imported.log.traces[0].case_id == "a");
  assert(imported.log.traces[1].events[0].activity == "A");
  assert(imported.log.traces[1].events[0].input_order == 2);
  assert(*imported.log.traces[1].events[1].attribute("payload") == "line 1\r\nline \"2\", tail");
  // The case attribute comes from the case's earliest row, as in the reference.
  assert(*imported.log.traces[1].attribute("note") == "same");
  assert(imported.table.rows[0][4]->value == "case\r\nnote");
  std::istringstream untrimmed("case_id,activity,payload\r\nz,A,\"  first\nlast  \"\r\n");
  minera::CsvImportOptions options;options.trim_fields = false;
  assert(minera::import_csv_event_data(untrimmed,options).table.rows[0][2]->value == "  first\nlast  ");
  std::istringstream broken("case_id,activity,payload\nz,A,\"unterminated\nfield");
  bool rejected = false;
  try { (void)minera::import_csv_event_log(broken); }
  catch (const std::runtime_error& error) { rejected = std::string(error.what()) == "CSV row contains an unterminated quoted field"; }
  assert(rejected);
}

// Quotes follow pandas.read_csv's default tokenizer (the reference's CSV
// path): only a field's first character opens a quoted field; a quote inside
// an unquoted field is literal, and text after a closing quote is appended.
void follows_reference_csv_quote_placement() {
  minera::CsvImportOptions options;
  options.trim_fields = false;
  const auto cells = [&](const std::string& text) {
    std::istringstream input(text);
    const auto imported = minera::import_csv_event_data(input, options);
    std::vector<std::vector<std::string>> rows;
    for (const auto& row : imported.table.rows) {
      rows.emplace_back();
      for (const auto& cell : row) rows.back().push_back(cell ? cell->value : "");
    }
    return rows;
  };
  using Rows = std::vector<std::vector<std::string>>;
  // A stray quote no longer swallows the rest of the file (pandas keeps it).
  assert((cells("case_id,activity,p\n1,5\" pipe,x\n2,b,y\n") ==
          Rows{{"1", "5\" pipe", "x"}, {"2", "b", "y"}}));
  assert((cells("case_id,activity,p\n1,a\"b,c\"d\n") == Rows{{"1", "a\"b", "c\"d"}}));
  assert((cells("case_id,activity,p\n1,ab\",e\n2,x,y\n") == Rows{{"1", "ab\"", "e"}, {"2", "x", "y"}}));
  // Text after a closing quote joins the field; a later quote is literal.
  assert((cells("case_id,activity,p\n1,\"ab\"cd,e\n") == Rows{{"1", "abcd", "e"}}));
  assert((cells("case_id,activity,p\n1,\"ab\"c\"d,e\n") == Rows{{"1", "abc\"d", "e"}}));
  assert((cells("case_id,activity,p\n1,\"ab\" ,e\n") == Rows{{"1", "ab ", "e"}}));
  // A quote after leading space is literal, so the comma splits the field.
  assert((cells("case_id,activity,p,q\n1,A, \"a,b\"\n") == Rows{{"1", "A", " \"a", "b\""}}));
  // Quoted fields keep "" and line breaks; a lone CR ends a record.
  assert((cells("case_id,activity,p\n1,\"a\"\"b\",\"x\ny\"\n") == Rows{{"1", "a\"b", "x\ny"}}));
  assert((cells("case_id,activity,p\r1,a\"b,c\r2,d,e\r") == Rows{{"1", "a\"b", "c"}, {"2", "d", "e"}}));
  // An unterminated quoted field is still an error (read_csv: EOF inside string).
  bool rejected = false;
  try { (void)cells("case_id,activity,p\n1,\"a\"\",3\n2,b,c\n"); }
  catch (const std::runtime_error& error) { rejected = std::string(error.what()) == "CSV row contains an unterminated quoted field"; }
  assert(rejected);
}

// Row shapes follow pandas.read_csv's default C parser (probed on pandas
// 3.0.5): the first data row fixes the field count; k extra fields there are
// an implicit index (dropped by format_dataframe, so the header names the
// fields after them); a later row with more fields is refused with the
// parser's line number (records, blank ones included); short rows read NaN.
void follows_reference_csv_row_shapes() {
  using Rows = std::vector<std::vector<std::string>>;
  const auto cells = [](const std::string& text) {
    std::istringstream input(text);
    const auto imported = minera::import_csv_event_data(input, minera::CsvImportOptions{});
    Rows rows;
    for (const auto& row : imported.table.rows) {
      rows.emplace_back();
      for (const auto& cell : row) rows.back().push_back(cell ? cell->value : "<NaN>");
    }
    return rows;
  };
  const auto refused = [](const std::string& text, const std::string& expected) {
    std::istringstream input(text);
    try { (void)minera::import_csv_event_data(input, minera::CsvImportOptions{}); }
    catch (const std::invalid_argument& error) {
      return std::string(error.what()).find(expected) != std::string::npos;
    }
    return false;
  };
  const std::string header = "case_id,activity,timestamp\n";
  // A trailing delimiter on every row: the first field becomes the index.
  assert((cells(header + "9,c1,A,\n8,c1,B,\n") ==
          Rows{{"c1", "A", ""}, {"c1", "B", ""}}));
  assert((cells(header + "9,c1,A\n8,c1,B\n") == Rows{{"9", "c1", "A"}, {"8", "c1", "B"}}));
  // Two extra fields: a two-level index; later rows may be shorter.
  assert((cells(header + "i,j,c1,A,t1\ni,j,c1,B\n") ==
          Rows{{"c1", "A", "t1"}, {"c1", "B", "<NaN>"}}));
  // A row no longer than the index has only NaN columns (and is dropped).
  assert((cells(header + "i,c1,A,t1\ni\n") == Rows{{"c1", "A", "t1"}}));
  // Whitespace-only and empty lines before the first data row are skipped.
  assert((cells(header + "  \n\n9,c1,A,\n") == Rows{{"c1", "A", ""}}));
  // More fields than the first data row: refused, as read_csv refuses.
  assert(refused(header + "c1,A,2020-01-01\nc1,B,2020-01-02,\n",
                 "Expected 3 fields in line 3, saw 4"));
  assert(refused(header + "c1,A,2020-01-01\nc1,B,2020-01-02,x,y\n",
                 "Expected 3 fields in line 3, saw 5"));
  assert(refused(header + "9,c1,A,2020-01-01\n8,c1,B,2020-01-02,x\n",
                 "Expected 4 fields in line 3, saw 5"));
  // Line numbers count records, blank lines included, not physical lines.
  assert(refused("\n" + header + "c1,A,2020-01-01\n\n  \nc1,B,2020-01-02,x\n",
                 "Expected 3 fields in line 6, saw 4"));
  assert(refused(header + "c1,\"A\nB\",2020-01-01\nc1,B,2020-01-02,x\n",
                 "Expected 3 fields in line 3, saw 4"));
  // A short first data row does not lower the count; later rows may not
  // exceed the header.
  assert(refused(header + "c1\nc1,B,2020-01-02,x\n", "Expected 3 fields in line 3, saw 4"));
  // Short rows read NaN: a missing case id, activity or (in a date column)
  // timestamp drops the row, as format_dataframe does; nothing is refused.
  std::istringstream short_rows(header + "c1,A,2020-01-01\nc1,B\nc2\n");
  const auto imported = minera::import_csv_event_data(short_rows, minera::CsvImportOptions{});
  assert(imported.log.trace_count() == 1 && imported.log.event_count() == 1);
  assert(imported.log.traces.front().events.front().activity == "A");
  // A missing case-id cell is NaN like an empty one, so integer ids become floats.
  std::istringstream float_ids("activity,case_id\nA,1\nB\n");
  assert(minera::import_csv_event_data(float_ids, minera::CsvImportOptions{}).log.traces.front().case_id == "1.0");
  // Stream readers (csv.DictReader) keep their shape rules: extra fields
  // are ignored and a short row must hold the first-class columns.
  minera::CsvImportOptions stream;
  stream.keep_na_first_class_values = true;
  std::istringstream long_stream(header + "c1,A,2020-01-01,x\n");
  assert(minera::import_csv_event_data(long_stream, stream).log.traces.front().case_id == "c1");
  std::istringstream short_stream(header + "c1\n");
  bool short_refused = false;
  try { (void)minera::import_csv_event_data(short_stream, stream); }
  catch (const std::runtime_error& error) { short_refused = std::string(error.what()).find("too few fields") != std::string::npos; }
  assert(short_refused);
}

void handles_quoted_csv_fields_and_timestamp_sorting() {
  const auto path = write_temp_log(
      "case_id,activity,timestamp\n"
      "\"case,1\",Done,2026-01-01T00:02:00\n"
      "\"case,1\",\"Review \"\"fast\"\"\",2026-01-01T00:01:00\n"
      "\"case,1\",Start,2026-01-01T00:00:00\n");

  const auto log = minera::import_csv_event_log(path);
  assert(log.trace_count() == 1);
  assert(log.traces.front().case_id == "case,1");
  assert(log.traces.front().events[0].activity == "Start");
  assert(log.traces.front().events[1].activity == "Review \"fast\"");
  assert(log.traces.front().events[2].activity == "Done");

  const auto graph = minera::discover_directly_follows_graph(log);
  assert(graph.edge_count("Start", "Review \"fast\"") == 1);
  assert(graph.edge_count("Review \"fast\"", "Done") == 1);
}

void aggregates_repeated_trace_variants() {
  const auto path = write_temp_log(
      "case_id,activity\n"
      "1,A\n"
      "1,B\n"
      "2,A\n"
      "2,B\n"
      "3,A\n"
      "3,C\n");

  minera::CsvImportOptions options;
  options.timestamp_column = "missing_timestamp";

  const auto log = minera::import_csv_event_log(path, options);
  const auto graph = minera::discover_directly_follows_graph(log);
  assert(graph.edge_count("A", "B") == 2);
  assert(graph.edge_count("A", "C") == 1);
  assert(graph.variants().size() == 2);
  assert(graph.variants()[0].count == 2);
  assert(graph.variants()[1].count == 1);
}

minera::EventLog log_from_variants(
    const std::vector<std::vector<std::string>>& variants) {
  minera::EventLog log;
  std::size_t case_index = 0;
  for (const auto& variant : variants) {
    minera::Trace trace;
    trace.case_id = std::to_string(case_index++);
    for (const auto& activity : variant) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = activity;
      trace.events.push_back(event);
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

std::vector<std::string> activity_names(const minera::Trace& trace) {
  std::vector<std::string> names;
  for (const auto& event : trace.events) names.push_back(event.activity);
  return names;
}

// Renders a process tree to a canonical S-expression: ->(a, b), X(a, b),
// +(a, b), *(a, b), leaf activity names, and "tau" for silent steps.
std::string render(const minera::ProcessTree& tree,
                   const minera::ProcessTreeNode& node) {
  using Op = minera::ProcessTreeOperator;
  switch (node.op) {
    case Op::kActivity:
      return tree.activities()[node.activity];
    case Op::kTau:
      return "tau";
    default:
      break;
  }

  std::string symbol;
  switch (node.op) {
    case Op::kSequence: symbol = "->"; break;
    case Op::kExclusive: symbol = "X"; break;
    case Op::kParallel: symbol = "+"; break;
    case Op::kLoop: symbol = "*"; break;
    default: symbol = "?"; break;
  }

  std::string out = symbol + "(";
  for (std::size_t i = 0; i < node.children.size(); ++i) {
    out += render(tree, node.children[i]);
    if (i + 1 < node.children.size()) {
      out += ", ";
    }
  }
  out += ")";
  return out;
}

std::string mine_tree(const std::vector<std::vector<std::string>>& variants) {
  const auto log = log_from_variants(variants);
  const auto tree = minera::discover_process_tree(log);
  return render(tree, tree.root());
}

std::string mine_tree_imf(const std::vector<std::vector<std::string>>& variants,
                          double noise_threshold) {
  const auto log = log_from_variants(variants);
  minera::InductiveMinerOptions options;
  options.noise_threshold = noise_threshold;
  options.variant = minera::InductiveMinerVariant::kImf;
  const auto tree = minera::discover_process_tree(log, options);
  return render(tree, tree.root());
}

void inductive_miner_discovers_sequence() {
  assert(mine_tree({{"a", "b", "c"}}) == "->(a, b, c)");
}

void inductive_miner_discovers_exclusive_choice() {
  // a then either b or c then d.
  assert(mine_tree({{"a", "b", "d"}, {"a", "c", "d"}}) ==
         "->(a, X(c, b), d)");
}

void inductive_miner_discovers_parallel() {
  // b and c are concurrent between a and d.
  const auto tree = mine_tree({{"a", "b", "c", "d"}, {"a", "c", "b", "d"}});
  assert(tree == "->(a, +(c, b), d)");
}

void inductive_miner_discovers_loop() {
  // a, then optionally repeat (b then a).
  const auto tree =
      mine_tree({{"a"}, {"a", "b", "a"}, {"a", "b", "a", "b", "a"}});
  assert(tree == "*(a, b)");
}

void inductive_miner_models_optional_skip() {
  // No cut applies, so the empty trace falls through to an explicit skip around
  // the rest of the behaviour (here a self-loop on the single activity).
  assert(mine_tree({{}, {"a"}, {"a", "a"}}) == "X(tau, *(a, tau))");
}

void inductive_miner_models_empty_trace_before_cut() {
  // The optional empty trace is separated before the a->b sequence cut, so it
  // remains one explicit tau branch around the complete non-empty model.
  assert(mine_tree({{}, {"a", "b"}}) == "X(tau, ->(a, b))");
}

void inductive_miner_repairs_a_cycle_with_specialized_fallthroughs() {
  // A directly-follows cycle has no ordinary cut. Removing a reveals the
  // optional b-then-c structure, so the activity-concurrent repair isolates a
  // as the other parallel branch.
  const auto tree = mine_tree({{"a", "b"}, {"b", "c"}, {"c", "a"}});
  assert(tree == "+(X(tau, a), ->(X(tau, b), X(tau, c)))");
}

void inductive_miner_infrequent_recovers_a_noisy_sequence() {
  // A dominant a->b->c->d sequence with one rare trace that adds infrequent
  // a->c and c->a hops (and an extra a). The infrequent edges form a cycle that
  // derails the classic miner, but the IMf threshold filters them out.
  std::vector<std::vector<std::string>> variants(20, {"a", "b", "c", "d"});
  variants.push_back({"a", "c", "a", "b", "c", "d"});

  // Classic IM (threshold 0) is misled by the rare edges.
  assert(mine_tree_imf(variants, 0.0) != "->(a, b, c, d)");
  // IMf drops the rare cross-activity edges. Projected repeated activities
  // remain visible self-loops because filtering does not erase trace
  // multiplicity.
  assert(mine_tree_imf(variants, 0.2) == "->(a, b, *(c, tau), d)");
}

void inductive_miner_infrequent_leaves_a_clean_log_untouched() {
  // With no infrequent behaviour there is nothing to filter, so a non-zero
  // threshold yields exactly the same model as the classic miner.
  assert(mine_tree_imf({{"a", "b", "c"}}, 0.3) == "->(a, b, c)");
  assert(mine_tree_imf({{"a", "b", "d"}, {"a", "c", "d"}}, 0.3) ==
         "->(a, X(c, b), d)");
}

void inductive_miner_infrequent_filters_an_edge_at_the_cutoff() {
  // Node `a` has a dominant successor `b` (ten a-b-c traces) and an infrequent
  // shortcut straight to `c` (two a-c traces). IMf keeps an outgoing edge only
  // when its weight clears the threshold times the node's strongest outgoing
  // weight: 0.15 * 10 = 1.5 and 0.25 * 10 = 2.5 bracket the shortcut's weight of
  // 2. So a 0.15 threshold keeps the shortcut — b becomes skippable — while 0.25
  // drops it as noise and recovers the clean chain. This pins the direction of
  // the cutoff: raising the threshold removes infrequent behaviour, never adds
  // it. The exact integer boundary is strict: a count equal to f * max_out is
  // filtered rather than retained.
  std::vector<std::vector<std::string>> variants(10, {"a", "b", "c"});
  variants.push_back({"a", "c"});
  variants.push_back({"a", "c"});
  assert(mine_tree_imf(variants, 0.15) == "->(a, X(tau, b), c)");
  assert(mine_tree_imf(variants, 0.2) == "->(a, b, c)");
  assert(mine_tree_imf(variants, 0.25) == "->(a, b, c)");
}

void inductive_miner_infrequent_terminates_on_a_filtered_exclusive_cut() {
  // The noise filter drops a->c (1 vs a's dominant a->b at 10), so the
  // filtered graph falls apart into {a, b} and {c} and an exclusive cut
  // fires even though the a-c trace spans both groups. The split must route
  // that trace by majority and project it onto the winning group; routing it
  // whole (by its first activity) reproduces the parent sublog verbatim and
  // recursed forever.
  std::vector<std::vector<std::string>> variants(10, {"a", "b"});
  variants.push_back({"a", "c"});
  assert(mine_tree_imf(variants, 0.5) == "->(a, X(c, b))");
}

void inductive_miner_infrequent_keeps_structure_the_filter_would_destroy() {
  // a and b are genuinely parallel, but at threshold 0.5 the start filter
  // would drop the rarer branch and kill the parallel cut. IMf filters only
  // when the unfiltered relations have no cut, so the parallel structure must
  // survive a high threshold instead of collapsing to a flower.
  std::vector<std::vector<std::string>> variants(10, {"a", "b"});
  variants.push_back({"b", "a"});
  variants.push_back({"b", "a"});
  assert(mine_tree_imf(variants, 0.5) == "+(a, b)");
}

std::string mine_tree_imd(const std::vector<std::vector<std::string>>& variants,
                          double noise_threshold = 0.0) {
  const auto log = log_from_variants(variants);
  minera::InductiveMinerOptions options;
  options.noise_threshold = noise_threshold;
  options.variant = minera::InductiveMinerVariant::kDfg;
  const auto tree = minera::discover_process_tree(log, options);
  return render(tree, tree.root());
}

void inductive_miner_dfg_matches_log_recursion_on_structured_logs() {
  // On logs whose structure the directly-follows graph fully captures, the
  // graph-projection recursion must find the same tree as the log recursion.
  assert(mine_tree_imd({{"a", "b", "c"}}) == "->(a, b, c)");
  assert(mine_tree_imd({{"a", "b", "d"}, {"a", "c", "d"}}) ==
         "->(a, X(c, b), d)");
  assert(mine_tree_imd({{"a", "b", "c", "d"}, {"a", "c", "b", "d"}}) ==
         "->(a, +(c, b), d)");
  assert(mine_tree_imd({{"a"}, {"a", "b", "a"}, {"a", "b", "a", "b", "a"}}) ==
         "*(a, b)");
  // The flower fall-through is shared too.
  assert(mine_tree_imd({{"a", "b"}, {"b", "c"}, {"c", "a"}}) ==
         "*(tau, X(a, c, b))");
}

void inductive_miner_dfg_skips_empty_traces_at_the_root() {
  // A directly-follows graph cannot see empty traces, so IMd decides the skip
  // once at the root instead of riding it through every split like the log
  // recursion (which yields "->(X(tau, a), X(tau, b))" here).
  assert(mine_tree_imd({{}, {"a", "b"}}) == "X(tau, ->(a, b))");
}

void inductive_miner_dfg_ignores_the_infrequent_threshold() {
  // The graph-recursive variant has no infrequent-filtering mode. Supplying a
  // threshold therefore leaves its discovered model unchanged.
  std::vector<std::vector<std::string>> variants(20, {"a", "b", "c", "d"});
  variants.push_back({"a", "c", "a", "b", "c", "d"});
  assert(mine_tree_imd(variants, 0.2) == mine_tree_imd(variants, 0.0));
}

void inductive_miner_accepts_direct_dfg_input() {
  const auto log = log_from_variants({{"a", "b", "c"},
                                      {"a", "b", "d"},
                                      {"a", "c", "d"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  minera::InductiveMinerOptions options;
  // Graph input always uses IMd semantics, even when the scalar selector is
  // left at its log-recursive default.
  const auto tree = minera::discover_process_tree(graph, options);
  const auto expected = minera::discover_process_tree(
      log, {.variant = minera::InductiveMinerVariant::kDfg});
  assert(render(tree, tree.root()) == render(expected, expected.root()));

  const auto empty_graph =
      minera::discover_directly_follows_graph(minera::EventLog{});
  const auto empty_tree = minera::discover_process_tree(empty_graph);
  assert(empty_tree.root().op == minera::ProcessTreeOperator::kTau);
}

void inductive_miner_infrequent_drops_a_stray_edge_from_an_end_activity() {
  // The rare trace adds a->c and c->a hops. c ends twenty-one traces, so
  // ending is its dominant behaviour and the stray c->a edge (its only
  // outgoing edge) is noise relative to it. Without weighing the end count,
  // c->a could never be filtered and the unresolvable cycle would collapse
  // this log to a flower.
  std::vector<std::vector<std::string>> variants(20, {"a", "b", "c"});
  variants.push_back({"a", "c", "a", "b", "c"});
  assert(mine_tree_imf(variants, 0.2) ==
         "->(a, b, *(c, tau))");
}

void inductive_miner_infrequent_preserves_observed_end_activities() {
  std::vector<std::vector<std::string>> variants(10, {"a", "b", "a"});
  variants.push_back({"a", "b"});
  // The rare b-ending trace remains an observed endpoint. The once-per-trace
  // repair isolates b in parallel with the repeated a behaviour.
  assert(mine_tree_imf(variants, 0.5) == "+(*(a, tau), b)");
}

void inductive_miner_infrequent_uses_total_trace_weight_for_empty_noise() {
  std::vector<std::vector<std::string>> boundary(9, {"a", "b"});
  boundary.push_back({});
  // 1/10 equals the threshold and is therefore dropped.
  assert(mine_tree_imf(boundary, 0.1) == "->(a, b)");

  boundary.assign(8, {"a", "b"});
  boundary.push_back({});
  // 1/9 is above the threshold and is retained as one optional branch.
  assert(mine_tree_imf(boundary, 0.1) == "X(tau, ->(a, b))");

  // Graph recursion carries the source UVCL skip flag independently of the
  // noise threshold, so even a rare empty trace remains represented.
  boundary.assign(9, {"a", "b"});
  boundary.push_back({});
  assert(mine_tree_imd(boundary, 0.5) == "X(tau, ->(a, b))");
}

minera::ProcessTree tree_from_variants(
    const std::vector<std::vector<std::string>>& variants) {
  return minera::discover_process_tree(log_from_variants(variants));
}

void petri_net_translates_sequence() {
  const auto tree = tree_from_variants({{"a", "b", "c"}});
  const auto net = minera::to_petri_net(tree);
  // source + sink + two places between the three activities.
  assert(net.place_count() == 4);
  assert(net.transitions().size() == 3);
  for (const auto& transition : net.transitions()) {
    assert(!transition.silent());
  }
}

void petri_net_reduces_parallel_routing() {
  const auto tree = tree_from_variants({{"a", "b", "c", "d"}, {"a", "c", "b", "d"}});
  const auto net = minera::to_petri_net(tree);
  std::size_t silent = 0;
  const minera::PetriTransition* first = nullptr;
  const minera::PetriTransition* last = nullptr;
  for (const auto& transition : net.transitions()) {
    if (transition.silent()) ++silent;
    if (transition.activity && *transition.activity == 0) first = &transition;
    if (transition.activity && *transition.activity == 3) last = &transition;
  }
  // Ordinary reduction fuses the private split/join routing places into the
  // surrounding visible transitions while preserving the AND bundles.
  assert(silent == 0);
  assert(first != nullptr && first->outputs.size() == 2);
  assert(last != nullptr && last->inputs.size() == 2);
}

bool contains(const std::vector<std::size_t>& places, std::size_t place) {
  return std::find(places.begin(), places.end(), place) != places.end();
}

const minera::PetriTransition* transition_for(const minera::PetriNet& net,
                                              const std::string& activity) {
  for (std::size_t id = 0; id < net.activities().size(); ++id) {
    if (net.activities()[id] != activity) continue;
    for (const auto& transition : net.transitions()) {
      if (transition.activity && *transition.activity == id) return &transition;
    }
  }
  return nullptr;
}

void alpha_miner_discovers_a_sequence() {
  const auto net = minera::discover_petri_net(log_from_variants({{"a", "b", "c"}}));
  // source + sink + one place between each consecutive activity pair.
  assert(net.place_count() == 4);
  assert(net.transitions().size() == 3);
  const auto* a = transition_for(net, "a");
  const auto* c = transition_for(net, "c");
  assert(a != nullptr && c != nullptr);
  assert(contains(a->inputs, net.source()));   // start activity fed by source
  assert(contains(c->outputs, net.sink()));     // end activity drains to sink
  // The Alpha Miner emits only labeled transitions, never silent ones.
  for (const auto& transition : net.transitions()) assert(!transition.silent());
}

void alpha_miner_shares_a_place_for_exclusive_choice() {
  // a, then either b or c, then d. b # c, so one place routes a's token to both
  // branches and one place collects them before d.
  const auto net = minera::discover_petri_net(
      log_from_variants({{"a", "b", "d"}, {"a", "c", "d"}}));
  // source, sink, ({a},{b,c}) and ({b,c},{d}).
  assert(net.place_count() == 4);
  const auto* a = transition_for(net, "a");
  const auto* b = transition_for(net, "b");
  const auto* c = transition_for(net, "c");
  const auto* d = transition_for(net, "d");
  assert(a && b && c && d);
  // a's lone output place is exactly the shared entry of branches b and c.
  assert(a->outputs.size() == 1);
  const std::size_t branch_in = a->outputs.front();
  assert(contains(b->inputs, branch_in) && contains(c->inputs, branch_in));
  // b and c merge into one place that feeds d.
  assert(b->outputs.size() == 1 && b->outputs == c->outputs);
  assert(contains(d->inputs, b->outputs.front()));
}

void alpha_miner_keeps_parallel_branches_on_separate_places() {
  // b and c are concurrent between a and d (a||... no: b||c). Classic Alpha
  // represents concurrency as two independent places, never a shared one, so a
  // forks into two places and d joins from two.
  const auto net = minera::discover_petri_net(
      log_from_variants({{"a", "b", "c", "d"}, {"a", "c", "b", "d"}}));
  // source, sink, ({a},{b}), ({a},{c}), ({b},{d}), ({c},{d}).
  assert(net.place_count() == 6);
  const auto* a = transition_for(net, "a");
  const auto* d = transition_for(net, "d");
  assert(a && d);
  assert(a->outputs.size() == 2);  // one place per concurrent branch
  assert(d->inputs.size() == 2);
  // No place is shared between b and c (that would force an order between them).
  const auto* b = transition_for(net, "b");
  const auto* c = transition_for(net, "c");
  assert(b && c);
  for (const auto place : b->inputs) assert(!contains(c->inputs, place));
}

void alpha_miner_classic_drops_short_loop_activities() {
  // A length-two loop (b after a, a after b) makes a and b parallel under the
  // footprint, so the classic algorithm cannot place either — the textbook
  // short-loop limitation. The transitions still exist but carry no arcs.
  const auto net = minera::discover_petri_net(
      log_from_variants({{"x", "a", "b", "a", "b", "a", "y"}, {"x", "a", "y"}}),
      {.short_loops = false});
  const auto* a = transition_for(net, "a");
  const auto* b = transition_for(net, "b");
  assert(a && b);
  assert(b->inputs.empty() && b->outputs.empty());
}

void alpha_plus_attaches_a_length_one_loop() {
  // t repeats directly between a and b, so classic Alpha sees t > t and can
  // never place it. Alpha+ mines the net without t, then creates a separate
  // self-loop place for t while retaining the original a-to-b place.
  const auto net = minera::discover_petri_net(
      log_from_variants({{"a", "t", "t", "b"}, {"a", "b"}}),
      {.short_loops = true});
  const auto* a = transition_for(net, "a");
  const auto* b = transition_for(net, "b");
  const auto* t = transition_for(net, "t");
  assert(a && b && t);
  // The ordinary flow and loop place are distinct components.
  assert(net.place_count() == 4);
  assert(a->outputs.size() == 1 && a->outputs == b->inputs);
  assert(t->inputs.size() == 1 && t->inputs == t->outputs);
  assert(t->inputs != a->outputs);
}

void alpha_plus_discovers_a_length_two_loop() {
  // a and b alternate (a b a b a): both "a b a" and "b a b" occur, which true
  // concurrency of single occurrences cannot produce, so Alpha+ reads causality
  // in both directions and wires the loop instead of dropping the arcs.
  const auto net = minera::discover_petri_net(
      log_from_variants({{"x", "a", "b", "a", "b", "a", "y"}, {"x", "a", "y"}}),
      {.short_loops = true});
  const auto* a = transition_for(net, "a");
  const auto* b = transition_for(net, "b");
  assert(a && b);
  // b loops back: its input is a's output place and its output is a's input.
  assert(a->outputs.size() == 1 && b->inputs == a->outputs);
  assert(a->inputs.size() == 1 && b->outputs == a->inputs);
}

void alpha_plus_matches_classic_without_short_loops() {
  // This structured log permits both artificial boundaries to collapse.
  // Compare wiring independent of place numbering after that cleanup.
  const auto log = log_from_variants(
      {{"a", "b", "c", "e"}, {"a", "c", "b", "e"}, {"a", "d", "e"}});
  const auto plus = minera::discover_petri_net(log, {.short_loops = true});
  const auto classic = minera::discover_petri_net(log, {.short_loops = false});
  assert(plus.place_count() == classic.place_count());
  assert(plus.transitions().size() == classic.transitions().size());
  const auto shape = [](const minera::PetriNet& net) {
    using PlaceShape = std::tuple<bool, bool, std::vector<std::size_t>,
                                 std::vector<std::size_t>>;
    std::vector<PlaceShape> result;
    for (std::size_t p = 0; p < net.place_count(); ++p) {
      std::vector<std::size_t> before;
      std::vector<std::size_t> after;
      for (const auto& transition : net.transitions()) {
        assert(transition.activity);
        if (contains(transition.outputs, p)) before.push_back(*transition.activity);
        if (contains(transition.inputs, p)) after.push_back(*transition.activity);
      }
      result.emplace_back(p == net.source(), p == net.sink(), before, after);
    }
    std::sort(result.begin(), result.end());
    return result;
  };
  assert(shape(plus) == shape(classic));
}

void alpha_miner_handles_an_empty_log() {
  const minera::EventLog empty;
  const auto net = minera::discover_petri_net(empty);
  assert(net.place_count() == 2);  // just source and sink
  assert(net.transitions().empty());
}

void alpha_miner_accepts_direct_dfg_input() {
  const auto log = log_from_variants({{"a", "b", "c"},
                                      {"a", "b", "d"},
                                      {"a", "c", "d"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto from_log = minera::discover_petri_net(log, {.short_loops = false});
  const auto from_graph = minera::discover_petri_net(graph);
  assert(from_graph.activities() == from_log.activities());
  assert(from_graph.place_count() == from_log.place_count());
  assert(from_graph.source() == from_log.source());
  assert(from_graph.sink() == from_log.sink());
  assert(from_graph.transitions().size() == from_log.transitions().size());
  for (std::size_t i = 0; i < from_log.transitions().size(); ++i) {
    assert(from_graph.transitions()[i].activity ==
           from_log.transitions()[i].activity);
    assert(from_graph.transitions()[i].inputs ==
           from_log.transitions()[i].inputs);
    assert(from_graph.transitions()[i].outputs ==
           from_log.transitions()[i].outputs);
  }

  bool rejected_plus = false;
  try {
    (void)minera::discover_petri_net(graph, {.short_loops = true});
  } catch (const std::invalid_argument&) {
    rejected_plus = true;
  }
  assert(rejected_plus);
}

void json_export_carries_the_petri_net_contract() {
  // The frontend reads these keys by name, so guard them against renames.
  const auto log = log_from_variants({{"a", "b"}, {"a", "c"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto net = minera::discover_petri_net(log);

  const auto json = minera::analysis_json("test", log, graph, nullptr, &net);
  for (const char* key : {"\"petri_net\"", "\"place_count\"", "\"source\"",
                          "\"sink\"", "\"transitions\"", "\"inputs\"",
                          "\"outputs\""}) {
    assert(json.find(key) != std::string::npos);
  }

  // The Petri net is omitted when not supplied (older-export compatibility).
  const auto without = minera::analysis_json("test", log, graph);
  assert(without.find("\"petri_net\"") == std::string::npos);

  // The inductive and heuristic models travel as workflow nets too, each with
  // its replay decoration, so every miner's model can be drawn as a Petri net.
  const auto tree = minera::discover_process_tree(log);
  const auto inductive_net = minera::to_petri_net(tree);
  const auto heuristic_net =
      minera::to_petri_net(minera::discover_heuristics_net(log));
  const auto inductive_decoration = minera::decorate_model(log, inductive_net);
  const auto heuristic_decoration = minera::decorate_model(log, heuristic_net);
  const auto full = minera::analysis_json(
      "test", log, graph, &tree, &net, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, &inductive_net,
      &inductive_decoration, &heuristic_net, &heuristic_decoration);
  for (const char* key :
       {"\"inductive_petri_net\"", "\"inductive_petri_net_decoration\"",
        "\"heuristic_petri_net\"", "\"heuristic_petri_net_decoration\""}) {
    assert(full.find(key) != std::string::npos);
  }
  assert(without.find("\"inductive_petri_net\"") == std::string::npos);
}

void conformance_is_perfect_on_the_discovery_log() {
  const auto log = log_from_variants({{"a", "b", "d"}, {"a", "c", "d"}});
  const auto tree = minera::discover_process_tree(log);
  const auto conformance = minera::check_conformance(log, tree);

  assert(conformance.trace_count == 2);
  assert(conformance.fitting_traces == 2);
  assert(conformance.fitness > 0.999);
  assert(conformance.missing == 0);
  assert(conformance.remaining == 0);
}

void conformance_is_perfect_for_every_operator() {
  // The inductive miner guarantees a perfectly fitting model, so token replay
  // through the workflow net must report fitness 1.0 for every operator — this
  // exercises the parallel AND-join and loop redo paths end to end.
  const std::vector<std::vector<std::vector<std::string>>> logs = {
      {{"a", "b", "c"}},                              // sequence
      {{"a", "b", "d"}, {"a", "c", "d"}},             // exclusive choice
      {{"a", "b", "c", "d"}, {"a", "c", "b", "d"}},   // parallel
      {{"a"}, {"a", "b", "a"}, {"a", "b", "a", "b", "a"}},  // loop
      {{}, {"a"}, {"a", "a"}},                        // optional skip + self loop
      {{"a", "b"}, {"b", "c"}, {"c", "a"}},           // flower fallback
  };
  for (const auto& variants : logs) {
    const auto log = log_from_variants(variants);
    const auto tree = minera::discover_process_tree(log);
    const auto conformance = minera::check_conformance(log, tree);
    assert(conformance.fitness > 0.9999);
    assert(conformance.missing == 0);
    assert(conformance.remaining == 0);
    assert(conformance.fitting_traces == conformance.trace_count);
  }
}

void conformance_counts_unmodeled_activities() {
  // Unknown events are not model token moves. The optional strict policy
  // marks their trace unfit without altering token accounting or fitness.
  const auto model_log = log_from_variants({{"a", "b"}});
  const auto tree = minera::discover_process_tree(model_log);

  const auto foreign = log_from_variants({{"a", "z", "b"}});
  const auto conformance = minera::check_conformance(foreign, tree);
  assert(conformance.missing == 0 && conformance.fitness == 1.0);
  assert(conformance.fitting_traces == 1);
  minera::TokenReplayOptions options;
  options.consider_activities_not_in_model_in_fitness = true;
  const auto strict = minera::check_conformance(foreign, tree, options);
  assert(strict.fitting_traces == 0 && strict.fitness == conformance.fitness);
  assert(strict.missing == conformance.missing && strict.consumed == conformance.consumed);
}

void conformance_penalizes_a_deviating_trace() {
  // Model is a strict a -> b -> c sequence; the log skips b and reorders.
  const auto model_log = log_from_variants({{"a", "b", "c"}});
  const auto tree = minera::discover_process_tree(model_log);

  const auto deviating = log_from_variants({{"a", "c"}});
  const auto conformance = minera::check_conformance(deviating, tree);

  assert(conformance.fitting_traces == 0);
  assert(conformance.fitness < 1.0);
  assert(conformance.missing > 0);
  // The worst-fitting variant is surfaced first.
  assert(!conformance.variants.empty());
  assert(conformance.variants.front().fitness < 1.0);
}

void backwards_replay_supports_legacy_variation() {
  const auto log = log_from_variants({{"a", "b"}, {"a", "b"}});
  const auto tree = minera::discover_process_tree(log);
  minera::TokenReplayOptions options;
  options.variant = minera::TokenReplayVariant::BACKWARDS;
  const auto result = minera::check_conformance(log, tree, options);
  assert(result.trace_count == 2);
  assert(result.fitting_traces == 2);
  assert(result.missing == 0 && result.remaining == 0);

  // A visible transition blocked behind two silent steps is found by the
  // backwards requirement search and replayed without creating a token.
  minera::PetriNet routed;
  const auto source = routed.add_place();
  const auto middle = routed.add_place();
  const auto gate = routed.add_place();
  const auto sink = routed.add_place();
  routed.set_source(source);
  routed.set_sink(sink);
  routed.set_activities({"a"});
  routed.add_transition(std::nullopt, {source}, {middle});
  routed.add_transition(std::nullopt, {middle}, {gate});
  routed.add_transition(0, {gate}, {sink});
  const auto routed_result = minera::check_conformance(
      log_from_variants({{"a"}}), routed, options);
  assert(routed_result.fitting_traces == 1);
  assert(routed_result.missing == 0 && routed_result.remaining == 0);

  // Repeated output arcs model a weighted silent transition. Reverse diffing
  // removes each arc independently, while the extra produced token remains.
  minera::PetriNet weighted;
  const auto ws = weighted.add_place();
  const auto wg = weighted.add_place();
  const auto we = weighted.add_place();
  weighted.set_source(ws);
  weighted.set_sink(we);
  weighted.set_activities({"a"});
  weighted.add_transition(std::nullopt, {ws}, {wg, wg});
  weighted.add_transition(0, {wg}, {we});
  const auto weighted_result = minera::check_conformance(
      log_from_variants({{"a"}}), weighted, options);
  assert(weighted_result.fitting_traces == 0);
  assert(weighted_result.missing == 1);
  assert(weighted_result.remaining == 1);
}

void backwards_replay_marks_unroutable_and_stops_when_requested() {
  minera::TokenReplayOptions options;
  options.variant = minera::TokenReplayVariant::BACKWARDS;

  // No silent route to the input place: the unique visible transition is
  // weak-fired and its missing input is counted.
  minera::PetriNet blocked;
  const auto source = blocked.add_place();
  const auto required = blocked.add_place();
  const auto sink = blocked.add_place();
  blocked.set_source(source);
  blocked.set_sink(sink);
  blocked.set_activities({"a"});
  blocked.add_transition(0, {required}, {sink});
  const auto blocked_result = minera::check_conformance(
      log_from_variants({{"a"}}), blocked, options);
  assert(blocked_result.fitting_traces == 0);
  assert(blocked_result.missing > 0);

  // Stopping immediately prevents later events from executing/accounting.
  minera::PetriNet stop_net;
  const auto s = stop_net.add_place();
  const auto need = stop_net.add_place();
  const auto end = stop_net.add_place();
  stop_net.set_source(s);
  stop_net.set_sink(end);
  stop_net.set_activities({"a", "b"});
  stop_net.add_transition(0, {need}, {need});  // unreachable a
  stop_net.add_transition(1, {s}, {end});      // b is initially enabled
  const auto continued = minera::check_conformance(
      log_from_variants({{"a", "b"}}), stop_net, options);
  options.stop_immediately_unfit = true;
  const auto stopped = minera::check_conformance(
      log_from_variants({{"a", "b"}}), stop_net, options);
  assert(continued.consumed > stopped.consumed);
  assert(continued.produced > stopped.produced);
}

void backwards_replay_ignores_unknown_and_interrupts_duplicate_labels() {
  minera::TokenReplayOptions options;
  options.variant = minera::TokenReplayVariant::BACKWARDS;

  const auto model = log_from_variants({{"a"}});
  const auto tree = minera::discover_process_tree(model);
  const auto unknown = log_from_variants({{"a", "unknown"}});
  const auto backwards = minera::check_conformance(unknown, tree, options);
  const auto forward = minera::check_conformance(unknown, tree);
  assert(backwards.fitting_traces == 1 && backwards.missing == 0);
  // Unknown labels do not consume or create model tokens in either variation.
  assert(forward.fitting_traces == 1 && forward.missing == 0);

  minera::PetriNet duplicate;
  const auto source = duplicate.add_place();
  const auto gate = duplicate.add_place();
  const auto sink = duplicate.add_place();
  duplicate.set_source(source);
  duplicate.set_sink(sink);
  duplicate.set_activities({"a"});
  duplicate.add_transition(std::nullopt, {source}, {gate});
  duplicate.add_transition(0, {gate}, {sink});
  duplicate.add_transition(0, {gate}, {sink});
  const auto interrupted_log = log_from_variants({{"a"}});
  bool fitness_undefined = false;
  try {
    (void)minera::check_conformance(interrupted_log, duplicate, options);
  } catch (const std::domain_error& error) {
    fitness_undefined = true;
    assert(std::string(error.what()) ==
           "backwards token-replay fitness is undefined when consumed or "
           "produced tokens are zero");
  }
  assert(fitness_undefined);
  // Count-only diagnostics still expose the interruption and lack of fit.
  const auto interrupted_counts =
      minera::replay_token_diagnostics(interrupted_log, duplicate, options);
  assert(interrupted_counts.trace_count == 1 &&
         interrupted_counts.fitting_traces == 0);

  // Duplicate labels are visited in transition order against the evolving
  // marking, so a first firing may enable the next same-label transition.
  minera::PetriNet evolving;
  const auto start = evolving.add_place();
  const auto middle = evolving.add_place();
  const auto finish = evolving.add_place();
  evolving.set_source(start);
  evolving.set_sink(finish);
  evolving.set_activities({"a"});
  evolving.add_transition(0, {start}, {middle});
  evolving.add_transition(0, {middle}, {finish});
  const auto evolved = minera::check_conformance(
      log_from_variants({{"a"}}), evolving, options);
  assert(evolved.fitting_traces == 1);
}

void precision_is_high_for_a_tight_model_and_low_for_a_flower() {
  const auto sequence_log = log_from_variants({{"a", "b", "c"}});
  const auto sequence_tree = minera::discover_process_tree(sequence_log);
  const auto tight = minera::check_conformance(sequence_log, sequence_tree);
  assert(tight.precision > 0.99);

  // A directly-follows cycle yields a flower model that permits any activity at
  // any point when specialized repairs are disabled, so escaping-edges
  // precision drops sharply.
  const auto flower_log = log_from_variants({{"a", "b"}, {"b", "c"}, {"c", "a"}});
  minera::InductiveMinerOptions flower_options;
  flower_options.disable_fallthroughs = true;
  const auto flower_tree =
      minera::discover_process_tree(flower_log, flower_options);
  const auto loose = minera::check_conformance(flower_log, flower_tree);
  assert(loose.fitness > 0.999);  // a flower still reproduces the log
  assert(loose.precision < 0.85);
  assert(loose.precision < tight.precision);
}

void generalization_rewards_a_well_exercised_model() {
  // The a -> b model has exactly two transitions, each firing once per trace.
  // A single trace leaves both barely observed (1/sqrt(1) each), the floor of
  // the measure; four traces halve each rarity term.
  const auto once = log_from_variants({{"a", "b"}});
  const auto tree = minera::discover_process_tree(once);
  const auto sparse = minera::check_conformance(once, tree);
  assert(sparse.generalization < 0.001);

  const auto often =
      log_from_variants({{"a", "b"}, {"a", "b"}, {"a", "b"}, {"a", "b"}});
  const auto dense = minera::check_conformance(often, tree);
  assert(dense.generalization > 0.499 && dense.generalization < 0.501);
}

void simplicity_reflects_routing_density() {
  // A pure sequence needs no arcs beyond the two-per-node chaining baseline,
  // so it sits at the measure's ceiling.
  const auto sequence_log = log_from_variants({{"a", "b", "c"}});
  const auto sequence = minera::check_conformance(
      sequence_log, minera::discover_process_tree(sequence_log));
  assert(sequence.simplicity > 0.999);

  // The flower fallback funnels every activity through shared loop places,
  // pushing the mean degree past the baseline.
  const auto flower_log =
      log_from_variants({{"a", "b"}, {"b", "c"}, {"c", "a"}});
  const auto flower = minera::check_conformance(
      flower_log, minera::discover_process_tree(flower_log));
  assert(flower.simplicity < sequence.simplicity);
  assert(flower.simplicity > 0.0);
}

void footprints_match_the_discovery_log() {
  // The inductive model perfectly fits its log, so every succession the log
  // shows the model also allows: footprint fitness is 1 with no log-only gaps.
  const auto log = log_from_variants(
      {{"a", "b", "c"}, {"a", "c", "b"}});  // b and c parallel
  const auto tree = minera::discover_process_tree(log);
  const auto footprints = minera::check_footprints(log, tree);
  assert(footprints.fitness > 0.999);
  assert(footprints.log_only.empty());
  assert(footprints.log_relations > 0);
  assert(footprints.shared_relations == footprints.log_relations);
}

void footprints_flag_a_forbidden_succession() {
  // Model is a strict a -> b -> c chain. A log that also puts c before b shows
  // a succession (c -> b) the model forbids, so footprint fitness drops and the
  // deviation is reported.
  const auto model_log = log_from_variants({{"a", "b", "c"}});
  const auto tree = minera::discover_process_tree(model_log);

  const auto log = log_from_variants({{"a", "c", "b"}});
  const auto footprints = minera::check_footprints(log, tree);
  assert(footprints.fitness < 1.0);
  bool found_cb = false;
  for (const auto& dev : footprints.log_only) {
    if (dev.source == "c" && dev.target == "b") found_cb = true;
  }
  assert(found_cb);
}

void footprints_detect_a_too_loose_model() {
  // A directly-follows cycle yields a flower model that allows every activity to
  // follow every other, so it has successions the tight log never shows:
  // footprint precision falls well below 1 and model-only pairs are reported.
  const auto log = log_from_variants({{"a", "b"}, {"b", "c"}, {"c", "a"}});
  const auto tree = minera::discover_process_tree(log);
  const auto footprints = minera::check_footprints(log, tree);
  assert(footprints.precision < 1.0);
  assert(!footprints.model_only.empty());
}

template <typename Fn>
bool throws(Fn&& fn) {
  try {
    fn();
  } catch (const std::exception&) {
    return true;
  }
  return false;
}

void pnml_round_trip_preserves_replay_behavior() {
  // A net written by to_pnml and read back by parse_pnml must replay the log
  // identically — same token counts, same footprint relation.
  const auto log = log_from_variants(
      {{"a", "b", "c", "d"}, {"a", "c", "b", "d"}, {"a", "e", "d"}});
  const auto tree = minera::discover_process_tree(log);
  const auto net = minera::to_petri_net(tree);
  const auto reread = minera::parse_pnml(minera::to_pnml(net));

  assert(reread.place_count() == net.place_count());
  assert(reread.transitions().size() == net.transitions().size());

  const auto before = minera::check_conformance(log, net);
  const auto after = minera::check_conformance(log, reread);
  assert(before.fitness == after.fitness);
  assert(before.produced == after.produced);
  assert(before.missing == after.missing);

  const auto footprints_before = minera::check_footprints(log, net);
  const auto footprints_after = minera::check_footprints(log, reread);
  assert(footprints_before.fitness == footprints_after.fitness);
  assert(footprints_before.model_relations == footprints_after.model_relations);

  assert(minera::final_marking_reachable(reread));
  assert(minera::check_alignment(log, reread).fitness == 1.0);
}

// A hand-written PNML the way other tools emit it: explicit markings, an
// invisible routing transition, an escaped label, and single quotes.
constexpr const char* kForeignPnml = R"(<?xml version="1.0"?>
<pnml xmlns="http://www.pnml.org/version-2009/grammar/pnml">
  <net id='n1' type="http://www.pnml.org/version-2009/grammar/pnmlcoremodel">
    <name><text>foreign</text></name>
    <page id="g1">
      <place id="start"><initialMarking><text>1</text></initialMarking></place>
      <place id="mid"/>
      <place id="end"/>
      <transition id="t_a"><name><text>a &amp; go</text></name></transition>
      <transition id="t_skip">
        <name><text>skip</text></name>
        <toolspecific tool="ProM" version="6.4" activity="$invisible$"/>
      </transition>
      <arc id="1" source="start" target="t_a"/>
      <arc id="2" source="t_a" target="mid"/>
      <arc id="3" source="mid" target="t_skip"/>
      <arc id="4" source="t_skip" target="end"/>
    </page>
    <finalmarkings>
      <marking><place idref="end"><text>1</text></place></marking>
    </finalmarkings>
  </net>
</pnml>)";

void parse_pnml_reads_a_foreign_net() {
  const auto net = minera::parse_pnml(kForeignPnml);
  assert(net.place_count() == 3);
  assert(net.transitions().size() == 2);
  // The toolspecific $invisible$ flag wins over the "skip" label.
  assert((net.activities() == std::vector<std::string>{"a & go"}));
  assert(!net.transitions()[0].silent());
  assert(net.transitions()[1].silent());
  assert(net.source() == 0);  // "start", the marked place
  assert(net.sink() == 2);    // "end", from <finalmarkings>

  // The single visible activity replays a matching one-event log perfectly.
  const auto log = log_from_variants({{"a & go"}});
  assert(minera::check_conformance(log, net).fitness == 1.0);

  // Against a log with a different activity, both deviations are reported:
  // "x" is unmodeled (log-only) and "a & go" is unobserved (model-only).
  const auto other = log_from_variants({{"x", "a & go"}});
  const auto footprints = minera::check_footprints(other, net);
  assert(footprints.fitness == 0.0);
  assert(footprints.log_relations == 1);
}

void parse_pnml_infers_missing_markings() {
  // No initialMarking and no finalmarkings: the unique place without incoming
  // arcs is the source, the unique place without outgoing arcs the sink.
  const auto net = minera::parse_pnml(R"(<pnml><net id="n"><page id="g">
    <place id="p0"/><place id="p1"/>
    <transition id="t"><name><text>a</text></name></transition>
    <arc id="1" source="p0" target="t"/>
    <arc id="2" source="t" target="p1"/>
  </page></net></pnml>)");
  assert(net.source() == 0);
  assert(net.sink() == 1);
  assert(minera::check_conformance(log_from_variants({{"a"}}), net).fitness ==
         1.0);
}

void parse_pnml_rejects_malformed_nets() {
  // An arc referencing an id that exists as neither place nor transition.
  assert(throws([] {
    (void)minera::parse_pnml(R"(<pnml><net id="n"><page id="g">
      <place id="p0"/><place id="p1"/>
      <transition id="t"/>
      <arc id="1" source="p0" target="ghost"/>
      <arc id="2" source="t" target="p1"/>
    </page></net></pnml>)");
  }));
  // Two initially marked places: not a workflow net.
  assert(throws([] {
    (void)minera::parse_pnml(R"(<pnml><net id="n"><page id="g">
      <place id="p0"><initialMarking><text>1</text></initialMarking></place>
      <place id="p1"><initialMarking><text>1</text></initialMarking></place>
      <place id="p2"/>
      <transition id="t"/>
      <arc id="1" source="p0" target="t"/>
      <arc id="2" source="p1" target="t"/>
      <arc id="3" source="t" target="p2"/>
    </page></net></pnml>)");
  }));
  // No net at all.
  assert(throws([] { (void)minera::parse_pnml("<pnml></pnml>"); }));
}

void bpmn_round_trip_preserves_replay_behavior() {
  const auto log = log_from_variants(
      {{"a", "b", "c", "d"}, {"a", "c", "b", "d"}, {"a", "e", "d"}});
  const auto tree = minera::discover_process_tree(log);
  const auto net = minera::to_petri_net(tree);

  // The inductive model fits the log perfectly; written as BPMN by either
  // exporter (from the tree or from its net) and read back by parse_bpmn, it
  // must still fit perfectly, by replay and by optimal alignment.
  for (const auto& xml : {minera::to_bpmn(tree), minera::to_bpmn(net)}) {
    assert(minera::looks_like_bpmn(xml));
    const auto reread = minera::parse_bpmn(xml);
    assert(minera::final_marking_reachable(reread));
    assert(minera::check_conformance(log, reread).fitness == 1.0);
    assert(minera::check_footprints(log, reread).fitness == 1.0);
    assert(minera::check_alignment(log, reread).fitness == 1.0);
  }
  assert(!minera::looks_like_bpmn(minera::to_pnml(net)));

  // The other miners' nets need not fit the log (nor be sound), but the trip
  // through BPMN must preserve their language — visible in the footprint the
  // reachable markings induce.
  const auto alpha = minera::discover_petri_net(log);
  const auto heuristic =
      minera::to_petri_net(minera::discover_heuristics_net(log));
  for (const auto* model : {&alpha, &heuristic}) {
    const auto reread = minera::parse_bpmn(minera::to_bpmn(*model));
    const auto before = minera::check_footprints(log, *model);
    const auto after = minera::check_footprints(log, reread);
    assert(before.fitness == after.fitness);
    assert(before.precision == after.precision);
    assert(before.model_relations == after.model_relations);
  }
}

// A hand-written BPMN model the way modelers export it: every element
// namespace-qualified, a parallel block between two gateways, an exclusive
// choice, an escaped label, and a diagram section to ignore.
constexpr const char* kForeignBpmn = R"(<?xml version="1.0"?>
<bpmn2:definitions xmlns:bpmn2="http://www.omg.org/spec/BPMN/20100524/MODEL"
    xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" id="defs">
  <bpmn2:process id="p1" isExecutable="false">
    <bpmn2:startEvent id="start"/>
    <bpmn2:task id="reg" name="register &amp; file"/>
    <bpmn2:parallelGateway id="split"/>
    <bpmn2:userTask id="check" name="check"/>
    <bpmn2:serviceTask id="notify" name="notify"/>
    <bpmn2:parallelGateway id="join"/>
    <bpmn2:exclusiveGateway id="choice"/>
    <bpmn2:task id="approve" name="approve"/>
    <bpmn2:task id="reject" name="reject"/>
    <bpmn2:exclusiveGateway id="merge"/>
    <bpmn2:endEvent id="end"/>
    <bpmn2:sequenceFlow id="f1" sourceRef="start" targetRef="reg"/>
    <bpmn2:sequenceFlow id="f2" sourceRef="reg" targetRef="split"/>
    <bpmn2:sequenceFlow id="f3" sourceRef="split" targetRef="check"/>
    <bpmn2:sequenceFlow id="f4" sourceRef="split" targetRef="notify"/>
    <bpmn2:sequenceFlow id="f5" sourceRef="check" targetRef="join"/>
    <bpmn2:sequenceFlow id="f6" sourceRef="notify" targetRef="join"/>
    <bpmn2:sequenceFlow id="f7" sourceRef="join" targetRef="choice"/>
    <bpmn2:sequenceFlow id="f8" sourceRef="choice" targetRef="approve"/>
    <bpmn2:sequenceFlow id="f9" sourceRef="choice" targetRef="reject"/>
    <bpmn2:sequenceFlow id="f10" sourceRef="approve" targetRef="merge"/>
    <bpmn2:sequenceFlow id="f11" sourceRef="reject" targetRef="merge"/>
    <bpmn2:sequenceFlow id="f12" sourceRef="merge" targetRef="end"/>
  </bpmn2:process>
  <bpmndi:BPMNDiagram id="diagram"/>
</bpmn2:definitions>)";

void parse_bpmn_reads_a_foreign_model() {
  const auto net = minera::parse_bpmn(kForeignBpmn);
  assert((net.activities() == std::vector<std::string>{
              "register & file", "check", "notify", "approve", "reject"}));
  assert(minera::final_marking_reachable(net));

  // The parallel gateways admit both interleavings, the exclusive gateway
  // exactly one of its branches.
  const auto fitting = log_from_variants(
      {{"register & file", "check", "notify", "approve"},
       {"register & file", "notify", "check", "reject"}});
  assert(minera::check_conformance(fitting, net).fitness == 1.0);
  assert(minera::check_alignment(fitting, net).fitness == 1.0);

  // Skipping one parallel branch or running both choice branches deviates.
  const auto broken = log_from_variants(
      {{"register & file", "check", "approve"},
       {"register & file", "check", "notify", "approve", "reject"}});
  assert(minera::check_alignment(broken, net).fitness < 1.0);
}

void parse_bpmn_keeps_disconnected_tasks() {
  // An activity that is disconnected in the mined net exports as a task no
  // sequence flow reaches; reading it back must keep it a dead transition —
  // absent from replayed behaviour but still counted against the log that
  // uses it — instead of failing the whole import.
  const auto net = minera::parse_bpmn(R"(<definitions>
    <process id="p">
      <startEvent id="s"/>
      <task id="a" name="a"/>
      <task id="orphan" name="orphan"/>
      <endEvent id="e"/>
      <sequenceFlow id="f1" sourceRef="s" targetRef="a"/>
      <sequenceFlow id="f2" sourceRef="a" targetRef="e"/>
    </process>
  </definitions>)");
  assert((net.activities() == std::vector<std::string>{"a", "orphan"}));
  assert(minera::final_marking_reachable(net));
  assert(minera::check_conformance(log_from_variants({{"a"}}), net).fitness ==
         1.0);
  assert(minera::check_conformance(log_from_variants({{"a", "orphan"}}), net)
             .fitness < 1.0);
}

void parse_bpmn_reads_subprocesses() {
  // An expanded subprocess converts recursively between its own start and
  // end events; a collapsed (childless) one behaves as an atomic task.
  const auto net = minera::parse_bpmn(R"(<definitions>
    <process id="p">
      <startEvent id="s"/>
      <task id="a" name="a"/>
      <subProcess id="sub" name="handle">
        <startEvent id="ss"/>
        <task id="b" name="b"/>
        <endEvent id="se"/>
        <sequenceFlow id="g1" sourceRef="ss" targetRef="b"/>
        <sequenceFlow id="g2" sourceRef="b" targetRef="se"/>
      </subProcess>
      <subProcess id="atom" name="archive"/>
      <endEvent id="e"/>
      <sequenceFlow id="f1" sourceRef="s" targetRef="a"/>
      <sequenceFlow id="f2" sourceRef="a" targetRef="sub"/>
      <sequenceFlow id="f3" sourceRef="sub" targetRef="atom"/>
      <sequenceFlow id="f4" sourceRef="atom" targetRef="e"/>
    </process>
  </definitions>)");
  assert((net.activities() ==
          std::vector<std::string>{"a", "b", "archive"}));
  const auto log = log_from_variants({{"a", "b", "archive"}});
  assert(minera::check_conformance(log, net).fitness == 1.0);
  assert(minera::check_alignment(log, net).fitness == 1.0);
}

void parse_bpmn_reads_interrupting_boundary_events() {
  const auto net = minera::parse_bpmn(R"(<definitions><process id="p">
    <startEvent id="start"/><task id="work" name="work"/>
    <boundaryEvent id="timeout" name="timeout" attachedToRef="work"><timerEventDefinition/></boundaryEvent>
    <task id="recover" name="recover"/><endEvent id="done"/><endEvent id="failed"/>
    <sequenceFlow id="f1" sourceRef="start" targetRef="work"/>
    <sequenceFlow id="f2" sourceRef="work" targetRef="done"/>
    <sequenceFlow id="f3" sourceRef="timeout" targetRef="recover"/>
    <sequenceFlow id="f4" sourceRef="recover" targetRef="failed"/>
  </process></definitions>)");
  minera::EventLog log;
  for (const auto& activities :
       std::vector<std::vector<std::string>>{{"work"},
                                             {"timeout", "recover"},
                                             {"work", "timeout", "recover"}}) {
    minera::Trace trace;
    trace.case_id = "case_" + std::to_string(log.traces.size());
    for (const auto& activity : activities)
      trace.events.push_back({trace.case_id, activity});
    log.traces.push_back(std::move(trace));
  }
  const auto result = minera::check_conformance(log, net);
  assert(result.trace_count == 3);
  assert(result.fitting_traces == 2);

  // A collapsed subprocess is atomic too. Multiple attached events are
  // mutually exclusive alternatives to normal completion.
  const auto collapsed = minera::parse_bpmn(R"(<definitions><process id="p">
    <startEvent id="start"/><subProcess id="work" name="work"/>
    <boundaryEvent id="timeout" attachedToRef="work"/>
    <boundaryEvent id="cancel" attachedToRef="work"/>
    <task id="recover" name="recover"/><task id="cancelled" name="cancelled"/>
    <endEvent id="done"/><endEvent id="failed"/><endEvent id="aborted"/>
    <sequenceFlow id="f1" sourceRef="start" targetRef="work"/>
    <sequenceFlow id="f2" sourceRef="work" targetRef="done"/>
    <sequenceFlow id="f3" sourceRef="timeout" targetRef="recover"/>
    <sequenceFlow id="f4" sourceRef="recover" targetRef="failed"/>
    <sequenceFlow id="f5" sourceRef="cancel" targetRef="cancelled"/>
    <sequenceFlow id="f6" sourceRef="cancelled" targetRef="aborted"/>
  </process></definitions>)");
  assert(minera::check_conformance(
             log_from_variants({{"work"}, {"recover"}, {"cancelled"}}),
             collapsed)
             .fitness == 1.0);
  assert(minera::check_conformance(
             log_from_variants({{"work", "recover"},
                                {"recover", "cancelled"}}),
             collapsed)
             .fitness < 1.0);

  const auto non_interrupting = minera::parse_bpmn(R"(<definitions><process id="p">
      <startEvent id="s"/><task id="a" name="A"/>
      <boundaryEvent id="b" name="alert" attachedToRef="a" cancelActivity="false"/>
      <task id="handle" name="handle"/><endEvent id="e"/><endEvent id="be"/>
      <sequenceFlow id="f1" sourceRef="s" targetRef="a"/>
      <sequenceFlow id="f2" sourceRef="a" targetRef="e"/>
      <sequenceFlow id="f3" sourceRef="b" targetRef="handle"/>
      <sequenceFlow id="f4" sourceRef="handle" targetRef="be"/>
    </process></definitions>)");
  assert(minera::check_alignment(
             log_from_variants({{"A"}, {"alert", "handle", "A"},
                                {"alert", "A", "handle"},
                                {"A", "alert", "handle"}}),
             non_interrupting)
             .fitness == 1.0);
  assert(minera::check_conformance(
             log_from_variants({{"alert", "alert", "handle", "handle", "A"}}),
             non_interrupting)
             .fitting_traces == 0);

  assert(throws([] {
    (void)minera::parse_bpmn(R"(<definitions><process id="p">
      <startEvent id="s"/><task id="a" name="A"/>
      <boundaryEvent id="b" attachedToRef="missing"/>
      <endEvent id="e"/><sequenceFlow id="f1" sourceRef="s" targetRef="a"/>
      <sequenceFlow id="f2" sourceRef="a" targetRef="e"/>
      <sequenceFlow id="f3" sourceRef="b" targetRef="e"/>
    </process></definitions>)");
  }));

  assert(throws([] {
    (void)minera::parse_bpmn(R"(<definitions><process id="p">
      <startEvent id="s"/><task id="a" name="A"/>
      <boundaryEvent id="b" attachedToRef="a" cancelActivity="sometimes"/>
      <endEvent id="e"/><sequenceFlow id="f1" sourceRef="s" targetRef="a"/>
      <sequenceFlow id="f2" sourceRef="a" targetRef="e"/>
      <sequenceFlow id="f3" sourceRef="b" targetRef="e"/>
    </process></definitions>)");
  }));

  const auto expanded = minera::parse_bpmn(R"(<definitions><process id="p">
      <startEvent id="s"/><subProcess id="sub">
        <startEvent id="ss"/><task id="a" name="A"/><task id="b" name="B"/>
        <endEvent id="se"/>
        <sequenceFlow id="g1" sourceRef="ss" targetRef="a"/>
        <sequenceFlow id="g2" sourceRef="a" targetRef="b"/>
        <sequenceFlow id="g3" sourceRef="b" targetRef="se"/>
      </subProcess>
      <boundaryEvent id="interrupt" attachedToRef="sub"/>
      <task id="recover" name="recover"/><endEvent id="e"/><endEvent id="failed"/>
      <sequenceFlow id="f1" sourceRef="s" targetRef="sub"/>
      <sequenceFlow id="f2" sourceRef="sub" targetRef="e"/>
      <sequenceFlow id="f3" sourceRef="interrupt" targetRef="recover"/>
      <sequenceFlow id="f4" sourceRef="recover" targetRef="failed"/>
    </process></definitions>)");
  assert(expanded.has_extended_arcs());
  assert(minera::check_alignment(
             log_from_variants({{"A", "B"}, {"recover"}, {"A", "recover"}}),
             expanded)
             .fitness == 1.0);
  assert(minera::check_alignment(
             log_from_variants({{"A", "recover", "B"},
                                {"A", "B", "recover"}}),
             expanded)
             .fitness < 1.0);

  const auto expanded_non_interrupting = minera::parse_bpmn(
      R"(<definitions><process id="p"><startEvent id="s"/><subProcess id="sub">
        <startEvent id="ss"/><task id="a" name="A"/><task id="b" name="B"/>
        <endEvent id="se"/><sequenceFlow id="g1" sourceRef="ss" targetRef="a"/>
        <sequenceFlow id="g2" sourceRef="a" targetRef="b"/>
        <sequenceFlow id="g3" sourceRef="b" targetRef="se"/>
      </subProcess><boundaryEvent id="notice" name="notice" attachedToRef="sub"
        cancelActivity="false"/><task id="handle" name="handle"/>
      <endEvent id="e"/><endEvent id="ne"/>
      <sequenceFlow id="f1" sourceRef="s" targetRef="sub"/>
      <sequenceFlow id="f2" sourceRef="sub" targetRef="e"/>
      <sequenceFlow id="f3" sourceRef="notice" targetRef="handle"/>
      <sequenceFlow id="f4" sourceRef="handle" targetRef="ne"/>
    </process></definitions>)");
  assert(minera::check_alignment(
             log_from_variants({{"A", "B"},
                                {"A", "notice", "handle", "B"},
                                {"notice", "A", "B", "handle"}}),
             expanded_non_interrupting)
             .fitness == 1.0);
  assert(minera::check_conformance(
             log_from_variants({{"notice", "notice", "A", "B", "handle"}}),
             expanded_non_interrupting)
             .fitting_traces == 0);

  const auto nested = minera::parse_bpmn(R"(<definitions><process id="p">
    <startEvent id="s"/><subProcess id="outer">
      <startEvent id="os"/><subProcess id="inner">
        <startEvent id="is"/><task id="a" name="A"/><task id="b" name="B"/>
        <endEvent id="ie"/><sequenceFlow id="i1" sourceRef="is" targetRef="a"/>
        <sequenceFlow id="i2" sourceRef="a" targetRef="b"/>
        <sequenceFlow id="i3" sourceRef="b" targetRef="ie"/>
      </subProcess><endEvent id="oe"/>
      <sequenceFlow id="o1" sourceRef="os" targetRef="inner"/>
      <sequenceFlow id="o2" sourceRef="inner" targetRef="oe"/>
    </subProcess>
    <boundaryEvent id="interrupt" attachedToRef="outer"/>
    <task id="recover" name="recover"/><endEvent id="e"/><endEvent id="failed"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="outer"/>
    <sequenceFlow id="f2" sourceRef="outer" targetRef="e"/>
    <sequenceFlow id="f3" sourceRef="interrupt" targetRef="recover"/>
    <sequenceFlow id="f4" sourceRef="recover" targetRef="failed"/>
  </process></definitions>)");
  assert(minera::check_alignment(
             log_from_variants({{"A", "recover"}, {"A", "B"}}), nested)
             .fitness == 1.0);
  assert(minera::check_alignment(
             log_from_variants({{"A", "recover", "B"}}), nested)
             .fitness < 1.0);
}

void parse_bpmn_supports_inclusive_gateway_blocks() {
  // A structured inclusive split/join admits every non-empty branch subset,
  // including either serial interleaving when both branches are selected.
  const auto net = minera::parse_bpmn(R"(<definitions><process id="p">
    <startEvent id="s"/><inclusiveGateway id="split"/>
    <task id="a" name="a"/><task id="b" name="b"/>
    <inclusiveGateway id="join"/><endEvent id="e"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="split"/>
    <sequenceFlow id="f2" sourceRef="split" targetRef="a"/>
    <sequenceFlow id="f3" sourceRef="split" targetRef="b"/>
    <sequenceFlow id="f4" sourceRef="a" targetRef="join"/>
    <sequenceFlow id="f5" sourceRef="b" targetRef="join"/>
    <sequenceFlow id="f6" sourceRef="join" targetRef="e"/>
  </process></definitions>)");
  assert(minera::final_marking_reachable(net));
  const auto fitting = log_from_variants(
      {{"a"}, {"b"}, {"a", "b"}, {"b", "a"}});
  assert(minera::check_conformance(fitting, net).fitness == 1.0);
  assert(minera::check_alignment(fitting, net).fitness == 1.0);
  assert(minera::check_conformance(log_from_variants({{}}), net).fitness <
         1.0);
  assert(minera::check_alignment(log_from_variants({{"a", "a"}}), net)
             .fitness < 1.0);

  // The exporter emits the same structured shape.  A silent branch is a
  // direct split-to-join flow and still must not make the empty subset valid.
  const minera::ProcessTree tree(
      {"a", "b"},
      {minera::ProcessTreeOperator::kInclusiveChoice, 0,
       {minera::ProcessTreeNode::leaf(0),
        minera::ProcessTreeNode::tau(),
        minera::ProcessTreeNode::leaf(1)}});
  const auto xml = minera::to_bpmn(tree);
  const auto reread = minera::parse_bpmn(xml);
  assert(minera::final_marking_reachable(reread));
  const auto tree_fitting = log_from_variants(
      {{"a"}, {"b"}, {"a", "b"}, {"b", "a"}});
  assert(minera::check_conformance(tree_fitting, reread).fitness == 1.0);
  // Selecting only the silent branch is a valid non-empty subset, so the
  // visible empty trace remains in the language of this exported tree.
  // Greedy token replay may select every skip instead; use exact alignment
  // to verify the exported model's language.
  assert(minera::check_alignment(log_from_variants({{}}), reread).fitness ==
         1.0);

  // Nested inclusive blocks pair by reachability, not by gateway names.  The
  // inner block may select either activity or both while the outer block also
  // selects the sibling branch.
  const minera::ProcessTree nested(
      {"a", "b", "c"},
      {minera::ProcessTreeOperator::kInclusiveChoice, 0,
       {minera::ProcessTreeNode{
            minera::ProcessTreeOperator::kInclusiveChoice, 0,
            {minera::ProcessTreeNode::leaf(0),
             minera::ProcessTreeNode::leaf(1)}},
        minera::ProcessTreeNode::leaf(2)}});
  const auto nested_reread = minera::parse_bpmn(minera::to_bpmn(nested));
  const auto nested_fitting = log_from_variants(
      {{"a"}, {"b"}, {"a", "b"}, {"c"}, {"a", "c"}, {"c", "a"},
       {"a", "b", "c"}, {"c", "b", "a"}});
  assert(minera::check_conformance(nested_fitting, nested_reread).fitness ==
         1.0);
  assert(minera::check_alignment(nested_fitting, nested_reread).fitness ==
         1.0);
  assert(minera::check_conformance(log_from_variants({{}}), nested_reread)
             .fitness < 1.0);
}

void parse_bpmn_rejects_unsupported_models() {
  // Complex gateways remain outside the structured workflow-net contract.
  assert(throws([] {
    (void)minera::parse_bpmn(R"(<definitions><process id="p">
      <startEvent id="s"/><complexGateway id="g"/><endEvent id="e"/>
      <sequenceFlow id="f1" sourceRef="s" targetRef="g"/>
      <sequenceFlow id="f2" sourceRef="g" targetRef="e"/>
    </process></definitions>)");
  }));
  // A mixed-arity inclusive gateway cannot be paired without changing the
  // standard's activation and synchronization semantics.
  assert(throws([] {
    (void)minera::parse_bpmn(R"(<definitions><process id="p">
      <startEvent id="s"/><task id="p"/><task id="q"/>
      <inclusiveGateway id="mixed"/><task id="a"/><task id="b"/>
      <endEvent id="e"/>
      <sequenceFlow id="f1" sourceRef="s" targetRef="p"/>
      <sequenceFlow id="f2" sourceRef="s" targetRef="q"/>
      <sequenceFlow id="f3" sourceRef="p" targetRef="mixed"/>
      <sequenceFlow id="f4" sourceRef="q" targetRef="mixed"/>
      <sequenceFlow id="f5" sourceRef="mixed" targetRef="a"/>
      <sequenceFlow id="f6" sourceRef="mixed" targetRef="b"/>
      <sequenceFlow id="f7" sourceRef="a" targetRef="e"/>
      <sequenceFlow id="f8" sourceRef="b" targetRef="e"/>
    </process></definitions>)");
  }));
  // A sequence flow referencing a node that does not exist.
  assert(throws([] {
    (void)minera::parse_bpmn(R"(<definitions><process id="p">
      <startEvent id="s"/><endEvent id="e"/>
      <sequenceFlow id="f1" sourceRef="s" targetRef="ghost"/>
    </process></definitions>)");
  }));
  // A process without a start event converts like the reference: the source
  // place stays unconnected (test_bpmn_reference_parity.cpp checks the net).
  assert(!throws([] {
    (void)minera::parse_bpmn(R"(<definitions><process id="p">
      <task id="a" name="a"/><endEvent id="e"/>
      <sequenceFlow id="f1" sourceRef="a" targetRef="e"/>
    </process></definitions>)");
  }));
  // No process at all: like the reference, a net of just source and sink.
  {
    const auto empty = minera::parse_bpmn("<definitions/>");
    assert(empty.place_count() == 2 && empty.transitions().empty());
  }
  // Markup that is not well-formed, or uses an undeclared prefix, is refused.
  assert(throws([] { (void)minera::parse_bpmn("<definitions><process id=\"p\">"); }));
  assert(throws([] { (void)minera::parse_bpmn("<bpmn:definitions/>"); }));
}

// A weighted arc moves its weight in tokens: "a" puts two tokens on the
// middle place through one weight-2 arc (two repeated endpoints) and "b"
// takes both, so the middle place counts two consumed tokens and two wait
// samples per case, and the sink one.
void decorate_model_moves_arc_weights() {
  minera::PetriNet net;
  const auto source = net.add_place(), middle = net.add_place(), sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({"a", "b"});
  net.add_transition(0, {source}, {middle, middle});
  net.add_transition(1, {middle, middle}, {sink});
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "c1";
  for (const auto& [activity, timestamp] : std::vector<std::pair<std::string, std::string>>{
           {"a", "2024-01-01T10:00:00Z"}, {"b", "2024-01-01T10:01:00Z"}}) {
    minera::Event event;
    event.case_id = trace.case_id;
    event.activity = activity;
    event.timestamp = timestamp;
    trace.events.push_back(std::move(event));
  }
  log.traces.push_back(std::move(trace));
  const auto decoration = minera::decorate_model(log, net);
  assert(decoration.decorated_traces == 1);
  assert(decoration.place_counts[source] == 1);
  assert(decoration.place_counts[middle] == 2);
  assert(decoration.place_waits[middle].count == 2);
  assert(decoration.place_waits[middle].mean == 60.0);

  // Waits are exact gaps, as token replay's timedelta seconds: one
  // microsecond in 2024 is 1e-06, not the 9.5e-7 of two epoch doubles.
  auto micro = log;
  micro.traces.front().events[0].timestamp = "2024-01-01T10:00:00.000001Z";
  micro.traces.front().events[1].timestamp = "2024-01-01T10:00:00.000002Z";
  assert(minera::decorate_model(micro, net).place_waits[middle].min == 1e-06);

  // A weight whose wait samples would not fit one by one decorates too (as
  // runs of one value): two cases move 2^25 + 1 tokens each through the
  // middle place, after 60 s and 120 s.
  const std::uint64_t tokens = (std::uint64_t{1} << 25) + 1;
  const minera::TokenInteger big = tokens;
  net.set_ordinary_arc_weights(0, {}, {{big, false}, {0, false}});
  net.set_ordinary_arc_weights(1, {{big, false}, {0, false}}, {});
  minera::Trace slower = log.traces.front();
  slower.case_id = "c2";
  slower.events[1].timestamp = "2024-01-01T10:02:00Z";
  log.traces.push_back(std::move(slower));
  const auto weighted = minera::decorate_model(log, net);
  assert(weighted.decorated_traces == 2);
  assert(weighted.place_counts[middle] == 2 * tokens);
  const auto& waits = weighted.place_waits[middle];
  assert(waits.count == 2 * tokens);
  assert(waits.min == 60.0 && waits.max == 120.0);
  assert(waits.median == 90.0);  // the two middle samples are 60 and 120
  assert(waits.total == 60.0 * static_cast<double>(tokens) + 120.0 * static_cast<double>(tokens));
  assert(waits.mean == 90.0);
}

void decorate_model_counts_firings_and_waits() {
  // Three timed cases against the (perfectly fitting) inductive net: the
  // shared place after "a" collects one wait sample per case — the gap
  // between "a" and whichever branch follows.
  minera::EventLog log;
  const auto add_trace =
      [&](const char* id,
          std::vector<std::pair<std::string, std::string>> steps) {
        minera::Trace trace;
        trace.case_id = id;
        for (auto& [activity, timestamp] : steps) {
          minera::Event event;
          event.case_id = id;
          event.activity = activity;
          event.timestamp = timestamp;
          trace.events.push_back(std::move(event));
        }
        log.traces.push_back(std::move(trace));
      };
  add_trace("c1", {{"a", "2024-01-01T10:00:00Z"},
                   {"b", "2024-01-01T10:01:00Z"}});  // 60 s
  add_trace("c2", {{"a", "2024-01-02T10:00:00Z"},
                   {"b", "2024-01-02T10:03:00Z"}});  // 180 s
  add_trace("c3", {{"a", "2024-01-03T10:00:00Z"},
                   {"c", "2024-01-03T10:02:00Z"}});  // 120 s

  const auto tree = minera::discover_process_tree(log);
  const auto net = minera::to_petri_net(tree);
  const auto decoration = minera::decorate_model(log, net);

  assert(decoration.trace_count == 3);
  assert(decoration.decorated_traces == 3);

  const auto transition_of = [&](const std::string& name) {
    for (std::size_t t = 0; t < net.transitions().size(); ++t) {
      const auto& transition = net.transitions()[t];
      if (!transition.silent() &&
          net.activities()[*transition.activity] == name) {
        return t;
      }
    }
    assert(false);
    return std::size_t{0};
  };
  assert(decoration.transition_counts[transition_of("a")] == 3);
  assert(decoration.transition_counts[transition_of("b")] == 2);
  assert(decoration.transition_counts[transition_of("c")] == 1);

  // The place feeding "b" (shared with "c" by the exclusive choice) saw all
  // three tokens; its waits are the a→next gaps.
  const auto& b = net.transitions()[transition_of("b")];
  assert(b.inputs.size() == 1);
  const auto place = b.inputs.front();
  assert(decoration.place_counts[place] == 3);
  const auto& wait = decoration.place_waits[place];
  assert(wait.count == 3);
  assert(wait.min == 60.0);
  assert(wait.median == 120.0);
  assert(wait.max == 180.0);
  assert(wait.mean == 120.0);

  // The initial token is stamped with the case's first instant, so the source
  // place measures no artificial wait.
  assert(decoration.place_counts[net.source()] == 3);
  assert(decoration.place_waits[net.source()].max == 0.0);
}

void decorate_model_skips_deviating_and_untimed_traces() {
  // The net knows only {a, b}; the {a, x} trace deviates, so it contributes
  // nothing. Without timestamps the counts still tally but no waits appear.
  const auto fitting = log_from_variants({{"a", "b"}, {"a", "b"}});
  const auto tree = minera::discover_process_tree(fitting);
  const auto net = minera::to_petri_net(tree);

  const auto mixed = log_from_variants({{"a", "b"}, {"a", "x"}});
  const auto decoration = minera::decorate_model(mixed, net);
  assert(decoration.trace_count == 2);
  assert(decoration.decorated_traces == 1);
  for (std::size_t t = 0; t < net.transitions().size(); ++t) {
    const auto& transition = net.transitions()[t];
    if (transition.silent()) continue;
    assert(decoration.transition_counts[t] == 1);  // one clean a, one clean b
  }
  for (const auto& wait : decoration.place_waits) {
    assert(wait.count == 0);  // log_from_variants carries no timestamps
  }
}

void decorate_model_skips_activities_outside_the_model() {
  // Review V1: a trace with an activity the net lacks fits the token replay
  // (the replay skips the event, as pm4py's does) and is decorated with the
  // other events' firings; the skipped event fires nothing.
  minera::PetriNet net;
  const auto source = net.add_place(), middle = net.add_place(), sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({"a", "b"});
  net.add_transition(0, {source}, {middle});
  net.add_transition(1, {middle}, {sink});
  const auto log = log_from_variants({{"a", "x", "b"}, {"a", "b"}});
  const auto replay = minera::replay_token_diagnostics(log, net);
  assert(replay.fitting_traces == 2);
  const auto decoration = minera::decorate_model(log, net);
  assert(decoration.decorated_traces == 2);
  assert((decoration.transition_counts == std::vector<std::uint64_t>{2, 2}));
  assert(decoration.message.empty());
  const auto sequences = minera::token_replay_firing_sequences(net, {{"a", "x", "b"}, {"a", "c"}});
  assert(sequences[0] && sequences[0]->size() == 4 && (*sequences[0])[1].empty());
  assert(!sequences[1]);
}

void decorate_model_fits_parallel_optional_loops() {
  // Random cases over eight activities mine to a parallel of eight
  // xor(tau, loop(a, tau)) branches; closing them toward the sink spans
  // about 3^8 silent markings, past the replay's 4096-marking search. The
  // token replay fits every case, and the decoration must decorate them all
  // with that replay's firings, as pm4py's frequency decoration does.
  std::uint64_t state = 7;
  const auto next = [&](std::uint64_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return (state >> 33) % bound;
  };
  std::vector<std::vector<std::string>> variants;
  for (int c = 0; c < 300; ++c) {
    std::vector<std::string> variant;
    const auto length = 1 + next(10);
    for (std::uint64_t i = 0; i < length; ++i)
      variant.push_back(std::string(1, static_cast<char>('a' + next(8))));
    variants.push_back(std::move(variant));
  }
  const auto log = log_from_variants(variants);
  const auto tree = minera::discover_process_tree(log);
  assert(tree.root().op == minera::ProcessTreeOperator::kParallel);
  assert(tree.root().children.size() == 8);
  const auto net = minera::to_petri_net(tree);
  const auto replay = minera::replay_token_diagnostics(log, net);
  assert(replay.fitting_traces == log.traces.size());

  const auto decoration = minera::decorate_model(log, net);
  assert(decoration.trace_count == log.traces.size());
  assert(decoration.decorated_traces == log.traces.size());
  assert(decoration.capped_variants == 0);
  assert(decoration.message.empty());
  assert(decoration.transition_counts.size() == replay.transition_activations.size());
  for (std::size_t t = 0; t < decoration.transition_counts.size(); ++t)
    assert(decoration.transition_counts[t] == replay.transition_activations[t]);
  assert(decoration.place_counts[net.source()] == log.traces.size());

  // A reset arc on a fresh place changes no behaviour but sends the net to
  // the exhaustive extended-arc replay, whose bounded search cannot route
  // these variants: they are reported as capped, the remaining ones are
  // skipped after the first attempts, and the decoration says why.
  auto extended = net;
  extended.add_reset_arc(0, extended.add_place());
  assert(extended.has_extended_arcs());
  const auto capped = minera::decorate_model(log, extended);
  assert(capped.decorated_traces == 0);
  std::set<std::vector<std::string>> distinct(variants.begin(), variants.end());
  assert(capped.capped_variants == distinct.size());
  assert(capped.message.find("search bound") != std::string::npos);
  assert(capped.message.find("skipped") != std::string::npos);

  // Activities outside the model are skipped, as the token replay skips
  // them (Review V1): every branch can close silently, so these fit.
  const auto foreign = log_from_variants({{"x"}, {"y", "z"}});
  const auto skipped = minera::decorate_model(foreign, net);
  assert(skipped.decorated_traces == 2 && skipped.message.empty());

  // Nothing fits: the message says so instead of an unexplained zero.
  minera::PetriNet sequence;
  const auto start = sequence.add_place(), middle = sequence.add_place(), end = sequence.add_place();
  sequence.set_source(start);
  sequence.set_sink(end);
  sequence.set_activities({"a", "b"});
  sequence.add_transition(0, {start}, {middle});
  sequence.add_transition(1, {middle}, {end});
  const auto empty = minera::decorate_model(log_from_variants({{"b"}, {"a", "a"}}), sequence);
  assert(empty.decorated_traces == 0 && empty.capped_variants == 0);
  assert(empty.message == "no trace replays cleanly on this model, so it carries no decoration");
}

void ptml_round_trip_preserves_replay_behavior() {
  // A mined tree written as PTML and read back must accept the same language:
  // the perfectly fitting log still fits, by replay and by alignment.
  const auto log = log_from_variants(
      {{"a", "b", "c", "d"}, {"a", "c", "b", "d"}, {"a", "e", "d"}});
  const auto tree = minera::discover_process_tree(log);
  const auto ptml = minera::to_ptml(tree);
  assert(minera::looks_like_ptml(ptml));
  assert(!minera::looks_like_ptml(minera::to_bpmn(tree)));

  const auto reread = minera::parse_ptml(ptml);
  const auto net = minera::to_petri_net(reread);
  assert(minera::final_marking_reachable(net));
  assert(minera::check_conformance(log, net).fitness == 1.0);
  assert(minera::check_footprints(log, net).fitness == 1.0);
  assert(minera::check_alignment(log, net).fitness == 1.0);

  // A loop with several redo alternatives survives the three-child export
  // shape (the redos come back bundled under one exclusive choice).
  minera::ProcessTreeNode loop;
  loop.op = minera::ProcessTreeOperator::kLoop;
  loop.children.push_back(minera::ProcessTreeNode::leaf(0));
  loop.children.push_back(minera::ProcessTreeNode::leaf(1));
  loop.children.push_back(minera::ProcessTreeNode::leaf(2));
  const minera::ProcessTree looped({"work", "redo", "escalate"}, loop);
  const auto reread_loop = minera::parse_ptml(minera::to_ptml(looped));
  const auto loop_net = minera::to_petri_net(reread_loop);
  const auto loop_log = log_from_variants(
      {{"work"},
       {"work", "redo", "work"},
       {"work", "escalate", "work", "redo", "work"}});
  assert(minera::check_alignment(loop_log, loop_net).fitness == 1.0);
}

// A hand-written PTML the way other tools export it: a root attribute, the
// three-child loop shape with a non-silent exit, and an escaped label.
constexpr const char* kForeignPtml = R"(<?xml version="1.0"?>
<ptml>
  <processTree id="t" name="foreign" root="n0">
    <sequence id="n0" name=""/>
    <manualTask id="n1" name="register &amp; file"/>
    <xorLoop id="n2" name=""/>
    <manualTask id="n3" name="work"/>
    <manualTask id="n4" name="redo"/>
    <manualTask id="n5" name="close"/>
    <parentsNode id="e0" sourceId="n0" targetId="n1"/>
    <parentsNode id="e1" sourceId="n0" targetId="n2"/>
    <parentsNode id="e2" sourceId="n2" targetId="n3"/>
    <parentsNode id="e3" sourceId="n2" targetId="n4"/>
    <parentsNode id="e4" sourceId="n2" targetId="n5"/>
  </processTree>
</ptml>)";

void parse_ptml_reads_a_foreign_tree() {
  const auto tree = minera::parse_ptml(kForeignPtml);
  assert((tree.activities() == std::vector<std::string>{
              "register & file", "work", "redo", "close"}));

  // The loop's non-silent exit runs once when the loop ends: register, then
  // work (redo work)*, then close.
  const auto net = minera::to_petri_net(tree);
  const auto fitting = log_from_variants(
      {{"register & file", "work", "close"},
       {"register & file", "work", "redo", "work", "close"}});
  assert(minera::check_conformance(fitting, net).fitness == 1.0);
  assert(minera::check_alignment(fitting, net).fitness == 1.0);

  // Leaving the loop without its exit deviates.
  const auto broken = log_from_variants({{"register & file", "work"}});
  assert(minera::check_alignment(broken, net).fitness < 1.0);
}

void parse_ptml_rejects_malformed_trees() {
  // Inclusive choice is supported, but it still requires at least one child.
  assert(throws([] {
    (void)minera::parse_ptml(R"(<ptml><processTree id="t" root="n0">
      <or id="n0" name=""/>
    </processTree></ptml>)");
  }));
  // An edge referencing a node that does not exist.
  assert(throws([] {
    (void)minera::parse_ptml(R"(<ptml><processTree id="t" root="n0">
      <sequence id="n0" name=""/><manualTask id="n1" name="a"/>
      <parentsNode id="e0" sourceId="n0" targetId="ghost"/>
    </processTree></ptml>)");
  }));
  // A node with two parents is shared by both, as the reference reads it.
  {
    const auto shared = minera::parse_ptml(R"(<ptml><processTree id="t" root="n0">
      <sequence id="n0" name=""/><xor id="n1" name=""/>
      <manualTask id="n2" name="a"/>
      <parentsNode id="e0" sourceId="n0" targetId="n1"/>
      <parentsNode id="e1" sourceId="n0" targetId="n2"/>
      <parentsNode id="e2" sourceId="n1" targetId="n2"/>
    </processTree></ptml>)");
    assert(shared.root().children.size() == 2);
    assert(shared.root().children[1].op == minera::ProcessTreeOperator::kActivity);
  }
  // A tree without its root attribute, a node without a name, an unknown or
  // namespaced tag, and markup that is not well-formed are refused.
  assert(throws([] {
    (void)minera::parse_ptml(R"(<ptml><processTree id="t">
      <manualTask id="n0" name="a"/></processTree></ptml>)");
  }));
  assert(throws([] {
    (void)minera::parse_ptml(R"(<ptml><processTree id="t" root="n0">
      <manualTask id="n0"/></processTree></ptml>)");
  }));
  assert(throws([] {
    (void)minera::parse_ptml(R"(<ptml><processTree id="t" root="n0">
      <manualTask id="n0" name="a"/><andLoop id="n1" name=""/></processTree></ptml>)");
  }));
  assert(throws([] {
    (void)minera::parse_ptml(R"(<ptml xmlns="http://x"><processTree id="t" root="n0">
      <manualTask id="n0" name="a"/></processTree></ptml>)");
  }));
  assert(throws([] {
    (void)minera::parse_ptml(R"(<ptml><processTree id="t" root="n0">
      <manualTask id="n0" name="a"></processTree></ptml>)");
  }));
  // The last of several trees is the one read; a loop of four children is a
  // body with three redo alternatives.
  {
    const auto loop = minera::parse_ptml(R"(<ptml>
      <processTree id="t" root="n0"><manualTask id="n0" name="first"/></processTree>
      <processTree id="u" root="l"><xorLoop id="l" name=""/>
      <manualTask id="a" name="a"/><manualTask id="b" name="b"/>
      <manualTask id="c" name="c"/><manualTask id="d" name="d"/>
      <parentsNode sourceId="l" targetId="a"/><parentsNode sourceId="l" targetId="b"/>
      <parentsNode sourceId="l" targetId="c"/><parentsNode sourceId="l" targetId="d"/>
      </processTree></ptml>)");
    assert(loop.root().op == minera::ProcessTreeOperator::kLoop);
    assert(loop.root().children.size() == 4);
  }
  // An operator with no children.
  assert(throws([] {
    (void)minera::parse_ptml(R"(<ptml><processTree id="t" root="n0">
      <sequence id="n0" name=""/>
    </processTree></ptml>)");
  }));
  // No tree at all.
  assert(throws([] { (void)minera::parse_ptml("<ptml/>"); }));
}

void xes_export_round_trips_the_log() {
  // A log written by to_xes and read back by the XES importer must carry the
  // same cases, activities, resources, and timestamp clock fields — including
  // XML metacharacters in every field.
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "case <1> & \"two\"";
  minera::Event first;
  first.case_id = trace.case_id;
  first.activity = "check & <verify>";
  first.timestamp = "2024-03-01 10:00:00+02:00";  // offset form, space sep
  first.resource = "alice 'a'";
  minera::Event second;
  second.case_id = trace.case_id;
  second.activity = "ship";
  second.timestamp = "2024-03-01T09:30:00.250Z";
  trace.events = {first, second};
  log.traces.push_back(trace);

  const auto xes = minera::to_xes(log, "unit log");
  std::istringstream input(xes);
  const auto reread = minera::import_xes_event_log(input);

  assert(reread.trace_count() == 1);
  assert(reread.traces[0].case_id == trace.case_id);
  assert(reread.traces[0].events.size() == 2);
  assert(reread.traces[0].events[0].activity == first.activity);
  assert(reread.traces[0].events[0].resource == first.resource);
  assert(reread.traces[0].events[1].activity == second.activity);
  assert(reread.traces[0].events[1].resource.empty());

  // Export retains the offset. The default reference importer attaches UTC to
  // clock fields, whereas the Rust importer preserves the absolute instant.
  assert(xes.find("2024-03-01T10:00:00+02:00") != std::string::npos);
  assert(reread.traces[0].events[0].timestamp == "2024-03-01T10:00:00.000Z");
  assert(reread.traces[0].events[1].timestamp == "2024-03-01T09:30:00.250000Z");
  std::istringstream rust_input(xes);
  minera::XesImportOptions rust_options;
  rust_options.variant = minera::XesImportVariant::RUSTXES;
  const auto rust_reread = minera::import_xes_event_log(rust_input, rust_options);
  for (std::size_t i = 0; i < 2; ++i) {
    const auto before = minera::parse_timestamp(trace.events[i].timestamp);
    const auto after =
        minera::parse_timestamp(rust_reread.traces[0].events[i].timestamp);
    assert(before && after && *before == *after);
  }
  assert(rust_reread.traces[0].events[0].timestamp == "2024-03-01T08:00:00.000Z");
}

void xes_export_keeps_unparseable_timestamps_verbatim() {
  // A timestamp that isn't a recognizable instant must not be silently
  // dropped or emitted as an invalid <date>: it survives as a string
  // attribute under the same key, and an empty timestamp is omitted.
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "c1";
  minera::Event odd;
  odd.case_id = "c1";
  odd.activity = "a";
  odd.timestamp = "yesterday-ish";
  minera::Event untimed;
  untimed.case_id = "c1";
  untimed.activity = "b";
  trace.events = {odd, untimed};
  log.traces.push_back(trace);

  const auto xes = minera::to_xes(log);
  assert(xes.find("<string key=\"time:timestamp\" value=\"yesterday-ish\"/>") !=
         std::string::npos);
  assert(xes.find("<date") == std::string::npos);
  // No resource anywhere, so the org extension is not declared.
  assert(xes.find("org.xesext") == std::string::npos);

  // The importer re-orders events by timestamp (lexicographic fallback here),
  // so find them by activity rather than position.
  std::istringstream input(xes);
  const auto reread = minera::import_xes_event_log(input);
  assert(reread.traces[0].events.size() == 2);
  for (const auto& event : reread.traces[0].events) {
    assert(event.timestamp == (event.activity == "a" ? "yesterday-ish" : ""));
  }
}

void graph_counts_rework_cases() {
  // a repeats in the first case only, b in the second only; the third case
  // has no repeats at all.
  const auto log = log_from_variants(
      {{"a", "a", "b"}, {"a", "b", "b", "b"}, {"a", "b"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  assert(graph.rework_case_count("a") == 1);
  assert(graph.rework_case_count("b") == 1);
  assert(graph.rework_case_count("unknown") == 0);
}

std::uint64_t efg_count(const std::vector<minera::EventuallyFollowsEdge>& efg,
                        const minera::DirectlyFollowsGraph& graph,
                        std::string_view source, std::string_view target) {
  const auto s = graph.activity_id(source);
  const auto t = graph.activity_id(target);
  assert(s && t);
  for (const auto& edge : efg) {
    if (edge.source == *s && edge.target == *t) return edge.count;
  }
  return 0;
}

void eventually_follows_counts_every_later_occurrence() {
  // ⟨a,b,c⟩ contributes (a,b), (a,c), (b,c); ⟨a,c⟩ contributes (a,c) — so
  // a ↝ c is 2 even though a → c is direct only once.
  const auto log = log_from_variants({{"a", "b", "c"}, {"a", "c"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto efg = minera::discover_eventually_follows(log, graph);

  assert(efg.size() == 3);
  assert(efg_count(efg, graph, "a", "b") == 1);
  assert(efg_count(efg, graph, "a", "c") == 2);
  assert(efg_count(efg, graph, "b", "c") == 1);
  // Never observed in that order.
  assert(efg_count(efg, graph, "c", "a") == 0);
}

void eventually_follows_handles_repeated_activities() {
  // ⟨a,a,b⟩: the position pairs are (a,a), (a,b), (a,b).
  const auto log = log_from_variants({{"a", "a", "b"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto efg = minera::discover_eventually_follows(log, graph);

  assert(efg_count(efg, graph, "a", "a") == 1);
  assert(efg_count(efg, graph, "a", "b") == 2);
}

void alignment_precision_is_perfect_for_an_exact_model() {
  // A strict sequence model of its own log allows nothing extra at any
  // aligned state, so alignment-based precision is exactly 1.
  const auto log = log_from_variants({{"a", "b", "c"}});
  const auto net = minera::to_petri_net(minera::discover_process_tree(log));
  const auto alignment = minera::check_alignment(log, net);
  assert(alignment.computed);
  assert(alignment.fitness == 1.0);
  assert(alignment.precision == 1.0);
}

void alignment_precision_flags_unused_model_behavior() {
  // The model offers a choice of b or c after a, but this log only ever takes
  // b: at the post-a state the model enables an activity the log never shows,
  // so precision drops below 1 while fitness stays perfect.
  const auto model_log = log_from_variants({{"a", "b"}, {"a", "c"}});
  const auto net =
      minera::to_petri_net(minera::discover_process_tree(model_log));
  const auto narrow = log_from_variants({{"a", "b"}});
  const auto alignment = minera::check_alignment(narrow, net);
  assert(alignment.computed);
  assert(alignment.fitness == 1.0);
  assert(alignment.precision < 1.0);
  assert(alignment.precision > 0.0);
}

void alignment_precision_survives_a_deviating_log() {
  // "x" is not in the model at all; the alignment explains it as a log move
  // and precision is still measured at the genuinely reached states.
  const auto model_log = log_from_variants({{"a", "b"}});
  const auto net =
      minera::to_petri_net(minera::discover_process_tree(model_log));
  const auto deviating = log_from_variants({{"a", "x", "b"}});
  const auto alignment = minera::check_alignment(deviating, net);
  assert(alignment.computed);
  assert(alignment.fitness < 1.0);
  assert(alignment.precision > 0.0 && alignment.precision <= 1.0);

  // The JSON contract: the alignments object carries the precision by name.
  const auto graph = minera::discover_directly_follows_graph(deviating);
  const auto json = minera::alignment_json(alignment, graph);
  assert(json.find("\"precision\": ") != std::string::npos);
}

void playout_generates_perfectly_fitting_logs() {
  // A model with a choice and a parallel block. Every simulated trace must
  // replay perfectly on the net it came from, and 50 cases are plenty for
  // both parallel orders (or the choice branch) to show up.
  const auto log = log_from_variants(
      {{"a", "b", "c", "d"}, {"a", "c", "b", "d"}, {"a", "e", "d"}});
  const auto net = minera::to_petri_net(minera::discover_process_tree(log));

  minera::PlayoutOptions options;
  options.traces = 50;
  const auto generated = minera::playout(net, options);

  assert(generated.trace_count() == 50);
  assert(generated.traces.front().case_id == "0");  // the reference envelope
  assert(minera::check_conformance(generated, net).fitness == 1.0);
  const auto graph = minera::discover_directly_follows_graph(generated);
  assert(graph.variants().size() >= 2);

  // Timestamps parse and strictly increase within a case, so the generated
  // log survives a time-ordering importer unchanged.
  for (const auto& trace : generated.traces) {
    double previous = -1.0;
    for (const auto& event : trace.events) {
      const auto instant = minera::parse_timestamp(event.timestamp);
      assert(instant && *instant > previous);
      previous = *instant;
    }
  }

  // The same seed replays the same log.
  const auto replayed = minera::playout(net, options);
  for (std::size_t i = 0; i < generated.traces.size(); ++i) {
    assert(generated.traces[i].events.size() ==
           replayed.traces[i].events.size());
    for (std::size_t j = 0; j < generated.traces[i].events.size(); ++j) {
      assert(generated.traces[i].events[j].activity ==
             replayed.traces[i].events[j].activity);
    }
  }
}

void playout_simulates_an_imported_model() {
  // The foreign net has one visible activity and a silent router, so every
  // simulated case is exactly ⟨"a & go"⟩.
  const auto net = minera::parse_pnml(kForeignPnml);
  minera::PlayoutOptions options;
  options.traces = 5;
  const auto generated = minera::playout(net, options);
  assert(generated.trace_count() == 5);
  for (const auto& trace : generated.traces) {
    assert(trace.events.size() == 1);
    assert(trace.events[0].activity == "a & go");
  }
}

void extensive_playout_enumerates_the_language() {
  // sequence(a, xor(b, e-loop), d)-ish model: variants {a b d}, {a e d},
  // {a e e d}, … — the enumeration must list exactly the distinct traces the
  // model allows within the length bound, shortest first, each once.
  const auto log = log_from_variants(
      {{"a", "b", "d"}, {"a", "e", "d"}, {"a", "e", "e", "d"}});
  const auto net = minera::to_petri_net(minera::discover_process_tree(log));

  minera::ExtensivePlayoutOptions options;
  options.max_length = 5;
  const auto generated = minera::extensive_playout(net, options);

  // Every enumerated trace fits, no two are alike, lengths never decrease.
  assert(minera::check_conformance(generated, net).fitness == 1.0);
  std::set<std::vector<std::string>> distinct;
  std::size_t previous_length = 0;
  for (const auto& trace : generated.traces) {
    assert(distinct.insert(activity_names(trace)).second);
    assert(trace.events.size() >= previous_length);
    assert(trace.events.size() <= options.max_length);
    previous_length = trace.events.size();
  }
  // The three observed variants are in the language, plus the deeper loop
  // unrolling {a e e e d} the log never showed.
  assert(distinct.count({"a", "b", "d"}) == 1);
  assert(distinct.count({"a", "e", "d"}) == 1);
  assert(distinct.count({"a", "e", "e", "d"}) == 1);
  assert(distinct.count({"a", "e", "e", "e", "d"}) == 1);

  // A tighter length bound trims the language accordingly.
  options.max_length = 3;
  const auto short_traces = minera::extensive_playout(net, options);
  for (const auto& trace : short_traces.traces) {
    assert(trace.events.size() <= 3);
  }
  assert(short_traces.trace_count() >= 2);  // {a b d} and {a e d}

  // The trace cap keeps an infinite language finite, shortest members first.
  options.max_length = 100;
  options.max_traces = 4;
  assert(minera::extensive_playout(net, options).trace_count() == 4);
}

void performance_spectrum_finds_pattern_occurrences() {
  minera::EventLog log;
  const auto add_trace =
      [&](const char* id,
          std::vector<std::pair<std::string, std::string>> steps) {
        minera::Trace trace;
        trace.case_id = id;
        for (auto& [activity, timestamp] : steps) {
          minera::Event event;
          event.case_id = id;
          event.activity = activity;
          event.timestamp = timestamp;
          trace.events.push_back(std::move(event));
        }
        log.traces.push_back(std::move(trace));
      };
  // c1 runs a→b once, with an unrelated activity in between (ignored by the
  // projection); c2 runs the pattern backwards (no match); c3 loops, so both
  // iterations count.
  add_trace("c1", {{"a", "2024-01-01T10:00:00.125Z"},
                   {"x", "2024-01-01T10:02:00Z"},
                   {"b", "2024-01-01T10:05:00.375Z"}});
  add_trace("c2", {{"b", "2024-01-02T10:00:00Z"},
                   {"a", "2024-01-02T10:05:00Z"}});
  add_trace("c3", {{"a", "2024-01-03T10:00:00Z"},
                   {"b", "2024-01-03T10:01:00Z"},
                   {"a", "2024-01-03T10:02:00Z"},
                   {"b", "2024-01-03T10:03:00Z"}});

  const auto spectrum =
      minera::compute_performance_spectrum(log, {"a", "b"});
  assert((spectrum.activities == std::vector<std::string>{"a", "b"}));
  // c1 once; c3's projection a b a b has windows [a b], [b a], [a b] — two.
  assert(spectrum.observations.size() == 3);
  assert(spectrum.observations[0].case_id == "c1");
  assert(spectrum.observations[0].instants[1] -
             spectrum.observations[0].instants[0] ==
         300.25);
  assert(spectrum.observations[1].case_id == "c3");
  assert(spectrum.observations[2].case_id == "c3");

  // A one-step pattern has no flow to show.
  assert(throws(
      [&] { (void)minera::compute_performance_spectrum(log, {"a"}); }));

  // The JSON export embeds the spectrum for the frontend/CLI contract.
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto json = minera::analysis_json(
      "t", log, graph, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, &spectrum);
  assert(json.find("\"performance_spectrum\": {") != std::string::npos);
  assert(json.find("\"instants\": [") != std::string::npos);
  const auto instants_begin = json.find("\"instants\": [") + 13;
  const auto second_instant = json.find(',', instants_begin) + 1;
  assert(std::stod(json.substr(instants_begin)) ==
         spectrum.observations.front().instants[0]);
  assert(std::stod(json.substr(second_instant)) ==
         spectrum.observations.front().instants[1]);
  std::ostringstream precise_output;
  precise_output.precision(3);
  minera::write_analysis_json(
      precise_output, "t", log, graph, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, &spectrum);
  assert(precise_output.precision() == 3);
  assert(precise_output.str().find("1704103200.125") != std::string::npos);

  minera::PerformanceSpectrumOptions disconnected_options;
  disconnected_options.variant =
      minera::PerformanceSpectrumVariant::kDisconnected;
  const auto disconnected = minera::compute_performance_spectrum(
      log, {"a", "b"}, disconnected_options);
  assert(disconnected.variant ==
         minera::PerformanceSpectrumVariant::kDisconnected);
  assert(!disconnected.observations.empty());
  assert(disconnected.observations.front().activities.size() >= 2);
  const auto disconnected_json = minera::analysis_json(
      "t", log, graph, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, &disconnected);
  assert(disconnected_json.find("\"variant\": \"disconnected\"") !=
         std::string::npos);
  assert(disconnected_json.find("\"activities\": [\"a\", \"b\"]") !=
         std::string::npos);

  minera::PerformanceSpectrumOptions dataframe_options;
  dataframe_options.variant = minera::PerformanceSpectrumVariant::kDataframe;
  const auto dataframe = minera::compute_performance_spectrum(
      log, {"a", "b"}, dataframe_options);
  const auto dataframe_json = minera::analysis_json(
      "t", log, graph, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, &dataframe);
  assert(dataframe_json.find("\"variant\": \"dataframe\"") !=
         std::string::npos);
  assert(dataframe_json.find("\"activity_attribute\": \"activity\"") !=
         std::string::npos);
}

void json_export_carries_the_eventually_follows_contract() {
  // The frontend reads "eventually_follows" by name and expects the same
  // {source, target, count} shape as "edges".
  const auto log = log_from_variants({{"a", "b"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto efg = minera::discover_eventually_follows(log, graph);
  const auto json =
      minera::analysis_json("t", log, graph, nullptr, nullptr, nullptr,
                            nullptr, nullptr, nullptr, nullptr, &efg);
  assert(json.find("\"eventually_follows\": [") != std::string::npos);
  assert(json.find("{\"source\": 0, \"target\": 1, \"count\": 1}") !=
         std::string::npos);
}

void json_export_carries_the_conformance_contract() {
  // The frontend reads these keys by name, so guard them against renames. The
  // "conformance" object is keyed by miner id, each carrying a token-replay and
  // an alignment result.
  const auto log = log_from_variants({{"a", "b"}, {"a", "c"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto tree = minera::discover_process_tree(log);
  const auto net = minera::to_petri_net(tree);
  const std::vector<minera::ModelConformance> conformance = {
      {"inductive", minera::final_marking_reachable(net),
       minera::check_conformance(log, net), minera::check_footprints(log, net),
       minera::check_alignment(log, net)},
  };

  const auto json =
      minera::analysis_json("test", log, graph, &tree, nullptr, nullptr,
                            &conformance);
  for (const char* key : {"\"conformance\"", "\"inductive\"", "\"sound\"",
                          "\"token_replay\"", "\"footprints\"", "\"log_only\"",
                          "\"model_only\"", "\"shared_relations\"",
                          "\"alignments\"", "\"fitness\"",
                          "\"precision\"", "\"generalization\"",
                          "\"simplicity\"", "\"fitting_traces\"",
                          "\"trace_count\"", "\"missing\"", "\"remaining\"",
                          "\"computed\"", "\"exhausted\"", "\"variants\""}) {
    assert(json.find(key) != std::string::npos);
  }

  // Conformance is omitted when not supplied (older-export compatibility).
  const auto without = minera::analysis_json("test", log, graph, &tree);
  assert(without.find("\"conformance\"") == std::string::npos);
}

void conformance_handles_an_empty_log() {
  const minera::EventLog empty;
  const auto tree = minera::discover_process_tree(empty);
  const auto conformance = minera::check_conformance(empty, tree);
  assert(conformance.trace_count == 0);
  assert(conformance.fitting_traces == 0);
  minera::TokenReplayOptions backwards;
  backwards.variant = minera::TokenReplayVariant::BACKWARDS;
  const auto legacy = minera::check_conformance(empty, tree, backwards);
  assert(legacy.trace_count == 0);
  assert(legacy.fitting_traces == 0);
}

void temporal_behavioral_json_validates_and_serializes_batches() {
  minera::EventLog log;
  for (std::size_t i = 0; i < 10; ++i) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(i);
    minera::Event event;
    event.case_id = trace.case_id;
    event.activity = "a";
    event.resource = "r";
    event.timestamp = std::string("1970-01-01T00:00:") +
                      (i < 10 ? "0" : "") + std::to_string(i) + "Z";
    trace.events.push_back(std::move(event));
    log.traces.push_back(std::move(trace));
  }
  // Add a second activity so spectrum activity registration can be checked.
  minera::Trace extra;
  extra.case_id = "extra";
  minera::Event extra_a;
  extra_a.case_id = "extra";
  extra_a.activity = "a";
  extra_a.timestamp = "1970-01-01T00:00:30Z";
  extra.events.push_back(std::move(extra_a));
  minera::Event extra_event;
  extra_event.case_id = "extra";
  extra_event.activity = "b";
  extra_event.timestamp = "1970-01-01T00:01:00Z";
  extra.events.push_back(std::move(extra_event));
  log.traces.push_back(std::move(extra));
  const auto graph = minera::discover_directly_follows_graph(log);

  minera::BatchDiscovery discovery;
  discovery.groups.emplace_back();
  auto& group = discovery.groups.back();
  group.activity = "a";
  group.resource = "r";
  group.batch_count = 5;
  group.event_count = 10;
  for (std::size_t batch_index = 0; batch_index < 5; ++batch_index) {
    minera::Batch batch;
    batch.type = static_cast<minera::BatchType>(batch_index);
    batch.start = 1704103200.125 + static_cast<double>(batch_index * 2);
    batch.complete = batch.start + 1.5;
    for (std::size_t member = 0; member < 2; ++member) {
      const auto event_index = batch_index * 2 + member;
      double start = batch.start + member * 0.5;
      double complete = start + 0.5;
      if (batch_index == 0) {
        start = batch.start;
        complete = batch.start + 1.5;
      } else if (batch_index == 1) {
        start = batch.start;
        complete = batch.start + 1.0 + member * 0.25;
      } else if (batch_index == 2) {
        start = batch.start + member * 0.25;
        complete = batch.start + 1.5;
      } else if (batch_index == 4) {
        start = batch.start + member * 0.1;
        complete = batch.start + 1.0 + member * 0.1;
      }
      batch.events.push_back({start, complete,
                              "c" + std::to_string(event_index), event_index,
                              0});
    }
    group.batches.push_back(std::move(batch));
  }
  const auto json = minera::analysis_json("t", log, graph, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          nullptr, nullptr, &discovery);
  assert(json.find("\"batch_discovery\": {\"groups\"") != std::string::npos);
  assert(json.find("\"variant\": \"log\"") != std::string::npos);
  for (const auto type : {"simultaneous", "batching_on_start",
                          "batching_on_end", "sequential", "concurrent"}) {
    assert(json.find(std::string("\"type\": \"") + type + "\"") !=
           std::string::npos);
  }
  assert(json.find("\"batch_count\": 5") != std::string::npos);
  assert(json.find("\"start\": 1704103200.125, \"complete\": 1704103201.625") !=
         std::string::npos);

  // Validation runs before any bytes are emitted.
  minera::PerformanceSpectrum malformed_spectrum;
  malformed_spectrum.activities = {"a", "b"};
  malformed_spectrum.observations.push_back({"c0", {1.0}, {"a"}});
  std::ostringstream out;
  out << "sentinel";
  bool threw = false;
  try {
    minera::write_analysis_json(out, "t", log, graph, nullptr, nullptr,
                                nullptr, nullptr, nullptr, nullptr, nullptr,
                                nullptr, nullptr, nullptr, &malformed_spectrum);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
  assert(out.str() == "sentinel");

  auto malformed_batch = discovery;
  malformed_batch.groups[0].event_count = 9;
  out.str("");
  out.clear();
  out << "sentinel";
  threw = false;
  try {
    minera::write_analysis_json(out, "t", log, graph, nullptr, nullptr,
                                nullptr, nullptr, nullptr, nullptr, nullptr,
                                nullptr, nullptr, nullptr, nullptr, nullptr,
                                nullptr, nullptr, nullptr, nullptr, nullptr,
                                nullptr, nullptr, nullptr, nullptr, nullptr,
                                nullptr, nullptr, nullptr, nullptr,
                                nullptr, nullptr, &malformed_batch);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
  assert(out.str() == "sentinel");

  minera::PerformanceSpectrumOptions disconnected_options;
  disconnected_options.variant =
      minera::PerformanceSpectrumVariant::kDisconnected;
  const auto disconnected = minera::compute_performance_spectrum(
      log, {"a", "b"}, disconnected_options);
  const auto rejects_before_output = [&](const auto& artifact, bool spectrum_artifact) {
    out.str("");
    out.clear();
    out << "sentinel";
    bool rejected = false;
    try {
      if constexpr (std::is_same_v<std::decay_t<decltype(artifact)>,
                                   minera::PerformanceSpectrum>) {
        minera::write_analysis_json(
            out, "t", log, graph, nullptr, nullptr, nullptr, nullptr,
            nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
            &artifact);
      } else {
        minera::write_analysis_json(
            out, "t", log, graph, nullptr, nullptr, nullptr, nullptr,
            nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
            nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
            nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
            nullptr, nullptr, nullptr, &artifact);
      }
    } catch (const std::invalid_argument&) {
      rejected = true;
    }
    assert(rejected);
    assert(out.str() == "sentinel");
  };
  auto unknown_variant = disconnected;
  unknown_variant.variant = static_cast<minera::PerformanceSpectrumVariant>(99);
  rejects_before_output(unknown_variant, true);
  auto short_disconnected = disconnected;
  short_disconnected.observations.front().activities = {"a"};
  short_disconnected.observations.front().instants = {1.0};
  rejects_before_output(short_disconnected, true);
  auto bad_offset = disconnected;
  bad_offset.observations.front().pattern_offset = 99;
  rejects_before_output(bad_offset, true);

  auto bad_min = discovery;
  bad_min.options.min_batch_size = 3;
  rejects_before_output(bad_min, false);
  auto bad_type = discovery;
  bad_type.groups[0].batches[0].type = minera::BatchType::kConcurrent;
  rejects_before_output(bad_type, false);
  auto bad_enum = discovery;
  bad_enum.groups[0].batches[0].type =
      static_cast<minera::BatchType>(99);
  rejects_before_output(bad_enum, false);
  auto bad_tie = discovery;
  minera::BatchGroup second = bad_tie.groups[0];
  second.activity = "b";
  bad_tie.groups.push_back(std::move(second));
  rejects_before_output(bad_tie, false);
}

// Counts activity-bearing alignment moves of a given type. Silent model moves
// are routing steps rather than activity deviations.
std::size_t count_moves(const minera::VariantAlignment& variant,
                        minera::AlignmentMoveType type) {
  return static_cast<std::size_t>(std::count_if(
      variant.moves.begin(), variant.moves.end(),
      [&](const minera::AlignmentMove& move) {
        return move.type == type &&
               (type != minera::AlignmentMoveType::kModel ||
                !move.activity.empty());
      }));
}

void alignment_is_perfect_for_every_operator() {
  // The inductive miner yields a perfectly fitting model, so every trace must
  // align at cost 0 — only synchronous and silent-routing moves. This walks
  // the AND-join and loop-redo routing the same way the token-replay test does.
  const std::vector<std::vector<std::vector<std::string>>> logs = {
      {{"a", "b", "c"}},                                    // sequence
      {{"a", "b", "d"}, {"a", "c", "d"}},                   // exclusive choice
      {{"a", "b", "c", "d"}, {"a", "c", "b", "d"}},         // parallel
      {{"a"}, {"a", "b", "a"}, {"a", "b", "a", "b", "a"}},  // loop
      {{}, {"a"}, {"a", "a"}},                              // optional + self loop
      {{"a", "b"}, {"b", "c"}, {"c", "a"}},                 // flower fallback
  };
  for (const auto& variants : logs) {
    const auto log = log_from_variants(variants);
    const auto tree = minera::discover_process_tree(log);
    const auto alignment = minera::check_alignment(log, tree);
    assert(alignment.fitness > 0.9999);
    assert(alignment.total_cost == 0);
    assert(alignment.fitting_traces == alignment.trace_count);
    for (const auto& variant : alignment.variants) {
      assert(variant.cost == 0);
      assert(count_moves(variant, minera::AlignmentMoveType::kLog) == 0);
      assert(count_moves(variant, minera::AlignmentMoveType::kModel) == 0);
      // Every observed event is explained by a synchronous move.
      assert(count_moves(variant, minera::AlignmentMoveType::kSynchronous) ==
             variant.activities.size());
    }
  }
}

void alignment_diagnoses_a_skipped_activity() {
  // Model is a strict a -> b -> c sequence; the trace skips b. The optimal
  // alignment keeps a and c synchronous and inserts a model move for b.
  const auto model_log = log_from_variants({{"a", "b", "c"}});
  const auto tree = minera::discover_process_tree(model_log);

  const auto deviating = log_from_variants({{"a", "c"}});
  const auto alignment = minera::check_alignment(deviating, tree);

  assert(alignment.fitting_traces == 0);
  assert(alignment.fitness < 1.0);
  assert(!alignment.variants.empty());
  const auto& variant = alignment.variants.front();
  assert(variant.cost == 1);  // one visible model move for the skipped b
  assert(count_moves(variant, minera::AlignmentMoveType::kModel) == 1);
  assert(count_moves(variant, minera::AlignmentMoveType::kSynchronous) == 2);
  // The model move names the activity the trace skipped.
  const auto model_move = std::find_if(
      variant.moves.begin(), variant.moves.end(),
      [](const minera::AlignmentMove& m) {
        return m.type == minera::AlignmentMoveType::kModel;
      });
  assert(model_move != variant.moves.end() && model_move->activity == "b");
}

void alignment_diagnoses_an_inserted_activity() {
  // The model knows only a -> b; the trace inserts an unmodeled z, which can
  // only be explained by a log move.
  const auto model_log = log_from_variants({{"a", "b"}});
  const auto tree = minera::discover_process_tree(model_log);

  const auto foreign = log_from_variants({{"a", "z", "b"}});
  const auto alignment = minera::check_alignment(foreign, tree);

  assert(alignment.fitting_traces == 0);
  assert(!alignment.variants.empty());
  const auto& variant = alignment.variants.front();
  assert(variant.cost == 1);  // one log move for the inserted z
  assert(count_moves(variant, minera::AlignmentMoveType::kLog) == 1);
  assert(count_moves(variant, minera::AlignmentMoveType::kSynchronous) == 2);
  const auto log_move = std::find_if(
      variant.moves.begin(), variant.moves.end(),
      [](const minera::AlignmentMove& m) {
        return m.type == minera::AlignmentMoveType::kLog;
      });
  assert(log_move != variant.moves.end() && log_move->activity == "z");
}

void json_export_carries_the_alignment_contract() {
  // A deviating trace makes the per-move alignment keys appear in the JSON, so
  // guard those against renames too.
  const auto model_log = log_from_variants({{"a", "b", "c"}});
  const auto tree = minera::discover_process_tree(model_log);
  const auto net = minera::to_petri_net(tree);
  const auto deviating = log_from_variants({{"a", "c"}});
  const auto graph = minera::discover_directly_follows_graph(deviating);
  const std::vector<minera::ModelConformance> conformance = {
      {"inductive", minera::final_marking_reachable(net),
       minera::check_conformance(deviating, net),
       minera::check_footprints(deviating, net),
       minera::check_alignment(deviating, net)},
  };

  const auto json = minera::analysis_json("test", deviating, graph, &tree,
                                          nullptr, nullptr, &conformance);
  for (const char* key : {"\"alignments\"", "\"total_cost\"", "\"moves\"",
                          "\"cost\"", "\"type\"", "\"model\"", "\"sync\"",
                          "\"variant\"", "\"diagnostics\"",
                          "\"optimal_alignments\"", "\"activity_attribute\""}) {
    assert(json.find(key) != std::string::npos);
  }

  const minera::ProcessTree tau_tree({}, minera::ProcessTreeNode::tau());
  const auto tau_net = minera::to_petri_net(tau_tree);
  const auto unknown = log_from_variants({{"unknown"}});
  const auto tau_graph = minera::discover_directly_follows_graph(unknown);
  minera::AlignmentOptions tau_options;
  tau_options.variant = minera::AlignmentVariant::kStateEquationAStar;
  const auto tau_json = minera::alignment_json(
      minera::check_alignment(unknown, tau_net, tau_options), tau_graph);
  assert(tau_json.find("\"activity\": null") != std::string::npos);
  assert(tau_json.find("\"silent\": true") != std::string::npos);
}

void final_marking_reachability_keeps_exhausted_apart() {
  // Review V1. A silent pump p1 -> p1 + q that is never drained gives an
  // unbounded cost-0 silent closure, so the uniform-cost run never reaches
  // the visible `a` (one firing away). The marking-equation A* prunes the
  // pumped markings; where that equation does not describe firing (a reset
  // arc, two weighted input arcs on one place) a breadth-first search over
  // firing counts finds the run. An inhibitor arc keeps the marking
  // equation valid.
  using minera::FinalMarkingReachability;
  const auto pumped = [](int variant) {
    minera::PetriNet net;
    const auto source = net.add_place(), p1 = net.add_place(), q = net.add_place(),
               sink = net.add_place(), empty = net.add_place();
    net.set_activities({"a"});
    net.add_transition(std::nullopt, {source}, {p1});
    net.add_transition(std::nullopt, {p1}, {p1, q});
    const auto a = net.add_transition(0, {p1}, {sink});
    if (variant == 1) net.add_inhibitor_arc(a, empty);
    if (variant == 2) {
      const auto y = net.add_place();
      const auto dead = net.add_transition(std::nullopt, {y, y}, {sink});
      minera::PetriArcWeight two{};
      two.magnitude = 2;
      net.set_ordinary_arc_weights(dead, {two, two}, {});
    }
    if (variant == 3) net.add_reset_arc(a, net.add_place());
    net.set_source(source);
    net.set_sink(sink);
    return net;
  };
  for (int variant = 0; variant < 4; ++variant) {
    const auto net = pumped(variant);
    assert(minera::final_marking_reachable(net));
    assert(minera::final_marking_reachability(net) == FinalMarkingReachability::kReachable);
  }
  // No run reaches the sink: a bounded net is unreachable, the pumped one
  // runs out of states without deciding.
  minera::PetriNet bounded;
  {
    const auto source = bounded.add_place(), sink = bounded.add_place(), stuck = bounded.add_place();
    bounded.set_activities({"a"});
    const auto a = bounded.add_transition(0, {source}, {stuck});
    bounded.add_reset_arc(a, sink);
    bounded.set_source(source);
    bounded.set_sink(sink);
  }
  assert(minera::final_marking_reachability(bounded) == FinalMarkingReachability::kUnreachable);
  minera::PetriNet endless;
  {
    const auto source = endless.add_place(), p1 = endless.add_place(), q = endless.add_place(),
               sink = endless.add_place();
    endless.set_activities({"a"});
    endless.add_transition(std::nullopt, {source}, {p1});
    const auto pump = endless.add_transition(std::nullopt, {p1}, {p1, q});
    endless.add_reset_arc(pump, sink);
    endless.set_source(source);
    endless.set_sink(sink);
  }
  assert(minera::final_marking_reachability(endless) == FinalMarkingReachability::kExhausted);
  assert(!minera::final_marking_reachable(endless));
  // Review W1-3. A pump onto the sink that a silent drain can always empty
  // (source → τ → source + sink, sink → τ, a: source + sink → sink) keeps the
  // marking equation feasible everywhere, so the pruned A* starves on its
  // equal-f ties; the reachability search then falls back to breadth-first
  // and finds τ, a. The alignment preflight kept its A* outcome until round
  // MQ, which puts the marking equation's cheapest firings in order: τ, a.
  minera::PetriNet drained;
  {
    const auto source = drained.add_place(), sink = drained.add_place();
    drained.set_activities({"a"});
    drained.add_transition(std::nullopt, {source}, {source, sink});
    drained.add_transition(std::nullopt, {sink}, {});
    drained.add_transition(0, {source, sink}, {sink});
    drained.set_source(source);
    drained.set_sink(sink);
  }
  assert(minera::final_marking_reachability(drained) == FinalMarkingReachability::kReachable);
  assert(minera::final_marking_reachable(drained));
  assert(minera::final_marking_reachable(drained, std::function<bool()>{}));
  assert(minera::final_marking_reachability(drained, {1, 0}, {0, 1}) ==
         FinalMarkingReachability::kReachable);
  const auto drained_alignment = minera::check_alignment(log_from_variants({{"a"}}), drained);
  assert(drained_alignment.computed && !drained_alignment.exhausted);
  assert(drained_alignment.total_cost == 0 && drained_alignment.fitting_traces == 1);
  // The JSON says "not decided" rather than only "unsound".
  minera::ModelConformance model;
  minera::set_model_soundness(model, FinalMarkingReachability::kExhausted);
  assert(!model.sound && model.reachability_exhausted);
  minera::set_model_soundness(model, FinalMarkingReachability::kUnreachable);
  assert(!model.sound && !model.reachability_exhausted);
}

void final_marking_reachability_reduces_block_structured_nets() {
  // Review AA2. A parallel split into 24 branches, each a choice between an
  // activity and a silent skip, has 2^24 interleavings: the capped searches
  // stopped at their budget (a 40-activity inductive net took 17 s and over
  // 4 GB). Structural reduction folds the branches and decides it at once.
  using minera::FinalMarkingReachability;
  minera::PetriNet wide;
  {
    const auto source = wide.add_place(), sink = wide.add_place();
    std::vector<std::size_t> starts, ends;
    std::vector<std::string> labels;
    for (std::size_t i = 0; i < 24; ++i) {
      starts.push_back(wide.add_place());
      ends.push_back(wide.add_place());
      labels.push_back("a" + std::to_string(i));
    }
    wide.set_activities(labels);
    wide.add_transition(std::nullopt, {source}, starts);
    for (std::size_t i = 0; i < 24; ++i) {
      wide.add_transition(i, {starts[i]}, {ends[i]});
      wide.add_transition(std::nullopt, {starts[i]}, {ends[i]});
    }
    wide.add_transition(std::nullopt, ends, {sink});
    wide.set_source(source);
    wide.set_sink(sink);
  }
  const auto started = std::chrono::steady_clock::now();
  assert(minera::final_marking_reachability(wide) == FinalMarkingReachability::kReachable);
  assert(minera::final_marking_reachable(wide));
  assert(std::chrono::steady_clock::now() - started < std::chrono::seconds(5));
  // A missing branch join token (the join also needs a place nothing marks)
  // stays unreachable: the reduction only folds, it never adds runs.
  minera::PetriNet blocked = wide;
  blocked.append_transition_arcs(blocked.transitions().size() - 1, {blocked.add_place()}, {});
  assert(minera::final_marking_reachability(blocked) == FinalMarkingReachability::kUnreachable);
  // A residue the reduction cannot decide is still searched: the split also
  // marks a place that only an endless silent pump touches, so the final
  // marking (that place empty) is unreachable but the uniform-cost search
  // runs out of states first. A cancel stops that search.
  minera::PetriNet pumped = wide;
  {
    const auto stuck = pumped.add_place(), counter = pumped.add_place();
    pumped.append_transition_arcs(0, {}, {stuck});
    pumped.add_transition(std::nullopt, {stuck}, {stuck, counter});
  }
  assert(minera::final_marking_reachability(pumped) == FinalMarkingReachability::kUnreachable);
  std::size_t polls = 0;
  const auto cancel_after = [&polls] { return ++polls > 10; };  // polled every 256 markings
  bool cancelled = false;
  try {
    (void)minera::final_marking_reachability(pumped, cancel_after);
  } catch (const minera::OperationCancelled&) {
    cancelled = true;
  }
  assert(cancelled);
  polls = 0;
  cancelled = false;
  try {
    (void)minera::final_marking_reachable(pumped, cancel_after);
  } catch (const minera::OperationCancelled&) {
    cancelled = true;
  }
  assert(cancelled);
}

void final_marking_reachable_distinguishes_sound_nets() {
  // A sound model's final marking is reachable; an Alpha net with concurrent end
  // activities overflows its sink and is not reachable.
  const auto sound = log_from_variants({{"a", "b", "c"}});
  assert(minera::final_marking_reachable(
      minera::to_petri_net(minera::discover_process_tree(sound))));

  const auto concurrent = log_from_variants({{"a", "b", "c"}, {"a", "c", "b"}});
  assert(!minera::final_marking_reachable(
      minera::discover_petri_net(concurrent)));
}

void alignment_scores_a_sound_alpha_net() {
  // The Alpha Miner yields a sound, perfectly-fitting net for an exclusive
  // choice (every run keeps a single token), so the log aligns at zero cost.
  // (A parallel log, by contrast, makes Alpha's shared sink unsound — both
  // branches deposit a token — which the aligner correctly refuses to score.)
  const auto log = log_from_variants({{"a", "b", "d"}, {"a", "c", "d"}});
  const auto net = minera::discover_petri_net(log);
  const auto alignment = minera::check_alignment(log, net);

  assert(alignment.computed);
  assert(alignment.fitness > 0.9999);
  assert(alignment.fitting_traces == alignment.trace_count);
}

void alignment_flags_an_unsound_net() {
  // A net whose only transition drains the source but produces nothing leaves
  // the sink unreachable — not a sound workflow net. The aligner must refuse to
  // score it rather than report a misleading number.
  minera::PetriNet net;
  const auto source = net.add_place();
  const auto sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({"a"});
  net.add_transition(0, {source}, {});  // consumes the source, produces nothing

  const auto log = log_from_variants({{"a"}});
  const auto alignment = minera::check_alignment(log, net);
  assert(!alignment.computed);
  assert(!alignment.exhausted);  // unreachable sink, not a search-bound timeout
  assert(alignment.variants.empty());
}

void alignment_prunes_an_unbounded_net_with_dead_growth() {
  // A reachable but unbounded net: a silent transition consumes the source and
  // produces the source back plus a token on an auxiliary place, so it can fire
  // forever, growing the marking without bound. The sink stays reachable (a
  // second silent transition drains the source to it), so the net clears the
  // soundness gate. The flooded markings can never reach the final marking (the
  // auxiliary tokens have no consumer), so the marking-equation heuristic
  // prunes every one of them and the alignment computes despite the flood —
  // plain Dijkstra used to exhaust its bound here.
  minera::PetriNet net;
  const auto source = net.add_place();
  const auto sink = net.add_place();
  const auto aux = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({});
  net.add_transition(std::nullopt, {source}, {source, aux});  // unbounded growth
  net.add_transition(std::nullopt, {source}, {sink});          // reaches the sink

  const auto log = log_from_variants({{"x"}});
  minera::AlignmentOptions options;
  options.variant = minera::AlignmentVariant::kStateEquationAStar;
  options.max_states = 1000;
  const auto alignment = minera::check_alignment(log, net, options);
  assert(alignment.computed);
  assert(!alignment.exhausted);
  // The best alignment is one log move for the unknown "x" plus the silent
  // model run to the sink.
  assert(alignment.total_cost == 1);
}

void alignment_flags_an_exhausted_search_on_an_unbounded_net() {
  // The pathological case even the marking-equation heuristic cannot prune: a
  // token-borrowing transition (gate -> gate + gate) makes the equation
  // believe the visible "x" is reachable at zero cost from every marking (its
  // incidence can conjure gate tokens that firing never could, since the gate
  // starts empty), while a source-preserving flood transition grows the
  // marking without bound and a drain keeps the flooded markings equation-
  // feasible. The whole flood sits at estimated cost zero ahead of the real
  // cost-one goal, so the aligner must hit its bound and report `exhausted`
  // (distinct from an unsound net) rather than spin forever or emit a
  // fabricated score.
  minera::PetriNet net;
  const auto source = net.add_place();
  const auto sink = net.add_place();
  const auto aux = net.add_place();
  const auto gate = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({"x"});
  net.add_transition(std::nullopt, {source}, {source, aux});  // unbounded growth
  net.add_transition(std::nullopt, {aux}, {});     // keeps the flood feasible
  net.add_transition(std::nullopt, {source}, {});  // balances the source
  net.add_transition(std::nullopt, {source}, {sink});  // reaches the sink
  net.add_transition(std::nullopt, {gate}, {gate, gate});  // fools the equation
  net.add_transition(0, {gate}, {sink});  // "x": never actually enabled

  const auto log = log_from_variants({{"x"}});
  minera::AlignmentOptions options;
  options.variant = minera::AlignmentVariant::kStateEquationAStar;
  options.max_states = 1000;
  const auto alignment = minera::check_alignment(log, net, options);
  assert(!alignment.computed);
  assert(alignment.exhausted);  // search bound hit, distinct from an unsound net
  assert(alignment.variants.empty());
  assert(alignment.fitting_traces == 0);
  assert(alignment.total_cost == 0);
}

void alignment_handles_an_empty_log() {
  const minera::EventLog empty;
  const auto tree = minera::discover_process_tree(empty);
  const auto alignment = minera::check_alignment(empty, tree);
  assert(alignment.trace_count == 0);
  assert(alignment.fitting_traces == 0);
  assert(alignment.total_cost == 0);
  assert(alignment.fitness > 0.9999);
}

void alignment_treats_an_empty_log_as_perfect_for_every_model() {
  // With no traces there is nothing to align, so the result must be trivially
  // perfect for every miner — never reported as unsound just because an empty
  // net's sink is unreachable.
  const minera::EventLog empty;
  const auto alpha = minera::discover_petri_net(empty);
  const auto heuristic = minera::to_petri_net(minera::discover_heuristics_net(empty));
  for (const auto* net : {&alpha, &heuristic}) {
    const auto alignment = minera::check_alignment(empty, *net);
    assert(alignment.computed);
    assert(alignment.trace_count == 0);
    assert(alignment.total_cost == 0);
    assert(alignment.fitness > 0.9999);
  }
}

void replay_degrades_gracefully_on_an_unbounded_silent_net() {
  // Token replay routes silent (tau) transitions to enable each visible step,
  // searching the silent reachability space. This net makes that space infinite:
  // a silent transition consumes the source and produces the source back plus a
  // token on an auxiliary place, so it can fire forever. The visible activity
  // "a" needs a token on a `gate` place that nothing ever produces, so the
  // silent search can never reach it and must lean on its bound to stop. Replay
  // must return a finite, deviating result (the forced firing creates missing
  // tokens) rather than spinning forever — this test would hang without the cap.
  minera::PetriNet net;
  const auto source = net.add_place();
  const auto sink = net.add_place();
  const auto aux = net.add_place();
  const auto gate = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({"a"});
  net.add_transition(std::nullopt, {source}, {source, aux});  // unbounded silent
  net.add_transition(0, {gate}, {sink});  // visible "a", gate never produced

  const auto log = log_from_variants({{"a"}});
  const auto replay = minera::check_conformance(log, net);
  assert(replay.trace_count == 1);
  assert(replay.missing > 0);       // the unreachable gate forces a token
  assert(replay.fitness < 1.0);     // so the trace does not fit
  assert(replay.fitting_traces == 0);
}

void heuristics_net_becomes_a_replayable_workflow_net() {
  // The Heuristic Miner emits a dependency graph; converting it to a workflow
  // net must yield a replayable model so both conformance methods work. A
  // strongly-sequential log (every dependency clears the 0.9 threshold)
  // converts to a clean chain — one place per edge, no silent routing at all —
  // that the log fits perfectly.
  const std::vector<std::vector<std::string>> sequence(12,
                                                       {"a", "b", "c", "d"});
  const auto log = log_from_variants(sequence);
  const auto heuristics = minera::discover_heuristics_net(log);
  const auto net = minera::to_petri_net(heuristics);

  // Source and sink plus a place per dependency edge.
  assert(net.place_count() == 2 + heuristics.edges.size());
  for (const auto& transition : net.transitions()) {
    assert(!transition.silent());
  }

  const auto replay = minera::check_conformance(log, net);
  assert(replay.fitness > 0.999);

  const auto alignment = minera::check_alignment(log, net);
  assert(alignment.computed);
  assert(alignment.fitness > 0.999);
}

void heuristics_net_stays_replayable_when_it_drops_edges() {
  // With a high threshold the Heuristic Miner drops weak dependencies, so the
  // log no longer fits perfectly — but the converted net must still replay and
  // align (a finite cost rather than a refusal).
  const auto log = log_from_variants(
      {{"a", "b", "d"}, {"a", "c", "d"}, {"a", "b", "d"}});
  const auto net = minera::to_petri_net(minera::discover_heuristics_net(log));

  const auto alignment = minera::check_alignment(log, net);
  assert(alignment.computed);
  assert(alignment.fitness >= 0.0 && alignment.fitness <= 1.0);
}

void heuristics_net_translates_an_and_split_and_join() {
  // b and c are concurrent between a and d, and the AND measure sees it: b and
  // c follow each other constantly relative to a's split. The translation must
  // wire a real AND split/join — the former one-token state machine could
  // replay only one branch, so every trace here counted as deviating.
  std::vector<std::vector<std::string>> variants(6, {"a", "b", "c", "d"});
  for (int i = 0; i < 6; ++i) variants.push_back({"a", "c", "b", "d"});
  const auto log = log_from_variants(variants);
  const auto heuristics = minera::discover_heuristics_net(log);
  const auto net = minera::to_petri_net(heuristics);

  // a fires both branch places at once; d waits for both.
  const auto* a = transition_for(net, "a");
  const auto* d = transition_for(net, "d");
  assert(a && d);
  assert(a->outputs.size() == 2);
  assert(d->inputs.size() == 2);

  assert(minera::check_conformance(log, net).fitness > 0.999);
  const auto alignment = minera::check_alignment(log, net);
  assert(alignment.computed);
  assert(alignment.fitness > 0.999);
}

void heuristics_net_keeps_exclusive_branches_exclusive() {
  // b and c never follow each other, so the AND measure keeps them in separate
  // bundles: after a exactly one of them may run. Both single-branch traces
  // fit; a trace running b *and* c must deviate.
  std::vector<std::vector<std::string>> variants(6, {"a", "b", "d"});
  for (int i = 0; i < 6; ++i) variants.push_back({"a", "c", "d"});
  const auto log = log_from_variants(variants);
  const auto net = minera::to_petri_net(minera::discover_heuristics_net(log));

  assert(minera::check_conformance(log, net).fitness > 0.999);
  const auto both = log_from_variants({{"a", "b", "c", "d"}});
  assert(minera::check_conformance(both, net).fitness < 1.0);
}

void heuristics_net_handles_a_self_loop() {
  // A self-loop dependency (a after a) must route done(a) back to ready(a) so
  // the converted net can replay the repetition rather than deadlock.
  const std::vector<std::vector<std::string>> looping(
      12, {"a", "a", "a", "b"});
  const auto log = log_from_variants(looping);
  const auto net = minera::to_petri_net(minera::discover_heuristics_net(log));

  const auto alignment = minera::check_alignment(log, net);
  assert(alignment.computed);
  assert(alignment.fitness > 0.999);
}

void importer_handles_a_header_only_log() {
  const auto path = write_temp_log("case_id,activity,timestamp\n");
  const auto log = minera::import_csv_event_log(path);
  assert(log.trace_count() == 0);
  assert(log.event_count() == 0);

  // The downstream passes must tolerate an empty log without crashing.
  const auto graph = minera::discover_directly_follows_graph(log);
  assert(graph.activities().empty());
  assert(graph.edges().empty());
}

void importer_strips_a_utf8_bom() {
  const auto path = write_temp_log(
      "\xEF\xBB\xBF"
      "case_id,activity\n"
      "1,A\n");
  const auto log = minera::import_csv_event_log(path);
  assert(log.trace_count() == 1);
  assert(log.traces.front().events.front().activity == "A");
}

void dfg_handles_single_event_traces() {
  const auto path = write_temp_log(
      "case_id,activity\n"
      "1,A\n"
      "2,A\n");
  const auto log = minera::import_csv_event_log(path);
  const auto graph = minera::discover_directly_follows_graph(log);
  assert(graph.activities().size() == 1);
  assert(graph.edges().empty());  // no directly-follows pair within length-1 traces
  assert(graph.start_activity_count("A") == 2);
  assert(graph.end_activity_count("A") == 2);
}

void filter_keeps_frequent_variants() {
  const auto log = log_from_variants(
      {{"a", "b"}, {"a", "b"}, {"a", "b"}, {"a", "c"}, {"a", "d"}});

  minera::LogFilterOptions options;
  options.min_variant_frequency = 2;
  const auto filtered = minera::filter_event_log(log, options);

  assert(filtered.trace_count() == 3);
  for (const auto& trace : filtered.traces) {
    assert((activity_names(trace) == std::vector<std::string>{"a", "b"}));
  }
}

void filter_keeps_only_the_top_variant() {
  const auto log = log_from_variants(
      {{"a", "b"}, {"a", "b"}, {"a", "b"}, {"a", "c"}, {"a", "d"}});

  minera::LogFilterOptions options;
  options.top_variants = 1;
  const auto filtered = minera::filter_event_log(log, options);

  assert(filtered.trace_count() == 3);
  assert((activity_names(filtered.traces.front()) ==
          std::vector<std::string>{"a", "b"}));
}

// Regression tests whose expectations were captured from the reference
// (pm4py 2.7.22) on the same inputs.
minera::EventLog clock_log(
    const std::vector<std::pair<std::string,
                                std::vector<std::pair<std::string, std::string>>>>&
        cases) {
  minera::EventLog log;
  for (const auto& [case_id, events] : cases) {
    minera::Trace trace;
    trace.case_id = case_id;
    for (const auto& [activity, timestamp] : events) {
      minera::Event event;
      event.case_id = case_id;
      event.activity = activity;
      event.timestamp = timestamp;
      trace.events.push_back(event);
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

std::vector<std::string> case_ids(const minera::EventLog& log) {
  std::vector<std::string> ids;
  for (const auto& trace : log.traces) ids.push_back(trace.case_id);
  return ids;
}

// Three empty cases and four singleton variants (filter_variants_top_k,
// filter_variants_by_coverage_percentage, filter_case_size and
// filter_start_activities on this log).
minera::EventLog empty_and_singleton_variants_log() {
  return clock_log({{"e1", {}},
                    {"e2", {}},
                    {"e3", {}},
                    {"f", {{"F", "2024-01-01T09:00:00Z"}}},
                    {"ae", {{"A", "2024-01-01T09:00:00Z"},
                            {"E", "2024-01-01T09:01:00Z"}}},
                    {"d", {{"D", "2024-01-01T09:00:00Z"}}},
                    {"ad", {{"A", "2024-01-01T09:00:00Z"},
                            {"D", "2024-01-01T09:01:00Z"}}}});
}

void filter_top_variants_break_count_ties_by_descending_variant() {
  // Reference: get_variants_sorted_by_count sorts (count, tuple) descending.
  const auto tie = log_from_variants({{"A"}, {"B"}});
  minera::LogFilterOptions options;
  options.top_variants = 1;
  assert((case_ids(minera::filter_event_log(tie, options)) ==
          std::vector<std::string>{"1"}));

  options.top_variants = 2;
  assert((case_ids(minera::filter_event_log(empty_and_singleton_variants_log(),
                                            options)) ==
          std::vector<std::string>{"e1", "e2", "e3", "f"}));
}

void filters_keep_empty_traces_like_the_reference() {
  const auto log = empty_and_singleton_variants_log();

  minera::LogFilterOptions size;
  size.max_length = 1;
  assert((case_ids(minera::filter_event_log(log, size)) ==
          std::vector<std::string>{"e1", "e2", "e3", "f", "d"}));

  // The empty variant counts in the denominator and as a variant: 3/7 cases.
  minera::LogFilterOptions coverage;
  coverage.variant_min_coverage = 0.21;
  assert((case_ids(minera::filter_event_log(log, coverage)) ==
          std::vector<std::string>{"e1", "e2", "e3"}));

  // Either endpoint polarity drops an empty case (`if trace and ...`).
  minera::LogFilterOptions starts;
  starts.start_activities = {"F"};
  starts.start_activities_positive = false;
  assert((case_ids(minera::filter_event_log(log, starts)) ==
          std::vector<std::string>{"ae", "d", "ad"}));

  // Event projections still drop the traces they leave (or find) empty.
  minera::LogFilterOptions projection;
  projection.keep_activities = {"A"};
  assert((case_ids(minera::filter_event_log(log, projection)) ==
          std::vector<std::string>{"ae", "ad"}));
}

void filter_time_range_trace_modes_read_endpoints_by_position() {
  // pm4py 2.7.22's DataFrame time filter (read_xes of the same cases) spans
  // each case by its earliest and latest timestamp, so a case that runs
  // backwards in time (10:00 then 09:00) spans 09:00-10:00 like a forward
  // one. Captured: [09:30,10:30] contains neither and intersects
  // back/fwd/mid; [09:30,09:45] intersects all three; [08:00,10:30] contains
  // back and fwd; [10:30,12:00] intersects only mid.
  const auto log = clock_log({{"back", {{"a", "2024-01-01T10:00:00Z"},
                                        {"b", "2024-01-01T09:00:00Z"}}},
                              {"fwd", {{"a", "2024-01-01T09:00:00Z"},
                                       {"b", "2024-01-01T10:00:00Z"}}},
                              {"mid", {{"a", "2024-01-01T09:00:00Z"},
                                       {"b", "2024-01-01T11:00:00Z"},
                                       {"c", "2024-01-01T10:00:00Z"}}}});
  const auto run = [&](const char* from, const char* to,
                       minera::TimeFilterMode mode) {
    minera::LogFilterOptions options;
    options.time_from = from;
    options.time_to = to;
    options.time_mode = mode;
    return case_ids(minera::filter_event_log(log, options));
  };
  using Ids = std::vector<std::string>;
  constexpr auto contained = minera::TimeFilterMode::traces_contained;
  constexpr auto intersecting = minera::TimeFilterMode::traces_intersecting;
  assert(run("2024-01-01T09:30:00Z", "2024-01-01T10:30:00Z", contained).empty());
  assert((run("2024-01-01T09:30:00Z", "2024-01-01T10:30:00Z", intersecting) ==
          Ids{"back", "fwd", "mid"}));
  assert(run("2024-01-01T09:30:00Z", "2024-01-01T09:45:00Z", contained).empty());
  assert((run("2024-01-01T09:30:00Z", "2024-01-01T09:45:00Z", intersecting) ==
          Ids{"back", "fwd", "mid"}));
  assert((run("2024-01-01T08:00:00Z", "2024-01-01T10:30:00Z", contained) ==
          Ids{"back", "fwd"}));
  assert((run("2024-01-01T08:00:00Z", "2024-01-01T10:30:00Z", intersecting) ==
          Ids{"back", "fwd", "mid"}));
  assert(run("2024-01-01T10:30:00Z", "2024-01-01T12:00:00Z", contained).empty());
  assert((run("2024-01-01T10:30:00Z", "2024-01-01T12:00:00Z", intersecting) ==
          Ids{"mid"}));
}

void performance_clamps_backwards_steps_and_keeps_precision() {
  // Reference discover_performance_dfg: A->A {mean 1800, min 0, max 3600}.
  const auto backwards = clock_log({{"1", {{"A", "2024-01-01T10:00:00Z"},
                                           {"A", "2024-01-01T09:00:00Z"}}},
                                    {"2", {{"A", "2024-01-01T10:00:00Z"},
                                           {"A", "2024-01-01T11:00:00Z"}}}});
  const auto graph = minera::discover_directly_follows_graph(backwards);
  const auto perf = minera::compute_performance_metrics(backwards, graph);
  assert(perf.edges.size() == 1);
  assert(perf.edges[0].stats.count == 2);
  assert(perf.edges[0].stats.mean == 1800.0);
  assert(perf.edges[0].stats.min == 0.0);
  assert(perf.case_duration.min == -3600.0);

  // Durations above 1e6 seconds keep every digit in the export JSON.
  const auto long_cases = clock_log({{"1", {{"A", "2024-01-01T00:00:00Z"},
                                            {"B", "2024-03-01T00:00:07Z"}}},
                                     {"2", {{"A", "2024-01-01T00:00:00Z"},
                                            {"B", "2024-01-20T00:00:01Z"}}}});
  const auto long_graph = minera::discover_directly_follows_graph(long_cases);
  const auto long_perf =
      minera::compute_performance_metrics(long_cases, long_graph);
  const auto json = minera::analysis_json("t", long_cases, long_graph, nullptr,
                                          nullptr, nullptr, nullptr, &long_perf);
  assert(json.find("\"max\": 5184007") != std::string::npos);
  assert(json.find("\"min\": 1641601") != std::string::npos);
  assert(json.find("\"mean\": 3412804") != std::string::npos);
}

// Process-map edge times follow pm4py.discover_performance_dfg (2.7.22):
// exact sub-second gaps; total/mean by Python sum and statistics.mean on the
// EventLog path, by Kahan sum and sum / count on the DataFrame path (CSV and
// XES imports).
void performance_edges_follow_reference_arithmetic() {
  std::vector<std::pair<std::string, std::vector<std::pair<std::string, std::string>>>> cases;
  for (int i = 0; i < 10; ++i)
    cases.push_back({"c" + std::to_string(i),
                     {{"A", "2026-01-01T00:00:00Z"},
                      {"B", i == 0 ? "2026-01-12T13:46:40.100000Z"
                                   : "2026-01-01T00:00:00.100000Z"}}});
  cases.push_back({"m", {{"A", "2026-01-01T00:00:00.000001Z"},
                         {"C", "2026-01-01T00:00:00.000002Z"}}});
  const auto source = clock_log(cases);
  const auto graph = minera::discover_directly_follows_graph(source);
  const auto stats_of = [&](const minera::PerformanceMetrics& perf,
                            const std::string& target) {
    for (const auto& edge : perf.edges)
      if (graph.activities()[edge.target] == target) return edge.stats;
    assert(false);
    return minera::DurationStats{};
  };
  const auto eventlog = minera::compute_performance_metrics(source, graph, false);
  assert(stats_of(eventlog, "B").mean == 100000.09999999999);
  assert(stats_of(eventlog, "B").total == 1000000.9999999998);
  assert(stats_of(eventlog, "B").median == 0.1);
  assert(stats_of(eventlog, "C").mean == 1e-06);  // epoch doubles: 9.5e-7
  const auto dataframe = minera::compute_performance_metrics(source, graph, true);
  assert(stats_of(dataframe, "B").mean == 100000.1);
  assert(stats_of(dataframe, "B").total == 1000001.0);
  assert(stats_of(dataframe, "B").median == 0.09999999999999999);
  assert(stats_of(dataframe, "C").mean == 1e-06);
}

// Gaps between any two calendar instants (year 1 to 9999) are exact: the gap
// is bounded, not each instant (it once was, so instants after 2255 or before
// 1685 read as untimed and spans over 292 years overflowed int64 nanoseconds).
void performance_handles_calendar_extremes() {
  // ext.csv: 1700 -> 2250, year 1 -> 9999, and a 2020 second plus 1 us.
  const auto source = clock_log({
      {"c1", {{"A", "1700-01-01T00:00:00Z"}, {"B", "2250-01-01T00:00:00Z"}}},
      {"c2", {{"A", "0001-01-01T00:00:00Z"}, {"B", "9999-12-31T23:59:59Z"}}},
      {"c3", {{"A", "2020-01-01T00:00:00Z"}, {"B", "2020-01-01T00:00:01.000001Z"}}}});
  const auto graph = minera::discover_directly_follows_graph(source);
  for (const bool dataframe : {false, true}) {
    const auto perf = minera::compute_performance_metrics(source, graph, dataframe);
    assert(perf.timed_traces == 3);
    assert(perf.case_duration.count == 3);
    assert(perf.case_duration.min == 1.000001);
    assert(perf.case_duration.median == 17356291200.0);
    assert(perf.case_duration.max == 315537897599.0);
    // pm4py 2.7.22 discover_performance_dfg (DataFrame and EventLog).
    assert(perf.case_duration.total == 332894188800.0);
    assert(perf.case_duration.mean == 110964729600.0);
    for (const auto& gap : {perf.case_arrival.min, perf.case_arrival.max}) assert(gap > 0.0);
    assert(perf.edges.size() == 1 && perf.edges.front().stats.count == 3);
    assert(perf.edges.front().stats.max == 315537897599.0);
    assert(perf.edges.front().stats.total == 332894188800.0);
  }
  // Fuzz case f2_49: a 2242 -> 2277 step (pandas reads datetime64[us]).
  const auto late = clock_log({{"c4", {{"B", "2242-08-11T05:12:56.685102Z"},
                                       {"B", "2277-06-03T19:16:13.528567Z"}}}});
  const auto late_graph = minera::discover_directly_follows_graph(late);
  for (const bool dataframe : {false, true}) {
    const auto perf = minera::compute_performance_metrics(late, late_graph, dataframe);
    assert(perf.timed_traces == 1);
    assert(perf.edges.size() == 1 && perf.edges.front().stats.count == 1);
    assert(perf.edges.front().stats.mean == 1098626596.843465);
  }
  minera::DfgStatisticalOptions options;
  options.dataframe_arithmetic = false;
  const auto dfg = minera::discover_performance_dfg(source, options);
  assert(dfg.at({"A", "B"}).summary.maximum == 315537897599.0);

  // timedelta.total_seconds() beyond 2**53 microseconds rounds once, as
  // Python's int / int (values from Python).
  namespace detail = minera::detail;
  assert(detail::microseconds_to_seconds(9007199254740993LL) == 9007199254.740993);
  assert(detail::microseconds_to_seconds(9007199254740995LL) == 9007199254.740995);
  assert(detail::microseconds_to_seconds(123456789012345678LL) == 123456789012.34567);
  assert(detail::microseconds_to_seconds(-123456789012345679LL) == -123456789012.34567);
  assert(detail::microseconds_to_seconds(315537897599999997LL) == 315537897600.0);
  assert(detail::microseconds_to_seconds(9007199254740992005LL) == 9007199254740.992);
  const auto wide = [](const char* start, const char* end) {
    return detail::eventlog_gap_seconds(*detail::exact_gap(start, end));
  };
  assert(wide("0001-01-01T00:00:00.000001Z", "9999-12-31T23:59:59.999998Z") == 315537897600.0);
  assert(wide("0001-01-01T00:00:00.000007Z", "9999-12-31T23:59:59.123457Z") == 315537897599.1235);
  assert(detail::dataframe_gap_seconds(*detail::exact_gap("2250-01-01T00:00:00.5Z",
                                                          "1700-01-01T00:00:00.000003Z")) ==
         -17356291200.499996);
}

// pandas sorts a CSV's datetime64 column at nanosecond resolution: two events
// 612 ns apart (one microsecond, one epoch double) keep their true order, and
// so do two events one microsecond apart in year 9999 (8 us per double there).
// The two cases are separate files: one column holding both a nanosecond
// fraction and year 9999 is one pandas cannot convert (its nanosecond range
// ends in 2262), which the importer refuses.
void csv_events_order_at_nanoseconds() {
  const auto wait = [](const char* rows) {
    std::istringstream input(std::string("case_id,activity,timestamp\n") + rows);
    const auto log = minera::import_csv_event_log(input);
    assert(log.traces.size() == 1 && log.traces[0].events.size() == 2);
    assert(log.traces[0].events[0].activity == "B" && log.traces[0].events[1].activity == "A");
    const auto graph = minera::discover_directly_follows_graph(log);
    const auto perf = minera::compute_performance_metrics(log, graph, true);
    assert(perf.edges.size() == 1 && perf.edges.front().stats.count == 1);
    return perf.edges.front().stats.min;
  };
  const auto nanoseconds = wait("c1,A,2026-03-01T00:00:00.000000724Z\n"
                                "c1,B,2026-03-01T00:00:00.000000112Z\n");
  assert(nanoseconds > 6.11e-7 && nanoseconds < 6.13e-7);
  assert(wait("c2,A,9999-01-01T00:00:00.000002Z\nc2,B,9999-01-01T00:00:00.000001Z\n") == 1e-06);
}

// dec1800.csv / dec2100.csv: place waits of instants far from 1970 (once
// dropped outside 1843-2096).
void decorate_model_handles_distant_years() {
  minera::PetriNet net;
  const auto source = net.add_place(), first = net.add_place(), second = net.add_place(),
             sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({"A", "B", "C"});
  net.add_transition(0, {source}, {first});
  net.add_transition(1, {first}, {second});
  net.add_transition(2, {second}, {sink});
  for (const int year : {1800, 2100, 1, 9999}) {
    std::vector<std::pair<std::string, std::vector<std::pair<std::string, std::string>>>> cases;
    for (int c = 0; c < 5; ++c) {
      char day[32];
      std::snprintf(day, sizeof day, "%04d-01-0%d", year, c + 1);
      cases.push_back({"c" + std::to_string(c),
                       {{"A", std::string(day) + "T00:00:00Z"},
                        {"B", std::string(day) + "T01:00:00Z"},
                        {"C", std::string(day) + "T03:00:00Z"}}});
    }
    const auto decoration = minera::decorate_model(clock_log(cases), net);
    assert(decoration.decorated_traces == 5);
    assert(decoration.place_waits[first].count == 5);
    assert(decoration.place_waits[first].mean == 3600.0);
    assert(decoration.place_waits[second].count == 5);
    assert(decoration.place_waits[second].mean == 7200.0);
  }
  // A token resting from year 1 to year 9999.
  const auto span = clock_log({{"c", {{"A", "0001-01-01T00:00:00Z"},
                                      {"B", "9999-12-31T23:59:59Z"},
                                      {"C", "9999-12-31T23:59:59Z"}}}});
  assert(minera::decorate_model(span, net).place_waits[first].max == 315537897599.0);
}

void export_variants_include_the_empty_variant() {
  // Reference get_variants lists the empty tuple with its three cases first.
  const auto log = empty_and_singleton_variants_log();
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto durations = minera::compute_variant_durations(log, graph);
  const auto json = minera::analysis_json("t", log, graph, nullptr, nullptr,
                                          nullptr, nullptr, nullptr, nullptr,
                                          &durations);
  const auto variants = json.find("\"variants\": [");
  assert(variants != std::string::npos);
  assert(json.find("{\"activities\": [], \"count\": 3, \"duration\": "
                   "{\"count\": 0",
                   variants) == json.find("{", variants));
}

void filter_keeps_variants_covering_a_share_of_cases() {
  // Variant counts 5 / 3 / 2 over 10 cases: half the cases are covered by the
  // top variant alone, 80% needs the second, and full coverage needs all.
  std::vector<std::vector<std::string>> variants;
  for (int i = 0; i < 5; ++i) variants.push_back({"a", "b"});
  for (int i = 0; i < 3; ++i) variants.push_back({"a", "c"});
  for (int i = 0; i < 2; ++i) variants.push_back({"a", "d"});
  const auto log = log_from_variants(variants);

  minera::LogFilterOptions options;
  options.variant_coverage = 0.5;
  assert(options.any());
  assert(minera::filter_event_log(log, options).trace_count() == 5);

  options.variant_coverage = 0.8;
  assert(minera::filter_event_log(log, options).trace_count() == 8);

  options.variant_coverage = 1.0;
  assert(minera::filter_event_log(log, options).trace_count() == 10);

  // Combined with a rank cap, a variant must satisfy both constraints.
  options.variant_coverage = 0.8;
  options.top_variants = 1;
  assert(minera::filter_event_log(log, options).trace_count() == 5);

  options.top_variants.reset();
  options.variant_coverage = 1.5;
  assert(throws([&] { (void)minera::filter_event_log(log, options); }));
}

void filter_supports_variant_percentage_and_endpoint_polarity() {
  const auto log = log_from_variants({
      {"A", "X"}, {"A", "X"}, {"A", "X"}, {"B", "X"},
      {"B", "X"}, {"C", "X"},
  });

  assert(minera::filter_variants_top_k(log, 0).trace_count() == 0);
  assert(minera::filter_variants_top_k(log, 1).trace_count() == 3);
  assert(minera::filter_variants_by_coverage_percentage(log, 0.3)
             .trace_count() == 5);
  assert(minera::filter_variants_by_maximum_coverage_percentage(log, 0.2)
             .trace_count() == 1);

  // A zero target still keeps the top variant, while variants tied at the
  // coverage boundary are retained together.
  assert(minera::filter_log_variants_percentage(log, 0.0).trace_count() == 3);
  const auto tied = log_from_variants({{"A"}, {"A"}, {"B"}, {"B"}, {"C"}});
  assert(minera::filter_log_variants_percentage(tied, 0.4).trace_count() == 4);

  const auto endpoints = log_from_variants({
      {"A", "X"}, {"B", "X"}, {"A", "Y"}, {"B", "Y"},
  });
  assert(minera::filter_start_activities(endpoints, {"A"}).trace_count() == 2);
  assert(minera::filter_start_activities(endpoints, {"A"}, false)
             .trace_count() == 2);
  assert(minera::filter_end_activities(endpoints, {"X"}, false)
             .trace_count() == 2);

  minera::LogFilterOptions combined;
  combined.start_activities = {"A"};
  combined.start_activities_positive = false;
  combined.end_activities = {"Y"};
  combined.end_activities_positive = false;
  combined.variant_percentage = 0.0;
  assert(combined.any());
  assert(minera::filter_event_log(endpoints, combined).trace_count() == 1);

  assert(throws([&] {
    (void)minera::filter_start_activities(endpoints, {}, false);
  }));
  assert(throws([&] {
    minera::LogFilterOptions invalid;
    invalid.variant_min_coverage = 0.7;
    invalid.variant_max_coverage = 0.6;
    (void)minera::filter_event_log(log, invalid);
  }));
  assert(throws([&] {
    minera::LogFilterOptions invalid;
    invalid.start_activities_positive = false;
    (void)minera::filter_event_log(log, invalid);
  }));
}

void filter_selects_cases_by_succession() {
  const auto log = log_from_variants(
      {{"a", "b", "c"}, {"a", "c", "b"}, {"a", "b", "b", "c"}});

  // Directly-follows: "a -> b" holds where b is the very next event.
  minera::LogFilterOptions keep_df;
  keep_df.keep_directly_follows = {{"a", "b"}};
  assert(keep_df.any());
  assert(minera::filter_event_log(log, keep_df).trace_count() == 2);

  minera::LogFilterOptions remove_df;
  remove_df.remove_directly_follows = {{"a", "c"}};
  assert(minera::filter_event_log(log, remove_df).trace_count() == 2);

  // Eventually-follows: "a -> b" also holds in {a, c, b}.
  minera::LogFilterOptions keep_ef;
  keep_ef.keep_eventually_follows = {{"a", "b"}};
  assert(minera::filter_event_log(log, keep_ef).trace_count() == 3);

  // A self-pair needs a second occurrence — an event never follows itself.
  minera::LogFilterOptions repeat;
  repeat.keep_eventually_follows = {{"b", "b"}};
  assert(minera::filter_event_log(log, repeat).trace_count() == 1);

  // Several pairs are alternatives: any listed succession keeps the case.
  minera::LogFilterOptions either;
  either.keep_directly_follows = {{"c", "b"}, {"b", "b"}};
  assert(minera::filter_event_log(log, either).trace_count() == 2);
}

void filter_matches_trace_patterns() {
  const auto log = log_from_variants({{"a", "b", "c"},
                                      {"x", "a", "b", "y"},
                                      {"a", "c"},
                                      {"b", "a"}});

  const auto parsed = minera::parse_trace_patterns(
      "a, b; ...,a,b,...; x,...,y");
  assert(parsed.size() == 3);
  assert(parsed[0] == minera::TracePattern({"a", "b"}));
  assert(parsed[1] == minera::TracePattern({"...", "a", "b", "..."}));

  minera::TracePatternFilterOptions exact;
  exact.patterns = {parsed[0]};
  const auto exact_log = minera::filter_trace_patterns(log, exact);
  assert(exact_log.trace_count() == 0);

  minera::TracePatternFilterOptions infix;
  infix.patterns = {parsed[1]};
  const auto infix_log = minera::filter_trace_patterns(log, infix);
  assert(infix_log.trace_count() == 2);
  assert(infix_log.traces[0].case_id == "0");
  assert(infix_log.traces[1].case_id == "1");

  minera::TracePatternFilterOptions negative;
  negative.patterns = {minera::TracePattern{"...", "a", "b", "..."}};
  negative.positive = false;
  assert(minera::filter_trace_patterns(log, negative).trace_count() == 2);

  minera::LogFilterOptions integrated;
  integrated.trace_patterns = {minera::TracePattern{"a", "b", "..."}};
  assert(minera::filter_event_log(log, integrated).trace_count() == 1);
  integrated.trace_pattern_positive = false;
  assert(minera::filter_event_log(log, integrated).trace_count() == 3);

  assert(throws([] {
    (void)minera::parse_trace_patterns("a,,b");
  }));
  assert(throws([] {
    minera::TracePatternFilterOptions invalid;
    invalid.patterns = {minera::TracePattern{}};
    (void)minera::filter_trace_patterns(log_from_variants({{"a"}}), invalid);
  }));
}

void filter_matches_exact_admitted_variants() {
  const auto log = log_from_variants({{"a", "b"}, {"a"}, {}, {"b"}});
  const auto parsed = minera::parse_admitted_variants("a,b; a,b; []");
  assert(parsed.size() == 3);
  assert(parsed[0] == minera::TracePattern({"a", "b"}));
  assert(parsed[1] == parsed[0]);
  assert(parsed[2].empty());

  minera::AdmittedVariantFilterOptions positive;
  positive.variants = parsed;
  const auto kept = minera::filter_admitted_variants(log, positive);
  assert(kept.trace_count() == 2);
  assert(kept.traces[0].case_id == "0");
  assert(kept.traces[1].case_id == "2");

  positive.positive = false;
  const auto removed = minera::filter_admitted_variants(log, positive);
  assert(removed.trace_count() == 2);
  assert(removed.traces[0].case_id == "1");
  assert(removed.traces[1].case_id == "3");

  minera::LogFilterOptions integrated;
  integrated.admitted_variants = {minera::TracePattern{}};
  const auto empty_only = minera::filter_event_log(log, integrated);
  assert(empty_only.trace_count() == 1);
  assert(empty_only.traces[0].case_id == "2");

  const auto literal = log_from_variants({{"..."}});
  minera::AdmittedVariantFilterOptions literal_filter;
  literal_filter.variants = minera::parse_admitted_variants("...");
  assert(minera::filter_admitted_variants(literal, literal_filter).trace_count() == 1);
  assert(throws([] { (void)minera::parse_admitted_variants("a,,b"); }));
  assert(throws([] { (void)minera::parse_admitted_variants("[];"); }));
}

void filter_cuts_prefixes_and_suffixes() {
  const auto log = log_from_variants({{"a", "b", "c", "d"}, {"a", "d"}});

  // Prefix: the head before the first anchor (strict leaves it out); a case
  // without the anchor is dropped.
  minera::LogFilterOptions prefix;
  prefix.prefix_activity = "b";
  assert(prefix.any());
  const auto heads = minera::filter_event_log(log, prefix);
  assert(heads.trace_count() == 1);
  assert((activity_names(heads.traces.front()) ==
          std::vector<std::string>{"a"}));

  // Suffix: the tail after the first anchor.
  minera::LogFilterOptions suffix;
  suffix.suffix_activity = "c";
  const auto tails = minera::filter_event_log(log, suffix);
  assert(tails.trace_count() == 1);
  assert((activity_names(tails.traces.front()) ==
          std::vector<std::string>{"d"}));

  // Both: the prefix cut applies first, the suffix is sought inside it; a
  // case cut to nothing is dropped.
  minera::LogFilterOptions both;
  both.prefix_activity = "d";
  both.suffix_activity = "a";
  const auto middles = minera::filter_event_log(log, both);
  assert(middles.trace_count() == 1);
  assert((activity_names(middles.traces.front()) ==
          std::vector<std::string>{"b", "c"}));
}

void parse_activity_pairs_reads_the_arrow_syntax() {
  const auto pairs =
      minera::parse_activity_pairs(" check ticket ->  decide ,a->b, ");
  assert(pairs.size() == 2);
  assert(pairs[0].predecessor == "check ticket");
  assert(pairs[0].successor == "decide");
  assert(pairs[1].predecessor == "a");
  assert(pairs[1].successor == "b");
  assert(minera::parse_activity_pairs("").empty());

  assert(throws([] { (void)minera::parse_activity_pairs("a, b"); }));
  assert(throws([] { (void)minera::parse_activity_pairs("a ->"); }));
  assert(throws([] { (void)minera::parse_activity_pairs("-> b"); }));

  // Literal labels (DFG most_common_paths, review Y1): one space after a
  // comma and one on each side of the arrow are padding, the rest is label.
  const auto literal = minera::parse_activity_pairs("A -> B, C -> D", true);
  assert(literal.size() == 2 && literal[0].predecessor == "A" && literal[0].successor == "B" &&
         literal[1].predecessor == "C" && literal[1].successor == "D");
  const auto padded = minera::parse_activity_pairs(" A  -> B ,a->b,", true);
  assert(padded.size() == 2 && padded[0].predecessor == " A " && padded[0].successor == "B " &&
         padded[1].predecessor == "a" && padded[1].successor == "b");
  assert(throws([] { (void)minera::parse_activity_pairs("a -> ", true); }));
}

void filter_projects_activities() {
  const auto log = log_from_variants({{"a", "b", "c"}});

  minera::LogFilterOptions remove;
  remove.remove_activities = {"b"};
  const auto without_b = minera::filter_event_log(log, remove);
  assert((activity_names(without_b.traces.front()) ==
          std::vector<std::string>{"a", "c"}));

  minera::LogFilterOptions keep;
  keep.keep_activities = {"a", "c"};
  const auto only_ac = minera::filter_event_log(log, keep);
  assert((activity_names(only_ac.traces.front()) ==
          std::vector<std::string>{"a", "c"}));
}

void filter_projects_by_resource() {
  // Two events per case, one by Alice and one by Bob; an unattributed event
  // carries no resource at all.
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "1";
  trace.events.push_back(minera::Event{"1", "a", "", "Alice", 0});
  trace.events.push_back(minera::Event{"1", "b", "", "Bob", 1});
  trace.events.push_back(minera::Event{"1", "c", "", "", 2});
  log.traces.push_back(trace);

  minera::LogFilterOptions keep;
  keep.keep_resources = {"Alice"};
  assert(keep.any());
  const auto only_alice = minera::filter_event_log(log, keep);
  assert(only_alice.trace_count() == 1);
  // Only Alice's event survives; Bob's and the unattributed event are dropped.
  assert((activity_names(only_alice.traces.front()) ==
          std::vector<std::string>{"a"}));

  minera::LogFilterOptions remove;
  remove.remove_resources = {"Bob"};
  const auto without_bob = minera::filter_event_log(log, remove);
  // Bob's event goes; the unattributed event is never dropped by a resource
  // remove-set.
  assert((activity_names(without_bob.traces.front()) ==
          std::vector<std::string>{"a", "c"}));
}

void filter_applies_length_and_endpoint_constraints() {
  const auto log = log_from_variants({{"a"}, {"a", "b", "c"}});
  minera::LogFilterOptions length;
  length.min_length = 2;
  const auto longer = minera::filter_event_log(log, length);
  assert(longer.trace_count() == 1);
  assert(longer.traces.front().events.size() == 3);

  const auto ends_log = log_from_variants({{"a", "b", "x"}, {"a", "b", "y"}});
  minera::LogFilterOptions ends;
  ends.end_activities = {"x"};
  const auto ending_x = minera::filter_event_log(ends_log, ends);
  assert(ending_x.trace_count() == 1);
  assert(ending_x.traces.front().events.back().activity == "x");
}

void filter_rework_keeps_cases_with_a_repeated_activity() {
  const auto log = log_from_variants(
      {{"a", "b", "b", "c"}, {"a", "b", "c"}, {"a", "b", "b", "b", "c"}});

  minera::LogFilterOptions rework;
  rework.rework_activity = "b";  // default minimum of 2 = any repetition
  assert(rework.any());
  const auto repeated = minera::filter_event_log(log, rework);
  assert(repeated.trace_count() == 2);

  rework.rework_min_occurrences = 3;
  const auto thrice = minera::filter_event_log(log, rework);
  assert(thrice.trace_count() == 1);
  assert(thrice.traces.front().events.size() == 5);

  // An activity the log never repeats keeps nothing.
  rework.rework_activity = "a";
  rework.rework_min_occurrences = 2;
  assert(minera::filter_event_log(log, rework).trace_count() == 0);
}

void filter_between_extracts_subtraces() {
  // pm4py 2.7.22's DataFrame filter_between, captured from read_xes of the
  // same cases: a case passing a->b twice yields <case>##@@0 and
  // <case>##@@1; a case that never closes a segment yields none.
  const auto log = log_from_variants(
      {{"x", "a", "m", "b", "y", "a", "n", "b"}, {"x", "a", "m"}});
  const auto& id = log.traces.front().case_id;

  minera::LogFilterOptions between;
  between.between_start = "a";
  between.between_end = "b";
  assert(between.any());
  const auto cut = minera::filter_event_log(log, between);
  assert(cut.trace_count() == 2);
  assert((activity_names(cut.traces[0]) ==
          std::vector<std::string>{"a", "m", "b"}));
  assert((activity_names(cut.traces[1]) ==
          std::vector<std::string>{"a", "n", "b"}));
  assert(cut.traces[0].case_id == id + "##@@0");
  assert(cut.traces[1].case_id == id + "##@@1");

  // A single segment is still labelled, counted from 0.
  const auto single = log_from_variants({{"x", "a", "m", "b", "y"}});
  const auto one = minera::filter_event_log(single, between);
  assert(one.trace_count() == 1);
  assert(one.traces.front().case_id == single.traces.front().case_id + "##@@0");
  assert((activity_names(one.traces.front()) ==
          std::vector<std::string>{"a", "m", "b"}));

  // Captured: a,b,a,c,b gives [a,b] and [a,c,b]; with a->b on a,x,a,y,a,b
  // the second a does not reopen, so one segment spans the whole case.
  const auto reopened = minera::filter_event_log(
      log_from_variants({{"a", "b", "a", "c", "b"}}), between);
  assert(reopened.trace_count() == 2);
  assert((activity_names(reopened.traces[1]) ==
          std::vector<std::string>{"a", "c", "b"}));
  const auto spanning = minera::filter_event_log(
      log_from_variants({{"a", "x", "a", "y", "a", "b"}}), between);
  assert(spanning.trace_count() == 1);
  assert((activity_names(spanning.traces[0]) ==
          std::vector<std::string>{"a", "x", "a", "y", "a", "b"}));
}

void filter_between_handles_equal_endpoints_and_rejects_one_sided() {
  // start == end: the closing a also opens the next segment, and as a
  // DataFrame row carries one label it belongs to that later segment only.
  // Captured from the reference: a,x,a,y,a gives ##@@0 [a,x] and
  // ##@@1 [a,y,a]; an adjacent a,a gives one segment [a,a].
  const auto log = log_from_variants({{"a", "x", "a", "y", "a"}});
  minera::LogFilterOptions between;
  between.between_start = "a";
  between.between_end = "a";
  const auto cut = minera::filter_event_log(log, between);
  assert(cut.trace_count() == 2);
  assert((activity_names(cut.traces[0]) ==
          std::vector<std::string>{"a", "x"}));
  assert((activity_names(cut.traces[1]) ==
          std::vector<std::string>{"a", "y", "a"}));
  assert(cut.traces[0].case_id == log.traces.front().case_id + "##@@0");
  assert(cut.traces[1].case_id == log.traces.front().case_id + "##@@1");
  const auto adjacent =
      minera::filter_event_log(log_from_variants({{"a", "a"}}), between);
  assert(adjacent.trace_count() == 1);
  assert((activity_names(adjacent.traces[0]) ==
          std::vector<std::string>{"a", "a"}));

  assert(throws([&] {
    minera::LogFilterOptions one_sided;
    one_sided.between_start = "a";
    (void)minera::filter_event_log(log_from_variants({{"a"}}), one_sided);
  }));
}

// A log for the time-range filter: one January case, one case straddling the
// January/February boundary, one February case, and one untimed case.
minera::EventLog timed_filter_log() {
  minera::EventLog log;
  const std::vector<std::vector<std::pair<std::string, std::string>>> cases = {
      {{"a", "2024-01-01"}, {"b", "2024-01-02"}},
      {{"a", "2024-01-30"}, {"b", "2024-02-02"}},
      {{"a", "2024-02-05"}, {"b", "2024-02-06"}},
      {{"a", ""}, {"b", ""}},
  };
  std::size_t case_index = 0;
  for (const auto& events : cases) {
    minera::Trace trace;
    trace.case_id = std::to_string(case_index++);
    for (const auto& [activity, timestamp] : events) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = activity;
      event.timestamp = timestamp;
      trace.events.push_back(event);
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void filter_time_range_trims_events() {
  const auto log = timed_filter_log();
  minera::LogFilterOptions options;
  options.time_from = "2024-01-01";
  options.time_to = "2024-01-31";
  assert(options.any());

  // events mode keeps only the January events; the straddling case shrinks to
  // its January prefix, and the February and untimed cases vanish entirely.
  const auto filtered = minera::filter_event_log(log, options);
  assert(filtered.trace_count() == 2);
  assert((activity_names(filtered.traces[0]) ==
          std::vector<std::string>{"a", "b"}));
  assert((activity_names(filtered.traces[1]) == std::vector<std::string>{"a"}));
}

void filter_time_range_selects_whole_traces() {
  const auto log = timed_filter_log();
  minera::LogFilterOptions options;
  options.time_from = "2024-01-01";
  options.time_to = "2024-01-31";

  // Contained: only the case that lies fully inside January survives, whole.
  options.time_mode = minera::TimeFilterMode::traces_contained;
  const auto contained = minera::filter_event_log(log, options);
  assert(contained.trace_count() == 1);
  assert(contained.traces.front().case_id == "0");
  assert(contained.traces.front().events.size() == 2);

  // Intersecting: the straddling case survives too, keeping its February tail.
  options.time_mode = minera::TimeFilterMode::traces_intersecting;
  const auto intersecting = minera::filter_event_log(log, options);
  assert(intersecting.trace_count() == 2);
  assert(intersecting.traces[1].case_id == "1");
  assert(intersecting.traces[1].events.size() == 2);
}

void filter_time_range_bounds_are_inclusive_and_one_sided() {
  const auto log = timed_filter_log();

  minera::LogFilterOptions at_instant;
  at_instant.time_from = "2024-01-02";
  at_instant.time_to = "2024-01-02";
  const auto exact = minera::filter_event_log(log, at_instant);
  assert(exact.trace_count() == 1);
  assert((activity_names(exact.traces.front()) ==
          std::vector<std::string>{"b"}));

  minera::LogFilterOptions from_only;
  from_only.time_from = "2024-02-01";
  const auto tail = minera::filter_event_log(log, from_only);
  assert(tail.trace_count() == 2);  // the straddler's tail and the February case
}

void filter_time_range_rejects_a_malformed_bound() {
  assert(throws([] {
    minera::LogFilterOptions options;
    options.time_from = "not-a-date";
    (void)minera::filter_event_log(timed_filter_log(), options);
  }));
  assert((minera::parse_time_filter_mode("traces_contained") ==
          minera::TimeFilterMode::traces_contained));
  assert(!minera::parse_time_filter_mode("bogus"));
}

void filter_case_performance_uses_inclusive_trace_duration() {
  const auto log = timed_filter_log();
  minera::CasePerformanceFilterOptions exact_day;
  exact_day.min_duration_seconds = 86400.0;
  exact_day.max_duration_seconds = 86400.0;
  const auto standalone = minera::filter_case_performance(log, exact_day);
  assert(standalone.trace_count() == 2);
  assert(standalone.traces[0].case_id == "0");
  assert(standalone.traces[1].case_id == "2");

  minera::LogFilterOptions integrated;
  integrated.min_case_duration_seconds = 86400.0;
  integrated.max_case_duration_seconds = 172800.0;
  const auto filtered = minera::filter_event_log(log, integrated);
  assert(filtered.trace_count() == 2);

  minera::CasePerformanceFilterOptions maximum_only;
  maximum_only.max_duration_seconds = 86400.0;
  assert(minera::filter_case_performance(log, maximum_only).trace_count() == 2);

  assert(throws([&] {
    minera::CasePerformanceFilterOptions invalid;
    invalid.max_duration_seconds = -1.0;
    (void)minera::filter_case_performance(log, invalid);
  }));
}

void filter_case_selection_limits_cases_and_event_counts() {
  const auto log = log_from_variants({{"a"}, {"a", "b"}, {"a", "b", "c"}});

  const auto default_size = minera::filter_on_case_size(log);
  assert(default_size.trace_count() == 2);
  assert(default_size.traces.front().case_id == "1");

  const auto bounded_size = minera::filter_case_size(log, 2, 2);
  assert(bounded_size.trace_count() == 1);
  assert(bounded_size.traces.front().case_id == "1");

  assert(minera::filter_on_ncases(log, 1).trace_count() == 1);
  assert(minera::filter_on_ncases(log, 0).trace_count() == 0);

  minera::LogFilterOptions integrated;
  integrated.min_length = 2;
  integrated.max_length = 3;
  integrated.max_cases = 1;
  assert(integrated.any());
  const auto filtered = minera::filter_event_log(log, integrated);
  assert(filtered.trace_count() == 1);
  assert(filtered.traces.front().case_id == "1");

  assert(throws([&] { (void)minera::filter_case_size(log, 4, 3); }));
  assert(throws([&] {
    minera::LogFilterOptions invalid;
    invalid.min_length = 4;
    invalid.max_length = 3;
    (void)minera::filter_event_log(log, invalid);
  }));
}

void filter_numeric_attributes_support_event_and_trace_ranges() {
  minera::EventLog log;
  auto add = [&](std::string id, std::string value) {
    minera::Trace trace;
    trace.case_id = id;
    minera::Event event{id, "A", "", "", 0, {}, ""};
    if (!value.empty()) event.attributes.push_back({"score", value, {}});
    trace.events.push_back(std::move(event));
    log.traces.push_back(std::move(trace));
  };
  add("in", "3");
  add("low", "1");
  add("bad", "not-a-number");
  add("missing", "");

  minera::NumericAttributeFilterOptions range;
  range.attribute_key = "score";
  range.min_value = 2.0;
  range.max_value = 4.0;
  const auto events = minera::filter_numeric_attribute(log, range);
  assert(events.trace_count() == 1);
  assert(events.traces.front().case_id == "in");

  range.positive = false;
  const auto outside_events = minera::filter_numeric_attribute(log, range);
  assert(outside_events.trace_count() == 1);
  assert(outside_events.traces.front().case_id == "low");

  range.mode = minera::AttributeFilterMode::traces;
  range.positive = true;
  const auto matching_cases = minera::filter_numeric_attribute(log, range);
  assert(matching_cases.trace_count() == 1);
  assert(matching_cases.traces.front().case_id == "in");

  range.positive = false;
  const auto nonmatching_cases = minera::filter_numeric_attribute(log, range);
  assert(nonmatching_cases.trace_count() == 3);
  assert(nonmatching_cases.traces[0].case_id == "low");
  assert(nonmatching_cases.traces[1].case_id == "bad");
  assert(nonmatching_cases.traces[2].case_id == "missing");

  minera::LogFilterOptions integrated;
  integrated.numeric_attribute = range;
  integrated.numeric_attribute->positive = true;
  integrated.numeric_attribute->mode = minera::AttributeFilterMode::events;
  assert(integrated.any());
  assert(minera::filter_event_log(log, integrated).trace_count() == 1);

  assert(throws([&] {
    minera::NumericAttributeFilterOptions invalid;
    invalid.min_value = 2.0;
    (void)minera::filter_numeric_attribute(log, invalid);
  }));
  assert(throws([&] {
    auto invalid = range;
    invalid.min_value = 5.0;
    invalid.max_value = 4.0;
    (void)minera::filter_numeric_attribute(log, invalid);
  }));
}

void filter_frequency_attribute_variants_support_top_and_relative_occurrence() {
  const auto log = log_from_variants({
      {"A", "A", "B"},
      {"A", "C"},
      {"B", "C"},
  });

  minera::TopActivitiesFilterOptions top;
  top.max_activities = 2;
  const auto top_two = minera::filter_top_activities(log, top);
  assert(top_two.trace_count() == 3);
  assert((activity_names(top_two.traces[0]) ==
          std::vector<std::string>{"A", "A", "B"}));
  assert((activity_names(top_two.traces[1]) ==
          std::vector<std::string>{"A"}));
  assert((activity_names(top_two.traces[2]) ==
          std::vector<std::string>{"B"}));

  top.max_activities = 0;
  assert(minera::filter_log_on_max_no_activities(log, 0).trace_count() == 0);

  minera::RelativeAttributeOccurrenceFilterOptions relative;
  relative.min_relative_stake = 0.67;
  const auto case_occurrence =
      minera::filter_relative_attribute_occurrence(log, relative);
  assert(case_occurrence.trace_count() == 0);

  relative.min_relative_stake = 0.5;
  const auto half_cases =
      minera::filter_relative_attribute_occurrence(log, relative);
  assert(half_cases.trace_count() == 3);
  assert((activity_names(half_cases.traces[0]) ==
          std::vector<std::string>{"A", "A", "B"}));

  relative.keep_once_per_case = false;
  relative.min_relative_stake = 0.4;
  const auto event_occurrence =
      minera::filter_relative_attribute_occurrence(log, relative);
  assert(event_occurrence.trace_count() == 2);
  assert((activity_names(event_occurrence.traces[0]) ==
          std::vector<std::string>{"A", "A"}));
  assert((activity_names(event_occurrence.traces[1]) ==
          std::vector<std::string>{"A"}));

  minera::LogFilterOptions integrated;
  integrated.top_activities = minera::TopActivitiesFilterOptions{2, {}};
  integrated.relative_attribute_occurrence =
      minera::RelativeAttributeOccurrenceFilterOptions{"", 0.5, true};
  assert(integrated.any());
  const auto combined = minera::filter_event_log(log, integrated);
  assert(combined.trace_count() == 3);

  assert(throws([&] {
    minera::RelativeAttributeOccurrenceFilterOptions invalid;
    invalid.min_relative_stake = 1.1;
    (void)minera::filter_relative_attribute_occurrence(log, invalid);
  }));
}

void filter_absolute_attribute_occurrence_thresholds() {
  const auto log = log_from_variants({
      {"A", "B", "A"}, {"A", "C"}, {"B", "C"},
  });
  minera::AttributeOccurrenceThresholdFilterOptions threshold;
  threshold.min_occurrences = 2;
  const auto frequent =
      minera::filter_attribute_occurrence_threshold(log, threshold);
  assert(frequent.trace_count() == 3);
  assert((activity_names(frequent.traces[0]) ==
          std::vector<std::string>{"A", "B", "A"}));
  assert((activity_names(frequent.traces[1]) ==
          std::vector<std::string>{"A", "C"}));
  assert((activity_names(frequent.traces[2]) ==
          std::vector<std::string>{"B", "C"}));

  threshold.min_occurrences = 3;
  assert(minera::filter_log_by_attribute_occurrence_threshold(
             log, {}, 3)
             .trace_count() == 2);

  minera::LogFilterOptions integrated;
  integrated.attribute_occurrence_threshold =
      minera::AttributeOccurrenceThresholdFilterOptions{"", 3};
  assert(integrated.any());
  assert(minera::filter_event_log(log, integrated).trace_count() == 2);

  minera::AttributeOccurrenceThresholdFilterOptions generic;
  generic.attribute_key = "channel";
  generic.min_occurrences = 2;
  minera::EventLog attributed = log;
  attributed.traces[0].events[0].attributes.push_back(
      {"channel", "web", minera::AttributeKind::kString});
  attributed.traces[0].events[1].attributes.push_back(
      {"channel", "web", minera::AttributeKind::kString});
  attributed.traces[1].events[0].attributes.push_back(
      {"channel", "phone", minera::AttributeKind::kString});
  const auto generic_filtered =
      minera::filter_attribute_occurrence_threshold(attributed, generic);
  assert(generic_filtered.trace_count() == 1);
  assert(generic_filtered.traces[0].events.size() == 2);
  assert(throws([&] {
    (void)minera::filter_variants_variants_percentage(log, 1.5);
  }));
}

void filter_prefix_suffix_support_strictness_and_occurrence() {
  const auto log = log_from_variants({{"a", "b", "a", "c"}, {"x", "y"}});

  // pm4py's filter_prefixes/filter_suffixes: strict leaves the anchor out,
  // non-strict keeps it; a case cut to nothing has no DataFrame rows.
  minera::PrefixSuffixFilterOptions prefix;
  prefix.activity = "a";
  auto first_strict = minera::filter_prefix(log, prefix);
  assert(first_strict.trace_count() == 0);
  prefix.strict = false;
  const auto first_non_strict = minera::filter_prefix(log, prefix);
  assert(first_non_strict.trace_count() == 1);
  assert((activity_names(first_non_strict.traces.front()) ==
          std::vector<std::string>{"a"}));
  prefix.strict = true;

  prefix.occurrence = minera::FilterAnchorOccurrence::last;
  const auto last_strict = minera::filter_prefix(log, prefix);
  assert((activity_names(last_strict.traces.front()) ==
          std::vector<std::string>{"a", "b"}));

  prefix.strict = false;
  const auto last_non_strict = minera::filter_prefix(log, prefix);
  assert((activity_names(last_non_strict.traces.front()) ==
          std::vector<std::string>{"a", "b", "a"}));

  minera::PrefixSuffixFilterOptions suffix;
  suffix.activity = "a";
  const auto suffix_first = minera::filter_suffix(log, suffix);
  assert((activity_names(suffix_first.traces.front()) ==
          std::vector<std::string>{"b", "a", "c"}));
  suffix.occurrence = minera::FilterAnchorOccurrence::last;
  const auto suffix_last = minera::filter_suffix(log, suffix);
  assert((activity_names(suffix_last.traces.front()) ==
          std::vector<std::string>{"c"}));
  suffix.strict = false;
  const auto suffix_last_non_strict = minera::filter_suffix(log, suffix);
  assert((activity_names(suffix_last_non_strict.traces.front()) ==
          std::vector<std::string>{"a", "c"}));

  minera::LogFilterOptions integrated;
  integrated.prefix_activity = "a";
  integrated.prefix_strict = false;
  integrated.prefix_occurrence = minera::FilterAnchorOccurrence::last;
  integrated.suffix_activity = "b";
  integrated.suffix_occurrence = minera::FilterAnchorOccurrence::first;
  const auto combined = minera::filter_event_log(log, integrated);
  assert(combined.trace_count() == 1);
  assert((activity_names(combined.traces.front()) ==
          std::vector<std::string>{"a"}));

  assert(throws([&] {
    minera::PrefixSuffixFilterOptions invalid;
    (void)minera::filter_prefix(log, invalid);
  }));
  assert(throws([&] {
    minera::LogFilterOptions invalid;
    invalid.prefix_strict = false;
    (void)minera::filter_event_log(log, invalid);
  }));
}

// The mining filters over an imported CSV/XES log follow pm4py's DataFrame
// filters, which is what read_csv + format_dataframe and read_xes hand out.
void filter_event_log_follows_dataframe_cells() {
  // traces_intersecting: a case that only touches a bound from outside is not
  // an intersection; covering the whole range (endpoints inclusive) is.
  const auto timed = clock_log(
      {{"ends_at_from", {{"a", "2023-11-15T00:00:00Z"}, {"b", "2023-11-15T05:00:00Z"}}},
       {"starts_at_to", {{"a", "2023-11-15T10:00:00Z"}, {"b", "2023-11-15T12:00:00Z"}}},
       {"exact", {{"a", "2023-11-15T05:00:00Z"}, {"b", "2023-11-15T10:00:00Z"}}},
       {"inside", {{"a", "2023-11-15T06:00:00Z"}, {"b", "2023-11-15T07:00:00Z"}}},
       {"covers", {{"a", "2023-11-15T01:00:00Z"}, {"b", "2023-11-15T11:00:00Z"}}},
       {"single_at_from", {{"a", "2023-11-15T05:00:00Z"}}},
       {"single_at_to", {{"a", "2023-11-15T10:00:00Z"}}}});
  minera::LogFilterOptions window;
  window.time_from = "2023-11-15T05:00:00Z";
  window.time_to = "2023-11-15T10:00:00Z";
  window.time_mode = minera::TimeFilterMode::traces_intersecting;
  assert((case_ids(minera::filter_event_log(timed, window)) ==
          std::vector<std::string>{"exact", "inside", "covers"}));
  window.time_mode = minera::TimeFilterMode::traces_contained;
  assert((case_ids(minera::filter_event_log(timed, window)) ==
          std::vector<std::string>{"exact", "inside", "single_at_from", "single_at_to"}));

  // Attribute keys name DataFrame columns: first-class fields are selectable,
  // trace attributes answer to their `case:` column, and a float NaN cell is
  // missing (it neither matches nor is removed).
  std::istringstream xes(R"(<?xml version="1.0" encoding="utf-8" ?>
<log xes.version="1849-2016" xmlns="http://www.xes-standard.org/">
<trace><string key="concept:name" value="1"/><string key="grp" value="x"/>
<event><string key="concept:name" value="A"/><float key="org:resource" value="nan"/><date key="time:timestamp" value="2023-01-01T00:00:00+00:00"/></event>
<event><string key="concept:name" value="B"/><string key="org:resource" value="r1"/><date key="time:timestamp" value="2023-01-01T01:00:00+00:00"/></event>
</trace>
<trace><string key="concept:name" value="2"/><string key="grp" value="y"/>
<event><string key="concept:name" value="A"/><string key="org:resource" value="r2"/><date key="time:timestamp" value="2023-01-02T00:00:00+00:00"/></event>
</trace>
</log>
)");
  const auto log = minera::import_xes_event_log(xes);
  minera::LogFilterOptions by_resource;
  by_resource.attribute_key = "org:resource";
  by_resource.keep_attribute_values = {"r1"};
  auto kept = minera::filter_event_log(log, by_resource);
  assert(kept.trace_count() == 1 && (activity_names(kept.traces[0]) == std::vector<std::string>{"B"}));
  by_resource.keep_attribute_values.clear();
  by_resource.remove_attribute_values = {"nan"};
  kept = minera::filter_event_log(log, by_resource);
  assert(kept.event_count() == 3);
  minera::LogFilterOptions by_activity;
  by_activity.attribute_key = "concept:name";
  by_activity.keep_attribute_values = {"A"};
  by_activity.attribute_mode = minera::AttributeFilterMode::traces;
  assert(minera::filter_event_log(log, by_activity).trace_count() == 2);
  minera::LogFilterOptions resources;
  resources.remove_resources = {"nan"};
  assert(minera::filter_event_log(log, resources).event_count() == 3);
  resources.remove_resources.clear();
  resources.keep_resources = {"nan", "r2"};
  assert((case_ids(minera::filter_event_log(log, resources)) == std::vector<std::string>{"2"}));
  minera::LogFilterOptions by_case;
  by_case.case_attribute_key = "case:grp";
  by_case.keep_case_attribute_values = {"x"};
  assert((case_ids(minera::filter_event_log(log, by_case)) == std::vector<std::string>{"1"}));
  by_case.case_attribute_key = "grp";
  assert((case_ids(minera::filter_event_log(log, by_case)) == std::vector<std::string>{"1"}));

  // An empty range (from == to) keeps only a case running strictly across
  // that instant: the DataFrame rule is start < to and end > from.
  minera::LogFilterOptions instant;
  instant.time_from = "2023-11-15T05:00:00Z";
  instant.time_to = "2023-11-15T05:00:00Z";
  instant.time_mode = minera::TimeFilterMode::traces_intersecting;
  assert((case_ids(minera::filter_event_log(timed, instant)) ==
          std::vector<std::string>{"covers"}));

  // A CSV DataFrame keeps its case columns per row: case filters and the
  // event-level filter test each row's cell, even when the case's first row
  // is blank. The collapsed trace attribute still names the case for display.
  const auto csv = [](const char* text) {
    std::istringstream input(text);
    return minera::import_csv_event_log(input);
  };
  const auto rows = csv(
      "case_id,activity,timestamp,case:x\n"
      "c1,A,2024-01-01 00:00:00,\n"
      "c1,B,2024-01-01 00:01:00,u\n"
      "c2,A,2024-01-01 00:00:00,u\n"
      "c2,B,2024-01-01 00:01:00,v\n");
  minera::LogFilterOptions per_row;
  per_row.case_attribute_key = "case:x";
  per_row.keep_case_attribute_values = {"u"};
  assert((case_ids(minera::filter_event_log(rows, per_row)) ==
          std::vector<std::string>{"c1", "c2"}));
  per_row.keep_case_attribute_values.clear();
  per_row.remove_case_attribute_values = {"v"};
  assert((case_ids(minera::filter_event_log(rows, per_row)) ==
          std::vector<std::string>{"c1"}));
  per_row.case_attribute_key = "x";
  assert((case_ids(minera::filter_event_log(rows, per_row)) ==
          std::vector<std::string>{"c1"}));
  minera::LogFilterOptions row_cells;
  row_cells.attribute_key = "case:x";
  row_cells.keep_attribute_values = {"u"};
  const auto kept_rows = minera::filter_event_log(rows, row_cells);
  assert(kept_rows.event_count() == 2 &&
         (activity_names(kept_rows.traces[0]) == std::vector<std::string>{"B"}));
  // The case-id column is a column of every row as well.
  for (const auto* key : {"case_id", "case:concept:name"}) {
    minera::LogFilterOptions by_id;
    by_id.attribute_key = key;
    by_id.keep_attribute_values = {"c1"};
    assert((case_ids(minera::filter_event_log(rows, by_id)) ==
            std::vector<std::string>{"c1"}));
  }
  minera::LogFilterOptions xes_id;
  xes_id.attribute_key = "case:concept:name";
  xes_id.keep_attribute_values = {"2"};
  assert((case_ids(minera::filter_event_log(log, xes_id)) == std::vector<std::string>{"2"}));
}

void importer_rejects_malformed_rows() {
  // More fields than the first data row (read_csv: "Expected 2 fields in
  // line 3, saw 3"). Too few fields are NaN there, so a short row is read
  // and then dropped for its missing activity.
  assert(throws([] {
    const auto path = write_temp_log("case_id,activity\n1,A\n1,B,x\n");
    (void)minera::import_csv_event_log(path);
  }));
  assert(minera::import_csv_event_log(write_temp_log("case_id,activity\n1\n")).event_count() == 0);
  // A timestamp the reference conversion cannot read leaves its column
  // untyped there, and every reference consumer rejects it.
  assert(throws([] {
    const auto path = write_temp_log(
        "case_id,activity,timestamp\n1,A,01/02/2024 10:00\n1,B,garbage\n");
    (void)minera::import_csv_event_log(path);
  }));
  // Unterminated quoted field.
  assert(throws([] {
    const auto path = write_temp_log("case_id,activity\n1,\"open\n");
    (void)minera::import_csv_event_log(path);
  }));
  // Missing required column.
  assert(throws([] {
    const auto path = write_temp_log("id,activity\n1,A\n");
    (void)minera::import_csv_event_log(path);
  }));
}

minera::EventLog import_xes(const std::string& xml) {
  std::istringstream input(xml);
  return minera::import_xes_event_log(input);
}

std::filesystem::path write_temp_xes(const std::string& content) {
  auto path = std::filesystem::temp_directory_path() / "minera_core_test.xes";
  std::ofstream output(path, std::ios::binary);
  output << content;
  return path;
}

void xes_importer_reads_a_file_from_disk() {
  // A UTF-8 BOM is stripped, and the file-path overload opens it in binary.
  const auto path = write_temp_xes(
      "\xEF\xBB\xBF"
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
      "<log>\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"case-1\"/>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"A\"/>\n"
      "      <date key=\"time:timestamp\" value=\"2026-01-01T00:00:00\"/>\n"
      "    </event>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"B\"/>\n"
      "      <date key=\"time:timestamp\" value=\"2026-01-01T00:01:00\"/>\n"
      "    </event>\n"
      "  </trace>\n"
      "</log>\n");

  const auto log = minera::import_xes_event_log(path);
  assert(log.trace_count() == 1);
  assert(log.event_count() == 2);
  assert(log.traces[0].case_id == "case-1");
  assert(log.traces[0].events[0].activity == "A");
  assert(log.traces[0].events[1].activity == "B");

  const auto graph = minera::discover_directly_follows_graph(log);
  assert(graph.edge_count("A", "B") == 1);

  // Opening a path that does not exist is an error, not an empty log.
  assert(throws([] {
    (void)minera::import_xes_event_log(
        std::filesystem::temp_directory_path() / "minera_no_such_file.xes");
  }));
}

void xes_importer_reads_traces_and_events() {
  const auto log = import_xes(
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
      "<!-- a minimal XES log -->\n"
      "<log xes.version=\"1.0\">\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"case-1\"/>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"A\"/>\n"
      "      <date key=\"time:timestamp\" value=\"2026-01-01T00:00:00\"/>\n"
      "    </event>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"B\"/>\n"
      "      <date key=\"time:timestamp\" value=\"2026-01-01T00:01:00\"/>\n"
      "    </event>\n"
      "  </trace>\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"case-2\"/>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"A\"/>\n"
      "    </event>\n"
      "  </trace>\n"
      "</log>\n");

  assert(log.trace_count() == 2);
  assert(log.event_count() == 3);
  assert(log.traces[0].case_id == "case-1");
  assert(log.traces[0].events.size() == 2);
  assert(log.traces[0].events[0].activity == "A");
  assert(log.traces[0].events[0].case_id == "case-1");
  assert(log.traces[0].events[1].activity == "B");
  assert(log.traces[1].case_id == "case-2");
  assert(log.traces[1].events[0].activity == "A");

  // The XES log mines just like a CSV log would.
  const auto graph = minera::discover_directly_follows_graph(log);
  assert(graph.edge_count("A", "B") == 1);
}

void xes_importer_variants_ordering_limits_and_projection() {
  const std::string xml =
      "<log>\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"c\"/>\n"
      "    <string key=\"region\" value=\"west\"/>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"B\"/>\n"
      "      <date key=\"time:timestamp\" value=\"2026-01-01T00:02:00\"/>\n"
      "      <int key=\"cost\" value=\"2\"/>\n"
      "    </event>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"A\"/>\n"
      "      <date key=\"time:timestamp\" value=\"2026-01-01T00:01:00\"/>\n"
      "      <string key=\"ignored\" value=\"x\"/>\n"
      "    </event>\n"
      "  </trace>\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"d\"/>\n"
      "    <event><string key=\"concept:name\" value=\"C\"/>"
      "<date key=\"time:timestamp\" value=\"2025-12-31T23:59:00Z\"/></event>\n"
      "  </trace>\n"
      "</log>\n";

  // XML order is authoritative unless timestamp sorting is explicitly enabled.
  const auto document_order = import_xes(xml);
  assert(document_order.traces.size() == 2);
  assert(document_order.traces[0].events[0].activity == "B");
  assert(document_order.traces[0].events[1].activity == "A");

  minera::XesImportOptions sorted_options;
  sorted_options.timestamp_sort = true;
  std::istringstream sorted_input(xml);
  const auto sorted = minera::import_xes_event_log(sorted_input, sorted_options);
  assert(sorted.traces[0].case_id == "d");
  assert(sorted.traces[1].case_id == "c");
  assert(sorted.traces[1].events[0].activity == "A");
  assert(sorted.traces[1].events[1].activity == "B");

  sorted_options.reverse_sort = true;
  std::istringstream reversed_input(xml);
  const auto reversed =
      minera::import_xes_event_log(reversed_input, sorted_options);
  assert(reversed.traces[0].case_id == "c");
  assert(reversed.traces[0].events[0].activity == "B");

  minera::XesImportOptions projected_options;
  projected_options.max_traces = 1;
  projected_options.attributes_to_read = {"cost"};
  std::istringstream projected_input(xml);
  const auto projected =
      minera::import_xes_event_log(projected_input, projected_options);
  assert(projected.trace_count() == 1);
  assert(projected.traces[0].attribute("region") == nullptr);
  assert(*projected.traces[0].events[0].attribute("cost") == "2");
  assert(projected.traces[0].events[1].attribute("ignored") == nullptr);

  const std::vector<minera::XesImportVariant> variants = {
      minera::XesImportVariant::ITERPARSE,
      minera::XesImportVariant::LINE_BY_LINE,
      minera::XesImportVariant::ITERPARSE_MEM_COMPRESSED,
      minera::XesImportVariant::ITERPARSE_20,
      minera::XesImportVariant::CHUNK_REGEX,
      minera::XesImportVariant::RUSTXES};
  for (const auto variant : variants) {
    minera::XesImportOptions variant_options;
    variant_options.variant = variant;
    std::istringstream variant_input(xml);
    assert(minera::import_xes_event_log(variant_input, variant_options)
               .trace_count() == 2);
    assert(minera::parse_xes_import_variant(
               minera::xes_import_variant_name(variant)) == variant);
  }
  assert(minera::parse_xes_import_variant("lxml") ==
         minera::XesImportVariant::kIterparse);
  assert(minera::parse_xes_import_variant("nonstandard") ==
         minera::XesImportVariant::kLineByLine);
  assert(minera::parse_xes_import_variant("r4pm") ==
         minera::XesImportVariant::kRustXes);
  assert(throws([] { (void)minera::parse_xes_import_variant("unknown"); }));
}

void xes_importer_decodes_entities_and_ignores_nesting() {
  // Nested sub-attributes must not be mistaken for case/activity attributes,
  // and XML entities in values are decoded.
  const auto log = import_xes(
      "<log>\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"Tom &amp; Jerry\"/>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"Pay &lt;50&gt;\">\n"
      "        <string key=\"concept:name\" value=\"NESTED\"/>\n"
      "      </string>\n"
      "      <string key=\"org:resource\" value=\"clerk\"/>\n"
      "    </event>\n"
      "  </trace>\n"
      "</log>\n");

  assert(log.trace_count() == 1);
  assert(log.traces[0].case_id == "Tom & Jerry");
  assert(log.traces[0].events.size() == 1);
  assert(log.traces[0].events[0].activity == "Pay <50>");
}

void csv_importer_captures_extra_columns_as_attributes() {
  // Columns beyond case/activity/timestamp/resource become generic event
  // attributes keyed by their header; blank cells mean "no attribute".
  const auto path = write_temp_log(
      "case_id,activity,timestamp,resource,channel,amount\n"
      "1,A,2026-01-01T00:00:00,alice,web,100\n"
      "1,B,2026-01-01T00:01:00,bob,,250\n");

  const auto log = minera::import_csv_event_log(path);
  const auto& events = log.traces.front().events;
  assert(events[0].attributes.size() == 2);
  assert(events[0].attributes[0].key == "channel");
  assert(events[0].attributes[0].value == "web");
  assert(events[0].attributes[0].kind == minera::AttributeKind::kString);
  assert(*events[0].attribute("amount") == "100");
  // The blank channel cell leaves only the amount on the second event, and
  // the first-class fields never double as generic attributes.
  assert(events[1].attributes.size() == 1);
  assert(events[1].attribute("channel") == nullptr);
  assert(*events[1].attribute("amount") == "250");
  assert(events[1].attribute("resource") == nullptr);
  assert(events[1].resource == "bob");
}

void csv_na_spellings_in_attribute_cells_are_missing() {
  // read_csv reads NaN, null, None, NA, n/a, ... in any column as NaN, so the
  // batch import leaves resource, lifecycle and extra attribute cells holding
  // one missing, like blank cells (review Y2-2). Stream readers keep them.
  const std::string text =
      "case_id,activity,timestamp,resource,lifecycle,channel\n"
      "1,A,2026-01-01T00:00:00,NaN,null,None\n"
      "1,B,2026-01-01T00:01:00,r1,complete,n/a\n"
      "1,C,2026-01-01T00:02:00,null,NA,web\n"
      "1,D,2026-01-01T00:03:00, None ,#N/A,nan\n";
  {
    std::istringstream input(text);
    const auto data = minera::import_csv_event_data(input);
    const auto& events = data.log.traces.front().events;
    assert(events.size() == 4);
    assert(events[0].resource.empty() && !events[0].has_resource());
    assert(events[0].lifecycle.empty() && !events[0].has_lifecycle());
    assert(events[0].attribute("channel") == nullptr);
    assert(events[1].resource == "r1" && events[1].lifecycle == "complete");
    assert(events[1].attribute("channel") == nullptr);
    assert(events[2].resource.empty() && events[2].lifecycle.empty());
    assert(*events[2].attribute("channel") == "web");
    // " None " is no NA spelling to read_csv, which keeps the padded text
    // (review Z1-4); the default trimming (declared) drops the padding.
    assert(events[3].resource == "None" && events[3].has_resource());
    assert(events[3].lifecycle.empty() && events[3].attribute("channel") == nullptr);
    // The flat table holds the same missing cells.
    const auto& row = data.table.rows.front();
    for (std::size_t i = 3; i < 6; ++i) assert(row[i] && row[i]->value.empty());
    assert(row[3]->first_class_state == minera::FirstClassAttributeState::kMissing);
    minera::AttributeStatisticsOptions options;
    options.attribute_key = "resource";
    const auto counts = minera::discover_attribute_statistics(data.log, options);
    assert(counts.entries.size() == 2 && counts.entries[0].value == "r1" &&
           counts.entries[0].count == 1 && counts.entries[1].value == "None");
  }
  {
    // Review Z1-4: padded NA spellings are values in every column, the
    // case-id and activity columns included; unpadded ones stay missing.
    std::istringstream input(
        "case_id,activity,timestamp,resource,cost\n"
        " NA,A,2026-01-01T00:00:00, NA ,None \n"
        "NA,B,2026-01-01T00:01:00,r1,NA\n"
        "2,null ,2026-01-01T00:02:00,NA,5\n"
        "2,null,2026-01-01T00:03:00,NA,5\n");
    const auto data = minera::import_csv_event_data(input);
    assert(data.log.traces.size() == 2);
    const auto& first = data.log.traces[0].case_id == "NA" ? data.log.traces[0]
                                                           : data.log.traces[1];
    assert(first.case_id == "NA" && first.events.size() == 1);
    assert(first.events[0].resource == "NA" && *first.events[0].attribute("cost") == "None");
    const auto& second = data.log.traces[0].case_id == "2" ? data.log.traces[0]
                                                           : data.log.traces[1];
    assert(second.events.size() == 1 && second.events[0].activity == "null");
    assert(second.events[0].resource.empty());
  }
  {
    minera::CsvImportOptions stream;
    stream.keep_na_first_class_values = true;
    std::istringstream input(text);
    const auto data = minera::import_csv_event_data(input, stream);
    const auto& events = data.log.traces.front().events;
    assert(events[0].resource == "NaN" && events[0].lifecycle == "null");
    assert(*events[0].attribute("channel") == "None");
  }
}

void xes_importer_captures_generic_event_attributes() {
  // Scalar event attributes beyond the standard activity/timestamp/resource
  // keys are kept with their XES type; nested sub-attributes and trace-level
  // attributes are not event attributes.
  const auto log = import_xes(
      "<log>\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"c\"/>\n"
      "    <string key=\"customer\" value=\"trace-level\"/>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"A\"/>\n"
      "      <string key=\"org:resource\" value=\"clerk\"/>\n"
      "      <string key=\"channel\" value=\"web\">\n"
      "        <string key=\"nested\" value=\"ignored\"/>\n"
      "      </string>\n"
      "      <int key=\"amount\" value=\"100\"/>\n"
      "      <boolean key=\"approved\" value=\"true\"/>\n"
      "    </event>\n"
      "  </trace>\n"
      "</log>\n");

  const auto& event = log.traces.front().events.front();
  assert(event.activity == "A");
  assert(event.resource == "clerk");
  assert(event.attributes.size() == 3);
  assert(event.attributes[0].key == "channel");
  assert(event.attributes[0].kind == minera::AttributeKind::kString);
  assert(event.attributes[1].key == "amount");
  assert(event.attributes[1].value == "100");
  assert(event.attributes[1].kind == minera::AttributeKind::kInt);
  assert(event.attributes[2].key == "approved");
  assert(event.attributes[2].kind == minera::AttributeKind::kBoolean);
  assert(event.attribute("nested") == nullptr);
  assert(event.attribute("customer") == nullptr);
}

void xes_export_round_trips_generic_attributes() {
  // Attributes survive an export/import cycle with their XES types, so an
  // <int> stays an <int>; explicitly typed invalid dates are rejected.
  minera::EventLog log;
  log.attributes.push_back(
      {"@@aligned_variant", "a,b", minera::AttributeKind::kString});
  minera::Trace trace;
  trace.case_id = "c1";
  minera::Event event;
  event.case_id = "c1";
  event.activity = "a";
  event.attributes.push_back({"amount", "100", minera::AttributeKind::kInt});
  event.attributes.push_back(
      {"channel <&>", "web \"x\"", minera::AttributeKind::kString});
  event.attributes.push_back(
      {"due", "2026-03-01T10:00:00Z", minera::AttributeKind::kDate});
  trace.events.push_back(event);
  log.traces.push_back(trace);

  const auto xes = minera::to_xes(log);
  assert(xes.find("<string key=\"@@aligned_variant\" value=\"a,b\"/>") !=
         std::string::npos);
  assert(xes.find("<int key=\"amount\" value=\"100\"/>") != std::string::npos);
  assert(xes.find("<date key=\"due\" value=\"2026-03-01T10:00:00+00:00\"/>") !=
         std::string::npos);

  auto invalid = log;
  invalid.traces.front().events.front().attributes.push_back(
      {"odd-date", "someday", minera::AttributeKind::kDate});
  bool invalid_date_threw = false;
  try {
    (void)minera::to_xes(invalid);
  } catch (const std::invalid_argument&) {
    invalid_date_threw = true;
  }
  assert(invalid_date_threw);

  std::istringstream input(xes);
  const auto reread = minera::import_xes_event_log(input);
  assert(*reread.attribute("@@aligned_variant") == "a,b");
  const auto& back = reread.traces.front().events.front();
  assert(back.attributes.size() == 3);
  assert(back.attributes[0].kind == minera::AttributeKind::kInt);
  assert(back.attributes[0].value == "100");
  assert(*back.attribute("channel <&>") == "web \"x\"");
  assert(back.attributes[2].kind == minera::AttributeKind::kDate);
}

// A three-event trace with a channel attribute on two events: web on a,
// phone on b, nothing on c.
minera::EventLog attribute_filter_log() {
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "1";
  trace.events.push_back(
      minera::Event{"1", "a", "", "", 0, {{"channel", "web", {}}}});
  trace.events.push_back(
      minera::Event{"1", "b", "", "", 1, {{"channel", "phone", {}}}});
  trace.events.push_back(minera::Event{"1", "c", "", "", 2});
  log.traces.push_back(trace);
  return log;
}

void filter_attribute_events_mode_keeps_and_removes() {
  const auto log = attribute_filter_log();

  minera::LogFilterOptions keep;
  keep.attribute_key = "channel";
  keep.keep_attribute_values = {"web"};
  assert(keep.any());
  const auto only_web = minera::filter_event_log(log, keep);
  // Only the web event survives a keep-set; the attribute-less event drops.
  assert((activity_names(only_web.traces.front()) ==
          std::vector<std::string>{"a"}));

  minera::LogFilterOptions remove;
  remove.attribute_key = "channel";
  remove.remove_attribute_values = {"phone"};
  const auto no_phone = minera::filter_event_log(log, remove);
  // The phone event goes; the attribute-less event is never dropped by a
  // remove-set.
  assert((activity_names(no_phone.traces.front()) ==
          std::vector<std::string>{"a", "c"}));

  minera::LogFilterOptions carriers;
  carriers.attribute_key = "channel";
  const auto with_key = minera::filter_event_log(log, carriers);
  // A bare key keeps only the events that carry the attribute at all.
  assert((activity_names(with_key.traces.front()) ==
          std::vector<std::string>{"a", "b"}));
}

void filter_attribute_traces_mode_selects_cases() {
  auto log = attribute_filter_log();
  minera::Trace other;
  other.case_id = "2";
  other.events.push_back(
      minera::Event{"2", "a", "", "", 0, {{"channel", "phone", {}}}});
  log.traces.push_back(other);
  minera::Trace plain;
  plain.case_id = "3";
  plain.events.push_back(minera::Event{"3", "a", "", "", 0});
  log.traces.push_back(plain);

  minera::LogFilterOptions keep;
  keep.attribute_key = "channel";
  keep.keep_attribute_values = {"web"};
  keep.attribute_mode = minera::AttributeFilterMode::traces;
  const auto web_cases = minera::filter_event_log(log, keep);
  // Case 1 has a web event somewhere, so it survives whole.
  assert(web_cases.trace_count() == 1);
  assert(web_cases.traces.front().events.size() == 3);

  minera::LogFilterOptions remove;
  remove.attribute_key = "channel";
  remove.remove_attribute_values = {"phone"};
  remove.attribute_mode = minera::AttributeFilterMode::traces;
  const auto no_phone_cases = minera::filter_event_log(log, remove);
  // Both cases touching phone drop; the attribute-less case survives.
  assert(no_phone_cases.trace_count() == 1);
  assert(no_phone_cases.traces.front().case_id == "3");

  minera::LogFilterOptions carriers;
  carriers.attribute_key = "channel";
  carriers.attribute_mode = minera::AttributeFilterMode::traces;
  const auto with_key = minera::filter_event_log(log, carriers);
  // A bare key keeps the cases where the attribute appears at all.
  assert(with_key.trace_count() == 2);
}

void filter_attribute_values_require_a_key() {
  assert(throws([] {
    minera::LogFilterOptions options;
    options.keep_attribute_values = {"web"};
    assert(options.any());
    (void)minera::filter_event_log(attribute_filter_log(), options);
  }));
}

void json_export_carries_event_attributes() {
  auto log = attribute_filter_log();
  minera::EventAttribute payload{"payload", "",
                                 minera::AttributeKind::kString};
  payload.container = minera::AttributeContainerKind::kContainer;
  minera::EventAttribute nested{"score", "7", minera::AttributeKind::kInt};
  nested.typed_value = std::int64_t{7};
  payload.children.push_back(std::move(nested));
  log.traces[0].events[0].attributes.push_back(std::move(payload));
  minera::EventAttribute non_finite{"ratio", "NaN",
                                    minera::AttributeKind::kFloat};
  non_finite.typed_value = std::numeric_limits<double>::quiet_NaN();
  log.traces[0].events[0].attributes.push_back(std::move(non_finite));
  log.traces[0].case_id_source_key = "business.case";
  log.traces[0].events[0].activity_source_key = "business.activity";
  log.metadata.globals.push_back({"custom", {{"ordered", "yes"}}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto json = minera::analysis_json("test", log, graph);

  // Per-event attributes ride along in the traces block.
  assert(json.find("\"attributes\": {\"channel\": \"web\"") !=
         std::string::npos);
  // The summary lists the key with its event count and value frequencies.
  assert(json.find("\"event_attributes\": [") != std::string::npos);
  assert(json.find("{\"key\": \"channel\", \"events\": 2, "
                   "\"distinct_values\": 2, \"values\": [") !=
         std::string::npos);
  assert(json.find("{\"value\": \"phone\", \"count\": 1}") !=
         std::string::npos);
  assert(json.find("\"log_metadata\":") != std::string::npos);
  assert(json.find("\"globals\":[{\"scope\":\"custom\"") !=
         std::string::npos);
  assert(json.find("\"attribute_details\": [") != std::string::npos);
  assert(json.find("\"container\":\"container\"") !=
         std::string::npos);
  assert(json.find("\"typed_value\":7") != std::string::npos);
  assert(json.find("\"typed_value\":\"NaN\"") != std::string::npos);
  assert(json.find("\"case_id_source_key\": \"business.case\"") !=
         std::string::npos);
  assert(json.find("\"activity_source_key\": \"business.activity\"") !=
         std::string::npos);
  assert(json.find("\"activity_state\": \"present\"") !=
         std::string::npos);

  // A log without generic attributes omits the field entirely.
  const auto plain = log_from_variants({{"a", "b"}});
  const auto plain_graph = minera::discover_directly_follows_graph(plain);
  const auto plain_json = minera::analysis_json("test", plain, plain_graph);
  assert(plain_json.find("event_attributes") == std::string::npos);
}

void importers_read_lifecycle_transitions() {
  // The CSV `lifecycle` column and the XES lifecycle:transition attribute
  // both land on the first-class lifecycle field, never on the generic
  // event attributes.
  const auto path = write_temp_log(
      "case_id,activity,timestamp,lifecycle,channel\n"
      "1,A,2026-01-01T00:00:00,start,web\n"
      "1,A,2026-01-01T00:00:30,complete,web\n");
  const auto csv_log = minera::import_csv_event_log(path);
  const auto& csv_events = csv_log.traces.front().events;
  assert(csv_events[0].lifecycle == "start");
  assert(csv_events[1].lifecycle == "complete");
  assert(csv_events[0].attribute("lifecycle") == nullptr);
  assert(*csv_events[0].attribute("channel") == "web");

  const auto xes_log = import_xes(
      "<log>\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"c\"/>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"A\"/>\n"
      "      <string key=\"lifecycle:transition\" value=\"start\"/>\n"
      "    </event>\n"
      "  </trace>\n"
      "</log>\n");
  const auto& xes_event = xes_log.traces.front().events.front();
  assert(xes_event.lifecycle == "start");
  assert(xes_event.attribute("lifecycle:transition") == nullptr);
}

void xes_export_round_trips_lifecycle() {
  // Lifecycle transitions survive an export/import cycle, and the export
  // declares the Lifecycle extension only when the log uses one.
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "c1";
  trace.events.push_back(minera::Event{"c1", "a", "", "", 0, {}, "start"});
  trace.events.push_back(minera::Event{"c1", "a", "", "", 1, {}, "complete"});
  log.traces.push_back(trace);

  minera::XesExportOptions options;
  options.infer_metadata = true;
  const auto xes = minera::serialize_xes(log, options);
  assert(xes.find("lifecycle.xesext") != std::string::npos);
  assert(xes.find("<string key=\"lifecycle:transition\" value=\"start\"/>") !=
         std::string::npos);

  std::istringstream input(xes);
  const auto reread = minera::import_xes_event_log(input);
  assert(reread.traces.front().events[0].lifecycle == "start");
  assert(reread.traces.front().events[1].lifecycle == "complete");

  // An atomic log declares no Lifecycle extension.
  const auto atomic =
      minera::serialize_xes(log_from_variants({{"a"}}), options);
  assert(atomic.find("lifecycle.xesext") == std::string::npos);
}

void filter_projects_by_lifecycle() {
  // One case: a start, a complete, and an atomic b without a lifecycle.
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "1";
  trace.events.push_back(minera::Event{"1", "a", "", "", 0, {}, "start"});
  trace.events.push_back(minera::Event{"1", "a", "", "", 1, {}, "complete"});
  trace.events.push_back(minera::Event{"1", "b", "", "", 2});
  log.traces.push_back(trace);

  minera::LogFilterOptions keep;
  keep.keep_lifecycles = {"complete"};
  assert(keep.any());
  const auto completes = minera::filter_event_log(log, keep);
  // Only the complete survives; the lifecycle-less event is never kept by a
  // keep-set — this is the projection that makes a start/complete log atomic.
  assert(completes.traces.front().events.size() == 1);
  assert(completes.traces.front().events.front().lifecycle == "complete");

  minera::LogFilterOptions remove;
  remove.remove_lifecycles = {"start"};
  const auto no_starts = minera::filter_event_log(log, remove);
  // The start goes; the lifecycle-less event is never dropped by a remove-set.
  assert((activity_names(no_starts.traces.front()) ==
          std::vector<std::string>{"a", "b"}));
}

void alignment_summary_tallies_moves_per_activity() {
  // Model: a → b → c. Log: three clean traces, two skipping b (a model move
  // each), one inserting an unknown x (a log move). The aggregate must weigh
  // each variant by its trace count and rank deviating activities first.
  const auto tree =
      minera::discover_process_tree(log_from_variants({{"a", "b", "c"}}));
  const auto net = minera::to_petri_net(tree);
  const auto log = log_from_variants({{"a", "b", "c"},
                                      {"a", "b", "c"},
                                      {"a", "b", "c"},
                                      {"a", "c"},
                                      {"a", "c"},
                                      {"a", "b", "x", "c"}});
  const auto alignment = minera::check_alignment(log, net);
  assert(alignment.computed);

  const auto summary = minera::summarize_alignment_moves(alignment);
  assert(summary.size() == 4);
  // b: skipped twice, otherwise synchronous — the most deviating activity.
  assert(summary[0].activity == "b");
  assert(summary[0].synchronous == 4);
  assert(summary[0].log_moves == 0);
  assert(summary[0].model_moves == 2);
  // x: inserted once; the model has no step for it at all.
  assert(summary[1].activity == "x");
  assert(summary[1].synchronous == 0);
  assert(summary[1].log_moves == 1);
  assert(summary[1].model_moves == 0);
  // a and c never deviate; equal tallies fall back to alphabetical order.
  assert(summary[2].activity == "a");
  assert(summary[2].synchronous == 6);
  assert(summary[3].activity == "c");
  assert(summary[3].synchronous == 6);
  assert(summary[2].log_moves + summary[2].model_moves == 0);

  // The aggregate retains both document activity ids and lossless labels.
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto json = minera::alignment_json(alignment, graph);
  assert(json.find("\"activity_deviations\": [") != std::string::npos);
  const std::string b_entry =
      "{\"activity\": " + std::to_string(*graph.activity_id("b")) +
      ", \"activity_name\": \"b\", \"synchronous\": 4, \"log_moves\": 0, "
      "\"model_moves\": 2}";
  assert(json.find(b_entry) != std::string::npos);

  // An uncomputable alignment aggregates to nothing.
  assert(minera::summarize_alignment_moves(minera::AlignmentResult{
                                               false, false})
             .empty());
}

void replay_firing_sequences_walk_fitting_variants() {
  const auto tree = minera::discover_process_tree(log_from_variants({{"a", "b"}}));
  const auto net = minera::to_petri_net(tree);
  const auto sequences =
      minera::replay_firing_sequences(net, {{"a", "b"}, {"a", "x"}, {"b"}});
  assert(sequences.size() == 3);

  // The fitting variant yields one entry per event plus the finish routing,
  // each event entry ending with its visible transition.
  assert(sequences[0]);
  assert(sequences[0]->size() == 3);
  for (std::size_t i = 0; i < 2; ++i) {
    const auto& fired = (*sequences[0])[i];
    assert(!fired.empty());
    const auto& last = net.transitions()[fired.back()];
    assert(!last.silent());
    assert(net.activities()[*last.activity] == (i == 0 ? "a" : "b"));
  }

  // An unknown activity and a missing-token replay both disqualify.
  assert(!sequences[1]);
  assert(!sequences[2]);
}

// Register → (Approve | Reject) → Notify, with a numeric case attribute
// `amount` deciding the branch: 12 approvals at 500, 8 rejections at 2000.
minera::EventLog decision_amount_log() {
  minera::EventLog log;
  for (std::size_t c = 0; c < 20; ++c) {
    const bool approve = c < 12;
    minera::Trace trace;
    trace.case_id = std::to_string(c + 1);
    trace.attributes.push_back({"amount", approve ? "500" : "2000",
                                minera::AttributeKind::kInt});
    std::size_t order = 0;
    for (const char* activity :
         {"Register", approve ? "Approve" : "Reject", "Notify"}) {
      trace.events.push_back(
          minera::Event{trace.case_id, activity, "", "", order++});
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

minera::PetriNet decision_activity_selector_net() {
  minera::PetriNet net;
  const auto source = net.add_place();
  const auto choice = net.add_place();
  const auto sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  net.set_activities({"Register", "Approve", "Reject"});
  net.add_transition(0, {source}, {choice});
  net.add_transition(1, {choice}, {sink});
  net.add_transition(2, {choice}, {sink});
  return net;
}

minera::EventLog decision_activity_selector_log() {
  minera::EventLog log;
  for (std::size_t c = 0; c < 20; ++c) {
    const bool approve = c < 12;
    minera::Trace trace;
    trace.case_id = std::to_string(c + 1);
    minera::Event first{trace.case_id, "recorded", "", "", 0};
    first.attributes.push_back(
        {"stage", "Register", minera::AttributeKind::kString});
    minera::Event branch{trace.case_id, "recorded", "", "", 1};
    branch.attributes.push_back(
        {"stage", approve ? "Approve" : "Reject",
         minera::AttributeKind::kString});
    trace.events.push_back(std::move(first));
    trace.events.push_back(std::move(branch));
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void decision_mining_supports_a_custom_activity_field() {
  const auto log = decision_activity_selector_log();
  const auto net = decision_activity_selector_net();

  const auto default_result = minera::mine_decisions(log, net);
  assert(default_result.activity_attribute == "concept:name");

  minera::DecisionMiningOptions selected;
  selected.activity_attribute = "stage";
  const auto result = minera::mine_decisions(log, net, selected);
  assert(result.activity_attribute == "stage");
  assert(result.replayed_traces == 20);
  assert(result.aligned_traces == 0);
  assert(result.alignment_failures == 0);
  assert(result.decision_points.size() == 1);
  const auto& point = result.decision_points.front();
  assert(point.observations == 20);
  assert(point.branches.size() == 2);
  const auto approve = std::find(point.branches.begin(), point.branches.end(),
                                 "Approve");
  const auto reject = std::find(point.branches.begin(), point.branches.end(),
                                "Reject");
  assert(approve != point.branches.end() && reject != point.branches.end());
  const auto& counts = point.nodes.front().branch_counts;
  assert(counts[static_cast<std::size_t>(approve - point.branches.begin())] ==
         12);
  assert(counts[static_cast<std::size_t>(reject - point.branches.begin())] == 8);

  bool threw = false;
  try {
    minera::DecisionMiningOptions missing;
    missing.activity_attribute = "does-not-exist";
    (void)minera::mine_decisions(log, net, missing);
  } catch (const std::invalid_argument& error) {
    threw = std::string(error.what()).find("activity attribute") !=
            std::string::npos;
  }
  assert(threw);
}

void decision_mining_recovers_a_numeric_rule() {
  const auto log = decision_amount_log();
  const auto net = minera::to_petri_net(minera::discover_process_tree(log));
  const auto decisions = minera::mine_decisions(log, net);

  // The inductive model fits its own log perfectly: every trace contributes.
  assert(decisions.observed_traces == 20);
  assert(decisions.trace_count == 20);
  assert(decisions.decision_points.size() == 1);

  const auto& point = decisions.decision_points.front();
  assert(point.observations == 20);
  assert(point.branches.size() == 2);
  const bool approve_first = point.branches[0] == "Approve";
  assert(point.branches[approve_first ? 0 : 1] == "Approve");
  assert(point.branches[approve_first ? 1 : 0] == "Reject");

  // The mined rule is a threshold on the amount, separating 500 from 2000.
  const auto& root = point.nodes.front();
  assert(root.then_child >= 0);
  assert(root.split.key == "amount");
  assert(root.split.numeric);
  assert(root.split.threshold > 500.0 && root.split.threshold < 2000.0);
  assert(point.accuracy == 1.0);
  assert(point.majority_share == 0.6);
}

void decision_mining_uses_prior_event_attributes_only() {
  // The channel is written by Register — one step before the choice — so it
  // is in scope and separates the branches. A second run tags the *choice
  // event itself* instead: information that does not exist yet when the
  // token leaves the decision place, so no rule may use it.
  const auto build = [](bool on_register) {
    minera::EventLog log;
    for (std::size_t c = 0; c < 20; ++c) {
      const bool web = c < 12;
      minera::Trace trace;
      trace.case_id = std::to_string(c + 1);
      std::size_t order = 0;
      minera::Event reg{trace.case_id, "Register", "", "", order++};
      minera::Event check{trace.case_id,
                          web ? "AutoCheck" : "ManualCheck", "", "", order++};
      minera::EventAttribute channel{
          "channel", web ? "web" : "phone", minera::AttributeKind::kString};
      (on_register ? reg : check).attributes.push_back(channel);
      trace.events.push_back(std::move(reg));
      trace.events.push_back(std::move(check));
      trace.events.push_back(
          minera::Event{trace.case_id, "Done", "", "", order++});
      log.traces.push_back(std::move(trace));
    }
    return log;
  };

  const auto in_scope = build(true);
  const auto net = minera::to_petri_net(minera::discover_process_tree(in_scope));
  const auto found = minera::mine_decisions(in_scope, net);
  assert(found.decision_points.size() == 1);
  const auto& rule = found.decision_points.front();
  assert(rule.nodes.front().then_child >= 0);
  assert(rule.nodes.front().split.key == "channel");
  assert(!rule.nodes.front().split.numeric);
  assert(rule.nodes.front().split.value == "web");
  assert(rule.accuracy == 1.0);

  const auto too_late = build(false);
  const auto blind = minera::mine_decisions(too_late, net);
  assert(blind.decision_points.size() == 1);
  // Single-leaf tree: the attribute arrives with the choice, not before it.
  assert(blind.decision_points.front().nodes.size() == 1);
  assert(blind.decision_points.front().accuracy ==
         blind.decision_points.front().majority_share);
}

void decision_mining_options_bound_tree_and_scope_attributes() {
  const auto log = decision_amount_log();
  const auto net = minera::to_petri_net(minera::discover_process_tree(log));

  minera::DecisionMiningOptions shallow;
  shallow.max_depth = 0;
  const auto shallow_result = minera::mine_decisions(log, net, shallow);
  assert(shallow_result.decision_points.size() == 1);
  assert(shallow_result.decision_points.front().nodes.size() == 1);

  minera::DecisionMiningOptions no_trace_attributes;
  no_trace_attributes.include_trace_attributes = false;
  no_trace_attributes.attributes = {"amount"};
  const auto without_context =
      minera::mine_decisions(log, net, no_trace_attributes);
  assert(without_context.decision_points.size() == 1);
  assert(without_context.decision_points.front().nodes.size() == 1);

  bool threw = false;
  try {
    minera::DecisionMiningOptions invalid;
    invalid.max_depth = 65;
    (void)minera::mine_decisions(log, net, invalid);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
}

void decision_mining_uses_alignment_for_deviating_traces() {
  auto log = decision_amount_log();
  const auto net = minera::to_petri_net(minera::discover_process_tree(log));

  // A trace with an activity the model lacks is aligned: the inserted model
  // branch still gives a deterministic decision observation.
  minera::Trace rogue;
  rogue.case_id = "rogue";
  rogue.events.push_back(minera::Event{"rogue", "Register", "", "", 0});
  rogue.events.push_back(minera::Event{"rogue", "Zap", "", "", 1});
  log.traces.push_back(std::move(rogue));

  const auto decisions = minera::mine_decisions(log, net);
  assert(decisions.trace_count == 21);
  assert(decisions.observed_traces == 21);
  assert(decisions.replayed_traces == 20);
  assert(decisions.aligned_traces == 1);
  assert(decisions.alignment_failures == 0);
  assert(decisions.decision_points.size() == 1);
  assert(decisions.decision_points.front().observations == 21);
}

void json_export_carries_the_decisions_contract() {
  const auto log = decision_amount_log();
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto net = minera::to_petri_net(minera::discover_process_tree(log));
  auto decisions = minera::mine_decisions(log, net);
  decisions.miner = "inductive";

  const auto json = minera::analysis_json(
      "test", log, graph, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, &decisions);
  for (const char* key :
      {"\"decisions\"", "\"miner\": \"inductive\"", "\"observed_traces\": 20",
        "\"replayed_traces\": 20", "\"aligned_traces\": 0",
        "\"activity_attribute\": \"concept:name\"",
        "\"decision_points\"", "\"branches\"", "\"tree\"",
        "\"key\": \"amount\"", "\"threshold\"", "\"branch\"",
        "\"accuracy\"", "\"majority_share\""}) {
    assert(json.find(key) != std::string::npos);
  }
  // Omitted entirely when not supplied.
  const auto without = minera::analysis_json("test", log, graph);
  assert(without.find("\"decisions\"") == std::string::npos);

  // The standalone writer serves the same object for the server endpoint.
  const auto standalone = minera::decisions_json(decisions);
  assert(standalone.find("\"decision_points\"") != std::string::npos);
}

void csv_importer_maps_case_columns_to_case_attributes() {
  // A `case:`-prefixed column is a case attribute: stored once on the trace
  // under the unprefixed key, taken from the case's earliest row as the
  // reference does (a blank cell there leaves it missing), and never doubled
  // as an event attribute.
  const auto path = write_temp_log(
      "case_id,activity,timestamp,case:region,amount\n"
      "1,A,2026-01-01T00:00:00,,100\n"
      "1,B,2026-01-01T00:01:00,north,250\n"
      "1,C,2026-01-01T00:02:00,south,300\n"
      "2,A,2026-01-01T00:03:00,east,\n");

  const auto log = minera::import_csv_event_log(path);
  const auto& first = log.traces[0];
  // The earliest row's cell is blank, so the case has no region; later
  // values are not consulted.
  assert(first.attributes.empty());
  assert(first.attribute("region") == nullptr);
  const auto& second = log.traces[1];
  assert(second.attributes.size() == 1);
  assert(second.attributes[0].key == "region");
  assert(*second.attribute("region") == "east");
  assert(second.attributes[0].kind == minera::AttributeKind::kString);
  // The column feeds the trace, not the events; other columns still do.
  assert(first.events[0].attribute("region") == nullptr);
  assert(first.events[0].attribute("case:region") == nullptr);
  assert(*first.events[0].attribute("amount") == "100");
}

void xes_importer_captures_case_attributes() {
  // Scalar trace attributes beyond concept:name are case attributes, kept
  // with their XES type; nested sub-attributes are ignored and the case id
  // itself is never doubled.
  const auto log = import_xes(
      "<log>\n"
      "  <trace>\n"
      "    <string key=\"concept:name\" value=\"c\"/>\n"
      "    <int key=\"AMOUNT_REQ\" value=\"20000\"/>\n"
      "    <string key=\"customer\" value=\"acme\">\n"
      "      <string key=\"nested\" value=\"ignored\"/>\n"
      "    </string>\n"
      "    <event>\n"
      "      <string key=\"concept:name\" value=\"A\"/>\n"
      "    </event>\n"
      "  </trace>\n"
      "</log>\n");

  const auto& trace = log.traces.front();
  assert(trace.case_id == "c");
  assert(trace.attributes.size() == 2);
  assert(trace.attributes[0].key == "AMOUNT_REQ");
  assert(trace.attributes[0].value == "20000");
  assert(trace.attributes[0].kind == minera::AttributeKind::kInt);
  assert(*trace.attribute("customer") == "acme");
  assert(trace.attribute("nested") == nullptr);
  assert(trace.attribute("concept:name") == nullptr);
  // The trace-level attributes never leak onto the events.
  assert(trace.events.front().attributes.empty());
}

void xes_export_round_trips_case_attributes() {
  // Case attributes survive an export/import cycle with their XES types,
  // exactly like the generic event attributes.
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "c1";
  trace.attributes.push_back(
      {"AMOUNT_REQ", "20000", minera::AttributeKind::kInt});
  trace.attributes.push_back(
      {"customer <&>", "acme \"x\"", minera::AttributeKind::kString});
  trace.events.push_back(minera::Event{"c1", "a", "", "", 0});
  log.traces.push_back(trace);

  const auto xes = minera::to_xes(log);
  assert(xes.find("<int key=\"AMOUNT_REQ\" value=\"20000\"/>") !=
         std::string::npos);

  std::istringstream input(xes);
  const auto reread = minera::import_xes_event_log(input);
  const auto& back = reread.traces.front();
  assert(back.attributes.size() == 2);
  assert(back.attributes[0].kind == minera::AttributeKind::kInt);
  assert(*back.attribute("AMOUNT_REQ") == "20000");
  assert(*back.attribute("customer <&>") == "acme \"x\"");
}

// Three one-event cases: region north on 1, south on 2, none on 3.
minera::EventLog case_attribute_filter_log() {
  minera::EventLog log;
  for (const auto& [id, region] :
       std::vector<std::pair<std::string, std::string>>{
           {"1", "north"}, {"2", "south"}, {"3", ""}}) {
    minera::Trace trace;
    trace.case_id = id;
    if (!region.empty()) {
      trace.attributes.push_back(
          {"region", region, minera::AttributeKind::kString});
    }
    trace.events.push_back(minera::Event{id, "a", "", "", 0});
    trace.events.push_back(minera::Event{id, "b", "", "", 1});
    log.traces.push_back(trace);
  }
  return log;
}

void filter_case_attribute_selects_cases() {
  const auto log = case_attribute_filter_log();

  minera::LogFilterOptions keep;
  keep.case_attribute_key = "region";
  keep.keep_case_attribute_values = {"north"};
  assert(keep.any());
  const auto north = minera::filter_event_log(log, keep);
  // Only the north case survives a keep-set; the attribute-less case drops.
  assert(north.trace_count() == 1);
  assert(north.traces.front().case_id == "1");
  // The surviving trace still carries its case attributes.
  assert(*north.traces.front().attribute("region") == "north");

  minera::LogFilterOptions remove;
  remove.case_attribute_key = "region";
  remove.remove_case_attribute_values = {"south"};
  const auto no_south = minera::filter_event_log(log, remove);
  // The south case goes; the attribute-less case is never dropped by a
  // remove-set.
  assert(no_south.trace_count() == 2);
  assert(no_south.traces[0].case_id == "1");
  assert(no_south.traces[1].case_id == "3");

  minera::LogFilterOptions carriers;
  carriers.case_attribute_key = "region";
  const auto with_key = minera::filter_event_log(log, carriers);
  // A bare key keeps only the cases that carry the attribute at all.
  assert(with_key.trace_count() == 2);

  // Case attributes ride through the other filters: an activity projection
  // rewrites the trace but keeps its attributes.
  minera::LogFilterOptions project;
  project.keep_activities = {"a"};
  const auto projected = minera::filter_event_log(log, project);
  assert(projected.trace_count() == 3);
  assert(*projected.traces.front().attribute("region") == "north");
  assert(projected.traces.front().events.size() == 1);
}

void filter_case_attribute_values_require_a_key() {
  assert(throws([] {
    minera::LogFilterOptions options;
    options.keep_case_attribute_values = {"north"};
    assert(options.any());
    (void)minera::filter_event_log(case_attribute_filter_log(), options);
  }));
}

void filter_preserves_typed_first_class_projection_context() {
  const std::string xml =
      "<log><trace><int key=\"case.number\" value=\"42\"/>"
      "<event><string key=\"concept:name\" value=\"A\"/>"
      "<date key=\"when.value\" value=\"2026-01-01T00:00:00Z\"/>"
      "</event><event><string key=\"concept:name\" value=\"B\"/>"
      "<date key=\"when.value\" value=\"2026-01-01T00:01:00Z\"/>"
      "</event></trace></log>";
  minera::XesImportOptions import_options;
  import_options.case_attribute = "case.number";
  import_options.timestamp_attribute = "when.value";
  std::istringstream input(xml);
  const auto imported = minera::import_xes_event_log(input, import_options);
  assert(imported.traces.size() == 1);
  assert(imported.traces.front().case_id_state ==
         minera::FirstClassAttributeState::kPresent);
  assert(imported.traces.front().case_id_source_key == "case.number");
  assert(imported.traces.front().case_id_attribute &&
         imported.traces.front().case_id_attribute->kind ==
             minera::AttributeKind::kInt);

  minera::LogFilterOptions options;
  options.keep_activities = {"A"};
  const auto filtered = minera::filter_event_log(imported, options);
  const auto& trace = filtered.traces.front();
  assert(trace.case_id == "42");
  assert(trace.case_id_state == minera::FirstClassAttributeState::kPresent);
  assert(trace.case_id_source_key == "case.number");
  assert(trace.case_id_attribute &&
         trace.case_id_attribute->kind == minera::AttributeKind::kInt &&
         std::get<std::int64_t>(trace.case_id_attribute->typed_value) == 42);
  assert(trace.events.size() == 1);
  const auto& event = trace.events.front();
  assert(event.timestamp == "2026-01-01T00:00:00.000Z");
  assert(event.timestamp_state == minera::FirstClassAttributeState::kPresent);
  assert(event.timestamp_source_key == "when.value");
  assert(event.timestamp_attribute &&
         event.timestamp_attribute->kind == minera::AttributeKind::kDate);

  const auto exported = minera::to_xes(filtered);
  assert(exported.find("<int key=\"case.number\" value=\"42\"/>") !=
         std::string::npos);
  assert(exported.find(
             "<date key=\"when.value\" value=\"2026-01-01T00:00:00+00:00\"/>") !=
         std::string::npos);
  std::istringstream round_input(exported);
  const auto round = minera::import_xes_event_log(round_input, import_options);
  assert(round.traces.front().case_id_attribute &&
         round.traces.front().case_id_attribute->kind ==
             minera::AttributeKind::kInt);
  assert(round.traces.front().events.front().timestamp_attribute &&
         round.traces.front().events.front().timestamp_attribute->kind ==
             minera::AttributeKind::kDate);
}

void json_export_carries_case_attributes() {
  const auto log = case_attribute_filter_log();
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto json = minera::analysis_json("test", log, graph);

  // Per-case attributes ride along in the traces block.
  assert(json.find("\"attributes\": {\"region\": \"north\"}") !=
         std::string::npos);
  // The summary lists the key with its case count and value frequencies.
  assert(json.find("\"case_attributes\": [") != std::string::npos);
  assert(json.find("{\"key\": \"region\", \"cases\": 2, "
                   "\"distinct_values\": 2, \"values\": [") !=
         std::string::npos);
  assert(json.find("{\"value\": \"north\", \"count\": 1}") !=
         std::string::npos);

  // A log without case attributes omits the field entirely.
  const auto plain = log_from_variants({{"a", "b"}});
  const auto plain_graph = minera::discover_directly_follows_graph(plain);
  const auto plain_json = minera::analysis_json("test", plain, plain_graph);
  assert(plain_json.find("case_attributes") == std::string::npos);
}

void xes_importer_preserves_missing_fields_and_rejects_malformed_xml() {
  // Missing first-class fields remain distinguishable from present empty
  // strings. They do not make an otherwise valid XES document malformed.
  const auto missing_case = import_xes(
      "<log><trace><event>"
      "<string key=\"concept:name\" value=\"A\"/>"
      "</event></trace></log>");
  assert(missing_case.traces[0].case_id_state ==
         minera::FirstClassAttributeState::kMissing);
  assert(missing_case.traces[0].events[0].activity == "A");

  const auto missing_activity = import_xes(
      "<log><trace>"
      "<string key=\"concept:name\" value=\"c\"/>"
      "<event><string key=\"org:resource\" value=\"x\"/></event>"
      "</trace></log>");
  assert(missing_activity.traces[0].case_id == "c");
  assert(missing_activity.traces[0].events[0].activity_state ==
         minera::FirstClassAttributeState::kMissing);
  // Unterminated tag.
  assert(throws([] { (void)import_xes("<log><trace"); }));
  // An empty stream is not an XES document (the reference raises "no element
  // found"); it is rejected instead of being read as an empty log.
  assert(throws([] { (void)import_xes(""); }));
}

std::size_t net_activity(const minera::HeuristicsNet& net, const std::string& name) {
  for (std::size_t i = 0; i < net.activities.size(); ++i) {
    if (net.activities[i] == name) return i;
  }
  assert(false);
  return 0;
}

const minera::HeuristicDependency* net_edge(
    const minera::HeuristicsNet& net,
    const std::string& source,
    const std::string& target) {
  const auto s = net_activity(net, source);
  const auto t = net_activity(net, target);
  for (const auto& edge : net.edges) {
    if (edge.source == s && edge.target == t) return &edge;
  }
  return nullptr;
}

minera::EventLog log_of(const std::vector<std::vector<std::string>>& traces) {
  minera::EventLog log;
  std::size_t order = 0;
  for (std::size_t i = 0; i < traces.size(); ++i) {
    minera::Trace trace;
    trace.case_id = std::to_string(i);
    for (const auto& activity : traces[i]) {
      trace.events.push_back(
          minera::Event{trace.case_id, activity, "", "", order++});
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void heuristic_miner_keeps_a_clean_sequence() {
  // A pure A -> B -> C sequence seen often enough to clear the 0.9 threshold.
  const auto log = log_of(std::vector<std::vector<std::string>>(
      10, {"A", "B", "C"}));
  const auto net = minera::discover_heuristics_net(log);

  assert(net_edge(net, "A", "B") != nullptr);
  assert(net_edge(net, "B", "C") != nullptr);
  // No spurious reverse edges.
  assert(net_edge(net, "B", "A") == nullptr);
  assert(net_edge(net, "C", "B") == nullptr);
  assert(net_edge(net, "A", "B")->frequency == 10);
  assert(net_edge(net, "A", "B")->dependency > 0.9);
  assert(net.start_activities.size() == 1);
  assert(net.start_activities[0] == net_activity(net, "A"));
  assert(net.end_activities.size() == 1);
  assert(net.end_activities[0] == net_activity(net, "C"));
}

void heuristic_miner_filters_noisy_reverse_edges() {
  // A is mostly followed by B, with a single reversed occurrence of noise. The
  // directly-follows graph keeps both directions; the Heuristic Miner does not.
  auto traces = std::vector<std::vector<std::string>>(5, {"A", "B"});
  traces.push_back({"B", "A"});
  const auto log = log_of(traces);

  const auto dfg = minera::discover_directly_follows_graph(log);
  assert(dfg.edge_count("A", "B") == 5);
  assert(dfg.edge_count("B", "A") == 1);

  minera::HeuristicMinerOptions options;
  options.dependency_threshold = 0.5;
  const auto net = minera::discover_heuristics_net(log, options);
  assert(net_edge(net, "A", "B") != nullptr);
  assert(net_edge(net, "B", "A") == nullptr);
}

void heuristic_miner_detects_self_loops() {
  minera::HeuristicMinerOptions options;
  options.dependency_threshold = 0.5;
  const auto log = log_of(std::vector<std::vector<std::string>>(
      3, {"A", "A", "A", "B"}));
  const auto net = minera::discover_heuristics_net(log, options);

  const auto* loop = net_edge(net, "A", "A");
  assert(loop != nullptr);
  assert(loop->frequency == 6);  // two A>A per trace, three traces
  assert(net_edge(net, "A", "B") != nullptr);
}

void json_export_preserves_heuristic_double_precision() {
  minera::EventLog log;
  for (std::size_t index = 0; index < 2; ++index) {
    minera::Trace trace;
    trace.case_id = std::to_string(index);
    minera::Event first;
    first.activity = "A";
    first.timestamp = "2026-01-05T00:00:00.1Z";
    minera::Event second;
    second.activity = "B";
    second.timestamp = "2026-01-05T00:00:00.43333333333333335Z";
    trace.events = {std::move(first), std::move(second)};
    log.traces.push_back(std::move(trace));
  }

  minera::HeuristicMinerOptions options;
  options.decoration = minera::HeuristicNetDecoration::kPerformance;
  options.dependency_threshold = 0.0;
  const auto heuristics = minera::discover_heuristics_net(log, options);
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto* dependency = net_edge(heuristics, "A", "B");
  assert(dependency != nullptr);

  const auto source = net_activity(heuristics, "A");
  const auto target = net_activity(heuristics, "B");
  const minera::HeuristicRelationStatistics* relation = nullptr;
  for (const auto& candidate : heuristics.relation_statistics) {
    if (candidate.source == source && candidate.target == target) {
      relation = &candidate;
      break;
    }
  }
  assert(relation != nullptr);
  assert(relation->mean_wait_seconds != 0.0);

  std::ostringstream output;
  output.precision(3);
  minera::write_analysis_json(output, "precision", log, graph, nullptr,
                              nullptr, &heuristics);
  assert(output.precision() == 3);
  const auto json = output.str();
  const auto net_begin = json.find("\"heuristics_net\"");
  assert(net_begin != std::string::npos);
  const auto read_number = [&](const std::string& key) {
    const std::string marker = "\"" + key + "\": ";
    const auto position = json.find(marker, net_begin);
    assert(position != std::string::npos);
    return std::stod(json.substr(position + marker.size()));
  };
  assert(read_number("dependency") == dependency->dependency);
  assert(read_number("mean_wait_seconds") == relation->mean_wait_seconds);

  // The heuristic writer restores the caller's stream precision for the
  // document sections that follow it.
  output << "|sentinel=" << (1.0 / 3.0);
  assert(output.str().ends_with("|sentinel=0.333"));

  class FailingHeuristicsBuffer : public std::stringbuf {
    std::streamsize xsputn(const char* text, std::streamsize count) override {
      if (str().find("\"heuristics_net\"") != std::string::npos)
        throw std::runtime_error("output sink failed");
      return std::stringbuf::xsputn(text, count);
    }
  } failing_buffer;
  std::ostream failing_output(&failing_buffer);
  failing_output.precision(3);
  failing_output.exceptions(std::ios::badbit);
  bool failed = false;
  try {
    minera::write_analysis_json(failing_output, "precision", log, graph,
                                nullptr, nullptr, &heuristics);
  } catch (const std::exception&) {
    failed = true;
  }
  assert(failed);
  assert(failing_output.precision() == 3);

  options.performance_aggregation =
      minera::HeuristicPerformanceAggregation::kRawValues;
  const auto raw_heuristics = minera::discover_heuristics_net(log, options);
  std::ostringstream raw_output;
  minera::write_analysis_json(raw_output, "structured", log, graph, nullptr,
                              nullptr, &raw_heuristics);
  const auto raw_json = raw_output.str();
  assert(raw_json.find("\"representation\": [") != std::string::npos);

  options.performance_aggregation = minera::HeuristicPerformanceAggregation::kAll;
  const auto all_heuristics = minera::discover_heuristics_net(log, options);
  std::ostringstream all_output;
  minera::write_analysis_json(all_output, "structured", log, graph, nullptr,
                              nullptr, &all_heuristics);
  const auto all_json = all_output.str();
  assert(all_json.find("\"representation\": {\"median\": ") !=
         std::string::npos);
}

void json_export_preserves_heuristic_dfg_metadata_shapes() {
  minera::HeuristicClassicDfgInput input;
  input.dfg[{"A", "B"}] = 1;
  input.activities = std::vector<std::string>{"A", "A", "B"};
  input.activity_counts =
      std::map<std::string, std::uint64_t>{{"A", 1}, {"B", 1}};
  input.start_activities = minera::HeuristicBoundaryActivities{
      std::vector<std::string>{"A", "B", "A"}};
  input.end_activities = minera::HeuristicBoundaryActivities{
      std::map<std::string, std::uint64_t>{{"A", 2}, {"B", 0}}};
  minera::HeuristicMinerOptions options;
  options.dfg_pre_cleaning_noise_threshold = 0.0;
  const auto heuristics = minera::discover_heuristics_net(input, options);
  minera::DirectlyFollowsGraph graph;
  graph.ensure_activity("unrelated");
  std::ostringstream output;
  minera::write_analysis_json(output, "dfg-metadata", minera::EventLog{},
                              graph, nullptr, nullptr, &heuristics);
  const auto json = output.str();
  assert(json.find("\"activity_ids_are_local\": true") !=
         std::string::npos);
  assert(json.find(
             "\"metadata\": {\"activities\": [\"A\", \"A\", \"B\"], "
             "\"activities_occurrences\": {\"A\": 1, \"B\": 1}, "
             "\"start_activities\": [[\"A\", \"B\", \"A\"]], "
             "\"end_activities\": [{\"A\": 2, \"B\": 0}]}") !=
         std::string::npos);
}

void json_export_rejects_non_finite_heuristic_performance_values() {
  const double infinity = std::numeric_limits<double>::infinity();
  minera::HeuristicPerformanceSummary summary;
  summary.mean = infinity;

  minera::HeuristicStructuredValue structured_root{
      minera::HeuristicStructuredValue::Value{infinity}};
  minera::HeuristicStructuredValue array_leaf{
      minera::HeuristicStructuredValue::Value{-infinity}};
  minera::HeuristicStructuredValue::Array nested_array{array_leaf};
  minera::HeuristicStructuredValue structured_array{
      minera::HeuristicStructuredValue::Value{std::move(nested_array)}};
  minera::HeuristicStructuredValue object_leaf{
      minera::HeuristicStructuredValue::Value{infinity}};
  minera::HeuristicStructuredValue::Object nested_object_map;
  nested_object_map.emplace("nested", object_leaf);
  minera::HeuristicStructuredValue structured_object{
      minera::HeuristicStructuredValue::Value{
          std::move(nested_object_map)}};

  const std::vector<minera::HeuristicPerformanceValue> invalid_values = {
      std::numeric_limits<double>::quiet_NaN(),
      std::vector<double>{1.0, infinity},
      summary,
      structured_root,
      structured_array,
      structured_object};
  for (const auto& value : invalid_values) {
    minera::HeuristicClassicDfgInput input;
    input.dfg[{"A", "B"}] = 1;
    input.performance_values.emplace();
    (*input.performance_values)[{"A", "B"}] = value;
    minera::HeuristicMinerOptions options;
    options.dfg_pre_cleaning_noise_threshold = 0.0;

    // Discovery preserves the public payload, including non-finite values;
    // validation belongs to the JSON boundary.
    const auto heuristics = minera::discover_heuristics_net(input, options);
    assert(heuristics.performance_values.has_value());
    assert(heuristics.performance_values->contains({"A", "B"}));

    minera::DirectlyFollowsGraph graph;
    graph.ensure_activity("A");
    graph.ensure_activity("B");
    assert(throws([&] {
      (void)minera::analysis_json("non-finite", minera::EventLog{}, graph,
                                  nullptr, nullptr, &heuristics);
    }));
  }
}

void heuristic_miner_handles_an_empty_log() {
  const auto net = minera::discover_heuristics_net(minera::EventLog{});
  assert(net.activities.empty());
  assert(net.edges.empty());
  assert(net.start_activities.empty());
  assert(net.end_activities.empty());
}

void heuristic_miner_and_threshold_controls_split_semantics() {
  // b and c are concurrent between a and d: they follow each other as often as
  // a splits to them, giving an AND measure of 12/(6+6+1) ≈ 0.923.
  // A threshold at 0.9 keeps the AND bundle; 0.95 breaks it into XOR branches.
  std::vector<std::vector<std::string>> variants(6, {"a", "b", "c", "d"});
  for (int i = 0; i < 6; ++i) variants.push_back({"a", "c", "b", "d"});
  const auto log = log_of(variants);

  minera::HeuristicMinerOptions and_opts;
  and_opts.and_threshold = 0.9;  // below 0.923 — should produce an AND bundle
  const auto and_net = minera::discover_heuristics_net(log, and_opts);
  const auto a_id_and = net_activity(and_net, "a");
  // Under AND semantics a fires into two parallel bundles.
  assert(and_net.output_bundles[a_id_and].size() == 1);
  assert(and_net.output_bundles[a_id_and][0].size() == 2);

  minera::HeuristicMinerOptions xor_opts;
  xor_opts.and_threshold = 0.95;  // above 0.923 — should produce separate XOR bundles
  const auto xor_net = minera::discover_heuristics_net(log, xor_opts);
  const auto a_id_xor = net_activity(xor_net, "a");
  assert(xor_net.output_bundles[a_id_xor].size() == 2);
  for (const auto& bundle : xor_net.output_bundles[a_id_xor]) {
    assert(bundle.size() == 1);
  }

  // The accepted numeric score is part of the serialized net and must leave
  // the following bundle arrays as valid JSON fields.
  const auto graph = minera::discover_directly_follows_graph(log);
  std::ostringstream output;
  minera::write_analysis_json(output, "and-measures", log, graph, nullptr,
                              nullptr, &and_net);
  const auto json = output.str();
  assert(json.find("\"dependency_measures\": [") != std::string::npos);
  assert(json.find("\"loop_length_two\": []") != std::string::npos);
  assert(json.find("\"and_measures_in\": [") != std::string::npos);
  assert(json.find("\"and_measures_out\": [") != std::string::npos);
  assert(json.find("], \"output_bundles\":") != std::string::npos);
  assert(json.find("\"value\": 0.9230769230769231") !=
         std::string::npos);
}

void heuristic_miner_min_frequency_drops_rare_edges() {
  // A has one dominant successor B (10 traces) and one rare successor C (1
  // trace). Both have a positive dependency measure, but with min_frequency=2
  // the single A->C occurrence falls below the cutoff and is dropped.
  std::vector<std::vector<std::string>> traces(10, {"A", "B"});
  traces.push_back({"A", "C"});
  const auto log = log_of(traces);

  minera::HeuristicMinerOptions opts;
  opts.dependency_threshold = 0.0;
  opts.min_frequency = 2;
  const auto net = minera::discover_heuristics_net(log, opts);

  // A->B cleared the frequency cutoff via the threshold pass.
  assert(net_edge(net, "A", "B") != nullptr);
  assert(net_edge(net, "A", "B")->frequency == 10);

  // Discovery creates nodes from accepted endpoints only when at least one edge
  // survives, so the isolated C remains in activities but is not active.
  assert(net_edge(net, "A", "C") == nullptr);
  const auto c = net_activity(net, "C");
  assert(std::find(net.active_activities.begin(), net.active_activities.end(),
                   c) == net.active_activities.end());
}

void heuristic_miner_connect_all_false_may_leave_gaps() {
  // With only 5 traces the dependency A->B equals 5/6 ≈ 0.833, which falls
  // below the default 0.9 threshold, so A gets no accepted outgoing edge.
  // A is a start activity but never an end activity, so connect_all is
  // permitted to force an edge for it.
  const auto log = log_of(std::vector<std::vector<std::string>>(
      5, {"A", "B", "C"}));

  minera::HeuristicMinerOptions opts;
  opts.dependency_threshold = 0.9;
  opts.connect_all = false;  // nothing forced
  const auto net = minera::discover_heuristics_net(log, opts);

  const auto a = net_activity(net, "A");
  std::size_t a_out = 0;
  for (const auto& e : net.edges) { if (e.source == a) ++a_out; }
  assert(a_out == 0);

  // With connect_all enabled A must get at least its strongest outgoing edge.
  opts.connect_all = true;
  const auto connected = minera::discover_heuristics_net(log, opts);
  const auto a2 = net_activity(connected, "A");
  std::size_t a2_out = 0;
  for (const auto& e : connected.edges) { if (e.source == a2) ++a2_out; }
  assert(a2_out == 1);
}

// Transition-system discovery: compatible views plus Minera occurrence
// data. Kept as one isolated section so its contract is easy to audit.
minera::EventLog transition_test_log(
    std::initializer_list<std::vector<std::string>> traces) {
  minera::EventLog log;
  std::size_t trace_index = 0;
  for (const auto& activities : traces) {
    minera::Trace trace;
    trace.case_id = std::to_string(trace_index);
    for (std::size_t i = 0; i < activities.size(); ++i) {
      trace.events.push_back({trace.case_id, activities[i], "", "", i});
    }
    log.traces.push_back(std::move(trace));
    ++trace_index;
  }
  return log;
}

void json_export_carries_recursive_powl_contract() {
  const auto log = log_from_variants({{"a", "b"}, {"a", "c"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto powl = minera::PowlNode::loop(
      minera::PowlNode::strict_partial_order(
          {minera::PowlNode::transition("a"),
           minera::PowlNode::transition(
               "b", minera::PowlFrequency{0, std::nullopt})},
          {{0, 1}}),
      minera::PowlNode::xor_node(
          {minera::PowlNode::transition("c"), minera::PowlNode::silent()}));
  const auto powl_net = minera::to_petri_net(powl);
  const auto decoration = minera::decorate_model(log, powl_net);
  const auto json = minera::analysis_json(
      "test", log, graph, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, &powl, &powl_net,
      &decoration);
  for (const char* fragment :
       {"\"powl\"", "\"kind\": \"loop\"",
        "\"kind\": \"strict_partial_order\"", "\"kind\": \"xor\"",
        "\"kind\": \"silent\"", "\"frequency\"",
        "\"minimum\": 0", "\"maximum\": null",
        "\"order\": [{\"source\": 0, \"target\": 1}]",
        "\"powl_petri_net\"", "\"powl_petri_net_decoration\""}) {
    assert(json.find(fragment) != std::string::npos);
  }
  const auto without = minera::analysis_json("test", log, graph);
  assert(without.find("\"powl\"") == std::string::npos);
  assert(without.find("\"powl_petri_net\"") == std::string::npos);
}

void json_export_carries_log_skeleton_contract() {
  const auto log = transition_test_log({{"a", "b"}, {"a"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  minera::LogSkeletonOptions options;
  options.considered_constraints = {"equivalence", "activ_freq"};
  const auto model = minera::discover_log_skeleton(log, options);
  auto constrained_model = model;
  constrained_model.activ_freq["a"] = {2};
  const auto conformance =
      minera::check_log_skeleton_conformance(log, constrained_model, options);
  const auto json = minera::analysis_json(
      "test", log, graph, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      &constrained_model, &conformance);
  for (const char* fragment :
       {"\"log_skeleton\"", "\"equivalence\"", "\"activ_freq\"",
        "\"log_skeleton_conformance\"", "\"case_id\": \"0\"",
        "\"constraint\": \"activ_freq\"", "\"observed_frequency\"",
        "\"allowed_frequencies\""}) {
    assert(json.find(fragment) != std::string::npos);
  }
  const auto without = minera::analysis_json("test", log, graph);
  assert(without.find("\"log_skeleton\"") == std::string::npos);
  assert(without.find("\"log_skeleton_conformance\"") ==
         std::string::npos);

  const auto expect_rejected = [&](const minera::LogSkeletonModel& invalid_model,
                                   const std::vector<minera::LogSkeletonConformance>& invalid_conformance) {
    std::ostringstream stream;
    bool threw = false;
    try {
      minera::write_analysis_json(
          stream, "test", log, graph,
          /*tree=*/nullptr, /*net=*/nullptr, /*heuristics=*/nullptr,
          /*conformance=*/nullptr, /*performance=*/nullptr,
          /*resources=*/nullptr, /*variant_durations=*/nullptr,
          /*eventually_follows=*/nullptr, /*decisions=*/nullptr,
          /*petri_decoration=*/nullptr, /*spectrum=*/nullptr,
          /*inductive_net=*/nullptr, /*inductive_decoration=*/nullptr,
          /*heuristic_petri=*/nullptr, /*heuristic_decoration=*/nullptr,
          /*temporal_profile=*/nullptr, /*minimum_self_distances=*/nullptr,
          /*transition_system=*/nullptr, /*powl=*/nullptr,
          /*powl_petri=*/nullptr, /*powl_decoration=*/nullptr,
          &invalid_model, &invalid_conformance);
    } catch (const std::invalid_argument&) {
      threw = true;
    }
    assert(threw);
    assert(stream.str().empty());
  };
  auto unknown_activity_model = model;
  unknown_activity_model.activ_freq["missing"] = {1};
  expect_rejected(unknown_activity_model, conformance);
  expect_rejected(model, {});  // shorter than the two-trace event log
  auto too_many = conformance;
  too_many.push_back(conformance.front());
  expect_rejected(model, too_many);

  auto unknown_constraint = conformance;
  unknown_constraint[0].deviations.push_back(
      {"not_a_constraint", {}, {}, 0, {}});
  expect_rejected(model, unknown_constraint);
}

void json_export_keeps_registered_empty_skeleton_activities() {
  auto log = transition_test_log({{"", "b"}, {"", "b"}});
  for (auto& trace : log.traces) {
    for (auto& event : trace.events) {
      event.activity_state = minera::FirstClassAttributeState::kPresent;
    }
  }
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto empty_id = std::to_string(*graph.activity_id(""));
  auto model = minera::discover_log_skeleton(log);
  assert(model.activ_freq.at("") == std::vector<std::size_t>{1});
  model.activ_freq[""] = {2};
  model.never_together = {{"", "b"}, {"b", ""}};
  const auto conformance = minera::check_log_skeleton_conformance(log, model);
  const auto encode = [&](const auto& skeleton, const auto& results) {
    return minera::analysis_json(
        "test", log, graph, nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        &skeleton, &results);
  };
  const auto json = encode(model, conformance);
  assert(json.find("\"activ_freq\": {\"" + empty_id + "\": [2]") !=
         std::string::npos);
  assert(json.find("\"constraint\": \"activ_freq\", \"activity\": " +
                   empty_id + ", \"observed_frequency\": 1") !=
         std::string::npos);
  assert(json.find("\"source\": " + empty_id + ", \"target\": 1") !=
         std::string::npos);
  assert(json.find("\"source\": 1, \"target\": " + empty_id) !=
         std::string::npos);

  // Fitness keeps its full double (pm4py's 21/22), not six digits.
  auto precise = conformance;
  precise.front().dev_fitness = 21.0 / 22.0;
  assert(encode(model, precise).find("\"dev_fitness\": 0.9545454545454546,") !=
         std::string::npos);

  auto unknown_model = model;
  unknown_model.equivalence.push_back({"", "unregistered"});
  bool rejected = false;
  try {
    (void)encode(unknown_model, conformance);
  } catch (const std::invalid_argument&) {
    rejected = true;
  }
  assert(rejected);
}

void json_export_prints_quality_metrics_at_full_precision() {
  // Review Y2-1: footprints, token replay and alignment metrics keep their
  // shortest round-trip double (pm4py's 33.333333333333336, 9/17), not the
  // stream default of six significant digits.
  const auto log = transition_test_log({{"a", "b"}, {"b"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  minera::ModelConformance model;
  model.miner = "inductive";
  model.token_replay.fitness = 1.0 / 3.0;
  model.token_replay.precision = 9.0 / 17.0;
  model.token_replay.generalization = 1.0 / 7.0;
  model.token_replay.simplicity = 5.0 / 7.0;
  model.footprints.fitness = 7.0 / 9.0;
  model.footprints.precision = 7.0 / 18.0;
  minera::AlignmentResult alignments;
  alignments.fitness = 29.0 / 33.0;
  alignments.precision = 45.0 / 49.0;
  minera::VariantAlignment variant;
  variant.activities = {"a", "b"};
  variant.count = 1;
  variant.fitness = 5.0 / 7.0;
  alignments.variants.push_back(variant);
  model.alignments = alignments;
  const std::vector<minera::ModelConformance> models{model};
  minera::FootprintsAnalysis footprints;
  footprints.precision = 9.0 / 17.0;
  footprints.log_fitness = 55.0 / 63.0;
  footprints.perc_fit_traces = 100.0 / 3.0;
  const auto json = minera::analysis_json(
      "test", log, graph, nullptr, nullptr, nullptr, &models, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, &footprints);
  for (const char* expected :
       {"\"metrics\": {\"precision\": 0.5294117647058824, \"log_fitness\": "
        "0.873015873015873, \"perc_fit_traces\": 33.333333333333336}",
        "\"token_replay\": {\"fitness\": 0.3333333333333333, \"precision\": "
        "0.5294117647058824, \"generalization\": 0.14285714285714285, "
        "\"simplicity\": 0.7142857142857143,",
        "\"footprints\": {\"fitness\": 0.7777777777777778, \"precision\": "
        "0.3888888888888889,",
        "\"fitness\": 0.8787878787878788, \"precision\": 0.9183673469387755,",
        "\"count\": 1, \"cost\": 0, \"fitness\": 0.7142857142857143,"}) {
    if (json.find(expected) == std::string::npos) {
      std::cerr << "missing: " << expected << '\n';
      assert(false);
    }
  }
  // Review Z1-6: the decomposed alignment's per-trace fitness too.
  minera::DecomposedAlignmentResult decomposed;
  decomposed.fitness = 2.0 / 3.0;
  minera::DecomposedAlignmentTrace trace;
  trace.activities = {"a"};
  trace.fitness = 5.0 / 7.0;
  decomposed.traces.push_back(trace);
  const auto decomposed_json = minera::decomposed_alignment_json(decomposed);
  assert(decomposed_json.find("\"fitness\":0.6666666666666666,") != std::string::npos);
  assert(decomposed_json.find("\"fitness\":0.7142857142857143,") != std::string::npos);
}

void json_export_carries_declare_contract() {
  auto log = transition_test_log({{"a", "b"}, {"b"}});
  log.traces[0].case_id = "duplicate";
  log.traces[1].case_id = "duplicate";
  auto graph = minera::discover_directly_follows_graph(log);
  graph.ensure_activity("missing");  // considered-activity style registry entry
  const auto empty_activity = graph.ensure_activity("");
  minera::DeclareModel model;
  model.add(minera::kDeclareExistence, {"missing", {}, false, 2, 2});
  model.add(minera::kDeclareExistence, {"", {}, false, 2, 0});
  model.add(minera::kDeclareResponse, {"a", "b", true, 2, 1});
  model.add(minera::kDeclareResponse, {"a", "", true, 1, 0});
  auto conformance = minera::check_declare_conformance(log, model);
  const auto json = minera::analysis_json(
      "test", log, graph,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, &model, &conformance);
  for (const char* fragment :
       {"\"declare\"", "\"existence\"", "\"response\"",
        "\"activity\": 2", "\"source\": 0", "\"target\": 1",
        "\"declare_conformance\"", "\"trace_index\": 0",
        "\"trace_index\": 1", "\"case_id\": \"duplicate\""}) {
    assert(json.find(fragment) != std::string::npos);
  }
  const auto empty_id = std::to_string(empty_activity);
  assert(json.find("\"activity\": " + empty_id) != std::string::npos);
  assert(json.find("\"target\": " + empty_id) != std::string::npos);
  assert(json.find("\"template\": \"existence\", \"activity\": " +
                   empty_id) != std::string::npos);
  assert(json.find("\"template\": \"response\", \"source\": 0, \"target\": " +
                   empty_id) != std::string::npos);
  assert(json.find("\"declare\": {\"existence\"") != std::string::npos);
  assert(minera::analysis_json("test", log, graph).find("\"declare\"") ==
         std::string::npos);
  {
    auto precise = conformance;
    precise.front().dev_fitness = 118.0 / 123.0;
    const auto precise_json = minera::analysis_json(
        "test", log, graph,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, &model, &precise);
    assert(precise_json.find("\"dev_fitness\": 0.959349593495935,") !=
           std::string::npos);
  }

  const auto expect_rejected = [&](const minera::DeclareModel* invalid_model,
                                   const std::vector<minera::DeclareConformance>* invalid_conf) {
    std::ostringstream stream;
    bool threw = false;
    try {
      minera::write_analysis_json(
          stream, "test", log, graph,
          nullptr, nullptr, nullptr, nullptr, nullptr,
          nullptr, nullptr, nullptr, nullptr, nullptr,
          nullptr, nullptr, nullptr, nullptr, nullptr,
          nullptr, nullptr, nullptr, nullptr, nullptr,
          nullptr, nullptr, nullptr, invalid_model, invalid_conf);
    } catch (const std::invalid_argument&) {
      threw = true;
    }
    assert(threw);
    assert(stream.str().empty());
  };
  auto unknown = model;
  unknown.rules[minera::kDeclareExistence].front().first = "not_registered";
  expect_rejected(&unknown, &conformance);
  auto too_short = conformance;
  too_short.pop_back();
  expect_rejected(&model, &too_short);
  auto bad_fitness = conformance;
  bad_fitness.front().dev_fitness = std::numeric_limits<double>::quiet_NaN();
  expect_rejected(&model, &bad_fitness);
  auto bad_shape = model;
  bad_shape.rules[minera::kDeclareExistence].front().binary = true;
  expect_rejected(&bad_shape, &conformance);
  auto bad_binary_activity = model;
  bad_binary_activity.rules[minera::kDeclareResponse].front().second =
      "not_registered";
  expect_rejected(&bad_binary_activity, &conformance);
  auto bad_deviation_activity = conformance;
  bool changed_binary = false;
  for (auto& result : bad_deviation_activity) {
    for (auto& deviation : result.deviations) {
      if (deviation.binary) {
        deviation.second = "not_registered";
        changed_binary = true;
        break;
      }
    }
    if (changed_binary) break;
  }
  assert(changed_binary);
  expect_rejected(&model, &bad_deviation_activity);
}

void json_export_carries_footprints_contract() {
  auto log = transition_test_log({{"a", "b"}, {"b", "a"}});
  log.traces[0].case_id = "duplicate";
  log.traces[1].case_id = "duplicate";
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto tree = minera::discover_process_tree(log);
  const auto powl = minera::discover_powl(log);
  const auto net = minera::to_petri_net(tree);

  minera::FootprintsAnalysis analysis;
  analysis.entire_event_log = minera::discover_footprints(log);
  analysis.entire_dataframe = *analysis.entire_event_log;
  analysis.polars_lazyframes = *analysis.entire_event_log;
  analysis.trace_by_trace = minera::discover_trace_footprints(log);
  analysis.dfg = minera::discover_dfg_footprints(graph);
  analysis.process_tree = minera::discover_footprints(tree);
  analysis.powl = minera::discover_footprints(powl);
  analysis.petri_reach_graph = minera::discover_footprints(net);
  analysis.petri_reach_graph->start_activities_present = false;
  analysis.petri_reach_graph->end_activities_present = false;
  analysis.petri_reach_graph->skippable = false;
  analysis.petri_reach_graph->activities_always_happening =
      std::set<std::string>{"a"};
  analysis.petri_reach_graph->max_trace_length_without_loops = 2;
  analysis.petri_reach_graph->trace = std::vector<std::string>{"a", "b"};
  analysis.model = "process_tree";
  analysis.strict = true;
  analysis.model_footprint = *analysis.process_tree;
  analysis.log_model = minera::check_footprints_log_model(
      *analysis.entire_event_log, analysis.model_footprint);
  analysis.log_extensive = minera::check_footprints_log_extensive(
      *analysis.entire_event_log, analysis.model_footprint);
  analysis.trace_extensive = minera::check_footprints_trace_extensive(
      *analysis.trace_by_trace, analysis.model_footprint);
  analysis.precision =
      minera::fp_precision(*analysis.entire_event_log,
                           analysis.model_footprint);
  const auto fitness = minera::fp_fitness(
      *analysis.trace_by_trace, analysis.model_footprint,
      *analysis.trace_extensive);
  analysis.log_fitness = fitness.log_fitness;
  analysis.perc_fit_traces = 50.0;

  const auto json = minera::analysis_json(
      "test", log, graph,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      &analysis);
  for (const char* fragment :
       {"\"footprints\"", "\"discovery\"",
        "\"entire_event_log\"", "\"entire_dataframe\"",
        "\"polars_lazyframes\"", "\"trace_by_trace\"", "\"dfg\"",
        "\"process_tree\"", "\"powl\"", "\"petri_reach_graph\"",
        "\"sequence\":", "\"parallel\":", "\"source\": 0",
        "\"target\": 1", "\"conformance\": {\"model\": \"process_tree\"",
        "\"log_model\": {\"strict\": true, \"violations\": [], "
        "\"is_fit\": true}",
        "\"log_extensive\"",
        "\"trace_extensive\": [{\"trace_index\": 0, \"case_id\": "
        "\"duplicate\", \"footprints\":",
        "\"metrics\"", "\"precision\"", "\"log_fitness\"",
        "\"perc_fit_traces\": 50", "\"trace_index\": 0",
        "\"trace_index\": 1", "\"case_id\": \"duplicate\""}) {
    assert(json.find(fragment) != std::string::npos);
  }
  assert(json.find("\"result\":") == std::string::npos);
  // The DFG discovery variant intentionally omits its inner DFG and minimum
  // length fields while retaining the presence-defined boundary fields.
  const auto dfg_pos = json.find("\"dfg\": {");
  const auto process_tree_pos = json.find("\"process_tree\":", dfg_pos);
  assert(dfg_pos != std::string::npos);
  assert(process_tree_pos != std::string::npos);
  const auto dfg_json = json.substr(dfg_pos, process_tree_pos - dfg_pos);
  assert(dfg_json.find("\"dfg\": [") == std::string::npos);
  assert(dfg_json.find("\"min_trace_length\"") == std::string::npos);
  assert(dfg_json.find("\"start_activities\"") != std::string::npos);
  const auto petri_pos = json.find("\"petri_reach_graph\":");
  const auto conformance_pos = json.find("\"conformance\":", petri_pos);
  assert(petri_pos != std::string::npos);
  assert(conformance_pos != std::string::npos);
  const auto petri_json =
      json.substr(petri_pos, conformance_pos - petri_pos);
  assert(petri_json.find("\"start_activities\"") == std::string::npos);
  assert(petri_json.find("\"end_activities\"") == std::string::npos);
  assert(petri_json.find("\"skippable\": false") != std::string::npos);
  assert(petri_json.find("\"activities_always_happening\": [0]") !=
         std::string::npos);
  assert(petri_json.find("\"max_trace_length_without_loops\": 2") !=
         std::string::npos);
  assert(petri_json.find("\"trace\": [0, 1]") != std::string::npos);

  minera::FootprintsAnalysis only_log;
  only_log.entire_event_log = *analysis.entire_event_log;
  only_log.model_footprint = analysis.model_footprint;
  const auto selective = minera::analysis_json(
      "test", log, graph,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      &only_log);
  assert(selective.find("\"entire_event_log\"") != std::string::npos);
  assert(selective.find("\"trace_by_trace\"") == std::string::npos);
  assert(selective.find("\"petri_reach_graph\"") == std::string::npos);
  assert(minera::analysis_json("test", log, graph).find("\"footprints\"") ==
         std::string::npos);

  auto non_strict = analysis;
  non_strict.strict = false;
  const auto non_strict_json = minera::analysis_json(
      "test", log, graph,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      &non_strict);
  assert(non_strict_json.find(
             "\"log_model\": {\"strict\": false, \"violations\": [], "
             "\"is_fit\": true}") !=
         std::string::npos);

  const auto expect_rejected =
      [&](const minera::FootprintsAnalysis& invalid) {
        std::ostringstream stream;
        bool threw = false;
        try {
          minera::write_analysis_json(
              stream, "test", log, graph,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              &invalid);
        } catch (const std::invalid_argument&) {
          threw = true;
        }
        assert(threw);
        assert(stream.str().empty());
      };
  auto unknown_activity = analysis;
  unknown_activity.entire_event_log->activities.insert("not_registered");
  expect_rejected(unknown_activity);
  auto short_traces = analysis;
  short_traces.trace_by_trace->pop_back();
  expect_rejected(short_traces);
  auto short_conformance = analysis;
  short_conformance.trace_extensive->pop_back();
  expect_rejected(short_conformance);
  auto bad_metric = analysis;
  bad_metric.log_fitness = std::numeric_limits<double>::quiet_NaN();
  expect_rejected(bad_metric);
}

void json_export_carries_dfg_variants_contract() {
  const auto log = transition_test_log({{"a", "b"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  minera::DfgVariantsAnalysis variants;

  minera::DfgStatisticalAnalysis frequency;
  frequency.variant = minera::DfgStatisticalVariant::kNative;
  frequency.frequency_dfg[{"a", "b"}] = 2;
  variants.statistical.push_back({"frequency_greedy", frequency});

  minera::DfgStatisticalAnalysis triples;
  triples.variant = minera::DfgStatisticalVariant::kFrequencyTriples;
  triples.frequency_triples[{"a", "b", "a"}] = 3;
  variants.statistical.push_back({"frequency_triples", triples});

  minera::DfgStatisticalAnalysis performance;
  performance.variant = minera::DfgStatisticalVariant::kPerformance;
  minera::DfgPerformanceStatistics performance_edge;
  performance_edge.summary = {2, 3.0, 3.0, 2.0, 4.0,
                              std::sqrt(2.0), 6.0};
  performance_edge.raw_values = {2.0, 4.0};
  performance_edge.value = performance_edge.summary;
  performance.performance_dfg[{"a", "b"}] = performance_edge;
  variants.statistical.push_back({"performance_greedy", performance});

  minera::DfgStatisticalAnalysis case_attributes;
  case_attributes.variant = minera::DfgStatisticalVariant::kCaseAttributes;
  case_attributes.case_attributes.edges[{"a", "b"}]["concept:name"]["c1"] =
      1;
  case_attributes.case_attributes.nodes["a"]["region"]["EU"] = 2;
  variants.statistical.push_back({"case_attributes", case_attributes});

  minera::DfgStatisticalAnalysis clean;
  clean.variant = minera::DfgStatisticalVariant::kCleanPolars;
  clean.clean.graph[{"a", "b"}] = 1;
  clean.clean.start_activities["a"] = 1;
  clean.clean.end_activities["b"] = 1;
  variants.statistical.push_back({"clean_polars", clean});

  minera::DfgStatisticalAnalysis clean_time;
  clean_time.variant = minera::DfgStatisticalVariant::kCleanTime;
  clean_time.clean_time["b"] = 5.5;
  variants.statistical.push_back({"clean_time", clean_time});

  minera::DfgCausalAnalysis causal;
  causal.variant = minera::DfgCausalVariant::kHeuristic;
  causal.relations[{"a", "b"}] = 0.12345678901234566;
  causal.relations[{"b", "a"}] = -0.12345678901234566;
  variants.causal.push_back({"heuristic", causal});

  const auto json = minera::analysis_json(
      "test", log, graph,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, &variants);
  for (const char* fragment :
       {"\"dfg_variants\"", "\"statistical\"",
        "\"variant\": \"frequency_greedy\"",
        "\"frequency_dfg\": [{\"source\": 0, \"target\": 1, "
        "\"count\": 2}]",
        "\"frequency_triples\": [{\"first\": 0, \"middle\": 1, "
        "\"last\": 0, \"count\": 3}]",
        "\"variant\": \"performance_greedy\"", "\"raw_values\": [2, 4]",
        "\"value\": {\"count\": 2", "\"case_attributes\"",
        "\"attribute\": \"concept:name\"", "\"value\": \"c1\"",
        "\"variant\": \"clean_polars\"", "\"start_activities\"",
        "\"mean_seconds_from_case_start\": 5.5", "\"causal\"",
        "\"variant\": \"heuristic\"",
        "\"value\": 0.12345678901234566",
        "\"value\": -0.12345678901234566"}) {
    assert(json.find(fragment) != std::string::npos);
  }
  const std::string marker = "\"stdev\": ";
  const auto deviation = json.find(marker, json.find("\"performance_dfg\""));
  assert(deviation != std::string::npos);
  assert(std::stod(json.substr(deviation + marker.size())) ==
         performance_edge.summary.standard_deviation);
  std::ostringstream output;
  output.precision(3);
  minera::write_analysis_json(
      output, "test", log, graph,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, &variants);
  assert(output.precision() == 3);
  assert(minera::analysis_json("test", log, graph).find("\"dfg_variants\"") ==
         std::string::npos);

  auto invalid = variants;
  invalid.statistical.front().analysis.frequency_dfg.clear();
  invalid.statistical.front().analysis.frequency_dfg[{"a", "missing"}] = 1;
  std::ostringstream stream;
  bool threw = false;
  try {
    minera::write_analysis_json(
        stream, "test", log, graph,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, &invalid);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
  assert(stream.str().empty());

  auto statistical_mismatched = variants;
  statistical_mismatched.statistical.front().name = "performance";
  std::ostringstream statistical_mismatch_stream;
  threw = false;
  try {
    minera::write_analysis_json(
        statistical_mismatch_stream, "test", log, graph,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, &statistical_mismatched);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
  assert(statistical_mismatch_stream.str().empty());

  auto statistical_unknown = variants;
  statistical_unknown.statistical.front().name = "future";
  std::ostringstream statistical_unknown_stream;
  threw = false;
  try {
    minera::write_analysis_json(
        statistical_unknown_stream, "test", log, graph,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, &statistical_unknown);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
  assert(statistical_unknown_stream.str().empty());

  auto mismatched = variants;
  mismatched.causal.front().name = "alpha";
  std::ostringstream mismatch_stream;
  threw = false;
  try {
    minera::write_analysis_json(
        mismatch_stream, "test", log, graph,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, &mismatched);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
  assert(mismatch_stream.str().empty());

  auto unknown = variants;
  unknown.causal.front().name = "future";
  std::ostringstream unknown_stream;
  threw = false;
  try {
    minera::write_analysis_json(
        unknown_stream, "test", log, graph,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, &unknown);
  } catch (const std::invalid_argument&) {
    threw = true;
  }
  assert(threw);
  assert(unknown_stream.str().empty());

  const auto expect_oversized_dfg_count_rejected =
      [&](const minera::DfgVariantsAnalysis& oversized) {
        std::ostringstream oversized_stream;
        bool oversized_threw = false;
        try {
          minera::write_analysis_json(
              oversized_stream, "test", log, graph,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, &oversized);
        } catch (const std::invalid_argument&) {
          oversized_threw = true;
        }
        assert(oversized_threw);
        assert(oversized_stream.str().empty());
      };
  constexpr std::uint64_t kFirstUnsafeJsonInteger = 9007199254740992ULL;

  auto oversized_frequency = variants;
  oversized_frequency.statistical[0].analysis.frequency_dfg[{"a", "b"}] =
      kFirstUnsafeJsonInteger;
  expect_oversized_dfg_count_rejected(oversized_frequency);

  auto oversized_triples = variants;
  oversized_triples.statistical[1].analysis.frequency_triples[
      {"a", "b", "a"}] = kFirstUnsafeJsonInteger;
  expect_oversized_dfg_count_rejected(oversized_triples);

  auto oversized_performance_summary = variants;
  oversized_performance_summary.statistical[2]
      .analysis.performance_dfg[{"a", "b"}]
      .summary.count = kFirstUnsafeJsonInteger;
  expect_oversized_dfg_count_rejected(oversized_performance_summary);

  auto oversized_selected_summary = variants;
  oversized_selected_summary.statistical[2]
      .analysis.performance_dfg[{"a", "b"}]
      .value = minera::DfgPerformanceSummary{
          kFirstUnsafeJsonInteger, 3.0, 3.0, 2.0, 4.0, std::sqrt(2.0), 6.0};
  expect_oversized_dfg_count_rejected(oversized_selected_summary);

  auto oversized_case_attribute_edge = variants;
  oversized_case_attribute_edge.statistical[3]
      .analysis.case_attributes.edges[{"a", "b"}]["concept:name"]["c1"] =
      kFirstUnsafeJsonInteger;
  expect_oversized_dfg_count_rejected(oversized_case_attribute_edge);

  auto oversized_case_attribute_node = variants;
  oversized_case_attribute_node.statistical[3]
      .analysis.case_attributes.nodes["a"]["region"]["EU"] =
      kFirstUnsafeJsonInteger;
  expect_oversized_dfg_count_rejected(oversized_case_attribute_node);

  auto oversized_clean_graph = variants;
  oversized_clean_graph.statistical[4].analysis.clean.graph[{"a", "b"}] =
      kFirstUnsafeJsonInteger;
  expect_oversized_dfg_count_rejected(oversized_clean_graph);

  auto oversized_clean_start = variants;
  oversized_clean_start.statistical[4].analysis.clean.start_activities["a"] =
      kFirstUnsafeJsonInteger;
  expect_oversized_dfg_count_rejected(oversized_clean_start);

  auto oversized_clean_end = variants;
  oversized_clean_end.statistical[4].analysis.clean.end_activities["b"] =
      kFirstUnsafeJsonInteger;
  expect_oversized_dfg_count_rejected(oversized_clean_end);
}

void json_export_carries_correlation_mining_contract() {
  const auto log = transition_test_log({{"a", "b"}});
  const auto graph = minera::discover_directly_follows_graph(log);
  minera::CorrelationMinerResult result;
  result.variant = minera::CorrelationVariant::kClassicSplit;
  result.activity_counts = {{"a", 1}, {"b", 1}};
  result.frequency_dfg[{"a", "b"}] = 1;
  result.frequency_dfg[{"b", "a"}] = 1;
  result.performance_dfg[{"a", "b"}] = 4.5;
  result.performance_dfg[{"b", "a"}] = 0.0;
  for (const auto& source : {"a", "b"}) {
    for (const auto& target : {"a", "b"}) {
      result.precede_succeed_probability[{source, target}] =
          source == target ? 0.0 : 0.75;
      result.duration_matrix[{source, target}] =
          source == target ? 0.0 : 4.5;
    }
  }
  minera::CorrelationVariantsAnalysis analyses;
  analyses.variants.push_back({"classic_split", result});

  const auto json = minera::analysis_json(
      "test", log, graph,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, &analyses);
  for (const char* fragment :
       {"\"correlation_mining\"", "\"variants\"",
        "\"variant\": \"classic_split\"",
        "\"frequency_dfg\": [{\"source\": 0, \"target\": 1, "
        "\"count\": 1}",
        "\"performance_dfg\": [{\"source\": 0, \"target\": 1, "
        "\"seconds\": 4.5}",
        "\"precede_succeed_probability\"",
        "\"duration_matrix\"", "\"value\": 0.75"}) {
    assert(json.find(fragment) != std::string::npos);
  }

  auto projected_graph = graph;
  minera::CorrelationMinerResult projected_result;
  projected_result.variant = minera::CorrelationVariant::kClassicSplit;
  projected_result.activity_counts = {{"x", 1}, {"y", 1}};
  projected_result.frequency_dfg[{"x", "y"}] = 1;
  projected_result.frequency_dfg[{"y", "x"}] = 1;
  projected_result.performance_dfg[{"x", "y"}] = 2.0;
  projected_result.performance_dfg[{"y", "x"}] = 3.0;
  for (const auto& source : {"x", "y"}) {
    for (const auto& target : {"x", "y"}) {
      projected_result.precede_succeed_probability[{source, target}] = 0.0;
      projected_result.duration_matrix[{source, target}] = 0.0;
    }
  }
  minera::CorrelationVariantsAnalysis projected_analyses;
  projected_analyses.variants.push_back(
      {"classic_split", std::move(projected_result)});
  minera::register_correlation_activities(projected_graph,
                                          projected_analyses);
  assert(projected_graph.activity_count("x") == 0);
  assert(projected_graph.activity_count("y") == 0);
  assert(projected_graph.activity_count("a") == 1);
  const auto projected_json = minera::analysis_json(
      "test", log, projected_graph,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, nullptr, nullptr, nullptr,
      nullptr, nullptr, &projected_analyses);
  assert(projected_json.find("\"name\": \"x\", \"count\": 0") !=
         std::string::npos);
  assert(projected_json.find(
             "\"activity_counts\": [{\"activity\": 2, \"count\": 1") !=
         std::string::npos);
  assert(projected_json.find(
             "\"frequency_dfg\": [{\"source\": 2, \"target\": 3") !=
         std::string::npos);
  assert(minera::analysis_json("test", log, graph).find(
             "\"correlation_mining\"") == std::string::npos);

  const auto rejects =
      [&](const minera::CorrelationVariantsAnalysis& invalid) {
        std::ostringstream stream;
        bool threw = false;
        try {
          minera::write_analysis_json(
              stream, "test", log, graph,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, nullptr, nullptr, nullptr,
              nullptr, nullptr, &invalid);
        } catch (const std::invalid_argument&) {
          threw = true;
        }
        assert(threw);
        assert(stream.str().empty());
      };

  auto invalid_activity = analyses;
  invalid_activity.variants.front().analysis.frequency_dfg.clear();
  invalid_activity.variants.front().analysis.performance_dfg.clear();
  invalid_activity.variants.front().analysis.frequency_dfg[
      {"a", "missing"}] = 1;
  invalid_activity.variants.front().analysis.performance_dfg[
      {"a", "missing"}] = 2.0;
  rejects(invalid_activity);

  auto unknown_name = analyses;
  unknown_name.variants.front().name = "classic_fast";
  rejects(unknown_name);

  auto mismatched_name = analyses;
  mismatched_name.variants.front().name = "classic";
  rejects(mismatched_name);

  auto missing_probability = analyses;
  missing_probability.variants.front()
      .analysis.precede_succeed_probability.erase({"a", "b"});
  rejects(missing_probability);

  auto missing_duration = analyses;
  missing_duration.variants.front().analysis.duration_matrix.erase(
      {"b", "a"});
  rejects(missing_duration);

  minera::CorrelationMinerResult isolated;
  isolated.variant = minera::CorrelationVariant::kClassicSplit;
  isolated.activity_counts = {{"a", 1}};
  isolated.frequency_dfg[{"a", "a"}] = 1;
  isolated.performance_dfg[{"a", "a"}] = 0.0;
  minera::CorrelationVariantsAnalysis missing_isolated_matrices;
  missing_isolated_matrices.variants.push_back(
      {"classic_split", std::move(isolated)});
  rejects(missing_isolated_matrices);
}

void transition_system_forward_backward_views() {
  const auto log = transition_test_log({{"a", "b", "a"}});
  const auto forward = minera::discover_transition_system(log);
  assert(forward.states().size() == 4);
  // States are sorted by canonical payload, not by first occurrence.
  assert((forward.states()[0].payload == minera::TransitionPayload{}));
  assert((forward.states()[1].payload == minera::TransitionPayload{"a"}));
  assert((forward.states()[2].payload == minera::TransitionPayload{"a", "b"}));
  assert((forward.states()[3].payload == minera::TransitionPayload{"b", "a"}));
  assert(forward.transitions().size() == 3);

  minera::TransitionSystemOptions options;
  options.direction = minera::Direction::kBackward;
  const auto backward = minera::discover_transition_system(log, options);
  assert((backward.states()[0].payload == minera::TransitionPayload{}));
  assert((backward.states()[1].payload == minera::TransitionPayload{"a"}));
  assert((backward.states()[2].payload == minera::TransitionPayload{"a", "b"}));
  assert((backward.states()[3].payload == minera::TransitionPayload{"b", "a"}));
  assert(backward.transitions().size() == 3);
  assert(backward.transitions()[0].source == 0);
  assert(backward.transitions()[0].target == 1);
  assert(backward.transitions()[0].label == "a");
  assert(backward.transitions()[1].source == 1);
  assert(backward.transitions()[1].target == 2);
  assert(backward.transitions()[1].label == "b");
  assert(backward.transitions()[2].source == 2);
  assert(backward.transitions()[2].target == 3);
  assert(backward.transitions()[2].label == "a");
}

void transition_system_views_counts_and_data() {
  const auto log = transition_test_log({{"a", "a", "b"}, {"a", "a", "b"}});
  minera::TransitionSystemOptions set_options;
  set_options.view = minera::View::kSet;
  const auto set = minera::discover_transition_system(log, set_options);
  minera::TransitionSystemOptions multiset_options;
  multiset_options.view = minera::View::kMultiset;
  const auto multiset = minera::discover_transition_system(log, multiset_options);
  assert(set.states().size() == multiset.states().size());
  const auto has_payload = [](const minera::TransitionSystem& system,
                              const minera::TransitionPayload& payload) {
    return std::any_of(
        system.states().begin(), system.states().end(),
        [&](const auto& state) { return state.payload == payload; });
  };
  assert(has_payload(set, {"a"}));
  assert(!has_payload(set, {"a", "a"}));
  assert(!has_payload(multiset, {"a"}));
  assert(has_payload(multiset, {"a", "a"}));

  minera::TransitionSystemOptions data_options;
  data_options.window = 0;
  data_options.include_data = true;
  const auto data = minera::discover_transition_system(
      transition_test_log({{"a", "a"}}), data_options);
  assert(data.states().size() == 2 && data.root_state_count() == 1 && data.transitions().size() == 1);
  assert(data.transitions()[0].count == 2);
  assert(data.transitions()[0].occurrences.size() == 2);
  assert(data.states()[0].incoming_occurrences.size() == 1);
  assert(data.states()[1].incoming_occurrences.size() == 1);
  assert(!data.states()[1].in_root);
  assert(data.transitions()[0].source == 0 && data.transitions()[0].target == 1);
  assert(data.states()[0].outgoing_occurrences.size() == 2);
  assert(data.states()[0].start_count == 1 && data.states()[0].end_count == 1);
}

void transition_system_empty_and_deterministic() {
  minera::EventLog empty;
  empty.traces.push_back({"empty", {}});
  const auto no_states = minera::discover_transition_system(empty);
  assert(no_states.states().empty() && no_states.transitions().empty());
  const auto empty_graph = minera::discover_directly_follows_graph(empty);
  const auto empty_json = minera::analysis_json(
      "empty", empty, empty_graph,
      /*tree=*/nullptr, /*net=*/nullptr, /*heuristics=*/nullptr,
      /*conformance=*/nullptr, /*performance=*/nullptr,
      /*resources=*/nullptr, /*variant_durations=*/nullptr,
      /*eventually_follows=*/nullptr, /*decisions=*/nullptr,
      /*petri_decoration=*/nullptr, /*spectrum=*/nullptr,
      /*inductive_net=*/nullptr, /*inductive_decoration=*/nullptr,
      /*heuristic_petri=*/nullptr, /*heuristic_decoration=*/nullptr,
      /*temporal_profile=*/nullptr, /*minimum_self_distances=*/nullptr,
      &no_states);
  assert(empty_json.find("\"states\": []") != std::string::npos);
  assert(empty_json.find("\"transitions\": []") != std::string::npos);
  const auto first = minera::discover_transition_system(
      transition_test_log({{"b", "a"}, {"a", "b"}}));
  const auto second = minera::discover_transition_system(
      transition_test_log({{"a", "b"}, {"b", "a"}}));
  assert(first.states().size() == second.states().size());
  for (std::size_t i = 0; i < first.states().size(); ++i) {
    assert(first.states()[i].payload == second.states()[i].payload);
  }
  assert(first.transitions().size() == second.transitions().size());
}

void transition_system_positional_options_and_invalid_enums() {
  const auto log = transition_test_log({{"a", "b", "a"}});
  const auto positional = minera::discover_transition_system(
      log, minera::TransitionDirection::kBackward, 1,
      minera::TransitionView::kSet, true);
  assert(positional.options().direction ==
         minera::TransitionDirection::kBackward);
  assert(positional.options().window == 1);
  assert(positional.options().view == minera::TransitionView::kSet);
  assert(positional.options().include_data);
  assert(!positional.transitions().empty());
  assert(!positional.transitions()[0].occurrences.empty());

  for (const auto invalid_direction :
       {static_cast<minera::TransitionDirection>(-1),
        static_cast<minera::TransitionDirection>(42)}) {
    minera::TransitionSystemOptions options;
    options.direction = invalid_direction;
    bool threw = false;
    try {
      (void)minera::discover_transition_system(log, options);
    } catch (const std::invalid_argument&) {
      threw = true;
    }
    assert(threw);
  }

  for (const auto invalid_view : {static_cast<minera::TransitionView>(-1),
                                  static_cast<minera::TransitionView>(42)}) {
    minera::TransitionSystemOptions options;
    options.view = invalid_view;
    bool threw = false;
    try {
      (void)minera::discover_transition_system(log, options);
    } catch (const std::invalid_argument&) {
      threw = true;
    }
    assert(threw);
  }
}

void decorate_model_treats_missing_custom_timestamps_as_untimed() {
  const auto model_log = log_from_variants({{"a", "b"}});
  const auto tree = minera::discover_process_tree(model_log);
  const auto net = minera::to_petri_net(tree);

  auto make_event = [](const char* case_id, const char* activity,
                       const char* timestamp) {
    minera::Event event;
    event.case_id = case_id;
    event.activity = activity;
    event.timestamp = timestamp;
    return event;
  };
  auto add_trace = [](minera::EventLog& log, const char* case_id,
                      minera::Event first, minera::Event second) {
    minera::Trace trace;
    trace.case_id = case_id;
    trace.events = {std::move(first), std::move(second)};
    log.traces.push_back(std::move(trace));
  };

  minera::EventLog canonical;
  add_trace(canonical, "timed",
            make_event("timed", "a", "2024-01-01T00:00:00Z"),
            make_event("timed", "b", "2024-01-01T00:00:01Z"));
  add_trace(canonical, "sparse",
            make_event("sparse", "a", "2024-01-01T00:00:02Z"),
            make_event("sparse", "b", ""));
  add_trace(canonical, "untimed", make_event("untimed", "a", ""),
            make_event("untimed", "b", ""));

  minera::EventLog custom;
  auto custom_timed_a = make_event("timed", "a", "2099-01-01T00:00:00Z");
  custom_timed_a.attributes.push_back(
      {"custom_time", "2024-01-01T00:00:00Z", minera::AttributeKind::kDate});
  auto custom_timed_b = make_event("timed", "b", "2099-01-01T00:00:01Z");
  custom_timed_b.attributes.push_back(
      {"custom_time", "2024-01-01T00:00:01Z", minera::AttributeKind::kDate});
  add_trace(custom, "timed", std::move(custom_timed_a),
            std::move(custom_timed_b));
  auto custom_sparse_a = make_event("sparse", "a", "2099-01-01T00:00:02Z");
  custom_sparse_a.attributes.push_back(
      {"custom_time", "2024-01-01T00:00:02Z", minera::AttributeKind::kDate});
  add_trace(custom, "sparse", std::move(custom_sparse_a),
            make_event("sparse", "b", "2099-01-01T00:00:03Z"));
  add_trace(custom, "untimed", make_event("untimed", "a",
                                           "2099-01-01T00:00:04Z"),
            make_event("untimed", "b", "2099-01-01T00:00:05Z"));

  const auto canonical_decoration =
      minera::decorate_model(canonical, net, "concept:name", "time:timestamp");
  const auto custom_decoration =
      minera::decorate_model(custom, net, "concept:name", "custom_time");
  assert(canonical_decoration.trace_count == 3);
  assert(custom_decoration.trace_count == 3);
  assert(canonical_decoration.decorated_traces == 3);
  assert(custom_decoration.decorated_traces == 3);
  assert(canonical_decoration.transition_counts ==
         custom_decoration.transition_counts);
  assert(canonical_decoration.place_counts == custom_decoration.place_counts);
  assert(canonical_decoration.place_waits.size() ==
         custom_decoration.place_waits.size());
  for (std::size_t place = 0; place < canonical_decoration.place_waits.size();
       ++place) {
    const auto& expected = canonical_decoration.place_waits[place];
    const auto& actual = custom_decoration.place_waits[place];
    assert(expected.count == actual.count);
    assert(expected.min == actual.min);
    assert(expected.median == actual.median);
    assert(expected.max == actual.max);
    assert(expected.mean == actual.mean);
  }

  bool missing_activity_threw = false;
  try {
    (void)minera::decorate_model(canonical, net, "missing_activity",
                                 "time:timestamp");
  } catch (const std::invalid_argument&) {
    missing_activity_threw = true;
  }
  assert(missing_activity_threw);
}

}  // namespace

void json_export_carries_dfg_and_edit_alignment_contract() {
  minera::EventLog log;
  minera::Trace t; t.case_id = "c1";
  t.events.push_back({"c1", "A", "2026-01-01T00:00:00Z"});
  t.events.push_back({"c1", "C", "2026-01-01T00:00:01Z"});
  log.traces.push_back(t); log.attributes.push_back({"log_tag", "x", minera::AttributeKind::kString});
  minera::DfgFrequency dfg{{{"A", "B"}, 1}};
  std::map<std::string, std::uint64_t> starts{{"A",1}}, ends{{"B",1}};
  const auto d = minera::align_log_on_dfg(log, dfg, starts, ends);
  const auto metrics = minera::project_alignments_on_dfg(log, dfg, starts, ends);
  const auto projected = minera::project_log_on_dfg(log, dfg, starts, ends);
  const auto dj = minera::dfg_alignment_json(d, &metrics, &projected);
  assert(dj.find("\"family\": \"DFG\"") != std::string::npos);
  assert(dj.find("\"variant\": \"CLASSIC\"") != std::string::npos);
  assert(dj.find("\"unique_variants\": 1") != std::string::npos);
  assert(dj.find("\"computed\": true") != std::string::npos);
  assert(dj.find("log_tag") == std::string::npos);
  assert(dj.find("\"cost\"") != std::string::npos && dj.find("\"visited_states\"") != std::string::npos);
  assert(dj.find("\"projected_dfg\"") != std::string::npos && dj.find("\"projected_log\"") != std::string::npos);
  auto unavailable = d;
  unavailable.alignments.front().computed = false;
  const auto absent_json = minera::dfg_alignment_json(unavailable);
  assert(absent_json == "{\"family\": \"DFG\", \"variant\": \"CLASSIC\", \"unique_variants\": 1, \"alignments\": [{\"computed\": false}]}");
  assert(throws([&] { (void)minera::dfg_alignment_json(unavailable, &metrics); }));
  assert(throws([&] { (void)minera::dfg_alignment_json(unavailable, nullptr, &projected); }));
  auto invalid = d;
  invalid.unique_variants = 2;
  assert(throws([&] { (void)minera::dfg_alignment_json(invalid); }));
  invalid = d;
  invalid.alignments.front().cost = std::numeric_limits<double>::infinity();
  assert(throws([&] { (void)minera::dfg_alignment_json(invalid); }));
  invalid = d;
  invalid.alignments.front().fitness = std::numeric_limits<double>::quiet_NaN();
  assert(throws([&] { (void)minera::dfg_alignment_json(invalid); }));
  invalid = d;
  invalid.alignments.front().internal_cost = -1;
  assert(throws([&] { (void)minera::dfg_alignment_json(invalid); }));
  minera::EventLog target; minera::Trace tt; tt.case_id = "r"; tt.events.push_back({"r", "B"}); target.traces.push_back(tt);
  const auto e = minera::align_edit_distance(log, target);
  const auto ej = minera::edit_distance_json(e, false);
  assert(ej.find("\"family\": \"EDIT_DISTANCE\"") != std::string::npos);
  assert(ej.find("\"source_count\": 1") != std::string::npos && ej.find("\"target_index\"") != std::string::npos);
  assert(ej.find("\"source_event_count\"") != std::string::npos && ej.find("\"target_event_count\"") != std::string::npos);
  assert(ej.find("\"log\": \">>\"") != std::string::npos || ej.find("\"model\": \">>\"") != std::string::npos);
}

void json_export_carries_evaluation_contract() {
  minera::ReplayFitnessResult fitness;
  fitness.variant = minera::ReplayFitnessVariant::ALIGNMENT_BASED;
  fitness.fitness = 0.75;
  fitness.log_fitness = 0.7;
  fitness.average_trace_fitness = 0.8;
  fitness.percentage_fit_traces = 50.0;
  fitness.fitting_traces = 1;
  fitness.trace_count = 2;
  fitness.total_cost = 3.0;
  fitness.error = "bad \"quote\" \\\"path";
  const auto fj = minera::replay_fitness_json(fitness);
  assert(fj.find("\"variant\": \"alignment_based\"") != std::string::npos);
  assert(fj.find("\"percentage_of_fitting_traces\": 50") != std::string::npos);
  assert(fj.find("\"percFitTraces\": 50") != std::string::npos);
  assert(fj.find("\"averageFitness\": 0.8") != std::string::npos);
  assert(fj.find("bad \\\"quote\\\"") != std::string::npos);
  assert(fj.find("token_replay") == std::string::npos);

  minera::PrecisionResult precision;
  precision.variant = minera::PrecisionVariant::AUTOMATON_AFTER_ALIGN;
  precision.precision = 0.25;
  const auto pj = minera::precision_json(precision);
  assert(pj.find("\"variant\": \"automaton_after_align\"") != std::string::npos);
  assert(pj.find("\"precision\": 0.25") != std::string::npos);

  minera::GeneralizationResult generalization;
  generalization.generalization = 0.5;
  generalization.executed_transitions = 2;
  generalization.transition_count = 3;
  generalization.transition_frequencies = {2, 1, 0};
  const auto gj = minera::generalization_json(generalization);
  assert(gj.find("\"score\": 0.5") != std::string::npos);
  assert(gj.find("\"transition_frequencies\": [2, 1, 0]") != std::string::npos);

  minera::SimplicityResult simplicity;
  simplicity.variant = minera::SimplicityVariant::EXTENDED_CARDOSO;
  simplicity.simplicity = 0.4;
  simplicity.complexity = 3.0;
  simplicity.value = 7.0;
  simplicity.vertices = 4;
  simplicity.edges = 5;
  simplicity.strongly_connected_components = 2;
  const auto sj = minera::simplicity_json(simplicity);
  assert(sj.find("\"variant\": \"extended_cardoso\"") != std::string::npos);
  assert(sj.find("\"strongly_connected_components\": 2") != std::string::npos);

  minera::EmdResult emd;
  emd.distance = std::numeric_limits<double>::quiet_NaN();
  emd.computed = false;
  emd.normalized = true;
  emd.error = "distance unavailable";
  const auto ej = minera::emd_json(emd);
  assert(ej.find("\"variant\": \"pyemd\"") != std::string::npos);
  assert(ej.find("\"distance\": null") != std::string::npos);
  assert(ej.find("\"computed\": false") != std::string::npos);
  assert(ej.find("\"normalized\": true") != std::string::npos);
  assert(ej.find("\"use_fast_emd\": true") != std::string::npos);

  minera::ModelEvaluation model;
  model.miner = "miner \"one\"";
  model.replay_fitness = fitness;
  const auto mj = minera::model_evaluation_json(model);
  assert(mj.find("\"miner\": \"miner \\\"one\\\"\"") != std::string::npos);
  assert(mj.find("replay_fitness") != std::string::npos);

  minera::CompositeEvaluationResult composite;
  composite.fitness = 0.9;
  composite.precision = 0.8;
  composite.generalization = 0.7;
  composite.simplicity = 0.6;
  composite.metrics_average_weight = 0.75;
  composite.fscore = 0.8;
  composite.fitness_details.fitness = 0.9;
  composite.fitness_details.log_fitness = 0.9;
  composite.fitness_details.average_trace_fitness = 0.9;
  composite.fitness_details.percentage_fit_traces = 100.0;
  composite.fitness_details.fitting_traces = 2;
  composite.fitness_details.trace_count = 2;
  composite.fitness_score = 0.9;
  composite.fitness_weight = 0.25;
  composite.precision_weight = 0.25;
  composite.simplicity_weight = 0.25;
  composite.generalization_weight = 0.25;
  minera::ModelEvaluation composite_model;
  composite_model.miner = "composite";
  composite_model.composite = composite;
  const auto composite_json =
      minera::model_evaluation_json(composite_model);
  assert(composite_json.find("\"fitness\": {\"variant\": \"token_based\"") !=
         std::string::npos);
  assert(composite_json.find("\"fitness_score\": 0.9") !=
         std::string::npos);
  assert(composite_json.find("\"metrics_average_weight\": 0.75") !=
         std::string::npos);
  assert(composite_json.find("\"metricsAverageWeight\": 0.75") !=
         std::string::npos);

  minera::EventLog log;
  log.traces.push_back({"case", {{"case", "A"}}});
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto alignment_detail = minera::replay_fitness_json(fitness, &graph);
  assert(alignment_detail.find("\"alignments\":") != std::string::npos);
  assert(alignment_detail.find("\"token_replay\":") == std::string::npos);
  fitness.variant = minera::ReplayFitnessVariant::TOKEN_BASED;
  const auto token_detail = minera::replay_fitness_json(fitness, &graph);
  assert(token_detail.find("\"token_replay\":") != std::string::npos);
  assert(token_detail.find("\"perc_fit_traces\": 50") !=
         std::string::npos);
  assert(token_detail.find("\"alignments\":") == std::string::npos);
  precision.variant = minera::PrecisionVariant::ETCONFORMANCE_TOKEN;
  const auto token_precision = minera::precision_json(precision, &graph);
  assert(token_precision.find("\"token_replay\":") != std::string::npos);
  assert(token_precision.find("\"alignments\":") == std::string::npos);
  precision.variant = minera::PrecisionVariant::ALIGN_ETCONFORMANCE;
  const auto alignment_precision = minera::precision_json(precision, &graph);
  assert(alignment_precision.find("\"alignments\":") == std::string::npos);
  assert(alignment_precision.find("\"token_replay\":") == std::string::npos);
  precision.alignment_detail_present = true;
  const auto populated_alignment_precision =
      minera::precision_json(precision, &graph);
  assert(populated_alignment_precision.find("\"alignments\":") !=
         std::string::npos);
  const std::vector<minera::ModelEvaluation> evaluations{model};
  const auto embedded = minera::analysis_json(
      "evaluation", log, graph,
      /*tree*/ nullptr, /*net*/ nullptr, /*heuristics*/ nullptr,
      /*conformance*/ nullptr, /*performance*/ nullptr, /*resources*/ nullptr,
      /*variant_durations*/ nullptr, /*eventually_follows*/ nullptr,
      /*decisions*/ nullptr, /*petri_decoration*/ nullptr, /*spectrum*/ nullptr,
      /*inductive_net*/ nullptr, /*inductive_decoration*/ nullptr,
      /*heuristic_petri*/ nullptr, /*heuristic_decoration*/ nullptr,
      /*temporal_profile*/ nullptr, /*minimum_self_distances*/ nullptr,
      /*transition_system*/ nullptr, /*powl*/ nullptr, /*powl_petri*/ nullptr,
      /*powl_decoration*/ nullptr, /*log_skeleton*/ nullptr,
      /*log_skeleton_conformance*/ nullptr, /*declare*/ nullptr,
      /*declare_conformance*/ nullptr, /*footprints*/ nullptr,
      /*dfg_variants*/ nullptr, /*correlation_mining*/ nullptr,
      /*batch_discovery*/ nullptr, /*dfg_alignment*/ nullptr,
      /*edit_distance*/ nullptr, /*edit_anti*/ false,
      /*dfg_projection*/ nullptr, /*dfg_projected_log*/ nullptr,
      /*edit_projected_log*/ nullptr, /*process_tree_alignment*/ nullptr,
      /*decomposed_alignment*/ nullptr, /*petri_anti_alignment*/ nullptr,
      /*petri_multi_alignment*/ nullptr, /*reduced_process_tree*/ nullptr,
      /*reduced_trace_index*/ 0, /*evaluation*/ &evaluations,
      /*earth_movers_distance*/ &emd);
  assert(embedded.find("\"evaluation\":") != std::string::npos);
  assert(embedded.find("\"earth_movers_distance\":") != std::string::npos);
  const auto omitted = minera::analysis_json("evaluation", log, graph);
  assert(omitted.find("\"evaluation\":") == std::string::npos);
  assert(omitted.find("\"earth_movers_distance\":") == std::string::npos);

  auto duplicate = model;
  duplicate.precision = precision;
  const std::vector<minera::ModelEvaluation> duplicate_evaluations{
      model, duplicate};
  bool rejected_duplicate = false;
  try {
    (void)minera::analysis_json(
        "evaluation", log, graph,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, false,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        0, &duplicate_evaluations);
  } catch (const std::invalid_argument&) {
    rejected_duplicate = true;
  }
  assert(rejected_duplicate);

  auto unnamed = model;
  unnamed.miner.clear();
  const std::vector<minera::ModelEvaluation> unnamed_evaluations{unnamed};
  bool rejected_unnamed = false;
  try {
    (void)minera::analysis_json(
        "evaluation", log, graph,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, false,
        nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr, nullptr,
        0, &unnamed_evaluations);
  } catch (const std::invalid_argument&) {
    rejected_unnamed = true;
  }
  assert(rejected_unnamed);
}

void ilp_json_is_standalone_and_deterministic() {
  std::istringstream input("case_id,activity\nc1,A\nc1,B\nc2,A\nc2,B\n");
  const auto log = minera::import_csv_event_log(input);
  const auto result = minera::mine_ilp(log);
  const auto first = minera::ilp_miner_json(result);
  const auto second = minera::ilp_miner_json(result);
  assert(first == second);
  assert(first.find("\"family\":\"ILP\"") != std::string::npos);
  assert(first.find("\"net\":") != std::string::npos);
  assert(first.find("\"markings\":") != std::string::npos);
  assert(first.find("\"diagnostics\":") != std::string::npos);
}

void genetic_json_is_standalone_and_deterministic() {
  std::istringstream input("case_id,activity\nc1,A\nc1,B\nc2,A\nc2,B\n");
  const auto log = minera::import_csv_event_log(input);
  minera::GeneticMinerOptions options;
  options.seed = 11;
  options.population_size = 6;
  options.generations = 2;
  options.max_states = 32;
  const auto result = minera::mine_genetic(log, options);
  const auto first = minera::genetic_miner_json(result);
  const auto second = minera::genetic_miner_json(result);
  assert(first == second);
  assert(first.find("\"family\":\"GENETIC\"") != std::string::npos);
  assert(first.find("\"net\":") != std::string::npos);
  assert(first.find("\"markings\":") != std::string::npos);
  assert(first.find("\"best_fitness\":") != std::string::npos);
}

void organizational_sna_json_is_standalone_and_deterministic() {
  std::istringstream input(
      "case_id,activity,resource\n"
      "c1,A,alice\n"
      "c1,B,bob\n"
      "c2,A,alice\n"
      "c2,B,bob\n");
  const auto log = minera::import_csv_event_log(input);
  minera::OrganizationalSnaOptions options;
  options.variant = minera::OrganizationalSnaVariant::kWorkingTogether;
  // A CSV log is read as pm4py reads its frame: the resource column keeps
  // its header, so the default org:resource raises KeyError (Review AS1).
  bool raised = false;
  try {
    (void)minera::discover_organizational_sna(log, options);
  } catch (const std::invalid_argument& error) {
    raised = std::string(error.what()) == "KeyError: 'org:resource'";
  }
  assert(raised);
  options.resource_attribute = "resource";
  const auto result = minera::discover_organizational_sna(log, options);
  const auto first = minera::organizational_sna_json(result);
  const auto second = minera::organizational_sna_json(result);
  assert(first == second);
  assert(first.find("\"family\":\"ORGANIZATIONAL_SNA\"") != std::string::npos);
  assert(first.find("\"directed\":false") != std::string::npos);
  assert(first.find("\"resources\":[\"alice\",\"bob\"]") != std::string::npos);
  assert(first.find("\"edges\":") != std::string::npos);
}

void trace_variant_query_json_is_standalone_and_deterministic() {
  minera::EventLog log;
  log.traces.push_back({"c1", {{"c1", "A", "", "", 0, {}, ""},
                              {"c1", "B", "", "", 1, {}, ""}}});
  minera::TraceVariantQueryOptions options;
  options.variant = minera::TraceVariantQueryVariant::kLaplace;
  options.max_prefix_length = 2;
  options.epsilon = 2.0;
  options.seed = 4;
  options.max_output_traces = 20;
  const auto result = minera::anonymize_trace_variant_query(log, options);
  const auto first = minera::trace_variant_query_json(result);
  const auto second = minera::trace_variant_query_json(result);
  assert(first == second);
  assert(first.find("\"family\":\"TRACE_VARIANT_QUERY\"") != std::string::npos);
  assert(first.find("\"variant\":\"laplace\"") != std::string::npos);
  assert(first.find("\"secure_random\":false") != std::string::npos);
  assert(first.find("\"selected_violation_count\":") != std::string::npos);
  assert(first.find("\"frequencies\":") != std::string::npos);
  assert(first.find("\"log\":") != std::string::npos);
}

void pripel_json_is_standalone_and_escapes_diagnostics() {
  minera::PripelResult result;
  result.diagnostics.epsilon = 1.0;
  result.diagnostics.message = "ok \"quoted\"";
  const auto json = minera::pripel_json(result);
  assert(json.find("\"family\":\"PRIPEL\"") != std::string::npos);
  assert(json.find("ok \\\"quoted\\\"") != std::string::npos);
  assert(json.find("\"secure_random\":false") != std::string::npos);
  assert(json.find("\"log\":{") != std::string::npos);
  assert(json.find("\"traces\":[]") != std::string::npos);
}

void csv_case_aliases_are_opt_in_and_exact_columns_win() {
  const std::string qualified = "case:concept:name,activity\ncase-1,A\n";
  bool rejected = false;
  try {
    std::istringstream input(qualified);
    (void)minera::import_csv_event_log(input);
  } catch (const std::invalid_argument&) { rejected = true; }
  assert(rejected);
  minera::CsvImportOptions options;
  options.allow_case_id_aliases = true;
  std::istringstream input(qualified);
  const auto imported = minera::import_csv_event_log(input, options);
  assert(imported.traces.size() == 1 && imported.traces[0].case_id == "case-1");
  assert(imported.traces[0].case_id_source_key == "case:concept:name");
  options.case_id_column = "case:concept:name";
  std::istringstream short_header("case_id,activity\nshort-case,A\n");
  assert(minera::import_csv_event_log(short_header, options).traces[0].case_id == "short-case");
  const std::string both = "case_id,case:concept:name,activity\nx,joined,A\ny,joined,B\n";
  std::istringstream exact_qualified(both);
  assert(minera::import_csv_event_log(exact_qualified, options).traces.size() == 1);
  options.case_id_column = "case_id";
  std::istringstream exact_short(both);
  assert(minera::import_csv_event_log(exact_short, options).traces.size() == 2);
  options.case_id_column = "order_id";
  std::istringstream missing_custom(both);
  rejected = false;
  try { (void)minera::import_csv_event_log(missing_custom, options); }
  catch (const std::invalid_argument&) { rejected = true; }
  assert(rejected);
}


// Reference flow: pandas.read_csv + pm4py.format_dataframe (PM4Py 2.7.22,
// pandas 3.0.5). Rows with an NA case id or activity are dropped; textual
// timestamps are parsed per cell like to_datetime(format="mixed", utc=True).
void csv_header_names_follow_read_csv() {
  using V = std::vector<std::string>;
  const auto names = [](V fields) { return minera::reference_csv_header_names(std::move(fields)); };
  // pandas 3.0.5 read_csv, observed black-box.
  assert((names({"", "a", "b"}) == V{"Unnamed: 0", "a", "b"}));
  assert((names({"a", "", "b", ""}) == V{"a", "Unnamed: 1", "b", "Unnamed: 3"}));
  assert((names({"a", "a", "b"}) == V{"a", "a.1", "b"}));
  assert((names({"a", "a", "a.1"}) == V{"a", "a.2", "a.1"}));
  assert((names({"a", "a.2", "a", "a"}) == V{"a", "a.2", "a.1", "a.3"}));
  assert((names({"a", "a.1", "a.1"}) == V{"a", "a.1", "a.1.1"}));
  assert((names({"", "Unnamed: 0"}) == V{"Unnamed: 0.1", "Unnamed: 0"}));
  assert((names({"", "Unnamed: 0", "Unnamed: 0"}) == V{"Unnamed: 0.2", "Unnamed: 0", "Unnamed: 0.1"}));
  assert((names({"Unnamed: 1", "", ""}) == V{"Unnamed: 1", "Unnamed: 1.1", "Unnamed: 2"}));
  assert((names({" a", "a", "a "}) == V{" a", "a", "a "}));

  const auto import = [](const std::string& text, minera::CsvImportOptions options = {}) {
    std::istringstream input(text);
    return minera::import_csv_event_data(input, options);
  };
  {
    // A pandas export's index column (a header starting with the delimiter)
    // and a trailing delimiter are attributes "Unnamed: 0" and "Unnamed: 4",
    // as format_dataframe keeps them.
    const auto data = import(",case_id,activity,timestamp,\n0,1,A,2024-01-01,x\n1,1,B,2024-01-02,\n");
    assert((data.table.columns == V{"Unnamed: 0", "case_id", "activity", "timestamp", "Unnamed: 4"}));
    const auto& events = data.log.traces.at(0).events;
    assert(events.size() == 2 && events[0].activity == "A");
    assert(events[0].attribute("Unnamed: 0") && *events[0].attribute("Unnamed: 0") == "0");
    assert(events[0].attribute("Unnamed: 4") && *events[0].attribute("Unnamed: 4") == "x");
    assert(events[1].attribute("Unnamed: 4") == nullptr);
  }
  {
    // Repeated names: the selector takes the first column, the others are
    // attributes "activity.1" and case attribute "x.1".
    const auto data = import("case_id,activity,activity,case:x,case:x\n1,A,Z,p,q\n");
    assert((data.table.columns == V{"case_id", "activity", "activity.1", "case:x", "case:x.1"}));
    const auto& trace = data.log.traces.at(0);
    assert(trace.events.at(0).activity == "A");
    assert(trace.events[0].attribute("activity.1") && *trace.events[0].attribute("activity.1") == "Z");
    const auto case_attribute = [&](std::string_view key) -> std::string {
      for (const auto& attribute : trace.attributes) if (attribute.key == key) return attribute.value;
      return "<missing>";
    };
    assert(case_attribute("x") == "p" && case_attribute("x.1") == "q");
    // A generated name is a column a selector can name.
    minera::CsvImportOptions options;
    options.activity_column = "activity.1";
    assert(import("case_id,activity,activity\n1,A,Z\n", options).log.traces.at(0).events.at(0).activity == "Z");
  }
  {
    // With trim_fields a blank name is empty, so unnamed; without, it is " ".
    assert((import("case_id, ,activity\n1,v,A\n").table.columns == V{"case_id", "Unnamed: 1", "activity"}));
    minera::CsvImportOptions options;
    options.trim_fields = false;
    assert((import("case_id, ,activity\n1,v,A\n", options).table.columns == V{"case_id", " ", "activity"}));
  }
  {
    // read_csv drops a BOM only at the start of the file: a BOM line is
    // blank, and a BOM after a blank line stays in the first name.
    assert((import("\xEF\xBB\xBF\ncase_id,activity\n1,A\n").table.columns == V{"case_id", "activity"}));
    assert((import("\xEF\xBB\xBF,case_id,activity\n0,1,A\n").table.columns == V{"Unnamed: 0", "case_id", "activity"}));
    bool refused = false;
    try {
      (void)import("\n\xEF\xBB\xBF" "case_id,activity\n1,A\n");
    } catch (const std::invalid_argument& error) {
      refused = std::string(error.what()) == "CSV column not found: case_id";
    }
    assert(refused);
  }
}

void csv_import_matches_reference_dataframe_flow() {
  const auto import = [](const std::string& text,
                         minera::CsvImportOptions options = {}) {
    std::istringstream input(text);
    return minera::import_csv_event_data(input, options);
  };
  const auto activities = [](const minera::EventLog& log) {
    std::vector<std::string> out;
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events) out.push_back(event.activity);
    return out;
  };
  {
    const auto data = import(
        "case_id,activity,timestamp\n"
        "1,A,2024-01-01 10:00\n1,,2024-01-01 11:00\n,X,2024-01-01 11:10\n"
        "1,NA,2024-01-01 11:20\n1,null,2024-01-01 11:30\n"
        "1,\"\",2024-01-01 11:40\nNone,Y,2024-01-01 11:50\n"
        "1,B,2024-01-01 12:00\n");
    assert((activities(data.log) == std::vector<std::string>{"A", "B"}));
    assert(data.table.rows.size() == 2);
    assert(data.log.traces[0].events[1].input_order == 1);
  }
  {
    // Untrimmed whitespace is a value, as in pandas.
    minera::CsvImportOptions options;
    options.trim_fields = false;
    const auto data = import("case_id,activity\n1,A\n1, \n", options);
    assert((activities(data.log) == std::vector<std::string>{"A", " "}));
  }
  {
    // pandas drops a delimiter right after a blank line that a lone \r ends
    // ("\r\r,1,B" reads as 1,B), before the header too; a \r\n-ended blank
    // line keeps it. A line starting with spaces after such a blank line,
    // which pandas misreads, is refused.
    const auto data = import("\r,case_id,activity\r1,A\r\r,1,B\r \r,1,C\r\r\n2,D\r");
    assert((activities(data.log) == std::vector<std::string>{"A", "B", "C", "D"}));
    bool refused = false;
    try {
      (void)import("case_id,activity\r1,A\r\r 1,B\r");
    } catch (const std::runtime_error& error) {
      refused = std::string(error.what()).find("lone carriage return") != std::string::npos;
    }
    assert(refused);
  }
  const auto stamps = [&](const std::string& rows) {
    const auto data = import("case_id,activity,timestamp\n" + rows);
    std::vector<std::string> out;
    for (const auto& trace : data.log.traces)
      for (const auto& event : trace.events) {
        assert(minera::parse_timestamp(event.timestamp).has_value());
        out.push_back(event.activity + "=" + event.timestamp);
      }
    return out;
  };
  using V = std::vector<std::string>;
  // ISO cells keep their spelling.
  assert((stamps("1,A,2024-01-02T10:00:00\n1,B,2024-01-02 11:00\n") ==
          V{"A=2024-01-02T10:00:00", "B=2024-01-02 11:00"}));
  // A column whose cells show only the day-first order (a first number
  // above 12) is read day-first as a whole (round KH, a deliberate
  // divergence: pandas' mixed format reads each ambiguous cell month-first).
  assert((stamps("1,A,01/02/2024 10:00\n1,B,13/01/2024 11:00\n") ==
          V{"B=2024-01-13 11:00:00", "A=2024-02-01 10:00:00"}));
  assert((stamps("1,A,13/01/2024 10:00\n1,B,01/02/2024 11:00\n") ==
          V{"A=2024-01-13 10:00:00", "B=2024-02-01 11:00:00"}));
  assert((stamps("1,A,01.02.2024 10:00\n1,B,13.02.2024 11:00:05\n") ==
          V{"A=2024-02-01 10:00:00", "B=2024-02-13 11:00:05"}));
  assert((stamps("1,A,02-01-2024 10:00\n1,B,13-01-2024 11:00\n") ==
          V{"A=2024-01-02 10:00:00", "B=2024-01-13 11:00:00"}));
  // With both orders present each cell is read on its own, as pandas does:
  // month-first when ambiguous, day-first when the first number exceeds 12.
  assert((stamps("1,A,01/02/2024 10:00\n1,B,13/01/2024 11:00\n1,C,01/14/2024 12:00\n") ==
          V{"A=2024-01-02 10:00:00", "B=2024-01-13 11:00:00", "C=2024-01-14 12:00:00"}));
  assert((stamps("1,A,1/2/2024 10:00:00 PM\n1,B,1/3/2024 12:30 AM\n") ==
          V{"A=2024-01-02 22:00:00", "B=2024-01-03 00:30:00"}));
  assert((stamps("1,A,2024-01-02 10:00\n1,B,01/03/2024 11:00\n") ==
          V{"A=2024-01-02 10:00", "B=2024-01-03 11:00:00"}));
  assert((stamps("1,A,01/02/2024\n1,B,2024/01/03 11:00:00.25\n") ==
          V{"A=2024-01-02 00:00:00", "B=2024-01-03 11:00:00.25"}));
  assert((stamps("1,A,\"Jan 2, 2024 10:00 AM\"\n1,B,03-Jan-2024 10:00\n"
                 "1,C,Thu 04 January 2024 10:00\n") ==
          V{"A=2024-01-02 10:00:00", "B=2024-01-03 10:00:00",
            "C=2024-01-04 10:00:00"}));
  assert((stamps("1,A,01/02/2024 10:00 +02:00\n1,B,01/02/2024 09:00 UTC\n") ==
          V{"A=2024-01-02 10:00:00+02:00", "B=2024-01-02 09:00:00+00:00"}));
  // Compact +HHMM offsets after a space, in non-ISO shapes too.
  assert((stamps("1,A,01/02/2024 10:00 +0200\n1,B,2024-01-02 10:30:00 +0200\n"
                 "1,C,\"Jan 2, 2024 10:00 -0500\"\n") ==
          V{"A=2024-01-02 10:00:00+02:00", "B=2024-01-02 10:30:00+02:00",
            "C=2024-01-02 10:00:00-05:00"}));
  {
    // Durations follow from the parsed instants.
    const auto data = import(
        "case_id,activity,timestamp\n1,A,01/02/2024 10:00\n1,B,01/02/2024 11:30\n");
    const auto& events = data.log.traces[0].events;
    assert(*minera::parse_timestamp(events[1].timestamp) -
               *minera::parse_timestamp(events[0].timestamp) == 5400.0);
    assert(data.table.rows[0][2]->value == "2024-01-02 10:00:00");
  }
  // format_dataframe drops a row whose timestamp is blank/NA once the column
  // holds dates, as it drops one without a case id or activity: the log and
  // the flat table both lose it, and a case left without rows disappears.
  {
    const auto data = import(
        "case_id,activity,timestamp\n1,A,\n1,B,NaN\n1,C,01/02/2024 10:00\n"
        "2,D,NA\n");
    assert(data.log.traces.size() == 1);
    assert(data.log.traces[0].case_id == "1");
    assert(data.log.traces[0].events.size() == 1);
    assert(data.log.traces[0].events[0].activity == "C");
    assert(data.log.traces[0].events[0].timestamp == "2024-01-02 10:00:00");
    assert(data.table.rows.size() == 1);
    assert(data.table.rows[0][1]->value == "C");
  }
  // The column's conversion is decided from every row, rows without a case
  // id or activity too (reference values): a date on a dropped row still
  // makes the column dates, so the untimed rows go and the log is empty...
  {
    const auto data = import("case_id,activity,timestamp\n1,A,\n1,B,\n,C,2024-01-01 10:00\n");
    assert(data.log.traces.empty() && data.table.rows.empty());
  }
  // ... and an unconvertible cell on a dropped row refuses the frame.
  const auto refused_timestamp = [&](const std::string& rows, const std::string& expected) {
    try { (void)import("case_id,activity,timestamp\n" + rows); }
    catch (const std::runtime_error& error) { return std::string(error.what()).find(expected) != std::string::npos; }
    return false;
  };
  assert(refused_timestamp("1,A,2024-01-01 10:00\n,B,garbage\n", "row 3 has a timestamp 'garbage'"));
  // NaT, NAT and nat are missing dates: their rows are dropped, and a column
  // of them alone is a date column whose rows all go. Other spellings refuse.
  {
    const auto data = import("case_id,activity,timestamp\n1,A,2024-01-01 10:00\n1,B,NaT\n"
                             "2,C,NAT\n2,D,nat\n2,E,2024-01-02 10:00\n");
    assert((activities(data.log) == std::vector<std::string>{"A", "E"}));
    assert(import("case_id,activity,timestamp\n1,A,NaT\n1,B,\n").log.traces.empty());
  }
  assert(refused_timestamp("1,A,2024-01-01 10:00\n1,B,Nat\n", "timestamp 'Nat'"));
  // A whitespace-only timestamp is text to the reference: with dates in the
  // column it refuses the frame (trim_fields would otherwise blank it).
  assert(refused_timestamp("1,A,2024-01-01 10:00\n1,B, \n", "row 3 has a whitespace-only timestamp"));
  assert(refused_timestamp("1,A,2024-01-01 10:00\n,B,\t\n", "row 3 has a whitespace-only timestamp"));
  // A column without dates keeps it as an untimed event (native contract).
  assert(import("case_id,activity,timestamp\n1,A, \n1,B,\n").log.event_count() == 2);
  // Stream readers (csv.DictReader) keep those rows, NA spellings literal.
  {
    minera::CsvImportOptions stream;
    stream.keep_na_first_class_values = true;
    const auto data = import(
        "case_id,activity,timestamp\n1,A,\n1,B,NaN\n1,C,01/02/2024 10:00\n", stream);
    assert(data.log.traces.size() == 1 && data.log.traces[0].events.size() == 3);
  }
  // A column without any date keeps its opaque text (native contract).
  {
    const auto data = import("case_id,activity,timestamp\n1,A,t1\n1,B,NaN\n");
    for (const auto& event : data.log.traces[0].events)
      assert(event.timestamp == (event.activity == "A" ? "t1" : "NaN"));
  }
  // Values the reference cannot convert (or that native parsing cannot
  // reproduce exactly) fail loudly instead of yielding zero durations.
  for (const std::string bad :
       {"garbage", "01/02/2024 13:00 PM", "01/02/2024 24:00", "13/13/2024 10:00",
        "02/30/2024 10:00", "2024/13/01 10:00", "01/02/2024 10.30",
        "01/02/2024 10:00 EST", "1704103200", "10:00"}) {
    bool rejected = false;
    try {
      (void)import("case_id,activity,timestamp\n1,A,2024-01-01 10:00\n1,B," + bad + "\n");
    } catch (const std::runtime_error& error) {
      rejected = std::string(error.what()).find("cannot be parsed") != std::string::npos;
    }
    assert(rejected);
  }
}

// pandas 3.0.5 read_csv + pm4py 2.7.22 format_dataframe: the case-id column's
// inferred dtype decides the case text (astype("string") of int64, float64,
// bool or object cells) and which NA cells are missing; the frame is then
// sorted by that text. Expected values were captured from the reference.
void csv_case_ids_follow_reference_dtype_inference_and_order() {
  struct Case {
    std::vector<std::string> tokens;
    std::vector<std::optional<std::string>> expected;
  };
  const std::vector<Case> cases = {
      {{"7", "007", "+7"}, {"7", "7", "7"}},
      {{"-0", "1"}, {"0", "1"}},
      {{"1_000", "1"}, {"1_000", "1"}},
      {{"0x10"}, {"0x10"}},
      {{"9223372036854775807"}, {"9223372036854775807"}},
      {{"12345678901234567890", "5"}, {"12345678901234567890", "5"}},
      {{"18446744073709551616"}, {"18446744073709551616"}},
      {{"-9223372036854775809", "5"}, {"-9223372036854775809", "5"}},
      {{"-1", "18446744073709551616"}, {"-1", "18446744073709551616"}},
      {{"7.0", "8"}, {"7.0", "8.0"}},
      {{"1e3", "2"}, {"1000.0", "2.0"}},
      {{"1e16"}, {"1e+16"}},
      {{"1e15"}, {"1000000000000000.0"}},
      {{"0.30000000000000004"}, {"0.3"}},
      {{"0000000000000000000001.5"}, {"0.0"}},
      {{"123456789.123456789"}, {"123456789.12345678"}},
      {{"1e400", "2"}, {"inf", "2.0"}},
      {{"-1e400"}, {"-inf"}},
      {{"1e-400"}, {"0.0"}},
      {{"inf", "5"}, {"inf", "5.0"}},
      {{"-Infinity"}, {"-inf"}},
      {{"iNf"}, {"inf"}},
      {{"-0.0"}, {"-0.0"}},
      {{"1.5e-7"}, {"1.5e-07"}},
      {{"True", "False"}, {"True", "False"}},
      {{"true", "FALSE"}, {"True", "False"}},
      {{"tRuE", "false"}, {"True", "False"}},
      {{"True", ""}, {"True", std::nullopt}},
      {{"TRUE", "1"}, {"TRUE", "1"}},
      {{"1", ""}, {"1.0", std::nullopt}},
      {{"1", "NA"}, {"1.0", std::nullopt}},
      {{"x", ""}, {"x", std::nullopt}},
      {{"1", "x"}, {"1", "x"}},
      {{"", ""}, {std::nullopt, std::nullopt}},
      {{"9007199254740993", ""}, {"9007199254740992.0", std::nullopt}},
      {{"12345678901234567890", ""}, {"12345678901234567890", ""}},
      {{"5", "", "12345678901234567890"}, {"5", "", "12345678901234567890"}},
      {{"12345678901234567890", "-1"}, {"12345678901234567890", "-1"}},
      {{"18446744073709551616", "", "12345678901234567890"}, {"18446744073709551616", std::nullopt, "12345678901234567890"}},
      {{"18446744073709551616", "1.5"}, {"18446744073709551616", "1.5"}},
      {{"18446744073709551616", "1.5", ""}, {"18446744073709551616", "1.5", ""}},
      {{"1.5", "18446744073709551616"}, {"1.5", "1.8446744073709552e+19"}},
      {{"-9223372036854775809", "12345678901234567890", ""}, {"-9223372036854775809", "12345678901234567890", ""}},
      {{"12345678901234567890", "1.5"}, {"1.2345678901234567e+19", "1.5"}},
      {{"12345678901234567890", "", "x"}, {"12345678901234567890", std::nullopt, "x"}},
      {{"99999999999999999999.5", "1"}, {"1.0000000000000002e+20", "1.0"}},
      {{"1e", "2"}, {"1e", "2"}},
      {{"1e+3"}, {"1000.0"}},
      {{"1.", "2.0e0"}, {"1.0", "2.0"}},
      {{"-", "5"}, {"-", "5"}},
      {{"+", "5"}, {"+", "5"}},
      {{"nan", "7"}, {std::nullopt, "7.0"}},
      {{"None", "x"}, {std::nullopt, "x"}},
      {{"#N/A", "3"}, {std::nullopt, "3.0"}},
  };
  for (const auto& item : cases) {
    std::string text = "case_id,activity\n";
    for (std::size_t i = 0; i < item.tokens.size(); ++i)
      text += item.tokens[i] + ",A" + std::to_string(i) + "\n";
    std::istringstream input(text);
    const auto data = minera::import_csv_event_data(input);
    std::map<std::string, std::string> case_of_activity;
    for (const auto& trace : data.log.traces)
      for (const auto& event : trace.events) {
        assert(event.case_id == trace.case_id);
        case_of_activity[event.activity] = trace.case_id;
      }
    for (std::size_t i = 0; i < item.tokens.size(); ++i) {
      const auto found = case_of_activity.find("A" + std::to_string(i));
      if (!item.expected[i]) {
        assert(found == case_of_activity.end());
      } else {
        assert(found != case_of_activity.end());
        assert(found->second == *item.expected[i]);
      }
    }
    // The flat table carries the same case text in the case-id cells.
    for (const auto& row : data.table.rows)
      assert(case_of_activity.at(row[1]->value) == row[0]->value);
  }
  {
    // Cases follow the sorted string ids, events their timestamps.
    std::istringstream input(
        "case_id,activity,timestamp\n"
        "c2,A,2024-01-01 10:00\nc10,B,2024-01-01 09:00\n"
        "c1,C,2024-01-01 11:00\nc2,D,2024-01-01 08:00\n");
    const auto log = minera::import_csv_event_log(input);
    assert(log.traces.size() == 3);
    assert(log.traces[0].case_id == "c1");
    assert(log.traces[1].case_id == "c10");
    assert(log.traces[2].case_id == "c2");
    assert(log.traces[2].events[0].activity == "D");
    // Integer ids sort as their strings ("10" < "7" < "9"); "007" and "7"
    // are one int64 case.
    std::istringstream numeric("case_id,activity\n9,A\n10,B\n007,C\n7,D\n");
    const auto ids = minera::import_csv_event_log(numeric);
    assert(ids.traces.size() == 3);
    assert(ids.traces[0].case_id == "10");
    assert(ids.traces[1].case_id == "7");
    assert(ids.traces[1].events.size() == 2);
    assert(ids.traces[2].case_id == "9");
  }
  {
    // Stream readers keep literal ids in file order.
    minera::CsvImportOptions options;
    options.keep_na_first_class_values = true;
    std::istringstream input("case_id,activity\n9,A\n007,B\n7,C\nNA,D\n");
    const auto log = minera::import_csv_event_log(input, options);
    assert(log.traces.size() == 4);
    assert(log.traces[0].case_id == "9");
    assert(log.traces[1].case_id == "007");
    assert(log.traces[2].case_id == "7");
    assert(log.traces[3].case_id == "NA");
  }
}

// The activity column is typed like the case ids (format_dataframe converts
// it with astype("string")); case attributes come from the case's first row
// by timestamp and row; lines of only spaces/tabs are skipped; relation keys
// joining a CSV log are typed the same way. Expected values were captured
// from pandas 3.0.5 + pm4py 2.7.22.
void csv_import_types_activities_case_attributes_and_relations_like_reference() {
  const auto activities = [](const std::string& text) {
    std::istringstream input(text);
    std::vector<std::pair<std::string, std::string>> out;
    for (const auto& trace : minera::import_csv_event_log(input).traces)
      for (const auto& event : trace.events) out.emplace_back(trace.case_id, event.activity);
    return out;
  };
  using Pairs = std::vector<std::pair<std::string, std::string>>;
  // "010" and "10" are one int64 activity "10".
  assert((activities("case_id,activity,timestamp\nA,010,2024-01-01 10:00\n"
                     "A,20,2024-01-01 11:00\nB,10,2024-01-01 09:00\n") ==
          Pairs{{"A", "10"}, {"A", "20"}, {"B", "10"}}));
  // An NA activity makes the column float and drops its row.
  assert((activities("case_id,activity,timestamp\nA,01,2024-01-01 10:00\n"
                     "A,2,2024-01-01 11:00\nB,,2024-01-01 09:00\n") ==
          Pairs{{"A", "1.0"}, {"A", "2.0"}}));
  // An NA case row still takes part in the activity column's typing.
  assert((activities("case_id,activity,timestamp\nA,1,2024-01-01 10:00\n"
                     "A,,2024-01-01 11:00\nNA,2,2024-01-01 12:00\nB,NA,2024-01-01 09:00\n") ==
          Pairs{{"A", "1.0"}}));
  assert((activities("case_id,activity\nA,true\nA,FALSE\n") ==
          Pairs{{"A", "True"}, {"A", "False"}}));
  assert((activities("case_id,activity\nA,01\nA,2.50\nB,TRUE\n") ==
          Pairs{{"A", "01"}, {"A", "2.50"}, {"B", "TRUE"}}));
  // A column read without NA filtering keeps blank and NA spellings.
  assert((activities("case_id,activity,timestamp\nA,18446744073709551615,2024-01-01 10:00\n"
                     "A,,2024-01-01 11:00\nA,NA,2024-01-01 12:00\nB,5,2024-01-01 09:00\n") ==
          Pairs{{"A", "18446744073709551615"}, {"A", ""}, {"A", "NA"}, {"B", "5"}}));
  {
    // The flat table carries the converted activity text.
    std::istringstream input("case_id,activity\nA,010\nB,10\n");
    const auto data = minera::import_csv_event_data(input);
    assert(data.table.rows[0][1]->value == "10" && data.table.rows[1][1]->value == "10");
    // Stream readers keep literal activities.
    minera::CsvImportOptions options;
    options.keep_na_first_class_values = true;
    std::istringstream stream("case_id,activity\nA,010\nB,NA\n");
    const auto log = minera::import_csv_event_log(stream, options);
    assert(log.traces[0].events[0].activity == "010");
    assert(log.traces[1].events[0].activity == "NA");
  }
  const auto case_attribute = [](const std::string& text, std::size_t trace)
      -> std::optional<std::string> {
    std::istringstream input(text);
    const auto log = minera::import_csv_event_log(input);
    const auto* value = log.traces.at(trace).attribute("x");
    return value ? std::optional<std::string>(*value) : std::nullopt;
  };
  // The earliest row by timestamp supplies the case attribute ...
  assert(case_attribute("case_id,activity,timestamp,case:x\n"
                        "A,a,2024-01-01 10:00,first\nA,b,2024-01-01 09:00,second\n", 0) == "second");
  // ... and a blank or NA cell there leaves it missing.
  assert(!case_attribute("case_id,activity,timestamp,case:x\n"
                         "A,a,2024-01-01 10:00,\nA,b,2024-01-01 11:00,second\n", 0));
  assert(!case_attribute("case_id,activity,timestamp,case:x\n"
                         "B,c,2024-01-01 09:00,NA\nB,d,2024-01-01 10:00,v\n", 0));
  // Ties keep file order; rows without a timestamp count only when no row is timed.
  assert(case_attribute("case_id,activity,timestamp,case:x\n"
                        "A,a,2024-01-01 10:00,first\nA,b,2024-01-01 10:00,second\n", 0) == "first");
  assert(!case_attribute("case_id,activity,timestamp,case:x\n"
                         "A,a,,first\nA,b,2024-01-01 10:00,second\nA,c,2024-01-01 09:00,\n", 0));
  assert(case_attribute("case_id,activity,case:x\nA,a,first\nA,b,second\n", 0) == "first");
  {
    // Lines of only spaces or tabs are blank, before the header too; a line
    // holding the delimiter or other whitespace is a row.
    assert((activities("\n  \ncase_id,activity\n1,a\n   \n\t\n 2 ,b\n \t \n") ==
            Pairs{{"1", "a"}, {"2", "b"}}));
    minera::CsvImportOptions tabs;
    tabs.delimiter = '\t';
    std::istringstream tabbed("case_id\tactivity\n1\ta\n  \n2\tb\n");
    assert(minera::import_csv_event_log(tabbed, tabs).event_count() == 2);
    std::istringstream row("case_id\tactivity\n1\ta\n\t\n2\tb\n");
    bool rejected = false;
    try {
      (void)minera::import_csv_event_log(row, tabs);
    } catch (const std::exception&) {
      rejected = true;  // a row of empty cells (case and activity NA) ...
    }
    // ... is dropped like any row with a missing case id.
    assert(!rejected);
  }
  {
    // Relation keys joining CSV logs follow their typed case-id columns
    // (pandas' merge rules); an XES side (null) keeps its literal keys.
    const auto log_of = [](const char* text) {
      std::istringstream input(text);
      return minera::import_csv_event_log(input);
    };
    const auto ints = log_of("case_id,activity\n7,a\n8,b\n");
    std::vector<minera::CaseRelation> relations{{"007", "+9"}, {"8", "x"}};
    minera::type_case_relations_like_csv_logs(relations, &ints, nullptr);
    assert(relations.size() == 2);
    assert(relations[0].left_case_id == "7" && relations[0].right_case_id == "+9");
    assert(relations[1].left_case_id == "8");
    // An NA cell makes the relation column float64: 7.0 still meets the
    // int64 case 7 by value, and the NA row meets nothing.
    std::vector<minera::CaseRelation> floats{{"7", "2"}, {"NA", "3"}};
    minera::type_case_relations_like_csv_logs(floats, &ints, nullptr);
    assert(floats.size() == 1 && floats[0].left_case_id == "7");
    std::vector<minera::CaseRelation> halves{{"7.0", "2"}, {"7.5", "3"}};
    minera::type_case_relations_like_csv_logs(halves, &ints, nullptr);
    assert(halves.size() == 1 && halves[0].left_case_id == "7");
    // A float64 log meets an int64 key by value, in its own spelling.
    const auto float_log = log_of("case_id,activity\n7.5,a\n7,b\n");
    std::vector<minera::CaseRelation> to_float{{"7", "2"}};
    minera::type_case_relations_like_csv_logs(to_float, &float_log, nullptr);
    assert(to_float.size() == 1 && to_float[0].left_case_id == "7.0");
    // Bool keys meet numbers by value (True == 1); a str never meets a bool.
    const auto bools = log_of("case_id,activity\nTrue,a\nFalse,b\n");
    std::vector<minera::CaseRelation> to_bool{{"1", "2"}, {"0.0", "3"}, {"2", "4"}};
    minera::type_case_relations_like_csv_logs(to_bool, &bools, nullptr);
    assert(to_bool.size() == 2 && to_bool[0].left_case_id == "True" &&
           to_bool[1].left_case_id == "False");
    std::vector<minera::CaseRelation> bool_keys{{"true", "2"}};
    minera::type_case_relations_like_csv_logs(bool_keys, &bools, nullptr);
    assert(bool_keys.size() == 1 && bool_keys[0].left_case_id == "True");
    std::vector<minera::CaseRelation> bool_to_int{{"True", "2"}};
    minera::type_case_relations_like_csv_logs(bool_to_int, &ints, nullptr);
    assert(bool_to_int.empty());  // True == 1 meets no case of 7, 8
    const auto with_one = log_of("case_id,activity\n1,a\n2,b\n");
    std::vector<minera::CaseRelation> bool_to_one{{"True", "2"}};
    minera::type_case_relations_like_csv_logs(bool_to_one, &with_one, nullptr);
    assert(bool_to_one.size() == 1 && bool_to_one[0].left_case_id == "1");
    const auto text = log_of("case_id,activity\nc1,a\n7,b\n");
    std::vector<minera::CaseRelation> bool_text{{"True", "2"}};
    minera::type_case_relations_like_csv_logs(bool_text, &text, nullptr);
    assert(bool_text.empty());
    // A str column cannot be joined with a numeric one.
    std::vector<minera::CaseRelation> numeric_keys{{"7", "2"}};
    bool str_number_rejected = false;
    try {
      minera::type_case_relations_like_csv_logs(numeric_keys, &text, nullptr);
    } catch (const std::invalid_argument&) {
      str_number_rejected = true;
    }
    assert(str_number_rejected);
    // The left side joins first: when no relation meets a left case, the
    // right side (here str against int) is never joined.
    std::vector<minera::CaseRelation> unmatched_left{{"9", "x"}};
    minera::type_case_relations_like_csv_logs(unmatched_left, &ints, &ints);
    assert(unmatched_left.empty());
    std::vector<minera::CaseRelation> matched_left{{"7", "x"}};
    bool right_rejected = false;
    try {
      minera::type_case_relations_like_csv_logs(matched_left, &ints, &ints);
    } catch (const std::invalid_argument&) {
      right_rejected = true;
    }
    assert(right_rejected);
    // Round CX: uploads reach the interleavings through format_dataframe or
    // read_xes, whose case ids are str on both sides: text keys stay
    // literal ("007" never meets the case "7"), numeric keys fail the join
    // (pandas: "You are trying to merge on str and int64 columns"), and the
    // left join's stop applies.
    std::vector<minera::CaseRelation> upload_text{{"7", "c1"}, {"007", "c1"}, {"c1", "7"}};
    bool upload_numeric_rejected = false;
    try {
      minera::type_case_relations_like_logs(upload_text, ints, false, text, false);
    } catch (const std::invalid_argument&) {
      upload_numeric_rejected = true;  // the LEFT column mixes, but reads str
    }
    assert(!upload_numeric_rejected && upload_text.size() == 3);
    std::vector<minera::CaseRelation> upload_numbers{{"7", "x"}, {"8", "y"}};
    upload_numeric_rejected = false;
    try {
      minera::type_case_relations_like_logs(upload_numbers, ints, false, text, false);
    } catch (const std::invalid_argument&) {
      upload_numeric_rejected = true;
    }
    assert(upload_numeric_rejected);
    std::vector<minera::CaseRelation> upload_unmatched{{"c9", "7"}};
    minera::type_case_relations_like_logs(upload_unmatched, text, false, ints, false);
    assert(upload_unmatched.empty());  // no left case met: the right join is not tried

    // A merge: the incoming side joins like the interleavings; the base
    // case ids and the LEFT keys form one column, here float64 (the LEFT
    // column has an NA cell), so both read 7.0 and stay one case.
    std::istringstream table_input(
        "case_id_LEFT,case_id_RIGHT,note\n007,09,01\nNA,5,02\n");
    auto table = minera::parse_case_relations_table_csv(table_input);
    std::istringstream base_input("case_id,activity\n7,a\n");
    std::istringstream incoming_input("case_id,activity\n9,x\n");
    auto base = minera::import_csv_event_data(base_input);
    auto incoming = minera::import_csv_event_data(incoming_input);
    minera::type_csv_case_relation_keys(table, "case_id_LEFT", "case_id_RIGHT",
                                        &base.table, &incoming.table, "case_id");
    assert(base.table.rows[0][0]->value == "7.0");
    assert(table.rows[0][0]->value == "7.0" && table.rows[0][1]->value == "9" &&
           table.rows[0][2]->value == "01");
    assert(table.rows[1][0]->value == "NA" && table.rows[1][1]->value == "5");
    // Bool LEFT keys read 1/0 in an int64 case column.
    std::istringstream bool_table_input("case_id_LEFT,case_id_RIGHT\nTrue,9\n");
    auto bool_table = minera::parse_case_relations_table_csv(bool_table_input);
    std::istringstream base_again("case_id,activity\n7,a\n");
    auto int_base = minera::import_csv_event_data(base_again);
    minera::type_csv_case_relation_keys(bool_table, "case_id_LEFT", "case_id_RIGHT",
                                        &int_base.table, nullptr, "case_id");
    assert(int_base.table.rows[0][0]->value == "7" &&
           bool_table.rows[0][0]->value == "1" && bool_table.rows[0][1]->value == "9");
    // A merge joins the incoming side as pandas' typed merge does: a str
    // case-id column cannot meet a numeric key column.
    std::istringstream text_incoming_input("case_id,activity\nq,x\n");
    auto text_incoming = minera::import_csv_event_data(text_incoming_input);
    std::istringstream numeric_relation_input("case_id_LEFT,case_id_RIGHT\n7,9\n");
    auto numeric_relation = minera::parse_case_relations_table_csv(numeric_relation_input);
    bool rejected = false;
    try {
      minera::type_csv_case_relation_keys(numeric_relation, "case_id_LEFT", "case_id_RIGHT",
                                          nullptr, &text_incoming.table, "case_id");
    } catch (const std::invalid_argument&) {
      rejected = true;
    }
    assert(rejected);
    // An NA incoming key meets no case: it becomes a null cell.
    std::istringstream unmatched_input("case_id_LEFT,case_id_RIGHT\n7,NA\n");
    auto unmatched = minera::parse_case_relations_table_csv(unmatched_input);
    std::istringstream incoming_again("case_id,activity\n9,x\n");
    auto int_incoming = minera::import_csv_event_data(incoming_again);
    minera::type_csv_case_relation_keys(unmatched, "case_id_LEFT", "case_id_RIGHT",
                                        nullptr, &int_incoming.table, "case_id");
    assert(unmatched.rows[0][1]->is_null);
  }
}

// Fuzzed against read_csv + format_dataframe (pandas 3.0.5): only ISO-path
// cells keep nanoseconds (dateutil shapes keep microseconds), offsets run up
// to 23:59, `YYYY-Mon-DD` reads, and a column that a long ISO fraction puts at
// nanosecond resolution cannot hold a date outside 1677-2262.
void csv_timestamps_review_v1_shapes() {
  const auto import = [](const std::string& rows) {
    std::istringstream input("case_id,activity,timestamp\n" + rows);
    return minera::import_csv_event_data(input);
  };
  const auto stamps = [&](const std::string& rows) {
    std::vector<std::string> out;
    for (const auto& trace : import(rows).log.traces)
      for (const auto& event : trace.events) out.push_back(event.timestamp);
    return out;
  };
  const auto unconvertible = [&](const std::string& rows) {
    try { (void)import(rows); }
    catch (const std::runtime_error& error) {
      return std::string(error.what()).find("cannot be parsed") != std::string::npos;
    }
    return false;
  };
  using V = std::vector<std::string>;
  // More than 18 fraction digits leave pandas' ISO path: microseconds only,
  // unless microsecond digits 4-6 are zero; 18 digits keep nanoseconds.
  assert((stamps("1,A,2024-07-16T17:50:56.3650503944960724188\n") ==
          V{"2024-07-16 17:50:56.365050"}));
  assert((stamps("1,A,2024-07-16 17:50:56.3650503944960724188+01:00\n") ==
          V{"2024-07-16 17:50:56.365050+01:00"}));
  assert((stamps("1,A,2024-07-16T17:50:56.123000456496072418801\n") ==
          V{"2024-07-16 17:50:56.123000456"}));
  assert((stamps("1,A,2024-07-16T17:50:56.365050394496072418\n") ==
          V{"2024-07-16 17:50:56.365050394"}));
  // Offset minutes 60-99 add to the hours below 24 hours (dateutil path).
  assert((stamps("1,A,2024-01-01T10:00:00.123456789+0190\n2,B,2024-01-01 10:00:00-0099\n") ==
          V{"2024-01-01 10:00:00.123456+02:30", "2024-01-01 10:00:00-01:39"}));
  assert(unconvertible("1,A,2024-01-01\n1,B,2024-01-01T10:00:00+23:60\n"));
  // Mixed `-`, `/` and white-space date separators read as dateutil does;
  // a mix with `.` stays text.
  assert((stamps("1,A,2024-12/07T10:00:00.123456789\n2,B,2024 3/5 10:00\n"
                 "3,C,25-12/2024\n4,D,07 12-2024\n5,E,0005-06/19\n6,F,0005 06-19\n") ==
          V{"2024-12-07 10:00:00.123456", "2024-03-05 10:00:00", "2024-12-25 00:00:00",
            "2024-07-12 00:00:00", "0005-06-19 00:00:00", "2019-05-06 00:00:00"}));
  // The trailing year after mixed separators: joined after a space, a plain
  // (two-digit) number after another joined separator.
  assert((stamps("1,A,15-04/0001\n2,B,28 07-0057\n3,C,57 7/0001\n4,D,33-01 0011\n") ==
          V{"2001-04-15 00:00:00", "0057-07-28 00:00:00", "0057-07-01 00:00:00",
            "2033-01-11 00:00:00"}));
  // A leading number above 31 before a space is a literal year only when the
  // joined day has more than two digits; otherwise a two-digit year (W1-1).
  assert((stamps("1,A,40 3/15\n2,B,99 05/27 07:17\n3,C,32 1-2\n4,D,57 07/01\n"
                 "5,E,99 12-31\n6,F,57 7/001\n7,G,99 5-0027\n") ==
          V{"2040-03-15 00:00:00", "1999-05-27 07:17:00", "2032-01-02 00:00:00",
            "2057-07-01 00:00:00", "1999-12-31 00:00:00", "0057-07-01 00:00:00",
            "0099-05-27 00:00:00"}));
  // Year first, joined and then another separator: a day of up to four
  // digits with leading zeros (W1-1).
  assert((stamps("1,A,2024-1/0015 10:00\n2,B,2024/01 031\n3,C,0045-01/001\n") ==
          V{"2024-01-15 10:00:00", "2024-01-31 00:00:00", "0045-01-01 00:00:00"}));
  assert(unconvertible("1,A,2024-01-01\n1,B,2024-01/1500\n"));
  // Separated by white space alone, too, in dateutil's order of three numbers.
  assert((stamps("1,A,2023 05 012 10:00\n2,B,0012 05 031\n3,C,0045 05 0012\n4,D,99 05 012\n") ==
          V{"2023-05-12 10:00:00", "2031-12-05 00:00:00", "2045-05-12 00:00:00",
            "1999-05-12 00:00:00"}));
  assert(unconvertible("1,A,2024-01-01\n1,B,2024-12.07 10:00:00\n"));
  // Review X1: long or mixed numeric dates in dateutil's reading (a joined
  // number of more than two digits is the year, a standalone one above 100),
  // fractions of a minute, hour 0 with AM/PM and AM/PM after the offset.
  assert((stamps("1,A,2024-1/00015 10:00\n2,B,02 0007 2031\n3,C,2057 004 22\n"
                 "4,D,07-0016 24\n5,E,0012 01-0015\n6,F,0045 1-0015\n") ==
          V{"2024-01-15 10:00:00", "2031-02-07 00:00:00", "2057-04-22 00:00:00",
            "0024-07-16 00:00:00", "0015-12-01 00:00:00", "0045-01-15 00:00:00"}));
  assert((stamps("1,A,2024-01-05 10:30.5\n2,B,01/05/2024 06:37.9\n3,C,01/05/2024 0:30 PM\n"
                 "4,D,01/05/2024 0 AM\n") ==
          V{"2024-01-05 10:30:30", "2024-01-05 06:37:54", "2024-01-05 12:30:00",
            "2024-01-05 00:00:00"}));
  assert((stamps("1,A,01/05/2024 3:08+05pm\n") == V{"2024-01-05 15:08:00+05:00"}));
  assert((stamps("1,A,2024-01-05 3:08:00 UTC pm\n") == V{"2024-01-05 15:08:00+00:00"}));
  assert(unconvertible("1,A,2024-01-01\n1,B,01/05/2024 04:42.Z\n"));
  assert(unconvertible("1,A,2024-01-01\n1,B,0999 1-0015\n"));
  assert(unconvertible("1,A,2024-01-01\n1,B,01/05/2024 3:08 Zpm\n"));
}

void csv_timestamps_review_y1_shapes() {
  const auto import = [](const std::string& rows) {
    std::istringstream input("case_id,activity,timestamp\n" + rows);
    return minera::import_csv_event_data(input);
  };
  const auto stamp = [&](const std::string& cell) {
    return import("1,A," + cell + "\n").log.traces.at(0).events.at(0).timestamp;
  };
  const auto unconvertible = [&](const std::string& cell) {
    try { (void)import("1,A,2024-01-01\n2,B," + cell + "\n"); }
    catch (const std::runtime_error& error) {
      return std::string(error.what()).find("cannot be parsed") != std::string::npos;
    }
    return false;
  };
  // Y1-1: a fraction of a minute in 28-digit decimal arithmetic.
  assert(stamp("2024-01-05 10:07.01" + std::string(28, '6')) == "2024-01-05 10:07:01");
  assert(stamp("2024-01-05 10:07.01" + std::string(29, '6') + "7") == "2024-01-05 10:07:01");
  assert(stamp("2024-01-05 10:07.983333333333333333333333333333334") == "2024-01-05 10:07:59");
  assert(unconvertible("2024-01-05 10:07." + std::string(29, '9')));
  // Y1-3: basic dates and clocks, a `T` after white space, runs of spaces,
  // one-digit offsets, dotted and repeated AM/PM, an empty `.` fraction.
  assert(stamp("20240105 11:07:52.123456789") == "2024-01-05 11:07:52.123456789");
  assert(stamp("20240105T1107") == "2024-01-05 11:07:00");
  assert(stamp("2024-01-05 110700.5") == "2024-01-05 11:07:00.5");
  assert(stamp("2024-01-05 T13:38:54.123000456") == "2024-01-05 13:38:54.123000456");
  assert(stamp("2057  8 31 10:00") == "2057-08-31 10:00:00");
  assert(stamp("2024-01-05 3:08+5") == "2024-01-05 03:08:00+05:00");
  assert(stamp("2024-01-05 3:08+5:3") == "2024-01-05 03:08:00+05:03");
  assert(stamp("2024-01-05 3:08 p.m.") == "2024-01-05 15:08:00");
  assert(stamp("2024-01-05 3:08 P.m.") == "2024-01-05 15:08:00");
  assert(stamp("2024-01-05 3:08 a") == "2024-01-05 03:08:00");
  assert(stamp("2024-01-05 12:30pm pm") == "2024-01-05 12:30:00");
  assert(stamp("2024-01-05T09:32:02.") == "2024-01-05 09:32:02");
  assert(unconvertible("01 05 2024  1  pm  -12:00"));
  assert(unconvertible("2024-01-05 3:08pm pm"));
  assert(unconvertible("2024-01-05 3:08 P.M."));
  // Round BG: pandas 3.0.5 reads a `,` fraction after a basic date as after
  // YYYY-MM-DD (dateutil, microseconds).
  assert(stamp("\"20240105 11:07:52,5\"") == "2024-01-05 11:07:52.5");
  assert(unconvertible("2024-01-05 3:08+530"));
  assert(unconvertible("2024-01-05 1107.5"));
}

void csv_timestamps_review_z1_shapes() {
  const auto import = [](const std::string& rows) {
    std::istringstream input("case_id,activity,timestamp\n" + rows);
    return minera::import_csv_event_data(input);
  };
  const auto stamp = [&](const std::string& cell) {
    return import("1,A," + cell + "\n").log.traces.at(0).events.at(0).timestamp;
  };
  const auto unconvertible = [&](const std::string& cell) {
    try { (void)import("1,A,2024-01-01\n2,B," + cell + "\n"); }
    catch (const std::runtime_error& error) {
      return std::string(error.what()).find("cannot be parsed") != std::string::npos;
    }
    return false;
  };
  // Z1-1: an empty `.` fraction before a closing `Z` reads only on pandas'
  // ISO path; a blank or a word after it reads on dateutil's too.
  assert(stamp("2024-01-05 09:32:02.Z") == "2024-01-05 09:32:02+00:00");
  assert(stamp("20570906 14:10:24.Z") == "2057-09-06 14:10:24+00:00");
  assert(stamp("2024-01-05 093202.Z") == "2024-01-05 09:32:02+00:00");
  assert(stamp("2024-01-05  09:32:02.Z pm") == "2024-01-05 21:32:02+00:00");
  assert(stamp("2024-01-05  09:32:02. Z") == "2024-01-05 09:32:02+00:00");
  assert(stamp("2024-01-05  09:32:02.UTC") == "2024-01-05 09:32:02+00:00");
  assert(stamp("2024-01-05  09:32:02.+05") == "2024-01-05 09:32:02+05:00");
  assert(stamp("2024-01-05 09:32:02.z pm") == "2024-01-05 21:32:02+00:00");
  for (const auto* cell : {"2024-01-05  09:32:02.Z", "2024-01-05 T09:32:02.Z",
                           "01/05/2024 09:32:02.Z", "2024  1  5 09:32:02.Z",
                           "20240105t09:32:02.Z", "20570906  14:10:24.Z",
                           "2024-01-05  093202.Z", "2024-01-05 09:32:02.z"})
    assert(unconvertible(cell));
  // Z1-5: a lone a/p after an empty `.` fails only at the end or before
  // Z, z, a digit, `:` or `,`; HHMM takes an empty `.`; a closing `Z` after
  // an empty minute fraction fails, a blank or word after it reads.
  assert(stamp("2024-01-05 03:15:34.p +5") == "2024-01-05 15:15:34+05:00");
  assert(stamp("2024-01-05 03:15:34.p Z") == "2024-01-05 15:15:34+00:00");
  assert(stamp("2024-01-05 03:15:34.A Z") == "2024-01-05 03:15:34+00:00");
  assert(stamp("2024-01-05 03:15:34.a m") == "2024-01-05 03:15:34");
  assert(stamp("2024-01-05 03:15:34.p-05") == "2024-01-05 15:15:34-05:00");
  assert(stamp("2024-01-05 03:15.p Z") == "2024-01-05 15:15:00+00:00");
  assert(stamp("2024-01-05 1000.") == "2024-01-05 10:00:00");
  assert(stamp("2024-01-05 1000. pm") == "2024-01-05 22:00:00");
  assert(stamp("2024-01-05 1000.+05") == "2024-01-05 10:00:00+05:00");
  assert(stamp("20240105T1000.") == "2024-01-05 10:00:00");
  assert(stamp("2024-01-05 10:30.Z pm") == "2024-01-05 22:30:00+00:00");
  assert(stamp("2024-01-05 10:30.z pm") == "2024-01-05 22:30:00+00:00");
  for (const auto* cell : {"2024-01-05 03:15:34.p", "2024-01-05 03:15:34.pz",
                           "2024-01-05 03:15:34.p5", "2024-01-05 03:15:34.p:",
                           "2024-01-05 1000.Z", "2024-01-05 1000.p",
                           "2024-01-05 1000.z", "2024-01-05 1000.5",
                           "2024-01-05 10:30.Z", "2024-01-05 10:30.z"})
    assert(unconvertible(cell));
}

// Review AA1-5: dateutil skips `;`, `/`, `'` and `.` between its tokens, so
// such a run at the start or end of a cell, or after the clock and before a
// word or an offset, reads like a blank; runs inside the date or the clock,
// a `.` right after a fraction and cells with a `,` keep the cell text.
void csv_timestamps_review_aa1_skipped_separators() {
  const auto stamp = [](const std::string& cell) {
    std::istringstream input("case_id,activity,timestamp\n1,A," + cell + "\n");
    return minera::import_csv_event_data(input).log.traces.at(0).events.at(0).timestamp;
  };
  for (const auto* cell : {"2024-01-05 03:15:34;", "2024-01-05 03:15:34/",
                           "2024-01-05 03:15:34'", "2024-01-05 03:15:34 ;",
                           "2024-01-05 03:15:34.a/", "2024-01-05 03:15:34;;"})
    assert(stamp(cell) == "2024-01-05 03:15:34");
  assert(stamp("2024-01-05 03:15:34.p;") == "2024-01-05 15:15:34");
  assert(stamp("2024-01-05 03:15:34..pm") == "2024-01-05 15:15:34");
  assert(stamp("2024-01-05 1000./") == "2024-01-05 10:00:00");
  assert(stamp("2024-01-05 1000;pm") == "2024-01-05 22:00:00");
  assert(stamp("2024-01-05 03:15:34Z.") == "2024-01-05 03:15:34+00:00");
  assert(stamp("2024-01-05 03:15 . UTC") == "2024-01-05 03:15:00+00:00");
  assert(stamp("2024-01-05 03:15:34;+05") == "2024-01-05 03:15:34+05:00");
  assert(stamp("; 2024-01-05 03:15") == "2024-01-05 03:15:00");
  assert(stamp("..2024-01-05") == "2024-01-05 00:00:00");
  assert(stamp("2024-01-05/") == "2024-01-05 00:00:00");
  assert(stamp("05.01.2024.") == "2024-05-01 00:00:00");
  // Such a cell is dateutil's: microseconds only.
  assert(stamp("2024-01-05T03:15:34.123456789;") == "2024-01-05 03:15:34.123456");
  // A single row that is no timestamp keeps its text.
  for (const auto* cell : {"2024-01-05 03:15:34.5..", "2024-01-05 03:15:34.5.;",
                           "2024-01-05 03:15:34.p", "2024-01-05;03:15:34"})
    assert(stamp(cell) == cell);
  // An all-numeric cell is read as dateutil reads it (review BE1-4; AA1's
  // declaration of a trailing `-`).
  assert(stamp("01/05/2024-") == "2024-01-05");
  // Runs dateutil does not skip (review AB1-2): pandas rejects these cells.
  for (const auto* cell : {".20240105", "2024 12/31/", "5 12/31/", "Jan.12.34.", "Jan.5.2024.",
                           "2024-01-05 5/am", "01/05/2024 5. pm", "2024-01-05 5 .am",
                           "2024-01-05 5; am", "2024-01-05 3:15:34 am;+05:", "Jan-5.5/",
                           "/Jan/5.5"})
    assert(stamp(cell) == cell);
  // Their neighbours still read.
  assert(stamp("5/Jan 2024") == "2024-01-05 00:00:00");
  assert(stamp("5..Jan 2024") == "2024-01-05 00:00:00");
  assert(stamp("2024-01-05 05/am") == "2024-01-05 05:00:00");
  assert(stamp("2024-01-05 5;am") == "2024-01-05 05:00:00");
  assert(stamp("Jan.12.34;.") == "2034-01-12 00:00:00");
  assert(stamp("2024/01/05/") == "2024-01-05 00:00:00");
  assert(stamp(".2024-01-05") == "2024-01-05 00:00:00");
}

void csv_timestamps_follow_pandas_resolution_and_offsets() {
  const auto import = [](const std::string& rows) {
    std::istringstream input("case_id,activity,timestamp\n" + rows);
    return minera::import_csv_event_data(input);
  };
  const auto stamps = [&](const std::string& rows) {
    std::vector<std::string> out;
    for (const auto& trace : import(rows).log.traces)
      for (const auto& event : trace.events) out.push_back(event.timestamp);
    return out;
  };
  using V = std::vector<std::string>;
  assert((stamps("1,A,2024-01-02 10:00:00.123456789\n1,B,2024-01-02T10:00:01.123456789+02:00\n") ==
          V{"2024-01-02T10:00:01.123456789+02:00", "2024-01-02 10:00:00.123456789"}));
  assert((stamps("1,A,\"2024-01-02 10:00:00,123456789\"\n1,B,2024-01-02t10:00:01.987654321\n"
                 "1,C,2024-01-02 10:00:02.123456789 UTC\n1,D,2024-01-02T10:00:03.1234567z\n"
                 "1,E,01/02/2024 10:00:04.123456789\n1,F,2024-01-02 12:00:05.123456789+02 \n") ==
          V{"2024-01-02 10:00:00.123456", "2024-01-02 10:00:01.987654",
            "2024-01-02 10:00:02.123456+00:00", "2024-01-02 10:00:03.123456+00:00",
            "2024-01-02 10:00:04.123456", "2024-01-02 12:00:05.123456+02:00"}));
  assert((stamps("1,A,2004-Dec-11\n1,B,2004-Dec-12 10:11 PM\n") ==
          V{"2004-12-11 00:00:00", "2004-12-12 22:11:00"}));
  assert((stamps("1,A,2024-01-02T10:00:00+15:00\n1,B,2024-01-02 10:00-14:30\n") ==
          V{"2024-01-01 19:00:00+00:00", "2024-01-03 00:30:00+00:00"}));
  const auto refused = [&](const std::string& rows) {
    try { (void)import(rows); }
    catch (const std::runtime_error& error) {
      return std::string(error.what()).find("nanosecond range") != std::string::npos;
    }
    return false;
  };
  assert(refused("1,A,2024-01-01 10:00:00.1234567\n1,B,3000-01-01\n"));
  assert(refused("1,A,1500-01-01\n,B,2024-01-01 10:00:00.123456000\n"));
  assert(refused("1,A,2262-04-12T00:00:00.1234567+02:00\n"));
  // Microsecond columns hold any year 1 to 9999.
  assert((stamps("1,A,2024-01-01t10:00:00.123456789\n1,B,3000-01-01\n") ==
          V{"2024-01-01 10:00:00.123456", "3000-01-01"}));
  assert((stamps("1,A,2262-04-11 23:47:16.854775807\n1,B,1677-09-21 00:12:43.145224193\n").size() == 2));
  // An hour-only offset before trimmed white space is a dateutil shape on
  // the fallback path too: microseconds, so any year fits.
  assert((stamps("1,A,2024-07-05T05:10:33.6525764 +00 \n1,B,1500-01-01\n") ==
          V{"1500-01-01", "2024-07-05 05:10:33.652576+00:00"}));
  assert((stamps("1,A,\"2024/07/20T13:22:51.0911582-13 \"\n") ==
          V{"2024-07-20 13:22:51.091158-13:00"}));
  // The fraction is the one after the seconds, not a '.' date separator.
  assert(refused("1,A,2024.10.09 06:17:12.186788426\n1,B,1500-01-01\n"));
  assert((stamps("1,A,2024.10.09 06:17:12.186788\n1,B,1500-01-01\n").size() == 2));
  const auto unconvertible = [&](const std::string& rows) {
    try { (void)import(rows); }
    catch (const std::runtime_error& error) {
      return std::string(error.what()).find("cannot be parsed") != std::string::npos;
    }
    return false;
  };
  // Only uppercase UTC and GMT are zone names.
  assert(unconvertible("1,A,2024-01-01\n1,B,2024-07-05 11:46:53 utc\n"));
  assert(unconvertible("1,A,2024-01-01\n1,B,2024-07-05 11:46:53 Gmt\n"));
  assert((stamps("1,A,2024-07-05 11:46:53UTC\n") == V{"2024-07-05 11:46:53+00:00"}));
  // dateutil years: a year joined by '-', '/' or '.' with three or four
  // digits is literal; a space-separated year below 100 is two-digit, and a
  // leading number below 100 before a month name is not a year.
  const auto one = [&](const std::string& cell) { return stamps("1,A,\"" + cell + "\"\n").at(0); };
  assert(one("8 May 0001 11:46:53") == "2001-05-08 11:46:53");
  assert(one("Tue, May 8, 0001 11:46:53") == "2001-05-08 11:46:53");
  assert(one("8-May-0001 11:46:53") == "0001-05-08 11:46:53");
  assert(one("May.8.0001 11:46:53") == "0001-05-08 11:46:53");
  assert(one("8 May 1 11:46:53") == "2001-05-08 11:46:53");
  assert(one("8-May-099 11:46:53") == "0099-05-08 11:46:53");
  assert(one("13 09 099 11:46:53") == "1999-09-13 11:46:53");
  assert(one("13/09/0001 11:46:53") == "0001-09-13 11:46:53");
  assert(one("13 09 0000 11:46:53") == "2000-09-13 11:46:53");
  assert(one("0001 Sep 28") == "2028-09-01 00:00:00");
  assert(one("0040 Sep 28 11:46:53") == "2040-09-28 11:46:53");
  assert(one("40-Sep-28 11:46:53") == "2040-09-28 11:46:53");
  assert(one("0001-Sep-28 11:46:53") == "0001-09-28 11:46:53");
  assert(one("0001 09 28 11:46:53") == "0001-09-28 11:46:53");
  assert(unconvertible("1,A,2024-01-01\n1,B,8-May-0000 11:46:53\n"));
  // A leading short year: three joined digits are literal, a first number
  // that cannot be a day is a two-digit year, and white space separates
  // plain numbers that dateutil orders month-first.
  assert(one("075.08.22") == "0075-08-22 00:00:00");
  assert(one("999-Nov-20") == "0999-11-20 00:00:00");
  assert(one("40-03-03") == "2040-03-03 00:00:00");
  assert(one("075 06 11") == "2075-06-11 00:00:00");
  assert(one("009 08 05") == "2005-09-08 00:00:00");
  assert(one("028 12 19") == "2019-12-28 00:00:00");
  assert(one("075 Apr 4") == "2075-04-04 00:00:00");
  // Space-separated YYYY MM DD is on the ISO path (nanoseconds kept); off it
  // dateutil reads the three numbers.
  assert(one("1999 05 10 08:20:25.322054301") == "1999-05-10 08:20:25.322054301");
  assert(one("0040 09 14T14:41:11 z") == "2040-09-14 14:41:11+00:00");
  assert(one("0001 09 28T11:46:53 z") == "2028-01-09 11:46:53+00:00");
  // A large offset whose UTC instant leaves years 1..9999 keeps the instant
  // at -14:00 or +14:00 when that wall clock fits.
  assert(one("9999-12-31T20:00:00-15:00") == "9999-12-31 21:00:00-14:00");
  assert(one("0001-01-01T03:00:00+15:00") == "0001-01-01 02:00:00+14:00");
  assert(unconvertible("1,A,2024-01-01\n1,B,9999-12-31T23:59:00-23:59\n"));
  // pandas' ISO path also takes a one-digit hour, an hour alone and HH:MM,
  // so a spaced YYYY MM DD with such a clock is read literally.
  assert(one("0001 9 10 09:17") == "0001-09-10 09:17:00");
  assert(one("0047 1 8 19:36") == "0047-01-08 19:36:00");
  assert(one("0047 01 08T19:36") == "0047-01-08 19:36:00");
  assert(one("0047 01 08 19") == "0047-01-08 19:00:00");
  assert(one("0047 1 8 9:36:00") == "0047-01-08 09:36:00");
  assert(one("0088 9 27 01:05 +2300") == "0088-09-26 02:05:00+00:00");
  // ... and keeps the nanoseconds of a one-digit hour, so a cell outside the
  // nanosecond range leaves the column unconverted.
  assert(one("2024-01-01 9:00:00.123456789") == "2024-01-01 09:00:00.123456789");
  assert(refused("1,A,2024-01-01 9:00:00.123456789\n1,B,1500-01-01\n"));
  // A spaced YYYY MM DD that is no ISO date falls back to dateutil's order.
  assert(one("0024 11 31 15:06:18.3895401") == "2031-11-24 15:06:18.389540");
  assert(one("0012 13 05") == "2005-12-13 00:00:00");
  assert(unconvertible("1,A,2024-01-01\n1,B,2024 02 30\n"));
  // Off the ISO path a `.` fraction whose microseconds end in three zeros
  // keeps its nanoseconds (so the column needs nanosecond range); others,
  // and `,` fractions, keep microseconds.
  assert(one("2024-01-01t10:00:00.12300045") == "2024-01-01 10:00:00.12300045");
  assert(one("2024-01-01t10:00:00.1234567") == "2024-01-01 10:00:00.123456");
  assert(one("2024-01-01 10:00:00.123000456 UTC") == "2024-01-01 10:00:00.123000456+00:00");
  assert(one("Jan 1 2024 10:00:00,123000456") == "2024-01-01 10:00:00.123000");
  assert(refused("1,A,2024-01-01t10:00:00.123000000\n1,B,1500-01-01\n"));
  // Year 0 is held on the ISO path only: dateutil rejects it.
  assert(unconvertible("1,A,2024-01-01 10:00:00\n1,B,0000-05-26t17:01:52\n"));
  assert(unconvertible("1,A,2024-01-01 10:00:00\n1,B,\"0000-05-26 17:01:52 +01 \"\n"));
  // A one-digit hour alone is a clock only before AM/PM.
  assert(unconvertible("1,A,2024-01-01\n1,B,2089-05-26 9\n"));
  assert(one("03/26/2089 9 PM") == "2089-03-26 21:00:00");
  // Trailing white space after a spaced YYYY M D alone leaves the ISO path.
  assert(one("0060 3 20 ") == "2060-03-20 00:00:00");
  assert(one("0060 3 20 10:00 ") == "0060-03-20 10:00:00");
  assert(one("0060-03-20 ") == "0060-03-20");
}

// /api/mine-progress names a native-dispatch family by a readable stage name.
void mine_progress_names_native_families() {
  assert(mine_family_stage_name("alpha") == "Alpha miner");
  assert(mine_family_stage_name("source_log_preparation") == "Reading the event log");
  assert(mine_family_stage_name("inductive_conformance") == "Inductive net: conformance");
  assert(mine_family_stage_name("heuristic_decoration") == "Heuristics net: decoration");
  assert(mine_family_stage_name("heuristic_petri_conversion") == "Heuristics miner: Petri net");
  assert(mine_family_stage_name("some_new_family") == "Some new family");
  assert(mine_family_stage_name("_conformance") == " conformance");
}

int main() {
  csv_import_matches_reference_dataframe_flow();
  mine_progress_names_native_families();
  csv_timestamps_follow_pandas_resolution_and_offsets();
  csv_timestamps_review_v1_shapes();
  csv_timestamps_review_y1_shapes();
  csv_timestamps_review_z1_shapes();
  csv_timestamps_review_aa1_skipped_separators();
  csv_header_names_follow_read_csv();
  csv_case_ids_follow_reference_dtype_inference_and_order();
  csv_import_types_activities_case_attributes_and_relations_like_reference();
  exact_mean_matches_python_statistics_goldens();
  exact_stdev_matches_python_statistics_goldens();
  csv_case_aliases_are_opt_in_and_exact_columns_win();
  ilp_json_is_standalone_and_deterministic();
  trace_variant_query_json_is_standalone_and_deterministic();
  pripel_json_is_standalone_and_escapes_diagnostics();
  process_tree_alignment_json_carries_failure_and_moves();
  temporal_profile_discovers_all_pairs_and_stats();
  temporal_profile_json_retains_native_moments_and_unrestricted_labels();
  minimum_self_distance_discovers_distances_and_witnesses();
  minimum_self_distance_supports_custom_activity_and_case_columns();
  minimum_self_distance_json_resolves_ids_and_validates_before_writing();
  minimum_self_distance_json_preserves_null_values();
  temporal_profile_scales_to_many_activities();
  temporal_profile_rejects_or_skips_bad_timestamps_and_checks_deviations();
  temporal_profile_supports_attributes_business_hours_and_validation();
  temporal_profile_business_hours_handle_multiweek_and_before_epoch();
  temporal_profile_validates_profiles_and_zeta_boundary();
  imported_first_class_selectors_reach_temporal_behavioral_adapters();
  imports_csv_and_discovers_directly_follows_graph();
  handles_quoted_csv_fields_and_timestamp_sorting();
  preserves_multiline_csv_fields_and_original_table_order();
  follows_reference_csv_quote_placement();
  follows_reference_csv_row_shapes();
  aggregates_repeated_trace_variants();
  inductive_miner_discovers_sequence();
  inductive_miner_discovers_exclusive_choice();
  inductive_miner_discovers_parallel();
  inductive_miner_discovers_loop();
  inductive_miner_models_optional_skip();
  inductive_miner_models_empty_trace_before_cut();
  inductive_miner_repairs_a_cycle_with_specialized_fallthroughs();
  inductive_miner_infrequent_recovers_a_noisy_sequence();
  inductive_miner_infrequent_leaves_a_clean_log_untouched();
  inductive_miner_infrequent_filters_an_edge_at_the_cutoff();
  inductive_miner_infrequent_terminates_on_a_filtered_exclusive_cut();
  inductive_miner_infrequent_keeps_structure_the_filter_would_destroy();
  inductive_miner_infrequent_drops_a_stray_edge_from_an_end_activity();
  inductive_miner_infrequent_preserves_observed_end_activities();
  inductive_miner_infrequent_uses_total_trace_weight_for_empty_noise();
  inductive_miner_dfg_matches_log_recursion_on_structured_logs();
  inductive_miner_dfg_skips_empty_traces_at_the_root();
  inductive_miner_dfg_ignores_the_infrequent_threshold();
  inductive_miner_accepts_direct_dfg_input();
  petri_net_translates_sequence();
  petri_net_reduces_parallel_routing();
  alpha_miner_discovers_a_sequence();
  alpha_miner_shares_a_place_for_exclusive_choice();
  alpha_miner_keeps_parallel_branches_on_separate_places();
  alpha_miner_classic_drops_short_loop_activities();
  alpha_plus_attaches_a_length_one_loop();
  alpha_plus_discovers_a_length_two_loop();
  alpha_plus_matches_classic_without_short_loops();
  alpha_miner_handles_an_empty_log();
  alpha_miner_accepts_direct_dfg_input();
  json_export_carries_the_petri_net_contract();
  json_export_carries_recursive_powl_contract();
  json_export_carries_log_skeleton_contract();
  json_export_keeps_registered_empty_skeleton_activities();
  json_export_carries_dfg_and_edit_alignment_contract();
  conformance_is_perfect_on_the_discovery_log();
  conformance_is_perfect_for_every_operator();
  conformance_counts_unmodeled_activities();
  conformance_penalizes_a_deviating_trace();
  backwards_replay_supports_legacy_variation();
  backwards_replay_marks_unroutable_and_stops_when_requested();
  backwards_replay_ignores_unknown_and_interrupts_duplicate_labels();
  precision_is_high_for_a_tight_model_and_low_for_a_flower();
  generalization_rewards_a_well_exercised_model();
  simplicity_reflects_routing_density();
  footprints_match_the_discovery_log();
  footprints_flag_a_forbidden_succession();
  footprints_detect_a_too_loose_model();
  pnml_round_trip_preserves_replay_behavior();
  parse_pnml_reads_a_foreign_net();
  parse_pnml_infers_missing_markings();
  parse_pnml_rejects_malformed_nets();
  bpmn_round_trip_preserves_replay_behavior();
  parse_bpmn_reads_a_foreign_model();
  parse_bpmn_keeps_disconnected_tasks();
  parse_bpmn_reads_subprocesses();
  parse_bpmn_reads_interrupting_boundary_events();
  parse_bpmn_supports_inclusive_gateway_blocks();
  parse_bpmn_rejects_unsupported_models();
  decorate_model_counts_firings_and_waits();
  decorate_model_moves_arc_weights();
  decorate_model_skips_deviating_and_untimed_traces();
  decorate_model_fits_parallel_optional_loops();
  decorate_model_skips_activities_outside_the_model();
  decorate_model_treats_missing_custom_timestamps_as_untimed();
  ptml_round_trip_preserves_replay_behavior();
  parse_ptml_reads_a_foreign_tree();
  parse_ptml_rejects_malformed_trees();
  xes_export_round_trips_the_log();
  xes_export_keeps_unparseable_timestamps_verbatim();
  graph_counts_rework_cases();
  eventually_follows_counts_every_later_occurrence();
  eventually_follows_handles_repeated_activities();
  alignment_precision_is_perfect_for_an_exact_model();
  alignment_precision_flags_unused_model_behavior();
  alignment_precision_survives_a_deviating_log();
  playout_generates_perfectly_fitting_logs();
  playout_simulates_an_imported_model();
  extensive_playout_enumerates_the_language();
  performance_spectrum_finds_pattern_occurrences();
  temporal_behavioral_json_validates_and_serializes_batches();
  json_export_carries_the_eventually_follows_contract();
  json_export_carries_the_conformance_contract();
  conformance_handles_an_empty_log();
  alignment_is_perfect_for_every_operator();
  alignment_diagnoses_a_skipped_activity();
  alignment_diagnoses_an_inserted_activity();
  json_export_carries_the_alignment_contract();
  final_marking_reachable_distinguishes_sound_nets();
  final_marking_reachability_keeps_exhausted_apart();
  final_marking_reachability_reduces_block_structured_nets();
  alignment_scores_a_sound_alpha_net();
  alignment_flags_an_unsound_net();
  alignment_prunes_an_unbounded_net_with_dead_growth();
  alignment_flags_an_exhausted_search_on_an_unbounded_net();
  alignment_handles_an_empty_log();
  alignment_treats_an_empty_log_as_perfect_for_every_model();
  replay_degrades_gracefully_on_an_unbounded_silent_net();
  heuristics_net_becomes_a_replayable_workflow_net();
  heuristics_net_stays_replayable_when_it_drops_edges();
  heuristics_net_translates_an_and_split_and_join();
  heuristics_net_keeps_exclusive_branches_exclusive();
  heuristics_net_handles_a_self_loop();
  json_export_preserves_heuristic_double_precision();
  json_export_preserves_heuristic_dfg_metadata_shapes();
  json_export_rejects_non_finite_heuristic_performance_values();
  importer_handles_a_header_only_log();
  importer_strips_a_utf8_bom();
  dfg_handles_single_event_traces();
  importer_rejects_malformed_rows();
  filter_keeps_frequent_variants();
  filter_keeps_only_the_top_variant();
  filter_keeps_variants_covering_a_share_of_cases();
  filter_top_variants_break_count_ties_by_descending_variant();
  filters_keep_empty_traces_like_the_reference();
  filter_time_range_trace_modes_read_endpoints_by_position();
  performance_clamps_backwards_steps_and_keeps_precision();
  performance_edges_follow_reference_arithmetic();
  performance_handles_calendar_extremes();
  decorate_model_handles_distant_years();
  csv_events_order_at_nanoseconds();
  export_variants_include_the_empty_variant();
  filter_supports_variant_percentage_and_endpoint_polarity();
  filter_selects_cases_by_succession();
  filter_matches_trace_patterns();
  filter_matches_exact_admitted_variants();
  filter_cuts_prefixes_and_suffixes();
  parse_activity_pairs_reads_the_arrow_syntax();
  filter_projects_activities();
  filter_applies_length_and_endpoint_constraints();
  filter_rework_keeps_cases_with_a_repeated_activity();
  filter_between_extracts_subtraces();
  filter_between_handles_equal_endpoints_and_rejects_one_sided();
  filter_projects_by_resource();
  filter_time_range_trims_events();
  filter_time_range_selects_whole_traces();
  filter_time_range_bounds_are_inclusive_and_one_sided();
  filter_time_range_rejects_a_malformed_bound();
  filter_case_performance_uses_inclusive_trace_duration();
  filter_case_selection_limits_cases_and_event_counts();
  filter_numeric_attributes_support_event_and_trace_ranges();
  filter_frequency_attribute_variants_support_top_and_relative_occurrence();
  filter_absolute_attribute_occurrence_thresholds();
  filter_prefix_suffix_support_strictness_and_occurrence();
  filter_event_log_follows_dataframe_cells();
  csv_importer_captures_extra_columns_as_attributes();
  csv_na_spellings_in_attribute_cells_are_missing();
  xes_importer_captures_generic_event_attributes();
  xes_export_round_trips_generic_attributes();
  filter_attribute_events_mode_keeps_and_removes();
  filter_attribute_traces_mode_selects_cases();
  filter_attribute_values_require_a_key();
  json_export_carries_event_attributes();
  alignment_summary_tallies_moves_per_activity();
  replay_firing_sequences_walk_fitting_variants();
  decision_mining_supports_a_custom_activity_field();
  decision_mining_recovers_a_numeric_rule();
  decision_mining_uses_prior_event_attributes_only();
  decision_mining_options_bound_tree_and_scope_attributes();
  decision_mining_uses_alignment_for_deviating_traces();
  json_export_carries_the_decisions_contract();
  importers_read_lifecycle_transitions();
  xes_export_round_trips_lifecycle();
  filter_projects_by_lifecycle();
  csv_importer_maps_case_columns_to_case_attributes();
  xes_importer_captures_case_attributes();
  xes_export_round_trips_case_attributes();
  filter_case_attribute_selects_cases();
  filter_case_attribute_values_require_a_key();
  filter_preserves_typed_first_class_projection_context();
  json_export_carries_case_attributes();
  xes_importer_reads_traces_and_events();
  xes_importer_reads_a_file_from_disk();
  xes_importer_variants_ordering_limits_and_projection();
  xes_importer_decodes_entities_and_ignores_nesting();
  xes_importer_preserves_missing_fields_and_rejects_malformed_xml();
  heuristic_miner_keeps_a_clean_sequence();
  heuristic_miner_filters_noisy_reverse_edges();
  heuristic_miner_detects_self_loops();
  heuristic_miner_handles_an_empty_log();
  heuristic_miner_and_threshold_controls_split_semantics();
  heuristic_miner_min_frequency_drops_rare_edges();
  heuristic_miner_connect_all_false_may_leave_gaps();
  transition_system_forward_backward_views();
  transition_system_views_counts_and_data();
  transition_system_empty_and_deterministic();
  transition_system_positional_options_and_invalid_enums();
  json_export_carries_declare_contract();
  json_export_prints_quality_metrics_at_full_precision();
  json_export_carries_footprints_contract();
  json_export_carries_dfg_variants_contract();
  json_export_carries_correlation_mining_contract();
  json_export_carries_evaluation_contract();
  genetic_json_is_standalone_and_deterministic();
  organizational_sna_json_is_standalone_and_deterministic();
  return 0;
}
