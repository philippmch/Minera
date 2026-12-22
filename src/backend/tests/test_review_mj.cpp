// Round MJ: "Check this model", the ILP model and the batches of big logs.
//
// - The alignment search on packed markings answers what the search it stands
//   in for answers, counters included: random logs against the Inductive,
//   Alpha, Heuristics and POWL nets of other random logs, with steps the net
//   lacks, small state bounds, and a place that outgrows its four bits.
// - The ILP regions of a log with very many distinct prefixes (solved row by
//   row) are places every case fits, each an optimal one of its pair.
// - Batches merged in time order are those of a plain sweep.

#include "../packed_alignment_search.hpp"
#include "minera/alpha_miner.hpp"
#include "minera/batches.hpp"
#include "minera/conformance.hpp"
#include "minera/event_log.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/ilp_reference.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/json_export.hpp"
#include "minera/petri_net.hpp"
#include "minera/powl_conversion.hpp"
#include "minera/powl_discovery.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

using Traces = std::vector<std::vector<std::string>>;

std::string stamp(std::uint32_t seconds) {
  char text[32];
  std::snprintf(text, sizeof text, "2020-01-%02uT%02u:%02u:%02uZ", 1 + seconds / 86400, seconds / 3600 % 24,
                seconds / 60 % 60, seconds % 60);
  return text;
}

minera::EventLog make_log(const Traces& traces) {
  minera::EventLog log;
  for (std::size_t t = 0; t < traces.size(); ++t) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(t);
    for (std::size_t e = 0; e < traces[t].size(); ++e) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = traces[t][e];
      event.timestamp = stamp(static_cast<std::uint32_t>(e * 60));
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// Cases that walk the steps in order, now and then skipping, repeating or
// swapping one.
Traces walks(Lcg& random, std::uint32_t steps, std::uint32_t count, std::uint32_t noise) {
  Traces traces;
  for (std::uint32_t t = 0; t < count; ++t) {
    std::vector<std::string> trace;
    for (std::uint32_t s = 0; s < steps; ++s) {
      const auto roll = random.next(noise);
      if (roll == 0) continue;
      trace.push_back("s" + std::to_string(roll == 1 ? random.next(steps) : s));
      if (roll == 2) trace.push_back("s" + std::to_string(s));
      if (roll == 3 && s >= 2) s -= 2;
    }
    traces.push_back(std::move(trace));
  }
  return traces;
}

std::string aligned(const minera::EventLog& log, const minera::PetriNet& net, const minera::AlignmentOptions& options,
                    bool packed) {
  const minera::detail::ScopedPackedAlignmentSearch scope(packed);
  return minera::alignment_json(minera::check_alignment(log, net, options),
                                minera::discover_directly_follows_graph(log), 17);
}

void packed_alignments_are_the_same() {
  Lcg random{20261222};
  std::size_t deviating = 0;
  for (int round = 0; round < 40; ++round) {
    const auto steps = 3 + random.next(6);
    const auto model_noise = 6 + random.next(20);
    const auto model = make_log(walks(random, steps, 12, model_noise));
    const auto log_noise = 4 + random.next(8);
    // One step more than the model knows, in some rounds.
    const auto extra = random.next(3) == 0 ? 1u : 0u;
    const auto log = make_log(walks(random, steps + extra, 14, log_noise));
    std::vector<std::pair<std::string, minera::PetriNet>> nets;
    nets.emplace_back("inductive", minera::to_petri_net(minera::discover_process_tree(model)));
    nets.emplace_back("alpha", minera::discover_petri_net(model));
    nets.emplace_back("heuristics", minera::to_petri_net(minera::discover_heuristics_net(model)));
    nets.emplace_back("powl", minera::to_petri_net(minera::discover_powl(model)));
    for (const auto bound : {std::size_t{40}, std::size_t{3000}}) {
      minera::AlignmentOptions options;
      options.max_states = bound;
      options.skip_unaligned_variants = true;
      for (const auto& [name, net] : nets) {
        const auto fast = aligned(log, net, options, true);
        check(fast == aligned(log, net, options, false),
              name + " alignments, round " + std::to_string(round) + ", bound " + std::to_string(bound));
        deviating += fast.find("\"type\": \"log\"") != std::string::npos;
      }
    }
  }
  check(deviating > 40, "deviating cases among them: " + std::to_string(deviating));

  // Every "a" leaves a token behind: past fifteen the packed search gives
  // up, and the answer stays the same.
  minera::PetriNet net;
  net.set_activities({"a", "b"});
  net.set_source(net.add_place());
  net.set_sink(net.add_place());
  const auto left = net.add_place();
  net.add_transition(0, {net.source()}, {net.source(), left});
  net.add_transition(1, {net.source()}, {net.sink()});
  net.add_transition(std::nullopt, {left, net.sink()}, {net.sink()});
  Traces many;
  for (const std::size_t count : {2, 14, 15, 16, 17, 40}) {
    many.emplace_back(count, "a");
    many.back().push_back("b");
  }
  const auto log = make_log(many);
  const auto fast = aligned(log, net, {}, true);
  check(fast == aligned(log, net, {}, false), "alignments of a place with many tokens");
  check(minera::check_alignment(log, net).fitting_traces == many.size(), "every case of it fits");
}

void ilp_regions_of_many_prefixes() {
  Lcg random{7};
  // About 10,000 distinct prefixes over 22 steps: past the size from which
  // the regions are solved row by row.
  const auto traces = walks(random, 22, 620, 9);
  std::set<std::vector<std::string>> prefixes;
  for (const auto& trace : traces)
    for (std::size_t n = 1; n <= trace.size(); ++n) prefixes.emplace(trace.begin(), trace.begin() + static_cast<std::ptrdiff_t>(n));
  check(prefixes.size() > 9500, "distinct prefixes: " + std::to_string(prefixes.size()));
  const auto net = minera::reference_ilp_net(traces);
  const auto pairs = minera::reference_ilp_causal_pairs(traces);
  check(net.places.size() > 2 && !pairs.empty(), "places found: " + std::to_string(net.places.size()));
  std::size_t optimal_checked = 0;
  for (const auto& place : net.places) {
    if (place.name == "source" || place.name == "sink") continue;
    std::map<std::string, int> change;
    for (const auto& name : place.inputs) ++change[name];
    const auto taken = [&](const std::string& name) {
      return std::find(place.outputs.begin(), place.outputs.end(), name) != place.outputs.end();
    };
    bool fits = true;
    for (const auto& trace : traces) {
      int tokens = 0;
      std::vector<std::string> wrapped{"▶"};
      wrapped.insert(wrapped.end(), trace.begin(), trace.end());
      wrapped.push_back("■");
      for (const auto& step : wrapped) {
        if (taken(step)) --tokens;
        if (tokens < 0) fits = false;
        if (const auto at = change.find(step); at != change.end()) tokens += at->second;
      }
      if (tokens != 0) fits = false;
    }
    check(fits, "every case fits place " + place.name);
    if (optimal_checked == 2) continue;
    ++optimal_checked;
    bool optimal = false;
    for (const auto& pair : pairs) {
      if (std::find(place.inputs.begin(), place.inputs.end(), pair.first) == place.inputs.end() || !taken(pair.second))
        continue;
      if (minera::reference_ilp_rounding_is_optimal(traces, {}, pair, place.inputs, place.outputs)) {
        optimal = true;
        break;
      }
    }
    check(optimal, "place " + place.name + " is an optimal region of one of its pairs");
  }
  check(optimal_checked == 2, "optimal places checked");
}

void batches_in_time_order() {
  Lcg random{99};
  for (int round = 0; round < 60; ++round) {
    minera::EventLog log;
    // start, end, case, trace, event: what a plain sweep sorts by.
    using Item = std::tuple<double, double, std::string, std::size_t, std::size_t>;
    std::map<std::pair<std::string, std::string>, std::vector<Item>> groups;
    const auto cases = 5 + random.next(30);
    const auto span = 600 + random.next(40000);
    for (std::uint32_t t = 0; t < cases; ++t) {
      minera::Trace trace;
      trace.case_id = "c" + std::to_string(t);
      const auto events = 1 + random.next(6);
      for (std::uint32_t e = 0; e < events; ++e) {
        minera::Event event;
        event.case_id = trace.case_id;
        event.activity = "s" + std::to_string(random.next(2));
        event.resource = "r" + std::to_string(random.next(2));
        const auto begin = random.next(span) / 60 * 60;
        const auto end = begin + (random.next(3) ? 0 : random.next(4000));
        event.timestamp = stamp(end);
        event.attributes.push_back(minera::EventAttribute{"begin", stamp(begin), minera::AttributeKind::kString});
        groups[{event.activity, event.resource}].emplace_back(1577836800.0 + begin, 1577836800.0 + end, trace.case_id, t, e);
        trace.events.push_back(std::move(event));
      }
      log.traces.push_back(std::move(trace));
    }
    minera::BatchDiscoveryOptions options;
    options.time_ordered = true;
    options.start_timestamp_attribute = "begin";
    options.min_batch_size = 2;
    const auto found = minera::BatchLogDiscovery::apply(log, options);
    // Bounds, and the distinct (start, end, case) of each batch.
    using Batch = std::tuple<double, double, std::set<std::tuple<double, double, std::string>>>;
    std::map<std::pair<std::string, std::string>, std::vector<Batch>> expected, got;
    for (auto& [key, items] : groups) {
      std::sort(items.begin(), items.end());
      std::vector<Batch> batches;
      for (const auto& [start, end, id, t, e] : items) {
        if (batches.empty() || start - std::get<1>(batches.back()) > options.merge_distance_seconds)
          batches.push_back({start, end, {}});
        auto& last = batches.back();
        std::get<1>(last) = std::max(std::get<1>(last), end);
        std::get<2>(last).emplace(start, end, id);
      }
      for (auto& batch : batches)
        if (std::get<2>(batch).size() >= 2) expected[key].push_back(std::move(batch));
    }
    for (const auto& group : found.groups)
      for (const auto& batch : group.batches) {
        Batch one{batch.start, batch.complete, {}};
        for (const auto& event : batch.events) std::get<2>(one).emplace(event.start, event.complete, event.case_id);
        check(std::get<2>(one).size() == batch.events.size(), "no event twice in a batch");
        got[{group.activity, group.resource}].push_back(std::move(one));
      }
    check(got == expected, "batches in time order, round " + std::to_string(round));
  }
}

}  // namespace

int main() {
  packed_alignments_are_the_same();
  ilp_regions_of_many_prefixes();
  batches_in_time_order();
  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MJ checks passed\n";
  return 0;
}
