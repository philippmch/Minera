#undef NDEBUG
// Round OA: renaming a step of a big log, and what every mine of a big XES log
// works out beside its models.
//
// - A filter that changes some events (a renamed step or value, a removed or
//   added attribute, a changed case) lists the cells it changed and keeps its
//   source's rows. Its table, lazy view, stream, their heads, its changes and
//   row numbers are those of the way that converts the whole log, which a log
//   with an unnamed case still takes. Random XES logs and edits.
// - The order of an XES log's process map, its edges, their timings and the
//   variants' durations, worked out in parts on several threads, are those of
//   one pass over the log, written out here.
// - A column's type is the same whether equal cells are one cell or each its
//   own; the frame's checks find a gap wherever it is.

#include "minera/active_event_source.hpp"
#include "minera/dataframe_validation.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"
#include "minera/frame_dfg.hpp"
#include "minera/performance.hpp"
#include "minera/timestamp.hpp"
#include "minera/xes_event_log_importer.hpp"

#include "../xes_frame_typed.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <initializer_list>
#include <iostream>
#include <map>
#include <optional>
#include <random>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}

std::string two(unsigned value) { return (value < 10 ? "0" : "") + std::to_string(value); }

// `cases` named cases of a few events, their times in any order, some without
// a resource or a time; `unnamed` adds a case without a name.
std::string xes_text(unsigned seed, int cases, bool unnamed, bool gaps = true) {
  std::mt19937 random(seed);
  const auto draw = [&](unsigned below) { return static_cast<unsigned>(random() % below); };
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">\n";
  for (int c = 0; c < cases + (unnamed ? 1 : 0); ++c) {
    text += "<trace>";
    if (c < cases) text += "<string key=\"concept:name\" value=\"c" + std::to_string(draw(10)) + "-" + std::to_string(c) + "\"/>";
    text += "<int key=\"size\" value=\"" + std::to_string(draw(4)) + "\"/>\n";
    const auto events = 1 + draw(6);
    for (unsigned e = 0; e < events; ++e) {
      text += "<event><string key=\"concept:name\" value=\"Step " + std::string(1, static_cast<char>('A' + draw(5))) + "\"/>";
      if (!gaps || draw(8)) text += "<string key=\"org:resource\" value=\"p" + std::to_string(draw(3)) + "\"/>";
      if (draw(3)) text += "<float key=\"cost\" value=\"" + std::to_string(draw(9)) + ".5\"/>";
      const auto day = two(1 + draw(28)), minute = two(draw(60)), milli = std::to_string(100 + draw(3));
      text += "<date key=\"time:timestamp\" value=\"2024-02-" + day + "T10:" + minute + ":00." + milli + "+01:00\"/>";
      text += "<string key=\"lifecycle:transition\" value=\"" + std::string(draw(2) ? "start" : "complete") + "\"/></event>\n";
    }
    text += "</trace>\n";
  }
  return text + "</log>\n";
}

minera::EventLog xes_log(const std::string& text) {
  std::istringstream input(text);
  return minera::import_xes_event_log(input, minera::XesImportOptions{});
}

minera::ActiveEventSource xes_source(const std::string& text) {
  return minera::ActiveEventSource::from_xes_frame(xes_log(text), {"oa.xes", "xes", text});
}

// One edit of the first `cases` cases, the same for the same seed.
minera::EventLog edited(minera::EventLog log, unsigned seed, std::size_t cases, int kind) {
  std::mt19937 random(seed);
  const auto draw = [&](unsigned below) { return static_cast<unsigned>(random() % below); };
  for (std::size_t t = 0; t < std::min(cases, log.traces.size()); ++t) {
    auto& trace = log.traces[t];
    if (kind == 4 && draw(4) == 0)
      for (auto& attribute : trace.attributes)
        if (attribute.key == "size") attribute.value = "7", attribute.typed_value = std::int64_t{7};
    for (auto& event : trace.events) {
      const auto dice = draw(3);
      if (kind == 0 && event.activity == "Step B") event.activity = "Renamed";
      if (kind == 1 && event.resource == "p1") event.resource = "Somebody";
      if (kind == 2 && dice == 0)
        for (auto& attribute : event.attributes)
          if (attribute.key == "cost") attribute.value = "1.25", attribute.typed_value = 1.25;
      if (kind == 3 && dice == 1) {
        const auto cost = std::find_if(event.attributes.begin(), event.attributes.end(),
                                       [](const minera::EventAttribute& attribute) { return attribute.key == "cost"; });
        if (cost != event.attributes.end()) event.attributes.erase(cost);
      }
      if (kind == 5 && dice == 2) event.attributes.push_back(minera::EventAttribute{"note", "new"});
    }
    if (kind == 0 && trace.events.size() > 2 && draw(3) == 0) trace.events.erase(trace.events.begin() + 1);
  }
  return log;
}

using Rows = std::vector<minera::EventTable::Row>;
bool same_rows(const Rows& a, const Rows& b, std::size_t count) {
  if (a.size() < count || b.size() < count) return false;
  for (std::size_t row = 0; row < count; ++row) {
    if (a[row].size() != b[row].size()) return false;
    for (std::size_t column = 0; column < a[row].size(); ++column) {
      const auto &x = a[row][column], &y = b[row][column];
      if (x.has_value() != y.has_value() || (x.has_value() && !(x.read() == y.read()))) return false;
    }
  }
  return true;
}

void renamed_as_converted(unsigned seed, int cases, std::initializer_list<int> kinds = {0, 1, 2, 3, 4, 5}) {
  const auto named = xes_source(xes_text(seed, cases, false)), whole = xes_source(xes_text(seed, cases, true));
  for (const int kind : kinds) {
    const auto what = "seed " + std::to_string(seed) + ", edit " + std::to_string(kind) + ": ";
    const auto edit = [&](minera::EventLog&& log) { return edited(std::move(log), seed, static_cast<std::size_t>(cases), kind); };
    const auto quick = named.with_filters(edit), slow = whole.with_filters(edit);
    const auto rows = quick.checked_table_row_count();
    check(quick.checked_table_columns() == slow.checked_table_columns() && slow.checked_table_row_count() > rows, what + "columns");
    const auto head = quick.checked_table_head(5);  // before the table is built
    Rows scanned;
    quick.checked_lazy().scan([&](const minera::EventTable::Row& row) { scanned.push_back(row); });
    const auto stream_head = quick.checked_stream_head(5);
    const auto &table = quick.checked_table(), &expected = slow.checked_table();
    check(table.rows.size() == rows && same_rows(table.rows, expected.rows, rows), what + "the table");
    check(scanned.size() == rows && same_rows(scanned, expected.rows, rows), what + "the lazy view");
    check(head.rows.size() == std::min<std::size_t>(5, rows) && same_rows(head.rows, expected.rows, head.rows.size()), what + "the table's head");
    const auto &stream = quick.checked_stream(), &whole_stream = slow.checked_stream();
    bool streams = stream.events.size() == rows && stream_head && stream_head->events.size() == head.rows.size();
    for (std::size_t row = 0; streams && row < rows; ++row)
      streams = stream.events[row].fields == whole_stream.events[row].fields &&
                (row >= stream_head->events.size() || stream_head->events[row].fields == stream.events[row].fields);
    check(streams, what + "the stream and its head");
    const auto &changes = quick.projection_changes(), &all = slow.projection_changes();
    check(!changes.empty() && changes.size() == all.size() &&
              std::equal(changes.begin(), changes.end(), all.begin(), [](const auto& a, const auto& b) {
                return std::tie(a.checked_row, a.source_row, a.column, a.removed) == std::tie(b.checked_row, b.source_row, b.column, b.removed);
              }), what + "the changes");
    const auto &ordinals = quick.source_row_ordinals(), &others = slow.source_row_ordinals();
    check(ordinals.size() == rows && std::equal(ordinals.begin(), ordinals.end(), others.begin()), what + "the source's rows");
    // A filter of what a rename left, as Keep after a rename.
    const auto keep = [](minera::EventLog&& log) {
      std::erase_if(log.traces, [](const minera::Trace& trace) { return trace.events.size() < 2; });
      return std::move(log);
    };
    const auto kept = quick.with_filters(keep), kept_slow = slow.with_filters(keep);
    const auto left = kept.checked_table_row_count();
    check(left <= kept_slow.checked_table_row_count() && same_rows(kept.checked_table().rows, kept_slow.checked_table().rows, left),
          what + "a filter after it");
  }
}

bool same(double a, double b) { return a == b || (std::isnan(a) && std::isnan(b)); }
bool same_stats(const minera::DurationStats& a, const minera::DurationStats& b) {
  return a.count == b.count && same(a.total, b.total) && same(a.mean, b.mean) && same(a.median, b.median) &&
         same(a.min, b.min) && same(a.max, b.max);
}

void map_of_an_xes_log(unsigned seed, int cases, bool odd) {
  const auto what = "map of seed " + std::to_string(seed) + ": ";
  const auto source = xes_source(xes_text(seed, cases, false, odd));
  auto log = source.checked_log();
  if (odd) {
    // Times missing, unreadable, of nanoseconds and equal ones.
    std::mt19937 random(seed);
    for (auto& trace : log.traces)
      for (auto& event : trace.events)
        if (const auto dice = random() % 12; dice == 0) event.timestamp = "";
        else if (dice == 1) event.timestamp = "sometime";
        else if (dice < 4) event.timestamp = "2024-02-03T09:00:00.00000000" + std::to_string(dice) + "+00:00";
  }
  const auto graph = minera::discover_directly_follows_graph(log);
  const auto order = minera::frame_dfg_start_order(log, false, nullptr, false, true);
  check(order && order->starts_at_timestamp && order->order.size() == log.traces.size(), what + "an order");
  if (!order) return;

  // One pass, as before.
  bool ordered = true;
  std::vector<std::size_t> by_case;
  std::map<std::pair<std::string, std::string>, std::uint64_t> counts;
  std::vector<std::pair<std::string, std::string>> appeared;
  std::map<std::vector<std::string>, std::vector<double>> variants;
  std::vector<std::vector<std::size_t>> orders;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& events = log.traces[t].events;
    using Key = std::tuple<bool, std::int64_t, std::uint32_t, std::size_t, std::size_t>;
    std::vector<Key> keys;
    std::vector<std::string> names;
    std::optional<double> first, last;
    for (std::size_t e = 0; e < events.size(); ++e) {
      const auto instant = minera::parse_timestamp_exact(events[e].timestamp);
      keys.emplace_back(!instant, instant ? instant->seconds : 0, instant ? instant->nanoseconds : 0, events[e].input_order, e);
      names.push_back(events[e].activity);
      if (const auto time = minera::parse_timestamp(events[e].timestamp)) {
        if (!first) first = time;
        last = time;
      }
    }
    std::sort(keys.begin(), keys.end());
    auto& sequence = orders.emplace_back();
    for (const auto& key : keys) sequence.push_back(std::get<4>(key));
    ordered = ordered && sequence == order->order[t];
    for (std::size_t i = 1; i < sequence.size(); ++i) {
      const std::pair edge{names[sequence[i - 1]], names[sequence[i]]};
      if (++counts[edge] == 1) appeared.push_back(edge);
    }
    if (auto& durations = variants[names]; first && last) durations.push_back(*last - *first);
    by_case.push_back(t);
  }
  check(ordered, what + "each case's order");

  const auto framed = minera::frame_dfg_graph(graph, log, *order);
  bool edges = framed.edges().size() == appeared.size();
  for (std::size_t i = 0; edges && i < appeared.size(); ++i) {
    const auto& edge = framed.edges()[i];
    edges = std::pair{framed.activities()[edge.source], framed.activities()[edge.target]} == appeared[i] && edge.count == counts[appeared[i]];
  }
  check(edges, what + "the edges and their order");

  std::stable_sort(by_case.begin(), by_case.end(), [&](auto a, auto b) { return log.traces[a].case_id < log.traces[b].case_id; });
  const auto pairs = minera::frame_dfg_pairs(log, *order);
  std::size_t at = 0;
  bool paired = true;
  std::map<std::pair<std::string, std::string>, std::vector<double>> gaps;
  for (const auto t : by_case)
    for (std::size_t i = 1; i < orders[t].size(); ++i, ++at) {
      const auto &before = log.traces[t].events[orders[t][i - 1]], &after = log.traces[t].events[orders[t][i]];
      const auto from = minera::parse_timestamp_exact(before.timestamp), to = minera::parse_timestamp_exact(after.timestamp);
      if (at >= pairs.size()) {paired = false; continue;}
      const auto& pair = pairs[at];
      paired = paired && pair.trace == t && pair.previous == orders[t][i - 1] && pair.current == orders[t][i] &&
               pair.previous_timestamp.has_value() == from.has_value() && pair.current_start.has_value() == to.has_value() &&
               std::isnan(pair.seconds) == !(from && to) &&
               (!from || !to ||
                std::abs(pair.seconds - (static_cast<double>(to->seconds - from->seconds) +
                                         (static_cast<double>(to->nanoseconds) - static_cast<double>(from->nanoseconds)) * 1e-9)) < 1e-6);
      gaps[{before.activity, after.activity}].push_back(pair.seconds);
    }
  check(paired && at == pairs.size(), what + "the pairs");

  const auto metrics = minera::compute_performance_metrics(log, framed, true, &*order);
  bool timed = metrics.edges.size() == framed.edges().size();
  for (const auto& edge : metrics.edges) {
    // The sum in the pairs' order (Kahan's, as pandas adds), so to the bit.
    double sum = 0.0, rest = 0.0;
    std::size_t count = 0;
    for (const auto gap : gaps[{framed.activities()[edge.source], framed.activities()[edge.target]}]) {
      if (std::isnan(gap)) continue;
      const double y = gap - rest, total = sum + y;
      rest = total - sum - y;
      sum = total;
      ++count;
    }
    timed = timed && edge.stats.count == count && edge.stats.total == sum;
  }
  check(timed, what + "the edges' timings");

  // What is measured of the cases does not hang on the edges' order.
  const auto whole = minera::compute_performance_metrics(log, graph, true);
  std::size_t timed_cases = 0;
  for (const auto& trace : log.traces)
    timed_cases += std::any_of(trace.events.begin(), trace.events.end(),
                               [](const auto& event) { return minera::parse_timestamp_exact(event.timestamp).has_value(); });
  check(whole.timed_traces == timed_cases && whole.case_duration.count == timed_cases, what + "the cases' durations");
  if (cases < 4096 * 2) return;
  check(same_stats(whole.case_duration, metrics.case_duration) && same_stats(whole.case_arrival, metrics.case_arrival), what + "both alike");

  const auto durations = minera::compute_variant_durations(log, graph);
  bool alike = durations.size() == graph.variants().size();
  for (std::size_t v = 0; alike && v < durations.size(); ++v)
    alike = same_stats(durations[v], minera::summarize_durations(variants[graph.variants()[v].activities]));
  check(alike, what + "the variants' durations");
}

void mixed_zones_keep_the_frames_sort() {
  auto log = xes_source(xes_text(5, 20, false)).checked_log();
  log.traces[3].events[0].timestamp = "2024-02-03T09:00:00";
  std::string raised;
  std::optional<minera::FrameDfgStartOrder> order;
  try {
    order = minera::frame_dfg_start_order(log, false, nullptr, false, true);
  } catch (const std::exception& error) {
    raised = error.what();
  }
  check(!raised.empty() || (order && !order->starts_at_timestamp && order->rank[3].size() == log.traces[3].events.size()),
        "times with and without a zone are sorted as the frame sorts them");
}

void column_types() {
  using minera::AttributeKind;
  using minera::EventAttribute;
  std::vector<EventAttribute> kinds;
  kinds.push_back(EventAttribute{"x", "text"});
  kinds.push_back(EventAttribute{"x", "2024-02-03T09:00:00.000+00:00", AttributeKind::kDate});
  auto& negative = kinds.emplace_back(EventAttribute{"x", "-3", AttributeKind::kInt});
  negative.typed_value = std::int64_t{-3};
  auto& large = kinds.emplace_back(EventAttribute{"x", "9223372036854775808", AttributeKind::kInt});
  large.typed_value = std::uint64_t{9223372036854775808ULL};
  auto& real = kinds.emplace_back(EventAttribute{"x", "1.5", AttributeKind::kFloat});
  real.typed_value = 1.5;
  auto& yes = kinds.emplace_back(EventAttribute{"x", "true", AttributeKind::kBoolean});
  yes.typed_value = true;
  kinds.push_back(EventAttribute{"x", "", AttributeKind::kString, true});
  std::mt19937 random(91);
  bool alike = true;
  for (int round = 0; round < 400; ++round) {
    std::vector<minera::SharedCell> pool{std::nullopt};
    for (int i = 0; i < 1 + round % 3; ++i) pool.emplace_back(kinds[random() % kinds.size()]);
    minera::EventTable shared, apart;
    shared.columns = apart.columns = {"x"};
    for (int row = 0; row < 40; ++row) {
      const auto& cell = pool[random() % pool.size()];
      shared.rows.push_back({cell});
      apart.rows.push_back({cell.has_value() ? minera::SharedCell(cell.read()) : minera::SharedCell()});
    }
    for (const bool big : {false, true})
      alike = alike && minera::detail::xes_frame_dtype(shared, 0, big) == minera::detail::xes_frame_dtype(apart, 0, big);
  }
  check(alike, "a column's type does not hang on its cells being shared");
}

void gaps_are_found() {
  minera::EventTable table;
  table.columns = {"case", "step", "when"};
  const minera::SharedCell name(minera::EventAttribute{"case", "a"}), step(minera::EventAttribute{"step", "b"}),
      when(minera::EventAttribute{"when", "2024-02-03", minera::AttributeKind::kDate});
  table.rows.assign(210'000, {name, step, when});
  const std::vector<std::string> dtypes{"str", "str", "datetime64[ns]"};
  minera::DataFrameColumnOptions options;
  options.case_id_key = "case";
  options.activity_key = "step";
  options.timestamp_key = "when";
  const auto refusal = [&] {
    try {
      minera::check_dataframe_columns(table, dtypes, options);
    } catch (const std::invalid_argument& error) {
      return std::string(error.what());
    }
    return std::string();
  };
  check(refusal().empty(), "a whole table passes");
  for (const std::size_t row : {std::size_t{0}, std::size_t{105'000}, table.rows.size() - 1}) {
    table.rows[row][1] = std::nullopt;
    check(refusal() == "the activity column should not contain any empty value.", "a gap at " + std::to_string(row));
    table.rows[row][1] = step;
  }
  table.rows.back().pop_back();
  check(refusal() == "event table: row width does not match column count", "a short row");
}

}  // namespace

int main() {
  for (unsigned seed = 1; seed <= 12; ++seed) renamed_as_converted(seed, 3 + static_cast<int>(seed * 5));
  renamed_as_converted(77, 9500, {0, 3});  // enough for several threads
  for (unsigned seed = 1; seed <= 8; ++seed) map_of_an_xes_log(seed, 60, seed % 2 == 0);
  map_of_an_xes_log(21, 17000, false);  // likewise
  map_of_an_xes_log(22, 17000, true);
  mixed_zones_keep_the_frames_sort();
  column_types();
  gaps_are_found();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "minera_review_oa_tests: all passed\n";
  return 0;
}
