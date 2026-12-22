// Round LF: (1) with skip_unaligned_variants an alignment that runs out of
// its total time sets aside the variants not aligned by then and reports the
// rest, instead of leaving the whole log uncomputed; (2) profile clustering
// with scale_numeric rescales numeric attribute features to 0..1, so a large
// amount no longer decides the groups on its own.

#include "../packed_alignment_search.hpp"
#include "minera/clustering.hpp"
#include "minera/conformance.hpp"

#include <chrono>
#include <cmath>
#include <iostream>
#include <string>
#include <vector>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// source -> split -> K optional branches ("a_i" or a skip) -> join -> sink,
// with a silent redo around the block: 2^K free markings per position.
PetriNet optional_block(std::size_t branches) {
  PetriNet net;
  std::vector<std::string> names;
  for (std::size_t i = 0; i < branches; ++i) names.push_back("a" + std::to_string(i));
  names.push_back("end");
  net.set_activities(names);
  const auto source = net.add_place();
  const auto start = net.add_place();
  const auto done = net.add_place();
  const auto sink = net.add_place();
  net.set_source(source);
  net.set_sink(sink);
  std::vector<std::size_t> ins, outs;
  for (std::size_t i = 0; i < branches; ++i) {
    ins.push_back(net.add_place());
    outs.push_back(net.add_place());
  }
  net.add_transition(std::nullopt, {source}, {start});
  net.add_transition(std::nullopt, {start}, ins);
  for (std::size_t i = 0; i < branches; ++i) {
    net.add_transition(i, {ins[i]}, {outs[i]});
    net.add_transition(std::nullopt, {ins[i]}, {outs[i]});
  }
  net.add_transition(std::nullopt, outs, {done});
  net.add_transition(std::nullopt, {done}, {start});
  net.add_transition(branches, {done}, {sink});
  return net;
}

EventLog log_of(const std::vector<std::pair<std::vector<std::string>, int>>& traces) {
  EventLog log;
  for (const auto& [labels, count] : traces) {
    for (int k = 0; k < count; ++k) {
      Trace trace;
      trace.case_id = "c" + std::to_string(log.traces.size());
      for (const auto& label : labels) {
        Event event;
        event.activity = label;
        trace.events.push_back(std::move(event));
      }
      log.traces.push_back(std::move(trace));
    }
  }
  return log;
}

// A case of 4,800 events, half of them activities the model lacks. Since
// round MK the packed searches settle it at once, so total_time() turns them
// off: the plain search takes far longer than a 2 s budget; the 40 quick
// variants take 0.06 s.
std::vector<std::string> heavy_case(std::size_t salt) {
  std::vector<std::string> labels;
  for (std::size_t i = 0; i < 2400; ++i) {
    labels.push_back("a" + std::to_string((i * 3 + salt) % 10));
    labels.push_back("zz" + std::to_string((i + salt) % 4));
  }
  return labels;
}

void total_time(std::size_t quick_count) {
  const minera::detail::ScopedPackedAlignmentSearch plain(false);
  const auto net = optional_block(10);
  std::vector<std::pair<std::vector<std::string>, int>> quick;
  for (std::size_t k = 0; k < quick_count; ++k) {
    std::vector<std::string> labels;
    for (std::size_t i = 0; i < 10; ++i)
      if (((k + 1) >> (i % 6)) & 1) labels.push_back("a" + std::to_string(i));
    if (k % 3 == 1) labels.insert(labels.begin() + labels.size() / 2, "zz");
    labels.push_back("end");
    quick.push_back({labels, 2});
  }
  auto all = quick;
  for (std::size_t salt = 0; salt < 3; ++salt) all.push_back({heavy_case(salt), 1});
  const auto log = log_of(all);
  const auto without = log_of(quick);
  const std::string tag = quick_count >= 32 ? "parallel: " : "sequential: ";

  AlignmentOptions options;
  options.max_states = 100000000;
  options.max_total_time_seconds = 2.0;
  {
    const auto start = std::chrono::steady_clock::now();
    const auto result = check_alignment(log, net, options);
    const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    check(!result.computed && result.exhausted && result.time_limit_reached,
          tag + "default: out of total time leaves the log uncomputed");
    check(seconds < 10.0, tag + "default: stops near its budget");
  }
  options.skip_unaligned_variants = true;
  const auto start = std::chrono::steady_clock::now();
  const auto result = check_alignment(log, net, options);
  const double seconds = std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  auto unlimited = options;
  unlimited.max_total_time_seconds = 0.0;
  const auto reference = check_alignment(without, net, unlimited);
  check(seconds < 10.0, tag + "set aside: stops near its budget");
  check(reference.computed, tag + "the quick cases align alone");
  check(result.computed && !result.exhausted, tag + "set aside: the aligned cases are reported");
  check(result.unaligned_variants.size() == 3, tag + "set aside: the three long cases are listed");
  for (const auto& item : result.unaligned_variants)
    check(item.total_time_reached && item.time_limit_reached && item.count == 1,
          tag + "set aside: marked as stopped by the total time");
  check(result.variants.size() == reference.variants.size(), tag + "set aside: every quick variant aligned");
  check(std::abs(result.fitness - reference.fitness) < 1e-12, tag + "set aside: fitness of the aligned cases");
  check(result.fitting_traces == reference.fitting_traces, tag + "set aside: fitting traces");
  check(result.trace_count == reference.trace_count + 3, tag + "set aside: trace_count counts every case");
  check(result.precision_computed && std::abs(result.precision - reference.precision) < 1e-12,
        tag + "set aside: precision of the aligned cases");
  // A cancellation still stops everything.
  auto cancelled = options;
  cancelled.cancelled = [] { return true; };
  check(!check_alignment(log, net, cancelled).computed, tag + "cancelled: nothing is computed");
}

void scaled_numeric_clustering() {
  // Two paths, alternating, with an event amount that rises case by case.
  EventLog log;
  for (int i = 0; i < 8; ++i) {
    Trace trace;
    trace.case_id = std::to_string(i);
    const std::string second = i % 2 ? "C" : "B";
    std::size_t order = 0;
    for (const std::string activity : {std::string("A"), second}) {
      Event event{trace.case_id, activity, "", "", order++,
                  {{"amount", std::to_string(i * 10000) + ".0", AttributeKind::kFloat}}, ""};
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  ProfileClusteringOptions options;
  options.cluster_count = 2;
  options.event_string_attributes = {"concept:name"};
  options.event_numeric_attributes = {"amount"};
  ReferenceProfileClusteringOptions kmeans;
  kmeans.cluster_count = 2;
  const auto raw = reference_profile_clustering_result(log, options, kmeans);
  using Clusters = std::vector<std::vector<std::size_t>>;
  // Raw: one group holds the low amounts, the other the high ones (cases in
  // amount order), whatever their path.
  bool by_amount = raw.clusters.size() == 2;
  for (const auto& members : raw.clusters)
    for (std::size_t k = 1; k < members.size(); ++k)
      if (members[k] != members[k - 1] + 1) by_amount = false;
  check(by_amount,
        "raw amounts split the cases by amount, as the reference does");
  options.scale_numeric = true;
  const auto scaled = reference_profile_clustering_result(log, options, kmeans);
  check(scaled.clusters == Clusters({{0, 2, 4, 6}, {1, 3, 5, 7}}) ||
            scaled.clusters == Clusters({{1, 3, 5, 7}, {0, 2, 4, 6}}),
        "scaled amounts: the cases group by path");
  bool in_range = true;
  for (std::size_t j = 0; j < scaled.feature_names.size(); ++j)
    for (const auto& centre : scaled.centroids)
      if (centre[j] < -1e-12 || centre[j] > 1.0 + 1e-12) in_range = false;
  check(in_range, "scaled: every centroid value lies in 0..1");
  check(scaled.diagnostics.message.find("rescaled") != std::string::npos,
        "scaled: the diagnostics say so");
}

}  // namespace

int main() {
  total_time(4);
  total_time(40);
  scaled_numeric_clustering();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review LF tests passed\n";
  return 0;
}
