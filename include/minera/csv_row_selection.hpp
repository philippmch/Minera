#pragma once

#include <cstddef>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace minera {

// Round OD: some rows of a CSV file as the file writes them, under its own
// header. The cases of a group were written as XES to be opened as a log of
// their own: 1.55 GB for a group of a 431 MB table, whose values lost their
// columns' names on the way.
struct CsvRowSelection {
  // The whole file and what separates its fields.
  std::string_view text;
  char delimiter = ',';
  // The rows the import left out (CsvUntimedRows::left_out).
  const std::vector<std::size_t>* left_out = nullptr;
  // Per row the import kept, in file order: whether it is wanted.
  const std::vector<char>* wanted = nullptr;
  // The column of the times, by its place in the header, and the time the
  // import read in a wanted row. A time written year first stays as it is;
  // any other is written as it was read, as "03/04/2024" may be read the other
  // way round without the rows that told the day from the month.
  std::optional<std::size_t> time_column;
  std::function<std::string_view(std::size_t row)> time;
  // Cells that were given another value since (a renamed step), by row and
  // column, in that order.
  struct Changed {
    std::size_t row = 0, column = 0;
    std::string text;
  };
  const std::vector<Changed>* changed = nullptr;
  // A column written anew in every wanted row (the steps of a label split,
  // round PO): its text by row, null where the cell stays as it is.
  std::optional<std::size_t> renamed_column;
  std::function<const std::string*(std::size_t row)> renamed;
};

// Nothing where the rows cannot be told apart for certain: the file holds
// another number of rows than the import kept and left out, rows of more
// fields than the header, lines ended by a lone carriage return, a changed
// cell the file has no field for, or a new value with blanks around it.
[[nodiscard]] std::optional<std::string> csv_rows_as_written(const CsvRowSelection& selection);

}  // namespace minera
