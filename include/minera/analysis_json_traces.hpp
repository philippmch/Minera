#pragma once

#include <cstddef>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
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

// While an instance lives on a thread, analysis_json leaves out what a log's
// overview holds: its attributes, metadata, cases or their summary, edges,
// variants and attribute lists. What stays are the counts, the activities and
// each part that was handed in (round NC: the models of a log whose overview
// was answered before them).
class OmitAnalysisOverview {
 public:
  explicit OmitAnalysisOverview(bool omit = true);
  ~OmitAnalysisOverview();
  OmitAnalysisOverview(const OmitAnalysisOverview&) = delete;
  OmitAnalysisOverview& operator=(const OmitAnalysisOverview&) = delete;

 private:
  bool previous_;
};

// While an instance lives on a thread, analysis_json writes two long lists
// of the opening answer by reference (round LK): each token replay path as
// {"variant": i, "count", "fitness"}, i its position in the answer's own
// "variants" list, when it is one of them and every step has an id; and
// each Declare case's "deviations" as positions into a list
// "declare_deviation_rules" written before "declare_conformance". The app
// puts the referenced items back in place when it reads the answer. On BPIC
// 2017's application log they were 59 MB of a 78 MB answer.
class CompactAnalysisLists {
 public:
  explicit CompactAnalysisLists(bool compact = true);
  ~CompactAnalysisLists();
  CompactAnalysisLists(const CompactAnalysisLists&) = delete;
  CompactAnalysisLists& operator=(const CompactAnalysisLists&) = delete;

 private:
  bool previous_;
};

// While an instance lives on a thread beside CompactAnalysisLists,
// analysis_json also writes the per-case log skeleton and Declare lists by
// reference (round LZ): each distinct result once, each case naming its
// own by position, the case ids once in "conformance_case_ids". Most cases
// share their result: Road Traffic Fines' 150,370 cases hold 99 distinct
// ones, 40 MB of its 41 MB opening answer. The app asks for it
// (case_results_by_reference=true) and puts the lists back in place.
class CaseResultsByReference {
 public:
  explicit CaseResultsByReference(bool by_reference = true);
  ~CaseResultsByReference();
  CaseResultsByReference(const CaseResultsByReference&) = delete;
  CaseResultsByReference& operator=(const CaseResultsByReference&) = delete;

 private:
  bool previous_;
};

// While an instance lives on a thread, the answers that hold one entry per
// case about its path (the alignments of a process tree, of a DFG and the
// decomposed ones, and token replay's "variants" and "trace_diagnostics")
// name them by reference (round PK): {"results": [{...}], "of_case": [k...]},
// each distinct entry once; trace_diagnostics leads with "case_ids" and, where
// they are not simply counted up, "trace_indices". 190,000 cases that walk
// 3,700 paths were 434 MB written out. The app asks for it with a header
// (repeated-results.ts) and puts the lists back in place.
class RepeatedResultsByReference {
 public:
  explicit RepeatedResultsByReference(bool by_reference = true);
  ~RepeatedResultsByReference();
  RepeatedResultsByReference(const RepeatedResultsByReference&) = delete;
  RepeatedResultsByReference& operator=(const RepeatedResultsByReference&) = delete;

 private:
  bool previous_;
};

// While an instance lives on a thread beside RepeatedResultsByReference, such
// a list of more than `entries` distinct ones holds only the entries that
// deviate most (greatest cost, least fitness; the earlier one first), and says
// how many there are in all and which it shows: "entries": 60000,
// "shown": [17, 4, ...] (round PS). Where nearly every case takes its own path
// 60,000 cases were 464 MB for "Evaluate model".
class RepeatedResultsAtMost {
 public:
  explicit RepeatedResultsAtMost(std::size_t entries);
  ~RepeatedResultsAtMost();
  RepeatedResultsAtMost(const RepeatedResultsAtMost&) = delete;
  RepeatedResultsAtMost& operator=(const RepeatedResultsAtMost&) = delete;

 private:
  std::size_t previous_;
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

// The same cases for display only (GET /api/traces?shape=compact): per case,
// on a line of its own, its id and attributes, per event an array [activity
// id, timestamp, resource or null, lifecycle or null, columns, values...]
// with trailing nulls left out. `columns` is a place in the list of the
// latest line {"columns": [[names...], ...]}, a value a text or null, and a
// number n among the values stands for n values equal to those of the event
// before it (round NG). No typed details, states or source keys: a browser
// can list and plot logs of a million events. Exports still fetch the full
// array.
[[nodiscard]] std::string analysis_traces_compact_json(const EventLog& log,
                                                       const DirectlyFollowsGraph& graph);

// Round NV: bytes in several pieces of memory, sent one after the other.
class CaseColumns {
 public:
  struct Section {
    std::shared_ptr<const char> data;
    std::size_t size = 0;
  };
  void add(Section section) {
    if (!section.size) return;
    size_ += section.size;
    sections_.push_back(std::move(section));
  }
  // 0 where the cases cannot be told in this way.
  [[nodiscard]] std::size_t size() const noexcept { return size_; }
  [[nodiscard]] const std::vector<Section>& sections() const noexcept { return sections_; }

 private:
  std::vector<Section> sections_;
  std::size_t size_ = 0;
};

// The compact cases as the page keeps those of a big log (GET /api/traces?shape=compact&columns=<most>, read by
// sent-cases.ts): numbers for each event in place of a text for each case. "MNRC", three 32-bit sizes (header,
// numbers, texts), then those three, all little-endian. The header is `head` (the beginning of the answer's JSON
// object) with, as places in bytes among the numbers or the texts:
//   starts     where each case's events begin, one more than there are cases (int32)
//   steps      the activity id of each event (int32)
//   ids        TEXTS of the case ids
//   attributes [[place, bytes], ...] of JSON lists with each case's attributes, 0 for none; left out where no case has any
//   instants   each event's time in ms (float64), NaN where the page has to read the text
//   form       one time of the log, where all are written like it; else stamps: TEXTS of them all
//   who, lifecycles  {numbers: uint32 an event, 0 for none, else the place in texts from 1 on; texts: [place, bytes] of a JSON list}
//   layouts    lists of places in columns: which columns an event has, in order
//   laid       the layout of each event from 1 on, 0 without columns, -1 where all values are those of the event before (int32)
//   columns    {key, codes (uint16, as `who`'s numbers), texts, empties (uint8, 1: an empty text; left out without any)}, or with
//              more than `most` different values {key, byCase, form, times (float64, NaN for none)} where all are times
//              written alike, else {key, byCase, numbers (uint32), texts: TEXTS}; byCase: whether every case has one value on
//              all of its events or none
//   TEXTS      {count, starts (uint32: where each begins among the 4,096 it is put together with, as the page counts
//              characters), at (place of the first), pieces: where every 4,096 begin from there, and the end of all}
// Empty where they cannot be told so: a column named twice on an event, text that is no UTF-8, more than 2 GB.
[[nodiscard]] CaseColumns analysis_traces_columns(const EventLog& log, const DirectlyFollowsGraph& graph,
                                                  std::string_view head, std::size_t most);

// A token naming this server run, set once at startup before any request.
// When it is set, every "trace_summary" carries it as "run_id" and GET
// /api/traces requires it back, so a summary saved or held from an earlier
// run (whose source ids restart at 1) never loads another log's traces.
void set_analysis_trace_run_id(std::string run_id);
[[nodiscard]] const std::string& analysis_trace_run_id();

}  // namespace minera
