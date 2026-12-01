#pragma once
// The footprints workbench's diagnostics (round HS, observed black-box on
// pm4py 2.7.22): pm4py's log_model and trace_extensive
// get_diagnostics_dataframe convert the input to an EventLog with the
// parameters and read each trace's attributes[case_id_key] and results[i],
// exactly as the log skeleton's and Declare's do (pandas_diagnostics_frame.hpp):
// an unset key reads concept:name and groups a flat input by
// case:concept:name, any other key is read as it is (KeyError when a trace
// lacks it, so "case_id", "case:concept:name" and "" raise), results running
// out raise IndexError and extra results are ignored. The rows form a pandas
// DataFrame: the case_id column in pandas' dtype, the counts int64, the flags
// bool; no rows give a frame without columns.

#include <cstddef>
#include <cstdint>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

#include "minera/event_data.hpp"
#include "minera/footprints.hpp"
#include "../pandas_diagnostics_frame.hpp"

namespace minera::footprints_diagnostics_frame {

inline EventAttribute count_cell(std::string key, std::size_t value) {
  if (value > static_cast<std::size_t>(std::numeric_limits<std::int64_t>::max()))
    throw std::overflow_error("footprints diagnostics: count exceeds the int64 table range");
  EventAttribute cell{std::move(key), std::to_string(value), AttributeKind::kInt};
  cell.typed_value = static_cast<std::int64_t>(value);
  return cell;
}

inline EventAttribute flag_cell(std::string key, bool value) {
  EventAttribute cell{std::move(key), value ? "true" : "false", AttributeKind::kBoolean};
  cell.typed_value = value;
  return cell;
}

inline EventTable table(std::vector<EventAttribute> case_ids, std::vector<std::string> columns,
                        std::vector<std::vector<EventAttribute>> rest, const std::optional<std::string>& case_id_key) {
  detail::pandas_diagnostics_case_column(case_ids);
  EventTable out;
  if (!case_ids.empty()) out.columns = std::move(columns);
  out.rows.reserve(case_ids.size());
  for (std::size_t index = 0; index < case_ids.size() && index < rest.size(); ++index) {
    auto cell = std::move(case_ids[index]);
    cell.key = "case_id";
    cell.first_class_role = FirstClassAttributeRole::kCaseId;
    cell.first_class_state = FirstClassAttributeState::kPresent;
    cell.first_class_source_key = case_id_key.value_or("concept:name");
    EventTable::Row row;
    row.emplace_back(std::move(cell));
    for (auto& value : rest[index]) row.emplace_back(std::move(value));
    out.rows.push_back(std::move(row));
  }
  out.validate();
  return out;
}

// log_model: case_id, num_violations, is_fit (no violations).
inline EventTable log_model(const EventDataView& data, const std::vector<FootprintViolations>& results,
                            const std::optional<std::string>& case_id_key,
                            const std::vector<std::size_t>& record_traces = {}) {
  auto case_ids = detail::diagnostics_view_case_ids(data, results.size(), case_id_key, &record_traces);
  std::vector<std::vector<EventAttribute>> rest;
  for (std::size_t i = 0; i < case_ids.size(); ++i)
    rest.push_back({count_cell("num_violations", results[i].size()), flag_cell("is_fit", results[i].empty())});
  return table(std::move(case_ids), {"case_id", "num_violations", "is_fit"}, std::move(rest), case_id_key);
}

// trace_extensive: is_fit is the result's is_footprints_fit, the counts the
// sizes of its sets.
inline EventTable trace_extensive(const EventDataView& data, const std::vector<FootprintsExtensiveResult>& results,
                                  const std::optional<std::string>& case_id_key,
                            const std::vector<std::size_t>& record_traces = {}) {
  auto case_ids = detail::diagnostics_view_case_ids(data, results.size(), case_id_key, &record_traces);
  std::vector<std::vector<EventAttribute>> rest;
  for (std::size_t i = 0; i < case_ids.size(); ++i) {
    const auto& r = results[i];
    rest.push_back({flag_cell("is_fit", r.is_footprints_fit), count_cell("footprints_violations", r.footprints.size()),
                    count_cell("start_activities_violations", r.start_activities.size()),
                    count_cell("end_activities_violations", r.end_activities.size()),
                    count_cell("act_always_happening_violations", r.activities_always_happening.size()),
                    flag_cell("min_length_fit", r.min_length_fit)});
  }
  return table(std::move(case_ids),
               {"case_id", "is_fit", "footprints_violations", "start_activities_violations",
                "end_activities_violations", "act_always_happening_violations", "min_length_fit"},
               std::move(rest), case_id_key);
}

}  // namespace minera::footprints_diagnostics_frame
