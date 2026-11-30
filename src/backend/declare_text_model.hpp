#pragma once

// A model whose labels are text (the Declare workbench's JSON model) checked
// against traces of Python objects (round HQ, observed black-box): pm4py
// matches a rule's activity only to a str object of the same text, so every
// other object (an int 1 beside the label "1", a float, a bool, a date, NaN,
// None) is an event no rule names. `printed` holds each event's str() text,
// `types` its Python type ("" or "str" for a str), one vector per trace.

#include <string>
#include <vector>

#include "minera/declare.hpp"

namespace minera::detail {

[[nodiscard]] std::vector<DeclareConformance> check_declare_conformance_text_model(
    const std::vector<std::vector<std::string>>& printed, const std::vector<std::vector<std::string>>& types,
    const DeclareModel& model);

}  // namespace minera::detail
