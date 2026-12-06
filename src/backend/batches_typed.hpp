#pragma once

// Batch discovery over events the caller has already read as pm4py's batch
// variants read them (round II): an XES upload's legacy log objects (the log
// variant) or read_xes' typed frame (the pandas variant). Each event carries
// its typed case, activity and resource objects and its two instants as the
// variant computes them.

#include "minera/batches.hpp"
#include "python_scalar.hpp"

#include <cstddef>
#include <optional>
#include <string>
#include <vector>

namespace minera {

struct BatchTypedEvent {
  double start = 0.0;
  double complete = 0.0;
  python::Scalar case_value;
  // A pandas NaN case: a float of its own row, or (shared) the one np.nan a
  // str or object column holds for every missing cell.
  bool case_nan = false;
  bool case_shared_nan = false;
  python::Scalar activity;
  python::Scalar resource;
  // The log variant: a NaN trace attribute is its trace's one float object,
  // the same in every event of the trace (the trace's index).
  std::optional<std::size_t> activity_nan_trace;
  std::optional<std::size_t> resource_nan_trace;
  // The log variant on a CSV frame's dicts (round IK): a NaN in a text or
  // object column is pandas' one np.nan, the same in every row; any other
  // NaN a float of its own row.
  bool activity_shared_nan = false;
  bool resource_shared_nan = false;
  // The Polars variant groups a null resource as its own key.
  bool resource_null = false;
  // A frame variant's event id, when the frame has the event id column
  // (round IJ): the tuple's fourth member, printed as str() gives it
  // (`event_id_text` overrides that, NaT's "NaT" for a None stand-in that is
  // one object like NaT), a NaN shared by every missing cell or its row's own.
  std::optional<python::Scalar> event_id;
  std::string event_id_text;
  // A CSV frame's NaT (round IL): pandas' one NaT object, compared as the
  // shared NaN stands in, printed 'NaT' (a case id, an activity or resource
  // label).
  bool case_nat = false;
  // The log variant on a CSV frame: a NaN case: attribute is its trace's
  // one float object (the trace's index).
  std::optional<std::size_t> case_nan_trace;
  bool activity_nat = false;
  bool resource_nat = false;
  bool event_id_shared_nan = false;
  std::size_t trace_index = 0;
  std::size_t event_index = 0;
};

// The events in the variant's input order; options.variant picks the log
// variant's dict grouping or the frame variants' groupby.
// `grouped_error`, when not empty, is raised once the grouping succeeded and
// left a group, before any group is read.
[[nodiscard]] BatchDiscovery discover_batches_typed(std::vector<BatchTypedEvent> events,
                                                    BatchDiscoveryOptions options,
                                                    const std::string& grouped_error = {});

}  // namespace minera
