#pragma once

// The case ids of an XES upload's frame as pm4py groups the frame's rows
// (round HY, observed black-box against pm4py 2.7.22, pandas 3.0.5 and
// Polars 1.44.1). read_xes types the trace concept:name column from its
// values (frame_key_column.hpp); a trace without one, or with a float NaN,
// leaves a gap.
//
// kPandasConversion: to_event_log puts each row in the trace of its case
// object (a dict keyed by the object). Python-equal ids (1, 1.0, True; 0.0
// and -0.0) share a trace. A gap of a float64 column is a new NaN object in
// every row, so each such row is a trace of its own; the gaps of an object
// or str column are pandas' one NaN object (one trace), but an explicit NaN
// is the trace's own float object (one trace per XES trace: a run of rows
// whose case cells all hold the same values; two adjacent traces that agree
// on every case cell are taken as one); a datetime64 column's NaT is one
// object.
//
// kPandasFrame: the frame operations (get_dfg_graph's case == shifted case,
// GroupBy, merge keys): a gap is no case (nullopt), the ids key by Python
// equality.
//
// kPolars: the Polars copy (NaN read as null): every gap is the null case
// (one group, its own key); a str or object column holds each value's str().

#include "frame_key_column.hpp"
#include "minera/event_log.hpp"
#include "python_scalar.hpp"

#include <cmath>
#include <cstddef>
#include <optional>
#include <string>
#include <vector>

namespace minera::detail {

enum class XesFrameCaseKeyMode { kPandasConversion, kPandasFrame, kPolars };

inline const char* const kXesFrameNullCase = "\x1fnull-case";

// One key per row of `table` (nullopt: the row has no case for kPandasFrame).
inline std::vector<std::optional<std::string>> xes_frame_case_keys(const EventTable& table, std::size_t case_at,
                                                                   XesFrameCaseKeyMode mode) {
  const auto field = [&](std::size_t row) -> const EventAttribute* {
    const auto& cells = table.rows[row];
    return case_at < cells.size() && cells[case_at] ? &*cells[case_at] : nullptr;
  };
  std::vector<python::Scalar> cells;
  cells.reserve(table.rows.size());
  for (std::size_t row = 0; row < table.rows.size(); ++row)
    cells.push_back(frame_key_cell(field(row), case_at < table.columns.size() ? table.columns[case_at] : std::string()));
  const auto column = frame_key_column(cells);
  const auto explicit_nan = [&](std::size_t row) {
    const auto* cell = field(row);
    if (!cell || cell->is_null) return false;
    const auto value = python::from_attribute(*cell);
    return value.kind == python::Scalar::Kind::kFloat && std::isnan(value.real);
  };
  // The case cells of a row (its trace's attributes), to tell XES traces apart.
  const auto same_trace = [&](std::size_t a, std::size_t b) {
    const auto& x = table.rows[a];
    const auto& y = table.rows[b];
    for (std::size_t c = 0; c < table.columns.size(); ++c) {
      if (!table.columns[c].starts_with("case:")) continue;
      const auto* p = c < x.size() && x[c] ? &*x[c] : nullptr;
      const auto* q = c < y.size() && y[c] ? &*y[c] : nullptr;
      if ((p == nullptr) != (q == nullptr)) return false;
      if (p && (p->is_null != q->is_null || p->kind != q->kind || p->value != q->value)) return false;
    }
    return true;
  };
  std::vector<std::optional<std::string>> keys(table.rows.size());
  std::size_t run_start = 0;
  for (std::size_t row = 0; row < table.rows.size(); ++row) {
    const auto& cell = cells[row];
    if (!python::is_missing(cell)) {
      keys[row] = mode == XesFrameCaseKeyMode::kPolars && frame_key_polars_string(column.dtype)
                      ? "S" + python::str(cell)
                      : python::identity(frame_key_object(cell, column.dtype));  // round IE
      continue;
    }
    switch (mode) {
      case XesFrameCaseKeyMode::kPandasFrame: break;
      case XesFrameCaseKeyMode::kPolars: keys[row] = kXesFrameNullCase; break;
      case XesFrameCaseKeyMode::kPandasConversion:
        if (column.dtype == FrameKeyDtype::kFloat64) {
          keys[row] = "\x1fnan#" + std::to_string(row);
        } else if (column.dtype == FrameKeyDtype::kDatetime) {
          keys[row] = "\x1fNaT";
        } else if (explicit_nan(row)) {
          if (row == 0 || !explicit_nan(row - 1) || !same_trace(row - 1, row)) run_start = row;
          keys[row] = "\x1fnan@" + std::to_string(run_start);
        } else {
          keys[row] = "\x1fnan";
        }
        break;
    }
  }
  return keys;
}

}  // namespace minera::detail
