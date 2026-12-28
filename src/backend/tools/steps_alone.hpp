#pragma once

#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "minera/event_log.hpp"

#include "../log_reads.hpp"

namespace minera::tools {

// Round PL: the checks of a model read each case's id and its steps, nothing
// else of a log. This is the log they need: every case, and one list of steps
// for all cases that take the same way (6.8 million events:
// some 200 MB, where the whole copies they read before took 3.5 GB each and
// ended an evaluation on 16 GB).
//
// `key` is the column the caller would read the activities by, `named` the
// column the steps say they were read from. With `as_attribute`, each step
// also holds it as an attribute of that name, as evaluation_input_log gives
// the alignments. nullopt where the log says more than such steps can: an
// activity that is missing, empty, null or no text, an attribute of either
// name, activities of several columns.
[[nodiscard]] inline std::optional<EventLog> steps_alone_log(const EventLog& log, std::string_view key,
                                                             std::string_view named, bool as_attribute = false) {
  auto reads = minera::detail::log_reads(log);
  if (!reads) reads = std::make_shared<const minera::detail::LogReads>(log);
  if (!reads->plain_activities()) return std::nullopt;
  const auto* source = reads->activity_source_key();
  if (!source || *source != key) return std::nullopt;
  for (const std::string_view name : {key, named, std::string_view("concept:name"), std::string_view("activity")})
    if (!name.empty() && reads->keyed(name)) return std::nullopt;
  for (const auto& name : reads->names())
    if (name.empty()) return std::nullopt;

  std::vector<EventList> ways;
  ways.reserve(reads->variants().size());
  for (const auto& variant : reads->variants()) {
    std::vector<Event> steps(reads->end(variant.first_trace) - reads->begin(variant.first_trace));
    for (std::size_t e = 0; e < steps.size(); ++e) {
      auto& step = steps[e];
      step.activity = reads->names()[reads->steps()[reads->begin(variant.first_trace) + e]];
      step.activity_state = FirstClassAttributeState::kPresent;
      step.activity_source_key = std::string(named);
      if (as_attribute) {
        EventAttribute cell{std::string(named), step.activity};
        cell.first_class_role = FirstClassAttributeRole::kActivity;
        cell.first_class_source_key = std::string(named);
        cell.first_class_state = FirstClassAttributeState::kPresent;
        step.attributes.push_back(std::move(cell));
      }
    }
    ways.emplace_back(std::move(steps));
  }

  EventLog out;
  out.metadata = log.metadata;
  out.dataframe_columns = log.dataframe_columns;
  out.traces.resize(log.traces.size());
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& source_trace = log.traces[t];
    auto& trace = out.traces[t];
    trace.case_id = source_trace.case_id;
    trace.case_id_state = source_trace.case_id_state;
    trace.case_id_source_key = source_trace.case_id_source_key;
    trace.case_id_attribute = source_trace.case_id_attribute;
    trace.case_id_source_position = source_trace.case_id_source_position;
    trace.events.share(ways[reads->variant_of()[t]]);
  }
  return out;
}

}  // namespace minera::tools
