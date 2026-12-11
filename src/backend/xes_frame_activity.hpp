#pragma once

// An activity column of an XES upload's frame as the Python objects pm4py's
// frame paths key their models by (round GZ, observed black-box against
// pm4py 2.7.22 on pandas 3.0.5 and Polars 1.44.1).
//
// pandas types the column as read_xes does (xes_frame_cells with ints past
// int64: uint64 alone, float64 beside floats or gaps, object beside a
// negative int): each cell an int, a float (a gap NaN), a bool, a Timestamp
// (a gap NaT), a str (a gap NaN) or, in an object column, each value its own
// type (a date a datetime.datetime, a valueless value None). Polars' copy
// holds Int64/UInt64, Float64, Boolean, Datetime and String columns (an
// object column str() of each cell), a gap None.
//
// The Python objects meet as dictionary and set keys: equal numbers are one
// key (0, False and 0.0; an int past 2**53 equals only the float that holds
// it exactly), the first object inserted names it.

#include "python_scalar.hpp"
#include "xes_frame_typed.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdlib>
#include <limits>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace minera::detail {

struct XesFrameActivityCell {
  python::Scalar value;  // the object (a missing cell: NaN, None or a NaT date)
  std::string type;      // Python type name
  bool missing = false;  // NaN, NaT or None: a key groupby drops
  bool nat = false;
};

struct XesFrameActivityColumn {
  XesFrameDtype dtype = XesFrameDtype::kObject;
  bool polars = false;
  std::vector<XesFrameActivityCell> cells;
  // Whether any present cell is no text (the frame's own text path reads
  // the rest).
  bool typed = false;
};

// Round JE (observed black-box): a column of explicit float NaN values
// alone (with or without gaps) is a float64 column of NaN in read_xes' frame
// (Polars' copy all null); the typed paths read it as they read a float
// column's gaps.
inline bool xes_frame_activity_nan_only(const std::optional<XesFrameActivityColumn>& column) {
  return column && column->dtype == XesFrameDtype::kNaNFloat && !column->cells.empty();
}

// str() of the object.
inline std::string xes_frame_activity_label(const XesFrameActivityCell& cell) {
  if (cell.nat) return "NaT";
  if (cell.value.kind == python::Scalar::Kind::kDate) return python::timestamp_str(cell.value.date);
  return python::str(cell.value);
}

// Equal in Python <=> equal key. Missing values: every NaN of pandas' gap
// is numpy's one NaN object, NaT one object, None one object.
inline std::string xes_frame_activity_identity(const XesFrameActivityCell& cell) {
  if (cell.nat) return "NaT";
  return python::identity(cell.value);
}

// The cell as pandas' shift() leaves it: an int64 or uint64 column becomes
// float64 (its last row NaN).
inline XesFrameActivityCell xes_frame_activity_shifted(const XesFrameActivityColumn& column, const XesFrameActivityCell& cell) {
  if (column.polars || column.dtype != XesFrameDtype::kInt || cell.value.kind != python::Scalar::Kind::kInt) return cell;
  XesFrameActivityCell out = cell;
  out.value = python::real(std::strtod(python::str(cell.value).c_str(), nullptr));
  out.type = "float";
  return out;
}

// nullopt when the table lacks the column or holds kinds outside the model
// (a dict cell, an unparsed date).
inline std::optional<XesFrameActivityColumn> xes_frame_activity_column(const EventTable& table, const std::string& name,
                                                                       bool polars) {
  const auto found = std::find(table.columns.begin(), table.columns.end(), name);
  if (found == table.columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(found - table.columns.begin());
  XesFrameActivityColumn column;
  column.polars = polars;
  const auto cells = xes_frame_cells(table, at, polars, &column.dtype, true);
  if (!cells) return std::nullopt;
  column.cells.reserve(cells->size());
  for (std::size_t r = 0; r < cells->size(); ++r) {
    const auto& cell = (*cells)[r];
    XesFrameActivityCell out;
    switch (cell.kind) {
      case PlusCellKind::kText:
        out.value = python::text(cell.text);
        out.type = "str";
        break;
      case PlusCellKind::kNaN:
        out.value = python::real(std::numeric_limits<double>::quiet_NaN());
        out.type = "float";
        out.missing = true;
        break;
      case PlusCellKind::kNone:
        out.value = python::none();
        out.type = "NoneType";
        out.missing = true;
        break;
      case PlusCellKind::kNaT:
        out.value = python::none();
        out.type = "NaTType";
        out.missing = out.nat = true;
        break;
      case PlusCellKind::kInt:
        if (!cell.text.empty()) {
          const auto parsed = python::integer_literal(cell.text);
          if (!parsed) return std::nullopt;
          out.value = *parsed;
        } else {
          out.value = python::integer(cell.micros);
        }
        out.type = "int";
        column.typed = true;
        break;
      case PlusCellKind::kFloat:
        out.value = python::real(cell.number);
        out.type = "float";
        column.typed = true;
        break;
      case PlusCellKind::kBool:
        out.value = python::boolean(cell.micros != 0);
        out.type = "bool";
        column.typed = true;
        break;
      case PlusCellKind::kTimestamp:
      case PlusCellKind::kDatetime: {
        const auto& raw = *table.rows[r][at];
        auto parsed = parse_timestamp_exact(raw.value);
        if (!parsed) return std::nullopt;
        // A datetime64 column holds UTC Timestamps (read_xes converts);
        // Polars' Datetime column too; an object column keeps each date's
        // own offset.
        if (cell.kind == PlusCellKind::kTimestamp || polars) {
          parsed->offset_minutes = 0;
          parsed->timezone_aware = true;
        }
        out.value.kind = python::Scalar::Kind::kDate;
        out.value.date = *parsed;
        out.value.text = raw.value;
        out.type = cell.kind == PlusCellKind::kTimestamp ? "Timestamp" : "datetime.datetime";
        column.typed = true;
        break;
      }
      default: return std::nullopt;
    }
    column.cells.push_back(std::move(out));
  }
  // Polars' copy of an object column holds str() of each value, which is
  // not always the XES text (True, a date's str(), a float's repr).
  if (column.dtype == XesFrameDtype::kObject) column.typed = true;
  return column;
}

// Set while /api/dfg-dataframe reads an XES upload's frame (round IO): the
// table paths label each activity by the str() of the object pandas or
// Polars holds, the target of get_dfg_graph's pairs read from pandas'
// shifted copy (`shifted_target`).
inline thread_local int g_xes_frame_labels = 0;  // 0 off, 1 on, 2 on with a shifted target
class XesFrameLabels {
 public:
  XesFrameLabels(bool on, bool shifted_target) : previous_(g_xes_frame_labels) {
    g_xes_frame_labels = on ? (shifted_target ? 2 : 1) : 0;
  }
  ~XesFrameLabels() { g_xes_frame_labels = previous_; }
  XesFrameLabels(const XesFrameLabels&) = delete;
  XesFrameLabels& operator=(const XesFrameLabels&) = delete;

 private:
  int previous_;
};

// Per row the label of the row's object in a typed XES activity column:
// equal objects take the str() of the first in frame order (dict and
// groupby keys); nullopt for a missing cell (groupby drops it). nullopt
// overall for a column outside the model or holding text alone.
inline std::optional<std::vector<std::optional<std::string>>> xes_frame_row_labels(const EventTable& table,
                                                                                  const std::string& name,
                                                                                  bool polars, bool shifted) {
  const auto column = xes_frame_activity_column(table, name, polars);
  if (!column || !column->typed) return std::nullopt;
  std::vector<std::optional<std::string>> labels(column->cells.size());
  std::unordered_map<std::string, std::string> first;
  // Round JF (observed black-box): pandas' groupby keys by the objects, so
  // classes printed alike (str '1' beside int 1) stay apart: a later class
  // (in row order) takes trailing U+001F, which the table's JSON drops.
  std::unordered_set<std::string> taken;
  const auto name_class = [&](const XesFrameActivityCell& cell) -> const std::string& {
    const auto [it, fresh] = first.try_emplace(xes_frame_activity_identity(cell), std::string());
    if (fresh) {
      it->second = xes_frame_activity_label(cell);
      while (!taken.insert(it->second).second) it->second += '\x1f';
    }
    return it->second;
  };
  if (!polars)
    for (const auto& cell : column->cells)
      if (!cell.missing) name_class(cell);
  for (std::size_t r = 0; r < column->cells.size(); ++r) {
    const auto cell = shifted ? xes_frame_activity_shifted(*column, column->cells[r]) : column->cells[r];
    if (cell.missing) continue;
    if (polars) {
      labels[r] = xes_frame_activity_label(cell);
      continue;
    }
    labels[r] = name_class(cell);
  }
  return labels;
}

// Round IR: each row's own str() in an XES activity column, as pm4py's
// partial order and concurrency frames hold the objects row by row; nullopt
// for a missing cell, and overall for a column outside the model.
inline std::optional<std::vector<std::optional<std::string>>> xes_frame_row_own_labels(const EventTable& table,
                                                                                      const std::string& name,
                                                                                      bool polars) {
  const auto column = xes_frame_activity_column(table, name, polars);
  if (!column) return std::nullopt;
  std::vector<std::optional<std::string>> labels(column->cells.size());
  for (std::size_t r = 0; r < column->cells.size(); ++r)
    if (!column->cells[r].missing) labels[r] = xes_frame_activity_label(column->cells[r]);
  return labels;
}

// Round IS: the same with each missing cell's own printing (pandas: NaN
// 'nan', None 'None', NaT 'NaT'; Polars' null 'None'), and whether it is
// missing.
inline std::optional<std::vector<std::pair<std::string, bool>>> xes_frame_row_printed_labels(
    const EventTable& table, const std::string& name, bool polars) {
  const auto column = xes_frame_activity_column(table, name, polars);
  if (!column) return std::nullopt;
  std::vector<std::pair<std::string, bool>> labels(column->cells.size());
  for (std::size_t r = 0; r < column->cells.size(); ++r) {
    const auto& cell = column->cells[r];
    labels[r] = {cell.missing && polars ? std::string("None") : xes_frame_activity_label(cell), cell.missing};
  }
  return labels;
}

// Round IS: a CSV upload's format_dataframe frame (its checked log) while
// /api/dfg-dataframe's partial order or concurrency reads that upload: the
// pairs' events name a typed activity cell by str() of the frame's object,
// a gap 'nan' ('NaT' in a dates column; Polars' null 'None').
inline thread_local const EventLog* g_csv_frame_event_labels = nullptr;
class CsvFrameEventLabels {
 public:
  explicit CsvFrameEventLabels(const EventLog* frame) : previous_(g_csv_frame_event_labels) {
    g_csv_frame_event_labels = frame;
  }
  ~CsvFrameEventLabels() { g_csv_frame_event_labels = previous_; }
  CsvFrameEventLabels(const CsvFrameEventLabels&) = delete;
  CsvFrameEventLabels& operator=(const CsvFrameEventLabels&) = delete;

 private:
  const EventLog* previous_;
};

// Set while /api/dfg-dataframe's partial order or concurrency reads an
// upload's frame (round IR): each pair's events name their activity by that
// str() (a CSV frame's by its frame labels), a missing one as pandas' NaN
// ('nan') or Polars' null ('None') prints.
inline thread_local bool g_xes_frame_event_labels = false;
class XesFrameEventLabels {
 public:
  explicit XesFrameEventLabels(bool on) : previous_(g_xes_frame_event_labels) { g_xes_frame_event_labels = on; }
  ~XesFrameEventLabels() { g_xes_frame_event_labels = previous_; }
  XesFrameEventLabels(const XesFrameEventLabels&) = delete;
  XesFrameEventLabels& operator=(const XesFrameEventLabels&) = delete;

 private:
  bool previous_;
};

// A TypeError of values from an object column, whose dates are
// datetime.datetime objects (python::Scalar names a date Timestamp).
inline std::string xes_frame_activity_type_error(const XesFrameActivityColumn& column, std::string message) {
  if (column.dtype != XesFrameDtype::kObject || column.polars) return message;
  const std::string from = "'Timestamp'", to = "'datetime.datetime'";
  for (std::size_t at = message.find(from); at != std::string::npos; at = message.find(from, at + to.size()))
    message.replace(at, from.size(), to);
  return message;
}

// pandas' merge of a frame's numeric or datetime column with a str column
// (round HM: the temporal conformance's profile frame).
inline std::string pandas_profile_merge_error(const std::string& dtype, const std::string& key) {
  return "ValueError: You are trying to merge on " + dtype + " and str columns for key '" + key +
         "'. If you wish to proceed you should use pd.concat";
}

// The pandas dtype of an XES frame's activity column when its merge with a
// str column raises (int64, uint64, float64, datetime64[us, UTC]: read_xes
// holds UTC Timestamps of microseconds); empty for bool, str and object
// columns, which merge (round HM, observed black-box).
inline std::string xes_frame_merge_dtype(const XesFrameActivityColumn& column) {
  if (column.polars) return {};
  switch (column.dtype) {
    case XesFrameDtype::kInt:
      for (const auto& cell : column.cells)
        if (cell.value.kind == python::Scalar::Kind::kInt && !cell.value.negative &&
            python::compare_digits(cell.value.digits, "9223372036854775807") > 0)
          return "uint64";
      return "int64";
    case XesFrameDtype::kFloat:
    case XesFrameDtype::kNaNFloat: return "float64";
    case XesFrameDtype::kDatetime: return "datetime64[us, UTC]";
    default: return {};
  }
}

}  // namespace minera::detail
