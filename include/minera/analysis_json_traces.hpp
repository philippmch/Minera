#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace minera {

class DirectlyFollowsGraph;
struct EventLog;

// While an instance lives on a thread, analysis_json and write_analysis_json
// on that thread leave out the "traces" array (every other key is written as
// usual). Routes whose callers ask for include_traces=false use it so a large
// log is not serialized for a client that never reads its traces.
class OmitAnalysisTraces {
 public:
  explicit OmitAnalysisTraces(bool omit = true);
  ~OmitAnalysisTraces();
  OmitAnalysisTraces(const OmitAnalysisTraces&) = delete;
  OmitAnalysisTraces& operator=(const OmitAnalysisTraces&) = delete;

 private:
  bool previous_;
};

// While an instance lives on a thread, analysis_json takes the batches as
// they are: batches read from a CSV upload's frame (case: trace attributes,
// @@ columns, typed cells) name the log's trace and event but group by
// values the log's event texts need not spell, and keep pm4py's NaN
// instants (and the type it gives their batches).
class AnalysisBatchFrameReferences {
 public:
  explicit AnalysisBatchFrameReferences(bool frame = true);
  ~AnalysisBatchFrameReferences();
  AnalysisBatchFrameReferences(const AnalysisBatchFrameReferences&) = delete;
  AnalysisBatchFrameReferences& operator=(const AnalysisBatchFrameReferences&) = delete;

 private:
  bool previous_;
};

// While an instance lives on a thread, analysis_json writes its
// "log_skeleton_conformance" and "declare_conformance" lists in this order of
// the log's traces (positions into log.traces, e.g. case_id_order for pm4py's
// DataFrame path). The results passed stay indexed by trace, and every entry
// keeps its own trace's case id (and Declare trace_index). Null: log order.
class AnalysisConstraintCaseOrder {
 public:
  explicit AnalysisConstraintCaseOrder(const std::vector<std::size_t>* order);
  ~AnalysisConstraintCaseOrder();
  AnalysisConstraintCaseOrder(const AnalysisConstraintCaseOrder&) = delete;
  AnalysisConstraintCaseOrder& operator=(const AnalysisConstraintCaseOrder&) = delete;

 private:
  const std::vector<std::size_t>* previous_;
};

// While an instance lives on a thread, the "declare_conformance" list
// follows this order instead (round HS: pm4py's DataFrame Declare meets the
// cases as np.unique lists them, its log skeleton as groupby does).
class AnalysisDeclareCaseOrder {
 public:
  explicit AnalysisDeclareCaseOrder(const std::vector<std::size_t>* order);
  ~AnalysisDeclareCaseOrder();
  AnalysisDeclareCaseOrder(const AnalysisDeclareCaseOrder&) = delete;
  AnalysisDeclareCaseOrder& operator=(const AnalysisDeclareCaseOrder&) = delete;

 private:
  const std::vector<std::size_t>* previous_;
};

// The "traces" array analysis_json writes inline (from "[" to "]"), byte for
// byte, for the same log and graph. GET /api/traces serves it on demand to a
// client that mined with include_traces=false; that mining response carries
// a "trace_summary" object in its place.
[[nodiscard]] std::string analysis_traces_json(const EventLog& log,
                                               const DirectlyFollowsGraph& graph);

// The same cases for display only (GET /api/traces?shape=compact): per case
// its id and attributes, per event an array [activity id, timestamp,
// resource or null, lifecycle or null, attributes] with trailing nulls left
// out. No typed details, states or source keys: about a tenth of the full
// array, so a browser can list and plot logs of a million events. Exports
// still fetch the full array.
[[nodiscard]] std::string analysis_traces_compact_json(const EventLog& log,
                                                       const DirectlyFollowsGraph& graph);

// A token naming this server run, set once at startup before any request.
// When it is set, every "trace_summary" carries it as "run_id" and GET
// /api/traces requires it back, so a summary saved or held from an earlier
// run (whose source ids restart at 1) never loads another log's traces.
void set_analysis_trace_run_id(std::string run_id);
[[nodiscard]] const std::string& analysis_trace_run_id();

}  // namespace minera
