// Round NZ: opening a big XES log. The elements that say one thing of an event are read at once, and those read before are
// taken as they were: the same log as read element by element. PRIPEL's report is written in parts: the same text.

#include "minera/event_log.hpp"
#include "minera/json_export.hpp"
#include "minera/pripel.hpp"
#include "minera/xes_event_log_importer.hpp"
#include "xml_pull_parser.hpp"

#include <array>
#include <bit>
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <random>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {

using minera::EventAttribute;
using minera::EventLog;

// Everything an attribute holds, as text.
void tell(std::string& out, const EventAttribute& cell) {
  out += '[' + cell.key.str() + '|' + cell.value + '|' + std::to_string(static_cast<int>(cell.kind)) +
         (cell.is_null ? "|null" : "|") + std::to_string(static_cast<int>(cell.container)) +
         (cell.scalar_wrapper ? "w" : "") + (cell.scalar_children_list ? "l" : "") + '|' +
         std::to_string(cell.typed_value.index()) + '|';
  if (const auto* number = std::get_if<double>(&cell.typed_value)) out += std::to_string(std::bit_cast<std::uint64_t>(*number));
  if (const auto* number = std::get_if<std::int64_t>(&cell.typed_value)) out += std::to_string(*number);
  if (const auto* number = std::get_if<std::uint64_t>(&cell.typed_value)) out += std::to_string(*number);
  if (const auto* truth = std::get_if<bool>(&cell.typed_value)) out += *truth ? "true" : "false";
  if (const auto* date = std::get_if<minera::NativeDate>(&cell.typed_value)) out += date->value;
  for (const auto& child : cell.children) tell(out, child);
  out += ']';
}

std::string tell(const EventLog& log) {
  std::string out;
  for (const auto& attribute : log.attributes) tell(out, attribute);
  for (const auto& trace : log.traces) {
    out += "\ncase " + trace.case_id + ' ' + trace.case_id_source_key.str();
    if (trace.case_id_attribute) tell(out, *trace.case_id_attribute);
    for (const auto& attribute : trace.attributes) tell(out, attribute);
    for (const auto& event : trace.events) {
      out += "\n " + std::to_string(event.input_order) + ' ' + event.activity + ',' + event.timestamp + ',' + event.resource + ',' +
             event.lifecycle + ',' + event.activity_source_key.str() + ',' + event.timestamp_source_key.str();
      for (const auto* role : {&event.activity_attribute, &event.timestamp_attribute, &event.resource_attribute, &event.lifecycle_attribute})
        if (*role) tell(out, **role);
      for (const auto& attribute : std::as_const(event.attributes)) tell(out, attribute);
    }
  }
  return out;
}

// The log, or what refuses it.
std::string read(const std::string& xes, bool at_once, minera::XesImportOptions options = {}) {
  options.share_cells = at_once;
  if (at_once) options.input_text = &xes;
  std::istringstream input(xes);
  try {
    return tell(minera::import_xes_event_log(input, options));
  } catch (const std::exception& error) {
    return std::string("refused: ") + error.what();
  }
}

std::string log_of(const std::string& traces) {
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<log xes.version=\"1.0\" xmlns=\"http://www.xes-standard.org/\">\n"
         "<string key=\"concept:name\" value=\"log\"/>\n" + traces + "</log>\n";
}

// One element out of a few hundred, most of them written as usual.
std::string element(std::mt19937& random) {
  static const std::array<const char*, 10> kKeys{"concept:name", "time:timestamp", "org:resource", "lifecycle:transition", "Team",
                                                 "Amount", "note", "ACTIVITY", "Größe", "a&amp;b"};
  static const std::array<const char*, 7> kKinds{"string", "date", "int", "float", "boolean", "id", "list"};
  static const std::array<const char*, 24> kValues{
      "Check", "Pay out", "a &lt; b", "x > y", "Prüfung", "", " padded ", "12", "-7", "18446744073709551615", "1.50", "1e3", "NaN", "nan",
      "inf", "true", "False", "2024-03-01T08:15:00.000+01:00", "2024-02-29T08:15:00Z", "2023-02-29T08:15:00Z", "2024-03-01 08:15",
      "2024-03-01T08:15:00.123456-05:30", "it's", "&#65;&quot;"};
  const std::string key = kKeys[random() % kKeys.size()];
  const std::string value = kValues[random() % kValues.size()];
  std::string kind = kKinds[random() % kKinds.size()];
  if (random() % 3) kind = key == "time:timestamp" ? "date" : "string";
  switch (random() % 14) {
    case 0: return "<" + kind + " value=\"" + value + "\" key=\"" + key + "\"/>";
    case 1: return "<" + kind + " key='" + key + "' value='" + (value == "it's" ? "its" : value) + "'/>";
    case 2: return "<" + kind + "  key=\"" + key + "\"\n value=\"" + value + "\" />";
    case 3: return "<" + kind + " key=\"" + key + "\" value=\"" + value + "\"></" + kind + ">";
    case 4: return "<" + kind + " key=\"" + key + "\" value=\"" + value + "\"><string key=\"inner\" value=\"" + value + "\"/></" + kind + ">";
    case 5: return "<" + kind + " key=\"" + key + "\"/>";
    default: return "<" + kind + " key=\"" + key + "\" value=\"" + value + "\"/>";
  }
}

void read_at_once_as_one_by_one() {
  std::mt19937 random(11);
  std::size_t read_logs = 0;
  for (int round = 0; round < 400; ++round) {
    std::string traces;
    const auto cases = 1 + random() % 4;
    for (std::size_t c = 0; c < cases; ++c) {
      traces += "<trace>";
      for (auto left = random() % 4; left > 0; --left) traces += element(random);
      for (auto events = random() % 6; events > 0; --events) {
        traces += random() % 5 ? "\n  <event>" : "<event><!-- a note -->";
        for (auto left = random() % 6; left > 0; --left) traces += (random() % 2 ? "\n    " : "") + element(random);
        traces += "</event>";
      }
      traces += "</trace>\n";
    }
    const auto xes = log_of(traces);
    for (const auto variant : {minera::XesImportVariant::kIterparse, minera::XesImportVariant::kIterparse20,
                               minera::XesImportVariant::kLineByLine}) {
      minera::XesImportOptions options;
      options.variant = variant;
      options.keep_offsets = round % 2;
      const auto one_by_one = read(xes, false, options), at_once = read(xes, true, options);
      if (one_by_one != at_once) std::cerr << xes << one_by_one << "\n---\n" << at_once << '\n';
      assert(one_by_one == at_once);
      read_logs += !one_by_one.starts_with("refused");
    }
  }
  assert(read_logs > 300);
}

// What is not well formed is refused at the same place, within an element read at once too.
void broken_elements() {
  const std::string usual = "<string key=\"concept:name\" value=\"Check\"/>";
  for (const std::string broken : {"<string key=\"a\" value=\"b\"", "<string key=\"a\" value=\"b\"/", "<string key=\"a\" key=\"b\"/>",
                                   "<string key=\"a\" value=\"b\" value=\"c\"/>", "<string key=\"a\"value=\"b\"/>", "<string key=\"a\" value=\"<b\"/>",
                                   "<string key=\"a\" value=\"&b\"/>", "<string key=\"a\" value=\"b\">", "<string key=\"a\" value=\"b\"/ >",
                                   "<string key=\"a\" value=\"\x01\"/>", "<string key=\"a\" value=\"b\"/></trace>", "text", "<Größe/>"}) {
    const auto xes = log_of("<trace><event>" + usual + broken + usual + "</event></trace>");
    assert(read(xes, false) == read(xes, true));
  }
}

// A time told by its digits is the one the calendar gives.
void dates() {
  const auto time = [](const std::string& text, bool offsets) {
    minera::XesImportOptions options;
    options.keep_offsets = offsets;
    options.require_timestamp = false;
    std::istringstream input(log_of("<trace><event><date key=\"time:timestamp\" value=\"" + text + "\"/></event></trace>"));
    const auto log = minera::import_xes_event_log(input, options);
    return log.traces.at(0).events.at(0).timestamp;
  };
  struct Case { const char *text, *wall, *kept; };
  for (const auto& [text, wall, kept] : std::vector<Case>{
           {"2024-03-01T08:15:00Z", "2024-03-01T08:15:00.000Z", "2024-03-01T08:15:00.000Z"},
           {"2024-03-01T08:15:00.000Z", "2024-03-01T08:15:00.000Z", "2024-03-01T08:15:00.000Z"},
           {"2024-03-01T08:15:00.120+01:00", "2024-03-01T08:15:00.120Z", "2024-03-01T08:15:00.120+01:00"},
           {"2024-03-01T08:15:00-05:30", "2024-03-01T08:15:00.000Z", "2024-03-01T08:15:00.000-05:30"},
           {"2024-03-01T08:15:00+00:00", "2024-03-01T08:15:00.000Z", "2024-03-01T08:15:00.000Z"},
           {"2024-02-29T08:15:00Z", "2024-02-29T08:15:00.000Z", "2024-02-29T08:15:00.000Z"},
           {"2023-02-29T08:15:00Z", "", ""},
           {"2024-04-31T08:15:00Z", "", ""},
           {"2024-13-01T08:15:00Z", "", ""}}) {
    if (time(text, false) != wall || time(text, true) != kept) std::cerr << text << ' ' << time(text, false) << ' ' << time(text, true) << '\n';
    assert(time(text, false) == wall && time(text, true) == kept);
  }
}

void report_in_parts() {
  for (const std::size_t cases : {std::size_t{0}, std::size_t{1}, std::size_t{511}, std::size_t{512}, std::size_t{513}, std::size_t{5000}}) {
    minera::PripelResult result;
    for (std::size_t c = 0; c < cases; ++c) {
      minera::Trace trace;
      trace.case_id = std::to_string(c);
      minera::Event event;
      event.activity = c % 2 ? "Pay" : "Prüfen \"x\"";
      event.timestamp = "2024-01-01T08:00:00Z";
      trace.events.push_back(event);
      result.log.traces.push_back(std::move(trace));
    }
    result.diagnostics.epsilon = 1.0;
    result.diagnostics.released_trace_count = cases;
    result.diagnostics.exact_matches = cases;
    const auto whole = minera::pripel_json(result);
    std::string traces;
    for (const auto& trace : result.log.traces) traces += (traces.empty() ? "" : ",") + minera::projected_trace_json(trace);
    assert(whole.ends_with("\"traces\":[" + traces + "]}}"));
    // Stops as soon as nothing more is taken.
    std::string taken;
    const bool all = minera::write_pripel_json(result, [&](std::string_view part) {
      taken += part;
      return false;
    });
    assert(!all && whole.starts_with(taken) && !taken.empty());
  }
}

}  // namespace

int main() {
  read_at_once_as_one_by_one();
  broken_elements();
  dates();
  report_in_parts();
  std::cout << "review NZ passed\n";
}
