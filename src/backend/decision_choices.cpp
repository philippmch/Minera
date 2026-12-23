#include "decision_choices.hpp"

#include <algorithm>
#include <functional>
#include <limits>
#include <optional>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
#include <utility>

#include "key_places.hpp"
#include "minera/petri_reference_arcs.hpp"

namespace minera::detail {
namespace {

constexpr std::size_t kNone = std::numeric_limits<std::size_t>::max();

// A column being filled: finds a value's place by its text. Each slot holds
// the upper half of the text's hash beside the place, so a text is read only
// where it is most likely the same.
class ColumnFiller {
 public:
  explicit ColumnFiller(std::string key) { column.key = std::move(key); }

  // `guess` (a cell, 0 for none) is tried first: most events repeat the
  // case's value.
  std::uint32_t cell_of(std::string_view value, std::uint32_t guess) {
    if (guess != 0 && column.values[guess - 1] == value) return guess;
    if ((column.values.size() + 1) * 2 > slots_.size()) grow();
    const std::uint64_t hash = std::hash<std::string_view>{}(value);
    for (std::size_t at = hash & (slots_.size() - 1);; at = (at + 1) & (slots_.size() - 1)) {
      auto& slot = slots_[at];
      if (slot == 0) {
        if (column.values.size() >= std::numeric_limits<std::uint32_t>::max() - 1)
          throw std::length_error("decision mining: too many different values of one attribute");
        column.values.push_back(value);
        slot = (hash & kUpper) | static_cast<std::uint32_t>(column.values.size());
        return static_cast<std::uint32_t>(column.values.size());
      }
      const auto cell = static_cast<std::uint32_t>(slot);
      if ((slot & kUpper) == (hash & kUpper) && column.values[cell - 1] == value) return cell;
    }
  }

  void set(std::size_t context, std::uint32_t cell) {
    if (context >= column.cells.size()) column.cells.resize(context + 1, 0);
    column.cells[context] = cell;
  }

  DecisionColumn column;

 private:
  static constexpr std::uint64_t kUpper = 0xFFFFFFFF00000000ULL;

  void grow() {
    std::vector<std::uint64_t> slots(std::max<std::size_t>(16, slots_.size() * 2), 0);
    for (const auto slot : slots_) {
      if (slot == 0) continue;
      const std::uint64_t hash = std::hash<std::string_view>{}(column.values[static_cast<std::uint32_t>(slot) - 1]);
      std::size_t at = hash & (slots.size() - 1);
      while (slots[at] != 0) at = (at + 1) & (slots.size() - 1);
      slots[at] = slot;
    }
    slots_ = std::move(slots);
  }

  std::vector<std::uint64_t> slots_;
};

}  // namespace

DecisionChoices collect_decision_choices(const EventLog& log, const PetriNet& net,
                                         const DecisionReplayPaths& paths,
                                         const DecisionChoiceOptions& options) {
  DecisionChoices result;
  // One entry per arc object, as the reference lists a place's out-arcs: a
  // weight-2 arc counts once and two parallel arcs twice.
  std::vector<std::vector<std::size_t>> outgoing(net.place_count());
  std::vector<std::vector<std::size_t>> input_places(net.transitions().size());
  for (std::size_t t = 0; t < net.transitions().size(); ++t) {
    for (const auto& arc : petri_reference_arcs(net.transitions()[t], true)) {
      outgoing.at(arc.place).push_back(t);
      // One row per firing and decision place, however many arcs join them.
      auto& places = input_places[t];
      if (std::find(places.begin(), places.end(), arc.place) == places.end()) places.push_back(arc.place);
    }
  }
  // Each transition's choices: the decision place and the branch it is there.
  std::vector<std::vector<std::pair<std::size_t, std::uint32_t>>> decisions_of(net.transitions().size());
  std::vector<std::size_t> decision_index(net.place_count(), kNone);
  for (std::size_t place = 0; place < net.place_count(); ++place) {
    if (outgoing[place].size() < 2) continue;
    decision_index[place] = result.places.size();
    result.places.push_back(place);
    result.outgoing.push_back(outgoing[place]);
  }
  for (std::size_t t = 0; t < net.transitions().size(); ++t) {
    for (const auto place : input_places[t]) {
      if (decision_index[place] == kNone) continue;
      const auto& branches = outgoing[place];
      decisions_of[t].push_back({decision_index[place], static_cast<std::uint32_t>(
          std::find(branches.begin(), branches.end(), t) - branches.begin())});
    }
  }
  result.choices.resize(result.places.size());

  const std::unordered_set<std::string> selected(options.attributes.begin(), options.attributes.end());
  std::vector<ColumnFiller> columns;
  std::unordered_map<std::string, std::size_t> column_index;
  const auto column_of = [&](const std::string& key) {
    if (!selected.empty() && !selected.contains(key)) return kNone;
    const auto [at, added] = column_index.emplace(key, columns.size());
    if (added) columns.emplace_back(key);
    return at->second;
  };
  KeyPlaces<std::size_t> event_keys, case_keys;
  const std::size_t resource_column = column_of("resource");

  const bool accumulated = options.scope == DecisionScope::kAccumulated;
  const auto new_context = [&] {
    if (result.context_count >= std::numeric_limits<std::uint32_t>::max())
      throw std::length_error("decision mining: too many choices");
    return result.context_count++;
  };

  // kAccumulated: what is known now, by column, and its context once a choice
  // asked for it.
  std::vector<std::uint32_t> known;
  std::size_t known_context = kNone;
  // kLastEvents: the last events, by their number modulo the lookback.
  struct Slot { std::size_t event = kNone, context = kNone; };
  std::vector<Slot> slots(accumulated ? 0 : options.lookback);

  // Calls set(column, cell) for the attributes of a case, or of an event.
  // `last` holds each column's cell met last, to try first.
  std::vector<std::uint32_t> last;
  const auto intern = [&](std::size_t column, std::string_view value) {
    if (column >= last.size()) last.resize(columns.size(), 0);
    return last[column] = columns[column].cell_of(value, last[column]);
  };
  const auto each_case_cell = [&](const Trace& trace, const auto& set) {
    if (!options.include_trace_attributes) return;
    std::size_t place = 0;
    for (const auto& attribute : trace.attributes) {
      const std::size_t at = place++;
      if (attribute.is_null) continue;
      const auto column = case_keys.at(at, attribute.key, column_of);
      if (column != kNone) set(column, intern(column, attribute.value));
    }
  };
  const auto each_event_cell = [&](const Event& event, const auto& set) {
    if (!event.resource.empty() && resource_column != kNone)
      set(resource_column, intern(resource_column, event.resource));
    std::size_t place = 0;
    for (const auto& attribute : event.attributes) {
      const std::size_t at = place++;
      if (attribute.is_null) continue;
      const auto column = event_keys.at(at, attribute.key, column_of);
      if (column != kNone) set(column, intern(column, attribute.value));
    }
  };
  const auto know = [&](std::size_t column, std::uint32_t cell) {
    if (column >= known.size()) known.resize(columns.size(), 0);
    known[column] = cell;
  };

  for (std::size_t index = 0; index < log.traces.size(); ++index) {
    const auto& path = paths.paths[paths.variant_of[index]];
    if (!path.available) continue;
    const auto& trace = log.traces[index];
    // Events after the last choice are not read.
    std::size_t moves = path.moves.size();
    const auto chooses = [&](const AlignmentMove& move) {
      return move.transition < decisions_of.size() && !decisions_of[move.transition].empty();
    };
    while (moves > 0 && !chooses(path.moves[moves - 1])) --moves;
    if (moves == 0) continue;

    if (accumulated) {
      std::fill(known.begin(), known.end(), 0);
      known_context = kNone;
      each_case_cell(trace, know);
    } else {
      std::fill(slots.begin(), slots.end(), Slot{});
    }
    std::size_t next_event = 0;
    for (std::size_t m = 0; m < moves; ++m) {
      const auto& move = path.moves[m];
      if (chooses(move)) {
        const auto choose = [&](std::size_t context) {
          for (const auto& [decision, branch] : decisions_of[move.transition])
            result.choices[decision].push_back({static_cast<std::uint32_t>(context), branch});
        };
        if (accumulated) {
          if (known_context == kNone) {
            known_context = new_context();
            for (std::size_t column = 0; column < known.size(); ++column)
              if (known[column] != 0) columns[column].set(known_context, known[column]);
          }
          choose(known_context);
        } else {
          for (auto& slot : slots) {
            if (slot.event == kNone) continue;
            if (slot.context == kNone) {
              slot.context = new_context();
              const auto set = [&](std::size_t column, std::uint32_t cell) { columns[column].set(slot.context, cell); };
              each_case_cell(trace, set);
              each_event_cell(trace.events[slot.event], set);
            }
            choose(slot.context);
          }
        }
      }
      // Synchronous and log-only moves consume the next event. Model-only
      // moves (visible insertions too) leave it pending, so a later choice
      // sees what was known before it.
      if (move.type == AlignmentMoveType::kSynchronous || move.type == AlignmentMoveType::kLog) {
        if (next_event < trace.events.size()) {
          if (accumulated) {
            each_event_cell(trace.events[next_event], know);
            known_context = kNone;
          } else {
            slots[next_event % slots.size()] = {next_event, kNone};
          }
        }
        ++next_event;
      }
    }
  }

  result.columns.reserve(columns.size());
  for (auto& filler : columns) result.columns.push_back(std::move(filler.column));
  std::sort(result.columns.begin(), result.columns.end(),
            [](const DecisionColumn& a, const DecisionColumn& b) { return a.key < b.key; });
  return result;
}

}  // namespace minera::detail
