// Round LM-C56: the cases started (or ended) in a time frame.
//
// The time frame kept events in it, cases fully inside it or cases touching
// it. An analyst's first cut of a ticket or order log is a cohort: the tickets
// opened in February, however long they ran ("Started: 2025-02" in the Event
// log's search, a month picked on Work over time). traces_starting keeps the
// cases whose earliest instant lies in the range, traces_completing those
// whose latest does (pm4py's filter_traces_starting_in_timeframe and
// filter_traces_completing_in_timeframe), both bounds inclusive; a time frame
// read on whole cases is also a test of whole_case_filter now.
//
// The time from one step to another ("Triage to Resolved over 2 days", a band
// of it kept in Timing, the search's "Triage → Resolved > 2d") went by case
// id. LogFilterOptions::step_span (step_span_from / _to / _min / _max / _mode
// / _business_hour_slots) keeps or leaves out the cases by it: from the
// earliest `from` event to the earliest `to` event at or after it.

#include "minera/log_filter.hpp"
#include "minera/request_params.hpp"

#include <iostream>
#include <functional>
#include <map>
#include <optional>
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

Trace trace_of(const std::string& id, const std::vector<std::string>& times) {
  Trace trace;
  trace.case_id = id;
  int step = 0;
  for (const auto& time : times) {
    Event event;
    event.case_id = id;
    event.activity = "Step " + std::to_string(++step);
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = time;
    trace.events.push_back(std::move(event));
  }
  return trace;
}

EventLog sample_log() {
  EventLog log;
  // Started in January, ended in February.
  log.traces.push_back(trace_of("jan-feb", {"2025-01-30T09:00:00", "2025-02-03T10:00:00"}));
  // Started and ended in February.
  log.traces.push_back(trace_of("feb", {"2025-02-01T00:00:00", "2025-02-10T12:00:00"}));
  // Started in February, ended in March; its events out of time order.
  log.traces.push_back(trace_of("feb-mar", {"2025-03-04T08:00:00", "2025-02-28T23:59:59.999"}));
  // Started on the first instant of March.
  log.traces.push_back(trace_of("mar", {"2025-03-01T00:00:00", "2025-03-02T00:00:00"}));
  // No time at all.
  log.traces.push_back(trace_of("untimed", {""}));
  return log;
}

using Ids = std::vector<std::string>;

Ids ids(const EventLog& log) {
  Ids out;
  for (const auto& trace : log.traces) out.push_back(trace.case_id);
  return out;
}

Ids through(const EventLog& log, const LogFilterOptions& options) {
  const auto test = whole_case_filter(options);
  if (!test) return {"(no test)"};
  Ids out;
  for (const auto& trace : log.traces)
    if (test(trace)) out.push_back(trace.case_id);
  return out;
}

LogFilterOptions frame(TimeFilterMode mode, std::string from, std::string to) {
  LogFilterOptions options;
  options.time_mode = mode;
  options.time_from = std::move(from);
  options.time_to = std::move(to);
  return options;
}

FieldLookup fields(std::map<std::string, std::string> values) {
  return [values = std::move(values)](std::string_view name) -> std::string {
    const auto it = values.find(std::string(name));
    return it == values.end() ? std::string{} : it->second;
  };
}

std::string refusal(const std::function<void()>& call) {
  try {
    call();
  } catch (const std::invalid_argument& error) {
    return error.what();
  }
  return {};
}

// Each step as (activity, time).
Trace steps_of(const std::string& id, const std::vector<std::pair<std::string, std::string>>& steps) {
  Trace trace;
  trace.case_id = id;
  for (const auto& [activity, time] : steps) {
    Event event;
    event.case_id = id;
    event.activity = activity;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = time;
    trace.events.push_back(std::move(event));
  }
  return trace;
}

StepSpanFilter span_of(std::optional<double> min, std::optional<double> max, bool keep = true) {
  StepSpanFilter span;
  span.from = "Triage";
  span.to = "Resolved";
  span.min_seconds = min;
  span.max_seconds = max;
  span.keep = keep;
  return span;
}

void step_spans() {
  constexpr double hour = 3600, day = 86400;
  EventLog log;
  // Triage to Resolved: 1 day.
  log.traces.push_back(steps_of("a", {{"Created", "2025-02-03T08:00:00"}, {"Triage", "2025-02-03T09:00:00"}, {"Resolved", "2025-02-04T09:00:00"}}));
  // Triaged twice, resolved twice: from the first Triage to the first Resolved after it (3 days).
  log.traces.push_back(steps_of("b", {{"Triage", "2025-02-03T09:00:00"}, {"Triage", "2025-02-05T09:00:00"}, {"Resolved", "2025-02-06T09:00:00"}, {"Resolved", "2025-02-08T09:00:00"}}));
  // A Resolved before the Triage does not count: 2 hours (the one after it).
  log.traces.push_back(steps_of("c", {{"Resolved", "2025-02-01T09:00:00"}, {"Triage", "2025-02-03T09:00:00"}, {"Resolved", "2025-02-03T11:00:00"}}));
  // Never resolved.
  log.traces.push_back(steps_of("d", {{"Created", "2025-02-03T08:00:00"}, {"Triage", "2025-02-03T09:00:00"}}));
  // Out of order in the log: the earliest Triage by time (5 days).
  log.traces.push_back(steps_of("e", {{"Triage", "2025-02-10T09:00:00"}, {"Resolved", "2025-02-11T09:00:00"}, {"Triage", "2025-02-05T09:00:00"}}));

  LogFilterOptions over2d;
  over2d.step_span = span_of(2 * day, std::nullopt);
  check(over2d.any(), "a step span is a filter");
  check(ids(filter_event_log(log, over2d)) == (Ids{"b", "e"}), "over 2 days: b (3 days) and e (from the earliest Triage, 6 days)");
  check(through(log, over2d) == (Ids{"b", "e"}), "the whole-case test agrees");
  LogFilterOptions band;
  band.step_span = span_of(hour, day);
  check(ids(filter_event_log(log, band)) == (Ids{"a", "c"}), "1 hour to 1 day, the bounds included");
  LogFilterOptions reached;
  reached.step_span = span_of(std::nullopt, std::nullopt);
  check(ids(filter_event_log(log, reached)) == (Ids{"a", "b", "c", "e"}), "no bounds: the cases that reached both");
  LogFilterOptions left_out;
  left_out.step_span = span_of(2 * day, std::nullopt, false);
  check(ids(filter_event_log(log, left_out)) == (Ids{"a", "c", "d"}), "over 2 days left out keeps the case never resolved");
  check(through(log, left_out) == (Ids{"a", "c", "d"}), "the whole-case test agrees");

  // Working time: Monday 9:00 to 17:00 slots, Friday 16:00 to Monday 10:00 is 2 working hours.
  EventLog weekend;
  weekend.traces.push_back(steps_of("w", {{"Triage", "2025-02-07T16:00:00"}, {"Resolved", "2025-02-10T10:00:00"}}));
  LogFilterOptions working;
  working.step_span = span_of(std::nullopt, 3 * hour);
  for (int weekday = 0; weekday < 5; ++weekday)
    working.step_span->working_slots.emplace_back(weekday * day + 9 * hour, weekday * day + 17 * hour);
  check(ids(filter_event_log(weekend, working)) == (Ids{"w"}), "2 working hours over a weekend");
  working.step_span->working_slots.clear();
  check(ids(filter_event_log(weekend, working)).empty(), "66 calendar hours");

  // After the renames, on the projected trace.
  EventLog messy = log;
  messy.traces[0].events[1].activity = "triage";
  LogFilterOptions renamed;
  renamed.rename_activities = {{"triage", "Triage"}};
  renamed.step_span = span_of(std::nullopt, day);
  check(ids(filter_event_log(messy, renamed)) == (Ids{"a", "c"}), "the renamed step counts");
  LogFilterOptions projected;
  projected.remove_activities = {"Triage"};
  projected.step_span = span_of(std::nullopt, std::nullopt);
  check(ids(filter_event_log(log, projected)).empty(), "judged once the step is gone");

  // Refused.
  LogFilterOptions bad;
  bad.step_span = span_of(day, hour);
  check(refusal([&] { (void)filter_event_log(log, bad); }).find("must not exceed") != std::string::npos, "min above max");
  check(through(log, bad) == (Ids{"(no test)"}), "no whole-case test for a refused span");
  bad.step_span = span_of(std::nullopt, std::nullopt);
  bad.step_span->to.clear();
  check(!refusal([&] { (void)filter_event_log(log, bad); }).empty(), "a span without its second step");

  // The request.
  const auto params = parse_mine_params(fields({{"step_span_from", "Triage"}, {"step_span_to", "Resolved"}, {"step_span_min", "172800"},
                                                {"step_span_mode", "remove"}, {"step_span_business_hour_slots", "32400-61200"}}));
  check(params.filter.step_span.has_value(), "the request reads a span");
  if (params.filter.step_span) {
    const auto& read = *params.filter.step_span;
    check(read.from == "Triage" && read.to == "Resolved" && read.min_seconds == 172800.0 && !read.max_seconds && !read.keep, "its steps, bound and mode");
    check(read.working_slots.size() == 1 && read.working_slots[0].first == 32400.0, "its working slots");
  }
  check(!parse_mine_params(fields({})).filter.step_span, "none asked: no span");
  check(refusal([&] { (void)parse_mine_params(fields({{"step_span_from", "Triage"}})); }).find("needs both steps") != std::string::npos, "one step alone");
  check(refusal([&] { (void)parse_mine_params(fields({{"step_span_from", "A"}, {"step_span_to", "B"}, {"step_span_mode", "drop"}})); }).find("keep or remove") != std::string::npos,
        "an unknown mode");
  check(!refusal([&] { (void)parse_mine_params(fields({{"step_span_from", "A"}, {"step_span_to", "B"}, {"step_span_min", "5"}, {"step_span_max", "1"}})); }).empty(),
        "min above max in the request");
}

}  // namespace

int main() {
  step_spans();
  const auto log = sample_log();
  const std::string from = "2025-02-01T00:00:00", to = "2025-02-28T23:59:59.999";

  // Started in February: the earliest instant counts, not the first event.
  const auto started = frame(TimeFilterMode::traces_starting, from, to);
  check(ids(filter_event_log(log, started)) == (Ids{"feb", "feb-mar"}), "cases started in February");
  check(filter_event_log(log, started).traces[1].events.size() == 2, "a kept case keeps its March event");
  check(through(log, started) == (Ids{"feb", "feb-mar"}), "the whole-case test keeps the same cases");

  // Ended in February.
  const auto ended = frame(TimeFilterMode::traces_completing, from, to);
  check(ids(filter_event_log(log, ended)) == (Ids{"jan-feb", "feb"}), "cases ended in February");
  check(through(log, ended) == (Ids{"jan-feb", "feb"}), "the whole-case test agrees");

  // Open bounds: started from March on; ended until the end of January (none).
  check(ids(filter_event_log(log, frame(TimeFilterMode::traces_starting, "2025-03-01T00:00:00", ""))) == (Ids{"mar"}),
        "started from March on (the bound inclusive)");
  check(ids(filter_event_log(log, frame(TimeFilterMode::traces_completing, "", "2025-01-31T23:59:59"))).empty(),
        "no case ended in January");

  // An offset on the bounds: 2025-02-01T00:00:00+01:00 is 2025-01-31T23:00Z, so jan-feb still started before it.
  check(ids(filter_event_log(log, frame(TimeFilterMode::traces_starting, "2025-01-30T10:00:00+01:00", "2025-01-31T00:00:00+01:00"))) == (Ids{"jan-feb"}),
        "bounds with an offset");

  // The modes that were there read the same through the whole-case test.
  const auto touching = frame(TimeFilterMode::traces_intersecting, from, to);
  check(through(log, touching) == ids(filter_event_log(log, touching)), "touching: the whole-case test agrees");
  const auto inside = frame(TimeFilterMode::traces_contained, from, to);
  check(ids(filter_event_log(log, inside)) == (Ids{"feb"}), "fully inside February");
  check(through(log, inside) == (Ids{"feb"}), "inside: the whole-case test agrees");
  // Events cut at the frame's edges: no whole-case test.
  check(through(log, frame(TimeFilterMode::events, from, to)) == (Ids{"(no test)"}), "events mode cuts cases");
  // Beside another whole-case filter.
  auto with_ids = started;
  with_ids.remove_case_ids = {"feb"};
  check(through(log, with_ids) == (Ids{"feb-mar"}), "beside a case id left out");
  check(ids(filter_event_log(log, with_ids)) == (Ids{"feb-mar"}), "the filter agrees");
  // Beside a projection: no whole-case test.
  auto projected = started;
  projected.keep_activities = {"Step 1"};
  check(through(log, projected) == (Ids{"(no test)"}), "beside a projection");
  // A bound that is no time: refused by the filter, no whole-case test.
  const auto bad = frame(TimeFilterMode::traces_starting, "February", "");
  check(!refusal([&] { (void)filter_event_log(log, bad); }).empty(), "a bound that is no time is refused");
  check(through(log, bad) == (Ids{"(no test)"}), "no whole-case test for a refused bound");

  // The request and its names.
  check(parse_time_filter_mode("traces_starting") == TimeFilterMode::traces_starting, "traces_starting named");
  check(parse_time_filter_mode("traces_completing") == TimeFilterMode::traces_completing, "traces_completing named");
  const auto params = parse_mine_params(fields({{"time_from", from}, {"time_to", to}, {"time_mode", "traces_starting"}}));
  check(params.filter.time_mode == TimeFilterMode::traces_starting && params.filter.time_from == from, "the request reads the mode");
  const auto message = refusal([&] { (void)parse_mine_params(fields({{"time_from", from}, {"time_mode", "started"}})); });
  check(message.find("traces_starting or traces_completing") != std::string::npos, "an unknown mode names the five");

  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "LM-C56 time frame modes: all checks passed\n";
  return 0;
}
