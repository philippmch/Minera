#pragma once

// pm4py's log skeleton conformance on a log keyed by values other than text
// (round HH, observed black-box): each trace's deviation list is sorted with
// Python's list.sort, and two activity-frequency deviations whose activities
// Python cannot order (text beside a number or a date, None beside anything)
// raise that comparison's TypeError for the first such pair the sort meets.
// `trace_types` names each label's Python type as the replayed events hold
// it, `model_types` as the model's keys hold it ("" or "str" for a str),
// `model_order` the model's keys as its discovery met them (first
// occurrence in the discovery log): the order of the absent activities in
// the deviation list before the sort.

#include <cstddef>
#include <map>
#include <optional>
#include <string>
#include <vector>

#include "minera/log_skeleton.hpp"

namespace minera::detail {

[[nodiscard]] std::vector<LogSkeletonConformance> check_log_skeleton_conformance_typed(
    const EventLog& log, const LogSkeletonModel& model, const LogSkeletonOptions& options,
    const std::map<std::string, std::string>& trace_types, const std::map<std::string, std::string>& model_types,
    const std::vector<std::string>& model_order);

// The case groups of pm4py's log skeleton on a frame keyed by a typed
// column (round HO), in its groupby order: each row's label (str() of the
// first object equal to its own) and str() of its own object, for
// name_log_skeleton_pairs. nullopt unless the column is typed.
struct LogSkeletonFrameObjects {
  std::vector<std::vector<std::string>> labels, printed;
  // Round JZ: str() of each class's first object in the frame's row order
  // (value_counts' keys) and in the first case of the groupby (pandas only;
  // empty on Polars), for name_log_skeleton_classes.
  std::map<std::string, std::string> row_first, first_case;
};
[[nodiscard]] std::optional<LogSkeletonFrameObjects> log_skeleton_xes_frame_objects(const EventDataView& data,
                                                                                   const LogSkeletonOptions& options);

// A model whose labels are text (the log skeleton workbench's JSON model)
// checked against traces of Python objects (round HP, observed black-box):
// pm4py matches a model label only to a str object of the same text, every
// other object (int 1 beside the label "1", NaN, None, dates) is an
// activity the model lacks, and the deviations sort as check_log_skeleton_
// conformance_typed's. `labels` names each event's equality class (str() of
// its first object, trailing \x1f telling apart classes printed alike),
// `types` its Python type, `printed` str() of its own object.
struct LogSkeletonTypedTraces {
  std::vector<std::vector<std::string>> labels, types, printed;
  // A frame's groups: each group's first row (the frame's row order); empty
  // for a log's traces (round HQ: the Declare workbench lists by it).
  std::vector<std::size_t> first_rows;
};
[[nodiscard]] std::vector<LogSkeletonConformance> check_log_skeleton_conformance_text_model(
    const LogSkeletonTypedTraces& traces, const LogSkeletonModel& model, const LogSkeletonOptions& options);
// A frame's cases in its groupby order (pandas sorted case ids, Polars
// first-row order) with each cell's object, when the activity column holds
// other values than text or a gap; nullopt otherwise or where the frame
// cannot be read so (the caller's own path reports it).
[[nodiscard]] std::optional<LogSkeletonTypedTraces> log_skeleton_frame_typed_traces(
    const EventDataView& data, const LogSkeletonOptions& options);
// Round HZ: reads the frame as pm4py's get_traces does and raises its
// first error (the case or activity column the frame lacks: pandas'
// KeyError, Polars' plan error; then the groupby's TypeError).
void log_skeleton_frame_check(const EventDataView& data, const LogSkeletonOptions& options);

// Round HX (observed black-box): pm4py's conformance of a model mined on a
// frame under `model_options.activity_key` (`model` labelled as the
// frame's discovery labels it: str() of the first equal object, trailing
// U+001F for classes printed alike) checked against the same frame keyed by
// `options.activity_key`: pandas' or Polars' groupby cases in their order,
// each cell's object meeting the model's objects by Python's == (1 == 1.0 ==
// True, '1' != 1, a pandas NaN never, Polars' None its None), the deviation
// lists sorted as check_log_skeleton_conformance_typed's. Activities the
// model lacks are named by str() of their object.
[[nodiscard]] std::vector<LogSkeletonConformance> check_log_skeleton_conformance_frame_keyed(
    const EventDataView& data, const LogSkeletonModel& model, const LogSkeletonOptions& model_options,
    const LogSkeletonOptions& options);

}  // namespace minera::detail
