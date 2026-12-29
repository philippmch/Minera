#include "minera/csv_event_log_importer.hpp"
#include "minera/csv_row_selection.hpp"
#include "minera/csv_untimed_rows.hpp"
#include "minera/cancellation.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/csv_date_order.hpp"
#include "minera/pandas_read_csv.hpp"
#include "key_places.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <exception>
#include <thread>
#include <cctype>
#include <charconv>
#include <chrono>
#include <climits>
#include <cmath>
#include <cstdint>
#include <deque>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <limits>
#include <memory>
#include <numeric>
#include <optional>
#include <span>
#include <stdexcept>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "minera/blank_starts.hpp"
#include "minera/csv_ids_as_written.hpp"
#include "minera/filtering_common.hpp"
#include "minera/timestamp.hpp"

namespace minera {

namespace {
thread_local CsvUntimedRowsScope* g_csv_untimed_rows = nullptr;
}  // namespace

CsvUntimedRowsScope::CsvUntimedRowsScope(bool drop_unreadable)
    : drop_unreadable_(drop_unreadable), previous_(g_csv_untimed_rows) {
  g_csv_untimed_rows = this;
}
CsvUntimedRowsScope::~CsvUntimedRowsScope() { g_csv_untimed_rows = previous_; }
CsvUntimedRowsScope* active_csv_untimed_rows_scope() { return g_csv_untimed_rows; }
bool csv_drop_unreadable_times() { return g_csv_untimed_rows && g_csv_untimed_rows->drop_unreadable_; }
CsvUntimedRows* csv_untimed_rows_record() { return g_csv_untimed_rows ? &g_csv_untimed_rows->rows_ : nullptr; }

namespace {
thread_local bool g_csv_ids_as_written = false;
}  // namespace

CsvIdsAsWrittenScope::CsvIdsAsWrittenScope() : previous_(g_csv_ids_as_written) { g_csv_ids_as_written = true; }
CsvIdsAsWrittenScope::~CsvIdsAsWrittenScope() { g_csv_ids_as_written = previous_; }
bool csv_ids_as_written() { return g_csv_ids_as_written; }

namespace {

// Quoting follows pandas.read_csv's default tokenizer (quotechar '"',
// doublequote), the reference's CSV path: a quote opens a quoted field only
// as a field's first character; anywhere else in an unquoted field it is a
// literal character (5" pipe). Inside a quoted field "" is one quote, and
// text after the closing quote is appended to the field ("ab"cd is abcd).
// An unterminated quoted field is an error, as read_csv's "EOF inside string".
enum class CsvQuoteState { kFieldStart, kUnquoted, kQuoted, kQuoteInQuoted };

// The text without the white space trim() removes, as a view.
std::string_view trimmed_view(std::string_view value) {
  const auto first = value.find_first_not_of(" \t\r\n");
  if (first == std::string_view::npos) return {};
  const auto last = value.find_last_not_of(" \t\r\n");
  return value.substr(first, last - first + 1);
}

std::vector<std::string> parse_csv_row(
    std::string_view row,
    char delimiter,
    bool trim_fields) {
  // Round LY: an unquoted field (the usual one) is taken whole up to the next
  // delimiter instead of a character at a time, and the list is sized once;
  // a quoted field is decoded as before.
  std::vector<std::string> fields;
  fields.reserve(static_cast<std::size_t>(std::count(row.begin(), row.end(), delimiter)) + 1);
  const auto add = [&](std::string_view text) {
    fields.emplace_back(trim_fields ? trimmed_view(text) : text);
  };
  std::string field;
  std::size_t pos = 0;
  while (true) {
    if (pos < row.size() && row[pos] == '"') {
      field.clear();
      std::size_t i = pos + 1;
      bool closed = false;
      for (; i < row.size(); ++i) {
        const char ch = row[i];
        if (ch != '"') {
          field.push_back(ch);
        } else if (i + 1 < row.size() && row[i + 1] == '"') {
          field.push_back('"');
          ++i;
        } else {
          closed = true;
          ++i;
          break;
        }
      }
      if (!closed) throw std::runtime_error("CSV row contains an unterminated quoted field");
      // Text after the closing quote belongs to the field, quotes included.
      auto end = row.find(delimiter, i);
      if (end == std::string_view::npos) end = row.size();
      field.append(row.substr(i, end - i));
      add(field);
      if (end == row.size()) break;
      pos = end + 1;
      continue;
    }
    const auto end = row.find(delimiter, pos);
    if (end == std::string_view::npos) {
      add(row.substr(pos));
      break;
    }
    add(row.substr(pos, end - pos));
    pos = end + 1;
  }
  return fields;
}

// The fields of parse_csv_row as views (round NE): an unquoted one lies in the
// record itself, a quoted one in `decoded`. Both are taken anew for each row,
// so the lists keep their room from one row to the next.
struct CsvFields {
  std::vector<std::string_view> fields;
  std::vector<std::string> decoded;

  void read(std::string_view row, char delimiter, bool trim_fields) {
    fields.clear();
    if (row.find('"') != std::string_view::npos) {
      decoded = parse_csv_row(row, delimiter, trim_fields);
      fields.assign(decoded.begin(), decoded.end());
      return;
    }
    for (std::size_t at = 0;;) {
      const auto end = row.find(delimiter, at);
      const auto field = row.substr(at, end == std::string_view::npos ? end : end - at);
      fields.push_back(trim_fields ? trimmed_view(field) : field);
      if (end == std::string_view::npos) return;
      at = end + 1;
    }
  }
};

// A quoted field can span physical lines. Keep its exact CR/LF bytes; only an
// unquoted record terminator is consumed. Escaped quotes retain their spelling
// for the field parser to decode; quotes follow the same rule as
// parse_csv_row, so a literal quote inside an unquoted field does not open a
// multi-line field. `lone_cr`, when given, tells whether the record ended
// with a "\r" not followed by "\n".
bool read_csv_record(std::istream& input, std::string& record, char delimiter,
                     bool* lone_cr = nullptr) {
  record.clear();
  if (lone_cr) *lone_cr = false;
  auto state = CsvQuoteState::kFieldStart;
  bool read_any = false;
  // Straight from the stream's buffer: istream::get builds a sentry for each
  // character (round LP: a tenth of reading BPIC 2017's 59 MB). The end of
  // the input leaves the stream as get would (eof and fail).
  const std::istream::sentry ready(input, true);
  if (!ready) return false;
  auto* buffer = input.rdbuf();
  using traits = std::char_traits<char>;
  char ch;
  for (;;) {
    const auto next = buffer->sbumpc();
    if (traits::eq_int_type(next, traits::eof())) {
      input.setstate(std::ios::eofbit | std::ios::failbit);
      break;
    }
    ch = traits::to_char_type(next);
    read_any = true;
    if (state == CsvQuoteState::kQuoted) {
      record.push_back(ch);
      if (ch == '"') state = CsvQuoteState::kQuoteInQuoted;
    } else if (state == CsvQuoteState::kQuoteInQuoted && ch == '"') {
      record.push_back(ch);
      state = CsvQuoteState::kQuoted;
    } else if (ch == '\r' || ch == '\n') {
      if (ch == '\r') {
        const auto after = buffer->sgetc();
        if (traits::eq_int_type(after, traits::eof())) input.setstate(std::ios::eofbit);
        if (after == traits::to_int_type('\n')) buffer->sbumpc();
        else if (lone_cr) *lone_cr = true;
      }
      return true;
    } else {
      record.push_back(ch);
      state = ch == delimiter ? CsvQuoteState::kFieldStart
            : state == CsvQuoteState::kFieldStart && ch == '"' ? CsvQuoteState::kQuoted
            : CsvQuoteState::kUnquoted;
    }
  }
  return read_any;
}

// The records of a text held in memory, as read_csv_record reads them from a
// stream (round NA: a character at a time through the stream took a second of
// opening 110 MB, and the records were copied into one text all the same).
// Each is the text from its first character up to its terminator.
class CsvRecords {
 public:
  CsvRecords(std::string_view text, char delimiter) : text_(text), delimiter_(delimiter) {}

  // The next record; false at the end of the text.
  bool next(std::string_view& record, bool& lone_cr) {
    lone_cr = false;
    if (at_ >= text_.size()) return false;
    const auto start = at_;
    // A text whose lines end in a lone "\r" holds no "\n" for all of them.
    if (newline_ < start || start == 0) newline_ = std::min(text_.find('\n', start), text_.size());
    auto end = std::min(text_.substr(0, newline_).find('\r', start), newline_);
    // Nearly every record holds no quote before its first line end.
    if (text_.substr(start, end - start).find('"') != std::string_view::npos) end = quoted_end(start);
    record = text_.substr(start, end - start);
    at_ = end;
    if (at_ < text_.size() && text_[at_] == '\r') {
      ++at_;
      if (at_ < text_.size() && text_[at_] == '\n') ++at_;
      else lone_cr = true;
    } else if (at_ < text_.size()) {
      ++at_;
    }
    return true;
  }
  // Where the record read last begins in the text.
  [[nodiscard]] std::size_t offset(std::string_view record) const {
    return static_cast<std::size_t>(record.data() - text_.data());
  }

 private:
  // The end of the record at `at`, whose fields may be quoted.
  [[nodiscard]] std::size_t quoted_end(std::size_t at) const {
    auto state = CsvQuoteState::kFieldStart;
    for (; at < text_.size(); ++at) {
      if (state == CsvQuoteState::kQuoted) {
        at = text_.find('"', at);
        if (at == std::string_view::npos) return text_.size();
        state = CsvQuoteState::kQuoteInQuoted;
        continue;
      }
      const char ch = text_[at];
      if (state == CsvQuoteState::kQuoteInQuoted && ch == '"') {
        state = CsvQuoteState::kQuoted;
      } else if (ch == '\r' || ch == '\n') {
        return at;
      } else {
        state = ch == delimiter_ ? CsvQuoteState::kFieldStart
              : state == CsvQuoteState::kFieldStart && ch == '"' ? CsvQuoteState::kQuoted
              : CsvQuoteState::kUnquoted;
      }
    }
    return text_.size();
  }

  std::string_view text_;
  char delimiter_;
  std::size_t at_ = 0;
  // The first "\n" from at_ on, the text's size where there is none.
  std::size_t newline_ = 0;
};

// What is left of a stream, which it leaves at its end.
std::string rest_of(std::istream& input) {
  std::string text;
  if (const std::istream::sentry ready(input, true); !ready) return text;
  auto* buffer = input.rdbuf();
  constexpr std::size_t kPiece = std::size_t{1} << 20;
  for (;;) {
    const auto known = buffer->in_avail();
    const auto want = known > 0 ? static_cast<std::size_t>(known) : kPiece;
    const auto before = text.size();
    text.resize(before + want);
    const auto got = buffer->sgetn(text.data() + before, static_cast<std::streamsize>(want));
    text.resize(before + static_cast<std::size_t>(std::max<std::streamsize>(0, got)));
    if (got <= 0) break;
  }
  input.setstate(std::ios::eofbit | std::ios::failbit);
  return text;
}

std::unordered_map<std::string, std::size_t> header_index(
    const std::vector<std::string>& header) {
  std::unordered_map<std::string, std::size_t> index;
  for (std::size_t i = 0; i < header.size(); ++i) {
    index.emplace(header[i], i);
  }
  return index;
}

std::size_t required_column(
    const std::unordered_map<std::string, std::size_t>& columns,
    const std::string& name) {
  const auto it = columns.find(name);
  if (it == columns.end()) {
    throw std::invalid_argument("CSV column not found: " + name);
  }
  return it->second;
}

std::vector<std::string_view> selector_aliases(std::string_view name) {
  if (name == "activity" || name == "concept:name")
    return {"activity", "concept:name"};
  if (name == "resource" || name == "org:resource")
    return {"resource", "org:resource"};
  if (name == "timestamp" || name == "time:timestamp")
    return {"timestamp", "time:timestamp"};
  if (name == "lifecycle" || name == "lifecycle:transition")
    return {"lifecycle", "lifecycle:transition"};
  return {};
}

std::size_t required_selector_column(
    const std::unordered_map<std::string, std::size_t>& columns,
    const std::string& name) {
  if (name.find_first_not_of(" \t\r\n") == std::string::npos) {
    throw std::invalid_argument("CSV activity column must not be blank");
  }
  if (const auto it = columns.find(name); it != columns.end()) return it->second;
  for (const auto alias : selector_aliases(name)) {
    if (const auto it = columns.find(std::string(alias)); it != columns.end())
      return it->second;
  }
  throw std::invalid_argument("CSV column not found: " + name);
}

std::optional<std::size_t> optional_selector_column(
    const std::unordered_map<std::string, std::size_t>& columns,
    const std::string& name) {
  if (const auto it = columns.find(name); it != columns.end()) return it->second;
  for (const auto alias : selector_aliases(name)) {
    if (const auto it = columns.find(std::string(alias)); it != columns.end())
      return it->second;
  }
  return std::nullopt;
}

// read_csv skips a line made only of spaces and tabs (none of them the
// delimiter) like an empty one; other whitespace (\v, \f, ...) is a value.
bool is_reference_blank_line(std::string_view line, char delimiter) {
  return std::all_of(line.begin(), line.end(), [&](char ch) {
    return (ch == ' ' || ch == '\t') && ch != delimiter;
  });
}

// pandas' tokenizer quirk after a skipped blank line that a lone "\r" ends
// (observed black-box on read_csv): a delimiter right after it is dropped,
// so "\r\r,5,6" reads as the row 5,6 (shifted left). A line that then starts
// with spaces or tabs before other text is misread by pandas (rows of
// garbage), so it is refused. `record` is the line after the blank one.
void apply_lone_cr_blank_quirk(std::string& record, char delimiter, std::size_t line_number) {
  if (!record.empty() && record.front() == delimiter) record.erase(0, 1);
  if (record.empty() || (record.front() != ' ' && record.front() != '\t') ||
      record.front() == delimiter || is_reference_blank_line(record, delimiter))
    return;
  throw std::runtime_error(
      "CSV line " + std::to_string(line_number) +
      " starts with spaces or tabs after a blank line ended by a lone carriage return, "
      "which pandas.read_csv misreads; this reader refuses it");
}

// pandas.read_csv's default NA spellings. The reference flow (read_csv, then
// format_dataframe) drops every row whose case id, activity or timestamp is
// NA, so these exact cell texts mark a missing first-class value. Whitespace
// is not NA in pandas.
bool is_reference_na_token(std::string_view value) {
  // Nearly every text is told by its length or its first letter.
  if (value.size() > 8) return false;
  if (!value.empty() && std::string_view("#-1<Nn").find(value.front()) == std::string_view::npos) return false;
  static constexpr std::string_view kTokens[] = {
      "",     "#N/A", "#N/A N/A", "#NA",  "-1.#IND", "-1.#QNAN", "-NaN",
      "-nan", "1.#IND", "1.#QNAN", "<NA>", "N/A",     "NA",       "NULL",
      "NaN",  "None", "n/a",      "nan",  "null"};
  return std::find(std::begin(kTokens), std::end(kTokens), value) !=
         std::end(kTokens);
}

// --- Reference timestamp inference -----------------------------------------
// PM4Py 2.7.22's format_dataframe converts a textual timestamp column the way
// pandas' to_datetime(format="mixed", utc=True) does: every cell is parsed on
// its own (no format is inferred from the first value), month-first when the
// leading two date numbers are ambiguous and day-first when the first exceeds
// 12, naive values read as UTC. If any cell cannot be parsed the column stays
// textual and every reference consumer then rejects the frame, so the native
// importer rejects a column that mixes dates with unconvertible cells instead
// of keeping uninterpretable text (see the column rule after the row scan).
// ISO-8601 cells the native parser already reads keep their spelling; other
// recognized shapes are rewritten to ISO. Shapes outside the grammar below
// (time-only cells, partial dates, named zones other than UTC/GMT, epoch
// numbers) count as unconvertible.

// Day-first numeric dates (deliberate divergence from pm4py, round KH).
// pandas' to_datetime(format="mixed") reads every cell on its own, so in a
// column of European dates ("26.01.2026 19:31", "05.01.2026 08:00") the cells
// whose first two numbers are both at most 12 are read month-first while the
// others are read day-first: the log silently gets wrong dates. When a
// column's cells show the day-first order (a first number of 13..31 before a
// month) and none shows the month-first order (a second number of 13..31),
// the importer reads the whole column day-first. Set for one column's
// conversion by ScopedDayFirstDates; every A/B/C reading below consults it.
thread_local bool g_day_first_dates = false;

// Whether a numeric A/B/C date with leading numbers `first` and `second`
// (neither a year) is read day-first.
bool day_first_numbers(unsigned first, unsigned second) {
  return first > 12 || (g_day_first_dates && second <= 12);
}

}  // namespace

DateOrderEvidence numeric_date_order_evidence(std::string_view text) {
  std::size_t at = 0;
  while (at < text.size() && (text[at] == ' ' || text[at] == '\t')) ++at;
  const auto number = [&](unsigned& value, std::size_t max_digits) {
    std::size_t count = 0;
    value = 0;
    while (at < text.size() && text[at] >= '0' && text[at] <= '9') {
      if (++count > max_digits) return std::size_t{0};
      value = value * 10 + static_cast<unsigned>(text[at] - '0');
      ++at;
    }
    return count;
  };
  unsigned first = 0, second = 0, year = 0;
  if (number(first, 2) == 0 || at >= text.size()) return DateOrderEvidence::kNone;
  const char separator = text[at];
  if (separator != '.' && separator != '/' && separator != '-') return DateOrderEvidence::kNone;
  ++at;
  if (number(second, 2) == 0 || at >= text.size() || text[at] != separator)
    return DateOrderEvidence::kNone;
  ++at;
  const auto year_digits = number(year, 4);
  if (year_digits != 2 && year_digits != 4) return DateOrderEvidence::kNone;
  if (first == 0 || second == 0) return DateOrderEvidence::kNone;
  if (first > 12 && first <= 31 && second <= 12) return DateOrderEvidence::kDayFirst;
  if (second > 12 && second <= 31 && first <= 12) return DateOrderEvidence::kMonthFirst;
  return DateOrderEvidence::kNone;
}

ScopedDayFirstDates::ScopedDayFirstDates(bool day_first) : previous_(g_day_first_dates) {
  g_day_first_dates = day_first;
}

ScopedDayFirstDates::~ScopedDayFirstDates() { g_day_first_dates = previous_; }

namespace {

struct TimestampTokens {
  std::string_view text;
  std::size_t pos = 0;
  void skip_spaces() {
    while (pos < text.size() && (text[pos] == ' ' || text[pos] == '\t')) ++pos;
  }
  bool done() const { return pos >= text.size(); }
  char peek() const { return done() ? '\0' : text[pos]; }
  // Reads 1..max_digits ASCII digits; returns the count read (0 if none).
  std::size_t digits(unsigned& value, std::size_t max_digits) {
    std::size_t count = 0;
    value = 0;
    while (!done() && count < max_digits && text[pos] >= '0' && text[pos] <= '9') {
      value = value * 10 + static_cast<unsigned>(text[pos] - '0');
      ++pos;
      ++count;
    }
    // A longer digit run than allowed is not this field.
    if (count == max_digits && !done() && text[pos] >= '0' && text[pos] <= '9')
      return 0;
    return count;
  }
  std::string word() {
    std::string out;
    while (!done() && std::isalpha(static_cast<unsigned char>(text[pos]))) {
      out.push_back(static_cast<char>(
          std::tolower(static_cast<unsigned char>(text[pos]))));
      ++pos;
    }
    return out;
  }
};

int month_from_name(const std::string& word) {
  static constexpr std::string_view kMonths[] = {
      "january", "february", "march",     "april",   "may",      "june",
      "july",    "august",   "september", "october", "november", "december"};
  if (word.size() < 3) return 0;
  for (int i = 0; i < 12; ++i) {
    const auto name = kMonths[i];
    if (word == name || (word == name.substr(0, 3)) ||
        (i == 8 && word == "sept"))
      return i + 1;
  }
  return 0;
}

bool is_weekday_name(const std::string& word) {
  static constexpr std::string_view kDays[] = {
      "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
      "sunday"};
  if (word.size() < 3) return false;
  for (const auto day : kDays)
    if (word == day || word == day.substr(0, 3)) return true;
  return false;
}

bool leap_year(int year) {
  return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
}

int month_days(int year, int month) {
  static constexpr int kDays[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return month == 2 && leap_year(year) ? 29 : kDays[month - 1];
}

// dateutil maps a two-digit year into the century window centred on the
// current year.
int expand_two_digit_year(unsigned year) {
  const auto now = std::chrono::system_clock::now();
  const auto today = std::chrono::year_month_day(
      std::chrono::floor<std::chrono::days>(now));
  const int current = static_cast<int>(today.year());
  int expanded = static_cast<int>(year) + current / 100 * 100;
  if (expanded >= current + 50) expanded -= 100;
  else if (expanded < current - 50) expanded += 100;
  return expanded;
}

// The year of a date token read with `digits` digits. dateutil keeps a year
// joined to the rest of the date by '-', '/' or '.' as text, so three or four
// digits are literal ("8-May-0001" is year 1); a year standing alone after
// white space is read as a number, so any value below 100 is a two-digit
// year ("8 May 0001" is 2001).
std::optional<int> reference_year(unsigned value, std::size_t digits, bool joined) {
  if (digits == 0) return std::nullopt;
  if (joined ? digits <= 2 : value < 100) return expand_two_digit_year(value);
  return static_cast<int>(value);
}

// A recognized cell in ISO spelling. `iso_path` marks the shapes pandas reads
// with its ISO-8601 parser (YYYY-M-D with `-`, `/`, `.` or a single space, a
// `T` or single space before a clock of an hour, HH:MM or HH:MM:SS (a
// one-digit hour too), a `.` fraction, an uppercase `Z` or a numeric offset):
// only those keep nanoseconds and read a spaced YYYY MM DD literally; every
// other shape goes through dateutil, which truncates the fraction to
// microseconds and orders three plain numbers itself.
struct NormalizedTimestamp {
  std::string text;
  bool iso_path = false;
  // The text keeps a fraction of more than six digits (nanosecond resolution).
  bool nanosecond = false;
};

// A decimal number spelled as its significant digits (no leading zeros) times
// 10^exponent; empty digits is zero.
struct DecimalDigits {
  std::string digits;
  int exponent = 0;
};

// Rounds to 28 significant digits, half to even, as Python's decimal module
// does in its default context. `sticky` tells that nonzero digits beyond
// `digits` were left out.
DecimalDigits round_28_digits(DecimalDigits value, bool sticky = false) {
  constexpr std::size_t kPrecision = 28;
  if (value.digits.size() <= kPrecision) return value;
  const char next = value.digits[kPrecision];
  bool rest = sticky;
  for (std::size_t i = kPrecision + 1; i < value.digits.size() && !rest; ++i)
    rest = value.digits[i] != '0';
  value.exponent += static_cast<int>(value.digits.size() - kPrecision);
  value.digits.resize(kPrecision);
  const bool odd = (value.digits.back() - '0') % 2 == 1;
  if (next > '5' || (next == '5' && (rest || odd))) {
    std::size_t i = value.digits.size();
    while (i > 0 && value.digits[i - 1] == '9') value.digits[--i] = '0';
    if (i == 0) {
      // 99...9 rounds up to 10...0: one more digit, so drop a zero.
      value.digits.insert(value.digits.begin(), '1');
      value.digits.pop_back();
      ++value.exponent;
    } else {
      ++value.digits[i - 1];
    }
  }
  return value;
}

// The whole seconds dateutil gives a fraction of a minute ("10:30.5" is
// 10:30:30): int(60 * (minutes % 1)) over decimal.Decimal, so both the
// fraction and the product are rounded to 28 significant digits. Returns 60
// or more when the product rounds up to a whole minute, which the reference
// refuses (review Y1-1).
unsigned reference_minute_fraction_seconds(std::string_view fraction_digits) {
  std::size_t zeros = 0;
  while (zeros < fraction_digits.size() && fraction_digits[zeros] == '0') ++zeros;
  if (zeros == fraction_digits.size()) return 0;
  // 29 significant digits decide the rounding; the rest only as nonzero.
  DecimalDigits fraction;
  fraction.digits = std::string(fraction_digits.substr(zeros, 29));
  bool sticky = false;
  for (std::size_t i = zeros + 29; i < fraction_digits.size() && !sticky; ++i)
    sticky = fraction_digits[i] != '0';
  fraction.exponent = -static_cast<int>(zeros + fraction.digits.size());
  fraction = round_28_digits(std::move(fraction), sticky);
  // Times 60: times 6, then one more power of ten.
  std::string product(fraction.digits.size() + 1, '0');
  unsigned carry = 0;
  for (std::size_t i = fraction.digits.size(); i-- > 0;) {
    const unsigned digit = static_cast<unsigned>(fraction.digits[i] - '0') * 6 + carry;
    product[i + 1] = static_cast<char>('0' + digit % 10);
    carry = digit / 10;
  }
  product[0] = static_cast<char>('0' + carry);
  if (product[0] == '0') product.erase(product.begin());
  auto rounded = round_28_digits(DecimalDigits{product, fraction.exponent + 1});
  // The integer part (at most two digits: the value is at most 60).
  const int integer_digits = static_cast<int>(rounded.digits.size()) + rounded.exponent;
  if (integer_digits <= 0) return 0;
  unsigned seconds = 0;
  for (int i = 0; i < integer_digits; ++i) {
    const char digit = i < static_cast<int>(rounded.digits.size()) ? rounded.digits[static_cast<std::size_t>(i)] : '0';
    seconds = seconds * 10 + static_cast<unsigned>(digit - '0');
    if (seconds >= 60) return 60;
  }
  return seconds;
}

// `allow_year_zero` accepts year 0 (proleptic, a leap year), which pandas'
// ISO path holds and dateutil rejects; the caller decides by `iso_path`.
// `dateutil_only` reads the text as dateutil does, for a cell that pandas'
// ISO parser has already refused (see skip_dateutil_separators).
// "%04d-%02d-%02d %02d:%02d:%02d" of a date and a clock.
template <class Year, class Part>
std::string clock_text(Year year, Part month, Part day, Part hour, Part minute, Part second) {
  const auto two = [](auto value) { return value >= 0 && value <= 99; };
  if (!(year >= 0 && year <= 9999 && two(month) && two(day) && two(hour) && two(minute) && two(second))) {
    char buffer[80];
    std::snprintf(buffer, sizeof(buffer), "%04lld-%02lld-%02lld %02lld:%02lld:%02lld", static_cast<long long>(year),
                  static_cast<long long>(month), static_cast<long long>(day), static_cast<long long>(hour),
                  static_cast<long long>(minute), static_cast<long long>(second));
    return buffer;
  }
  // Round NA: digit by digit (printing took longer than reading the time).
  std::string text = "0000-00-00 00:00:00";
  const auto put = [&](std::size_t at, auto value) {
    text[at] = static_cast<char>('0' + static_cast<int>(value) / 10);
    text[at + 1] = static_cast<char>('0' + static_cast<int>(value) % 10);
  };
  put(0, year / 100);
  put(2, year % 100);
  put(5, month);
  put(8, day);
  put(11, hour);
  put(14, minute);
  put(17, second);
  return text;
}

std::optional<NormalizedTimestamp> normalize_reference_timestamp_shapes(
    std::string_view text, bool allow_year_zero = false, bool dateutil_only = false) {
  TimestampTokens in{text};
  in.skip_spaces();
  int year = 0, month = 0, day = 0;
  // Whether pandas' ISO-8601 parser takes the cell (see NormalizedTimestamp).
  bool iso_path = !dateutil_only;
  // A space-separated YYYY MM DD: pandas reads it on its ISO path, but a cell
  // that leaves that path reaches dateutil, which reads three numbers.
  std::optional<std::array<unsigned, 3>> spaced_numbers;

  // Optional leading weekday name ("Tue 01/02/2024", "Tuesday, Jan 2 2024").
  if (std::isalpha(static_cast<unsigned char>(in.peek()))) {
    const auto saved = in.pos;
    const auto name = in.word();
    if (is_weekday_name(name)) {
      iso_path = false;
      if (in.peek() == ',') ++in.pos;
      in.skip_spaces();
    } else {
      in.pos = saved;
    }
  }

  const auto date_separator = [](char ch) {
    return ch == '/' || ch == '-' || ch == '.' || ch == ' ';
  };
  // The separator after the second date number: the first one again, or (on
  // dateutil's path only) another of `-`, `/` and white space, which dateutil
  // reads alike ("2024-12/07", "2024 3/5", "07-12/2024"). A mix with `.` is
  // left unparsed: dateutil reads such a token as a decimal number.
  const auto second_separator = [&](char first, char ch) {
    if (ch == first) return true;
    if (first == '.' || ch == '.' || !date_separator(ch)) return false;
    iso_path = false;
    return true;
  };
  if (std::isalpha(static_cast<unsigned char>(in.peek()))) {
    // Mon D[,] YYYY
    iso_path = false;
    month = month_from_name(in.word());
    if (month == 0) return std::nullopt;
    if (!date_separator(in.peek())) return std::nullopt;
    ++in.pos;
    in.skip_spaces();
    unsigned d = 0, y = 0;
    if (in.digits(d, 2) == 0) return std::nullopt;
    if (in.peek() == ',') ++in.pos;
    if (!date_separator(in.peek())) return std::nullopt;
    const bool joined = in.peek() != ' ';
    ++in.pos;
    in.skip_spaces();
    const auto year_digits = in.digits(y, 4);
    const auto parsed_year = reference_year(y, year_digits, joined);
    if (!parsed_year) return std::nullopt;
    year = *parsed_year;
    day = static_cast<int>(d);
  } else {
    unsigned first = 0;
    const auto first_digits = in.digits(first, 4);
    if (first_digits == 0) return std::nullopt;
    const char sep = in.peek();
    if (!date_separator(sep)) return std::nullopt;
    ++in.pos;
    const bool joined = sep != ' ';
    // dateutil keeps a token joined by '-', '/' or '.' as text, so a leading
    // three-digit one is a literal year ("075.08.22" is year 75); white
    // space separates numbers, so "075 06 11" reads as 75, 6, 11.
    const bool leading_year =
        first_digits == 4 || (first_digits == 3 && (joined || first >= 100));
    if (first_digits == 3) iso_path = false;
    if (leading_year && std::isalpha(static_cast<unsigned char>(in.peek()))) {
      // YYYY-Mon-D
      iso_path = false;
      month = month_from_name(in.word());
      unsigned d = 0;
      if (month == 0 || in.peek() != sep) return std::nullopt;
      ++in.pos;
      if (in.digits(d, 2) == 0) return std::nullopt;
      year = static_cast<int>(first);
      day = static_cast<int>(d);
      // Space-separated, a leading number below 100 is not a year: it is
      // the day when it can be one, and the trailing number is the year.
      if (!joined && first < 100) {
        if (first <= 31) {
          day = static_cast<int>(first);
          year = expand_two_digit_year(d);
        } else {
          year = expand_two_digit_year(first);
        }
      }
    } else if (leading_year) {
      // YYYY-M-D in any of the separators (space-separated too on the ISO
      // path; see the dateutil reading after the clock).
      unsigned m = 0, d = 0;
      if (in.digits(m, 2) == 0 || !second_separator(sep, in.peek())) return std::nullopt;
      // Joined by `-` or `/` and then another separator (dateutil's path),
      // the day may carry leading zeros up to four digits ("2024-1/0015" is
      // 2024-01-15, "2024/01 031" 2024-01-31; review W1-1). Separated by
      // white space alone, so it may too, and the three numbers then take
      // dateutil's order below ("2023 05 012" is 2023-05-12, "0012 05 012"
      // 2012-12-05).
      const bool long_day = joined ? in.peek() != sep : in.peek() == sep;
      ++in.pos;
      const auto day_digits = in.digits(d, long_day ? 4 : 2);
      if (day_digits == 0) return std::nullopt;
      if (day_digits > 2) iso_path = false;
      year = static_cast<int>(first);
      month = static_cast<int>(m);
      day = static_cast<int>(d);
      if (!joined) spaced_numbers = std::array<unsigned, 3>{first, m, d};
    } else if (std::isalpha(static_cast<unsigned char>(in.peek()))) {
      // D Mon YYYY / D-Mon-YYYY
      iso_path = false;
      month = month_from_name(in.word());
      if (month == 0 || in.peek() != sep) return std::nullopt;
      ++in.pos;
      unsigned y = 0;
      const auto year_digits = in.digits(y, 4);
      const auto parsed_year = reference_year(y, year_digits, joined);
      if (!parsed_year) return std::nullopt;
      year = *parsed_year;
      day = static_cast<int>(first);
      // A first number that cannot be a day is the year ("40 Sep 28").
      if (first > 31 && year_digits <= 2 && y >= 1 && y <= 31) {
        year = expand_two_digit_year(first);
        day = static_cast<int>(y);
      }
    } else {
      // A/B/C: year-first when the first number cannot be a day ("40-03-03"),
      // else month-first unless the first number cannot be a month.
      iso_path = false;
      unsigned second = 0, y = 0;
      if (in.digits(second, 2) == 0 || !second_separator(sep, in.peek())) return std::nullopt;
      // Whether the trailing year is joined: by its own `-` or `/` after a
      // space ("28 07-0057" is year 57), but not after a different joined
      // separator, where it reads as a plain number ("15-04/0001" is 2001).
      const bool mixed = in.peek() != sep;
      const bool year_joined = sep == ' ' ? in.peek() != ' ' : !mixed;
      ++in.pos;
      const auto year_digits = in.digits(y, 4);
      if (year_digits == 0) return std::nullopt;
      if (first > 31 && mixed && sep == ' ' && year_digits > 2) {
        // "57 7/0001" is 0057-07-01: the leading number is a literal year
        // and the joined last one, written with more than two digits, the
        // day. With one or two digits the leading number is a two-digit year
        // ("40 3/15" is 2040-03-15, "99 05/27" 1999-05-27; review W1-1).
        year = static_cast<int>(first);
        month = static_cast<int>(second);
        day = static_cast<int>(y);
      } else if (first > 31) {
        // "40-03-03" and, mixed, "33-01 0011" (2033-01-11): a two-digit year.
        // Separated by white space alone, the day may carry leading zeros
        // ("99 05 012" is 1999-05-12; review W1-1).
        if (year_digits > 2 && !mixed && sep != ' ') return std::nullopt;
        year = expand_two_digit_year(first);
        month = static_cast<int>(second);
        day = static_cast<int>(y);
      } else {
        year = *reference_year(y, year_digits, year_joined);
        if (day_first_numbers(first, second)) {
          day = static_cast<int>(first);
          month = static_cast<int>(second);
        } else {
          month = static_cast<int>(first);
          day = static_cast<int>(second);
        }
      }
    }
  }
  const auto valid_date = [&] {
    return year >= (allow_year_zero ? 0 : 1) && month >= 1 && month <= 12 && day >= 1 &&
           day <= month_days(year, month);
  };
  // A space-separated YYYY MM DD is checked once its reading is known.
  if (!spaced_numbers && !valid_date()) return std::nullopt;
  // Trailing white space after a date alone is ignored, but after a spaced
  // YYYY M D it leaves pandas' ISO path ("0060 3 20 " is 2060-03-20, while
  // "0060-03-20 " and "0060 3 20 10:00 " stay year 60).
  if (const auto saved = in.pos; true) {
    in.skip_spaces();
    if (!in.done()) in.pos = saved;
    else if (in.pos != saved && spaced_numbers) iso_path = false;
  }

  int hour = 0, minute = 0, second = 0;
  std::string fraction;
  bool comma_fraction = false;
  // H:MM:SS with two-digit minutes and seconds (nanoseconds off the ISO
  // path need it).
  bool two_digit_clock = false;
  std::string offset;
  int offset_minutes = 0;
  if (!in.done()) {
    if (in.peek() != ' ' && in.peek() != 'T' && in.peek() != 't')
      return std::nullopt;
    if (in.peek() == 't') iso_path = false;
    ++in.pos;
    const auto clock_start = in.pos;
    in.skip_spaces();
    if (in.pos != clock_start) iso_path = false;
    // A `T` may also follow white space, with or without more white space
    // after it (dateutil: "2024-01-05 T13:38", "20240105  T11:07"; review
    // Y1-3).
    if ((in.pos != clock_start || in.text[clock_start - 1] == ' ') &&
        (in.peek() == 'T' || in.peek() == 't') && in.pos + 1 < in.text.size() &&
        (std::isdigit(static_cast<unsigned char>(in.text[in.pos + 1])) ||
         in.text[in.pos + 1] == ' ')) {
      iso_path = false;
      ++in.pos;
      in.skip_spaces();
    }
    unsigned h = 0, m = 0, s = 0;
    // After a `.` without digits, a lone `a`/`p` fails at the end of the
    // text or before a `Z`, `z`, digit, `:` or `,` ("3:04.P", "09:32:02.p",
    // ".pz" and ".p5" fail; "3:04.pm", "3:04.p.m.", "3:04. P", ".p ", ".p Z"
    // and ".p-05" read; reviews Y1-3, Z1-5).
    const auto lone_meridiem_letter = [&in]() {
      const char ch = in.peek();
      if (ch != 'a' && ch != 'A' && ch != 'p' && ch != 'P') return false;
      if (in.pos + 1 >= in.text.size()) return true;
      const char next = in.text[in.pos + 1];
      return next == 'Z' || next == 'z' || next == ':' || next == ',' ||
             std::isdigit(static_cast<unsigned char>(next));
    };
    // After a `.` without digits, a zone letter at the very end of the text
    // fails, except `Z` on pandas' ISO path ("09:32:02.Z" reads, while
    // "2024-01-05  09:32:02.Z", "01/05/2024 09:32:02.Z" and any ".z" fail;
    // ".Z pm", ".z pm" and ".Z " read; review Z1-1).
    const auto empty_fraction_zone_fails = [&in, &iso_path]() {
      if (in.pos + 1 != in.text.size()) return false;
      return in.peek() == 'z' || (in.peek() == 'Z' && !iso_path);
    };
    // The digits of a `.` seconds fraction (`,` too when `comma` is allowed).
    const auto read_seconds_fraction = [&](bool comma) -> bool {
      if (in.peek() != '.' && !(comma && in.peek() == ',')) return true;
      if (in.peek() == ',') { iso_path = false; comma_fraction = true; }
      ++in.pos;
      std::size_t fraction_digits = 0;
      while (!in.done() && std::isdigit(static_cast<unsigned char>(in.peek()))) {
        if (fraction.size() < 9) fraction.push_back(in.peek());
        ++fraction_digits;
        ++in.pos;
      }
      if (fraction_digits == 0) {
        // A `.` with no digits is dateutil's, and adds nothing
        // ("09:32:02." and "09:32:02.Z" read, "09:32:02.z" fails; reviews
        // Y1-3, Z1-1).
        if (comma_fraction || empty_fraction_zone_fails() || lone_meridiem_letter())
          return false;
        iso_path = false;
        return true;
      }
      // pandas' ISO path reads at most 18 fraction digits; a longer
      // fraction goes through dateutil ("...56.3650503944960724188" keeps
      // microseconds only, 18 digits keep nanoseconds).
      if (fraction_digits > 18) iso_path = false;
      return true;
    };
    // A basic clock HHMM or HHMMSS ("2024-01-05 1107", "20240105T110700.5";
    // review Y1-3); only the six-digit one takes a fraction.
    std::size_t run = 0;
    while (in.pos + run < in.text.size() &&
           std::isdigit(static_cast<unsigned char>(in.text[in.pos + run])))
      ++run;
    const bool basic_clock = run == 4 || run == 6;
    std::size_t hour_digits = 0;
    if (basic_clock) {
      const auto pair = [&](std::size_t at) {
        return static_cast<unsigned>((in.text[in.pos + at] - '0') * 10 +
                                     (in.text[in.pos + at + 1] - '0'));
      };
      h = pair(0);
      m = pair(2);
      if (run == 6) s = pair(4);
      in.pos += run;
      hour_digits = 2;
      // HHMM takes a `.` without digits, on dateutil's path ("1000." and
      // "1000. pm" read, "1000.5" and "1000.Z" fail; review Z1-5).
      if (run == 4 && in.peek() == '.') {
        if (in.pos + 1 < in.text.size() &&
            std::isdigit(static_cast<unsigned char>(in.text[in.pos + 1])))
          return std::nullopt;
        iso_path = false;
      }
      if (in.peek() == ',') return std::nullopt;
      if (!read_seconds_fraction(false)) return std::nullopt;
    } else {
      hour_digits = in.digits(h, 2);
      if (hour_digits == 0) return std::nullopt;
    }
    // pandas' ISO path also takes a one-digit hour, an hour alone and HH:MM
    // ("0047 1 8 9:36", "0047 01 08 19" are year 47; "2024-01-01
    // 9:00:00.123456789" keeps its nanoseconds). A one-digit hour alone is
    // no clock to either parser unless AM/PM follows ("2089-05-26 9" fails,
    // "03/26/2089 9 PM" is 21:00).
    const bool bare_digit_hour = !basic_clock && hour_digits == 1 && in.peek() != ':';
    bool meridiem_read = false;
    if (!basic_clock && in.peek() == ':') {
      ++in.pos;
      // One-digit minutes and seconds read too, on pandas' ISO path as well
      // ("10:3:5"; "0000-01-05 10:3" is year 0).
      const auto minute_digits = in.digits(m, 2);
      if (minute_digits == 0) return std::nullopt;
      if (in.peek() == '.') {
        // A fraction of a minute (dateutil): the seconds are the whole
        // seconds of 60 times the fraction, with no sub-second part
        // ("10:30.5" is 10:30:30, "06:37.9" 06:37:54, "10:30." 10:30:00;
        // review X1).
        iso_path = false;
        ++in.pos;
        const auto fraction_start = in.pos;
        while (!in.done() && std::isdigit(static_cast<unsigned char>(in.peek()))) ++in.pos;
        const std::size_t used = in.pos - fraction_start;
        // int(60 * fraction) in 28-digit decimal arithmetic (review Y1-1:
        // "10:07.01" + 28 sixes is 10:07:01; 29 nines round to 60 and fail).
        s = reference_minute_fraction_seconds(in.text.substr(fraction_start, used));
        if (s >= 60) return std::nullopt;
        // An empty fraction right before a closing `Z` fails ("10:30.Z";
        // "10:30.5Z", "10:30. Z", "10:30.Z pm", "10:55.Z " and "10:30.UTC"
        // read; review Z1-5).
        if (used == 0 && (empty_fraction_zone_fails() || lone_meridiem_letter()))
          return std::nullopt;
      } else if (in.peek() == ':') {
        ++in.pos;
        const auto second_digits = in.digits(s, 2);
        if (second_digits == 0) return std::nullopt;
        two_digit_clock = minute_digits == 2 && second_digits == 2;
        if (!read_seconds_fraction(true)) return std::nullopt;
        // A `,` fraction needs two-digit seconds ("2020-01-05 00:00:5,5"
        // fails; round BG, observed black-box).
        if (comma_fraction && second_digits != 2) return std::nullopt;
      }
    }
    // AM/PM takes an hour of 0 to 12 ("0:30 PM" is 12:30, "0 AM" 00:00).
    // It may also follow the offset or zone ("3:08+05pm", "3:08 UTC pm";
    // review X1). dateutil also reads `a`/`p` alone and dotted spellings
    // whose `m` is lowercase ("3:08 p", "p.m.", "P.m.", "p. m.", "pm.";
    // "P.M." fails), and applies a repeated one again, so it fails once the
    // hour is past 12 ("12:30pm pm" is 12:30, "3:08pm pm" fails). A bare
    // one-digit hour cannot take one after two or more blanks ("1  pm"
    // fails, "11  pm" and "1:00  pm" read; review Y1-3).
    const auto read_meridiem = [&]() -> bool {
      for (;;) {
        const auto before = in.pos;
        in.skip_spaces();
        const bool wide = in.pos - before >= 2;
        if (!(in.peek() == 'a' || in.peek() == 'A' || in.peek() == 'p' || in.peek() == 'P'))
          return true;
        const auto saved = in.pos;
        const auto meridiem = in.word();
        bool pm = false;
        if (meridiem == "pm" || meridiem == "p") pm = true;
        else if (meridiem != "am" && meridiem != "a") {
          in.pos = saved;
          return true;
        }
        if (meridiem.size() == 1) {
          auto j = in.pos;
          while (j < in.text.size() && (in.text[j] == '.' || in.text[j] == ' ')) ++j;
          if (j > in.pos && j < in.text.size() && in.text[j] == 'm' &&
              !(j + 1 < in.text.size() &&
                std::isalpha(static_cast<unsigned char>(in.text[j + 1]))))
            in.pos = j + 1;
        }
        while (in.peek() == '.') ++in.pos;
        if (!meridiem_read && bare_digit_hour && wide) return false;
        iso_path = false;
        meridiem_read = true;
        if (h > 12) return false;
        if (!pm && h == 12) h = 0;
        else if (pm && h != 12) h += 12;
      }
    };
    if (!read_meridiem()) return std::nullopt;
    if (bare_digit_hour && !meridiem_read) return std::nullopt;
    if (h > 23 || m > 59 || s > 59) return std::nullopt;
    hour = static_cast<int>(h);
    minute = static_cast<int>(m);
    second = static_cast<int>(s);
    if (!in.done()) {
      const char ch = in.peek();
      if (ch == 'Z' || ch == 'z') {
        if (ch == 'z') iso_path = false;
        ++in.pos;
        // A word right after it is no zone ("Zpm" fails, "Z pm" reads).
        if (std::isalpha(static_cast<unsigned char>(in.peek()))) return std::nullopt;
        offset = "+00:00";
      } else if (ch == '+' || ch == '-') {
        ++in.pos;
        unsigned oh = 0, om = 0;
        // Offsets are +HH, +HH:MM or +HHMM; read the hour and minute pairs
        // exactly, since the minutes may follow the hours without a colon.
        const auto two_digits = [&in](unsigned& value) {
          if (in.pos + 2 > in.text.size() || in.text[in.pos] < '0' || in.text[in.pos] > '9' ||
              in.text[in.pos + 1] < '0' || in.text[in.pos + 1] > '9')
            return false;
          value = static_cast<unsigned>((in.text[in.pos] - '0') * 10 + (in.text[in.pos + 1] - '0'));
          in.pos += 2;
          return true;
        };
        // A one-digit hour, and a one-digit minute after a colon, read too
        // ("+5" is +05:00, "+5:3" +05:03, "+0:30" +00:30; "+530" fails;
        // review Y1-3).
        const auto one_digit = [&in](unsigned& value) {
          if (in.done() || !std::isdigit(static_cast<unsigned char>(in.peek()))) return false;
          if (in.pos + 1 < in.text.size() &&
              std::isdigit(static_cast<unsigned char>(in.text[in.pos + 1])))
            return false;
          value = static_cast<unsigned>(in.peek() - '0');
          ++in.pos;
          return true;
        };
        if (!two_digits(oh) && !one_digit(oh)) return std::nullopt;
        const bool colon = in.peek() == ':';
        if (colon) ++in.pos;
        // An hour-only offset followed by white space is a dateutil shape.
        if (!in.done() && (in.peek() == ' ' || in.peek() == '\t')) iso_path = false;
        if (!in.done() && in.peek() != ' ' && in.peek() != '\t' &&
            !std::isalpha(static_cast<unsigned char>(in.peek())) && !two_digits(om) &&
            !(colon && one_digit(om)))
          return std::nullopt;
        // Minutes 60-99 are dateutil's: they add to the hours ("+01:90" is
        // +02:30) while the whole offset stays below 24 hours ("+23:60"
        // fails); the ISO path refuses them, so the fraction is truncated.
        if (om > 59) iso_path = false;
        const unsigned total = oh * 60 + om;
        if (oh > 23 || om > 99 || total >= 24 * 60) return std::nullopt;
        offset_minutes = (ch == '-' ? -1 : 1) * static_cast<int>(total);
        char buffer[16];
        std::snprintf(buffer, sizeof(buffer), "%c%02u:%02u", ch, total / 60, total % 60);
        offset = buffer;
      } else {
        iso_path = false;
        // Only the uppercase names are zones; "utc" or "Gmt" fail.
        const auto zone_start = in.pos;
        in.word();
        const auto zone = in.text.substr(zone_start, in.pos - zone_start);
        if (zone != "UTC" && zone != "GMT") return std::nullopt;
        offset = "+00:00";
      }
      if (!read_meridiem()) return std::nullopt;
      hour = static_cast<int>(h);
    }
  }
  if (!in.done()) return std::nullopt;
  // A spaced YYYY MM DD that is no date on the ISO path ("0024 11 31") falls
  // back to dateutil too, which then truncates the fraction.
  if (spaced_numbers && (!iso_path || !valid_date())) {
    // dateutil's order for three plain numbers: year-first when the first
    // cannot be a day, day-first when it cannot be a month, else month-first;
    // a year below 100 is two-digit ("0040 09 14T14:41:11 z" is 2040,
    // "0024 11 31" is 2031-11-24).
    iso_path = false;
    const auto [a, b, c] = *spaced_numbers;
    const auto year_of = [](unsigned value) {
      return value < 100 ? expand_two_digit_year(value) : static_cast<int>(value);
    };
    if (a > 31) {
      year = year_of(a); month = static_cast<int>(b); day = static_cast<int>(c);
    } else if (day_first_numbers(a, b)) {
      day = static_cast<int>(a); month = static_cast<int>(b); year = year_of(c);
    } else {
      month = static_cast<int>(a); day = static_cast<int>(b); year = year_of(c);
    }
  }
  if (spaced_numbers && !valid_date()) return std::nullopt;

  // pandas accepts offsets up to 23:59 where the native timestamp grammar
  // stops at 14:00; such a cell is stored as its UTC instant. When that
  // instant leaves years 1..9999 (pandas still holds it), the same instant is
  // stored at the nearest offset the grammar allows, -14:00 or +14:00, if
  // its wall clock fits; otherwise the cell counts as unconvertible.
  if (offset_minutes > 14 * 60 || offset_minutes < -14 * 60) {
    using namespace std::chrono;
    // 64-bit minutes: MSVC's std::chrono::minutes holds an int, which
    // overflows after the year 6053 (review AY2).
    using Minutes = duration<std::int64_t, std::ratio<60>>;
    const auto wall = sys_days{std::chrono::year{year} / month / day} +
                      Minutes{std::int64_t{hour} * 60 + minute};
    const auto set_clock = [&](sys_time<Minutes> local, int stored_offset) {
      const auto date = floor<days>(local);
      const year_month_day ymd{date};
      const hh_mm_ss clock{local - date};
      const int stored_year = static_cast<int>(ymd.year());
      if (stored_year < 1 || stored_year > 9999) return false;
      year = stored_year;
      month = static_cast<int>(static_cast<unsigned>(ymd.month()));
      day = static_cast<int>(static_cast<unsigned>(ymd.day()));
      hour = static_cast<int>(clock.hours().count());
      minute = static_cast<int>(clock.minutes().count());
      char text[8];
      std::snprintf(text, sizeof(text), "%c%02d:00", stored_offset < 0 ? '-' : '+',
                    std::abs(stored_offset) / 60);
      offset = text;
      return true;
    };
    const auto utc = wall - Minutes{offset_minutes};
    const int nearest = offset_minutes < 0 ? -14 * 60 : 14 * 60;
    if (!set_clock(utc, 0) && !set_clock(utc + Minutes{nearest}, nearest))
      return std::nullopt;
  }
  // Off the ISO path pandas keeps microseconds only, unless a `.` fraction's
  // microseconds end in three zeros after a clock with two-digit minutes
  // and seconds: then its nanosecond digits are kept too
  // ("2024-01-01t10:00:00.123000456" and "1/31/1960 0:05:59.123000456" hold
  // .123000456; ".1234567", "1/31/1960 0:5:59.123000456" and the basic
  // clock "100559.123000456" keep .123000; round BG, observed black-box).
  if (!iso_path && fraction.size() > 6 &&
      (comma_fraction || !two_digit_clock || fraction.compare(3, 3, "000") != 0))
    fraction.resize(6);

  std::string out = clock_text(year, month, day, hour, minute, second);
  if (!fraction.empty()) out.append(1, '.').append(fraction);
  out += offset;
  return NormalizedTimestamp{std::move(out), iso_path, fraction.size() > 6};
}

// dateutil's reading of a leading all-numeric date of three numbers written
// with `-`, `/` and single spaces, for the long or mixed spellings the shapes
// above leave out ("2024-1/00015", "02 0007 2031", "2057 004 22", "07-0016
// 24"; review X1).
// Numbers joined by `-` or `/` are kept as text, and one of more than two
// digits is the year (its century given); a mix of the two separators in one
// token leaves the last number standing alone. A standalone number is read
// by value, and one above 100 is the year. More than one year fails. The
// order is then year-first when the first number cannot be a day or is the
// year, day-first when it cannot be a month, else month-first; a year below
// 100 without its century is two-digit. Returns the date spelled MM/DD/YYYY
// followed by the rest of the text, or nullopt. Numbers of more than five
// digits are left unparsed (a standalone one is a dateutil clock shape;
// declared, review Y1-3). Runs of spaces separate the numbers like single
// ones ("2057  8 31"; review Y1-3).
std::optional<std::string> reference_numeric_date(std::string_view text) {
  std::size_t at = 0;
  while (at < text.size() && text[at] == ' ') ++at;
  struct Component {
    unsigned value;
    bool year;
  };
  std::vector<Component> components;
  const auto number = [&](unsigned& value, std::size_t& width) {
    const auto begin = at;
    value = 0;
    while (at < text.size() && std::isdigit(static_cast<unsigned char>(text[at]))) {
      if (at - begin >= 5) return false;
      value = value * 10 + static_cast<unsigned>(text[at] - '0');
      ++at;
    }
    width = at - begin;
    return width > 0;
  };
  while (components.size() < 3) {
    if (!components.empty()) {
      if (at >= text.size() || text[at] != ' ') return std::nullopt;
      while (at < text.size() && text[at] == ' ') ++at;
    }
    std::array<unsigned, 3> values{};
    std::array<std::size_t, 3> widths{};
    std::array<char, 2> separators{};
    std::size_t count = 0;
    if (!number(values[0], widths[0])) return std::nullopt;
    count = 1;
    while (count < 3 && at < text.size() && (text[at] == '-' || text[at] == '/')) {
      separators[count - 1] = text[at];
      ++at;
      if (!number(values[count], widths[count])) return std::nullopt;
      ++count;
    }
    if (components.size() + count > 3) return std::nullopt;
    for (std::size_t i = 0; i < count; ++i) {
      const bool standalone = count == 1 || (count == 3 && i == 2 && separators[0] != separators[1]);
      components.push_back(
          {values[i], standalone ? values[i] > 100 : widths[i] > 2});
    }
  }
  if (at < text.size() && text[at] != ' ' && text[at] != '\t' && text[at] != 'T' &&
      text[at] != 't')
    return std::nullopt;
  std::size_t years = 0, year_index = 3;
  for (std::size_t i = 0; i < 3; ++i)
    if (components[i].year) { ++years; year_index = i; }
  if (years > 1) return std::nullopt;
  const unsigned a = components[0].value, b = components[1].value, c = components[2].value;
  unsigned y = 0, m = 0, d = 0;
  if (a > 31 || year_index == 0) { y = a; m = b; d = c; }
  else if (day_first_numbers(a, b)) { d = a; m = b; y = c; }
  else { m = a; d = b; y = c; }
  const int year = y < 100 && years == 0 ? expand_two_digit_year(y) : static_cast<int>(y);
  if (year < 1 || year > 9999 || m < 1 || m > 12 || d < 1 ||
      static_cast<int>(d) > month_days(year, static_cast<int>(m)))
    return std::nullopt;
  char buffer[32];
  std::snprintf(buffer, sizeof(buffer), "%02u/%02u/%04d", m, d, year);
  return std::string(buffer) + std::string(text.substr(at));
}

// A basic YYYYMMDD date followed by a clock after `T`, `t` or white space
// ("20240105 11:07:52", "20240105T1107"): pandas reads it like YYYY-MM-DD
// with that clock, nanoseconds included, a `,` fraction too ("20240105
// 11:07:52,5" is 11:07:52.5 as "2024-01-05 11:07:52,5" is; round BG,
// observed black-box), but refuses a date alone (review Y1-3). Returns the
// cell with the date spelled YYYY-MM-DD, or nullopt.
std::optional<std::string> reference_basic_date(std::string_view text) {
  if (text.size() < 10) return std::nullopt;
  for (std::size_t i = 0; i < 8; ++i)
    if (!std::isdigit(static_cast<unsigned char>(text[i]))) return std::nullopt;
  if (text[8] != ' ' && text[8] != 'T' && text[8] != 't') return std::nullopt;
  std::string out;
  out.reserve(text.size() + 2);
  out.append(text.substr(0, 4)).push_back('-');
  out.append(text.substr(4, 2)).push_back('-');
  out.append(text.substr(6));
  return out;
}

// dateutil skips `;`, `/`, `'` and `.` between its tokens like white space,
// so a cell that carries them where pandas' ISO parser stops reads like the
// same cell with a blank there (review AA1-5): a run of them (blanks
// included) at the start is dropped ("; 2024-01-05 03:15", "..2024-01-05"),
// one at the end becomes a blank ("03:15:34;", "03:15:34.p/", "03:15:34..",
// "03:15:34Z.", "2024-01-05/", "01/05/2024 ."), and one after the clock and
// before a word or an offset becomes a blank ("03:15:34;pm", "03:15/UTC",
// "03:15:34..+05"), where it needs a `;`, `/` or `'`, or two `.` (a lone `.`
// keeps the meridiem rules). A `.` right after a fraction is part of that
// number ("03:15:34.5.." fails). Only a cell that is no timestamp as written
// is tried this way; nullopt when nothing is skipped. Declared: a cell
// holding a `,` (dateutil reads a `,` fraction or date by value), a run
// after a `-` ("01/05/2024-"), and runs inside the date, between the date
// and the clock or inside the clock ("2024-01-05;03:15:34", "03;15:34" is
// 15:34), which keep the cell text.
// Runs dateutil does not skip, which keep the cell text (review AB1-2): a lone
// `.` before the only number of the cell (".20240105" is a decimal), a run
// other than one `;` or `'` between a lone one-digit number and a meridiem
// ("2024-01-05 5/am", "5. pm" fail), a cell ending in `:`, a decimal number
// outside the clock ("Jan-5.5/"), a `/` at the end after a two-number slash
// date ("2024 12/31/" fails), and a `.` at the end after a dotted date led by
// a month name ("Jan.12.34." fails).
std::optional<std::string> skip_dateutil_separators(std::string_view text) {
  if (text.find(',') != std::string_view::npos) return std::nullopt;
  const auto digit = [](char ch) { return std::isdigit(static_cast<unsigned char>(ch)) != 0; };
  if (const auto lead = text.find_first_not_of(' ');
      lead != std::string_view::npos && text[lead] == '.' && lead + 1 < text.size() &&
      digit(text[lead + 1])) {
    std::size_t k = lead + 1;
    while (k < text.size() && digit(text[k])) ++k;
    if (text.find_first_not_of(' ', k) == std::string_view::npos) return std::nullopt;
  }
  // A cell ending in a `:` ("03:15 am +05:") fails in pandas; the shapes
  // would read it once the run before it is skipped.
  if (const auto last = text.find_last_not_of(" ;/'."); last != std::string_view::npos &&
      text[last] == ':')
    return std::nullopt;
  // A decimal number outside the clock ("Jan 5.5"): the date shapes do not
  // read it as dateutil does, so such a cell keeps its text.
  for (std::size_t i = 0; i < text.size();) {
    if (!digit(text[i]) && text[i] != '.' && text[i] != ':') { ++i; continue; }
    std::size_t j = i, dots = 0, dot = 0;
    bool colon = false;
    for (; j < text.size() && (digit(text[j]) || text[j] == '.' || text[j] == ':'); ++j) {
      if (text[j] == '.') { ++dots; dot = j; }
      if (text[j] == ':') colon = true;
    }
    if (!colon && dots == 1 && dot > i && dot + 1 < j && digit(text[dot - 1]) && digit(text[dot + 1]))
      return std::nullopt;
    i = j;
  }
  const auto skippable = [](char ch) {
    return ch == ' ' || ch == ';' || ch == '/' || ch == '\'' || ch == '.';
  };
  const auto hard = [](char ch) { return ch == ';' || ch == '/' || ch == '\''; };
  const auto alnum = [](char ch) { return std::isalnum(static_cast<unsigned char>(ch)) != 0; };
  // Whether a run after the clock counts: a lone `.` there keeps the
  // meridiem rules ("03:15:34.p" fails, "03:15:34.pm" reads).
  const auto counts = [&](std::string_view run) {
    std::size_t dots = 0;
    bool blank = false;
    for (const char ch : run) {
      if (hard(ch)) return true;
      if (ch == '.') ++dots;
      if (ch == ' ') blank = true;
    }
    return dots >= 2 || (dots == 1 && blank);
  };
  // A `.` right after a number with a fraction joins that number, which then
  // fails ("03:15:34.5..", "10:30.5.;+05"; "03:15:34.5;" reads).
  // A dotted date is no such number ("05.01.2024." reads).
  const auto after_fraction = [&](std::size_t at) {
    if (at >= text.size() || text[at] != '.') return false;
    const auto digits_before = [&](std::size_t k) {
      while (k > 0 && std::isdigit(static_cast<unsigned char>(text[k - 1]))) --k;
      return k;
    };
    const auto k = digits_before(at);
    if (k == at || k == 0 || text[k - 1] != '.') return false;
    const auto whole = digits_before(k - 1);
    return whole == k - 1 || whole == 0 || text[whole - 1] != '.';
  };
  std::size_t begin = 0;
  while (begin < text.size() && skippable(text[begin])) ++begin;
  bool changed = false;
  if (begin > 0 && text.substr(0, begin).find_first_not_of(' ') != std::string_view::npos)
    changed = true;
  else
    begin = 0;
  std::size_t end = text.size();
  while (end > begin && skippable(text[end - 1])) --end;
  const bool clock = text.find(':', begin) != std::string_view::npos;
  // Between a lone one-digit number and a meridiem only a single `;` or `'`
  // is skipped ("5;am" reads; "5/am", "5. pm", "5; am" fail; "5/Jan 2024"
  // reads).
  const auto after_lone_digit = [&](std::size_t at, std::string_view run) {
    if (!(at > begin && digit(text[at - 1]) && (at - 1 == begin || text[at - 2] == ' ') &&
          !(run.size() == 1 && (run.front() == ';' || run.front() == '\''))))
      return false;
    std::size_t k = at + run.size();
    std::string word;
    while (k < text.size() && std::isalpha(static_cast<unsigned char>(text[k])))
      word.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(text[k++]))));
    return word == "a" || word == "p" || word == "am" || word == "pm";
  };
  // The run at the end joins the last token: a `/` after a slash date of two
  // numbers ("12/31/"), a `.` after a dotted date led by a month name
  // ("Jan.12.34.").
  const auto joins_last_token = [&](std::string_view run) {
    if (run.front() == '/') {
      std::size_t k = end;
      while (k > begin && digit(text[k - 1])) --k;
      if (k == end || k <= begin + 1 || text[k - 1] != '/') return false;
      std::size_t m = k - 1;
      while (m > begin && digit(text[m - 1])) --m;
      return m < k - 1 && (m == begin || text[m - 1] == ' ');
    }
    if (run.front() == '.') {
      // The token before the run is letters.digits.digits ("Jan.12.34").
      std::size_t k = end;
      for (int part = 0; part < 2; ++part) {
        const auto stop = k;
        while (k > begin && digit(text[k - 1])) --k;
        if (k == stop || k <= begin || text[k - 1] != '.') return false;
        --k;
      }
      const auto stop = k;
      while (k > begin && std::isalpha(static_cast<unsigned char>(text[k - 1]))) --k;
      return k < stop && (k == begin || text[k - 1] == ' ');
    }
    return false;
  };
  std::string out;
  out.reserve(text.size());
  const auto clock_start = text.find(':', begin);
  for (std::size_t i = begin; i < end;) {
    if (!skippable(text[i]) || i == begin) {
      out.push_back(text[i++]);
      continue;
    }
    std::size_t j = i;
    while (j < end && skippable(text[j])) ++j;
    const auto run = text.substr(i, j - i);
    const char before = text[i - 1], after = text[j];
    if ((!clock || i > clock_start) && alnum(before) &&
        (std::isalpha(static_cast<unsigned char>(after)) || after == '+' || after == '-') &&
        counts(run) && !after_fraction(i) && !after_lone_digit(i, run)) {
      out.push_back(' ');
      changed = true;
    } else {
      out.append(run);
    }
    i = j;
  }
  if (end < text.size()) {
    const auto run = text.substr(end);
    const char before = end > begin ? text[end - 1] : '\0';
    if (before != '-' && before != '\0' && !after_fraction(end) && !joins_last_token(run) &&
        run.find_first_not_of(' ') != std::string_view::npos) {
      out.push_back(' ');
      changed = true;
    } else {
      out.append(run);
    }
  }
  if (!changed) return std::nullopt;
  return out;
}

std::optional<std::string> reference_numeric_cell_date(std::string_view text);

// Six digits followed by a clock after `T`, `t` or white space ("200113
// 10:30", "250699T0730"): pandas' ISO path refuses the cell and dateutil
// reads the six digits as it reads them alone (DDMMYY-like, see
// reference_numeric_cell_date: "200113" is 2013-01-20) and the clock after
// them (round BF, observed black-box). Returns the cell with the date
// spelled YYYY-MM-DD, or nullopt.
std::optional<std::string> reference_six_digit_date(std::string_view text) {
  if (text.size() < 8) return std::nullopt;
  for (std::size_t i = 0; i < 6; ++i)
    if (!std::isdigit(static_cast<unsigned char>(text[i]))) return std::nullopt;
  if (text[6] != ' ' && text[6] != 'T' && text[6] != 't') return std::nullopt;
  const auto date = reference_numeric_cell_date(text.substr(0, 6));
  if (!date || date->size() != 10) return std::nullopt;
  return *date + std::string(text.substr(6));
}

std::optional<NormalizedTimestamp> normalize_reference_timestamp_text(
    std::string_view text, bool allow_year_zero, bool dateutil_only) {
  if (auto shaped = normalize_reference_timestamp_shapes(text, allow_year_zero, dateutil_only))
    return shaped;
  if (const auto basic = reference_basic_date(text))
    return normalize_reference_timestamp_shapes(*basic, allow_year_zero, dateutil_only);
  if (const auto six = reference_six_digit_date(text)) {
    auto shaped = normalize_reference_timestamp_shapes(*six, false, true);
    if (shaped) shaped->iso_path = false;
    return shaped;
  }
  const auto date = reference_numeric_date(text);
  if (!date) return std::nullopt;
  auto shaped = normalize_reference_timestamp_shapes(*date, false, dateutil_only);
  if (shaped) shaped->iso_path = false;
  return shaped;
}

// A clock before the date ("10:30 2020-01-05", "7:05 PM, 05.01.2024",
// "00:00 19990513Z", "10:30 Jan 5 2020", "7:05:15,5 PM UTC 5 Jan 2020"):
// dateutil reads the tokens in either order, so the cell reads as the date
// followed by that clock, any offset or zone name kept at the end (rounds BF
// and BG, observed black-box). The clock is H:M, H:M:S or H:M:S.f (one or
// two digits each; a `,` fraction after the seconds too) with an optional
// AM/PM and an optional zone name or offset, then blanks and commas (not a
// `T`: "00:30T2020-12-05" fails, and a `,` between the clock and the date's
// first digit reads as a fraction on today's date); the date is digits and
// one of `-`, `/`, `.` or blanks, or holds a month name (and maybe a weekday
// name) among numbers, blanks, commas and `-`, `/`, `.`. Returns the
// reordered cell, or nullopt.
std::optional<std::string> reference_clock_first(std::string_view text) {
  const auto digit = [](char ch) { return ch >= '0' && ch <= '9'; };
  const auto letter = [](char ch) { return std::isalpha(static_cast<unsigned char>(ch)) != 0; };
  std::size_t at = 0;
  while (at < text.size() && text[at] == ' ') ++at;
  const auto digits = [&](std::size_t from, std::size_t least, std::size_t most) {
    std::size_t k = from;
    while (k < text.size() && k - from < most && digit(text[k])) ++k;
    return k - from >= least ? k : std::string_view::npos;
  };
  std::size_t k = digits(at, 1, 2);
  if (k == std::string_view::npos || k >= text.size() || text[k] != ':') return std::nullopt;
  k = digits(k + 1, 1, 2);
  if (k == std::string_view::npos) return std::nullopt;
  bool fraction = false;
  if (k < text.size() && text[k] == ':') {
    const auto seconds_begin = k + 1;
    k = digits(k + 1, 1, 2);
    if (k == std::string_view::npos) return std::nullopt;
    if (k + 1 < text.size() && (text[k] == '.' || text[k] == ',') && digit(text[k + 1])) {
      const bool comma = text[k] == ',';
      // A `,` fraction needs two-digit seconds ("00:00:5,5 2020-01-05" fails).
      if (comma && k - seconds_begin != 2) return std::nullopt;
      k = digits(k + 1, 1, 64);
      if (k == std::string_view::npos) return std::nullopt;
      // A `,` fraction runs into the date when a date separator follows
      // ("10:30:15,2020-01-05" is a clock on today's date).
      if (comma && k < text.size() && (text[k] == '-' || text[k] == '/' || text[k] == '.' || text[k] == ':'))
        return std::nullopt;
      fraction = true;
    } else if (k < text.size() && text[k] == '.') {
      return std::nullopt;
    }
  }
  if (k < text.size() && digit(text[k])) return std::nullopt;
  // An AM/PM, joined or after one blank.
  std::size_t meridiem_end = k;
  {
    std::size_t m = k < text.size() && text[k] == ' ' ? k + 1 : k;
    if (m + 1 < text.size()) {
      const char a = static_cast<char>(std::tolower(static_cast<unsigned char>(text[m])));
      const char b = static_cast<char>(std::tolower(static_cast<unsigned char>(text[m + 1])));
      if ((a == 'a' || a == 'p') && b == 'm' && (m + 2 == text.size() || text[m + 2] == ' ' || text[m + 2] == ','))
        meridiem_end = m + 2;
    }
  }
  const auto clock = text.substr(at, meridiem_end - at);
  // A zone name or offset right after the clock, joined or after one blank
  // ("10:30Z 2020-01-05", "10:30 PM UTC 2020-01-05", "10:30 +0100 ...").
  std::string_view zone;
  std::size_t clock_end = meridiem_end;
  {
    std::size_t z = clock_end < text.size() && text[clock_end] == ' ' ? clock_end + 1 : clock_end;
    std::size_t e = z;
    for (const std::string_view name : {"UTC", "GMT", "Z"})
      if (text.substr(z, name.size()) == name) {
        e = z + name.size();
        break;
      }
    if (e == z && z < text.size() && (text[z] == '+' || text[z] == '-')) {
      std::size_t j = digits(z + 1, 2, 2);
      if (j != std::string_view::npos) {
        if (j < text.size() && text[j] == ':') j = digits(j + 1, 2, 2);
        else if (j + 1 < text.size() && digit(text[j])) j = digits(j, 2, 2);
        if (j != std::string_view::npos) e = j;
      }
    }
    if (e > z && (e == text.size() || text[e] == ' ' || text[e] == ',')) {
      zone = text.substr(z, e - z);
      clock_end = e;
    }
  }
  std::size_t date_begin = clock_end;
  while (date_begin < text.size() && (text[date_begin] == ' ' || text[date_begin] == ',')) ++date_begin;
  if (date_begin == clock_end || date_begin >= text.size()) return std::nullopt;
  if (!letter(text[date_begin]) && !digit(text[date_begin])) return std::nullopt;
  // A trailing offset or zone name stays last: after a blank, or joined.
  const auto rest = text.substr(date_begin);
  std::size_t tail = rest.size();
  char joined_sign = '\0';
  for (const std::string_view name : {"Z", "UTC", "GMT"})
    if (rest.size() > name.size() && rest.ends_with(name) &&
        !(name == "Z" && letter(rest[rest.size() - 2])))
      tail = rest.size() - name.size();
  if (tail == rest.size()) {
    std::size_t j = rest.size();
    while (j > 0 && (digit(rest[j - 1]) || rest[j - 1] == ':')) --j;
    if (j > 1 && (rest[j - 1] == '+' || rest[j - 1] == '-') && rest.size() - j >= 2) {
      if (rest[j - 2] == ' ') {
        tail = j - 1;
      } else if (digit(rest[j - 2]) &&
                 (rest[j - 1] == '+' || std::count(rest.begin(), rest.begin() + static_cast<std::ptrdiff_t>(j - 1), '-') != 1)) {
        // Joined: "+01", "+0100" or "+01:00"; a "-" after a dashed date's
        // third part ("2020-01-05-0500"), or after a date without dashes.
        const auto body = rest.substr(j);
        const bool shaped = (body.size() == 2 || body.size() == 4) ? body.find(':') == std::string_view::npos
                                                                   : body.size() == 5 && body[2] == ':' &&
                                                                         body.find(':', 3) == std::string_view::npos;
        if (!shaped) return std::nullopt;
        tail = j - 1;
        joined_sign = rest[j - 1];
      }
    }
  }
  std::size_t date_end = date_begin + tail;
  while (date_end > date_begin && text[date_end - 1] == ' ') --date_end;
  const bool joined = date_end < text.size() && text[date_end] != ' ';
  const auto date = text.substr(date_begin, date_end - date_begin);
  if (date.empty()) return std::nullopt;
  const bool named = std::any_of(date.begin(), date.end(), letter);
  // "10:30,2020-01-05" is 10:30:12.12 today: one comma joining a clock
  // without a fraction to the date ("10:30,,2020-01-05" reads); after an
  // offset one comma joined to the date fails too ("10:30 +01:00,2020-01-05";
  // "10:30 +01:00, 2020-01-05" and "10:30Z,2020-01-05" read).
  if (clock_end == k && !fraction && date_begin == k + 1 && text[k] == ',' && digit(text[date_begin])) return std::nullopt;
  if (!zone.empty() && (zone[0] == '+' || zone[0] == '-') && date_begin == clock_end + 1 &&
      text[clock_end] == ',' && digit(text[date_begin]))
    return std::nullopt;
  // One zone: before the date or after it.
  if (!zone.empty() && date_end < text.size()) return std::nullopt;
  char separator = '\0';
  if (named) {
    // Month and weekday names (three letters or more, a trailing `.`
    // allowed) among numbers; exactly one month name.
    static constexpr std::array<std::string_view, 12> kMonths{
        "january", "february", "march", "april", "may", "june",
        "july", "august", "september", "october", "november", "december"};
    static constexpr std::array<std::string_view, 7> kDays{
        "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"};
    const auto matches = [](std::string_view word, std::string_view full) {
      if (word == "sept" && full == "september") return true;
      return word.size() >= 3 && (word.size() == 3 || word == full) && full.substr(0, word.size()) == word;
    };
    int months = 0;
    for (std::size_t i = 0; i < date.size();) {
      const char ch = date[i];
      if (digit(ch) || ch == ' ' || ch == ',' || ch == '-' || ch == '/' || ch == '.') {
        ++i;
        continue;
      }
      if (!letter(ch)) return std::nullopt;
      std::size_t j = i;
      std::string word;
      while (j < date.size() && letter(date[j]))
        word.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(date[j++]))));
      bool month = false, day = false;
      for (const auto full : kMonths) month = month || matches(word, full);
      for (const auto full : kDays) day = day || matches(word, full);
      if (!month && !day) return std::nullopt;
      months += month ? 1 : 0;
      i = j;
    }
    if (months != 1) return std::nullopt;
  } else {
    // One kind of separator ("10:30, 31/5-1999" fails).
    for (const char ch : date) {
      if (digit(ch)) continue;
      if (ch != '-' && ch != '/' && ch != '.' && ch != ' ') return std::nullopt;
      if (separator != '\0' && ch != separator) return std::nullopt;
      separator = ch;
    }
  }
  if (joined && (separator == ' ' || named)) {
    // A zone or offset joined to the last of blank-separated numbers reads
    // only when that number could be a day or month ("10:00 1960 07 05Z"
    // reads; "10:00 05 07 1960Z" and "10:30 2020 01 05-0500" fail).
    std::size_t last = date.find_last_not_of("0123456789");
    last = last == std::string_view::npos ? 0 : last + 1;
    while (last + 1 < date.size() && date[last] == '0') ++last;
    if (last >= date.size() || date.size() - last > 2 || std::stoi(std::string(date.substr(last))) > 31 ||
        joined_sign == '-')
      return std::nullopt;
  }
  std::string reordered = std::string(date) + " " + std::string(clock);
  if (!zone.empty()) reordered += " " + std::string(zone);
  if (date_end < text.size()) {
    std::size_t from = date_end;
    while (from < text.size() && text[from] == ' ') ++from;
    reordered += " " + std::string(text.substr(from));
  }
  return reordered;
}

std::optional<NormalizedTimestamp> normalize_reference_timestamp(std::string_view text,
                                                                 bool allow_year_zero = false) {
  if (auto shaped = normalize_reference_timestamp_text(text, allow_year_zero, false)) return shaped;
  if (const auto reordered = reference_clock_first(text)) {
    auto shaped = normalize_reference_timestamp_text(*reordered, false, true);
    if (shaped) {
      shaped->iso_path = false;
      return shaped;
    }
  }
  // Separators dateutil skips (review AA1-5); such a cell never takes the ISO path.
  const auto skipped = skip_dateutil_separators(text);
  if (!skipped) return std::nullopt;
  auto shaped = normalize_reference_timestamp_text(*skipped, allow_year_zero, true);
  if (shaped) shaped->iso_path = false;
  return shaped;
}

// The digits of the seconds fraction of a timestamp text: those after the
// first '.' or ',' that follows the clock's first ':' (a date may use '.' as
// its separator, "2024.10.09 06:17:12.186788426").
std::size_t timestamp_fraction_digits(std::string_view text) {
  const auto colon = text.find(':');
  if (colon == std::string_view::npos) return 0;
  const auto dot = text.find_first_of(".,", colon);
  if (dot == std::string_view::npos) return 0;
  std::size_t end = dot + 1;
  while (end < text.size() && std::isdigit(static_cast<unsigned char>(text[end]))) ++end;
  return end - dot - 1;
}

// pandas' to_datetime(format="mixed") on a cell of digits and the
// separators ` `, `.`, `/`, `-`, `;` and `'` that the shapes above leave
// out: partial dates ("2020-01", "07/2020", "2020", "2020.5"), compact ones
// ("20200101", "202001011230", "250677" as DDMMYY), dates without a year
// ("07-12" is 0001-07-12), numbers led by a zero ("007" is 0001-01-07,
// "039" 2039-01-01) and three numbers with mixed separators ("03.24-2020")
// (round BE, observed black-box and modelled against pandas on 30,000
// cells; see review-harness/round-be pdmodel.py). In that order:
// - the ISO path: YYYY, YYYY<s>M[M] and YYYY<s>M[M]<s>D[D] with one of
//   `-`, `/`, `.` and a space as <s>, leading blanks allowed, or YYYYMMDD;
// - a cell not led by `0` that reads fully as a number below 1000 is "not
//   likely a datetime";
// - MM<s>DD<s>YYYY (one-digit M or D too) with any mix of those separators,
//   or MM<s>YYYY without `.`, for a year from 1000: month first unless the
//   month cannot be one;
// - a four-character cell int() reads (blanks around digits) is a year;
// - dateutil: tokens of digits (one `.` makes a decimal; more, or a trailing
//   one, split it), six digits DDMMYY-like, 8/12/14 digits YYYYMMDD[HHMM[SS]],
//   a number joined by `-`, `/` or `.` kept as text (more than two digits is
//   the year), a standalone number by value (above 100 the year), then one
//   number a day (above 31 the year), two month-day (one above 31 the
//   year), three as for the long dates; a two-digit year without its
//   century in the window around today; missing parts from 0001-01-01.
// Year 0 and negative years (pandas' ISO path; a cell led by `/`, `.` or
// `-`), a `,` (dateutil's decimal comma), clocks HHMMSS[.ss] and offsets
// after a compact clock are left out (nullopt; declared). Returns "YYYY-MM-DD[ HH:MM:SS]".
std::optional<std::string> reference_numeric_cell_date(std::string_view text) {
  if (text.empty()) return std::nullopt;
  for (const char ch : text)
    if (!std::isdigit(static_cast<unsigned char>(ch)) && ch != ' ' && ch != '.' && ch != '/' && ch != '-' &&
        ch != ';' && ch != '\'')
      return std::nullopt;
  const auto digit = [](char ch) { return ch >= '0' && ch <= '9'; };
  const auto all_digits = [&](std::string_view part) {
    return !part.empty() && std::all_of(part.begin(), part.end(), digit);
  };
  const auto number_of = [](std::string_view part) {
    long long value = 0;
    for (const char ch : part) value = std::min<long long>(value * 10 + (ch - '0'), 1'000'000'000'000LL);
    return value;
  };
  const auto valid = [](long long y, long long m, long long d) {
    return y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 &&
           d <= month_days(static_cast<int>(y), static_cast<int>(m));
  };
  const auto spell = [](long long y, long long m, long long d, std::optional<std::array<long long, 3>> clock) {
    char buffer[48];
    if (clock)
      std::snprintf(buffer, sizeof(buffer), "%04lld-%02lld-%02lld %02lld:%02lld:%02lld", y, m, d, (*clock)[0],
                    (*clock)[1], (*clock)[2]);
    else
      std::snprintf(buffer, sizeof(buffer), "%04lld-%02lld-%02lld", y, m, d);
    return std::string(buffer);
  };
  // pandas' ISO path.
  {
    std::size_t at = 0;
    while (at < text.size() && text[at] == ' ') ++at;
    const auto rest = text.substr(at);
    // A cell led by `/`, `.` or `-` can be a negative year or pandas' year 0
    // ("/08" is 0000-08-01): left out (declared).
    if (!rest.empty() && (rest.front() == '-' || rest.front() == '/' || rest.front() == '.')) return std::nullopt;
    if (rest.size() >= 4 && all_digits(rest.substr(0, 4))) {
      const auto year = number_of(rest.substr(0, 4));
      std::optional<std::array<long long, 3>> iso;
      if (rest.size() == 4) {
        iso = std::array<long long, 3>{year, 1, 1};
      } else if (rest.size() == 8 && at == 0 && all_digits(rest)) {
        iso = std::array<long long, 3>{year, number_of(rest.substr(4, 2)), number_of(rest.substr(6, 2))};
      } else if (rest[4] == '-' || rest[4] == '/' || rest[4] == '.' || rest[4] == ' ') {
        const char separator = rest[4];
        std::size_t end = 5;
        while (end < rest.size() && digit(rest[end]) && end - 5 < 3) ++end;
        const auto month = rest.substr(5, end - 5);
        if (!month.empty() && month.size() <= 2) {
          if (end == rest.size()) {
            iso = std::array<long long, 3>{year, number_of(month), 1};
          } else if (rest[end] == separator) {
            const auto day = rest.substr(end + 1);
            if (all_digits(day) && day.size() <= 2)
              iso = std::array<long long, 3>{year, number_of(month), number_of(day)};
          }
        }
      }
      if (iso) {
        const auto [y, m, d] = *iso;
        if (y == 0 && valid(1, m, d)) return std::nullopt;  // year 0 (declared)
        if (valid(y, m, d)) return spell(y, m, d, std::nullopt);
      }
    }
  }
  // "Given date string ... not likely a datetime".
  if (text.front() != '0') {
    std::size_t first = 0, last = text.size();
    while (first < last && text[first] == ' ') ++first;
    while (last > first && text[last - 1] == ' ') --last;
    auto body = text.substr(first, last - first);
    std::size_t at = 0;
    if (at < body.size() && body[at] == '-') ++at;
    std::size_t integral = 0, fraction = 0;
    while (at < body.size() && digit(body[at])) { ++at; ++integral; }
    bool dot = false;
    if (at < body.size() && body[at] == '.') {
      dot = true;
      ++at;
      while (at < body.size() && digit(body[at])) { ++at; ++fraction; }
    }
    if (at == body.size() && (integral > 0 || (dot && fraction > 0)) &&
        std::strtod(std::string(body).c_str(), nullptr) < 1000)
      return std::nullopt;
  }
  // pandas' delimited dates.
  {
    const auto separator = [](char ch) { return ch == ' ' || ch == '/' || ch == '-' || ch == '.'; };
    const auto field = [&](std::size_t from, std::size_t width) -> long long {
      if (from + width > text.size()) return -1;
      const auto part = text.substr(from, width);
      return all_digits(part) ? number_of(part) : -1;
    };
    const auto n = text.size();
    long long month = -1, day = 1, year = -1;
    bool matched = true, swap = true;
    if (n == 10 && separator(text[2]) && separator(text[5])) {
      month = field(0, 2); day = field(3, 2); year = field(6, 4);
    } else if (n == 9 && separator(text[1]) && separator(text[4])) {
      month = field(0, 1); day = field(2, 2); year = field(5, 4);
    } else if (n == 9 && separator(text[2]) && separator(text[4])) {
      month = field(0, 2); day = field(3, 1); year = field(5, 4);
    } else if (n == 8 && separator(text[1]) && separator(text[3])) {
      month = field(0, 1); day = field(2, 1); year = field(4, 4);
    } else if (n == 7 && separator(text[2]) && text[2] != '.') {
      month = field(0, 2); year = field(3, 4); swap = false;
    } else {
      matched = false;
    }
    if (matched && month >= 0 && day >= 0 && year >= 1000) {
      if (month >= 1 && month <= 31 && day >= 1 && day <= 31 && (month <= 12 || day <= 12)) {
        if (swap && (month > 12 || (g_day_first_dates && day <= 12))) std::swap(month, day);
        if (valid(year, month, day)) return spell(year, month, day, std::nullopt);
      }
      return std::nullopt;
    }
  }
  // A four-character cell int() reads is a year.
  if (text.size() == 4) {
    std::size_t first = 0, last = 4;
    while (first < last && text[first] == ' ') ++first;
    while (last > first && text[last - 1] == ' ') --last;
    const auto body = text.substr(first, last - first);
    if (all_digits(body)) {
      const auto year = number_of(body);
      if (year >= 1 && year <= 9999) return spell(year, 1, 1, std::nullopt);
    }
  }
  // dateutil.
  std::vector<std::string> tokens;
  for (std::size_t at = 0; at < text.size();) {
    if (!digit(text[at])) {
      tokens.emplace_back(1, text[at]);
      ++at;
      continue;
    }
    std::size_t end = at;
    while (end < text.size() && (digit(text[end]) || text[end] == '.')) ++end;
    const auto token = text.substr(at, end - at);
    const auto dots = static_cast<std::size_t>(std::count(token.begin(), token.end(), '.'));
    if (dots > 1 || (dots == 1 && token.back() == '.')) {
      std::size_t from = 0;
      for (std::size_t i = 0; i <= token.size(); ++i)
        if (i == token.size() || token[i] == '.') {
          if (i > from) tokens.emplace_back(token.substr(from, i - from));
          if (i < token.size()) tokens.emplace_back(".");
          from = i + 1;
        }
    } else {
      tokens.emplace_back(token);
    }
    at = end;
  }
  const auto jump = [](const std::string& token) {
    return token == " " || token == "." || token == ";" || token == "-" || token == "/" || token == "'";
  };
  std::vector<long long> ymd;
  std::optional<std::size_t> year_index;
  bool century = false;
  std::optional<long long> hour, minute, second;
  const auto strict_int = [&](std::string_view part) -> std::optional<long long> {
    if (!all_digits(part)) return std::nullopt;
    return number_of(part);
  };
  const auto label_year = [&]() {
    if (year_index) return false;
    year_index = ymd.size() - 1;
    return true;
  };
  const auto append_text = [&](std::string_view part, bool year_label = false) {
    const auto value = strict_int(part);
    if (!value) return false;
    if (part.size() > 2) {
      century = true;
      year_label = true;
    }
    ymd.push_back(*value);
    return !year_label || label_year();
  };
  const auto append_value = [&](double value) {
    const bool year_label = value > 100;
    if (year_label) century = true;
    ymd.push_back(value >= 1e12 ? 1'000'000'000'000LL : static_cast<long long>(value));
    return !year_label || label_year();
  };
  const auto n = tokens.size();
  for (std::size_t i = 0; i < n; ++i) {
    const auto& token = tokens[i];
    if (!digit(token.front())) {
      if (token == "-" && hour) return std::nullopt;  // an offset sign (declared)
      if (!jump(token)) return std::nullopt;
      continue;
    }
    const double value = std::strtod(token.c_str(), nullptr);
    const auto li = token.size();
    if (ymd.size() == 3 && (li == 2 || li == 4) && !hour) {
      hour = strict_int(std::string_view(token).substr(0, 2));
      if (!hour) return std::nullopt;
      if (li == 4) {
        minute = strict_int(std::string_view(token).substr(2));
        if (!minute) return std::nullopt;
      }
    } else if (li == 6 || (li > 6 && token.find('.') == 6)) {
      if (!ymd.empty() || token.find('.') != std::string::npos) return std::nullopt;  // a clock (declared)
      const std::string_view s = token;
      if (!append_text(s.substr(0, 2)) || !append_text(s.substr(2, 2)) || !append_text(s.substr(4)))
        return std::nullopt;
    } else if (li == 8 || li == 12 || li == 14) {
      const std::string_view s = token;
      if (!append_text(s.substr(0, 4), true) || !append_text(s.substr(4, 2)) || !append_text(s.substr(6, 2)))
        return std::nullopt;
      if (li > 8) {
        hour = strict_int(s.substr(8, 2));
        minute = strict_int(s.substr(10, 2));
        if (!hour || !minute) return std::nullopt;
        if (li > 12) {
          second = strict_int(s.substr(12));
          if (!second) return std::nullopt;
        }
      }
    } else if (i + 1 < n && (tokens[i + 1] == "-" || tokens[i + 1] == "/" || tokens[i + 1] == ".")) {
      const auto separator = tokens[i + 1];
      if (!append_text(token)) return std::nullopt;
      if (i + 2 < n && !jump(tokens[i + 2])) {
        if (!all_digits(tokens[i + 2]) || !append_text(tokens[i + 2])) return std::nullopt;
        if (i + 3 < n && tokens[i + 3] == separator) {
          if (i + 4 >= n || !append_text(tokens[i + 4])) return std::nullopt;
          i += 2;
        }
        ++i;
      }
      ++i;
    } else if (i + 1 >= n || jump(tokens[i + 1])) {
      if (!append_value(value)) return std::nullopt;
      ++i;
    } else if (value >= 1 && value <= 31 && ymd.size() < 3) {
      if (!append_value(value)) return std::nullopt;
    } else {
      return std::nullopt;
    }
  }
  if (ymd.size() > 3 || (ymd.empty() && !hour)) return std::nullopt;
  std::optional<long long> y, m, d;
  if (ymd.size() == 1 && year_index) {
    y = ymd[0];
  } else if (ymd.size() == 1) {
    if (ymd[0] > 31) y = ymd[0];
    else d = ymd[0];
  } else if (ymd.size() == 2) {
    if (ymd[0] > 31) { y = ymd[0]; m = ymd[1]; }
    else if (ymd[1] > 31) { m = ymd[0]; y = ymd[1]; }
    else { m = ymd[0]; d = ymd[1]; }
  } else if (ymd.size() == 3) {
    if (ymd[0] > 31 || year_index == std::size_t{0}) { y = ymd[0]; m = ymd[1]; d = ymd[2]; }
    else if (ymd[0] > 12 || (g_day_first_dates && ymd[1] <= 12)) { d = ymd[0]; m = ymd[1]; y = ymd[2]; }
    else { m = ymd[0]; d = ymd[1]; y = ymd[2]; }
  }
  if (y && *y < 100 && !century) y = expand_two_digit_year(static_cast<unsigned>(*y));
  const long long year = y.value_or(1), month = m.value_or(1), day = d.value_or(1);
  if (!valid(year, month, day)) return std::nullopt;
  if (!hour) return spell(year, month, day, std::nullopt);
  const std::array<long long, 3> clock{*hour, minute.value_or(0), second.value_or(0)};
  if (clock[0] > 23 || clock[1] > 59 || clock[2] > 59) return std::nullopt;
  return spell(year, month, day, clock);
}

// The stored text of a present CSV cell, and whether pandas needs nanosecond
// resolution for it (an ISO-path cell with more than six fraction digits).
struct ReferenceTimestamp {
  std::string text;
  bool nanosecond_fraction = false;
};

// Returns the timestamp to store for a present CSV cell, or nullopt when the
// reference conversion would fail for it.
// `padded` tells that the source cell ended in white space the importer
// trimmed, which matters after an hour-only offset. `numeric_cells` reads
// the all-numeric shapes of reference_numeric_cell_date too, as pandas does
// for a cell of a text column (read_csv keeps a column of numbers as
// numbers, which format_dataframe does not convert).
std::optional<ReferenceTimestamp> general_reference_timestamp(const std::string& value,
                                                              bool padded) {
  const auto digits = timestamp_fraction_digits(value);
  if (const auto exact = parse_timestamp_exact(value)) {
    // Year 0 (a wall clock before 0001-01-01) is held only on pandas' ISO
    // path; dateutil rejects it, so a lowercase `t` or `z` or an hour-only
    // offset before white space makes the cell unconvertible.
    constexpr std::int64_t kYearOneSeconds = -62135596800;
    if (exact->seconds + std::int64_t{exact->offset_minutes} * 60 < kYearOneSeconds) {
      const auto zero = normalize_reference_timestamp(padded ? value + " " : value, true);
      if (zero && !zero->iso_path) return std::nullopt;
    }
    if (digits <= 6) return ReferenceTimestamp{value, false};
    // A shape outside the ISO path (a lowercase `t` or `z`, an hour-only
    // offset before white space) goes through dateutil, which keeps
    // microseconds only (but see the zero-microseconds rule in
    // normalize_reference_timestamp); the normalized spelling truncates it.
    auto normalized = normalize_reference_timestamp(padded ? value + " " : value);
    if (!normalized || normalized->iso_path || !parse_timestamp_exact(normalized->text))
      return ReferenceTimestamp{value, true};
    return ReferenceTimestamp{std::move(normalized->text), normalized->nanosecond};
  }
  auto normalized = normalize_reference_timestamp(padded ? value + " " : value);
  if (normalized && parse_timestamp_exact(normalized->text))
    return ReferenceTimestamp{std::move(normalized->text), normalized->nanosecond};
  return std::nullopt;
}

// Whether a cell is a time as most tables write it, "2024-03-01 08:15:00"
// (its seconds may be missing, a `T` may stand for the space) or a date
// alone, in the years a nanosecond column holds whole: reference_timestamp
// keeps such a text as it is, whatever the column's other cells are
// (round NE: read without the general grammar).
bool plain_iso_time(std::string_view text) {
  const auto size = text.size();
  if (size != 10 && size != 16 && size != 19) return false;
  const auto two = [&](std::size_t at) {
    const unsigned tens = static_cast<unsigned char>(text[at]) - unsigned{'0'};
    const unsigned ones = static_cast<unsigned char>(text[at + 1]) - unsigned{'0'};
    return tens < 10 && ones < 10 ? tens * 10 + ones : 100U;
  };
  if (text[4] != '-' || text[7] != '-') return false;
  const unsigned century = two(0), rest = two(2), month = two(5), day = two(8);
  if (century > 99 || rest > 99) return false;
  const unsigned year = century * 100 + rest;
  if (year < 1678 || year > 2261 || month < 1 || month > 12 || day < 1) return false;
  if (day > 28) {
    static constexpr std::array<unsigned char, 12> kDays{31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
    const bool leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    if (day > kDays[month - 1] + (month == 2 && leap ? 1U : 0U)) return false;
  }
  if (size == 10) return true;
  if ((text[10] != ' ' && text[10] != 'T') || text[13] != ':' || two(11) > 23 || two(14) > 59) return false;
  return size == 16 || (text[16] == ':' && two(17) <= 59);
}

std::optional<ReferenceTimestamp> reference_timestamp(const std::string& value,
                                                      bool padded = false, bool numeric_cells = false) {
  if (!padded && plain_iso_time(value)) return ReferenceTimestamp{value, false};
  auto general = general_reference_timestamp(value, padded);
  if (!numeric_cells) return general;
  // pandas' ISO path is the general grammar's ("0047 01 08 19" is year 47
  // at 19:00); dateutil's reading of the other all-numeric cells is
  // modelled whole by reference_numeric_cell_date (a year joined to a
  // trailing `/` keeps its century, "9 7 0001/" is year 1). Where both read
  // the same instant, the general spelling is kept ("01/02/2024" stays
  // "2024-01-02 00:00:00").
  if (general) {
    const auto shape = normalize_reference_timestamp(padded ? value + " " : value);
    if (shape && shape->iso_path) return general;
  }
  auto date = reference_numeric_cell_date(padded ? value + " " : value);
  if (!date) return general;
  if (general) {
    const auto a = parse_timestamp_exact(general->text), b = parse_timestamp_exact(*date);
    if (a && b && a->seconds == b->seconds && a->offset_minutes == b->offset_minutes &&
        a->nanoseconds == b->nanoseconds)
      return general;
  }
  return ReferenceTimestamp{std::move(*date), false};
}

// pandas holds nanosecond timestamps in int64: from 1677-09-21
// 00:12:43.145224193 to 2262-04-11 23:47:16.854775807. Both the wall clock
// and the UTC instant of a cell must fit once the column needs them.
bool outside_nanosecond_range(const std::string& text) {
  const auto parsed = parse_timestamp_exact(text);
  if (!parsed) return false;
  constexpr std::int64_t kMinSeconds = -9223372037, kMaxSeconds = 9223372036;
  const auto outside = [](std::int64_t seconds, std::uint32_t nanoseconds) {
    return seconds < kMinSeconds || (seconds == kMinSeconds && nanoseconds < 145224193u) ||
           seconds > kMaxSeconds || (seconds == kMaxSeconds && nanoseconds > 854775807u);
  };
  return outside(parsed->seconds, parsed->nanoseconds) ||
         outside(parsed->seconds + std::int64_t{parsed->offset_minutes} * 60,
                 parsed->nanoseconds);
}

// --- Reference case-id typing ------------------------------------------------
// read_csv + format_dataframe identify a case by the text of its case-id cell
// after pandas has typed the whole column and format_dataframe has converted
// it to strings. The rules below reproduce that observed behaviour (pandas
// 3.0.5, checked by differential fuzzing): "007", "+7" and "7" are one case
// "7"; an NA cell turns an integer column into floats ("1.0"); floats print
// as Python's repr; true/false spellings print as "True"/"False"; anything
// else keeps its text. Which cells count as missing also depends on the type.

bool is_space_ascii(char ch) {
  return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\v' || ch == '\f' ||
         ch == '\r';
}

bool is_digit_ascii(char ch) { return ch >= '0' && ch <= '9'; }

bool equals_ascii_ignoring_case(std::string_view text, std::string_view lower) {
  if (text.size() != lower.size()) return false;
  for (std::size_t i = 0; i < text.size(); ++i)
    if (std::tolower(static_cast<unsigned char>(text[i])) != lower[i])
      return false;
  return true;
}

// An integer-shaped cell: optional whitespace, sign and digits, then optional
// whitespace. A digit run too large for the target range counts as an
// overflow only when nothing (not even whitespace) follows it.
enum class IntegerCell { kNotInteger, kFits, kOverflow };

struct IntegerToken {
  bool negative = false;
  std::string_view digits;
  bool trailing = false;  // anything after the digit run
  bool tail_is_space = true;
};

std::optional<IntegerToken> integer_token(std::string_view text,
                                          bool allow_minus) {
  std::size_t pos = 0;
  while (pos < text.size() && is_space_ascii(text[pos])) ++pos;
  IntegerToken token;
  if (pos < text.size() && (text[pos] == '+' || (allow_minus && text[pos] == '-'))) {
    token.negative = text[pos] == '-';
    ++pos;
  }
  const auto start = pos;
  while (pos < text.size() && is_digit_ascii(text[pos])) ++pos;
  if (pos == start) return std::nullopt;
  token.digits = text.substr(start, pos - start);
  token.trailing = pos < text.size();
  for (auto i = pos; i < text.size(); ++i)
    if (!is_space_ascii(text[i])) token.tail_is_space = false;
  return token;
}

// The digit run's value when it does not exceed `limit`.
std::optional<std::uint64_t> bounded_value(std::string_view digits,
                                           std::uint64_t limit) {
  std::uint64_t value = 0;
  for (const char ch : digits) {
    const auto digit = static_cast<std::uint64_t>(ch - '0');
    if (value > (limit - digit) / 10) return std::nullopt;
    value = value * 10 + digit;
  }
  return value;
}

IntegerCell signed_cell(std::string_view text, std::int64_t& value) {
  const auto token = integer_token(text, true);
  if (!token || !token->tail_is_space) return IntegerCell::kNotInteger;
  constexpr std::uint64_t kMinMagnitude = std::uint64_t{1} << 63;
  const auto magnitude = bounded_value(
      token->digits, token->negative ? kMinMagnitude : kMinMagnitude - 1);
  if (!magnitude)
    return token->trailing ? IntegerCell::kNotInteger : IntegerCell::kOverflow;
  if (!token->negative)
    value = static_cast<std::int64_t>(*magnitude);
  else
    value = *magnitude == kMinMagnitude ? INT64_MIN
                                        : -static_cast<std::int64_t>(*magnitude);
  return IntegerCell::kFits;
}

// Unsigned reading used once a column has a too-large signed integer. A cell
// beginning with '-' is only noted as signed.
struct UnsignedScan {
  bool saw_minus = false;
  bool saw_above_int64 = false;
  bool saw_na = false;
};

IntegerCell unsigned_cell(std::string_view text, UnsignedScan& scan,
                          std::uint64_t& value) {
  const auto first = text.find_first_not_of(" \t\n\v\f\r");
  if (first != std::string_view::npos && text[first] == '-') {
    scan.saw_minus = true;
    value = 0;
    return IntegerCell::kFits;
  }
  const auto token = integer_token(text, false);
  if (!token || !token->tail_is_space) return IntegerCell::kNotInteger;
  const auto magnitude = bounded_value(token->digits, UINT64_MAX);
  if (!magnitude)
    return token->trailing ? IntegerCell::kNotInteger : IntegerCell::kOverflow;
  value = *magnitude;
  if (value > static_cast<std::uint64_t>(INT64_MAX)) scan.saw_above_int64 = true;
  return IntegerCell::kFits;
}

// Python int() syntax in base 10: whitespace, sign, digits with single
// underscores between them. Returns the int's decimal text.
std::optional<std::string> python_int_text(std::string_view text) {
  const auto first = text.find_first_not_of(" \t\n\v\f\r");
  if (first == std::string_view::npos) return std::nullopt;
  const auto last = text.find_last_not_of(" \t\n\v\f\r");
  auto body = text.substr(first, last - first + 1);
  bool negative = false;
  if (body.front() == '+' || body.front() == '-') {
    negative = body.front() == '-';
    body.remove_prefix(1);
  }
  if (body.empty() || body.front() == '_' || body.back() == '_')
    return std::nullopt;
  std::string digits;
  for (std::size_t i = 0; i < body.size(); ++i) {
    if (body[i] == '_') {
      if (body[i - 1] == '_') return std::nullopt;
    } else if (is_digit_ascii(body[i])) {
      digits.push_back(body[i]);
    } else {
      return std::nullopt;
    }
  }
  if (digits.size() > 4300) return std::nullopt;  // Python's digit limit
  const auto nonzero = digits.find_first_not_of('0');
  if (nonzero == std::string::npos) return std::string("0");
  return (negative ? "-" : "") + digits.substr(nonzero);
}

const std::array<double, 309>& decimal_powers() {
  static const std::array<double, 309> powers = [] {
    std::array<double, 309> values{};
    for (std::size_t i = 0; i < values.size(); ++i) {
      const std::string literal = "1e" + std::to_string(i);
      std::from_chars(literal.data(), literal.data() + literal.size(), values[i]);
    }
    return values;
  }();
  return powers;
}

// The double pandas' default float reading gives a cell, or nullopt.
// Observed rules: at most 17 significant digits are kept, counted from the
// first written digit (so leading zeros use up the budget); further integer
// digits only scale the value and further fraction digits are dropped. The
// kept digits are folded into a double one at a time and then scaled by the
// remaining power of ten, which is why "0.30000000000000004" reads as 0.3.
std::optional<double> pandas_float_value(std::string_view text) {
  struct Lexed {
    bool negative = false;
    std::string kept;     // significant digits retained
    long scale = 0;       // power of ten applied to `kept`
    bool any_digit = false;
  } lexed;
  std::size_t pos = 0;
  const auto peek = [&] { return pos < text.size() ? text[pos] : '\0'; };
  while (is_space_ascii(peek())) ++pos;
  if (peek() == '+' || peek() == '-') {
    lexed.negative = peek() == '-';
    ++pos;
  }
  constexpr std::size_t kKept = 17;
  for (; is_digit_ascii(peek()); ++pos) {
    lexed.any_digit = true;
    if (lexed.kept.size() < kKept) lexed.kept.push_back(peek());
    else ++lexed.scale;
  }
  if (peek() == '.') {
    ++pos;
    for (; is_digit_ascii(peek()); ++pos) {
      lexed.any_digit = true;
      if (lexed.kept.size() < kKept) {
        lexed.kept.push_back(peek());
        --lexed.scale;
      }
    }
  }
  if (!lexed.any_digit) return std::nullopt;
  if (peek() == 'e' || peek() == 'E') {
    // An exponent may be preceded by whitespace; without digits the 'e' is
    // left unread (and the cell then fails).
    auto q = pos + 1;
    while (q < text.size() && std::isspace(static_cast<unsigned char>(text[q]))) ++q;
    bool exponent_negative = false;
    if (q < text.size() && (text[q] == '+' || text[q] == '-')) {
      exponent_negative = text[q] == '-';
      ++q;
    }
    const auto digits_start = q;
    long exponent = 0;
    constexpr long kSaturated = 1000000;  // far beyond any finite result
    for (; q < text.size() && is_digit_ascii(text[q]); ++q)
      exponent = std::min(kSaturated, exponent * 10 + (text[q] - '0'));
    if (q > digits_start) {
      lexed.scale += exponent_negative ? -exponent : exponent;
      pos = q;
    }
  }
  while (is_space_ascii(peek())) ++pos;
  if (pos < text.size()) return std::nullopt;

  double value = 0.;
  for (const char digit : lexed.kept) value = value * 10. + (digit - '0');
  if (lexed.negative) value = -value;
  const auto& powers = decimal_powers();
  if (lexed.scale > 308) {
    if (value != 0) value = value < 0 ? -HUGE_VAL : HUGE_VAL;
    else value = 0.;
  } else if (lexed.scale >= 0) {
    if (lexed.scale > 0) value *= powers[static_cast<std::size_t>(lexed.scale)];
  } else if (lexed.scale >= -308) {
    value /= powers[static_cast<std::size_t>(-lexed.scale)];
  } else if (lexed.scale >= -616) {
    value /= powers[static_cast<std::size_t>(-308 - lexed.scale)];
    value /= powers[308];
  } else {
    value = 0.;
  }
  return value;
}

std::optional<double> pandas_float_cell(std::string_view text) {
  if (auto value = pandas_float_value(text)) return value;
  for (const auto spelling : {"inf", "+inf", "infinity", "+infinity"})
    if (equals_ascii_ignoring_case(text, spelling)) return HUGE_VAL;
  for (const auto spelling : {"-inf", "-infinity"})
    if (equals_ascii_ignoring_case(text, spelling)) return -HUGE_VAL;
  return std::nullopt;
}

std::string python_float_text(double value) {
  if (std::isinf(value)) return value > 0 ? "inf" : "-inf";
  return filtering_float_repr(value);
}

// The text each cell of one column has after read_csv's typing and
// format_dataframe's string conversion (used for the case-id and activity
// columns); nullopt is a missing cell, whose row the reference drops.
// `values`, when given, marks cells that are never NA: an NA spelling that
// only trimming exposed (" NA"), which read_csv keeps as text (review Z1-4).
ReferenceCsvColumn infer_reference_column(
    const std::vector<std::string>& cells,
    const std::vector<char>* values = nullptr,
    bool* literal_text = nullptr,
    bool texts = true) {
  const auto count = cells.size();
  // Without `texts` a present cell holds an empty text: the caller reads the
  // kind and which cells are present only (round LY: printing every number
  // of every extra column again was most of their typing).
  const auto text_of = [&](auto&& make) -> std::string {
    if (!texts) return std::string{};
    return make();
  };
  using Column = std::vector<std::optional<std::string>>;
  using Kind = ReferenceCsvColumnKind;
  const auto na = [&](std::size_t i) {
    return !(values && (*values)[i] != 0) && is_reference_na_token(cells[i]);
  };
  // Every cell's text as written, NA spellings included (pandas 3 reads
  // such a column as str).
  const auto literal = [&] {
    if (literal_text) *literal_text = true;
    return Column(cells.begin(), cells.end());
  };
  // A column read as Python ints (NA cells missing), when every cell is one.
  const auto python_ints = [&]() -> std::optional<Column> {
    Column column(count);
    for (std::size_t i = 0; i < count; ++i) {
      if (na(i)) continue;
      auto text = python_int_text(cells[i]);
      if (!text) return std::nullopt;
      column[i] = std::move(*text);
    }
    return column;
  };

  // Signed 64-bit integers: the first non-NA cell that is not one decides.
  bool integer_overflow = false;
  {
    std::vector<std::int64_t> values(count);
    std::size_t missing = 0;
    std::optional<IntegerCell> first_failure;
    for (std::size_t i = 0; i < count && !first_failure; ++i) {
      if (na(i)) {
        ++missing;
        continue;
      }
      const auto cell = signed_cell(cells[i], values[i]);
      if (cell != IntegerCell::kFits) first_failure = cell;
    }
    if (!first_failure) {
      Column column(count);
      for (std::size_t i = 0; i < count; ++i) {
        if (na(i)) continue;
        if (missing == 0) {
          column[i] = text_of([&] { return std::to_string(values[i]); });
        } else if (values[i] != INT64_MIN) {
          // NA upcasts the column to float; INT64_MIN reads as NA too.
          column[i] = text_of([&] { return python_float_text(static_cast<double>(values[i])); });
        }
      }
      return {missing == 0 ? Kind::kInteger : Kind::kFloat, std::move(column)};
    }
    integer_overflow = *first_failure == IntegerCell::kOverflow;
  }

  // A too-large signed integer: read the column as unsigned 64-bit integers.
  if (integer_overflow) {
    UnsignedScan scan;
    std::vector<std::uint64_t> values(count);
    std::optional<IntegerCell> first_failure;
    for (std::size_t i = 0; i < count && !first_failure; ++i) {
      if (na(i)) {
        scan.saw_na = true;
        continue;
      }
      const auto cell = unsigned_cell(cells[i], scan, values[i]);
      if (cell != IntegerCell::kFits) first_failure = cell;
    }
    // Python ints and literal text both make an object column.
    const auto ints_or_literal = [&] {
      if (auto column = python_ints()) return ReferenceCsvColumn{Kind::kObject, *column};
      return ReferenceCsvColumn{Kind::kObject, literal()};
    };
    if (first_failure == IntegerCell::kOverflow) return ints_or_literal();
    if (!first_failure) {
      // Values above the signed range cannot share a column with NA or
      // negative cells: the column then keeps its text unfiltered.
      if (scan.saw_above_int64 && (scan.saw_na || scan.saw_minus))
        return {Kind::kObject, literal()};
      if (scan.saw_minus) return ints_or_literal();
      Column column(count);
      for (std::size_t i = 0; i < count; ++i) column[i] = text_of([&] { return std::to_string(values[i]); });
      return {Kind::kInteger, std::move(column)};
    }
    // Otherwise a non-integer cell: continue with floats.
  }

  // Floats.
  {
    Column column(count);
    bool all = true;
    for (std::size_t i = 0; i < count && all; ++i) {
      if (na(i)) continue;
      if (const auto value = pandas_float_cell(cells[i]))
        column[i] = text_of([&] { return python_float_text(*value); });
      else
        all = false;
    }
    if (all) return {Kind::kFloat, std::move(column)};
  }

  // Booleans (any letter case).
  {
    Column column(count);
    bool all = true;
    for (std::size_t i = 0; i < count && all; ++i) {
      if (na(i)) continue;
      if (equals_ascii_ignoring_case(cells[i], "true")) column[i] = "True";
      else if (equals_ascii_ignoring_case(cells[i], "false")) column[i] = "False";
      else all = false;
    }
    if (all) return {Kind::kBoolean, std::move(column)};
  }

  // Text, NA cells missing.
  Column column(count);
  for (std::size_t i = 0; i < count; ++i)
    if (!na(i)) column[i] = text_of([&] { return cells[i]; });
  return {Kind::kText, std::move(column)};
}

}  // namespace

namespace {

// A number written with a decimal comma, as European spreadsheet exports
// write them ("20.000,00", "-9,6", "1 234,5"): the text pandas would read
// as the same number ("20000.00"), or nullopt. Thousands are grouped by
// dots, spaces or (narrow) no-break spaces, three digits a group, the same
// separator throughout; `comma` tells whether the cell had a decimal comma.
std::optional<std::string> decimal_comma_number(std::string_view text, bool& comma) {
  comma = false;
  std::string out;
  std::size_t i = 0;
  if (i < text.size() && (text[i] == '+' || text[i] == '-')) {
    if (text[i] == '-') out.push_back('-');
    ++i;
  }
  const auto digits = [&](std::size_t from) {
    std::size_t end = from;
    while (end < text.size() && text[end] >= '0' && text[end] <= '9') ++end;
    return end - from;
  };
  const auto lead = digits(i);
  if (lead == 0) return std::nullopt;
  out.append(text.substr(i, lead));
  i += lead;
  std::string_view separator;
  for (const std::string_view candidate : {std::string_view("."), std::string_view(" "),
                                           std::string_view("\xC2\xA0"), std::string_view("\xE2\x80\xAF")}) {
    if (text.substr(i, candidate.size()) == candidate && digits(i + candidate.size()) == 3) {
      separator = candidate;
      break;
    }
  }
  if (!separator.empty()) {
    if (lead > 3) return std::nullopt;
    while (text.substr(i, separator.size()) == separator) {
      i += separator.size();
      if (digits(i) != 3) return std::nullopt;
      out.append(text.substr(i, 3));
      i += 3;
    }
  }
  if (i < text.size() && text[i] == ',') {
    const auto fraction = digits(i + 1);
    if (fraction == 0) return std::nullopt;
    out.push_back('.');
    out.append(text.substr(i + 1, fraction));
    i += 1 + fraction;
    comma = true;
  }
  if (i != text.size()) return std::nullopt;
  return out;
}

// Calls build(i) for every i in [0, count), on up to four threads for a large
// count (contiguous parts, so each part's rows are built in order). The
// error of the first i that fails is thrown, as if they had run in turn.
// `poll` (the cancel hook's check) runs on the calling thread only; once it
// throws the other parts stop and its error is thrown.
// How many threads read `items` items of `per_thread` each at least: up to
// four, one per core. MINERA_READ_THREADS=n sets the count regardless of
// size (the tests compare one thread with several on small files).
std::size_t read_threads(std::size_t items, std::size_t per_thread) {
  if (const char* forced = std::getenv("MINERA_READ_THREADS"); forced && *forced) {
    const auto wanted = std::strtoul(forced, nullptr, 10);
    if (wanted >= 1) return std::max<std::size_t>(1, std::min<std::size_t>({wanted, 16, std::max<std::size_t>(items, 1)}));
  }
  const std::size_t hardware = std::max(1U, std::thread::hardware_concurrency());
  return std::min<std::size_t>({4, hardware, std::max<std::size_t>(1, items / per_thread)});
}

constexpr std::size_t kRowsPerPart = 32768;

// The rows worth a thread of a table of so many columns: as many cells as in
// kRowsPerPart rows of 16 (round MX: 50,000 rows of 220 were read on one).
std::size_t rows_per_part(std::size_t columns) {
  return std::max<std::size_t>(1024, kRowsPerPart * 16 / std::max<std::size_t>(16, columns));
}

template <typename Build, typename Poll>
void run_rows_in_order(std::size_t count, std::size_t threads, const Build& build, Poll& poll) {
  if (threads <= 1) {
    for (std::size_t i = 0; i < count; ++i) {
      poll();
      build(i, 0);
    }
    return;
  }
  constexpr auto kNone = std::numeric_limits<std::size_t>::max();
  std::atomic<std::size_t> first_failure{kNone};
  std::vector<std::exception_ptr> failures(threads);
  std::vector<std::size_t> failed_at(threads, kNone);
  const std::size_t part = (count + threads - 1) / threads;
  const auto run = [&](std::size_t t) {
    const std::size_t begin = t * part, end = std::min(count, begin + part);
    for (std::size_t i = begin; i < end; ++i) {
      // A row before this one failed (or the cancel hook fired): its error
      // is the one thrown, so the rest of this part is not needed.
      if (first_failure.load(std::memory_order_relaxed) < i) return;
      try {
        if (t == 0) poll();
        build(i, t);
      } catch (...) {
        failures[t] = std::current_exception();
        failed_at[t] = i;
        auto seen = first_failure.load();
        while (i < seen && !first_failure.compare_exchange_weak(seen, i)) {}
        return;
      }
    }
  };
  std::vector<std::thread> workers;
  workers.reserve(threads - 1);
  for (std::size_t t = 1; t < threads; ++t) workers.emplace_back(run, t);
  run(0);
  for (auto& worker : workers) worker.join();
  std::size_t first = kNone, which = 0;
  for (std::size_t t = 0; t < threads; ++t)
    if (failed_at[t] < first) {
      first = failed_at[t];
      which = t;
    }
  if (first != kNone) std::rethrow_exception(failures[which]);
}

// Hands out one shared cell for the repeated texts of a column (round ML).
// One thread's: a table of the texts seen last by their hash, so a column of
// few values keeps one cell for each and a value that runs on (a case's
// attributes) is found again. A column whose texts hardly repeat stops being
// looked up.
class RepeatedCells {
 public:
  // The cell of `text`: a seen one, else what make() builds, remembered.
  template <class Make>
  SharedCell get(std::string_view text, const Make& make) {
    if (lookups_ == kTrial && hits_ < kTrial / 8) return make();
    if (cells_.empty()) cells_.resize(kSlots);
    auto& slot = cells_[std::hash<std::string_view>{}(text) % kSlots];
    if (lookups_ < kTrial) ++lookups_;
    if (slot && std::as_const(slot)->value == text) {
      if (lookups_ < kTrial) ++hits_;
      return slot;
    }
    slot = make();
    return slot;
  }

 private:
  static constexpr std::size_t kSlots = 2048;
  static constexpr std::uint32_t kTrial = 16384;
  std::vector<SharedCell> cells_;
  std::uint32_t lookups_ = 0;
  std::uint32_t hits_ = 0;
};

// What the cells of a part of a column of dates say of all of them. A type of
// its own out here: MSVC stopped with an internal error at a struct (and
// a pointer to its members) inside the generic lambda that types a column.
struct DateFacts {
  bool day_only = false, month_only = false, nanoseconds = false, outside = false;
};
DateFacts joined_date_facts(const std::vector<DateFacts>& parts) {
  DateFacts all;
  for (const DateFacts& part : parts) {
    all.day_only = all.day_only || part.day_only;
    all.month_only = all.month_only || part.month_only;
    all.nanoseconds = all.nanoseconds || part.nanoseconds;
    all.outside = all.outside || part.outside;
  }
  return all;
}

// What the cells of one column say about its type, taken as its rows are read
// (round NE: the columns were copied out and typed one after another
// afterwards, a third of the reading). A cell read_csv takes as missing is not
// added. The facts of the parts of a file join into those of the whole.
struct ColumnFacts {
  std::size_t present = 0;
  // Every cell a signed 64-bit integer up to the first that is none, and
  // whether that one is an integer too large.
  bool integers = true;
  bool overflow = false;
  bool plain_integers = true;  // each spelled as its value prints
  bool smallest_integer = false;  // INT64_MIN, which a gap turns into NaN
  bool floats = true;
  bool booleans = true;
  bool numbers = false;  // a cell that is a number
  bool plain_times = true;  // see plain_iso_time
  // Numbers as decimal commas write them, and a cell with such a comma.
  bool decimals = true;
  bool decimal_comma = false;

  void add(std::string_view text) {
    ++present;
    if (integers) {
      std::int64_t value = 0;
      const auto cell = signed_cell(text, value);
      if (cell == IntegerCell::kFits) {
        numbers = true;
        plain_times = false;
        smallest_integer = smallest_integer || value == INT64_MIN;
        if (plain_integers) {
          const auto digits = text.substr(value < 0 ? 1 : 0);
          plain_integers = is_digit_ascii(text.back()) && is_digit_ascii(digits.front()) &&
                           (digits.size() == 1 ? text.size() == 1 || value != 0 : digits.front() != '0');
        }
        return;
      }
      integers = false;
      overflow = cell == IntegerCell::kOverflow;
    }
    if (plain_times && !plain_iso_time(text)) plain_times = false;
    if (floats) {
      if (pandas_float_cell(text)) {
        numbers = true;
        return;
      }
      floats = false;
    }
    if (booleans)
      booleans = equals_ascii_ignoring_case(text, "true") || equals_ascii_ignoring_case(text, "false");
  }
  void add_decimal(std::string_view text) {
    if (!decimals || is_reference_na_token(text)) return;
    bool comma = false;
    decimals = decimal_comma_number(text, comma).has_value();
    decimal_comma = decimal_comma || comma;
  }
  // `next` holds the facts of the rows after these.
  void join(const ColumnFacts& next) {
    if (next.present == 0) return;
    if (integers && !next.integers) overflow = next.overflow;
    integers = integers && next.integers;
    booleans = booleans && next.booleans;
    present += next.present;
    plain_integers = plain_integers && next.plain_integers;
    smallest_integer = smallest_integer || next.smallest_integer;
    floats = floats && next.floats;
    numbers = numbers || next.numbers;
    plain_times = plain_times && next.plain_times;
    decimals = decimals && next.decimals;
    decimal_comma = decimal_comma || next.decimal_comma;
  }
  // A column of text, or one with an integer too large, which only all of
  // its cells together type (infer_reference_column).
  [[nodiscard]] bool told() const { return integers || !overflow; }
  [[nodiscard]] ReferenceCsvColumnKind kind(std::size_t rows) const {
    if (integers) return present == rows ? ReferenceCsvColumnKind::kInteger : ReferenceCsvColumnKind::kFloat;
    if (floats) return ReferenceCsvColumnKind::kFloat;
    if (booleans && !numbers) return ReferenceCsvColumnKind::kBoolean;
    return ReferenceCsvColumnKind::kText;
  }
};

// A column of ids as text (round LM-C150, csv_ids_as_written.hpp); nullopt for
// a cell read_csv reads as NA (`values` marks those it does not).
std::vector<std::optional<std::string>> written_ids(std::vector<std::string>&& cells, const std::vector<char>& values) {
  // Beside "1.1" and "1.10" a "1.0" is a name of its own, not the number 1.
  const bool fractions = std::ranges::any_of(cells, [](const std::string& cell) {
    const auto dot = cell.find('.');
    return dot != std::string::npos && cell.find_first_not_of("0 \t", dot + 1) != std::string::npos;
  });
  // The whole number a cell writes, without its leading zeros and ".0"; empty
  // for any other text.
  const auto whole_number = [&](std::string_view text) -> std::string_view {
    const auto digits_end = std::min(text.find_first_not_of("0123456789"), text.size());
    if (digits_end == 0) return {};
    if (digits_end < text.size() &&
        (fractions || text[digits_end] != '.' || text.find_first_not_of('0', digits_end + 1) != std::string_view::npos))
      return {};
    text = text.substr(0, digits_end);
    return text.substr(std::min(text.find_first_not_of('0'), text.size() - 1));
  };
  // The spelling of each number: without a fraction, then the longest.
  std::unordered_map<std::string, std::string> spelling;
  std::vector<std::optional<std::string>> texts(cells.size());
  for (std::size_t i = 0; i < cells.size(); ++i) {
    if (!values[i] && is_reference_na_token(cells[i])) continue;
    const auto text = trimmed_view(cells[i]);
    if (const auto number = whole_number(text); !number.empty()) {
      const auto written = text.substr(0, text.find('.'));
      auto& kept = spelling[std::string(number)];
      if (written.size() > kept.size()) kept = written;
    }
    texts[i] = std::string(text);
  }
  for (auto& text : texts)
    if (text)
      if (const auto number = whole_number(*text); !number.empty()) text = spelling.find(std::string(number))->second;
  return texts;
}

// Calls part(t, begin, end) for `threads` parts of [0, count) in order, each
// on a thread of its own (the first on this one). bounds(t) is where part t
// begins. The first part's error is thrown once all are done.
template <typename Bounds, typename Part>
void run_parts(std::size_t threads, const Bounds& bounds, const Part& part) {
  std::vector<std::exception_ptr> failures(threads);
  const auto run = [&](std::size_t t) {
    try {
      part(t, bounds(t), bounds(t + 1));
    } catch (...) {
      failures[t] = std::current_exception();
    }
  };
  std::vector<std::thread> workers;
  try {
    workers.reserve(threads);
    for (std::size_t t = 1; t < threads; ++t) workers.emplace_back(run, t);
  } catch (...) {  // no room for a thread: its part runs here
  }
  run(0);
  for (std::size_t t = workers.size() + 1; t < threads; ++t) run(t);
  for (auto& worker : workers) worker.join();
  for (const auto& failure : failures)
    if (failure) std::rethrow_exception(failure);
}

// Round OW: of each text of `parts` lists (texts(t), each text once in its
// own), where it stands first: the list and the place in it. A million cases
// were looked up in one table on one thread; each thread takes the texts of
// its share of the hashes here.
template <typename Texts>
std::vector<std::vector<std::pair<std::uint32_t, std::uint32_t>>> first_of_same_text(std::size_t parts, const Texts& texts) {
  std::vector<std::vector<std::pair<std::uint32_t, std::uint32_t>>> first(parts);
  if (parts == 0) return first;
  std::vector<std::vector<std::size_t>> hashes(parts);
  const auto each = [](std::size_t t) { return t; };
  run_parts(parts, each, [&](std::size_t t, std::size_t, std::size_t) {
    const std::vector<std::string_view>& own = texts(t);
    first[t].resize(own.size());
    hashes[t].reserve(own.size());
    for (const auto& text : own) hashes[t].push_back(std::hash<std::string_view>{}(text));
  });
  run_parts(parts, each, [&](std::size_t share, std::size_t, std::size_t) {
    std::size_t count = 0;
    for (const auto& own : hashes)
      for (const auto hash : own) count += (hash >> 40) % parts == share;
    // Open addressing: a slot holds a list and a place in it, by the hash.
    std::size_t slots = 16;
    while (slots < count * 2) slots *= 2;
    constexpr std::pair<std::uint32_t, std::uint32_t> kFree{std::numeric_limits<std::uint32_t>::max(), 0};
    std::vector<std::pair<std::uint32_t, std::uint32_t>> held(slots, kFree);
    for (std::uint32_t t = 0; t < parts; ++t) {
      const std::vector<std::string_view>& own = texts(t);
      for (std::uint32_t c = 0; c < own.size(); ++c) {
        const auto hash = hashes[t][c];
        if ((hash >> 40) % parts != share) continue;
        auto slot = hash & (slots - 1);
        while (held[slot] != kFree &&
               (hashes[held[slot].first][held[slot].second] != hash || texts(held[slot].first)[held[slot].second] != own[c]))
          slot = (slot + 1) & (slots - 1);
        if (held[slot] == kFree) held[slot] = {t, c};
        first[t][c] = held[slot];
      }
    }
  });
  return first;
}

// Round OW: the places of `count` different texts in the order of their
// bytes, empty where they stand in it already. Ids begin alike ("CASE-0001"),
// so what follows their common beginning is compared as a number, eight
// bytes at once, and each thread sorts its share before they are merged.
template <typename Text>
std::vector<std::size_t> order_of_texts(std::size_t count, const Text& text) {
  struct Key {
    std::uint64_t start;
    std::size_t at;
  };
  std::vector<std::size_t> order;
  if (count < 2) return order;
  const std::string_view one = text(0);
  std::size_t alike = one.size();
  bool sorted = true;
  for (std::size_t at = 1; at < count; ++at) {
    const std::string_view own = text(at);
    alike = static_cast<std::size_t>(std::mismatch(one.begin(), one.begin() + static_cast<std::ptrdiff_t>(std::min(alike, own.size())), own.begin()).first - one.begin());
    sorted = sorted && text(at - 1) < own;
  }
  if (sorted) return order;
  const std::size_t threads = read_threads(count, 65536);
  const auto bounds = [&](std::size_t t) { return count * t / threads; };
  const auto before = [&](const Key& lhs, const Key& rhs) {
    return lhs.start != rhs.start ? lhs.start < rhs.start : text(lhs.at) < text(rhs.at);
  };
  std::vector<Key> keys(count);
  run_parts(threads, bounds, [&](std::size_t, std::size_t begin, std::size_t end) {
    for (std::size_t at = begin; at < end; ++at) {
      const std::string_view own = text(at);
      std::uint64_t start = 0;
      // A text that ends counts as if zero bytes followed; equal starts are told apart by the texts.
      for (std::size_t i = alike; i < alike + 8; ++i) start = start << 8 | (i < own.size() ? static_cast<unsigned char>(own[i]) : 0U);
      keys[at] = {start, at};
    }
    std::sort(keys.begin() + static_cast<std::ptrdiff_t>(begin), keys.begin() + static_cast<std::ptrdiff_t>(end), before);
  });
  for (std::size_t width = 1; width < threads; width *= 2) {
    const std::size_t pairs = (threads + 2 * width - 1) / (2 * width);
    run_parts(pairs, [](std::size_t p) { return p; }, [&](std::size_t p, std::size_t, std::size_t) {
      const auto place = [&](std::size_t t) { return keys.begin() + static_cast<std::ptrdiff_t>(bounds(std::min(t, threads))); };
      std::inplace_merge(place(2 * width * p), place(2 * width * p + width), place(2 * width * (p + 1)), before);
    });
  }
  order.reserve(count);
  for (const auto& key : keys) order.push_back(key.at);
  return order;
}

// The rows of a file in order, held by the part that built them (as
// run_rows_in_order deals them out), so that each thread is the first to
// touch the memory of its own.
//
// Round PG: each part holds its rows in blocks, and a block is let go once the
// last of its wanted rows was taken. The events of 6.8 million rows were moved
// to their cases while all the emptied rows still stood there: 2.3 GB, the
// highest memory of opening the log.
template <typename Row>
class RowParts {
 public:
  RowParts(std::size_t count, std::size_t threads)
      : count_(count), size_(std::max<std::size_t>(1, (count + threads - 1) / threads)), parts_(threads) {}
  // The next row of part t; its rows are added in order.
  void add(std::size_t t, Row&& row) {
    auto& part = parts_[t];
    if (part.empty() || part.back().rows.size() == kBlock) {
      const auto here = begin_of(t) + part.size() * kBlock;
      part.emplace_back().rows.reserve(std::min(kBlock, begin_of(t + 1) - here));
    }
    part.back().rows.push_back(std::move(row));
  }
  Row& operator[](std::size_t i) { return block_of(i).rows[i % size_ % kBlock]; }
  const Row& operator[](std::size_t i) const { return parts_[i / size_][i % size_ / kBlock].rows[i % size_ % kBlock]; }
  [[nodiscard]] std::size_t size() const { return count_; }
  [[nodiscard]] std::size_t threads() const { return parts_.size(); }
  [[nodiscard]] std::size_t begin_of(std::size_t t) const { return std::min(count_, t * size_); }
  // Calls each(row, i) in order until it answers false.
  template <typename Each>
  void every(const Each& each) const {
    std::size_t i = 0;
    for (const auto& part : parts_)
      for (const auto& block : part)
        for (const auto& row : block.rows)
          if (!each(row, i++)) return;
  }
  // Row i will be taken once; each is told before the first is taken.
  void want(std::size_t i) { block_of(i).wanted.fetch_add(1, std::memory_order_relaxed); }
  // Row i, moved from by now, is not read again. Any thread may say so.
  void taken(std::size_t i) {
    auto& block = block_of(i);
    if (block.wanted.fetch_sub(1, std::memory_order_acq_rel) == 1) std::vector<Row>().swap(block.rows);
  }
  void release() {
    run_parts(parts_.size(), [](std::size_t t) { return t; },
              [&](std::size_t t, std::size_t, std::size_t) { std::deque<Block>().swap(parts_[t]); });
    count_ = 0;
  }

 private:
  // About two megabytes of rows, which the allocator hands back at once.
  static constexpr std::size_t kBlock = 4096;
  struct Block {
    std::vector<Row> rows;
    std::atomic<std::uint32_t> wanted{0};
  };
  Block& block_of(std::size_t i) { return parts_[i / size_][i % size_ / kBlock]; }

  std::size_t count_, size_;
  std::vector<std::deque<Block>> parts_;
};

CsvEventData import_csv_event_data_impl(
    std::istream& input,
    const CsvImportOptions& options,
    bool preserve_table) {
  if (!options.has_header) {
    throw std::invalid_argument("CSV import currently requires a header row");
  }
  if (options.delimiter == '"') {
    throw std::invalid_argument("CSV delimiter cannot be a quote character");
  }

  // The batch import (read_csv + format_dataframe) infers the case-id and
  // activity columns' types from every data row before any row is dropped,
  // and its missing-value handling depends on those types; rows are therefore
  // collected first and placed once the values are known. Stream readers
  // (keep_na_first_class_values) keep the literal cell text in file order.
  const bool reference_batch = !options.keep_na_first_class_values;
  // Rows are parsed, typed and grouped in several passes; each polls the
  // cancel hook every few thousand rows (and once between passes).
  static constexpr const char* kCancelled = "CSV import was cancelled";
  CancellationCheck poll(options.cancelled, kCancelled, 4096);
  const auto between_passes = [&] {throw_if_cancelled(options.cancelled, kCancelled);};

  std::string line;
  std::size_t line_number = 1;
  // Whether the last record was a blank line the batch import skipped and a
  // lone "\r" ended (see apply_lone_cr_blank_quirk).
  bool lone_cr = false, after_lone_cr_blank = false;
  const auto read_record = [&]() {
    if (!read_csv_record(input, line, options.delimiter, &lone_cr)) return false;
    if (after_lone_cr_blank) apply_lone_cr_blank_quirk(line, options.delimiter, line_number + 1);
    after_lone_cr_blank = false;
    return true;
  };
  const auto skipped_blank = [&]() {
    after_lone_cr_blank = reference_batch && lone_cr;
  };
  if (!read_record()) {
    return {};
  }
  // Strip a leading UTF-8 byte-order mark so the first column name still
  // matches; spreadsheet exports routinely prepend one. read_csv drops it
  // only at the start of the file: a BOM line is then blank, and a BOM after
  // a blank line stays in the first column name.
  if (line.size() >= 3 && static_cast<unsigned char>(line[0]) == 0xEF &&
      static_cast<unsigned char>(line[1]) == 0xBB &&
      static_cast<unsigned char>(line[2]) == 0xBF) {
    line.erase(0, 3);
  }
  // read_csv skips blank lines before the header too.
  while (reference_batch && is_reference_blank_line(line, options.delimiter)) {
    skipped_blank();
    if (!read_record()) return {};
    ++line_number;
  }

  // The batch import names the columns as read_csv does: an empty name is
  // "Unnamed: i" and repeats become "name.1", ... (a header starting or
  // ending with the delimiter, a pandas export's index column), so those
  // columns are attributes under that name and a selector finds the first
  // of repeated names. With trim_fields a name of only whitespace is empty.
  // Stream readers (csv.DictReader) keep the header as written.
  auto header = parse_csv_row(line, options.delimiter, options.trim_fields);
  if (reference_batch) header = reference_csv_header_names(std::move(header));
  auto columns = header_index(header);
  std::optional<std::size_t> case_alias_index;
  if (options.allow_case_id_aliases && !columns.contains(options.case_id_column)) {
    const auto alias = options.case_id_column == "case_id" ? "case:concept:name"
        : options.case_id_column == "case:concept:name" ? "case_id" : "";
    if (*alias != '\0') case_alias_index = optional_selector_column(columns, alias);
  }
  const auto case_index = case_alias_index.has_value()
      ? *case_alias_index : required_column(columns, options.case_id_column);
  const auto activity_index =
      required_selector_column(columns, options.activity_column);
  auto timestamp_index =
      optional_selector_column(columns, options.timestamp_column);
  if (!timestamp_index && options.require_timestamp_column) {
    throw std::invalid_argument(
        "CSV column not found: " + options.timestamp_column);
  }
  auto resource_index =
      optional_selector_column(columns, options.resource_column);
  auto lifecycle_index =
      optional_selector_column(columns, options.lifecycle_column);

  // Every remaining named column becomes a generic event attribute, keyed by
  // its header, so domain data (channel, amount, region, …) survives import —
  // except columns prefixed `case:`, which are case attributes: constant per
  // case (a repeated flat-file export of e.g. a requested amount), stored once
  // on the trace under the unprefixed key.
  constexpr std::string_view kCasePrefix = "case:";
  std::vector<std::size_t> attribute_indices;
  std::vector<std::size_t> case_attribute_indices;
  // format_dataframe replaces a column named case:concept:name,
  // concept:name or time:timestamp that is not the selected case, activity
  // or timestamp column by a copy of the selected one, so the batch import
  // drops such a column from the events and traces: under that key the
  // frame, its log and its stream hold the selected values (round BO,
  // observed black-box). The table keeps the CSV's cells.
  const auto replaced_by_copy = [&](std::size_t i) {
    if (!reference_batch) return false;
    if (header[i] == "case:concept:name") return header[case_index] != header[i];
    if (header[i] == "concept:name") return header[activity_index] != header[i];
    if (header[i] == "time:timestamp")
      return timestamp_index.has_value() && header[*timestamp_index] != header[i];
    return false;
  };
  for (std::size_t i = 0; i < header.size(); ++i) {
    if (i == case_index || i == activity_index) continue;
    if (timestamp_index && i == *timestamp_index) continue;
    if (resource_index && i == *resource_index) continue;
    if (lifecycle_index && i == *lifecycle_index) continue;
    if (header[i].empty()) continue;
    if (replaced_by_copy(i)) continue;
    if (header[i].size() > kCasePrefix.size() &&
        std::string_view(header[i]).substr(0, kCasePrefix.size()) ==
            kCasePrefix) {
      case_attribute_indices.push_back(i);
    } else {
      attribute_indices.push_back(i);
    }
  }

  CsvEventData result;
  EventLog& log = result.log;
  EventTable& table = result.table;
  if (preserve_table) {
    table.columns = header;
    // CSV keeps every source column as a string. Timestamp-role cells use a
    // date kind marker for first-class selection, but no datetime value is
    // inferred from the textual CSV payload.
    table.dtypes.assign(header.size(), "str");
  }

  struct PendingRow {
    std::size_t line_number = 0;
    std::size_t token = 0;  // its place among the rows
    // The timestamp cell held only whitespace, which trim_fields blanked.
    bool blank_timestamp = false;
    // The timestamp cell ended in white space that trim_fields removed.
    bool padded_timestamp = false;
    // Its time is kept as it is written (plain_iso_time).
    bool plain_timestamp = false;
    Event event;
    std::vector<EventAttribute> case_attributes;
    EventTable::Row table_row;
    // Round IU: the extra attribute cells the row holds as an NA spelling
    // (header index, text), which a literal-text column keeps; its blank
    // ones are marked in blank_cells (round LY: one byte a cell instead of
    // an entry each, four million on Road Traffic Fines).
    std::vector<std::pair<std::size_t, std::string>> na_cells;
  };
  // Per row: an NA spelling only after trimming, so a value (review Z1-4).
  std::vector<char> case_padded_na;
  std::vector<char> activity_padded_na;

  // Row shape in the batch import follows read_csv's default C parser. The
  // first data row fixes the expected field count: when it has k fields more
  // than the header, read_csv reads the first k fields of every row as the
  // (implicit) index, which format_dataframe then discards, so the header
  // names the fields after them. A later row with more fields than that is
  // an error ("Expected N fields in line L, saw M", L counting records,
  // blank ones included, as line_number does); a shorter row reads NaN in
  // its missing trailing columns. Stream readers (csv.DictReader) keep their
  // own shape rules: extra fields are ignored and a short row must still
  // hold the first-class columns.
  std::optional<std::size_t> expected_fields;
  std::size_t index_fields = 0;

  // to_datetime cannot convert a whitespace-only timestamp (it is text to
  // the reference), so the batch import tells it apart from an empty cell
  // before trim_fields blanks it.
  const bool untrimmed_timestamp =
      reference_batch && options.trim_fields && timestamp_index.has_value();
  // The batch import trims after reading the row, so that a cell which is
  // an NA spelling only once trimmed (" NA", "None ") stays a value, as the
  // untrimmed text is for read_csv (review Z1-4).
  const bool trim_after_read = reference_batch && options.trim_fields;

  // Round LR: the records are read in turn (a quoted field may span lines,
  // and the blank-line quirks read the record before), then turned into rows
  // on several threads: building each row's event and table cells was half
  // of Road Traffic Fines' reading, most of it the first touch of fresh
  // memory. The rows keep file order, and the first row in that order that
  // fails is the one whose error is thrown, as when they were built in turn.
  // Round NU: a caller that holds the whole text lends it, so that a file of
  // hundreds of megabytes is not copied to be read.
  std::string owned_text;
  std::string_view record_text;
  if (const std::streamoff at = options.input_text ? std::streamoff(input.tellg()) : std::streamoff(-1);
      at >= 0 && static_cast<std::size_t>(at) <= options.input_text->size()) {
    record_text = std::string_view(*options.input_text).substr(static_cast<std::size_t>(at));
  } else {
    owned_text = rest_of(input);
    record_text = owned_text;
  }
  std::vector<std::pair<std::size_t, std::size_t>> record_spans;
  std::vector<std::size_t> record_lines;
  CsvRecords records(record_text, options.delimiter);
  for (std::string_view record; records.next(record, lone_cr);) {
    if (after_lone_cr_blank) {
      line = record;
      apply_lone_cr_blank_quirk(line, options.delimiter, line_number + 1);
      record.remove_prefix(record.size() - line.size());
      after_lone_cr_blank = false;
    }
    ++line_number;
    poll();
    if (record.empty() ||
        (reference_batch && is_reference_blank_line(record, options.delimiter))) {
      skipped_blank();
      continue;
    }
    record_spans.emplace_back(records.offset(record), record.size());
    record_lines.push_back(line_number);
  }
  const std::size_t record_count = record_lines.size();
  const auto record_view = [&](std::size_t record) {
    return record_text.substr(record_spans[record].first, record_spans[record].second);
  };
  // The first data row fixes the expected field count (see above).
  if (reference_batch && record_count > 0) {
    const auto first = parse_csv_row(record_view(0), options.delimiter,
                                     options.trim_fields && !trim_after_read);
    index_fields = first.size() > header.size() ? first.size() - header.size() : 0;
    expected_fields = header.size() + index_fields;
  }
  // Per record and header index: the extra attribute cell is blank (see
  // PendingRow::na_cells).
  std::vector<char> blank_cells(reference_batch ? record_count * header.size() : 0);
  case_padded_na.resize(record_count);
  activity_padded_na.resize(record_count);
  // Round LX: cell keys are shared names (CompactString); take each column's
  // once here instead of looking the header text up for every cell.
  const std::vector<CompactString> header_keys(header.begin(), header.end());

  // Per part of the rows and column: the texts whose cells are shared.
  std::vector<std::vector<RepeatedCells>> repeated;
  const std::size_t row_threads = read_threads(record_count, rows_per_part(header.size()));
  if (options.share_cells)
    repeated.assign(row_threads, std::vector<RepeatedCells>(header.size()));

  std::vector<char> extra_columns(header.size(), 0);
  for (const auto index : attribute_indices) extra_columns[index] = 1;

  RowParts<PendingRow> pending(record_count, row_threads);
  // What each part reads a row into, and what its cells say of each column.
  struct PartScratch {
    CsvFields row;
    std::vector<char> padded_na;
    std::vector<ColumnFacts> facts;
    bool other_times = false;  // a time that is not kept as it is written
  };
  std::vector<PartScratch> scratch(row_threads);
  // The first-class columns have places of their own: one column may be read
  // as two of them.
  const std::size_t case_facts = header.size(), activity_facts = case_facts + 1, resource_facts = case_facts + 2,
                    lifecycle_facts = case_facts + 3;
  for (auto& part : scratch) part.facts.resize(header.size() + 4);
  // An extra column of a file not separated by commas may hold numbers with
  // decimal commas (see below).
  const bool decimal_commas = reference_batch && options.delimiter != ',';

  const auto build_row = [&](std::size_t record, std::size_t part) {
    const std::size_t line_number = record_lines[record];
    const auto line = record_view(record);
    auto& [read, padded_na, facts, other_times] = scratch[part];
    read.read(line, options.delimiter, options.trim_fields && !trim_after_read);
    auto& fields = read.fields;
    const auto cell_at = [&](std::size_t index) {
      if (index < fields.size()) return fields[index];
      if (reference_batch) return std::string_view{};
      throw std::runtime_error("CSV row " + std::to_string(line_number) + " has too few fields");
    };
    if (reference_batch) {
      if (fields.size() > *expected_fields) {
        const auto count = [](std::size_t n) {
          return std::to_string(n) + (n == 1 ? " field" : " fields");
        };
        std::string message =
            "CSV line " + std::to_string(line_number) + " has " + count(fields.size()) +
            ", but rows of this file have at most " + count(*expected_fields);
        if (index_fields > 0) {
          message += " (the first data row has " + count(index_fields) +
                     " more than the header, which read_csv reads as an index)";
        } else {
          message += ", as many as the header";
        }
        message += "; pandas.read_csv refuses the file: Error tokenizing data. C error: Expected " +
                   std::to_string(*expected_fields) + " fields in line " +
                   std::to_string(line_number) + ", saw " + std::to_string(fields.size());
        throw std::invalid_argument(message);
      }
      fields.erase(fields.begin(),
                   fields.begin() + static_cast<std::ptrdiff_t>(
                                        std::min(index_fields, fields.size())));
    }
    bool blank_timestamp = false;
    bool padded_timestamp = false;
    if (untrimmed_timestamp && *timestamp_index < fields.size()) {
      const auto cell = fields[*timestamp_index];
      blank_timestamp = !cell.empty() && cell.find_first_not_of(" \t\r\n") == std::string::npos;
      padded_timestamp = !cell.empty() && (cell.back() == ' ' || cell.back() == '\t');
    }
    // Fields whose text is an NA spelling only after trimming.
    padded_na.clear();
    if (trim_after_read) {
      padded_na.assign(fields.size(), 0);
      for (std::size_t i = 0; i < fields.size(); ++i) {
        // Only a field with white space at either end is rewritten.
        const auto trimmed = trimmed_view(fields[i]);
        if (trimmed.size() == fields[i].size()) continue;
        padded_na[i] = !trimmed.empty() && is_reference_na_token(trimmed);
        fields[i] = trimmed;
      }
    }
    const auto padded_na_at = [&](std::size_t index) {
      return index < padded_na.size() && padded_na[index] != 0;
    };
    const auto case_id = cell_at(case_index);
    const auto activity = cell_at(activity_index);
    const auto timestamp = timestamp_index ? cell_at(*timestamp_index) : std::string_view{};
    auto resource = resource_index ? cell_at(*resource_index) : std::string_view{};
    // read_csv reads a pandas NA spelling in any column as NaN, so in the
    // batch import resource, lifecycle and extra attribute cells holding one
    // are missing like blank cells (stream readers keep the literal text).
    const auto na_attribute_cell = [&](std::size_t index, std::string_view cell) {
      return reference_batch && !padded_na_at(index) && is_reference_na_token(cell);
    };
    if (resource_index && na_attribute_cell(*resource_index, resource)) resource = {};

    case_padded_na[record] = padded_na_at(case_index) ? 1 : 0;
    activity_padded_na[record] = padded_na_at(activity_index) ? 1 : 0;
    if (reference_batch) {
      if (case_padded_na[record] || !is_reference_na_token(case_id)) facts[case_facts].add(case_id);
      if (activity_padded_na[record] || !is_reference_na_token(activity)) facts[activity_facts].add(activity);
      if (resource_index && !resource.empty()) facts[resource_facts].add(resource);
    }
    // Whether an NA case id or activity is missing (the reference drops the
    // row) depends on the inferred column type, decided below. Whitespace-only
    // text is a value there, but the default trim_fields option has already
    // blanked it here. Stream readers keep NA spellings as literal values
    // (keep_na_first_class_values).
    PendingRow row;
    row.line_number = line_number;
    row.token = record;
    row.blank_timestamp = blank_timestamp;
    row.padded_timestamp = padded_timestamp;
    row.plain_timestamp = !padded_timestamp && plain_iso_time(timestamp);
    if (!row.plain_timestamp) other_times = true;
    for (const auto index : case_attribute_indices) {
      // The batch import keeps blank cells too: the reference takes a case
      // attribute from one row only, which may be blank (missing).
      // A short row's missing cell is NaN there, like a blank one.
      if (!reference_batch && (index >= fields.size() || fields[index].empty()))
        continue;
      row.case_attributes.push_back(EventAttribute{
          header[index].substr(kCasePrefix.size()), std::string(cell_at(index)),
          AttributeKind::kString});
      if (reference_batch)
        if (const auto cell = cell_at(index); !is_reference_na_token(cell)) facts[index].add(cell);
    }

    row.event = Event{std::string(case_id), std::string(activity), std::string(timestamp), std::string(resource), 0};
    Event& event = row.event;
    event.case_id_state = FirstClassAttributeState::kPresent;
    event.activity_state = FirstClassAttributeState::kPresent;
    event.case_id_source_key = header_keys[case_index];
    event.activity_source_key = header_keys[activity_index];
    if (timestamp_index) {
      event.timestamp_state = event.timestamp.empty()
                                  ? FirstClassAttributeState::kMissing
                                  : FirstClassAttributeState::kPresent;
      event.timestamp_source_key = header_keys[*timestamp_index];
    }
    if (resource_index) {
      event.resource_state = event.resource.empty()
                                 ? FirstClassAttributeState::kMissing
                                 : FirstClassAttributeState::kPresent;
      event.resource_source_key = header_keys[*resource_index];
    }
    if (lifecycle_index) {
      event.lifecycle = cell_at(*lifecycle_index);
      if (na_attribute_cell(*lifecycle_index, event.lifecycle)) event.lifecycle.clear();
      if (reference_batch && !event.lifecycle.empty()) facts[lifecycle_facts].add(event.lifecycle);
      event.lifecycle_state = event.lifecycle.empty()
                                  ? FirstClassAttributeState::kMissing
                                  : FirstClassAttributeState::kPresent;
      event.lifecycle_source_key = header_keys[*lifecycle_index];
    }
    // The list is sized to its cells first: grown one cell at a time it moved
    // each attribute up to four times and kept room for up to twice as many
    // (264 bytes each; round LQ: Road Traffic Fines' extra columns).
    {
      std::size_t cells = 0;
      for (const auto index : attribute_indices)
        if (index < fields.size() && !fields[index].empty() && !na_attribute_cell(index, fields[index])) ++cells;
      event.attributes.reserve(cells);
    }
    for (const auto index : attribute_indices) {
      // A blank cell means the event simply has no such attribute; a short row
      // reads the same way rather than erroring, since these columns are extra.
      if (index >= fields.size() || fields[index].empty() ||
          na_attribute_cell(index, fields[index])) {
        if (reference_batch && index < fields.size()) {
          if (fields[index].empty())
            blank_cells[record * header.size() + index] = 1;
          else
            row.na_cells.emplace_back(index, std::string(fields[index]));
        }
        continue;
      }
      if (reference_batch) facts[index].add(fields[index]);
      if (decimal_commas) facts[index].add_decimal(fields[index]);
      if (options.share_cells) {
        event.attributes.push_back_cell(repeated[part][index].get(fields[index], [&] {
          return SharedCell(EventAttribute{header_keys[index], std::string(fields[index]), AttributeKind::kString});
        }));
      } else {
        event.attributes.push_back(
            EventAttribute{header_keys[index], std::string(fields[index]), AttributeKind::kString});
      }
    }
    if (preserve_table) {
      EventTable::Row& table_row = row.table_row;
      table_row.reserve(header.size());
      // The row's extra attributes, in the order of their columns.
      std::size_t next_attribute = 0;
      for (std::size_t index = 0; index < header.size(); ++index) {
        if (index >= fields.size()) {
          table_row.push_back(std::nullopt);
          continue;
        }
        const bool is_timestamp = timestamp_index && index == *timestamp_index;
        const bool extra_column = extra_columns[index] != 0;
        const bool attribute_column =
            (resource_index && index == *resource_index) ||
            (lifecycle_index && index == *lifecycle_index) || extra_column;
        if (attribute_column && na_attribute_cell(index, fields[index])) fields[index] = {};
        // The event's own cell of this column. Its attributes are the filled
        // extra columns in header order.
        if (options.share_cells && extra_column && !fields[index].empty()) {
          table_row.push_back(event.attributes.cells()[next_attribute++]);
          continue;
        }
        const auto build_cell = [&] {
          EventAttribute cell{header_keys[index], std::string(fields[index]),
                              is_timestamp ? AttributeKind::kDate
                                           : AttributeKind::kString};
          const auto set_role = [&](FirstClassAttributeRole role,
                                    FirstClassAttributeState state) {
            cell.first_class_role = role;
            cell.first_class_state = state;
            cell.first_class_source_key = header_keys[index];
          };
          if (index == case_index) {
            set_role(FirstClassAttributeRole::kCaseId,
                     FirstClassAttributeState::kPresent);
          } else if (index == activity_index) {
            set_role(FirstClassAttributeRole::kActivity,
                     FirstClassAttributeState::kPresent);
          } else if (timestamp_index && index == *timestamp_index) {
            set_role(FirstClassAttributeRole::kTimestamp,
                     cell.value.empty() ? FirstClassAttributeState::kMissing
                                        : FirstClassAttributeState::kPresent);
          } else if (resource_index && index == *resource_index) {
            set_role(FirstClassAttributeRole::kResource,
                     cell.value.empty() ? FirstClassAttributeState::kMissing
                                        : FirstClassAttributeState::kPresent);
          } else if (lifecycle_index && index == *lifecycle_index) {
            set_role(FirstClassAttributeRole::kLifecycle,
                     cell.value.empty() ? FirstClassAttributeState::kMissing
                                        : FirstClassAttributeState::kPresent);
          }
          return SharedCell(std::move(cell));
        };
        // Times hardly repeat, and are rewritten below.
        table_row.push_back(options.share_cells && !is_timestamp
                                ? repeated[part][index].get(fields[index], build_cell)
                                : build_cell());
      }
    }
    pending.add(part, std::move(row));
  };
  run_rows_in_order(record_count, row_threads, build_row, poll);
  repeated = {};
  // The facts of all rows, part after part.
  const bool plain_times = std::none_of(scratch.begin(), scratch.end(),
                                        [](const PartScratch& part) { return part.other_times; });
  auto column_facts = std::move(scratch.front().facts);
  for (std::size_t t = 1; t < scratch.size(); ++t)
    for (std::size_t index = 0; index < column_facts.size(); ++index) column_facts[index].join(scratch[t].facts[index]);
  scratch = {};
  record_text = {};
  owned_text = std::string();
  record_spans = {};
  record_lines = {};

  // The case id each cell carries after read_csv's dtype inference and
  // format_dataframe's string conversion; nullopt marks a missing case id.
  // The activity column is typed and converted the same way.
  // Unset for a column whose texts stay as they are written (round NE): text,
  // or integers without a gap and each written as it prints.
  std::optional<std::vector<std::optional<std::string>>> case_ids, activities;
  ReferenceCsvColumnKind case_kind = ReferenceCsvColumnKind::kText;
  bool case_ints = false;
  bool case_kept_literal = false;
  bool activity_kept_literal = false;
  ReferenceCsvColumnKind activity_kind = ReferenceCsvColumnKind::kText;
  bool activity_ints = false;
  between_passes();
  // Decimal commas (deliberate divergence from pm4py, round LL): in a file
  // not separated by commas (European exports use semicolons), an extra
  // column whose filled cells are all numbers and that writes at least one
  // with a decimal comma ("20.000,00", "9,6") holds numbers. pandas keeps
  // such a column as text, so amounts and lab values could not be ranged,
  // summed or clustered by value; the cells are rewritten as pandas'
  // numbers ("20000.00") before the columns are typed.
  if (reference_batch && options.delimiter != ',') {
    const auto decimal_column = [&](std::size_t index, bool case_column) {
      const std::string key = case_column ? header[index].substr(kCasePrefix.size()) : header[index];
      const auto value_of = [&](const PendingRow& row) -> const std::string* {
        for (const auto& attribute : case_column ? AttributeView(row.case_attributes) : AttributeView(row.event.attributes))
          if (attribute.key == key) return &attribute.value;
        return nullptr;
      };
      const auto present = [](const std::string& value) {
        return !value.empty() && !is_reference_na_token(value);
      };
      if (case_column) {
        bool any_comma = false, all = true;
        pending.every([&](const PendingRow& row, std::size_t) {
          const auto* value = value_of(row);
          if (!value || !present(*value)) return true;
          bool comma = false;
          all = decimal_comma_number(*value, comma).has_value();
          any_comma = any_comma || comma;
          return all;
        });
        if (!all || !any_comma) return;
      }
      // Rows whose cells are one value in memory share the number too.
      std::vector<ColumnFacts> facts(pending.threads());
      run_parts(pending.threads(), [&](std::size_t t) { return pending.begin_of(t); },
                [&](std::size_t t, std::size_t begin, std::size_t end) {
        SharedCell last_text, last_number;
        for (std::size_t i = begin; i < end; ++i) {
          auto& row = pending[i];
          SharedCell* const cell = index < row.table_row.size() && row.table_row[index] ? &row.table_row[index] : nullptr;
          bool comma = false;
          if (const auto* value = value_of(row); value && present(*value)) {
            auto number = *decimal_comma_number(*value, comma);
            if (case_column) {
              for (auto& attribute : row.case_attributes)
                if (attribute.key == key) {
                  attribute.value = std::move(number);
                  break;
                }
            } else {
              auto& attributes = row.event.attributes;
              const auto at = attributes.find(key);
              // Whether the row's table cell is the same one, and so set too.
              const bool one = cell && cell->shares(attributes.cells()[at]);
              if (!last_text || !last_text.shares(attributes.cells()[at])) {
                last_text = attributes.cells()[at];
                last_number = last_text;
                last_number->value = std::move(number);
              }
              facts[t].add(last_number.read().value);
              if (options.share_cells) attributes.set_cell(at, last_number);
              else attributes[at].value = last_number.read().value;
              if (one) *cell = attributes.cells()[at];
              if (one) continue;
            }
          } else if (value && !case_column) {
            facts[t].add(*value);  // an NA spelling that is a value
          }
          if (cell && present(cell->read().value))
            if (auto number = decimal_comma_number(cell->read().value, comma)) (*cell)->value = std::move(*number);
        }
      });
      if (case_column) {
        column_facts[index] = {};
        pending.every([&](const PendingRow& row, std::size_t) {
          if (const auto* value = value_of(row); value && !is_reference_na_token(*value)) column_facts[index].add(*value);
          return true;
        });
        return;
      }
      for (std::size_t t = 1; t < facts.size(); ++t) facts.front().join(facts[t]);
      column_facts[index] = facts.front();
    };
    for (const auto index : attribute_indices)
      if (column_facts[index].decimals && column_facts[index].decimal_comma) decimal_column(index, false);
    for (const auto index : case_attribute_indices) decimal_column(index, true);
  }
  if (reference_batch) {
    const bool ids_as_written = csv_ids_as_written();
    const auto type_first_class = [&](const ColumnFacts& facts, const std::vector<char>& padded_na,
                                      std::string Event::* text, ReferenceCsvColumnKind& kind, bool& ints,
                                      bool& kept_literal,
                                      std::optional<std::vector<std::optional<std::string>>>& texts) {
      if (facts.told()) {
        kind = facts.kind(record_count);
        if (kind == ReferenceCsvColumnKind::kText) return;
        if (kind == ReferenceCsvColumnKind::kInteger && facts.plain_integers) return;
      }
      std::vector<std::string> cells;
      cells.reserve(record_count);
      pending.every([&](const PendingRow& row, std::size_t) {
        cells.push_back(row.event.*text);
        return true;
      });
      if (ids_as_written) {
        kind = ReferenceCsvColumnKind::kText;
        texts = written_ids(std::move(cells), padded_na);
        return;
      }
      // A column read_csv keeps as its text (values above int64 beside a
      // negative or NA cell) is str, not Python ints.
      bool literal = false;
      auto typed = infer_reference_column(cells, &padded_na, &literal);
      kind = typed.kind;
      kept_literal = literal;
      if (kind == ReferenceCsvColumnKind::kObject && !literal) {
        ints = true;
        for (std::size_t i = 0; i < typed.text.size() && ints; ++i)
          if (typed.text[i] && !python_int_text(cells[i])) ints = false;
      }
      texts = std::move(typed.text);
    };
    type_first_class(column_facts[case_facts], case_padded_na, &Event::case_id, case_kind, case_ints,
                     case_kept_literal, case_ids);
    between_passes();
    type_first_class(column_facts[activity_facts], activity_padded_na, &Event::activity, activity_kind, activity_ints,
                     activity_kept_literal, activities);
    between_passes();
  }
  // A row's case id and activity once typed; nullptr for a missing one.
  const auto typed_text = [&](const std::optional<std::vector<std::optional<std::string>>>& texts,
                              const std::vector<char>& padded_na, const std::string& written,
                              std::size_t token) -> const std::string* {
    if (texts) return (*texts)[token] ? &*(*texts)[token] : nullptr;
    return reference_batch && !padded_na[token] && is_reference_na_token(written) ? nullptr : &written;
  };
  const auto case_of = [&](const PendingRow& row) {
    return typed_text(case_ids, case_padded_na, row.event.case_id, row.token);
  };
  const auto activity_of = [&](const PendingRow& row) {
    return typed_text(activities, activity_padded_na, row.event.activity, row.token);
  };
  // The frame's dtype of each event column, typed by read_csv over every
  // data row (rows dropped below included). An attribute cell is present on
  // the event exactly when it is no NA spelling (see na_attribute_cell), so
  // a present cell that reads as one was padded and is a value.
  std::shared_ptr<DataFrameColumns> frame_columns;
  // The case: columns read_csv keeps as written (round IW), by their
  // unprefixed keys: their blank and NA texts are values on the rows and the
  // traces.
  std::unordered_set<std::string> literal_case_keys;
  // Other cells of a case: column that read_csv reads as NA although they
  // are no NA spelling (INT64_MIN in an int column with a gap, which upcasts
  // it to float: round IW, observed black-box), by unprefixed key.
  std::unordered_map<std::string, std::unordered_set<std::string>> case_na_texts;
  if (reference_batch) {
    auto columns = std::make_shared<DataFrameColumns>();
    columns->blank_starts_at_end = blank_starts_at_end();
    std::unordered_set<std::string> keys;
    bool unique = true;
    const auto column_type = [](ReferenceCsvColumnKind kind, bool ints) {
      switch (kind) {
        case ReferenceCsvColumnKind::kInteger: return DataFrameColumnType::kInt64;
        case ReferenceCsvColumnKind::kFloat: return DataFrameColumnType::kFloat64;
        case ReferenceCsvColumnKind::kBoolean: return DataFrameColumnType::kBool;
        case ReferenceCsvColumnKind::kText: return DataFrameColumnType::kString;
        case ReferenceCsvColumnKind::kObject:
          // Python ints when every present cell is one, else the text.
          return ints ? DataFrameColumnType::kObject : DataFrameColumnType::kString;
      }
      return DataFrameColumnType::kString;
    };
    const auto float_integer_cells = [](DataFrameColumnType type, const std::vector<std::string>& cells,
                                        const std::vector<std::optional<std::string>>& present) {
      if (type != DataFrameColumnType::kFloat64) return false;
      for (std::size_t i = 0; i < cells.size(); ++i) {
        std::int64_t value = 0;
        if (present[i] && signed_cell(cells[i], value) != IntegerCell::kFits) return false;
      }
      return true;
    };
    // format_dataframe also converts every other text column whose present
    // cells all read as dates (to_datetime(format="mixed", utc=True)) to
    // dates (observed black-box: a start-time column is a date column of
    // the frame). A column that needs nanoseconds fails with a cell outside
    // that range and stays text. `cell_at(row)` is a present cell's text.
    const auto type_dates = [&](DataFrameColumn& column, const ColumnFacts& facts, const auto& cell_at) {
      if (column.type != DataFrameColumnType::kString || facts.present == 0) return;
      if (facts.plain_times) {
        column.type = DataFrameColumnType::kDate;
        return;
      }
      // Most columns of text are told by their first cell, whichever way
      // round their dates would be read.
      const std::string* first = nullptr;
      pending.every([&](const PendingRow& row, std::size_t) { return (first = cell_at(row)) == nullptr; });
      const auto reads = [&](bool day_first) {
        const ScopedDayFirstDates dates(day_first);
        return first && reference_mixed_timestamp(*first).has_value();
      };
      if (!reads(false) && !reads(true)) return;
      std::vector<DateFacts> parts(pending.threads());
      const auto begin_of = [&](std::size_t t) { return pending.begin_of(t); };
      run_parts(pending.threads(), begin_of, [&](std::size_t t, std::size_t begin, std::size_t end) {
        for (std::size_t i = begin; i < end && !parts[t].month_only; ++i)
          if (const auto* cell = cell_at(pending[i])) switch (numeric_date_order_evidence(*cell)) {
              case DateOrderEvidence::kDayFirst: parts[t].day_only = true; break;
              case DateOrderEvidence::kMonthFirst: parts[t].month_only = true; break;
              case DateOrderEvidence::kNone: break;
            }
      });
      // Whether the present cells show only the day-first order.
      const DateFacts order = joined_date_facts(parts);
      const bool day_first = order.day_only && !order.month_only;
      std::atomic<bool> all{true};
      run_parts(pending.threads(), begin_of, [&](std::size_t t, std::size_t begin, std::size_t end) {
        const ScopedDayFirstDates day_first_dates(day_first);
        for (std::size_t i = begin; i < end && all.load(std::memory_order_relaxed); ++i) {
          const auto* cell = cell_at(pending[i]);
          if (!cell) continue;
          const auto parsed = reference_mixed_timestamp(*cell);
          if (!parsed) {
            all = false;
            return;
          }
          parts[t].nanoseconds = parts[t].nanoseconds || parsed->nanosecond_fraction;
          parts[t].outside = parts[t].outside || parsed->outside_nanosecond_range;
        }
      });
      const DateFacts seen = joined_date_facts(parts);
      if (!all || (seen.nanoseconds && seen.outside)) return;
      column.type = DataFrameColumnType::kDate;
      column.nanoseconds = seen.nanoseconds;
      column.day_first = day_first;
    };
    // A column's type and what else its facts say; `literal` for one kept as
    // written. One the facts leave open is typed from all of its cells.
    const auto type_cells = [&](DataFrameColumn& column, const ColumnFacts& facts, const auto& cell_at,
                                bool& literal) {
      if (facts.told()) {
        const auto kind = facts.kind(record_count);
        column.type = column_type(kind, true);
        column.missing_cell = facts.present < record_count;
        column.integer_cells = kind == ReferenceCsvColumnKind::kFloat && facts.integers;
      } else {
        std::vector<std::string> cells;
        std::vector<char> filled;
        cells.reserve(record_count);
        filled.reserve(record_count);
        pending.every([&](const PendingRow& row, std::size_t) {
          const auto* cell = cell_at(row);
          cells.push_back(cell ? *cell : std::string{});
          filled.push_back(cell ? 1 : 0);
          return true;
        });
        const auto typed = infer_reference_column(cells, &filled, &literal, false);
        bool ints = !literal;
        if (typed.kind == ReferenceCsvColumnKind::kObject)
          for (std::size_t i = 0; i < cells.size() && ints; ++i)
            if (typed.text[i] && !python_int_text(cells[i])) ints = false;
        column.type = column_type(typed.kind, ints);
        column.missing_cell = std::any_of(typed.text.begin(), typed.text.end(),
                                          [](const std::optional<std::string>& cell) { return !cell; });
        column.integer_cells = float_integer_cells(column.type, cells, typed.text);
      }
      type_dates(column, facts, cell_at);
    };
    // format_dataframe copies the timestamp into time:timestamp, replacing a
    // column of that name.
    const bool timestamp_copy = timestamp_index && header[*timestamp_index] != "time:timestamp";
    // It copies the activity into concept:name likewise, so a concept:name
    // column beside another activity column is replaced by the copy.
    const bool activity_copy = header[activity_index] != "concept:name";
    // A column's frame type (the event columns other than the case and
    // timestamp ones), apart from what reading it as text changes on the rows.
    struct TypedColumn {
      DataFrameColumn column;
      bool literal = false;
    };
    const auto type_column = [&](std::size_t index, FirstClassAttributeRole role) {
      TypedColumn result;
      result.column.key = header[index];
      result.column.role = role;
      const auto filled = [](const std::string& text) { return text.empty() ? nullptr : &text; };
      if (role == FirstClassAttributeRole::kResource)
        type_cells(result.column, column_facts[resource_facts],
                   [&](const PendingRow& row) { return filled(row.event.resource); }, result.literal);
      else if (role == FirstClassAttributeRole::kLifecycle)
        type_cells(result.column, column_facts[lifecycle_facts],
                   [&](const PendingRow& row) { return filled(row.event.lifecycle); }, result.literal);
      else if (preserve_table)  // the table's cell of an extra column holds what the event does
        type_cells(result.column, column_facts[index], [&](const PendingRow& row) -> const std::string* {
          return row.table_row[index] ? filled(row.table_row[index].read().value) : nullptr;
        }, result.literal);
      else
        type_cells(result.column, column_facts[index], [&](const PendingRow& row) -> const std::string* {
          for (const auto& attribute : row.event.attributes)
            if (attribute.key == header_keys[index]) return &attribute.value;  // one pointer compare (round LX)
          return nullptr;
        }, result.literal);
      return result;
    };
    std::vector<std::optional<TypedColumn>> typed_columns(header.size());
    const auto add_column = [&](std::size_t index, FirstClassAttributeRole role) {
      if (role == FirstClassAttributeRole::kNone &&
          ((timestamp_copy && header[index] == "time:timestamp") ||
           (activity_copy && header[index] == "concept:name")))
        return;
      if (role == FirstClassAttributeRole::kCaseId || role == FirstClassAttributeRole::kTimestamp) {
        DataFrameColumn column;
        column.key = header[index];
        column.role = role;
        column.type = role == FirstClassAttributeRole::kTimestamp
                          ? DataFrameColumnType::kDate
                          : column_type(case_kind, case_ints);
        // Round IV (observed black-box): a case column read_csv keeps as
        // written holds its blank and NA texts as case ids in the frame.
        column.literal_text = role == FirstClassAttributeRole::kCaseId && case_kept_literal &&
                              column.type == DataFrameColumnType::kString;
        unique = keys.insert(column.key).second && unique;
        columns->columns.push_back(std::move(column));
        return;
      }
      // Typed beforehand on several threads (see typed_columns below).
      auto& typed_column = *typed_columns.at(index);
      DataFrameColumn column = std::move(typed_column.column);
      const bool literal = typed_column.literal;
      if (literal && column.type == DataFrameColumnType::kString && role == FirstClassAttributeRole::kNone) {
        // Round IU (observed black-box): read_csv keeps such a column's
        // cells as written (ints past int64 beside a gap or a negative
        // cell), its blank cells '' and its NA spellings their text, so
        // each row holds a value there (the frame sorts '' first, cycle
        // time reads a 'str').
        std::unordered_map<std::string_view, std::size_t> header_places;
        for (std::size_t at = 0; at < header.size(); ++at) header_places.emplace(header[at], at);
        const auto place = [&](const std::string& key) {
          const auto found = header_places.find(key);
          return found != header_places.end() ? found->second : header.size();
        };
        // Round IV: the frame views read the table's cells, so they keep
        // that text too (the table cleared NA spellings) and skip the NaN
        // marking (literal_text).
        column.literal_text = true;
        for (std::size_t r = 0; r < pending.size(); ++r) {
          auto& row = pending[r];
          std::string text;
          if (blank_cells[row.token * header.size() + index] == 0) {
            const auto cell = std::find_if(row.na_cells.begin(), row.na_cells.end(),
                                           [&](const auto& entry) { return entry.first == index; });
            if (cell == row.na_cells.end()) continue;
            text = cell->second;
          }
          auto& attributes = row.event.attributes;
          const auto at = std::find_if(attributes.cbegin(), attributes.cend(),
                                       [&](const EventAttribute& attribute) { return place(attribute.key) > index; });
          attributes.insert(at, EventAttribute{header[index], text, AttributeKind::kString});
          if (index < row.table_row.size() && row.table_row[index]) row.table_row[index]->value = text;
        }
      }
      unique = keys.insert(column.key).second && unique;
      columns->columns.push_back(std::move(column));
    };
    // The role add_column gives each header index (nullopt: not added), and
    // the typed columns of those it reads off the rows.
    std::vector<std::optional<FirstClassAttributeRole>> column_roles(header.size());
    for (std::size_t index = 0; index < header.size(); ++index) {
      if (index == case_index) {
        if (!header[index].starts_with("case:")) column_roles[index] = FirstClassAttributeRole::kCaseId;
      } else if (timestamp_index && index == *timestamp_index) {
        column_roles[index] = FirstClassAttributeRole::kTimestamp;
      } else if (resource_index && index == *resource_index) {
        column_roles[index] = FirstClassAttributeRole::kResource;
      } else if (lifecycle_index && index == *lifecycle_index) {
        column_roles[index] = FirstClassAttributeRole::kLifecycle;
      } else if (std::find(attribute_indices.begin(), attribute_indices.end(), index) !=
                 attribute_indices.end()) {
        column_roles[index] = FirstClassAttributeRole::kNone;
      }
    }
    for (std::size_t index = 0; index < header.size(); ++index) {
      const auto role = column_roles[index];
      if (!role || *role == FirstClassAttributeRole::kCaseId || *role == FirstClassAttributeRole::kTimestamp) continue;
      if (*role == FirstClassAttributeRole::kNone &&
          ((timestamp_copy && header[index] == "time:timestamp") ||
           (activity_copy && header[index] == "concept:name")))
        continue;
      typed_columns[index] = type_column(index, *role);
      between_passes();
    }
    for (std::size_t index = 0; index < header.size(); ++index) {
      poll();
      // A case column without the `case:` prefix stays an event column
      // beside the copy case:concept:name (a prefixed one becomes the trace's).
      if (index == case_index) {
        if (!header[index].starts_with("case:"))
          add_column(index, FirstClassAttributeRole::kCaseId);
      } else if (timestamp_index && index == *timestamp_index) {
        add_column(index, FirstClassAttributeRole::kTimestamp);
      } else if (resource_index && index == *resource_index) {
        add_column(index, FirstClassAttributeRole::kResource);
      } else if (lifecycle_index && index == *lifecycle_index) {
        add_column(index, FirstClassAttributeRole::kLifecycle);
      } else if (std::find(attribute_indices.begin(), attribute_indices.end(), index) !=
                 attribute_indices.end()) {
        add_column(index, FirstClassAttributeRole::kNone);
      }
    }
    // The case: columns, which convert_to_event_log puts on the trace from
    // the case's first row of the sorted frame (a blank cell there is NaN),
    // typed by read_csv over every data row like the event columns.
    std::unordered_set<std::string> trace_keys;
    // A case column with another `case:` header stays in the frame beside
    // the copy case:concept:name, so the trace holds the case id under the
    // unprefixed header too (typed like the column).
    const bool case_trace_column =
        header[case_index].starts_with("case:") && header[case_index] != "case:concept:name";
    const auto add_case_trace_column = [&]() {
      DataFrameColumn column;
      column.key = header[case_index].substr(kCasePrefix.size());
      column.role = FirstClassAttributeRole::kCaseId;
      column.type = column_type(case_kind, case_ints);
      unique = trace_keys.insert(column.key).second && unique;
      columns->trace_columns.push_back(std::move(column));
    };
    bool case_trace_column_added = false;
    for (std::size_t j = 0; j < case_attribute_indices.size(); ++j) {
      const auto& name = header[case_attribute_indices[j]];
      if (case_trace_column && !case_trace_column_added && case_index < case_attribute_indices[j]) {
        add_case_trace_column();
        case_trace_column_added = true;
      }
      if (name == "case:concept:name") continue;
      const auto& facts = column_facts[case_attribute_indices[j]];
      const auto cell_of = [&](const PendingRow& row) -> const std::string* {
        return j < row.case_attributes.size() ? &row.case_attributes[j].value : nullptr;
      };
      bool literal = false;
      DataFrameColumn column;
      column.key = name.substr(kCasePrefix.size());
      type_cells(column, facts, [&](const PendingRow& row) -> const std::string* {
        const auto* cell = cell_of(row);
        return cell && !is_reference_na_token(*cell) ? cell : nullptr;
      }, literal);
      // Round IW (observed black-box): a case: column read_csv keeps as
      // written (ints past int64 beside a gap or a negative cell) holds its
      // blank cells as '' and its NA spellings as their text, as an event
      // column does (IU).
      if (literal && column.type == DataFrameColumnType::kString) {
        column.literal_text = true;
        column.missing_cell = false;
        literal_case_keys.insert(column.key);
      }
      // INT64_MIN in an int column with a gap is a gap too (case_na_texts).
      if (facts.integers && facts.smallest_integer && facts.present < record_count)
        pending.every([&](const PendingRow& row, std::size_t) {
          std::int64_t value = 0;
          if (const auto* cell = cell_of(row); cell && !is_reference_na_token(*cell) &&
                                               signed_cell(*cell, value) == IntegerCell::kFits && value == INT64_MIN)
            case_na_texts[column.key].insert(*cell);
          return true;
        });
      unique = trace_keys.insert(column.key).second && unique;
      columns->trace_columns.push_back(std::move(column));
    }
    if (case_trace_column && !case_trace_column_added) add_case_trace_column();
    if (timestamp_copy) {
      DataFrameColumn copy;
      copy.key = "time:timestamp";
      copy.role = FirstClassAttributeRole::kTimestamp;
      copy.type = DataFrameColumnType::kDate;
      unique = keys.insert(copy.key).second && unique;
      columns->columns.push_back(std::move(copy));
    }
    columns->activity_type = column_type(activity_kind, activity_ints);
    // Round IV: an activity column read_csv keeps as written holds its blank
    // and NA texts as activities (observed black-box).
    if (activity_kept_literal && columns->activity_type == DataFrameColumnType::kString)
      columns->literal_activity_key = header[activity_index];
    // A column the copies replace leaves its place: the copies follow the
    // header's other columns (round BO, observed black-box).
    columns->order.clear();
    for (std::size_t index = 0; index < header.size(); ++index)
      if (!replaced_by_copy(index)) columns->order.push_back(header[index]);
    for (const char* name : {"case:concept:name", "concept:name", "time:timestamp"}) {
      if (std::string_view(name) == "time:timestamp" && !timestamp_index) continue;
      if (std::find(columns->order.begin(), columns->order.end(), name) == columns->order.end())
        columns->order.emplace_back(name);
    }
    for (const char* name : {"@@index", "@@case_index"})
      if (std::find(columns->order.begin(), columns->order.end(), name) == columns->order.end())
        columns->order.emplace_back(name);
    // Repeated column names are renamed by read_csv ("a.1"); such a frame
    // is not modelled.
    if (unique) frame_columns = std::move(columns);
    between_passes();
  }
  // Batch case-attribute cells per kept row (input_order), chosen per case
  // once the events are known.
  std::vector<std::vector<EventAttribute>> row_case_attributes;

  std::size_t parsed_timestamps = 0;
  std::optional<std::pair<std::size_t, std::string>> first_bad_timestamp;
  // format_dataframe also drops a row whose timestamp is NA once the column
  // converts to dates, as it drops one without a case id or activity. The
  // conversion is decided from every row of the column, rows without a case
  // id or activity too: a cell that parses, or a NaT spelling (to_datetime
  // reads `NaT`, `NAT` and `nat` as missing dates), makes the column dates,
  // and then a cell that cannot be converted (a whitespace-only one too)
  // refuses the frame. A column with no date keeps every row (see the
  // conversion below), and stream readers keep NA spellings as values.
  const auto nat_timestamp = [](std::string_view text) {
    return text == "NaT" || text == "NAT" || text == "nat";
  };
  bool drop_untimed_rows = false;
  std::optional<std::pair<std::size_t, std::string>> first_unconverted_timestamp;
  // Round LM-C5 (csv_untimed_rows.hpp): the app's open drops a row whose time
  // cannot be read instead of refusing the file, and counts what it dropped.
  const bool drop_unreadable = reference_batch && csv_drop_unreadable_times();
  CsvUntimedRows* const untimed_record = reference_batch ? csv_untimed_rows_record() : nullptr;
  // to_datetime moves the whole column to nanoseconds when an ISO cell has
  // more than six fraction digits; a date outside that range then fails the
  // conversion and the column stays text.
  bool nanosecond_column = false;
  std::optional<std::pair<std::size_t, std::string>> first_outside_nanoseconds;
  const auto note_timestamp = [&](const ReferenceTimestamp& parsed, std::size_t line,
                                  const std::string& cell) {
    nanosecond_column = nanosecond_column || parsed.nanosecond_fraction;
    if (!first_outside_nanoseconds && outside_nanosecond_range(parsed.text))
      first_outside_nanoseconds = std::make_pair(line, cell);
  };
  // Whether read_csv keeps the timestamp column as text (then its
  // all-numeric cells read as dates too); decided once, when a cell needs it.
  std::optional<bool> timestamp_text_column;
  const auto numeric_timestamps = [&]() {
    if (!timestamp_text_column) {
      std::vector<std::string> cells;
      cells.reserve(pending.size());
      pending.every([&](const PendingRow& row, std::size_t) {
        cells.push_back(row.event.timestamp);
        return true;
      });
      timestamp_text_column = infer_reference_column(cells).kind == ReferenceCsvColumnKind::kText;
    }
    return *timestamp_text_column;
  };
  const auto parse_timestamp = [&](const std::string& timestamp, bool padded) {
    const bool numeric = reference_batch &&
                         std::all_of(timestamp.begin(), timestamp.end(),
                                     [](char ch) {
                                       return (ch >= '0' && ch <= '9') || ch == ' ' || ch == '.' || ch == '/' ||
                                              ch == '-' || ch == ';' || ch == '\'';
                                     }) &&
                         numeric_timestamps();
    return reference_timestamp(timestamp, padded, numeric);
  };
  // European numeric dates: the whole column day-first when only day-first
  // cells disambiguate it (see g_day_first_dates).
  bool day_first_column = false;
  if (timestamp_index && !plain_times) {
    bool day_only = false, month_only = false;
    pending.every([&](const PendingRow& row, std::size_t) {
      if (row.plain_timestamp) return true;
      switch (numeric_date_order_evidence(row.event.timestamp)) {
        case DateOrderEvidence::kDayFirst: day_only = true; break;
        case DateOrderEvidence::kMonthFirst: month_only = true; break;
        case DateOrderEvidence::kNone: break;
      }
      return !month_only;
    });
    day_first_column = day_only && !month_only;
  }
  const ScopedDayFirstDates day_first_dates(day_first_column);
  if (reference_batch && timestamp_index && plain_times) {
    drop_untimed_rows = pending.size() > 0;
  } else if (reference_batch && timestamp_index) {
    pending.every([&](const PendingRow& row, std::size_t) {
      poll();
      if (row.plain_timestamp) {
        drop_untimed_rows = true;
        return true;
      }
      const auto& timestamp = row.event.timestamp;
      if (row.blank_timestamp) {
        // Round LM-C5: with the app's csv_drop_unreadable_times a cell of only
        // spaces is an empty time (its row is dropped), not a refusal.
        if (!first_unconverted_timestamp && !drop_unreadable)
          first_unconverted_timestamp = std::make_pair(row.line_number, std::string{});
        return true;
      }
      if (is_reference_na_token(timestamp)) return true;
      if (nat_timestamp(timestamp)) {
        drop_untimed_rows = true;
        return true;
      }
      // Once the column holds dates, the scan below parses the kept rows.
      if (drop_untimed_rows && case_of(row) && activity_of(row)) return true;
      if (auto parsed = parse_timestamp(timestamp, row.padded_timestamp)) {
        drop_untimed_rows = true;
        note_timestamp(*parsed, row.line_number, timestamp);
      } else if (!first_unconverted_timestamp && !drop_unreadable)
        first_unconverted_timestamp = std::make_pair(row.line_number, timestamp);
      return true;
    });
  }
  const auto row_kept = [&](const PendingRow& row) {
    return case_of(row) && activity_of(row) &&
           !(drop_untimed_rows && !row.plain_timestamp &&
             (is_reference_na_token(row.event.timestamp) || nat_timestamp(row.event.timestamp)));
  };
  // Round LY: the kept rows' times are read on several threads first (each
  // cell alone; the column-wide choices above are made already). Rows whose
  // time stays as it is written need none (round NE).
  struct ReadTimestamp {
    std::optional<ReferenceTimestamp> parsed;
    bool outside = false;
  };
  std::vector<ReadTimestamp> read_timestamps;
  if (timestamp_index && !plain_times) {
    // Whether read_csv keeps the column as text is decided once, here, when
    // a cell needs it (parse_timestamp reads it on every thread).
    bool all_plain = true;
    pending.every([&](const PendingRow& row, std::size_t) {
      if (row.plain_timestamp) return true;
      all_plain = false;
      if (!reference_batch) return false;
      if (!row_kept(row) || is_reference_na_token(row.event.timestamp) ||
          !std::all_of(row.event.timestamp.begin(), row.event.timestamp.end(), [](char ch) {
            return (ch >= '0' && ch <= '9') || ch == ' ' || ch == '.' || ch == '/' || ch == '-' || ch == ';' ||
                   ch == '\'';
          }))
        return true;
      (void)numeric_timestamps();
      return false;
    });
    if (!all_plain) {
      read_timestamps.resize(pending.size());
      run_parts(pending.threads(), [&](std::size_t t) { return pending.begin_of(t); },
                [&](std::size_t, std::size_t begin, std::size_t end) {
        const ScopedDayFirstDates part_dates(day_first_column);
        for (std::size_t i = begin; i < end; ++i) {
          const auto& row = pending[i];
          if (row.plain_timestamp || !row_kept(row) || is_reference_na_token(row.event.timestamp)) continue;
          auto& read = read_timestamps[i];
          read.parsed = parse_timestamp(row.event.timestamp, row.padded_timestamp);
          if (read.parsed) read.outside = outside_nanosecond_range(read.parsed->text);
        }
      });
    }
  }
  between_passes();
  // Round NE: the kept rows and the case of each are told first, in file
  // order; then the events and table rows are put in their places on several
  // threads, each case whole on one of them.
  // Round NU: each part of the rows tells its own, which are put together in
  // order.
  struct KeptRows {
    std::vector<std::size_t> rows;         // the kept ones
    std::vector<std::size_t> case_places;  // of each, its case among `cases`
    std::vector<std::string_view> cases;   // in order of their first rows
    std::vector<std::size_t> case_counts;
    std::size_t parsed = 0;
    bool nanoseconds = false;
    std::optional<std::pair<std::size_t, std::string>> first_outside, first_bad;
    CsvUntimedRows untimed;
  };
  std::vector<KeptRows> kept_parts(pending.threads());
  const auto part_begin = [&](std::size_t t) { return pending.begin_of(t); };
  run_parts(pending.threads(), part_begin, [&](std::size_t t, std::size_t begin, std::size_t end) {
    auto& part = kept_parts[t];
    part.rows.reserve(end - begin);
    part.case_places.reserve(end - begin);
    // The cancel hook is asked on the calling thread only.
    CancellationCheck part_poll(options.cancelled, kCancelled, 4096);
    // The names lie in the rows and the typed texts, which stay in place
    // until the events are moved.
    std::unordered_map<std::string_view, std::size_t> places;
    std::size_t last_place = 0;
    for (std::size_t at = begin; at < end; ++at) {
      if (t == 0) part_poll();
      const auto& row = pending[at];
      const auto* case_id = case_of(row);
      const auto* activity = activity_of(row);
      if (!row_kept(row)) {
        // A row with a case and an activity left out for its empty or NA time.
        if (case_id && activity) ++part.untimed.missing;
        // Round LM-C84: or for its empty case or activity, unless it is a blank line.
        else if (case_id) ++part.untimed.without_activity;
        else if (activity || (timestamp_index && !row.blank_timestamp && !row.event.timestamp.empty()))
          ++part.untimed.without_case;
        if (untimed_record) part.untimed.left_out.push_back(at);
        continue;
      }
      if (timestamp_index && row.plain_timestamp) {
        ++part.parsed;
      } else if (timestamp_index && !is_reference_na_token(row.event.timestamp)) {
        // Decided per column after the scan; see apply below.
        const auto& timestamp = row.event.timestamp;
        const auto& read = read_timestamps[at];
        if (read.parsed) {
          part.nanoseconds = part.nanoseconds || read.parsed->nanosecond_fraction;
          if (!part.first_outside && read.outside) part.first_outside = std::make_pair(row.line_number, timestamp);
          ++part.parsed;
        } else if (drop_unreadable && drop_untimed_rows) {
          // Round LM-C5: the column holds dates; this row's time is text they
          // cannot read, so the row is left out (and named) instead of the file.
          if (part.untimed.unreadable++ == 0) {
            part.untimed.example = timestamp;
            part.untimed.example_row = row.line_number;
          }
          if (untimed_record) part.untimed.left_out.push_back(at);
          continue;
        } else if (!part.first_bad) {
          part.first_bad = std::make_pair(row.line_number, timestamp);
        }
      }
      if (part.cases.empty() || part.cases[last_place] != *case_id) {
        last_place = places.try_emplace(*case_id, part.cases.size()).first->second;
        if (last_place == part.cases.size()) {
          part.cases.push_back(*case_id);
          part.case_counts.push_back(0);
        }
      }
      ++part.case_counts[last_place];
      part.rows.push_back(at);
      part.case_places.push_back(last_place);
    }
  });
  // How many kept rows come before each part's, and the case of each of its
  // cases.
  std::vector<std::size_t> kept_before(kept_parts.size() + 1), case_ends;
  std::vector<std::vector<std::size_t>> part_cases(kept_parts.size());
  const auto first_cases = first_of_same_text(kept_parts.size(), [&](std::size_t t) -> const auto& { return kept_parts[t].cases; });
  {
    for (std::size_t t = 0; t < kept_parts.size(); ++t) {
      auto& part = kept_parts[t];
      kept_before[t + 1] = kept_before[t] + part.rows.size();
      parsed_timestamps += part.parsed;
      nanosecond_column = nanosecond_column || part.nanoseconds;
      if (!first_outside_nanoseconds) first_outside_nanoseconds = std::move(part.first_outside);
      if (!first_bad_timestamp) first_bad_timestamp = std::move(part.first_bad);
      if (untimed_record) {
        untimed_record->missing += part.untimed.missing;
        untimed_record->without_activity += part.untimed.without_activity;
        untimed_record->without_case += part.untimed.without_case;
        if (untimed_record->unreadable == 0 && part.untimed.unreadable > 0) {
          untimed_record->example = std::move(part.untimed.example);
          untimed_record->example_row = part.untimed.example_row;
        }
        untimed_record->unreadable += part.untimed.unreadable;
        untimed_record->left_out.insert(untimed_record->left_out.end(), part.untimed.left_out.begin(),
                                        part.untimed.left_out.end());
      }
      part_cases[t].reserve(part.cases.size());
      for (std::size_t c = 0; c < part.cases.size(); ++c) {
        const auto [first_part, first_place] = first_cases[t][c];
        const auto found = first_part == t && first_place == c ? case_ends.size() : part_cases[first_part][first_place];
        if (found == case_ends.size()) case_ends.push_back(0);
        case_ends[found] += part.case_counts[c];
        part_cases[t].push_back(found);
      }
    }
  }
  const std::size_t kept_count = kept_before.back();
  between_passes();

  // A column the reference converts (every non-NA cell parses) is stored in
  // its converted spelling. A column mixing dates with unconvertible text is
  // rejected: the reference leaves it textual and its consumers then reject
  // the frame, and keeping it would silently yield untimed events. A column
  // with no date at all keeps its opaque text, the established native
  // contract for non-temporal timestamp selectors.
  const bool converted = timestamp_index && (reference_batch ? drop_untimed_rows : parsed_timestamps > 0);
  if (converted) {
    if (first_unconverted_timestamp &&
        (!first_bad_timestamp || first_unconverted_timestamp->first < first_bad_timestamp->first))
      first_bad_timestamp = first_unconverted_timestamp;
    if (reference_batch && nanosecond_column && first_outside_nanoseconds &&
        (!first_bad_timestamp || first_outside_nanoseconds->first < first_bad_timestamp->first))
      throw std::runtime_error(
          "CSV row " + std::to_string(first_outside_nanoseconds->first) + " has a timestamp '" +
          first_outside_nanoseconds->second + "' in column '" + header[*timestamp_index] +
          "' outside the nanosecond range that a fraction of more than six digits gives the "
          "column, so pandas leaves the column unconverted");
    if (first_bad_timestamp) {
      const auto& text = first_bad_timestamp->second;
      throw std::runtime_error(
          "CSV row " + std::to_string(first_bad_timestamp->first) + " has " +
          (text.empty() ? std::string("a whitespace-only timestamp")
                        : "a timestamp '" + text + "'") +
          " in column '" + header[*timestamp_index] +
          "' that cannot be parsed as a date/time");
    }
  }

  // Puts a kept row's typed texts, time and case cells where they belong;
  // `trace` holds the case's rows before it.
  const auto place_row = [&](PendingRow& row, std::size_t order, Trace& trace) {
    if (reference_batch && !case_attribute_indices.empty()) {
      // The DataFrame keeps every row's case cells: case filters and
      // statistics test them per row (a blank or NA cell is null there).
      // Rows of a case that repeat the previous row's cells share its list.
      // The frame's own cell of such a column is NaN too (case_na_texts).
      if (preserve_table && !case_na_texts.empty())
        for (std::size_t j = 0; j < case_attribute_indices.size() && j < row.case_attributes.size(); ++j) {
          const auto na_texts = case_na_texts.find(row.case_attributes[j].key);
          const auto index = case_attribute_indices[j];
          if (na_texts == case_na_texts.end() || !na_texts->second.contains(row.case_attributes[j].value) ||
              index >= row.table_row.size() || !row.table_row[index])
            continue;
          row.table_row[index]->value.clear();
          row.table_row[index]->is_null = true;
        }
      std::vector<EventAttribute> cells = row.case_attributes;
      for (auto& cell : cells) {
        if (literal_case_keys.contains(cell.key)) continue;
        const auto na_texts = case_na_texts.find(cell.key);
        if (cell.value.empty() || is_reference_na_token(cell.value) ||
            (na_texts != case_na_texts.end() && na_texts->second.contains(cell.value))) {
          cell.value.clear();
          cell.is_null = true;
        }
      }
      if (!trace.events.empty() && trace.events.back().case_row_attributes.cells() == cells)
        row.event.case_row_attributes = trace.events.back().case_row_attributes;
      else
        row.event.case_row_attributes = std::move(cells);
      row_case_attributes[order] = std::move(row.case_attributes);
    } else {
      for (auto& attribute : row.case_attributes) {
        // The first row carrying a value sets it; later rows of the same case
        // repeat it in a flat file, so they are ignored (as is a conflict).
        if (trace.attribute(attribute.key) != nullptr) continue;
        trace.attributes.push_back(std::move(attribute));
      }
    }

    // The typed texts are written only where they differ from the cell
    // (round LY: rewriting each long activity name cost a copy a row).
    const auto set_text = [&](std::string& target, std::size_t index, const std::string& text) {
      if (preserve_table && index < row.table_row.size())
        if (auto& cell = row.table_row[index]; cell && cell.read().value != text) cell->value = text;
      if (target != text) target = text;
    };
    if (case_ids) set_text(row.event.case_id, case_index, *case_of(row));
    if (activities) set_text(row.event.activity, activity_index, *activity_of(row));
    row.event.input_order = order;
    if (!converted || row.plain_timestamp) return;
    auto& read = read_timestamps[row.token];
    // An NA cell's time is empty.
    const std::string text = read.parsed ? std::move(read.parsed->text) : std::string{};
    set_text(row.event.timestamp, *timestamp_index, text);
    if (!text.empty()) return;
    row.event.timestamp_state = FirstClassAttributeState::kMissing;
    if (preserve_table && row.table_row[*timestamp_index])
      row.table_row[*timestamp_index]->first_class_state = FirstClassAttributeState::kMissing;
  };
  // The reference takes every case attribute from the case's first row
  // after sorting by timestamp and row (rows without a timestamp are dropped
  // there, so they count only when no row is timed); a blank or NA cell in
  // that row leaves the attribute missing.
  const auto take_case_attributes = [&](Trace& trace) {
    const Event* chosen = trace.events.empty() ? nullptr : &trace.events.front();
    std::optional<ParsedExactTimestamp> chosen_instant;
    const auto earlier = [](const ParsedExactTimestamp& lhs, const ParsedExactTimestamp& rhs) {
      return lhs.seconds != rhs.seconds ? lhs.seconds < rhs.seconds
                                        : lhs.nanoseconds < rhs.nanoseconds;
    };
    for (const auto& event : trace.events) {
      if (!timestamp_index) break;
      const auto instant = parse_timestamp_exact(event.timestamp);
      if (!instant) continue;
      if (!chosen_instant || earlier(*instant, *chosen_instant)) {
        chosen = &event;
        chosen_instant = instant;
      }
    }
    if (!chosen) return;
    for (auto& attribute : row_case_attributes[chosen->input_order]) {
      if ((attribute.value.empty() || is_reference_na_token(attribute.value)) &&
          !literal_case_keys.contains(attribute.key))
        continue;
      if (const auto na_texts = case_na_texts.find(attribute.key);
          na_texts != case_na_texts.end() && na_texts->second.contains(attribute.value))
        continue;
      trace.attributes.push_back(std::move(attribute));
    }
  };

  // The kept rows of each case in file order: case c's end at case_ends[c].
  std::vector<std::size_t> kept(kept_count), case_rows(kept_count);
  {
    std::size_t end = 0;
    for (auto& count : case_ends) count = std::exchange(end, end + count);
    // Where each part's rows of each of its cases begin.
    for (std::size_t t = 0; t < kept_parts.size(); ++t)
      for (std::size_t c = 0; c < part_cases[t].size(); ++c)
        part_cases[t][c] = std::exchange(case_ends[part_cases[t][c]],
                                         case_ends[part_cases[t][c]] + kept_parts[t].case_counts[c]);
    run_parts(kept_parts.size(), [](std::size_t t) { return t; }, [&](std::size_t t, std::size_t, std::size_t) {
      auto part = std::move(kept_parts[t]);
      for (std::size_t i = 0; i < part.rows.size(); ++i) {
        const auto order = kept_before[t] + i;
        kept[order] = part.rows[i];
        pending.want(part.rows[i]);
        case_rows[part_cases[t][part.case_places[i]]++] = order;
      }
    });
  }
  kept_parts = {};
  part_cases = {};
  const auto case_begin = [&](std::size_t c) { return c == 0 ? std::size_t{0} : case_ends[c - 1]; };
  log.traces.resize(case_ends.size());
  if (preserve_table) table.rows.resize(kept.size());
  if (!case_attribute_indices.empty()) row_case_attributes.resize(kept.size());
  // Each part takes the cases of about as many rows.
  const auto first_case_of = [&](std::size_t t) {
    const auto rows = kept.size() / pending.threads() * t;
    if (t == pending.threads()) return case_ends.size();
    return static_cast<std::size_t>(std::upper_bound(case_ends.begin(), case_ends.end(), rows) - case_ends.begin());
  };
  std::atomic<bool> given_up{false};
  run_parts(pending.threads(), first_case_of, [&](std::size_t part, std::size_t first_case, std::size_t last_case) {
    // The cancel hook is asked on the calling thread only.
    CancellationCheck part_poll(options.cancelled, kCancelled, 4096);
    for (std::size_t c = first_case; c < last_case; ++c) {
      auto& trace = log.traces[c];
      const auto rows = std::span<const std::size_t>(case_rows).subspan(case_begin(c), case_ends[c] - case_begin(c));
      trace.case_id = *case_of(pending[kept[rows.front()]]);
      trace.case_id_state = FirstClassAttributeState::kPresent;
      trace.case_id_source_key = header_keys[case_index];
      trace.events.reserve(rows.size());
      // Plain times of one shape, each not before the last, are in order.
      bool in_order = true;
      for (const auto order : rows) {
        if (given_up.load(std::memory_order_relaxed)) return;
        if (part == 0) {
          try {
            part_poll();
          } catch (...) {
            given_up = true;
            throw;
          }
        }
        auto& row = pending[kept[order]];
        place_row(row, order, trace);
        if (preserve_table) table.rows[order] = std::move(row.table_row);
        if (in_order && timestamp_index) {
          const auto& time = row.event.timestamp;
          in_order = row.plain_timestamp && time.size() == 19;
          if (in_order && !trace.events.empty()) {
            const auto& before = trace.events.back().timestamp;
            in_order = before[10] == time[10] && before <= time;
          }
        }
        trace.events.push_back(std::move(row.event));
        pending.taken(kept[order]);
      }
      if (reference_batch && !case_attribute_indices.empty()) take_case_attributes(trace);
      // format_dataframe sorts the datetime64 column, at nanosecond (or
      // finer-than-double) resolution.
      if (timestamp_index && !in_order) order_events_by_exact_time(trace.events);
    }
  });
  between_passes();
  pending.release();
  blank_cells = {};
  row_case_attributes = {};
  case_ids.reset();
  activities.reset();

  // format_dataframe sorts the frame by the string case id (then timestamp
  // and row index), so the converted log lists its cases in code-point order
  // of their ids. UTF-8 byte order is code-point order.
  between_passes();
  if (reference_batch) {
    // Sorted by place, then each case moved once (round LY: a Trace is
    // large to move, and the sort moved each about log2(cases) times).
    const auto order = order_of_texts(log.traces.size(), [&](std::size_t at) -> std::string_view { return log.traces[at].case_id; });
    if (!order.empty()) {
      std::vector<Trace> sorted;
      sorted.reserve(order.size());
      for (const auto at : order) sorted.push_back(std::move(log.traces[at]));
      log.traces = std::move(sorted);
    }
  }
  if (frame_columns) {
    // The timestamp column (and its copy) is in nanoseconds when any data row
    // has a cell below the microsecond (round BO; nanosecond_column).
    for (auto& column : frame_columns->columns)
      if (column.role == FirstClassAttributeRole::kTimestamp) {
        column.nanoseconds = nanosecond_column;
        column.day_first = day_first_column;
      }
    // format_dataframe's "@@index" and "@@case_index": each kept row's place
    // in the sorted frame and its case's place (observed black-box).
    frame_columns->row_index.assign(kept_count, 0);
    frame_columns->case_index.assign(kept_count, 0);
    std::vector<std::size_t> events_before(log.traces.size() + 1);
    for (std::size_t c = 0; c < log.traces.size(); ++c)
      events_before[c + 1] = events_before[c] + log.traces[c].events.size();
    // Each part takes the cases of about as many events.
    const std::size_t index_threads = read_threads(kept_count, 65536);
    const auto first_trace_of = [&](std::size_t t) {
      if (t == index_threads) return log.traces.size();
      return static_cast<std::size_t>(std::lower_bound(events_before.begin(), events_before.end(),
                                                       kept_count / index_threads * t) - events_before.begin());
    };
    run_parts(index_threads, first_trace_of, [&](std::size_t, std::size_t first, std::size_t last) {
      for (std::size_t c = first; c < last; ++c) {
        auto position = static_cast<std::int64_t>(events_before[c]);
        for (const auto& event : log.traces[c].events) {
          frame_columns->row_index[event.input_order] = position++;
          frame_columns->case_index[event.input_order] = static_cast<std::int64_t>(c);
        }
      }
    });
    log.dataframe_columns = std::move(frame_columns);
  }

  if (preserve_table) table.validate();
  return result;
}

}  // namespace

std::vector<std::optional<std::string>> reference_csv_column_text(
    const std::vector<std::string>& cells) {
  return infer_reference_column(cells).text;
}

ReferenceCsvColumn reference_csv_column(const std::vector<std::string>& cells) {
  return infer_reference_column(cells);
}

// One present CSV cell as the frame holds it in its column.
EventAttribute csv_dataframe_cell(const DataFrameColumn& column, const std::string& text) {
  const auto& key = column.key;
  EventAttribute cell{key, text, AttributeKind::kString};
  switch (column.type) {
    case DataFrameColumnType::kInt64: {
      std::int64_t value = 0;
      if (signed_cell(text, value) == IntegerCell::kFits) {
        cell.kind = AttributeKind::kInt;
        cell.value = std::to_string(value);
        cell.typed_value = value;
        break;
      }
      UnsignedScan scan;
      std::uint64_t unsigned_value = 0;
      if (unsigned_cell(text, scan, unsigned_value) == IntegerCell::kFits) {
        cell.kind = AttributeKind::kInt;
        cell.value = std::to_string(unsigned_value);
        cell.typed_value = unsigned_value;
      }
      break;
    }
    case DataFrameColumnType::kFloat64: {
      std::optional<double> value;
      std::int64_t integer = 0;
      if (signed_cell(text, integer) == IntegerCell::kFits)
        // read_csv reads "-0" in a column parsed as floats as -0.0 (round
        // HN, observed black-box; an integer column upcast by a gap 0.0).
        value = integer == 0 && !column.integer_cells && text.find('-') != std::string::npos
                    ? -0.0 : static_cast<double>(integer);
      else
        value = pandas_float_cell(text);
      if (!value) break;
      cell.kind = AttributeKind::kFloat;
      cell.value = python_float_text(*value);
      cell.typed_value = *value;
      break;
    }
    case DataFrameColumnType::kBool:
      if (equals_ascii_ignoring_case(text, "true") || equals_ascii_ignoring_case(text, "false")) {
        const bool value = equals_ascii_ignoring_case(text, "true");
        cell.kind = AttributeKind::kBoolean;
        cell.value = value ? "true" : "false";
        cell.typed_value = value;
      }
      break;
    case DataFrameColumnType::kObject:
      if (auto value = python_int_text(text)) {
        cell.kind = AttributeKind::kInt;
        cell.value = std::move(*value);
        std::int64_t integer = 0;
        if (signed_cell(cell.value, integer) == IntegerCell::kFits) cell.typed_value = integer;
      }
      break;
    case DataFrameColumnType::kDate: {
      // A text column format_dataframe converted to dates.
      const ScopedDayFirstDates day_first_dates(column.day_first);
      if (const auto parsed = reference_mixed_timestamp(text))
        if (auto date = csv_utc_date_cell(key, parsed->text)) return std::move(*date);
      break;
    }
    case DataFrameColumnType::kString:
      break;
  }
  return cell;
}

std::optional<ReferenceMixedTimestamp> reference_mixed_timestamp(const std::string& cell) {
  auto parsed = reference_timestamp(cell, false, true);
  if (!parsed) return std::nullopt;
  const bool outside = outside_nanosecond_range(parsed->text);
  return ReferenceMixedTimestamp{std::move(parsed->text), parsed->nanosecond_fraction, outside};
}

std::string reference_csv_float_text(double value) {
  return python_float_text(value);
}

std::vector<std::string> reference_csv_header_names(std::vector<std::string> names) {
  // Named columns first, then the unnamed ones, each in header order.
  std::vector<std::size_t> order;
  std::vector<std::size_t> unnamed;
  order.reserve(names.size());
  for (std::size_t i = 0; i < names.size(); ++i) {
    if (names[i].empty()) {
      names[i] = "Unnamed: " + std::to_string(i);
      unnamed.push_back(i);
    } else {
      order.push_back(i);
    }
  }
  order.insert(order.end(), unnamed.begin(), unnamed.end());
  const std::unordered_set<std::string> present(names.begin(), names.end());
  // How many times each name has been taken; a repeat tries name.N from
  // that count on, past every N the header itself already spells.
  std::unordered_map<std::string, std::size_t> counts;
  for (const auto i : order) {
    const std::string base = names[i];
    std::string column = base;
    std::size_t count = counts[base];
    while (count > 0) {
      counts[base] = count + 1;
      column = base + "." + std::to_string(count);
      if (present.contains(column)) {
        ++count;
      } else {
        const auto found = counts.find(column);
        count = found == counts.end() ? 0 : found->second;
      }
    }
    names[i] = column;
    counts[column] = count + 1;
  }
  return names;
}

CsvEventData import_csv_event_data(
    std::istream& input,
    const CsvImportOptions& options) {
  return import_csv_event_data_impl(input, options, true);
}

CsvEventData import_csv_event_data(
    const std::filesystem::path& path,
    const CsvImportOptions& options) {
  std::ifstream input(path);
  if (!input) {
    throw std::runtime_error("Unable to open CSV event log: " + path.string());
  }
  return import_csv_event_data(input, options);
}

namespace {

// Where the field at `index` lies in a record, its quotes included (see
// parse_csv_row); nothing where the record has fewer fields.
std::optional<std::pair<std::size_t, std::size_t>> csv_field_place(std::string_view record, char delimiter,
                                                                   std::size_t index) {
  for (std::size_t at = 0;; --index) {
    auto end = at;
    if (end < record.size() && record[end] == '"')
      for (++end; end < record.size(); ++end)
        if (record[end] == '"') {
          if (end + 1 < record.size() && record[end + 1] == '"') ++end;
          else break;
        }
    end = std::min(record.find(delimiter, end), record.size());
    if (index == 0) return std::pair{at, end - at};
    if (end == record.size()) return std::nullopt;
    at = end + 1;
  }
}

// "2024-03-04...": read the same way whatever stands in the other rows.
bool written_year_first(std::string_view field) {
  if (!field.empty() && field.front() == '"') field.remove_prefix(1);
  field = trimmed_view(field);
  if (field.empty()) return true;
  constexpr std::string_view kShape = "0000-00-00";
  if (field.size() < kShape.size()) return false;
  for (std::size_t i = 0; i < kShape.size(); ++i)
    if (kShape[i] == '-' ? field[i] != '-' : !is_digit_ascii(field[i])) return false;
  return true;
}

}  // namespace

std::optional<std::string> csv_rows_as_written(const CsvRowSelection& selection) {
  const auto& wanted = *selection.wanted;
  static const std::vector<std::size_t> kNone;
  const auto& left_out = selection.left_out ? *selection.left_out : kNone;
  CsvRecords records(selection.text, selection.delimiter);
  std::string_view record;
  bool lone_cr = false;
  const auto next = [&] {
    do {
      if (!records.next(record, lone_cr)) return false;
      if (lone_cr) return true;
      if (records.offset(record) == 0 && record.starts_with("\xEF\xBB\xBF")) record.remove_prefix(3);
    } while (is_reference_blank_line(record, selection.delimiter));
    return true;
  };
  if (!next() || lone_cr) return std::nullopt;
  const auto columns = parse_csv_row(record, selection.delimiter, false).size();
  std::string result(selection.text.substr(0, records.offset(record) + record.size()));
  // As the file ends its lines.
  const std::string_view line_end =
      selection.text.substr(std::min(result.size(), selection.text.size())).starts_with("\r\n") ? "\r\n" : "\n";
  result += line_end;
  std::size_t row = 0;
  auto left = left_out.begin();
  static const std::vector<CsvRowSelection::Changed> kUnchanged;
  const auto& changed = selection.changed ? *selection.changed : kUnchanged;
  auto change = changed.begin();
  // The cells of a row to write anew, by column; no text: the time.
  std::vector<std::pair<std::size_t, const std::string*>> cells;
  for (std::size_t place = 0; next(); ++place) {
    if (lone_cr) return std::nullopt;
    // The import takes the first row's shape for all of them.
    if (place == 0 && parse_csv_row(record, selection.delimiter, false).size() > columns) return std::nullopt;
    if (left != left_out.end() && *left == place) {
      ++left;
      continue;
    }
    if (row == wanted.size()) return std::nullopt;
    while (change != changed.end() && change->row < row) ++change;
    if (!wanted[row++]) continue;
    // What stands between two rewritten fields is copied as it is.
    std::size_t written = 0;
    const auto put = [&](const std::pair<std::size_t, std::size_t>& field, std::string_view text) {
      result += record.substr(written, field.first - written);
      const bool quoted = text.find_first_of("\"\r\n") != std::string_view::npos ||
                          text.find(selection.delimiter) != std::string_view::npos;
      if (quoted) result += '"';
      for (const char ch : text) {
        if (ch == '"') result += '"';
        result += ch;
      }
      if (quoted) result += '"';
      written = field.first + field.second;
    };
    cells.clear();
    const std::string* renamed = selection.renamed_column ? selection.renamed(row - 1) : nullptr;
    bool timed = !selection.time_column;
    for (; change != changed.end() && change->row == row - 1; ++change) {
      if (selection.time_column == change->column) timed = true;
      if (!renamed || selection.renamed_column != change->column) cells.emplace_back(change->column, &change->text);
    }
    if (renamed) cells.emplace_back(*selection.renamed_column, renamed);
    if (!timed) cells.emplace_back(*selection.time_column, nullptr);
    if (cells.size() > 1) std::sort(cells.begin(), cells.end());
    for (const auto& [column, text] : cells) {
      const auto field = csv_field_place(record, selection.delimiter, column);
      if (!text) {
        if (!field || written_year_first(record.substr(field->first, field->second))) continue;
        const auto time = selection.time(row - 1);
        if (!time.empty() && written_year_first(time)) put(*field, time);
        continue;
      }
      // A name with blanks around it would lose them on being read.
      if (!field || trimmed_view(*text).size() != text->size()) return std::nullopt;
      put(*field, *text);
    }
    result += record.substr(written);
    result += line_end;
  }
  if (row != wanted.size() || left != left_out.end()) return std::nullopt;
  return result;
}

bool is_pandas_csv_na_text(std::string_view text) {
  return is_reference_na_token(text);
}

EventTable read_csv_reference_table(std::istream& input, char kDelimiter) {
  std::string line;
  std::size_t line_number = 1;
  bool lone_cr = false, after_lone_cr_blank = false;
  const auto read_record = [&]() {
    if (!read_csv_record(input, line, kDelimiter, &lone_cr)) return false;
    if (after_lone_cr_blank) apply_lone_cr_blank_quirk(line, kDelimiter, line_number + 1);
    after_lone_cr_blank = false;
    return true;
  };
  constexpr const char* kNoColumns =
      "pandas.read_csv refuses the file: No columns to parse from file";
  if (!read_record()) throw std::invalid_argument(kNoColumns);
  if (line.size() >= 3 && static_cast<unsigned char>(line[0]) == 0xEF &&
      static_cast<unsigned char>(line[1]) == 0xBB &&
      static_cast<unsigned char>(line[2]) == 0xBF)
    line.erase(0, 3);
  while (is_reference_blank_line(line, kDelimiter)) {
    after_lone_cr_blank = lone_cr;
    if (!read_record()) throw std::invalid_argument(kNoColumns);
    ++line_number;
  }
  const auto header = reference_csv_header_names(parse_csv_row(line, kDelimiter, false));
  std::vector<std::vector<std::string>> rows;
  bool first = true;
  while (read_record()) {
    ++line_number;
    if (line.empty() || is_reference_blank_line(line, kDelimiter)) {
      after_lone_cr_blank = lone_cr;
      continue;
    }
    auto fields = parse_csv_row(line, kDelimiter, false);
    if (fields.size() > header.size()) {
      if (first)
        throw std::invalid_argument(
            "CSV line " + std::to_string(line_number) + " has more fields than the header, "
            "which pandas.read_csv reads as index columns; this reader keeps a RangeIndex "
            "and refuses the file");
      throw std::invalid_argument(
          "pandas.read_csv refuses the file: Error tokenizing data. C error: Expected " +
          std::to_string(header.size()) + " fields in line " + std::to_string(line_number) +
          ", saw " + std::to_string(fields.size()));
    }
    first = false;
    fields.resize(header.size());  // read_csv pads a short row with NaN
    rows.push_back(std::move(fields));
  }

  EventTable table;
  table.columns = header;
  table.dtypes.assign(header.size(), "object");
  table.rows.assign(rows.size(), EventTable::Row(header.size()));
  const auto null_cell = [](const CompactString& key) {
    EventAttribute cell{key, "", AttributeKind::kString};
    cell.is_null = true;
    return cell;
  };
  std::vector<std::string> cells(rows.size());
  for (std::size_t column = 0; column < header.size() && !rows.empty(); ++column) {
    const CompactString key(header[column]);  // one shared name per column (round LX)
    for (std::size_t row = 0; row < rows.size(); ++row) cells[row] = rows[row][column];
    bool literal = false;
    const auto typed = infer_reference_column(cells, nullptr, &literal);
    bool has_na = false;
    for (const auto& text : typed.text) has_na = has_na || !text;
    bool unsigned_column = false;
    if (typed.kind == ReferenceCsvColumnKind::kInteger)
      for (const auto& text : typed.text) {
        std::int64_t value = 0;
        if (text && signed_cell(*text, value) != IntegerCell::kFits) unsigned_column = true;
      }
    switch (typed.kind) {
      case ReferenceCsvColumnKind::kInteger: table.dtypes[column] = unsigned_column ? "uint64" : "int64"; break;
      case ReferenceCsvColumnKind::kFloat: table.dtypes[column] = "float64"; break;
      case ReferenceCsvColumnKind::kBoolean: table.dtypes[column] = has_na ? "object" : "bool"; break;
      case ReferenceCsvColumnKind::kText: table.dtypes[column] = "str"; break;
      case ReferenceCsvColumnKind::kObject: table.dtypes[column] = literal ? "str" : "object"; break;
    }
    for (std::size_t row = 0; row < rows.size(); ++row) {
      auto& cell = table.rows[row][column];
      const auto& text = typed.text[row];
      if (!text) {
        cell = null_cell(key);
        continue;
      }
      switch (typed.kind) {
        case ReferenceCsvColumnKind::kInteger: {
          EventAttribute value{key, *text, AttributeKind::kInt};
          std::int64_t integer = 0;
          if (!unsigned_column && signed_cell(*text, integer) == IntegerCell::kFits) {
            value.typed_value = integer;
          } else {
            UnsignedScan scan;
            std::uint64_t magnitude = 0;
            unsigned_cell(*text, scan, magnitude);
            value.typed_value = magnitude;
          }
          cell = std::move(value);
          break;
        }
        case ReferenceCsvColumnKind::kFloat: {
          EventAttribute value{key, *text, AttributeKind::kFloat};
          value.typed_value = *text == "inf" ? HUGE_VAL
                              : *text == "-inf" ? -HUGE_VAL
                                                : std::strtod(text->c_str(), nullptr);
          cell = std::move(value);
          break;
        }
        case ReferenceCsvColumnKind::kBoolean: {
          EventAttribute value{key, *text, AttributeKind::kBoolean};
          value.typed_value = *text == "True";
          cell = std::move(value);
          break;
        }
        case ReferenceCsvColumnKind::kText:
          cell = EventAttribute{key, *text, AttributeKind::kString};
          break;
        case ReferenceCsvColumnKind::kObject: {
          // Python ints (also past 64 bits), or every cell's literal text.
          if (literal) {
            cell = EventAttribute{key, *text, AttributeKind::kString};
          } else if (auto digits = python_int_text(cells[row])) {
            EventAttribute value{key, *digits, AttributeKind::kInt};
            std::int64_t integer = 0;
            UnsignedScan scan;
            std::uint64_t magnitude = 0;
            if (signed_cell(*digits, integer) == IntegerCell::kFits) value.typed_value = integer;
            else if (unsigned_cell(*digits, scan, magnitude) == IntegerCell::kFits && !scan.saw_minus)
              value.typed_value = magnitude;
            cell = std::move(value);
          } else {
            cell = EventAttribute{key, *text, AttributeKind::kString};
          }
          break;
        }
      }
    }
  }
  table.validate();
  return table;
}

EventTable project_csv_event_table(const EventTable& source,
                                   const EventLog& filtered) {
  source.validate();

  struct Candidate {
    std::size_t source_row = 0;
    std::size_t encounter = 0;
    const Event* event = nullptr;
    const Trace* trace = nullptr;
  };

  std::vector<Candidate> candidates;
  candidates.reserve(filtered.event_count());
  std::size_t encounter = 0;
  for (const auto& trace : filtered.traces) {
    for (const auto& event : trace.events) {
      if (event.input_order >= source.rows.size()) {
        throw std::invalid_argument(
            "CSV table projection event provenance is outside the source "
            "table");
      }
      candidates.push_back({event.input_order, encounter++, &event, &trace});
    }
  }
  // Importer-created traces are timestamp ordered, while flat correlation
  // semantics use source row order. Stable ordering also gives deterministic
  // placement to the rare transformed event that shares an input_order.
  std::stable_sort(candidates.begin(), candidates.end(),
                   [](const Candidate& left, const Candidate& right) {
                     if (left.source_row != right.source_row)
                       return left.source_row < right.source_row;
                     return left.encounter < right.encounter;
                   });

  EventTable result = source;
  result.rows.clear();
  result.rows.reserve(candidates.size());
  bool identity_rows = candidates.size() == source.rows.size();
  for (std::size_t index = 0; identity_rows && index < candidates.size();
       ++index)
    identity_rows = candidates[index].source_row == index;
  if (!result.index && !identity_rows) {
    // A filtered or reordered projection of an implicit RangeIndex must keep
    // the original source labels. Materialize those labels instead of
    // silently renumbering the result from zero.
    EventTableIndex index;
    index.kind = "Index";
    index.dtype = "int64";
    index.names = {std::nullopt};
    result.index = std::move(index);
  } else if (result.index) {
    // A projection changes row order and cardinality. Keep the explicit
    // index declaration, but select labels by the same source-row mapping as
    // the copied cells so validation and downstream joins see aligned rows.
    if (!identity_rows && result.index->kind == "RangeIndex")
      result.index->kind = "Index";
    result.index->labels.clear();
    result.index->labels.reserve(candidates.size());
  }

  const auto first_class_value = [](const Event& event, const Trace& trace,
                                    FirstClassAttributeRole role)
      -> std::tuple<std::string, FirstClassAttributeState,
                    const std::optional<EventAttribute>*> {
    switch (role) {
      case FirstClassAttributeRole::kCaseId:
        return {event.case_id, event.case_id_state, &trace.case_id_attribute};
      case FirstClassAttributeRole::kActivity:
        return {event.activity, event.activity_state,
                &event.activity_attribute.as_optional()};
      case FirstClassAttributeRole::kTimestamp:
        return {event.timestamp, event.timestamp_state,
                &event.timestamp_attribute.as_optional()};
      case FirstClassAttributeRole::kResource:
        return {event.resource, event.resource_state,
                &event.resource_attribute.as_optional()};
      case FirstClassAttributeRole::kLifecycle:
        return {event.lifecycle, event.lifecycle_state,
                &event.lifecycle_attribute.as_optional()};
      case FirstClassAttributeRole::kNone:
        break;
    }
    return {{}, FirstClassAttributeState::kMissing, nullptr};
  };

  for (const auto& candidate : candidates) {
    EventTable::Row row = source.rows[candidate.source_row];
    const Event& event = *candidate.event;
    for (std::size_t index = 0; index < source.columns.size(); ++index) {
      const auto source_cell = row[index];
      const auto role = source_cell
                            ? source_cell->first_class_role
                            : FirstClassAttributeRole::kNone;
      if (role != FirstClassAttributeRole::kNone) {
        const auto [value, state, metadata] = first_class_value(event, *candidate.trace, role);
        if (!source_cell && state == FirstClassAttributeState::kMissing)
          continue;

        EventAttribute replacement = source_cell.value_or(EventAttribute{
            source.columns[index], value,
            role == FirstClassAttributeRole::kTimestamp
                ? AttributeKind::kDate
                : AttributeKind::kString});
        replacement.key = source.columns[index];
        replacement.value = value;
        replacement.is_null = state == FirstClassAttributeState::kNull;
        replacement.first_class_role = role;
        replacement.first_class_state = state;
        if (replacement.first_class_source_key.empty())
          replacement.first_class_source_key = source.columns[index];
        if (metadata && *metadata &&
            (*metadata)->value == replacement.value &&
            (*metadata)->is_null == replacement.is_null) {
          replacement.kind = (*metadata)->kind;
          replacement.typed_value = (*metadata)->typed_value;
          replacement.container = (*metadata)->container;
          replacement.children = (*metadata)->children;
          replacement.scalar_wrapper = (*metadata)->scalar_wrapper;
          replacement.scalar_children_list = (*metadata)->scalar_children_list;
        } else if (!source_cell || source_cell->value != replacement.value ||
                   source_cell->is_null != replacement.is_null) {
          // A transformed projection without matching typed metadata is a new
          // scalar string; the previous cell's payload no longer describes it.
          replacement.kind = AttributeKind::kString;
          replacement.typed_value = std::monostate{};
          replacement.container = AttributeContainerKind::kScalar;
          replacement.children.clear();
          replacement.scalar_wrapper = false;
          replacement.scalar_children_list = false;
        }
        row[index] = std::move(replacement);
        continue;
      }

      const auto found = std::find_if(
          event.attributes.begin(), event.attributes.end(),
          [&](const auto& attribute) {
            return attribute.key == source.columns[index];
          });
      if (found != event.attributes.end()) {
        auto replacement = *found;
        replacement.key = source.columns[index];
        row[index] = std::move(replacement);
      }
    }
    result.rows.push_back(std::move(row));
    if (result.index && source.index)
      result.index->labels.push_back(source.index->labels[candidate.source_row]);
    else if (result.index) {
      EventAttribute label{"", std::to_string(candidate.source_row),
                           AttributeKind::kInt};
      label.typed_value = static_cast<std::int64_t>(candidate.source_row);
      result.index->labels.push_back({std::move(label)});
    }
  }
  result.validate();
  return result;
}

EventLog import_csv_event_log(
    std::istream& input,
    const CsvImportOptions& options) {
  return import_csv_event_data_impl(input, options, false).log;
}

EventLog import_csv_event_log(
    const std::filesystem::path& path,
    const CsvImportOptions& options) {
  std::ifstream input(path);
  if (!input) {
    throw std::runtime_error("Unable to open CSV event log: " + path.string());
  }
  return import_csv_event_log(input, options);
}

}  // namespace minera
