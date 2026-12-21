// Round MB: the Inductive miner reads the checked log itself where its
// preparation would only copy it.
//
// - inductive_event_log_is_prepared(log, options) answers true only when
//   prepare_inductive_event_log(log, options) returns the log unchanged in
//   every field: CSV and XES logs on their own keys in time order. A trace
//   out of time order or events of equal time out of input order (when the
//   preparation sorts), an unreadable time, an event without its activity, a custom case or time
//   key, or a key the preparation refuses answer false, and the caller
//   prepares (and raises) as before. Checked against the preparation on
//   hand-made logs and 400 random ones.

#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/xes_event_log_importer.hpp"

#include "../mine_shared_logs_internal.hpp"

#include <iostream>
#include <random>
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

// Every field the opening's identity check compares (prepared_log_is_identity).
bool same_log(const minera::EventLog& prepared, const minera::EventLog& source) {
  if (prepared.traces.size() != source.traces.size() || !(prepared.attributes == source.attributes) ||
      !(prepared.metadata == source.metadata))
    return false;
  for (std::size_t t = 0; t < source.traces.size(); ++t) {
    const auto& a = prepared.traces[t];
    const auto& b = source.traces[t];
    if (a.case_id != b.case_id || a.case_id_state != b.case_id_state || a.case_id_source_key != b.case_id_source_key ||
        !(a.case_id_attribute == b.case_id_attribute) || a.case_id_source_position != b.case_id_source_position ||
        !(a.attributes == b.attributes) || !(a.properties == b.properties) || a.events.size() != b.events.size())
      return false;
    for (std::size_t e = 0; e < b.events.size(); ++e) {
      const auto& x = a.events[e];
      const auto& y = b.events[e];
      if (x.input_order != y.input_order || x.case_id != y.case_id || x.activity != y.activity ||
          x.timestamp != y.timestamp || x.resource != y.resource || x.lifecycle != y.lifecycle ||
          x.case_id_state != y.case_id_state || x.activity_state != y.activity_state ||
          x.timestamp_state != y.timestamp_state || x.resource_state != y.resource_state ||
          x.lifecycle_state != y.lifecycle_state || x.case_id_source_key != y.case_id_source_key ||
          x.activity_source_key != y.activity_source_key || x.timestamp_source_key != y.timestamp_source_key ||
          x.resource_source_key != y.resource_source_key || x.lifecycle_source_key != y.lifecycle_source_key ||
          !(x.activity_attribute == y.activity_attribute) || !(x.timestamp_attribute == y.timestamp_attribute) ||
          !(x.resource_attribute == y.resource_attribute) || !(x.lifecycle_attribute == y.lifecycle_attribute) ||
          x.first_class_source_positions != y.first_class_source_positions || !(x.attributes == y.attributes) ||
          !(x.case_row_attributes == y.case_row_attributes))
        return false;
    }
  }
  return true;
}

struct Outcome {
  bool answer = false;    // inductive_event_log_is_prepared
  bool threw = false;     // prepare_inductive_event_log raised
  bool unchanged = false; // its copy equals the log
};

Outcome outcome(const minera::EventLog& log, const minera::InductiveMinerOptions& options) {
  Outcome result;
  result.answer = minera::detail::inductive_event_log_is_prepared(log, options);
  try {
    result.unchanged = same_log(minera::prepare_inductive_event_log(log, options), log);
  } catch (const std::exception&) {
    result.threw = true;
  }
  return result;
}

// A true answer is the preparation's own verdict.
void check_sound(const minera::EventLog& log, const minera::InductiveMinerOptions& options, const std::string& what) {
  const auto result = outcome(log, options);
  check(!result.answer || (!result.threw && result.unchanged), what + ": a true answer only where nothing changes");
}

// The opening's CSV logs name their columns by pm4py's keys.
minera::EventLog csv_log(const std::string& text) {
  std::istringstream input(text);
  minera::CsvImportOptions options;
  options.case_id_column = "case:concept:name";
  options.activity_column = "concept:name";
  options.timestamp_column = "time:timestamp";
  options.resource_column = "org:resource";
  return minera::import_csv_event_log(input, options);
}

minera::EventLog xes_log(const std::string& text) {
  std::istringstream input(text);
  minera::XesImportOptions options;
  return minera::import_xes_event_log(input, options);
}

std::string xes_document(const std::vector<std::vector<std::pair<std::string, std::string>>>& traces) {
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  for (std::size_t t = 0; t < traces.size(); ++t) {
    text += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(t) + "\"/>\n";
    for (const auto& [activity, time] : traces[t]) {
      text += "<event>";
      if (!activity.empty()) text += "<string key=\"concept:name\" value=\"" + activity + "\"/>";
      text += "<string key=\"org:resource\" value=\"r" + std::to_string(t % 3) + "\"/>";
      if (!time.empty()) text += "<date key=\"time:timestamp\" value=\"" + time + "\"/>";
      text += "</event>\n";
    }
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

}  // namespace

int main() {
  const minera::InductiveMinerOptions plain;
  auto sorted = plain;
  sorted.sort_events_by_timestamp = true;
  // CSV and XES logs on their own keys, in time order: the log itself.
  {
    const auto log = csv_log(
        "case:concept:name,concept:name,time:timestamp,org:resource\n"
        "a,Register,2024-01-01 09:00:00,r1\na,Check,2024-01-01 10:00:00,r2\na,Decide,2024-01-01 10:00:00,r1\n"
        "b,Register,2024-01-02 09:00:00,r1\nb,Decide,2024-01-02 11:00:00,r3\n");
    const auto result = outcome(log, plain);
    check(result.answer, "a CSV log in time order is its own preparation");
    check(!result.threw && result.unchanged, "the CSV preparation changes nothing");
    auto keyed = plain;
    keyed.activity_key = "org:resource";
    check_sound(log, keyed, "a CSV log keyed by its resource");
    auto custom_case = plain;
    custom_case.case_id_key = "resource";
    check(!minera::detail::inductive_event_log_is_prepared(log, custom_case), "a custom case key projects");
    auto custom_time = plain;
    custom_time.timestamp_key = "other";
    check(!minera::detail::inductive_event_log_is_prepared(log, custom_time), "a custom time key projects");
  }
  {
    const auto log = xes_log(xes_document({{{"A", "2024-01-01T09:00:00+00:00"}, {"B", "2024-01-01T10:00:00+00:00"}},
                                           {{"A", "2024-01-02T09:00:00+00:00"}, {"C", "2024-01-02T09:00:00+00:00"}},
                                           {}}));
    const auto result = outcome(log, plain);
    check(result.answer, "an XES log in time order is its own preparation");
    check(!result.threw && result.unchanged, "the XES preparation changes nothing");
    auto keyed = plain;
    keyed.activity_key = "org:resource";
    check_sound(log, keyed, "an XES log keyed by its resource");
    keyed.activity_key = "activity";
    check_sound(log, keyed, "an XES log keyed by `activity`");
  }
  // Out of time order, or equal times out of input order: the preparation
  // sorts, so the answer is false.
  {
    auto log = xes_log(xes_document({{{"A", "2024-01-01T10:00:00+00:00"}, {"B", "2024-01-01T09:00:00+00:00"}}}));
    check(!outcome(log, sorted).answer, "a trace out of time order is sorted by the preparation");
    check(!outcome(log, sorted).unchanged, "the preparation sorts it");
    auto equal = xes_log(xes_document({{{"A", "2024-01-01T09:00:00+00:00"}, {"B", "2024-01-01T09:00:00+00:00"}}}));
    std::swap(equal.traces[0].events[0], equal.traces[0].events[1]);
    check(!outcome(equal, sorted).answer, "equal times out of input order are sorted by the preparation");
    check(!outcome(equal, sorted).unchanged, "the preparation puts them back in input order");
    check(outcome(log, plain).answer, "without sorting (the default), the order stands");
    check(outcome(log, plain).unchanged, "without sorting, the preparation keeps the order");
    auto ordered = log;
    std::swap(ordered.traces[0].events[0], ordered.traces[0].events[1]);
    check(outcome(ordered, sorted).answer && outcome(ordered, sorted).unchanged, "an ordered trace stays as it is");
  }
  // An unreadable time and an event without its activity: the preparation
  // raises, so the answer is false.
  {
    auto log = xes_log(xes_document({{{"A", "2024-01-01T09:00:00+00:00"}, {"B", "2024-01-01T10:00:00+00:00"}}}));
    log.traces[0].events[1].timestamp = "not a time";
    const auto bad_time = outcome(log, sorted);
    check(!bad_time.answer && bad_time.threw, "an unreadable time: false, and the preparation raises");
    auto partly = xes_log(xes_document({{{"A", "2024-01-01T09:00:00+00:00"}, {"B", ""}}}));
    check_sound(partly, sorted, "a trace with an untimed event");
    check(outcome(partly, sorted).answer, "a trace with an untimed event is not sorted");
    auto missing = xes_log(xes_document({{{"A", "2024-01-01T09:00:00+00:00"}, {"", "2024-01-01T10:00:00+00:00"}}}));
    const auto no_activity = outcome(missing, plain);
    check(!no_activity.answer, "an event without its activity: false");
    auto absent = plain;
    absent.activity_key = "nope";
    const auto absent_key = outcome(missing, absent);
    check(!absent_key.answer && absent_key.threw, "a key no event holds: false, and the preparation raises");
  }
  // Random logs: CSV and XES, times shuffled, repeated, unreadable or
  // missing, activities missing, four keys.
  {
    std::mt19937 random(20261221);
    std::size_t answered = 0;
    for (int round = 0; round < 400; ++round) {
      const bool xes = round % 2 == 1;
      const int cases = 1 + static_cast<int>(random() % 5);
      std::vector<std::vector<std::pair<std::string, std::string>>> traces(cases);
      std::string csv = "case:concept:name,concept:name,time:timestamp,org:resource\n";
      for (int c = 0; c < cases; ++c) {
        const int events = static_cast<int>(random() % 5);
        int minute = 0;
        for (int e = 0; e < events; ++e) {
          const auto kind = random() % 20;
          minute += kind < 3 ? -1 : kind < 8 ? 0 : 1;
          const std::string activity = kind == 19 ? std::string() : std::string(1, char('A' + random() % 4));
          std::string time = "2024-01-01T09:" + std::string(minute < 10 && minute >= 0 ? "0" : "") +
                             std::to_string(minute < 0 ? 0 : minute) + ":00+00:00";
          if (kind == 18) time.clear();
          if (minute < 0) minute = 0;
          traces[c].push_back({activity, time});
          csv += "k" + std::to_string(c) + "," + activity + "," + (time.empty() ? std::string() : time.substr(0, 19)) +
                 ",r" + std::to_string(random() % 3) + "\n";
        }
      }
      minera::EventLog log;
      try {
        log = xes ? xes_log(xes_document(traces)) : csv_log(csv);
      } catch (const std::exception&) {
        continue;
      }
      for (const char* key : {"concept:name", "activity", "org:resource", "resource"}) {
        auto options = plain;
        options.activity_key = key;
        options.sort_events_by_timestamp = random() % 4 != 0;
        const auto result = outcome(log, options);
        check(!result.answer || (!result.threw && result.unchanged),
              "random log " + std::to_string(round) + " keyed by " + key + ": a true answer only where nothing changes");
        if (result.answer) ++answered;
      }
    }
    check(answered > 200, "random logs answered true " + std::to_string(answered) + " times");
  }
  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review MB checks passed\n";
  return 0;
}
