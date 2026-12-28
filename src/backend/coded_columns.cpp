#include "coded_columns.hpp"

#include "dataframe_frame_in_place.hpp"
#include "frame_cells.hpp"
#include "minera/frame_keys.hpp"
#include "numpy_object_sort.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <atomic>
#include <mutex>
#include <numeric>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>

namespace minera::detail {
namespace {

// The last and the first second whose nanoseconds all fit.
constexpr std::int64_t kLastSecond = 9223372035;

std::optional<std::int64_t> nanoseconds_in_reach(const ParsedExactTimestamp& date) {
  if (date.seconds > kLastSecond || date.seconds < -kLastSecond) return std::nullopt;
  return date.seconds * 1000000000 + static_cast<std::int64_t>(date.nanoseconds);
}

// What one thread finds in its cases.
struct Part {
  // By column: the codes given here, and the value of each.
  std::vector<std::vector<python::Scalar>> values;
  std::vector<char> missing;
  std::size_t first_row = 0, last_row = 0;
};

// Whether the frame's rows are the cases' events one after another, and every
// case has a name of its own.
bool plain_rows(const EventLog& log) {
  const bool csv = log.dataframe_columns->csv_text;
  std::unordered_set<std::string_view> names;
  names.reserve(log.traces.size());
  const Event* last = nullptr;
  for (const auto& trace : log.traces) {
    if (!trace.has_case_id() || !names.insert(trace.case_id).second) return false;
    if (csv) continue;
    for (const auto& event : trace.events) {
      if (last && event.input_order < last->input_order) return false;
      last = &event;
    }
  }
  return true;
}

}  // namespace

std::int64_t coded_nanoseconds(const ParsedExactTimestamp& date) {
  if (const auto within = nanoseconds_in_reach(date)) return *within;
  return date.seconds < 0 ? CodedColumn::kNoTime + 1 : std::numeric_limits<std::int64_t>::max();
}

std::vector<std::uint32_t> CodedColumn::ranks() const {
  std::vector<std::uint32_t> order(values.size()), rank(values.size());
  std::iota(order.begin(), order.end(), std::uint32_t{0});
  std::stable_sort(order.begin(), order.end(),
                   [&](std::uint32_t a, std::uint32_t b) { return python::less(values[a], values[b]); });
  for (std::uint32_t i = 0; i < order.size(); ++i) rank[order[i]] = i;
  return rank;
}

std::uint32_t CodedColumn::text_code(const std::string& text) const {
  for (std::uint32_t code = 0; code < values.size(); ++code)
    if (values[code].kind == python::Scalar::Kind::kText && values[code].text == text) return code;
  return kMissing;
}

std::set<std::string> frame_keys_of_log(const EventLog& log, FrameKeyScope scope) {
  // The columns are the log's; the events only say which column the activity
  // was read from, and whether they have a time.
  EventLog head;
  head.dataframe_columns = log.dataframe_columns;
  if (!log.dataframe_columns) return {};
  head.traces.emplace_back();
  std::string_view activity;
  bool timed = false;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) {
      const bool time = !timed && event.has_timestamp();
      if (!time && event.activity_source_key == activity) continue;
      Event named;
      named.activity_source_key = event.activity_source_key;
      activity = event.activity_source_key.str();
      if (time) {
        named.timestamp = event.timestamp;
        named.timestamp_state = event.timestamp_state;
        timed = true;
      }
      head.traces.back().events.push_back(std::move(named));
    }
  return frame_keys(head, scope);
}

std::optional<CodedColumns> coded_columns(const EventLog& log, const std::set<std::string>& keys) {
  if (!log.dataframe_columns || keys.contains("@@index") || keys.contains("@@case_index") || !plain_rows(log))
    return std::nullopt;
  CodedColumns result;
  result.case_rows.reserve(log.traces.size() + 1);
  for (const auto& trace : log.traces) {
    result.case_rows.push_back(result.rows);
    result.rows += trace.events.size();
  }
  result.case_rows.push_back(result.rows);

  const std::vector<std::string> names(keys.begin(), keys.end());
  std::vector<CodedColumn*> columns;
  std::size_t case_place = names.size();
  // The columns' types are the log's: an event of each of a few cases names
  // the same as all of them (a bool column's gaps are no matter here).
  const auto head = dataframe_frame_part(log, 0, std::min<std::size_t>(log.traces.size(), 1), &keys, 1);
  for (std::size_t c = 0; c < names.size(); ++c) {
    auto& column = result.columns[names[c]];
    columns.push_back(&column);
    if (names[c] == "case:concept:name") {
      column.cases = true;
      case_place = c;
    } else {
      column.times = frame_column_type(head, names[c]) == DataFrameColumnType::kDate;
    }
    if (column.times) column.instants.assign(result.rows, CodedColumn::kNoTime);
    else column.codes.assign(result.rows, CodedColumn::kMissing);
  }

  std::vector<Part> parts;
  std::mutex parts_mutex;
  std::atomic<bool> declined{false};
  in_parallel_parts(log.traces.size(), 2000, [&](std::size_t begin, std::size_t end) {
    Part own;
    own.values.resize(names.size());
    own.missing.assign(names.size(), 0);
    own.first_row = result.case_rows[begin];
    own.last_row = result.case_rows[end];
    std::vector<std::unordered_map<std::string, std::uint32_t>> seen(names.size());
    // A cell mostly says what a cell shortly before it said.
    constexpr std::size_t kCasesAtOnce = 1000;
    for (std::size_t first = begin; first < end && !declined.load(std::memory_order_relaxed); first += kCasesAtOnce) {
      const auto last = std::min(end, first + kCasesAtOnce);
      const auto frame = dataframe_frame_part(log, first, last, &keys);
      for (std::size_t t = first; t < last; ++t) {
        const auto& trace = frame.traces[t - first];
        auto row = result.case_rows[t];
        for (const auto& event : trace.events) {
          for (std::size_t c = 0; c < names.size(); ++c) {
            auto& column = *columns[c];
            if (c == case_place) {
              column.codes[row] = static_cast<std::uint32_t>(t);
              continue;
            }
            const auto cell = frame_row_scalar(frame, trace, event, names[c]);
            if (!cell || python::is_missing(*cell)) {
              own.missing[c] = 1;
              continue;
            }
            const bool date = cell->kind == python::Scalar::Kind::kDate;
            if (date != column.times) {
              declined = true;
              return;
            }
            if (date) {
              const auto instant = nanoseconds_in_reach(cell->date);
              if (!instant) {
                declined = true;
                return;
              }
              column.instants[row] = *instant;
              continue;
            }
            const auto [at, added] =
                seen[c].try_emplace(python::identity(*cell), static_cast<std::uint32_t>(own.values[c].size()));
            if (added) own.values[c].push_back(*cell);
            column.codes[row] = at->second;
          }
          ++row;
        }
      }
    }
    const std::lock_guard<std::mutex> lock(parts_mutex);
    parts.push_back(std::move(own));
  });
  if (declined) return std::nullopt;
  std::sort(parts.begin(), parts.end(),
            [](const Part& a, const Part& b) { return std::pair(a.first_row, a.last_row) < std::pair(b.first_row, b.last_row); });

  // The parts' codes as those of the whole log, whose values stand in the
  // order of their first rows.
  in_parallel_tasks(names.size(), result.rows, 100000, [&](std::size_t c) {
    auto& column = *columns[c];
    for (const auto& part : parts) column.missing = column.missing || part.missing[c];
    if (column.times || column.cases) return;
    std::unordered_map<std::string, std::uint32_t> codes;
    for (auto& part : parts) {
      std::vector<std::uint32_t> whole;
      whole.reserve(part.values[c].size());
      bool same = true;
      for (auto& value : part.values[c]) {
        const auto [at, added] = codes.try_emplace(python::identity(value), static_cast<std::uint32_t>(column.values.size()));
        if (added) column.values.push_back(std::move(value));
        same = same && at->second == whole.size();
        whole.push_back(at->second);
      }
      part.values[c].clear();
      if (same) continue;
      for (auto row = part.first_row; row < part.last_row; ++row)
        if (auto& code = column.codes[row]; code != CodedColumn::kMissing) code = whole[code];
    }
    for (const auto& value : column.values)
      column.one_kind = column.one_kind && python::is_number(value) == python::is_number(column.values.front());
  });
  return result;
}

std::vector<AlikeRows> alike_rows(const CodedColumns& coded, const std::vector<const CodedColumn*>& columns) {
  // The rows' numbers by the columns so far, joined with one column more each
  // time; a missing cell is a value of its own.
  std::vector<std::uint32_t> together(coded.rows, 0);
  std::size_t numbers = coded.rows ? 1 : 0;
  for (const auto* column : columns) {
    const std::uint64_t width = (column->cases ? coded.case_rows.size() : column->values.size()) + 1;
    const auto code = [&](std::size_t row) {
      return column->codes[row] == CodedColumn::kMissing ? width - 1 : column->codes[row];
    };
    std::uint32_t next = 0;
    if (numbers * width <= 16000000) {
      std::vector<std::uint32_t> given(numbers * width, CodedColumn::kMissing);
      for (std::size_t row = 0; row < coded.rows; ++row) {
        auto& number = given[together[row] * width + code(row)];
        if (number == CodedColumn::kMissing) number = next++;
        together[row] = number;
      }
    } else {
      std::unordered_map<std::uint64_t, std::uint32_t> given;
      for (std::size_t row = 0; row < coded.rows; ++row) {
        const auto [at, added] = given.try_emplace(together[row] * width + code(row), next);
        if (added) ++next;
        together[row] = at->second;
      }
    }
    numbers = next;
  }
  std::vector<AlikeRows> rows(numbers);
  for (std::size_t row = 0; row < coded.rows; ++row)
    if (rows[together[row]].count++ == 0) rows[together[row]].row = row;
  return rows;
}

std::vector<std::uint32_t> sorted_rows(const CodedColumns& coded, const CodedColumn& column) {
  std::vector<std::uint32_t> rows, missing;
  rows.reserve(coded.rows);
  const auto sort_by = [&](const auto& values, auto none, const auto& of) {
    std::vector<std::uint32_t> present;
    present.reserve(coded.rows);
    for (std::uint32_t row = 0; row < coded.rows; ++row) (values[row] == none ? missing : present).push_back(row);
    const auto order = numpy_object_quick_argsort(present.size(), [&](std::size_t a, std::size_t b) {
      const auto left = of(values[present[a]]), right = of(values[present[b]]);
      return left < right ? -1 : right < left ? 1 : 0;
    });
    for (const auto i : order) rows.push_back(present[i]);
  };
  if (column.times) {
    sort_by(column.instants, CodedColumn::kNoTime, [](std::int64_t instant) { return instant; });
  } else {
    const auto rank = column.ranks();
    sort_by(column.codes, CodedColumn::kMissing, [&](std::uint32_t code) { return rank[code]; });
  }
  rows.insert(rows.end(), missing.begin(), missing.end());
  return rows;
}

EventLog log_of_rows(const EventLog& log, const CodedColumns& coded, const std::vector<AlikeRows>& rows) {
  EventLog result;
  copy_event_log_context(log, result);
  std::size_t trace = 0;
  std::optional<std::size_t> last;
  for (const auto& alike : rows) {
    while (coded.case_rows[trace + 1] <= alike.row) ++trace;
    const auto& source = log.traces[trace];
    if (last != trace) {
      result.traces.emplace_back();
      copy_trace_context(source, result.traces.back());
      last = trace;
    }
    result.traces.back().events.push_back(source.events[alike.row - coded.case_rows[trace]]);
  }
  return result;
}

}  // namespace minera::detail
