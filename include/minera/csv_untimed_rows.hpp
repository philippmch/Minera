#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace minera {

// Round LM-C5: the rows a CSV import left out for their time (since LM-C6
// also the events an XES import left out for theirs). pm4py's
// format_dataframe drops a row whose timestamp is empty or NA once the
// column holds dates (silently), and refuses the whole file when one cell
// cannot be read as a date ("unknown", "TBD", "0000-00-00"), so a log of
// 2,000 rows with 40 such cells did not open at all.
struct CsvUntimedRows {
  // Rows dropped because their time was empty or NA (pm4py's rule).
  std::size_t missing = 0;
  // Rows dropped because their time could not be read (only while a scope
  // asks for it; the default refuses the file).
  std::size_t unreadable = 0;
  // The first unreadable time and its CSV row (counted as the importer's
  // errors count them).
  std::string example;
  std::size_t example_row = 0;
  // Round LM-C6: the counts are an XES log's events (the same scope leaves
  // out an event whose time is missing or unreadable when the rest of the
  // log has times), and a case that had one.
  bool events = false;
  std::string example_case;
  // Round LM-C84: CSV rows left out because they name no case, or a case but
  // no activity (pm4py drops both without a word). Rows with neither and no
  // time are blank lines and not counted.
  std::size_t without_case = 0;
  std::size_t without_activity = 0;
  // Round OD: every CSV row left out, whatever for, by its place among the
  // file's rows (blank lines not counted), in order.
  std::vector<std::size_t> left_out;
};

// While alive on this thread (the app's open sends
// csv_drop_unreadable_times=true, a deliberate divergence like
// xes_keep_offsets), a batch CSV import drops a row whose time cannot be read
// instead of refusing the file, and records what it dropped; the mining
// answer's trace summary then names them ("untimed_rows"). Nested scopes
// stack; without one every import keeps pm4py's behaviour.
class CsvUntimedRowsScope {
 public:
  explicit CsvUntimedRowsScope(bool drop_unreadable);
  ~CsvUntimedRowsScope();
  CsvUntimedRowsScope(const CsvUntimedRowsScope&) = delete;
  CsvUntimedRowsScope& operator=(const CsvUntimedRowsScope&) = delete;
  [[nodiscard]] const CsvUntimedRows& rows() const { return rows_; }

 private:
  bool drop_unreadable_;
  CsvUntimedRows rows_;
  CsvUntimedRowsScope* previous_;
  friend CsvUntimedRowsScope* active_csv_untimed_rows_scope();
  friend bool csv_drop_unreadable_times();
  friend CsvUntimedRows* csv_untimed_rows_record();
};

// The innermost scope on this thread, or null.
[[nodiscard]] CsvUntimedRowsScope* active_csv_untimed_rows_scope();
// Whether an import on this thread drops rows whose time cannot be read.
[[nodiscard]] bool csv_drop_unreadable_times();
// Where an import records what it dropped, or null outside a scope.
[[nodiscard]] CsvUntimedRows* csv_untimed_rows_record();

}  // namespace minera
