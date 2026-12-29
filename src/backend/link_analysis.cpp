#include "minera/activity_alias.hpp"
#include "minera/link_analysis.hpp"

#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"
#include "minera/timestamp.hpp"
#include "frame_cells.hpp"
#include "python_scalar.hpp"
#include "numpy_object_sort.hpp"
#include "coded_columns.hpp"
#include "pandas_merge_order.hpp"
#include "parallel_parts.hpp"

#include <optional>

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <numeric>
#include <set>
#include <stdexcept>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <utility>
#include <vector>

namespace minera {
namespace {

// A CPython (3.11) set of row numbers (non-negative ints hash to
// themselves), modelled for its iteration order (round DS): add probes
// linearly within ten slots when they fit, then perturbs (i * 5 + 1 +
// perturb, perturb >>= 5), and grows to the smallest power of two above
// four times its size once filled to 3/5; a copy (`set_copy`) merges into
// an empty set, which takes the other's slots as they are when the tables
// match in size and reinserts them in table order otherwise; a merge first
// presizes for both sets' sizes (no overlap assumed) when that would fill it
// to 3/5, then adds the other's keys in table order. There are no deletions,
// so no dummy slots.
class RowSet {
 public:
  RowSet() : table_(8) {}

  [[nodiscard]] std::size_t size() const noexcept { return used_; }

  void add(std::size_t key) {
    const auto mask = table_.size() - 1;
    std::size_t perturb = key;
    std::size_t i = key & mask;
    while (true) {
      std::size_t probes = i + 9 <= mask ? 9 : 0;
      for (std::size_t j = i;; ++j) {
        auto& slot = table_[j];
        if (!slot.used) {
          slot = {key, true};
          ++used_;
          if (++fill_ * 5 >= mask * 3) resize(used_ > 50000 ? used_ * 2 : used_ * 4);
          return;
        }
        if (slot.key == key) return;
        if (probes == 0) break;
        --probes;
      }
      perturb >>= 5;
      i = (i * 5 + 1 + perturb) & mask;
    }
  }

  // set.union(other) (a copy of this set, then a merge of `other`); the
  // union with itself only copies.
  [[nodiscard]] RowSet united(const RowSet& other) const {
    RowSet result;
    result.merge(*this);
    if (&other != this) result.merge(other);
    return result;
  }

  // The keys in iteration (table) order.
  [[nodiscard]] std::vector<std::size_t> order() const {
    std::vector<std::size_t> keys;
    for (const auto& slot : table_)
      if (slot.used) keys.push_back(slot.key);
    return keys;
  }

 private:
  struct Slot {
    std::size_t key = 0;
    bool used = false;
  };

  static void insert_clean(std::vector<Slot>& table, std::size_t key) {
    const auto mask = table.size() - 1;
    std::size_t perturb = key;
    std::size_t i = key & mask;
    while (true) {
      std::size_t probes = i + 9 <= mask ? 9 : 0;
      for (std::size_t j = i;; ++j) {
        if (!table[j].used) {
          table[j] = {key, true};
          return;
        }
        if (probes == 0) break;
        --probes;
      }
      perturb >>= 5;
      i = (i * 5 + 1 + perturb) & mask;
    }
  }

  void resize(std::size_t minused) {
    std::size_t size = 8;
    while (size <= minused) size <<= 1;
    // The 8-slot table stays in place when it has no dummies.
    if (size == 8 && table_.size() == 8) return;
    std::vector<Slot> grown(size);
    for (const auto& slot : table_)
      if (slot.used) insert_clean(grown, slot.key);
    table_ = std::move(grown);
    fill_ = used_;
  }

  void merge(const RowSet& other) {
    if (&other == this || other.used_ == 0) return;
    if ((fill_ + other.used_) * 5 >= (table_.size() - 1) * 3) resize((used_ + other.used_) * 2);
    if (fill_ == 0 && table_.size() == other.table_.size()) {
      table_ = other.table_;
      fill_ = other.fill_;
      used_ = other.used_;
      return;
    }
    if (fill_ == 0) {
      for (const auto& slot : other.table_)
        if (slot.used) insert_clean(table_, slot.key);
      fill_ = used_ = other.used_;
      return;
    }
    for (const auto& slot : other.table_)
      if (slot.used) add(slot.key);
  }

  std::vector<Slot> table_;
  std::size_t fill_ = 0;
  std::size_t used_ = 0;
};

// An event in the order the links are looked for. What is read of it stays
// where it was read, at `input_index` (round MZ: with its values in the row
// itself, a big log's rows were moved about for longer than they were read).
struct Row {
  const Trace* trace = nullptr;
  const Event* event = nullptr;
  std::size_t trace_index = 0;
  std::size_t event_index = 0;
  std::size_t input_index = 0;
  std::size_t index = 0;
};

using Cells = std::vector<std::optional<python::Scalar>>;

std::string value_for(const Trace& trace, const Event& event,
                      std::size_t event_index, std::string_view column) {
  if (column == "case_id" || column == "case:concept:name" ||
      column == "case")
    return trace.case_id;
  if (activity_alias_key(column) || column == "concept:name") return event.activity;
  if (column == "timestamp" || column == "time:timestamp")
    return event.timestamp;
  if (column == "resource" || column == "org:resource") return event.resource;
  if (column == "lifecycle" || column == "lifecycle:transition")
    return event.lifecycle;
  if (column == "input_order") return std::to_string(event.input_order);
  if (column == "event_index") return std::to_string(event_index);

  if (const auto* value = event.attribute(column)) return *value;
  std::string_view trace_column = column;
  if (trace_column.starts_with("case:")) trace_column.remove_prefix(5);
  if (const auto* value = trace.attribute(trace_column)) return *value;
  if (const auto* value = trace.attribute(column)) return *value;
  return {};
}

bool is_builtin_column(std::string_view column) {
  return column == "case_id" || column == "case:concept:name" ||
         column == "case" || activity_alias_key(column) ||
         column == "concept:name" || column == "timestamp" ||
         column == "time:timestamp" || column == "resource" ||
         column == "org:resource" || column == "lifecycle" ||
         column == "lifecycle:transition" || column == "input_order" ||
         column == "event_index";
}

void validate_column(const EventLog& log, std::string_view column,
                     std::string_view option_name) {
  if (column.empty())
    throw std::invalid_argument(std::string(option_name) +
                                " must not be empty");
  if (is_builtin_column(column)) return;
  for (const auto& trace : log.traces) {
    if (trace.attribute(column) != nullptr) return;
    std::string_view stripped = column;
    if (stripped.starts_with("case:")) stripped.remove_prefix(5);
    if (trace.attribute(stripped) != nullptr) return;
    for (const auto& event : trace.events) {
      if (event.attribute(column) != nullptr) return;
    }
  }
  throw std::invalid_argument(std::string(option_name) +
                              " does not exist in the event log");
}

bool is_reserved_index_field(std::string_view column) {
  return column == "trace_index" || column == "event_index" ||
         column == "case_id" || column == "activity" ||
         column == "timestamp" || column == "value";
}

LinkAnalysisEvent event_ref(const Row& row, std::string value) {
  return {row.index, row.trace_index, row.event_index, row.trace->case_id,
          row.event->activity, row.event->timestamp, std::move(value)};
}

void write_json_string(std::string& out, std::string_view value) {
  out += '"';
  std::size_t plain = 0;
  for (std::size_t at = 0; at < value.size(); ++at) {
    const char c = value[at];
    if (c != '"' && c != '\\' && static_cast<unsigned char>(c) >= 0x20) continue;
    out.append(value, plain, at - plain);
    plain = at + 1;
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default: {
        constexpr char hex[] = "0123456789abcdef";
        out += "\\u00";
        out += hex[(static_cast<unsigned char>(c) >> 4) & 0xF];
        out += hex[static_cast<unsigned char>(c) & 0xF];
      }
    }
  }
  out.append(value, plain);
  out += '"';
}

void write_event(std::string& out, const LinkAnalysisEvent& event,
                 std::string_view index_column) {
  const auto index = std::to_string(event.index);
  out += "{\"index\":";
  out += index;
  if (index_column != "index") {
    out += ',';
    write_json_string(out, index_column);
    out += ':';
    out += index;
  }
  out += ",\"trace_index\":";
  out += std::to_string(event.trace_index);
  out += ",\"event_index\":";
  out += std::to_string(event.event_index);
  out += ",\"case_id\":";
  write_json_string(out, event.case_id);
  out += ",\"activity\":";
  write_json_string(out, event.activity);
  out += ",\"timestamp\":";
  write_json_string(out, event.timestamp);
  out += ",\"value\":";
  write_json_string(out, event.value);
  out += '}';
}


// ---------------------------------------------------------------- frames
// Round CR: on an upload pm4py's link analysis reads the frame (observed
// black-box): it sorts the rows by the sorting column's typed cells
// (missing cells last), numbers them, and merges the frame with itself on
// out_column = in_column, which pandas refuses for some dtype pairs and
// otherwise matches as Python values (1, 1.0 and True alike; missing cells
// match each other).

struct FrameColumn {
  std::string name;
  std::optional<DataFrameColumnType> type;
  std::string dtype;  // pandas' name of the dtype
};

std::string frame_column_name(std::string_view column) {
  if (column == "case_id") return "case:concept:name";
  if (activity_alias_key(column)) return "concept:name";
  if (column == "timestamp") return "time:timestamp";
  if (column == "resource") return "org:resource";
  if (column == "lifecycle") return "lifecycle:transition";
  return std::string(column);
}

FrameColumn frame_column(const EventLog& frame, const std::set<std::string>& keys, std::string_view requested) {
  FrameColumn column;
  column.name = frame_column_name(requested);
  if (!keys.contains(column.name)) throw std::invalid_argument("KeyError: '" + column.name + "'");
  column.type = frame_column_type(frame, column.name);
  const bool csv = frame.dataframe_columns && frame.dataframe_columns->csv_text;
  switch (column.type.value_or(DataFrameColumnType::kString)) {
    case DataFrameColumnType::kInt64: column.dtype = "int64"; break;
    case DataFrameColumnType::kFloat64: column.dtype = "float64"; break;
    case DataFrameColumnType::kBool: column.dtype = "bool"; break;
    case DataFrameColumnType::kObject: column.dtype = "object"; break;
    case DataFrameColumnType::kDate: column.dtype = "datetime64[us, UTC]"; break;
    case DataFrameColumnType::kString:
      column.dtype = csv && (column.name == "concept:name" || column.name == "case:concept:name") ? "string" : "str";
      break;
  }
  return column;
}

// pandas' merge key check (_maybe_coerce_merge_keys) for the dtypes an
// upload's frame holds.
void check_merge_keys(const FrameColumn& left, const FrameColumn& right, const std::vector<std::optional<python::Scalar>>& left_cells,
                      const std::vector<std::optional<python::Scalar>>& right_cells) {
  using T = DataFrameColumnType;
  const auto lt = left.type.value_or(T::kString), rt = right.type.value_or(T::kString);
  if (left.dtype == right.dtype) return;
  const auto fail = [&] {
    throw std::invalid_argument("ValueError: You are trying to merge on " + left.dtype + " and " + right.dtype +
                                " columns for key '" + left.name + "'. If you wish to proceed you should use pd.concat");
  };
  const auto numeric = [](T t) { return t == T::kInt64 || t == T::kFloat64 || t == T::kBool; };
  const auto textual = [](T t) { return t == T::kString || t == T::kObject; };
  if (numeric(lt) && numeric(rt)) return;  // same kind, int and float, or cast to object
  if ((textual(lt) && rt == T::kBool) || (lt == T::kBool && textual(rt))) return;
  if ((textual(lt) && numeric(rt)) || (numeric(lt) && textual(rt))) {
    // lib.infer_dtype(skipna=False): a str column "string" (an object
    // column of strs too, "mixed" beside other values); numbers
    // "integer"/"floating" ("mixed-integer-float" never arises here).
    const auto inferred = [](T t, const std::vector<std::optional<python::Scalar>>& cells) -> std::string {
      if (t == T::kInt64) return "integer";
      if (t == T::kFloat64) return "floating";
      if (t == T::kBool) return "boolean";
      if (cells.empty()) return "empty";
      bool text = true, ints = true, bools = true;
      for (const auto& cell : cells) {
        const auto kind = cell ? cell->kind : python::Scalar::Kind::kFloat;
        const bool missing = !cell || python::is_missing(*cell);
        if (missing || kind != python::Scalar::Kind::kText) text = false;
        if (missing || kind != python::Scalar::Kind::kInt) ints = false;
        if (missing || kind != python::Scalar::Kind::kBool) bools = false;
      }
      if (text) return "string";
      if (ints) return "integer";
      if (bools) return "boolean";
      return "mixed";
    };
    static const std::set<std::string> bool_types = {"integer", "mixed-integer", "boolean", "empty"};
    static const std::set<std::string> string_types = {"string", "unicode", "mixed", "bytes", "empty"};
    const auto a = inferred(lt, left_cells), b = inferred(rt, right_cells);
    if (bool_types.contains(a) && bool_types.contains(b)) return;
    if (string_types.contains(a) != string_types.contains(b)) fail();
    return;
  }
  if ((lt == T::kDate) != (rt == T::kDate)) fail();
}

std::string cell_text(const std::optional<python::Scalar>& cell, const FrameColumn& column) {
  if (!cell || python::is_missing(*cell)) return column.type == DataFrameColumnType::kDate ? "NaT" : "nan";
  return python::str(*cell);
}

// The link columns of an upload as numbers (coded_columns.hpp, round PM), where
// they are plain: both texts, or both ints and floats. The frame's rows with a
// cell and a text for each took 700 bytes an event, so the search for links in
// 6.8 million events ran out of memory before it could say anything.
struct CodedLinks {
  detail::CodedColumns columns;
  FrameColumn out, in;
  std::vector<std::uint32_t> order;  // the rows as sorted
  std::vector<std::uint32_t> activity;  // by row, the place in `activities`
  std::vector<std::string> activities;
  // By code: the value, and the number both sides know it by.
  std::vector<python::Scalar> out_scalars, in_scalars;
  std::vector<std::size_t> out_numbers, in_numbers;
};

std::optional<CodedLinks> coded_links(const EventLog& log, const LinkAnalysisOptions& options) {
  using T = DataFrameColumnType;
  const auto out = frame_column_name(options.out_column), in = frame_column_name(options.in_column),
             sorting = frame_column_name(options.sorting_column);
  const std::string label = "concept:name";
  auto coded = detail::coded_columns(log, {out, in, sorting, label});
  if (!coded || !coded->rows) return std::nullopt;
  const auto& by = coded->at(sorting);
  if (by.cases || !by.one_kind) return std::nullopt;
  // The columns' types are the log's: a row of each different value names them.
  const auto scalars = [&](const std::string& name, FrameColumn& column) -> std::optional<std::vector<python::Scalar>> {
    const auto& codes = coded->at(name);
    if (codes.times) return std::nullopt;
    const auto frame = dataframe_frame_event_log(
        detail::log_of_rows(log, *coded, detail::alike_rows(*coded, {&codes})), std::set<std::string>{name});
    column = frame_column(frame, frame_keys(frame, FrameKeyScope::kDataFrame), name);
    const auto type = column.type.value_or(T::kString);
    if (type != T::kString && type != T::kInt64 && type != T::kFloat64) return std::nullopt;
    // 0.0 and -0.0 are one value with two texts.
    if (codes.negative_zero) return std::nullopt;
    auto values = codes.values;
    if (codes.cases) {
      for (const auto& trace : frame.traces) {
        auto cell = frame_row_scalar(frame, trace, trace.events.front(), name);
        if (!cell || python::is_missing(*cell)) return std::nullopt;
        values.push_back(std::move(*cell));
      }
      if (values.size() + 1 != coded->case_rows.size()) return std::nullopt;
    }
    for (const auto& value : values) {
      const bool text = value.kind == python::Scalar::Kind::kText;
      if (text != (type == T::kString)) return std::nullopt;
      if (codes.cases && type == T::kFloat64 && python::equal(value, python::integer(0))) return std::nullopt;
    }
    return values;
  };
  CodedLinks result;
  auto left = scalars(out, result.out);
  if (!left) return std::nullopt;
  result.out_scalars = std::move(*left);
  if (out == in) {
    result.in = result.out;
  } else {
    auto right = scalars(in, result.in);
    if (!right) return std::nullopt;
    result.in_scalars = std::move(*right);
    if ((result.out.type.value_or(T::kString) == T::kString) != (result.in.type.value_or(T::kString) == T::kString))
      return std::nullopt;
  }
  std::unordered_map<std::string, std::size_t> numbers;
  const auto number = [&](const std::vector<python::Scalar>& values) {
    std::vector<std::size_t> own;
    own.reserve(values.size());
    for (const auto& value : values) own.push_back(numbers.try_emplace(python::identity(value), numbers.size()).first->second);
    return own;
  };
  result.out_numbers = number(result.out_scalars);
  result.in_numbers = number(result.in_scalars);
  result.order = detail::sorted_rows(*coded, by);
  if (auto& activity = coded->columns.at(label); !activity.missing && !activity.cases) {
    result.activity = activity.codes;
    for (const auto& value : activity.values) result.activities.push_back(value.text);
  } else {
    std::unordered_map<std::string_view, std::uint32_t> known;
    result.activity.reserve(coded->rows);
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events) {
        const auto [at, added] = known.try_emplace(event.activity, static_cast<std::uint32_t>(known.size()));
        if (added) result.activities.push_back(event.activity);
        result.activity.push_back(at->second);
      }
  }
  std::erase_if(coded->columns, [&](const auto& column) { return column.first != out && column.first != in; });
  result.columns = std::move(*coded);
  return result;
}

// Whether the merge keeps more pairs than `bound`, before they are listed: the
// pairs of one busy value alone may be billions.
template <typename Key>
bool more_links_than(const std::vector<std::optional<Key>>& out_keys, const std::vector<std::optional<Key>>& in_keys,
                     const LinkAnalysisOptions& options) {
  // A missing key matches a missing one.
  std::unordered_map<Key, std::size_t> met;
  std::size_t missing = 0, links = 0;
  const auto met_with = [&](const std::optional<Key>& key) -> std::size_t {
    if (!key) return missing;
    const auto found = met.find(*key);
    return found == met.end() ? 0 : found->second;
  };
  const auto meet = [&](const std::optional<Key>& key) { ++(key ? met[*key] : missing); };
  if (!options.look_forward)
    for (const auto& key : in_keys) meet(key);
  for (std::size_t row = out_keys.size(); row-- > 0;) {
    const auto targets = met_with(out_keys[row]);
    links += options.keep_first_occurrence ? std::min<std::size_t>(targets, 1) : targets;
    if (links > options.max_links) return true;
    if (options.look_forward) meet(in_keys[row]);
  }
  return false;
}

}  // namespace

LinkAnalysisResult discover_link_analysis(const EventLog& log,
                                          const LinkAnalysisOptions& options) {
  std::optional<EventLog> frame;
  std::optional<CodedLinks> coded;
  if (log.dataframe_columns) {
    const auto keys = detail::frame_keys_of_log(log);
    if (keys.contains(frame_column_name(options.out_column)) && keys.contains(frame_column_name(options.in_column)) &&
        keys.contains(frame_column_name(options.sorting_column)))
      coded = coded_links(log, options);
  }
  if (log.dataframe_columns && !coded) {
    // Only the three columns read are framed (Road Traffic Fines' whole
    // frame took 11 s and 4 GB; round LV). The key checks read the frame's
    // columns, which name every column.
    frame = dataframe_frame_event_log(
        log, std::set<std::string>{frame_column_name(options.out_column), frame_column_name(options.in_column),
                                   frame_column_name(options.sorting_column)});
    if (frame->traces.size() != log.traces.size()) frame.reset();
  }
  if (!frame && !coded) {
    validate_column(log, options.out_column, "link_analysis_out_column");
    validate_column(log, options.in_column, "link_analysis_in_column");
    validate_column(log, options.sorting_column,
                    "link_analysis_sorting_column");
  }
  if (options.index_column.empty())
    throw std::invalid_argument("link_analysis_index_column must not be empty");
  if (is_reserved_index_field(options.index_column))
    throw std::invalid_argument(
        "link_analysis_index_column collides with a link endpoint field");
  if (options.max_links == 0)
    throw std::invalid_argument("link_analysis_max_links must be positive");

  std::vector<Row> rows;
  rows.reserve(log.event_count());
  for (std::size_t trace_index = 0; trace_index < log.traces.size();
       ++trace_index) {
    const auto& trace = log.traces[trace_index];
    for (std::size_t event_index = 0; event_index < trace.events.size();
         ++event_index)
      rows.push_back({&trace, &trace.events[event_index], trace_index, event_index, rows.size(), 0});
  }
  const std::size_t count = rows.size();
  constexpr std::size_t kRowsPerThread = 16384;
  // What the link columns hold for each row, by its input_index: an upload's
  // typed cells (one list where both are the same column), any other log's
  // texts.
  std::optional<FrameColumn> out, in;
  Cells out_cells, own_in_cells;
  std::vector<std::string> out_values, in_values;
  bool merge_numeric = false, out_dates = false, in_dates = false, one_column = false;
  if (coded) {
    out = coded->out;
    in = coded->in;
    one_column = out->name == in->name;
    merge_numeric = out->type.value_or(DataFrameColumnType::kString) != DataFrameColumnType::kString;
    std::vector<Row> sorted;
    sorted.reserve(count);
    for (const auto row : coded->order) sorted.push_back(rows[row]);
    rows = std::move(sorted);
    coded->order = {};
  } else if (frame) {
    // The frame's rows in its row order (an XES upload's file order).
    std::vector<std::size_t> offsets(frame->traces.size() + 1, 0);
    for (std::size_t t = 0; t < frame->traces.size(); ++t) offsets[t + 1] = offsets[t] + frame->traces[t].events.size();
    std::vector<Row> ordered;
    ordered.reserve(count);
    for (const auto& frame_row : frame_rows(*frame)) {
      const auto t = static_cast<std::size_t>(&frame_row.trace - frame->traces.data());
      const auto e = static_cast<std::size_t>(&frame_row.event - frame_row.trace.events.data());
      ordered.push_back(rows[offsets[t] + e]);
      ordered.back().input_index = ordered.size() - 1;
    }
    rows = std::move(ordered);
    const auto keys = frame_keys(*frame, FrameKeyScope::kDataFrame);
    out = frame_column(*frame, keys, options.out_column);
    in = frame_column(*frame, keys, options.in_column);
    const auto sorting = frame_column(*frame, keys, options.sorting_column);
    one_column = out->name == in->name;
    Cells sorting_cells(rows.size());
    out_cells.resize(rows.size());
    if (!one_column) own_in_cells.resize(rows.size());
    detail::in_parallel_parts(rows.size(), kRowsPerThread, [&](std::size_t first, std::size_t last) {
      for (std::size_t i = first; i < last; ++i) {
        const auto& trace = frame->traces[rows[i].trace_index];
        const auto& event = trace.events[rows[i].event_index];
        out_cells[i] = frame_scalar(*frame, trace, event, out->name, FrameKeyScope::kDataFrame);
        if (!one_column) own_in_cells[i] = frame_scalar(*frame, trace, event, in->name, FrameKeyScope::kDataFrame);
        sorting_cells[i] = frame_scalar(*frame, trace, event, sorting.name, FrameKeyScope::kDataFrame);
        if (sorting_cells[i] && python::is_missing(*sorting_cells[i])) sorting_cells[i].reset();
      }
    });
    // pandas sorts first, then merges. sort_values (nargsort) argsorts the
    // present cells with numpy's default quicksort, so equal cells come out
    // in its partition order (from 17 cells on), then the missing ones
    // follow in row order.
    std::vector<std::size_t> present, missing;
    for (std::size_t i = 0; i < rows.size(); ++i) (sorting_cells[i] ? present : missing).push_back(i);
    std::vector<std::size_t> order;
    try {
      order = detail::numpy_object_quick_argsort(present.size(), [&](std::size_t a, std::size_t b) {
        return python::compare(*sorting_cells[present[a]], *sorting_cells[present[b]]);
      });
    } catch (const python::TypeError& error) {
      throw std::invalid_argument(std::string("TypeError: ") + error.what());
    }
    std::vector<Row> sorted;
    sorted.reserve(rows.size());
    for (const auto i : order) sorted.push_back(rows[present[i]]);
    for (const auto i : missing) sorted.push_back(rows[i]);
    rows = std::move(sorted);
    check_merge_keys(*out, *in, out_cells, one_column ? out_cells : own_in_cells);
    using T = DataFrameColumnType;
    const auto lt = out->type.value_or(T::kString), rt = in->type.value_or(T::kString);
    const auto numeric_type = [](T t) { return t == T::kInt64 || t == T::kFloat64 || t == T::kBool || t == T::kDate; };
    // int, float, bool and datetime keys merge as numbers, a bool beside an
    // int or float as objects (dr/la mo1, la3).
    merge_numeric = numeric_type(lt) && numeric_type(rt) && ((lt == T::kBool) == (rt == T::kBool));
    out_dates = lt == T::kDate;
    in_dates = rt == T::kDate;
  } else {
    std::vector<std::string> sorting_values;
    for (const auto& row : rows) {
      out_values.push_back(value_for(*row.trace, *row.event, row.event_index, options.out_column));
      in_values.push_back(value_for(*row.trace, *row.event, row.event_index, options.in_column));
      sorting_values.push_back(value_for(*row.trace, *row.event, row.event_index, options.sorting_column));
    }
    const auto timestamp_sort = options.sorting_column == "timestamp" ||
                                options.sorting_column == "time:timestamp";
    std::stable_sort(rows.begin(), rows.end(), [&](const Row& left_row, const Row& right_row) {
      const auto& left = sorting_values[left_row.input_index];
      const auto& right = sorting_values[right_row.input_index];
      if (timestamp_sort) {
        const auto left_time = parse_timestamp(left);
        const auto right_time = parse_timestamp(right);
        if (left_time && right_time && *left_time != *right_time)
          return *left_time < *right_time;
        if (left_time.has_value() != right_time.has_value())
          return left_time.has_value();
      }
      if (left != right) return left < right;
      return left_row.input_index < right_row.input_index;
    });
  }
  const auto& in_cells = one_column ? out_cells : own_in_cells;
  for (std::size_t index = 0; index < rows.size(); ++index)
    rows[index].index = index;

  // Round DR: pm4py merges the numbered frame with itself on out = in and
  // reads the pairs in pandas' merge order (pandas_merge_order.hpp): keep
  // first occurrence keeps each source's first target in that order (after
  // the look-forward filter), and the sources' targets are sets filled in
  // that order. Its links come from a second merge of the frame with the
  // (source, target) rows in the sources' first-appearance order (ascending
  // with keep first occurrence), a CPython set's order within a source.
  // A key is the number its text was given when it was first seen.
  using Key = std::optional<std::size_t>;
  std::unordered_map<std::string, std::size_t> numbers;
  const auto coded_side = [&](bool out_side) {
    const bool left = out_side || one_column;
    return std::tuple{std::cref(coded->columns.at((left ? out : in)->name).codes),
                      std::cref(left ? coded->out_scalars : coded->in_scalars),
                      std::cref(left ? coded->out_numbers : coded->in_numbers)};
  };
  const auto keys_of = [&](bool out_side) {
    if (coded) {
      const auto& [codes, scalars, own] = coded_side(out_side);
      std::vector<Key> keys;
      keys.reserve(rows.size());
      for (const auto& row : rows) {
        const auto code = codes.get()[row.input_index];
        keys.push_back(code == detail::CodedColumn::kMissing ? Key{} : Key{own.get()[code]});
      }
      return keys;
    }
    const auto& values = out_side ? out_values : in_values;
    const auto& cells = out_side ? out_cells : in_cells;
    std::vector<std::optional<std::string>> texts(frame ? rows.size() : 0);
    detail::in_parallel_parts(texts.size(), kRowsPerThread, [&](std::size_t first, std::size_t last) {
      for (std::size_t i = first; i < last; ++i) {
        const auto& cell = cells[i];
        if (cell && !python::is_missing(*cell)) texts[i] = python::identity(*cell);
        // A datetime key's NaT is an ordinary label (dr/la mo4).
        else if (out_side ? out_dates : in_dates) texts[i] = "NaT";
      }
    });
    std::vector<Key> keys;
    keys.reserve(rows.size());
    const auto number = [&](std::string text) { return numbers.try_emplace(std::move(text), numbers.size()).first->second; };
    for (const auto& row : rows) {
      if (!frame) keys.emplace_back(number(values[row.input_index]));
      else if (auto& text = texts[row.input_index]) keys.emplace_back(number(std::move(*text)));
      else keys.emplace_back();
    }
    return keys;
  };
  const auto out_keys = keys_of(true);
  const auto own_in_keys = one_column ? std::vector<Key>{} : keys_of(false);
  const auto& in_keys = one_column ? out_keys : own_in_keys;
  const auto monotonic = [&](bool out_side) {
    if (coded) {
      const auto side = coded_side(out_side);
      const auto& codes = std::get<0>(side).get();
      const auto& scalars = std::get<1>(side).get();
      std::vector<std::uint32_t> values;
      values.reserve(rows.size());
      for (const auto& row : rows) values.push_back(codes[row.input_index]);
      return detail::pandas_keys_monotonic(
          values, [](std::uint32_t code) { return code == detail::CodedColumn::kMissing; },
          [&](std::uint32_t a, std::uint32_t b) { return a == b ? 0 : python::compare(scalars[a], scalars[b]); });
    }
    if (!frame) {
      std::vector<const std::string*> values;
      for (const auto& row : rows) values.push_back(&(out_side ? out_values : in_values)[row.input_index]);
      return detail::pandas_keys_monotonic(values, [](const std::string*) { return false; },
                                           [](const std::string* a, const std::string* b) { return a->compare(*b); });
    }
    std::vector<const std::optional<python::Scalar>*> values;
    for (const auto& row : rows) values.push_back(&(out_side ? out_cells : in_cells)[row.input_index]);
    return detail::pandas_keys_monotonic(
        values, [](const std::optional<python::Scalar>* cell) { return !*cell || python::is_missing(**cell); },
        [](const std::optional<python::Scalar>* a, const std::optional<python::Scalar>* b) { return python::compare(**a, **b); });
  };
  const bool out_monotonic = monotonic(true), in_monotonic = one_column ? out_monotonic : monotonic(false);
  if (more_links_than(out_keys, in_keys, options)) throw std::invalid_argument("link analysis exceeded max_links");
  const auto pairs = detail::pandas_inner_merge_order(out_keys, in_keys, (frame || coded) && merge_numeric, out_monotonic, in_monotonic);

  std::vector<std::size_t> sources;  // in first-appearance order
  std::map<std::size_t, std::vector<std::size_t>> added;  // targets in insertion order
  std::size_t association_count = 0;
  for (const auto& [source_index, target_index] : pairs) {
    if (options.look_forward && target_index <= source_index) continue;
    auto [it, fresh] = added.try_emplace(source_index);
    if (fresh) sources.push_back(source_index);
    else if (options.keep_first_occurrence) continue;
    it->second.push_back(target_index);
    if (++association_count > options.max_links)
      throw std::invalid_argument("link analysis exceeded max_links");
  }
  // groupby(...).first() orders the kept pairs by source.
  if (options.keep_first_occurrence) std::sort(sources.begin(), sources.end());

  // The (source, target) rows: each source's targets in its set's
  // iteration order (python::number_set_order for a set filled one by one).
  std::vector<std::pair<std::size_t, std::size_t>> relation;
  if (options.propagate) {
    // Round DS, modelled black-box (review-harness round-ds, pr/), pass
    // order corrected in round DV (round-dv, pr/): the sources' sets,
    // filled in merge order, grow by `set.union` with their targets' sets,
    // pass after pass until none grows. A pass walks the linked pairs (each
    // source with the targets it kept: all of them, or its first under keep
    // first occurrence) in the order of the merge of the in column with the
    // out column (the self-merge with its sides swapped, after the
    // look-forward filter), and keeps a union only when it grows the
    // source's set. The sets' iteration order then follows CPython's table
    // (RowSet). Round DS walked each source's targets together (the sources
    // in first-appearance order of that merge); that differed on three
    // swept calls where a later pair of an earlier source's target grew
    // first. 872 of 872 swept calls agree now.
    std::map<std::size_t, RowSet> sets;
    std::set<std::pair<std::size_t, std::size_t>> kept;
    for (const auto& [source, targets] : added) {
      auto& set = sets[source];
      for (const auto target : targets) {
        set.add(target);
        kept.emplace(source, target);
      }
    }
    std::vector<std::pair<std::size_t, std::size_t>> walk;
    for (const auto& [target_index, source_index] : detail::pandas_inner_merge_order(
             in_keys, out_keys, (frame || coded) && merge_numeric, in_monotonic, out_monotonic)) {
      if (options.look_forward && target_index <= source_index) continue;
      if (kept.erase({source_index, target_index})) walk.emplace_back(source_index, target_index);
    }
    // Every kept pair is a pair of the swapped merge; this keeps the walk
    // complete should the two merge orders ever disagree on a key.
    for (const auto& pair : kept) walk.push_back(pair);
    bool changed = true;
    while (changed) {
      changed = false;
      for (const auto& [source, target] : walk) {
        const auto next = sets.find(target);
        if (next == sets.end()) continue;
        auto& current = sets[source];
        auto grown = current.united(next->second);
        if (grown.size() <= current.size()) continue;
        association_count += grown.size() - current.size();
        if (association_count > options.max_links)
          throw std::invalid_argument("link analysis exceeded max_links");
        current = std::move(grown);
        changed = true;
      }
    }
    for (const auto source : sources)
      for (const auto target : sets[source].order()) relation.emplace_back(source, target);
  } else {
    for (const auto source : sources) {
      const auto& targets = added[source];
      std::vector<python::Scalar> values;
      for (const auto target : targets) values.push_back(python::integer(static_cast<std::int64_t>(target)));
      for (const auto i : python::number_set_order(values)) relation.emplace_back(source, targets[i]);
    }
  }
  std::vector<Key> row_keys, relation_keys;
  for (std::size_t index = 0; index < rows.size(); ++index) row_keys.emplace_back(index);
  bool relation_monotonic = true;
  for (std::size_t r = 0; r < relation.size(); ++r) {
    relation_keys.emplace_back(relation[r].first);
    if (r && relation[r].first < relation[r - 1].first) relation_monotonic = false;
  }
  const auto linked = detail::pandas_inner_merge_order(row_keys, relation_keys, true, true, relation_monotonic);

  LinkAnalysisResult result;
  result.options = options;
  result.event_count = rows.size();
  if (linked.size() > options.max_links)
    throw std::invalid_argument("link analysis exceeded max_links");
  const auto value_of = [&](const Row& row, bool out_side) {
    if (coded) {
      const auto& [codes, scalars, own] = coded_side(out_side);
      const auto code = codes.get()[row.input_index];
      return code == detail::CodedColumn::kMissing ? std::string("nan") : python::str(scalars.get()[code]);
    }
    if (!frame) return (out_side ? out_values : in_values)[row.input_index];
    return cell_text((out_side ? out_cells : in_cells)[row.input_index], out_side ? *out : *in);
  };
  result.links.resize(linked.size());
  detail::in_parallel_parts(linked.size(), kRowsPerThread, [&](std::size_t first, std::size_t last) {
    for (std::size_t at = first; at < last; ++at) {
      const auto& [source_row, target_row] = relation[linked[at].second];
      const auto& source = rows[source_row];
      const auto& target = rows[target_row];
      result.links[at] = {event_ref(source, value_of(source, true)), event_ref(target, value_of(target, false))};
    }
  });
  return result;
}

namespace {

class CodedLinkTable final : public CountedLinks {
 public:
  CodedLinkTable(const EventLog& log, const LinkAnalysisOptions& options, CodedLinks coded)
      : log_(log), options_(options), coded_(std::move(coded)) {
    // The key of each sorted row on both sides; a missing one matches a
    // missing one, as in the listed merge.
    std::size_t keys = 0;
    for (const auto* numbers : {&coded_.out_numbers, &coded_.in_numbers})
      for (const auto number : *numbers) keys = std::max(keys, number + 1);
    missing_ = static_cast<std::uint32_t>(keys);
    const auto count = coded_.order.size();
    // The rows a key may be linked to, ascending.
    starts_.assign(keys + 2, 0);
    for (std::size_t at = 0; at < count; ++at) ++starts_[key_of(at, false) + 1];
    std::partial_sum(starts_.begin(), starts_.end(), starts_.begin());
    targets_.resize(count);
    auto next = starts_;
    for (std::size_t at = 0; at < count; ++at) targets_[next[key_of(at, false)]++] = static_cast<std::uint32_t>(at);
    count_links();
  }

  const Summary& summary() const override { return summary_; }
  std::size_t event_count() const override { return coded_.order.size(); }

  void each(const std::function<bool(LinkAnalysisLink&&)>& use) const override {
    for (std::size_t source = 0; source < coded_.order.size(); ++source) {
      const auto [first, last] = targets_of(source);
      for (auto at = first; at < last; ++at)
        if (!use({event_at(source, true), event_at(targets_[at], false)})) return;
    }
  }

 private:
  [[nodiscard]] bool one_column() const { return coded_.out.name == coded_.in.name; }

  [[nodiscard]] const detail::CodedColumn& column(bool out_side) const {
    return coded_.columns.at((out_side ? coded_.out : coded_.in).name);
  }

  [[nodiscard]] std::uint32_t key_of(std::size_t at, bool out_side) const {
    const auto code = column(out_side).codes[coded_.order[at]];
    if (code == detail::CodedColumn::kMissing) return missing_;
    return static_cast<std::uint32_t>((out_side || one_column() ? coded_.out_numbers : coded_.in_numbers)[code]);
  }

  [[nodiscard]] std::size_t case_of(std::size_t at) const {
    const auto& rows = coded_.columns.case_rows;
    return static_cast<std::size_t>(std::upper_bound(rows.begin(), rows.end(), coded_.order[at]) - rows.begin()) - 1;
  }

  // The places in targets_ of the rows a row is linked to.
  [[nodiscard]] std::pair<std::size_t, std::size_t> targets_of(std::size_t source) const {
    const auto key = key_of(source, true);
    auto first = static_cast<std::size_t>(starts_[key]);
    const auto last = static_cast<std::size_t>(starts_[key + 1]);
    if (options_.look_forward)
      first = static_cast<std::size_t>(std::upper_bound(targets_.begin() + static_cast<std::ptrdiff_t>(first),
                                                        targets_.begin() + static_cast<std::ptrdiff_t>(last),
                                                        static_cast<std::uint32_t>(source)) - targets_.begin());
    return {first, options_.keep_first_occurrence ? std::min(last, first + 1) : last};
  }

  [[nodiscard]] LinkAnalysisEvent event_at(std::size_t at, bool out_side) const {
    const auto trace = case_of(at);
    const auto event = coded_.order[at] - coded_.columns.case_rows[trace];
    const auto code = column(out_side).codes[coded_.order[at]];
    const auto& scalars = out_side || one_column() ? coded_.out_scalars : coded_.in_scalars;
    const auto& of = log_.traces[trace].events[event];
    return {at, trace, event, log_.traces[trace].case_id, of.activity, of.timestamp,
            code == detail::CodedColumn::kMissing ? std::string("nan") : python::str(scalars[code])};
  }

  void count_links() {
    const auto count = coded_.order.size();
    // Each sorted row's activity and case as numbers.
    const auto names = std::exchange(coded_.activities, {});
    auto of_row = std::exchange(coded_.activity, {});
    std::vector<std::uint32_t> cases(count), case_of_row(count);
    std::size_t row = 0;
    for (std::size_t t = 0; t < log_.traces.size(); ++t)
      for (const auto last = coded_.columns.case_rows[t + 1]; row < last; ++row)
        case_of_row[row] = static_cast<std::uint32_t>(t);
    std::vector<std::uint32_t> activity(count);
    for (std::size_t at = 0; at < count; ++at) {
      activity[at] = of_row[coded_.order[at]];
      cases[at] = case_of_row[coded_.order[at]];
    }
    of_row = {};
    case_of_row = {};
    // The rows each key links from, ascending: a key's links are its own.
    const auto keys = starts_.size() - 1;
    std::vector<std::uint32_t> from(keys + 1, 0), sources(count);
    for (std::size_t at = 0; at < count; ++at) ++from[key_of(at, true) + 1];
    std::partial_sum(from.begin(), from.end(), from.begin());
    {
      auto next = from;
      for (std::size_t at = 0; at < count; ++at) sources[next[key_of(at, true)]++] = static_cast<std::uint32_t>(at);
    }
    std::vector<std::atomic<char>> linked(count);
    std::map<std::pair<std::uint32_t, std::uint32_t>, std::uint64_t> pairs;
    std::mutex merging;
    std::atomic<std::size_t> next_key{0};
    const auto width = names.size();
    detail::in_parallel_parts(std::min<std::size_t>(4, count / 100000 + 1), 1, [&](std::size_t, std::size_t) {
      std::unordered_map<std::uint64_t, std::uint64_t> own;
      std::uint64_t links = 0, across = 0;
      // The key's targets met so far, by activity and by case.
      std::vector<std::uint64_t> met(width, 0);
      std::vector<std::uint32_t> of_met;
      std::unordered_map<std::uint32_t, std::uint64_t> met_cases;
      constexpr std::size_t kKeysAtOnce = 256;
      for (auto first = next_key.fetch_add(kKeysAtOnce); first < keys; first = next_key.fetch_add(kKeysAtOnce))
        for (auto key = first; key < std::min(keys, first + kKeysAtOnce); ++key) {
          const auto begin = starts_[key], end = starts_[key + 1];
          if (begin == end || from[key] == from[key + 1]) continue;
          if (options_.keep_first_occurrence) {
            for (auto s = from[key]; s < from[key + 1]; ++s) {
              const auto source = sources[s];
              const auto [one, past] = targets_of(source);
              if (one == past) continue;
              const auto target = targets_[one];
              ++links;
              across += cases[source] != cases[target];
              ++own[std::uint64_t{activity[source]} << 32 | activity[target]];
              linked[source].store(1, std::memory_order_relaxed);
              linked[target].store(1, std::memory_order_relaxed);
            }
            continue;
          }
          std::uint64_t held = 0;
          auto target = end;  // the targets from here on are met
          const auto meet = [&] {
            const auto at = targets_[--target];
            if (met[activity[at]]++ == 0) of_met.push_back(activity[at]);
            ++met_cases[cases[at]];
            ++held;
          };
          if (!options_.look_forward) while (target > begin) meet();
          const auto earliest = sources[from[key]];
          for (auto at = begin; at < end; ++at)
            if (!options_.look_forward || targets_[at] > earliest) linked[targets_[at]].store(1, std::memory_order_relaxed);
          for (auto s = from[key + 1]; s > from[key]; --s) {
            const auto source = sources[s - 1];
            while (target > begin && targets_[target - 1] > source) meet();
            if (!held) continue;
            links += held;
            const auto same = met_cases.find(cases[source]);
            across += held - (same == met_cases.end() ? 0 : same->second);
            for (const auto to : of_met) own[std::uint64_t{activity[source]} << 32 | to] += met[to];
            linked[source].store(1, std::memory_order_relaxed);
          }
          for (const auto to : of_met) met[to] = 0;
          of_met.clear();
          met_cases.clear();
        }
      const std::lock_guard<std::mutex> lock(merging);
      summary_.links += links;
      summary_.across_cases += across;
      for (const auto& [pair, number] : own)
        pairs[{static_cast<std::uint32_t>(pair >> 32), static_cast<std::uint32_t>(pair)}] += number;
    });
    std::vector<char> with(log_.traces.size(), 0);
    for (std::size_t at = 0; at < count; ++at)
      if (linked[at].load(std::memory_order_relaxed)) {
        ++summary_.linked_events;
        with[cases[at]] = 1;
      }
    summary_.cases = static_cast<std::size_t>(std::count(with.begin(), with.end(), 1));
    for (const auto& [pair, number] : pairs)
      summary_.pairs.push_back({std::string(names[pair.first]), std::string(names[pair.second]), number});
    std::ranges::sort(summary_.pairs, [](const Pair& a, const Pair& b) {
      return std::tie(b.links, a.source, a.target) < std::tie(a.links, b.source, b.target);
    });
  }

  const EventLog& log_;
  LinkAnalysisOptions options_;
  CodedLinks coded_;
  std::uint32_t missing_ = 0;
  std::vector<std::uint32_t> starts_;   // each key's first place in targets_, and the end
  std::vector<std::uint32_t> targets_;  // the sorted rows by their key
  Summary summary_;
};

}  // namespace

std::shared_ptr<const CountedLinks> CountedLinks::of(const EventLog& log, const LinkAnalysisOptions& options) {
  if (!log.dataframe_columns || options.propagate || options.index_column.empty() ||
      is_reserved_index_field(options.index_column) || options.max_links == 0)
    return nullptr;
  const auto keys = detail::frame_keys_of_log(log);
  if (!keys.contains(frame_column_name(options.out_column)) || !keys.contains(frame_column_name(options.in_column)) ||
      !keys.contains(frame_column_name(options.sorting_column)))
    return nullptr;
  auto coded = coded_links(log, options);
  if (!coded) return nullptr;
  return std::make_shared<const CodedLinkTable>(log, options, std::move(*coded));
}

std::string link_analysis_json(const LinkAnalysisResult& result) {
  if (result.options.index_column.empty() || result.options.max_links == 0)
    throw std::invalid_argument("link analysis result has invalid options");
  if (result.links.size() > result.options.max_links)
    throw std::invalid_argument("link analysis result exceeds max_links");
  const auto valid_event = [&](const LinkAnalysisEvent& event) {
    return event.index < result.event_count && !event.case_id.empty() &&
           !event.activity.empty();
  };
  for (const auto& link : result.links) {
    if (!valid_event(link.source) || !valid_event(link.target))
      throw std::invalid_argument("link analysis result contains an invalid endpoint");
  }
  std::string out = "{\"family\":\"LINK_ANALYSIS\",\"variant\":\"CLASSIC\",\"out_column\":";
  write_json_string(out, result.options.out_column);
  out += ",\"in_column\":";
  write_json_string(out, result.options.in_column);
  out += ",\"sorting_column\":";
  write_json_string(out, result.options.sorting_column);
  out += ",\"index_column\":";
  write_json_string(out, result.options.index_column);
  const auto flag = [&](const char* name, bool value) {
    out += name;
    out += value ? "true" : "false";
  };
  flag(",\"look_forward\":", result.options.look_forward);
  flag(",\"keep_first_occurrence\":", result.options.keep_first_occurrence);
  flag(",\"propagate\":", result.options.propagate);
  out += ",\"event_count\":" + std::to_string(result.event_count) + ",\"links\":[";
  // The links are written in parts (round MZ), each with a comma before every
  // link but the first of all.
  constexpr std::size_t kPart = 32768;
  std::vector<std::string> parts((result.links.size() + kPart - 1) / kPart);
  detail::in_parallel_parts(parts.size(), 1, [&](std::size_t first, std::size_t last) {
    for (std::size_t part = first; part < last; ++part) {
      auto& text = parts[part];
      for (std::size_t i = part * kPart; i < std::min(result.links.size(), (part + 1) * kPart); ++i) {
        if (i != 0) text += ',';
        text += "{\"source\":";
        write_event(text, result.links[i].source, result.options.index_column);
        text += ",\"target\":";
        write_event(text, result.links[i].target, result.options.index_column);
        text += '}';
      }
    }
  });
  std::size_t size = out.size() + 2;
  for (const auto& part : parts) size += part.size();
  out.reserve(size);
  for (auto& part : parts) {
    out += part;
    std::string().swap(part);
  }
  out += "]}";
  return out;
}

}  // namespace minera
