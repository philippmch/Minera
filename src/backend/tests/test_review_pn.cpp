// Round PN: the Transform view on any log.
//
// - A request's helper threads are watched with it.
// - Waiting work: every wait once, also where times tie, are missing or not in
//   order; how many cases waited at any moment.
// - Prediction targets and the cuts before an activity read a table's columns
//   as numbers and find what they find in its frame (an empty case of a name
//   the log has already makes them read that).
// - The trie of a table is the one its cases give.
// - Prefixes of every length are cases of their own; whole cases are shared.

#include "../parallel_parts.hpp"
#include "../tools/memory_watch.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/log_to_target.hpp"
#include "minera/log_util.hpp"
#include "minera/trie.hpp"
#include "minera/waiting_work.hpp"

#include <algorithm>
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <new>
#include <random>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

minera::EventLog table(const std::string& text) {
  minera::CsvImportOptions options;
  options.case_id_column = "case_id";
  options.activity_column = "activity";
  options.timestamp_column = "timestamp";
  std::istringstream input(text);
  return minera::import_csv_event_data(input, options).log;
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

#if defined(__linux__) || defined(__APPLE__)
void helpers_are_watched() {
  watch_memory_from_now_on(std::uint64_t{520} << 20, [] {}, [] { throw std::bad_alloc(); });
  const auto fill = [](std::size_t threads, std::size_t megabytes) {
    minera::detail::in_parallel_parts(threads, 1, [&](std::size_t begin, std::size_t) {
      // The calling thread takes the first part and holds nothing.
      std::vector<std::vector<char>> held;
      if (begin != 0)
        for (std::size_t n = 0; n < megabytes; ++n) held.emplace_back(std::size_t{1} << 20, 'x');
    });
  };
  {
    const MemoryWatchScope watched(true);
    fill(2, 8);
    check(!watched.refused(), "a little memory on a helper thread");
    bool stopped = false;
    try {
      fill(2, 700);
    } catch (const std::bad_alloc&) {
      stopped = true;
    }
    // One core has no helper: the calling thread does both parts.
    check(stopped == watched.refused(), "a helper thread's refusal is the request's");
    check(stopped || std::thread::hardware_concurrency() < 2, "a helper thread is stopped before the machine is full");
  }
  {
    const MemoryWatchScope watched(false);
    fill(2, 500);
    check(!watched.refused(), "a request that is not watched has helpers that are not");
  }
  watch_memory_from_now_on(0, nullptr, nullptr);
}
#endif

void waits() {
  auto log = table(
      "case_id,activity,timestamp\n"
      "a,Order,2024-01-01T08:00:00\na,Pack,2024-01-01T10:00:00\na,Ship,2024-01-01T10:00:00\na,Pay,2024-01-02T10:00:00\n"
      "b,Order,2024-01-01T09:00:00\nb,Ship,2024-01-01T10:00:00\n"
      "c,Ship,2024-01-01T12:00:00\nc,Order,2024-01-01T09:30:00\n"
      "d,Order,2024-01-01T08:00:00\n");
  minera::Event untimed;
  untimed.activity = "Pay";
  log.traces[2].events.push_back(untimed);
  const auto work = minera::find_waiting_work(log, 10);
  constexpr std::int64_t kHour = 3600'000'000;
  const std::int64_t eight = 1704096000'000'000;
  check(work.waits == 4 && work.events_left_out == 1, "four waits, one event without a time, not " + std::to_string(work.waits) + ", " + std::to_string(work.events_left_out));
  check(work.first == eight && work.last == eight + 26 * kHour, "from the first wait to the end of the last");
  check(work.peak_open == 3 && work.peak == eight + 3 * kHour / 2, "all three wait at half past nine");
  std::string curve;
  for (const auto cases : work.open) curve += std::to_string(cases) + ' ';
  check(work.open.size() == 10 && work.open[0] == 3 && work.open[1] == 2 && work.open[2] == 1 && work.open.back() == 1, "over time: " + curve);
  const auto all = work.at(work.peak, 0, 25);
  check(all.cases == 3 && all.shown.size() == 3 && log.traces[all.shown[0].trace].case_id == "a" &&
            log.traces[all.shown[2].trace].case_id == "c" && work.activities[all.shown[2].to] == "Ship",
        "the longest waiting first");
  check(all.hand_offs.size() == 2 && work.activities[all.hand_offs[0].to] == "Ship" && all.hand_offs[0].cases == 2, "for what");
  check(work.at(work.peak, 1, 1).shown.size() == 1 && work.at(work.peak, 1, 1).shown[0].since == eight + kHour, "a page of them");
  check(work.at(work.peak, 9, 25).shown.empty() && work.at(work.peak, 9, 25).cases == 3, "a page beyond them");
  check(work.at(eight + 2 * kHour, 0, 9).cases == 2, "who starts again at once waits for the next step");
  check(work.at(eight - 1, 0, 9).cases == 0 && work.at(work.last, 0, 9).cases == 0, "nobody before and after");
  std::string rows;
  check(minera::write_waits_csv(log, [&](std::string_view piece) { rows += piece; return true; }), "the rows are taken");
  check(rows == "case,finished,waiting_for,since,until,wait_seconds\n"
                "a,Order,Pack,2024-01-01T08:00:00,2024-01-01T10:00:00,7200\n"
                "a,Ship,Pay,2024-01-01T10:00:00,2024-01-02T10:00:00,86400\n"
                "b,Order,Ship,2024-01-01T09:00:00,2024-01-01T10:00:00,3600\n"
                "c,Order,Ship,2024-01-01T09:30:00,2024-01-01T12:00:00,9000\n",
        "every wait as a row:\n" + rows);
  check(!minera::write_waits_csv(log, [](std::string_view) { return false; }), "nobody reads on");
  const auto none = minera::find_waiting_work(table("case_id,activity,timestamp\na,Order,2024-01-01\nb,Order,2024-01-01\n"));
  check(none.waits == 0 && none.open.empty() && none.at(0, 0, 25).cases == 0, "a log without waits");
}

// The curve and any moment against the waits counted one by one.
void waits_of_many() {
  const auto log = orders(30'000, 9);
  const auto work = minera::find_waiting_work(log, 24);
  std::uint64_t waits = 0;
  std::map<std::int64_t, std::int64_t> changes;
  for (std::size_t t = 0; t + 1 < work.offsets.size(); ++t)
    for (auto i = work.offsets[t] + 1; i < work.offsets[t + 1]; ++i) {
      check(work.times[i - 1] <= work.times[i], "a case's steps in the order of their times");
      if (work.times[i - 1] == work.times[i]) continue;
      ++waits;
      ++changes[work.times[i - 1]];
      --changes[work.times[i]];
    }
  std::int64_t open = 0, most = 0, busiest = 0;
  bool same = true;
  std::mt19937 random(7);
  for (const auto& [time, change] : changes) {
    open += change;
    if (open > most) {
      most = open;
      busiest = time;
    }
    const bool look = random() % 40 == 0;
    if (look) same = same && work.at(time, 0, 3).cases == static_cast<std::uint64_t>(open);
  }
  check(waits == work.waits && same, "every moment has the cases that wait then");
  check(static_cast<std::uint64_t>(most) == work.peak_open && work.at(work.peak, 0, 1).cases == work.peak_open && busiest == work.peak,
        "the busiest moment");
  check(*std::max_element(work.open.begin(), work.open.end()) == work.peak_open, "is in the curve");
}

std::string target(const minera::EventLog& log, minera::LogToTargetVariant variant, const std::string& activity, const std::string& time,
                   std::vector<std::string> asked = {}) {
  return said([&] {
    minera::LogToTargetOptions options;
    options.variant = variant;
    options.activity_key = activity;
    options.timestamp_key = time;
    options.activities = std::move(asked);
    const auto result = minera::log_to_target(log, options);
    std::ostringstream out;
    out.precision(17);
    for (const auto& name : result.classes) out << name << '|';
    for (const auto& rows : result.rows) {
      if (rows.empty()) continue;
      for (const auto& row : rows)
        for (const auto value : row) out << value << ' ';
      out << '\n';
    }
    return out.str();
  });
}

void targets_by_numbers() {
  const auto log = orders(400, 9), by_frame = framed(log);
  using Variant = minera::LogToTargetVariant;
  for (const std::string key : {"activity", "concept:name", "clerk", "team", "desk", "level", "begun", "nothing"})
    check(target(log, Variant::NEXT_ACTIVITY, key, "timestamp") == target(by_frame, Variant::NEXT_ACTIVITY, key, "timestamp"),
          "the next " + key);
  check(target(log, Variant::NEXT_ACTIVITY, "level", "timestamp").starts_with("0|1|2|"), "levels are numbers");
  check(target(log, Variant::NEXT_ACTIVITY, "activity", "timestamp", {"Pay", "Ship"}) ==
            target(by_frame, Variant::NEXT_ACTIVITY, "activity", "timestamp", {"Pay", "Ship"}), "steps asked for");
  for (const auto variant : {Variant::NEXT_TIME, Variant::REMAINING_TIME})
    for (const std::string key : {"timestamp", "time:timestamp", "begun", "level", "clerk", "nothing"})
      check(target(log, variant, "activity", key) == target(by_frame, variant, "activity", key), "times of " + key);
}

std::string cut(const minera::EventLog& log, const std::string& activity, const std::string& key, const std::string& time) {
  return said([&] {
    minera::LogUtilityOptions options;
    options.activity_key = key;
    options.timestamp_key = time;
    const auto until = minera::get_log_traces_until_activity(log, activity, options);
    std::string out;
    for (std::size_t t = 0; t < until.log.traces.size(); ++t)
      out += until.log.traces[t].case_id + ' ' + std::to_string(until.log.traces[t].events.size()) + ' ' + until.elapsed_literals[t] + '\n';
    const auto several = minera::get_log_traces_to_activities(log, {activity, "Send", "Appeal"}, options);
    for (std::size_t i = 0; i < several.logs.size(); ++i) {
      out += several.activities[i] + ':';
      for (const auto& trace : several.logs[i].traces) out += ' ' + trace.case_id + '/' + std::to_string(trace.events.size());
    }
    return out;
  });
}

void cuts_by_numbers() {
  const auto log = orders(400, 9), by_frame = framed(log);
  bool any = false;
  for (const std::string activity : {"Pay", "Notify", "p3", "north", "1", "Nothing"})
    for (const std::string key : {"activity", "clerk", "team", "level", "begun", "none"})
      for (const std::string time : {"timestamp", "begun", "level", "clerk", "none"}) {
        const auto plain = cut(log, activity, key, time);
        any = any || plain.size() > 1000;
        check(plain == cut(by_frame, activity, key, time), "cut before " + activity + " in " + key + ", time " + time);
      }
  check(any, "cases are cut");
}

void trie_by_ways() {
  const auto log = orders(400, 9);
  const auto model = minera::discover_trie(log, {});
  std::set<std::vector<std::string>> ways;
  for (const auto& trace : log.traces) {
    std::vector<std::string> way;
    for (const auto& event : trace.events) way.push_back(event.activity);
    ways.insert(way);
  }
  std::set<std::vector<std::string>> found;
  std::vector<std::string> path;
  const std::function<void(const minera::TrieNode&)> walk = [&](const minera::TrieNode& node) {
    if (node.final) found.insert(path);
    for (const auto& child : node.children) {
      path.push_back(child.label);
      walk(child);
      path.pop_back();
    }
  };
  walk(model.root);
  check(found == ways && model.distinct_variants == ways.size() && model.input_traces == log.traces.size() && !model.truncated,
        "the trie holds each way once");
  minera::TrieOptions two;
  two.max_path_length = 2;
  const auto cut = minera::discover_trie(log, two);
  check(cut.truncated && cut.input_traces == log.traces.size(), "a trie of two steps is cut");
}

void prefixes() {
  const auto log = orders(50, 9);
  const auto counts = minera::count_every_prefix(log);
  const auto all = minera::get_every_prefix(log);
  check(counts.cases == log.event_count() && all.traces.size() == counts.cases && all.event_count() == counts.events, "one per event");
  std::set<std::string> names;
  for (const auto& trace : all.traces) names.insert(trace.case_id);
  check(names.size() == all.traces.size() && names.contains("k0 (first 1)") && names.contains("k0 (first 2)"), "named after case and length");
  check(all.traces[0].events.size() == 1 && all.traces[1].events.size() == 2, "from one event on");
  check(minera::get_every_prefix(log, 7).traces.size() == 7, "as many as asked for");

  auto split = minera::split_log_train_test(log, 0.5, 3);
  check(split.training.traces.size() + split.testing.traces.size() == log.traces.size() && !split.training.traces.empty(), "a split");
  auto& own = split.training.traces.front();
  const auto source = std::find_if(log.traces.begin(), log.traces.end(), [&](const auto& trace) { return trace.case_id == own.case_id; });
  check(source != log.traces.end() && own.events.shares(source->events), "holds its cases with the log");
  own.events[0].activity = "Other";
  check(source->events[0].activity != "Other", "and changes only its own");
  const auto three = minera::get_log_prefixes(log, 3);
  bool short_enough = true;
  for (const auto& trace : three.traces) short_enough = short_enough && trace.events.size() <= 3;
  check(short_enough && three.traces.size() == log.traces.size(), "prefixes of one length");
}

}  // namespace

int main() {
#if defined(__linux__) || defined(__APPLE__)
  helpers_are_watched();
#endif
  waits();
  waits_of_many();
  targets_by_numbers();
  cuts_by_numbers();
  trie_by_ways();
  prefixes();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review PN: all checks passed\n";
  return 0;
}
