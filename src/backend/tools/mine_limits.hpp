#pragma once

// Admission control for POST /api/mine: one mine at a time, and a size cap
// checked on the upload's bytes before anything is parsed.
//
// A mine peaks at about 3.5-4.5 KiB per event for a log with case,
// activity, timestamp and resource columns when its model checks run side by
// side, and at about 3.4 KiB one after another (round LW, BPIC 2017's
// applications); the plans below keep about a third in hand, and add 640
// bytes an event for every further column (512 since round LM-C33; more for
// rows of long text, round LM-C7). The cap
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

#include <atomic>
#include <cstdint>
#include <fstream>
#include <limits>
#include <string>
#include <string_view>
#include <utility>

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
// Round LK: planned size of a mine whose checks and decorations run two at a
// time, for a log too large for kMineBytesPerEvent.
constexpr std::uint64_t kMineTwoAtATimeBytesPerEvent = 5 * 1024;
// Round LC: the admission check plans for the one-after-another mine, the
// smallest a log can be mined with. Planned at 10 KB, a log that loads in the
// budget one after another was refused (BPIC 2017's 1.2M events on a 16 GB
// machine); at 6 KB (round LO) the same machine admits 1.4M events, at
// 4.5 KiB (round LW) 1.8M.
constexpr std::uint64_t kMineSequentialBytesPerEvent = 4608;
// Round KJ: measured about 0.7 KB per extra column at the peak of a 15-column
// CSV (326k events); 2 KB refused logs that load in half the budget.
// Round LW: 0.6 KiB a further filled column at the peak (150,000 cases of a
// six-step log with five further short columns: 5.56 GB side by side against
// 2.81 GB without them; 0.8 KiB before), planned at 768 bytes.
// Round LX: a cell 200 -> 152 bytes (its column name shared, its children
// and typed dict key behind a pointer): 0.47 KiB a further filled column at
// the peak (4.73 GB against 2.62 GB), planned at 640 bytes.
// Round LM-C33: about 0.4 KiB since round LY's 128-byte cell, one after
// another and side by side alike: 1,057,687 order-to-cash events with eight
// further short columns peaked at 5.83 GB against 2.46 GB without them (398
// bytes a column, 365 side by side), loan applications with ten (some mostly
// empty) at about 400, a 42-column purchase-to-pay export at 17.1 KiB an
// event (planned at 25.7). Planned at 512, as an XES attribute, a quarter in
// hand. The per-event figures keep theirs: a log of 120 steps in random order
// (every case its own variant) peaks at 4.1 KiB an event one after another
// and 5.4 side by side, close to the 4.5 and 6 they are planned at, although
// most logs peak at about half of them.
constexpr std::uint64_t kMineBytesPerExtraColumn = 512;
// Round LM-C32: an XES attribute costs less than a CSV column (no table cell
// beside the event's): 350,000 events with 0, 6, 12 and 24 further
// attributes on every event peaked 397-414 bytes apart for each, side by side
// and one after another alike, against the 640 a column was then planned at (a log
// of 210,000 events with 24 short attributes peaked at 2.9 GB and was refused
// at a planned 4.7 GB). An event without an attribute that others carry costs
// about 30 bytes, not an empty cell's 192. Planned at 512, a quarter in hand.
constexpr std::uint64_t kMineBytesPerXesAttribute = 512;
// A CSV cell left empty costs far less than a filled one (round LM-C: Road
// Traffic Fines, 16 columns of which 8.8 are filled a row, peaked at 11.6 KB
// an event; BPIC 2017 offers, 10 filled columns, at 13.3 KB). A CSV is
// planned by its filled cells a row, its empty ones at 192 bytes (an empty
// table cell is 160 bytes since round LX, 208 in round LW).
constexpr std::uint64_t kMineBytesPerEmptyCell = 192;
// Columns the per-event figure already includes.
constexpr std::uint64_t kMineBaseColumns = 4;
// Round LM-C7: long text cells cost more than the KB a column is planned at.
// Measured on 300,000 events side by side: three further columns of 8
// characters cost 0.8 KB an event each, of 130 characters 1.5 KB, of 490
// characters 3.5 KB (a comment column held in the table, the event and its
// frame copies): about 0.75 KB and 5.6 bytes a character. A CSV row longer
// than the text its columns are planned for (kMineRowBytesCovered for the
// four base columns, kMineCellBytesCovered for each further filled one) is
// planned at kMineBytesPerLongTextByte for every byte beyond.
constexpr std::uint64_t kMineBytesPerLongTextByte = 6;
constexpr std::uint64_t kMineRowBytesCovered = 96;
constexpr std::uint64_t kMineCellBytesCovered = 48;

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
  std::uint64_t columns = 0;
  // CSV only: the filled cells of the data rows (cells_counted), so a sparse
  // table is not planned as if every cell were filled.
  bool cells_counted = false;
  std::uint64_t filled_cells = 0;
  // The bytes of the data rows (round LM-C7), for long text cells; for an XES
  // log (round LM-C8) the text of its events' attribute values.
  std::uint64_t text_bytes = 0;
  bool text_counted = false;
  // Round LM-C32: an XES log, whose `columns` are the attributes an event
  // carries on average (its own and its trace's, rounded up), each planned at
  // kMineBytesPerXesAttribute.
  bool xes = false;
  // Further columns a row fills on average (rounded up); every column without counted cells.
  std::uint64_t extra_columns() const {
    if (cells_counted && events != 0) {
      const auto filled = (filled_cells + events - 1) / events;
      return filled > kMineBaseColumns ? filled - kMineBaseColumns : 0;
    }
    return columns > kMineBaseColumns ? columns - kMineBaseColumns : 0;
  }
  // What the further columns add to an event: half a KB a filled column, a
  // fifth of a KB an empty cell.
  std::uint64_t column_bytes_per_event() const {
    std::uint64_t bytes = (xes ? kMineBytesPerXesAttribute : kMineBytesPerExtraColumn) * extra_columns();
    if (cells_counted && events != 0 && columns * events > filled_cells)
      bytes += (kMineBytesPerEmptyCell * (columns * events - filled_cells) + events - 1) / events;
    if ((cells_counted || text_counted) && events != 0) {
      const auto row = text_bytes / events, covered = kMineRowBytesCovered + kMineCellBytesCovered * extra_columns();
      if (row > covered) bytes += kMineBytesPerLongTextByte * (row - covered);
    }
    return bytes;
  }
  // The planned size of a mine with its model checks side by side.
  std::uint64_t side_by_side_bytes_for(std::uint64_t events) const {
    const auto per_event = kMineBytesPerEvent + column_bytes_per_event();
    if (events != 0 && per_event > UINT64_MAX / events) return UINT64_MAX;
    return events * per_event;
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
MineSizeEstimate scan_csv_mine_size(std::string_view bytes, char delimiter) {
  MineSizeEstimate estimate;
  estimate.known = true;
  std::size_t i = 0;
  if (bytes.size() >= 3 && bytes.substr(0, 3) == "\xEF\xBB\xBF") i = 3;
  enum class Quote { kFieldStart, kUnquoted, kQuoted, kQuoteInQuoted };
  auto state = Quote::kFieldStart;
  bool header_done = false, row_has_text = false, row_open = false, field_filled = false;
  std::size_t field = 0, row_filled = 0, header_end = bytes.size();
  estimate.cells_counted = true;
  const auto end_field = [&] {if (field_filled) ++row_filled; field_filled = false;};
  const auto end_row = [&] {
    end_field();
    ++field;
    if (row_has_text) {
      if (!header_done) {estimate.columns = field; header_done = true; header_end = i;}
      else {++estimate.events; estimate.filled_cells += std::min<std::uint64_t>(row_filled, estimate.columns);}
    }
    field = 0; row_filled = 0; row_has_text = false; row_open = false;
    state = Quote::kFieldStart;
  };
  for (; i < bytes.size(); ++i) {
    const char c = bytes[i];
    if (state == Quote::kQuoted) {
      if (c == '"') state = Quote::kQuoteInQuoted;
      else field_filled = true;
      continue;
    }
    if (state == Quote::kQuoteInQuoted && c == '"') {state = Quote::kQuoted; continue;}
    if (c == '\r' || c == '\n') {
      const bool lone_cr = c == '\r' && !(i + 1 < bytes.size() && bytes[i + 1] == '\n');
      if (c == '\r' && !lone_cr) ++i;
      const bool blank = !row_has_text;
      end_row();
      // After a blank line a lone CR ends, pandas drops a delimiter right
      // after it, as the importer does (apply_lone_cr_blank_quirk).
      if (blank && lone_cr && i + 1 < bytes.size() && bytes[i + 1] == delimiter) ++i;
      continue;
    }
    row_open = true;
    if (c == delimiter) {end_field(); ++field; row_has_text = true; state = Quote::kFieldStart; continue;}
    if (state == Quote::kFieldStart && c == '"') {state = Quote::kQuoted; row_has_text = true; continue;}
    state = Quote::kUnquoted;
    if (c != ' ' && c != '\t') row_has_text = field_filled = true;
  }
  if (row_open || state != Quote::kFieldStart) end_row();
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
  explicit XesMineScanner(std::size_t max_traces = std::numeric_limits<std::size_t>::max())
      : max_traces_(max_traces) {}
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
        const auto key = head.find("key=");
        if (key != std::string_view::npos) {
          if (in_event_) ++keys_; else ++trace_keys_;
        }
        // Round LM-C8: an event's attribute values, for long text (comments,
        // descriptions) that costs more than the KB a column is planned at.
        const auto value = head.find("value=");
        if (in_event_ && value != std::string_view::npos && value + 7 < end) {
          const char quote = tag[value + 6];
          const auto close = head.find(quote, value + 7);
          if ((quote == '"' || quote == '\'') && close != std::string_view::npos) text_bytes_ += close - value - 7;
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
    estimate.xes = true;
    estimate.events = events_;
    // A trace the file ends in (cut short) counts the keys seen so far.
    const auto keys = keys_ + (in_trace_ ? trace_keys_ * trace_events_ : 0);
    estimate.columns = events_ != 0 ? (keys + events_ - 1) / events_ : 0;
    estimate.text_bytes = text_bytes_;
    estimate.text_counted = true;
    return estimate;
  }

 private:
  std::string carry_;
  std::uint64_t events_ = 0, keys_ = 0, text_bytes_ = 0, trace_keys_ = 0, trace_events_ = 0;
  bool in_event_ = false, in_trace_ = false;
  std::size_t traces_ = 0, max_traces_;
  bool full_ = false;
};

// A gzip XES is counted as it inflates, up to the request's decompressed
// bound; past it (or when corrupt) the importer refuses it with its own error.
// The scan stops at the first trace past max_traces.
MineSizeEstimate scan_xes_mine_size(std::string_view bytes, std::size_t max_decompressed_bytes,
                                    std::size_t max_traces = std::numeric_limits<std::size_t>::max()) {
  XesMineScanner scanner(max_traces);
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
MineSizeEstimate check_mine_size_limit(const httplib::Request& request, const std::string& bytes,
                                       const std::string& dataset, const minera::MineParams& params) {
  if (active_source_field(request, "mining_input_format") == "table") return {};  // JSON tables are not pre-scanned
  const bool xes = looks_like_xes(dataset, bytes);
  const auto estimate = xes ? scan_xes_mine_size(bytes, params.xes.max_decompressed_bytes, params.xes.max_traces)
                            : scan_csv_mine_size(bytes, params.csv.delimiter);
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
    if (const auto running = g_running_mine_ticket.lock())
      canceling = running->canceled.load() || running->generation != g_active_mining_generation.load();
  }
  const int retry = canceling ? 1 : 5;
  response.status = 503;
  response.set_header("Retry-After", std::to_string(retry));
  response.set_content(std::string("{\"family\":\"MINE_BUSY\",\"error\":\"Another log is being mined \\u2014 wait or cancel it.\"") +
      ",\"canceling\":" + (canceling ? "true" : "false") + ",\"retry_after_seconds\":" + std::to_string(retry) + '}',
      "application/json");
}
