// Round LM-C4: XES logs on their own clock.
//
// The reference reads an XES date's wall clock and labels it UTC
// ("2010-12-30T14:32:00.000+01:00" becomes "...14:32:00.000Z"), so the app
// showed receipt's and the running example's times as UTC and a case across
// a DST change lost or gained an hour. XesImportOptions::keep_offsets (the
// app's open sends xes_keep_offsets=true) keeps each date's own offset, the
// same wall clock and the same instant; the default keeps the reference's
// dates. The mining answer's trace summary also names the log's first and
// last instant ("span_ms"), so the time frame inputs open on the log's dates.

#include "minera/analysis_json_traces.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/json_export.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <iostream>
#include <sstream>
#include <string>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

const char* kXes = R"(<?xml version="1.0" encoding="UTF-8"?>
<log xes.version="1.0">
  <global scope="event">
    <date key="time:timestamp" value="1970-01-01T00:00:00.000+01:00"/>
  </global>
  <trace>
    <string key="concept:name" value="c1"/>
    <date key="opened" value="2010-10-30T09:00:00+02:00"/>
    <event>
      <string key="concept:name" value="Register"/>
      <date key="time:timestamp" value="2010-10-30T23:30:00.000+02:00"/>
    </event>
    <event>
      <string key="concept:name" value="Check"/>
      <date key="time:timestamp" value="2010-10-31T08:30:00.000+01:00"/>
    </event>
    <event>
      <string key="concept:name" value="Archive"/>
      <date key="time:timestamp" value="2010-10-31T09:00:00.123456Z"/>
    </event>
    <event>
      <string key="concept:name" value="Odd"/>
      <date key="time:timestamp" value="2010-10-31T10:00:00+05:30:30"/>
    </event>
    <event>
      <string key="concept:name" value="Naive"/>
      <date key="time:timestamp" value="2010-10-31T11:00:00"/>
    </event>
  </trace>
</log>)";

EventLog import(bool keep) {
  std::istringstream input(kXes);
  XesImportOptions options;
  options.keep_offsets = keep;
  return import_xes_event_log(input, options);
}

std::string summary_of(const EventLog& log) {
  const OmitAnalysisTraces omit;
  const auto json = analysis_json("log.xes", log, discover_directly_follows_graph(log));
  const auto at = json.find("\"trace_summary\": ");
  if (at == std::string::npos) return {};
  return json.substr(at, json.find('}', at) - at + 1);
}

}  // namespace

int main() {
  const auto kept = import(true);
  check(kept.traces.size() == 1 && kept.traces[0].events.size() == 5, "five events");
  if (kept.traces.size() == 1 && kept.traces[0].events.size() == 5) {
    const auto& events = kept.traces[0].events;
    check(events[0].timestamp == "2010-10-30T23:30:00.000+02:00", "summer offset kept: " + events[0].timestamp);
    check(events[1].timestamp == "2010-10-31T08:30:00.000+01:00", "winter offset kept: " + events[1].timestamp);
    check(events[1].timestamp_attribute && events[1].timestamp_attribute->value == events[1].timestamp,
          "the typed cell agrees with the projection");
    check(events[2].timestamp == "2010-10-31T09:00:00.123456Z", "UTC stays Z: " + events[2].timestamp);
    // An offset with seconds has no clock to keep: its UTC instant.
    check(events[3].timestamp == "2010-10-31T04:29:30.000Z", "offset with seconds as UTC: " + events[3].timestamp);
    check(events[4].timestamp == "2010-10-31T11:00:00.000Z", "a naive time reads as UTC: " + events[4].timestamp);
    // Other dates keep theirs too (a case attribute, the global default).
    bool opened = false;
    for (const auto& attribute : kept.traces[0].attributes)
      if (attribute.key == "opened") opened = attribute.value == "2010-10-30T09:00:00.000+02:00";
    check(opened, "a trace date keeps its offset");
  }
  // The span reads instants: 23:30+02:00 is 21:30 UTC, the last event 11:00 UTC.
  const auto summary = summary_of(kept);
  check(summary.find("\"span_ms\": [1288474200000, 1288522800000]") != std::string::npos, "span by instant: " + summary);
  check(summary.find("\"clock\": [[null, 120], [1288499370, 0], [1288510200, 60], [1288515600, 0]]") != std::string::npos,
        "an XES log now has its clock: " + summary);

  // The default keeps the reference's wall clock labelled UTC.
  const auto reference = import(false);
  if (reference.traces.size() == 1 && reference.traces[0].events.size() == 5) {
    const auto& events = reference.traces[0].events;
    check(events[0].timestamp == "2010-10-30T23:30:00.000Z", "reference wall clock: " + events[0].timestamp);
    check(events[3].timestamp == "2010-10-31T10:00:00.000Z", "reference wall clock with seconds: " + events[3].timestamp);
    check(summary_of(reference).find("\"clock\"") == std::string::npos, "the reference dates have no clock");
  } else {
    check(false, "reference import");
  }

  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LM-C4 checks passed\n";
  return 0;
}
