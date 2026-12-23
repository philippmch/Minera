// Recheck against the reference (2026-12-23): wrong values a user could meet.
//
// - "Check this model" read the model's state right before each event, after
//   the silent moves that had already chosen it, so its precision came out
//   too high. A log that fits scores about what the token replay scores.
// - The evaluation page's alignment precision walked a discovered model's
//   silent transitions in index order, the reference by their names. The
//   values below are the reference's for its own Inductive models.
// - A case exactly as long as a duration limit was left out when the two
//   times had fractions of a second.

#include "minera/conformance.hpp"
#include "minera/evaluation.hpp"
#include "minera/event_log.hpp"
#include "minera/inductive_miner.hpp"
#include "minera/log_filter.hpp"
#include "minera/petri_net.hpp"
#include "minera/process_tree.hpp"

#include <cmath>
#include <iostream>
#include <string>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

minera::EventLog make_log(const std::vector<std::string>& cases) {
  minera::EventLog log;
  for (std::size_t t = 0; t < cases.size(); ++t) {
    minera::Trace trace;
    trace.case_id = std::to_string(t);
    for (const char activity : cases[t]) {
      minera::Event event;
      event.case_id = trace.case_id;
      event.activity = std::string(1, activity);
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

struct Sample {
  std::vector<std::string> cases;
  double precision;  // the reference's, rounded to 15 digits
};

const std::vector<Sample> kSamples{
    {{"a", "ca", "abegfd", "a", "a", "ba", "ca", "da", "a", "a", "da", "ac"}, 0.924242424242424},
    {{"abababace", "acefefe", "abacdcefe", "ababacefe", "ghacdce", "acdce", "acefe", "acefefe", "acefefe", "achge", "ace", "abgachefe"}, 0.350299401197605},
    {{"efaefebfdefeh", "ehab", "eafebh", "efabdefefeh", "ehabd", "efabehc", "ehabd", "ehabc", "ehabd", "eahbd", "abcefeh", "aebhc"}, 0.290780141843972},
    {{"af", "ababaf", "aff", "af", "afgf", "abafff", "abaf", "afgfgf", "af", "afgf", "abaff", "abaf"}, 0.932432432432432},
    {{"abefabcab", "abcdcab", "ab", "abcab", "abcab", "ab", "ab", "abcabefabcab", "abcabefabefab"}, 0.921052631578947},
    {{"ababaedh", "aed", "abababadeh", "ade", "adeg", "adefgg", "abaedfg", "abaed", "abababaedg", "aed", "adef", "aed"}, 0.830645161290323},
    {{"cda", "cdahfegbcd", "cd", "cda", "acd", "acd", "cadgehfhcad", "bcd", "cda"}, 0.290178571428571},
    {{"bg", "f", "hhghfbcdeb", "b", "gahg", "g", "faedcb", "fb", "bf", "fadhecb", "g"}, 0.318777292576419},
    {{"dc", "d", "da", "ad", "da", "cdefgbd", "bdefgadhd", "ad", "dhdb", "da", "db", "bdefgd"}, 0.551136363636364},
    {{"hfgfgf", "fh", "hfhgf", "hf", "bhf", "ahf", "hf", "fhgf", "bhfhhhhhh", "hhfgf", "hfghf", "cfhh"}, 0.801470588235294},
    {{"edfgfgfgfh", "abc", "edfh", "defh", "acb", "acb", "defh", "defgfh", "abc"}, 0.943661971830986},
    {{"g", "degghg", "dgehgghghg", "dge", "ag", "gf", "g", "ghgfg", "ghdeghgg", "fg", "cghggghggg", "gghgfhg"}, 0.472},
};

void precision_is_the_references() {
  for (std::size_t index = 0; index < kSamples.size(); ++index) {
    const auto& sample = kSamples[index];
    const auto tag = "sample " + std::to_string(index) + ": ";
    const auto log = make_log(sample.cases);
    const auto net = minera::to_petri_net(minera::discover_process_tree(log));
    const auto near = [&](double value) { return std::abs(value - sample.precision) < 1e-12; };
    const auto evaluated = minera::evaluate_precision(log, net, minera::PrecisionVariant::ALIGN_ETCONFORMANCE);
    check(evaluated.computed && near(evaluated.precision),
          tag + "evaluated " + std::to_string(evaluated.precision) + " for " + std::to_string(sample.precision));
    const auto replayed = minera::check_conformance(log, net);
    const auto aligned = minera::check_alignment(log, net);
    check(aligned.computed && aligned.fitting_traces == log.traces.size(), tag + "every case fits");
    // Two silent routes can lead to the same event, and the two may take
    // different ones; the states before the events were off by up to 0.2.
    check(std::abs(aligned.precision - replayed.precision) < 0.02,
          tag + "aligned " + std::to_string(aligned.precision) + ", replayed " + std::to_string(replayed.precision));
  }
}

void a_case_at_the_limit_is_kept() {
  minera::EventLog log;
  minera::Trace trace;
  trace.case_id = "1";
  for (const char* time : {"2011-10-11T11:45:40.276+00:00", "2011-10-16T13:47:40.489+00:00"}) {
    minera::Event event;
    event.case_id = "1";
    event.activity = "a";
    event.timestamp = time;
    trace.events.push_back(std::move(event));
  }
  log.traces.push_back(std::move(trace));
  const auto kept = [&](double from, double to) {
    minera::CasePerformanceFilterOptions options;
    options.min_duration_seconds = from;
    options.max_duration_seconds = to;
    return minera::filter_case_performance(log, options).traces.size() == 1;
  };
  check(kept(439320.213, 439320.213), "a case of exactly the limits is kept");
  check(!kept(0, 439320.212) && !kept(439320.214, 1e9), "a case a millisecond past a limit is not");
}

}  // namespace

int main() {
  precision_is_the_references();
  a_case_at_the_limit_is_kept();
  if (failures == 0) std::cout << "recheck precision tests passed\n";
  return failures == 0 ? 0 : 1;
}
