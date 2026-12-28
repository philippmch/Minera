#pragma once

// Round PG: the memory a filter takes.
//
// A filtered log stands beside the whole one, which the next filter, or
// taking this one off, starts from, and nothing asked whether there was room
// for it: a filter that kept 6.3 of 6.8 million parcel scans (12 GB in all, a
// browser beside it) ended the server on a machine of 16 GB, and the open log
// with it. The events a filter keeps are therefore counted before they are
// copied; where they do not fit, the filter is refused in words and the log
// stays open as it is.

// What an event of a filtered log takes. Round PH: a case kept whole holds its
// events with the whole log: leaving out one case took 40 to 140 bytes an
// event, the most where a case has fewest events (560 to 1,360 when they were
// copied), of 6.8 million events 0.25 GB instead of 3.8. The events of a case
// that loses some are copied. Those a filter may change are marked for it, and
// take their share of what the columns were planned at as well.
constexpr std::uint64_t kSharedBytesPerEvent = 64;
constexpr std::uint64_t kCopiedBytesPerEvent = 640;
constexpr std::uint64_t kChangedBytesPerEvent = 1024;
constexpr std::uint64_t kFilteredBytesPerCase = 512;

// The memory available on this machine now (Linux); the largest number where
// it is not known. The page that asks for the filter needs some of it too.
std::uint64_t available_memory_bytes() {
#if defined(__linux__)
  std::ifstream file("/proc/meminfo");
  for (std::string line; std::getline(file, line);)
    if (line.starts_with("MemAvailable:")) return std::strtoull(line.c_str() + 13, nullptr, 10) * 1024;
#endif
  return UINT64_MAX;
}

// A filter may take the server a quarter beyond the budget a log is opened
// under (half the machine's memory): it is the log's own data once more, not
// a guess at what working on it needs. A budget that was set is kept to.
std::uint64_t filter_memory_limit() {
  const auto budget = mine_memory_budget();
  return g_mine_memory_budget != 0 ? budget : budget + budget / 4;
}

std::uint64_t log_event_count(const minera::EventLog& log) {
  std::uint64_t events = 0;
  for (const auto& trace : log.traces) events += trace.events.size();
  return events;
}

// What the whole log holds once it is read: 0.70 to 0.85 of what opening it
// was planned at, on nine logs of 0.7 to 6.8 million events.
std::uint64_t read_log_bytes(const MineSizeEstimate& estimate) {
  return estimate.known ? estimate.overview_bytes_for(estimate.events) / 20 * 17 : 0;
}

// `copied`: how many of the `events` a filter keeps are copied as they are, the
// rest held with the whole log; none where it may change them.
std::uint64_t filtered_log_bytes(const MineSizeEstimate& estimate, std::uint64_t events, std::optional<std::uint64_t> copied) {
  const auto of_all = std::max<std::uint64_t>(1, estimate.events);
  const auto of_cases = events * (kFilteredBytesPerCase * estimate.cases / of_all);
  const auto column_bytes = estimate.column_bytes_per_event() / 4;
  if (!copied) return of_cases + events * (kChangedBytesPerEvent + column_bytes);
  return of_cases + events * kSharedBytesPerEvent + *copied * (kCopiedBytesPerEvent + column_bytes);
}

// The events a log holds together with another one: a filter kept their cases
// whole (round PH).
std::uint64_t shared_event_count(const minera::EventLog& log) {
  std::uint64_t events = 0;
  for (const auto& trace : log.traces)
    if (trace.events.shared()) events += trace.events.size();
  return events;
}

// What the whole log takes beside a filtered one that is planned like a log
// of its own: the events both hold are counted there.
std::uint64_t whole_log_beside(const MineSizeEstimate& estimate, const minera::EventLog& filtered) {
  const auto whole = read_log_bytes(estimate);
  if (whole == 0) return 0;
  return whole - std::min(whole, estimate.overview_bytes_for(shared_event_count(filtered)) / 20 * 17);
}

// What the previous log holds beside the whole one its filters start from.
std::uint64_t held_beside_import(const MinedSession& session) {
  const auto* whole = session.import_source ? session.import_source->checked_log_if_available() : nullptr;
  const auto& log = session_log(session);
  if (whole == &log) return 0;
  const auto events = log_event_count(log), shared = shared_event_count(log);
  return filtered_log_bytes(session.import_size ? *session.import_size : MineSizeEstimate{}, events, events - shared);
}

std::uint64_t earlier_logs_bytes(const MinedSession& session);  // earlier_logs.hpp

std::uint64_t held_beside_open_log(const std::shared_ptr<ActiveMiningTicket>& ticket) {
  std::shared_ptr<const MinedSession> previous;
  std::uint64_t bytes = 0;
  {
    std::lock_guard<std::mutex> lock(g_session_mutex);
    previous = ticket->previous;
    bytes = page_logs_bytes_locked();
  }
  return bytes + (previous ? held_beside_import(*previous) + earlier_logs_bytes(*previous) : 0);
}

// Makes room for the `events` events a filter keeps, beside the whole log
// (`estimate`) and what else is held (`copied`: see filtered_log_bytes): the
// logs of other pages go first, then the filtered log this one replaces.
// Returns what stays held besides the whole log; throws, with everything as it was, where there is no room.
std::uint64_t make_room_for_filter(const std::shared_ptr<ActiveMiningTicket>& ticket, const MineSizeEstimate& estimate,
                                   std::uint64_t events, std::optional<std::uint64_t> copied, std::uint64_t held_bytes) {
  const auto whole = read_log_bytes(estimate), kept = filtered_log_bytes(estimate, events, copied);
  if (whole == 0) return held_bytes;  // not planned: as before
  const auto limit = filter_memory_limit(), available = available_memory_bytes();
  const auto fits = [&](std::uint64_t beside, std::uint64_t given_back) {
    return whole + beside + kept <= limit && (available == UINT64_MAX || kept + kept / 2 <= available + given_back);
  };
  if (fits(held_bytes, 0)) return held_bytes;
  if (!ticket->ahead && fits(0, held_bytes)) {
    std::shared_ptr<const MinedSession> previous;
    std::vector<std::shared_ptr<const MinedSession>> page_logs;
    {
      std::lock_guard<std::mutex> lock(g_session_mutex);
      page_logs.swap(g_page_logs);
      previous = ticket->previous;
      if (g_session == previous) {
        g_session.reset();
        ticket->previous.reset();
      }
    }
    page_logs.clear();
    previous.reset();
    minera_release_free_memory();
    return 0;
  }
  const auto gigabytes = [](std::uint64_t bytes) {
    const auto tenths = (bytes * 10 + (std::uint64_t{1} << 29)) >> 30;
    return std::to_string(tenths / 10) + "." + std::to_string(tenths % 10) + " GB";
  };
  auto counted = std::to_string(events);
  for (std::size_t at = counted.size(); at > 3;) counted.insert(at -= 3, ",");
  const std::string message = "the " + counted + " events it keeps need about " + gigabytes(kept) +
      " of memory beside the whole log, more than there is. Keep fewer cases, by a shorter period for instance";
  throw MineLimitError(message, "{\"family\":\"FILTER_LIMIT\",\"error\":" + minera::embedding_runtime::detail::escape_json(message) +
      ",\"events\":" + std::to_string(events) + ",\"estimated_bytes\":" + std::to_string(kept) +
      ",\"memory_limit_bytes\":" + std::to_string(limit) + ",\"available_bytes\":" + std::to_string(available) + '}');
}
