#pragma once

namespace minera {

// Round LM-C258: a step without a start beside steps that have one.
//
// pm4py's DataFrame directly-follows graph orders each case by the column
// start_timestamp, and a row without a start comes last there, wherever it
// happened. A workflow system writes a start for the steps people work on and
// none for a mere state ("Submitted", "Accepted"), so on such a log (BPIC 2012)
// the case's first step was drawn after its last one: thousands of cases went
// on to a step that only ever begins a case, and no time was found between.
// While a scope is alive on this thread (the app's open sends
// blank_starts_at_end=true, a deliberate divergence like csv_ids_as_written),
// the frame an import builds is marked so that a row without a start begins
// when it ends (DataFrameColumns::blank_starts_at_end). Nested scopes stack;
// without one every import keeps pm4py's order.
class BlankStartsAtEndScope {
 public:
  BlankStartsAtEndScope();
  ~BlankStartsAtEndScope();
  BlankStartsAtEndScope(const BlankStartsAtEndScope&) = delete;
  BlankStartsAtEndScope& operator=(const BlankStartsAtEndScope&) = delete;

 private:
  bool previous_;
};

// Whether an import on this thread marks its frame so.
[[nodiscard]] bool blank_starts_at_end();

}  // namespace minera
