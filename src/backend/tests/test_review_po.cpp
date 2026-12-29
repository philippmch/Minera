// Round PO: what the Transform view makes of a big log.
//
// - A label split read from the columns of a table finds what it finds in its
//   frame (an empty case of a name the log has already makes it read that).
// - It makes its cases one by one, counts what changes, and shares the events
//   it leaves as they are.
// - Prediction targets case by case are those of the whole table.
// - A log is written with cases made as they are written.
// - Rows of a table are written with new steps.
// - Cases of the same steps are replayed once, and the times of a simulation
//   are fitted in parts: what is found is what each case gives by itself.

#include "minera/csv_event_log_importer.hpp"
#include "minera/csv_row_selection.hpp"
#include "minera/event_log.hpp"
#include "minera/label_splitting.hpp"
#include "minera/log_to_target.hpp"
#include "minera/conformance.hpp"
#include "minera/petri_net.hpp"
#include "minera/stochastic_map.hpp"
#include "minera/xes_export.hpp"

#include <functional>
#include <iostream>
#include <optional>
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

// `cases` cases: a clerk with gaps, a team, a desk that is a number (with
// gaps), a second time, times that tie.
minera::EventLog orders(int cases, int people) {
  std::string text = "case_id,activity,timestamp,begun,clerk,team,desk,level\n";
  const char* steps[] = {"Create", "Send", "Notify", "Pay", "Appeal", "Collect"};
  int row = 0;
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 2 + c * 7 % 5; ++e, ++row) {
      const auto day = std::to_string(10 + c % 18), hour = std::to_string(10 + e * (1 + c % 2));
      const int who = (row - (row % 5 == 4 ? 2 : 0)) * 31 % people;  // now and then the one of two rows ago
      text += "k" + std::to_string(c) + "," + steps[(e + (c % 4 == 0 ? e : 0)) % 6] + ",2024-03-" + day + "T" + hour + ":30:00" +
              (row % 4 == 1 ? ".123456" : "") + ",2024-03-" + day + "T" + hour + ":0" + std::to_string(row % 10) + ":00," +
              (row % 9 == 0 ? "" : "p" + std::to_string(who)) + "," + (row % 11 == 0 ? "" : who % 2 ? "north" : "south") +
              "," + (row % 7 == 0 ? "" : std::to_string(1 + row % 5)) + "," + std::to_string(row % 3) + "\n";
    }
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options).log;
}

// The same log, which the tools read by its frame.
minera::EventLog framed(minera::EventLog log) {
  minera::Trace empty;
  empty.case_id = log.traces.front().case_id;
  log.traces.push_back(empty);
  return log;
}

std::string said(const std::function<std::string()>& ask) {
  try {
    return ask();
  } catch (const std::exception& error) {
    return error.what();
  }
}

// Five ways of an order: "Check" stands in two surroundings, so it is split.
minera::EventLog checks(int cases) {
  const char* ways[5][4] = {{"Create", "Check", "Pay", "Close"}, {"Create", "Check", "Ship", "Close"}, {"Appeal", "Review", "Check", "Collect"},
                            {"Appeal", "Review", "Check", "Refund"}, {"Create", "Send", "Pay", "Notify"}};
  std::string text = "case_id,activity,timestamp\n";
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 4; ++e) text += "k" + std::to_string(c) + "," + ways[c % 5][e] + ",2024-02-10T1" + std::to_string(e) + ":" + std::to_string(10 + c * (e + 1) % 47) + ":00\n";
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options).log;
}

// Every event's label in `target`, case by case.
std::string labels_of(const minera::EventLog& log, const std::string& target) {
  std::string text;
  for (const auto& trace : log.traces) {
    if (trace.events.empty()) continue;
    text += trace.case_id + ":";
    for (const auto& event : trace.events) {
      const auto* other = event.attribute(target);
      text += (target == "concept:name" ? event.activity : other ? *other : std::string("(none)")) + "|";
    }
    text += "\n";
  }
  return text;
}

void labels_are_split() {
  const auto log = orders(60, 7);
  const auto frame = framed(orders(60, 7));
  int split_somewhere = 0, compared = 0;
  for (const std::string key : {"concept:name", "team", "clerk", "desk", "level"})
    for (const std::string target : {"concept:name", "new"})
      for (const std::size_t before : {0, 1, 2, 3})
        for (const std::size_t after : {0, 2})
          for (const double least : {0.0, 0.4}) {
            minera::LabelSplittingOptions options;
            options.activity_key = key;
            options.target_key = target;
            options.prefix_length = before;
            options.suffix_length = after;
            options.min_edge_weight = least;
            const auto ask = [&](const minera::EventLog& of) {
              return said([&] { return labels_of(minera::split_activity_labels(of, options).log, target); });
            };
            const auto found = ask(log);
            const auto what = key + " to " + target + " " + std::to_string(before) + "/" + std::to_string(after);
            check(found == ask(frame), "columns and frame split alike: " + what);
            ++compared;
            if (found.find("_1|") != std::string::npos) ++split_somewhere;
          }
  check(compared == 160 && split_somewhere > 20, "labels are split somewhere: " + std::to_string(split_somewhere));

  const auto some = checks(60);
  const minera::LabelSplit split(some);
  const auto whole = minera::split_activity_labels(some).log;
  check(split.first_cases(5).traces.size() == 5 && split.first_cases(1000).traces.size() == 60, "the first cases");
  std::uint64_t changed = 0;
  std::size_t shared = 0;
  bool alike = true;
  for (std::size_t t = 0; t < some.traces.size(); ++t) {
    const auto made = split.relabelled(t);
    bool stays = true;
    for (std::size_t e = 0; e < made.events.size(); ++e) {
      const auto& now = whole.traces[t].events[e].activity;
      const auto* label = split.label(t, e);
      alike = alike && made.events[e].activity == now && label && *label == now;
      if (now != some.traces[t].events[e].activity) { ++changed; stays = false; }
    }
    if (made.events.shares(some.traces[t].events)) ++shared;
    else alike = alike && !stays;
  }
  check(alike, "a case by itself is the case of the whole log, and holds the log's events where it stays");
  check(changed == 48 && shared == 12 && split.changed() == changed && split.complete(), "what changes is counted: " + std::to_string(changed));

  minera::LabelSplittingOptions gaps;
  gaps.activity_key = "team";
  gaps.min_edge_weight = 1;
  gaps.prefix_length = gaps.suffix_length = 0;
  const minera::LabelSplit incomplete(log, gaps);
  check(!incomplete.complete(), "events without a team have no step");
}

void targets_case_by_case() {
  const auto log = orders(40, 5);
  for (const auto variant : {minera::LogToTargetVariant::NEXT_ACTIVITY, minera::LogToTargetVariant::NEXT_TIME, minera::LogToTargetVariant::REMAINING_TIME})
    for (const bool padded : {false, true}) {
      minera::LogToTargetOptions options;
      options.variant = variant;
      options.enable_padding = padded;
      const auto whole = minera::log_to_target(log, options);
      std::vector<std::vector<std::vector<double>>> rows;
      minera::LogToTargetResult head;
      minera::scan_log_to_target(log, options, [&](const minera::LogToTargetResult& found) { head = found; },
                                 [&](std::size_t t, std::vector<std::vector<double>>&& of) {
                                   check(t == rows.size(), "cases in their order");
                                   rows.push_back(std::move(of));
                                   return true;
                                 });
      check(rows == whole.rows && head.classes == whole.classes && head.trace_count == 40 && head.target_width == whole.target_width, "targets case by case");
      int taken = 0;
      minera::scan_log_to_target(log, options, [](const minera::LogToTargetResult&) {}, [&](std::size_t, std::vector<std::vector<double>>&&) { return ++taken < 3; });
      check(taken == 3, "no more cases than wanted");
    }
}

void cases_made_as_they_are_written() {
  const auto log = checks(3000);
  const minera::LabelSplit split(log);
  check(minera::serialize_xes(log, {}, [&](std::size_t t) { return split.relabelled(t); }) == minera::serialize_xes(split.first_cases(3000), {}),
        "a log written case by case is the log");
  const auto refused = said([&] {
    return minera::serialize_xes(log, {}, [&](std::size_t t) {
      if (t == 2500) throw std::runtime_error("not this one");
      return split.relabelled(t);
    });
  });
  check(refused == "not this one", "a case that cannot be made ends the writing: " + refused.substr(0, 80));
}

void rows_with_new_steps() {
  const std::string text = "id;step;when\n1;A;03.04.2024\n1;\"B; x\";2024-04-04\n2;C;2024-04-05\n3;D;2024-04-06\n";
  const std::vector<char> wanted{1, 1, 0, 1};
  std::vector<std::string> steps{"A_0", "B; x_1", "C", ""};
  minera::CsvRowSelection rows;
  rows.text = text;
  rows.delimiter = ';';
  rows.wanted = &wanted;
  rows.time_column = 2;
  rows.time = [](std::size_t row) { return std::string_view(row == 0 ? "2024-04-03" : ""); };
  rows.renamed_column = 1;
  rows.renamed = [&](std::size_t row) { return steps[row].empty() ? nullptr : &steps[row]; };
  check(minera::csv_rows_as_written(rows) == "id;step;when\n1;A_0;2024-04-03\n1;\"B; x_1\";2024-04-04\n3;D;2024-04-06\n", "steps are written anew");
  // A step renamed before gives way to its new label; other cells do not.
  const std::vector<minera::CsvRowSelection::Changed> changed{{0, 0, "9"}, {0, 1, "old"}, {3, 1, "E"}};
  rows.changed = &changed;
  check(minera::csv_rows_as_written(rows) == "id;step;when\n9;A_0;2024-04-03\n1;\"B; x_1\";2024-04-04\n3;E;2024-04-06\n", "beside cells changed before");
  steps[0] = " A";
  check(!minera::csv_rows_as_written(rows), "a step with a blank before it would lose it");
}

void times_fitted_in_parts() {
  minera::PetriNet net;
  const auto begin = net.add_place(), open = net.add_place(), end = net.add_place();
  net.set_source(begin);
  net.set_sink(end);
  net.set_activities({"Create", "Appeal", "Check", "Review", "Pay", "Close", "Collect"});
  for (const std::size_t first : {0, 1}) net.add_transition(first, {begin}, {open});
  for (const std::size_t middle : {2, 3, 4}) net.add_transition(middle, {open}, {open});
  for (const std::size_t last : {5, 6}) net.add_transition(last, {open}, {end});
  net.add_transition(std::nullopt, {open}, {end});  // "Refund" and "Notify" are not in the model

  const auto log = checks(9000);
  for (const auto variant : {minera::TokenReplayVariant::kForward, minera::TokenReplayVariant::kBackwards}) {
    minera::StochasticMapFitOptions options;
    options.replay.variant = variant;
    options.replay.activity_attribute = "activity";
    options.replay.timestamp_attribute = "timestamp";
    const auto sequences = minera::replay_token_activation_sequences(log, net, options.replay);
    const auto whole = minera::fit_stochastic_map_with_report(log, net, options);
    std::vector<minera::StochasticMapTransitionStatistics> all(net.transitions().size());
    bool alike = sequences.size() == 9000;
    for (std::size_t t = 0; t < log.traces.size(); ++t) {
      minera::EventLog one;
      one.traces.push_back(log.traces[t]);
      alike = alike && minera::replay_token_activation_sequences(one, net, options.replay).front() == sequences[t];
      for (const auto& found : minera::fit_stochastic_map_with_report(one, net, options).statistics) {
        auto& sum = all[found.transition];
        sum.activations += found.activations;
        sum.enablings += found.enablings;
        for (const auto value : found.performance) {
          sum.performance.push_back(value);
          sum.log_indices.push_back(t);
        }
      }
    }
    check(alike, "each case fires what it fires by itself");
    std::size_t samples = 0;
    bool same = whole.replayed_traces == 9000;
    for (const auto& found : whole.statistics) {
      const auto& sum = all[found.transition];
      same = same && found.activations == sum.activations && found.enablings == sum.enablings && found.performance == sum.performance &&
             found.log_indices == sum.log_indices;
      samples += found.performance.size();
    }
    check(same && samples > 9000, "the times of all cases are those of each, in their order: " + std::to_string(samples));
  }
}

}  // namespace

int main() {
  labels_are_split();
  targets_case_by_case();
  cases_made_as_they_are_written();
  rows_with_new_steps();
  times_fitted_in_parts();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PO: all checks passed\n";
  return 0;
}
