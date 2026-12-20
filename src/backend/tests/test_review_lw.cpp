// Round LW: smaller cells and events, so logs with several further columns
// fit in memory.
//
// - An event attribute (every further CSV column's cell, every XES attribute,
//   and every cell of the table a CSV is read into) took 264 bytes before its
//   text; it takes 200: the small fields sit together, a date's seldom-set
//   zone name is kept behind a pointer and the first-class source-key
//   spelling is one pointer to a shared copy of the name (CompactString).
// - An event took 440 bytes; 320 now (its five source-key spellings are
//   CompactStrings too).
// The cells read, compare and copy as before.

#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"

#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <string_view>
#include <thread>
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
  // Round LX shrank them further (test_review_lx.cpp checks the sizes now).
  check(sizeof(EventAttribute) <= 200, "an attribute is at most 200 bytes: " + std::to_string(sizeof(EventAttribute)));
  check(sizeof(Event) == 320, "an event is 320 bytes: " + std::to_string(sizeof(Event)));
  check(sizeof(NativeAttributeValue) <= 64, "a typed value is at most 64 bytes");
  check(sizeof(std::optional<EventAttribute>) <= 208, "a table cell is at most 208 bytes");
#endif
  check(sizeof(CompactString) == sizeof(void*), "a compact string is one pointer");
}

void compact_strings() {
  CompactString empty;
  check(empty.empty() && empty.size() == 0 && empty.str().empty(), "empty by default");
  check(empty == "" && empty == std::string() && empty == std::string_view(), "the empty text compares equal to empty strings");

  CompactString key = "concept:name";
  check(!key.empty() && key.size() == 12 && key == "concept:name", "assigned from text");
  const std::string& as_string = key;
  check(as_string == "concept:name", "binds to const std::string&");
  const std::string_view as_view = key;
  check(as_view == "concept:name", "reads as a string_view");
  check(std::string("concept:name") == key && key == std::string("concept:name"), "compares with std::string both ways");
  check(key.starts_with("concept") && key.find(':') == 7 && key.substr(8) == "name", "string reads");
  check(std::string("case:") + key == "case:concept:name" && key + "!" == "concept:name!", "concatenates");

  // Equal texts share one copy, so copies and comparisons take no allocation.
  CompactString other(std::string("concept:") + "name");
  check(other == key && other.c_str() == key.c_str(), "equal texts share one copy");
  CompactString copy = key;
  check(copy == key && copy.data() == key.data(), "copies point at the same text");
  copy = "org:resource";
  check(copy != key && key == "concept:name", "assigning a copy leaves the original");
  check((copy <=> key) > 0 && (key <=> copy) < 0, "orders by text");

  copy.clear();
  check(copy.empty() && copy == "", "cleared");
  copy = std::string();
  check(copy.empty(), "an empty string assigns as empty");

  CompactString edited = "abc";
  edited.edit([](std::string& text) { text += "def"; });
  check(edited == "abcdef", "edited through a std::string&");
  edited.edit([](std::string& text) { text.clear(); });
  check(edited.empty(), "edited to empty");

  std::map<std::string, int> counts;
  counts[key] += 1;
  counts[key.str()] += 1;
  check(counts.size() == 1 && counts.begin()->second == 2, "a map key from a compact string");

  // Many threads interning the same and different names agree on one copy.
  std::vector<const char*> seen(8);
  std::vector<std::thread> threads;
  for (std::size_t i = 0; i < seen.size(); ++i)
    threads.emplace_back([&, i] {
      for (int round = 0; round < 1000; ++round) {
        CompactString name(std::string("column ") + std::to_string(round % 20));
        CompactString mine(std::string("lifecycle:transition"));
        seen[i] = mine.c_str();
      }
    });
  for (auto& thread : threads) thread.join();
  for (const auto* text : seen)
    check(text == seen.front() && std::string_view(text) == "lifecycle:transition", "one copy across threads");
}

void native_dates() {
  NativeDate plain{"2024-03-01 08:00:00"};
  check(!plain.timezone && plain.timezone == std::nullopt, "no zone by default");
  NativeDate zoned{"2024-03-01 08:00:00+01:00", NativeDateResolution::kNanosecond, "Europe/Berlin"};
  check(zoned.timezone && *zoned.timezone == "Europe/Berlin" && zoned.timezone == "Europe/Berlin", "a zone name");
  const std::optional<std::string>& as_optional = zoned.timezone;
  check(as_optional && *as_optional == "Europe/Berlin", "binds to const std::optional<std::string>&");
  NativeDate copy = zoned;
  copy.timezone = "UTC";
  check(*zoned.timezone == "Europe/Berlin" && copy.timezone == "UTC", "a copy owns its zone");
  copy.timezone = std::nullopt;
  check(!copy.timezone, "a zone reset");
  check(copy == NativeDate{"2024-03-01 08:00:00+01:00"}, "dates compare by their text");
}

void attributes() {
  const auto number = typed_event_attribute("Amount", "12.5", AttributeKind::kFloat, false, 12.5);
  check(number.key == "Amount" && number.value == "12.5" && number.kind == AttributeKind::kFloat &&
            !number.is_null && std::get<double>(number.typed_value) == 12.5 &&
            number.container == AttributeContainerKind::kScalar &&
            number.first_class_role == FirstClassAttributeRole::kNone && number.first_class_source_key.empty(),
        "a typed cell");
  EventAttribute selected{"Activity", "Approve"};
  selected.first_class_role = FirstClassAttributeRole::kActivity;
  selected.first_class_state = FirstClassAttributeState::kPresent;
  selected.first_class_source_key = "Activity";
  EventAttribute same = selected;
  check(same == selected, "a copy equals its cell");
  same.first_class_source_key = "Step";
  check(!(same == selected), "the source key tells cells apart");
}

// A CSV with further columns reads into the same cells as before.
void csv_cells() {
  std::istringstream csv(
      "Case,Activity,Time,Region,Amount,Note\n"
      "1,Create,2024-03-01 08:00:00,North,12.5,first\n"
      "1,Approve,2024-03-01 09:30:00,North,,\n"
      "2,Create,2024-03-02 08:00:00,South,7,\n");
  CsvImportOptions options;
  options.case_id_column = "Case";
  options.activity_column = "Activity";
  options.timestamp_column = "Time";
  const auto log = import_csv_event_log(csv, options);
  check(log.traces.size() == 2, "two cases");
  const auto& first = log.traces.at(0).events.at(0);
  check(first.activity == "Create" && first.attribute("Region") && *first.attribute("Region") == "North",
        "a further column's cell");
  check(first.attribute("Amount") && *first.attribute("Amount") == "12.5", "a number cell");
  check(first.attribute("Note") && *first.attribute("Note") == "first", "a text cell");
  check(!log.traces.at(0).events.at(1).attribute("Note"), "a blank cell stays missing");
}

}  // namespace

int main() {
  sizes();
  compact_strings();
  native_dates();
  attributes();
  csv_cells();
  if (failures != 0) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "review LW checks passed\n";
  return 0;
}
