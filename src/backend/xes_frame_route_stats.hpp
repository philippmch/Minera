#pragma once

// The frame statistics routes on an XES upload's frame (round IH, observed
// black-box against pm4py 2.7.22 and pandas 3.0.5): rework (both variants),
// the start and end activities and the variants read read_xes' frame in its
// file order with each column typed as read_xes types it (frame_key_column:
// int64, or float64 beside a gap with ints rounded to the floats they make,
// object for mixes, str for text). The server runs pm4py's column checks
// first where the reference does (check_pandas_dataframe_columns); these
// model what follows them:
//
// - get_rework_cases_per_activity groups the rows by (activity, case) with
//   pandas' sorted groupby (the activity level is sorted first; a column Python cannot order
//   raises its TypeError, an object column's dates named datetime.datetime)
//   and counts per activity the groups of more than one row.
// - the cases variant (no column checks) groups by the case column (gaps
//   dropped, Python-equal ids one case, an unorderable column raising), each
//   case counting its present activity cells and their distinct values.
// - get_start_activities / get_end_activities take each case's first and
//   last activity in frame order (groupby(sort=False): no sort, no error)
//   and count them by value.
// - get_variants reads np.unique(case column, return_index, return_counts):
//   numpy's stable object argsort (its first failed comparison raises), then
//   each distinct case's rows as the slice from its first row on, as many as
//   it has rows, in frame order (frame_slice_cases' model on typed ids).
// - the chaotic activities read the same slices as their traces.
// - service time groups the rows by the activity column with pandas' sorted
//   groupby.
//
// Labels are str() of the typed cells ('True', '7.0', a date's pandas text).

#include "frame_cells.hpp"
#include "frame_key_column.hpp"
#include "frame_times.hpp"
#include "numpy_object_sort.hpp"
#include "python_scalar.hpp"

#include <cstddef>
#include <algorithm>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace minera::detail {

// An upload read through read_xes (its frame keeps the typed XES cells).
inline bool xes_upload_frame(const EventLog& log) {
  return log.dataframe_columns && !log.dataframe_columns->csv_text;
}

struct XesFrameRouteColumn {
  std::vector<python::Scalar> cells;  // per frame row; a gap is None
  // Per row: the gap is a valueless key's None that an object column keeps
  // as None (it orders and groups as None); any other gap is NaN (NaT).
  std::vector<bool> none_object;
  FrameKeyDtype dtype = FrameKeyDtype::kObject;
};

// Whether the row's cell of `key` is a valueless XES attribute (None).
inline bool xes_frame_route_valueless(const FrameRow& row, const std::string& key) {
  const auto null_scalar = [](const EventAttribute& attribute) {
    return attribute.is_null && attribute.container == AttributeContainerKind::kScalar;
  };
  if (key == "concept:name" || key == "time:timestamp" || key == "org:resource" || key == "lifecycle:transition")
    return false;
  if (key.starts_with("case:")) {
    const auto bare = key.substr(5);
    if (!row.event.case_row_attributes.empty()) {
      for (const auto& attribute : row.event.case_row_attributes)
        if (attribute.key == bare) return null_scalar(attribute);
      return false;
    }
    for (const auto& attribute : row.trace.attributes)
      if (attribute.key == bare) return null_scalar(attribute);
    return false;
  }
  for (const auto& attribute : row.event.attributes)
    if (attribute.key == key) return null_scalar(attribute);
  return false;
}

// The column `key` of the frame (frame_rows' order), typed as read_xes types
// it: a valueless key stops pandas' int range check (frame_key_column).
inline XesFrameRouteColumn xes_frame_route_column(const frame_times::Frame& frame, const std::string& key) {
  XesFrameRouteColumn result;
  std::vector<python::Scalar> raw;
  for (const auto& row : frame_rows(frame.log())) {
    if (key == "case:concept:name") {
      // The trace's own attribute (a null one is a valueless key); an
      // unnamed trace's cell is a plain gap (rounds IG, b74013).
      const auto& trace = row.trace;
      if (trace.case_id_attribute) raw.push_back(frame_key_cell(&*trace.case_id_attribute, ""));
      else if (trace.case_id_state == FirstClassAttributeState::kMissing && trace.case_id.empty()) raw.push_back(python::none());
      else raw.push_back(python::text(trace.case_id));
      continue;
    }
    auto cell = frame.cell(row.trace, row.event, key);
    if (cell) raw.push_back(std::move(*cell));
    else raw.push_back(xes_frame_route_valueless(row, key) ? frame_key_valueless() : python::none());
  }
  auto column = frame_key_column(std::move(raw));
  result.dtype = column.dtype;
  result.none_object.assign(column.cells.size(), false);
  for (std::size_t row = 0; row < column.cells.size(); ++row) {
    auto& cell = column.cells[row];
    if (frame_key_missing(cell)) {
      result.none_object[row] = frame_key_is_valueless(cell) && column.dtype == FrameKeyDtype::kObject;
      cell = python::none();
      continue;
    }
    cell = frame_key_object(cell, column.dtype);
  }
  result.cells = std::move(column.cells);
  return result;
}

// Python's TypeError as the frame words it: read_xes' object columns hold
// their dates as datetime.datetime.
[[noreturn]] inline void xes_frame_route_type_error(std::string message) {
  for (std::size_t at; (at = message.find("'Timestamp'")) != std::string::npos;)
    message.replace(at, 11, "'datetime.datetime'");
  throw std::invalid_argument("TypeError: " + message);
}

inline std::vector<python::Group> xes_frame_route_groupby(const std::vector<std::vector<python::Scalar>>& keys) {
  try {
    return python::groupby(keys);
  } catch (const python::TypeError& error) {
    xes_frame_route_type_error(error.what());
  }
}

// Python-distinct objects named by str(), in the order met: objects that
// print alike but differ (str '2' beside int 2) stay apart, the later one
// taking a trailing U+001F per earlier copy (round KE; dropped when written,
// printed_activity_label), so the JSON holds each key as pm4py's dict does.
struct XesApartNames {
  std::map<std::string, std::string> of;
  std::map<std::string, std::size_t> printed;
  const std::string& operator()(const python::Scalar& object) {
    auto id = python::identity(object);
    auto it = of.find(id);
    if (it == of.end()) {
      auto shown = python::str(object);
      const auto copies = printed[shown]++;
      it = of.emplace(std::move(id), std::move(shown) + std::string(copies, '\x1f')).first;
    }
    return it->second;
  }
};

// get_rework_cases_per_activity after its checks: activity -> cases holding
// it more than once.
inline std::map<std::string, std::uint64_t> xes_frame_rework_activities(const frame_times::Frame& frame,
                                                                       const std::string& case_key,
                                                                       const std::string& activity_key) {
  const auto cases = xes_frame_route_column(frame, case_key);
  const auto activities = xes_frame_route_column(frame, activity_key);
  std::vector<std::vector<python::Scalar>> keys;
  for (std::size_t row = 0; row < cases.cells.size(); ++row) keys.push_back({activities.cells[row], cases.cells[row]});
  // Round JD (observed black-box): pm4py keeps the rows after the first of
  // each (activity, case) group (cumcount > 0) and groups those again, so an
  // activity is named by its first such row (False after a 0 first seen).
  std::vector<bool> repeated(keys.size(), false);
  for (const auto& group : xes_frame_route_groupby(keys)) {
    auto rows = group.rows;
    std::sort(rows.begin(), rows.end());
    for (std::size_t at = 1; at < rows.size(); ++at) repeated[rows[at]] = true;
  }
  std::vector<std::vector<python::Scalar>> kept;
  for (std::size_t row = 0; row < keys.size(); ++row)
    if (repeated[row]) kept.push_back(keys[row]);
  std::map<std::string, std::uint64_t> result;
  XesApartNames name;
  for (const auto& group : xes_frame_route_groupby(kept)) ++result[name(group.labels[0])];
  return result;
}

struct XesFrameReworkCase {
  std::uint64_t number_activities = 0;
  std::uint64_t rework = 0;
};

// The rework cases statistic: per case (str() of its id), its present
// activity cells and how many repeat a value. `groups_seen` tells whether
// any case had a row (the reference names case:concept:name afterwards).
inline std::map<std::string, XesFrameReworkCase> xes_frame_rework_cases(const frame_times::Frame& frame,
                                                                       const std::string& case_key,
                                                                       const std::string& activity_key) {
  const auto cases = xes_frame_route_column(frame, case_key);
  const auto activities = xes_frame_route_column(frame, activity_key);
  std::vector<std::vector<python::Scalar>> keys;
  for (const auto& cell : cases.cells) keys.push_back({cell});
  std::map<std::string, XesFrameReworkCase> result;
  XesApartNames name;
  for (const auto& group : xes_frame_route_groupby(keys)) {
    XesFrameReworkCase stats;
    std::set<std::string> distinct;
    for (const auto row : group.rows) {
      const auto& cell = activities.cells[row];
      if (frame_key_missing(cell)) continue;
      ++stats.number_activities;
      distinct.insert(python::identity(cell));
    }
    stats.rework = stats.number_activities - distinct.size();
    result[name(group.labels.front())] = stats;
  }
  return result;
}

struct XesFrameBoundary {
  std::map<std::string, std::uint64_t> starts, ends;
  std::vector<std::string> start_order, end_order;
};

// get_start_activities / get_end_activities after their checks.
inline XesFrameBoundary xes_frame_boundary(const frame_times::Frame& frame, const std::string& case_key,
                                           const std::string& activity_key, bool starts, bool ends) {
  const auto cases = xes_frame_route_column(frame, case_key);
  const auto activities = xes_frame_route_column(frame, activity_key);
  struct Case {
    std::optional<std::size_t> first, last;
  };
  std::vector<Case> order;
  std::map<std::string, std::size_t> slot;
  for (std::size_t row = 0; row < cases.cells.size(); ++row) {
    if (frame_key_missing(cases.cells[row])) continue;
    const auto [it, added] = slot.try_emplace(python::identity(cases.cells[row]), order.size());
    if (added) order.emplace_back();
    if (frame_key_missing(activities.cells[row])) continue;
    auto& entry = order[it->second];
    if (!entry.first) entry.first = row;
    entry.last = row;
  }
  XesFrameBoundary result;
  // value_counts: Python-equal values are one entry, named by the first met;
  // values printed alike but unequal stay two entries (round KE).
  const auto count = [&](std::map<std::string, std::uint64_t>& counts, std::vector<std::string>& names,
                         XesApartNames& labels, std::size_t row) {
    const auto& label = labels(activities.cells[row]);
    if (counts[label]++ == 0) names.push_back(label);
  };
  XesApartNames start_labels, end_labels;
  for (const auto& entry : order) {
    if (starts && entry.first) count(result.starts, result.start_order, start_labels, *entry.first);
    if (ends && entry.last) count(result.ends, result.end_order, end_labels, *entry.last);
  }
  return result;
}

// np.unique(case column, return_index=True, return_counts=True) over the
// frame's rows, per distinct case (sorted) its first row and its row count;
// pm4py reads each case as the slice of that many rows from its first one.
// A numeric or date column sorts its gaps (NaN, NaT) last and counts them as
// one value; an object column goes through numpy's stable object argsort (a
// NaN beside a number compares neither less nor greater, a pair Python
// cannot order raises: a valueless None, a NaN beside text) and each NaN is
// a value of its own.
inline std::vector<std::pair<std::size_t, std::size_t>> xes_frame_case_slices(const XesFrameRouteColumn& column) {
  const auto& cells = column.cells;
  const bool object = column.dtype == FrameKeyDtype::kObject || column.dtype == FrameKeyDtype::kStr;
  const auto nan_cell = [&](std::size_t row) { return frame_key_missing(cells[row]) && !column.none_object[row]; };
  const auto value = [&](std::size_t row) {
    return nan_cell(row) ? python::real(std::numeric_limits<double>::quiet_NaN()) : cells[row];
  };
  std::vector<std::size_t> perm;
  if (object) {
    try {
      perm = numpy_object_stable_argsort(cells.size(), [&](std::size_t a, std::size_t b) {
        const auto x = value(a), y = value(b);
        if ((nan_cell(a) || nan_cell(b)) && python::is_number(x) && python::is_number(y)) return 0;
        return python::compare(x, y);
      });
    } catch (const python::TypeError& error) {
      xes_frame_route_type_error(error.what());
    }
  } else {
    perm.resize(cells.size());
    for (std::size_t i = 0; i < perm.size(); ++i) perm[i] = i;
    std::stable_sort(perm.begin(), perm.end(), [&](std::size_t a, std::size_t b) {
      if (nan_cell(a) || nan_cell(b)) return !nan_cell(a) && nan_cell(b);
      return python::compare(cells[a], cells[b]) < 0;
    });
  }
  const auto same = [&](std::size_t a, std::size_t b) {
    if (nan_cell(a) || nan_cell(b)) return !object && nan_cell(a) && nan_cell(b);
    if (column.none_object[a] || column.none_object[b]) return column.none_object[a] && column.none_object[b];
    return python::equal(cells[a], cells[b]);
  };
  std::vector<std::pair<std::size_t, std::size_t>> slices;
  for (std::size_t at = 0; at < perm.size();) {
    std::size_t end = at + 1;
    while (end < perm.size() && same(perm[at], perm[end])) ++end;
    slices.emplace_back(perm[at], end - at);
    at = end;
  }
  return slices;
}

// get_variants after its checks: each variant (str() of its activities) and
// its count, in the order the slices are met.
inline std::vector<std::pair<std::vector<std::string>, std::uint64_t>> xes_frame_variants(
    const frame_times::Frame& frame, const std::string& case_key, const std::string& activity_key) {
  const auto cases = xes_frame_route_column(frame, case_key);
  const auto activities = xes_frame_route_column(frame, activity_key);
  std::vector<std::pair<std::vector<std::string>, std::uint64_t>> result;
  std::map<std::vector<std::string>, std::size_t> slot;
  for (const auto& [first, count] : xes_frame_case_slices(cases)) {
    std::vector<std::string> identities, labels;
    for (std::size_t row = first; row < first + count && row < activities.cells.size(); ++row) {
      identities.push_back(python::identity(activities.cells[row]));
      labels.push_back(python::str(activities.cells[row]));
    }
    const auto [it, added] = slot.try_emplace(std::move(identities), result.size());
    if (added) result.emplace_back(std::move(labels), 0);
    ++result[it->second].second;
  }
  return result;
}

}  // namespace minera::detail
