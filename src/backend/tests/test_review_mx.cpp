#undef NDEBUG
// Round MX: tables and logs of a hundred attributes and more, an event's or a
// case's. Each attribute is asked once which column it belongs to, where every
// column searched all of them by name before.
//
// - KeyPlaces answers as its look-up does, whatever the order and gaps of the
//   keys, and for texts too many to be shared.
// - The frame view of a log holds, for every event and column, the cell that
//   dataframe_event_cell reads on its own, and of repeated keys the last.
// - An XES frame's columns stand and are typed as pandas has them.
// - A flat table's row holds an event's own fields and all of its case's.
// - The default features of a log of many case attributes are those counted
//   here in the plain way.
// - A wide CSV reads the same on one thread and on four, and the answer's
//   event attributes are those counted here.

#include "../key_places.hpp"
#include "minera/csv_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"
#include "minera/json_export.hpp"
#include "minera/log_conversion.hpp"
#include "minera/log_to_features.hpp"
#include "minera/xes_event_log_importer.hpp"

#include <algorithm>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

namespace {

using namespace minera;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  if (++failures <= 20) std::cerr << "FAIL: " << what << '\n';
}

// A portable generator (the standard distributions differ between libraries).
struct Random {
  std::uint64_t state;
  int operator()(int bound) {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<int>((state >> 33) % static_cast<std::uint64_t>(bound));
  }
};

void set_threads(const char* threads) {
#ifdef _WIN32
  _putenv_s("MINERA_READ_THREADS", threads ? threads : "");
#else
  if (threads) setenv("MINERA_READ_THREADS", threads, 1);
  else unsetenv("MINERA_READ_THREADS");
#endif
}

// A cell as text: what it holds and how.
std::string shown(const EventAttribute& cell) {
  std::string out = cell.key.str() + '|' + cell.value + '|' + std::to_string(static_cast<int>(cell.kind)) + (cell.is_null ? "|null" : "|") +
                    '|' + std::to_string(cell.typed_value.index()) + '|' + std::to_string(cell.children.size());
  for (const auto& child : cell.children) out += '(' + shown(child) + ')';
  return out;
}

void check_key_places() {
  Random random{11};
  std::vector<std::string> names;
  for (int i = 0; i < 90; ++i) names.push_back("key places test " + std::to_string(i));
  std::map<std::string, int> answers;
  for (std::size_t i = 0; i < names.size(); ++i) answers[names[i]] = static_cast<int>(i);
  detail::KeyPlaces<int> places;
  std::size_t looked_up = 0;
  const auto look_up = [&](const std::string& key) {
    ++looked_up;
    return answers.at(key);
  };
  std::vector<CompactString> held(names.begin(), names.end());
  for (int row = 0; row < 400; ++row) {
    std::size_t place = 0;
    for (std::size_t i = 0; i < names.size(); ++i) {
      if (random(4) == 0) continue;
      const auto& key = held[random(9) == 0 ? static_cast<std::size_t>(random(90)) : i];
      check(places.at(place++, key, look_up) == answers.at(key.str()), "the answer of " + key.str());
    }
  }
  check(looked_up < 20000, "most keys are not looked up again: " + std::to_string(looked_up));
  // Far more texts than are shared, each gone again before the next.
  detail::KeyPlaces<int> many;
  for (int i = 0; i < 60000; ++i) {
    const CompactString key("a key of its own, one of very many " + std::to_string(i));
    check(many.at(static_cast<std::size_t>(i % 3), key, [i](const std::string&) { return i; }) == i, "a key of its own");
  }
}

std::string xes_attribute(Random& random, const std::string& key, int kind) {
  const auto number = std::to_string(random(40) - 20);
  switch (kind) {
    case 0: return "<int key=\"" + key + "\" value=\"" + number + "\"/>";
    case 1: return "<float key=\"" + key + "\" value=\"" + (random(5) == 0 ? std::string("nan") : number + ".5") + "\"/>";
    case 2: return "<boolean key=\"" + key + "\" value=\"" + (random(2) ? "true" : "false") + "\"/>";
    case 3: return "<date key=\"" + key + "\" value=\"2024-01-0" + std::to_string(1 + random(9)) + "T10:00:00.000+02:00\"/>";
    case 4: return "<string key=\"" + key + "\" value=\"" + std::string(1, static_cast<char>('a' + random(4))) + "\"/>";
    default: return xes_attribute(random, key, random(5));
  }
}

// Cases of many attributes of every kind, with gaps, now and then a key twice
// or in another place.
std::string random_xes(std::uint64_t seed, int cases, int trace_keys, int event_keys) {
  Random random{seed};
  std::string text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\">";
  const auto attributes = [&](const char* prefix, int count) {
    std::vector<std::string> all;
    for (int k = 0; k < count; ++k)
      if (k % 5 != 1 || random(3) != 0) all.push_back(xes_attribute(random, prefix + std::to_string(k), k % 6));
    if (random(6) == 0) all.push_back(xes_attribute(random, prefix + std::to_string(random(count)), 0));
    if (random(6) == 0) std::swap(all.front(), all[all.size() / 2]);
    std::string out;
    for (const auto& one : all) out += one;
    return out;
  };
  for (int c = 0; c < cases; ++c) {
    text += "<trace><string key=\"concept:name\" value=\"case " + std::to_string(c) + "\"/>" + attributes("t", trace_keys);
    for (int e = random(4); e >= 0; --e)
      text += std::string("<event><string key=\"concept:name\" value=\"") + static_cast<char>('A' + random(3)) +
              "\"/><date key=\"time:timestamp\" value=\"2024-02-01T1" + std::to_string(random(10)) + ":00:00.000+00:00\"/>" +
              attributes("e", event_keys) + "</event>";
    text += "</trace>";
  }
  return text + "</log>";
}

EventLog xes_log(const std::string& text) {
  std::istringstream input(text);
  auto log = import_xes_event_log(input);
  log.dataframe_columns = std::make_shared<const DataFrameColumns>(xes_dataframe_columns(log));
  return log;
}

std::string wide_csv(std::uint64_t seed, int cases, int columns) {
  static const char* const kMissing[] = {"", "NA", "nan", "<NA>", "None", "#N/A"};
  Random random{seed};
  std::string text = "Order,Step,When,Who";
  for (int c = 0; c < columns; ++c) text += ",column " + std::to_string(c);
  text += '\n';
  for (int c = 0; c < cases; ++c)
    for (int e = 0; e < 3; ++e) {
      text += "o" + std::to_string(c) + ',' + static_cast<char>('A' + random(4)) + ",2024-01-0" + std::to_string(1 + e) + " 10:00:00,u" +
              std::to_string(random(5));
      for (int k = 0; k < columns; ++k) {
        text += ',';
        if (k % 7 == 3 && random(3) == 0) text += kMissing[random(6)];
        else if (k % 4 == 0) text += std::to_string(random(30));
        else if (k % 4 == 1) text += std::to_string(random(30)) + ".25";
        else if (k % 4 == 2) text += "\"text, " + std::to_string(random(50)) + '"';
        else text += random(2) ? "True" : "False";
      }
      text += '\n';
    }
  return text;
}

CsvEventData csv_data(const std::string& text, const char* threads) {
  set_threads(threads);
  CsvImportOptions options;
  options.case_id_column = "Order";
  options.activity_column = "Step";
  options.timestamp_column = "When";
  options.resource_column = "Who";
  std::istringstream input(text);
  auto data = import_csv_event_data(input, options);
  set_threads(nullptr);
  return data;
}

void check_frame_view(const EventLog& log, const std::string& label) {
  const auto& frame = *log.dataframe_columns;
  const auto view = dataframe_frame_event_log(log);
  std::set<std::string> some;
  for (std::size_t c = 0; c < frame.columns.size(); c += 3) some.insert(frame.columns[c].key);
  const auto narrow = dataframe_frame_event_log(log, some);
  std::size_t cells = 0;
  for (std::size_t t = 0; t < log.traces.size(); ++t)
    for (std::size_t e = 0; e < log.traces[t].events.size(); ++e) {
      const auto held_by = [](const Event& event, const std::string& key) {
        std::vector<std::string> held;
        for (const auto& attribute : event.attributes)
          if (attribute.key == key) held.push_back(shown(attribute));
        return held;
      };
      const auto& event = view.traces[t].events[e];
      for (const auto& column : frame.columns) {
        const auto alone = dataframe_event_cell(frame, column, log.traces[t].events[e]);
        const auto held = held_by(event, column.key);
        check(held.size() == 1, label + ": one cell of " + column.key);
        if (alone && !held.empty()) check(held.front() == shown(*alone), label + ": " + held.front() + " is " + shown(*alone));
        if (!alone && !held.empty()) {
          const bool missing = std::any_of(event.attributes.begin(), event.attributes.end(), [&](const auto& cell) {
            return cell.key == column.key && (cell.is_null || cell.value == "nan" || cell.value == "NaN" || cell.value == "NaT");
          });
          check(missing, label + ": a missing cell of " + column.key + " is " + held.front());
        }
        const auto kept = held_by(narrow.traces[t].events[e], column.key);
        check(some.contains(column.key) ? kept == held : kept.empty(), label + ": the wanted cells alone, " + column.key);
        ++cells;
      }
    }
  check(cells > 200, label + ": cells compared");
}

void check_xes_columns() {
  const auto text = std::string("<log><trace><string key=\"concept:name\" value=\"1\"/><int key=\"size\" value=\"3\"/><string key=\"area\" value=\"x\"/>") +
      "<event><string key=\"concept:name\" value=\"A\"/><string key=\"zone\" value=\"n\"/><int key=\"cost\" value=\"1\"/></event>" +
      "<event><string key=\"concept:name\" value=\"B\"/><int key=\"cost\" value=\"2\"/><boolean key=\"ok\" value=\"true\"/>"
      "<int key=\"count\" value=\"7\"/><int key=\"count\" value=\"8\"/></event></trace>" +
      "<trace><string key=\"concept:name\" value=\"2\"/><int key=\"size\" value=\"4\"/>"
      "<event><string key=\"concept:name\" value=\"A\"/><string key=\"zone\" value=\"s\"/><float key=\"cost\" value=\"2.5\"/><int key=\"count\" value=\"9\"/></event></trace></log>";
  auto log = xes_log(text);
  using Type = DataFrameColumnType;
  const auto listed = [](const std::vector<DataFrameColumn>& columns) {
    std::vector<std::pair<std::string, Type>> out;
    for (const auto& column : columns) out.emplace_back(column.key, column.type);
    return out;
  };
  // New columns of one event stand by name, those of a later one after them.
  const auto columns = listed(log.dataframe_columns->columns);
  std::vector<std::string> order;
  for (const auto& [key, type] : columns)
    if (key != "concept:name") order.push_back(key);
  check(order == std::vector<std::string>{"cost", "zone", "count", "ok"}, "the columns of an XES frame in order");
  std::map<std::string, Type> types(columns.begin(), columns.end());
  check(types["cost"] == Type::kFloat64 && types["zone"] == Type::kString && types["count"] == Type::kFloat64 && types["ok"] == Type::kObject,
        "the types of an XES frame's columns");
  check(listed(log.dataframe_columns->trace_columns) == std::vector<std::pair<std::string, Type>>{{"area", Type::kString}, {"size", Type::kInt64}},
        "the case columns of an XES frame");
  const auto view = dataframe_frame_event_log(log);
  for (const auto& attribute : view.traces[0].events[1].attributes)
    if (attribute.key == "count") check(attribute.value == "8.0", "a key held twice keeps its last value: " + attribute.value);
}

void check_table(const EventLog& log, const std::string& label) {
  const auto table = event_log_to_table(log);
  std::map<std::string, std::size_t> column;
  for (std::size_t c = 0; c < table.columns.size(); ++c) column[table.columns[c]] = c;
  check(column.size() == table.columns.size(), label + ": every column once");
  std::size_t row = 0;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) {
      std::map<std::string, std::string> wanted;
      for (const auto& attribute : event.attributes) wanted[attribute.key] = attribute.value;
      for (const auto& attribute : trace.attributes) wanted["case:" + attribute.key.str()] = attribute.value;
      wanted["case:concept:name"] = trace.case_id;
      wanted["concept:name"] = event.activity;
      const auto& cells = table.rows.at(row++);
      std::size_t filled = 0;
      for (const auto& cell : cells) filled += cell ? 1 : 0;
      for (const auto& [key, value] : wanted) {
        const auto& cell = cells.at(column.at(key));
        // A key that a case holds twice: the event's list keeps the first.
        check(cell && cell->key == key, label + ": the cell of " + key);
        if (cell && value != "nan") check(cell->value == value, label + ": " + key + " holds " + cell->value + ", not " + value);
      }
      check(filled >= wanted.size() && filled <= wanted.size() + 1, label + ": no cell beside them");
    }
  check(row == table.rows.size(), label + ": a row an event");
}

// Cases of many plain attributes: texts of few and of many values, numbers,
// some missing in one case.
void check_case_features() {
  Random random{5};
  EventLog log;
  constexpr int kCases = 40, kKeys = 60;
  for (int c = 0; c < kCases; ++c) {
    Trace trace;
    trace.case_id = "case " + std::to_string(c);
    trace.case_id_state = FirstClassAttributeState::kPresent;
    for (int k = 0; k < kKeys; ++k) {
      if (k % 10 == 7 && c == 13) continue;
      EventAttribute attribute;
      attribute.key = "attribute " + std::to_string(k);
      if (k % 3 == 0) {
        attribute.kind = AttributeKind::kInt;
        attribute.typed_value = static_cast<std::int64_t>(random(90));
        attribute.value = std::to_string(std::get<std::int64_t>(attribute.typed_value));
      } else {
        attribute.value = "value " + std::to_string(k % 3 == 1 ? random(5) : c);
      }
      trace.attributes.push_back(std::move(attribute));
    }
    Event event;
    event.activity = "A";
    event.activity_state = FirstClassAttributeState::kPresent;
    event.timestamp = "2024-01-01T10:00:00";
    event.timestamp_state = FirstClassAttributeState::kPresent;
    trace.events.push_back(event);
    log.traces.push_back(std::move(trace));
  }
  std::map<std::string, std::vector<double>> wanted;
  for (int k = 0; k < kKeys; ++k) {
    const std::string key = "attribute " + std::to_string(k);
    std::map<std::string, int> counts;
    std::vector<std::string> values;
    for (const auto& trace : log.traces)
      for (const auto& attribute : trace.attributes)
        if (attribute.key == key) {
          values.push_back(attribute.value);
          ++counts[attribute.value];
        }
    if (values.size() != log.traces.size()) continue;
    if (k % 3 == 0) {
      for (const auto& value : values) wanted["trace:" + key].push_back(std::stod(value));
    } else if (counts.size() <= 12) {
      for (const auto& [value, count] : counts)
        for (const auto& held : values) wanted["trace:" + key + "@" + value].push_back(held == value ? 1.0 : 0.0);
    }
  }
  LogToFeaturesOptions options;
  options.numbers_only = true;
  const auto features = log_to_features(log, options);
  std::size_t found = 0;
  for (std::size_t f = 0; f < features.feature_names.size(); ++f) {
    const auto& name = features.feature_names[f];
    if (!name.starts_with("trace:")) continue;
    const auto expected = wanted.find(name);
    check(expected != wanted.end(), "no such feature: " + name);
    if (expected == wanted.end()) continue;
    ++found;
    for (std::size_t t = 0; t < log.traces.size(); ++t)
      check(features.trace_numbers[t][f] == expected->second[t], name + " of case " + std::to_string(t));
  }
  check(found == wanted.size() && found > 60, "every case attribute's features: " + std::to_string(found));

  // One case that holds a key twice is ambiguous, as before.
  log.traces[3].attributes.push_back(log.traces[3].attributes[1]);
  std::string error;
  try {
    (void)log_to_features(log, options);
  } catch (const std::exception& caught) {
    error = caught.what();
  }
  check(error.find("ambiguous") != std::string::npos, "a key held twice by a case: " + error);
}

void check_wide_csv() {
  const auto text = wide_csv(3, 700, 260);
  const auto one = csv_data(text, "1"), four = csv_data(text, "4");
  check(one.log.traces.size() == 700 && four.log.traces.size() == 700, "the cases of a wide table");
  const auto cells_of = [](const EventLog& log) {
    std::string out;
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events)
        for (const auto& attribute : event.attributes) out += shown(attribute) + '\n';
    return out;
  };
  const auto cells = cells_of(one.log);
  check(cells.size() > 1000000 && cells == cells_of(four.log), "a wide table on one thread and on four");
  const auto &left = *one.log.dataframe_columns, &right = *four.log.dataframe_columns;
  check(left.columns.size() == right.columns.size() && left.columns.size() >= 260, "the columns of a wide table");
  for (std::size_t c = 0; c < std::min(left.columns.size(), right.columns.size()); ++c)
    check(left.columns[c].key == right.columns[c].key && left.columns[c].type == right.columns[c].type,
          "the type of " + left.columns[c].key);

  // The answer's event attributes, counted by several threads.
  std::map<std::string, std::map<std::string, std::size_t>> counts;
  for (const auto& trace : one.log.traces)
    for (const auto& event : trace.events)
      for (const auto& attribute : event.attributes)
        if (!attribute.is_null) ++counts[attribute.key][attribute.value];
  std::string wanted;
  for (const auto& [key, values] : counts) {
    std::size_t events = 0;
    std::vector<std::pair<std::string, std::size_t>> sorted(values.begin(), values.end());
    for (const auto& value : sorted) events += value.second;
    std::sort(sorted.begin(), sorted.end(),
              [](const auto& a, const auto& b) { return a.second != b.second ? a.second > b.second : a.first < b.first; });
    wanted += (wanted.empty() ? "" : ",\n") + ("    {\"key\": \"" + key) + "\", \"events\": " + std::to_string(events) +
              ", \"distinct_values\": " + std::to_string(sorted.size()) + ", \"values\": [";
    for (std::size_t i = 0; i < std::min<std::size_t>(25, sorted.size()); ++i)
      wanted += (i ? ", " : "") + ("{\"value\": \"" + sorted[i].first) + "\", \"count\": " + std::to_string(sorted[i].second) + '}';
    wanted += "]}";
  }
  const auto json = analysis_json("wide", one.log, discover_directly_follows_graph(one.log));
  const std::string field = "\"event_attributes\": [\n";
  const auto at = json.find(field);
  check(at != std::string::npos && json.compare(at + field.size(), wanted.size() + 4, wanted + "\n  ]") == 0,
        "the event attributes of a wide table");
  check_frame_view(csv_data(wide_csv(8, 30, 90), nullptr).log, "a wide CSV");
}

}  // namespace

int main() {
  check_key_places();
  check_xes_columns();
  for (std::uint64_t seed = 1; seed <= 6; ++seed) {
    const auto log = xes_log(random_xes(seed, 25, seed % 2 ? 40 : 4, seed % 3 ? 45 : 8));
    check_frame_view(log, "random XES " + std::to_string(seed));
    check_table(log, "random XES " + std::to_string(seed));
  }
  check_case_features();
  check_wide_csv();
  if (failures) std::cerr << failures << " checks failed\n";
  return failures ? 1 : 0;
}
