#undef NDEBUG
// Round PX: opening a big log whose steps have a start and an end.
//
// - The pandas frame's order by a start column of dates, worked out case by
//   case on several threads, is that of one sort of the whole frame by start,
//   time and row (a gap last), written out here. Random logs: gaps in both
//   columns, nanoseconds, equal times, the option that begins a step without a
//   start when it ends. Starts with and without a zone, and a start that is no
//   date, keep the frame's own sort.
// - The eventually-follows pairs counted case by case are those of the pair
//   frame (xes_pandas_tp), activity by activity.

#include "minera/active_event_source.hpp"
#include "minera/blank_starts.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"
#include "minera/frame_dfg.hpp"
#include "minera/timestamp.hpp"
#include "minera/xes_event_log_importer.hpp"

#include "../tools/start_pairs.hpp"
#include "../xes_frame_typed.hpp"

#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
#include <optional>
#include <random>
#include <sstream>
#include <string>
#include <tuple>
#include <utility>
#include <variant>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

std::string two(unsigned value) { return (value < 10 ? "0" : "") + std::to_string(value); }

// The log as an upload's pandas frame holds it.
minera::EventLog frame_log(const std::string& text) {
  std::istringstream input(text);
  return minera::ActiveEventSource::from_xes_frame(minera::import_xes_event_log(input, minera::XesImportOptions{}),
                                                   {"px.xes", "xes", text})
      .checked_log();
}

std::string xes_text(unsigned seed, int cases, bool gaps, bool text_start = false) {
  std::mt19937 random(seed);
  const auto draw = [&](unsigned below) { return static_cast<unsigned>(random() % below); };
  const auto when = [&](const char* zone) {
    std::string text = "2024-02-" + two(1 + draw(5));
    text += "T1" + std::to_string(draw(3));
    text += ":" + two(15 * draw(4)) + ":00";
    if (draw(4) == 0) text += ".12345678" + std::to_string(draw(3));
    return text + zone;
  };
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  for (int c = 0; c < cases; ++c) {
    text += "<trace><string key=\"concept:name\" value=\"c" + std::to_string(draw(50)) + "-" + std::to_string(c) + "\"/>\n";
    const auto events = 1 + draw(6);
    for (unsigned e = 0; e < events; ++e) {
      text += "<event><string key=\"concept:name\" value=\"" + std::string(1, static_cast<char>('A' + draw(5))) + "\"/>";
      if (!gaps || draw(10)) text += "<date key=\"time:timestamp\" value=\"" + when("+01:00") + "\"/>";
      if (!gaps || draw(4)) text += "<date key=\"start_timestamp\" value=\"" + when("+02:00") + "\"/>";
      text += "</event>\n";
    }
    text += "</trace>\n";
  }
  if (text_start)
    text += "<trace><string key=\"concept:name\" value=\"last\"/><event><string key=\"concept:name\" value=\"A\"/>"
            "<date key=\"time:timestamp\" value=\"2024-02-01T10:00:00+01:00\"/>"
            "<string key=\"start_timestamp\" value=\"later\"/></event></trace>\n";
  return text + "</log>\n";
}

void starts_order_the_cases(unsigned seed, int cases, bool gaps, bool begin_at_end) {
  const auto what = "starts of seed " + std::to_string(seed) + ": ";
  std::optional<minera::BlankStartsAtEndScope> scope;
  if (begin_at_end) scope.emplace();
  const auto log = frame_log(xes_text(seed, cases, gaps));
  const auto order = minera::frame_dfg_start_order(log);
  check(order && order->order.size() == log.traces.size() && order->subtraction_error.empty(), what + "an order");
  if (!order) return;
  bool ordered = true, started = true;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& events = log.traces[t].events;
    // Start, then time, then row; what is missing comes last.
    using Key = std::tuple<bool, std::int64_t, std::uint32_t, bool, std::int64_t, std::uint32_t, std::size_t, std::size_t>;
    std::vector<Key> keys;
    for (std::size_t e = 0; e < events.size(); ++e) {
      const auto time = minera::parse_timestamp_exact(events[e].timestamp);
      std::optional<minera::ParsedExactTimestamp> start;
      for (const auto& attribute : events[e].attributes)
        if (attribute.key == "start_timestamp") start = minera::parse_timestamp_exact(attribute.value);
      if (!start && begin_at_end) start = time;
      const auto& found = order->start[t][e];
      started = started && found.has_value() == start.has_value() &&
                (!start || (found->seconds == start->seconds && found->nanoseconds == start->nanoseconds));
      keys.emplace_back(!start, start ? start->seconds : 0, start ? start->nanoseconds : 0, !time, time ? time->seconds : 0,
                        time ? time->nanoseconds : 0, events[e].input_order, e);
    }
    std::sort(keys.begin(), keys.end());
    std::vector<std::size_t> sequence;
    for (const auto& key : keys) sequence.push_back(std::get<7>(key));
    ordered = ordered && sequence == order->order[t];
  }
  check(ordered, what + "each case's order");
  check(started, what + "each step's start");
}

void odd_starts_keep_the_frames_sort() {
  for (const bool text : {false, true}) {
    auto log = frame_log(xes_text(11, 40, false, text));
    if (!text)
      for (auto& attribute : log.traces[5].events[0].attributes)
        if (attribute.key == "start_timestamp") attribute.value = "2024-02-03T09:00:00", attribute.typed_value = std::monostate{};
    try {
      const auto order = minera::frame_dfg_start_order(log);
      check(order && order->rank.size() == log.traces.size() && order->rank[3].size() == log.traces[3].events.size(),
            "ranks of the whole frame");
      check(text == !order->subtraction_error.empty(), "a start that is no date is told");
    } catch (const std::exception&) {
      // pandas' own refusal to sort such a column.
    }
  }
}

void pairs_are_those_of_the_frame(unsigned seed, std::size_t rows, bool apart) {
  const auto what = "pairs of seed " + std::to_string(seed) + ": ";
  std::mt19937 random(seed);
  const auto draw = [&](std::size_t below) { return static_cast<std::size_t>(random() % below); };
  const std::vector<std::string> names = {"A", "B", "C", "D", "not in the graph"};
  std::istringstream input(
      "<log><trace><event><string key=\"concept:name\" value=\"A\"/></event><event><string key=\"concept:name\" value=\"B\"/>"
      "</event><event><string key=\"concept:name\" value=\"C\"/></event><event><string key=\"concept:name\" value=\"D\"/>"
      "</event></trace></log>");
  const auto graph = minera::discover_directly_follows_graph(minera::import_xes_event_log(input, minera::XesImportOptions{}));
  using minera::detail::PlusCell;
  using minera::detail::PlusCellKind;
  using minera::detail::XesFrameDtype;
  minera::detail::XesTypedColumn cases{XesFrameDtype::kString, {}}, times{XesFrameDtype::kDatetime, {}}, starts = times;
  std::vector<const std::string*> activity;
  const auto date = [&](std::int64_t from) {
    PlusCell cell;
    cell.kind = draw(8) ? PlusCellKind::kTimestamp : PlusCellKind::kNaT;
    if (cell.kind == PlusCellKind::kTimestamp) cell.micros = from + static_cast<std::int64_t>(draw(6)) * 1'000'000;
    return cell;
  };
  for (std::size_t row = 0; row < rows; ++row) {
    PlusCell name;
    name.kind = PlusCellKind::kText;
    // Cases in blocks, or their rows mixed.
    name.text = "case " + std::to_string(apart ? row / 5 : draw(rows / 5 + 1));
    cases.cells.push_back(name);
    times.cells.push_back(date(3'000'000));
    starts.cells.push_back(date(0));
    const auto at = draw(names.size() + 1);
    activity.push_back(at < names.size() ? &names[at] : nullptr);
  }
  std::vector<std::pair<std::size_t, std::size_t>> kept;
  (void)minera::detail::xes_pandas_tp(cases, times, starts, "datetime64[us, UTC]", "datetime64[us, UTC]", nullptr, &kept);
  std::map<std::pair<std::size_t, std::size_t>, std::uint64_t> expected;
  for (const auto& [i, j] : kept) {
    if (!activity[i] || !activity[j]) continue;
    const auto from = graph.activity_id(*activity[i]), to = graph.activity_id(*activity[j]);
    if (from && to) ++expected[{*from, *to}];
  }
  const auto edges = minera::count_xes_start_pairs(cases, times, starts, activity, graph);
  check(edges.has_value() && !expected.empty(), what + "counted");
  if (!edges) return;
  bool alike = edges->size() == expected.size();
  auto next = expected.begin();
  for (std::size_t at = 0; alike && at < edges->size(); ++at, ++next)
    alike = std::pair{(*edges)[at].source, (*edges)[at].target} == next->first && (*edges)[at].count == next->second;
  check(alike, what + "the same pairs in the same order");

  // A case without a name, or a start that is text, is left to the frame.
  cases.cells[rows / 2].kind = PlusCellKind::kNaN;
  check(!minera::count_xes_start_pairs(cases, times, starts, activity, graph), what + "a gap among the cases");
  cases.cells[rows / 2].kind = PlusCellKind::kText;
  starts.dtype = XesFrameDtype::kString;
  check(!minera::count_xes_start_pairs(cases, times, starts, activity, graph), what + "starts of text");
}

}  // namespace

int main() {
  for (unsigned seed = 1; seed <= 20; ++seed) starts_order_the_cases(seed, 60, seed % 2 == 0, seed % 4 >= 2);
  starts_order_the_cases(21, 9'000, true, true);
  starts_order_the_cases(22, 9'000, true, false);
  odd_starts_keep_the_frames_sort();
  for (unsigned seed = 1; seed <= 20; ++seed) pairs_are_those_of_the_frame(seed, 200, seed % 2 == 0);
  pairs_are_those_of_the_frame(21, 45'000, true);
  if (failures) {
    std::cerr << failures << " failures\n";
    return 1;
  }
  std::cout << "review round PX passed\n";
  return 0;
}
