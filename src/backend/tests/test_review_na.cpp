#undef NDEBUG
// Round NA: opening a big log uses more than one core and reads its table
// without a stop at each character. The answers are those of before.
//
// - The states and transitions of a log are told apart by numbers, for every
//   direction, window and view (pinned on random logs).
// - The times written on a model's arcs are counted from variants replayed
//   side by side, also where some of them are given up (pinned on random nets).
// - The records of a table: quoted line ends, lone "\r", blank lines, no line
//   end at the end, and a file whose lines all end in a lone "\r".
// - A date and a clock are written with all their zeros.

#include "minera/csv_event_log_importer.hpp"
#include "minera/event_log.hpp"
#include "minera/model_decoration.hpp"
#include "minera/petri_net.hpp"
#include "minera/transition_system.hpp"

#include <algorithm>
#include <cstdint>
#include <iostream>
#include <optional>
#include <sstream>
#include <stdexcept>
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
void pinned(std::uint64_t seen, std::uint64_t expected, const std::string& what) {
  check(seen == expected, what + ": " + std::to_string(seen) + ", not " + std::to_string(expected));
}

// A portable generator (the standard distributions differ between libraries).
struct Random {
  std::uint64_t state;
  int operator()(int bound) {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<int>((state >> 33) % static_cast<std::uint64_t>(bound));
  }
};

struct Digest {
  std::uint64_t value = 1469598103934665603ULL;
  void add(const std::string& text) {
    for (const unsigned char byte : text) value = (value ^ byte) * 1099511628211ULL;
    value = (value ^ 0xff) * 1099511628211ULL;
  }
  void add(std::size_t number) { add(std::to_string(number)); }
};

Event event_of(const std::string& case_id, const std::string& activity, int second) {
  Event event;
  event.case_id = case_id;
  event.case_id_state = FirstClassAttributeState::kPresent;
  event.activity = activity;
  event.activity_state = FirstClassAttributeState::kPresent;
  event.timestamp = std::string("2024-01-01T00:00:") + (second < 10 ? "0" : "") + std::to_string(second) + "Z";
  return event;
}

EventLog log_of(const std::vector<std::vector<std::string>>& cases) {
  EventLog log;
  for (std::size_t at = 0; at < cases.size(); ++at) {
    Trace trace;
    trace.case_id = "c" + std::to_string(at);
    int second = 0;
    for (const auto& activity : cases[at]) trace.events.push_back(event_of(trace.case_id, activity, second++));
    log.traces.push_back(std::move(trace));
  }
  return log;
}

void add_system(Digest& digest, const TransitionSystem& system) {
  const auto payload = [&](const TransitionPayload& items) {
    for (const auto& item : items) digest.add(item ? *item : std::string("\1none"));
    digest.add("|");
  };
  for (const auto& state : system.states()) {
    digest.add(state.id);
    payload(state.payload);
    payload(state.name_order);
    digest.add(state.start_count);
    digest.add(state.end_count);
    for (const auto edge : state.incoming) digest.add(edge);
    for (const auto edge : state.outgoing) digest.add(edge);
    for (const auto& seen : state.incoming_occurrences) {
      digest.add(seen.trace_index);
      digest.add(seen.event_index);
    }
    for (const auto& seen : state.outgoing_occurrences) {
      digest.add(seen.trace_index);
      digest.add(seen.event_index);
    }
  }
  for (const auto& edge : system.transitions()) {
    digest.add(edge.source);
    digest.add(edge.target);
    digest.add(edge.label ? *edge.label : std::string("\1none"));
    digest.add(edge.count);
    for (const auto& seen : edge.occurrences) {
      digest.add(seen.trace_index);
      digest.add(seen.event_index);
    }
  }
}

void transition_systems() {
  // Names whose texts sort, escape or read like one another.
  const std::vector<std::string> names{"a", "b", "c", "dd", "e'f", "A", "1", "1.0", "True", "\xc3\xa9", "\"q'", "0", "Zz"};
  Random random{11};
  Digest digest;
  for (int round = 0; round < 1500; ++round) {
    std::vector<std::string> steps;
    const int kinds = 1 + random(7);
    for (int kind = 0; kind < kinds; ++kind) steps.push_back(names[static_cast<std::size_t>(random(13))]);
    std::vector<std::vector<std::string>> cases;
    const int traces = random(12);
    for (int at = 0; at < traces; ++at) {
      if (at > 0 && random(3) == 0) {
        cases.push_back(cases[static_cast<std::size_t>(random(at))]);
        continue;
      }
      cases.emplace_back();
      const int length = random(9);
      for (int event = 0; event < length; ++event) cases.back().push_back(steps[static_cast<std::size_t>(random(kinds))]);
    }
    TransitionSystemOptions options;
    options.direction = random(2) ? TransitionDirection::kForward : TransitionDirection::kBackward;
    options.view = static_cast<TransitionView>(random(3));
    options.window = 1 + random(5);
    options.include_data = random(2) != 0;
    add_system(digest, discover_transition_system(log_of(cases), options));
  }
  pinned(digest.value, 17062304311043665189ULL, "transition systems");
}

// A chain of places with further transitions between them. `endless` nets have
// silent steps that go on for ever, on which replaying a variant is given up.
PetriNet net_of(Random& random, bool endless) {
  PetriNetLiteralStorage net;
  const std::size_t places = static_cast<std::size_t>(4 + random(6));
  net.place_count = places;
  net.source_storage = 0;
  net.sink_storage = places - 1;
  net.has_source = net.has_sink = true;
  net.activities = {"a", "b", "c", "d"};
  const auto add = [&](std::optional<std::size_t> activity, std::vector<std::size_t> in, std::vector<std::size_t> out) {
    net.transitions.push_back(PetriTransition{activity, std::move(in), std::move(out), {}, {}, {}, {}, {}, {}});
  };
  const auto label = [&](int silent) {
    std::optional<std::size_t> activity;
    if (random(silent) != 0) activity = static_cast<std::size_t>(random(4));
    return activity;
  };
  for (std::size_t place = 0; place + 1 < places; ++place) add(label(3), {place}, {place + 1});
  const int more = 4 + random(6), last = static_cast<int>(places) - 1;
  for (int at = 0; at < more; ++at) {
    const auto activity = label(2);
    const auto from = static_cast<std::size_t>(random(last)), to = static_cast<std::size_t>(1 + random(last));
    add(activity, {from}, {to});
  }
  if (endless) {
    // A place hardly ever filled keeps "d" waiting while the silent steps go on.
    const std::size_t never = net.place_count++;
    for (auto& transition : net.transitions)
      if (transition.activity == std::size_t{3}) transition.activity = std::size_t{2};
    add(std::nullopt, {1}, {1, 2});
    add(std::nullopt, {1}, {1, 3});
    add(std::size_t{3}, {never}, {places - 1});
    // It takes twelve tokens at once, more than a search gathers.
    add(std::nullopt, std::vector<std::size_t>(12, 2), {never});
    net.transitions[0].inhibitor_inputs.push_back(never);
    net.transitions[0].inhibitor_weights.push_back({});
  }
  return PetriNet::from_literal_storage(net);
}

std::uint64_t decorations(std::uint64_t seed, int rounds, bool endless, std::size_t& capped, std::size_t& decorated) {
  Random random{seed};
  Digest digest;
  for (int round = 0; round < rounds; ++round) {
    const auto net = net_of(random, endless);
    std::vector<std::vector<std::string>> cases;
    const int traces = 20 + random(180);
    for (int at = 0; at < traces; ++at) {
      cases.emplace_back();
      const int length = 1 + random(7);
      for (int event = 0; event < length; ++event)
        cases.back().push_back(std::string(1, static_cast<char>('a' + random(endless && at < 60 ? 4 : 3))));
    }
    try {
      const auto found = decorate_model(log_of(cases), net, "concept:name", "time:timestamp", {});
      capped += found.capped_variants;
      decorated += found.decorated_traces;
      digest.add(found.capped_variants);
      digest.add(found.decorated_traces);
      digest.add(found.trace_count);
      for (const auto count : found.transition_counts) digest.add(static_cast<std::size_t>(count));
      for (const auto count : found.place_counts) digest.add(static_cast<std::size_t>(count));
      for (const auto& wait : found.place_waits) digest.add(static_cast<std::size_t>(wait.count));
      digest.add(found.message);
    } catch (const std::exception& error) {
      digest.add(std::string("refused ") + error.what());
    }
  }
  return digest.value;
}

void model_decorations() {
  std::size_t capped = 0, decorated = 0;
  pinned(decorations(5, 250, false, capped, decorated), 4995770271921812740ULL, "decorations");
  check(decorated > 0, "no case was replayed");
  pinned(decorations(7, 12, true, capped, decorated), 10376395356562584416ULL, "decorations with variants given up");
  check(capped > 0, "no variant was given up");
}

// The cases of a table as "case: activity@timestamp ...", or what was refused.
std::string read(const std::string& table) {
  std::istringstream input(table);
  try {
    const auto log = import_csv_event_data(input, CsvImportOptions{}).log;
    std::string text;
    for (const auto& trace : log.traces) {
      text += (text.empty() ? "" : " | ") + trace.case_id + ":";
      for (const auto& event : trace.events) {
        text += " " + event.activity + "@" + event.timestamp;
        for (const auto& attribute : event.attributes) text += "/" + std::string(attribute.value);
      }
    }
    return text;
  } catch (const std::exception& error) {
    return std::string("refused: ") + error.what();
  }
}

void records() {
  const std::string first = "2024-01-02 03:04:05", second = "2024-01-02 03:04:06";
  const auto table = [&](const std::string& end, const std::string& note, bool closed) {
    return "case_id,activity,timestamp,note" + end + "1,a," + first + "," + note + end + "1,b," + second + ",y" + (closed ? end : "");
  };
  for (const std::string end : {"\n", "\r\n", "\r"})
    for (const bool closed : {true, false}) {
      check(read(table(end, "x", closed)) == "1: a@" + first + "/x b@" + second + "/y", "plain records");
      check(read(table(end, "\"x\r\nz,\"\"q\"\"\n.\"", closed)) == "1: a@" + first + "/x\r\nz,\"q\"\n. b@" + second + "/y", "a quoted field over lines");
      check(read(table(end, "it\"s", closed)) == "1: a@" + first + "/it\"s b@" + second + "/y", "a quote inside a field");
    }
  // Blank lines are passed over; a delimiter after one a lone "\r" ends is dropped.
  check(read("case_id,activity,timestamp\n\n \t\n1,a," + first + "\n\n") == "1: a@" + first, "blank lines");
  check(read("case_id,activity,timestamp\r\r,1,a," + first + "\r") == "1: a@" + first, "a delimiter after a blank line");
  check(read("case_id,activity,timestamp\r1,a," + first + "\r\r 1,b," + second).starts_with("refused: CSV line 4 starts with spaces"), "spaces after a blank line");
  check(read("case_id,activity,timestamp\n1,a," + first + "\n1,\"b," + second + "\n").starts_with("refused: "), "a quote left open");
  // Nothing but a header.
  check(read("case_id,activity,timestamp\n").empty(), "no rows");
  // Every line ended by a lone "\r": the text holds no "\n" to look for.
  std::string old = "case_id,activity,timestamp";
  for (int row = 0; row < 200000; ++row) old += "\r" + std::to_string(row / 4) + ",a," + first;
  std::istringstream input(old);
  check(import_csv_event_data(input, CsvImportOptions{}).log.traces.size() == 50000, "lines ended by a lone return");
}

void clocks() {
  const auto time = [](const std::string& written) { return read("case_id,activity,timestamp\n1,a," + written + "\n"); };
  check(time("3/1/2024 8:05") == "1: a@2024-03-01 08:05:00", "a short clock: " + time("3/1/2024 8:05"));
  check(time("0987-06-05 04:03:02") == "1: a@0987-06-05 04:03:02", "a year of three digits: " + time("0987-06-05 04:03:02"));
  check(time("12/31/1999 23:59:58.25") == "1: a@1999-12-31 23:59:58.25", "a part of a second: " + time("12/31/1999 23:59:58.25"));
}

}  // namespace

int main() {
  transition_systems();
  model_decorations();
  records();
  clocks();
  if (failures) {
    std::cerr << failures << " checks failed\n";
    return 1;
  }
  std::cout << "review NA checks passed\n";
  return 0;
}
