// Round NY: anonymizing a big log. A release of activity variants is told by its paths and written out later, one with too
// many paths is refused as soon as that is sure, and PRIPEL matches each way through the log once: the same releases.

#include "minera/anonymization_workbench_json.hpp"
#include "minera/event_log.hpp"
#include "minera/json_export.hpp"
#include "minera/pripel.hpp"
#include "minera/secure_random.hpp"
#include "minera/trace_variant_query.hpp"
#include "minera/trace_variant_query_reference.hpp"

#include <algorithm>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <limits>
#include <random>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace {

using minera::EventLog;

// Cases that go through some of `steps` steps, mostly onwards.
EventLog random_log(std::mt19937& random, std::size_t cases, unsigned steps, unsigned longest) {
  EventLog log;
  for (std::size_t c = 0; c < cases; ++c) {
    minera::Trace trace;
    trace.case_id = "case " + std::to_string(c);
    const auto length = 1 + random() % longest;
    unsigned step = 0;
    for (unsigned i = 0; i < length; ++i) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = "Step " + std::to_string(step);
      event.timestamp = "2024-01-0" + std::to_string(1 + i % 9) + "T08:00:00Z";
      event.resource = "Person " + std::to_string(random() % 7);
      event.input_order = i;
      trace.events.push_back(std::move(event));
      step = (step + random() % 3) % steps;
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void releases_by_paths() {
  std::mt19937 random(7);
  for (int round = 0; round < 60; ++round) {
    const auto log = random_log(random, 1 + random() % 40, 2 + random() % 5, 6);
    minera::TraceVariantQueryOptions options;
    options.variant = round % 3 ? minera::TraceVariantQueryVariant::kSacofa : minera::TraceVariantQueryVariant::kLaplace;
    options.max_prefix_length = random() % 5;
    options.seed = random() % 1000;
    options.max_output_traces = round % 4 ? 100000 : 5;
    const auto whole = minera::anonymize_trace_variant_query(log, options);
    assert(whole.cases.empty());
    options.cases_only = true;
    auto brief = minera::anonymize_trace_variant_query(log, options);
    assert(brief.log.traces.empty() && brief.cases.size() == whole.log.traces.size());
    const auto told = minera::trace_variant_query_json(brief);
    assert(brief.cases.empty() || told.find("\"cases\":{\"ids\":[\"") != std::string::npos);
    brief.log = minera::trace_variant_query_log(brief.frequencies, brief.cases);
    brief.cases = {};
    assert(minera::trace_variant_query_json(brief) == minera::trace_variant_query_json(whole));
  }
}

void too_many_paths() {
  std::mt19937 random(11);
  std::vector<std::vector<std::string>> traces;
  for (const auto& trace : random_log(random, 400, 6, 6).traces) {
    traces.emplace_back();
    for (const auto& event : trace.events) traces.back().push_back(event.activity);
  }
  minera::TraceVariantQueryReferenceOptions options;
  options.k = 5;
  options.seed = 3;
  minera::TraceVariantQueryReferenceStats all, stopped;
  const auto cases = minera::reference_sacofa_trace_variant_query(traces, options, &all);
  std::vector<std::vector<std::string>> paths;
  for (const auto& released : cases) paths.push_back(released.events);
  std::sort(paths.begin(), paths.end());
  const auto different = static_cast<std::size_t>(std::unique(paths.begin(), paths.end()) - paths.begin());
  assert(different > 100);
  // As many as there are may be released, and it is the same release.
  options.most_paths = different;
  const auto same = minera::reference_sacofa_trace_variant_query(traces, options);
  assert(same.size() == cases.size() && same.back().events == cases.back().events);
  // Far fewer: refused before the last level.
  options.most_paths = 3;
  bool refused = false;
  try {
    (void)minera::reference_sacofa_trace_variant_query(traces, options, &stopped);
  } catch (const std::length_error&) {
    refused = true;
  }
  assert(refused && stopped.candidate_count < all.candidate_count);
  // In the words it always had.
  minera::TraceVariantQueryOptions public_options;
  public_options.max_prefix_length = 5;
  public_options.max_output_variants = 3;
  try {
    (void)minera::anonymize_trace_variant_query(random_log(random, 400, 6, 6), public_options);
    assert(false);
  } catch (const std::invalid_argument& error) {
    assert(std::string(error.what()) == "trace variant query: released variants exceed max_output_variants");
  }
}

std::size_t edits(const minera::Trace& a, const minera::Trace& b) {
  std::vector<std::size_t> row(b.events.size() + 1);
  for (std::size_t j = 0; j < row.size(); ++j) row[j] = j;
  for (std::size_t i = 1; i <= a.events.size(); ++i) {
    auto diagonal = row[0];
    row[0] = i;
    for (std::size_t j = 1; j < row.size(); ++j) {
      const auto here = std::min({row[j] + 1, row[j - 1] + 1, diagonal + (a.events[i - 1].activity != b.events[j - 1].activity)});
      diagonal = row[j];
      row[j] = here;
    }
  }
  return row.back();
}

// More cases than are matched all at once: each released case in turn has the nearest one still free.
void matches_by_ways() {
  std::mt19937 random(13);
  for (const std::size_t most : {std::size_t{0}, std::size_t{1}, std::size_t{3}}) {
    const auto source = random_log(random, 1100, 5, 7), query = random_log(random, 1000, 6, 8);
    minera::PripelOptions options;
    options.max_distance = most;
    options.seed = 5;
    const auto result = minera::anonymize_pripel(source, query, options);
    std::vector<char> used(source.traces.size(), 0);
    std::size_t exact = 0, near = 0, none = 0;
    for (const auto& trace : query.traces) {
      std::size_t best = source.traces.size(), distance = most + 1;
      for (std::size_t s = 0; s < source.traces.size(); ++s) {
        if (used[s]) continue;
        const auto own = edits(trace, source.traces[s]);
        if (own < distance) {
          distance = own;
          best = s;
        }
      }
      if (best == source.traces.size()) ++none;
      else {
        used[best] = 1;
        ++(distance ? near : exact);
      }
    }
    assert(exact && none && (most == 0) == (near == 0));
    assert(result.diagnostics.exact_matches == exact && result.diagnostics.nearest_matches == near &&
           result.diagnostics.synthesized_traces == none);
    // The brief answer names every case and its path.
    const auto told = minera::pripel_cases_json(result);
    assert(told.find("\"paths\":[[\"Step 0\"") != std::string::npos && told.find("\"pripel-1000\"") != std::string::npos);
    assert(minera::pripel_json(result).find(minera::projected_trace_json(result.log.traces[17])) != std::string::npos);
  }
}

// The system is asked for many values at once, by each thread for itself: none comes twice.
void secure_values() {
  std::vector<std::vector<std::uint64_t>> drawn(4, std::vector<std::uint64_t>(5000));
  std::vector<std::thread> threads;
  for (auto& own : drawn)
    threads.emplace_back([&own] {
      for (auto& value : own) value = minera::secure_random_u64();
    });
  for (auto& thread : threads) thread.join();
  std::vector<std::uint64_t> all;
  for (const auto& own : drawn) all.insert(all.end(), own.begin(), own.end());
  std::sort(all.begin(), all.end());
  assert(std::adjacent_find(all.begin(), all.end()) == all.end() && all.front() != 0);
}

}  // namespace

int main() {
  secure_values();
  releases_by_paths();
  too_many_paths();
  matches_by_ways();
  std::cout << "review NY tests passed\n";
}
