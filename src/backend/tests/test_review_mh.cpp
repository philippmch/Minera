// Round MH: a filtered re-mine copies only the cases the filter keeps, the
// variant filters rank by number, the Query view's SQLite load binds cells in
// place; the same answers.
//
// - The variant filters (top variants, coverage, minimum and maximum share,
//   percentage, frequency) on random logs read from XES (as a log and as an
//   uploaded frame) and from CSV (activities holding the \x1f the variant
//   text separates them by, empty ones, a case's rows apart): the cases kept
//   are those of the variant pass as it was (each variant named by its text,
//   counts and activity lists looked up by it, the frame's rows by
//   frame_rows), modelled here.
// - narrow_to_variant_pass: whenever it decides, filter_event_log of the kept
//   cases under without_variant_pass is filter_event_log of the whole log;
//   whole_case_filter, with the case tests added this round (duration,
//   length, first and last step, rework, directly and eventually follows,
//   exact variants): the whole log and the cases it keeps filter alike.
// - The SQLite load: each kind of cell reads back as scalar() gave it.

#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/log_filter.hpp"
#include "minera/log_query.hpp"
#include "minera/xes_event_log_importer.hpp"

#include "../frame_cells.hpp"

#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <memory>
#include <optional>
#include <type_traits>
#include <variant>
#include <sstream>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

std::string two_digits(unsigned value) { return (value < 10 ? "0" : "") + std::to_string(value); }

std::string date_text(unsigned second, bool xes) {
  return "2020-01-" + two_digits(1 + second / 86400 % 28) + (xes ? 'T' : ' ') + two_digits(second / 3600 % 24) + ':' +
         two_digits(second / 60 % 60) + ':' + two_digits(second % 60) + (xes ? ".000+00:00" : "");
}

// A random XES log: few activities, so variants repeat (and tie).
std::string random_xes(std::uint64_t seed) {
  Lcg rng{seed * 7919 + 31};
  const auto alphabet = 2 + rng.next(3);
  const auto count = 3 + rng.next(60);
  const auto longest = 1 + rng.next(5);
  std::ostringstream xes;
  xes << "<?xml version=\"1.0\"?><log>";
  unsigned second = 0;
  for (std::uint32_t t = 0; t < count; ++t) {
    xes << "<trace><string key=\"concept:name\" value=\"c" << t << "\"/>";
    if (rng.next(3) != 0) xes << "<string key=\"channel\" value=\"" << (rng.next(2) ? "web" : "mail") << "\"/>";
    const auto length = 1 + rng.next(longest);
    for (std::uint32_t e = 0; e < length; ++e) {
      second += rng.next(4) == 0 ? rng.next(400000) : rng.next(4000);
      xes << "<event><string key=\"concept:name\" value=\"" << static_cast<char>('a' + rng.next(alphabet)) << "\"/>";
      xes << "<date key=\"time:timestamp\" value=\"" << date_text(second, true) << "\"/>";
      xes << "</event>";
    }
    xes << "</trace>";
  }
  xes << "</log>";
  return xes.str();
}

minera::EventLog xes_log(const std::string& text) {
  std::istringstream in(text);
  return minera::import_xes_event_log(in, minera::XesImportOptions{});
}

minera::EventLog xes_upload(const std::string& text) {
  std::istringstream in(text);
  auto log = minera::import_xes_dataframe_log(in);
  log.dataframe_columns = std::make_shared<minera::DataFrameColumns>(minera::xes_dataframe_columns(log));
  return log;
}

// A random CSV upload whose cases' rows interleave; activities include
// "a\x1f" "b" spellings that write the same variant text as "a", "b".
minera::EventLog csv_upload(std::uint64_t seed) {
  Lcg rng{seed * 104729 + 11};
  static const char* const kActivities[] = {"a", "b", "a\x1f" "b", "c", "b\x1f", "d"};
  const auto alphabet = 2 + rng.next(5);
  const auto count = 3 + rng.next(40);
  struct Row {
    std::uint32_t trace;
    std::string text;
  };
  std::vector<Row> rows;
  unsigned second = 0;
  for (std::uint32_t t = 0; t < count; ++t) {
    const auto length = 1 + rng.next(4);
    for (std::uint32_t e = 0; e < length; ++e) {
      second += rng.next(3000) + 1;
      rows.push_back({t, "c" + std::to_string(t) + ",\"" + kActivities[rng.next(alphabet)] + "\"," +
                             date_text(second, false) + ",R" + std::to_string(rng.next(3))});
    }
  }
  // Some rows of a case later in the file (its rows apart).
  for (std::size_t i = 0; i + 1 < rows.size(); ++i)
    if (rng.next(6) == 0) std::swap(rows[i], rows[i + 1]);
  std::ostringstream csv;
  csv << "case,activity,timestamp,resource\n";
  for (const auto& row : rows) csv << row.text << '\n';
  minera::CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  options.resource_column = "resource";
  std::istringstream in(csv.str());
  return minera::import_csv_event_log(in, options);
}

std::string log_text(const minera::EventLog& log) {
  std::string text = std::to_string(log.traces.size()) + ':';
  for (const auto& trace : log.traces) {
    text += trace.case_id + '[' + std::to_string(trace.attributes.size()) + ']';
    for (const auto& event : trace.events)
      text += event.activity + '@' + event.timestamp + '#' + std::to_string(event.attributes.size()) + ',';
    text += ';';
  }
  return text;
}

template <typename F>
std::string or_error(const F& make) {
  try {
    return make();
  } catch (const std::exception& error) {
    return std::string("error ") + error.what();
  }
}

// The variant pass as it was before this round (each variant named by its
// text), on the cases the first pass kept.
std::vector<char> variant_pass_as_it_was(const minera::EventLog& surviving, const minera::LogFilterOptions& options) {
  const auto& kept = surviving.traces;
  const auto key_of = [](const minera::Trace& trace) {
    std::string key;
    for (const auto& event : trace.events) {
      key.push_back('\x1f');
      key += event.activity;
    }
    return key;
  };
  const bool by_rank = options.top_variants.has_value();
  const bool by_coverage = options.variant_coverage > 0.0;
  const bool by_min_coverage = options.variant_min_coverage.has_value();
  const bool by_max_coverage = options.variant_max_coverage.has_value();
  const bool by_percentage = options.variant_percentage.has_value();
  std::unordered_map<std::string, std::uint64_t> counts;
  std::unordered_map<std::string, std::vector<std::string>> sequences;
  std::vector<std::string> order;
  for (const auto& trace : kept) {
    auto key = key_of(trace);
    if (counts.emplace(key, 0).second) {
      order.push_back(key);
      auto& sequence = sequences[key];
      for (const auto& event : trace.events) sequence.push_back(event.activity);
    }
    ++counts[key];
  }
  if (by_rank || by_coverage || by_percentage)
    std::sort(order.begin(), order.end(), [&](const std::string& a, const std::string& b) {
      if (counts[a] != counts[b]) return counts[a] > counts[b];
      return sequences[b] < sequences[a];
    });
  std::unordered_set<std::string> covered;
  if (by_coverage) {
    const double target = options.variant_coverage * static_cast<double>(kept.size());
    double cumulative = 0.0;
    for (const auto& key : order) {
      covered.insert(key);
      cumulative += static_cast<double>(counts[key]);
      if (cumulative >= target) break;
    }
  }
  std::unordered_set<std::string> percentage_allowed;
  if (by_percentage && !order.empty()) {
    const double target = *options.variant_percentage * static_cast<double>(kept.size());
    double cumulative = 0.0;
    std::size_t boundary = 0;
    for (std::size_t i = 0; i < order.size(); ++i) {
      cumulative += static_cast<double>(counts[order[i]]);
      boundary = i;
      if (cumulative >= target) break;
    }
    for (std::size_t i = 0; i <= boundary; ++i) percentage_allowed.insert(order[i]);
    for (std::size_t i = boundary + 1; i < order.size() && counts[order[i]] == counts[order[boundary]]; ++i)
      percentage_allowed.insert(order[i]);
  }
  const bool frame_ranks = surviving.dataframe_columns && (by_rank || by_min_coverage || by_max_coverage);
  std::unordered_set<std::string> frame_allowed;
  if (frame_ranks) {
    const auto rows = minera::frame_rows(surviving);
    std::unordered_map<const minera::Trace*, std::pair<std::size_t, std::size_t>> extent;
    for (std::size_t i = 0; i < rows.size(); ++i) ++extent.emplace(&rows[i].trace, std::pair<std::size_t, std::size_t>{i, 0}).first->second.second;
    std::unordered_map<std::string, std::uint64_t> frame_counts;
    std::unordered_map<std::string, std::vector<std::string>> frame_sequences;
    std::vector<std::string> frame_order;
    for (const auto& trace : kept) {
      const auto found = extent.find(&trace);
      if (found == extent.end()) continue;
      std::string key;
      std::vector<std::string> sequence;
      for (std::size_t i = found->second.first; i < found->second.first + found->second.second; ++i) {
        key.push_back('\x1f');
        key += rows[i].event.activity;
        sequence.push_back(rows[i].event.activity);
      }
      if (frame_counts.emplace(key, 0).second) {
        frame_order.push_back(key);
        frame_sequences[key] = std::move(sequence);
      }
      ++frame_counts[key];
    }
    std::sort(frame_order.begin(), frame_order.end(), [&](const std::string& a, const std::string& b) {
      if (frame_counts[a] != frame_counts[b]) return frame_counts[a] > frame_counts[b];
      return frame_sequences[b] < frame_sequences[a];
    });
    const double cases = static_cast<double>(kept.size());
    for (std::size_t i = 0; i < frame_order.size(); ++i) {
      if (by_rank && i >= *options.top_variants) break;
      const double share = cases == 0.0 ? 0.0 : static_cast<double>(frame_counts[frame_order[i]]) / cases;
      if (by_min_coverage && share < *options.variant_min_coverage) continue;
      if (by_max_coverage && share > *options.variant_max_coverage) continue;
      frame_allowed.insert(frame_order[i]);
    }
  }
  std::unordered_set<std::string> allowed;
  const double denominator = static_cast<double>(kept.size());
  for (std::size_t i = 0; i < order.size(); ++i) {
    if (frame_ranks) {
      if (counts[order[i]] < options.min_variant_frequency) continue;
      if (by_coverage && !covered.contains(order[i])) continue;
      if (by_percentage && !percentage_allowed.contains(order[i])) continue;
      if (frame_allowed.contains(order[i])) allowed.insert(order[i]);
      continue;
    }
    if (by_rank && i >= *options.top_variants) break;
    if (counts[order[i]] < options.min_variant_frequency) continue;
    if (by_coverage && !covered.contains(order[i])) continue;
    if (by_percentage && !percentage_allowed.contains(order[i])) continue;
    const double share = denominator == 0.0 ? 0.0 : static_cast<double>(counts[order[i]]) / denominator;
    if (by_min_coverage && share < *options.variant_min_coverage) continue;
    if (by_max_coverage && share > *options.variant_max_coverage) continue;
    allowed.insert(order[i]);
  }
  std::vector<char> keep;
  for (const auto& trace : kept) keep.push_back(allowed.contains(key_of(trace)) ? 1 : 0);
  return keep;
}

minera::LogFilterOptions random_variant_options(Lcg& rng) {
  minera::LogFilterOptions options;
  switch (rng.next(7)) {
    case 0: options.top_variants = rng.next(6); break;
    case 1: options.variant_coverage = 0.1 * (1 + rng.next(10)); break;
    case 2: options.variant_min_coverage = 0.02 * rng.next(10); break;
    case 3: options.variant_max_coverage = 0.05 * (1 + rng.next(10)); break;
    case 4: options.variant_percentage = 0.1 * (1 + rng.next(10)); break;
    case 5: options.min_variant_frequency = 2 + rng.next(3); break;
    default:
      options.top_variants = 1 + rng.next(5);
      options.variant_min_coverage = 0.01 * rng.next(5);
      options.min_variant_frequency = rng.next(3);
      break;
  }
  if (rng.next(3) == 0) options.min_variant_frequency = 2;
  return options;
}

// Case tests set beside the variant filters, some changing a case's events.
void add_other_filters(Lcg& rng, minera::LogFilterOptions& options) {
  switch (rng.next(10)) {
    case 0: options.min_length = 2; break;
    case 1: options.max_length = 3; break;
    case 2: options.start_activities = {"a"}; break;
    case 3: options.end_activities = {"b"}; options.end_activities_positive = false; break;
    case 4: options.min_case_duration_seconds = 3000; break;
    case 5: options.rework_activity = "a"; break;
    case 6: options.keep_directly_follows = {{"a", "b"}}; break;
    case 7: options.remove_activities = {"c"}; break;  // changes events: not decided first
    case 8: options.admitted_variants = {{"a", "b"}, {"b"}}; options.admitted_variants_positive = rng.next(2) == 0; break;
    default: break;
  }
}

minera::EventLog subset(const minera::EventLog& log, const std::vector<char>& kept) {
  minera::EventLog result;
  minera::copy_event_log_context(log, result);
  for (std::size_t t = 0; t < log.traces.size(); ++t)
    if (kept[t]) result.traces.push_back(log.traces[t]);
  return result;
}

void check_log(const minera::EventLog& log, const std::string& name, std::uint64_t seed) {
  Lcg rng{seed * 31 + 7};
  for (int round = 0; round < 12; ++round) {
    auto options = random_variant_options(rng);
    add_other_filters(rng, options);
    const auto label = name + " seed " + std::to_string(seed) + " round " + std::to_string(round);
    const auto whole = or_error([&] { return log_text(minera::filter_event_log(log, options)); });
    // The variant pass as it was, on the first pass's cases.
    const auto expected = or_error([&] {
      const auto first = minera::filter_event_log(log, minera::without_variant_pass(options));
      const auto keep = variant_pass_as_it_was(first, options);
      return log_text(subset(first, keep));
    });
    check(whole == expected, label + ": variant pass\n  " + whole + "\n  " + expected);
    // Decided before any case is copied.
    std::vector<char> kept(log.traces.size(), 1);
    if (minera::narrow_to_variant_pass(log, options, kept)) {
      const auto narrowed = or_error([&] {
        return log_text(minera::filter_event_log(subset(log, kept), minera::without_variant_pass(options)));
      });
      check(narrowed == whole, label + ": narrowed\n  " + narrowed + "\n  " + whole);
    }
    // The case tests alone (no variant filter).
    auto tests = minera::without_variant_pass(options);
    if (const auto test = minera::whole_case_filter(tests)) {
      std::vector<char> passing(log.traces.size(), 0);
      for (std::size_t t = 0; t < log.traces.size(); ++t) passing[t] = test(log.traces[t]) ? 1 : 0;
      const auto all = or_error([&] { return log_text(minera::filter_event_log(log, tests)); });
      const auto some = or_error([&] { return log_text(minera::filter_event_log(subset(log, passing), tests)); });
      check(all == some, label + ": whole-case test\n  " + all + "\n  " + some);
    } else {
      check(!tests.remove_activities.empty(), label + ": a case test refused");
    }
  }
}

bool same(const minera::QueryValue& a, const minera::QueryValue& b) {
  if (a.index() != b.index()) return false;
  if (const auto* blob = std::get_if<minera::QueryBlob>(&a)) return blob->hex == std::get<minera::QueryBlob>(b).hex;
  return std::visit(
      [&](const auto& left) {
        using T = std::decay_t<decltype(left)>;
        if constexpr (std::is_same_v<T, minera::QueryBlob>) return false;
        else if constexpr (std::is_same_v<T, std::monostate>) return true;
        else return left == std::get<T>(b);
      },
      a);
}

bool same_rows(const std::vector<std::vector<minera::QueryValue>>& a,
               const std::vector<std::vector<minera::QueryValue>>& b) {
  if (a.size() != b.size()) return false;
  for (std::size_t r = 0; r < a.size(); ++r) {
    if (a[r].size() != b[r].size()) return false;
    for (std::size_t c = 0; c < a[r].size(); ++c)
      if (!same(a[r][c], b[r][c])) return false;
  }
  return true;
}

// Each kind of cell reads back as scalar() gives it.
void check_sqlite_cells() {
  if (!minera::sqlite_log_query_available()) return;
  using minera::AttributeKind;
  using minera::EventAttribute;
  const auto cell = [](const char* value, AttributeKind kind, minera::NativeAttributeValue typed = {}) {
    EventAttribute attribute;
    attribute.key = "x";
    attribute.value = value;
    attribute.kind = kind;
    attribute.typed_value = std::move(typed);
    return std::optional<EventAttribute>(std::move(attribute));
  };
  std::vector<std::pair<std::optional<EventAttribute>, minera::QueryValue>> cases;
  cases.push_back({cell("12", AttributeKind::kInt, std::int64_t{12}), std::int64_t{12}});
  cases.push_back({cell("x", AttributeKind::kString, std::int64_t{-5}), std::int64_t{-5}});
  cases.push_back({cell("18446744073709551615", AttributeKind::kInt, std::uint64_t{18446744073709551615ull}),
                   std::string("18446744073709551615")});
  cases.push_back({cell("7", AttributeKind::kInt, std::uint64_t{7}), std::int64_t{7}});
  cases.push_back({cell("2.5", AttributeKind::kFloat, 2.5), 2.5});
  cases.push_back({cell("true", AttributeKind::kBoolean, true), std::int64_t{1}});
  cases.push_back({cell("2020-01-02", AttributeKind::kDate, minera::NativeDate{"2020-01-02T00:00:00"}),
                   std::string("2020-01-02T00:00:00")});
  cases.push_back({cell("42", AttributeKind::kInt), std::int64_t{42}});
  cases.push_back({cell("4x", AttributeKind::kInt), std::string("4x")});
  cases.push_back({cell("FALSE", AttributeKind::kBoolean), std::int64_t{0}});
  cases.push_back({cell("1.25", AttributeKind::kFloat), 1.25});
  cases.push_back({cell("1.5x", AttributeKind::kFloat), std::string("1.5x")});
  cases.push_back({cell("caf\xc3\xa9 \"q\"", AttributeKind::kString), std::string("caf\xc3\xa9 \"q\"")});
  cases.push_back({cell("", AttributeKind::kString), std::string("")});
  cases.push_back({std::nullopt, std::monostate{}});
  auto null_cell = cell("v", AttributeKind::kString);
  null_cell->is_null = true;
  cases.push_back({null_cell, std::monostate{}});
  cases.push_back({cell("", AttributeKind::kNA), std::monostate{}});
  minera::EventTable table;
  table.columns = {"x"};
  for (const auto& [value, expected] : cases) table.rows.push_back({value});
  minera::LogQueryRows rows;
  rows.columns = table.columns;
  rows.row_count = table.rows.size();
  rows.event_index_column = "__minera_event_index";
  rows.scan = [&](const std::function<void(const minera::EventTable::Row&)>& consume) {
    // Each row a copy that is gone once consumed: a text bound in place
    // must be read before the next row.
    for (const auto& row : table.rows) {
      const minera::EventTable::Row copy = row;
      consume(copy);
    }
  };
  const minera::LogQueryDatabase database(rows);
  const auto result = database.query("SELECT x FROM dataframe ORDER BY __minera_event_index");
  check(result.rows.size() == cases.size(), "sqlite: every row");
  for (std::size_t i = 0; i < cases.size() && i < result.rows.size(); ++i)
    check(same(result.rows[i][0], cases[i].second), "sqlite: cell " + std::to_string(i));
  // The one-off query loads the same way.
  minera::LogQueryTable one{table, "__minera_event_index"};
  one.table.columns.push_back("__minera_event_index");
  for (std::size_t i = 0; i < one.table.rows.size(); ++i) {
    EventAttribute index;
    index.key = "__minera_event_index";
    index.value = std::to_string(i);
    index.kind = AttributeKind::kInt;
    index.typed_value = static_cast<std::int64_t>(i);
    one.table.rows[i].push_back(index);
  }
  const auto again = minera::query_log_sqlite(one, "SELECT x FROM dataframe ORDER BY __minera_event_index");
  check(same_rows(again.rows, result.rows), "sqlite: one-off load");
  // The database answers again after a query that fails.
  try {
    (void)database.query("SELECT nothing FROM dataframe");
    check(false, "sqlite: a missing column fails");
  } catch (const std::exception&) {
  }
  check(same(database.query("SELECT COUNT(*) FROM dataframe").rows.at(0).at(0),
             minera::QueryValue(static_cast<std::int64_t>(cases.size()))),
        "sqlite: answers after an error");
}

}  // namespace

int main() {
  for (std::uint64_t seed = 0; seed < 40; ++seed) {
    const auto text = random_xes(seed);
    check_log(xes_log(text), "xes log", seed);
    check_log(xes_upload(text), "xes upload", seed);
    check_log(csv_upload(seed), "csv upload", seed);
  }
  // A log of one variant per case, ranked by activity lists alone.
  {
    std::ostringstream xes;
    xes << "<?xml version=\"1.0\"?><log>";
    for (int t = 0; t < 400; ++t) {
      xes << "<trace><string key=\"concept:name\" value=\"u" << t << "\"/>";
      for (int e = 0, n = t; e < 4; ++e, n /= 5)
        xes << "<event><string key=\"concept:name\" value=\"s" << n % 5 << "\"/><date key=\"time:timestamp\" value=\""
            << date_text(static_cast<unsigned>(t * 100 + e), true) << "\"/></event>";
      xes << "</trace>";
    }
    xes << "</log>";
    check_log(xes_log(xes.str()), "distinct variants", 1);
    check_log(xes_upload(xes.str()), "distinct variants upload", 2);
  }
  check_sqlite_cells();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "round MH checks passed\n";
  return 0;
}
