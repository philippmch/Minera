#pragma once

#include "minera/dataframe_columns.hpp"
#include "minera/event_log.hpp"
#include "minera/frame_keys.hpp"
#include "python_scalar.hpp"

#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace minera::detail {

// A few columns of a log's frame as numbers (round PM). A tool that counts who
// did what, or measures from one event to the next, read a copy of every event
// for it (dataframe_frame_event_log: 700 bytes an event for three columns, so
// 6.8 million events were refused on 16 GB); a cell is 4 bytes here, a time 8.
//
// The cells are those frame_row_scalar reads, in the frame's row order. Two
// cells have one code where Python's == and hash hold them for one value (1,
// 1.0 and True), and `values` keeps the first of each, in the order they come.
struct CodedColumn {
  static constexpr std::uint32_t kMissing = std::numeric_limits<std::uint32_t>::max();
  static constexpr std::int64_t kNoTime = std::numeric_limits<std::int64_t>::min();

  // A datetime column: nanoseconds since 1970 in UTC, kNoTime for NaT.
  // Otherwise codes, one a row.
  bool times = false;
  std::vector<std::int64_t> instants;
  std::vector<std::uint32_t> codes;
  std::vector<python::Scalar> values;
  // The case column, case:concept:name: a row's code is its case's place, and
  // `values` is left empty.
  bool cases = false;
  // Whether all values are texts, or all are numbers (Python orders them).
  bool one_kind = true;
  bool missing = false;
  // Whether a cell is -0.0: it shares its code with 0.0, but not its text.
  bool negative_zero = false;

  // The values' codes in Python's order, for a column of one kind.
  [[nodiscard]] std::vector<std::uint32_t> ranks() const;
  // The code of a text, kMissing where no cell holds it (a number is no text).
  [[nodiscard]] std::uint32_t text_code(const std::string& text) const;
};

struct CodedColumns {
  std::size_t rows = 0;
  // The first row of each case, and `rows` at the end.
  std::vector<std::size_t> case_rows;
  std::map<std::string, CodedColumn> columns;

  [[nodiscard]] const CodedColumn& at(const std::string& key) const { return columns.at(key); }
};

// The columns `keys` of the log's frame. nullopt where the caller has to read
// the frame itself: a log without frame columns, an XES log whose rows are not
// in its cases' order, two cases of one name, a column named "@@index" or
// "@@case_index", times beside other values in one column, or a time that
// pandas' nanoseconds do not reach.
[[nodiscard]] std::optional<CodedColumns> coded_columns(const EventLog& log, const std::set<std::string>& keys);

// The rows that hold the same values in all of `columns` (none of times): the
// first of them, and how many they are. In the order the first ones come, which
// is that in which a groupby or a Counter over all rows meets the values.
struct AlikeRows {
  std::size_t row = 0;
  std::uint64_t count = 0;
};
[[nodiscard]] std::vector<AlikeRows> alike_rows(const CodedColumns& coded, const std::vector<const CodedColumn*>& columns);

// The rows in the order sort_values gives them by `column` (one of times, or of
// one kind): numpy's default quicksort, which leaves equal cells in its
// partitions' order, then the missing cells in theirs.
[[nodiscard]] std::vector<std::uint32_t> sorted_rows(const CodedColumns& coded, const CodedColumn& column);

// The log with only the first row of each of `rows`, in its case.
[[nodiscard]] EventLog log_of_rows(const EventLog& log, const CodedColumns& coded, const std::vector<AlikeRows>& rows);

// frame_keys of the log's frame, without the frame.
[[nodiscard]] std::set<std::string> frame_keys_of_log(const EventLog& log, FrameKeyScope scope = FrameKeyScope::kDataFrame);

// A time of a coded column as the exact instant it stands for.
[[nodiscard]] inline ParsedExactTimestamp coded_instant(std::int64_t nanoseconds) {
  constexpr std::int64_t kSecond = 1000000000;
  std::int64_t seconds = nanoseconds / kSecond, rest = nanoseconds % kSecond;
  if (rest < 0) {
    rest += kSecond;
    --seconds;
  }
  ParsedExactTimestamp date;
  date.seconds = seconds;
  date.nanoseconds = static_cast<decltype(date.nanoseconds)>(rest);
  date.timezone_aware = true;
  date.offset_minutes = 0;
  return date;
}

// The nanoseconds of an instant, the nearest one a coded time stays apart from
// where it lies beyond them.
[[nodiscard]] std::int64_t coded_nanoseconds(const ParsedExactTimestamp& date);

}  // namespace minera::detail
