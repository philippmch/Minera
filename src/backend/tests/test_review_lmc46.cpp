// Round LM-C46: cases kept or left out by a handover of work.
//
// The Resources view lists the handovers of work ("Huber → Kaya", 412) and
// nothing could keep the cases behind one. LogFilterOptions::keep_handovers /
// remove_handovers (the request's keep_handovers_json / remove_handovers_json,
// [from, to] resource pairs) keep only the cases where an event done by the
// first resource is directly followed by one done by the second, or leave
// them out, as discover_resource_network counts handovers: an event without
// a resource breaks the chain. They are judged after the renames and on the
// projected trace, and whole_case_filter tests them on a case as it stands.

#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"
#include "minera/resource_analysis.hpp"

#include <algorithm>
#include <iostream>
#include <map>
#include <stdexcept>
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

// Each step as (activity, resource); an empty resource leaves the event without one.
Trace trace_of(const std::string& id, const std::vector<std::pair<std::string, std::string>>& steps) {
  Trace trace;
  trace.case_id = id;
  int hour = 0;
  for (const auto& [step, resource] : steps) {
    Event event;
    event.case_id = id;
    event.activity = step;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = "2024-03-23T1" + std::to_string(hour++) + ":00:00";
    if (!resource.empty()) {
      event.resource = resource;
      event.resource_state = FirstClassAttributeState::kPresent;
    }
    trace.events.push_back(std::move(event));
  }
  return trace;
}

EventLog sample_log() {
  EventLog log;
  // 1: Huber hands over to Kaya.
  log.traces.push_back(trace_of("1", {{"Anlegen", "Huber"}, {"Prüfen", "Kaya"}, {"Freigeben", "Kaya"}}));
  // 2: Kaya hands over to Huber (the other way round).
  log.traces.push_back(trace_of("2", {{"Anlegen", "Kaya"}, {"Prüfen", "Huber"}}));
  // 3: Huber, then an event without a resource, then Kaya: no handover.
  log.traces.push_back(trace_of("3", {{"Anlegen", "Huber"}, {"Notiz", ""}, {"Prüfen", "Kaya"}}));
  // 4: Huber to Schulz, Anna, then to Kaya.
  log.traces.push_back(trace_of("4", {{"Anlegen", "Huber"}, {"Prüfen", "Schulz, Anna"}, {"Freigeben", "Kaya"}}));
  // 5: Huber keeps the work (Huber to Huber), then Huber to Kaya.
  log.traces.push_back(trace_of("5", {{"Anlegen", "Huber"}, {"Prüfen", "Huber"}, {"Freigeben", "Kaya"}}));
  // 6: one event.
  log.traces.push_back(trace_of("6", {{"Anlegen", "Huber"}}));
  return log;
}

std::vector<std::string> ids(const EventLog& log) {
  std::vector<std::string> out;
  for (const auto& trace : log.traces) out.push_back(trace.case_id);
  return out;
}

using Ids = std::vector<std::string>;
using Pairs = std::vector<std::pair<std::string, std::string>>;

FieldLookup fields(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::string {
    const auto it = values.find(std::string(name));
    return it == values.end() ? std::string{} : it->second;
  };
}

template <typename F>
bool refuses(F&& call) {
  try {
    call();
  } catch (const std::invalid_argument&) {
    return true;
  }
  return false;
}

std::vector<std::string> through(const EventLog& log, const LogFilterOptions& options) {
  const auto test = whole_case_filter(options);
  std::vector<std::string> out;
  if (!test) return {"(no test)"};
  for (const auto& trace : log.traces)
    if (test(trace)) out.push_back(trace.case_id);
  return out;
}

}  // namespace

int main() {
  const auto log = sample_log();

  LogFilterOptions keep;
  keep.keep_handovers = {{"Huber", "Kaya"}};
  check(keep.any(), "a handover is a filter");
  check(ids(filter_event_log(log, keep)) == (Ids{"1", "5"}), "Huber -> Kaya: cases 1 and 5, not 2 (the other way), 3 (a gap), 4 (someone between)");
  const auto kept = filter_event_log(log, keep);
  check(kept.traces[0].events.size() == 3, "the kept case is whole");

  // The handovers the network counts are the ones the filter finds.
  const auto network = discover_resource_network(log);
  for (const auto& handover : network.handovers) {
    const auto& from = network.resources[handover.source];
    const auto& to = network.resources[handover.target];
    LogFilterOptions one;
    one.keep_handovers = {{from, to}};
    std::size_t counted = 0;
    for (const auto& trace : filter_event_log(log, one).traces)
      for (std::size_t i = 0; i + 1 < trace.events.size(); ++i)
        if (trace.events[i].resource == from && trace.events[i + 1].resource == to) ++counted;
    check(counted == handover.count, "every " + from + " -> " + to + " handover is in the kept cases");
  }

  LogFilterOptions remove;
  remove.remove_handovers = {{"Huber", "Kaya"}};
  check(ids(filter_event_log(log, remove)) == (Ids{"2", "3", "4", "6"}), "Huber -> Kaya left out");

  LogFilterOptions both;
  both.keep_handovers = {{"Huber", "Kaya"}, {"Huber", "Schulz, Anna"}};
  check(ids(filter_event_log(log, both)) == (Ids{"1", "4", "5"}), "either of two handovers kept");
  both.remove_handovers = {{"Huber", "Huber"}};
  check(ids(filter_event_log(log, both)) == (Ids{"1", "4"}), "kept, then work a resource kept left out");

  LogFilterOptions self;
  self.keep_handovers = {{"Huber", "Huber"}};
  check(ids(filter_event_log(log, self)) == (Ids{"5"}), "work Huber passed to Huber");

  // After the renames: "huber" named "Huber" hands over as Huber.
  EventLog messy = log;
  messy.traces[1].events[1].resource = "huber";
  LogFilterOptions renamed;
  renamed.rename_resources = {{"huber", "Huber"}};
  renamed.keep_handovers = {{"Kaya", "Huber"}};
  check(ids(filter_event_log(messy, renamed)) == (Ids{"2"}), "the handover on the renamed resource");
  LogFilterOptions unrenamed;
  unrenamed.keep_handovers = {{"Kaya", "Huber"}};
  check(ids(filter_event_log(messy, unrenamed)).empty(), "not without the rename");

  // On the projected trace: with "Notiz" dropped, Huber hands over to Kaya in case 3.
  LogFilterOptions projected;
  projected.remove_activities = {"Notiz"};
  projected.keep_handovers = {{"Huber", "Kaya"}};
  check(ids(filter_event_log(log, projected)) == (Ids{"1", "3", "5"}), "judged once the dropped step is gone");

  // The moving overload answers the same.
  EventLog moved = log;
  check(ids(filter_event_log(std::move(moved), keep)) == (Ids{"1", "5"}), "a moved log");

  // whole_case_filter: the same cases, with case filters beside them.
  check(through(log, keep) == (Ids{"1", "5"}), "the whole-case test keeps the same cases");
  check(through(log, remove) == (Ids{"2", "3", "4", "6"}), "the whole-case test leaves out the same cases");
  LogFilterOptions with_ids = keep;
  with_ids.remove_case_ids = {"5"};
  check(through(log, with_ids) == (Ids{"1"}), "beside a case id left out");
  check(ids(filter_event_log(log, with_ids)) == (Ids{"1"}), "the filter agrees");
  check(through(log, projected) == (Ids{"(no test)"}), "no whole-case test with a step dropped");
  LogFilterOptions refused;
  refused.keep_handovers = {{"", "Kaya"}};
  check(through(log, refused) == (Ids{"(no test)"}), "no whole-case test for a refused handover");
  check(refuses([&] { (void)filter_event_log(log, refused); }), "a handover without its first resource");
  refused.keep_handovers = {{"Huber", ""}};
  check(refuses([&] { (void)filter_event_log(log, refused); }), "a handover without its second resource");

  // The request.
  const auto params = parse_mine_params(fields({{"keep_handovers_json", R"([["Huber","Kaya"],["Schulz, Anna","Kaya"]])"},
                                                {"remove_handovers_json", R"([["Kaya","Kaya"]])"}}));
  check((params.filter.keep_handovers == Pairs{{"Huber", "Kaya"}, {"Schulz, Anna", "Kaya"}}), "the request's kept handovers, commas in names kept");
  check((params.filter.remove_handovers == Pairs{{"Kaya", "Kaya"}}), "the request's left-out handovers");
  check(parse_mine_params(fields({})).filter.keep_handovers.empty(), "no pairs: no handover filter");
  const auto message = [](const std::string& name, const std::string& json) {
    try {
      (void)parse_mine_params(fields({{name, json}}));
    } catch (const std::invalid_argument& error) {
      return std::string(error.what());
    }
    return std::string();
  };
  check(message("keep_handovers_json", R"([["Huber"]])").find("keep_handovers_json: expected a JSON array of [from resource, to resource] pairs") != std::string::npos,
        "one name: " + message("keep_handovers_json", R"([["Huber"]])"));
  check(message("remove_handovers_json", R"([["Huber",""]])").find("remove_handovers_json: a handover needs both resources") != std::string::npos, "an empty name");
  check(message("keep_handovers_json", R"({"a":"b"})").find("keep_handovers_json") != std::string::npos, "an object");
  check(message("keep_handovers_json", R"([["Huber","Kaya"],["Huber","Kaya"]])").empty(), "a pair twice is harmless");

  if (failures) return 1;
  std::cout << "review LM-C46 tests passed\n";
  return 0;
}
