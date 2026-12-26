// Round MQ: logs of hundreds of different steps.
//
// - The reduction of a Petri net, the net of a POWL model and its names,
//   token replay and its precision, and the footprints give the answers they
//   gave before their loops looked at occupied places only (pinned from the
//   round before; MQ_PRINT_PINS prints them; since round MZ ten of the nets
//   whose replay was given up have an answer, since round OE two more). Half of the nets have more
//   than a thousand places, where the searches keep markings as their few
//   tokens.
// - A model of hundreds of steps is known to complete, and at what cost,
//   without a search of its markings, so its cases can be aligned.
// - The packed alignment search covers nets of more than 512 places with the
//   costs of the plain one.

#include "minera/conformance.hpp"
#include "minera/evaluation.hpp"
#include "minera/event_log.hpp"
#include "minera/json_export.hpp"
#include "minera/petri_net.hpp"
#include "minera/petri_net_reduction.hpp"
#include "minera/powl.hpp"
#include "minera/powl_conversion.hpp"
#ifndef MQ_PRINT_PINS
#include "../packed_alignment_search.hpp"
#endif
#include "../powl_petri_names.hpp"

#include <cstdint>
#include <cstdio>
#include <exception>
#include <iostream>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace {

using Ids = std::vector<std::size_t>;
using minera::PowlNode;

#ifndef MQ_PRINT_PINS
int failures = 0;
void check(bool condition, const std::string& what) {
  if (condition) return;
  ++failures;
  std::cerr << "FAIL: " << what << '\n';
}
#endif

// A portable generator (the standard distributions differ between libraries).
struct Lcg {
  std::uint64_t state;
  std::uint32_t next(std::uint32_t bound) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<std::uint32_t>((state >> 33) % bound);
  }
};

std::uint64_t digest(const std::string& text) {
  std::uint64_t value = 1469598103934665603ull;
  for (const char c : text) value = (value ^ static_cast<unsigned char>(c)) * 1099511628211ull;
  return value;
}

std::string text(const Ids& ids) {
  std::string result;
  for (const auto id : ids) result += std::to_string(id) + ",";
  return result + ";";
}

std::string text(const minera::PetriNet& net) {
  std::string result = std::to_string(net.place_count()) + " " + std::to_string(net.source()) + " " +
                       std::to_string(net.sink()) + "\n";
  for (const auto& transition : net.transitions())
    result += (transition.activity ? net.activities()[*transition.activity] : std::string("tau")) + ":" +
              text(transition.inputs) + text(transition.outputs) + text(transition.reset_inputs) +
              text(transition.inhibitor_inputs) + "\n";
  return result;
}

template <class Call>
std::string outcome(Call&& call) {
  try {
    return call();
  } catch (const std::exception& error) {
    return std::string("error: ") + error.what();
  }
}

PowlNode random_powl(Lcg& random, int depth) {
  const auto kind = depth == 0 ? (random.next(5) == 0 ? 1u : 0u) : random.next(7);
  if (kind == 0) return PowlNode::transition(std::string(1, static_cast<char>('a' + random.next(8))));
  if (kind == 1) return PowlNode::silent();
  if (kind == 2) {
    auto body = random_powl(random, depth - 1);
    auto redo = random_powl(random, depth - 1);
    return PowlNode::loop(std::move(body), std::move(redo));
  }
  std::vector<PowlNode> children;
  const auto count = 2 + random.next(4);
  for (std::uint32_t k = 0; k < count; ++k) children.push_back(random_powl(random, depth - 1));
  if (kind == 3) return PowlNode::xor_node(std::move(children));
  if (kind == 4) return PowlNode::sequence(std::move(children));
  if (kind == 5) return PowlNode::concurrency(std::move(children));
  std::vector<std::pair<std::size_t, std::size_t>> order;
  for (std::size_t i = 0; i < count; ++i)
    for (std::size_t j = i + 1; j < count; ++j)
      if (random.next(3) == 0) order.emplace_back(i, j);
  return PowlNode::strict_partial_order(std::move(children), order);
}

minera::EventLog make_log(const std::vector<std::vector<std::string>>& traces) {
  minera::EventLog log;
  for (std::size_t t = 0; t < traces.size(); ++t) {
    minera::Trace trace;
    trace.case_id = "c" + std::to_string(t);
    for (const auto& activity : traces[t]) {
      minera::Event event;
      event.activity = activity;
      trace.events.push_back(std::move(event));
    }
    log.traces.push_back(std::move(trace));
  }
  return log;
}

// A few places in the middle of things, and silent chains through many more.
minera::PetriNet random_net(Lcg& random, bool large, std::size_t activities) {
  minera::PetriNet net;
  std::vector<std::string> names;
  for (std::size_t a = 0; a < activities; ++a) names.push_back(std::string(1, static_cast<char>('a' + a)));
  net.set_activities(names);
  const std::size_t core = 2 + random.next(7);
  const std::size_t places = core + (large ? 1030 + random.next(300) : random.next(40));
  for (std::size_t p = 0; p < places; ++p) (void)net.add_place();
  // The places in the middle are spread over the ids.
  const std::size_t step = places / core;
  const auto place = [&](std::size_t k) { return k * step; };
  const auto middle = [&] { return place(random.next(static_cast<std::uint32_t>(core))); };
  net.set_source(place(0));
  net.set_sink(place(1));
  const auto kind = random.next(4);
  const auto count = 2 + random.next(12);
  for (std::uint32_t k = 0; k < count; ++k) {
    Ids inputs, outputs;
    for (auto left = 1 + (random.next(4) == 0 ? 1u : 0u); left != 0; --left) inputs.push_back(middle());
    for (auto left = 1 + (random.next(4) == 0 ? 1u : 0u); left != 0; --left) outputs.push_back(middle());
    std::optional<std::size_t> activity;
    if (random.next(5) < 3) activity = random.next(static_cast<std::uint32_t>(activities));
    const auto id = net.add_transition(activity, inputs, outputs);
    if (kind == 1 && random.next(3) == 0) {
      std::vector<minera::PetriArcWeight> in(inputs.size()), out(outputs.size());
      for (auto& weight : in) weight = {static_cast<int>(1 + random.next(3)), false};
      for (auto& weight : out) weight = {static_cast<int>(random.next(12) == 0 ? 200 : 1 + random.next(3)), false};
      net.set_ordinary_arc_weights(id, in, out);
    }
    if (kind == 2 && random.next(3) == 0) {
      const auto at = middle();
      const bool reset = random.next(2) == 0;
      try {
        if (reset) net.add_reset_arc(id, at);
        else net.add_inhibitor_arc(id, at);
      } catch (const std::exception&) {
        // The transition has another arc there.
      }
    }
  }
  std::size_t next = 0;
  const auto fresh = [&]() -> std::optional<std::size_t> {
    do ++next;
    while (next < places && next % step == 0);
    return next < places ? std::optional(next) : std::nullopt;
  };
  for (auto chains = 1 + random.next(3); chains != 0; --chains) {
    auto at = middle();
    for (auto left = 1 + random.next(9); left != 0; --left) {
      const auto to = fresh();
      if (!to) break;
      (void)net.add_transition(std::nullopt, {at}, {*to});
      at = *to;
    }
    std::optional<std::size_t> activity;
    if (random.next(2) == 0) activity = random.next(static_cast<std::uint32_t>(activities));
    const auto to = middle();
    (void)net.add_transition(activity, {at}, {to});
  }
  return net;
}

std::vector<std::uint64_t> digests() {
  std::vector<std::uint64_t> result;
  for (std::uint64_t seed = 1; seed <= 48; ++seed) {
    Lcg random{seed * 7919};
    std::string answers;
    const auto model = random_powl(random, 1 + static_cast<int>(random.next(4)));
    const auto model_net = minera::to_petri_net(model);
    answers += text(model_net);
    if (const auto names = minera::detail::powl_petri_names(model, model_net)) {
      for (const auto& name : names->places) answers += name + ",";
      for (const auto& name : names->transitions) answers += name.value_or("-") + ",";
      for (const auto& list : names->transition_outputs) answers += text(list);
      for (const auto& list : names->place_outgoing) answers += text(list);
    }
    result.push_back(digest(answers));

    const bool large = seed % 2 == 0;
    const std::size_t activities = 2 + random.next(4);
    const auto net = random_net(random, large, activities);
    answers.clear();
    for (int rules = 0; rules < 3; ++rules) {
      minera::PetriNetReductionOptions options;
      options.enable_abstraction = rules != 0;
      options.enable_parallel_place_fusion = rules == 1 && !large;
      options.preserve_join_bridges = rules == 2;
      const auto reduced = minera::reduce_petri_net(net, options);
      answers += text(reduced.net) + text(reduced.old_to_new_place) + text(reduced.old_to_new_transition);
    }
    result.push_back(digest(answers));

    std::vector<std::vector<std::string>> traces(3 + random.next(12));
    for (auto& trace : traces)
      for (auto left = random.next(8); left != 0; --left)
        trace.push_back(random.next(20) == 0
                            ? std::string("z")
                            : std::string(1, static_cast<char>('a' + random.next(static_cast<std::uint32_t>(activities)))));
    const auto log = make_log(traces);
    answers = outcome([&] {
      const auto footprints = minera::check_footprints(log, net);
      std::string found = std::to_string(footprints.log_relations) + " " + std::to_string(footprints.model_relations) +
                          " " + std::to_string(footprints.shared_relations);
      for (const auto& relation : footprints.model_only) found += relation.source + relation.target + ",";
      return found;
    });
    result.push_back(digest(answers));

    answers.clear();
    for (int policy = 0; policy < 4; ++policy) {
      minera::TokenReplayOptions options;
      options.cleaning_token_flood = policy == 1;
      options.stop_immediately_unfit = policy == 2;
      options.walk_through_hidden_transitions = policy != 3;
      if (random.next(3) == 0) {
        options.initial_marking.assign(net.place_count(), 0);
        options.initial_marking[net.source()] = static_cast<int>(1 + random.next(random.next(3) == 0 ? 200 : 3));
        options.final_marking.assign(net.place_count(), 0);
        options.final_marking[net.sink()] = static_cast<int>(1 + random.next(3));
      }
      answers += outcome([&] {
        std::string rows;
        for (const auto& row : minera::replay_token_traces(log, net, options))
          rows += text(row.enabled_transitions) + text(row.activated_transitions);
        return rows;
      });
      answers += outcome(
          [&] { return minera::token_replay_result_json(minera::replay_token_result(log, net, options)); });
    }
    answers += outcome([&] {
      const auto precision =
          minera::evaluate_precision(log, net, minera::PrecisionVariant::ETCONFORMANCE_TOKEN);
      return std::to_string(precision.computed) + std::to_string(precision.precision);
    });
    result.push_back(digest(answers));
  }
  return result;
}

#ifndef MQ_PRINT_PINS
// A model of `blocks` parts one after the other, each `width` steps side by
// side of which every other may be left out: more markings than a search looks
// at, one cheapest run.
PowlNode wide_model(std::size_t blocks, std::size_t width) {
  std::vector<PowlNode> parts;
  for (std::size_t block = 0; block < blocks; ++block) {
    std::vector<PowlNode> steps;
    for (std::size_t k = 0; k < width; ++k) {
      auto step = PowlNode::transition("s" + std::to_string(block) + "_" + std::to_string(k));
      if (k % 2 == 0) {
        steps.push_back(std::move(step));
        continue;
      }
      std::vector<PowlNode> either;
      either.push_back(std::move(step));
      either.push_back(PowlNode::silent());
      steps.push_back(PowlNode::xor_node(std::move(either)));
    }
    parts.push_back(PowlNode::concurrency(std::move(steps)));
  }
  return PowlNode::sequence(std::move(parts));
}

void test_large_models_align() {
  constexpr std::size_t kBlocks = 10, kWidth = 30;
  const auto net = minera::to_petri_net(wide_model(kBlocks, kWidth));
  check(net.place_count() * net.transitions().size() > 200'000, "the model is a large one");
  check(net.place_count() > 512, "the model has more than 512 places");
  std::vector<std::string> whole, least;
  for (std::size_t block = 0; block < kBlocks; ++block)
    for (std::size_t k = 0; k < kWidth; ++k) {
      const auto name = "s" + std::to_string(block) + "_" + std::to_string(k);
      whole.push_back(name);
      if (k % 2 == 0) least.push_back(name);
    }
  // One step the model needs is missing, one it has no place for is there.
  auto deviating = least;
  deviating.erase(deviating.begin() + 3);
  deviating.insert(deviating.begin() + 40, "elsewhere");
  minera::AlignmentOptions options;
  options.skip_unaligned_variants = true;
  const auto result = minera::check_alignment(make_log({whole, least, deviating}), net, options);
  check(result.computed, "the cases of a large model are aligned");
  check(result.unaligned_variants.empty(), "every case of a large model is aligned");
  check(result.fitting_traces == 2, "two of the cases fit");
  check(result.total_cost == 2, "the third takes two moves, not " + std::to_string(result.total_cost));
  // The fitness of a path compares its cost with its length and the model's
  // cheapest run: half of the steps.
  const double worst = static_cast<double>(deviating.size() + kBlocks * kWidth / 2);
  bool found = false;
  for (const auto& variant : result.variants)
    if (variant.cost == 2) {
      found = true;
      const double expected = 1.0 - 2.0 / worst;
      check(variant.fitness > expected - 1e-9 && variant.fitness < expected + 1e-9,
            "the cheapest run fires half of the steps");
    }
  check(found, "the deviating case is listed");
}

void test_unreachable_stays_so() {
  // The large model with a place in its end marking nothing ever fills.
  auto net = minera::to_petri_net(wide_model(10, 30));
  const auto never = net.add_place();
  std::vector<int> initial(net.place_count(), 0), final(net.place_count(), 0);
  initial[net.source()] = 1;
  final[net.sink()] = 1;
  check(minera::final_marking_reachability(net, initial, final) == minera::FinalMarkingReachability::kReachable,
        "the large model completes");
  final[never] = 1;
  check(minera::final_marking_reachability(net, initial, final) != minera::FinalMarkingReachability::kReachable,
        "a place nothing fills keeps it from completing");
}

void test_packed_search_past_512_places() {
  Lcg random{12};
  const auto net = minera::to_petri_net(wide_model(80, 4));
  check(net.place_count() > 512, "the narrow model has more than 512 places");
  std::vector<std::vector<std::string>> traces;
  for (int t = 0; t < 12; ++t) {
    std::vector<std::string> trace;
    for (std::size_t block = 0; block < 80; ++block)
      for (std::size_t k = 0; k < 4; ++k) {
        if (random.next(120) == 0) continue;
        if (k % 2 == 1 && random.next(2) == 0) continue;
        trace.push_back("s" + std::to_string(block) + "_" + std::to_string(k));
      }
    traces.push_back(std::move(trace));
  }
  const auto log = make_log(traces);
  const auto packed = minera::check_alignment(log, net, {});
  const minera::detail::ScopedPackedAlignmentSearch plain(false);
  const auto expected = minera::check_alignment(log, net, {});
  check(packed.computed && expected.computed, "both searches align the narrow model's cases");
  check(packed.total_cost == expected.total_cost, "the packed search finds the plain one's costs");
  check(packed.fitness == expected.fitness, "and its fitness");
}
#endif

}  // namespace

int main() {
#ifdef MQ_PRINT_PINS
  for (const auto value : digests()) std::printf("  0x%016llxull,\n", static_cast<unsigned long long>(value));
  return 0;
#else
  const std::vector<std::uint64_t> pins = {
#include "test_review_mq_pins.inc"
  };
  const auto found = digests();
  check(found.size() == pins.size(), "as many answers as pins");
  static const char* const kParts[] = {"POWL net and names", "reduction", "footprints", "replay"};
  for (std::size_t k = 0; k < found.size() && k < pins.size(); ++k)
    check(found[k] == pins[k], std::string(kParts[k % 4]) + " of seed " + std::to_string(k / 4 + 1));
  test_large_models_align();
  test_unreachable_stays_so();
  test_packed_search_past_512_places();
  if (failures != 0) return 1;
  std::cout << "review MQ tests passed\n";
  return 0;
#endif
}
