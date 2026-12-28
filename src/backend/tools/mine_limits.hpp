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
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "mine_size_estimate.hpp"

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

// XES: <event> elements and the attribute keys an event carries on average,
// its own and its trace's (each a column of the flattened log). Round LM-C32:
// counted over every trace, not the first trace and its first event alone (a
// log whose first event is a bare "Create" with the status changes after it
// carrying a dozen fields was planned without them, one whose first event
// carried a field the others rarely do as if all did). With xes_max_traces
// the importer stops after that many traces, so events past them are not
// counted (as reader_estimated_events does). The first of `selected` is the
// activity attribute, by which its distinct cases are told apart (round NO).
class XesMineScanner {
 public:
  explicit XesMineScanner(std::size_t max_traces = std::numeric_limits<std::size_t>::max(),
                          std::vector<std::string> selected = {})
      : max_traces_(max_traces), selected_(std::move(selected)) {}
  // True once a trace past max_traces has started: nothing later is imported.
  bool full() const {return full_;}
  void feed(std::string_view chunk) {
    if (full_) return;
    file_bytes_ += chunk.size();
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
        sequence_ = 0;
      } else if (tag.starts_with("</trace")) {
        // The trace's own attributes are columns of each of its events.
        if (in_trace_) {
          keys_ += trace_keys_ * trace_events_;
          if (seen_.emplace(sequence_, trace_events_).second) distinct_events_ += trace_events_;
        }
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
          if (in_event_ && !selected_.empty() && key == selected_.front()) {
            sequence_ = case_sequence_step(sequence_, value);
            activities_ = true;
          }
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
  // Counts the traces another scanner read after this one's.
  void add(const XesMineScanner& later) {
    events_ += later.events_;
    keys_ += later.keys_;
    stored_ += later.stored_;
    stored_text_bytes_ += later.stored_text_bytes_;
    text_bytes_ += later.text_bytes_;
    activities_ = activities_ || later.activities_;
    traces_ += later.traces_;
    file_bytes_ += later.file_bytes_;
    for (const auto& [sequence, events] : later.seen_)
      if (seen_.emplace(sequence, events).second) distinct_events_ += events;
    // The trace the file ends in, if it is cut short.
    in_trace_ = later.in_trace_;
    trace_keys_ = later.trace_keys_;
    trace_events_ = later.trace_events_;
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
    estimate.xes = true;
    // Cases without the activity attribute would all look alike.
    estimate.distinct_counted = activities_;
    estimate.distinct_events = distinct_events_ + (in_trace_ ? trace_events_ : 0);
    estimate.cases = traces_;
    estimate.file_bytes = file_bytes_;
    return estimate;
  }

 private:
  std::string carry_;
  std::uint64_t events_ = 0, keys_ = 0, trace_keys_ = 0, trace_events_ = 0;
  std::uint64_t stored_ = 0, stored_text_bytes_ = 0, text_bytes_ = 0, file_bytes_ = 0;
  bool in_event_ = false, in_trace_ = false;
  // The running trace's activities, the ones seen before it and their events.
  std::uint64_t sequence_ = 0, distinct_events_ = 0;
  std::unordered_map<std::uint64_t, std::uint64_t> seen_;
  bool activities_ = false;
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
    const auto read = [](XesMineScanner& into, std::string_view text) {
      constexpr std::size_t kSlice = 1 << 20;
      for (std::size_t offset = 0; offset < text.size() && !into.full(); offset += kSlice)
        into.feed(text.substr(offset, std::min(kSlice, text.size() - offset)));
    };
    // Round NZ: a large text's parts are read side by side, each from a trace
    // on (480 MB: 0.7 s on one thread). A part does not know the texts seen
    // before it, so the plan of such a log is up to a few megabytes larger.
    constexpr std::size_t kPart = std::size_t{16} << 20;
    if (max_traces == std::numeric_limits<std::size_t>::max() && bytes.size() >= 2 * kPart) {
      std::vector<std::size_t> starts{0};
      const auto parts = std::min<std::size_t>(4, bytes.size() / kPart);
      for (std::size_t part = 1; part < parts; ++part) {
        const auto at = bytes.find("<trace", std::max(bytes.size() / parts * part, starts.back() + 1));
        if (at == std::string_view::npos) break;
        starts.push_back(at);
      }
      std::vector<XesMineScanner> scanners;
      for (std::size_t part = 0; part < starts.size(); ++part) scanners.emplace_back(max_traces, selected);
      minera::detail::in_parallel_parts(starts.size(), 1, [&](std::size_t begin, std::size_t end) {
        for (auto part = begin; part < end; ++part)
          read(scanners[part], bytes.substr(starts[part], (part + 1 < starts.size() ? starts[part + 1] : bytes.size()) - starts[part]));
      });
      for (std::size_t part = 1; part < scanners.size(); ++part) scanners.front().add(scanners[part]);
      return scanners.front().result();
    }
    read(scanner, bytes);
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
// `overview_first`: the log is opened without its models, which are planned
// when they are asked for (round PG; 6.8 million parcel scans were refused for
// models that need less than opening the log does).
MineSizeEstimate check_mine_size_limit(const httplib::Request& request, const std::string& bytes,
                                       const std::string& dataset, const minera::MineParams& params,
                                       const MineSizeEstimate* known = nullptr, bool overview_first = false) {
  if (active_source_field(request, "mining_input_format") == "table") return {};  // JSON tables are not pre-scanned
  const auto& x = params.xes;
  const auto& c = params.csv;
  const bool is_xes = !known && looks_like_xes(dataset, bytes);
  const std::vector<std::string> columns{c.case_id_column, c.activity_column, c.timestamp_column, c.resource_column};
  const auto budget = mine_memory_budget();
  DistinctCsvCases distinct(c.case_id_column, c.activity_column);
  // Round NU: whether its distinct cases are likely to be asked for below, told
  // by its first rows, so that a large table is scanned once.
  // An overview is planned by the log's cases where it takes more than half the budget.
  const auto count_from = overview_first ? budget / 2 : budget;
  const bool likely_large = !known && !is_xes && [&] {
    constexpr std::size_t kFirst = std::size_t{1} << 20;
    if (bytes.size() < 16 * kFirst) return false;
    const auto text = std::string_view(bytes);
    const auto rows = scan_csv_mine_size(text.substr(0, text.rfind('\n', kFirst) + 1), c.delimiter, columns);
    const auto times = bytes.size() / kFirst;
    return rows.events != 0 && rows.opening_bytes(overview_first) > count_from / times / 10 * 9;
  }();
  auto estimate = known ? *known
      : is_xes ? scan_xes_mine_size(bytes, x.max_decompressed_bytes, x.max_traces,
                               {x.activity_attribute, x.timestamp_attribute, x.resource_attribute, x.lifecycle_attribute})
          : scan_csv_mine_size(bytes, c.delimiter, columns, likely_large ? &distinct : nullptr);
  if (!estimate.known) return estimate;
  auto needed = estimate.opening_bytes(overview_first);
  // Round NO: a table too large one after another may still fit where its cases
  // repeat, so they are counted before it is refused (3.1 million rows: 1 s, since round NU 0.3).
  if (needed > count_from && !known && !is_xes && !estimate.distinct_counted &&
      (overview_first || estimate.side_by_side_bytes_for(estimate.events, 0) <= budget)) {
    estimate = scan_csv_mine_size(bytes, c.delimiter, columns, &distinct);
    needed = estimate.opening_bytes(overview_first);
  }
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
