#pragma once

#include <string>
#include <string_view>

#include "minera/event_log.hpp"

// What case_columns.cpp takes from json_export.cpp (round NV).
namespace minera::detail {

// A text as the compact cases write it.
void append_json_text(std::string& out, std::string_view text);
// A case's attributes as the compact cases write them.
void append_case_attributes(std::string& out, AttributeView attributes);

}  // namespace minera::detail
