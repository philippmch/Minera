#pragma once

// What a mine is planned with (mine_limits.hpp): the figures an event, a cell
// and a text cost, and the scan of a CSV upload that counts them. Included in
// the server implementation namespace, after the standard headers.

#include <algorithm>
#include <array>
#include <cstdint>
#include <functional>
#include <limits>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

// Planned size of a mine whose model checks run side by side (see the
// decorations in minera_server.cpp); a larger log runs them one after another.
// Round LO: an event's unset first-class cells no longer take 1.1 KB in each
// copy of the log, so BPIC 2017's applications (771k events, 4 columns) peak
// at 6.5 KiB an event side by side from CSV and 6.9 KiB from XES (10.1 KiB
// before), 4.9 KiB two at a time and 4.7 KiB one after another (8.8 and 7.2
// before). The plans keep about a fifth in hand.
// Round LW: an event attribute 264 -> 200 bytes, an event 440 -> 320, and
// the source-key spellings no longer allocated per event: BPIC 2017's
// applications peak at 3.7 KiB an event side by side from CSV and 4.4 KiB
// from XES, 3.4 KiB two at a time and 3.0 KiB one after another from XES
// (rounds LP-LV had already taken them from 6.5 / 6.9 / 4.7 KiB). The plans
// keep about a third in hand.
// Round NO: measured again after the rounds since: 6.4 KiB an event for a log
// whose cases take sixty steps in any order (two at a time 4.0, one after
// another 2.6), 6.6 with 120 steps (5.8, 4.0), 4.1 for a hospital's cases, none like another.
constexpr std::uint64_t kMineBytesPerEvent = 7 * 1024;
// Round MN: since the copies of the log share their cells (round ML) most of
// that is the replays' own state, which grows with the distinct cases and not
// with the events. A log of repeated cases peaks far lower side by side: 2.1
// KiB an event on Road Traffic Fines, 3.3 KiB with ten further columns on
// 1.6 million events of purchase orders (5.3 GB; 4.7 GB one after another,
// but 47 s instead of 28). One of 120 steps in an order never repeated peaks
// at 7.1 KiB. So such a log is planned at one figure for each event
// and another more for each event of its distinct cases, whenever that is
// less than kMineBytesPerEvent.
// Round NO: 1.4 KiB an event for 1.5 million events of four columns, 1.9 with
// ten further ones on 943,141 and on 3.1 million events, 3.0 with twenty; 4.1
// where no case is like another. These figures also decide what is admitted
// (bytes_for).
// Round PG: the first of them (1,792 bytes) is what opening the log takes
// (overview_bytes_for): with their models side by side the logs measured
// there peaked at 0.98 to 1.02 times what opening them did.
constexpr std::uint64_t kMineDistinctCaseBytesPerEvent = 5 * 1024;
// Round OF: that figure is for sixty different steps and more. A replayed case
// holds the more places the more steps the log has: with 10, 20, 30 and 60 of
// them in any order a log peaks at 2.5, 3.3, 4.4 and 7.0 KiB an event in all,
// a hospital's 29 at 4.1 (1.2 million events: its checks ran two at a time
// for a plan of 8 GB, now side by side in 4.2).
constexpr std::uint64_t kMineDistinctCaseBaseBytesPerEvent = 1024;
constexpr std::uint64_t kMineDistinctCaseBytesPerStep = 96;
// Round LK: planned size of a mine whose checks and decorations run two at a
// time, for a log too large for kMineBytesPerEvent (round NO: 5.8 KiB an event
// at the most, cases of 120 steps in any order; 5 planned before).
constexpr std::uint64_t kMineTwoAtATimeBytesPerEvent = 6 * 1024;
// Round LC: the admission check plans for the one-after-another mine, the
// smallest a log can be mined with. Planned at 10 KB, a log that loads in the
// budget one after another was refused (BPIC 2017's 1.2M events on a 16 GB
// machine); at 6 KB (round LO) the same machine admits 1.4M events, at
// 4.5 KiB (round LW) 1.8M, at 4 KiB (round NO, at most that measured: cases of
// 120 steps in any order; 2.6 with 60 steps) 2M.
constexpr std::uint64_t kMineSequentialBytesPerEvent = 4096;
// Round PG: a log answered with its overview first (models_later) needs only
// this to open, and its models are planned once they are asked for
// (models_bytes_for). Eleven logs of 0.7 to 6.8 million events peaked at 888
// to 1,362 bytes an event where their columns repeat, the most where a case
// has fewest events (330,000 mails of 2.6 events). Where the cases are counted
// the plan goes by them: at most 4% below the peak of a log of four columns
// whose rows stand in the order of their times, 11 to 20% above the others'.
constexpr std::uint64_t kMineOverviewBytesPerEvent = 1280;
constexpr std::uint64_t kMineOverviewBaseBytesPerEvent = 960;
constexpr std::uint64_t kMineOverviewBytesPerCase = 1024;
// An XES log is held as it was sent and read from that: with 24 attributes an
// event (1,005 bytes of file each) opening it peaked 2.1 KiB an event above
// the same log as CSV, with 4 (176 bytes) 0.6. What this passes
// kMineXesBytesPerEvent by is added.
constexpr std::uint64_t kMineXesOverviewBytesPerEvent = 352;
constexpr std::uint64_t kMineXesOverviewBytesPerFileByte = 2;
// What the models add one after another for each event of a distinct case and
// each different step of the log: 0.8 KiB an event with 30 steps in any order.
constexpr std::uint64_t kMineSequentialBytesPerStep = 32;
// Round NO: what an XES log adds to each of these: its events' attributes are
// read one by one (claims 0.7 KiB an event above the same log as CSV, the log
// of sixty steps 1.1 side by side and 0.8 two at a time).
constexpr std::uint64_t kMineXesBytesPerEvent = 1024;
// What further columns add. Round ML: a repeated text of a column is one value
// in memory, shared by the rows of the table, the events' attributes and the
// copies of the log (SharedCell; before, every cell was a value of its own in
// each, some 400 bytes a filled cell at the peak, planned at 512). So a cell
// costs its handles, and a text only where it is new: a purchase log of
// 1,635,025 events with ten further columns (vendor, item type, value, ...)
// peaked at 4.8 GB where its plan was 15.2 GB and mining it took more than 14.
//
// The handles: 26 bytes a cell at the peak of that log, filled or empty.
constexpr std::uint64_t kMineBytesPerCell = 32;
// A text not seen lately in its column (see RepeatedTexts): ten columns of
// eight-digit numbers that never repeat peaked 270 bytes a cell above the
// same log without them, of 20-character ids 332.
constexpr std::uint64_t kMineBytesPerStoredCell = 384;
// Longer texts cost what they hold: a stored text of 48 characters 471 bytes
// at the peak, of 130 818, of 490 2,800. A repeated one costs the upload's
// copies while it is read, 3.3 bytes a byte (the 490 characters over and over
// again: 1,711). Planned at kMineBytesPerTextByte for each byte of a row past
// the text its columns are planned for (kMineRowBytesCovered for the four base
// columns, kMineCellBytesCovered for each further filled one), and
// kMineBytesPerStoredTextByte more for each byte of a stored text past
// kMineStoredBytesCovered.
constexpr std::uint64_t kMineBytesPerTextByte = 4;
constexpr std::uint64_t kMineRowBytesCovered = 96;
constexpr std::uint64_t kMineCellBytesCovered = 48;
constexpr std::uint64_t kMineBytesPerStoredTextByte = 3;
constexpr std::uint64_t kMineStoredBytesCovered = 32;
// Columns the per-event figure already includes.
constexpr std::uint64_t kMineBaseColumns = 4;

struct MineSizeEstimate {
  bool known = false;  // false: the input was not pre-scanned (no check)
  std::uint64_t events = 0;
  // A CSV's columns; the attributes an XES event carries on average, its own
  // and its trace's, rounded up.
  std::uint64_t columns = 0;
  // CSV only: the filled cells of the data rows.
  bool cells_counted = false;
  std::uint64_t filled_cells = 0;
  // The cells outside the selected columns whose text is not one of the
  // column's last (see RepeatedTexts), and their bytes past
  // kMineStoredBytesCovered each.
  std::uint64_t stored_cells = 0;
  std::uint64_t stored_text_bytes = 0;
  // The bytes of a CSV's data rows; the text of the attribute values of an
  // XES log's events.
  std::uint64_t text_bytes = 0;
  // An XES log (kMineXesBytesPerEvent), and the bytes of its file (inflated).
  bool xes = false;
  std::uint64_t file_bytes = 0;
  // The events of the log's distinct cases, told apart by their activities as
  // they stand in the file; where they were not counted, every case may be one.
  bool distinct_counted = false;
  std::uint64_t cases = 0;  // counted with them
  std::uint64_t distinct_events = 0;
  // Further columns a row fills on average (rounded up).
  std::uint64_t extra_columns() const {
    if (cells_counted && events != 0) {
      const auto filled = (filled_cells + events - 1) / events;
      return filled > kMineBaseColumns ? filled - kMineBaseColumns : 0;
    }
    return columns > kMineBaseColumns ? columns - kMineBaseColumns : 0;
  }
  // What the further columns and the format add to an event.
  std::uint64_t column_bytes_per_event() const {
    if (events == 0) return 0;
    std::uint64_t bytes = xes ? kMineXesBytesPerEvent : 0;
    bytes += columns > kMineBaseColumns ? kMineBytesPerCell * (columns - kMineBaseColumns) : 0;
    bytes += (kMineBytesPerStoredCell * stored_cells + kMineBytesPerStoredTextByte * stored_text_bytes + events - 1) / events;
    const auto row = text_bytes / events, covered = kMineRowBytesCovered + kMineCellBytesCovered * extra_columns();
    if (row > covered) bytes += kMineBytesPerTextByte * (row - covered);
    return bytes;
  }
  // The planned size of a mine with its model checks side by side.
  std::uint64_t side_by_side_bytes_for(std::uint64_t events) const {
    const auto per_event = kMineBytesPerEvent + column_bytes_per_event();
    if (events != 0 && per_event > UINT64_MAX / events) return UINT64_MAX;
    return events * per_event;
  }
  // The same for a log whose distinct cases (by their activities) hold
  // `distinct_events` of its events, and `steps` different activities where
  // they were counted.
  std::uint64_t side_by_side_bytes_for(std::uint64_t events, std::uint64_t distinct_events,
                                       std::uint64_t steps = UINT64_MAX) const {
    const auto opened = overview_bytes_for(events);
    if (opened > UINT64_MAX / 4) return UINT64_MAX;
    constexpr auto kEverStep = (kMineDistinctCaseBytesPerEvent - kMineDistinctCaseBaseBytesPerEvent) / kMineDistinctCaseBytesPerStep;
    const auto per_distinct = steps > kEverStep ? kMineDistinctCaseBytesPerEvent
                                                : kMineDistinctCaseBaseBytesPerEvent + steps * kMineDistinctCaseBytesPerStep;
    return std::min(side_by_side_bytes_for(events), opened + distinct_events * per_distinct);
  }
  // The planned size of a mine with its model checks two at a time.
  std::uint64_t two_at_a_time_bytes_for(std::uint64_t events) const {
    const auto per_event = kMineTwoAtATimeBytesPerEvent + column_bytes_per_event();
    if (events != 0 && per_event > UINT64_MAX / events) return UINT64_MAX;
    return events * per_event;
  }
  // The planned size of opening a log without its models.
  std::uint64_t overview_bytes_for(std::uint64_t events) const {
    const auto log_events = std::max<std::uint64_t>(1, this->events);
    const auto file = kMineXesOverviewBytesPerEvent + kMineXesOverviewBytesPerFileByte * (file_bytes / log_events);
    const auto read_from = xes && file > kMineXesBytesPerEvent ? file - kMineXesBytesPerEvent : 0;
    const auto per_event = column_bytes_per_event() + read_from + (distinct_counted
        ? kMineOverviewBaseBytesPerEvent + (kMineOverviewBytesPerCase * cases + log_events - 1) / log_events
        : kMineOverviewBytesPerEvent);
    if (events != 0 && per_event > UINT64_MAX / events) return UINT64_MAX;
    return events * per_event;
  }
  // The least the models of the open log can be found with: one after another.
  std::uint64_t models_bytes_for(std::uint64_t events, std::uint64_t distinct_events, std::uint64_t steps) const {
    const auto opened = overview_bytes_for(events);
    if (opened > UINT64_MAX / 4) return UINT64_MAX;
    constexpr auto kMost = kMineSequentialBytesPerEvent / kMineSequentialBytesPerStep;
    return opened + distinct_events * std::min(steps, kMost) * kMineSequentialBytesPerStep;
  }
  // What the admission plans with: the mine one after another, or side by side
  // where the log's cases repeat so much that this takes less.
  std::uint64_t bytes_for(std::uint64_t retained_events) const {
    const auto per_event = kMineSequentialBytesPerEvent + column_bytes_per_event();
    if (retained_events != 0 && per_event > UINT64_MAX / retained_events) return UINT64_MAX;
    const auto one_after_another = retained_events * per_event;
    if (!distinct_counted) return one_after_another;
    return std::min(one_after_another, side_by_side_bytes_for(retained_events, std::min(distinct_events, retained_events)));
  }
  // What opening the log takes, with its models or before them.
  std::uint64_t opening_bytes(bool overview_first) const {
    return overview_first ? overview_bytes_for(events) : bytes_for(events);
  }
};

// Tells the texts of a column that the reader stores from the ones it shares:
// the same table of the texts seen last as its RepeatedCells
// (csv_event_log_importer.cpp), of hashes.
class RepeatedTexts {
 public:
  explicit RepeatedTexts(std::size_t slots = 2048, std::uint32_t trial = 16384) : slots_(slots), trial_(trial) {}
  // Whether `hash` is a text the reader stores anew.
  bool stored(std::size_t hash) {
    if (lookups_ == trial_ && hits_ < trial_ / 8) return true;
    if (seen_.empty()) seen_.resize(slots_);
    auto& slot = seen_[hash % slots_];
    const bool hit = slot == hash + 1;
    if (lookups_ < trial_) {
      ++lookups_;
      if (hit) ++hits_;
    }
    slot = hash + 1;
    return !hit;
  }

 private:
  std::size_t slots_;
  std::uint32_t trial_, lookups_ = 0, hits_ = 0;
  std::vector<std::size_t> seen_;
};

// A step more in the sequence of a case's activities.
std::uint64_t case_sequence_step(std::uint64_t sequence, std::uint64_t activity) {
  return (sequence ^ activity) * 0x9E3779B97F4A7C15ULL + (sequence >> 29);
}
std::uint64_t case_sequence_step(std::uint64_t sequence, std::string_view activity) {
  return case_sequence_step(sequence, std::uint64_t{std::hash<std::string_view>{}(activity)});
}

// The events of a CSV's distinct cases, in the order its rows stand in. Told
// from the text alone: a log whose rows are not in the order of their times
// may have more or fewer once it is read, and the mine then counts them again
// before it runs anything side by side (MineRun::fits_side_by_side).
class DistinctCsvCases {
 public:
  DistinctCsvCases(std::string case_column, std::string activity_column)
      : case_column_(std::move(case_column)), activity_column_(std::move(activity_column)) {}
  void header(std::size_t field, std::string_view name) {
    if (case_field_ == kNone && name == case_column_) case_field_ = field;
    if (activity_field_ == kNone && name == activity_column_) activity_field_ = field;
  }
  void restart() {case_field_ = activity_field_ = kNone;}
  bool known() const {return case_field_ != kNone && activity_field_ != kNone;}
  // A row's case and activity as hashes, 0 for an empty field.
  struct Row {
    std::uint64_t case_id = 0, activity = std::hash<std::string_view>{}({});
  };
  void field(std::size_t field, std::string_view text, Row& row) const {
    if (field == case_field_) row.case_id = std::hash<std::string_view>{}(text);
    if (field == activity_field_) row.activity = std::hash<std::string_view>{}(text);
  }
  // The rows of the file, part after part of it. Round NU: each thread counts
  // the cases whose hash falls to it.
  // `counted`: how many cases there are.
  std::uint64_t events(const std::vector<std::vector<Row>>& parts, std::uint64_t& counted) const {
    const auto threads = std::max<std::size_t>(1, parts.size());
    std::vector<std::unordered_map<std::uint64_t, std::uint64_t>> sequences(threads);  // a sequence and its events, once
    std::vector<std::uint64_t> own_cases(threads);
    minera::detail::in_parallel_parts(threads, 1, [&](std::size_t first, std::size_t last) {
      for (std::size_t mine = first; mine < last; ++mine) {
        // By the hash of a case's name: the sequence so far and its events.
        std::unordered_map<std::uint64_t, std::pair<std::uint64_t, std::uint64_t>> cases;
        std::pair<std::uint64_t, std::uint64_t>* open = nullptr;
        std::uint64_t open_case = 0;
        for (const auto& part : parts)
          for (const auto& row : part) {
            if (threads > 1 && (row.case_id >> 32) % threads != mine) continue;
            if (!open || open_case != row.case_id) {
              open = &cases[row.case_id];
              open_case = row.case_id;
            }
            open->first = case_sequence_step(open->first, row.activity);
            ++open->second;
          }
        own_cases[mine] = cases.size();
        for (const auto& [id, one] : cases) sequences[mine].try_emplace(one.first, one.second);
      }
    });
    counted = 0;
    for (const auto own : own_cases) counted += own;
    std::unordered_set<std::uint64_t> seen;
    std::uint64_t events = 0;
    for (const auto& own : sequences)
      for (const auto& [sequence, count] : own)
        if (seen.insert(sequence).second) events += count;
    return events;
  }

 private:
  static constexpr std::size_t kNone = std::numeric_limits<std::size_t>::max();
  std::string case_column_, activity_column_;
  std::size_t case_field_ = kNone, activity_field_ = kNone;
};

// Quote-aware CSV scan: data rows (non-blank records after the header) and
// the header's columns, every field of it a frame column as the importer
// names it (an empty field is read_csv's "Unnamed: i", a repeated name
// "name.1"). A UTF-8 BOM is dropped only at the start of the bytes, as the
// importer and read_csv drop it. Quotes follow the importer (read_csv_record): a quote
// opens a quoted field only as a field's first character, "" inside one is a
// literal quote, and a quote elsewhere in an unquoted field is literal text;
// CR, LF and CRLF end a record outside quotes. Row shapes follow the
// importer's read_csv rules without being checked here: fields a first data
// row has beyond the header are an implicit index, not frame columns, so the
// columns are the header's; short rows and rows the importer refuses for
// having too many fields still count as rows (the import then answers 400).
// `selected` names the columns the per-event figure stands for (case, activity,
// time, resource), whose texts are not counted as further ones. `distinct`,
// where it is given, is told every row's case and activity.
//
// Round NU: a large file is scanned in up to four parts at once (431 MB: 1.7 s,
// now 0.4). Each begins after a line end, as if that ended a record, and goes
// on to the first record that begins at or after the next part's start. Where
// it does not begin there exactly (the line end lay in a quoted field), the
// file is scanned again in one piece.
class CsvMineScan {
 public:
  using Rows = std::vector<DistinctCsvCases::Row>;

  CsvMineScan(std::string_view bytes, char delimiter, const std::vector<std::string>& selected, DistinctCsvCases* distinct)
      : bytes_(bytes), delimiter_(delimiter), selected_(selected), distinct_(distinct) {
    estimate_.known = estimate_.cells_counted = true;
    // What ends an unquoted field.
    for (const char c : {delimiter, '\r', '\n'}) ends_[static_cast<unsigned char>(c)] = true;
  }
  // The same file from another record on, after the header.
  CsvMineScan part() const {
    CsvMineScan other(bytes_, delimiter_, selected_, distinct_);
    other.estimate_.columns = estimate_.columns;
    other.header_done_ = true;
    other.header_end_ = header_end_;
    other.is_selected_ = is_selected_;
    other.texts_.resize(is_selected_.size());
    return other;
  }
  bool header_done() const {return header_done_;}
  std::size_t header_end() const {return header_end_;}
  const MineSizeEstimate& estimate() const {return estimate_;}
  Rows& rows() {return rows_;}

  // Reads records from `begin` on, until the header is read where that is
  // asked for, or one ends at or after `stop`; where the next one begins.
  std::size_t run(std::size_t begin, std::size_t stop, bool header_only = false) {
    std::size_t i = begin;
    if (begin == 0 && bytes_.size() >= 3 && bytes_.substr(0, 3) == "\xEF\xBB\xBF") i = 3;
    enum class Quote { kFieldStart, kUnquoted, kQuoted, kQuoteInQuoted };
    auto state = Quote::kFieldStart;
    bool row_open = false;
    field_begin_ = i;
    for (; i < bytes_.size(); ++i) {
      const char c = bytes_[i];
      if (state == Quote::kQuoted) {
        if (c == '"') state = Quote::kQuoteInQuoted;
        else {
          field_filled_ = true;
          // On to the next quote (round MX).
          i = std::min(bytes_.find('"', i), bytes_.size()) - 1;
        }
        continue;
      }
      if (state == Quote::kQuoteInQuoted && c == '"') {state = Quote::kQuoted; continue;}
      if (c == '\r' || c == '\n') {
        const auto end = i;
        const bool lone_cr = c == '\r' && !(i + 1 < bytes_.size() && bytes_[i + 1] == '\n');
        if (c == '\r' && !lone_cr) ++i;
        const bool blank = !row_has_text_;
        end_row(end, i);
        state = Quote::kFieldStart;
        row_open = false;
        // After a blank line a lone CR ends, pandas drops a delimiter right
        // after it, as the importer does (apply_lone_cr_blank_quirk).
        if (blank && lone_cr && i + 1 < bytes_.size() && bytes_[i + 1] == delimiter_) ++i;
        field_begin_ = i + 1;
        if (i + 1 >= stop || (header_only && header_done_)) return i + 1;
        continue;
      }
      row_open = true;
      if (c == delimiter_) {end_field(i); ++field_; field_begin_ = i + 1; row_has_text_ = true; state = Quote::kFieldStart; continue;}
      if (state == Quote::kFieldStart && c == '"') {state = Quote::kQuoted; row_has_text_ = true; continue;}
      state = Quote::kUnquoted;
      if (c != ' ' && c != '\t') {
        row_has_text_ = field_filled_ = true;
        // The rest of the field tells nothing more (round MX).
        while (i + 1 < bytes_.size() && !ends_[static_cast<unsigned char>(bytes_[i + 1])]) ++i;
      }
    }
    if (row_open || state != Quote::kFieldStart) end_row(bytes_.size(), bytes_.size());
    return bytes_.size();
  }

  void add(const MineSizeEstimate& other) {
    estimate_.events += other.events;
    estimate_.filled_cells += other.filled_cells;
    estimate_.stored_cells += other.stored_cells;
    estimate_.stored_text_bytes += other.stored_text_bytes;
  }

 private:
  // A field ends before byte `end`.
  void end_field(std::size_t end) {
    const auto text = bytes_.substr(field_begin_, end - field_begin_);
    if (!header_done_) {
      auto name = text;
      while (!name.empty() && (name.front() == '"' || name.front() == ' ')) name.remove_prefix(1);
      while (!name.empty() && (name.back() == '"' || name.back() == ' ')) name.remove_suffix(1);
      is_selected_.push_back(std::find(selected_.begin(), selected_.end(), name) != selected_.end() ? 1 : 0);
      if (distinct_) distinct_->header(field_, name);
    } else if (field_filled_) {
      if (distinct_) distinct_->field(field_, text, row_);
      ++row_filled_;
      if (field_ < texts_.size() && is_selected_[field_] == 0 && texts_[field_].stored(std::hash<std::string_view>{}(text))) {
        ++estimate_.stored_cells;
        if (text.size() > kMineStoredBytesCovered) estimate_.stored_text_bytes += text.size() - kMineStoredBytesCovered;
      }
    }
    field_filled_ = false;
  }
  // `at`: the last byte of its line end.
  void end_row(std::size_t end, std::size_t at) {
    end_field(end);
    ++field_;
    if (row_has_text_) {
      if (!header_done_) {estimate_.columns = field_; header_done_ = true; header_end_ = at; texts_.resize(field_);}
      else {
        ++estimate_.events;
        estimate_.filled_cells += std::min<std::uint64_t>(row_filled_, estimate_.columns);
        if (distinct_ && distinct_->known()) rows_.push_back(row_);
      }
    }
    if (!header_done_) {
      is_selected_.clear();
      if (distinct_) distinct_->restart();
    }
    field_ = 0; row_filled_ = 0; row_has_text_ = false; row_ = {};
  }

  std::string_view bytes_;
  char delimiter_;
  const std::vector<std::string>& selected_;
  DistinctCsvCases* distinct_;
  MineSizeEstimate estimate_;
  std::array<bool, 256> ends_{};
  bool header_done_ = false, row_has_text_ = false, field_filled_ = false;
  std::size_t field_ = 0, row_filled_ = 0, field_begin_ = 0, header_end_ = std::numeric_limits<std::size_t>::max();
  std::vector<char> is_selected_;
  std::vector<RepeatedTexts> texts_;
  DistinctCsvCases::Row row_;
  Rows rows_;
};

// Bytes worth a thread of the scan.
constexpr std::size_t kCsvScanPart = std::size_t{8} << 20;

MineSizeEstimate scan_csv_mine_size(std::string_view bytes, char delimiter,
                                    const std::vector<std::string>& selected = {},
                                    DistinctCsvCases* distinct = nullptr, std::size_t part_bytes = kCsvScanPart) {
  CsvMineScan first(bytes, delimiter, selected, distinct);
  const auto body = first.run(0, bytes.size(), true);
  std::vector<CsvMineScan::Rows> rows;
  const auto threads = std::min<std::size_t>({4, std::max(1U, std::thread::hardware_concurrency()),
                                              std::max<std::size_t>(1, (bytes.size() - body) / std::max<std::size_t>(1, part_bytes))});
  // Where the parts begin: after a "\n", so that no blank line's lone "\r" stands before it.
  std::vector<std::size_t> begins{body};
  for (std::size_t t = 1; t < threads; ++t) {
    const auto newline = bytes.find('\n', std::max(begins.back(), body + (bytes.size() - body) / threads * t));
    if (newline == std::string_view::npos || newline + 1 >= bytes.size()) break;
    begins.push_back(newline + 1);
  }
  bool joined = begins.size() > 1;
  if (joined) {
    std::vector<CsvMineScan> parts;
    for (std::size_t t = 0; t < begins.size(); ++t) parts.push_back(first.part());
    std::vector<std::size_t> ended(begins.size());
    minera::detail::in_parallel_parts(begins.size(), 1, [&](std::size_t from, std::size_t to) {
      for (std::size_t t = from; t < to; ++t)
        ended[t] = parts[t].run(begins[t], t + 1 < begins.size() ? begins[t + 1] : bytes.size());
    });
    for (std::size_t t = 0; t + 1 < begins.size(); ++t) joined = joined && ended[t] == begins[t + 1];
    if (joined)
      for (auto& part : parts) {
        first.add(part.estimate());
        rows.push_back(std::move(part.rows()));
      }
  }
  if (!joined) {
    auto whole = first.part();
    if (body < bytes.size()) whole.run(body, bytes.size());
    first.add(whole.estimate());
    rows.push_back(std::move(whole.rows()));
  }
  auto estimate = first.estimate();
  const auto header_end = std::min(first.header_end(), bytes.size());
  estimate.text_bytes = bytes.size() - header_end;
  if (distinct && distinct->known()) {
    estimate.distinct_counted = true;
    estimate.distinct_events = distinct->events(rows, estimate.cases);
  }
  return estimate;
}
