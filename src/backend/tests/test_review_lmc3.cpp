// Round LM-C3: the log's own clock.
//
// A CSV or Parquet log written in "+01:00"/"+02:00" was listed in those
// offsets, but every time the app derived (the Timeline, batches, the
// Process cube's hours, the time filter) read UTC, one or two hours early.
// The mining answer's trace summary now carries the offsets as change
// points ("clock"), so the app shows derived times on the log's clock
// without loading the cases; UTC logs and logs without offsets leave it out.
// The app's XES download (xes_keep_offsets=true) keeps each time's offset.

#include "minera/analysis_json_traces.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/json_export.hpp"
#include "minera/xes_export.hpp"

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

EventLog log_of(const std::vector<std::vector<std::string>>& cases) {
  EventLog log;
  for (std::size_t i = 0; i < cases.size(); ++i) {
    Trace trace;
    trace.case_id = "c" + std::to_string(i);
    for (const auto& time : cases[i]) {
      Event event;
      event.case_id = trace.case_id;
      event.activity = "Send";
      event.timestamp = time;
      trace.events.push_back(event);
    }
    log.traces.push_back(trace);
  }
  return log;
}

std::string summary_of(const EventLog& log) {
  const OmitAnalysisTraces omit;
  const auto json = analysis_json("log.csv", log, discover_directly_follows_graph(log));
  const auto at = json.find("\"trace_summary\": ");
  if (at == std::string::npos) return {};
  return json.substr(at, json.find('}', at) - at + 1);
}

}  // namespace

int main() {
  // Summer time until 2010-10-31 01:00 UTC, then winter time; the cases are
  // listed out of time order on purpose.
  const auto receipt = log_of({
      {"2010-11-16T10:06:20+01:00", "2010-11-16T10:29:07.5+01:00"},
      {"2010-10-20T12:56:58.348+02:00", "2010-10-31T02:30:00+02:00"},
      {"2010-10-31T02:30:00+01:00"},
  });
  const auto summary = summary_of(receipt);
  // 2010-10-31T02:30:00+01:00 is 01:30 UTC = 1288488600.
  check(summary.find("\"clock\": [[null, 120], [1288488600, 60]]") != std::string::npos,
        "summer then winter offsets as change points: " + summary);

  check(summary_of(log_of({{"2024-01-01T10:00:00Z", "2024-01-02T10:00:00+00:00"}})).find("clock") == std::string::npos,
        "a UTC log has no clock");
  check(summary_of(log_of({{"2024-01-01 10:00:00", "2024-01-02"}})).find("clock") == std::string::npos,
        "a log without offsets has no clock");
  const auto india = summary_of(log_of({{"2024-01-01T10:00:00+0530", "2024-01-01T11:00:00+0530", "2024-01-01T12:00:00"}}));
  check(india.find("\"clock\": [[null, 330]]") != std::string::npos, "one basic-format offset: " + india);
  const auto west = summary_of(log_of({{"2024-01-01T10:00:00-05:00"}}));
  check(west.find("\"clock\": [[null, -300]]") != std::string::npos, "a negative offset: " + west);

  // The download keeps each event's offset; pandas' UTC clock is the default.
  XesExportOptions keep;
  keep.standard_keys = true;
  keep.utc_timestamps = false;
  const auto kept = serialize_xes(receipt, keep);
  check(kept.find("value=\"2010-11-16T10:06:20+01:00\"") != std::string::npos, "kept offset");
  check(kept.find("value=\"2010-10-20T12:56:58.348000+02:00\"") != std::string::npos, "kept summer offset");
  XesExportOptions utc;
  utc.standard_keys = true;
  utc.utc_timestamps = true;
  const auto moved = serialize_xes(receipt, utc);
  check(moved.find("value=\"2010-11-16T09:06:20+00:00\"") != std::string::npos, "UTC clock by default");

  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LM-C3 checks passed\n";
  return 0;
}
