// Round PM: the organizational tools and the search for links read a table's
// columns as numbers.
//
// - coded_columns holds what the frame holds, and declines a log whose frame's
//   rows it cannot number.
// - Every tool finds in the numbers what it finds in the frame. An empty case
//   of a name the log has already says nothing, but makes the tools read the
//   frame.
// - Roles are found in an organization of more than 256 people.

#include "../coded_columns.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/link_analysis.hpp"
#include "minera/local_diagnostics.hpp"
#include "minera/network_analysis.hpp"
#include "minera/organizational_mining.hpp"
#include "minera/organizational_sna_everyday.hpp"
#include "minera/resource_profiles.hpp"
#include "minera/role_discovery.hpp"

#include <cmath>
#include <functional>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

using minera::detail::CodedColumn;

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

void columns() {
  const auto log = orders(5000, 12);
  const auto coded = minera::detail::coded_columns(log, {"clerk", "desk", "time:timestamp", "case:concept:name"});
  check(coded.has_value(), "the columns of a plain table");
  if (!coded) return;
  check(coded->rows == log.event_count() && coded->case_rows.size() == log.traces.size() + 1, "every row and case");
  const auto &clerk = coded->at("clerk"), &desk = coded->at("desk"), &time = coded->at("time:timestamp");
  check(clerk.values.size() == 12 && clerk.missing && clerk.one_kind && !clerk.times, "the clerks");
  check(desk.values.size() == 5 && desk.missing && desk.one_kind, "the desks");
  check(time.times && !time.missing && time.codes.empty(), "the times");
  check(coded->at("case:concept:name").cases, "the cases");
  bool same = true;
  std::size_t row = 0;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    same = same && coded->case_rows[t] == row;
    for (const auto& event : log.traces[t].events) {
      const auto* own = event.attribute("clerk");
      const auto code = clerk.codes[row];
      same = same && (code == CodedColumn::kMissing ? !own || own->empty() : own && *own == clerk.values[code].text);
      same = same && coded->at("case:concept:name").codes[row] == t;
      ++row;
    }
  }
  check(same, "every row says what its event says");
  std::uint64_t all = 0;
  std::size_t last = 0;
  bool ordered = true;
  for (const auto& like : minera::detail::alike_rows(*coded, {&clerk, &desk})) {
    ordered = ordered && (all == 0 || like.row > last);
    last = like.row;
    all += like.count;
  }
  check(all == coded->rows && ordered, "alike rows count all rows, the first of each in order");
  check(!minera::detail::coded_columns(framed(log), {"clerk"}), "two cases of one name are read by the frame");
  check(minera::detail::coded_instant(-1).seconds == -1 && minera::detail::coded_instant(-1).nanoseconds == 999999999,
        "a time before 1970");
}

// What `tell` says of the log read as numbers and by its frame, refusals too.
void both(const std::string& what, const minera::EventLog& log, const minera::EventLog& other,
          const std::function<std::string(const minera::EventLog&)>& tell) {
  const auto said = [&](const minera::EventLog& of) {
    try {
      return tell(of);
    } catch (const std::invalid_argument& error) {
      return std::string("refused: ") + error.what();
    }
  };
  const auto a = said(log), b = said(other);
  check(a == b, what + "\n  " + a.substr(0, 200) + "\n  " + b.substr(0, 200));
  check(a.size() > 20, what + " says something");
}

void profiles(const minera::EventLog& log, const minera::EventLog& other) {
  using Metric = minera::ResourceProfileMetric;
  for (const auto metric : {Metric::kDistinctActivities, Metric::kActivityFrequency, Metric::kActivityCompletions, Metric::kCaseCompletions,
                            Metric::kFractionCaseCompletions, Metric::kAverageWorkload, Metric::kMultitasking,
                            Metric::kAverageDurationActivity, Metric::kAverageCaseDuration, Metric::kInteractionTwoResources,
                            Metric::kSocialPosition})
    for (const bool bounded : {false, true})
      for (const std::string who : {"clerk", "desk", "nobody"}) {
        minera::ResourceProfilesOptions options;
        options.metric = metric;
        options.resource_attribute = who;
        options.start_timestamp_attribute = "begun";
        options.activity = metric == Metric::kActivityFrequency || metric == Metric::kAverageDurationActivity ? "Send" : "";
        if (metric == Metric::kInteractionTwoResources) {
          options.resource = "p3";
          options.resource2 = "p4";
        }
        if (bounded || metric == Metric::kMultitasking || metric == Metric::kAverageWorkload) {
          options.t1 = "2024-03-12";
          options.t2 = "2024-03-20T12:00:00";
        }
        both("profile " + std::string(minera::resource_profile_metric_name(metric)) + " of " + who + (bounded ? " within days" : ""), log, other,
             [&](const minera::EventLog& of) {
               auto result = minera::discover_resource_profiles(of, options);
               result.diagnostics.trace_count = 0;
               return minera::resource_profiles_json(result);
             });
      }
}

std::string told(double number) {
  std::ostringstream text;
  text.precision(17);
  text << number;
  return text.str();
}

void networks(const minera::EventLog& log, const minera::EventLog& other) {
  for (const std::string node : {"clerk", "desk", "team"})
    for (const std::string by : {"time:timestamp", "level", "activity"})
      for (const bool hours : {false, true}) {
        minera::NetworkAnalysisOptions options;
        options.source_node_attribute = node;
        options.target_node_attribute = hours ? "team" : node;
        options.sorting_attribute = by;
        options.include_performance = true;
        options.business_hours = hours;
        both("network of " + node + " by " + by + (hours ? " in business hours" : ""), log, other, [&](const minera::EventLog& of) {
          const auto result = minera::discover_network_analysis(of, options);
          std::string text = std::to_string(result.diagnostics.link_count) + result.diagnostics.message;
          for (const auto& edge : result.edges) {
            text += edge.source + ">" + edge.target + ":" + edge.activity + std::to_string(edge.count);
            for (const auto value : edge.performance) text += "," + told(value);
          }
          return text;
        });
      }
}

void groups(const minera::EventLog& log, const minera::EventLog& other) {
  for (const std::string group : {"team", "desk", "case:concept:name", "org:group"})
    for (const bool named : {false, true}) {
      if (group == "case:concept:name" && !named) continue;
      minera::LocalDiagnosticsOptions options;
      options.resource_attribute = "clerk";
      options.group_attribute = group;
      if (named) options.explicit_groups = {{"one", {"p1", "p2", "p3"}}, {"two", {"p3", "p5"}}};
      both("groups by " + group + (named ? ", named" : ""), log, other, [&](const minera::EventLog& of) {
        auto result = minera::discover_local_diagnostics(of, options);
        result.diagnostics.trace_count = 0;
        return minera::local_diagnostics_json(result);
      });
    }
}

void roles(const minera::EventLog& log, const minera::EventLog& other) {
  for (const auto variant : {minera::RoleDiscoveryVariant::kLog, minera::RoleDiscoveryVariant::kPandas})
    for (const std::string who : {"clerk", "desk"}) {
      minera::RoleDiscoveryOptions options;
      options.variant = variant;
      options.resource_attribute = who;
      both("roles of " + who, log, other, [&](const minera::EventLog& of) {
        std::string text;
        for (const auto& role : minera::discover_roles(of, options).roles) {
          for (const auto& activity : role.activities) text += activity + ",";
          for (const auto& resource : role.resources) text += resource.name + "=" + std::to_string(resource.count) + ";";
        }
        return text;
      });
    }
}

void social(const minera::EventLog& log, const minera::EventLog& other) {
  using Variant = minera::OrganizationalSnaVariant;
  for (const auto variant : {Variant::kHandover, Variant::kWorkingTogether, Variant::kSubcontracting, Variant::kJointActivities,
                             Variant::kHandoverPandas, Variant::kWorkingTogetherPandas, Variant::kSubcontractingPandas,
                             Variant::kJointActivitiesPandas})
    for (const std::string who : {"clerk", "level"}) {
      minera::OrganizationalSnaOptions options;
      options.variant = variant;
      options.resource_attribute = who;
      options.n = who == "level" ? 3 : 2;
      if (variant == Variant::kHandover || variant == Variant::kHandoverPandas) options.beta = 0.5;
      const auto a = minera::discover_organizational_sna_skipping_missing_resources(log, options),
                 b = minera::discover_organizational_sna_skipping_missing_resources(other, options);
      const auto what = "social network " + std::to_string(static_cast<int>(variant)) + " of " + who;
      // These are shares of the cases, and `other` has one more.
      const bool shares = variant == Variant::kWorkingTogether || variant == Variant::kSubcontracting || variant == Variant::kSubcontractingPandas;
      const double more = shares ? static_cast<double>(other.trace_count()) / static_cast<double>(log.trace_count()) : 1.0;
      bool same = a.resources == b.resources && a.edges.size() == b.edges.size() && !a.edges.empty();
      for (std::size_t i = 0; same && i < a.edges.size(); ++i)
        same = a.edges[i].source == b.edges[i].source && a.edges[i].target == b.edges[i].target &&
               (shares ? std::abs(a.edges[i].weight - b.edges[i].weight * more) < 1e-9 : a.edges[i].weight == b.edges[i].weight);
      check(same, what);
    }
}

void links(const minera::EventLog& log, const minera::EventLog& other) {
  const std::vector<std::pair<std::string, std::string>> pairs = {
      {"case_id", "case_id"}, {"clerk", "clerk"}, {"desk", "level"}, {"desk", "desk"}, {"team", "clerk"}, {"clerk", "desk"}};
  for (const auto& [out, in] : pairs)
    for (const bool first : {false, true})
      for (const bool forward : {false, true})
        for (const std::size_t most : {std::size_t{40}, std::size_t{1000000}}) {
          minera::LinkAnalysisOptions options;
          options.out_column = out;
          options.in_column = in;
          options.keep_first_occurrence = first;
          options.look_forward = forward;
          options.max_links = most;
          both("links of " + out + " and " + in + (first ? ", the first" : "") + (forward ? " after it" : "") + ", at most " + std::to_string(most),
               log, other, [&](const minera::EventLog& of) { return minera::link_analysis_json(minera::discover_link_analysis(of, options)); });
        }
}

}  // namespace

int main() {
  columns();
  const auto log = orders(60, 7);
  const auto other = framed(log);
  check(log.traces.size() == 60 && log.dataframe_columns, "a table of 60 cases");
  profiles(log, other);
  networks(log, other);
  groups(log, other);
  roles(log, other);
  social(log, other);
  links(log, other);
  minera::RoleDiscoveryOptions options;
  options.resource_attribute = "clerk";
  const auto many = minera::discover_roles(orders(900, 997), options);
  check(many.diagnostics.resource_count > 256, "the roles of " + std::to_string(many.diagnostics.resource_count) + " people");
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PM: all checks passed\n";
  return 0;
}
