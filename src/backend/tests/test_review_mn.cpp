// Round MN: a very large log's repeated cases are read once.
//
// The transition system walks a sequence of activities many cases share the
// first two times it comes and counts it from then on, and the minimum
// self-distances read each distinct sequence once: both give what every case
// read by itself gives. "Find batches" leaves out events that can join no
// other (a resource number that is missing), and an XES document read in
// parts is still read as one when a comment stands anywhere in it.

#include "minera/batches.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/minimum_self_distance.hpp"
#include "minera/transition_system.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <iostream>
#include <map>
#include <random>
#include <sstream>
#include <string>
#include <utility>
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

// `cases` cases drawn from a few sequences of up to six activities. Each
// event also names its case ("own case"): a selector that is no case column,
// so the readers group every trace's events by it and share nothing.
EventLog repeated_cases(std::uint32_t seed, std::size_t cases, std::size_t sequences, bool gaps) {
  std::mt19937 random(seed);
  std::vector<std::vector<int>> drawn(sequences);
  for (auto& sequence : drawn)
    for (std::size_t length = random() % 7; length > 0; --length) sequence.push_back(static_cast<int>(random() % 4));
  EventLog log;
  for (std::size_t c = 0; c < cases; ++c) {
    Trace trace;
    trace.case_id = "c" + std::to_string(c);
    trace.case_id_state = FirstClassAttributeState::kPresent;
    for (const int activity : drawn[random() % sequences]) {
      Event event;
      if (gaps && activity == 3) {
        event.activity_state = FirstClassAttributeState::kNull;
      } else {
        event.activity = std::string(1, static_cast<char>('A' + activity));
        event.activity_state = FirstClassAttributeState::kPresent;
      }
      event.attributes.push_back({"own case", trace.case_id});
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

bool same_state(const TransitionSystemState& a, const TransitionSystemState& b) {
  return a.id == b.id && a.payload == b.payload && a.start_count == b.start_count && a.end_count == b.end_count &&
         a.incoming_occurrences == b.incoming_occurrences && a.outgoing_occurrences == b.outgoing_occurrences &&
         a.in_root == b.in_root && a.name_order == b.name_order && a.incoming == b.incoming && a.outgoing == b.outgoing;
}

void transition_systems_count_every_case() {
  for (std::uint32_t seed = 0; seed < 12; ++seed) {
    const auto log = repeated_cases(seed, 60, 1 + seed % 6, seed % 3 == 2);
    for (const auto view : {TransitionView::kSequence, TransitionView::kSet, TransitionView::kMultiset})
      for (const auto direction : {TransitionDirection::kForward, TransitionDirection::kBackward})
        for (const std::int64_t window : {1, 2, 4})
          for (const bool data : {false, true}) {
            TransitionSystemOptions options;
            options.view = view;
            options.direction = direction;
            options.window = window;
            options.include_data = data;
            auto alone = options;
            alone.case_id_key = "own case";
            const auto shared = discover_transition_system(log, options);
            const auto each = discover_transition_system(log, alone);
            const auto name = "seed " + std::to_string(seed) + ", view " + std::to_string(static_cast<int>(view)) +
                              ", direction " + std::to_string(static_cast<int>(direction)) + ", window " +
                              std::to_string(window) + (data ? ", with the cases" : "");
            bool states = shared.states().size() == each.states().size();
            for (std::size_t i = 0; states && i < shared.states().size(); ++i)
              states = same_state(shared.states()[i], each.states()[i]);
            check(states, "the same states: " + name);
            check(shared.transitions() == each.transitions(), "the same transitions: " + name);
          }
  }
}

void self_distances_read_every_sequence() {
  for (std::uint32_t seed = 0; seed < 40; ++seed) {
    const auto log = repeated_cases(seed, 50, 1 + seed % 9, seed % 4 == 3);
    MinimumSelfDistanceOptions alone;
    alone.case_id_key = "own case";
    check(discover_minimum_self_distances(log) == discover_minimum_self_distances(log, alone),
          "the same self-distances, seed " + std::to_string(seed));
  }
  EventLog missing = repeated_cases(1, 5, 2, false);
  missing.traces.back().events.push_back(Event{});
  MinimumSelfDistanceOptions options;
  options.activity_key = "Nowhere";
  bool refused = false;
  try {
    (void)discover_minimum_self_distances(missing, options);
  } catch (const std::invalid_argument&) {
    refused = true;
  }
  check(refused, "an activity column no event has is refused");
}

// Resources that are numbers, a third of them missing; times a minute apart.
void batches_leave_out_what_joins_nothing() {
  std::ostringstream csv;
  csv << "case:concept:name,concept:name,time:timestamp,org:resource\n";
  for (int c = 0; c < 90; ++c)
    for (int e = 0; e < 3; ++e) {
      const int minute = (c * 7 + e) % 60;
      csv << 'F' << c << ',' << "ABC"[e] << ",2024-02-0" << 1 + c / 30 << " 1" << e << ':' << (minute < 10 ? "0" : "")
          << minute << ":00,";
      if ((c + e) % 3) csv << 500 + c % 4;
      csv << '\n';
    }
  std::istringstream input(csv.str());
  CsvImportOptions import;
  import.case_id_column = "case:concept:name";
  import.activity_column = "concept:name";
  import.timestamp_column = "time:timestamp";
  import.resource_column = "org:resource";
  const auto log = import_csv_event_log(input, import);
  for (const bool ordered : {false, true}) {
    // The batches of two or more events, by activity and resource.
    const auto pairs = [&](std::size_t minimum) {
      BatchDiscoveryOptions options;
      options.time_ordered = ordered;
      options.min_batch_size = minimum;
      std::map<std::pair<std::string, std::string>, std::vector<std::vector<std::pair<std::size_t, std::size_t>>>> found;
      std::size_t lone = 0;
      for (const auto& group : discover_batches(log, options).groups)
        for (const auto& batch : group.batches) {
          if (batch.events.size() < 2) {
            ++lone;
            continue;
          }
          auto& kept = found[{group.activity, group.resource}].emplace_back();
          for (const auto& event : batch.events) kept.emplace_back(event.trace_index, event.event_index);
        }
      return std::make_pair(found, lone);
    };
    const auto [two, none] = pairs(2);
    const auto [one, lone] = pairs(1);
    check(!two.empty() && two == one, std::string("the same batches") + (ordered ? " in time order" : ""));
    check(none == 0, "no batch of one event is listed");
    check(lone >= 90, "asked for, an event without a resource is a batch of its own");
  }
}

void a_comment_anywhere_keeps_the_document_whole() {
  // 17 MB, looked through in four parts: a comment holding a trace stands at
  // the first part's edge, then one byte before it.
  const std::string head = "<?xml version=\"1.0\"?>\n<log xes.version=\"1.0\">\n";
  const std::string comment = "<!-- <trace><string key=\"concept:name\" value=\"no\"/></trace> -->";
  const std::string event =
      "<event><string key=\"concept:name\" value=\"A\"/><date key=\"time:timestamp\" "
      "value=\"2024-01-01T00:00:00.000+00:00\"/></event>";
  const std::string note = "<string key=\"note\" value=\"" + std::string(60000, 'x') + "\"/>";
  std::string body;
  std::size_t traces = 0;
  while (body.size() < (std::size_t{17} << 20)) {
    body += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(traces++) + "\"/>" + note + event + "</trace>";
  }
  // Blanks before the comment move its "<" onto the first part's edge.
  const auto at = body.rfind("<trace>", body.size() / 4);
  const auto edge = [&](std::size_t blanks) {
    return (body.size() + blanks + comment.size() + std::string("</log>").size() + 3) / 4;
  };
  for (const std::size_t before : {0, 1}) {
    std::size_t blanks = 0;
    while (at + blanks + before < edge(blanks)) ++blanks;
    check(at + blanks + before == edge(blanks), "the comment starts at the edge");
    auto document = body;
    document.insert(at, std::string(blanks, ' ') + comment);
    std::istringstream input(head + document + "</log>");
    const auto log = import_xes_event_log(input, XesImportOptions{});
    check(log.traces.size() == traces, "a trace in a comment is none: " + std::to_string(log.traces.size()) + " of " +
                                           std::to_string(traces));
  }
}

}  // namespace

int main() {
  transition_systems_count_every_case();
  self_distances_read_every_sequence();
  batches_leave_out_what_joins_nothing();
  a_comment_anywhere_keeps_the_document_whole();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "round MN: repeated cases, batches and parts agree\n";
  return 0;
}
