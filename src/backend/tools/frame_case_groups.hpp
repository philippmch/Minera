#pragma once

// pm4py's log skeleton conformance on an XES upload's frames groups the rows
// by the case column (round HR, observed black-box on pm4py 2.7.22,
// pandas_utils.get_traces): pandas' groupby(case_id_key) with sort=True and
// dropna=True over the frame's cells (python::groupby: a NaN case is
// dropped, equal numbers are one case, safe_sort orders numbers, dates and
// text and raises numpy's TypeError for a date beside a number), Polars'
// group_by(maintain_order=True) over its copy (first appearance, an object
// column's values as str(), a null case one group). The cases are then
// checked in that order. frame_case_regrouped gives the table with each
// group's rows in order under a surrogate case id that sorts and appears in
// group order; nullopt when the table lacks the column.

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

#include "../numpy_object_sort.hpp"
#include "../pandas_diagnostics_frame.hpp"
#include "../python_scalar.hpp"
#include "../xes_frame_columns.hpp"
#include "../xes_frame_typed.hpp"
#include "minera/dataframe_validation.hpp"
#include "minera/event_data.hpp"

namespace frame_case_groups_detail {

// The table with each group's rows (row indexes into table.rows) in order
// under a surrogate case id that sorts and appears in group order.
inline minera::EventTable regroup_rows(const minera::EventTable& table, std::size_t at, const std::string& case_key,
                                       const std::vector<std::vector<std::size_t>>& groups) {
  minera::EventTable regrouped = table;
  regrouped.rows.clear();
  regrouped.index.reset();
  for (std::size_t g = 0; g < groups.size(); ++g) {
    char label[32];
    std::snprintf(label, sizeof(label), "%012zu", g);
    for (const auto row : groups[g]) {
      auto copy = table.rows[row];
      if (copy.size() <= at) copy.resize(at + 1);
      minera::EventAttribute cell{case_key, label, minera::AttributeKind::kString};
      if (copy[at]) {
        cell.first_class_role = copy[at].read().first_class_role;
        cell.first_class_source_key = copy[at].read().first_class_source_key;
      }
      cell.first_class_state = minera::FirstClassAttributeState::kPresent;
      copy[at] = std::move(cell);
      regrouped.rows.push_back(std::move(copy));
    }
  }
  return regrouped;
}

inline std::string datetime_message(std::string message) {
  const std::string from = "'Timestamp'", to = "'datetime.datetime'";
  for (auto found = message.find(from); found != std::string::npos; found = message.find(from, found + to.size()))
    message.replace(found, from.size(), to);
  return message;
}

// The records of the case column alone, as diagnostics_records gives them:
// pandas_frame_records and polars_copy_records type each column on its own,
// and copying every column of a large upload's frame cost more than a
// gigabyte (round KJ).
inline std::vector<std::vector<minera::EventAttribute>> column_records(const minera::EventTable& table,
                                                                       std::size_t at, const std::string& key) {
  std::vector<std::vector<minera::EventAttribute>> records;
  records.reserve(table.rows.size());
  for (const auto& row : table.rows) {
    auto cell = at < row.size() && row[at] ? *row[at] : minera::detail::diagnostics_nan_cell();
    cell.key = key;
    records.emplace_back().push_back(std::move(cell));
  }
  return records;
}

// np.unique's groups when every cell of the column is text (an XES upload's
// usual case ids): pandas leaves such a column as it is, and numpy's stable
// object argsort with Python's str comparisons is a stable sort by the
// cells' bytes (UTF-8 keeps code point order), equal neighbours one value.
// The general path built a record, a typed copy and a Python scalar per row
// (0.8 s of BPIC 2017's open, round MA). nullopt when a cell is missing or
// would read as anything but text.
inline std::optional<std::vector<std::vector<std::size_t>>> np_unique_text_groups(const minera::EventTable& table,
                                                                                  std::size_t at) {
  std::vector<std::string_view> cells;
  cells.reserve(table.rows.size());
  for (const auto& row : table.rows) {
    if (at >= row.size() || !row[at]) return std::nullopt;
    const auto& cell = *row[at];
    if (cell.is_null || cell.typed_value.index() != 0) return std::nullopt;
    switch (cell.kind) {
      case minera::AttributeKind::kBoolean:
      case minera::AttributeKind::kInt:
      case minera::AttributeKind::kFloat:
      case minera::AttributeKind::kDate:
        // from_attribute reads these as text only when they do not parse.
        return std::nullopt;
      default: break;
    }
    cells.emplace_back(cell.value);
  }
  // Each distinct text's first row and count, the texts then sorted: the
  // stable sort's runs, without sorting every row (round ME: the sort of
  // BPIC 2017's 771k case ids took 0.45 s of its open).
  struct Run {
    std::size_t first = 0, count = 0;
  };
  std::unordered_map<std::string_view, Run> runs;
  runs.reserve(cells.size() / 8 + 16);
  for (std::size_t row = 0; row < cells.size(); ++row) {
    auto& run = runs.try_emplace(cells[row], Run{row, 0}).first->second;
    ++run.count;
  }
  std::vector<std::pair<std::string_view, Run>> sorted(runs.begin(), runs.end());
  std::sort(sorted.begin(), sorted.end(), [](const auto& a, const auto& b) { return a.first < b.first; });
  std::vector<std::vector<std::size_t>> groups;
  groups.reserve(sorted.size());
  for (const auto& [text, run] : sorted) {
    (void)text;
    std::vector<std::size_t> rows;
    rows.reserve(run.count);
    for (std::size_t k = 0; k < run.count && run.first + k < table.rows.size(); ++k) rows.push_back(run.first + k);
    groups.push_back(std::move(rows));
  }
  return groups;
}

}  // namespace frame_case_groups_detail

// pm4py's Declare on an XES upload's pandas frame meets the cases as
// np.unique(case column, return_index=True, return_counts=True) lists them
// (round HR, observed black-box on pm4py 2.7.22 / numpy 2.4.6): the unique
// values in sorted order, each case the frame's rows from the value's first
// row on, as many as the value has rows. A column of numbers alone (int64 or
// float64) sorts as numbers, every NaN last and one value (equal_nan); any
// other column is an object array: numpy's stable object argsort with
// Python's comparisons (the first that raises is the TypeError; dates beside
// other values are datetime.datetime objects), equal neighbours by Python's
// == (no NaN equals). frame_case_np_unique gives the table with those slices
// in that order under surrogate case ids; nullopt when the table lacks the
// column.
namespace frame_case_groups_detail {
// The groups through each cell's Python scalar (any column).
inline std::vector<std::vector<std::size_t>> np_unique_scalar_groups(const minera::EventTable& table,
                                                                     std::size_t at, const std::string& case_key) {
  using minera::python::Scalar;
  auto records = frame_case_groups_detail::column_records(table, at, case_key);
  minera::detail::pandas_frame_records(records);
  std::vector<Scalar> cases;
  cases.reserve(records.size());
  bool numbers = true, bools = true, dates = false, any_date = false;
  for (const auto& record : records) {
    cases.push_back(minera::python::from_attribute(record[0]));
    // A gap is pandas' NaN (a float64 column's or an object column's).
    if (minera::python::is_missing(cases.back())) cases.back() = minera::python::real(std::nan(""));
    const auto& value = cases.back();
    numbers = numbers && (value.kind == Scalar::Kind::kInt || value.kind == Scalar::Kind::kFloat);
    bools = bools && value.kind == Scalar::Kind::kBool;
    any_date = any_date || value.kind == Scalar::Kind::kDate;
  }
  dates = any_date;
  for (const auto& value : cases) dates = dates && value.kind == Scalar::Kind::kDate;
  // read_xes' dates beside gaps form a datetime64 column (round HT): numpy
  // gets its object array of Timestamps and NaT, and NaT is neither less
  // than nor equal to anything (no TypeError, each NaT a value of its own).
  bool date_gaps = any_date && !dates;
  for (const auto& value : cases)
    date_gaps = date_gaps && (value.kind == Scalar::Kind::kDate || minera::python::is_missing(value));
  std::vector<std::size_t> order;
  // A column of NaN alone is float64 too: one value (round HT).
  const bool numeric = numbers || bools;
  if (date_gaps) {
    order = minera::detail::numpy_object_stable_argsort(cases.size(), [&](std::size_t a, std::size_t b) {
      if (minera::python::is_missing(cases[a]) || minera::python::is_missing(cases[b])) return 0;
      return minera::python::compare(cases[a], cases[b]);
    });
  } else if (numeric) {
    order.resize(cases.size());
    for (std::size_t i = 0; i < order.size(); ++i) order[i] = i;
    std::stable_sort(order.begin(), order.end(), [&](std::size_t a, std::size_t b) {
      const bool na = minera::python::is_missing(cases[a]), nb = minera::python::is_missing(cases[b]);
      if (na || nb) return !na && nb;
      return minera::python::compare(cases[a], cases[b]) < 0;
    });
  } else {
    try {
      order = minera::detail::numpy_object_stable_argsort(cases.size(), [&](std::size_t a, std::size_t b) {
        return minera::python::compare(cases[a], cases[b]);
      });
    } catch (const minera::python::TypeError& error) {
      std::string message = error.what();
      if (any_date && !dates) message = frame_case_groups_detail::datetime_message(message);
      throw std::invalid_argument("TypeError: " + message);
    }
  }
  const auto same = [&](const Scalar& a, const Scalar& b) {
    const bool na = minera::python::is_missing(a), nb = minera::python::is_missing(b);
    if (numeric && na && nb) return true;
    if (na || nb) return false;
    return minera::python::equal(a, b);
  };
  std::vector<std::vector<std::size_t>> groups;
  for (std::size_t i = 0; i < order.size();) {
    std::size_t j = i + 1;
    while (j < order.size() && same(cases[order[j - 1]], cases[order[j]])) ++j;
    const auto first = order[i];
    std::vector<std::size_t> rows;
    for (std::size_t k = 0; k < j - i && first + k < table.rows.size(); ++k) rows.push_back(first + k);
    groups.push_back(std::move(rows));
    i = j;
  }
  return groups;
}
}  // namespace frame_case_groups_detail

// The groups (row indexes, each the slice from its value's first row) in
// np.unique's order; nullopt when the table lacks the column.
inline std::optional<std::vector<std::vector<std::size_t>>> frame_case_np_unique_groups(
    const minera::EventTable& table, const std::string& case_key) {
  const auto column = std::find(table.columns.begin(), table.columns.end(), case_key);
  if (column == table.columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(column - table.columns.begin());
  if (auto text = frame_case_groups_detail::np_unique_text_groups(table, at)) return text;
  return frame_case_groups_detail::np_unique_scalar_groups(table, at, case_key);
}

inline std::optional<minera::EventTable> frame_case_np_unique(const minera::EventTable& table,
                                                              const std::string& case_key) {
  const auto groups = frame_case_np_unique_groups(table, case_key);
  if (!groups) return std::nullopt;
  const auto at = static_cast<std::size_t>(std::find(table.columns.begin(), table.columns.end(), case_key) -
                                           table.columns.begin());
  return frame_case_groups_detail::regroup_rows(table, at, case_key, *groups);
}

// pm4py's project_on_event_attribute on a pandas frame first runs
// check_pandas_dataframe_columns without keys (round HU, observed
// black-box): at least three columns, two of them text and one a date, the
// columns of an XES upload's frame typed as read_xes types them.
inline void frame_default_columns_check(const minera::EventTable& table) {
  std::optional<minera::EventTable> storage;
  const auto& present = minera::detail::xes_frame_present_columns(table, storage);
  if (!present.dtypes.empty()) {
    minera::check_dataframe_columns(present, {});
    return;
  }
  minera::EventTable typed = present;
  std::vector<std::string> dtypes;
  for (std::size_t column = 0; column < present.columns.size(); ++column) {
    const auto scanned = minera::detail::xes_frame_dtype(present, column, true);
    if (!scanned) {
      dtypes.clear();
      break;
    }
    const auto dtype = *scanned;
    using D = minera::detail::XesFrameDtype;
    switch (dtype) {
      case D::kDatetime: dtypes.emplace_back("datetime64[us, UTC]"); break;
      case D::kString: dtypes.emplace_back("str"); break;
      case D::kInt: dtypes.emplace_back("int64"); break;
      case D::kFloat:
      case D::kNaNFloat: dtypes.emplace_back("float64"); break;
      case D::kBool: dtypes.emplace_back("bool"); break;
      case D::kObject:
      case D::kNoneObject: dtypes.emplace_back("object"); break;
    }
  }
  typed.dtypes = std::move(dtypes);
  minera::check_dataframe_columns(typed, {});
}

// Round HU: the case column as the activity key; np.unique's slices under
// surrogate case ids, the case column's own cells kept as `activity_copy`
// (appended), which keys the activities.
inline std::optional<minera::EventTable> frame_case_np_unique_keyed(const minera::EventTable& table,
                                                                    const std::string& case_key,
                                                                    const std::string& activity_copy) {
  const auto groups = frame_case_np_unique_groups(table, case_key);
  if (!groups) return std::nullopt;
  const auto at = static_cast<std::size_t>(std::find(table.columns.begin(), table.columns.end(), case_key) -
                                           table.columns.begin());
  minera::EventTable copied = table;
  copied.columns.push_back(activity_copy);
  if (!copied.dtypes.empty()) copied.dtypes.push_back(at < table.dtypes.size() ? table.dtypes[at] : std::string());
  if (!copied.categorical_dtypes.empty())
    copied.categorical_dtypes.push_back(at < table.categorical_dtypes.size() ? table.categorical_dtypes[at]
                                                                             : std::nullopt);
  for (auto& row : copied.rows) {
    std::optional<minera::EventAttribute> cell;
    if (at < row.size() && row[at]) {
      cell = row[at].read();
      cell->key = activity_copy;
      cell->first_class_role = {};
      cell->first_class_source_key.clear();
    }
    row.resize(copied.columns.size() - 1);
    row.push_back(std::move(cell));
  }
  return frame_case_groups_detail::regroup_rows(copied, at, case_key, *groups);
}

inline std::optional<minera::EventTable> frame_case_regrouped(const minera::EventTable& table,
                                                              const std::string& case_key, bool polars) {
  const auto column = std::find(table.columns.begin(), table.columns.end(), case_key);
  if (column == table.columns.end()) return std::nullopt;
  const auto at = static_cast<std::size_t>(column - table.columns.begin());
  auto records = frame_case_groups_detail::column_records(table, at, case_key);
  minera::detail::pandas_frame_records(records);
  if (polars) minera::detail::polars_copy_records(records);
  std::vector<std::vector<std::size_t>> groups;
  if (polars) {
    std::map<std::string, std::size_t> group_of;
    for (std::size_t row = 0; row < records.size(); ++row) {
      const auto value = minera::python::from_attribute(records[row][0]);
      const auto identity = minera::python::is_missing(value) ? std::string("null") : minera::python::identity(value);
      const auto [found, added] = group_of.emplace(identity, groups.size());
      if (added) groups.emplace_back();
      groups[found->second].push_back(row);
    }
  } else {
    std::vector<std::vector<minera::python::Scalar>> keys;
    keys.reserve(records.size());
    bool any_date_object = false;
    for (const auto& record : records) {
      keys.push_back({minera::python::from_attribute(record[0])});
      any_date_object = any_date_object || keys.back().front().kind == minera::python::Scalar::Kind::kDate;
    }
    std::vector<minera::python::Group> grouped;
    try {
      grouped = minera::python::groupby(keys);
    } catch (const minera::python::TypeError& error) {
      // A date beside other values sits in an object column: datetime.datetime.
      std::string message = error.what();
      if (any_date_object) message = frame_case_groups_detail::datetime_message(message);
      throw std::invalid_argument("TypeError: " + message);
    }
    for (auto& group : grouped) groups.push_back(std::move(group.rows));
  }
  return frame_case_groups_detail::regroup_rows(table, at, case_key, groups);
}
