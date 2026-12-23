#pragma once

// Admission control for POST /api/mine: one mine at a time, and a size cap
// checked on the upload's bytes before anything is parsed.
//
// A mine peaks at about 3.5-4.5 KiB per event for a log with case,
// activity, timestamp and resource columns when its model checks run side by
// side, and at about 3.4 KiB one after another (round LW, BPIC 2017's
// applications); the plans below keep about a third in hand, and add what the
// further columns cost: a little for every cell, more for every text that is
// not a repeat of its column's (round ML), more again for long text (round
// LM-C7). The cap
// refuses a mine whose estimate passes the memory budget (half the physical
// memory, or the cgroup, address-space (RLIMIT_AS/RLIMIT_DATA) or Windows
// job-object limit when lower, unless
// --mine-memory-budget sets it) or whose event count passes --max-mine-events,
// with 413 MINE_LIMIT, rather than letting the server run out of memory
// part-way.

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <sys/resource.h>
#include <unistd.h>
#endif

#include <algorithm>
#include <array>
#include <atomic>
#include <cstdint>
#include <fstream>
#include <functional>
#include <limits>
#include <string>
#include <string_view>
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
constexpr std::uint64_t kMineBytesPerEvent = 6 * 1024;
// Round MN: since the copies of the log share their cells (round ML) most of
// that is the replays' own state, which grows with the distinct cases and not
// with the events. A log of repeated cases peaks far lower side by side: 2.1
// KiB an event on Road Traffic Fines, 3.3 KiB with ten further columns on
// 1.6 million events of purchase orders (5.3 GB; 4.7 GB one after another,
// but 47 s instead of 28). One of 120 steps in an order never repeated peaks
// at 7.1 KiB. So such a log is planned at the first figure for each event
// and the second more for each event of its distinct cases, whenever that is
// less than kMineBytesPerEvent.
constexpr std::uint64_t kMineRepeatedBytesPerEvent = 3 * 1024;
constexpr std::uint64_t kMineDistinctCaseBytesPerEvent = 4 * 1024;
// Round LK: planned size of a mine whose checks and decorations run two at a
// time, for a log too large for kMineBytesPerEvent.
constexpr std::uint64_t kMineTwoAtATimeBytesPerEvent = 5 * 1024;
// Round LC: the admission check plans for the one-after-another mine, the
// smallest a log can be mined with. Planned at 10 KB, a log that loads in the
// budget one after another was refused (BPIC 2017's 1.2M events on a 16 GB
// machine); at 6 KB (round LO) the same machine admits 1.4M events, at
// 4.5 KiB (round LW) 1.8M.
constexpr std::uint64_t kMineSequentialBytesPerEvent = 4608;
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

// 0 means "half of the physical memory" (resolved once, on first use).
std::uint64_t g_mine_memory_budget = 0;
// 0 means no event-count cap besides the memory budget.
std::uint64_t g_max_mine_events = 0;

std::uint64_t physical_memory_bytes() {
  std::uint64_t total = 0;
#if defined(_WIN32)
  MEMORYSTATUSEX status{};
  status.dwLength = sizeof status;
  if (GlobalMemoryStatusEx(&status)) total = status.ullTotalPhys;
  // A job object's memory limit (a container, or a service started in a job)
  // is the memory the server really has, like a cgroup limit on Linux. A null
  // handle asks about the job of this process; outside a job the call fails.
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION job{};
  if (QueryInformationJobObject(nullptr, JobObjectExtendedLimitInformation, &job, sizeof job, nullptr)) {
    const DWORD flags = job.BasicLimitInformation.LimitFlags;
    for (const auto& [flag, limit] : {std::pair{JOB_OBJECT_LIMIT_JOB_MEMORY, job.JobMemoryLimit},
                                      std::pair{JOB_OBJECT_LIMIT_PROCESS_MEMORY, job.ProcessMemoryLimit}}) {
      const auto bytes = static_cast<std::uint64_t>(limit);
      if ((flags & flag) != 0 && bytes > 0 && (total == 0 || bytes < total)) total = bytes;
    }
  }
#else
  const long pages = ::sysconf(_SC_PHYS_PAGES);
  const long page = ::sysconf(_SC_PAGESIZE);
  if (pages > 0 && page > 0) total = static_cast<std::uint64_t>(pages) * static_cast<std::uint64_t>(page);
#endif
#if defined(__linux__)
  // A container's memory limit is the memory the server really has.
  for (const char* path : {"/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"}) {
    std::ifstream file(path);
    std::uint64_t limit = 0;
    if (file >> limit && limit > 0 && (total == 0 || limit < total)) total = limit;
  }
#endif
#if !defined(_WIN32)
  // An address-space or data-segment limit (ulimit -v, prlimit --as) caps
  // what the process can allocate however much memory the machine has.
  for (const int resource : {RLIMIT_AS, RLIMIT_DATA}) {
    struct rlimit limit{};
    if (::getrlimit(resource, &limit) == 0 && limit.rlim_cur != RLIM_INFINITY && limit.rlim_cur > 0 &&
        (total == 0 || static_cast<std::uint64_t>(limit.rlim_cur) < total))
      total = static_cast<std::uint64_t>(limit.rlim_cur);
  }
#endif
  return total;
}

std::uint64_t mine_memory_budget() {
  static const std::uint64_t half = [] {
    const auto total = physical_memory_bytes();
    // Unknown memory: 4 GiB, a typical laptop's half.
    return total == 0 ? std::uint64_t{4} << 30 : total / 2;
  }();
  return g_mine_memory_budget != 0 ? g_mine_memory_budget : half;
}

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
  // Further columns a row fills on average (rounded up).
  std::uint64_t extra_columns() const {
    if (cells_counted && events != 0) {
      const auto filled = (filled_cells + events - 1) / events;
      return filled > kMineBaseColumns ? filled - kMineBaseColumns : 0;
    }
    return columns > kMineBaseColumns ? columns - kMineBaseColumns : 0;
  }
  // What the further columns add to an event.
  std::uint64_t column_bytes_per_event() const {
    if (events == 0) return 0;
    std::uint64_t bytes = columns > kMineBaseColumns ? kMineBytesPerCell * (columns - kMineBaseColumns) : 0;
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
  // `distinct_events` of its events.
  std::uint64_t side_by_side_bytes_for(std::uint64_t events, std::uint64_t distinct_events) const {
    const auto columns_added = column_bytes_per_event();
    const auto per_event = kMineRepeatedBytesPerEvent + columns_added;
    if (events != 0 && per_event > UINT64_MAX / 4 / events) return UINT64_MAX;
    return std::min(side_by_side_bytes_for(events),
                    events * per_event + distinct_events * kMineDistinctCaseBytesPerEvent);
  }
  // The planned size of a mine with its model checks two at a time.
  std::uint64_t two_at_a_time_bytes_for(std::uint64_t events) const {
    const auto per_event = kMineTwoAtATimeBytesPerEvent + column_bytes_per_event();
    if (events != 0 && per_event > UINT64_MAX / events) return UINT64_MAX;
    return events * per_event;
  }
  std::uint64_t bytes_for(std::uint64_t retained_events) const {
    const auto per_event = kMineSequentialBytesPerEvent + column_bytes_per_event();
    if (retained_events != 0 && per_event > UINT64_MAX / retained_events) return UINT64_MAX;
    return retained_events * per_event;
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
// time, resource), whose texts are not counted as further ones.
MineSizeEstimate scan_csv_mine_size(std::string_view bytes, char delimiter,
                                    const std::vector<std::string>& selected = {}) {
  MineSizeEstimate estimate;
  estimate.known = true;
  std::size_t i = 0;
  if (bytes.size() >= 3 && bytes.substr(0, 3) == "\xEF\xBB\xBF") i = 3;
  enum class Quote { kFieldStart, kUnquoted, kQuoted, kQuoteInQuoted };
  auto state = Quote::kFieldStart;
  bool header_done = false, row_has_text = false, row_open = false, field_filled = false;
  std::size_t field = 0, row_filled = 0, field_begin = i, header_end = bytes.size();
  estimate.cells_counted = true;
  std::vector<char> is_selected;
  std::vector<RepeatedTexts> texts;
  // A field ends before byte `end`.
  const auto end_field = [&](std::size_t end) {
    const auto text = bytes.substr(field_begin, end - field_begin);
    if (!header_done) {
      auto name = text;
      while (!name.empty() && (name.front() == '"' || name.front() == ' ')) name.remove_prefix(1);
      while (!name.empty() && (name.back() == '"' || name.back() == ' ')) name.remove_suffix(1);
      is_selected.push_back(std::find(selected.begin(), selected.end(), name) != selected.end() ? 1 : 0);
    } else if (field_filled) {
      ++row_filled;
      if (field < texts.size() && is_selected[field] == 0 && texts[field].stored(std::hash<std::string_view>{}(text))) {
        ++estimate.stored_cells;
        if (text.size() > kMineStoredBytesCovered) estimate.stored_text_bytes += text.size() - kMineStoredBytesCovered;
      }
    }
    field_filled = false;
  };
  const auto end_row = [&](std::size_t end) {
    end_field(end);
    ++field;
    if (row_has_text) {
      if (!header_done) {estimate.columns = field; header_done = true; header_end = i; texts.resize(field);}
      else {++estimate.events; estimate.filled_cells += std::min<std::uint64_t>(row_filled, estimate.columns);}
    }
    if (!header_done) is_selected.clear();
    field = 0; row_filled = 0; row_has_text = false; row_open = false;
    state = Quote::kFieldStart;
  };
  // What ends an unquoted field.
  std::array<bool, 256> ends{};
  for (const char c : {delimiter, '\r', '\n'}) ends[static_cast<unsigned char>(c)] = true;
  for (; i < bytes.size(); ++i) {
    const char c = bytes[i];
    if (state == Quote::kQuoted) {
      if (c == '"') state = Quote::kQuoteInQuoted;
      else {
        field_filled = true;
        // On to the next quote (round MX).
        i = std::min(bytes.find('"', i), bytes.size()) - 1;
      }
      continue;
    }
    if (state == Quote::kQuoteInQuoted && c == '"') {state = Quote::kQuoted; continue;}
    if (c == '\r' || c == '\n') {
      const auto end = i;
      const bool lone_cr = c == '\r' && !(i + 1 < bytes.size() && bytes[i + 1] == '\n');
      if (c == '\r' && !lone_cr) ++i;
      const bool blank = !row_has_text;
      end_row(end);
      // After a blank line a lone CR ends, pandas drops a delimiter right
      // after it, as the importer does (apply_lone_cr_blank_quirk).
      if (blank && lone_cr && i + 1 < bytes.size() && bytes[i + 1] == delimiter) ++i;
      field_begin = i + 1;
      continue;
    }
    row_open = true;
    if (c == delimiter) {end_field(i); ++field; field_begin = i + 1; row_has_text = true; state = Quote::kFieldStart; continue;}
    if (state == Quote::kFieldStart && c == '"') {state = Quote::kQuoted; row_has_text = true; continue;}
    state = Quote::kUnquoted;
    if (c != ' ' && c != '\t') {
      row_has_text = field_filled = true;
      // The rest of the field tells nothing more (round MX).
      while (i + 1 < bytes.size() && !ends[static_cast<unsigned char>(bytes[i + 1])]) ++i;
    }
  }
  if (row_open || state != Quote::kFieldStart) end_row(bytes.size());
  estimate.text_bytes = bytes.size() > header_end ? bytes.size() - header_end : 0;
  return estimate;
}

// XES: <event> elements and the attribute keys an event carries on average,
// its own and its trace's (each a column of the flattened log). Round LM-C32:
// counted over every trace, not the first trace and its first event alone (a
// log whose first event is a bare "Create" with the status changes after it
// carrying a dozen fields was planned without them, one whose first event
// carried a field the others rarely do as if all did). With xes_max_traces
// the importer stops after that many traces, so events past them are not
// counted (as reader_estimated_events does).
class XesMineScanner {
 public:
  explicit XesMineScanner(std::size_t max_traces = std::numeric_limits<std::size_t>::max(),
                          std::vector<std::string> selected = {})
      : max_traces_(max_traces), selected_(std::move(selected)) {}
  // True once a trace past max_traces has started: nothing later is imported.
  bool full() const {return full_;}
  void feed(std::string_view chunk) {
    if (full_) return;
    // A tag cut by the chunk's end is carried into the next one.
    std::string text = std::move(carry_);
    carry_.clear();
    text.append(chunk);
    std::size_t at = 0, pending = std::string::npos;
    while ((at = text.find('<', at)) != std::string::npos) {
      const auto tag = std::string_view(text).substr(at);
      // Inside a trace a whole tag is needed to see its key, inside an event
      // to measure its value too.
      if (tag.size() < 8 || ((in_trace_ || in_event_) && tag.find('>') == std::string_view::npos)) {pending = at; break;}
      const auto boundary = [&](std::size_t n) {
        const char c = tag[n];
        return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '>' || c == '/';
      };
      const auto end = tag.find('>');
      if (tag.starts_with("<event") && boundary(6)) {
        ++events_;
        if (in_trace_) ++trace_events_;
        // <event/> holds nothing.
        in_event_ = end == std::string_view::npos || end == 0 || tag[end - 1] != '/';
      } else if (tag.starts_with("</event")) {
        in_event_ = false;
      } else if (tag.starts_with("<trace") && boundary(6)) {
        if (++traces_ > max_traces_) {full_ = true; carry_.clear(); return;}
        in_trace_ = true;
        trace_keys_ = trace_events_ = 0;
      } else if (tag.starts_with("</trace")) {
        // The trace's own attributes are columns of each of its events.
        if (in_trace_) keys_ += trace_keys_ * trace_events_;
        in_trace_ = false;
      } else if ((in_trace_ || in_event_) && tag[1] != '/' && tag[1] != '!' && tag[1] != '?') {
        const auto head = tag.substr(0, end);
        const auto quoted = [&](std::string_view name) {
          const auto at = head.find(name);
          if (at == std::string_view::npos || at + name.size() + 1 >= head.size()) return std::string_view{};
          const auto begin = at + name.size() + 1;
          const char quote = head[begin - 1];
          const auto close = head.find(quote, begin);
          return (quote == '"' || quote == '\'') && close != std::string_view::npos ? head.substr(begin, close - begin)
                                                                                    : std::string_view{};
        };
        if (head.find("key=") != std::string_view::npos) {
          if (in_event_) ++keys_; else ++trace_keys_;
          const auto key = quoted("key="), value = quoted("value=");
          if (in_event_) text_bytes_ += value.size();
          if (in_event_ && std::find(selected_.begin(), selected_.end(), key) != selected_.end()) {
            // The per-event figure stands for it.
          } else if (!in_event_ || texts_.stored(std::hash<std::string_view>{}(key) * 31 +
                                                 std::hash<std::string_view>{}(value))) {
            // An attribute of the trace is stored once for its events.
            ++stored_;
            if (value.size() > kMineStoredBytesCovered) stored_text_bytes_ += value.size() - kMineStoredBytesCovered;
          }
        }
      }
      ++at;
    }
    // A malformed tag with no end in sight is dropped, not carried forever.
    if (pending != std::string::npos && text.size() - pending <= 65536) carry_ = text.substr(pending);
  }
  MineSizeEstimate result() const {
    MineSizeEstimate estimate;
    estimate.known = true;
    estimate.events = events_;
    // A trace the file ends in (cut short) counts the keys seen so far.
    const auto keys = keys_ + (in_trace_ ? trace_keys_ * trace_events_ : 0);
    estimate.columns = events_ != 0 ? (keys + events_ - 1) / events_ : 0;
    estimate.stored_cells = stored_;
    estimate.stored_text_bytes = stored_text_bytes_;
    estimate.text_bytes = text_bytes_;
    return estimate;
  }

 private:
  std::string carry_;
  std::uint64_t events_ = 0, keys_ = 0, trace_keys_ = 0, trace_events_ = 0;
  std::uint64_t stored_ = 0, stored_text_bytes_ = 0, text_bytes_ = 0;
  bool in_event_ = false, in_trace_ = false;
  std::size_t traces_ = 0, max_traces_;
  std::vector<std::string> selected_;
  // The reader's table of an XES log's attributes (RepeatedAttributes), which
  // never stops being asked.
  RepeatedTexts texts_{16384, 0};
  bool full_ = false;
};

// A gzip XES is counted as it inflates, up to the request's decompressed
// bound; past it (or when corrupt) the importer refuses it with its own error.
// The scan stops at the first trace past max_traces.
MineSizeEstimate scan_xes_mine_size(std::string_view bytes, std::size_t max_decompressed_bytes,
                                    std::size_t max_traces = std::numeric_limits<std::size_t>::max(),
                                    const std::vector<std::string>& selected = {}) {
  XesMineScanner scanner(max_traces, selected);
  if (minera::detail::is_gzip_data(bytes)) {
#if defined(CPPHTTPLIB_ZLIB_SUPPORT)
    httplib::detail::gzip_decompressor inflater;
    if (!inflater.is_valid()) return {};
    constexpr std::size_t kSlice = 1 << 20;
    std::size_t inflated = 0;
    for (std::size_t offset = 0; offset < bytes.size() && !scanner.full(); offset += kSlice) {
      const auto length = std::min(kSlice, bytes.size() - offset);
      if (!inflater.decompress(bytes.data() + offset, length, [&](const char* data, std::size_t size) {
            inflated += size;
            if (inflated > max_decompressed_bytes) return false;
            scanner.feed(std::string_view(data, size));
            return !scanner.full();
          }) && !scanner.full())
        return {};
    }
#else
    (void)max_decompressed_bytes;
    return {};  // Without zlib a gzip XES is not pre-scanned.
#endif
  } else {
    constexpr std::size_t kSlice = 1 << 20;
    for (std::size_t offset = 0; offset < bytes.size() && !scanner.full(); offset += kSlice)
      scanner.feed(bytes.substr(offset, std::min(kSlice, bytes.size() - offset)));
  }
  return scanner.result();
}

// Thrown when a mine would pass the size cap; carries the 413 body.
struct MineLimitError : std::runtime_error {
  std::string body;
  MineLimitError(const std::string& message, std::string json)
      : std::runtime_error(message), body(std::move(json)) {}
};

// The whole upload is imported and kept as the source (a sampling or filter
// control trims only the mined view), so the estimate is for every event.
// Returns the estimate (known false when the input is not pre-scanned).
// What an upload's estimate depends on besides its bytes.
std::string mine_size_key(const std::string& dataset, const minera::MineParams& params) {
  std::string key;
  const auto add = [&](std::string_view part) {
    key += std::to_string(part.size());
    key += ':';
    key += part;
  };
  const auto& x = params.xes;
  const auto& c = params.csv;
  add(dataset);
  add(std::to_string(x.max_decompressed_bytes)); add(std::to_string(x.max_traces));
  for (const auto* name : {&x.activity_attribute, &x.timestamp_attribute, &x.resource_attribute, &x.lifecycle_attribute,
                           &c.case_id_column, &c.activity_column, &c.timestamp_column, &c.resource_column}) add(*name);
  key += c.delimiter;
  return key;
}

// `known` is the estimate of an earlier mine of the same bytes under the same
// mine_size_key, checked again (the room may have changed) instead of counted.
MineSizeEstimate check_mine_size_limit(const httplib::Request& request, const std::string& bytes,
                                       const std::string& dataset, const minera::MineParams& params,
                                       const MineSizeEstimate* known = nullptr) {
  if (active_source_field(request, "mining_input_format") == "table") return {};  // JSON tables are not pre-scanned
  const auto& x = params.xes;
  const auto& c = params.csv;
  const auto estimate = known ? *known
      : looks_like_xes(dataset, bytes) ? scan_xes_mine_size(bytes, x.max_decompressed_bytes, x.max_traces,
                               {x.activity_attribute, x.timestamp_attribute, x.resource_attribute, x.lifecycle_attribute})
          : scan_csv_mine_size(bytes, c.delimiter,
                               {c.case_id_column, c.activity_column, c.timestamp_column, c.resource_column});
  if (!estimate.known) return estimate;
  const auto budget = mine_memory_budget();
  const auto needed = estimate.bytes_for(estimate.events);
  const bool over_events = g_max_mine_events != 0 && estimate.events > g_max_mine_events;
  const bool over_budget = needed > budget;
  if (!over_events && !over_budget) return estimate;
  // The memory budget is the one that protects the server, so it is named
  // when both are passed.
  const std::string limit = over_budget ? "mine_memory_budget" : "max_mine_events";
  const auto mib = [](std::uint64_t value) {return std::to_string((value + (1u << 20) - 1) >> 20) + " MiB";};
  const std::string message = over_budget
      ? "mining this log would need about " + mib(needed) + " (" + std::to_string(estimate.events) +
            " events), more than the server's mining memory budget of " + mib(budget)
      : "the log has about " + std::to_string(estimate.events) + " events, more than the server's limit of " +
            std::to_string(g_max_mine_events) + " (--max-mine-events)";
  const std::string hint =
      "Filter or split the log before uploading it (fewer cases or a shorter period), or start "
      "minera_server with a larger --mine-memory-budget or --max-mine-events.";
  std::string json = "{\"family\":\"MINE_LIMIT\",\"error\":" +
      minera::embedding_runtime::detail::escape_json(message + ". " + hint) +
      ",\"limit\":\"" + limit + "\",\"estimated_events\":" + std::to_string(estimate.events) +
      ",\"estimated_bytes\":" + std::to_string(needed) +
      ",\"extra_columns\":" + std::to_string(estimate.extra_columns()) +
      ",\"memory_budget_bytes\":" + std::to_string(budget) +
      ",\"max_mine_events\":" + (g_max_mine_events != 0 ? std::to_string(g_max_mine_events) : std::string("null")) +
      ",\"hint\":" + minera::embedding_runtime::detail::escape_json(hint) + '}';
  throw MineLimitError(message, std::move(json));
}

// One /api/mine runs at a time: mining a large log holds gigabytes, and two at
// once would double that. A request that finds the slot taken gets 503 with
// Retry-After. "canceling" tells a client that just canceled (or replaced)
// the running mine that the slot frees at its next stage boundary.
std::atomic<bool> g_mine_running = false;

class MineSlot {
 public:
  MineSlot() : held_(!g_mine_running.exchange(true)) {}
  ~MineSlot() {
    if (!held_) return;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      g_running_mine_ticket.reset();
    }
    g_mine_running.store(false);
  }
  MineSlot(const MineSlot&) = delete;
  MineSlot& operator=(const MineSlot&) = delete;
  bool held() const {return held_;}

 private:
  bool held_;
};

void answer_mine_busy(httplib::Response& response) {
  bool canceling = false;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    if (const auto running = g_running_mine_ticket.lock()) {
      // A log mined ahead that nobody asked for yet makes way.
      if (running->ahead && !running->claimed) running->canceled = true;
      canceling = running->canceled.load() || mining_ticket_replaced(*running);
    }
  }
  const int retry = canceling ? 1 : 5;
  response.status = 503;
  response.set_header("Retry-After", std::to_string(retry));
  response.set_content(std::string("{\"family\":\"MINE_BUSY\",\"error\":\"Another log is being mined \\u2014 wait or cancel it.\"") +
      ",\"canceling\":" + (canceling ? "true" : "false") + ",\"retry_after_seconds\":" + std::to_string(retry) + '}',
      "application/json");
}
