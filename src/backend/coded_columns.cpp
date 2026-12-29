#include "coded_columns.hpp"

#include "dataframe_frame_in_place.hpp"
#include "frame_cells.hpp"
#include "key_places.hpp"
#include "minera/frame_keys.hpp"
#include "numpy_object_sort.hpp"
#include "parallel_parts.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <mutex>
#include <numeric>
#include <string_view>
#include <type_traits>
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
  std::vector<char> missing, negative_zero;
  std::size_t first_row = 0, last_row = 0;
};

// Where a column's cells are read (round PR). Building the frame of every
// event, for a cell or three of it, took most of the time of the tools that
// read numbers; a table's events hold nearly every cell as the frame does.
struct Source {
  enum class Kind {
    kFrame,      // the frame's rows
    kCase,       // the case's place
    kAttribute,  // the event's attributes
    kTime,       // the event's time, as its column holds it
    kOwnTime,    // the event's time under "time:timestamp"
    kCaseId,
    kResource,
    kLifecycle,
    kLabel,      // the activity as text
    kActivity,   // the activity, typed under its own header
  };
  Kind kind = Kind::kFrame;
  DataFrameColumn column;
};

// Where each of the columns `names` is read. A table's (CSV) only: an XES
// event's cells are typed one by one.
std::vector<Source> sources_of(const EventLog& log, const std::vector<std::string>& names,
                               const std::vector<CodedColumn*>& columns) {
  using Kind = Source::Kind;
  std::vector<Source> sources(names.size());
  for (std::size_t c = 0; c < names.size(); ++c)
    if (columns[c]->cases) sources[c].kind = Kind::kCase;
  const auto& frame = *log.dataframe_columns;
  if (!frame.csv_text) return sources;
  // The headers the activities were read from: one, but for joined logs.
  std::set<std::string> activity_keys;
  const std::string* last = nullptr;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events)
      if (const auto& key = event.activity_source_key.str(); &key != last) {
        activity_keys.insert(key);
        last = &key;
      }
  for (std::size_t c = 0; c < names.size(); ++c) {
    auto& source = sources[c];
    const auto& name = names[c];
    if (source.kind == Kind::kCase || name.empty() || name.starts_with("case:")) continue;
    if (name == "concept:name") {
      source.kind = Kind::kLabel;
    } else if (activity_keys.contains(name)) {
      if (activity_keys.size() > 1) continue;
      source.kind = Kind::kActivity;
      source.column.key = name;
      source.column.type = frame.activity_type;
    } else {
      const auto named = [&](const DataFrameColumn& column) { return column.key == name; };
      const auto found = std::find_if(frame.columns.begin(), frame.columns.end(), named);
      if (found == frame.columns.end()) {
        if (name == "time:timestamp") source.kind = Kind::kOwnTime;
      } else if (std::find_if(found + 1, frame.columns.end(), named) == frame.columns.end()) {
        source.column = *found;
        switch (found->role) {
          case FirstClassAttributeRole::kNone: source.kind = Kind::kAttribute; break;
          case FirstClassAttributeRole::kCaseId: source.kind = Kind::kCaseId; break;
          case FirstClassAttributeRole::kTimestamp: source.kind = Kind::kTime; break;
          case FirstClassAttributeRole::kResource: source.kind = Kind::kResource; break;
          case FirstClassAttributeRole::kLifecycle: source.kind = Kind::kLifecycle; break;
          default: break;
        }
      }
    }
    // Times are told apart row by row, and only the event's own are quick.
    const bool times = source.kind == Kind::kTime || source.kind == Kind::kOwnTime;
    if (times != columns[c]->times || (!times && source.column.type == DataFrameColumnType::kDate)) source.kind = Kind::kFrame;
  }
  return sources;
}

bool is_negative_zero(const python::Scalar& value) {
  return value.kind == python::Scalar::Kind::kFloat && value.real == 0.0 && std::signbit(value.real);
}

// The codes one thread gives a column's texts. A text is looked up by where it
// stands first: a table's repeated values share one cell (SharedCell).
class TextCodes {
 public:
  TextCodes(const Source& source, std::vector<python::Scalar>& values, char& negative_zero)
      : source_(source), values_(values), negative_zero_(negative_zero), recent_(kSlots) {}

  std::uint32_t of(const std::string& text) {
    auto& slot = recent_[(reinterpret_cast<std::uintptr_t>(&text) >> 4) * 0x9E3779B97F4A7C15ULL >> (64 - kSlotBits)];
    if (slot.first != &text) slot = {&text, look_up(text)};
    return slot.second;
  }

 private:
  std::uint32_t look_up(const std::string& text) {
    const auto [at, added] = codes_.try_emplace(text, CodedColumn::kMissing);
    if (!added) return at->second;
    // The activity is a text whatever it reads like.
    auto value = source_.kind == Source::Kind::kLabel ? std::optional(python::text(text)) : csv_cell_scalar(source_.column, text);
    if (!value) return CodedColumn::kMissing;
    if (is_negative_zero(*value)) negative_zero_ = 1;
    const auto next = static_cast<std::uint32_t>(values_.size());
    // Texts that differ may say one number: 1 and 1.0.
    const auto code = value->kind == python::Scalar::Kind::kText
                          ? next : numbers_.try_emplace(python::identity(*value), next).first->second;
    if (code == next) values_.push_back(std::move(*value));
    return at->second = code;
  }

  static constexpr std::size_t kSlotBits = 12, kSlots = std::size_t{1} << kSlotBits;
  const Source& source_;
  std::vector<python::Scalar>& values_;
  char& negative_zero_;
  std::vector<std::pair<const std::string*, std::uint32_t>> recent_;
  std::unordered_map<std::string_view, std::uint32_t> codes_;
  std::unordered_map<std::string, std::uint32_t> numbers_;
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
  // The columns' types are the log's: an event of each of a few cases names
  // the same as all of them (a bool column's gaps are no matter here).
  const auto head = dataframe_frame_part(log, 0, std::min<std::size_t>(log.traces.size(), 1), &keys, 1);
  for (std::size_t c = 0; c < names.size(); ++c) {
    auto& column = result.columns[names[c]];
    columns.push_back(&column);
    if (names[c] == "case:concept:name") {
      column.cases = true;
    } else {
      column.times = frame_column_type(head, names[c]) == DataFrameColumnType::kDate;
    }
    if (column.times) column.instants.assign(result.rows, CodedColumn::kNoTime);
    else column.codes.assign(result.rows, CodedColumn::kMissing);
  }

  const auto sources = sources_of(log, names, columns);
  std::set<std::string> framed;
  bool from_events = false, from_attributes = false;
  for (std::size_t c = 0; c < names.size(); ++c) {
    const auto kind = sources[c].kind;
    if (kind == Source::Kind::kFrame) framed.insert(names[c]);
    else from_events = true;
    from_attributes = from_attributes || kind == Source::Kind::kAttribute || kind == Source::Kind::kOwnTime;
  }

  std::vector<Part> parts;
  std::mutex parts_mutex;
  std::atomic<bool> declined{false};
  in_parallel_parts(log.traces.size(), 2000, [&](std::size_t begin, std::size_t end) {
    Part own;
    own.values.resize(names.size());
    own.missing.assign(names.size(), 0);
    own.negative_zero.assign(names.size(), 0);
    own.first_row = result.case_rows[begin];
    own.last_row = result.case_rows[end];
    // The columns read from the events.
    using Kind = Source::Kind;
    std::vector<TextCodes> texts;
    texts.reserve(names.size());
    for (std::size_t c = 0; c < names.size(); ++c) texts.emplace_back(sources[c], own.values[c], own.negative_zero[c]);
    constexpr std::size_t kElsewhere = static_cast<std::size_t>(-1);
    KeyPlaces<std::size_t> places;
    const auto column_of = [&](const std::string& key) {
      const auto found = std::lower_bound(names.begin(), names.end(), key);
      const auto c = static_cast<std::size_t>(found - names.begin());
      return found != names.end() && *found == key &&
                     (sources[c].kind == Kind::kAttribute || sources[c].kind == Kind::kOwnTime)
                 ? c : kElsewhere;
    };
    std::vector<const std::string*> cells(names.size(), nullptr);
    const auto read_events = [&](std::size_t t) {
      auto row = result.case_rows[t];
      for (const auto& event : log.traces[t].events) {
        if (from_attributes) {
          std::size_t place = 0;
          for (const auto& attribute : event.attributes) {
            const auto c = places.at(place++, attribute.key, column_of);
            if (c == kElsewhere) continue;
            // A time beside the event's own.
            if (sources[c].kind == Kind::kOwnTime) return false;
            if (!attribute.is_null) cells[c] = &attribute.value;
          }
        }
        for (std::size_t c = 0; c < names.size(); ++c) {
          auto& column = *columns[c];
          const std::string* text = nullptr;
          switch (sources[c].kind) {
            case Kind::kFrame: continue;
            case Kind::kCase: column.codes[row] = static_cast<std::uint32_t>(t); continue;
            case Kind::kAttribute: text = std::exchange(cells[c], nullptr); break;
            case Kind::kCaseId:
              if (event.has_case_id() && event.case_id_state != FirstClassAttributeState::kNull) text = &event.case_id;
              break;
            case Kind::kResource:
              if (event.resource_state == FirstClassAttributeState::kPresent && !event.resource.empty()) text = &event.resource;
              break;
            case Kind::kLifecycle:
              if (event.lifecycle_state == FirstClassAttributeState::kPresent && !event.lifecycle.empty()) text = &event.lifecycle;
              break;
            case Kind::kLabel:
            case Kind::kActivity:
              if (event.has_activity()) text = &event.activity;
              break;
            case Kind::kTime:
            case Kind::kOwnTime: {
              const bool own_time = sources[c].kind == Kind::kOwnTime;
              std::optional<ParsedExactTimestamp> date;
              if (event.has_timestamp() && (own_time || event.timestamp_state != FirstClassAttributeState::kNull))
                date = parse_timestamp_exact(event.timestamp);
              // The column's dates are those of the years 1 to 9999.
              if (date && !own_time && (date->seconds < -62135596800 || date->seconds >= 253402300800)) date.reset();
              if (!date) {
                own.missing[c] = 1;
                continue;
              }
              const auto instant = nanoseconds_in_reach(*date);
              if (!instant) return false;
              column.instants[row] = *instant;
              continue;
            }
          }
          const auto code = text ? texts[c].of(*text) : CodedColumn::kMissing;
          if (code == CodedColumn::kMissing) own.missing[c] = 1;
          else column.codes[row] = code;
        }
        ++row;
      }
      return true;
    };
    std::vector<std::unordered_map<std::string, std::uint32_t>> seen(names.size());
    const auto read_frame = [&](std::size_t first, std::size_t last) {
      const auto frame = dataframe_frame_part(log, first, last, &framed);
      for (std::size_t t = first; t < last; ++t) {
        const auto& trace = frame.traces[t - first];
        auto row = result.case_rows[t];
        for (const auto& event : trace.events) {
          for (std::size_t c = 0; c < names.size(); ++c) {
            if (sources[c].kind != Kind::kFrame) continue;
            auto& column = *columns[c];
            const auto cell = frame_row_scalar(frame, trace, event, names[c]);
            if (!cell || python::is_missing(*cell)) {
              own.missing[c] = 1;
              continue;
            }
            const bool date = cell->kind == python::Scalar::Kind::kDate;
            if (date != column.times) return false;
            if (date) {
              const auto instant = nanoseconds_in_reach(cell->date);
              if (!instant) return false;
              column.instants[row] = *instant;
              continue;
            }
            if (is_negative_zero(*cell)) own.negative_zero[c] = 1;
            const auto [at, added] =
                seen[c].try_emplace(python::identity(*cell), static_cast<std::uint32_t>(own.values[c].size()));
            if (added) own.values[c].push_back(*cell);
            column.codes[row] = at->second;
          }
          ++row;
        }
      }
      return true;
    };
    constexpr std::size_t kCasesAtOnce = 1000;
    for (std::size_t first = begin; first < end; first += kCasesAtOnce) {
      if (declined.load(std::memory_order_relaxed)) return;
      const auto last = std::min(end, first + kCasesAtOnce);
      bool read = framed.empty() || read_frame(first, last);
      for (std::size_t t = first; read && from_events && t < last; ++t) read = read_events(t);
      if (!read) declined = true;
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
    for (const auto& part : parts) {
      column.missing = column.missing || part.missing[c];
      column.negative_zero = column.negative_zero || part.negative_zero[c];
    }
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
    std::vector<KeyedRow<std::decay_t<decltype(of(none))>>> present;
    present.reserve(coded.rows);
    for (std::uint32_t row = 0; row < coded.rows; ++row) {
      if (values[row] == none) missing.push_back(row);
      else present.push_back({of(values[row]), row});
    }
    numpy_quick_sort_rows(present);
    for (const auto& one : present) rows.push_back(one.row);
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
