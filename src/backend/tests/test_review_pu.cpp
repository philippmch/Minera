#undef NDEBUG
// Round PU: the precision by alignments searches the prefixes of a log together.
//
// - The markings right after a prefix are those a search of its own finds, in
//   any order the walk goes, also where it forgets what it has seen.
// - Precision is the same for the cases in another order and each twice, a
//   small limit stops it without a figure, and it can be cancelled.
// - Whether a model's end can be reached is told apart from not known.

#include "../evaluation_internal.hpp"
#include "../prefix_alignment_walk.hpp"
#include "minera/evaluation.hpp"
#include "minera/petri_net.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <iostream>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

using minera::detail::PrefixAlignmentWalk;
using Marking = std::vector<int>;

int failures = 0;
void check(bool condition, const std::string& what) {
  if (!condition) {
    ++failures;
    std::cerr << "FAIL: " << what << '\n';
  }
}

// The same numbers with every compiler.
class Numbers {
 public:
  explicit Numbers(std::uint64_t seed) : state_(seed) {}
  std::size_t below(std::size_t most) {
    state_ = state_ * 6364136223846793005ULL + 1442695040888963407ULL;
    return static_cast<std::size_t>((state_ >> 33) % most);
  }

 private:
  std::uint64_t state_;
};

// A net of a few places whose silent transitions make loops and tokens move
// about; it never holds more tokens than it began with.
minera::PetriNet wandering_net(Numbers& number, std::size_t labels) {
  minera::PetriNet net;
  const auto places = 3 + number.below(4);
  for (std::size_t p = 0; p < places; ++p) net.add_place();
  std::vector<std::string> names;
  for (std::size_t a = 0; a < labels; ++a) names.push_back(std::string(1, static_cast<char>('A' + a)));
  net.set_activities(names);
  net.set_source(0);
  net.set_sink(places - 1);
  const auto transitions = 5 + number.below(8);
  for (std::size_t t = 0; t < transitions; ++t) {
    const auto from = t < 2 ? 0 : number.below(places);
    const auto to = number.below(places);
    std::vector<std::size_t> in{from}, out{to};
    if (number.below(5) == 0) {
      const auto more_in = number.below(places), more_out = number.below(places);
      if (more_in != from) in.push_back(more_in);
      if (in.size() == 2 && more_out != to) out.push_back(more_out);
    }
    std::optional<std::size_t> step;
    if (number.below(3) != 0) step = number.below(labels);
    net.add_transition(step, in, out);
  }
  return net;
}

// The markings right after `steps` with the fewest silent firings, by looking
// at (steps done, marking) cost by cost.
std::set<Marking> searched(const minera::PetriNet& net, const Marking& initial, const std::vector<std::size_t>& steps) {
  using State = std::pair<std::size_t, Marking>;
  std::set<State> seen{{0, initial}};
  std::vector<State> now{{0, initial}};
  while (!now.empty()) {
    // All of one cost: the steps first.
    std::set<Marking> done;
    for (std::size_t i = 0; i < now.size(); ++i) {
      const auto [k, marking] = now[i];
      if (k == steps.size()) {
        done.insert(marking);
        continue;
      }
      for (const auto& transition : net.transitions()) {
        if (transition.silent() || *transition.activity != steps[k] || !minera::petri_transition_enabled(transition, marking)) continue;
        auto next = marking;
        minera::fire_petri_transition(transition, next);
        if (seen.insert({k + 1, next}).second) now.push_back({k + 1, next});
      }
    }
    // Reached by a last step, not by silent firings after it.
    if (!done.empty()) return done;
    std::vector<State> later;
    for (const auto& [k, marking] : now)
      for (const auto& transition : net.transitions()) {
        if (!transition.silent() || !minera::petri_transition_enabled(transition, marking)) continue;
        auto next = marking;
        minera::fire_petri_transition(transition, next);
        if (seen.insert({k, next}).second) later.push_back({k, next});
      }
    now = std::move(later);
  }
  return {};
}

void walks() {
  Numbers number(41);
  std::size_t fits = 0, misfits = 0, unlike = 0, forgot = 0;
  for (int round = 0; round < 140; ++round) {
    const std::size_t labels = 2 + number.below(3);
    const auto net = wandering_net(number, labels);
    Marking initial(net.place_count(), 0);
    initial[0] = 5 + static_cast<int>(number.below(4));
    initial[1] = static_cast<int>(number.below(3));
    std::vector<PrefixAlignmentWalk::Id> label_of;
    for (const auto& transition : net.transitions())
      label_of.push_back(transition.silent() ? PrefixAlignmentWalk::kNone : static_cast<PrefixAlignmentWalk::Id>(*transition.activity));
    PrefixAlignmentWalk large(net, initial, label_of, 1'000'000), small(net, initial, label_of, 1'000'000, 1);
    std::vector<std::size_t> steps;
    for (int move = 0; move < 40; ++move) {
      if (!steps.empty() && number.below(3) == 0) {
        large.pop();
        small.pop();
        steps.pop_back();
        continue;
      }
      if (steps.size() > 6) continue;
      const auto step = number.below(labels);
      steps.push_back(step);
      const auto expected = searched(net, initial, steps);
      const auto fit = expected.empty() ? PrefixAlignmentWalk::Outcome::kDoesNotFit : PrefixAlignmentWalk::Outcome::kFits;
      const auto one = large.push(static_cast<PrefixAlignmentWalk::Id>(step)), other = small.push(static_cast<PrefixAlignmentWalk::Id>(step));
      if (one != fit || other != fit) ++unlike;
      if (one != PrefixAlignmentWalk::Outcome::kFits || other != PrefixAlignmentWalk::Outcome::kFits) {
        ++misfits;
        steps.pop_back();
        if (one != other) break;
        continue;
      }
      ++fits;
      for (const auto* walk : {&large, &small}) {
        std::set<Marking> found;
        for (const auto id : walk->markings()) found.insert(walk->marking(id));
        if (found != expected || found.size() != walk->markings().size() || walk->depth() != steps.size()) ++unlike;
      }
    }
    forgot += small.numbering();
    check(large.numbering() == 0, "a small net's markings are all kept");
  }
  check(unlike == 0, "the markings are those of a search of its own: " + std::to_string(unlike));
  check(fits > 400 && misfits > 40 && forgot > 20,
        "prefixes that fit, that do not, and markings forgotten: " + std::to_string(fits) + ' ' + std::to_string(misfits) + ' ' +
            std::to_string(forgot));
}

minera::EventLog cases_of(const std::vector<std::string>& paths) {
  minera::EventLog log;
  for (std::size_t c = 0; c < paths.size(); ++c) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(c);
    for (const char step : paths[c]) {
      minera::Event event;
      event.activity = std::string(1, step);
      event.activity_state = minera::FirstClassAttributeState::kPresent;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// Start, any of the steps in any order and number, end.
minera::PetriNet flower(std::size_t labels) {
  minera::PetriNet net;
  for (int p = 0; p < 3; ++p) net.add_place();
  std::vector<std::string> names;
  for (std::size_t a = 0; a < labels; ++a) names.push_back(std::string(1, static_cast<char>('A' + a)));
  net.set_activities(names);
  net.set_source(0);
  net.set_sink(2);
  net.add_transition(std::nullopt, {0}, {1});
  for (std::size_t a = 0; a < labels; ++a) net.add_transition(a, {1}, {1});
  net.add_transition(std::nullopt, {1}, {2});
  return net;
}

void precisions() {
  Numbers number(43);
  std::vector<std::string> paths;
  for (int c = 0; c < 1500; ++c) {
    std::string path;
    const auto length = 1 + number.below(12);
    for (std::size_t e = 0; e < length; ++e) path += static_cast<char>('A' + number.below(6));
    paths.push_back(path);
  }
  const auto net = flower(6);
  const auto measured = [&](const std::vector<std::string>& of, const minera::PrecisionOptions& options = {}) {
    return minera::evaluate_precision(cases_of(of), net, minera::PrecisionVariant::ALIGN_ETCONFORMANCE, options);
  };
  const auto whole = measured(paths);
  // Any step is possible after every prefix: what each prefix saw next, over six.
  std::map<std::string, std::pair<std::size_t, std::set<char>>> prefixes;
  for (const auto& path : paths)
    for (std::size_t e = 0; e < path.size(); ++e) {
      auto& [times, next] = prefixes[path.substr(0, e)];
      ++times;
      next.insert(path[e]);
    }
  std::size_t enabled = 0, escaping = 0;
  for (const auto& [prefix, seen] : prefixes) {
    enabled += 6 * seen.first;
    escaping += (6 - seen.second.size()) * seen.first;
  }
  check(prefixes.size() > 2000, "enough prefixes for several threads");
  const auto expected = 1.0 - static_cast<double>(escaping) / static_cast<double>(enabled);
  check(whole.computed && std::abs(whole.precision - expected) < 1e-12,
        "the precision counted by hand: " + std::to_string(whole.precision) + " and " + std::to_string(expected));

  auto twice = paths;
  twice.insert(twice.end(), paths.rbegin(), paths.rend());
  const auto again = measured(twice);
  check(again.computed && std::abs(again.precision - whole.precision) < 1e-12, "the cases in another order, each twice");

  minera::PrecisionOptions tight;
  tight.max_states = 4;
  const auto stopped = measured(paths, tight);
  check(!stopped.computed && stopped.exhausted && !stopped.error.empty(), "a small limit stops it without a figure");

  // Only the calling thread asks, before each 16th prefix it takes itself: on
  // a busy machine the others may have searched the rest before it has asked
  // four times (once on macOS, round LM-C289), so it is tried again then.
  bool raised = false;
  for (int tries = 0; tries < 50 && !raised; ++tries) {
    minera::PrecisionOptions cancelled;
    std::atomic<int> asked = 0;
    cancelled.cancelled = [&] { return ++asked > 3; };
    try {
      (void)measured(paths, cancelled);
    } catch (const std::exception& error) {
      raised = std::string(error.what()).find("cancelled") != std::string::npos;
    }
  }
  check(raised, "it can be cancelled while it searches");
}

void verdicts() {
  const auto net = flower(3);
  const auto never = [] { return false; };
  check(minera::detail::final_marking_verdict(net, {1, 0, 0}, {0, 0, 1}, never) == minera::FinalMarkingReachability::kReachable,
        "the end of a flower model can be reached");
  check(minera::detail::final_marking_verdict(net, {1, 0, 0}, {0, 0, 2}, never) == minera::FinalMarkingReachability::kUnreachable,
        "two tokens at its end cannot");
  check(minera::detail::alignments_in_reach(net, {1, 0, 0}, {0, 0, 1}), "its alignments can be worked out");
}

}  // namespace

int main() {
  walks();
  precisions();
  verdicts();
  if (failures == 0) std::cout << "round PU: ok\n";
  return failures == 0 ? 0 : 1;
}
