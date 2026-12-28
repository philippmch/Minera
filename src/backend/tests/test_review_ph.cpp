// Round PH: a filter that keeps whole cases holds their events with the log
// they come from instead of copying them.
//
// - EventList reads and writes like a vector. An ordinary copy is one of its
//   own; `share` holds another list's events until either is written.
// - ActiveEventSource::with_filters shares the events of cases kept as they
//   stand. Writing to a copy of the filtered log changes neither log.
// - The rows of such a source are those of its cases, also where the table's
//   rows are not in the order of the cases.

#include "minera/active_event_source.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/log_filter.hpp"

#include <algorithm>
#include <iostream>
#include <iterator>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

minera::Event step(const std::string& activity, std::size_t order = 0) {
  minera::Event event;
  event.case_id = "k";
  event.activity = activity;
  event.timestamp = "2024-01-01T00:00:0" + std::to_string(order);
  event.input_order = order;
  return event;
}

std::string steps(const minera::EventList& events) {
  std::string text;
  for (const auto& event : events) text += event.activity;
  return text;
}

// `write` on one of two lists that share "ABC" gives `after` there and leaves
// the other as it was; on a list of its own it does the same.
template <typename Write>
void written(const std::string& what, const std::string& after, const Write& write) {
  const minera::EventList first = {step("A", 0), step("B", 1), step("C", 2)};
  minera::EventList second;
  second.share(first);
  check(second.shares(first) && first.shared() && second.shared(), what + ": shared before");
  write(second);
  check(steps(second) == after, what + ": " + steps(second) + " instead of " + after);
  check(steps(first) == "ABC", what + ": the other list has changed to " + steps(first));
  check(!second.shares(first) && !first.shared(), what + ": no longer shared");
  minera::EventList alone = {step("A", 0), step("B", 1), step("C", 2)};
  write(alone);
  check(steps(alone) == after, what + ", alone: " + steps(alone));
}

void lists() {
  using List = minera::EventList;
  written("a step renamed", "AXC", [](List& list) { list[1].activity = "X"; });
  written("in a loop", "AxBxCx", [](List& list) { for (auto& event : list) event.activity += "x"; });
  written("push_back", "ABCD", [](List& list) { list.push_back(step("D")); });
  written("emplace_back", "ABCD", [](List& list) { list.emplace_back(step("D")); });
  written("pop_back", "AB", [](List& list) { list.pop_back(); });
  written("front and back", "XBY", [](List& list) { list.front().activity = "X"; list.back().activity = "Y"; });
  written("clear", "", [](List& list) { list.clear(); });
  written("resize", "A", [](List& list) { list.resize(1); });
  written("assignment", "Z", [](List& list) { list = std::vector<minera::Event>{step("Z")}; });
  written("vec", "CBA", [](List& list) { std::swap(list.vec()[0], list.vec()[2]); });
  // Positions taken from the shared events hold for the copy written to.
  written("insert at a const position", "ANBC", [](List& list) { list.insert(std::next(list.cbegin()), step("N")); });
  written("insert several", "ABCNN", [](List& list) { list.insert(list.cend(), {step("N"), step("N")}); });
  written("insert a range", "NMABC", [](List& list) {
    const std::vector<minera::Event> more = {step("N"), step("M")};
    list.insert(list.cbegin(), more.begin(), more.end());
  });
  written("emplace", "NABC", [](List& list) { list.emplace(list.cbegin(), step("N")); });
  written("erase one", "BC", [](List& list) { list.erase(list.cbegin()); });
  written("erase several", "A", [](List& list) { list.erase(std::next(list.cbegin()), list.cend()); });
  written("erase at a writable position", "AC", [](List& list) { list.erase(list.begin() + 1); });

  const List whole = {step("A", 0), step("B", 1)};
  // Reading through a const list, size and an ordinary copy leave it shared.
  List held;
  held.share(whole);
  check(steps(std::as_const(held)) == "AB" && held.size() == 2 && !held.empty() && held.shares(whole), "reading keeps it shared");
  const List copy = held;
  check(!copy.shares(whole) && steps(copy) == "AB", "a copy is one of its own");
  const minera::Trace trace{"k", whole};
  check(!minera::Trace(trace).events.shares(trace.events), "so are the events of a copied case");
  // Moved: the events go along; moved out as a vector, a shared list copies.
  List moved = std::move(held);
  check(moved.shares(whole) && held.empty(), "a move keeps them shared");  // NOLINT: moved from on purpose
  const std::vector<minera::Event> out = std::move(moved);
  check(out.size() == 2 && steps(whole) == "AB", "taken as a vector, the other list keeps its events");
  List sorted = {step("B", 1), step("A", 0)};
  List beside;
  beside.share(sorted);
  minera::order_events_by_time(sorted);
  check(steps(sorted) == "AB" && steps(beside) == "BA", "ordering one leaves the other");
  List none;
  check(none.empty() && none.begin() == none.end() && std::as_const(none).begin() == std::as_const(none).end(), "an empty list");
  const std::vector<minera::Event>& view = whole;
  check(&view[0] == &whole[0], "reads as a vector in place");
}

std::string csv(bool by_time) {
  static const char* const names[] = {"Create", "Send", "Pay", "Close"};
  std::string text = "case_id,activity,timestamp,resource,case:region\n";
  const auto row = [&](int c, int e) {
    text += "k" + std::to_string(c) + "," + names[(c + e) % 4] + ",2024-01-0" + std::to_string(1 + e) + " 08:" +
            std::to_string(10 + c) + ":00,r" + std::to_string(c % 3) + ",north" + std::to_string(c % 2) + "\n";
  };
  if (by_time) {
    for (int e = 0; e < 4; ++e) for (int c = 0; c < 40; ++c) row(c, e);
  } else {
    for (int c = 0; c < 40; ++c) for (int e = 0; e < 4; ++e) row(c, e);
  }
  return text;
}

void sources() {
  for (const bool by_time : {false, true}) {
    const std::string label = by_time ? "rows by time" : "rows by case";
    minera::CsvImportOptions options;
    options.case_id_column = "case_id";
    options.activity_column = "activity";
    options.timestamp_column = "timestamp";
    options.resource_column = "resource";
    std::istringstream input(csv(by_time));
    const auto whole = minera::ActiveEventSource::from_csv(minera::import_csv_event_data(input, options), {"log.csv", "csv", ""},
        {"case_id", "activity", "timestamp", "resource", ""}, minera::EventDataKind::kEventLog);
    minera::LogFilterOptions wanted;
    wanted.keep_case_ids = {"k3", "k7", "k31"};
    const auto pipeline = [&](minera::EventLog&& log) { return minera::filter_event_log(std::move(log), wanted); };
    std::optional<minera::ActiveEventSource> filtered =
        whole.with_filters(pipeline, {}, minera::whole_case_filter(wanted), {}, [](std::size_t) { return true; });
    const auto& log = filtered->checked_log();
    check(log.traces.size() == 3, label + ": the cases kept");
    const auto find = [&](const std::string& id) -> const minera::Trace& {
      for (const auto& trace : whole.checked_log().traces) if (trace.case_id == id) return trace;
      throw std::out_of_range(id);
    };
    for (const auto& trace : log.traces) {
      check(trace.events.shares(find(trace.case_id).events), label + ": " + trace.case_id + " holds its events with the whole log");
      check(trace.attributes == find(trace.case_id).attributes, label + ": and has its own attributes");
    }
    // The rows, by case and in the table's order.
    const auto& rows = filtered->representative_row_ordinals();
    std::size_t in_table = 0;
    for (std::size_t t = 0; t < log.traces.size(); ++t)
      for (std::size_t e = 0; e < log.traces[t].events.size(); ++e)
        in_table += rows.at(t).at(e) && whole.checked_table().rows.at(*rows[t][e]).at(1)->value == std::as_const(log.traces[t].events)[e].activity;
    check(in_table == 12, label + ": each event's row");
    const auto& ordinals = filtered->source_row_ordinals();
    check(ordinals.size() == 12 && std::is_sorted(ordinals.begin(), ordinals.end()), label + ": the rows in the table's order");
    check(filtered->checked_table().rows.size() == 12 && filtered->checked_stream().events.size() == 12, label + ": the table and the stream");
    // A copy that is written to is its own; so is what another filter changes.
    auto changed = log;
    for (auto& trace : changed.traces) for (auto& event : trace.events) event.activity = "Changed";
    minera::LogFilterOptions steps_out;
    steps_out.remove_activities = {"Send"};
    const auto fewer = filtered->with_filters(steps_out);
    check(fewer.checked_log().event_count() == 9, label + ": steps left out of the filtered log");
    std::string activities;
    for (const auto& event : find("k3").events) activities += event.activity + ";";
    check(activities == "Close;Create;Send;Pay;" && log.event_count() == 12, label + ": the logs stay as they are: " + activities);
    filtered.reset();
    check(!find("k3").events.shared() && find("k3").events.size() == 4, label + ": the whole log keeps its events");
  }
}

}  // namespace

int main() {
  lists();
  sources();
  if (failures) std::cerr << failures << " failed\n";
  return failures ? 1 : 0;
}
