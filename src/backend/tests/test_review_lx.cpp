// Round LX: smaller cells, so big logs open in less memory.
//
// - Every cell of the table a CSV is read into, every further column's cell
//   and every XES attribute is an EventAttribute: 200 bytes before its text
//   in round LW, 152 now. Its key (the column's name, repeated in every cell)
//   is one pointer to a shared copy of the name (CompactString); its children
//   (empty for a plain cell) and its typed dict key sit behind one pointer
//   each (HeapVector, HeapCopy).
// - Names are kept in a bounded pool; past the bound a CompactString keeps its
//   own copy and still reads, compares and copies like the shared ones.
// The cells read, compare and copy as before.

#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"

#include <algorithm>
#include <iostream>
#include <map>
#include <memory>
#include <sstream>
#include <string>
#include <string_view>
#include <unordered_set>
#include <vector>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

void sizes() {
#if defined(__GLIBCXX__) && defined(__x86_64__)
  // Round LY shrank them further (test_review_ly.cpp checks the sizes now).
  check(sizeof(EventAttribute) <= 152, "an attribute is at most 152 bytes: " + std::to_string(sizeof(EventAttribute)));
  check(sizeof(std::optional<EventAttribute>) <= 160, "a table cell is at most 160 bytes");
  check(sizeof(Event) == 320, "an event is 320 bytes");
#endif
  check(sizeof(HeapVector<EventAttribute>) == sizeof(void*), "children are one pointer");
  check(sizeof(HeapCopy<EventAttribute>) == sizeof(void*), "a typed key is one pointer");
}

void keys() {
  EventAttribute cell{"Region", "North"};
  EventAttribute other{std::string("Reg") + "ion", "South"};
  check(cell.key == "Region" && cell.key == other.key && cell.key.c_str() == other.key.c_str(),
        "equal keys share one copy");
  const std::string& as_string = cell.key;
  check(as_string == "Region", "a key binds to const std::string&");
  std::ostringstream out;
  out << cell.key;
  check(out.str() == "Region", "a key prints");
  std::unordered_set<CompactString> seen{cell.key, other.key};
  check(seen.size() == 1, "a key hashes by its text");
  check(cell.key < std::string("Rz") && cell.key > "Ra" && std::string("Rz") > cell.key, "keys order by text");
  cell.key.erase(0, 3);
  check(cell.key == "ion" && other.key == "Region", "erasing a key's prefix leaves others");
  check(other.key.compare(0, 3, "Reg") == 0 && other.key.rfind('i') == 3 && other.key.contains("gio"),
        "string reads on keys");
  std::map<std::string, int> counts;
  ++counts[other.key];
  check(counts.at("Region") == 1, "a std::map<std::string> keyed by a key");
  check(CompactString(std::string("x")) + 'y' == "xy" && 'w' + CompactString("x") == "wx", "a key concatenates");
}

// Past the pool's bound names are kept as own copies, which behave the same.
void full_pool() {
  std::vector<CompactString> filler;
  std::size_t round = 0;
  CompactString first;
  CompactString second;
  for (;;) {
    const std::string text = "lx filler " + std::to_string(round++);
    first = text;
    second = text;
    if (first.c_str() != second.c_str()) break;  // the pool answered no shared copy
    if (round > kCompactPoolTexts + 10) break;
  }
  check(first.c_str() != second.c_str(), "a full pool keeps own copies");
  check(first == second && !(first != second) && first.str() == second.str(), "own copies compare by text");
  CompactString copy = first;
  check(copy == first && copy.c_str() != first.c_str(), "copying an own copy copies the text");
  CompactString moved = std::move(copy);
  check(moved == first && copy.empty(), "moving an own copy moves it");
  copy = moved;
  moved.clear();
  check(copy == first && moved.empty(), "an own copy outlives its source");
  // Names already in the pool are still shared.
  CompactString known = "concept:name";
  CompactString again = std::string("concept:name");
  check(known.c_str() == again.c_str(), "known names stay shared when the pool is full");
  check(!(known == first), "a shared and an own copy differ by text");
  copy.edit([](std::string& text) { text += "!"; });
  check(copy.str().ends_with("!"), "an own copy edits");
}

void children() {
  EventAttribute plain{"Amount", "12"};
  check(plain.children.empty() && plain.children.size() == 0 && plain.children.begin() == plain.children.end(),
        "a plain cell has no children");
  const std::vector<EventAttribute>& none = plain.children;
  check(none.empty(), "children bind to const std::vector&");

  EventAttribute list{"Items", "", AttributeKind::kString};
  list.container = AttributeContainerKind::kList;
  list.children.insert(list.children.end(), EventAttribute{"0", "b"});
  list.children.insert(list.children.begin(), EventAttribute{"1", "a"});
  list.children.emplace_back(EventAttribute{"2", "c"});
  check(list.children.size() == 3 && list.children.front().value == "a" && list.children.back().value == "c",
        "children insert and append");
  std::sort(list.children.begin(), list.children.end(),
            [](const EventAttribute& left, const EventAttribute& right) { return left.value > right.value; });
  check(list.children[0].value == "c" && list.children.at(2).value == "a", "children sort in place");
  EventAttribute copy = list;
  copy.children[0].value = "z";
  check(list.children[0].value == "c" && copy.children.size() == 3, "a copy owns its children");
  check(!(copy == list), "children tell cells apart");
  copy.children[0].value = "c";
  check(copy == list, "equal children compare equal");
  copy.children.erase(copy.children.begin());
  check(copy.children.size() == 2 && copy.children.front().value == "b", "a child erased");
  std::vector<EventAttribute>& items = copy.children.vec();
  items.push_back(EventAttribute{"3", "d"});
  check(copy.children.size() == 3 && copy.children.back().value == "d", "the vector itself");
  std::vector<EventAttribute> taken = std::move(copy.children);
  check(taken.size() == 3, "children move out into a vector");
  plain.children = taken;
  check(plain.children.size() == 3, "children assign from a vector");
  plain.children.clear();
  check(plain.children.empty(), "children cleared");
  plain.children.erase(plain.children.begin(), plain.children.end());
  plain.children.resize(0);
  check(plain.children.empty(), "erasing and resizing nothing");
  plain.children = {EventAttribute{"0", "x"}};
  check(plain.children.size() == 1, "children assign from a list");
}

void typed_keys() {
  EventAttribute entry{"1", "one"};
  check(!entry.typed_key && entry.typed_key == nullptr, "no typed key by default");
  EventAttribute key{"1", "1", AttributeKind::kInt};
  key.typed_value = std::int64_t{1};
  entry.typed_key = std::make_shared<const EventAttribute>(key);
  check(entry.typed_key && entry.typed_key->kind == AttributeKind::kInt && *entry.typed_key == key,
        "a typed key set");
  EventAttribute copy = entry;
  check(copy == entry && copy.typed_key.get() != entry.typed_key.get(), "a copy owns its typed key");
  copy.typed_key.reset();
  check(!(copy == entry) && entry.typed_key, "the typed key tells entries apart");
}

// A CSV table's cells name their column with one shared copy each.
void csv_cells() {
  std::istringstream csv(
      "case:concept:name,concept:name,time:timestamp,notificationType,Amount\n"
      "1,Create,2024-03-01 08:00:00,P,12.5\n"
      "1,Approve,2024-03-01 09:30:00,,\n"
      "2,Create,2024-03-02 08:00:00,C,7\n");
  CsvImportOptions options;
  options.case_id_column = "case:concept:name";
  options.activity_column = "concept:name";
  options.timestamp_column = "time:timestamp";
  const auto data = import_csv_event_data(csv, options);
  check(data.table.rows.size() == 3 && data.log.traces.size() == 2, "three rows, two cases");
  for (std::size_t column = 0; column < data.table.columns.size(); ++column) {
    const auto& top = data.table.rows.at(0).at(column);
    const auto& next = data.table.rows.at(1).at(column);
    check(top && next && top->key == data.table.columns[column] && top->key.c_str() == next->key.c_str(),
          "column " + data.table.columns[column] + " shares its name");
  }
  const auto& event = data.log.traces.at(0).events.at(0);
  check(event.attribute("notificationType") && *event.attribute("notificationType") == "P", "a further column");
  check(!data.log.traces.at(0).events.at(1).attribute("notificationType"), "a blank cell stays missing");
}

}  // namespace

int main() {
  sizes();
  keys();
  children();
  typed_keys();
  csv_cells();
  full_pool();  // last: it fills the name pool for the rest of the process
  if (failures != 0) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LX checks passed\n";
  return 0;
}
