#pragma once

#include "polars_missing_column.hpp"
#include "xes_frame_checks.hpp"

#include <cstddef>
#include <string>
#include <string_view>
#include <vector>

namespace minera::detail {

// Polars' error resolving the performance DFG's plan over a start column of
// no dates (`dtype` the copy's: i64, u64, f64, str or bool), the frame's columns
// in `columns` (round GV, observed black-box); round IP: the DFG table's
// target activity key (`target_key`, the activity key when null) is the one
// shifted and filtered; round IQ: the cost measure's cost column
// (`cost_key`), shifted too and filled by `cost_fill` below the sort.
inline std::string polars_frame_dfg_error(std::string_view dtype, bool nanoseconds, const std::vector<std::string>& columns,
                                          const std::string& case_key, const std::string& activity_key,
                                          const std::string& timestamp_key, const std::string& start_key,
                                          const std::string* target_key = nullptr, std::size_t window = 1,
                                          bool keep_once_per_case = false, const std::string* cost_key = nullptr,
                                          const std::string& cost_fill = std::string()) {
  const std::string& target = target_key ? *target_key : activity_key;
  const std::string datetime = nanoseconds ? "datetime[ns, UTC]" : "datetime[\xce\xbcs, UTC]";
  const auto q = [](const std::string& name) { return "col(" + detail::polars_frame_quoted(name) + ")"; };
  std::vector<std::string> selected;
  for (const auto& name : columns)
    if (name == case_key || name == activity_key || name == target || name == timestamp_key || name == start_key ||
        (cost_key && name == *cost_key))
      selected.push_back(name);
  const auto shift = [&](const std::string& name) {
    return q(name) + ".shift([dyn int: -" + std::to_string(window) + "]).over([" + q(case_key) + "]).alias(" +
           detail::polars_frame_quoted(name + "_2") + ")";
  };
  // The plan below the failing node, each line indented by `pad` more
  // (round IP: keep_once_per_case's UNIQUE node over the filters).
  const auto body = [&](std::string pad) {
    std::string unique;
    if (keep_once_per_case) {
      unique = pad + "UNIQUE[maintain_order: false, keep_strategy: First] BY Some([" +
               detail::polars_frame_quoted(case_key) + ", " + detail::polars_frame_quoted(activity_key) + ", " +
               detail::polars_frame_quoted(target + "_2") + "])\n";
      pad += "  ";
    }
    return unique + pad + "FILTER " + q(target + "_2") + ".is_not_null()\n" + pad + "FROM\n" + pad + "  FILTER " +
           q(case_key + "_2") + ".is_not_null()\n" + pad + "  FROM\n" + pad + "     WITH_COLUMNS:\n" + pad +
           "     [" + shift(case_key) + ", " + shift(target) + ", " + shift(start_key) + ", " +
           shift(timestamp_key) + (cost_key ? ", " + shift(*cost_key) : std::string()) + "] \n" + pad +
           "      SORT BY [" + q(case_key) + ", " + q(start_key) + ", " + q(timestamp_key) + "]\n" +
           (cost_key ? pad + "         WITH_COLUMNS:\n" + pad + "         [" + q(*cost_key) + cost_fill + "] \n  "
                     : std::string()) +
           pad + "        SELECT " + detail::polars_plan_cols(selected) + "\n" + (cost_key ? "  " : "") +
           pad + "          " + detail::polars_df_node(columns) + "\n";
  };
  const std::string head = "\n\nResolved plan until failure:\n\n\t---> FAILED HERE RESOLVING 'group_by' <---\n";
  if (dtype == "bool")
    return "failed to determine supertype of bool and " + datetime + head + body("") +
           "\nThis error occurred with the following context stack:\n\t[1] 'with_columns'\n\t[2] 'with_columns'\n"
           "\t[3] 'group_by'\n";
  const bool unsigned_start = dtype == "u64";
  if (unsigned_start) dtype = "i64";
  const bool numeric = dtype == "i64" || dtype == "f64";
  const std::string horizontal = " WITH_COLUMNS:\n [" + q(start_key + "_2") +
                                 (unsigned_start ? ".strict_cast(Int64)" : "") + ".max_horizontal([" + q(timestamp_key) +
                                 (numeric ? std::string(".strict_cast(") + (dtype == "i64" ? "Int64" : "Float64") + ")"
                                          : std::string()) +
                                 "])] \n";
  if (numeric)
    return "- not allowed on " + std::string(dtype) + " and " + datetime + head + horizontal + body("  ") +
           "\nThis error occurred with the following context stack:\n\t[1] 'with_columns'\n\t[2] 'group_by'\n";
  return "got invalid or ambiguous dtypes: '[str, " + datetime + "]' in expression 'max_horizontal'\n\nConsider "
         "explicitly casting your input types to resolve potential ambiguity." + head + horizontal + body("  ") +
         "\nThis error occurred with the following context stack:\n\t[1] 'with_columns' failed\n\t[2] "
         "'with_columns'\n\t[3] 'group_by'\n";
}

}  // namespace minera::detail
