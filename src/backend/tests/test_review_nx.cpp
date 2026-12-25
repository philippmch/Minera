// Round NX: the Query page on a big log. A query that needs more than the library's 50 million steps says why it was
// stopped, one whose client gave up ends, and a filter's events are told without keeping its rows. And what the miners
// and checks of one request all read of a log is read once: their answers are those they give reading it themselves.

#include "footprints_activity_log.hpp"
#include "log_reads.hpp"
#include "minera/alpha_miner.hpp"
#include "minera/cancellation.hpp"
#include "minera/conformance.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/declare.hpp"
#include "minera/event_log.hpp"
#include "minera/exact_filter_discovery_json.hpp"
#include "minera/footprints.hpp"
#include "minera/heuristic_miner.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/log_query.hpp"
#include "minera/log_skeleton.hpp"
#include "minera/minimum_self_distance.hpp"
#include "minera/model_decoration.hpp"
#include "minera/powl_discovery.hpp"
#include "minera/temporal_profile.hpp"
#include "minera/timestamp.hpp"
#include "minera/transition_system.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <map>
#include <memory>
#include <numeric>
#include <optional>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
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

LogQueryTable small_table(std::size_t cases) {
  EventLog log;
  for (std::size_t c = 0; c < cases; ++c) {
    Trace trace;
    trace.case_id = "C" + std::to_string(c);
    for (std::size_t e = 0; e < 3; ++e) {
      Event event;
      event.activity = e == 0 ? "Open" : e == 1 ? "Check" : c % 2 == 0 ? "Pay" : "Refuse";
      event.timestamp = "2026-10-0" + std::to_string(e + 1) + "T09:00:00Z";
      trace.events.push_back(event);
    }
    log.traces.push_back(trace);
  }
  return log_query_table(log);
}

std::string refusal(const LogQueryTable& table, const std::string& sql, const LogQueryOptions& options) {
  try {
    (void)query_log_sqlite(table, sql, options);
  } catch (const OperationCancelled& error) {
    return std::string("cancelled: ") + error.what();
  } catch (const std::exception& error) {
    return error.what();
  }
  return "";
}

const std::string endless = "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n) SELECT SUM(x) FROM n";

void stopped_queries(const LogQueryTable& table) {
  LogQueryOptions few;
  few.max_vm_steps = 20000;
  const auto said = refusal(table, endless, few);
  check(said.find("stopped after 20000 steps") != std::string::npos, "a query stopped at its bound says so: " + said);

  std::size_t asked = 0;
  LogQueryOptions leaving;
  leaving.max_vm_steps = static_cast<std::size_t>(-1);
  leaving.cancelled = [&] { return ++asked == 3; };
  check(refusal(table, endless, leaving).starts_with("cancelled: "), "a query ends when its client gave up");
  check(asked == 3, "and is asked no more afterwards");

  leaving.cancelled = [] { return false; };
  check(refusal(table, "SELECT COUNT(*) FROM dataframe", leaving).empty(), "a client that stays gets its answer");
}

void selections(const LogQueryTable& table) {
  const std::vector<std::string> filters = {
      "SELECT * FROM dataframe WHERE \"concept:name\" = 'Pay'",
      "SELECT * FROM dataframe ORDER BY \"concept:name\" DESC, __minera_event_index DESC",
      "SELECT a.__minera_event_index FROM dataframe a, dataframe b",
      "SELECT * FROM dataframe WHERE 0",
      "SELECT \"concept:name\" FROM dataframe",
      "SELECT __minera_event_index, __minera_event_index FROM dataframe",
      "SELECT __minera_event_index - 1 AS __minera_event_index FROM dataframe",
      "SELECT 'x' AS __minera_event_index FROM dataframe"};
  for (const auto& sql : filters) {
    LogQueryOptions whole;
    whole.max_rows = 1000000;
    const auto rows = query_log_sqlite(table, sql, whole);
    LogQueryOptions only;
    only.indices_only = true;
    only.max_rows = 1;          // bounds rows that are kept, and none are
    only.max_output_bytes = 64;
    const auto told = query_log_sqlite(table, sql, only);
    check(told.rows.empty() && !told.output_truncated, "no rows are kept: " + sql);
    check(told.can_filter == rows.can_filter, "a filter is a filter either way: " + sql);
    if (rows.can_filter)
      check(told.selected_event_indices == rows.selected_event_indices, "the same events either way: " + sql);
  }
}

// A made log: cases over a few steps, with what `odd` names wrong in some of its rows.
std::string made_csv(std::mt19937& random, std::size_t cases, const std::string& activity_column, const std::string& odd) {
  const std::vector<std::string> steps = {"Open", "Check", "Ask, again", "Pay", "Refuse", "Close"};
  std::string out = "case," + activity_column + ",time,who,note\n";
  for (std::size_t c = 0; c < cases; ++c) {
    const std::size_t length = 1 + random() % 6;
    const std::size_t start = random() % 100000;
    for (std::size_t e = 0; e < length; ++e) {
      const auto step = random() % 5 == 0 ? random() % steps.size() : std::min(e, steps.size() - 1);
      const std::size_t minute = start + e * 60 + random() % 90;  // now and then before the last one
      std::string activity = "\"" + steps[step] + "\"";
      char time[40];
      std::snprintf(time, sizeof time, "2026-%02zu-%02zu %02zu:%02zu:%02zu.%03zu", 1 + minute / 43200 % 12,
                    1 + minute / 1440 % 28, minute / 60 % 24, minute % 60, random() % 60, random() % 1000);
      std::string stamp = time;
      const bool hit = random() % 40 == 0;
      if (odd == "activity" && hit) activity = "";
      if (odd == "time" && hit) stamp = "";
      if (odd == "numbers") activity = std::to_string(step);
      out += "C" + std::to_string(cases - c) + "," + activity + "," + stamp + ",P" + std::to_string(random() % 4) + "," +
             (random() % 3 == 0 ? "x" : "") + "\n";
    }
  }
  return out;
}

EventLog read_csv(const std::string& text, const std::string& activity_column) {
  CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = activity_column;
  options.timestamp_column = "time";
  options.resource_column = "who";
  options.share_cells = true;
  std::istringstream input(text);
  return import_csv_event_data(input, options).log;
}

// What `work` answers, or its error, as text.
template <class Work>
std::string told(const Work& work) {
  std::ostringstream out;
  out.precision(17);
  try {
    work(out);
  } catch (const std::exception& error) {
    out << "error: " << error.what();
  }
  return out.str();
}

void put_pairs(std::ostream& out, const char* name, const std::vector<LogSkeletonPair>& pairs) {
  out << name;
  for (const auto& pair : pairs) out << ' ' << pair.source << '>' << pair.target;
}

std::map<std::string, std::string> answers(const EventLog& log, const std::string& key) {
  std::map<std::string, std::string> all;
  all["profile"] = told([&](auto& out) {
    for (const auto& entry : discover_temporal_profile_as_uploaded(log, {}).entries)
      out << entry.source << '>' << entry.target << ' ' << entry.count << ' ' << entry.mean_seconds << ' '
          << entry.standard_deviation_seconds << '\n';
  });
  DeclareDiscoveryOptions declare;
  declare.activity_key = key;
  DeclareModel rules;
  all["declare"] = told([&](auto& out) {
    rules = discover_declare(log, declare);
    for (const auto& [family, constraints] : rules.rules)
      for (const auto& rule : constraints)
        out << family << ' ' << rule.first << ' ' << rule.second << ' ' << rule.support << ' ' << rule.confidence << '\n';
  });
  all["declare checked"] = told([&](auto& out) {
    DeclareConformanceOptions options;
    options.activity_key = key;
    for (const auto& checked : check_declare_conformance(log, rules, options)) {
      out << checked.dev_fitness << ' ' << checked.no_constr_total << ' ' << checked.no_dev_total;
      for (const auto& deviation : checked.deviations) out << ' ' << deviation.template_name << deviation.first << deviation.second;
      out << '\n';
    }
  });
  LogSkeletonOptions skeleton_options;
  skeleton_options.activity_key = key;
  skeleton_options.noise_threshold = 0.1;
  std::vector<std::size_t> order(log.traces.size());
  std::iota(order.rbegin(), order.rend(), std::size_t{0});
  LogSkeletonModel skeleton;
  for (const bool ordered : {false, true})
    all[ordered ? "skeleton in order" : "skeleton"] = told([&](auto& out) {
      skeleton = ordered ? discover_log_skeleton(log, skeleton_options, order) : discover_log_skeleton(log, skeleton_options);
      put_pairs(out, "equivalence", skeleton.equivalence);
      put_pairs(out, "after", skeleton.always_after);
      put_pairs(out, "before", skeleton.always_before);
      put_pairs(out, "never", skeleton.never_together);
      put_pairs(out, "follows", skeleton.directly_follows);
      for (const auto& [activity, counts] : skeleton.activ_freq) {
        out << ' ' << activity;
        for (const auto count : counts) out << ' ' << count;
      }
    });
  all["skeleton checked"] = told([&](auto& out) {
    for (const auto& checked : check_log_skeleton_conformance(log, skeleton, skeleton_options)) {
      out << checked.dev_fitness << ' ' << checked.no_dev_total;
      for (const auto& deviation : checked.deviations)
        out << ' ' << deviation.constraint << deviation.relation.source << deviation.relation.target << deviation.activity;
      out << '\n';
    }
  });
  all["heuristics"] = told([&](auto& out) { out << serialize_exact_heuristics_net_json(discover_heuristics_net(log)); });
  HeuristicMinerOptions once;
  once.keep_once_per_case = true;
  all["heuristics once"] = told([&](auto& out) { out << serialize_exact_heuristics_net_json(discover_heuristics_net(log, once)); });
  once.decoration = HeuristicNetDecoration::kPerformance;
  all["heuristics waits"] = told([&](auto& out) { out << serialize_exact_heuristics_net_json(discover_heuristics_net(log, once)); });
  all["powl"] = told([&](auto& out) { out << discover_powl(log).serialize(); });
  AlphaMinerOptions alpha;
  alpha.activity_attribute = key;
  const auto put_net = [](auto& out, const PetriNet& net) {
    for (const auto& transition : net.transitions()) {
      out << (transition.activity ? net.activities()[*transition.activity] : std::string("silent"));
      for (const auto place : transition.inputs) out << " <" << place;
      for (const auto place : transition.outputs) out << " >" << place;
      out << '\n';
    }
  };
  all["alpha"] = told([&](auto& out) { put_net(out, discover_petri_net(log, alpha)); });
  all["tree"] = told([&](auto& out) { put_net(out, to_petri_net(discover_process_tree(log))); });
  MinimumSelfDistanceOptions apart;
  apart.activity_key = key;
  all["self distances"] = told([&](auto& out) {
    for (const auto& distance : discover_minimum_self_distances(log, apart)) {
      out << distance.activity << ' ' << distance.distance;
      for (const auto& witness : distance.witnesses) out << ' ' << witness;
      out << '\n';
    }
  });
  TransitionSystemOptions states;
  states.activity_key = key;
  all["transition system"] = told([&](auto& out) {
    const auto system = discover_transition_system(log, states);
    for (const auto& state : system.states()) {
      out << state.id << ' ' << state.start_count << ' ' << state.end_count;
      for (const auto& activity : state.payload) out << ' ' << (activity ? *activity : "none");
      for (const auto& at : state.incoming_occurrences) out << " <" << at.trace_index << '.' << at.event_index;
      for (const auto& at : state.outgoing_occurrences) out << " >" << at.trace_index << '.' << at.event_index;
      out << '\n';
    }
    for (const auto& transition : system.transitions()) out << transition.source << '>' << transition.target << '\n';
  });
  all["paths"] = told([&](auto& out) {
    FootprintsDiscoveryOptions options;
    if (const auto distinct = prepare_distinct_footprints_log(log, options)) {
      for (std::size_t p = 0; p < distinct->counts.size(); ++p) {
        out << distinct->counts[p] << ' ' << distinct->log.traces[p].case_id;
        for (const auto& event : distinct->log.traces[p].events) out << ' ' << event.activity;
        out << '\n';
      }
    }
  });
  // A net some of the cases do not fit.
  EventLog part;
  for (std::size_t t = 0; t < log.traces.size() && t < 6; ++t) part.traces.push_back(log.traces[t]);
  const auto net = [&]() -> std::optional<PetriNet> {
    try {
      return to_petri_net(discover_process_tree(part));
    } catch (const std::exception&) {
      return std::nullopt;
    }
  }();
  if (!net) return all;
  for (const auto& replayed : {std::string("concept:name"), key})
    all["replay by " + replayed] = told([&](auto& out) {
      TokenReplayOptions options;
      options.activity_attribute = replayed;
      const auto result = check_conformance(log, *net, options);
      out << result.fitness << ' ' << result.precision << ' ' << result.generalization << ' ' << result.fitting_traces << ' '
          << result.produced << ' ' << result.consumed << ' ' << result.missing << ' ' << result.remaining << '\n';
      for (const auto& variant : result.variants) {
        out << variant.count << ' ' << variant.fitness;
        for (const auto& activity : variant.activities) out << ' ' << activity;
        out << '\n';
      }
    });
  all["footprints"] = told([&](auto& out) {
    const auto result = check_footprints(log, *net);
    out << result.fitness << ' ' << result.precision;
  });
  for (const auto& decorated : {std::string("concept:name"), key})
    all["decoration by " + decorated] = told([&](auto& out) {
      const auto result = decorate_model(log, *net, decorated);
      out << result.decorated_traces << ' ' << result.trace_count << ' ' << result.message << '\n';
      for (const auto count : result.transition_counts) out << count << ' ';
      for (const auto count : result.place_counts) out << count << ' ';
      for (const auto& wait : result.place_waits)
        out << wait.count << ' ' << wait.total << ' ' << wait.mean << ' ' << wait.median << ' ' << wait.min << ' ' << wait.max << '\n';
    });
  return all;
}

void same_answers(const EventLog& log, const std::string& key, const std::string& what) {
  const auto own = answers(log, key);
  check(!detail::log_reads(log), "nothing is held outside a scope: " + what);
  std::map<std::string, std::string> shared;
  {
    const detail::LogReadsScope scope(log);
    const detail::LogReadsScope inner(log);
    shared = answers(log, key);
  }
  check(!detail::log_reads(log), "nor after it: " + what);
  for (const auto& [name, text] : own)
    check(shared[name] == text, name + " of " + what + "\n  read by itself: " + text.substr(0, 300) +
                                    "\n  read once:      " + shared[name].substr(0, 300));
}

// The reads against the events themselves.
void reads_events(const EventLog& log, const std::string& what) {
  const detail::LogReadsScope scope(log);
  std::vector<std::shared_ptr<const detail::LogReads>> seen(4);
  std::vector<std::thread> threads;
  for (auto& one : seen) threads.emplace_back([&] { one = detail::log_reads(log); });
  for (auto& thread : threads) thread.join();
  check(seen[0] && seen[0] == seen[1] && seen[1] == seen[2] && seen[2] == seen[3], "read once for all threads: " + what);
  const auto& reads = *seen[0];
  std::map<std::vector<std::string>, std::pair<std::size_t, std::uint64_t>> ways;
  std::vector<std::string> met;
  bool right = true;
  std::size_t at = 0;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    right = right && reads.begin(t) == at;
    std::vector<std::string> way;
    for (const auto& event : log.traces[t].events) {
      if (std::find(met.begin(), met.end(), event.activity) == met.end()) met.push_back(event.activity);
      way.push_back(event.activity);
      right = right && reads.names()[reads.steps()[at]] == event.activity;
      const auto instant = parse_timestamp_exact(event.timestamp);
      right = right && reads.instants()[at].timed() == instant.has_value() &&
              (!instant || (reads.instants()[at].seconds == instant->seconds && reads.instants()[at].nanoseconds == instant->nanoseconds));
      ++at;
    }
    right = right && reads.end(t) == at;
    ++ways.try_emplace(way, t, 0).first->second.second;
    const auto& variant = reads.variants()[reads.variant_of()[t]];
    right = right && variant.first_trace == ways.at(way).first;
  }
  check(right, "each event's step and instant, each case's way: " + what);
  check(met == reads.names(), "the steps as they are first met: " + what);
  check(ways.size() == reads.variants().size(), "the ways: " + what);
  for (const auto& [way, first] : ways)
    check(reads.variants()[reads.variant_of()[first.first]].count == first.second, "how often each is taken: " + what);
  for (std::size_t v = 1; v < reads.variants().size(); ++v)
    check(reads.variants()[v - 1].first_trace < reads.variants()[v].first_trace, "the ways as they are first met: " + what);
}

void read_once() {
  std::mt19937 random(26);
  for (const std::string odd : {"", "activity", "time", "numbers"})
    for (const std::string column : {"step", "concept:name", "activity"})
      for (const std::size_t cases : {1U, 12U, 400U}) {
        const auto log = read_csv(made_csv(random, cases, column, odd), column);
        const auto what = std::to_string(cases) + " cases by " + column + (odd.empty() ? "" : " with odd " + odd);
        reads_events(log, what);
        same_answers(log, column, what);
        // Events that are no upload's, a case without any, a step that is null or named by an attribute too.
        auto bare = log;
        bare.dataframe_columns.reset();
        bare.traces.emplace_back().case_id = "none";
        same_answers(bare, column, what + ", bare");
        auto& event = bare.traces[cases / 2].events.front();
        event.activity_state = FirstClassAttributeState::kNull;
        same_answers(bare, column, what + ", a null step");
        event = log.traces[cases / 2].events.front();
        EventAttribute other;
        other.key = "concept:name";
        other.value = "Another";
        event.attributes.push_back(other);
        same_answers(bare, column, what + ", a step named twice");
      }
  // Enough for several threads.
  const auto big = read_csv(made_csv(random, 40000, "step", ""), "step");
  reads_events(big, "a big log");
  same_answers(big, "step", "a big log");
}

}  // namespace

int main() {
  read_once();
  if (sqlite_log_query_available()) {
    const auto table = small_table(20);
    stopped_queries(table);
    selections(table);
  }
  if (failures) return 1;
  std::cout << "round NX checks passed\n";
  return 0;
}
