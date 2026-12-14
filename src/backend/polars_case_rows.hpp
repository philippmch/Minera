#pragma once

// pm4py's Polars variants (round KF, shared by the variant statistics and
// the prefix tree): a LazyFrame sorted by case and timestamp, its rows
// grouped by case in that order.

#include "minera/event_data.hpp"

#include <cstddef>
#include <string>
#include <vector>

namespace minera::detail {

struct PolarsCaseRows {
  EventTable table;
  std::size_t activity_at = 0;
  // An XES upload's object column read as String (str() of each cell).
  bool activity_text = false;
  std::vector<std::vector<std::size_t>> cases;  // row indices, case order
};

// Throws pm4py's messages for a missing column or an empty case/activity cell.
PolarsCaseRows polars_case_rows(const LazyEventTable& frame, const std::string& key, bool xes_polars_strings);

}  // namespace minera::detail
