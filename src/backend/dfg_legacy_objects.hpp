#pragma once

// Round IS (observed black-box against pm4py 2.7.22): an XES upload's stream
// session hands pm4py's DFG variant modules (native, performance,
// freq_triples, case_attributes, and the causal variants' DFG) the
// EventStream of read_xes' legacy log, which they glue back into an EventLog.
// Its events and trace attributes hold the legacy objects
// (xes_legacy_cell.hpp): an activity key is read as those objects
// (legacy_keyed_activities: ints as ints, each NaN its own float) and a
// case attribute prints str() of its object ('None' for a valueless one).
// While the server computes those variants on the glued log it sets
// DfgLegacyObjects (the EventLog alone cannot tell the stream session from
// the log and frame shapes, which read the frame's typed cells).

namespace minera::detail {

inline thread_local bool g_dfg_legacy_objects = false;

class DfgLegacyObjects {
 public:
  explicit DfgLegacyObjects(bool on) : previous_(g_dfg_legacy_objects) { g_dfg_legacy_objects = on; }
  ~DfgLegacyObjects() { g_dfg_legacy_objects = previous_; }
  DfgLegacyObjects(const DfgLegacyObjects&) = delete;
  DfgLegacyObjects& operator=(const DfgLegacyObjects&) = delete;

 private:
  bool previous_;
};

inline bool dfg_legacy_objects() { return g_dfg_legacy_objects; }

}  // namespace minera::detail
