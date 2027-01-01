#include "minera/log_filter.hpp"

#include "parallel_parts.hpp"
#include <algorithm>
#include <atomic>
#include <cerrno>
#include <cstdio>
#include <cstddef>
#include <cstdint>
#include <cmath>
#include <cstdlib>
#include <deque>
#include <limits>
#include <numeric>
#include <queue>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <memory>
#include <unordered_set>
#include <utility>
#include <vector>

#include "minera/dataframe_columns.hpp"
#include "minera/step_start.hpp"
#include "minera/timestamp.hpp"
#include "dataframe_cell.hpp"
#include "frame_cells.hpp"

namespace minera {
namespace {

std::unordered_set<std::string> to_set(const std::vector<std::string>& values) {
  return {values.begin(), values.end()};
}

// The attribute constraint shared by both attribute-filter modes: the key
// (empty = filter off) and the value keep/remove sets.
struct AttributeMatcher {
  std::string key;
  std::unordered_set<std::string> keep;
  std::unordered_set<std::string> remove;
  // Trace mode only: when set, only this activity's events are read.
  std::string activity;

  [[nodiscard]] bool active() const { return !key.empty(); }

  // Event-mode survival. Events without the key follow the resource filter's
  // rule — never kept by a keep-set, never dropped by a remove-set — except
  // that a bare key (no value sets) keeps only the events carrying it. The key
  // names a DataFrame column, so `concept:name`/`org:resource` select the
  // first-class fields, the case-id column and `case:` columns read the row's
  // case cells, and a NaN cell counts as missing.
  [[nodiscard]] bool keeps_event(const Trace& trace, const Event& event) const {
    const auto* value = dataframe_cell::row_value(trace, event, key);
    if (value == nullptr) return keep.empty() && !remove.empty();
    if (!keep.empty() && keep.find(*value) == keep.end()) return false;
    if (!remove.empty() && remove.find(*value) != remove.end()) return false;
    return true;
  }

  // Case-attribute survival. A DataFrame tests the case column row by row: a
  // keep-set needs some row with a kept value, a remove-set drops the case
  // when any row has a removed value, and a bare key needs some row carrying
  // the key; missing cells match nothing. CSV rows keep their own case cells
  // (Event::case_row_attributes); otherwise the trace's value stands for
  // every row, so a case without the key is never kept by a keep-set, never
  // dropped by a remove-set, and dropped by a bare key.
  [[nodiscard]] bool keeps_case(const Trace& trace) const {
    if (dataframe_cell::has_case_rows(trace, key)) {
      bool kept_value_seen = false;
      bool key_seen = false;
      for (const auto& event : trace.events) {
        const auto cell = dataframe_cell::case_row_value(event, key);
        if (!cell || *cell == nullptr) continue;
        const auto& value = **cell;
        key_seen = true;
        if (!remove.empty() && remove.find(value) != remove.end()) return false;
        if (!keep.empty() && keep.find(value) != keep.end()) kept_value_seen = true;
      }
      if (!keep.empty()) return kept_value_seen;
      if (!remove.empty()) return true;
      return key_seen;
    }
    const auto* value = dataframe_cell::trace_value(trace, key);
    if (value == nullptr) return keep.empty() && !remove.empty();
    if (!keep.empty() && keep.find(*value) == keep.end()) return false;
    if (!remove.empty() && remove.find(*value) != remove.end()) return false;
    return true;
  }

  // Trace-mode survival: a remove-set drops the trace as soon as any event
  // carries a removed value, a keep-set requires some event to carry a kept
  // one, and a bare key requires some event to carry the key at all.
  [[nodiscard]] bool keeps_trace(const Trace& trace) const {
    // Round NV: with nothing to remove, the first kept value says it.
    const bool any_kept = remove.empty() && !keep.empty();
    bool kept_value_seen = false;
    bool key_seen = false;
    for (const auto& event : trace.events) {
      if (!activity.empty() && event.activity != activity) continue;
      const auto* value = dataframe_cell::row_value(trace, event, key);
      if (value == nullptr) continue;
      key_seen = true;
      if (!remove.empty() && remove.find(*value) != remove.end()) return false;
      if (!keep.empty() && keep.find(*value) != keep.end()) {
        if (any_kept) return true;
        kept_value_seen = true;
      }
    }
    if (!keep.empty()) return kept_value_seen;
    if (!remove.empty()) return true;
    return key_seen;
  }
};

// Whether an event survives the activity, resource, lifecycle, and — when
// `attribute` is non-null — generic-attribute constraints at once: events
// outside a keep-set or inside a remove-set do not. An event with no
// resource is never kept by a resource keep-set and never dropped by a
// resource remove-set, so a resource filter only ever acts on events that
// actually name a performer.
bool event_survives(const Trace& trace, const Event& event,
                    const std::unordered_set<std::string>& keep_activities,
                    const std::unordered_set<std::string>& remove_activities,
                    const std::unordered_set<std::string>& keep_resources,
                    const std::unordered_set<std::string>& remove_resources,
                    const std::unordered_set<std::string>& keep_lifecycles,
                    const std::unordered_set<std::string>& remove_lifecycles,
                    const AttributeMatcher* attribute) {
  if (!keep_activities.empty() &&
      keep_activities.find(event.activity) == keep_activities.end()) {
    return false;
  }
  if (!remove_activities.empty() &&
      remove_activities.find(event.activity) != remove_activities.end()) {
    return false;
  }
  // A NaN resource/lifecycle cell is missing, as in a DataFrame.
  const bool no_resource =
      event.resource.empty() || dataframe_cell::resource_missing(event);
  const bool no_lifecycle =
      event.lifecycle.empty() || dataframe_cell::lifecycle_missing(event);
  if (!keep_resources.empty() &&
      (no_resource ||
       keep_resources.find(event.resource) == keep_resources.end())) {
    return false;
  }
  if (!remove_resources.empty() && !no_resource &&
      remove_resources.find(event.resource) != remove_resources.end()) {
    return false;
  }
  if (!keep_lifecycles.empty() &&
      (no_lifecycle ||
       keep_lifecycles.find(event.lifecycle) == keep_lifecycles.end())) {
    return false;
  }
  if (!remove_lifecycles.empty() && !no_lifecycle &&
      remove_lifecycles.find(event.lifecycle) != remove_lifecycles.end()) {
    return false;
  }
  return attribute == nullptr || attribute->keeps_event(trace, event);
}

// Projects a trace on the events that survive, in their order.
Trace project_events(const Trace& trace,
                     const std::unordered_set<std::string>& keep_activities,
                     const std::unordered_set<std::string>& remove_activities,
                     const std::unordered_set<std::string>& keep_resources,
                     const std::unordered_set<std::string>& remove_resources,
                     const std::unordered_set<std::string>& keep_lifecycles,
                     const std::unordered_set<std::string>& remove_lifecycles,
                     const AttributeMatcher* attribute) {
  Trace result;
  copy_trace_context(trace, result);
  for (const auto& event : trace.events) {
    if (event_survives(trace, event, keep_activities, remove_activities, keep_resources, remove_resources,
                       keep_lifecycles, remove_lifecycles, attribute))
      result.events.push_back(event);
  }
  return result;
}

// Parses a time-filter bound; an empty string means "unbounded" and yields the
// given infinity, anything unparseable is a caller error and throws.
double parse_time_bound(const std::string& text, double unbounded) {
  if (text.empty()) return unbounded;
  const auto instant = parse_timestamp(text);
  if (!instant) {
    throw std::invalid_argument("time filter: unrecognized timestamp '" + text +
                                "'");
  }
  return *instant;
}

// The smallest and largest parsed instant in a trace, or nullopt when no event
// carries a recognizable timestamp. pm4py's DataFrame time filter (the
// reference for imported CSV/XES logs) spans each case by the minimum and
// maximum of its timestamp column, so a trace out of time order is spanned by
// its extremes rather than by its first and last events; untimed rows are
// skipped as NaT is.
std::optional<std::pair<double, double>> trace_endpoint_times(
    const Trace& trace) {
  std::optional<std::pair<double, double>> span;
  for (const auto& event : trace.events) {
    const auto instant = parse_timestamp(event.timestamp);
    if (!instant) continue;
    if (!span) {
      span = std::pair<double, double>{*instant, *instant};
    } else {
      span->first = std::min(span->first, *instant);
      span->second = std::max(span->second, *instant);
    }
  }
  return span;
}

// Whether a whole trace meets a time frame read on whole cases (every mode but
// `events`), spanned by its earliest and latest instant.
bool trace_in_time_frame(const Trace& trace, TimeFilterMode mode, double time_from, double time_to) {
  const auto span = trace_endpoint_times(trace);
  if (!span) return false;
  switch (mode) {
    case TimeFilterMode::traces_contained:
      return span->first >= time_from && span->second <= time_to;
    case TimeFilterMode::traces_intersecting:
      // pm4py's DataFrame filter (the reference for imported CSV/XES logs)
      // keeps a case whose span overlaps the range strictly: it starts before
      // the range ends and ends after the range starts. Touching a bound from
      // outside is not an intersection there, unlike its EventLog filter, and
      // an empty range (from == to) keeps only a case running across that
      // instant.
      return span->first < time_to && span->second > time_from;
    case TimeFilterMode::traces_starting:
      // The cases started in the range (a cohort by when it came in), however
      // long they ran.
      return span->first >= time_from && span->first <= time_to;
    case TimeFilterMode::traces_completing:
      return span->second >= time_from && span->second <= time_to;
    case TimeFilterMode::events:
      break;
  }
  return true;
}

// The subtraces of `trace` between an occurrence of `start` and the next
// occurrence of `end`, both included, following pm4py's DataFrame
// filter_between (the reference for imported CSV/XES logs). Each event is
// tested as a closer before it can open: an open stretch closes at the next
// `end` and is labelled `<case>##@@<k>` with k counted from 0, even when the
// case yields a single stretch. When start == end the closing event also
// opens the next stretch and, as in the DataFrame where a row carries one
// label, belongs to that later stretch only, so a,x,a,y,a yields [a,x] and
// [a,y,a]. A stretch still open at the end of the trace is discarded, and a
// missing activity matches neither endpoint.
constexpr std::size_t kUnmarked = static_cast<std::size_t>(-1);

// The stretch of each of `count` events (event(row)) or kUnmarked; `subcases`
// receives the number of stretches.
template <typename At>
std::vector<std::size_t> between_marks(std::size_t count, const At& event_at,
                                       const std::string& start, const std::string& end,
                                       std::size_t& subcases) {
  std::vector<std::size_t> marks(count, kUnmarked);
  std::optional<std::size_t> opening;
  std::size_t subcase = 0;
  for (std::size_t row = 0; row < count; ++row) {
    const Event& event = event_at(row);
    const bool present = !dataframe_cell::activity_missing(event);
    const bool closing = present && event.activity == end;
    if (!opening) {
      if (present && event.activity == start) opening = row;
    } else if (closing) {
      for (std::size_t kept = *opening; kept <= row; ++kept) marks[kept] = subcase;
      ++subcase;
      opening = start == end ? std::optional<std::size_t>(row) : std::nullopt;
    }
  }
  subcases = subcase;
  return marks;
}

std::vector<Trace> extract_between(const Trace& trace, const std::string& start,
                                   const std::string& end) {
  std::size_t subcase = 0;
  const auto marks = between_marks(
      trace.events.size(), [&](std::size_t row) -> const Event& { return trace.events[row]; },
      start, end, subcase);
  std::vector<Trace> segments(subcase);
  for (std::size_t row = 0; row < marks.size(); ++row) {
    if (marks[row] != kUnmarked) segments[marks[row]].events.push_back(trace.events[row]);
  }
  // Every subtrace inherits the case's attributes under its labelled id.
  for (std::size_t i = 0; i < segments.size(); ++i) {
    copy_trace_context(trace, segments[i]);
    set_trace_case_id(segments[i], trace.case_id + "##@@" + std::to_string(i));
  }
  return segments;
}

// pm4py's DataFrame activity split of an XES upload whose cases are not
// adjacent in sorted id order: each case, by sorted id, labels the rows of
// its slice, and the labels go to the frame's rows in row order.
std::optional<std::vector<Trace>> frame_activity_split(const EventLog& frame,
                                                       const ActivitySplitOptions& options) {
  const auto cases = frame_cases(frame);
  if (cases.sorted) return std::nullopt;
  const std::unordered_set<std::string> anchors(options.activities.begin(), options.activities.end());
  std::vector<std::string> names;
  names.reserve(cases.rows.size());
  for (const auto* trace : cases.traces) {
    const auto [first, count] = cases.extent.at(trace);
    std::size_t subcase = 0;
    for (std::size_t i = first; i < first + count; ++i) {
      const bool anchor = anchors.contains(cases.rows[i].event.activity);
      if (anchor && options.cut_mode == ActivitySplitCutMode::kThis) ++subcase;
      names.push_back(trace->case_id + options.subcase_separator + std::to_string(subcase));
      if (anchor && options.cut_mode == ActivitySplitCutMode::kNext) ++subcase;
    }
  }
  std::vector<const std::string*> labels(cases.rows.size());
  for (std::size_t i = 0; i < labels.size(); ++i) labels[i] = &names[i];
  return relabel_frame_rows(cases.rows, labels);
}

// pm4py's DataFrame filter_between on an XES upload whose cases' rows are
// not adjacent: each case, by sorted id, marks the stretches of its slice
// (`<case>##@@<k>`), a later case's mark replacing an earlier one's on a
// shared row, and the marked rows stay in row order.
std::optional<std::vector<Trace>> frame_between(const EventLog& frame, const std::string& start,
                                                const std::string& end) {
  const auto cases = frame_cases(frame);
  if (cases.adjacent) return std::nullopt;
  std::vector<std::string> names;
  std::vector<std::size_t> label_of(cases.rows.size(), kUnmarked);
  for (const auto* trace : cases.traces) {
    const auto [first, count] = cases.extent.at(trace);
    std::size_t subcases = 0;
    const auto marks = between_marks(
        count, [&](std::size_t row) -> const Event& { return cases.rows[first + row].event; }, start, end,
        subcases);
    const std::size_t base = names.size();
    for (std::size_t k = 0; k < subcases; ++k) names.push_back(trace->case_id + "##@@" + std::to_string(k));
    for (std::size_t row = 0; row < count; ++row)
      if (marks[row] != kUnmarked) label_of[first + row] = base + marks[row];
  }
  std::vector<const std::string*> labels(cases.rows.size(), nullptr);
  for (std::size_t i = 0; i < labels.size(); ++i)
    if (label_of[i] != kUnmarked) labels[i] = &names[label_of[i]];
  return relabel_frame_rows(cases.rows, labels);
}

bool xes_frame(const EventLog& log) {
  return log.dataframe_columns && !log.dataframe_columns->csv_text;
}

// Whether some listed succession appears in the trace with the successor as
// the very next event.
bool has_directly_follows(const Trace& trace,
                          const std::vector<ActivityPair>& pairs) {
  for (std::size_t i = 0; i + 1 < trace.events.size(); ++i) {
    for (const auto& pair : pairs) {
      if (trace.events[i].activity == pair.predecessor &&
          trace.events[i + 1].activity == pair.successor) {
        return true;
      }
    }
  }
  return false;
}

// Round LM-C55: the further attribute conditions as matchers; a condition
// without a key or without values is a caller error.
std::vector<AttributeMatcher> condition_matchers(const std::vector<AttributeCondition>& conditions) {
  std::vector<AttributeMatcher> matchers;
  matchers.reserve(conditions.size());
  for (const auto& condition : conditions) {
    if (condition.key.empty())
      throw std::invalid_argument("attribute condition: a condition needs an attribute key");
    if (condition.keep_values.empty() && condition.remove_values.empty())
      throw std::invalid_argument("attribute condition: \"" + condition.key + "\" needs values to keep or leave out");
    matchers.push_back(AttributeMatcher{condition.key, to_set(condition.keep_values), to_set(condition.remove_values), condition.activity});
  }
  return matchers;
}

// Round LM-C56: the time from the earliest `from` event to the earliest `to`
// event at or after it, or nullopt when the case did not reach both.
std::optional<double> step_span_seconds(const Trace& trace, const StepSpanFilter& span) {
  const Event* start = nullptr;
  double start_at = std::numeric_limits<double>::infinity();
  for (const auto& event : trace.events) {
    if (event.activity != span.from) continue;
    const auto at = parse_timestamp(event.timestamp);
    if (at && *at < start_at) {
      start_at = *at;
      start = &event;
    }
  }
  if (!start) return std::nullopt;
  const Event* end = nullptr;
  double end_at = std::numeric_limits<double>::infinity();
  for (const auto& event : trace.events) {
    if (event.activity != span.to) continue;
    const auto at = parse_timestamp(event.timestamp);
    if (at && *at >= start_at && *at < end_at) {
      end_at = *at;
      end = &event;
    }
  }
  if (!end) return std::nullopt;
  if (span.working_slots.empty()) return end_at - start_at;
  return working_seconds_between(start->timestamp, end->timestamp, span.working_slots,
                                 span.working_days_off);
}

bool meets_step_span(const Trace& trace, const std::optional<StepSpanFilter>& span) {
  if (!span) return true;
  const auto seconds = step_span_seconds(trace, *span);
  const bool within = seconds && (!span->min_seconds || *seconds >= *span->min_seconds) &&
                      (!span->max_seconds || *seconds <= *span->max_seconds);
  return within == span->keep;
}

void validate_step_span(const std::optional<StepSpanFilter>& span) {
  if (!span) return;
  if (span->from.empty() || span->to.empty())
    throw std::invalid_argument("step span filter: needs both steps (from and to)");
  if ((span->min_seconds && !std::isfinite(*span->min_seconds)) || (span->max_seconds && !std::isfinite(*span->max_seconds)))
    throw std::invalid_argument("step span filter: bounds must be finite");
  if (span->min_seconds && span->max_seconds && *span->min_seconds > *span->max_seconds)
    throw std::invalid_argument("step span filter: the minimum must not exceed the maximum");
  for (const auto& [start, end] : span->working_slots) {
    if (!std::isfinite(start) || !std::isfinite(end) || start < 0.0 || start >= end || end > 604800.0)
      throw std::invalid_argument("step span filter: working slots must satisfy 0 <= start < end <= 604800");
  }
}

bool meets_conditions(const Trace& trace, const std::vector<AttributeMatcher>& conditions) {
  for (const auto& condition : conditions)
    if (!condition.keeps_trace(trace)) return false;
  return true;
}

// Round LM-C233: the letters of the Latin, Greek and Cyrillic alphabets in
// lower case, for texts looked for whatever the case of their letters.
std::string lower_text(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (std::size_t at = 0; at < text.size(); ++at) {
    const auto lead = static_cast<unsigned char>(text[at]);
    if (lead < 0x80) {
      out += lead >= 'A' && lead <= 'Z' ? static_cast<char>(lead + ('a' - 'A')) : text[at];
      continue;
    }
    if (lead < 0xC3 || lead > 0xD4 || at + 1 >= text.size() ||
        (static_cast<unsigned char>(text[at + 1]) & 0xC0) != 0x80) {
      out += text[at];
      continue;
    }
    unsigned code = (lead & 0x1Fu) << 6 | (static_cast<unsigned char>(text[++at]) & 0x3Fu);
    if ((code >= 0xC0 && code <= 0xDE && code != 0xD7) || (code >= 0x391 && code <= 0x3A9) ||
        (code >= 0x410 && code <= 0x42F)) {
      code += 0x20;
    } else if (code >= 0x400 && code <= 0x40F) {
      code += 0x50;
    } else if (code >= 0x100 && code <= 0x17F && code != 0x130 && code != 0x131 && code != 0x178) {
      // Pairs of a capital and its small letter, the capital first.
      const bool odd_first = (code >= 0x139 && code <= 0x148) || (code >= 0x179 && code <= 0x17E);
      if (code != 0x138 && code != 0x149 && code != 0x17F && (code % 2 == 1) == odd_first) ++code;
    }
    out += static_cast<char>(0xC0u | code >> 6);
    out += static_cast<char>(0x80u | (code & 0x3Fu));
  }
  return out;
}

// How often a case does a step. Where its events tell of a start and a
// completion the completions are the times it was done, else the starts.
std::size_t times_done(const Trace& trace, const std::string& step) {
  std::size_t all = 0, completed = 0, started = 0;
  for (const auto& event : trace.events) {
    if (event.activity != step) continue;
    ++all;
    if (event.lifecycle.empty()) continue;
    const auto lifecycle = lower_text(event.lifecycle);
    if (lifecycle == "complete") ++completed;
    else if (lifecycle == "start") ++started;
  }
  return completed ? completed : started ? started : all;
}

bool within_bounds(double value, const std::optional<double>& min, const std::optional<double>& max) {
  return (!min || value >= *min) && (!max || value <= *max);
}

template <typename Test, typename Made>
std::vector<std::vector<Test>> condition_tests(const std::vector<std::vector<CaseCondition>>& groups, const Made& made) {
  std::vector<std::vector<Test>> tests;
  tests.reserve(groups.size());
  for (const auto& group : groups) {
    if (group.empty()) throw std::invalid_argument("case conditions: a group needs a condition");
    auto& row = tests.emplace_back();
    for (const auto& condition : group) row.push_back(made(condition));
  }
  return tests;
}

std::vector<std::vector<std::function<bool(const Trace&)>>> case_condition_tests(
    const std::vector<std::vector<CaseCondition>>& groups) {
  return condition_tests<std::function<bool(const Trace&)>>(groups, case_condition_test);
}

// Whether one test of each group holds for `about` (a case, or a step with
// those beside it).
template <typename Tests, typename... About>
bool meets_case_conditions(const Tests& groups, const About&... about) {
  return std::all_of(groups.begin(), groups.end(), [&](const auto& group) {
    return std::any_of(group.begin(), group.end(), [&](const auto& test) { return test(about...); });
  });
}

// Round LM-C46: the handovers asked about, one key per (from, to) pair.
std::unordered_set<std::string> handover_keys(
    const std::vector<std::pair<std::string, std::string>>& pairs) {
  std::unordered_set<std::string> keys;
  for (const auto& [from, to] : pairs) {
    if (from.empty() || to.empty())
      throw std::invalid_argument("handover filter: a handover needs both resources");
    keys.insert(from + '\0' + to);
  }
  return keys;
}

// Whether the trace hands work over as one of `keys` says: an event with a
// resource directly followed by one with a resource, an event without one
// breaking the chain (discover_resource_network counts handovers so).
bool has_handover(const Trace& trace, const std::unordered_set<std::string>& keys) {
  std::string key;
  for (std::size_t i = 0; i + 1 < trace.events.size(); ++i) {
    const auto& from = trace.events[i].resource;
    const auto& to = trace.events[i + 1].resource;
    if (from.empty() || to.empty()) continue;
    key.assign(from);
    key.push_back('\0');
    key.append(to);
    if (keys.count(key)) return true;
  }
  return false;
}

// Whether some listed succession appears in the trace with the successor
// anywhere after the predecessor. The predecessor is registered after the
// successor check, so an event never follows itself — a pair (a, a) needs a
// genuine second occurrence.
bool has_eventually_follows(const Trace& trace,
                            const std::vector<ActivityPair>& pairs) {
  for (const auto& pair : pairs) {
    bool seen_predecessor = false;
    for (const auto& event : trace.events) {
      if (seen_predecessor && event.activity == pair.successor) return true;
      if (event.activity == pair.predecessor) seen_predecessor = true;
    }
  }
  return false;
}

std::string variant_key(const Trace& trace) {
  std::string key;
  for (const auto& event : trace.events) {
    key.push_back('\x1f');
    key += event.activity;
  }
  return key;
}

bool trace_matches_pattern(const Trace& trace, const TracePattern& pattern) {
  const std::size_t event_count = trace.events.size();
  std::vector<unsigned char> previous(event_count + 1, 0);
  std::vector<unsigned char> current(event_count + 1, 0);
  previous[0] = 1;
  for (const auto& token : pattern) {
    std::fill(current.begin(), current.end(), static_cast<unsigned char>(0));
    if (token == "...") {
      // A wildcard consumes zero or more events. The left-to-right recurrence
      // keeps the implementation linear in the trace length for this token.
      current[0] = previous[0];
      for (std::size_t j = 1; j <= event_count; ++j) {
        current[j] = static_cast<unsigned char>(
            previous[j] != 0 || current[j - 1] != 0);
      }
    } else {
      for (std::size_t j = 1; j <= event_count; ++j) {
        if (previous[j - 1] != 0 && trace.events[j - 1].activity == token)
          current[j] = 1;
      }
    }
    previous.swap(current);
  }
  return previous[event_count] != 0;
}

bool trace_matches_any_pattern(const Trace& trace,
                               const std::vector<TracePattern>& patterns) {
  for (const auto& pattern : patterns) {
    if (pattern.empty())
      throw std::invalid_argument("trace pattern must not be empty");
    for (const auto& token : pattern) {
      if (token.empty())
        throw std::invalid_argument("trace pattern activity must not be empty");
    }
    if (trace_matches_pattern(trace, pattern)) return true;
  }
  return false;
}

bool trace_matches_admitted_variant(
    const Trace& trace, const std::vector<TracePattern>& variants) {
  for (const auto& variant : variants) {
    if (variant.size() != trace.events.size()) continue;
    bool matches = true;
    for (std::size_t i = 0; i < variant.size(); ++i) {
      if (variant[i].empty() || variant[i] != trace.events[i].activity) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

void validate_admitted_variants(
    const std::vector<TracePattern>& variants) {
  for (const auto& variant : variants) {
    for (const auto& activity : variant) {
      if (activity.empty())
        throw std::invalid_argument(
            "admitted_variants: activities must not be empty");
    }
  }
}

}  // namespace

namespace {

// A moment as an instant (seconds since the epoch) and the wall-clock time it
// was written in (the instant plus its offset; a naive time as written).
struct ClockPoint {
  double instant = 0.0;
  double wall = 0.0;
};

ClockPoint clock_point(const ParsedExactTimestamp& t) {
  const double instant = static_cast<double>(t.seconds) + t.nanoseconds * 1e-9;
  return {instant, instant + (t.timezone_aware ? t.offset_minutes * 60.0 : 0.0)};
}

double working_seconds_between_points(
    const ClockPoint& first, const ClockPoint& last,
    const std::vector<std::pair<double, double>>& slots,
    const std::vector<std::int64_t>& days_off) {
  if (!(last.instant > first.instant) || slots.empty()) return 0.0;
  constexpr double kDay = 86400.0, kWeek = 7 * kDay;
  double weekly = 0.0;
  for (const auto& [from, to] : slots) weekly += to - from;
  const auto prefix = [&](double at) {
    double sum = 0.0;
    for (const auto& [from, to] : slots) sum += std::max(0.0, std::min(to, at) - from);
    return sum;
  };
  // The instant on its own wall clock; 1970-01-01 was a Thursday, so three
  // days on, weeks start on Monday (as the client's workingSeconds).
  const auto place = [&](const ClockPoint& point) {
    const double local = point.wall + 3 * kDay;
    const double week = std::floor(local / kWeek);
    return std::pair<double, double>{week, local - week * kWeek};
  };
  const auto [start_week, start_at] = place(first);
  const auto [end_week, end_at] = place(last);
  double worked = weekly * (end_week - start_week) + prefix(end_at) - prefix(start_at);
  // Round LM-C128: what the schedule has on a public holiday between the two.
  for (auto day = std::lower_bound(days_off.begin(), days_off.end(),
                                   static_cast<std::int64_t>(std::floor(first.wall / kDay)));
       day != days_off.end() && static_cast<double>(*day) * kDay < last.wall; ++day) {
    const double midnight = static_cast<double>(*day) * kDay;
    const double of_week = static_cast<double>(((*day + 3) % 7 + 7) % 7) * kDay;
    const double from = of_week + std::max(0.0, first.wall - midnight);
    const double to = of_week + std::min(kDay, last.wall - midnight);
    if (to > from) worked -= prefix(to) - prefix(from);
  }
  return std::max(0.0, worked);
}

std::int64_t civil_days(std::int64_t year, unsigned month, unsigned day) {
  year -= month <= 2;
  const std::int64_t era = (year >= 0 ? year : year - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(year - era * 400);
  const int shifted = month > 2 ? static_cast<int>(month) - 3 : static_cast<int>(month) + 9;
  const unsigned doy = static_cast<unsigned>((153 * shifted + 2) / 5) + day - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + static_cast<std::int64_t>(doe) - 719468;
}

bool read_digits(std::string_view text, std::size_t& at, std::size_t min,
                 std::size_t max, int& value) {
  std::size_t count = 0;
  value = 0;
  while (at < text.size() && count < max && text[at] >= '0' && text[at] <= '9') {
    value = value * 10 + (text[at] - '0');
    ++at;
    ++count;
  }
  return count >= min;
}

// What follows a date ("", " 14:10", "T14:10:05.2", ", 2:10 PM"); false for
// anything else.
bool read_time_of_day(std::string_view text, std::size_t at, int& hour, int& minute, int& second) {
  if (at < text.size()) {
    const std::size_t gap = at;
    while (at < text.size() && (text[at] == ' ' || text[at] == 'T' || text[at] == ','))
      ++at;
    if (at == gap) return false;
    if (!read_digits(text, at, 1, 2, hour) || at >= text.size() || text[at] != ':')
      return false;
    ++at;
    if (!read_digits(text, at, 2, 2, minute)) return false;
    if (at < text.size() && text[at] == ':') {
      ++at;
      if (!read_digits(text, at, 2, 2, second)) return false;
      if (at < text.size() && (text[at] == '.' || text[at] == ',')) {
        ++at;
        int ignored = 0;
        if (!read_digits(text, at, 1, 64, ignored)) return false;
      }
    }
    while (at < text.size() && text[at] == ' ') ++at;
    if (at < text.size()) {
      const char marker = text[at];
      if (marker != 'a' && marker != 'A' && marker != 'p' && marker != 'P')
        return false;
      ++at;
      if (at < text.size() && text[at] == '.') ++at;
      if (at < text.size() && (text[at] == 'm' || text[at] == 'M')) ++at;
      if (at < text.size() && text[at] == '.') ++at;
      if (at != text.size() || hour > 12) return false;
      hour = hour % 12 + (marker == 'p' || marker == 'P' ? 12 : 0);
    }
  }
  return true;
}

// Fields as wall-clock seconds (a day past the month's end runs on into the
// next, 24:00 is the next midnight).
std::optional<double> fields_wall(int year, int month, int day, int hour, int minute, int second) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return std::nullopt;
  if (minute > 59 || second > 59 || hour > 24 || (hour == 24 && (minute || second)))
    return std::nullopt;
  const std::int64_t days = civil_days(year, static_cast<unsigned>(month), 1) + day - 1;
  return static_cast<double>(days * 86400 + hour * 3600 + minute * 60 + second);
}

// A numeric date other than year-first ("05.03.2024 14:10", "3/5/2024 2:10
// PM", "05-03-24"), as wall-clock seconds; the app's parseStartTime rules (a
// day past the month's end runs on into the next, 24:00 is the next midnight).
std::optional<double> numeric_date_wall(std::string_view text, bool day_first) {
  std::size_t at = 0;
  int a = 0, b = 0, y = 0;
  if (!read_digits(text, at, 1, 2, a) || at >= text.size()) return std::nullopt;
  const char separator = text[at];
  if (separator != '.' && separator != '/' && separator != '-') return std::nullopt;
  ++at;
  if (!read_digits(text, at, 1, 2, b) || at >= text.size() || text[at] != separator)
    return std::nullopt;
  ++at;
  const std::size_t year_at = at;
  if (!read_digits(text, at, 2, 4, y) || at - year_at == 3) return std::nullopt;
  if (at - year_at == 2) y += y < 70 ? 2000 : 1900;
  int hour = 0, minute = 0, second = 0;
  if (!read_time_of_day(text, at, hour, minute, second)) return std::nullopt;
  const int day = day_first ? a : b, month = day_first ? b : a;
  return fields_wall(y, month, day, hour, minute, second);
}

std::string_view trimmed(std::string_view text) {
  while (!text.empty() && (text.front() == ' ' || text.front() == '\t')) text.remove_prefix(1);
  while (!text.empty() && (text.back() == ' ' || text.back() == '\t' || text.back() == '\r'))
    text.remove_suffix(1);
  return text;
}

// "2024-03-23 13:55:10", also without the seconds, with or without an offset.
std::optional<ParsedExactTimestamp> parse_year_first(std::string_view cell) {
  auto parsed = parse_timestamp_exact(cell);
  if (!parsed && cell.size() >= 16 && cell[4] == '-' && cell[13] == ':' &&
      (cell.size() == 16 || cell[16] != ':')) {
    std::string with_seconds(cell.substr(0, 16));
    with_seconds += ":00";
    with_seconds += cell.substr(16);
    parsed = parse_timestamp_exact(with_seconds);
  }
  return parsed;
}

// A step's start cell on the clock of its own event: a time with an offset is
// that instant (written on the event's offset), one without is read on the
// event's own clock.
std::optional<ClockPoint> step_start_point(std::string_view cell, bool day_first,
                                           const ParsedExactTimestamp& own) {
  cell = trimmed(cell);
  if (cell.empty()) return std::nullopt;
  const double own_offset = own.timezone_aware ? own.offset_minutes * 60.0 : 0.0;
  if (const auto wall = numeric_date_wall(cell, day_first))
    return ClockPoint{*wall - own_offset, *wall};
  const auto parsed = parse_year_first(cell);
  if (!parsed) return std::nullopt;
  const double instant =
      static_cast<double>(parsed->seconds) + parsed->nanoseconds * 1e-9;
  if (parsed->timezone_aware) return ClockPoint{instant, instant + own_offset};
  return ClockPoint{instant - own_offset, instant};
}

// Round LM-C234: a moment as it is written: the wall clock's seconds from
// `from` to `to` (a date alone is its whole day), and the instant where the
// moment has one (an event's time, a date with its offset).
struct WrittenMoment {
  double from = 0.0;
  double to = 0.0;
  std::optional<double> instant;
};
constexpr double kDaySeconds = 86400.0;

// Midnight written out is how many exports write a date alone.
WrittenMoment written_on(double wall) {
  if (std::floor(wall / kDaySeconds) * kDaySeconds == wall)
    return {wall, wall + kDaySeconds - 1e-3, std::nullopt};
  return {wall, wall, std::nullopt};
}

// Whether a day stands for none, as systems fill one in ("9999-12-31"); the
// app's isFillerDay.
bool is_filler_day(double wall) {
  const auto day = static_cast<std::int64_t>(std::floor(wall / kDaySeconds));
  const auto on = [&](std::int64_t year, unsigned month, unsigned date) { return day == civil_days(year, month, date); };
  return day < civil_days(1902, 1, 1) || day >= civil_days(2300, 1, 1) || on(1970, 1, 1) || on(2100, 1, 1) ||
         on(2200, 1, 1) || on(2099, 12, 31) || on(2100, 12, 31) || on(2199, 12, 31) || on(2299, 12, 31);
}

// A date with its month by name ("20/Feb/25 2:10 PM", "20 February 2025",
// "Feb 20, 2025"), as wall-clock seconds.
std::optional<double> named_month_wall(std::string_view text) {
  constexpr std::string_view kMonths = "janfebmaraprmayjunjulaugsepoctnovdec";
  std::size_t at = 0;
  int day = 0, year = 0, month = 0;
  const auto letter = [&](std::size_t place) {
    return place < text.size() && ((text[place] | 0x20) >= 'a' && (text[place] | 0x20) <= 'z');
  };
  const auto read_month = [&] {
    if (!letter(at) || !letter(at + 1) || !letter(at + 2)) return false;
    const std::string name{static_cast<char>(text[at] | 0x20), static_cast<char>(text[at + 1] | 0x20),
                           static_cast<char>(text[at + 2] | 0x20)};
    const auto found = kMonths.find(name);
    if (found == std::string_view::npos || found % 3 != 0) return false;
    month = static_cast<int>(found / 3) + 1;
    while (letter(at)) ++at;
    if (at < text.size() && text[at] == '.') ++at;
    return true;
  };
  const auto separator = [&] {
    return at < text.size() && (text[at] == '-' || text[at] == '/' || text[at] == ' ') ? (++at, true) : false;
  };
  if (letter(0)) {
    if (!read_month() || at >= text.size() || text[at++] != ' ' || !read_digits(text, at, 1, 2, day)) return std::nullopt;
    if (at < text.size() && text[at] == ',') ++at;
    if (at >= text.size() || text[at++] != ' ' || !read_digits(text, at, 4, 4, year)) return std::nullopt;
  } else {
    if (!read_digits(text, at, 1, 2, day) || !separator() || !read_month() || !separator()) return std::nullopt;
    const auto year_at = at;
    if (!read_digits(text, at, 2, 4, year) || at - year_at == 3) return std::nullopt;
    if (at - year_at == 2) year += year < 70 ? 2000 : 1900;
  }
  int hour = 0, minute = 0, second = 0;
  if (!read_time_of_day(text, at, hour, minute, second)) return std::nullopt;
  return fields_wall(year, month, day, hour, minute, second);
}

std::optional<WrittenMoment> written_moment(std::string_view cell, bool day_first) {
  cell = trimmed(cell);
  if (cell.size() < 6) return std::nullopt;
  std::string spelled;
  if (cell.size() == 8 && std::all_of(cell.begin(), cell.end(), [](char c) { return c >= '0' && c <= '9'; })) {
    // An SAP day ("20250304").
    spelled = std::string(cell.substr(0, 4)) + "-" + std::string(cell.substr(4, 2)) + "-" + std::string(cell.substr(6));
    cell = spelled;
  }
  std::optional<WrittenMoment> read;
  if (const auto wall = numeric_date_wall(cell, day_first || cell.substr(0, 3).find('.') != std::string_view::npos)) {
    read = written_on(*wall);
  } else if (const auto named = named_month_wall(cell)) {
    read = written_on(*named);
  } else if (const auto parsed = parse_year_first(cell)) {
    const auto point = clock_point(*parsed);
    read = written_on(point.wall);
    // Round LM-C235: an XES file has no dates without a time: midnight of its
    // own zone ("2025-07-17T00:00:00+00:00") is the day there too, as the app
    // reads it.
    if (parsed->timezone_aware && read->from == read->to) read->instant = point.instant;
  }
  if (read && is_filler_day(read->from)) return std::nullopt;
  return read;
}

// Seconds from `b` to `a` (see CaseCondition::Kind::gap).
double seconds_after(const WrittenMoment& a, const WrittenMoment& b) {
  if (a.instant && b.instant) return *a.instant - *b.instant;
  if (a.to > a.from && b.to > b.from) return a.from - b.from;
  if (a.from > b.to) return a.from - b.to;
  if (a.to < b.from) return a.to - b.from;
  return 0.0;
}

}  // namespace

std::optional<StepClockPoint> event_clock_point(std::string_view timestamp) {
  const auto parsed = parse_timestamp_exact(timestamp);
  if (!parsed) return std::nullopt;
  const auto point = clock_point(*parsed);
  return StepClockPoint{point.instant, point.wall};
}

std::optional<StepClockPoint> step_start_clock_point(
    std::string_view cell, bool day_first, std::string_view own_timestamp) {
  const auto own = parse_timestamp_exact(own_timestamp);
  if (!own) return std::nullopt;
  const auto point = step_start_point(cell, day_first, *own);
  if (!point) return std::nullopt;
  return StepClockPoint{point->instant, point->wall};
}

double working_seconds_between_clock_points(
    const StepClockPoint& first, const StepClockPoint& last,
    const std::vector<std::pair<double, double>>& slots,
    const std::vector<std::int64_t>& days_off) {
  return working_seconds_between_points(ClockPoint{first.instant, first.wall},
                                        ClockPoint{last.instant, last.wall}, slots,
                                        days_off);
}

std::optional<double> working_seconds_between(
    std::string_view start, std::string_view end,
    const std::vector<std::pair<double, double>>& slots,
    const std::vector<std::int64_t>& days_off) {
  const auto first = parse_timestamp_exact(start);
  const auto last = parse_timestamp_exact(end);
  if (!first || !last) return std::nullopt;
  return working_seconds_between_points(clock_point(*first), clock_point(*last),
                                        slots, days_off);
}

namespace {

// Subtracted before rounding: two instants as doubles are off by up to 1e-7
// seconds, so a case of exactly 439,320.213 s was longer than a limit of
// 439,320.213 s and left out.
double exact_seconds_between(const ParsedExactTimestamp& first, const ParsedExactTimestamp& last) {
  const auto seconds = static_cast<std::int64_t>(last.seconds) - static_cast<std::int64_t>(first.seconds);
  const auto nanoseconds = static_cast<std::int64_t>(last.nanoseconds) - static_cast<std::int64_t>(first.nanoseconds);
  constexpr std::int64_t kNanoseconds = 1'000'000'000, kExact = 9'000'000'000;  // 285 years
  if (seconds < -kExact || seconds > kExact)
    return static_cast<double>(seconds) + static_cast<double>(nanoseconds) * 1e-9;
  return static_cast<double>(seconds * kNanoseconds + nanoseconds) / static_cast<double>(kNanoseconds);
}

std::optional<double> case_duration_seconds(const Trace& trace) {
  if (trace.events.empty()) return std::nullopt;
  const auto first = parse_timestamp_exact(trace.events.front().timestamp);
  const auto last = parse_timestamp_exact(trace.events.back().timestamp);
  if (!first || !last) return std::nullopt;
  return exact_seconds_between(*first, *last);
}

void validate_case_performance_options(
    const CasePerformanceFilterOptions& options) {
  for (const auto& [start, end] : options.working_slots) {
    if (!std::isfinite(start) || !std::isfinite(end) || start < 0.0 ||
        start >= end || end > 604800.0) {
      throw std::invalid_argument(
          "case duration working hours: slots must satisfy "
          "0 <= start < end <= 604800");
    }
  }
  if (options.min_duration_seconds &&
      !std::isfinite(*options.min_duration_seconds)) {
    throw std::invalid_argument("case duration minimum must be finite");
  }
  if (options.max_duration_seconds &&
      !std::isfinite(*options.max_duration_seconds)) {
    throw std::invalid_argument("case duration maximum must be finite");
  }
  if (options.max_duration_seconds &&
      options.min_duration_seconds.value_or(0.0) >
          *options.max_duration_seconds) {
    throw std::invalid_argument(
        "case duration minimum must not exceed the maximum");
  }
}

// How long a case takes, as the duration bounds measure it.
std::optional<double> measured_case_duration(const Trace& trace,
                                             const CasePerformanceFilterOptions& options) {
  std::optional<double> duration;
  if (!options.start_key.empty() && !trace.events.empty()) {
    // Round LM-C41: from the case's earliest step start no later than its
    // own step's end (else its first event) to its last event.
    const auto front = parse_timestamp_exact(trace.events.front().timestamp);
    const auto back = parse_timestamp_exact(trace.events.back().timestamp);
    if (front && back) {
      ClockPoint first = clock_point(*front);
      for (const auto& event : trace.events) {
        const auto* cell = event.attribute(options.start_key);
        if (!cell || cell->empty()) continue;
        const auto own = parse_timestamp_exact(event.timestamp);
        if (!own) continue;
        const auto start = step_start_point(*cell, options.start_day_first, *own);
        if (start && start->instant < first.instant &&
            start->instant <= clock_point(*own).instant)
          first = *start;
      }
      const ClockPoint last = clock_point(*back);
      duration = options.working_slots.empty()
          ? last.instant - first.instant
          : working_seconds_between_points(first, last, options.working_slots,
                                           options.working_days_off);
    }
  } else {
    duration = options.working_slots.empty() || trace.events.empty()
        ? case_duration_seconds(trace)
        : working_seconds_between(trace.events.front().timestamp,
                                  trace.events.back().timestamp,
                                  options.working_slots, options.working_days_off);
  }
  return duration;
}

bool case_duration_matches(const Trace& trace,
                           const CasePerformanceFilterOptions& options) {
  const auto duration = measured_case_duration(trace, options);
  if (!duration) return false;
  if (options.min_duration_seconds &&
      *duration < *options.min_duration_seconds)
    return false;
  if (options.max_duration_seconds &&
      *duration > *options.max_duration_seconds)
    return false;
  return true;
}

void validate_case_size_options(const CaseSizeFilterOptions& options) {
  if (options.max_length && options.min_length > *options.max_length) {
    throw std::invalid_argument(
        "case size minimum must not exceed the maximum");
  }
}

bool case_size_matches(const Trace& trace, const CaseSizeFilterOptions& options) {
  const auto length = trace.events.size();
  if (length < options.min_length) return false;
  if (options.max_length && length > *options.max_length) return false;
  return true;
}

std::optional<double> number_of(const std::string* text) {
  if (!text || text->empty()) return std::nullopt;
  char* end = nullptr;
  errno = 0;
  const double value = std::strtod(text->c_str(), &end);
  if (end != text->c_str() + text->size() || !std::isfinite(value)) {
    return std::nullopt;
  }
  return value;
}

std::optional<double> numeric_attribute_value(const Event& event,
                                              std::string_view key) {
  return number_of(event.attribute(key));
}

const std::string* frequency_attribute_value(const Event& event,
                                             std::string_view key) {
  return key.empty() ? &event.activity : event.attribute(key);
}

void validate_relative_attribute_occurrence_options(
    const RelativeAttributeOccurrenceFilterOptions& options) {
  if (!std::isfinite(options.min_relative_stake) ||
      options.min_relative_stake < 0.0 || options.min_relative_stake > 1.0) {
    throw std::invalid_argument(
        "relative attribute occurrence: stake must be finite and in [0, 1]");
  }
}

void validate_variant_share(const std::optional<double>& value,
                            std::string_view name) {
  if (!value) return;
  if (!std::isfinite(*value) || *value < 0.0 || *value > 1.0) {
    throw std::invalid_argument(std::string(name) +
                                ": expected a finite share in [0, 1]");
  }
}

void validate_variant_share(double value, std::string_view name) {
  validate_variant_share(std::optional<double>(value), name);
}

std::unordered_set<std::string> top_activity_values(
    const EventLog& event_log, const TopActivitiesFilterOptions& options,
    bool* projection_needed) {
  std::unordered_map<std::string, std::size_t> counts;
  for (const auto& trace : event_log.traces) {
    for (const auto& event : trace.events) {
      const auto* value = frequency_attribute_value(event, options.attribute_key);
      if (value != nullptr) ++counts[*value];
    }
  }

  std::vector<std::pair<std::string, std::size_t>> ranked;
  ranked.reserve(counts.size());
  for (const auto& entry : counts) ranked.push_back(entry);
  std::sort(ranked.begin(), ranked.end(),
            [](const auto& left, const auto& right) {
              if (left.second != right.second) return left.second > right.second;
              return left.first < right.first;
            });

  const std::size_t limit = std::min(options.max_activities, ranked.size());
  std::unordered_set<std::string> allowed;
  allowed.reserve(limit);
  for (std::size_t i = 0; i < limit; ++i) allowed.insert(ranked[i].first);
  *projection_needed = limit < ranked.size();
  return allowed;
}

std::unordered_set<std::string> relative_attribute_values(
    const EventLog& event_log,
    const RelativeAttributeOccurrenceFilterOptions& options) {
  std::unordered_map<std::string, std::size_t> counts;
  for (const auto& trace : event_log.traces) {
    std::unordered_set<std::string> seen;
    if (options.keep_once_per_case) seen.reserve(trace.events.size());
    for (const auto& event : trace.events) {
      const auto* value = frequency_attribute_value(event, options.attribute_key);
      if (value == nullptr) continue;
      if (options.keep_once_per_case && !seen.insert(*value).second) continue;
      ++counts[*value];
    }
  }

  const double denominator = options.keep_once_per_case
                                 ? static_cast<double>(event_log.traces.size())
                                 : static_cast<double>(event_log.event_count());
  std::unordered_set<std::string> allowed;
  if (denominator == 0.0) return allowed;
  for (const auto& entry : counts) {
    if (static_cast<double>(entry.second) >=
        options.min_relative_stake * denominator) {
      allowed.insert(entry.first);
    }
  }
  return allowed;
}

std::unordered_set<std::string> threshold_attribute_values(
    const EventLog& event_log,
    const AttributeOccurrenceThresholdFilterOptions& options) {
  std::unordered_map<std::string, std::uint64_t> counts;
  for (const auto& trace : event_log.traces) {
    for (const auto& event : trace.events) {
      const auto* value = frequency_attribute_value(event, options.attribute_key);
      if (value != nullptr) ++counts[*value];
    }
  }
  std::unordered_set<std::string> allowed;
  for (const auto& entry : counts) {
    if (entry.second >= options.min_occurrences) allowed.insert(entry.first);
  }
  return allowed;
}

Trace project_frequency_attributes(
    const Trace& trace, std::string_view top_key,
    const std::unordered_set<std::string>* top_allowed,
    std::string_view relative_key,
    const std::unordered_set<std::string>* relative_allowed,
    std::string_view threshold_key,
    const std::unordered_set<std::string>* threshold_allowed) {
  Trace result;
  copy_trace_context(trace, result);
  for (const auto& event : trace.events) {
    if (top_allowed != nullptr) {
      const auto* value = frequency_attribute_value(event, top_key);
      if (value == nullptr || top_allowed->find(*value) == top_allowed->end())
        continue;
    }
    if (relative_allowed != nullptr) {
      const auto* value = frequency_attribute_value(event, relative_key);
      if (value == nullptr ||
          relative_allowed->find(*value) == relative_allowed->end())
        continue;
    }
    if (threshold_allowed != nullptr) {
      const auto* value = frequency_attribute_value(event, threshold_key);
      if (value == nullptr ||
          threshold_allowed->find(*value) == threshold_allowed->end())
        continue;
    }
    result.events.push_back(event);
  }
  return result;
}

void validate_numeric_attribute_options(
    const NumericAttributeFilterOptions& options) {
  if (options.attribute_key.empty()) {
    throw std::invalid_argument(
        "numeric attribute filter: an attribute key is required");
  }
  if (!options.min_value && !options.max_value) {
    throw std::invalid_argument(
        "numeric attribute filter: at least one bound is required");
  }
  if (options.min_value && !std::isfinite(*options.min_value)) {
    throw std::invalid_argument(
        "numeric attribute filter: minimum must be finite");
  }
  if (options.max_value && !std::isfinite(*options.max_value)) {
    throw std::invalid_argument(
        "numeric attribute filter: maximum must be finite");
  }
  if (options.max_value && options.min_value &&
      *options.min_value > *options.max_value) {
    throw std::invalid_argument(
        "numeric attribute filter: minimum must not exceed the maximum");
  }
}

bool number_in_range(const std::optional<double>& value,
                     const NumericAttributeFilterOptions& options) {
  if (!value) return false;
  if (options.min_value && *value < *options.min_value) return false;
  if (options.max_value && *value > *options.max_value) return false;
  return true;
}

bool numeric_attribute_in_range(const Event& event,
                                const NumericAttributeFilterOptions& options) {
  return number_in_range(numeric_attribute_value(event, options.attribute_key),
                         options);
}

bool numeric_attribute_event_survives(
    const Event& event, const NumericAttributeFilterOptions& options) {
  if (!numeric_attribute_value(event, options.attribute_key)) return false;
  return numeric_attribute_in_range(event, options) == options.positive;
}

bool numeric_trace_matches(const Trace& trace,
                           const NumericAttributeFilterOptions& options) {
  const bool found = std::any_of(
      trace.events.begin(), trace.events.end(), [&](const Event& event) {
        return numeric_attribute_in_range(event, options);
      });
  return found == options.positive;
}

// Round LM-C181: an XES file keeps a case's numbers (the amount asked for) on
// the case and not on its events. A filter of the log's cases by such a number
// reads it there, where none of the case's events has one of that name;
// filter_numeric_attribute itself reads events only, as the reference does.
bool numeric_case_matches(const Trace& trace,
                          const NumericAttributeFilterOptions& options) {
  const bool on_events = std::any_of(
      trace.events.begin(), trace.events.end(), [&](const Event& event) {
        return event.attribute(options.attribute_key) != nullptr;
      });
  if (on_events) return numeric_trace_matches(trace, options);
  return number_in_range(number_of(dataframe_cell::trace_value(
                             trace, options.attribute_key)),
                         options) == options.positive;
}

void validate_prefix_suffix_options(const PrefixSuffixFilterOptions& options) {
  if (options.activity.empty()) {
    throw std::invalid_argument(
        "prefix/suffix filter: an anchor activity is required");
  }
}

std::optional<Trace> cut_trace(const Trace& trace,
                               const PrefixSuffixFilterOptions& options,
                               bool prefix) {
  const auto find_anchor = [&]() -> std::optional<std::size_t> {
    if (options.occurrence == FilterAnchorOccurrence::first) {
      for (std::size_t i = 0; i < trace.events.size(); ++i) {
        if (trace.events[i].activity == options.activity) return i;
      }
    } else {
      for (std::size_t i = trace.events.size(); i-- > 0;) {
        if (trace.events[i].activity == options.activity) return i;
      }
    }
    return std::nullopt;
  };
  const auto anchor = find_anchor();
  if (!anchor) return std::nullopt;

  // As in pm4py's filter_prefixes/filter_suffixes, a strict cut leaves the
  // anchor event out and a non-strict cut keeps it.
  const std::size_t begin = prefix ? 0 : *anchor + (options.strict ? 1 : 0);
  const std::size_t end = prefix ? *anchor + (options.strict ? 0 : 1)
                                 : trace.events.size();
  if (begin >= end) return std::nullopt;
  Trace result;
  copy_trace_context(trace, result);
  result.events.insert(result.events.end(), trace.events.begin() + begin,
                       trace.events.begin() + end);
  return result;
}

}  // namespace

std::optional<TimeFilterMode> parse_time_filter_mode(std::string_view name) {
  if (name == "events") return TimeFilterMode::events;
  if (name == "traces_contained") return TimeFilterMode::traces_contained;
  if (name == "traces_intersecting") return TimeFilterMode::traces_intersecting;
  if (name == "traces_starting") return TimeFilterMode::traces_starting;
  if (name == "traces_completing") return TimeFilterMode::traces_completing;
  return std::nullopt;
}

std::optional<AttributeFilterMode> parse_attribute_filter_mode(
    std::string_view name) {
  if (name == "events") return AttributeFilterMode::events;
  if (name == "traces") return AttributeFilterMode::traces;
  return std::nullopt;
}

std::vector<ActivityPair> parse_activity_pairs(std::string_view text,
                                               bool literal_labels) {
  const auto trim = [](std::string_view value) {
    const auto begin = value.find_first_not_of(' ');
    if (begin == std::string_view::npos) return std::string_view{};
    const auto end = value.find_last_not_of(' ');
    return value.substr(begin, end - begin + 1);
  };
  // Literal labels: drop one padding space at the given end only.
  const auto pad_front = [](std::string_view value) {
    return !value.empty() && value.front() == ' ' ? value.substr(1) : value;
  };
  const auto pad_back = [](std::string_view value) {
    return !value.empty() && value.back() == ' ' ? value.substr(0, value.size() - 1) : value;
  };

  std::vector<ActivityPair> pairs;
  std::size_t start = 0;
  for (std::size_t i = 0; i <= text.size(); ++i) {
    if (i != text.size() && text[i] != ',') continue;
    const auto raw = text.substr(start, i - start);
    const bool after_comma = start > 0;
    start = i + 1;
    auto entry = literal_labels ? raw : trim(raw);
    if (literal_labels) {
      if (after_comma) entry = pad_front(entry);
      if (entry.empty()) continue;  // stray comma
    }
    if (entry.empty()) continue;  // stray comma or trailing whitespace
    const auto arrow = entry.find("->");
    if (arrow == std::string_view::npos) {
      throw std::invalid_argument(
          "succession filter: expected 'a -> b', got '" + std::string(entry) +
          "'");
    }
    const auto predecessor = literal_labels ? pad_back(entry.substr(0, arrow))
                                            : trim(entry.substr(0, arrow));
    const auto successor = literal_labels ? pad_front(entry.substr(arrow + 2))
                                          : trim(entry.substr(arrow + 2));
    if (predecessor.empty() || successor.empty()) {
      throw std::invalid_argument(
          "succession filter: an activity is missing in '" +
          std::string(entry) + "'");
    }
    pairs.push_back({std::string(predecessor), std::string(successor)});
  }
  return pairs;
}

std::vector<TracePattern> parse_trace_patterns(std::string_view text) {
  if (text.empty()) return {};
  const auto trim = [](std::string_view value) {
    const auto begin = value.find_first_not_of(" \t\r\n");
    if (begin == std::string_view::npos) return std::string_view{};
    const auto end = value.find_last_not_of(" \t\r\n");
    return value.substr(begin, end - begin + 1);
  };

  std::vector<TracePattern> patterns;
  std::size_t pattern_start = 0;
  for (std::size_t i = 0; i <= text.size(); ++i) {
    if (i != text.size() && text[i] != ';') continue;
    const auto pattern_text = trim(text.substr(pattern_start, i - pattern_start));
    if (pattern_text.empty())
      throw std::invalid_argument("trace_patterns: patterns must not be empty");
    TracePattern pattern;
    std::size_t activity_start = 0;
    for (std::size_t j = 0; j <= pattern_text.size(); ++j) {
      if (j != pattern_text.size() && pattern_text[j] != ',') continue;
      const auto token = trim(pattern_text.substr(activity_start,
                                                  j - activity_start));
      if (token.empty())
        throw std::invalid_argument(
            "trace_patterns: activities must not be empty");
      pattern.emplace_back(token);
      activity_start = j + 1;
    }
    patterns.push_back(std::move(pattern));
    pattern_start = i + 1;
  }
  return patterns;
}

std::vector<TracePattern> parse_admitted_variants(std::string_view text) {
  if (text.empty()) return {};
  const auto trim = [](std::string_view value) {
    const auto begin = value.find_first_not_of(" \t\r\n");
    if (begin == std::string_view::npos) return std::string_view{};
    const auto end = value.find_last_not_of(" \t\r\n");
    return value.substr(begin, end - begin + 1);
  };

  std::vector<TracePattern> variants;
  std::size_t variant_start = 0;
  for (std::size_t i = 0; i <= text.size(); ++i) {
    if (i != text.size() && text[i] != ';') continue;
    const auto variant_text = trim(text.substr(variant_start, i - variant_start));
    if (variant_text.empty())
      throw std::invalid_argument(
          "admitted_variants: variants must not be empty; use [] for the empty variant");
    if (variant_text == "[]") {
      variants.emplace_back();
    } else {
      TracePattern variant;
      std::size_t activity_start = 0;
      for (std::size_t j = 0; j <= variant_text.size(); ++j) {
        if (j != variant_text.size() && variant_text[j] != ',') continue;
        const auto token = trim(variant_text.substr(activity_start,
                                                    j - activity_start));
        if (token.empty())
          throw std::invalid_argument(
              "admitted_variants: activities must not be empty");
        variant.emplace_back(token);
        activity_start = j + 1;
      }
      variants.push_back(std::move(variant));
    }
    variant_start = i + 1;
  }
  return variants;
}

EventLog filter_trace_patterns(const EventLog& event_log,
                               const TracePatternFilterOptions& options) {
  if (options.patterns.empty()) return event_log;
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    const bool found = trace_matches_any_pattern(trace, options.patterns);
    if (found == options.positive) result.traces.push_back(trace);
  }
  return result;
}

EventLog filter_admitted_variants(
    const EventLog& event_log,
    const AdmittedVariantFilterOptions& options) {
  if (options.variants.empty()) return event_log;
  validate_admitted_variants(options.variants);
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    const bool found = trace_matches_admitted_variant(trace, options.variants);
    if (found == options.positive) result.traces.push_back(trace);
  }
  return result;
}

EventLog filter_case_performance(
    const EventLog& event_log, const CasePerformanceFilterOptions& options) {
  validate_case_performance_options(options);
  if (!options.min_duration_seconds && !options.max_duration_seconds)
    return event_log;
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    if (case_duration_matches(trace, options)) result.traces.push_back(trace);
  }
  return result;
}

EventLog filter_case_size(const EventLog& event_log,
                          const CaseSizeFilterOptions& options) {
  validate_case_size_options(options);
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    if (case_size_matches(trace, options)) result.traces.push_back(trace);
  }
  return result;
}

EventLog filter_case_size(const EventLog& event_log, std::size_t min_length,
                          std::optional<std::size_t> max_length) {
  return filter_case_size(
      event_log, CaseSizeFilterOptions{min_length, max_length});
}

EventLog filter_numeric_attribute(
    const EventLog& event_log,
    const NumericAttributeFilterOptions& options) {
  validate_numeric_attribute_options(options);
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    if (options.mode == AttributeFilterMode::traces) {
      if (numeric_trace_matches(trace, options) && !trace.events.empty())
        result.traces.push_back(trace);
      continue;
    }
    Trace projected;
    copy_trace_context(trace, projected);
    for (const auto& event : trace.events) {
      if (numeric_attribute_event_survives(event, options))
        projected.events.push_back(event);
    }
    if (!projected.events.empty()) result.traces.push_back(std::move(projected));
  }
  return result;
}

EventLog filter_top_activities(
    const EventLog& event_log, const TopActivitiesFilterOptions& options) {
  bool projection_needed = false;
  const auto allowed =
      top_activity_values(event_log, options, &projection_needed);
  if (!projection_needed) return event_log;

  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    auto projected = project_frequency_attributes(
        trace, options.attribute_key, &allowed, {}, nullptr, {}, nullptr);
    if (!projected.events.empty()) result.traces.push_back(std::move(projected));
  }
  return result;
}

EventLog filter_relative_attribute_occurrence(
    const EventLog& event_log,
    const RelativeAttributeOccurrenceFilterOptions& options) {
  validate_relative_attribute_occurrence_options(options);
  const auto allowed = relative_attribute_values(event_log, options);

  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    auto projected = project_frequency_attributes(
        trace, {}, nullptr, options.attribute_key, &allowed, {}, nullptr);
    if (!projected.events.empty()) result.traces.push_back(std::move(projected));
  }
  return result;
}

EventLog filter_attribute_occurrence_threshold(
    const EventLog& event_log,
    const AttributeOccurrenceThresholdFilterOptions& options) {
  const auto allowed = threshold_attribute_values(event_log, options);
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    auto projected = project_frequency_attributes(
        trace, {}, nullptr, {}, nullptr, options.attribute_key, &allowed);
    if (!projected.events.empty()) result.traces.push_back(std::move(projected));
  }
  return result;
}

EventLog filter_start_activities(const EventLog& event_log,
                                 const std::vector<std::string>& activities,
                                 bool positive) {
  if (!positive && activities.empty()) {
    throw std::invalid_argument(
        "start activity polarity requires at least one activity");
  }
  const auto allowed = to_set(activities);
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    if (trace.events.empty()) continue;
    const bool found = allowed.find(trace.events.front().activity) != allowed.end();
    if (found == positive) result.traces.push_back(trace);
  }
  return result;
}

EventLog filter_end_activities(const EventLog& event_log,
                               const std::vector<std::string>& activities,
                               bool positive) {
  if (!positive && activities.empty()) {
    throw std::invalid_argument(
        "end activity polarity requires at least one activity");
  }
  const auto allowed = to_set(activities);
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    if (trace.events.empty()) continue;
    const bool found = allowed.find(trace.events.back().activity) != allowed.end();
    if (found == positive) result.traces.push_back(trace);
  }
  return result;
}

EventLog filter_variants_top_k(const EventLog& event_log, std::size_t k) {
  LogFilterOptions options;
  options.top_variants = k;
  return filter_event_log(event_log, options);
}

EventLog filter_variants_by_coverage_percentage(
    const EventLog& event_log, double min_coverage_percentage) {
  validate_variant_share(min_coverage_percentage,
                         "variant minimum coverage");
  LogFilterOptions options;
  options.variant_min_coverage = min_coverage_percentage;
  return filter_event_log(event_log, options);
}

EventLog filter_variants_by_maximum_coverage_percentage(
    const EventLog& event_log, double max_coverage_percentage) {
  validate_variant_share(max_coverage_percentage,
                         "variant maximum coverage");
  LogFilterOptions options;
  options.variant_max_coverage = max_coverage_percentage;
  return filter_event_log(event_log, options);
}

EventLog filter_log_variants_percentage(const EventLog& event_log,
                                        double percentage) {
  validate_variant_share(percentage, "variant percentage");
  LogFilterOptions options;
  options.variant_percentage = percentage;
  return filter_event_log(event_log, options);
}

EventLog filter_prefix(const EventLog& event_log,
                       const PrefixSuffixFilterOptions& options) {
  validate_prefix_suffix_options(options);
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    const auto cut = cut_trace(trace, options, true);
    if (cut) result.traces.push_back(*cut);
  }
  return result;
}

EventLog filter_suffix(const EventLog& event_log,
                       const PrefixSuffixFilterOptions& options) {
  validate_prefix_suffix_options(options);
  EventLog result;
  copy_event_log_context(event_log, result);
  for (const auto& trace : event_log.traces) {
    const auto cut = cut_trace(trace, options, false);
    if (cut) result.traces.push_back(*cut);
  }
  return result;
}

EventLog filter_ncases(const EventLog& event_log, std::size_t max_cases) {
  EventLog result;
  copy_event_log_context(event_log, result);
  const auto count = std::min(max_cases, event_log.traces.size());
  result.traces.insert(result.traces.end(), event_log.traces.begin(),
                       event_log.traces.begin() + count);
  return result;
}

// Each event with a lifecycle transition is named "<activity>+<transition>"
// (the separator of pm4py's and ProM's classifiers); the typed activity cell
// becomes that text.
EventLog name_steps_with_lifecycle(EventLog log) {
  for (auto& trace : log.traces) {
    for (auto& event : trace.events) {
      if (event.lifecycle.empty() || event.activity.empty()) continue;
      Event source;
      source.activity_source_key = event.activity_source_key;
      source.activity_attribute = event.activity_attribute;
      set_event_activity_context(source, event.activity + "+" + event.lifecycle, event);
    }
  }
  return log;
}

// Round LM-C43: each event whose activity is a key of `names` takes its
// value, the typed activity cell becoming that text (as the status names
// above); one lookup per event, so names never chain.
EventLog rename_steps(EventLog log, const std::vector<std::pair<std::string, std::string>>& renames) {
  std::unordered_map<std::string, std::string> names;
  for (const auto& [from, to] : renames) {
    if (from.empty() || to.empty())
      throw std::invalid_argument("rename_activities: a step's old and new name must not be empty");
    if (!names.emplace(from, to).second)
      throw std::invalid_argument("rename_activities: \"" + from + "\" is named twice");
  }
  for (auto& trace : log.traces) {
    for (auto& event : trace.events) {
      const auto found = names.find(event.activity);
      if (found == names.end() || found->second == event.activity) continue;
      Event source;
      source.activity_source_key = event.activity_source_key;
      source.activity_attribute = event.activity_attribute;
      set_event_activity_context(source, found->second, event);
    }
  }
  return log;
}

// Round LM-C44: each event whose resource is a key of `renames` takes its
// value ("huber" and "Huber " both "Huber"), the typed resource cell becoming
// that text as a renamed step's does; one lookup per event, no chains.
EventLog rename_resources(EventLog log, const std::vector<std::pair<std::string, std::string>>& renames) {
  std::unordered_map<std::string, std::string> names;
  for (const auto& [from, to] : renames) {
    if (from.empty() || to.empty())
      throw std::invalid_argument("rename_resources: a resource's old and new name must not be empty");
    if (!names.emplace(from, to).second)
      throw std::invalid_argument("rename_resources: \"" + from + "\" is named twice");
  }
  for (auto& trace : log.traces) {
    for (auto& event : trace.events) {
      if (!event.has_resource() || event.resource_state == FirstClassAttributeState::kNull) continue;
      const auto found = names.find(event.resource);
      if (found == names.end() || found->second == event.resource) continue;
      event.resource = found->second;
      event.resource_state = FirstClassAttributeState::kPresent;
      if (!event.resource_attribute) continue;
      auto& selected = *event.resource_attribute;
      selected.value = event.resource;
      selected.is_null = false;
      selected.container = AttributeContainerKind::kScalar;
      selected.children.clear();
      selected.scalar_wrapper = false;
      selected.scalar_children_list = false;
      if (selected.kind != AttributeKind::kString && selected.kind != AttributeKind::kId)
        selected.kind = AttributeKind::kString;
      selected.typed_value = std::monostate{};
    }
  }
  return log;
}

// Round LM-C45: the text cells of other columns renamed the same way ("nord"
// and "Nord " in "Region" both "Nord"): the case attributes, a flat row's
// `case:` cells and the event cells under the column that hold the old text.
// Numbers, dates, lists, nulls and the case id, step, time, resource and
// lifecycle cells are left alone; one lookup per cell, no chains.
EventLog rename_values(EventLog log, const std::vector<LogFilterOptions::ValueRename>& renames) {
  std::unordered_map<std::string, std::unordered_map<std::string, std::string>> columns;
  for (const auto& rename : renames) {
    if (rename.key.empty())
      throw std::invalid_argument("rename_values: a column must be named");
    if (rename.from.empty() || rename.to.empty())
      throw std::invalid_argument("rename_values: a value's old and new text must not be empty");
    if (!columns[rename.key].emplace(rename.from, rename.to).second)
      throw std::invalid_argument("rename_values: \"" + rename.from + "\" in " + rename.key + " is named twice");
  }
  // The new text of a cell, or null when it keeps its own.
  const auto renamed = [&](const EventAttribute& cell) -> const std::string* {
    if (cell.is_null || cell.container != AttributeContainerKind::kScalar || !cell.children.empty() ||
        cell.first_class_role != FirstClassAttributeRole::kNone ||
        (cell.kind != AttributeKind::kString && cell.kind != AttributeKind::kId))
      return nullptr;
    const auto column = columns.find(cell.key.str());
    if (column == columns.end()) return nullptr;
    const auto found = column->second.find(cell.value);
    return found == column->second.end() || found->second == cell.value ? nullptr : &found->second;
  };
  const auto rename = [&](EventAttribute& cell) {
    const auto* to = renamed(cell);
    if (!to) return false;
    cell.value = *to;
    cell.scalar_wrapper = false;
    cell.scalar_children_list = false;
    cell.typed_value = std::monostate{};
    return true;
  };
  for (auto& trace : log.traces) {
    for (auto& cell : trace.attributes) {
      // The case id among the trace attributes keeps its text (the case column is not renamed here).
      if (cell.key.str() == "concept:name") continue;
      rename(cell);
    }
    for (auto& event : trace.events) {
      event.attributes.change_where([&](const EventAttribute& cell) { return renamed(cell) != nullptr; }, rename);
      // A flat row's own `case:` cells, shared between rows: copied only when one changes.
      if (event.case_row_attributes.empty()) continue;
      const auto& cells = event.case_row_attributes.cells();
      if (std::none_of(cells.begin(), cells.end(), [&](const EventAttribute& cell) { return renamed(cell) != nullptr; }))
        continue;
      std::vector<EventAttribute> copy = cells;
      for (auto& cell : copy) rename(cell);
      event.case_row_attributes = std::move(copy);
    }
  }
  return log;
}

namespace {

// `owned` is `input` when the caller gave the log up (or null): a trace that
// reaches the event projection whole, with no event projection active, is
// then moved instead of copied.
bool variant_pass_active(const LogFilterOptions& options) {
  return options.min_variant_frequency > 1 || options.top_variants.has_value() || options.variant_coverage > 0.0 ||
         options.variant_min_coverage.has_value() || options.variant_max_coverage.has_value() ||
         options.variant_percentage.has_value();
}

// Variants named by numbers (round MH). A variant is the text variant_key
// writes (each activity after a \x1f), held as its activities' numbers; when
// an activity holds a \x1f itself, two lists of activities can write the same
// text, and each variant is then the number of its whole text instead.
// Activities also carry their place in text order, so lists of them compare
// as the lists of texts do.
class VariantNumbers {
 public:
  explicit VariantNumbers(const std::vector<const Trace*>& traces) {
    for (const auto* trace : traces)
      for (const auto& event : trace->events) {
        const auto [it, fresh] = ids_.try_emplace(std::string_view(event.activity), static_cast<std::uint32_t>(names_.size()));
        if (fresh) {
          names_.push_back(it->first);
          if (it->first.find('\x1f') != std::string_view::npos) whole_texts_ = true;
        }
      }
    std::vector<std::uint32_t> order(names_.size());
    for (std::uint32_t i = 0; i < order.size(); ++i) order[i] = i;
    std::sort(order.begin(), order.end(), [&](std::uint32_t a, std::uint32_t b) { return names_[a] < names_[b]; });
    place_.resize(names_.size());
    for (std::uint32_t i = 0; i < order.size(); ++i) place_[order[i]] = i;
  }
  // The key of a list of activities, given one by one to `add`.
  template <typename Each>
  std::vector<std::uint32_t> key(const Each& each) {
    std::vector<std::uint32_t> key;
    if (!whole_texts_) {
      each([&](const std::string& activity) { key.push_back(ids_.at(activity)); });
      return key;
    }
    std::string text;
    each([&](const std::string& activity) {
      text.push_back('\x1f');
      text += activity;
    });
    const auto [it, fresh] = texts_.try_emplace(std::move(text), static_cast<std::uint32_t>(texts_.size()));
    key.push_back(it->second);
    return key;
  }
  // Whether `key` reads this alone, so that keys can be made on several threads.
  bool keys_are_steps() const { return !whole_texts_; }
  // The places in text order of a list of activities.
  template <typename Each>
  std::vector<std::uint32_t> places(const Each& each) const {
    std::vector<std::uint32_t> places;
    each([&](const std::string& activity) { places.push_back(place_[ids_.at(activity)]); });
    return places;
  }

 private:
  std::unordered_map<std::string_view, std::uint32_t> ids_;
  std::vector<std::string_view> names_;
  std::vector<std::uint32_t> place_;
  bool whole_texts_ = false;
  std::unordered_map<std::string, std::uint32_t> texts_;
};

struct VariantKeyHash {
  std::size_t operator()(const std::vector<std::uint32_t>& key) const noexcept {
    std::uint64_t hash = 1469598103934665603ULL ^ key.size();
    for (const auto value : key) {
      hash ^= value;
      hash *= 1099511628211ULL;
    }
    return static_cast<std::size_t>(hash ^ (hash >> 29));
  }
};

// Which of `traces` (the cases the first pass kept, in order) the variant
// filters keep: each variant must meet every one set (frequency, rank,
// membership in the cumulative-coverage prefix, its share). All kept when
// none is set.
// Round MH: each case's variant is worked out once and named by its number;
// the ranking compares numbers (it looked counts and activity lists up by
// the variant's whole text on every comparison: 0.9 of BPIC 2017's 1.8 s
// for its five most common variants). It reads the cases through pointers,
// so it can decide on a log's cases before any is copied.
std::vector<char> variant_pass_keeps(const std::vector<const Trace*>& traces,
                                     const std::shared_ptr<const DataFrameColumns>& dataframe_columns,
                                     const LogFilterOptions& options) {
  const bool by_frequency = options.min_variant_frequency > 1;
  const bool by_rank = options.top_variants.has_value();
  const bool by_coverage = options.variant_coverage > 0.0;
  const bool by_min_coverage = options.variant_min_coverage.has_value();
  const bool by_max_coverage = options.variant_max_coverage.has_value();
  const bool by_percentage = options.variant_percentage.has_value();
  if (!by_frequency && !by_rank && !by_coverage && !by_min_coverage &&
      !by_max_coverage && !by_percentage)
    return std::vector<char>(traces.size(), 1);

  // Count variants on the surviving traces, then decide which variants are
  // allowed.
  VariantNumbers numbers(traces);
  const auto events_of = [](const Trace& trace) {
    return [&trace](const auto& add) {
      for (const auto& event : trace.events) add(event.activity);
    };
  };
  std::unordered_map<std::vector<std::uint32_t>, std::size_t, VariantKeyHash> variant_ids;
  std::vector<std::uint64_t> counts;                    // by variant, first-seen order
  std::vector<const Trace*> first_case;                 // by variant
  std::vector<std::size_t> variant_of(traces.size());
  // Round MW: a part of the cases per thread (0.15 s of every filter of half a
  // million events).
  std::vector<std::vector<std::uint32_t>> keys(traces.size());
  const auto make_keys = [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end; ++t) keys[t] = numbers.key(events_of(*traces[t]));
  };
  if (numbers.keys_are_steps()) detail::in_parallel_parts(traces.size(), 4096, make_keys);
  else make_keys(0, traces.size());
  for (std::size_t t = 0; t < traces.size(); ++t) {
    const auto [it, fresh] = variant_ids.try_emplace(std::move(keys[t]), counts.size());
    if (fresh) {
      counts.push_back(0);
      first_case.push_back(traces[t]);
    }
    ++counts[it->second];
    variant_of[t] = it->second;
  }
  std::vector<std::size_t> order(counts.size());  // first-seen order
  for (std::size_t v = 0; v < order.size(); ++v) order[v] = v;

  if (by_rank || by_coverage || by_percentage) {
    // The reference ranks by (count, activity tuple) descending
    // (get_variants_sorted_by_count), so equal counts go to the
    // lexicographically greater variant; UTF-8 byte order is code-point order.
    std::vector<std::vector<std::uint32_t>> places(counts.size());
    for (std::size_t v = 0; v < places.size(); ++v) places[v] = numbers.places(events_of(*first_case[v]));
    std::sort(order.begin(), order.end(),
              [&](std::size_t a, std::size_t b) {
                if (counts[a] != counts[b]) return counts[a] > counts[b];
                return places[b] < places[a];
              });
  }

  // Coverage prefix: the most frequent variants until together they reach the
  // requested share of the surviving cases (so it always holds at least the
  // single most frequent variant).
  std::vector<char> covered(counts.size(), 0);
  if (by_coverage) {
    const double target =
        options.variant_coverage * static_cast<double>(traces.size());
    double cumulative = 0.0;
    for (const auto v : order) {
      covered[v] = 1;
      cumulative += static_cast<double>(counts[v]);
      if (cumulative >= target) break;
    }
  }

  std::vector<char> percentage_allowed(counts.size(), 0);
  if (by_percentage && !order.empty()) {
    const double target =
        *options.variant_percentage * static_cast<double>(traces.size());
    double cumulative = 0.0;
    std::size_t boundary = 0;
    for (std::size_t i = 0; i < order.size(); ++i) {
      cumulative += static_cast<double>(counts[order[i]]);
      boundary = i;
      if (cumulative >= target) break;
    }
    const auto boundary_count = counts[order[boundary]];
    for (std::size_t i = 0; i <= boundary; ++i)
      percentage_allowed[order[i]] = 1;
    for (std::size_t i = boundary + 1; i < order.size() &&
         counts[order[i]] == boundary_count; ++i) {
      percentage_allowed[order[i]] = 1;
    }
  }

  // pm4py's DataFrame filter_variants_top_k and the minimum/maximum coverage
  // filters count and rank variants over each case read as the frame's rows
  // from its first row on, as many as it has (a case whose rows are apart in
  // an XES upload reads other cases' rows), then keep the cases whose own
  // variant is among those chosen (round BH, observed black-box). The rows
  // are frame_rows' of the surviving cases: in case order, by input order
  // on an XES frame whose rows are out of it.
  const bool frame_ranks = dataframe_columns && (by_rank || by_min_coverage || by_max_coverage);
  std::unordered_set<std::vector<std::uint32_t>, VariantKeyHash> frame_allowed;
  if (frame_ranks) {
    struct Row {
      std::size_t trace;
      const Event* event;
    };
    std::vector<Row> rows;
    bool ordered = true;
    for (std::size_t t = 0; t < traces.size(); ++t)
      for (const auto& event : traces[t]->events) {
        if (!rows.empty() && event.input_order < rows.back().event->input_order) ordered = false;
        rows.push_back({t, &event});
      }
    if (!ordered && !dataframe_columns->csv_text)
      std::stable_sort(rows.begin(), rows.end(),
                       [](const Row& a, const Row& b) { return a.event->input_order < b.event->input_order; });
    constexpr std::size_t kNoRow = static_cast<std::size_t>(-1);
    std::vector<std::pair<std::size_t, std::size_t>> extent(traces.size(), {kNoRow, 0});  // first row, rows
    for (std::size_t i = 0; i < rows.size(); ++i) {
      auto& [first, count] = extent[rows[i].trace];
      if (first == kNoRow) first = i;
      ++count;
    }
    std::unordered_map<std::vector<std::uint32_t>, std::size_t, VariantKeyHash> frame_ids;
    std::vector<std::vector<std::uint32_t>> frame_keys, frame_places;
    std::vector<std::uint64_t> frame_counts;
    for (std::size_t t = 0; t < traces.size(); ++t) {
      const auto [first, count] = extent[t];
      if (first == kNoRow) continue;
      const auto rows_of = [&, first = first, count = count](const auto& add) {
        for (std::size_t i = first; i < first + count; ++i) add(rows[i].event->activity);
      };
      auto key = numbers.key(rows_of);
      const auto [it, fresh] = frame_ids.try_emplace(key, frame_counts.size());
      if (fresh) {
        frame_keys.push_back(std::move(key));
        frame_counts.push_back(0);
        frame_places.push_back(numbers.places(rows_of));
      }
      ++frame_counts[it->second];
    }
    std::vector<std::size_t> frame_order(frame_counts.size());
    for (std::size_t v = 0; v < frame_order.size(); ++v) frame_order[v] = v;
    std::sort(frame_order.begin(), frame_order.end(), [&](std::size_t a, std::size_t b) {
      if (frame_counts[a] != frame_counts[b]) return frame_counts[a] > frame_counts[b];
      return frame_places[b] < frame_places[a];
    });
    const double cases = static_cast<double>(traces.size());
    for (std::size_t i = 0; i < frame_order.size(); ++i) {
      if (by_rank && i >= *options.top_variants) break;
      const double share = cases == 0.0 ? 0.0 : static_cast<double>(frame_counts[frame_order[i]]) / cases;
      if (by_min_coverage && share < *options.variant_min_coverage) continue;
      if (by_max_coverage && share > *options.variant_max_coverage) continue;
      frame_allowed.insert(std::move(frame_keys[frame_order[i]]));
    }
  }

  std::vector<char> allowed(counts.size(), 0);
  const double denominator = static_cast<double>(traces.size());
  for (std::size_t i = 0; i < order.size(); ++i) {
    const auto v = order[i];
    if (frame_ranks) {
      if (counts[v] < options.min_variant_frequency) continue;
      if (by_coverage && !covered[v]) continue;
      if (by_percentage && !percentage_allowed[v]) continue;
      // A variant's key is that of its first case.
      if (frame_allowed.contains(numbers.key(events_of(*first_case[v])))) allowed[v] = 1;
      continue;
    }
    if (by_rank && i >= *options.top_variants) break;
    if (counts[v] < options.min_variant_frequency) continue;
    if (by_coverage && !covered[v]) continue;
    if (by_percentage && !percentage_allowed[v]) continue;
    const double share = denominator == 0.0
                             ? 0.0
                             : static_cast<double>(counts[v]) /
                                   denominator;
    if (by_min_coverage && share < *options.variant_min_coverage) continue;
    if (by_max_coverage && share > *options.variant_max_coverage) continue;
    allowed[v] = 1;
  }
  std::vector<char> keeps(traces.size(), 0);
  for (std::size_t t = 0; t < traces.size(); ++t) keeps[t] = allowed[variant_of[t]];
  return keeps;
}

EventLog with_own_columns(EventLog log, const std::vector<OwnColumn>& columns);
EventLog with_steps_meeting(EventLog log, const std::vector<std::vector<CaseCondition>>& groups);

EventLog filter_event_log_from(const EventLog& input, EventLog* owned, const LogFilterOptions& options) {
  std::optional<EventLog> sampled;
  if (options.sampling) sampled = sample_event_log(input, *options.sampling);
  if (options.activity_with_lifecycle)
    sampled = owned && !sampled ? name_steps_with_lifecycle(std::move(*owned))
                                : name_steps_with_lifecycle(sampled ? std::move(*sampled) : input);
  if (!options.rename_activities.empty())
    sampled = owned && !sampled ? rename_steps(std::move(*owned), options.rename_activities)
                                : rename_steps(sampled ? std::move(*sampled) : input, options.rename_activities);
  if (!options.rename_resources.empty())
    sampled = owned && !sampled ? rename_resources(std::move(*owned), options.rename_resources)
                                : rename_resources(sampled ? std::move(*sampled) : input, options.rename_resources);
  if (!options.rename_values.empty())
    sampled = owned && !sampled ? rename_values(std::move(*owned), options.rename_values)
                                : rename_values(sampled ? std::move(*sampled) : input, options.rename_values);
  if (!options.own_columns.empty())
    sampled = owned && !sampled ? with_own_columns(std::move(*owned), options.own_columns)
                                : with_own_columns(sampled ? std::move(*sampled) : input, options.own_columns);
  if (!options.step_conditions.empty())
    sampled = owned && !sampled ? with_steps_meeting(std::move(*owned), options.step_conditions)
                                : with_steps_meeting(sampled ? std::move(*sampled) : input, options.step_conditions);
  const EventLog& log = sampled ? *sampled : input;
  EventLog* const movable_log = sampled ? &*sampled : owned;
  const auto keep = to_set(options.keep_activities);
  const auto remove = to_set(options.remove_activities);
  const auto keep_res = to_set(options.keep_resources);
  const auto remove_res = to_set(options.remove_resources);
  const auto keep_life = to_set(options.keep_lifecycles);
  const auto remove_life = to_set(options.remove_lifecycles);
  const auto starts = to_set(options.start_activities);
  const auto ends = to_set(options.end_activities);

  const AttributeMatcher attribute{options.attribute_key,
                                   to_set(options.keep_attribute_values),
                                   to_set(options.remove_attribute_values),
                                   options.attribute_activity};
  if (!attribute.active() &&
      (!attribute.keep.empty() || !attribute.remove.empty())) {
    throw std::invalid_argument(
        "attribute filter: value lists require an attribute key");
  }
  if (!options.attribute_activity.empty() &&
      (!attribute.active() ||
       options.attribute_mode != AttributeFilterMode::traces)) {
    throw std::invalid_argument(
        "attribute filter: a step (attribute_activity) needs an attribute key "
        "and whole cases (attribute_mode traces)");
  }
  const auto keep_case_ids = to_set(options.keep_case_ids);
  const auto remove_case_ids = to_set(options.remove_case_ids);
  const auto keep_handovers = handover_keys(options.keep_handovers);
  const auto remove_handovers = handover_keys(options.remove_handovers);
  const auto conditions = condition_matchers(options.attribute_conditions);
  const auto case_conditions = case_condition_tests(options.case_conditions);
  validate_step_span(options.step_span);
  const AttributeMatcher* event_attribute =
      attribute.active() && options.attribute_mode == AttributeFilterMode::events
          ? &attribute
          : nullptr;
  // Event projections drop the traces they leave empty, as the reference's
  // projections do (`len(trace) > 0`); a trace that was empty on input is kept
  // when no projection is active, so case-size and variant filters see it.
  const bool event_projection_active =
      !keep.empty() || !remove.empty() || !keep_res.empty() ||
      !remove_res.empty() || !keep_life.empty() || !remove_life.empty() ||
      event_attribute != nullptr;

  if (options.numeric_attribute)
    validate_numeric_attribute_options(*options.numeric_attribute);
  validate_admitted_variants(options.admitted_variants);
  if (options.relative_attribute_occurrence)
    validate_relative_attribute_occurrence_options(
        *options.relative_attribute_occurrence);

  bool top_projection_needed = false;
  std::unordered_set<std::string> top_allowed;
  if (options.top_activities) {
    top_allowed = top_activity_values(log, *options.top_activities,
                                      &top_projection_needed);
  }
  std::unordered_set<std::string> relative_allowed;
  if (options.relative_attribute_occurrence) {
    relative_allowed = relative_attribute_values(
        log, *options.relative_attribute_occurrence);
  }
  std::unordered_set<std::string> threshold_allowed;
  if (options.attribute_occurrence_threshold) {
    threshold_allowed = threshold_attribute_values(
        log, *options.attribute_occurrence_threshold);
  }

  if (options.prefix_activity.empty() &&
      (!options.prefix_strict ||
       options.prefix_occurrence != FilterAnchorOccurrence::first)) {
    throw std::invalid_argument(
        "prefix filter: options require prefix_activity");
  }
  if (options.suffix_activity.empty() &&
      (!options.suffix_strict ||
       options.suffix_occurrence != FilterAnchorOccurrence::first)) {
    throw std::invalid_argument(
        "suffix filter: options require suffix_activity");
  }

  const AttributeMatcher case_attribute{
      options.case_attribute_key,
      to_set(options.keep_case_attribute_values),
      to_set(options.remove_case_attribute_values), {}};
  if (!case_attribute.active() &&
      (!case_attribute.keep.empty() || !case_attribute.remove.empty())) {
    throw std::invalid_argument(
        "case-attribute filter: value lists require an attribute key");
  }

  const bool by_between =
      !options.between_start.empty() || !options.between_end.empty();
  if (by_between &&
      (options.between_start.empty() || options.between_end.empty())) {
    throw std::invalid_argument(
        "between filter: both a start and an end activity are required");
  }

  if (options.variant_coverage < 0.0 || options.variant_coverage > 1.0) {
    throw std::invalid_argument(
        "variant coverage: expected a share in (0, 1]");
  }
  validate_variant_share(options.variant_min_coverage,
                         "variant minimum coverage");
  validate_variant_share(options.variant_max_coverage,
                         "variant maximum coverage");
  if (options.variant_min_coverage && options.variant_max_coverage &&
      *options.variant_min_coverage > *options.variant_max_coverage) {
    throw std::invalid_argument(
        "variant minimum coverage must not exceed the maximum");
  }
  if (!options.start_activities_positive && options.start_activities.empty()) {
    throw std::invalid_argument(
        "start activity polarity requires at least one activity");
  }
  if (!options.end_activities_positive && options.end_activities.empty()) {
    throw std::invalid_argument(
        "end activity polarity requires at least one activity");
  }

  const bool by_time = !options.time_from.empty() || !options.time_to.empty();
  const double time_from = parse_time_bound(
      options.time_from, -std::numeric_limits<double>::infinity());
  const double time_to = parse_time_bound(
      options.time_to, std::numeric_limits<double>::infinity());
  const CasePerformanceFilterOptions case_performance{
      options.min_case_duration_seconds, options.max_case_duration_seconds,
      options.case_duration_working_slots, options.case_duration_start_key,
      options.case_duration_start_day_first, options.case_duration_working_days_off};
  validate_case_performance_options(case_performance);
  const bool by_case_performance =
      case_performance.min_duration_seconds.has_value() ||
      case_performance.max_duration_seconds.has_value();

  if (options.max_length != 0 && options.min_length > options.max_length) {
    throw std::invalid_argument(
        "min_length must not exceed max_length");
  }

  if (!options.activity_split_activities.empty() &&
      options.activity_split_separator.empty()) {
    throw std::invalid_argument(
        "activity split: subcase separator must not be empty");
  }

  // Pass 1: constrain to the time range, then project activities and apply
  // per-trace structural filters.
  std::vector<Trace> kept;
  kept.reserve(log.traces.size());
  const auto accept_piece = [&](Trace piece) {
    const std::size_t length = piece.events.size();
    if (options.min_length != 0 && length < options.min_length) return;
    if (options.max_length != 0 && length > options.max_length) return;

    // Either polarity of an endpoint filter drops an empty trace, as the
    // reference's `if trace and ...` does.
    if (!starts.empty()) {
      if (piece.events.empty()) return;
      const bool found = starts.find(piece.events.front().activity) != starts.end();
      if (found != options.start_activities_positive) return;
    }
    if (!ends.empty()) {
      if (piece.events.empty()) return;
      const bool found = ends.find(piece.events.back().activity) != ends.end();
      if (found != options.end_activities_positive) return;
    }
    kept.push_back(std::move(piece));
  };
  const bool frame_between_input = xes_frame(log);
  EventLog between_input;
  between_input.dataframe_columns = log.dataframe_columns;
  for (std::size_t trace_index = 0; trace_index < log.traces.size(); ++trace_index) {
    const auto& trace = log.traces[trace_index];
    if (!keep_case_ids.empty() && !keep_case_ids.count(trace.case_id)) continue;
    if (!remove_case_ids.empty() && remove_case_ids.count(trace.case_id)) continue;
    if (case_attribute.active() && !case_attribute.keeps_case(trace)) {
      continue;
    }
    const Trace* source = &trace;
    // The trace `source` names when the filter may move from it.
    Trace* movable = movable_log ? &movable_log->traces[trace_index] : nullptr;
    Trace timed;  // only populated in events mode, which rewrites the trace
    if (by_time) {
      switch (options.time_mode) {
        case TimeFilterMode::events: {
          copy_trace_context(trace, timed);
          for (const auto& event : trace.events) {
            const auto instant = parse_timestamp(event.timestamp);
            if (instant && *instant >= time_from && *instant <= time_to) {
              timed.events.push_back(event);
            }
          }
          if (timed.events.empty()) continue;
          source = &timed;
          movable = &timed;
          break;
        }
        default:
          if (!trace_in_time_frame(trace, options.time_mode, time_from, time_to)) continue;
          break;
      }
    }

    if (by_case_performance &&
        !case_duration_matches(trace, case_performance)) {
      continue;
    }

    Trace numeric_projected;
    if (options.numeric_attribute) {
      const auto& numeric = *options.numeric_attribute;
      if (numeric.mode == AttributeFilterMode::traces) {
        if (!numeric_case_matches(*source, numeric)) continue;
      } else {
        copy_trace_context(*source, numeric_projected);
        for (const auto& event : source->events) {
          if (numeric_attribute_event_survives(event, numeric))
            numeric_projected.events.push_back(event);
        }
        if (numeric_projected.events.empty()) continue;
        source = &numeric_projected;
        movable = &numeric_projected;
      }
    }

    Trace frequency_projected;
    const auto* top_filter =
        options.top_activities && top_projection_needed ? &top_allowed : nullptr;
    const auto* relative_filter = options.relative_attribute_occurrence
                                      ? &relative_allowed
                                      : nullptr;
    const auto* threshold_filter = options.attribute_occurrence_threshold
                                       ? &threshold_allowed
                                       : nullptr;
    if (top_filter != nullptr || relative_filter != nullptr ||
        threshold_filter != nullptr) {
      frequency_projected = project_frequency_attributes(
          *source,
          options.top_activities ? options.top_activities->attribute_key : "",
          top_filter,
          options.relative_attribute_occurrence
              ? options.relative_attribute_occurrence->attribute_key
              : "",
          relative_filter,
          options.attribute_occurrence_threshold
              ? options.attribute_occurrence_threshold->attribute_key
              : "",
          threshold_filter);
      if (frequency_projected.events.empty()) continue;
      source = &frequency_projected;
      movable = &frequency_projected;
    }

    // Read before `trace` may be moved from below.
    const bool trace_had_events = !trace.events.empty();
    // Without an event projection project_events copies the trace whole.
    Trace projected = movable && !event_projection_active
                          ? std::move(*movable)
                          : project_events(*source, keep, remove, keep_res,
                                           remove_res, keep_life, remove_life,
                                           event_attribute);
    if (projected.events.empty() && options.admitted_variants.empty() &&
        (event_projection_active || trace_had_events))
      continue;

    if (!options.admitted_variants.empty()) {
      const bool found = trace_matches_admitted_variant(
          projected, options.admitted_variants);
      if (found != options.admitted_variants_positive) continue;
    }

    if (!options.trace_patterns.empty()) {
      const bool found = trace_matches_any_pattern(projected,
                                                   options.trace_patterns);
      if (found != options.trace_pattern_positive) continue;
    }

    if (attribute.active() &&
        options.attribute_mode == AttributeFilterMode::traces &&
        !attribute.keeps_trace(projected)) {
      continue;
    }
    if (!meets_conditions(projected, conditions)) continue;
    if (!meets_step_span(projected, options.step_span)) continue;
    if (!meets_case_conditions(case_conditions, projected)) continue;

    if (!options.rework_activity.empty()) {
      std::uint64_t occurrences = 0;
      for (const auto& event : projected.events) {
        if (event.activity == options.rework_activity) ++occurrences;
      }
      if (occurrences < options.rework_min_occurrences) continue;
    }

    if (!options.keep_directly_follows.empty() &&
        !has_directly_follows(projected, options.keep_directly_follows)) {
      continue;
    }
    if (!options.remove_directly_follows.empty() &&
        has_directly_follows(projected, options.remove_directly_follows)) {
      continue;
    }
    if (!options.keep_eventually_follows.empty() &&
        !has_eventually_follows(projected, options.keep_eventually_follows)) {
      continue;
    }
    if (!options.remove_eventually_follows.empty() &&
        has_eventually_follows(projected, options.remove_eventually_follows)) {
      continue;
    }
    if (!keep_handovers.empty() && !has_handover(projected, keep_handovers)) continue;
    if (!remove_handovers.empty() && has_handover(projected, remove_handovers)) continue;

    // Prefix/suffix cuts anchor on the first occurrence; a case without the
    // anchor is dropped rather than passed through whole.
    if (!options.prefix_activity.empty()) {
      const auto cut = cut_trace(
          projected,
          PrefixSuffixFilterOptions{options.prefix_activity,
                                     options.prefix_strict,
                                     options.prefix_occurrence},
          true);
      if (!cut) continue;
      projected = *cut;
    }
    if (!options.suffix_activity.empty()) {
      const auto cut = cut_trace(
          projected,
          PrefixSuffixFilterOptions{options.suffix_activity,
                                     options.suffix_strict,
                                     options.suffix_occurrence},
          false);
      if (!cut) continue;
      projected = *cut;
    }

    // An XES upload's between stretches depend on the other cases' rows
    // (frame_between), so they are cut once every case is projected.
    if (by_between && frame_between_input) {
      between_input.traces.push_back(std::move(projected));
      continue;
    }
    std::vector<Trace> pieces;
    if (by_between) {
      pieces = extract_between(projected, options.between_start,
                               options.between_end);
    } else {
      pieces.push_back(std::move(projected));
    }
    for (auto& piece : pieces) accept_piece(std::move(piece));
  }
  if (by_between && frame_between_input) {
    auto pieces = frame_between(between_input, options.between_start, options.between_end);
    if (!pieces) {
      pieces.emplace();
      for (const auto& trace : between_input.traces)
        for (auto& piece : extract_between(trace, options.between_start, options.between_end))
          pieces->push_back(std::move(piece));
    }
    for (auto& piece : *pieces) accept_piece(std::move(piece));
  }

  if (!options.activity_split_activities.empty()) {
    ActivitySplitOptions split_options;
    split_options.activities = options.activity_split_activities;
    split_options.subcase_separator = options.activity_split_separator;
    split_options.cut_mode = options.activity_split_cut_mode;
    EventLog split_log;
    split_log.traces = std::move(kept);
    copy_event_log_context(log, split_log);
    auto frame_split = xes_frame(log) ? frame_activity_split(split_log, split_options) : std::nullopt;
    if (frame_split) {
      kept = std::move(*frame_split);
    } else {
      split_log = split_activity(split_log, split_options);
      kept = std::move(split_log.traces);
    }
  }

  if (options.attribute_value_repetition) {
    EventLog repetition_log;
    repetition_log.traces = std::move(kept);
    copy_event_log_context(log, repetition_log);
    repetition_log = filter_attribute_value_repetition(
        repetition_log, *options.attribute_value_repetition);
    kept = std::move(repetition_log.traces);
  }

  if (options.consecutive_activity_grouping) {
    EventLog grouped;
    grouped.traces = std::move(kept);
    copy_event_log_context(log, grouped);
    // pm4py's DataFrame grouping merges adjacent rows: on an XES upload a
    // case's equal activities with another case's row between them stay apart.
    grouped = xes_frame(log)
                  ? group_consecutive_frame_rows(grouped, *options.consecutive_activity_grouping)
                  : group_consecutive_activities(grouped, *options.consecutive_activity_grouping);
    kept = std::move(grouped.traces);
  }
  if (options.timestamp_case_grouping) {
    EventLog grouped;
    grouped.traces = std::move(kept);
    copy_event_log_context(log, grouped);
    grouped = group_same_timestamp_events(grouped,
                                          *options.timestamp_case_grouping);
    kept = std::move(grouped.traces);
  }

  const bool by_frequency = options.min_variant_frequency > 1;
  const bool by_rank = options.top_variants.has_value();
  const bool by_coverage = options.variant_coverage > 0.0;
  const bool by_min_coverage = options.variant_min_coverage.has_value();
  const bool by_max_coverage = options.variant_max_coverage.has_value();
  const bool by_percentage = options.variant_percentage.has_value();
  if (!by_frequency && !by_rank && !by_coverage && !by_min_coverage &&
      !by_max_coverage && !by_percentage) {
    EventLog result;
    result.traces = std::move(kept);
    copy_event_log_context(log, result);
    if (options.max_cases && result.traces.size() > *options.max_cases)
      result.traces.resize(*options.max_cases);
    return result;
  }

  // Pass 2: the variant filters, on the surviving traces.
  std::vector<const Trace*> surviving(kept.size());
  for (std::size_t t = 0; t < kept.size(); ++t) surviving[t] = &kept[t];
  const auto keeps = variant_pass_keeps(surviving, log.dataframe_columns, options);
  EventLog result;
  copy_event_log_context(log, result);
  for (std::size_t t = 0; t < kept.size(); ++t)
    if (keeps[t]) result.traces.push_back(std::move(kept[t]));
  if (options.max_cases && result.traces.size() > *options.max_cases)
    result.traces.resize(*options.max_cases);
  return result;
}

}  // namespace

EventLog filter_event_log(const EventLog& input, const LogFilterOptions& options) {
  return filter_event_log_from(input, nullptr, options);
}

EventLog filter_event_log(EventLog&& input, const LogFilterOptions& options) {
  return filter_event_log_from(input, &input, options);
}

namespace {

// Whether any event of the log has the column `key` as its own (or the key
// names the case id, which every row carries).
bool column_on_events(const EventLog& log, std::string_view key) {
  return std::any_of(log.traces.begin(), log.traces.end(), [&](const Trace& trace) {
    return std::any_of(trace.events.begin(), trace.events.end(), [&](const Event& event) {
      return event.attribute(key) != nullptr || dataframe_cell::row_value(trace, event, key) != nullptr;
    });
  });
}

// Whether any case of the log has the column `key`, on the case itself or in
// a `case:` column of its rows.
bool column_on_cases(const EventLog& log, std::string_view key) {
  return std::any_of(log.traces.begin(), log.traces.end(), [&](const Trace& trace) {
    return dataframe_cell::trace_value(trace, key) != nullptr || dataframe_cell::has_case_rows(trace, key);
  });
}

// The column a value filter on `key` finds in the log (see with_columns_found).
std::string column_found(const EventLog& log, const std::string& key) {
  constexpr std::string_view prefix = "case:";
  if (key.empty()) return key;
  if (key.starts_with(prefix)) {
    const auto own = key.substr(prefix.size());
    return !own.empty() && !column_on_cases(log, key) && column_on_events(log, own) ? own : key;
  }
  return !column_on_events(log, key) && column_on_cases(log, key) ? std::string(prefix) + key : key;
}

}  // namespace

namespace {

// The last value a case has in a column, on `step` alone when given.
const std::string* last_filled(const Trace& trace, const std::string& key, const std::string& step) {
  for (auto event = trace.events.rbegin(); event != trace.events.rend(); ++event) {
    if (!step.empty() && event->activity != step) continue;
    const auto* cell = dataframe_cell::row_value(trace, *event, key);
    if (cell != nullptr && !trimmed(*cell).empty()) return cell;
  }
  return nullptr;
}

// The values of a column on a step; without one the last value of the case.
std::vector<const std::string*> values_on(const Trace& trace, const std::string& key, const std::string& step) {
  std::vector<const std::string*> values;
  if (step.empty()) {
    if (const auto* last = last_filled(trace, key, step)) values.push_back(last);
    return values;
  }
  for (const auto& event : trace.events) {
    if (event.activity != step) continue;
    const auto* cell = dataframe_cell::row_value(trace, event, key);
    if (cell != nullptr && !trimmed(*cell).empty()) values.push_back(cell);
  }
  return values;
}

bool same_value(const std::string& a, const std::string& b) {
  if (trimmed(a) == trimmed(b)) return true;
  const auto first = number_of(&a), second = number_of(&b);
  return first && second && *first == *second;
}

// Round LM-C239: where a step stands among the steps of its case, for a column
// of steps (see OwnColumn::each_step).
struct StepsBeside {
  const Event* before = nullptr;
  const Event* after = nullptr;
  const Event* opening = nullptr;
  const Event* closing = nullptr;
  std::size_t turn = 0;   // the how-manieth time it is done
  std::size_t place = 0;  // the how-manieth step of the case it is
  // Round LM-C348: the place of the case in its log, for what looks at the other cases.
  std::optional<std::size_t> in_log;
};

bool of_steps_beside(const CaseMoment& moment) {
  using Kind = CaseMoment::Kind;
  return moment.kind == Kind::before || moment.kind == Kind::after || moment.kind == Kind::opening ||
         moment.kind == Kind::closing;
}

// The event a moment is the time of; none for a column's date or a given one.
const Event* event_of_moment(const Trace& trace, const CaseMoment& moment, const StepsBeside& beside = {}) {
  if (moment.kind == CaseMoment::Kind::before) return beside.before;
  if (moment.kind == CaseMoment::Kind::after) return beside.after;
  if (moment.kind == CaseMoment::Kind::opening) return beside.opening;
  if (moment.kind == CaseMoment::Kind::closing) return beside.closing;
  if (trace.events.empty()) return nullptr;
  if (moment.kind == CaseMoment::Kind::start) return &trace.events.front();
  if (moment.kind == CaseMoment::Kind::end) return &trace.events.back();
  if (moment.kind != CaseMoment::Kind::step) return nullptr;
  const Event* last = nullptr;
  double last_at = 0.0;
  for (const auto& event : trace.events) {
    if (event.activity != moment.name) continue;
    const auto at = parse_timestamp_exact(event.timestamp);
    if (!at) continue;
    const auto instant = clock_point(*at).instant;
    if (last && instant < last_at) continue;
    last = &event;
    last_at = instant;
  }
  return last;
}

// `own`: the moment's event; `beside`: that of the moment it is held against.
std::optional<WrittenMoment> moment_of(const Trace& trace, const CaseMoment& moment, const Event* own,
                                       const Event* beside, const std::optional<WrittenMoment>& given) {
  if (moment.kind == CaseMoment::Kind::date) return given;
  if (moment.kind == CaseMoment::Kind::column) {
    if (beside) {
      const auto* cell = dataframe_cell::row_value(trace, *beside, moment.name);
      if (cell != nullptr)
        if (const auto read = written_moment(*cell, moment.day_first)) return read;
    }
    const auto* cell = last_filled(trace, moment.name, {});
    return cell ? written_moment(*cell, moment.day_first) : std::nullopt;
  }
  if (!own) return std::nullopt;
  const auto at = parse_timestamp_exact(own->timestamp);
  if (!at) return std::nullopt;
  const auto point = clock_point(*at);
  return WrittenMoment{point.wall, point.wall, point.instant};
}

// The seconds from one moment to another, less than 0 where it comes first;
// none for a case, or a step, that lacks either.
std::optional<double> seconds_from(const Trace& trace, const CaseMoment& from, const CaseMoment& to,
                                   const std::optional<WrittenMoment>& given, const StepsBeside& beside) {
  const auto* at_from = event_of_moment(trace, from, beside);
  const auto* at_to = event_of_moment(trace, to, beside);
  // A column's date is read where the other moment is, but for a step beside
  // the one looked at: the date is the step's own.
  const auto first = moment_of(trace, from, at_from, of_steps_beside(to) ? nullptr : at_to, given);
  if (!first) return std::nullopt;
  const auto second = moment_of(trace, to, at_to, of_steps_beside(from) ? nullptr : at_from, given);
  if (!second) return std::nullopt;
  return seconds_after(*second, *first);
}

// What is asked of a step with those beside it; of a case without them.
using StepTest = std::function<bool(const Trace&, const StepsBeside&)>;
using StepNumber = std::function<std::optional<double>(const Trace&, const StepsBeside&)>;
using StepCell = std::function<std::optional<EventAttribute>(const Trace&, const StepsBeside&)>;
StepTest step_condition_test(const CaseCondition& condition);

// Where every step of a case stands among the others, by their place in the
// log. The start and the completion of a step are the same one.
struct StepOrder {
  static constexpr std::size_t kNone = static_cast<std::size_t>(-1);
  // `last`: the event the step ends with.
  struct Place {
    std::size_t before = kNone, after = kNone, turn = 1, place = 1, last = kNone;
  };
  std::vector<Place> places;  // one per event

  explicit StepOrder(const Trace& trace) : places(trace.events.size()) {
    const auto count = trace.events.size();
    enum class Mark { start, complete, other };
    std::vector<Mark> marks(count, Mark::complete);
    bool starts = false, completes = false;
    for (std::size_t e = 0; e < count; ++e) {
      if (trace.events[e].lifecycle.empty()) continue;
      const auto lifecycle = lower_text(trace.events[e].lifecycle);
      marks[e] = lifecycle == "start" ? Mark::start : lifecycle == "complete" ? Mark::complete : Mark::other;
      starts = starts || marks[e] == Mark::start;
      completes = completes || marks[e] == Mark::complete;
    }
    std::unordered_map<std::string_view, std::size_t> turns;
    if (!starts || !completes) {
      for (std::size_t e = 0; e < count; ++e)
        places[e] = {e ? e - 1 : kNone, e + 1 < count ? e + 1 : kNone, ++turns[trace.events[e].activity], e + 1, e};
      return;
    }
    // The event each step begins and ends with; where neither is told (it was
    // assigned, or paused) the step is the one under way.
    struct Span {
      std::size_t begin, end, before, turn;
      bool started;
    };
    std::vector<Span> steps;
    std::vector<std::size_t> step_of(count);
    std::unordered_map<std::string_view, std::deque<std::size_t>> open;
    std::size_t completed = kNone;
    for (std::size_t e = 0; e < count; ++e) {
      const std::string_view activity = trace.events[e].activity;
      auto& under_way = open[activity];
      // One that was only assigned begins with its start.
      const auto own = marks[e] != Mark::start ? under_way.begin() : std::find_if(under_way.begin(), under_way.end(), [&](std::size_t step) { return !steps[step].started; });
      if (own == under_way.end()) {
        steps.push_back({e, e, completed, ++turns[activity], marks[e] == Mark::start});
        if (marks[e] != Mark::complete) under_way.push_back(steps.size() - 1);
        step_of[e] = steps.size() - 1;
      } else {
        step_of[e] = *own;
        steps[step_of[e]].end = e;
        steps[step_of[e]].started = steps[step_of[e]].started || marks[e] == Mark::start;
        if (marks[e] == Mark::complete) under_way.pop_front();
      }
      if (marks[e] == Mark::complete) completed = e;
    }
    std::vector<std::size_t> next(count + 1, kNone);  // the first event from here on that a step begins with
    for (std::size_t e = count; e-- > 0;) next[e] = steps[step_of[e]].begin == e ? e : next[e + 1];
    for (std::size_t e = 0; e < count; ++e) {
      const auto& step = steps[step_of[e]];
      places[e] = {step.before, next[step.end + 1], step.turn, step_of[e] + 1, step.end};
    }
  }

  // Those beside the step at `at`, which stands in `alone` for now.
  StepsBeside beside(const std::vector<Event>& events, const Event& alone, std::size_t at) const {
    const auto event = [&](std::size_t e) { return e == kNone ? nullptr : e == at ? &alone : &events[e]; };
    const auto& own = places[at];
    return {event(own.before), event(own.after), event(0), event(events.size() - 1), own.turn, own.place};
  }
};

// The numbers a column has at a case's steps (`step` alone when named), in
// their order. A step recorded with its start and its completion has its
// number once, the last it says.
std::vector<double> step_numbers(const Trace& trace, const std::string& step, const std::string& key) {
  const auto& events = trace.events;
  const bool started = std::any_of(events.begin(), events.end(), [](const Event& event) { return lower_text(event.lifecycle) == "start"; });
  const std::optional<StepOrder> order = started ? std::optional<StepOrder>(trace) : std::nullopt;
  std::vector<std::optional<double>> found(events.size());
  for (std::size_t e = 0; e < events.size(); ++e) {
    if (!step.empty() && events[e].activity != step) continue;
    const auto* cell = dataframe_cell::row_value(trace, events[e], key);
    if (const auto value = cell ? number_of(cell) : std::nullopt) found[order ? order->places[e].last : e] = value;
  }
  std::vector<double> numbers;
  numbers.reserve(found.size());
  for (const auto& number : found)
    if (number) numbers.push_back(*number);
  return numbers;
}

// Whether the dates of a column are written day first ("31/12/2024"): some
// first number is past 12. A column of other dates is not read to its end.
bool column_day_first(const EventLog& log, const std::string& key) {
  constexpr std::size_t kLooked = 2000;
  std::size_t filled = 0, slashed = 0;
  for (const auto& trace : log.traces) {
    const auto* cell = last_filled(trace, key, {});
    if (!cell) continue;
    const auto text = trimmed(*cell);
    std::size_t at = 0;
    int first = 0, second = 0;
    if (read_digits(text, at, 1, 2, first) && at < text.size() && (text[at] == '/' || text[at] == '-') &&
        read_digits(text, ++at, 1, 2, second)) {
      if (first > 12) return true;
      if (second > 12) return false;
      ++slashed;
    }
    if (++filled >= kLooked && slashed == 0) return false;
  }
  return false;
}

}  // namespace

LogFilterOptions with_columns_found(const EventLog& log, LogFilterOptions options) {
  // Round LM-C235: the reader's own columns are on the cases by the time a
  // filter, or a later one of them, asks about them.
  // Round LM-C238: `on_steps` holds those that every step has for itself.
  std::unordered_set<std::string> own, on_steps;
  const auto bare = [](std::string_view key) {
    constexpr std::string_view prefix = "case:";
    if (key.starts_with(prefix)) key.remove_prefix(prefix.size());
    return std::string(key);
  };
  const auto is_own = [&](std::string_view key) { return own.contains(bare(key)); };
  const auto is_on_steps = [&](std::string_view key) { return on_steps.contains(bare(key)); };
  const auto found_in = [&](const std::string& key) {
    if (is_on_steps(key)) return bare(key);
    if (!is_own(key)) return column_found(log, key);
    return key.starts_with("case:") ? key : "case:" + key;
  };
  const auto find_moment = [&](CaseMoment& moment) {
    if (moment.kind != CaseMoment::Kind::column) return;
    moment.name = found_in(moment.name);
    moment.day_first = moment.day_first || (!is_own(moment.name) && column_day_first(log, moment.name));
  };
  const auto find_columns = [&](std::vector<std::vector<CaseCondition>>& groups) {
    for (auto& group : groups)
      for (auto& condition : group) {
        if (condition.kind != CaseCondition::Kind::duration && condition.kind != CaseCondition::Kind::phase)
          condition.key = found_in(condition.key);
        condition.other_key = found_in(condition.other_key);
        if (condition.kind != CaseCondition::Kind::gap) continue;
        find_moment(condition.moment);
        find_moment(condition.against);
      }
  };
  for (auto& column : options.own_columns) {
    column.key = found_in(column.key);
    column.among = found_in(column.among);
    for (auto& rule : column.rules) find_columns(rule.when);
    for (auto& term : column.terms) {
      if (term.kind != OwnColumn::Term::Kind::time) term.key = found_in(term.key);
      find_moment(term.from);
      find_moment(term.to);
    }
    own.insert(column.name);
    if (column.each_step) on_steps.insert(column.name);
  }
  options.attribute_key = found_in(options.attribute_key);
  for (auto& condition : options.attribute_conditions) condition.key = found_in(condition.key);
  find_columns(options.case_conditions);
  find_columns(options.step_conditions);
  const bool step_column = is_on_steps(options.case_attribute_key);
  if (!options.case_attribute_key.empty() && (step_column || !is_own(options.case_attribute_key)) &&
      (!options.keep_case_attribute_values.empty() || !options.remove_case_attribute_values.empty()) &&
      (step_column || !column_on_cases(log, options.case_attribute_key))) {
    const std::string name = bare(options.case_attribute_key);
    if (!name.empty() && (step_column || column_on_events(log, name))) {
      options.attribute_conditions.push_back(AttributeCondition{
          name, std::move(options.keep_case_attribute_values), std::move(options.remove_case_attribute_values), {}});
      options.case_attribute_key.clear();
      options.keep_case_attribute_values.clear();
      options.remove_case_attribute_values.clear();
    }
  }
  if (options.numeric_attribute) {
    auto& numeric = *options.numeric_attribute;
    const auto found = found_in(numeric.attribute_key);
    if (is_on_steps(found)) {
      numeric.attribute_key = found;
    } else if (is_own(found)) {
      numeric.attribute_key = found;
      numeric.mode = AttributeFilterMode::traces;
    } else if (!found.starts_with("case:")) {
      numeric.attribute_key = found;
    } else if (std::none_of(log.traces.begin(), log.traces.end(), [&](const Trace& trace) {
                 return std::any_of(trace.events.begin(), trace.events.end(),
                                    [&](const Event& event) { return event.attribute(found) != nullptr; });
               })) {
      // A number of the case is every event's: the events in the range are the cases in it.
      numeric.mode = AttributeFilterMode::traces;
    }
  }
  return options;
}

namespace {

// Round LM-C237: a case's stay in the phase of a CaseCondition: how often it
// came to it, how long it was in it, and whether it is in it at its last step.
struct PhaseStay {
  std::size_t visits = 0;
  double seconds = 0.0;
  bool last = false;
};

// As the app's Timing counts phases: a step is in the case from its start
// (`key`, or a start event of its own) to its end, a phase lasts from its
// first step until the first of another phase, and a step of neither leaves
// the case where it is. A phase entered while the one before still has work
// going on begins then.
PhaseStay phase_stay(const Trace& trace, const CaseCondition& condition,
                     const std::unordered_set<std::string>& own,
                     const std::unordered_set<std::string>& elsewhere) {
  struct Step {
    int phase;  // 1 the one asked about, 2 another, 0 neither
    ClockPoint start, end;
  };
  std::vector<Step> steps;
  steps.reserve(trace.events.size());
  bool starts = false, completes = false;
  for (const auto& event : trace.events) {
    if (event.lifecycle.empty()) continue;
    const auto lifecycle = lower_text(event.lifecycle);
    starts = starts || lifecycle == "start";
    completes = completes || lifecycle == "complete";
  }
  // Where a step is recorded with its start and its completion the two are one.
  const bool paired = starts && completes && condition.key.empty();
  std::unordered_map<std::string_view, std::deque<ClockPoint>> open;
  for (const auto& event : trace.events) {
    const auto at = parse_timestamp_exact(event.timestamp);
    if (!at) continue;
    const ClockPoint end = clock_point(*at);
    ClockPoint start = end;
    if (paired) {
      const auto lifecycle = event.lifecycle.empty() ? std::string("complete") : lower_text(event.lifecycle);
      if (lifecycle == "start") {
        open[event.activity].push_back(end);
        continue;
      }
      if (lifecycle != "complete") continue;
      if (auto& begun = open[event.activity]; !begun.empty()) {
        if (begun.front().instant <= end.instant) start = begun.front();
        begun.pop_front();
      }
    } else if (!condition.key.empty()) {
      if (const auto* cell = event.attribute(condition.key); cell != nullptr && !cell->empty())
        if (const auto begun = step_start_point(*cell, condition.start_day_first, *at);
            begun && begun->instant <= end.instant)
          start = *begun;
    }
    const std::string activity(event.activity);
    steps.push_back({own.count(activity) ? 1 : elsewhere.count(activity) ? 2 : 0, start, end});
  }
  std::stable_sort(steps.begin(), steps.end(), [](const Step& a, const Step& b) {
    return a.end.instant != b.end.instant ? a.end.instant < b.end.instant : a.start.instant < b.start.instant;
  });
  PhaseStay stay;
  if (steps.empty()) return stay;
  const auto took = [&](const ClockPoint& from, const ClockPoint& to) {
    if (!(to.instant > from.instant)) return 0.0;
    return condition.working_slots.empty()
        ? to.instant - from.instant
        : working_seconds_between_points(from, to, condition.working_slots, condition.working_days_off);
  };
  int now = 0;
  ClockPoint since = steps.front().start;
  for (const auto& step : steps) {
    if (step.phase == 0 || step.phase == now) continue;
    const ClockPoint turn = step.start.instant > since.instant ? step.start : since;
    if (now == 1) stay.seconds += took(since, turn);
    if (step.phase == 1) ++stay.visits;
    now = step.phase;
    since = turn;
  }
  stay.last = now == 1;
  if (stay.last) stay.seconds += took(since, steps.back().end);
  stay.seconds = std::round(stay.seconds * 1e6) / 1e6;
  return stay;
}

}  // namespace

bool looks_beside(const CaseCondition& condition) {
  using Kind = CaseCondition::Kind;
  return condition.kind == Kind::beside || condition.kind == Kind::alike || condition.kind == Kind::unlike ||
         condition.kind == Kind::repeated ||
         (condition.kind == Kind::gap && (of_steps_beside(condition.moment) || of_steps_beside(condition.against)));
}

std::function<bool(const Trace&)> case_condition_test(const CaseCondition& condition) {
  if (looks_beside(condition))
    throw std::invalid_argument("case condition: only a step can be asked about the steps beside it");
  return [test = step_condition_test(condition)](const Trace& trace) { return test(trace, {}); };
}

namespace {

StepTest step_condition_test(const CaseCondition& condition) {
  using Kind = CaseCondition::Kind;
  const auto refuse = [](const std::string& why) -> std::invalid_argument {
    return std::invalid_argument("case condition: " + why);
  };
  for (const auto& bound : {condition.min, condition.max})
    if (bound && !std::isfinite(*bound)) throw refuse("bounds must be finite");
  if (condition.min && condition.max && *condition.min > *condition.max)
    throw refuse("the minimum must not exceed the maximum");
  const bool about_column = condition.kind == Kind::value || condition.kind == Kind::text ||
                            condition.kind == Kind::blank || condition.kind == Kind::number ||
                            condition.kind == Kind::distinct;
  if (about_column && condition.key.empty()) throw refuse("a column is needed");
  if ((condition.kind == Kind::value || condition.kind == Kind::first || condition.kind == Kind::last) &&
      condition.values.empty())
    throw refuse("values are needed");
  if ((condition.kind == Kind::step || condition.kind == Kind::span || condition.kind == Kind::follows) &&
      condition.step.empty())
    throw refuse("a step is needed");
  if ((condition.kind == Kind::span || condition.kind == Kind::follows) && condition.other.empty())
    throw refuse("both steps are needed");
  if ((condition.kind == Kind::number || condition.kind == Kind::duration || condition.kind == Kind::gap ||
       condition.kind == Kind::difference || condition.kind == Kind::distinct) &&
      !condition.min && !condition.max)
    throw refuse("a bound is needed");
  if (condition.kind == Kind::difference || condition.kind == Kind::same || condition.kind == Kind::differ) {
    if (condition.key.empty() || condition.other_key.empty()) throw refuse("two columns are needed");
    if (condition.key == condition.other_key && condition.step == condition.other)
      throw refuse("two different columns, or two steps, are needed");
  }

  // Whether `meets` holds for the cell of some event the condition reads.
  const auto some_cell = [step = condition.step, key = condition.key](const Trace& trace, const auto& meets) {
    for (const auto& event : trace.events) {
      if (!step.empty() && event.activity != step) continue;
      const auto* cell = dataframe_cell::row_value(trace, event, key);
      if (cell != nullptr && meets(*cell)) return true;
    }
    return false;
  };
  // Most ask the case, or the step by itself; those of LM-C239 the steps beside it too.
  StepTest test;
  switch (condition.kind) {
    case Kind::step:
      test = [step = condition.step, min = condition.min, max = condition.max](const Trace& trace, const StepsBeside&) {
        const auto times = static_cast<double>(times_done(trace, step));
        // "Is done" where no number is asked for.
        return min || max ? within_bounds(times, min, max) : times > 0;
      };
      break;
    case Kind::value:
      test = [some_cell, values = to_set(condition.values)](const Trace& trace, const StepsBeside&) {
        return some_cell(trace, [&](const std::string& cell) { return values.find(cell) != values.end(); });
      };
      break;
    case Kind::text: {
      if (condition.values.size() != 1 || condition.values.front().empty()) throw refuse("a text is needed");
      test = [some_cell, text = lower_text(condition.values.front())](const Trace& trace, const StepsBeside&) {
        return some_cell(trace, [&](const std::string& cell) { return lower_text(cell).find(text) != std::string::npos; });
      };
      break;
    }
    case Kind::blank:
      test = [some_cell](const Trace& trace, const StepsBeside&) {
        return !some_cell(trace, [](const std::string& cell) {
          return cell.find_first_not_of(" \t\r\n") != std::string::npos;
        });
      };
      break;
    case Kind::number:
      if (condition.added_up) {
        test = [step = condition.step, key = condition.key, min = condition.min, max = condition.max](
                   const Trace& trace, const StepsBeside&) {
          const auto numbers = step_numbers(trace, step, key);
          double sum = std::accumulate(numbers.begin(), numbers.end(), 0.0);
          // 0.1 and 0.2 are 0.3.
          if (std::abs(sum) < 1e9) sum = std::round(sum * 1e6) / 1e6;
          return !numbers.empty() && std::isfinite(sum) && within_bounds(sum, min, max);
        };
        break;
      }
      test = [some_cell, min = condition.min, max = condition.max](const Trace& trace, const StepsBeside&) {
        return some_cell(trace, [&](const std::string& cell) {
          const auto value = number_of(&cell);
          return value && within_bounds(*value, min, max);
        });
      };
      break;
    case Kind::duration: {
      const CasePerformanceFilterOptions bounds{condition.min, condition.max, condition.working_slots,
                                                condition.key, condition.start_day_first, condition.working_days_off};
      validate_case_performance_options(bounds);
      test = [bounds](const Trace& trace, const StepsBeside&) { return case_duration_matches(trace, bounds); };
      break;
    }
    case Kind::span: {
      StepSpanFilter span;
      span.from = condition.step;
      span.to = condition.other;
      span.min_seconds = condition.min;
      span.max_seconds = condition.max;
      span.working_slots = condition.working_slots;
      span.working_days_off = condition.working_days_off;
      validate_step_span(span);
      test = [span = std::optional<StepSpanFilter>(std::move(span))](const Trace& trace, const StepsBeside&) {
        return meets_step_span(trace, span);
      };
      break;
    }
    case Kind::first:
    case Kind::last:
      test = [values = to_set(condition.values), first = condition.kind == Kind::first](const Trace& trace, const StepsBeside&) {
        if (trace.events.empty()) return false;
        return values.find((first ? trace.events.front() : trace.events.back()).activity) != values.end();
      };
      break;
    case Kind::follows:
      test = [pairs = std::vector<ActivityPair>{ActivityPair{condition.step, condition.other}},
              directly = condition.directly](const Trace& trace, const StepsBeside&) {
        return directly ? has_directly_follows(trace, pairs) : has_eventually_follows(trace, pairs);
      };
      break;
    case Kind::gap: {
      std::optional<WrittenMoment> given;
      for (const auto* moment : {&condition.moment, &condition.against}) {
        if (moment->kind == CaseMoment::Kind::date) {
          given = written_moment(moment->name, moment->day_first);
          if (!given) throw refuse("\"" + moment->name + "\" is no date");
        } else if (moment->name.empty() &&
                   (moment->kind == CaseMoment::Kind::column || moment->kind == CaseMoment::Kind::step)) {
          throw refuse("a column or a step is needed");
        }
      }
      if (condition.moment.kind == CaseMoment::Kind::date && condition.against.kind == CaseMoment::Kind::date)
        throw refuse("a moment of the case is needed");
      test = [given, a = condition.moment, b = condition.against, min = condition.min,
              max = condition.max](const Trace& trace, const StepsBeside& beside) {
        const auto seconds = seconds_from(trace, b, a, given, beside);
        return seconds && within_bounds(*seconds, min, max);
      };
      break;
    }
    case Kind::difference:
      test = [a = condition.key, on_a = condition.step, b = condition.other_key, on_b = condition.other,
              min = condition.min, max = condition.max](const Trace& trace, const StepsBeside&) {
        const auto first = last_filled(trace, a, on_a), second = last_filled(trace, b, on_b);
        const auto less = first ? number_of(first) : std::nullopt, than = second ? number_of(second) : std::nullopt;
        // 100.3 less 100.1 is 0.2, not 0.20000000000000284.
        return less && than && within_bounds(std::round((*less - *than) * 1e6) / 1e6, min, max);
      };
      break;
    case Kind::same:
    case Kind::differ:
      test = [a = condition.key, on_a = condition.step, b = condition.other_key, on_b = condition.other,
              same = condition.kind == Kind::same](const Trace& trace, const StepsBeside&) {
        const auto first = values_on(trace, a, on_a), second = values_on(trace, b, on_b);
        if (first.empty() || second.empty()) return false;
        return same == std::any_of(first.begin(), first.end(), [&](const std::string* value) {
                 return std::any_of(second.begin(), second.end(),
                                    [&](const std::string* other) { return same_value(*value, *other); });
               });
      };
      break;
    case Kind::distinct:
      test = [some_cell, min = condition.min, max = condition.max](const Trace& trace, const StepsBeside&) {
        std::vector<std::string_view> seen;
        some_cell(trace, [&](const std::string& cell) {
          const auto value = trimmed(cell);
          if (!value.empty() && std::find(seen.begin(), seen.end(), value) == seen.end()) seen.push_back(value);
          return false;
        });
        return within_bounds(static_cast<double>(seen.size()), min, max);
      };
      break;
    case Kind::phase: {
      using Measure = CaseCondition::PhaseMeasure;
      if (condition.values.empty()) throw refuse("the steps of the phase are needed");
      if (condition.phase_measure == Measure::time) {
        if (!condition.min && !condition.max) throw refuse("a bound is needed");
        validate_case_performance_options({condition.min, condition.max, condition.working_slots, condition.key,
                                           condition.start_day_first, condition.working_days_off});
      }
      test = [condition, own = to_set(condition.values), elsewhere = to_set(condition.elsewhere)](const Trace& trace, const StepsBeside&) {
        const auto stay = phase_stay(trace, condition, own, elsewhere);
        if (condition.phase_measure == Measure::last) return stay.last;
        if (condition.phase_measure == Measure::time)
          return stay.visits > 0 && within_bounds(stay.seconds, condition.min, condition.max);
        return condition.min || condition.max
            ? within_bounds(static_cast<double>(stay.visits), condition.min, condition.max)
            : stay.visits > 0;
      };
      break;
    }
    case Kind::beside:
      test = [after = condition.after, values = to_set(condition.values)](const Trace&, const StepsBeside& beside) {
        const auto* other = after ? beside.after : beside.before;
        return other && (values.empty() || values.find(other->activity) != values.end());
      };
      break;
    case Kind::alike:
    case Kind::unlike:
      if (condition.key.empty()) throw refuse("a column is needed");
      test = [after = condition.after, key = condition.key, alike = condition.kind == Kind::alike](
                 const Trace& trace, const StepsBeside& beside) {
        const auto* other = after ? beside.after : beside.before;
        const auto* here = last_filled(trace, key, {});
        const auto* there = other ? dataframe_cell::row_value(trace, *other, key) : nullptr;
        return here && there && !trimmed(*there).empty() && alike == same_value(*here, *there);
      };
      break;
    case Kind::repeated:
      test = [](const Trace&, const StepsBeside& beside) { return beside.turn > 1; };
      break;
  }
  if (!condition.negated) return test;
  return [test = std::move(test)](const Trace& trace, const StepsBeside& beside) { return !test(trace, beside); };
}

// A number as a cell shows it: at most four decimals (six below 1), and two
// of a time that is not reckoned with any further.
EventAttribute number_cell(const std::string& name, double value, int decimals) {
  char text[400];
  std::snprintf(text, sizeof text, "%.*f", decimals, value);
  std::string shown = text;
  if (shown.find('.') != std::string::npos) {
    shown.erase(shown.find_last_not_of('0') + 1);
    if (shown.ends_with('.')) shown.pop_back();
  }
  if (shown == "-0") shown = "0";
  EventAttribute cell{name, shown, AttributeKind::kFloat};
  cell.typed_value = std::strtod(shown.c_str(), nullptr);
  return cell;
}

std::invalid_argument own_column_refused(const OwnColumn& column, const std::string& why) {
  return std::invalid_argument("own column \"" + column.name + "\": " + why);
}

bool moment_named(const CaseMoment& moment) {
  return !moment.name.empty() || moment.kind == CaseMoment::Kind::start || moment.kind == CaseMoment::Kind::end ||
         of_steps_beside(moment);
}

bool looks_at_others(const OwnColumn::Term& term) {
  using Kind = OwnColumn::Term::Kind;
  return term.kind == Kind::earlier || term.kind == Kind::since || term.kind == Kind::took || term.kind == Kind::streak;
}

// When an event was done, in seconds; none without a time that can be read.
std::optional<double> event_instant(const Event& event) {
  const auto at = parse_timestamp_exact(event.timestamp);
  return at ? std::optional<double>(clock_point(*at).instant) : std::nullopt;
}

// Round LM-C348: whose each case of a log is (what its first step with a value of
// a column says), when it began and ended, and those with both in the order they
// began.
struct CasesOfEach {
  struct Case {
    std::string_view key;
    double began = 0.0;
    double ended = 0.0;
    bool timed = false;
  };
  std::vector<Case> cases;
  std::vector<std::size_t> order;
};
CasesOfEach cases_of_each(const EventLog& log, const std::string& key) {
  CasesOfEach found;
  auto& cases = found.cases;
  cases.resize(log.traces.size());
  detail::in_parallel_parts(log.traces.size(), 1024, [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end; ++t) {
      const auto& trace = log.traces[t];
      auto& own = cases[t];
      if (trace.events.empty()) continue;
      for (const auto& event : trace.events) {
        const auto* cell = dataframe_cell::row_value(trace, event, key);
        if (!cell) continue;
        own.key = trimmed(*cell);
        if (!own.key.empty()) break;
      }
      const auto first = event_instant(trace.events.front()), last = event_instant(trace.events.back());
      if (!first) continue;
      own.began = *first;
      own.ended = std::max(*first, last.value_or(*first));
      own.timed = true;
    }
  });
  for (std::size_t t = 0; t < cases.size(); ++t)
    if (cases[t].timed && !cases[t].key.empty()) found.order.push_back(t);
  std::stable_sort(found.order.begin(), found.order.end(), [&](std::size_t a, std::size_t b) { return cases[a].began < cases[b].began; });
  return found;
}

// The cell a column has on a step, with the type the log holds it in.
EventAttribute taken_cell(const std::string& name, const Event& event, const std::string& key, const std::string& text) {
  for (const auto& attribute : event.attributes)
    if (attribute.key == key && attribute.container == AttributeContainerKind::kScalar && attribute.children.empty() &&
        attribute.first_class_role == FirstClassAttributeRole::kNone) {
      EventAttribute cell{name, attribute.value, attribute.kind};
      cell.typed_value = attribute.typed_value;
      return cell;
    }
  return EventAttribute{name, text, AttributeKind::kString};
}

// Round LM-C349: what the last case of the same customer was like when each one began (see OwnColumn::Kind::previous).
std::vector<std::optional<EventAttribute>> cells_of_previous(const EventLog& log, const OwnColumn& column) {
  const auto found = cases_of_each(log, column.among);
  const auto& cases = found.cases;
  const auto& order = found.order;
  constexpr auto none = std::numeric_limits<std::size_t>::max();
  std::vector<std::size_t> previous(cases.size(), none);
  std::unordered_map<std::string_view, std::size_t> latest;
  for (const auto t : order) {
    const auto last = latest.try_emplace(cases[t].key, t);
    if (!last.second) previous[t] = std::exchange(last.first->second, t);
  }
  std::vector<std::optional<EventAttribute>> cells(cases.size());
  detail::in_parallel_parts(cases.size(), 1024, [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end; ++t) {
      if (previous[t] == none) continue;
      const auto& trace = log.traces[previous[t]];
      // What is known of it at that moment: the steps done by then.
      const auto by_then = [&](const Event& event) { const auto at = event_instant(event); return at && *at <= cases[t].began; };
      if (!column.step.empty()) {
        const bool did = std::any_of(trace.events.begin(), trace.events.end(), [&](const Event& event) { return event.activity == column.step && by_then(event); });
        cells[t] = EventAttribute{column.name, did ? "Yes" : "No", AttributeKind::kString};
        continue;
      }
      for (auto event = trace.events.rbegin(); event != trace.events.rend(); ++event) {
        const auto* cell = dataframe_cell::row_value(trace, *event, column.key);
        if (!cell || trimmed(*cell).empty() || !by_then(*event)) continue;
        cells[t] = taken_cell(column.name, *event, column.key, *cell);
        break;
      }
    }
  });
  return cells;
}

// Round LM-C350: when each case first came to a step; never where it did not.
std::vector<double> first_done(const EventLog& log, const std::string& step) {
  std::vector<double> done(log.traces.size(), std::numeric_limits<double>::infinity());
  detail::in_parallel_parts(log.traces.size(), 1024, [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end; ++t)
      for (const auto& event : log.traces[t].events)
        if (event.activity == step)
          if (const auto at = event_instant(event)) done[t] = std::min(done[t], *at);
  });
  return done;
}

// Round LM-C348: for every case of `log`, what a term says of the cases with the
// same `key` that began before it (see OwnColumn::Term::Kind::earlier).
std::vector<std::optional<double>> numbers_of_others(const EventLog& log, const OwnColumn::Term& term) {
  using Kind = OwnColumn::Term::Kind;
  using Which = OwnColumn::Term::Which;
  const auto found = cases_of_each(log, term.key);
  const auto& cases = found.cases;
  const auto& order = found.order;
  const auto done = term.kind == Kind::streak ? first_done(log, term.step) : std::vector<double>();
  // Of each key the cases so far: how many, when the last one began, and when those not yet over by then end.
  struct Before {
    std::size_t many = 0;
    double began = 0.0;
    double ended = 0.0;
    std::priority_queue<double, std::vector<double>, std::greater<>> open;
    // When the last one ended; the places (from 1) of those that had not come to the step so far, and when they do.
    double last_ended = 0.0;
    std::vector<std::pair<std::size_t, double>> missed;
  };
  std::unordered_map<std::string_view, Before> before;
  std::vector<std::optional<double>> numbers(cases.size());
  for (const auto t : order) {
    const auto& own = cases[t];
    auto& others = before[own.key];
    if (term.kind == Kind::since) {
      if (others.many > 0)
        numbers[t] = (term.which == Which::began ? own.began - others.began : std::max(0.0, own.began - others.ended)) / term.unit;
    } else if (term.kind == Kind::took) {
      if (others.many > 0 && others.last_ended <= own.began) numbers[t] = (others.last_ended - others.began) / term.unit;
    } else if (term.kind == Kind::streak) {
      while (!others.missed.empty() && others.missed.back().second <= own.began) others.missed.pop_back();
      if (others.many > 0) numbers[t] = static_cast<double>(others.many - (others.missed.empty() ? 0 : others.missed.back().first));
      others.missed.emplace_back(others.many + 1, done[t]);
    } else if (term.which == Which::open) {
      while (!others.open.empty() && others.open.top() <= own.began) others.open.pop();
      numbers[t] = static_cast<double>(others.open.size());
      if (own.ended > own.began) others.open.push(own.ended);
    } else {
      numbers[t] = static_cast<double>(others.many);
    }
    others.ended = others.many > 0 ? std::max(others.ended, own.ended) : own.ended;
    others.began = own.began;
    others.last_ended = own.ended;
    ++others.many;
  }
  return numbers;
}

// The number a term is of a case. `log`: the one its cases are of, for a term
// that looks at the others; without it such a term has no value.
StepNumber term_value(const OwnColumn& column, const OwnColumn::Term& term, const EventLog* log) {
  using Kind = OwnColumn::Term::Kind;
  using Which = OwnColumn::Term::Which;
  if (looks_at_others(term)) {
    if (term.key.empty()) throw own_column_refused(column, "a column is needed");
    if (column.each_step) throw own_column_refused(column, "only a column of cases can look at the other cases");
    if ((term.kind == Kind::since || term.kind == Kind::took) && (!(term.unit > 0.0) || !std::isfinite(term.unit)))
      throw own_column_refused(column, "the unit of a time must be above 0");
    if (term.kind == Kind::streak && term.step.empty()) throw own_column_refused(column, "a step is needed");
    if (!log) return [](const Trace&, const StepsBeside&) { return std::optional<double>(); };
    return [numbers = std::make_shared<const std::vector<std::optional<double>>>(numbers_of_others(*log, term))](
               const Trace&, const StepsBeside& beside) {
      return beside.in_log && *beside.in_log < numbers->size() ? (*numbers)[*beside.in_log] : std::nullopt;
    };
  }
  switch (term.kind) {
    case Kind::earlier:
    case Kind::since:
    case Kind::took:
    case Kind::streak:
      break;
    case Kind::constant:
      if (!std::isfinite(term.number)) throw own_column_refused(column, "a number must be finite");
      return [number = term.number](const Trace&, const StepsBeside&) { return std::optional<double>(number); };
    case Kind::times:
      return [step = term.step](const Trace& trace, const StepsBeside&) {
        return std::optional<double>(static_cast<double>(step.empty() ? trace.events.size() : times_done(trace, step)));
      };
    case Kind::value:
      if (term.key.empty()) throw own_column_refused(column, "a column is needed");
      if (term.which == Which::before || term.which == Which::after)
        return [key = term.key, before = term.which == Which::before](
                   const Trace& trace, const StepsBeside& beside) -> std::optional<double> {
          const auto* other = before ? beside.before : beside.after;
          const auto* cell = other ? dataframe_cell::row_value(trace, *other, key) : nullptr;
          return cell ? number_of(cell) : std::nullopt;
        };
      return [key = term.key, step = term.step, which = term.which](
                 const Trace& trace, const StepsBeside&) -> std::optional<double> {
        if (which == Which::sum || which == Which::mean) {
          const auto numbers = step_numbers(trace, step, key);
          if (numbers.empty()) return std::nullopt;
          const double sum = std::accumulate(numbers.begin(), numbers.end(), 0.0);
          return which == Which::sum ? sum : sum / static_cast<double>(numbers.size());
        }
        std::optional<double> result;
        for (const auto& event : trace.events) {
          if (!step.empty() && event.activity != step) continue;
          const auto* cell = dataframe_cell::row_value(trace, event, key);
          const auto value = cell ? number_of(cell) : std::nullopt;
          if (!value) continue;
          if (!result || which == Which::last) result = value;
          else if (which == Which::least) *result = std::min(*result, *value);
          else if (which == Which::largest) *result = std::max(*result, *value);
        }
        return result;
      };
    case Kind::distinct:
      if (term.key.empty()) throw own_column_refused(column, "a column is needed");
      return [key = term.key, step = term.step](const Trace& trace, const StepsBeside&) {
        std::vector<std::string_view> seen;
        for (const auto& event : trace.events) {
          if (!step.empty() && event.activity != step) continue;
          const auto* cell = dataframe_cell::row_value(trace, event, key);
          const auto value = cell ? trimmed(*cell) : std::string_view{};
          if (!value.empty() && std::find(seen.begin(), seen.end(), value) == seen.end()) seen.push_back(value);
        }
        return std::optional<double>(static_cast<double>(seen.size()));
      };
    case Kind::turn:
      return [](const Trace&, const StepsBeside& beside) { return std::optional<double>(static_cast<double>(beside.turn)); };
    case Kind::place:
      return [](const Trace&, const StepsBeside& beside) { return std::optional<double>(static_cast<double>(beside.place)); };
    case Kind::time:
      break;
  }
  if (!(term.unit > 0.0) || !std::isfinite(term.unit)) throw own_column_refused(column, "the unit of a time must be above 0");
  if (!moment_named(term.from) || !moment_named(term.to)) throw own_column_refused(column, "a time needs both its moments");
  using At = CaseMoment::Kind;
  if (term.from.kind == At::step && term.to.kind == At::step) {
    StepSpanFilter span;
    span.from = term.from.name;
    span.to = term.to.name;
    span.working_slots = term.working_slots;
    span.working_days_off = term.working_days_off;
    validate_step_span(span);
    return [span, unit = term.unit](const Trace& trace, const StepsBeside&) {
      auto seconds = step_span_seconds(trace, span);
      if (seconds) *seconds /= unit;
      return seconds;
    };
  }
  if (term.from.kind == At::start && term.to.kind == At::end) {
    const CasePerformanceFilterOptions measure{std::nullopt, std::nullopt, term.working_slots, term.key,
                                               term.start_day_first, term.working_days_off};
    validate_case_performance_options(measure);
    return [measure, unit = term.unit](const Trace& trace, const StepsBeside&) {
      auto seconds = measured_case_duration(trace, measure);
      if (seconds) *seconds /= unit;
      return seconds;
    };
  }
  std::optional<WrittenMoment> given;
  for (const auto* moment : {&term.from, &term.to}) {
    if (moment->kind != At::date) continue;
    if (given) throw own_column_refused(column, "a moment of the case is needed");
    given = written_moment(moment->name, moment->day_first);
    if (!given) throw own_column_refused(column, "\"" + moment->name + "\" is no date");
  }
  return [given, from = term.from, to = term.to, unit = term.unit, slots = term.working_slots,
          days_off = term.working_days_off](const Trace& trace, const StepsBeside& beside) -> std::optional<double> {
    // Hours of work can be counted between two events only: a date has no hour.
    if (!slots.empty())
      if (const auto *at_from = event_of_moment(trace, from, beside), *at_to = event_of_moment(trace, to, beside); at_from && at_to) {
        auto seconds = working_seconds_between(at_from->timestamp, at_to->timestamp, slots, days_off);
        if (seconds) *seconds /= unit;
        return seconds;
      }
    auto seconds = seconds_from(trace, from, to, given, beside);
    if (seconds) *seconds /= unit;
    return seconds;
  };
}

DataFrameColumnType own_column_type(const OwnColumn& column) {
  return column.kind == OwnColumn::Kind::number ? DataFrameColumnType::kFloat64 : DataFrameColumnType::kString;
}

// `each` for every event of `trace`, which is in the case alone meanwhile, with
// the events (its own place among them empty) and its place.
template <typename Each>
void step_by_step(Trace& trace, const Each& each) {
  std::vector<Event> events;
  events.swap(trace.events.vec());
  trace.events.resize(1);
  const auto whole = [&] { trace.events.vec().swap(events); };
  try {
    for (std::size_t at = 0; at < events.size(); ++at) {
      std::swap(trace.events.front(), events[at]);
      try {
        each(trace, events, at);
      } catch (...) {
        std::swap(trace.events.front(), events[at]);
        throw;
      }
      std::swap(trace.events.front(), events[at]);
    }
  } catch (...) {
    whole();
    throw;
  }
  whole();
}

StepCell own_column_cell(const OwnColumn& column, const EventLog* log = nullptr);

// Round LM-C235: the reader's own columns on every case (see
// LogFilterOptions::own_columns).
EventLog with_own_columns(EventLog log, const std::vector<OwnColumn>& columns) {
  // One that looks at the other cases may ask for a column before it: that one is there first.
  const auto others = std::find_if(columns.begin() + 1, columns.end(), [](const OwnColumn& column) { return looks_at_other_cases(column); });
  if (others != columns.end())
    return with_own_columns(with_own_columns(std::move(log), {columns.begin(), others}), {others, columns.end()});
  std::vector<StepCell> values;
  std::unordered_set<std::string> names;
  std::size_t on_steps = 0;
  bool ordered = false;
  for (const auto& column : columns) {
    values.push_back(own_column_cell(column, &log));
    ordered = ordered || looks_beside(column);
    if (!names.insert(column.name).second) throw own_column_refused(column, "two columns have this name");
    on_steps += column.each_step ? 1 : 0;
  }
  std::atomic<std::size_t> taken{columns.size()};
  // Whether some step lacks a value of a column of steps.
  std::vector<std::atomic<bool>> gaps(columns.size());
  detail::in_parallel_parts(log.traces.size(), 1024, [&](std::size_t begin, std::size_t end) {
    const auto held = [&](const auto& cells) {
      for (const auto& cell : cells)
        if (const auto at = names.find(cell.key.str().starts_with("case:") ? cell.key.str().substr(5) : cell.key.str()); at != names.end())
          for (std::size_t column = 0; column < columns.size(); ++column)
            if (columns[column].name == *at) taken = column;
    };
    for (std::size_t t = begin; t < end; ++t) {
      auto& trace = log.traces[t];
      held(trace.attributes);
      if (!trace.events.empty()) held(trace.events.front().attributes);
      if (on_steps > 0)
        for (std::size_t c = 0; c < columns.size(); ++c)
          if (columns[c].each_step &&
              std::any_of(trace.events.begin(), trace.events.end(), [&](const Event& event) { return event.attribute(columns[c].name) != nullptr; }))
            taken = c;
      if (taken.load() < columns.size()) return;
      if (on_steps > 0)
        for (auto& event : trace.events) event.attributes.reserve(event.attributes.size() + on_steps);
      std::optional<StepOrder> order;
      if (ordered) order.emplace(trace);
      for (std::size_t c = 0; c < columns.size(); ++c) {
        if (!columns[c].each_step) {
          StepsBeside whole;
          whole.in_log = t;
          if (auto cell = values[c](trace, whole)) trace.attributes.push_back(std::move(*cell));
          continue;
        }
        step_by_step(trace, [&](Trace& alone, const std::vector<Event>& events, std::size_t at) {
          auto& step = alone.events.front();
          if (auto cell = values[c](alone, order ? order->beside(events, step, at) : StepsBeside{}))
            step.attributes.push_back(std::move(*cell));
          else
            gaps[c] = true;
        });
      }
    }
  });
  if (taken.load() < columns.size()) throw own_column_refused(columns[taken.load()], "the log has a column of this name already");
  if (log.dataframe_columns) {
    // The frame's columns, as the views that read one ask for their types.
    auto frame = std::make_shared<DataFrameColumns>(*log.dataframe_columns);
    for (std::size_t c = 0; c < columns.size(); ++c) {
      const auto& column = columns[c];
      DataFrameColumn added;
      added.key = column.name;
      added.type = own_column_type(column);
      added.missing_cell = gaps[c].load();
      (column.each_step ? frame->columns : frame->trace_columns).push_back(std::move(added));
      if (!frame->order.empty()) frame->order.push_back((column.each_step ? "" : "case:") + column.name);
    }
    log.dataframe_columns = std::move(frame);
  }
  return log;
}

// Which events of a case stay by `test`, which is asked of each step at the last
// of its events. `kept` has a place for every event.
template <typename Test>
void mark_steps(Trace& trace, const Test& test, std::vector<char>& kept) {
  const StepOrder order(trace);
  kept.assign(trace.events.size(), 0);
  step_by_step(trace, [&](Trace& alone, const std::vector<Event>& events, std::size_t at) {
    if (order.places[at].last == at) kept[at] = test(alone, order.beside(events, alone.events.front(), at)) ? 1 : 0;
  });
  for (std::size_t at = 0; at < kept.size(); ++at) kept[at] = kept[order.places[at].last];
}

// Round LM-C240: the steps that count (see LogFilterOptions::step_conditions).
EventLog with_steps_meeting(EventLog log, const std::vector<std::vector<CaseCondition>>& groups) {
  const auto tests = condition_tests<StepTest>(groups, step_condition_test);
  std::vector<char> left(log.traces.size(), 1);
  detail::in_parallel_parts(log.traces.size(), 1024, [&](std::size_t begin, std::size_t end) {
    std::vector<char> kept;
    for (std::size_t t = begin; t < end; ++t) {
      auto& events = log.traces[t].events;
      mark_steps(log.traces[t], [&](const Trace& alone, const StepsBeside& beside) { return meets_case_conditions(tests, alone, beside); }, kept);
      std::size_t to = 0;
      for (std::size_t from = 0; from < events.size(); ++from) {
        if (!kept[from]) continue;
        if (to != from) events[to] = std::move(events[from]);
        ++to;
      }
      events.resize(to);
      left[t] = to > 0 ? 1 : 0;
    }
  });
  std::size_t to = 0;
  for (std::size_t from = 0; from < log.traces.size(); ++from) {
    if (!left[from]) continue;
    if (to != from) log.traces[to] = std::move(log.traces[from]);
    ++to;
  }
  log.traces.resize(to);
  return log;
}

}  // namespace

std::vector<std::size_t> events_meeting(const EventLog& log, const std::vector<std::vector<CaseCondition>>& groups) {
  std::vector<StepTest> tests;
  for (const auto& group : condition_tests<StepTest>(groups, step_condition_test)) tests.insert(tests.end(), group.begin(), group.end());
  std::vector<std::atomic<std::size_t>> met(tests.size());
  detail::in_parallel_parts(log.traces.size(), 1024, [&](std::size_t begin, std::size_t end) {
    std::vector<char> kept;
    std::vector<std::size_t> part(tests.size(), 0);
    for (std::size_t t = begin; t < end; ++t) {
      Trace trace = log.traces[t];
      for (std::size_t c = 0; c < tests.size(); ++c) {
        mark_steps(trace, tests[c], kept);
        part[c] += static_cast<std::size_t>(std::count(kept.begin(), kept.end(), 1));
      }
    }
    for (std::size_t c = 0; c < tests.size(); ++c) met[c] += part[c];
  });
  return {met.begin(), met.end()};
}

void each_step_alone(Trace& trace, const std::function<void(Trace&)>& each) {
  step_by_step(trace, [&](Trace& alone, const std::vector<Event>&, std::size_t) { each(alone); });
}

bool looks_beside(const OwnColumn& column) {
  using Term = OwnColumn::Term;
  const auto any = [](const auto& list, const auto& test) { return std::any_of(list.begin(), list.end(), test); };
  return column.beside != OwnColumn::Beside::none ||
         any(column.terms, [](const Term& term) {
           return term.kind == Term::Kind::turn || term.kind == Term::Kind::place ||
                  (term.kind == Term::Kind::value && (term.which == Term::Which::before || term.which == Term::Which::after)) ||
                  (term.kind == Term::Kind::time && (of_steps_beside(term.from) || of_steps_beside(term.to)));
         }) ||
         any(column.rules, [&](const OwnColumn::Rule& rule) {
           return any(rule.when, [&](const auto& group) {
             return any(group, [](const CaseCondition& condition) { return looks_beside(condition); });
           });
         });
}

std::function<std::optional<EventAttribute>(const Trace&)> own_column_value(const OwnColumn& column) {
  return [cell = own_column_cell(column)](const Trace& trace) { return cell(trace, {}); };
}

bool looks_at_other_cases(const OwnColumn& column) {
  return column.kind == OwnColumn::Kind::previous ||
         (column.kind == OwnColumn::Kind::number && std::any_of(column.terms.begin(), column.terms.end(), looks_at_others));
}

std::function<std::optional<EventAttribute>(const Trace&, std::size_t)> own_column_values(const EventLog& log, const OwnColumn& column) {
  return [cell = own_column_cell(column, &log)](const Trace& trace, std::size_t at) {
    StepsBeside whole;
    whole.in_log = at;
    return cell(trace, whole);
  };
}

namespace {

StepCell own_column_cell(const OwnColumn& column, const EventLog* log) {
  if (trimmed(column.name).empty()) throw std::invalid_argument("own column: a name is needed");
  for (const auto* reserved : {"concept:name", "case:concept:name", "time:timestamp", "org:resource", "lifecycle:transition"})
    if (column.name == reserved) throw own_column_refused(column, "this name is taken");
  if (column.name.starts_with("case:")) throw own_column_refused(column, "a name must not begin with case:");
  if (!column.each_step && looks_beside(column))
    throw own_column_refused(column, "only a column of steps can look at the steps beside one");
  switch (column.kind) {
    case OwnColumn::Kind::rules: {
      if (column.rules.empty()) throw own_column_refused(column, "a value with its conditions is needed");
      using Tests = std::vector<std::vector<StepTest>>;
      std::vector<std::pair<std::string, Tests>> rules;
      for (const auto& rule : column.rules) {
        if (rule.value.empty()) throw own_column_refused(column, "a value must not be empty");
        if (rule.when.empty()) throw own_column_refused(column, "\"" + rule.value + "\" needs a condition");
        rules.emplace_back(rule.value, condition_tests<StepTest>(rule.when, step_condition_test));
      }
      return [name = column.name, rules = std::move(rules), otherwise = column.otherwise](
                 const Trace& trace, const StepsBeside& beside) -> std::optional<EventAttribute> {
        for (const auto& [value, when] : rules)
          if (meets_case_conditions(when, trace, beside)) return EventAttribute{name, value, AttributeKind::kString};
        if (otherwise.empty()) return std::nullopt;
        return EventAttribute{name, otherwise, AttributeKind::kString};
      };
    }
    case OwnColumn::Kind::number: {
      if (column.terms.empty()) throw own_column_refused(column, "something to count is needed");
      std::vector<std::pair<char, StepNumber>> terms;
      for (const auto& term : column.terms) {
        if (term.sign != '+' && term.sign != '-' && term.sign != '*' && term.sign != '/')
          throw own_column_refused(column, "a term is added, taken off, multiplied or divided by");
        terms.emplace_back(term.sign, term_value(column, term, log));
      }
      using Counted = OwnColumn::Term::Kind;
      const auto first = column.terms.front().kind;
      const bool one_time = column.terms.size() == 1 && (first == Counted::time || first == Counted::since || first == Counted::took);
      return [name = column.name, terms = std::move(terms), one_time](
                 const Trace& trace, const StepsBeside& beside) -> std::optional<EventAttribute> {
        double result = 0.0;
        for (std::size_t at = 0; at < terms.size(); ++at) {
          const auto value = terms[at].second(trace, beside);
          if (!value) return std::nullopt;
          const char sign = terms[at].first;
          if (at == 0) result = sign == '-' ? -*value : *value;
          else if (sign == '+') result += *value;
          else if (sign == '-') result -= *value;
          else if (sign == '*') result *= *value;
          else if (*value == 0.0) return std::nullopt;
          else result /= *value;
        }
        if (!std::isfinite(result)) return std::nullopt;
        return number_cell(name, result, one_time ? 2 : std::abs(result) >= 1.0 ? 4 : 6);
      };
    }
    case OwnColumn::Kind::taken:
      if (column.key.empty()) throw own_column_refused(column, "a column is needed");
      if (column.beside != OwnColumn::Beside::none)
        return [name = column.name, key = column.key, before = column.beside == OwnColumn::Beside::before](
                   const Trace& trace, const StepsBeside& beside) -> std::optional<EventAttribute> {
          const auto* other = before ? beside.before : beside.after;
          const auto* cell = other ? dataframe_cell::row_value(trace, *other, key) : nullptr;
          if (!cell || trimmed(*cell).empty()) return std::nullopt;
          return taken_cell(name, *other, key, *cell);
        };
      return [name = column.name, key = column.key, step = column.step, first = column.first](
                 const Trace& trace, const StepsBeside&) -> std::optional<EventAttribute> {
        const auto count = trace.events.size();
        for (std::size_t at = 0; at < count; ++at) {
          const auto& event = trace.events[first ? at : count - 1 - at];
          if (!step.empty() && event.activity != step) continue;
          const auto* cell = dataframe_cell::row_value(trace, event, key);
          if (cell && !trimmed(*cell).empty()) return taken_cell(name, event, key, *cell);
        }
        return std::nullopt;
      };
    case OwnColumn::Kind::previous:
      if (column.among.empty()) throw own_column_refused(column, "a column that says whose the cases are is needed");
      if (column.key.empty() && column.step.empty()) throw own_column_refused(column, "a step or a column is needed");
      if (column.each_step) throw own_column_refused(column, "only a column of cases can look at the other cases");
      if (!log) return [](const Trace&, const StepsBeside&) { return std::optional<EventAttribute>(); };
      return [cells = std::make_shared<const std::vector<std::optional<EventAttribute>>>(cells_of_previous(*log, column))](
                 const Trace&, const StepsBeside& beside) {
        return beside.in_log && *beside.in_log < cells->size() ? (*cells)[*beside.in_log] : std::nullopt;
      };
  }
  throw own_column_refused(column, "unknown kind");
}

}  // namespace

std::function<bool(const Trace&)> whole_case_filter(const LogFilterOptions& options) {
  // Every filter but the whole-case ones, which filter_event_log_from tests
  // first on each case as it stands (no projection, events time frame or
  // variant pass is set beside them; a time frame read on whole cases is one
  // of them), so the answer is the same on fewer cases.
  LogFilterOptions rest = options;
  rest.keep_case_ids.clear();
  rest.remove_case_ids.clear();
  rest.case_attribute_key.clear();
  rest.keep_case_attribute_values.clear();
  rest.remove_case_attribute_values.clear();
  rest.keep_handovers.clear();
  rest.remove_handovers.clear();
  rest.attribute_conditions.clear();
  rest.step_span.reset();
  rest.case_conditions.clear();
  // A time frame read on whole cases (not cutting events) is one more test of the case as it stands.
  const bool by_time = (!options.time_from.empty() || !options.time_to.empty()) && options.time_mode != TimeFilterMode::events;
  double time_from = 0, time_to = 0;
  if (by_time) {
    try {
      time_from = parse_time_bound(options.time_from, -std::numeric_limits<double>::infinity());
      time_to = parse_time_bound(options.time_to, std::numeric_limits<double>::infinity());
    } catch (const std::invalid_argument&) {
      return {};  // refused by the filter itself
    }
    rest.time_from.clear();
    rest.time_to.clear();
  }
  const bool by_attribute = !options.attribute_key.empty() && options.attribute_mode == AttributeFilterMode::traces;
  if (by_attribute) {
    rest.attribute_key.clear();
    rest.keep_attribute_values.clear();
    rest.remove_attribute_values.clear();
    rest.attribute_activity.clear();
  }
  // Round MH: the case's duration, its number of events, its first and last
  // step, a step repeated, steps directly or eventually after another and
  // the exact variants kept or left out are tests of the case as it stands
  // too when no filter changes a case's events (BPIC 2017: cases over 30 days
  // copied all 15,930 cases first).
  rest.min_case_duration_seconds.reset();
  rest.max_case_duration_seconds.reset();
  rest.min_length = 0;
  rest.max_length = 0;
  rest.start_activities.clear();
  rest.end_activities.clear();
  rest.rework_activity.clear();
  rest.keep_directly_follows.clear();
  rest.remove_directly_follows.clear();
  rest.keep_eventually_follows.clear();
  rest.remove_eventually_follows.clear();
  rest.admitted_variants.clear();
  if (rest.any()) return {};
  if (options.max_length != 0 && options.min_length > options.max_length) return {};
  if ((!options.start_activities_positive && options.start_activities.empty()) ||
      (!options.end_activities_positive && options.end_activities.empty()))
    return {};
  const CasePerformanceFilterOptions case_performance{
      options.min_case_duration_seconds, options.max_case_duration_seconds,
      options.case_duration_working_slots, options.case_duration_start_key,
      options.case_duration_start_day_first, options.case_duration_working_days_off};
  try {
    validate_case_performance_options(case_performance);
    validate_admitted_variants(options.admitted_variants);
  } catch (const std::invalid_argument&) {
    return {};  // refused by the filter itself
  }
  // Value lists without their key are refused by the filter itself.
  if (options.case_attribute_key.empty() &&
      (!options.keep_case_attribute_values.empty() || !options.remove_case_attribute_values.empty()))
    return {};
  struct Test {
    std::unordered_set<std::string> keep_ids, remove_ids;
    AttributeMatcher case_attribute, attribute;
    bool by_attribute = false;
    std::unordered_set<std::string> keep_handovers, remove_handovers;
    std::vector<AttributeMatcher> conditions;
    bool by_time = false;
    TimeFilterMode time_mode = TimeFilterMode::events;
    double time_from = 0, time_to = 0;
    std::optional<StepSpanFilter> step_span;
    std::vector<std::vector<std::function<bool(const Trace&)>>> case_conditions;
    std::optional<CasePerformanceFilterOptions> case_performance;
    std::size_t min_length = 0, max_length = 0;
    std::unordered_set<std::string> starts, ends;
    bool starts_positive = true, ends_positive = true;
    std::string rework_activity;
    std::uint64_t rework_min_occurrences = 0;
    std::vector<ActivityPair> keep_directly, remove_directly, keep_eventually, remove_eventually;
    std::vector<TracePattern> admitted_variants;
    bool admitted_variants_positive = true;
  };
  std::unordered_set<std::string> keep_handovers, remove_handovers;
  std::vector<AttributeMatcher> conditions;
  std::vector<std::vector<std::function<bool(const Trace&)>>> case_conditions;
  try {
    keep_handovers = handover_keys(options.keep_handovers);
    remove_handovers = handover_keys(options.remove_handovers);
    conditions = condition_matchers(options.attribute_conditions);
    case_conditions = case_condition_tests(options.case_conditions);
    validate_step_span(options.step_span);
  } catch (const std::invalid_argument&) {
    return {};  // refused by the filter itself
  }
  auto test = std::make_shared<const Test>(Test{
      to_set(options.keep_case_ids), to_set(options.remove_case_ids),
      AttributeMatcher{options.case_attribute_key, to_set(options.keep_case_attribute_values),
                       to_set(options.remove_case_attribute_values), {}},
      AttributeMatcher{by_attribute ? options.attribute_key : std::string(), to_set(options.keep_attribute_values),
                       to_set(options.remove_attribute_values), by_attribute ? options.attribute_activity : std::string()},
      by_attribute, std::move(keep_handovers), std::move(remove_handovers), std::move(conditions),
      by_time, options.time_mode, time_from, time_to, options.step_span, std::move(case_conditions),
      case_performance.min_duration_seconds || case_performance.max_duration_seconds
          ? std::optional<CasePerformanceFilterOptions>(case_performance) : std::nullopt,
      options.min_length, options.max_length, to_set(options.start_activities), to_set(options.end_activities),
      options.start_activities_positive, options.end_activities_positive, options.rework_activity,
      options.rework_min_occurrences, options.keep_directly_follows, options.remove_directly_follows,
      options.keep_eventually_follows, options.remove_eventually_follows, options.admitted_variants,
      options.admitted_variants_positive});
  return [test](const Trace& trace) {
    if (!test->keep_ids.empty() && !test->keep_ids.count(trace.case_id)) return false;
    if (!test->remove_ids.empty() && test->remove_ids.count(trace.case_id)) return false;
    if (test->case_attribute.active() && !test->case_attribute.keeps_case(trace)) return false;
    if (test->by_attribute && !test->attribute.keeps_trace(trace)) return false;
    if (!test->keep_handovers.empty() && !has_handover(trace, test->keep_handovers)) return false;
    if (!test->remove_handovers.empty() && has_handover(trace, test->remove_handovers)) return false;
    if (!meets_conditions(trace, test->conditions)) return false;
    if (test->by_time && !trace_in_time_frame(trace, test->time_mode, test->time_from, test->time_to)) return false;
    if (!meets_step_span(trace, test->step_span)) return false;
    if (!meets_case_conditions(test->case_conditions, trace)) return false;
    // As the first pass reads them on a case no filter changed.
    if (test->case_performance && !case_duration_matches(trace, *test->case_performance)) return false;
    if (!test->admitted_variants.empty() &&
        trace_matches_admitted_variant(trace, test->admitted_variants) != test->admitted_variants_positive)
      return false;
    if (!test->rework_activity.empty()) {
      std::uint64_t occurrences = 0;
      for (const auto& event : trace.events)
        if (event.activity == test->rework_activity) ++occurrences;
      if (occurrences < test->rework_min_occurrences) return false;
    }
    if (!test->keep_directly.empty() && !has_directly_follows(trace, test->keep_directly)) return false;
    if (!test->remove_directly.empty() && has_directly_follows(trace, test->remove_directly)) return false;
    if (!test->keep_eventually.empty() && !has_eventually_follows(trace, test->keep_eventually)) return false;
    if (!test->remove_eventually.empty() && has_eventually_follows(trace, test->remove_eventually)) return false;
    const std::size_t length = trace.events.size();
    if (test->min_length != 0 && length < test->min_length) return false;
    if (test->max_length != 0 && length > test->max_length) return false;
    if (!test->starts.empty()) {
      if (trace.events.empty()) return false;
      if ((test->starts.find(trace.events.front().activity) != test->starts.end()) != test->starts_positive) return false;
    }
    if (!test->ends.empty()) {
      if (trace.events.empty()) return false;
      if ((test->ends.find(trace.events.back().activity) != test->ends.end()) != test->ends_positive) return false;
    }
    return true;
  };
}

std::optional<StepFilter> step_filter(const LogFilterOptions& options) {
  const bool by_time = options.time_mode == TimeFilterMode::events && (!options.time_from.empty() || !options.time_to.empty());
  const bool by_attribute = options.attribute_mode == AttributeFilterMode::events && !options.attribute_key.empty();
  if (!by_time && !by_attribute && options.keep_activities.empty() && options.remove_activities.empty() &&
      options.keep_resources.empty() && options.remove_resources.empty() && options.keep_lifecycles.empty() &&
      options.remove_lifecycles.empty())
    return std::nullopt;
  // Beside them only the tests filter_event_log_from makes of the whole case
  // before it leaves out a step of it; every other filter reads what is left.
  LogFilterOptions rest = options;
  rest.keep_activities.clear();
  rest.remove_activities.clear();
  rest.keep_resources.clear();
  rest.remove_resources.clear();
  rest.keep_lifecycles.clear();
  rest.remove_lifecycles.clear();
  double time_from = 0, time_to = 0;
  if (by_time) {
    try {
      time_from = parse_time_bound(options.time_from, -std::numeric_limits<double>::infinity());
      time_to = parse_time_bound(options.time_to, std::numeric_limits<double>::infinity());
    } catch (const std::invalid_argument&) {
      return std::nullopt;  // refused by the filter itself
    }
    rest.time_from.clear();
    rest.time_to.clear();
  }
  if (by_attribute) {
    rest.attribute_key.clear();
    rest.keep_attribute_values.clear();
    rest.remove_attribute_values.clear();
  }
  auto keeps_case = whole_case_filter(rest);
  if (!keeps_case) return std::nullopt;
  rest.keep_case_ids.clear();
  rest.remove_case_ids.clear();
  rest.case_attribute_key.clear();
  rest.keep_case_attribute_values.clear();
  rest.remove_case_attribute_values.clear();
  rest.min_case_duration_seconds.reset();
  rest.max_case_duration_seconds.reset();
  if (!by_time) {
    rest.time_from.clear();
    rest.time_to.clear();
  }
  if (rest.any()) return std::nullopt;
  struct Test {
    std::unordered_set<std::string> keep, remove, keep_resources, remove_resources, keep_lifecycles, remove_lifecycles;
    std::optional<AttributeMatcher> attribute;
    bool by_time = false;
    double time_from = 0, time_to = 0;
  };
  auto test = std::make_shared<Test>();
  test->keep = to_set(options.keep_activities);
  test->remove = to_set(options.remove_activities);
  test->keep_resources = to_set(options.keep_resources);
  test->remove_resources = to_set(options.remove_resources);
  test->keep_lifecycles = to_set(options.keep_lifecycles);
  test->remove_lifecycles = to_set(options.remove_lifecycles);
  if (by_attribute)
    test->attribute = AttributeMatcher{options.attribute_key, to_set(options.keep_attribute_values),
                                       to_set(options.remove_attribute_values), {}};
  test->by_time = by_time;
  test->time_from = time_from;
  test->time_to = time_to;
  return StepFilter{std::move(keeps_case), [test = std::shared_ptr<const Test>(std::move(test))](const Trace& trace, const Event& event) {
    if (test->by_time) {
      const auto instant = parse_timestamp(event.timestamp);
      if (!instant || *instant < test->time_from || *instant > test->time_to) return false;
    }
    return event_survives(trace, event, test->keep, test->remove, test->keep_resources, test->remove_resources,
                          test->keep_lifecycles, test->remove_lifecycles, test->attribute ? &*test->attribute : nullptr);
  }};
}

LogFilterOptions without_variant_pass(LogFilterOptions options) {
  options.min_variant_frequency = 0;
  options.top_variants.reset();
  options.variant_coverage = 0.0;
  options.variant_min_coverage.reset();
  options.variant_max_coverage.reset();
  options.variant_percentage.reset();
  return options;
}

LogFilterOptions without_decided_values(LogFilterOptions options) {
  if (options.attribute_mode == AttributeFilterMode::traces) {
    options.attribute_key.clear();
    options.keep_attribute_values.clear();
    options.remove_attribute_values.clear();
    options.attribute_activity.clear();
  }
  options.attribute_conditions.clear();
  options.case_conditions.clear();
  return options;
}

bool narrow_to_variant_pass(const EventLog& log, const LogFilterOptions& options, std::vector<char>& kept) {
  if (!variant_pass_active(options) || kept.size() != log.traces.size()) return false;
  // Options the filter refuses are left to it (it names them as before).
  if (options.variant_coverage < 0.0 || options.variant_coverage > 1.0) return false;
  try {
    validate_variant_share(options.variant_min_coverage, "variant minimum coverage");
    validate_variant_share(options.variant_max_coverage, "variant maximum coverage");
  } catch (const std::invalid_argument&) {
    return false;
  }
  if (options.variant_min_coverage && options.variant_max_coverage &&
      *options.variant_min_coverage > *options.variant_max_coverage)
    return false;
  // Every other filter set tests each case as it stands, so the variant pass
  // counts the cases those tests keep, as they are.
  const auto test = whole_case_filter(without_variant_pass(options));
  if (!test) return false;
  detail::in_parallel_parts(log.traces.size(), 1024, [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end; ++t)
      if (kept[t] && !test(log.traces[t])) kept[t] = 0;
  });
  std::vector<const Trace*> surviving;
  std::vector<std::size_t> positions;
  for (std::size_t t = 0; t < kept.size(); ++t)
    if (kept[t]) {
      surviving.push_back(&log.traces[t]);
      positions.push_back(t);
    }
  const auto keeps = variant_pass_keeps(surviving, log.dataframe_columns, options);
  for (std::size_t i = 0; i < positions.size(); ++i) kept[positions[i]] = keeps[i];
  return true;
}

}  // namespace minera
