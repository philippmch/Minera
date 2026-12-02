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

#include "frame_key_column.hpp"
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

// A missing date of a datetime64 column (round HT): pandas' NaT.
inline bool diagnostics_nat(const EventAttribute& cell) { return cell.is_null && cell.kind == AttributeKind::kDate; }

inline EventAttribute diagnostics_nat_cell(const EventAttribute& from) {
  EventAttribute cell{from.key, "", AttributeKind::kDate};
  cell.is_null = true;
  cell.first_class_role = from.first_class_role;
  cell.first_class_state = from.first_class_state;
  cell.first_class_source_key = from.first_class_source_key;
  return cell;
}

// A cell as the DataFrame holds it: a missing one is NaN (NaT stays).
inline EventAttribute diagnostics_present_cell(const EventAttribute& cell) {
  if (diagnostics_nat(cell)) return cell;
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
  bool any_nat = false, any_none = false;
  std::vector<python::Scalar> values;
  values.reserve(cells.size());
  for (const auto& cell : cells) {
    if (diagnostics_nat(cell)) {
      any_nat = true;
      values.push_back(python::real(std::nan("")));
      continue;
    }
    // The Polars copy's None (round HT): pandas makes it NaN beside text
    // or numbers, NaT beside dates, and keeps it in an object column.
    if (cell.is_null) {
      any_none = true;
      values.push_back(python::none());
      continue;
    }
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
  if (any_none) {
    const bool text = any_text && !any_bool && !any_int && !any_float && !any_date && !any_other && !any_nat;
    const bool numbers = (any_int || any_float || any_nan) && !any_bool && !any_text && !any_date && !any_other && !any_nat;
    const bool dates = (any_date || any_nat) && !any_bool && !any_int && !any_float && !any_text && !any_other;
    for (std::size_t i = 0; i < cells.size(); ++i) {
      if (values[i].kind != python::Scalar::Kind::kNone) continue;
      if (dates) cells[i] = diagnostics_nat_cell(cells[i]);
      else if (text || numbers) {
        auto key = cells[i].key;
        cells[i] = diagnostics_nan_cell();
        cells[i].key = std::move(key);
        values[i] = python::real(std::nan(""));
        any_nan = true;
      }
    }
    if (!text && !numbers && !dates) return;
  }
  const bool numbers_only =
      (any_int || any_float || any_nan) && !any_bool && !any_text && !any_date && !any_other && !any_nat;
  // Ints past uint64, or past int64 beside a negative one, stay Python ints
  // of an object column (round IE).
  if (numbers_only && (any_float || any_nan) && any_int && !any_float && frame_key_int_objects(values)) return;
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
  // A frame's datetime64 column hands out NaT (round HT): a column of NaT
  // alone, or beside dates and NaN, is datetime64 too.
  if ((any_nat || (any_date && any_nan && one_offset)) && !any_bool && !any_int && !any_float && !any_text &&
      !any_other) {
    for (std::size_t i = 0; i < cells.size(); ++i)
      if (values[i].kind == python::Scalar::Kind::kFloat && !diagnostics_nat(cells[i]))
        cells[i] = diagnostics_nat_cell(cells[i]);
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
    std::size_t results, const std::vector<std::string>* identities = nullptr, bool keep_null = false) {
  const auto present = [&](const EventAttribute& cell) {
    return keep_null && cell.is_null ? cell : diagnostics_present_cell(cell);
  };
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
    const auto value = present(*glue);
    const auto row = static_cast<std::size_t>(&record - records.data());
    const auto identity = identities && row < identities->size() && !(*identities)[row].empty()
                              ? (*identities)[row]
                              : python::identity(python::from_attribute(value));
    if (group_of.contains(identity)) continue;
    group_of.emplace(identity, groups.size());
    Group group;
    for (const auto& field : record)
      if (field.key.rfind("case:", 0) == 0) group.attributes.try_emplace(field.key.substr(5), present(field));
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
    bool any_int = false, any_real = false, other = false, any_date = false, any_gap = false, not_date = false;
    for (const auto& record : records) {
      if (column >= record.size()) return;
      const auto value = python::from_attribute(record[column]);
      if (value.kind == python::Scalar::Kind::kInt) any_int = true;
      else if (value.kind == python::Scalar::Kind::kFloat || python::is_missing(value)) any_real = true;
      else other = true;
      if (value.kind == python::Scalar::Kind::kDate || diagnostics_nat(record[column])) any_date = true;
      else if (python::is_missing(value)) any_gap = true;
      else not_date = true;
    }
    // read_xes' dates beside gaps form a datetime64 column (round HT,
    // observed black-box): each gap NaT.
    if (any_date && any_gap && !not_date) {
      for (auto& record : records)
        if (!diagnostics_nat(record[column]) && python::is_missing(python::from_attribute(record[column])))
          record[column] = diagnostics_nat_cell(record[column]);
      continue;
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
// hands them out (rounds HR, HT, observed black-box): a float64 column boxes
// a new float per row, so each NaN row is a case of its own; a str column
// (text beside gaps) and a datetime64 column (dates beside gaps, NaT the
// pd.NaT singleton) hold one shared missing object; an object column holds
// one shared NaN for the rows read_xes filled (a trace without the
// attribute) and one object per trace for a NaN value the trace held
// (`record_traces` names each row's trace; without it adjacent rows share
// one). Empty for the other rows, which group by value; `absent` marks the
// rows whose cell the table lacks.
inline std::vector<std::string> pandas_nan_identities(const std::vector<std::vector<EventAttribute>>& records,
                                                      const std::vector<std::string>& columns,
                                                      const std::string& glue_key, const std::vector<bool>& absent,
                                                      const std::vector<std::size_t>* record_traces = nullptr) {
  std::vector<std::string> out(records.size());
  const auto found = std::find(columns.begin(), columns.end(), glue_key);
  if (found == columns.end()) return out;
  const auto at = static_cast<std::size_t>(found - columns.begin());
  bool float64 = true, any_float = false, text_only = true, any_text = false, date_only = true,
       any_date = false;
  for (std::size_t row = 0; row < records.size(); ++row) {
    if (at >= records[row].size()) return out;
    const auto& cell = records[row][at];
    const auto value = python::from_attribute(cell);
    const bool nat = diagnostics_nat(cell);
    const bool gap = (row < absent.size() && absent[row]) || (python::is_missing(value) && !nat);
    const bool nan = value.kind == python::Scalar::Kind::kFloat && std::isnan(value.real);
    if (gap || value.kind == python::Scalar::Kind::kFloat) any_float = true;
    if (!gap && value.kind != python::Scalar::Kind::kFloat && value.kind != python::Scalar::Kind::kInt) float64 = false;
    if (value.kind == python::Scalar::Kind::kText) any_text = true;
    else if (!gap && !nan) text_only = false;
    if (nat || value.kind == python::Scalar::Kind::kDate) any_date = true;
    else if (!gap && !nan) date_only = false;
  }
  // A column of NaN alone is float64 as well (round HT).
  float64 = float64 && any_float;
  const bool shared = (text_only && any_text) || (date_only && any_date);
  std::size_t run = 0;
  for (std::size_t row = 0; row < records.size(); ++row) {
    const auto& cell = records[row][at];
    const auto value = python::from_attribute(cell);
    const bool missing = row < absent.size() && absent[row];
    const bool nan = missing || diagnostics_nat(cell) || python::is_missing(value);
    if (!nan) continue;
    if (float64) out[row] = "nan#" + std::to_string(row);
    else if (missing || shared) out[row] = "nan-absent";
    else if (record_traces && row < record_traces->size()) out[row] = "nan-held#" + std::to_string((*record_traces)[row]);
    else {
      if (row == 0 || out[row - 1].rfind("nan-held#", 0) != 0) run = row;
      out[row] = "nan-held#" + std::to_string(run);
    }
  }
  return out;
}

// The NaN objects of stream records read from an XES log (round HT,
// observed black-box): a trace's NaN value is one object for its events, so
// each trace with one is a case of its own (adjacent records share one when
// `record_traces` is unknown).
inline std::vector<std::string> stream_nan_identities(const std::vector<std::vector<EventAttribute>>& records,
                                                      const std::string& glue_key,
                                                      const std::vector<std::size_t>* record_traces) {
  std::vector<std::string> out(records.size());
  std::size_t run = 0;
  for (std::size_t row = 0; row < records.size(); ++row) {
    const EventAttribute* glue = nullptr;
    for (const auto& field : records[row])
      if (field.key == glue_key) {
        glue = &field;
        break;
      }
    if (!glue) continue;
    const auto value = python::from_attribute(diagnostics_present_cell(*glue));
    if (!(value.kind == python::Scalar::Kind::kFloat && std::isnan(value.real))) continue;
    if (record_traces && row < record_traces->size()) out[row] = "nan-trace#" + std::to_string((*record_traces)[row]);
    else {
      if (row == 0 || out[row - 1].rfind("nan-trace#", 0) != 0) run = row;
      out[row] = "nan-trace#" + std::to_string(run);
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
    const bool keep = numbers || bools || dates || (!any_bool && !any_int && !any_float && !any_text && !any_date);
    for (auto& record : records) {
      auto& cell = record[column];
      const auto value = python::from_attribute(cell);
      // Every gap of the copy is null (pl.from_pandas' nan_to_null; NaT
      // too), Python's None (round HT).
      if (python::is_missing(value)) {
        EventAttribute null{cell.key, "", AttributeKind::kString};
        null.is_null = true;
        cell = std::move(null);
        continue;
      }
      if (keep) continue;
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
                                                             const std::optional<std::string>& case_id_key,
                                                             const std::vector<std::size_t>* record_traces = nullptr) {
  const std::string key = case_id_key.value_or("concept:name");
  const std::string glue = case_id_key.value_or("case:concept:name");
  switch (data.kind()) {
    case EventDataKind::kEventLog:
      return diagnostics_log_case_ids(*data.log(), key, results);
    case EventDataKind::kEventStream: {
      const auto records = diagnostics_records(*data.stream());
      const auto identities = stream_nan_identities(records, glue, record_traces);
      return diagnostics_record_case_ids(records, glue, key, results, &identities);
    }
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
      const auto identities = pandas_nan_identities(records, table.columns, glue, absent, record_traces);
      return diagnostics_record_case_ids(records, glue, key, results, &identities);
    }
    case EventDataKind::kLazyEventTable: {
      const auto table = data.lazy_table()->materialize();
      auto records = diagnostics_records(table.columns, table.rows);
      pandas_frame_records(records);
      polars_copy_records(records);
      return diagnostics_record_case_ids(records, glue, key, results, nullptr, true);
    }
  }
  throw std::invalid_argument("event data: invalid input kind");
}

}  // namespace minera::detail
