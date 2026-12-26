// Round OM: the time between steps in one answer, decision paths of cases that all differ, networks of tens of
// thousands of people.
#include <algorithm>
#include <cmath>
#include <iostream>
#include <map>
#include <string>
#include <vector>

#include "../decision_replay.hpp"
#include "minera/organizational_sna_everyday.hpp"
#include "minera/step_times.hpp"
#include "minera/timestamp.hpp"

namespace {

int failures = 0;
void check(bool good, const std::string& what) {
  if (good) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

// The same numbers everywhere.
struct Random {
  std::uint32_t state;
  std::uint32_t next(std::uint32_t below) {
    state = state * 1664525u + 1013904223u;
    return (state >> 16) % below;
  }
};

constexpr double kStart = 1704103200;  // 2024-01-01T10:00:00Z

minera::Event event(const std::string& case_id, const std::string& activity, const std::string& timestamp) {
  minera::Event out;
  out.case_id = case_id;
  out.activity = activity;
  out.timestamp = timestamp;
  return out;
}

struct Expected {
  std::vector<double> times;
  std::map<std::size_t, std::vector<double>> by_case;
};
using ExpectedPairs = std::map<std::pair<std::string, std::string>, Expected>;

// Every two steps of every case, one by one.
ExpectedPairs by_definition(const minera::EventLog& log, minera::StepTimeMeasure measure) {
  ExpectedPairs pairs;
  for (std::size_t at = 0; at < log.traces.size(); ++at) {
    std::vector<std::pair<double, std::string>> steps;
    for (const auto& one : log.traces[at].events)
      if (const auto instant = minera::parse_timestamp(one.timestamp); instant && !one.activity.empty()) steps.emplace_back(*instant, one.activity);
    std::stable_sort(steps.begin(), steps.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
    for (std::size_t i = 0; i < steps.size(); ++i)
      for (std::size_t j = i + 1; j < steps.size(); ++j) {
        if (measure == minera::StepTimeMeasure::kNext) {
          // Neither of the two in between.
          bool between = false;
          for (auto k = i + 1; k < j; ++k) between = between || steps[k].second == steps[i].second || steps[k].second == steps[j].second;
          if (between) continue;
        }
        auto& pair = pairs[{steps[i].second, steps[j].second}];
        pair.times.push_back(steps[j].first - steps[i].first);
        pair.by_case[at].push_back(pair.times.back());
      }
  }
  return pairs;
}

bool near(double a, double b) { return std::abs(a - b) <= 1e-6 * std::max(1.0, std::abs(b)); }

void compare(const minera::EventLog& log, minera::StepTimeMeasure measure, double zeta, const std::string& name) {
  const auto expected = by_definition(log, measure);
  std::vector<minera::UnusualStepTime> unusual;
  const auto found = minera::measure_step_times(log, {measure, zeta, {}}, &unusual);
  check(found.cases == log.traces.size(), name + ": cases");
  check(std::is_sorted(found.activities.begin(), found.activities.end()), name + ": steps by name");
  check(found.pairs.size() == expected.size(), name + ": as many pairs");
  if (found.pairs.size() != expected.size()) return;
  std::map<std::pair<std::size_t, std::size_t>, double> listed;
  for (const auto& one : unusual) listed[{one.case_index, one.pair}] = one.seconds;
  check(listed.size() == unusual.size(), name + ": each case and pair once");
  std::size_t place = 0, all_unusual = 0;
  std::vector<char> flagged(log.traces.size(), 0);
  for (const auto& [steps, pair] : expected) {
    const auto& own = found.pairs[place];
    const auto label = name + ": " + steps.first + " to " + steps.second;
    check(found.activities[own.source] == steps.first && found.activities[own.target] == steps.second, label + ": in the order of the names");
    double sum = 0.0, squares = 0.0;
    for (const auto time : pair.times) sum += time;
    const auto count = static_cast<double>(pair.times.size()), mean = sum / count;
    for (const auto time : pair.times) squares += (time - mean) * (time - mean);
    const double deviation = pair.times.size() > 1 ? std::sqrt(squares / (count - 1.0)) : 0.0;
    check(own.count == pair.times.size(), label + ": times");
    check(near(own.mean_seconds, mean), label + ": mean");
    check(near(own.standard_deviation_seconds, deviation), label + ": deviation");
    std::uint64_t longer = 0, shorter = 0;
    double furthest = 0.0;
    if (deviation > 1e-6)
      for (const auto& [at, times] : pair.by_case) {
        double most = 0.0, off = 0.0;
        for (const auto time : times)
          if (std::abs(time - mean) > most + (most == 0.0 ? 0.0 : time > mean ? -1e-6 : 1e-6)) most = std::abs(off = time - mean);
        if (most <= zeta * deviation + 1e-5) continue;
        ++(off > 0.0 ? longer : shorter);
        ++all_unusual;
        flagged[at] = 1;
        furthest = std::max(furthest, most);
        const auto listing = listed.find({at, place});
        check(listing != listed.end() && near(std::abs(listing->second - mean), most), label + ": the unusual time of a case");
      }
    check(own.longer_cases == longer && own.shorter_cases == shorter, label + ": unusual cases, " + std::to_string(own.longer_cases) + " and " + std::to_string(own.shorter_cases) + " instead of " + std::to_string(longer) + " and " + std::to_string(shorter));
    if (longer + shorter) {
      check(near(std::abs(own.furthest_seconds - mean), furthest), label + ": the time furthest off");
      const auto at = pair.by_case.find(own.furthest_case);
      check(at != pair.by_case.end() && std::any_of(at->second.begin(), at->second.end(), [&](double time) { return near(time, own.furthest_seconds); }),
            label + ": the case furthest off");
    }
    ++place;
  }
  check(unusual.size() == all_unusual, name + ": as many unusual times");
  check(found.unusual_cases == static_cast<std::uint64_t>(std::count(flagged.begin(), flagged.end(), 1)), name + ": cases with an unusual time");
}

minera::EventLog random_log(Random& random, std::size_t cases, std::uint32_t longest, std::uint32_t steps) {
  minera::EventLog log;
  for (std::size_t at = 0; at < cases; ++at) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(at);
    double time = kStart + random.next(100'000);
    const auto length = random.next(longest + 1);
    for (std::uint32_t k = 0; k < length; ++k) {
      const auto pause = random.next(40);
      time += pause == 0 ? 500'000 : pause < 4 ? 0 : 60 * pause;
      const auto step = random.next(steps);
      trace.events.push_back(event(trace.case_id, "step " + std::to_string(step), minera::format_timestamp(time)));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void step_times() {
  Random random{7};
  for (int round = 0; round < 40; ++round) {
    const auto log = random_log(random, 1 + random.next(30), 25, 1 + random.next(8));
    for (const auto zeta : {1.0, 3.0})
      for (const auto measure : {minera::StepTimeMeasure::kNext, minera::StepTimeMeasure::kEvery})
        compare(log, measure, zeta, "random log " + std::to_string(round) + (measure == minera::StepTimeMeasure::kNext ? ", next" : ", every"));
  }
  // Large enough for the work to be shared out.
  const auto large = random_log(random, 5'000, 24, 12);
  check(large.event_count() > 40'000, "a log of more than 40,000 events");
  compare(large, minera::StepTimeMeasure::kNext, 3.0, "large log, next");
  compare(large, minera::StepTimeMeasure::kEvery, 3.0, "large log, every");
  // More different steps than a table of every two has room for.
  const auto wide = random_log(random, 300, 24, 3'000);
  compare(wide, minera::StepTimeMeasure::kNext, 3.0, "many steps, next");
  compare(wide, minera::StepTimeMeasure::kEvery, 1.0, "many steps, every");

  // Out of order, without a time, without a step.
  minera::EventLog odd;
  odd.traces.resize(2);
  odd.traces[0].case_id = "a";
  odd.traces[0].events = {event("a", "B", "2024-01-01T11:00:00Z"), event("a", "A", "2024-01-01T10:00:00Z"), event("a", "C", "soon"),
                          event("a", "", "2024-01-01T10:30:00Z")};
  const auto found = minera::measure_step_times(odd);
  check(found.cases == 2 && found.events_left_out == 2 && !found.steps_repeat, "events left out");
  check(found.pairs.size() == 1 && found.activities[found.pairs[0].source] == "A" && found.pairs[0].mean_seconds == 3600.0, "steps in the order of their times");
  check(minera::measure_step_times({}).pairs.empty(), "an empty log");
  odd.traces[1].events = {event("b", "A", "2024-01-01T10:00:00Z"), event("b", "A", "2024-01-01T10:00:00Z")};
  check(minera::measure_step_times(odd).steps_repeat, "a step done twice");
  bool refused = false;
  try {
    (void)minera::measure_step_times(odd, {minera::StepTimeMeasure::kNext, 0.0, {}});
  } catch (const std::invalid_argument&) {
    refused = true;
  }
  check(refused, "no deviations at all are refused");
  bool stopped = false;
  try {
    (void)minera::measure_step_times(large, {minera::StepTimeMeasure::kNext, 3.0, [] { return true; }});
  } catch (const std::exception&) {
    stopped = true;
  }
  check(stopped, "stops when nobody waits for it");
}

// Whether the path runs from the net's source to its sink and does the steps of the case.
bool fits(const minera::PetriNet& net, const minera::detail::DecisionVariantPath& path, const std::vector<std::string>& steps) {
  std::map<std::size_t, int> tokens{{net.source(), 1}};
  std::size_t at = 0;
  for (const auto& move : path.moves) {
    if (move.transition >= net.transitions().size()) return false;
    const auto& transition = net.transitions()[move.transition];
    for (const auto place : transition.inputs)
      if (--tokens[place] < 0) return false;
    for (const auto place : transition.outputs) ++tokens[place];
    if (transition.activity && (at >= steps.size() || net.activities()[*transition.activity] != steps[at++])) return false;
  }
  for (const auto& [place, count] : tokens)
    if (count != (place == net.sink() ? 1 : 0)) return false;
  return at == steps.size();
}

void decision_paths() {
  // Start, then any number of rounds of A, B or nothing with C, then End.
  minera::PetriNet net;
  net.set_activities({"Start", "A", "B", "C", "End"});
  net.set_source(net.add_place());
  net.set_sink(net.add_place());
  const auto choose = net.add_place(), done = net.add_place(), before = net.add_place();
  net.add_transition(0, {net.source()}, {choose});
  net.add_transition(1, {choose}, {done});
  net.add_transition(2, {choose}, {done});
  net.add_transition(std::nullopt, {choose}, {before});
  net.add_transition(3, {before}, {done});
  net.add_transition(std::nullopt, {done}, {choose});
  net.add_transition(4, {done}, {net.sink()});
  Random random{11};
  minera::EventLog log;
  const std::vector<std::string> names = {"A", "B", "C"};
  for (int at = 0; at < 400; ++at) {
    minera::Trace trace;
    trace.case_id = std::to_string(at);
    const auto add = [&](const std::string& name) { trace.events.push_back(event(trace.case_id, name, minera::format_timestamp(kStart + 60.0 * static_cast<double>(trace.events.size())))); };
    add("Start");
    for (auto rounds = 1 + random.next(9); rounds > 0; --rounds) add(names[random.next(3)]);
    const auto wrong = random.next(8);
    if (wrong == 0) add("Unknown");
    if (wrong == 1) add("Start");
    if (wrong != 2) add("End");
    log.traces.push_back(std::move(trace));
  }
  const auto searched = minera::detail::collect_decision_replay_paths(log, net);
  const auto limit = minera::detail::decision_search_events();
  minera::detail::set_decision_search_events(0);
  const auto replayed = minera::detail::collect_decision_replay_paths(log, net);
  minera::detail::set_decision_search_events(limit);
  check(searched.replayed_traces > 200 && searched.aligned_traces > 40, "cases that fit and cases that do not");
  check(searched.replayed_traces == replayed.replayed_traces && searched.aligned_traces == replayed.aligned_traces &&
            searched.alignment_failures == replayed.alignment_failures && searched.variants == replayed.variants && searched.variant_of == replayed.variant_of,
        "the same cases fit by token replay and by search");
  for (std::size_t variant = 0; variant < replayed.variants.size(); ++variant) {
    const auto& one = searched.paths[variant];
    const auto& other = replayed.paths[variant];
    check(one.exact == other.exact && one.available == other.available, "the same variants fit");
    if (other.exact) check(fits(net, other, replayed.variants[variant]), "a path of the token replay goes through the net");
    // The net has one way for each case.
    bool same = one.moves.size() == other.moves.size();
    for (std::size_t move = 0; same && move < one.moves.size(); ++move) same = one.moves[move].transition == other.moves[move].transition;
    if (other.exact) check(same, "the same path");
  }
}

void large_organization() {
  // 12,000 people, each hands a case to the next; the first 300 do so twenty times.
  minera::EventLog log;
  const auto hand_over = [&](int from, int to) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(log.traces.size());
    for (const int who : {from, to}) {
      auto one = event(trace.case_id, who % 2 ? "Check" : "Pay", minera::format_timestamp(kStart + 60.0 * static_cast<double>(trace.events.size())));
      one.resource = "p" + std::to_string(who);
      trace.events.push_back(std::move(one));
    }
    log.traces.push_back(std::move(trace));
  };
  constexpr int kPeople = 12'000, kBusy = 300;
  for (int who = 0; who + 1 < kPeople; ++who)
    for (int times = who < kBusy ? 20 : 1; times > 0; --times) hand_over(who, who + 1);
  for (const auto variant : {minera::OrganizationalSnaVariant::kHandover, minera::OrganizationalSnaVariant::kJointActivities}) {
    minera::OrganizationalSnaOptions options;
    options.variant = variant;
    options.max_edges = 1'000'000;
    const std::string name = variant == minera::OrganizationalSnaVariant::kHandover ? "handovers" : "joint activities";
    try {
      const auto found = minera::discover_organizational_sna_skipping_missing_resources(log, options);
      check(found.resources.size() == options.max_resources, name + " of 12,000 people: the most active ones");
      check(!found.edges.empty(), name + " of 12,000 people: with their ties");
      check(std::all_of(found.resources.begin(), found.resources.end(), [&](const std::string& who) { return std::stoi(who.substr(1)) <= kBusy; }),
            name + " of 12,000 people: those with the most events");
    } catch (const std::exception& error) {
      check(false, name + " of 12,000 people: " + error.what());
    }
  }
}

}  // namespace

int main() {
  step_times();
  decision_paths();
  large_organization();
  if (failures == 0) std::cout << "review om: ok\n";
  return failures == 0 ? 0 : 1;
}
