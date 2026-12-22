#pragma once

#include <functional>
#include <optional>
#include <set>
#include <string>
#include <utility>

#include "minera/conformance.hpp"
#include "minera/event_log.hpp"
#include "minera/petri_net.hpp"
#include "minera/powl.hpp"
#include "minera/process_tree.hpp"

namespace minera::detail {

// Which activity can directly follow which in a block-structured model, read
// from its structure: the relation check_footprints explores the model's net
// for, without the bound on how many markings it visits. nullopt for a model
// with an operator that has no children (its net has no complete run).
//
// Round MO: a model with many concurrent steps has too many markings to
// visit. The exploration of an Inductive net of 300 steps took 13 s, stopped
// at its bound and gave the model 28% fitness where it allows every pair of
// the log.
using FollowsRelation = std::set<std::pair<std::string, std::string>>;
[[nodiscard]] std::optional<FollowsRelation> model_follows_relation(const ProcessTree& tree);
[[nodiscard]] std::optional<FollowsRelation> model_follows_relation(const PowlNode& model);

// check_footprints of the log and the model, whose net is `net` (explored
// when the structure gives no relation).
[[nodiscard]] FootprintResult check_footprints(const EventLog& event_log, const ProcessTree& tree, const PetriNet& net,
                                               const std::function<bool()>& cancelled);
[[nodiscard]] FootprintResult check_footprints(const EventLog& event_log, const PowlNode& model, const PetriNet& net,
                                               const std::function<bool()>& cancelled);

}  // namespace minera::detail
