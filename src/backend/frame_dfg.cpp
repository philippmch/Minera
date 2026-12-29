#include "minera/frame_dfg.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <limits>
#include <numeric>
#include <string_view>
#include <tuple>

#include "minera/dataframe_columns.hpp"
#include "frame_cells.hpp"
#include "frame_key_column.hpp"
#include "parallel_parts.hpp"
#include "performance_arithmetic.hpp"
#include "polars_missing_column.hpp"
#include "polars_frame_dfg_error.hpp"
#include "polars_sort.hpp"
#include "python_scalar.hpp"
#include "xes_frame_checks.hpp"

namespace minera {
namespace {

bool equals_ignoring_case(std::string_view text, std::string_view word) {
  if (text.size() != word.size()) return false;
  for (std::size_t i = 0; i < text.size(); ++i) {
    const char c = text[i] >= 'A' && text[i] <= 'Z' ? static_cast<char>(text[i] - 'A' + 'a') : text[i];
    if (c != word[i]) return false;
  }
  return true;
}

// The cell as the sort reads it: read_csv's object column of a Boolean
// column with a gap holds Python bools (the CSV views keep their text).
python::Scalar sort_cell(const DataFrameColumns& frame, const DataFrameColumn& column,
                         const std::optional<EventAttribute>& cell) {
  if (!cell) return python::none();
  if (frame.csv_text && column.type == DataFrameColumnType::kObject && !cell->is_null &&
      cell->kind == AttributeKind::kString) {
    if (equals_ignoring_case(cell->value, "true")) return python::boolean(true);
    if (equals_ignoring_case(cell->value, "false")) return python::boolean(false);
  }
  return detail::frame_key_cell(&*cell);
}

// How many cases a thread takes at least: cases of a few events are many.
constexpr std::size_t kCasesPerPart = 4096;

// Round OA: read_xes' pandas frame without a start column, each event
// starting at its own timestamp. The start's rank over the whole frame orders
// a case's events as the instants themselves do, so no frame is sorted: the
// times are read once and each case is ordered by itself, on several threads.
// false (and nothing written) when the times are some with a zone and some
// without, which pandas does not rank by the instant.
bool order_by_own_timestamps(const EventLog& log, FrameDfgStartOrder& result) {
  std::atomic<bool> aware{false}, naive{false};
  detail::in_parallel_parts(log.traces.size(), kCasesPerPart, [&](std::size_t begin, std::size_t end) {
    bool some_aware = false, some_naive = false;
    for (std::size_t t = begin; t < end; ++t) {
      const auto& events = log.traces[t].events;
      auto& start = result.start[t];
      start.resize(events.size());
      for (std::size_t e = 0; e < events.size(); ++e) {
        start[e] = parse_timestamp_exact(events[e].timestamp);
        if (start[e]) (start[e]->timezone_aware ? some_aware : some_naive) = true;
      }
    }
    if (some_aware) aware = true;
    if (some_naive) naive = true;
  });
  if (aware && naive) {
    for (auto& start : result.start) start.clear();
    return false;
  }
  detail::in_parallel_parts(log.traces.size(), kCasesPerPart, [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end; ++t) {
      const auto& events = log.traces[t].events;
      const auto& start = result.start[t];
      auto& order = result.order[t];
      order.resize(events.size());
      std::iota(order.begin(), order.end(), std::size_t{0});
      // An event without a time comes last, equal times keep the file's order.
      const auto before = [&](std::size_t lhs, std::size_t rhs) {
        if (start[lhs].has_value() != start[rhs].has_value()) return start[lhs].has_value();
        if (start[lhs]) {
          if (start[lhs]->seconds != start[rhs]->seconds) return start[lhs]->seconds < start[rhs]->seconds;
          if (start[lhs]->nanoseconds != start[rhs]->nanoseconds)
            return start[lhs]->nanoseconds < start[rhs]->nanoseconds;
        }
        return std::tie(events[lhs].input_order, lhs) < std::tie(events[rhs].input_order, rhs);
      };
      if (!std::is_sorted(order.begin(), order.end(), before)) std::sort(order.begin(), order.end(), before);
    }
  });
  result.starts_at_timestamp = true;
  return true;
}

// Round PX: the pandas frame's order by a start column of dates. pandas ranks
// the starts over the whole frame and sorts by rank, timestamp and row; where
// every start is a date and all name a zone or none does, the instants order a
// case's events as their ranks do, so each case is read and ordered by itself,
// on several threads, and no frame is ranked (`rank` stays empty: only a column
// of no dates is asked for its ranks). false, with nothing written, otherwise.
bool order_by_dated_starts(const EventLog& log, const DataFrameColumns& frame, const DataFrameColumn& column,
                           FrameDfgStartOrder& result) {
  std::atomic<bool> aware{false}, naive{false}, other{false};
  detail::in_parallel_parts(log.traces.size(), kCasesPerPart, [&](std::size_t begin, std::size_t end) {
    bool some_aware = false, some_naive = false;
    for (std::size_t t = begin; t < end && !other; ++t) {
      const auto& events = log.traces[t].events;
      auto& start = result.start[t];
      start.resize(events.size());
      for (std::size_t e = 0; e < events.size(); ++e) {
        const auto cell = sort_cell(frame, column, dataframe_event_cell(frame, column, events[e]));
        if (detail::frame_key_missing(cell)) continue;
        if (cell.kind != python::Scalar::Kind::kDate) {
          other = true;
          break;
        }
        start[e] = cell.date;
        (cell.date.timezone_aware ? some_aware : some_naive) = true;
      }
    }
    if (some_aware) aware = true;
    if (some_naive) naive = true;
  });
  if (other || (aware && naive)) {
    for (auto& start : result.start) start.clear();
    return false;
  }
  // Round LM-C258: a row without a start begins when it ends.
  const bool own_ends = frame.blank_starts_at_end && aware != naive;
  detail::in_parallel_parts(log.traces.size(), kCasesPerPart, [&](std::size_t begin, std::size_t end) {
    constexpr auto kLast = std::numeric_limits<std::int64_t>::max();
    std::vector<std::pair<std::int64_t, std::uint32_t>> ends;
    for (std::size_t t = begin; t < end; ++t) {
      const auto& events = log.traces[t].events;
      auto& start = result.start[t];
      ends.clear();
      for (std::size_t e = 0; e < events.size(); ++e) {
        auto own = parse_timestamp_exact(events[e].timestamp);
        ends.emplace_back(own ? own->seconds : kLast, own ? own->nanoseconds : 0U);
        if (own_ends && !start[e] && own) {
          own->timezone_aware = aware;
          start[e] = std::move(own);
        }
      }
      auto& order = result.order[t];
      order.resize(events.size());
      std::iota(order.begin(), order.end(), std::size_t{0});
      const auto before = [&](std::size_t lhs, std::size_t rhs) {
        if (start[lhs].has_value() != start[rhs].has_value()) return start[lhs].has_value();
        if (start[lhs]) {
          if (start[lhs]->seconds != start[rhs]->seconds) return start[lhs]->seconds < start[rhs]->seconds;
          if (start[lhs]->nanoseconds != start[rhs]->nanoseconds)
            return start[lhs]->nanoseconds < start[rhs]->nanoseconds;
        }
        return std::tie(ends[lhs], events[lhs].input_order, lhs) < std::tie(ends[rhs], events[rhs].input_order, rhs);
      };
      if (!std::is_sorted(order.begin(), order.end(), before)) std::sort(order.begin(), order.end(), before);
    }
  });
  return true;
}

}  // namespace

std::optional<FrameDfgStartOrder> frame_dfg_start_order(const EventLog& log) {
  return frame_dfg_start_order(log, false, nullptr);
}

std::optional<FrameDfgStartOrder> frame_dfg_start_order(const EventLog& log, bool polars,
                                                        const std::vector<std::string>* columns,
                                                        bool timestamp_start, bool xes_timestamp_order) {
  if (!log.dataframe_columns) return std::nullopt;
  const auto& frame = *log.dataframe_columns;
  const DataFrameColumn* column = nullptr;
  for (const auto& entry : frame.columns)
    if (entry.key == "start_timestamp") column = &entry;
  // Each event starting at its timestamp: the frame's timestamp column (an
  // XES frame lists none; its events hold the timestamps). get_dfg_graph
  // adds the start column as a copy of the timestamps when the frame has
  // none and still sorts each case by it (round IF): read_xes' frame keeps
  // the file's event order, so its cases are sorted here (a CSV frame is
  // already in format_dataframe's timestamp order; an EventStream keeps the
  // file's order, so the caller asks for it with `xes_timestamp_order`).
  const bool own_timestamps = !column && ((timestamp_start && polars) || (xes_timestamp_order && !frame.csv_text));
  DataFrameColumn timestamp_column;
  if (own_timestamps) {
    timestamp_column.key = "time:timestamp";
    timestamp_column.type = DataFrameColumnType::kDate;
    timestamp_column.role = FirstClassAttributeRole::kTimestamp;
    column = &timestamp_column;
  } else if (!column || column->role == FirstClassAttributeRole::kTimestamp) {
    return std::nullopt;
  }

  FrameDfgStartOrder result;
  result.polars = polars;
  result.order.resize(log.traces.size());
  result.start.resize(log.traces.size());
  result.rank.resize(log.traces.size());
  const bool dates = column->type == DataFrameColumnType::kDate;
  if (!dates && !polars) {
    const bool numbers = column->type == DataFrameColumnType::kInt64 ||
                         column->type == DataFrameColumnType::kFloat64;
    result.subtraction_error = std::string("TypeError: cannot subtract DatetimeArray from ndarray[") +
                               (numbers ? "float64" : "object") + "]";
    result.business_hours_error = "AttributeError: Can only use .dt accessor with datetimelike values";
  }
  if (own_timestamps && !polars && order_by_own_timestamps(log, result)) return result;
  if (dates && !own_timestamps && !polars && order_by_dated_starts(log, frame, *column, result)) return result;
  const auto set_own_time = [](python::Scalar& scalar, const Event& event) {
    const auto instant = parse_timestamp_exact(event.timestamp);
    if (!instant) return;
    scalar.kind = python::Scalar::Kind::kDate;
    scalar.date = *instant;
    scalar.text = event.timestamp;
  };
  // pandas sorts the whole frame: the start column's ranks over every row.
  detail::FrameKeyColumn cells;
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& events = log.traces[t].events;
    result.start[t].resize(events.size());
    for (std::size_t e = 0; e < events.size(); ++e) {
      python::Scalar scalar;
      if (own_timestamps) {
        set_own_time(scalar, events[e]);
      } else {
        scalar = sort_cell(frame, *column, dataframe_event_cell(frame, *column, events[e]));
      }
      if (dates && !detail::frame_key_missing(scalar) && scalar.kind == python::Scalar::Kind::kDate)
        result.start[t][e] = scalar.date;
      cells.cells.push_back(std::move(scalar));
    }
  }
  // Round LM-C258: a row without a start begins when it ends. A time without a
  // zone is one of UTC, as in the durations below, whichever of the two columns
  // names one; starts of both kinds are ranked as pandas ranks them.
  if (dates && frame.blank_starts_at_end && !own_timestamps) {
    bool aware = false, naive = false;
    for (const auto& starts : result.start)
      for (const auto& start : starts)
        if (start) (start->timezone_aware ? aware : naive) = true;
    if (aware != naive) {
      std::size_t flat = 0;
      for (std::size_t t = 0; t < log.traces.size(); ++t) {
        const auto& events = log.traces[t].events;
        for (std::size_t e = 0; e < events.size(); ++e, ++flat) {
          if (!detail::frame_key_missing(cells.cells[flat])) continue;
          python::Scalar own;
          set_own_time(own, events[e]);
          if (own.kind != python::Scalar::Kind::kDate) continue;
          own.date.timezone_aware = aware;
          result.start[t][e] = own.date;
          cells.cells[flat] = std::move(own);
        }
      }
    }
  }
  if (polars) {
    // Polars sorts the whole copy (in the frame's row order) by case, start
    // and timestamp, nulls first; each case's rows keep that order.
    auto key_column = detail::frame_key_column(std::move(cells.cells));
    // A CSV frame's copy takes the pandas dtype: an object column (Python
    // ints past uint64, booleans beside a gap, mixed cells) and a str one
    // become String, spelled by str().
    if (frame.csv_text && !dates) {
      const auto type = frame_column_type(log, "start_timestamp");
      if (type == DataFrameColumnType::kString || type == DataFrameColumnType::kObject)
        key_column.dtype = detail::FrameKeyDtype::kStr;
    }
    const auto ranks = detail::frame_key_polars_ranks(key_column);
    const auto past_int64 = [](const python::Scalar& cell) {
      return cell.kind == python::Scalar::Kind::kInt && !cell.negative &&
             (cell.digits.size() > 19 || (cell.digits.size() == 19 && cell.digits > "9223372036854775807"));
    };
    bool unsigned_start = false;
    if (!dates) {
      // The copy's dtype: an all-empty column Float64, a Boolean one with a
      // gap (object) String.
      const bool empty = std::all_of(key_column.cells.begin(), key_column.cells.end(), detail::frame_key_missing);
      const char* dtype = empty ? "f64" : detail::frame_key_polars_dtype(key_column.dtype);
      // read_csv's uint64 column (an int past int64, none negative): its
      // copy is UInt64, cast to Int64 beside the timestamp.
      if (key_column.dtype == detail::FrameKeyDtype::kInt64 &&
          std::any_of(key_column.cells.begin(), key_column.cells.end(), past_int64)) {
        dtype = "u64";
        unsigned_start = true;
      }
      const DataFrameColumn* timestamp = nullptr;
      for (const auto& entry : frame.columns)
        if (entry.role == FirstClassAttributeRole::kTimestamp) timestamp = &entry;
      const auto& names = columns ? *columns : frame.order;
      result.subtraction_error = detail::polars_frame_dfg_error(dtype, timestamp && timestamp->nanoseconds, names,
                                                        "case:concept:name", "concept:name", "time:timestamp",
                                                        "start_timestamp");
      result.business_hours_error = result.subtraction_error;
      // With business hours a numeric start resolves (max_horizontal casts
      // the timestamp to its dtype) and the business-time UDF gets that
      // number at the first pair: replace() fails (none without a pair).
      if (dtype == std::string_view("i64") || dtype == std::string_view("u64") || dtype == std::string_view("f64")) {
        result.business_hours_error.clear();
        for (const auto& trace : log.traces)
          if (trace.events.size() > 1) {
            result.business_hours_error =
                std::string("AttributeError: '") + (dtype == std::string_view("f64") ? "float" : "int") +
                "' object has no attribute 'replace'\n\nThis error occurred in the following expression:\n"
                "\tas_struct(\"time:timestamp\", \"start_timestamp_2\").python_udf()\n";
            break;
          }
      }
    }
    struct Row {
      std::size_t trace, event, rank, position;
      std::optional<ParsedExactTimestamp> instant;
      std::size_t flat;
    };
    std::vector<Row> rows;
    std::size_t flat = 0;
    for (std::size_t t = 0; t < log.traces.size(); ++t) {
      const auto& events = log.traces[t].events;
      result.rank[t].reserve(events.size());
      for (std::size_t e = 0; e < events.size(); ++e, ++flat) {
        result.rank[t].push_back(ranks[flat]);
        const auto input = events[e].input_order;
        // A CSV frame's row is its "@@index"; read_xes' frame row is the
        // event's input order (traces sharing a case id are merged in the
        // log, round IF), else its place in the log.
        const std::size_t position =
            frame.csv_text && input < frame.row_index.size() ? static_cast<std::size_t>(frame.row_index[input])
            : !frame.csv_text && own_timestamps                ? input
                                                               : flat;
        rows.push_back(Row{t, e, ranks[flat], position, parse_timestamp_exact(events[e].timestamp), flat});
      }
    }
    std::stable_sort(rows.begin(), rows.end(), [](const Row& lhs, const Row& rhs) { return lhs.position < rhs.position; });
    polars_sort::sort_unstable(rows, [&](const Row& lhs, const Row& rhs) {
      const auto& a = log.traces[lhs.trace].case_id;
      const auto& b = log.traces[rhs.trace].case_id;
      if (a != b) return a < b;
      if (lhs.rank != rhs.rank) return lhs.rank < rhs.rank;
      if (!lhs.instant || !rhs.instant) return !lhs.instant && rhs.instant;
      return std::tie(lhs.instant->seconds, lhs.instant->nanoseconds) <
             std::tie(rhs.instant->seconds, rhs.instant->nanoseconds);
    });
    for (const auto& entry : rows) result.order[entry.trace].push_back(entry.event);
    if (unsigned_start) {
      // With business hours the UInt64 start's strict cast to Int64 runs
      // over the pairs' later starts in the sorted order and fails on the
      // values past int64: Polars lists up to ten (two, an ellipsis and the
      // tenth or last beyond three).
      std::vector<std::string> failed;
      std::size_t failures = 0, values = 0;
      for (std::size_t i = 1; i < rows.size(); ++i) {
        if (rows[i].trace != rows[i - 1].trace) continue;
        ++values;
        const auto& cell = key_column.cells[rows[i].flat];
        if (!past_int64(cell)) continue;
        ++failures;
        if (failed.size() < 10) failed.push_back(cell.digits);
      }
      if (failures) {
        std::string listed;
        if (failed.size() <= 3) {
          for (std::size_t i = 0; i < failed.size(); ++i) listed += (i ? ", " : "") + failed[i];
        } else {
          listed = failed[0] + ", " + failed[1] + ", \xe2\x80\xa6 " + failed.back();
        }
        result.business_hours_error =
            "conversion from `u64` to `i64` failed in column 'start_timestamp_2' for " + std::to_string(failures) +
            " out of " + std::to_string(values) + " values: [" + listed + "]\n\n" +
            (failures > 10 ? "Did not show all failed cases as there were too many.\n\n" : "") +
            "This error occurred in the following expression:\n\tcol(\"start_timestamp_2\").strict_cast(Int64)\n"
            "while evaluating this larger expression:\n\tcol(\"start_timestamp_2\").strict_cast(Int64).max_horizontal("
            "[col(\"time:timestamp\").strict_cast(Int64)])\n";
      }
    }
    return result;
  }
  const auto ranks = detail::frame_key_pandas_ranks(cells);
  std::size_t row = 0;
  constexpr auto kLast = std::numeric_limits<std::int64_t>::max();
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& events = log.traces[t].events;
    struct Key {
      std::size_t rank;
      std::int64_t seconds;
      std::uint32_t nanoseconds;
      std::size_t input_order;
      std::size_t position;
    };
    std::vector<Key> keys;
    keys.reserve(events.size());
    result.rank[t].reserve(events.size());
    for (std::size_t e = 0; e < events.size(); ++e, ++row) {
      result.rank[t].push_back(ranks[row]);
      const auto instant = parse_timestamp_exact(events[e].timestamp);
      keys.push_back(Key{ranks[row], instant ? instant->seconds : kLast,
                         instant ? instant->nanoseconds : 0U, events[e].input_order, e});
    }
    std::stable_sort(keys.begin(), keys.end(), [](const Key& lhs, const Key& rhs) {
      return std::tie(lhs.rank, lhs.seconds, lhs.nanoseconds, lhs.input_order, lhs.position) <
             std::tie(rhs.rank, rhs.seconds, rhs.nanoseconds, rhs.input_order, rhs.position);
    });
    result.order[t].reserve(keys.size());
    for (const auto& key : keys) result.order[t].push_back(key.position);
  }
  return result;
}

DirectlyFollowsGraph frame_dfg_graph(const DirectlyFollowsGraph& graph, const EventLog& log,
                                     const FrameDfgStartOrder& order) {
  std::vector<std::vector<std::string_view>> cases(std::min(log.traces.size(), order.order.size()));
  detail::in_parallel_parts(cases.size(), kCasesPerPart, [&](std::size_t begin, std::size_t end) {
    for (std::size_t t = begin; t < end; ++t) {
      cases[t].reserve(order.order[t].size());
      for (const auto e : order.order[t]) cases[t].push_back(log.traces[t].events[e].activity);
    }
  });
  // Round LM-C258: the app draws the map without some of the steps, for which
  // it needs the cases' ways in this order where it is not that of the log.
  const bool keep_paths = log.dataframe_columns && log.dataframe_columns->blank_starts_at_end &&
                          std::any_of(order.order.begin(), order.order.end(), [](const auto& events) {
                            return !std::is_sorted(events.begin(), events.end());
                          });
  return graph.with_edges_from(cases, keep_paths);
}

std::vector<FrameDfgPair> frame_dfg_pairs(const EventLog& log, const FrameDfgStartOrder& order) {
  std::vector<std::size_t> traces(std::min(log.traces.size(), order.order.size()));
  std::iota(traces.begin(), traces.end(), std::size_t{0});
  std::stable_sort(traces.begin(), traces.end(), [&](std::size_t lhs, std::size_t rhs) {
    return log.traces[lhs].case_id < log.traces[rhs].case_id;
  });
  // Where each case's pairs begin, so that the cases are written side by side.
  std::vector<std::size_t> first(traces.size() + 1, 0);
  for (std::size_t at = 0; at < traces.size(); ++at) {
    const auto events = order.order[traces[at]].size();
    first[at + 1] = first[at] + (events > 1 ? events - 1 : 0);
  }
  std::vector<FrameDfgPair> pairs(first.back());
  detail::in_parallel_parts(traces.size(), kCasesPerPart, [&](std::size_t begin, std::size_t end) {
    for (std::size_t at = begin; at < end; ++at) {
      const auto t = traces[at];
      const auto& sequence = order.order[t];
      for (std::size_t i = 1; i < sequence.size(); ++i) {
        auto& pair = pairs[first[at] + i - 1];
        pair.trace = t;
        pair.previous = sequence[i - 1];
        pair.current = sequence[i];
        pair.previous_timestamp = order.starts_at_timestamp
                                      ? order.start[t][pair.previous]
                                      : parse_timestamp_exact(log.traces[t].events[pair.previous].timestamp);
        pair.current_start = order.start[t][pair.current];
        pair.seconds = std::numeric_limits<double>::quiet_NaN();
        if (order.polars) {
          // max_horizontal(start, timestamp) - timestamp, in whole seconds.
          pair.seconds = 0.0;
          if (pair.previous_timestamp && pair.current_start)
            if (const auto gap = detail::exact_gap(*pair.previous_timestamp, *pair.current_start);
                gap && gap->seconds > 0)
              pair.seconds = static_cast<double>(gap->seconds);
        } else if (pair.previous_timestamp && pair.current_start) {
          if (const auto gap = detail::exact_gap(*pair.previous_timestamp, *pair.current_start))
            pair.seconds = detail::dataframe_gap_seconds(*gap);
        }
      }
    }
  });
  return pairs;
}

}  // namespace minera
