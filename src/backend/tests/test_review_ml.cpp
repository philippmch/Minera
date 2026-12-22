// Round ML: the cells of a table and the attributes of an event share their
// values in memory until one of them is written.
//
// - A copy of a cell, a list or a log is the same value; writing to one leaves
//   the others as they were, and reading copies nothing.
// - A CSV or XES read with share_cells holds what the plain read holds, with
//   one value for a repeated text and for a table cell and its event's
//   attribute.
// - Two NaNs stay two values.

#include "minera/csv_event_log_importer.hpp"
#include "minera/event_data.hpp"
#include "minera/event_log.hpp"
#include "minera/log_conversion.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <cassert>
#include <cmath>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

using namespace minera;

namespace {

EventAttribute text(const std::string& key, const std::string& value) {
  return EventAttribute{key, value, AttributeKind::kString};
}

void test_shared_cell() {
  SharedCell cell = text("price", "20");
  SharedCell copy = cell;
  assert(copy.shares(cell) && copy == cell);
  // Reading keeps them one, also through a cell that is not const.
  assert(copy.read().value == "20" && std::as_const(copy)->key == "price" && copy.shares(cell));
  const auto* before = &cell.read();
  copy->value = "30";
  assert(!copy.shares(cell) && cell.read().value == "20" && copy.read().value == "30");
  // The only holder writes in place.
  cell->value = "25";
  assert(&cell.read() == before);
  copy = cell;
  cell.reset();
  assert(!cell && copy && copy.read().value == "25");
  assert(cell == std::nullopt && !(copy == cell));
  const std::optional<EventAttribute>& plain = copy;
  assert(plain && plain->value == "25");
  const std::optional<EventAttribute>& none = cell;
  assert(!none);
  SharedCell twin = copy;
  assert(twin.take().value == "25" && !twin && copy.read().value == "25");
  bool threw = false;
  try {
    (void)cell.value();
  } catch (const std::bad_optional_access&) {
    threw = true;
  }
  assert(threw);
}

void test_attribute_list() {
  AttributeList list{text("a", "1"), text("b", "2"), text("c", "3")};
  AttributeList copy = list;
  const auto shared = [&](std::size_t i, std::size_t j) { return copy.cells()[i].shares(list.cells()[j]); };
  copy.change_where([](const EventAttribute& item) { return item.key == "b"; },
                    [](EventAttribute& item) { item.value = "two"; });
  assert(shared(0, 0) && !shared(1, 1) && shared(2, 2));
  assert(std::as_const(list)[1].value == "2" && std::as_const(copy)[1].value == "two");
  assert(erase_if(copy, [](const EventAttribute& item) { return item.key == "b"; }) == 1);
  assert(copy.size() == 2 && shared(0, 0) && shared(1, 2));
  copy.upsert(text("c", "4"));
  copy.upsert(text("d", "5"));
  assert(copy.find("d") == 2 && copy.find("e") == copy.size());
  assert((copy == std::vector<EventAttribute>{text("a", "1"), text("c", "4"), text("d", "5")}));
  assert((list.to_vector() == std::vector<EventAttribute>{text("a", "1"), text("b", "2"), text("c", "3")}));
  // The two kinds of list read alike.
  const auto joined = [](AttributeView view) {
    std::string out;
    for (const auto& item : view) out += item.key.str() + '=' + item.value + ';';
    return out;
  };
  assert(joined(list) == "a=1;b=2;c=3;" && joined(list.to_vector()) == joined(list));
  // Lists that share their values are written on two threads at once.
  std::vector<AttributeList> lists(64, list);
  const auto write = [&](std::size_t first) {
    for (std::size_t i = first; i < lists.size(); i += 2)
      for (auto& item : lists[i]) item.value += std::to_string(i);
  };
  std::thread other(write, 1);
  write(0);
  other.join();
  for (std::size_t i = 0; i < lists.size(); ++i) assert(std::as_const(lists[i])[2].value == "3" + std::to_string(i));
  assert(joined(list) == "a=1;b=2;c=3;");
}

CsvEventData read_csv(const std::string& csv, bool share, char delimiter = ',') {
  CsvImportOptions options;
  options.case_id_column = "case";
  options.activity_column = "step";
  options.timestamp_column = "time";
  options.resource_column = "who";
  options.delimiter = delimiter;
  options.share_cells = share;
  std::istringstream input(csv);
  return import_csv_event_data(input, options);
}

void same_read(const std::string& csv, char delimiter = ',') {
  const auto plain = read_csv(csv, false, delimiter), shared = read_csv(csv, true, delimiter);
  assert(plain.table.columns == shared.table.columns && plain.table.rows == shared.table.rows);
  assert(plain.log.traces.size() == shared.log.traces.size());
  for (std::size_t t = 0; t < plain.log.traces.size(); ++t) {
    const auto &left = plain.log.traces[t], &right = shared.log.traces[t];
    assert(left.case_id == right.case_id && left.attributes == right.attributes);
    assert(left.events.size() == right.events.size());
    for (std::size_t e = 0; e < left.events.size(); ++e) {
      assert(left.events[e].activity == right.events[e].activity);
      assert(left.events[e].attributes == right.events[e].attributes);
    }
  }
}

void test_csv_share_cells() {
  const std::string csv =
      "case,step,time,who,price,note,case:region\n"
      "1,Order,2024-01-01 08:00:00,Ann,20,NA,North\n"
      "1,Pay,2024-01-02 08:00:00,,20,rush,North\n"
      "2,Order,2024-01-01 09:00:00,Ann,35,,South\n"
      "2,Pay,2024-01-03 09:00:00,NA,20\n"
      "007,Pay,2024-01-03 10:00:00,Bob,20,rush,South\n";
  same_read(csv);
  const auto data = read_csv(csv, true);
  const auto cell = [&](std::size_t row, std::size_t column) -> const SharedCell& { return data.table.rows[row][column]; };
  assert(cell(0, 4).shares(cell(1, 4)) && cell(0, 4).shares(cell(4, 4)) && !cell(0, 4).shares(cell(2, 4)));
  assert(cell(1, 5).shares(cell(4, 5)));
  assert(cell(0, 1).shares(cell(2, 1)) && cell(0, 6).shares(cell(1, 6)));
  // The event's attribute is the table's cell.
  std::size_t priced = 0;
  for (const auto& trace : data.log.traces)
    for (const auto& event : trace.events)
      if (const auto at = event.attributes.find("price"); at < event.attributes.size())
        for (const auto& row : data.table.rows) priced += event.attributes.cells()[at].shares(row[4]) ? 1 : 0;
  assert(priced == 4 * 4 + 1);
  // Writing to a copy of the table leaves the read alone.
  auto copy = data.table;
  copy.rows[0][4]->value = "99";
  assert(cell(0, 4).read().value == "20" && cell(1, 4).read().value == "20" && copy.rows[1][4].shares(cell(1, 4)));

  // Amounts written with a decimal comma are rewritten once for both.
  const std::string commas =
      "case;step;time;who;amount\n"
      "1;Order;2024-01-01 08:00:00;Ann;1.234,50\n"
      "1;Pay;2024-01-02 08:00:00;Ann;1,250\n"
      "2;Order;2024-01-01 08:00:00;Ann;1,250\n";
  same_read(commas, ';');
  const auto amounts = read_csv(commas, true, ';');
  assert(amounts.table.rows[0][4].read().value == "1234.50" && amounts.table.rows[1][4].read().value == "1.250");

  // Many rows, on several threads, with a column that hardly repeats.
  std::string big = "case,step,time,who,kind,number\n";
  for (int i = 0; i < 70000; ++i)
    big += std::to_string(i / 7) + ",S" + std::to_string(i % 7) + ",2024-01-01 08:00:00,R" + std::to_string(i % 11) +
           ",K" + std::to_string(i % 5) + ",N" + std::to_string(i) + "\n";
  same_read(big);
}

void test_xes_share_cells() {
  const auto event = [](const std::string& name, const std::string& rest) {
    return "<event><string key=\"concept:name\" value=\"" + name +
           "\"/><date key=\"time:timestamp\" value=\"2024-01-01T08:00:00.000+00:00\"/>" + rest + "</event>";
  };
  const std::string cost = "<int key=\"cost\" value=\"20\"/><float key=\"rate\" value=\"nan\"/>"
                           "<string key=\"note\" value=\"20\"/>";
  const std::string xes = "<?xml version=\"1.0\"?><log><trace><string key=\"concept:name\" value=\"1\"/>" +
                          event("A", cost) + event("B", cost) +
                          event("C", "<string key=\"cost\" value=\"20\"/>"
                                     "<string key=\"note\" value=\"20\"><string key=\"x\" value=\"y\"/></string>") +
                          "</trace></log>";
  const auto read = [&](bool share) {
    XesImportOptions options;
    options.share_cells = share;
    std::istringstream input(xes);
    return import_xes_event_log(input, options);
  };
  const auto plain = read(false), shared = read(true);
  const auto& events = shared.traces.at(0).events;
  for (std::size_t e = 0; e < events.size(); ++e) assert(plain.traces[0].events[e].attributes == events[e].attributes);
  const auto cell = [&](std::size_t e, const char* key) {
    return events[e].attributes.cells()[events[e].attributes.find(key)];
  };
  assert(cell(0, "cost").shares(cell(1, "cost")) && cell(0, "note").shares(cell(1, "note")));
  // Another kind, a child or a NaN is a value of its own.
  assert(!cell(0, "cost").shares(cell(2, "cost")) && !cell(0, "note").shares(cell(2, "note")));
  assert(!cell(0, "rate").shares(cell(1, "rate")));
  assert(cell(0, "rate").read().typed_value.scalar_identity() != cell(1, "rate").read().typed_value.scalar_identity());

  // The flat table of the log holds the events' own cells.
  const auto table = event_log_to_table(shared);
  std::size_t held = 0;
  for (const auto& row : table.rows)
    for (const auto& item : row)
      for (std::size_t e = 0; e < events.size(); ++e)
        for (const auto& own : events[e].attributes.cells()) held += item && item.shares(own) ? 1 : 0;
  assert(held > 0);
}

}  // namespace

int main() {
  test_shared_cell();
  test_attribute_list();
  test_csv_share_cells();
  test_xes_share_cells();
  std::cout << "Round ML tests passed\n";
}
