#pragma once

// A key column of an XES upload's frame as pandas and its Polars copy hold
// it (round GC, observed black-box against pm4py 2.7.22): read_xes types the
// column from its values (all dates datetime64; integers int64, or float64
// beside a gap; numbers float64; booleans bool, or object beside a gap; text
// str; any other mix object), and the Polars copy keeps the datetime and
// numeric dtypes and reads str and object columns as String, each value
// spelled as Python's str() spells it. Ranks order the rows as a sort by the
// column does: pandas' Categorical codes (safe_sort's order of the distinct
// values, the gaps last; a column it cannot order raises), Polars' own
// ordering (nulls first, String by its bytes).

#include "minera/event_data.hpp"
#include "minera/event_log.hpp"
#include "python_scalar.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <string_view>
#include <functional>
#include <map>
#include <unordered_map>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

namespace minera::detail {

enum class FrameKeyDtype { kDatetime, kInt64, kFloat64, kBool, kStr, kObject };

struct FrameKeyColumn {
  FrameKeyDtype dtype = FrameKeyDtype::kObject;
  std::vector<python::Scalar> cells;  // a gap is None
};

inline bool frame_key_missing(const python::Scalar& cell) { return python::is_missing(cell); }

// The cell as the frame holds it: None for a gap (NaN, NaT, a null).
inline python::Scalar frame_key_cell(const EventAttribute* field) {
  if (!field || field->is_null) return python::none();
  if (const auto* date = std::get_if<NativeDate>(&field->typed_value); date && date->value == "NaT") return python::none();
  auto cell = python::from_attribute(*field);
  return python::is_missing(cell) ? python::none() : cell;
}

// A gap that read_xes holds as None (a valueless key), not NaN: a None cell
// whose unused flag is set. pandas' inference stops checking the ints' range
// at the first None (round HJ), so [None, 2**63, -2] is float64.
inline python::Scalar frame_key_valueless() {
  auto cell = python::none();
  cell.boolean = true;
  return cell;
}
inline bool frame_key_is_valueless(const python::Scalar& cell) {
  return cell.kind == python::Scalar::Kind::kNone && cell.boolean;
}

// The cell of `column` (round IG): a valueless key is marked; an unnamed
// trace's case:concept:name cell (and the other first-class columns' null
// cells without a key) stays a plain gap.
inline python::Scalar frame_key_cell(const EventAttribute* field, std::string_view column) {
  if (field && field->is_null && field->container == AttributeContainerKind::kScalar &&
      (field->first_class_state == FirstClassAttributeState::kNull ||
       (column != "case:concept:name" && column != "concept:name" && column != "time:timestamp" &&
        column != "org:resource" && column != "lifecycle:transition")))
    return frame_key_valueless();
  return frame_key_cell(field);
}

// Whether pandas keeps a column of these ints (and gaps) as Python ints in an
// object column: one past uint64, or one past int64 beside a negative one.
inline bool frame_key_int_objects(const std::vector<python::Scalar>& cells) {
  bool above_int64 = false, negative = false, above_uint64 = false, valueless = false;
  const auto compare = [](const std::string& digits, std::string_view limit) {
    return digits.size() != limit.size() ? (digits.size() < limit.size() ? -1 : 1) : digits.compare(limit);
  };
  for (const auto& cell : cells) {
    valueless = valueless || frame_key_is_valueless(cell);
    if (cell.kind != python::Scalar::Kind::kInt) continue;
    if (!valueless) {
      negative = negative || cell.negative;
      above_int64 = above_int64 || (cell.negative ? compare(cell.digits, "9223372036854775808") > 0
                                                  : compare(cell.digits, "9223372036854775807") > 0);
    }
    // Round IN (observed black-box): past uint64 too, the range check stops
    // at the first None ([None, 2**64] is float64, [2**64, None] object).
    if (!valueless) above_uint64 = above_uint64 || (!cell.negative && compare(cell.digits, "18446744073709551615") > 0);
  }
  return (above_int64 && negative) || above_uint64;
}

// A cell's object in a column of `dtype`: an int of a float64 column is the
// float it rounds to (2**63 and 2**63 + 1 are one value there).
inline python::Scalar frame_key_object(const python::Scalar& cell, FrameKeyDtype dtype) {
  if (dtype != FrameKeyDtype::kFloat64 || cell.kind != python::Scalar::Kind::kInt) return cell;
  return python::real((cell.negative ? -1.0 : 1.0) * std::strtod(cell.digits.c_str(), nullptr));
}

inline FrameKeyColumn frame_key_column(std::vector<python::Scalar> cells) {
  using Kind = python::Scalar::Kind;
  bool gap = false, date = false, integer = false, real = false, boolean = false, text = false, plain_gap = false;
  for (const auto& cell : cells) {
    if (frame_key_missing(cell)) {
      gap = true;
      plain_gap = plain_gap || !frame_key_is_valueless(cell);
    }
    else if (cell.kind == Kind::kDate) date = true;
    else if (cell.kind == Kind::kInt) integer = true;
    else if (cell.kind == Kind::kFloat) real = true;
    else if (cell.kind == Kind::kBool) boolean = true;
    else text = true;
  }
  FrameKeyColumn column;
  column.cells = std::move(cells);
  const int kinds = date + (integer || real) + boolean + text;
  // Round IN (observed black-box): gaps alone are float64 NaN once one is no
  // None (a missing key or NaN beside valueless keys), object Nones else.
  if (kinds == 0) column.dtype = plain_gap ? FrameKeyDtype::kFloat64 : FrameKeyDtype::kObject;
  else if (kinds != 1) column.dtype = FrameKeyDtype::kObject;
  else if (date) column.dtype = FrameKeyDtype::kDatetime;
  else if (integer || real) column.dtype = real || gap ? FrameKeyDtype::kFloat64 : FrameKeyDtype::kInt64;
  else if (boolean) column.dtype = gap ? FrameKeyDtype::kObject : FrameKeyDtype::kBool;
  else column.dtype = FrameKeyDtype::kStr;
  // Ints past uint64, or past int64 beside a negative one, keep the column
  // object, gaps or not (round IE, observed black-box: pandas' inference;
  // the earlier rule typed them int64, or float64 beside a gap). Round IN
  // (observed black-box): floats beside them too ([1.5, 2**64] is object).
  if (integer && kinds == 1 && frame_key_int_objects(column.cells)) column.dtype = FrameKeyDtype::kObject;
  return column;
}

// The dtype of `table`'s column `at` as read_xes types it.
inline FrameKeyDtype frame_key_dtype(const EventTable& table, std::size_t at) {
  std::vector<python::Scalar> cells;
  cells.reserve(table.rows.size());
  for (const auto& row : table.rows)
    cells.push_back(frame_key_cell(at < row.size() && row[at] ? &*row[at] : nullptr, table.columns[at]));
  return frame_key_column(std::move(cells)).dtype;
}

inline bool frame_key_polars_string(FrameKeyDtype dtype) {
  return dtype == FrameKeyDtype::kStr || dtype == FrameKeyDtype::kObject;
}

inline bool frame_key_numeric(FrameKeyDtype dtype) {
  return dtype == FrameKeyDtype::kInt64 || dtype == FrameKeyDtype::kFloat64 || dtype == FrameKeyDtype::kBool;
}

// pandas' sort_values ranks: the distinct values in safe_sort's order, the
// gaps after them; raises the TypeError Categorical raises when they do not
// order (a date beside a number).
inline std::vector<std::size_t> frame_key_pandas_ranks(const FrameKeyColumn& column) {
  // Dates of one awareness (an XES frame's timestamps) order by their
  // instant, which tells distinct values apart: ranked from the instants
  // alone (round LR: numbering a million dates as Python values took 1.4 s
  // of BPIC 2017's XES open).
  {
    bool dates = true, seen = false, aware = false;
    for (const auto& cell : column.cells) {
      if (frame_key_missing(cell)) continue;
      if (cell.kind != python::Scalar::Kind::kDate || (seen && cell.date.timezone_aware != aware)) {
        dates = false;
        break;
      }
      seen = true;
      aware = cell.date.timezone_aware;
    }
    if (dates) {
      struct Instant {
        std::int64_t seconds;
        std::uint64_t nanoseconds;
        std::size_t row;
      };
      std::vector<Instant> instants;
      instants.reserve(column.cells.size());
      for (std::size_t row = 0; row < column.cells.size(); ++row)
        if (!frame_key_missing(column.cells[row]))
          instants.push_back({column.cells[row].date.seconds,
                              static_cast<std::uint64_t>(column.cells[row].date.nanoseconds), row});
      std::sort(instants.begin(), instants.end(), [](const Instant& a, const Instant& b) {
        return std::tie(a.seconds, a.nanoseconds) < std::tie(b.seconds, b.nanoseconds);
      });
      std::vector<std::size_t> ranks(column.cells.size(), 0);
      std::size_t distinct = 0;
      for (std::size_t at = 0; at < instants.size(); ++at) {
        if (at > 0 && (instants[at].seconds != instants[at - 1].seconds ||
                       instants[at].nanoseconds != instants[at - 1].nanoseconds))
          ++distinct;
        ranks[instants[at].row] = distinct;
      }
      const std::size_t count = instants.empty() ? 0 : distinct + 1;
      for (std::size_t row = 0; row < column.cells.size(); ++row)
        if (frame_key_missing(column.cells[row])) ranks[row] = count;
      return ranks;
    }
  }
  // Texts alone (a case column) likewise rank by their bytes, without a
  // Python value per distinct text.
  {
    bool texts = true;
    for (const auto& cell : column.cells)
      if (!frame_key_missing(cell) && cell.kind != python::Scalar::Kind::kText) {
        texts = false;
        break;
      }
    if (texts) {
      std::unordered_map<std::string_view, std::size_t> slot;
      std::vector<std::string_view> uniques;
      std::vector<std::size_t> code(column.cells.size(), 0);
      for (std::size_t row = 0; row < column.cells.size(); ++row) {
        if (frame_key_missing(column.cells[row])) continue;
        const auto [it, inserted] = slot.try_emplace(std::string_view(column.cells[row].text), uniques.size());
        if (inserted) uniques.push_back(it->first);
        code[row] = it->second;
      }
      std::vector<std::size_t> order(uniques.size());
      for (std::size_t at = 0; at < order.size(); ++at) order[at] = at;
      std::sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) { return uniques[a] < uniques[b]; });
      std::vector<std::size_t> rank_of(uniques.size());
      for (std::size_t at = 0; at < order.size(); ++at) rank_of[order[at]] = at;
      std::vector<std::size_t> ranks(column.cells.size());
      for (std::size_t row = 0; row < ranks.size(); ++row)
        ranks[row] = frame_key_missing(column.cells[row]) ? uniques.size() : rank_of[code[row]];
      return ranks;
    }
  }
  std::vector<python::Scalar> uniques;
  // The slots only number the values in their first order. Text cells, a
  // case column's, are looked up by their own text (round LP: spelling
  // every cell's identity into an ordered map was a second of BPIC 2017's
  // XES open); the identity of a text is its text, distinct from any other
  // kind's.
  std::map<std::string, std::size_t> slot;
  std::unordered_map<std::string_view, std::size_t> text_slot;
  // Dates likewise by their instant and awareness, as identity spells them
  // (a start column copied from the timestamps).
  struct DateKeyHash {
    std::size_t operator()(const std::pair<std::int64_t, std::uint64_t>& key) const noexcept {
      return std::hash<std::int64_t>{}(key.first) ^ (std::hash<std::uint64_t>{}(key.second) * 0x9e3779b97f4a7c15ULL);
    }
  };
  std::unordered_map<std::pair<std::int64_t, std::uint64_t>, std::size_t, DateKeyHash> date_slot;
  std::vector<std::size_t> code(column.cells.size(), 0);
  std::vector<bool> gap(column.cells.size(), false);
  for (std::size_t row = 0; row < column.cells.size(); ++row) {
    const auto& cell = column.cells[row];
    if (frame_key_missing(cell)) {
      gap[row] = true;
      continue;
    }
    if (cell.kind == python::Scalar::Kind::kText) {
      const auto [it, inserted] = text_slot.try_emplace(std::string_view(cell.text), uniques.size());
      if (inserted) uniques.push_back(cell);
      code[row] = it->second;
      continue;
    }
    if (cell.kind == python::Scalar::Kind::kDate) {
      const std::pair<std::int64_t, std::uint64_t> key{
          cell.date.seconds, (static_cast<std::uint64_t>(cell.date.nanoseconds) << 1) | (cell.date.timezone_aware ? 1U : 0U)};
      const auto [it, inserted] = date_slot.try_emplace(key, uniques.size());
      if (inserted) uniques.push_back(cell);
      code[row] = it->second;
      continue;
    }
    const auto [it, inserted] = slot.try_emplace(python::identity(cell), uniques.size());
    if (inserted) uniques.push_back(cell);
    code[row] = it->second;
  }
  std::vector<std::size_t> order;
  try {
    order = python::safe_sort_order(uniques);
  } catch (const python::TypeError&) {
    throw std::invalid_argument(
        "TypeError: 'values' is not ordered, please explicitly specify the categories order by passing in a "
        "categories argument.");
  }
  std::vector<std::size_t> rank_of(uniques.size());
  for (std::size_t at = 0; at < order.size(); ++at) rank_of[order[at]] = at;
  std::vector<std::size_t> ranks(column.cells.size());
  for (std::size_t row = 0; row < ranks.size(); ++row) ranks[row] = gap[row] ? uniques.size() : rank_of[code[row]];
  return ranks;
}

// Polars' sort ranks over the copy's dtype: nulls first, then dates by
// instant, numbers by value, String by the bytes of each value's str().
inline std::vector<std::size_t> frame_key_polars_ranks(const FrameKeyColumn& column) {
  const bool as_text = frame_key_polars_string(column.dtype);
  std::vector<std::size_t> rows;
  for (std::size_t row = 0; row < column.cells.size(); ++row)
    if (!frame_key_missing(column.cells[row])) rows.push_back(row);
  std::vector<std::string> spelled(column.cells.size());
  if (as_text)
    for (const auto row : rows) spelled[row] = python::str(column.cells[row]);
  const auto order = [&](std::size_t a, std::size_t b) {
    return as_text ? spelled[a].compare(spelled[b]) : python::compare(column.cells[a], column.cells[b]);
  };
  std::stable_sort(rows.begin(), rows.end(), [&](std::size_t a, std::size_t b) { return order(a, b) < 0; });
  std::vector<std::size_t> ranks(column.cells.size(), 0);
  std::size_t rank = 1;
  for (std::size_t at = 0; at < rows.size(); ++at) {
    if (at > 0 && order(rows[at - 1], rows[at]) != 0) ++rank;
    ranks[rows[at]] = rank;
  }
  return ranks;
}

// Polars' name of the copy's dtype in a supertype error.
inline const char* frame_key_polars_dtype(FrameKeyDtype dtype) {
  switch (dtype) {
    case FrameKeyDtype::kDatetime: return "datetime[\xce\xbcs, UTC]";
    case FrameKeyDtype::kInt64: return "i64";
    case FrameKeyDtype::kFloat64: return "f64";
    case FrameKeyDtype::kBool: return "bool";
    case FrameKeyDtype::kStr:
    case FrameKeyDtype::kObject: return "str";
  }
  return "str";
}

}  // namespace minera::detail
