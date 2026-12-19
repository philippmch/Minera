// Round LP: the remaining stages of a large log's opening.
//
// - The temporal profile framed each chunk of a CSV log on every column and
//   copied each event's whole attribute list, to read three cells: it now
//   frames the case, activity and timestamp columns only. Extra columns
//   leave the profile as it was.
// - Model footprints copied every event (attributes and all) for its
//   activity log, then dropped the attributes; its events now start empty
//   and take the activity alone. The footprints are the same.
// - CSV records are read straight from the stream's buffer (CRLF, a lone CR,
//   quoted line breaks and a last line without a break read as before).
// - pandas' sort ranks number text and date cells without spelling each
//   cell's identity; the ranks are the same.

#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/event_log.hpp"
#include "minera/footprints.hpp"
#include "minera/temporal_profile.hpp"

#include "../footprints_activity_log.hpp"
#include "../frame_key_column.hpp"

#include <cmath>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

minera::Event event(const std::string& activity, const std::string& extra) {
  minera::Event e;
  e.activity = activity;
  e.activity_state = minera::FirstClassAttributeState::kPresent;
  e.attributes.push_back(minera::EventAttribute{"note", extra});
  e.attributes.push_back(minera::EventAttribute{"cost", "12"});
  return e;
}

minera::EventLog small_log() {
  minera::EventLog log;
  const std::vector<std::vector<std::string>> variants{{"a", "b", "c"}, {"a", "c", "b"}, {"a", "b", "b", "d"}, {}};
  for (std::size_t i = 0; i < variants.size(); ++i) {
    minera::Trace trace;
    trace.case_id = "case" + std::to_string(i);
    trace.case_id_state = minera::FirstClassAttributeState::kPresent;
    for (const auto& activity : variants[i]) trace.events.push_back(event(activity, "row of " + trace.case_id));
    log.traces.push_back(std::move(trace));
  }
  return log;
}

bool same_footprint(const minera::Footprint& left, const minera::Footprint& right) {
  return left.dfg == right.dfg && left.sequence == right.sequence && left.parallel == right.parallel &&
         left.start_activities == right.start_activities && left.end_activities == right.end_activities &&
         left.activities == right.activities && left.min_trace_length == right.min_trace_length &&
         left.trace == right.trace;
}

// The ranks as they were numbered before (each cell's identity in an
// ordered map), for comparison.
std::vector<std::size_t> identity_ranks(const minera::detail::FrameKeyColumn& column) {
  std::vector<minera::python::Scalar> uniques;
  std::map<std::string, std::size_t> slot;
  std::vector<std::size_t> code(column.cells.size(), 0);
  std::vector<bool> gap(column.cells.size(), false);
  for (std::size_t row = 0; row < column.cells.size(); ++row) {
    if (minera::detail::frame_key_missing(column.cells[row])) {
      gap[row] = true;
      continue;
    }
    const auto [it, inserted] = slot.try_emplace(minera::python::identity(column.cells[row]), uniques.size());
    if (inserted) uniques.push_back(column.cells[row]);
    code[row] = it->second;
  }
  const auto order = minera::python::safe_sort_order(uniques);
  std::vector<std::size_t> rank_of(uniques.size());
  for (std::size_t at = 0; at < order.size(); ++at) rank_of[order[at]] = at;
  std::vector<std::size_t> ranks(column.cells.size());
  for (std::size_t row = 0; row < ranks.size(); ++row) ranks[row] = gap[row] ? uniques.size() : rank_of[code[row]];
  return ranks;
}

minera::python::Scalar date(std::int64_t seconds, std::uint32_t nanoseconds, bool aware) {
  minera::python::Scalar s;
  s.kind = minera::python::Scalar::Kind::kDate;
  s.date.seconds = seconds;
  s.date.nanoseconds = nanoseconds;
  s.date.timezone_aware = aware;
  return s;
}

minera::EventLog csv_log(const std::string& text) {
  std::istringstream input(text);
  minera::CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "activity";
  options.timestamp_column = "time";
  return minera::import_csv_event_data(input, options).log;
}

}  // namespace

int main() {
  // Footprints: the activity log answers as the whole projected log.
  {
    const auto log = small_log();
    minera::FootprintsDiscoveryOptions options;
    const auto whole = minera::prepare_footprints_event_log(log, options);
    const auto lean = minera::prepare_footprints_activity_log(log, options);
    check(lean.traces.size() == whole.traces.size(), "one trace per trace");
    bool bare = true;
    for (const auto& trace : lean.traces)
      for (const auto& e : trace.events) bare = bare && e.attributes.empty() && !e.activity_attribute && e.timestamp.empty();
    check(bare, "the activity log's events hold the activity alone");
    check(same_footprint(minera::discover_footprints(lean, options), minera::discover_footprints(whole, options)),
          "the log footprint is the same");
    const auto lean_traces = minera::discover_trace_footprints(lean, options);
    const auto whole_traces = minera::discover_trace_footprints(whole, options);
    bool same = lean_traces.size() == whole_traces.size();
    for (std::size_t i = 0; same && i < lean_traces.size(); ++i) same = same_footprint(lean_traces[i], whole_traces[i]);
    check(same, "each trace's footprint is the same");
    auto missing = log;
    missing.traces[1].events[1].activity_state = minera::FirstClassAttributeState::kNull;
    bool raised = false;
    try {
      (void)minera::prepare_footprints_activity_log(missing, options);
    } catch (const std::invalid_argument&) {
      raised = true;
    }
    check(raised, "a null activity still raises");
  }

  // pandas' ranks: text, dates (aware and naive at one instant are two
  // values), gaps and ints, numbered as before.
  {
    using minera::python::Scalar;
    std::vector<Scalar> text_cells{minera::python::text("b"), minera::python::text("a"), Scalar{},
                                   minera::python::text("b"), minera::python::text("10"), minera::python::text("")};
    auto text_column = minera::detail::frame_key_column(text_cells);
    check(minera::detail::frame_key_pandas_ranks(text_column) == identity_ranks(text_column), "text ranks");
    std::vector<Scalar> date_cells{date(20, 0, true), date(10, 5, true), date(10, 5, true), Scalar{},
                                   date(10, 4, true), date(-3, 999999999, true)};
    auto date_column = minera::detail::frame_key_column(date_cells);
    check(minera::detail::frame_key_pandas_ranks(date_column) == identity_ranks(date_column), "date ranks");
    std::vector<Scalar> mixed{minera::python::text("x"), date(1, 0, false), date(1, 0, true)};
    auto mixed_column = minera::detail::frame_key_column(mixed);
    bool both_raise = false;
    try {
      (void)minera::detail::frame_key_pandas_ranks(mixed_column);
    } catch (const std::invalid_argument&) {
      try {
        (void)identity_ranks(mixed_column);
      } catch (const std::exception&) {
        both_raise = true;
      }
    }
    check(both_raise, "a date beside text does not order");
    std::vector<Scalar> ints;
    for (const char* digits : {"3", "1", "3", "2"}) {
      Scalar s;
      s.kind = Scalar::Kind::kInt;
      s.digits = digits;
      ints.push_back(s);
    }
    auto int_column = minera::detail::frame_key_column(ints);
    check(minera::detail::frame_key_pandas_ranks(int_column) == identity_ranks(int_column), "int ranks");
  }

  // CSV records: CRLF, a lone CR, a quoted line break and no final break.
  {
    const auto log = csv_log(
        "case,activity,time,note\r\n"
        "c1,a,2024-01-01 10:00:00,\"two\nlines\"\r\n"
        "c1,b,2024-01-01 11:00:00,plain\r"
        "c2,a,2024-01-02 10:00:00,x\n"
        "c2,c,2024-01-02 12:30:00,\"quoted \"\"q\"\"\"");
    check(log.traces.size() == 2, "two cases");
    check(log.event_count() == 4, "four events: " + std::to_string(log.event_count()));
    if (log.traces.size() == 2 && log.traces[0].events.size() == 2 && log.traces[1].events.size() == 2) {
      check(log.traces[0].events[0].attribute("note") && *log.traces[0].events[0].attribute("note") == "two\nlines",
            "a quoted line break stays in its cell");
      check(log.traces[1].events[1].activity == "c", "the last line without a break is read");
      check(log.traces[1].events[1].attribute("note") && *log.traces[1].events[1].attribute("note") == "quoted \"q\"",
            "escaped quotes");
    }
  }

  // The temporal profile of a CSV log reads its case, activity and
  // timestamp columns only: other columns leave it as it was.
  {
    const std::string rows[] = {"c1,a,2024-01-01 10:00:00", "c1,b,2024-01-01 11:00:00", "c1,c,2024-01-01 13:30:00",
                                "c2,a,2024-01-02 10:00:00", "c2,b,2024-01-02 10:20:00", "c3,a,2024-01-03 09:00:00",
                                "c3,c,2024-01-03 09:45:00"};
    std::string narrow = "case,activity,time\n", wide = "case,activity,time,amount,note,org:resource,flag\n";
    int i = 0;
    for (const auto& row : rows) {
      narrow += row + "\n";
      wide += row + "," + std::to_string(i * 7 % 5) + (i % 2 ? ",," : ",text,") + "r" + std::to_string(i % 3) +
              (i % 3 ? ",True" : ",") + "\n";
      ++i;
    }
    const auto narrow_log = csv_log(narrow);
    const auto wide_log = csv_log(wide);
    check(wide_log.dataframe_columns && wide_log.dataframe_columns->csv_text, "a CSV frame");
    minera::TemporalProfileOptions options;
    const auto expected = minera::discover_temporal_profile_as_uploaded(narrow_log, options);
    const auto actual = minera::discover_temporal_profile_as_uploaded(wide_log, options);
    bool same = expected.entries.size() == actual.entries.size() && !expected.entries.empty();
    for (std::size_t e = 0; same && e < expected.entries.size(); ++e) {
      const auto& l = expected.entries[e];
      const auto& r = actual.entries[e];
      same = l.source == r.source && l.target == r.target && l.count == r.count && l.mean_seconds == r.mean_seconds &&
             l.standard_deviation_seconds == r.standard_deviation_seconds;
    }
    check(same, "the profile ignores the other columns");
    const auto* pair = actual.find("a", "c");
    check(pair && pair->count == 2 && std::abs(pair->mean_seconds - (12600.0 + 2700.0) / 2) < 1e-9,
          "a to c: two pairs, 3.5 h and 45 min");
  }

  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LP tests passed\n";
  return 0;
}
