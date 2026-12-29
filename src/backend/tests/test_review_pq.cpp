// Round PQ: the batches of a log for a page that lists some of them.
//
// - outline_batches finds what discover_batches finds in the order of time, on
//   random tables: those of one case alone left out, and nobody's events
//   counted apart.
// - Its CSV holds every event of its batches, also between two times.
// - A made log written compressed is the document written plain.

#include "minera/batch_outline.hpp"
#include "minera/batches.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/xes_export.hpp"

#include "../gzip_codec.hpp"
#include "../xes_gzip.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <limits>
#include <map>
#include <random>
#include <set>
#include <sstream>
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

std::mt19937 generator(36);
std::size_t below(std::size_t bound) { return static_cast<std::size_t>(generator() % bound); }

std::string two(std::size_t value) { return (value < 10 ? "0" : "") + std::to_string(value); }

// People "p0".."p3", with gaps where `gaps`; steps a few minutes or hours apart.
std::string table_text(bool gaps) {
  std::string text = "case,step,when,who\n";
  const auto cases = 1 + below(40), steps = 1 + below(4), span = below(2) ? std::size_t{3000} : std::size_t{30000};
  for (std::size_t c = 0; c < cases; ++c) {
    auto time = below(span);
    const auto events = 1 + below(6);
    for (std::size_t e = 0; e < events; ++e) {
      const auto wait = below(4);
      time += wait == 0 ? 0 : wait == 1 ? 900 : wait == 2 ? 901 : below(2000);
      const auto step = below(steps), who = below(4);
      const bool nobody = gaps && below(5) == 0;
      text += "c" + std::to_string(c) + "," + std::string(1, static_cast<char>('A' + step)) + ",2024-03-0" + std::to_string(1 + time / 86400) + " " +
              two(time / 3600 % 24) + ":" + two(time / 60 % 60) + ":" + two(time % 60) + "," + (nobody ? "" : "p" + std::to_string(who)) + "\n";
    }
  }
  return text;
}

minera::EventLog table(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "step";
  options.timestamp_column = "when";
  options.resource_column = "who";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options).log;
}

using Events = std::vector<std::pair<std::string, std::int64_t>>;
using Found = std::map<std::pair<std::string, std::string>, std::vector<Events>>;

Found expected(const minera::EventLog& log) {
  minera::BatchDiscoveryOptions options;
  options.time_ordered = true;
  Found found;
  for (const auto& group : minera::discover_batches(log, options).groups) {
    if (group.resource.empty() || group.resource == "nan") continue;
    for (const auto& batch : group.batches) {
      Events events;
      std::set<std::string> cases;
      for (const auto& event : batch.events) {
        events.emplace_back(log.traces[event.trace_index].case_id, std::llround(event.start * 1e6));
        cases.insert(events.back().first);
      }
      if (cases.size() > 1) found[{group.activity, group.resource}].push_back(std::move(events));
    }
  }
  return found;
}

Found outlined(const minera::EventLog& log, const minera::BatchOutline& outline) {
  Found found;
  for (const auto& pair : outline.pairs)
    for (auto at = pair.begin; at < pair.end; ++at) {
      const auto& batch = outline.batches[at];
      Events events;
      std::set<std::string> cases;
      for (auto i = batch.begin; i < batch.end; ++i) {
        events.emplace_back(log.traces[outline.events[i].trace].case_id, outline.events[i].time);
        cases.insert(events.back().first);
      }
      check(cases.size() == batch.cases, "a batch counts its cases");
      found[{outline.names[pair.activity], outline.names[pair.resource]}].push_back(std::move(events));
    }
  return found;
}

std::size_t lines_of(const minera::EventLog& log, const minera::BatchOutline& outline, std::int64_t from, std::int64_t to) {
  std::string text;
  check(minera::write_batches_csv(log, outline, from, to, [&](std::string_view piece) { text += piece; return true; }), "the CSV is written");
  return static_cast<std::size_t>(std::count(text.begin(), text.end(), '\n'));
}

void batches() {
  std::size_t batches = 0, nobodys = 0;
  for (int round = 0; round < 300; ++round) {
    const bool gaps = round % 3 == 0;
    const auto text = table_text(gaps);
    const auto log = table(text);
    const auto outline = minera::outline_batches(log);
    const auto found = outlined(log, outline);
    batches += outline.batches.size();
    nobodys += outline.nobodys;
    // With gaps the old way may refuse the table, and nobody's events do not
    // change what the others did.
    if (!gaps) check(found == expected(log), "the batches of\n" + text);
    const auto all = outline.listed();
    std::size_t events = 0;
    for (const auto& batch : outline.batches) events += batch.end - batch.begin;
    check(all.batches == outline.batches.size() && all.events == events && all.outside == 0, "all are listed");
    for (std::size_t i = 1; i < all.pairs.size(); ++i) check(all.pairs[i - 1].events >= all.pairs[i].events, "the busiest first");
    check(lines_of(log, outline, std::numeric_limits<std::int64_t>::min(), std::numeric_limits<std::int64_t>::max()) == events + 1, "every event in the CSV");
    if (outline.batches.empty()) continue;
    const auto& one = outline.batches[below(outline.batches.size())];
    const auto from = outline.events[one.begin].time, to = outline.events[one.end - 1].time;
    const auto part = outline.listed(from, to);
    check(part.batches >= 1 && part.batches + part.outside == outline.batches.size(), "between two times");
    check(lines_of(log, outline, from, to) == part.events + 1, "the CSV between two times");
  }
  check(batches > 300 && nobodys > 100, "the tables have batches: " + std::to_string(batches) + ", " + std::to_string(nobodys));
}

void made_logs() {
  const auto log = table(table_text(true));
  const auto made = [&](std::size_t t) {
    minera::Trace trace = log.traces[t];
    trace.case_id += "x";
    return trace;
  };
  const minera::XesExportOptions options;
  check(minera::detail::gzip_decompress(minera::detail::serialize_xes_gzip(log, options, 6, made), 100'000'000) == minera::serialize_xes(log, options, made),
        "a made log written compressed");
}

}  // namespace

int main() {
  batches();
  made_logs();
  if (failures) std::cerr << failures << " failures\n";
  return failures ? 1 : 0;
}
