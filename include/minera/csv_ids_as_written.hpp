#pragma once

namespace minera {

// Round LM-C150: case ids and activities as the file writes them.
//
// pm4py reads a column of numbers as numbers, so the order "0000004711" is the
// case "4711", the step "0100" is "100", and one blank cell in the column makes
// every id "4711.0". Nobody finds such an id in the system it came from. While
// a scope is alive on this thread (the app's open sends
// csv_ids_as_written=true, a deliberate divergence like
// csv_drop_unreadable_times), a batch CSV import keeps both columns as text.
// Spellings of one whole number stay one case, as they are for pm4py: all its
// rows carry the fullest of them ("4711" and "0000004711" are "0000004711").
// Nested scopes stack; without one every import keeps pm4py's behaviour.
class CsvIdsAsWrittenScope {
 public:
  CsvIdsAsWrittenScope();
  ~CsvIdsAsWrittenScope();
  CsvIdsAsWrittenScope(const CsvIdsAsWrittenScope&) = delete;
  CsvIdsAsWrittenScope& operator=(const CsvIdsAsWrittenScope&) = delete;

 private:
  bool previous_;
};

// Whether an import on this thread keeps case ids and activities as written.
[[nodiscard]] bool csv_ids_as_written();

}  // namespace minera
