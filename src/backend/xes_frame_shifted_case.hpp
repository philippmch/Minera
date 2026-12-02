#pragma once

// An XES upload's case column as pandas' shifting frame operations read it
// (round IG, observed black-box against pm4py 2.7.22 and pandas 3.0.5).
// read_xes types the column from its values (frame_key_column.hpp). The
// operations that pair a row with the next one of its case (get_dfg_graph's
// `case == shifted case`, the DataFrame performance spectrum's chain of
// `case<i> == case<i+1>`) compare against a shifted copy of the column, and
// shifting an int64 or uint64 column makes it float64: two ids that round to
// one float (2**63 and 2**63 + 1) are one case there, though the sort keeps
// their rows apart. A float64 column (ints beside a gap) holds the rounded
// floats throughout, so its sort merges such ids too. A gap is NaN, equal to
// no row. An object column (Python ints past uint64, mixed kinds) compares
// with Python's ==; a str column by its text.
//
// While a route reads such a frame it sets XesFrameCaseTyping (the table
// paths cannot tell an XES upload's typed cells from a CSV frame's or a
// native log's otherwise).

#include "frame_key_column.hpp"
#include "minera/event_data.hpp"
#include "python_scalar.hpp"

#include <cstddef>
#include <cstdlib>
#include <optional>
#include <string>
#include <vector>

namespace minera::detail {

inline thread_local bool g_xes_frame_case_typing = false;

class XesFrameCaseTyping {
 public:
  explicit XesFrameCaseTyping(bool on) : previous_(g_xes_frame_case_typing) { g_xes_frame_case_typing = on; }
  ~XesFrameCaseTyping() { g_xes_frame_case_typing = previous_; }
  XesFrameCaseTyping(const XesFrameCaseTyping&) = delete;
  XesFrameCaseTyping& operator=(const XesFrameCaseTyping&) = delete;

 private:
  bool previous_;
};

inline bool xes_frame_case_typing() { return g_xes_frame_case_typing; }

struct ShiftedCaseColumn {
  FrameKeyColumn column;  // cells as the column holds them (a float64 column's ints rounded)
  // Per row: the key the row's case compares by after the shift (nullopt: a
  // gap) and the key of the cell itself (drop_duplicates, groupings).
  std::vector<std::optional<std::string>> shifted;
  std::vector<std::optional<std::string>> held;
};

inline ShiftedCaseColumn shifted_case_column(std::vector<python::Scalar> cells) {
  ShiftedCaseColumn result;
  result.column = frame_key_column(std::move(cells));
  const auto dtype = result.column.dtype;
  result.shifted.resize(result.column.cells.size());
  result.held.resize(result.column.cells.size());
  for (std::size_t row = 0; row < result.column.cells.size(); ++row) {
    auto& cell = result.column.cells[row];
    if (frame_key_missing(cell)) {
      cell = python::none();
      continue;
    }
    cell = frame_key_object(cell, dtype);
    result.held[row] = python::identity(cell);
    if (dtype == FrameKeyDtype::kInt64 && cell.kind == python::Scalar::Kind::kInt)
      result.shifted[row] =
          python::identity(python::real((cell.negative ? -1.0 : 1.0) * std::strtod(cell.digits.c_str(), nullptr)));
    else
      result.shifted[row] = result.held[row];
  }
  return result;
}

// The column of `table`'s column `at` (rows `rows`, or every row).
inline ShiftedCaseColumn shifted_case_column(const EventTable& table, std::size_t at) {
  std::vector<python::Scalar> cells;
  cells.reserve(table.rows.size());
  for (const auto& row : table.rows) cells.push_back(frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, table.columns[at]));
  return shifted_case_column(std::move(cells));
}

// pandas' sort ranks of the given rows' cells (a multi-column sort_values
// codes each column as a Categorical over the rows it sorts: a mix it cannot
// order raises its TypeError); gaps rank after every value.
inline std::vector<std::size_t> shifted_case_ranks(const ShiftedCaseColumn& column,
                                                   const std::vector<std::size_t>& rows) {
  FrameKeyColumn selected;
  selected.dtype = column.column.dtype;
  selected.cells.reserve(rows.size());
  for (const auto row : rows) selected.cells.push_back(column.column.cells[row]);
  return frame_key_pandas_ranks(selected);
}

}  // namespace minera::detail
