// Round NV: a big log's cases as numbers (GET /api/traces?shape=compact&columns=<most>, case_columns.cpp). What they
// say is read back and held against the log itself: each event's step, time, person, lifecycle and columns, however
// many threads wrote them, whichever way a column is told in.

#include "minera/analysis_json_traces.hpp"
#include "minera/json_export.hpp"
#include "minera/directly_follows_graph.hpp"
#include "minera/event_log.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <map>
#include <optional>
#include <random>
#include <set>
#include <string>
#include <utility>
#include <vector>

using namespace minera;

namespace {

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition && ++failures < 40) std::cerr << "FAIL: " << what << '\n';
}

// As much JSON as the header needs.
struct Json {
  std::string text;  // a string, or a number's digits
  std::vector<Json> items;
  std::map<std::string, Json> members;
  bool null = false;
  [[nodiscard]] bool has(const std::string& key) const { return members.count(key) != 0; }
  [[nodiscard]] const Json& at(const std::string& key) const { return members.at(key); }
  [[nodiscard]] std::size_t number(const std::string& key) const { return std::stoull(members.at(key).text); }
};
struct Reader {
  const std::string& s;
  std::size_t i = 0;
  std::string string() {
    std::string out;
    for (++i; s.at(i) != '"'; ++i) {
      if (s[i] != '\\') { out += s[i]; continue; }
      const char c = s[++i];
      if (c == 'n') out += '\n';
      else if (c == 't') out += '\t';
      else if (c == 'u') { out += static_cast<char>(std::stoi(s.substr(i + 1, 4), nullptr, 16)); i += 4; }
      else out += c;
    }
    ++i;
    return out;
  }
  Json value() {
    while (s.at(i) == ' ') ++i;
    Json out;
    if (s[i] == '"') { out.text = string(); return out; }
    if (s[i] == '[' || s[i] == '{') {
      const bool object = s[i] == '{';
      const char end = object ? '}' : ']';
      for (++i; s.at(i) != end;) {
        if (s[i] == ',' || s[i] == ' ') { ++i; continue; }
        if (!object) { out.items.push_back(value()); continue; }
        auto key = string();
        ++i;
        out.members[key] = value();
      }
      ++i;
      return out;
    }
    while (i < s.size() && s[i] != ',' && s[i] != ']' && s[i] != '}') out.text += s[i++];
    out.null = out.text == "null";
    return out;
  }
};

EventAttribute text(std::string key, std::string value) {
  EventAttribute attribute;
  attribute.key = std::move(key);
  attribute.value = std::move(value);
  return attribute;
}
EventAttribute none(std::string key) {
  auto attribute = text(std::move(key), "");
  attribute.is_null = true;
  return attribute;
}

// The parts of an answer, and what they say of one thing at a time.
struct Answer {
  std::string bytes, numbers, texts;
  Json head;

  explicit Answer(const CaseColumns& columns) {
    for (const auto& section : columns.sections()) bytes.append(section.data.get(), section.size);
    std::uint32_t sizes[3] = {};
    check(bytes.size() == columns.size() && bytes.size() >= 16 && bytes.starts_with("MNRC"), "an answer begins with its mark");
    std::memcpy(sizes, bytes.data() + 4, sizeof sizes);
    check(16 + sizes[0] + sizes[1] + sizes[2] == bytes.size() && sizes[0] % 8 == 0, "its sizes are those of its parts");
    const std::string header = bytes.substr(16, sizes[0]);
    numbers = bytes.substr(16 + sizes[0], sizes[1]);
    texts = bytes.substr(16 + sizes[0] + sizes[1]);
    Reader reader{header};
    head = reader.value();
  }
  template <typename T>
  [[nodiscard]] T number(std::size_t place, std::size_t at) const {
    T out;
    check(place % sizeof(T) == 0 && place + (at + 1) * sizeof(T) <= numbers.size(), "a number lies among the numbers");
    std::memcpy(&out, numbers.data() + place + at * sizeof(T), sizeof(T));
    return out;
  }
  [[nodiscard]] Json list(const Json& place) const {
    const std::string own = texts.substr(std::stoull(place.items.at(0).text), std::stoull(place.items.at(1).text));
    Reader reader{own};
    return reader.value();
  }
  // All of TEXTS, each cut out of the 4,096 it is put together with, in characters as a page counts them.
  [[nodiscard]] std::vector<std::string> all_texts(const Json& sent) const {
    std::vector<std::string> out;
    const auto count = sent.number("count"), starts = sent.number("starts"), at = sent.number("at");
    const auto& pieces = sent.at("pieces").items;
    check(pieces.size() == (count + 4095) / 4096 + 1, "a piece for every 4,096 texts");
    for (std::size_t piece = 0; piece + 1 < pieces.size(); ++piece) {
      const std::size_t begin = std::stoull(pieces[piece].text), end = std::stoull(pieces[piece + 1].text);
      const std::string whole = texts.substr(at + begin, end - begin);
      std::vector<std::size_t> bytes;  // where each character begins
      for (std::size_t byte = 0; byte < whole.size();) {
        const auto lead = static_cast<unsigned char>(whole[byte]);
        const std::size_t length = lead < 0x80 ? 1 : lead < 0xE0 ? 2 : lead < 0xF0 ? 3 : 4;
        bytes.push_back(byte);
        if (length == 4) bytes.push_back(byte);
        byte += length;
      }
      bytes.push_back(whole.size());
      const auto last = std::min(count, (piece + 1) * 4096);
      for (auto text = piece * 4096; text < last; ++text) {
        const auto from = bytes.at(number<std::uint32_t>(starts, text));
        const auto to = text + 1 == last ? whole.size() : bytes.at(number<std::uint32_t>(starts, text + 1));
        out.push_back(whole.substr(from, to - from));
      }
    }
    return out;
  }
};

struct Shape {
  std::size_t cases, most;
  bool one_form, sites_blank, attributes, lifecycles, stray_time;
};

// 2024-01-01 is day 19,723.
constexpr double kStart = 19'723 * 86'400'000.0;
std::string two(std::size_t number) { return (number < 10 ? "0" : "") + std::to_string(number); }
// Minutes after the start, within January.
std::string stamp(std::size_t minutes, const std::string& tail) {
  return "2024-01-" + two(1 + minutes / 1440 % 28) + "T" + two(minutes / 60 % 24) + ":" + two(minutes % 60) + ":00" + tail;
}

EventLog made(const Shape& shape, unsigned seed) {
  std::mt19937 random(seed);
  const auto below = [&](std::size_t size) { return static_cast<std::size_t>(random() % size); };
  EventLog log;
  const std::vector<std::string> steps{"Order", "Pr\xC3\xBC" "fen", "Ship \"now\"", "Pay"}, places{"Nord", "S\xC3\xBC" "d", "\xF0\x9F\x8F\xA0 home", "a\\b"};
  for (std::size_t c = 0; c < shape.cases; ++c) {
    Trace trace;
    trace.case_id = "C\xC3\xA4 " + std::to_string(c * 7);
    if (shape.attributes && c % 3) {
      trace.attributes.push_back(text("Region", "R " + std::to_string(below(3))));
      if (c % 2) trace.attributes.push_back(none("Closed"));
    }
    const auto site = places[below(4)];
    const auto policy = "P\xE2\x82\xAC" + std::to_string(c);
    const auto count = below(7);
    std::size_t minute = c % 1000;
    std::vector<EventAttribute> last;
    for (std::size_t e = 0; e < count; ++e) {
      Event event;
      event.case_id = trace.case_id;
      event.activity = steps[below(4)];
      minute += 1 + below(500);
      const auto odd = below(40);
      event.timestamp = shape.one_form ? stamp(minute, ".250+01:00") : odd == 0 ? "soon" : stamp(minute, odd < 20 ? "+01:00" : "+02:00");
      if (const auto who = below(6)) event.resource = "Person " + std::to_string(who);
      else if (below(2)) event.resource_state = FirstClassAttributeState::kPresent;
      if (shape.lifecycles && below(3)) event.lifecycle = below(2) ? "start" : "complete";
      const auto kind = below(12);
      std::vector<EventAttribute> own;
      if (kind == 1 && !last.empty()) own = last;  // all as before
      else if (kind > 1) {
        own.push_back(shape.sites_blank && below(9) == 0 ? text("site", "") : text("site", site));
        own.push_back(text("policy", policy));
        if (kind > 3) {
          own.push_back(below(4) == 0 ? none("remark") : below(4) == 0 ? text("remark", "") : text("remark", "Remark " + std::to_string(random())));
          own.push_back(shape.stray_time && below(500) == 0 ? text("begun", "later") : text("begun", stamp(minute + below(20'000), "")));
        } else {
          own.push_back(below(5) == 0 ? none("due") : text("due", stamp(below(40'000), "Z")));
        }
      }
      last = own;
      event.attributes = AttributeList(std::move(own));
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void agrees(const Shape& shape, unsigned seed) {
  const auto log = made(shape, seed);
  const auto graph = discover_directly_follows_graph(log);
  const std::string name = std::to_string(shape.cases) + " cases, " + std::to_string(shape.most) + " values: ";
  const auto columns = analysis_traces_columns(log, graph, "{\"trace_count\":" + std::to_string(log.trace_count()), shape.most);
  check(columns.size() > 0, name + "told in numbers");
  if (!columns.size()) return;
  const Answer answer(columns);
  const auto& head = answer.head;
  check(head.at("shape").text == "columns" && head.number("trace_count") == shape.cases, name + "the header goes on from what it was given");
  struct Known { const Json* sent = nullptr; std::vector<std::string> texts, first; std::set<std::string> values; bool alike = true; };
  std::vector<Known> known;
  for (const auto& sent : head.at("columns").items) {
    Known own;
    own.sent = &sent;
    if (sent.has("codes")) for (const auto& item : answer.list(sent.at("texts")).items) own.texts.push_back(item.text);
    else if (sent.has("numbers")) own.texts = answer.all_texts(sent.at("texts"));
    known.push_back(std::move(own));
  }
  const auto named = [&](const char* key) {
    std::vector<std::string> out{""};
    if (head.has(key)) for (const auto& item : answer.list(head.at(key).at("texts")).items) out.push_back(item.text);
    return out;
  };
  const auto people = named("who"), lifecycles = named("lifecycles");
  std::vector<Json> attributes;
  if (head.has("attributes")) for (const auto& place : head.at("attributes").items) for (auto& item : answer.list(place).items) attributes.push_back(item);
  check(head.has("attributes") == shape.attributes && (!shape.attributes || attributes.size() == shape.cases), name + "each case has its attributes");
  check(head.has("form") == shape.one_form && head.has("stamps") != shape.one_form, name + "one way to write the times is told as such");
  const auto ids = answer.all_texts(head.at("ids")), stamps = head.has("stamps") ? answer.all_texts(head.at("stamps")) : std::vector<std::string>{};
  std::size_t at = 0;
  for (std::size_t c = 0; c < shape.cases; ++c) {
    const auto& trace = log.traces[c];
    check(answer.number<std::int32_t>(head.number("starts"), c) == static_cast<std::int32_t>(at), name + "where a case begins");
    check(ids.at(c) == trace.case_id, name + "a case's id");
    if (shape.attributes) {
      const auto& own = attributes[c];
      check(trace.attributes.empty() ? own.text == "0" : own.members.size() == trace.attributes.size(), name + "a case's attributes");
      for (const auto& attribute : trace.attributes)
        check(attribute.is_null ? own.at(std::string(attribute.key)).null : own.at(std::string(attribute.key)).text == attribute.value, name + "an attribute of a case");
    }
    std::vector<std::size_t> having(known.size());
    std::vector<std::string> only(known.size());
    std::int32_t layout = 0;
    for (std::size_t e = 0; e < trace.events.size(); ++e, ++at) {
      const auto& event = trace.events[e];
      check(answer.number<std::int32_t>(head.number("steps"), at) == static_cast<std::int32_t>(*graph.activity_id(event.activity)), name + "a step");
      const auto time = answer.number<double>(head.number("instants"), at);
      if (event.timestamp == "soon") check(std::isnan(time), name + "a time left to the page");
      else {
        const auto minutes = ((std::stoi(event.timestamp.substr(8, 2)) - 1) * 24 + std::stoi(event.timestamp.substr(11, 2))) * 60 + std::stoi(event.timestamp.substr(14, 2));
        const auto offset = event.timestamp.find("+02:00") != std::string::npos ? 120 : 60;
        check(time == kStart + (minutes - offset) * 60'000.0 + (shape.one_form ? 250 : 0), name + "a time: " + event.timestamp);
      }
      if (!shape.one_form) check(stamps.at(at) == event.timestamp, name + "a time's text");
      const auto who = head.has("who") ? answer.number<std::uint32_t>(head.at("who").number("numbers"), at) : 0;
      check((who > 0) == event.has_resource() && (!who || people.at(who) == event.resource), name + "a person");
      const auto lifecycle = head.has("lifecycles") ? answer.number<std::uint32_t>(head.at("lifecycles").number("numbers"), at) : 0;
      check((lifecycle > 0) == event.has_lifecycle() && (!lifecycle || lifecycles.at(lifecycle) == event.lifecycle), name + "a lifecycle");
      const auto laid = answer.number<std::int32_t>(head.number("laid"), at);
      const AttributeView cells = event.attributes;
      check((laid == 0) == cells.empty(), name + "an event without columns");
      if (laid < 0) check(e > 0 && layout > 0 && std::equal(cells.begin(), cells.end(), AttributeView(trace.events[e - 1].attributes).begin(), [](const auto& a, const auto& b) { return a.key == b.key && a.is_null == b.is_null && a.value == b.value; }), name + "all as before");
      if (laid >= 0) layout = laid;
      if (cells.empty()) continue;
      const auto& places = head.at("layouts").items.at(static_cast<std::size_t>(layout) - 1).items;
      check(places.size() == cells.size(), name + "an event's columns");
      for (std::size_t k = 0; k < cells.size(); ++k) {
        const std::size_t place = std::stoull(places.at(k).text);
        auto& own = known.at(place);
        const auto& sent = *own.sent;
        const auto& cell = cells[k];
        check(sent.at("key").text == std::string_view(cell.key), name + "a column's name");
        std::optional<std::string> told;
        if (sent.has("codes")) {
          const auto code = answer.number<std::uint16_t>(sent.number("codes"), at);
          if (code) told = own.texts.at(code - 1);
          else if (sent.has("empties") && answer.number<std::uint8_t>(sent.number("empties"), at)) told = "";
        } else if (sent.has("times")) {
          const auto own_time = answer.number<double>(sent.number("times"), at);
          if (!std::isnan(own_time)) {
            const auto minutes = static_cast<std::size_t>((own_time - kStart) / 60'000);
            told = stamp(minutes, sent.at("form").text.substr(19));
          }
        } else if (const auto number = answer.number<std::uint32_t>(sent.number("numbers"), at)) told = own.texts.at(number - 1);
        check(cell.is_null ? !told : told && *told == cell.value, name + "a value of " + std::string(cell.key) + ": " + (told ? *told : "none"));
        if (cell.is_null || cell.value.empty()) continue;
        ++having[place];
        if (only[place].empty()) only[place] = cell.value;
        else if (only[place] != cell.value) own.alike = false;
        if (own.values.insert(cell.value).second) own.first.push_back(cell.value);
      }
    }
    for (std::size_t k = 0; k < known.size(); ++k) if (having[k] && having[k] != trace.events.size()) known[k].alike = false;
  }
  check(answer.number<std::int32_t>(head.number("starts"), shape.cases) == static_cast<std::int32_t>(at), name + "where the last case ends");
  std::set<std::string> ways;
  for (const auto& own : known) {
    const auto& sent = *own.sent;
    check(sent.has("codes") == (own.values.size() <= shape.most), name + "a column is numbered up to so many values: " + sent.at("key").text);
    if (sent.has("codes")) check(own.texts == own.first, name + "values are numbered as they come up");
    else check((sent.at("byCase").text == "true") == own.alike, name + "whether every case has one value: " + sent.at("key").text);
    ways.insert(sent.has("codes") ? "codes" : sent.has("times") ? "times" : "texts");
  }
  if (shape.most < 20 && shape.cases > 100) check(ways.size() == (shape.stray_time && shape.cases < 1000 ? ways.size() : 3), name + "columns are told in all three ways");
}

void what_cannot_be_told() {
  EventLog log;
  Trace trace;
  trace.case_id = "1";
  Event event;
  event.activity = "A";
  event.timestamp = "2024-01-01T00:00:00Z";
  event.attributes = AttributeList(std::vector<EventAttribute>{text("a", "1"), text("a", "2")});
  trace.events.push_back(event);
  log.traces.push_back(trace);
  const auto told = [&] { return analysis_traces_columns(log, discover_directly_follows_graph(log), "{\"trace_count\":1", 100).size(); };
  check(!told(), "a column named twice is left to the text");
  log.traces[0].events[0].attributes = AttributeList(std::vector<EventAttribute>{text("a", "\xC3")});
  check(!told(), "so is a value that is no UTF-8");
  log.traces[0].events[0].attributes = AttributeList(std::vector<EventAttribute>{text("a", "1")});
  check(told() > 0, "and nothing else of it");
  log.traces[0].case_id = "\xC3";
  check(!told(), "nor a case id that is no UTF-8");
  check(analysis_traces_columns(EventLog{}, discover_directly_follows_graph(EventLog{}), "{\"trace_count\":0", 100).size() > 0, "a log without cases");
}

// A column whose values are mostly its own is counted by several threads, each a part of the values: the same answer.
void values_counted_in_parts() {
  EventLog log;
  std::mt19937 random(5);
  constexpr int kColumns = 8;
  std::vector<std::map<std::string, std::uint64_t>> counted(kColumns);
  std::vector<std::uint64_t> carriers(kColumns, 0);
  for (int c = 0; c < 9'000; ++c) {
    Trace trace;
    trace.case_id = std::to_string(c);
    for (int e = 0; e < 10; ++e) {
      Event event;
      event.activity = e % 2 ? "A" : "B";
      std::vector<EventAttribute> cells;
      for (int k = 0; k < kColumns; ++k) {
        // The first three: mostly a value of its own, a few that come again, some without one.
        const auto value = random();
        const auto name = "c" + std::to_string(k);
        if (k < 3 && value % 7 == 0) { cells.push_back(none(name)); continue; }
        cells.push_back(text(name, k < 3 && value % 11 != 0 ? std::to_string(random() % 4'000'000) : std::to_string(value % 90)));
        ++counted[k][cells.back().value];
        ++carriers[k];
      }
      event.attributes = AttributeList(std::move(cells));
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  const auto json = analysis_json("test", log, discover_directly_follows_graph(log));
  for (int k = 0; k < kColumns; ++k) {
    std::vector<std::pair<std::string, std::uint64_t>> values(counted[k].begin(), counted[k].end());
    std::stable_sort(values.begin(), values.end(), [](const auto& a, const auto& b) { return a.second > b.second; });
    auto expected = "{\"key\": \"c" + std::to_string(k) + "\", \"events\": " + std::to_string(carriers[k]) +
                    ", \"distinct_values\": " + std::to_string(values.size()) + ", \"values\": [";
    for (std::size_t i = 0; i < 25; ++i)
      expected += (i ? ", " : "") + ("{\"value\": \"" + values[i].first) + "\", \"count\": " + std::to_string(values[i].second) + '}';
    check(json.find(expected + "]}") != std::string::npos, "the values of column " + std::to_string(k));
  }
}

}  // namespace

int main() {
  for (unsigned seed = 1; seed <= 6; ++seed) {
    agrees({40, 5, seed % 2 == 0, true, true, true, false}, seed);
    agrees({900, 4, seed % 2 == 1, seed % 3 == 0, seed % 2 == 0, seed % 3 == 1, seed % 2 == 0}, seed);
  }
  // Several threads, and more texts than are read together.
  agrees({5'000, 4, true, false, false, false, false}, 11);
  agrees({5'000, 4, false, true, true, true, true}, 12);
  agrees({5'000, 3'000, true, true, false, true, false}, 13);
  agrees({5'000, 65'535, false, false, true, false, true}, 14);
  what_cannot_be_told();
  values_counted_in_parts();
  if (failures) {
    std::cerr << failures << " check(s) failed\n";
    return 1;
  }
  std::cout << "round NV checks passed\n";
  return 0;
}
