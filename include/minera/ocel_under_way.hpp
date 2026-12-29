#pragma once

#include "minera/ocel.hpp"

#include <string>

namespace minera {

// Round QC: the objects of which a log lacks the first steps. "All events since May" has of the orders under way on 1 May
// what was done with them later on only: they start with whatever step came next. For each object type where at least 8
// do, and three times as many as start with such a step in as long a time later on: how many they are of how many, and
// what the others usually start with. pm4py has no counterpart. "[]" where no type has any.
[[nodiscard]] std::string ocel_under_way_json(const Ocel& log);

}  // namespace minera
