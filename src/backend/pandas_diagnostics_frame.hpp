#pragma once

// pm4py's get_diagnostics_dataframe of the log skeleton and Declare
// conformance (round HR, observed black-box on pm4py 2.7.22): the input is
// converted to an EventLog (a log stays as it is; a stream or frame is
// grouped by each record's value under the case id key, in order of first
// appearance, a trace's attributes being the first record's `case:` keys
// without the prefix and concept:name the grouping value when no
// case:concept:name was there), then for each trace in order its
// attributes[case_id_key] (KeyError when absent) and results[index]
// (IndexError when the results run out; extra results are ignored), and the
// rows become a pandas DataFrame whose case_id column takes pandas' dtype:
// all bools bool, ints int64, ints beside floats float64, dates of one
// offset datetime64 (a NaN there NaT), anything else object.

#include <algorithm>
#include <cmath>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "minera/dataframe_columns.hpp"
#include "minera/event_data.hpp"
#include "minera/event_log.hpp"
#include "python_scalar.hpp"

namespace minera::detail {

[[noreturn]] inline void diagnostics_key_error(const std::string& key) {
  throw std::invalid_argument("KeyError: '" + key + "'");
}

[[noreturn]] inline void diagnostics_index_error() {
  throw std::invalid_argument("IndexError: list index out of range");
}

inline EventAttribute diagnostics_nan_cell() {
  EventAttribute cell{"case_id", "NaN", AttributeKind::kFloat};
  cell.typed_value = std::nan("");
  return cell;
}

// A cell as the DataFrame holds it: a missing one is NaN.
inline EventAttribute diagnostics_present_cell(const EventAttribute& cell) {
  if (cell.is_null) return diagnostics_nan_cell();
  return cell;
}

// pandas' dtype of the case_id column over `cells` (in place): a float64
// column holds its ints as floats, a datetime64 column a NaN as NaT.
inline void pandas_diagnostics_case_column(std::vector<EventAttribute>& cells) {
  bool any_bool = false, any_int = false, any_float = false, any_nan = false, any_text = false, any_date = false,
       any_other = false;
  std::optional<std::int32_t> offset;
  bool one_offset = true;
  std::vector<python::Scalar> values;
  values.reserve(cells.size());
  for (const auto& cell : cells) {
    auto value = python::from_attribute(cell);
    switch (value.kind) {
      case python::Scalar::Kind::kBool: any_bool = true; break;
      case python::Scalar::Kind::kInt: any_int = true; break;
      case python::Scalar::Kind::kFloat: (std::isnan(value.real) ? any_nan : any_float) = true; break;
      case python::Scalar::Kind::kText: any_text = true; break;
      case python::Scalar::Kind::kDate:
        any_date = true;
        if (!value.date.timezone_aware) one_offset = false;
        else if (!offset) offset = value.date.offset_minutes;
        else if (*offset != value.date.offset_minutes) one_offset = false;
        break;
      default: any_other = true; break;
    }
    values.push_back(std::move(value));
  }
  const bool numbers_only = (any_int || any_float || any_nan) && !any_bool && !any_text && !any_date && !any_other;
  if (numbers_only && (any_float || any_nan) && any_int) {
    for (std::size_t i = 0; i < cells.size(); ++i) {
      if (values[i].kind != python::Scalar::Kind::kInt) continue;
      double real = 0.0;
      try {
        real = std::stod((values[i].negative ? "-" : "") + values[i].digits);
      } catch (const std::exception&) {
        continue;
      }
      EventAttribute cell{cells[i].key, python::float_repr(real), AttributeKind::kFloat};
      cell.typed_value = real;
      cell.first_class_role = cells[i].first_class_role;
      cell.first_class_state = cells[i].first_class_state;
      cell.first_class_source_key = cells[i].first_class_source_key;
      cells[i] = std::move(cell);
    }
    return;
  }
  if (any_date && any_nan && one_offset && !any_bool && !any_int && !any_float && !any_text && !any_other) {
    for (std::size_t i = 0; i < cells.size(); ++i) {
      if (values[i].kind != python::Scalar::Kind::kFloat) continue;
      EventAttribute cell{cells[i].key, "", AttributeKind::kDate};
      cell.is_null = true;
      cell.first_class_role = cells[i].first_class_role;
      cell.first_class_state = cells[i].first_class_state;
      cell.first_class_source_key = cells[i].first_class_source_key;
      cells[i] = std::move(cell);
    }
  }
}

// The case ids of an EventLog: each trace's attributes[key]. A CSV log is
// convert_to_event_log of format_dataframe's frame (its `case:` columns as
// typed trace attributes without the prefix, a gap NaN, concept:name the
// case id as text); an XES log holds read_xes' trace attributes.
inline std::vector<EventAttribute> diagnostics_log_case_ids(const EventLog& log, const std::string& key,
                                                             std::size_t results) {
  const bool csv = log.dataframe_columns && log.dataframe_columns->csv_text;
  std::optional<EventLog> frame;
  if (csv) frame = dataframe_frame_event_log(log);
  const auto& traces = frame ? frame->traces : log.traces;
  const auto strip = [&](const std::string& name) -> std::string {
    if (csv && name.rfind("case:", 0) == 0) return name.substr(5);
    return name;
  };
  std::vector<EventAttribute> out;
  out.reserve(traces.size());
  for (std::size_t index = 0; index < traces.size(); ++index) {
    const auto& trace = traces[index];
    std::optional<EventAttribute> found;
    if (csv && key == "concept:name") {
      if (trace.has_case_id() && trace.case_id_state != FirstClassAttributeState::kNull)
        found = EventAttribute{"case_id", trace.case_id, AttributeKind::kString};
    } else {
      if (!csv && trace.case_id_attribute && trace.case_id_attribute->key == key)
        found = *trace.case_id_attribute;
      if (!found)
        for (const auto& attribute : trace.attributes)
          if (strip(attribute.key) == key) {
            found = attribute;
            break;
          }
      // A log built from flat data carries its case id as the trace's
      // concept:name.
      if (!found && !csv && key == "concept:name" && trace.case_id_attribute &&
          trace.case_id_attribute->key == "case:concept:name")
        found = *trace.case_id_attribute;
      if (!found && !csv && key == "concept:name" && trace.has_case_id() &&
          trace.case_id_state != FirstClassAttributeState::kNull && !trace.case_id_attribute)
        found = EventAttribute{"case_id", trace.case_id, AttributeKind::kString};
    }
    if (!found) diagnostics_key_error(key);
    if (index >= results) diagnostics_index_error();
    out.push_back(diagnostics_present_cell(*found));
  }
  return out;
}

// The case ids of stream records (a frame's rows in order, every column a
// key of each record): to_event_log's grouping by record[glue], then each
// trace's attributes[key].
inline std::vector<EventAttribute> diagnostics_record_case_ids(
    const std::vector<std::vector<EventAttribute>>& records, const std::string& glue_key, const std::string& key,
    std::size_t results, const std::vector<std::string>* identities = nullptr) {
  struct Group {
    std::map<std::string, EventAttribute> attributes;
  };
  std::vector<Group> groups;
  std::map<std::string, std::size_t> group_of;
  for (const auto& record : records) {
    const EventAttribute* glue = nullptr;
    for (const auto& field : record)
      if (field.key == glue_key) {
        glue = &field;
        break;
      }
    if (!glue) diagnostics_key_error(glue_key);
    const auto value = diagnostics_present_cell(*glue);
    const auto row = static_cast<std::size_t>(&record - records.data());
    const auto identity = identities && row < identities->size() && !(*identities)[row].empty()
                              ? (*identities)[row]
                              : python::identity(python::from_attribute(value));
    if (group_of.contains(identity)) continue;
    group_of.emplace(identity, groups.size());
    Group group;
    for (const auto& field : record)
      if (field.key.rfind("case:", 0) == 0) group.attributes.try_emplace(field.key.substr(5), diagnostics_present_cell(field));
    group.attributes.try_emplace("concept:name", value);
    groups.push_back(std::move(group));
  }
  std::vector<EventAttribute> out;
  out.reserve(groups.size());
  for (std::size_t index = 0; index < groups.size(); ++index) {
    const auto found = groups[index].attributes.find(key);
    if (found == groups[index].attributes.end()) diagnostics_key_error(key);
    if (index >= results) diagnostics_index_error();
    out.push_back(found->second);
  }
  return out;
}

inline std::vector<std::vector<EventAttribute>> diagnostics_records(const EventStream& stream) {
  std::vector<std::vector<EventAttribute>> records;
  records.reserve(stream.events.size());
  // A stream record holds only the keys its event had: a null field (an
  // XES trace without the attribute) is no key.
  for (const auto& event : stream.events) {
    auto& record = records.emplace_back();
    for (const auto& field : event.fields)
      if (!field.is_null) record.push_back(field);
  }
  return records;
}

inline std::vector<std::vector<EventAttribute>> diagnostics_records(const std::vector<std::string>& columns,
                                                                    const std::vector<EventTable::Row>& rows) {
  std::vector<std::vector<EventAttribute>> records;
  records.reserve(rows.size());
  for (const auto& row : rows) {
    auto& record = records.emplace_back();
    for (std::size_t i = 0; i < columns.size(); ++i) {
      if (i < row.size() && row[i]) {
        auto cell = *row[i];
        cell.key = columns[i];
        record.push_back(std::move(cell));
      } else {
        auto cell = diagnostics_nan_cell();
        cell.key = columns[i];
        record.push_back(std::move(cell));
      }
    }
  }
  return records;
}

// The cells of a pandas frame as its columns hold them: a column of numbers
// with a float or a gap (no bool) is float64, its ints floats (read_xes'
// frame; a CSV frame is typed already).
inline void pandas_frame_records(std::vector<std::vector<EventAttribute>>& records) {
  if (records.empty()) return;
  const auto width = records.front().size();
  for (std::size_t column = 0; column < width; ++column) {
    bool any_int = false, any_real = false, other = false;
    for (const auto& record : records) {
      if (column >= record.size()) return;
      const auto value = python::from_attribute(record[column]);
      if (value.kind == python::Scalar::Kind::kInt) any_int = true;
      else if (value.kind == python::Scalar::Kind::kFloat || python::is_missing(value)) any_real = true;
      else other = true;
    }
    if (!any_int || !any_real || other) continue;
    std::vector<EventAttribute> cells;
    for (const auto& record : records) {
      auto cell = record[column];
      if (python::is_missing(python::from_attribute(cell))) {
        auto key = cell.key;
        cell = diagnostics_nan_cell();
        cell.key = std::move(key);
      }
      cells.push_back(std::move(cell));
    }
    pandas_diagnostics_case_column(cells);
    for (std::size_t row = 0; row < records.size(); ++row) records[row][column] = std::move(cells[row]);
  }
}

// The NaN objects of a pandas frame's case column as to_dict("records")
// hands them out (round HR, observed black-box): a float64 column boxes a
// new float per row, so each NaN row is a case of its own; an object column
// holds one shared NaN for the rows read_xes filled (a trace without the
// attribute) and one object per trace for a NaN value the trace held (its
// rows adjacent in the frame). Empty for the other rows, which group by
// value; `absent` marks the rows whose cell the table lacks.
inline std::vector<std::string> pandas_nan_identities(const std::vector<std::vector<EventAttribute>>& records,
                                                      const std::vector<std::string>& columns,
                                                      const std::string& glue_key, const std::vector<bool>& absent) {
  std::vector<std::string> out(records.size());
  const auto found = std::find(columns.begin(), columns.end(), glue_key);
  if (found == columns.end()) return out;
  const auto at = static_cast<std::size_t>(found - columns.begin());
  // A gap beside numbers alone makes the column float64 (NaN).
  bool float64 = true, any_float = false, any_number = false;
  for (std::size_t row = 0; row < records.size(); ++row) {
    if (at >= records[row].size()) return out;
    const auto value = python::from_attribute(records[row][at]);
    const bool gap = (row < absent.size() && absent[row]) || python::is_missing(value);
    if (gap || value.kind == python::Scalar::Kind::kFloat) any_float = true;
    if (!gap && (value.kind == python::Scalar::Kind::kFloat || value.kind == python::Scalar::Kind::kInt)) any_number = true;
    else if (!gap) float64 = false;
  }
  float64 = float64 && any_float && any_number;
  std::size_t run = 0;
  for (std::size_t row = 0; row < records.size(); ++row) {
    const auto value = python::from_attribute(records[row][at]);
    const bool missing = row < absent.size() && absent[row];
    const bool nan = missing || (value.kind == python::Scalar::Kind::kFloat && std::isnan(value.real));
    if (float64 && nan) out[row] = "nan#" + std::to_string(row);
    else if (missing) out[row] = "nan-absent";
    else if (nan) {
      if (row == 0 || out[row - 1].rfind("nan-held#", 0) != 0) run = row;
      out[row] = "nan-held#" + std::to_string(run);
    }
  }
  return out;
}

// The cells of a frame's Polars copy (round HR, the copy the reference's
// lazyframe shape holds): a column of numbers keeps them (ints beside floats
// or gaps as floats), bools or ints without a gap stay, dates of one offset
// stay, and any other column (pandas' object or text) holds str() of each
// value. `records` hold every column at the same position.
inline void polars_copy_records(std::vector<std::vector<EventAttribute>>& records) {
  if (records.empty()) return;
  const auto width = records.front().size();
  for (std::size_t column = 0; column < width; ++column) {
    bool any_bool = false, any_int = false, any_float = false, any_nan = false, any_text = false, any_date = false,
         any_other = false, one_offset = true;
    std::optional<std::int32_t> offset;
    for (const auto& record : records) {
      if (column >= record.size()) return;
      const auto value = python::from_attribute(record[column]);
      switch (value.kind) {
        case python::Scalar::Kind::kBool: any_bool = true; break;
        case python::Scalar::Kind::kInt: any_int = true; break;
        case python::Scalar::Kind::kFloat: (std::isnan(value.real) ? any_nan : any_float) = true; break;
        case python::Scalar::Kind::kText: any_text = true; break;
        case python::Scalar::Kind::kDate:
          any_date = true;
          if (!value.date.timezone_aware) one_offset = false;
          else if (!offset) offset = value.date.offset_minutes;
          else if (*offset != value.date.offset_minutes) one_offset = false;
          break;
        case python::Scalar::Kind::kNone:
        case python::Scalar::Kind::kNA: any_nan = true; break;
      }
    }
    const bool numbers = (any_int || any_float) && !any_bool && !any_text && !any_date && !any_other;
    const bool bools = any_bool && !any_nan && !any_int && !any_float && !any_text && !any_date && !any_other;
    const bool dates = any_date && one_offset && !any_bool && !any_int && !any_float && !any_text && !any_other;
    if (numbers || bools || dates || (!any_bool && !any_int && !any_float && !any_text && !any_date)) continue;
    for (auto& record : records) {
      auto& cell = record[column];
      const auto value = python::from_attribute(cell);
      if (python::is_missing(value)) continue;
      EventAttribute text{cell.key, python::str(value), AttributeKind::kString};
      cell = std::move(text);
    }
  }
}

// The case ids get_diagnostics_dataframe reads from `data` (round HS: shared
// by the log skeleton, Declare and footprints diagnostics): an unset key reads
// each trace's concept:name and groups a flat input by case:concept:name; an
// explicit key does both with itself. A pandas frame's NaN cells follow
// to_dict("records"), the Polars copy's cells its dtypes.
inline std::vector<EventAttribute> diagnostics_view_case_ids(const EventDataView& data, std::size_t results,
                                                             const std::optional<std::string>& case_id_key) {
  const std::string key = case_id_key.value_or("concept:name");
  const std::string glue = case_id_key.value_or("case:concept:name");
  switch (data.kind()) {
    case EventDataKind::kEventLog:
      return diagnostics_log_case_ids(*data.log(), key, results);
    case EventDataKind::kEventStream:
      return diagnostics_record_case_ids(diagnostics_records(*data.stream()), glue, key, results);
    case EventDataKind::kEventTable: {
      const auto& table = *data.table();
      auto records = diagnostics_records(table.columns, table.rows);
      pandas_frame_records(records);
      std::vector<bool> absent(table.rows.size(), false);
      const auto column = std::find(table.columns.begin(), table.columns.end(), glue);
      if (column != table.columns.end()) {
        const auto at = static_cast<std::size_t>(column - table.columns.begin());
        for (std::size_t row = 0; row < table.rows.size(); ++row)
          absent[row] = at >= table.rows[row].size() || !table.rows[row][at] || table.rows[row][at]->is_null;
      }
      const auto identities = pandas_nan_identities(records, table.columns, glue, absent);
      return diagnostics_record_case_ids(records, glue, key, results, &identities);
    }
    case EventDataKind::kLazyEventTable: {
      const auto table = data.lazy_table()->materialize();
      auto records = diagnostics_records(table.columns, table.rows);
      pandas_frame_records(records);
      polars_copy_records(records);
      return diagnostics_record_case_ids(records, glue, key, results);
    }
  }
  throw std::invalid_argument("event data: invalid input kind");
}

}  // namespace minera::detail
