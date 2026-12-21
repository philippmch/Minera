// Round MA: big logs read and prepared on several threads, with the same
// results as one pass.
//
// - An XES document read in parts (small part sizes force many) gives the
//   log one read gives, the same errors, the same untimed events left out,
//   for each strict reader, with and without the log's own offsets, and with
//   comments, processing instructions, log attributes, globals and orphan
//   events between the traces.
// - event_log_to_table built in parts gives the table of
//   event_stream_to_table(event_log_to_event_stream(...)), columns in the
//   order one pass meets them, also when later parts name new columns.
// - Python's str hash of ASCII text (now hashed without copying) matches
//   CPython 3.11 under PYTHONHASHSEED=0.
// - np.unique's groups of an all-text case column (now sorted as bytes)
//   match the groups read through Python scalars.

#include "../python_str_set.hpp"
#include "../tools/frame_case_groups.hpp"
#include "minera/csv_untimed_rows.hpp"
#include "minera/log_conversion.hpp"
#include "minera/xes_event_log_importer.hpp"
#include "minera/xes_export.hpp"

#include <cstdint>
#include <iostream>
#include <random>
#include <sstream>
#include <string>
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

struct Read {
  std::string xes, error, orders, untimed;
  bool operator==(const Read&) const = default;
};

Read read(const std::string& document, const XesImportOptions& options, bool drop_untimed) {
  Read result;
  CsvUntimedRowsScope scope(drop_untimed);
  try {
    std::istringstream input(document);
    const auto log = import_xes_event_log(input, options);
    result.xes = to_xes(log);
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events) result.orders += std::to_string(event.input_order) + ",";
    for (const auto& attribute : log.attributes) result.orders += attribute.key + "=" + attribute.value + ";";
    result.orders += std::to_string(log.metadata.globals.size()) + "/" + std::to_string(log.metadata.extensions.size()) +
                     "/" + std::to_string(log.metadata.classifiers.size());
  } catch (const std::exception& error) {
    result.error = error.what();
  }
  const auto& untimed = scope.rows();
  result.untimed = std::to_string(untimed.missing) + "/" + std::to_string(untimed.unreadable) + "/" + untimed.example +
                   "/" + untimed.example_case;
  return result;
}

std::string trace_text(int c, int events, std::mt19937& random) {
  std::string text = "<trace>\n  <string key=\"concept:name\" value=\"case " + std::to_string(c % 37) + "\"/>\n";
  for (int e = 0; e < events; ++e) {
    text += "  <event><string key=\"concept:name\" value=\"step " + std::to_string(random() % 6) + "\"/>";
    const int day = 1 + static_cast<int>(random() % 28);
    std::string date = "2021-03-" + std::string(day < 10 ? "0" : "") + std::to_string(day) + "T10:00:00.000+01:00";
    if (random() % 50 == 0) date = "unknown";
    if (random() % 60 != 0) text += "<date key=\"time:timestamp\" value=\"" + date + "\"/>";
    if (random() % 3 == 0) text += "<int key=\"amount\" value=\"" + std::to_string(random() % 1000) + "\"/>";
    text += "</event>\n";
  }
  return text + "</trace>\n";
}

std::string document(std::mt19937& random, const std::string& between, const std::string& tail) {
  std::string text =
      "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- written by a tool, <trace> in a comment -->\n"
      "<log xes.version=\"1.0\" note=\"a > b\" xmlns=\"http://www.xes-standard.org/\">\n"
      "<extension name=\"Concept\" prefix=\"concept\" uri=\"http://www.xes-standard.org/concept.xesext\"/>\n"
      "<global scope=\"event\"><string key=\"concept:name\" value=\"x\"/></global>\n"
      "<classifier name=\"Activity\" keys=\"concept:name\"/>\n<string key=\"concept:name\" value=\"log\"/>\n";
  for (int c = 0; c < 60; ++c) {
    if (c == 30) text += between;
    text += trace_text(c, 1 + static_cast<int>(random() % 7), random);
  }
  return text + tail + "</log>\n";
}

void check_xes_parts() {
  std::mt19937 random(11);
  const std::vector<std::pair<std::string, std::pair<std::string, std::string>>> shapes = {
      {"plain", {"", ""}},
      {"a log attribute between traces", {"<string key=\"between\" value=\"b\"/>\n", ""}},
      {"a global between traces", {"<global scope=\"trace\"><string key=\"g\" value=\"1\"/></global>\n", ""}},
      {"a comment between traces", {"<!-- <trace> -->\n", ""}},
      {"a processing instruction between traces", {"<?pi <trace> ?>\n", ""}},
      {"an orphan event between traces", {"<event><string key=\"concept:name\" value=\"o\"/></event>\n", ""}},
      {"a nested trace", {"<trace><string key=\"concept:name\" value=\"n\"/>\n", "</trace>\n"}},
      {"self-closing traces", {"<trace/>\n<trace/>\n", ""}},
      {"log attributes after the traces", {"", "<string key=\"tail\" value=\"t\"/>\n"}},
      {"an unclosed trace", {"", "<trace><string key=\"concept:name\" value=\"z\"/>\n"}},
  };
  const std::vector<XesImportVariant> variants = {XesImportVariant::kIterparse, XesImportVariant::kIterparse20,
                                                  XesImportVariant::kIterparseMemoryCompressed};
  for (const auto& [name, around] : shapes) {
    const auto text = document(random, around.first, around.second);
    for (const auto variant : variants)
      for (const bool keep_offsets : {false, true})
        for (const bool drop_untimed : {false, true}) {
          XesImportOptions options;
          options.variant = variant;
          options.keep_offsets = keep_offsets;
          detail::set_xes_part_sizes({~std::size_t{0}, 1});
          const auto whole = read(text, options, drop_untimed);
          for (const std::size_t part : {std::size_t{1}, std::size_t{300}, std::size_t{4000}}) {
            detail::set_xes_part_sizes({0, part});
            const auto parts = read(text, options, drop_untimed);
            check(parts == whole, name + ": read in parts of " + std::to_string(part) + " bytes (variant " +
                                      std::to_string(static_cast<int>(variant)) + ", offsets " +
                                      std::to_string(keep_offsets) + ", untimed " + std::to_string(drop_untimed) +
                                      ")" + (whole.error.empty() ? "" : ", error " + whole.error) +
                                      (parts.error.empty() ? "" : ", parts' error " + parts.error));
          }
        }
    if (name == "plain") {
      XesImportOptions options;
      detail::set_xes_part_sizes({~std::size_t{0}, 1});
      check(read(text, options, false).error.empty(), "the plain document reads");
    }
  }
  // A cancel hook stops a read in parts as it stops one read.
  {
    std::string big = document(random, "", "");
    XesImportOptions options;
    options.cancelled = [] { return true; };
    detail::set_xes_part_sizes({0, 300});
    std::string error;
    try {
      std::istringstream input(big);
      (void)import_xes_event_log(input, options);
    } catch (const std::exception& caught) {
      error = caught.what();
    }
    check(error == "XES import was cancelled", "a cancelled read in parts says so: " + error);
  }
  detail::set_xes_part_sizes({});
}

void check_table_parts() {
  // Over 100,000 events in several parts; a column first named in the
  // third part, one only in the first part, and null cells.
  EventLog log;
  std::mt19937 random(5);
  for (int c = 0; c < 20000; ++c) {
    Trace trace;
    trace.case_id = "c" + std::to_string(c);
    trace.case_id_state = FirstClassAttributeState::kPresent;
    trace.case_id_source_key = "concept:name";
    trace.attributes.push_back({"concept:name", trace.case_id, AttributeKind::kString});
    if (c % 7 == 0) trace.attributes.push_back({"region", c % 2 ? "north" : "south", AttributeKind::kString});
    for (int e = 0; e < 6; ++e) {
      Event event;
      event.case_id = trace.case_id;
      event.case_id_state = FirstClassAttributeState::kPresent;
      event.activity = "a" + std::to_string(random() % 5);
      event.activity_state = FirstClassAttributeState::kPresent;
      event.activity_source_key = "concept:name";
      if (c < 3000 && e == 2) event.attributes.push_back({"early", "x", AttributeKind::kString});
      if (c > 12000 && e == 1) event.attributes.push_back({"late", std::to_string(e), AttributeKind::kInt});
      if (e == 3) event.attributes.push_back({"maybe", "", AttributeKind::kString, true});
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  for (const bool remove_nulls : {false, true}) {
    LogConversionOptions options;
    options.include_case_attributes = true;
    options.remove_null_fields = remove_nulls;
    const auto table = event_log_to_table(log, options);
    const auto expected = event_stream_to_table(event_log_to_event_stream(log, options), options);
    check(table.columns == expected.columns, "the table's columns in one pass's order");
    check(table.rows == expected.rows, std::string("the table's rows") + (remove_nulls ? " without nulls" : ""));
  }
}

void check_str_hash() {
  // CPython 3.11, PYTHONHASHSEED=0.
  const std::vector<std::pair<std::string, std::int64_t>> known = {
      {"A_Create Application", -1030860087371839919LL},
      {"W_Validate application", -449092474832803285LL},
      {"abc", -4594863902769663758LL},
      {"abcdefgh", 4574395652268504554LL},
      {"abcdefghi", -532774252720507163LL},
      {"x", -3368204716105132637LL},
      {"\xc3\x84pfel", 8381910789834671255LL},
      {"\xe6\x97\xa5\xe6\x9c\xac", 6243316497235261705LL},
  };
  for (const auto& [text, hash] : known) {
    const auto got = detail::python_str_hash_seed0(text);
    check(got && static_cast<std::int64_t>(*got) == hash, "hash(" + text + ")");
  }
  check(!detail::python_str_hash_seed0("\xff"), "invalid UTF-8 has no hash");
}

void check_text_case_groups() {
  std::mt19937 random(3);
  const std::vector<std::string> pool = {"", "a", "b", "ab", "a b", "B", "case 10", "case 9", "case 100",
                                         "\xc3\xa9", "\xe6\x97\xa5", "z", "Z", "a\xc3\xa9", "10", "9"};
  for (int round = 0; round < 200; ++round) {
    EventTable table;
    table.columns = {"case:concept:name", "concept:name"};
    const int rows = 1 + static_cast<int>(random() % 40);
    for (int r = 0; r < rows; ++r) {
      std::vector<std::optional<EventAttribute>> row(2);
      row[0] = EventAttribute{"case:concept:name", pool[random() % pool.size()], AttributeKind::kString};
      row[1] = EventAttribute{"concept:name", "a", AttributeKind::kString};
      table.rows.push_back(std::move(row));
    }
    const auto text = frame_case_groups_detail::np_unique_text_groups(table, 0);
    const auto scalar = frame_case_groups_detail::np_unique_scalar_groups(table, 0, "case:concept:name");
    check(text && *text == scalar, "text case groups round " + std::to_string(round));
  }
  // Not all text: the scalar path.
  EventTable typed;
  typed.columns = {"case:concept:name"};
  typed.rows.push_back({EventAttribute{"case:concept:name", "1", AttributeKind::kInt}});
  check(!frame_case_groups_detail::np_unique_text_groups(typed, 0), "an int case column is not text");
  typed.rows[0][0]->kind = AttributeKind::kString;
  typed.rows.push_back({EventAttribute{"case:concept:name", "", AttributeKind::kString, true}});
  check(!frame_case_groups_detail::np_unique_text_groups(typed, 0), "a None case is not text");
}

}  // namespace

int main() {
  check_xes_parts();
  check_table_parts();
  check_str_hash();
  check_text_case_groups();
  if (failures) {
    std::cerr << failures << " failure(s)\n";
    return 1;
  }
  std::cout << "review MA checks passed\n";
  return 0;
}
