#include "minera/ocel_features.hpp"

#include <algorithm>
#include <array>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <functional>
#include <limits>
#include <map>
#include <optional>
#include <numeric>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>

#include "minera/timestamp.hpp"
#include "frame_times.hpp"
#include "ocel_frame_types.hpp"
#include "ocel_ids.hpp"
#include "python_float_text.hpp"

namespace minera {
namespace {

using IndexMap = std::map<std::string, std::size_t>;
using ObjectPair = std::pair<std::size_t, std::size_t>;
// Pairs of objects in ascending order, each once (round MU: sets of millions
// of pairs took most of the time on a log of 100,000 events).
using ObjectPairs = std::vector<ObjectPair>;

void sort_unique(ObjectPairs& pairs) {
  std::sort(pairs.begin(), pairs.end());
  pairs.erase(std::unique(pairs.begin(), pairs.end()), pairs.end());
}

struct Column {
  std::string name;
  std::vector<double> values;
};

struct Lifecycle {
  std::vector<std::size_t> event_indices;
  std::vector<std::uint32_t> activities;  // places in activity_names
  std::size_t unique_activities = 0;
  std::optional<double> start;
  std::optional<double> end;
};

const char* variant_name(OcelFeatureVariant variant) {
  switch (variant) {
    case OcelFeatureVariant::kEvents: return "EVENTS";
    case OcelFeatureVariant::kObjects: return "OBJECTS";
    case OcelFeatureVariant::kEventsObjects: return "EVENTS_OBJECTS";
  }
  throw std::invalid_argument("OCEL feature variant is invalid");
}

void json_string(std::ostringstream& out, std::string_view value) {
  out << '"';
  for (const unsigned char c : value) {
    switch (c) {
      case '"': out << "\\\""; break;
      case '\\': out << "\\\\"; break;
      case '\n': out << "\\n"; break;
      case '\r': out << "\\r"; break;
      case '\t': out << "\\t"; break;
      default:
        if (c < 0x20) {
          const char* hex = "0123456789abcdef";
          out << "\\u00" << hex[c >> 4] << hex[c & 15];
        } else {
          out << static_cast<char>(c);
        }
    }
  }
  out << '"';
}

// A finite number as a stream of 17 digits prints it.
void append_number(std::string& out, double value) {
  std::array<char, 40> buffer{};
  constexpr double kWhole = 1e15;
  const bool whole = std::abs(value) < kWhole && value == std::trunc(value) && !(value == 0.0 && std::signbit(value));
  const auto end = whole ? std::to_chars(buffer.data(), buffer.data() + buffer.size(), static_cast<std::int64_t>(value)).ptr
                         : std::to_chars(buffer.data(), buffer.data() + buffer.size(), value, std::chars_format::general, 17).ptr;
  out.append(buffer.data(), end);
}

std::optional<double> numeric_value(const OcelValue& value) {
  if (const auto* integer = std::get_if<std::int64_t>(&value))
    return static_cast<double>(*integer);
  if (const auto* real = std::get_if<double>(&value))
    return std::isfinite(*real) ? std::optional<double>(*real) : std::nullopt;
  if (const auto* boolean = std::get_if<bool>(&value))
    return *boolean ? 1.0 : 0.0;
  return std::nullopt;
}

std::optional<std::string> string_value(const OcelValue& value) {
  if (const auto* text = std::get_if<std::string>(&value)) return *text;
  if (const auto* boolean = std::get_if<bool>(&value))
    return *boolean ? "True" : "False";
  if (const auto* integer = std::get_if<std::int64_t>(&value))
    return std::to_string(*integer);
  if (const auto* real = std::get_if<double>(&value)) {
    if (!std::isfinite(*real)) return std::nullopt;
    std::array<char, 64> buffer{};
    const auto [end, error] = std::to_chars(
        buffer.data(), buffer.data() + buffer.size(), *real,
        std::chars_format::general);
    if (error != std::errc{}) return std::nullopt;
    std::string text(buffer.data(), end);
    // Preserve the distinction between a floating-point 2.0 and the integer
    // value 2 when scalar values are stringified for categorical columns.
    if (text.find_first_of(".eE") == std::string::npos) text += ".0";
    return text;
  }
  return std::nullopt;
}

const OcelAttribute* find_attribute(const std::vector<OcelAttribute>& attrs,
                                    std::string_view key) {
  for (const auto& attr : attrs)
    if (attr.key == key) return &attr;
  return nullptr;
}

std::vector<std::string> ordered_unique(std::vector<std::string> values) {
  std::set<std::string> seen;
  std::vector<std::string> result;
  result.reserve(values.size());
  for (auto& value : values)
    if (seen.insert(value).second) result.push_back(std::move(value));
  return result;
}

std::vector<std::string> sorted_unique(std::vector<std::string> values) {
  std::sort(values.begin(), values.end());
  values.erase(std::unique(values.begin(), values.end()), values.end());
  return values;
}

// Round FG: pm4py's attribute features (event_str_attributes,
// event_num_attributes, object_str_attributes, object_num_attributes) read
// the frame's Python cells (observed black-box, probes fg t1/p5.py to
// p11.py): a datetime64 column holds Timestamps, a date read into an object
// column is a datetime.datetime, an int of a float64 column is a float, an
// OCEL CSV read's columns hold texts; a missing cell (NaN, None, NaT) is
// null.
struct FeatureCell {
  enum class Kind { kNull, kStr, kInt, kFloat, kBool, kTimestamp, kDatetime } kind = Kind::kNull;
  std::string text;          // kStr: the text; kTimestamp, kDatetime: its timestamp text
  std::int64_t integer = 0;  // kInt
  double real = 0.0;         // kFloat
  bool flag = false;         // kBool
};

const char* feature_cell_type(const FeatureCell& cell) {
  switch (cell.kind) {
    case FeatureCell::Kind::kStr: return "str";
    case FeatureCell::Kind::kInt: return "int";
    case FeatureCell::Kind::kBool: return "bool";
    case FeatureCell::Kind::kTimestamp: return "Timestamp";
    case FeatureCell::Kind::kDatetime: return "datetime.datetime";
    case FeatureCell::Kind::kNull: return "NoneType";
    default: return "float";
  }
}

// str() of a cell: a datetime as pandas and Python print it (UTC, or at the
// offset an OCEL CSV read's event times share), a float as its repr.
std::string feature_cell_str(const FeatureCell& cell, std::optional<std::int32_t> offset) {
  switch (cell.kind) {
    case FeatureCell::Kind::kStr: return cell.text;
    case FeatureCell::Kind::kInt: return std::to_string(cell.integer);
    case FeatureCell::Kind::kBool: return cell.flag ? "True" : "False";
    case FeatureCell::Kind::kFloat: return ocel_frame::float_repr(cell.real);
    case FeatureCell::Kind::kTimestamp:
    case FeatureCell::Kind::kDatetime: return ocel_frame::offset_timestamp_text(cell.text, ' ', offset, std::nullopt);
    default: return "None";
  }
}

std::string python_key_error_text(const std::string& message) {
  return "KeyError: " + ocel_frame::python_str_repr(message);
}

// The frame's columns: pm4py subsets the frame by each listed key in turn,
// so the first one it lacks raises KeyError "['key'] not in index".
void require_feature_columns(const Ocel& log, bool events, const std::vector<std::string>& keys) {
  std::set<std::string> columns;
  const auto& declared = events ? log.table_columns.events : log.table_columns.objects;
  if (declared) {
    columns.insert(declared->begin(), declared->end());
  } else {
    if (events) columns = {"ocel:eid", "ocel:timestamp", "ocel:activity"};
    else columns = {"ocel:oid", "ocel:type"};
    const auto frame = events ? ocel_frame::event_frame(log) : ocel_frame::object_frame(log);
    columns.insert(frame.names().begin(), frame.names().end());
  }
  for (const auto& key : keys)
    if (!columns.contains(key))
      throw std::invalid_argument(python_key_error_text("[" + ocel_frame::python_str_repr(key) + "] not in index"));
}

std::vector<FeatureCell> feature_column(const Ocel& log, bool events, const std::string& key) {
  using Kind = FeatureCell::Kind;
  const std::size_t rows = events ? log.events.size() : log.objects.size();
  std::vector<FeatureCell> cells(rows);
  const auto text_cell = [](const std::string& text) {
    FeatureCell cell;
    cell.kind = Kind::kStr;
    cell.text = text;
    return cell;
  };
  if (events && (key == "ocel:eid" || key == "ocel:activity")) {
    for (std::size_t row = 0; row < rows; ++row)
      cells[row] = text_cell(key == "ocel:eid" ? log.events[row].id : log.events[row].activity);
    return cells;
  }
  if (!events && (key == "ocel:oid" || key == "ocel:type")) {
    for (std::size_t row = 0; row < rows; ++row)
      cells[row] = text_cell(key == "ocel:oid" ? log.objects[row].id : log.objects[row].type);
    return cells;
  }
  if (events && key == "ocel:timestamp") {
    for (std::size_t row = 0; row < rows; ++row) {
      const auto& event = log.events[row];
      auto& cell = cells[row];
      switch (event.raw_time) {
        case OcelRawTime::kNone:
          if (!ocel_frame::nat_time_text(event.timestamp)) {
            cell.kind = Kind::kTimestamp;
            cell.text = event.timestamp;
          }
          break;
        case OcelRawTime::kStr: cell = text_cell(event.timestamp); break;
        case OcelRawTime::kInt:
          cell.kind = Kind::kInt;
          cell.integer = std::strtoll(event.timestamp.c_str(), nullptr, 10);
          break;
        case OcelRawTime::kFloat:
          cell.kind = Kind::kFloat;
          cell.real = std::strtod(event.timestamp.c_str(), nullptr);
          break;
        default: break;
      }
    }
    return cells;
  }
  const bool csv = log.event_frame_hint.str_columns;
  const auto frame = events ? ocel_frame::event_frame(log, true) : ocel_frame::object_frame(log, true);
  const auto dtype = frame.dtype(key);
  const auto& catalog = events ? log.event_type_attributes : log.object_type_attributes;
  for (std::size_t row = 0; row < rows; ++row) {
    const auto& attributes = events ? log.events[row].attributes : log.objects[row].attributes;
    const auto& owner = events ? log.events[row].activity : log.objects[row].type;
    const auto* found = find_attribute(attributes, key);
    if (found == nullptr || std::holds_alternative<std::nullptr_t>(found->value)) continue;
    auto& cell = cells[row];
    const auto& value = found->value;
    if (csv) {
      cell = text_cell(ocel_frame::python_str(value));
    } else if (const auto* text = std::get_if<std::string>(&value)) {
      if (ocel_frame::reference_date_value(catalog, owner, *found)) {
        cell.kind = dtype == ocel_frame::Dtype::kDatetime ? Kind::kTimestamp : Kind::kDatetime;
        cell.text = *text;
      } else {
        cell = text_cell(*text);
      }
    } else if (const auto* boolean = std::get_if<bool>(&value)) {
      cell.kind = Kind::kBool;
      cell.flag = *boolean;
    } else if (const auto* integer = std::get_if<std::int64_t>(&value)) {
      if (dtype == ocel_frame::Dtype::kFloat64) {
        cell.kind = Kind::kFloat;
        cell.real = static_cast<double>(*integer);
      } else {
        cell.kind = Kind::kInt;
        cell.integer = *integer;
      }
    } else if (const auto* real = std::get_if<double>(&value); real && !std::isnan(*real)) {
      cell.kind = Kind::kFloat;
      cell.real = *real;
    }
  }
  return cells;
}

// The offset an OCEL CSV read's event times share (their str() prints it).
std::optional<std::int32_t> event_time_offset(const Ocel& log) {
  std::vector<std::string_view> texts;
  texts.reserve(log.events.size());
  for (const auto& event : log.events)
    if (event.raw_time == OcelRawTime::kNone) texts.emplace_back(event.timestamp);
  return ocel_frame::shared_nonzero_offset(texts);
}

// CPython 3.11's hash of a number (bool, int, float): the int modulo
// 2**61 - 1 with its sign, a float by its binary digits (an integral float
// as its int), -1 as -2.
constexpr std::uint64_t kPyHashModulus = (std::uint64_t{1} << 61) - 1;
std::int64_t python_int_hash(std::int64_t value) {
  const bool negative = value < 0;
  const std::uint64_t magnitude = negative ? std::uint64_t(0) - static_cast<std::uint64_t>(value)
                                           : static_cast<std::uint64_t>(value);
  auto hash = static_cast<std::int64_t>(magnitude % kPyHashModulus);
  if (negative) hash = -hash;
  return hash == -1 ? -2 : hash;
}
std::int64_t python_float_hash(double value) {
  if (std::isinf(value)) return value > 0 ? 314159 : -314159;
  int exponent = 0;
  double mantissa = std::frexp(value, &exponent);
  int sign = 1;
  if (mantissa < 0) {
    sign = -1;
    mantissa = -mantissa;
  }
  std::uint64_t x = 0;
  while (mantissa != 0.0) {
    x = ((x << 28) & kPyHashModulus) | x >> (61 - 28);
    mantissa *= 268435456.0;
    exponent -= 28;
    const auto y = static_cast<std::uint64_t>(mantissa);
    mantissa -= static_cast<double>(y);
    x += y;
    if (x >= kPyHashModulus) x -= kPyHashModulus;
  }
  exponent = exponent >= 0 ? exponent % 61 : 61 - 1 - ((-1 - exponent) % 61);
  x = ((x << exponent) & kPyHashModulus) | x >> (61 - exponent);
  auto hash = static_cast<std::int64_t>(x) * sign;
  return hash == -1 ? -2 : hash;
}

// Round FH: CPython 3.11's hash of an aware datetime (datetime.datetime, or
// a pandas Timestamp without nanoseconds): the hash of the tuple (days,
// seconds, microseconds) of its UTC instant as a timedelta from 0001-01-01
// (day 1), xxHash's tuple hash; a Timestamp with nanoseconds hashes its
// value in nanoseconds. Neither depends on the seed (a naive datetime
// hashes its bytes, which does; observed black-box, fh probe/dthash.py).
std::int64_t python_tuple_hash(std::initializer_list<std::int64_t> items) {
  constexpr std::uint64_t kPrime1 = 11400714785074694791ULL, kPrime2 = 14029467366897019727ULL,
                          kPrime5 = 2870177450012600261ULL;
  std::uint64_t acc = kPrime5;
  for (const auto item : items) {
    acc += static_cast<std::uint64_t>(python_int_hash(item)) * kPrime2;
    acc = (acc << 31) | (acc >> 33);
    acc *= kPrime1;
  }
  acc += static_cast<std::uint64_t>(items.size()) ^ (kPrime5 ^ 3527539ULL);
  if (acc == ~std::uint64_t{0}) return 1546275796;
  return static_cast<std::int64_t>(acc);
}
std::optional<std::int64_t> python_aware_time_hash(const std::string& text, bool timestamp) {
  const auto parsed = parse_timestamp_exact(text);
  if (!parsed || !parsed->timezone_aware) return std::nullopt;
  if (timestamp && parsed->nanoseconds % 1000 != 0) {
    if (parsed->seconds > std::numeric_limits<std::int64_t>::max() / 1000000000 - 1 ||
        parsed->seconds < std::numeric_limits<std::int64_t>::min() / 1000000000 + 1)
      return std::nullopt;
    return python_int_hash(parsed->seconds * 1000000000 + parsed->nanoseconds);
  }
  const auto day = parsed->seconds >= 0 ? parsed->seconds / 86400 : -((-parsed->seconds + 86399) / 86400);
  return python_tuple_hash({719163 + day, parsed->seconds - day * 86400, parsed->nanoseconds / 1000});
}

// Round FG: the cell whose value comes first when pm4py iterates the set of
// a column's non-null values (CPython 3.11's set: values inserted in row
// order, equal numbers kept once as the first, a table of 8 slots grown
// fourfold past 60 % fill, linear probing of 9 slots, then perturbation).
// Texts and naive datetimes hash by the seed (PYTHONHASHSEED), so they
// count towards the table's size but take no slot here: where one would
// push a number aside the order follows the seed (declared). Round FH: an
// aware datetime's hash is the seed's free (python_aware_time_hash), so it
// takes its slot as a number does (bank c91's OCEL 1.0 XML: a UTC datetime
// before a float in every seed).
std::optional<std::size_t> python_set_first(const std::vector<FeatureCell>& cells,
                                            const std::function<bool(const FeatureCell&)>& wanted) {
  using Kind = FeatureCell::Kind;
  struct Entry { std::size_t row; std::uint64_t hash; };
  std::vector<std::optional<Entry>> table(8);
  std::size_t used = 0;
  std::set<std::string> texts, times;
  std::vector<std::pair<double, std::size_t>> numbers;  // value, row (dedup by ==)
  const auto place = [](std::vector<std::optional<Entry>>& slots, const Entry& entry) {
    const std::size_t mask = slots.size() - 1;
    std::size_t perturb = entry.hash;
    std::size_t at = entry.hash & mask;
    while (true) {
      const std::size_t probes = at + 9 <= mask ? 9 : 0;
      for (std::size_t step = 0; step <= probes; ++step) {
        if (!slots[at + step]) {
          slots[at + step] = entry;
          return;
        }
      }
      perturb >>= 5;
      at = (at * 5 + 1 + perturb) & mask;
    }
  };
  const auto grow = [&] {
    if (used * 5 < (table.size() - 1) * 3) return;
    std::size_t size = 8;
    while (size <= used * 4) size <<= 1;
    std::vector<std::optional<Entry>> larger(size);
    for (const auto& entry : table)
      if (entry) place(larger, *entry);
    table = std::move(larger);
  };
  for (std::size_t row = 0; row < cells.size(); ++row) {
    const auto& cell = cells[row];
    if (cell.kind == Kind::kNull) continue;
    if (cell.kind == Kind::kStr) {
      if (texts.insert(cell.text).second) {
        ++used;
        grow();
      }
      continue;
    }
    if (cell.kind == Kind::kTimestamp || cell.kind == Kind::kDatetime) {
      const auto parsed = parse_timestamp_exact(cell.text);
      const auto key = parsed ? std::to_string(parsed->timezone_aware) + ":" + std::to_string(parsed->seconds) + ":" +
                                    std::to_string(parsed->nanoseconds)
                              : cell.text;
      if (times.insert(key).second) {
        if (const auto hash = python_aware_time_hash(cell.text, cell.kind == Kind::kTimestamp))
          place(table, Entry{row, static_cast<std::uint64_t>(*hash)});
        ++used;
        grow();
      }
      continue;
    }
    const double value = cell.kind == Kind::kInt   ? static_cast<double>(cell.integer)
                         : cell.kind == Kind::kBool ? (cell.flag ? 1.0 : 0.0)
                                                    : cell.real;
    const bool exact = cell.kind != Kind::kInt ||
                       static_cast<std::int64_t>(static_cast<double>(cell.integer)) == cell.integer;
    if (exact && std::any_of(numbers.begin(), numbers.end(), [&](const auto& seen) { return seen.first == value; }))
      continue;
    numbers.emplace_back(value, row);
    std::int64_t hash = 0;
    if (cell.kind == Kind::kInt) hash = python_int_hash(cell.integer);
    else if (cell.kind == Kind::kBool) hash = cell.flag ? 1 : 0;
    else hash = python_float_hash(cell.real);
    place(table, Entry{row, static_cast<std::uint64_t>(hash)});
    ++used;
    grow();
  }
  for (const auto& entry : table)
    if (entry && wanted(cells[entry->row])) return entry->row;
  // A wanted text or datetime sits wherever the seed puts it: the first in
  // row order stands for it.
  for (std::size_t row = 0; row < cells.size(); ++row)
    if (cells[row].kind != Kind::kNull && wanted(cells[row])) return row;
  return std::nullopt;
}

// pm4py's {id: value} of a column's non-null cells (dropna, then a dict by
// the event or object id): a repeated id holds its last non-null row's
// cell, the ids in first appearance order; every row of the id reads that
// cell (pm4py's feature code, observed black-box with a repeated id).
struct IdCells {
  std::vector<std::optional<std::size_t>> by_row;  // the row whose cell the row's id holds
  std::vector<FeatureCell> values;                  // the dict's values in its order
};
IdCells id_cells(const Ocel& log, bool events, const std::vector<FeatureCell>& cells) {
  const auto id_of = [&](std::size_t row) -> const std::string& {
    return events ? log.events[row].id : log.objects[row].id;
  };
  std::unordered_map<std::string_view, std::size_t> slot;
  std::vector<std::size_t> holder;
  for (std::size_t row = 0; row < cells.size(); ++row) {
    if (cells[row].kind == FeatureCell::Kind::kNull) continue;
    const auto [at, added] = slot.try_emplace(id_of(row), holder.size());
    if (added) holder.push_back(row);
    else holder[at->second] = row;
  }
  IdCells result;
  result.by_row.resize(cells.size());
  for (std::size_t row = 0; row < cells.size(); ++row)
    if (const auto found = slot.find(id_of(row)); found != slot.end()) result.by_row[row] = holder[found->second];
  result.values.reserve(holder.size());
  for (const auto row : holder) result.values.push_back(cells[row]);
  return result;
}

// The str attributes: one column per distinct str() of a non-null cell (in
// pm4py's set order, which follows the hash seed; native sorts them), 1.0
// where the row's cell prints so. The objects' family concatenates the raw
// value to the name, so a value that is no str raises TypeError (keys in
// order, the first value of the column's set; see python_set_first).
struct StrAttributeColumn {
  std::string name;
  std::vector<double> values;
};
std::vector<StrAttributeColumn> compatibility_str_attributes(const Ocel& log, bool events,
                                                             const std::vector<std::string>& keys) {
  require_feature_columns(log, events, keys);
  const auto offset = events ? event_time_offset(log) : std::nullopt;
  std::vector<StrAttributeColumn> result;
  // A repeated key is one entry of pm4py's dict of columns.
  std::set<std::string> done;
  for (const auto& key : keys) {
    if (!done.insert(key).second) continue;
    const auto cells = feature_column(log, events, key);
    const auto time_offset = key == "ocel:timestamp" ? offset : std::nullopt;
    const auto ids = id_cells(log, events, cells);
    std::vector<std::optional<std::string>> printed(cells.size());
    std::set<std::string> categories;
    if (!events)
      if (const auto at = python_set_first(ids.values, [](const FeatureCell& cell) { return cell.kind != FeatureCell::Kind::kStr; }))
        throw std::invalid_argument(std::string("TypeError: can only concatenate str (not \"") +
                                    feature_cell_type(ids.values[*at]) + "\") to str");
    for (std::size_t row = 0; row < cells.size(); ++row) {
      if (!ids.by_row[row]) continue;
      printed[row] = feature_cell_str(cells[*ids.by_row[row]], time_offset);
      categories.insert(*printed[row]);
    }
    for (const auto& category : categories) {
      StrAttributeColumn column{(events ? "@@event_attr_value_" : "@@object_attr_value_") + key + "_" + category,
                                std::vector<double>(cells.size(), 0.0)};
      for (std::size_t row = 0; row < cells.size(); ++row)
        if (printed[row] && *printed[row] == category) column.values[row] = 1.0;
      result.push_back(std::move(column));
    }
  }
  return result;
}

// The num attributes: float() of each cell, rows in order and keys in order
// within a row, a null cell 0 (fillna); a text float() cannot read raises
// ValueError, a datetime TypeError. Both families name the column
// "@@event_num_<key>" (the objects' one too).
std::vector<std::vector<double>> compatibility_num_attributes(const Ocel& log, bool events,
                                                              const std::vector<std::string>& keys) {
  require_feature_columns(log, events, keys);
  std::vector<std::vector<FeatureCell>> columns;
  std::vector<IdCells> ids;
  columns.reserve(keys.size());
  ids.reserve(keys.size());
  for (const auto& key : keys) {
    columns.push_back(feature_column(log, events, key));
    ids.push_back(id_cells(log, events, columns.back()));
  }
  const std::size_t rows = events ? log.events.size() : log.objects.size();
  std::vector<std::vector<double>> values(keys.size(), std::vector<double>(rows, 0.0));
  const FeatureCell null_cell;
  for (std::size_t row = 0; row < rows; ++row) {
    for (std::size_t at = 0; at < keys.size(); ++at) {
      const auto holder = ids[at].by_row[row];
      const auto& cell = holder ? columns[at][*holder] : null_cell;
      double& value = values[at][row];
      switch (cell.kind) {
        case FeatureCell::Kind::kNull: value = 0.0; break;
        case FeatureCell::Kind::kInt: value = static_cast<double>(cell.integer); break;
        case FeatureCell::Kind::kFloat: value = cell.real; break;
        case FeatureCell::Kind::kBool: value = cell.flag ? 1.0 : 0.0; break;
        case FeatureCell::Kind::kStr: {
          const auto parsed = detail::parse_python_float_text(cell.text);
          if (!parsed)
            throw std::invalid_argument("ValueError: could not convert string to float: " +
                                        ocel_frame::python_str_repr(cell.text));
          value = *parsed;
          break;
        }
        default:
          throw std::invalid_argument(
              std::string("TypeError: float() argument must be a string or a real number, not '") +
              feature_cell_type(cell) + "'");
      }
    }
  }
  return values;
}

std::vector<std::string> activity_names(const Ocel& log) {
  std::vector<std::string> values;
  values.reserve(log.events.size());
  for (const auto& event : log.events) values.push_back(event.activity);
  return ordered_unique(std::move(values));
}

std::vector<std::string> object_type_names(const Ocel& log) {
  std::vector<std::string> values;
  values.reserve(log.objects.size());
  for (const auto& object : log.objects) values.push_back(object.type);
  return ordered_unique(std::move(values));
}

// Each value's place in `names`.
std::vector<std::uint32_t> name_places(const std::vector<std::string>& names,
                                       std::size_t count,
                                       const std::function<const std::string&(std::size_t)>& name_of) {
  std::unordered_map<std::string_view, std::uint32_t> place;
  for (std::size_t at = 0; at < names.size(); ++at)
    place.emplace(names[at], static_cast<std::uint32_t>(at));
  std::vector<std::uint32_t> places(count);
  for (std::size_t row = 0; row < count; ++row) places[row] = place.at(name_of(row));
  return places;
}

ObjectPairs interaction_edges(
    const Ocel& log, const std::vector<std::vector<std::size_t>>& event_objects,
    OcelInteractionGraphSource source) {
  ObjectPairs edges;
  for (const auto& objects : event_objects) {
    std::vector<std::size_t> unique = objects;
    std::sort(unique.begin(), unique.end());
    unique.erase(std::unique(unique.begin(), unique.end()), unique.end());
    for (std::size_t left = 0; left < unique.size(); ++left)
      for (std::size_t right = left + 1; right < unique.size(); ++right)
        edges.emplace_back(unique[left], unique[right]);
  }
  sort_unique(edges);
  if (source == OcelInteractionGraphSource::kEventCooccurrence) return edges;
  IndexMap ids;
  for (std::size_t i = 0; i < log.objects.size(); ++i)
    ids.emplace(log.objects[i].id, i);
  for (const auto& relation : log.o2o) {
    const auto left = ids.find(relation.source_id);
    const auto right = ids.find(relation.target_id);
    if (left != ids.end() && right != ids.end() && left->second != right->second)
      edges.push_back(std::minmax(left->second, right->second));
  }
  sort_unique(edges);
  return edges;
}

struct ObjectGraphFamilies {
  ObjectPairs interaction;
  ObjectPairs descendants;
  ObjectPairs inheritance;
  ObjectPairs cobirth;
  ObjectPairs codeath;
};

std::vector<std::vector<std::size_t>> unique_event_objects(
    const std::vector<std::vector<std::size_t>>& event_objects) {
  auto result = event_objects;
  for (auto& objects : result) {
    std::sort(objects.begin(), objects.end());
    objects.erase(std::unique(objects.begin(), objects.end()), objects.end());
  }
  return result;
}

ObjectGraphFamilies build_object_graph_families(
    const Ocel& log, const std::vector<std::vector<std::size_t>>& event_objects) {
  ObjectGraphFamilies graphs;
  const auto event_objects_unique = unique_event_objects(event_objects);
  for (const auto& objects : event_objects_unique)
    for (std::size_t left = 0; left < objects.size(); ++left)
      for (std::size_t right = left + 1; right < objects.size(); ++right)
        graphs.interaction.emplace_back(objects[left], objects[right]);

  std::vector<std::size_t> forward_events(log.events.size());
  std::iota(forward_events.begin(), forward_events.end(), 0);
  {
    std::vector<char> seen(log.objects.size(), 0);
    for (const auto event : forward_events) {
      const auto& objects = event_objects_unique[event];
      std::vector<std::size_t> unseen;
      for (const auto object : objects)
        if (!seen[object]) unseen.push_back(object);
      for (const auto object : objects) {
        if (!seen[object]) continue;
        for (const auto child : unseen) graphs.descendants.emplace_back(object, child);
      }
      for (std::size_t left = 0; left < unseen.size(); ++left)
        for (std::size_t right = left + 1; right < unseen.size(); ++right)
          graphs.cobirth.emplace_back(unseen[left], unseen[right]);
      for (const auto object : unseen) seen[object] = 1;
    }
  }
  {
    std::vector<char> seen(log.objects.size(), 0);
    for (auto event = forward_events.rbegin(); event != forward_events.rend();
         ++event) {
      const auto& objects = event_objects_unique[*event];
      std::vector<std::size_t> unseen;
      for (const auto object : objects)
        if (!seen[object]) unseen.push_back(object);
      for (std::size_t left = 0; left < unseen.size(); ++left)
        for (std::size_t right = left + 1; right < unseen.size(); ++right)
          graphs.codeath.emplace_back(unseen[left], unseen[right]);
      for (const auto object : unseen) seen[object] = 1;
    }
  }

  std::vector<std::size_t> first(log.objects.size(), log.events.size());
  std::vector<std::size_t> last(log.objects.size(), log.events.size());
  for (std::size_t event = 0; event < event_objects_unique.size(); ++event)
    for (const auto object : event_objects_unique[event]) {
      first[object] = std::min(first[object], event);
      last[object] = event;
    }
  for (std::size_t event = 0; event < event_objects_unique.size(); ++event) {
    const auto& objects = event_objects_unique[event];
    for (const auto source : objects) {
      if (last[source] != event) continue;
      for (const auto target : objects)
        if (source != target && first[target] == event)
          graphs.inheritance.emplace_back(source, target);
    }
  }
  for (auto* family : {&graphs.interaction, &graphs.descendants, &graphs.inheritance,
                       &graphs.cobirth, &graphs.codeath})
    sort_unique(*family);
  const auto both_ways = graphs.inheritance;
  std::erase_if(graphs.inheritance, [&](const ObjectPair& edge) {
    return std::binary_search(both_ways.begin(), both_ways.end(), ObjectPair{edge.second, edge.first});
  });
  return graphs;
}

// By relation: the rows of its event and its object.
struct RelationRows {
  std::vector<std::uint32_t> event, object;
};

RelationRows event_relations(const Ocel& log, std::vector<std::vector<std::size_t>>& event_objects,
                             std::vector<std::vector<std::size_t>>& object_events) {
  ocel_ids::Relations places(log);
  if (places.events.size() != log.events.size() || places.events.contains(""))
    throw std::invalid_argument("OCEL feature events require unique non-empty ids");
  if (places.objects.size() != log.objects.size() || places.objects.contains(""))
    throw std::invalid_argument("OCEL feature objects require unique non-empty ids");
  event_objects.assign(log.events.size(), {});
  object_events.assign(log.objects.size(), {});
  // Each id has one row, so its place is its row.
  for (std::size_t row = 0; row < log.relations.size(); ++row) {
    if (!places.listed(row))
      throw std::invalid_argument("OCEL feature relation references an unknown id");
    event_objects[places.event_of[row]].push_back(places.object_of[row]);
    object_events[places.object_of[row]].push_back(places.event_of[row]);
  }
  return {std::move(places.event_of), std::move(places.object_of)};
}

// pm4py reads each event's instant as Timestamp.timestamp(): a time with
// nanosecond digits (an OCEL SQLite file keeps them) is rounded to the
// microsecond, and durations are differences of those floats (round BW,
// observed black-box); other times are the parsed seconds.
std::vector<std::optional<double>> event_times(const Ocel& log) {
  std::vector<std::optional<double>> times;
  times.reserve(log.events.size());
  for (const auto& event : log.events) {
    if (const auto exact = parse_timestamp_exact(event.timestamp); exact && exact->nanoseconds % 1000 != 0)
      times.push_back(frame_times::epoch_seconds(*exact));
    else
      times.push_back(parse_timestamp(event.timestamp));
  }
  return times;
}

std::optional<int> timestamp_integer(std::string_view text, std::size_t offset,
                                     std::size_t count) {
  if (offset + count > text.size() || count == 0) return std::nullopt;
  int result = 0;
  for (std::size_t index = 0; index < count; ++index) {
    const auto value = static_cast<unsigned char>(text[offset + index]);
    if (value < '0' || value > '9') return std::nullopt;
    result = result * 10 + static_cast<int>(value - '0');
  }
  return result;
}

// Return the number of civil days relative to 1970-01-01.  This Gregorian
// calculation intentionally never consults the process timezone, so calendar
// features preserve the source timestamp's local offset.
std::int64_t days_from_civil(int year, unsigned month, unsigned day) {
  year -= month <= 2;
  const auto era = (year >= 0 ? year : year - 399) / 400;
  const auto year_of_era = static_cast<unsigned>(year - era * 400);
  const auto month_prime = month > 2 ? month - 3 : month + 9;
  const auto day_of_year = (153 * month_prime + 2) / 5 + day - 1;
  const auto day_of_era = year_of_era * 365 + year_of_era / 4 -
                          year_of_era / 100 + day_of_year;
  return static_cast<std::int64_t>(era) * 146097 +
         static_cast<std::int64_t>(day_of_era) - 719468;
}

std::array<double, 5> calendar_features(std::string_view text, double seconds) {
  const auto year = timestamp_integer(text, 0, 4);
  const auto month = timestamp_integer(text, 5, 2);
  const auto day = timestamp_integer(text, 8, 2);
  if (!year || !month || !day || text.size() < 10 || text[4] != '-' ||
      text[7] != '-')
    throw std::invalid_argument("OCEL feature timestamp is invalid");

  int hour = 0;
  if (text.size() > 10) {
    if (text.size() < 16 ||
        (text[10] != 'T' && text[10] != 't' && text[10] != ' ') ||
        text[13] != ':')
      throw std::invalid_argument("OCEL feature timestamp is invalid");
    const auto parsed_hour = timestamp_integer(text, 11, 2);
    const auto parsed_minute = timestamp_integer(text, 14, 2);
    if (!parsed_hour || !parsed_minute)
      throw std::invalid_argument("OCEL feature timestamp is invalid");
    hour = *parsed_hour;
  }
  const auto weekday = days_from_civil(*year, static_cast<unsigned>(*month),
                                       static_cast<unsigned>(*day));
  const auto monday_zero = static_cast<int>(((weekday + 3) % 7 + 7) % 7);
  return {seconds, static_cast<double>(monday_zero), static_cast<double>(hour),
          static_cast<double>(*month), static_cast<double>(*day)};
}

class TableBuilder {
 public:
  TableBuilder(std::size_t rows, std::size_t max_features)
      : rows_(rows), max_features_(max_features) {}

  void add(std::string name, std::vector<double> values) {
    if (values.size() != rows_)
      throw std::invalid_argument("OCEL feature column has the wrong row count");
    if (name.empty()) throw std::invalid_argument("OCEL feature name is empty");
    if (columns_.size() >= max_features_)
      throw std::invalid_argument("OCEL feature count exceeds max_features");
    columns_.push_back({std::move(name), std::move(values)});
  }

  // `limit` keeps the first rows alone; the ids and types come for those.
  OcelFeatureTable finish(OcelFeatureVariant variant,
                          std::vector<std::string> row_ids,
                          std::vector<std::string> row_types,
                          std::optional<std::size_t> limit = std::nullopt) && {
    const auto shown = std::min(rows_, limit.value_or(rows_));
    OcelFeatureTable table;
    table.total_rows = rows_;
    table.variant = variant;
    table.row_ids = std::move(row_ids);
    table.row_types = std::move(row_types);
    table.feature_names.reserve(columns_.size());
    for (const auto& column : columns_)
      table.feature_names.push_back(column.name);
    table.values.assign(shown, std::vector<double>(columns_.size(), 0.0));
    for (std::size_t column = 0; column < columns_.size(); ++column) {
      const auto values = std::move(columns_[column].values);
      for (std::size_t row = 0; row < shown; ++row)
        table.values[row][column] = std::isfinite(values[row]) ? values[row] : 0.0;
    }
    return table;
  }

 private:
  std::size_t rows_;
  std::size_t max_features_;
  std::vector<Column> columns_;
};

void add_event_columns(TableBuilder& builder, const Ocel& log,
                       const OcelFeatureOptions& options,
                       const std::vector<std::string>& activities,
                       const std::vector<std::string>& object_types,
                       const std::vector<std::vector<std::size_t>>& event_objects,
                       const std::vector<std::vector<std::size_t>>& object_events,
                       const std::vector<std::optional<double>>& times,
                       const std::vector<std::string>& object_types_by_index) {
  // Compatibility style emits exactly the reference event columns, so the
  // native-only E2E and attribute-count columns are left out there.
  const bool compatibility_names =
      options.feature_name_style == OcelFeatureNameStyle::kCompatibility;
  if (options.include_activity_features) {
    for (const auto& activity : activities) {
      std::vector<double> values(log.events.size(), 0.0);
      for (std::size_t row = 0; row < log.events.size(); ++row)
        values[row] = log.events[row].activity == activity ? 1.0 : 0.0;
      builder.add("@@event_act_" + activity, std::move(values));
    }
  }
  if (options.include_timestamp_features) {
    const std::array<std::string, 5> names = {
        "@@event_timestamp", "@@event_timestamp_dayofweek",
        "@@event_timestamp_hour", "@@event_timestamp_month",
        "@@event_timestamp_day"};
    std::array<std::vector<double>, 5> values;
    for (auto& column : values) column.assign(log.events.size(), 0.0);
    for (std::size_t row = 0; row < log.events.size(); ++row) {
      if (!times[row]) continue;
      const auto fields = calendar_features(log.events[row].timestamp, *times[row]);
      for (std::size_t field = 0; field < names.size(); ++field) values[field][row] = fields[field];
    }
    for (std::size_t field = 0; field < names.size(); ++field)
      builder.add(names[field], std::move(values[field]));
  }
  const bool include_event_num_rel_objs =
      options.include_event_num_rel_objs_features.value_or(
          options.include_relation_features);
  const bool include_event_num_rel_objs_type =
      options.include_event_num_rel_objs_type_features.value_or(
          options.include_relation_features);
  if (include_event_num_rel_objs || include_event_num_rel_objs_type ||
      options.include_relation_features) {
    if (include_event_num_rel_objs) {
      std::vector<double> counts(log.events.size(), 0.0);
      for (std::size_t row = 0; row < log.events.size(); ++row)
        counts[row] = static_cast<double>(event_objects[row].size());
      builder.add("@@event_num_rel_objs", std::move(counts));
    }
    if (include_event_num_rel_objs_type) {
      const auto type_of = name_places(object_types, object_types_by_index.size(), [&](std::size_t object) -> const std::string& {
        return object_types_by_index[object];
      });
      std::vector<std::vector<double>> values(object_types.size());
      for (auto& column : values) column.assign(log.events.size(), 0.0);
      std::vector<std::size_t> last_event(log.objects.size(), log.events.size());
      for (std::size_t row = 0; row < log.events.size(); ++row)
        for (const auto object : event_objects[row]) {
          if (last_event[object] == row) continue;
          last_event[object] = row;
          values[type_of[object]][row] += 1.0;
        }
      for (std::size_t type = 0; type < object_types.size(); ++type)
        builder.add("@@event_num_rel_objs_type_" + object_types[type], std::move(values[type]));
    }
    if (options.include_relation_features && !compatibility_names) {
      std::map<std::string, std::size_t> event_index;
      for (std::size_t row = 0; row < log.events.size(); ++row)
        event_index.emplace(log.events[row].id, row);
      std::vector<double> outgoing(log.events.size(), 0.0);
      std::vector<double> incoming(log.events.size(), 0.0);
      for (const auto& relation : log.e2e) {
        const auto source = event_index.find(relation.source_id);
        const auto target = event_index.find(relation.target_id);
        if (source == event_index.end() || target == event_index.end())
          throw std::invalid_argument("OCEL feature E2E relation references an unknown id");
        outgoing[source->second] += 1.0;
        incoming[target->second] += 1.0;
      }
      builder.add("@@event_num_e2e_out", std::move(outgoing));
      builder.add("@@event_num_e2e_in", std::move(incoming));
    }
  }
  // Round FG: pm4py's str attribute family runs before its num one (a key
  // the frame lacks raises there first), both between the relation counts
  // and the endpoints (observed black-box, probes fg t1/p5.py to p11.py).
  if (compatibility_names) {
    for (auto& column : compatibility_str_attributes(log, true, options.string_event_attributes))
      builder.add(std::move(column.name), std::move(column.values));
    auto numbers = compatibility_num_attributes(log, true, options.numeric_event_attributes);
    for (std::size_t at = 0; at < numbers.size(); ++at)
      builder.add("@@event_num_" + options.numeric_event_attributes[at], std::move(numbers[at]));
  }
  const bool include_event_start_ot = options.include_event_start_ot_features.value_or(
      options.include_endpoint_features);
  const bool include_event_end_ot = options.include_event_end_ot_features.value_or(
      options.include_endpoint_features);
  if ((include_event_start_ot || include_event_end_ot) && compatibility_names) {
    // Reference event_start_ot/event_end_ot quirk: the endpoint event id of
    // every object is iterated as a string, so the per-type set holds the
    // id's characters (code points); an event scores 1 only when its whole
    // id is one of them. Both blocks are named "@@event_start_<type>", start
    // block first, types in sorted (groupby) order. Objects without
    // relations are skipped (the reference raises KeyError on them).
    auto sorted_types = object_types;
    std::sort(sorted_types.begin(), sorted_types.end());
    const auto add_quirk_block = [&](bool start) {
      for (const auto& type : sorted_types) {
        std::set<std::string> characters;
        for (std::size_t object = 0; object < object_events.size(); ++object) {
          if (object_types_by_index[object] != type || object_events[object].empty())
            continue;
          const auto& id = log.events[start ? object_events[object].front()
                                            : object_events[object].back()].id;
          for (std::size_t at = 0; at < id.size();) {
            const auto lead = static_cast<unsigned char>(id[at]);
            std::size_t length = lead < 0x80 ? 1 : lead >= 0xF0 ? 4
                                 : lead >= 0xE0 ? 3 : lead >= 0xC0 ? 2 : 1;
            if (at + length > id.size()) length = 1;
            characters.insert(id.substr(at, length));
            at += length;
          }
        }
        std::vector<double> values(log.events.size(), 0.0);
        for (std::size_t row = 0; row < log.events.size(); ++row)
          values[row] = characters.contains(log.events[row].id) ? 1.0 : 0.0;
        builder.add("@@event_start_" + type, std::move(values));
      }
    };
    if (include_event_start_ot) add_quirk_block(true);
    if (include_event_end_ot) add_quirk_block(false);
  } else if (include_event_start_ot || include_event_end_ot) {
    for (const auto& type : object_types) {
      if (include_event_start_ot) {
        std::vector<double> starts(log.events.size(), 0.0);
        std::map<std::size_t, bool> seen_start;
        for (std::size_t object = 0; object < object_events.size(); ++object) {
          if (object_types_by_index[object] != type || object_events[object].empty())
            continue;
          const auto event = object_events[object].front();
          if (seen_start.emplace(object, true).second) starts[event] = 1.0;
        }
        builder.add("@@event_start_" + type, std::move(starts));
      }
      if (include_event_end_ot) {
        std::vector<double> ends(log.events.size(), 0.0);
        std::map<std::size_t, bool> seen_end;
        for (std::size_t object = 0; object < object_events.size(); ++object) {
          if (object_types_by_index[object] != type || object_events[object].empty())
            continue;
          const auto event = object_events[object].back();
          if (seen_end.emplace(object, true).second) ends[event] = 1.0;
        }
        builder.add("@@event_end_" + type, std::move(ends));
      }
    }
  }
  if (options.include_attribute_counts && !compatibility_names) {
    std::vector<double> counts(log.events.size(), 0.0);
    for (std::size_t row = 0; row < log.events.size(); ++row)
      counts[row] = static_cast<double>(log.events[row].attributes.size());
    builder.add("@@event_num_attributes", std::move(counts));
  }

  auto add_numeric_attributes = [&](const std::vector<std::string>& keys) {
    for (const auto& key : keys) {
      std::vector<double> values(log.events.size(), 0.0);
      for (std::size_t row = 0; row < log.events.size(); ++row) {
        if (const auto* attr = find_attribute(log.events[row].attributes, key))
          if (const auto value = numeric_value(attr->value)) values[row] = *value;
      }
      builder.add("@@event_num_" + key, std::move(values));
    }
  };
  if (!compatibility_names) add_numeric_attributes(options.numeric_event_attributes);

  for (const auto& key : compatibility_names ? std::vector<std::string>{} : options.string_event_attributes) {
    std::vector<std::string> values;
    for (const auto& event : log.events)
      if (const auto* attr = find_attribute(event.attributes, key))
        if (const auto value = string_value(attr->value)) values.push_back(*value);
    const auto categories = sorted_unique(std::move(values));
    for (const auto& category : categories) {
      std::vector<double> column(log.events.size(), 0.0);
      for (std::size_t row = 0; row < log.events.size(); ++row)
        if (const auto* attr = find_attribute(log.events[row].attributes, key))
          if (const auto value = string_value(attr->value))
            column[row] = *value == category ? 1.0 : 0.0;
      const auto prefix = options.feature_name_style ==
                                  OcelFeatureNameStyle::kCompatibility
                              ? "@@event_attr_value_"
                              : "@@event_str_";
      builder.add(prefix + key + "_" + category, std::move(column));
    }
  }

  const bool include_new_interactions = options.include_new_interactions_features.value_or(
      options.include_interaction_features);
  if (include_new_interactions) {
    std::vector<double> new_interactions(log.events.size(), 0.0);
    // Reference new_interactions quirk: its "seen" set is never updated, so
    // every event counts all ordered relation pairs with a lexically smaller
    // first object id (relation multiplicity included).
    for (std::size_t row = 0; compatibility_names && row < event_objects.size(); ++row)
      for (const auto left : event_objects[row])
        for (const auto right : event_objects[row])
          if (log.objects[left].id < log.objects[right].id)
            new_interactions[row] += 1.0;
    if (!compatibility_names) {
      // Each pair of objects counts at its first event.
      std::vector<std::pair<ObjectPair, std::size_t>> pairs;
      for (std::size_t row = 0; row < event_objects.size(); ++row) {
        std::vector<std::size_t> objects = event_objects[row];
        std::sort(objects.begin(), objects.end());
        objects.erase(std::unique(objects.begin(), objects.end()), objects.end());
        for (std::size_t left = 0; left < objects.size(); ++left)
          for (std::size_t right = left + 1; right < objects.size(); ++right)
            pairs.push_back({{objects[left], objects[right]}, row});
      }
      std::sort(pairs.begin(), pairs.end());
      for (std::size_t at = 0; at < pairs.size(); ++at)
        if (at == 0 || pairs[at].first != pairs[at - 1].first) new_interactions[pairs[at].second] += 1.0;
    }
    builder.add(options.feature_name_style == OcelFeatureNameStyle::kCompatibility
                    ? "@@ev_new_interactions"
                    : "@@event_new_interactions",
                std::move(new_interactions));
  }
}

std::vector<Lifecycle> make_lifecycles(
    const Ocel& log, const std::vector<std::string>& activities,
    const std::vector<std::vector<std::size_t>>& object_events,
    const std::vector<std::optional<double>>& times) {
  const auto activity_of = name_places(activities, log.events.size(), [&](std::size_t event) -> const std::string& {
    return log.events[event].activity;
  });
  std::vector<std::size_t> last_object(activities.size(), log.objects.size());
  std::vector<Lifecycle> lifecycles(log.objects.size());
  for (std::size_t object = 0; object < log.objects.size(); ++object) {
    auto& lifecycle = lifecycles[object];
    // The relation stream is the lifecycle order.  Do not reorder it by
    // timestamp: relation rows may intentionally describe a non-monotonic
    // history, and path/first/last semantics follow that stream.
    lifecycle.event_indices = object_events[object];
    lifecycle.activities.reserve(lifecycle.event_indices.size());
    for (const auto event : lifecycle.event_indices) {
      const auto activity = activity_of[event];
      lifecycle.activities.push_back(activity);
      if (last_object[activity] != object) {
        last_object[activity] = object;
        ++lifecycle.unique_activities;
      }
      if (!times[event] || !std::isfinite(*times[event])) continue;
      if (!lifecycle.start) lifecycle.start = *times[event];
      lifecycle.end = *times[event];
    }
  }
  return lifecycles;
}

OcelFeatureOptions complete_object_preset(const OcelFeatureOptions& options) {
  auto result = options;
  // Neighbor and related-object projections aggregate this stable source
  // schema.  It intentionally contains the complete object feature families
  // but none of the projections that would recurse or add selected/native
  // extension columns.
  result.include_activity_features = false;
  result.include_attribute_counts = false;
  result.include_lifecycle_features = true;
  result.include_lifecycle_length_features = true;
  result.include_lifecycle_unique_activity_features = true;
  result.include_lifecycle_duration_features = true;
  result.include_lifecycle_activity_features = true;
  result.include_lifecycle_path_features = false;
  result.include_lifecycle_wip_features = false;
  // Explicit attribute selectors remain part of the source schema.  The
  // broad preset contributes the standard lifecycle/graph families; it does
  // not erase a caller's deliberate numeric or string attribute request.
  result.include_all_object_features = true;
  result.include_degree_centrality_features.reset();
  result.include_interaction_by_type_features.reset();
  result.include_general_interaction_features.reset();
  result.include_general_descendants_features.reset();
  result.include_general_inheritance_features.reset();
  result.include_cobirth_features.reset();
  result.include_codeath_features.reset();
  result.include_interaction_features = false;
  result.interaction_graph_source = OcelInteractionGraphSource::kEventCooccurrence;
  result.include_related_events_features = false;
  result.include_related_activities_features = false;
  result.include_related_objects_features = false;
  result.include_obj_con_in_graph_features = false;
  result.filter_per_type.reset();
  result.max_features = std::numeric_limits<std::size_t>::max();
  return result;
}

void add_object_columns(TableBuilder& builder, const Ocel& log,
                        const OcelFeatureOptions& options,
                        const std::vector<std::string>& activities,
                        const std::vector<std::string>& object_types,
                        const std::vector<std::vector<std::size_t>>& object_events,
                        const std::vector<std::vector<std::size_t>>& event_objects,
                        const std::vector<std::optional<double>>& times,
                        const std::vector<Lifecycle>& lifecycles) {
  // Compatibility style emits exactly the reference object columns: the
  // native-only type indicators and attribute count are left out there.
  const bool compatibility_names =
      options.feature_name_style == OcelFeatureNameStyle::kCompatibility;
  if (options.include_activity_features && !compatibility_names) {
    for (const auto& type : object_types) {
      std::vector<double> values(log.objects.size(), 0.0);
      for (std::size_t row = 0; row < log.objects.size(); ++row)
        values[row] = log.objects[row].type == type ? 1.0 : 0.0;
      builder.add("@@object_type_" + type, std::move(values));
    }
  }
  if (options.include_attribute_counts && !compatibility_names) {
    std::vector<double> values(log.objects.size(), 0.0);
    for (std::size_t row = 0; row < log.objects.size(); ++row)
      values[row] = static_cast<double>(log.objects[row].attributes.size());
    builder.add("@@object_num_attributes", std::move(values));
  }
  if (options.include_lifecycle_features.value_or(true)) {
    if (options.include_lifecycle_length_features.value_or(true)) {
      std::vector<double> length(log.objects.size(), 0.0);
      for (std::size_t row = 0; row < log.objects.size(); ++row)
        length[row] = static_cast<double>(lifecycles[row].event_indices.size());
      builder.add("@@object_lifecycle_length", std::move(length));
    }
    if (options.include_lifecycle_unique_activity_features.value_or(true)) {
      std::vector<double> unique(log.objects.size(), 0.0);
      for (std::size_t row = 0; row < log.objects.size(); ++row)
        unique[row] = static_cast<double>(lifecycles[row].unique_activities);
      builder.add("@@object_lifecycle_unq_act", std::move(unique));
    }
    if (options.include_lifecycle_duration_features.value_or(true)) {
      std::vector<double> duration(log.objects.size(), 0.0),
          start(log.objects.size(), 0.0), end(log.objects.size(), 0.0);
      for (std::size_t row = 0; row < log.objects.size(); ++row) {
        if (!lifecycles[row].start || !lifecycles[row].end) continue;
        duration[row] = *lifecycles[row].end - *lifecycles[row].start;
        start[row] = *lifecycles[row].start;
        end[row] = *lifecycles[row].end;
      }
      builder.add("@@object_lifecycle_duration", std::move(duration));
      builder.add("@@object_lifecycle_start_timestamp", std::move(start));
      builder.add("@@object_lifecycle_end_timestamp", std::move(end));
    }
    if (options.include_lifecycle_activity_features.value_or(true)) {
      std::vector<std::vector<double>> values(activities.size());
      for (auto& column : values) column.assign(log.objects.size(), 0.0);
      for (std::size_t row = 0; row < log.objects.size(); ++row)
        for (const auto activity : lifecycles[row].activities) values[activity][row] += 1.0;
      for (std::size_t activity = 0; activity < activities.size(); ++activity)
        builder.add("@@ocel_lif_activity_" + activities[activity], std::move(values[activity]));
    }
    if (options.include_lifecycle_path_features.value_or(false)) {
      std::map<std::pair<std::string, std::string>, std::vector<double>> paths;
      std::map<std::pair<std::uint32_t, std::uint32_t>, std::vector<double>*> column_of;
      for (std::size_t row = 0; row < log.objects.size(); ++row) {
        const auto& steps = lifecycles[row].activities;
        for (std::size_t i = 1; i < steps.size(); ++i) {
          auto& column = column_of[{steps[i - 1], steps[i]}];
          if (column == nullptr) {
            column = &paths[{activities[steps[i - 1]], activities[steps[i]]}];
            column->assign(log.objects.size(), 0.0);
          }
          (*column)[row] += 1.0;
        }
      }
      for (auto& [path, values] : paths)
        builder.add("@@ocel_lif_path_" + path.first + "##" + path.second, std::move(values));
    }
    if (options.include_lifecycle_wip_features.value_or(false)) {
      std::vector<double> wip(log.objects.size(), 0.0);
      // Sort valid lifecycles by their start/end boundary, then count the
      // contiguous suffix whose start is within the current end boundary.
      // The feature is intentionally directional: an earlier lifecycle can
      // see later starts, while a later nested lifecycle does not look back.
      // Restore the input object order after computing the window counts.
      // Round EP: an object without events (an OCEL CSV's object listed
      // but not related) takes part with the lifecycle start and end 0 (the
      // epoch), as pm4py's do (observed black-box, probe ep wip/w1.py).
      std::vector<std::size_t> ordered;
      std::vector<std::pair<double, double>> bounds(log.objects.size(), {0.0, 0.0});
      ordered.reserve(log.objects.size());
      for (std::size_t row = 0; row < log.objects.size(); ++row) {
        if (lifecycles[row].event_indices.empty()) {
          ordered.push_back(row);
        } else if (lifecycles[row].start && lifecycles[row].end) {
          bounds[row] = {*lifecycles[row].start, *lifecycles[row].end};
          ordered.push_back(row);
        }
      }
      std::stable_sort(ordered.begin(), ordered.end(), [&](std::size_t left,
                                                            std::size_t right) {
        return bounds[left] < bounds[right];
      });
      for (std::size_t position = 0; position < ordered.size(); ++position) {
        const auto row = ordered[position];
        const double end = bounds[row].second;
        std::size_t next = position + 1;
        while (next < ordered.size() && bounds[ordered[next]].first <= end)
          ++next;
        wip[row] = static_cast<double>(next - position);
      }
      builder.add("@@object_wip", std::move(wip));
    }
  }

  auto add_numeric_attributes = [&](const std::vector<std::string>& keys) {
    for (const auto& key : keys) {
      std::vector<double> values(log.objects.size(), 0.0);
      for (std::size_t row = 0; row < log.objects.size(); ++row)
        if (const auto* attr = find_attribute(log.objects[row].attributes, key))
          if (const auto value = numeric_value(attr->value)) values[row] = *value;
      builder.add("@@object_num_" + key, std::move(values));
    }
  };
  // Round FG: pm4py's str attribute family runs first (its KeyError and
  // TypeError come before the num family's), and the num family names its
  // columns "@@event_num_<key>" (observed black-box, probes fg t1/p5.py to
  // p11.py).
  if (compatibility_names) {
    for (auto& column : compatibility_str_attributes(log, false, options.string_object_attributes))
      builder.add(std::move(column.name), std::move(column.values));
    auto numbers = compatibility_num_attributes(log, false, options.numeric_object_attributes);
    for (std::size_t at = 0; at < numbers.size(); ++at)
      builder.add("@@event_num_" + options.numeric_object_attributes[at], std::move(numbers[at]));
  } else {
    add_numeric_attributes(options.numeric_object_attributes);
  }
  for (const auto& key : compatibility_names ? std::vector<std::string>{} : options.string_object_attributes) {
    std::vector<std::string> values;
    for (const auto& object : log.objects)
      if (const auto* attr = find_attribute(object.attributes, key))
        if (const auto value = string_value(attr->value)) values.push_back(*value);
    const auto categories = sorted_unique(std::move(values));
    for (const auto& category : categories) {
      std::vector<double> column(log.objects.size(), 0.0);
      for (std::size_t row = 0; row < log.objects.size(); ++row)
        if (const auto* attr = find_attribute(log.objects[row].attributes, key))
          if (const auto value = string_value(attr->value))
            column[row] = *value == category ? 1.0 : 0.0;
      const auto prefix = options.feature_name_style ==
                                  OcelFeatureNameStyle::kCompatibility
                              ? "@@object_attr_value_"
                              : "@@object_str_";
      builder.add(prefix + key + "_" + category, std::move(column));
    }
  }

  const bool include_all_object_features =
      options.include_all_object_features.value_or(false);
  const bool include_degree_centrality_features =
      options.include_degree_centrality_features.value_or(
          include_all_object_features || options.include_interaction_features);
  const bool include_interaction_by_type_features =
      options.include_interaction_by_type_features.value_or(
          include_all_object_features);
  if (include_degree_centrality_features ||
      options.include_interaction_features ||
      include_interaction_by_type_features) {
    const auto graph_source = options.interaction_graph_source.value_or(
        OcelInteractionGraphSource::kEventCooccurrence);
    const auto interactions = interaction_edges(
        log, event_objects, graph_source);
    // Each pair stands once, so an object has as many neighbors as pairs.
    std::vector<std::size_t> neighbors(log.objects.size(), 0);
    std::vector<char> active_objects(log.objects.size(), 0);
    for (const auto& objects : event_objects)
      for (const auto object : objects) active_objects[object] = 1;
    if (graph_source == OcelInteractionGraphSource::kEventAndO2O) {
      IndexMap object_ids;
      for (std::size_t row = 0; row < log.objects.size(); ++row)
        object_ids.emplace(log.objects[row].id, row);
      for (const auto& relation : log.o2o) {
        if (const auto source = object_ids.find(relation.source_id);
            source != object_ids.end())
          active_objects[source->second] = 1;
        if (const auto target = object_ids.find(relation.target_id);
            target != object_ids.end())
          active_objects[target->second] = 1;
      }
    }
    for (const auto& edge : interactions) {
      ++neighbors[edge.first];
      ++neighbors[edge.second];
    }
    if (include_degree_centrality_features) {
      std::vector<double> degree(log.objects.size(), 0.0);
      for (std::size_t row = 0; row < neighbors.size(); ++row)
        if (active_objects[row])
          degree[row] = static_cast<double>(neighbors[row]);
      // The reference graph holds only objects with an interaction, and
      // scales by the reciprocal of n - 1, so values such as 3 * 0.2 keep
      // its rounding.
      std::size_t nodes = 0;
      for (std::size_t row = 0; row < neighbors.size(); ++row)
        if (active_objects[row] && neighbors[row] != 0) ++nodes;
      const auto scale = nodes > 1 ? 1.0 / static_cast<double>(nodes - 1) : 1.0;
      for (std::size_t row = 0; row < degree.size(); ++row)
        if (active_objects[row]) degree[row] *= scale;
      builder.add("@@object_degree_centrality", std::move(degree));
    }
    if (include_interaction_by_type_features) {
      const auto type_of = name_places(object_types, log.objects.size(), [&](std::size_t object) -> const std::string& {
        return log.objects[object].type;
      });
      std::vector<std::vector<double>> values(object_types.size());
      for (auto& column : values) column.assign(log.objects.size(), 0.0);
      for (const auto& [left, right] : interactions) {
        values[type_of[right]][left] += 1.0;
        values[type_of[left]][right] += 1.0;
      }
      const auto prefix = options.feature_name_style == OcelFeatureNameStyle::kCompatibility
                              ? "@@object_interaction_graph_"
                              : "@@object_interaction_graph_ot_";
      for (std::size_t type = 0; type < object_types.size(); ++type)
        builder.add(prefix + object_types[type], std::move(values[type]));
    }
  }

  const bool include_general_interaction_features =
      options.include_general_interaction_features.value_or(
          include_all_object_features);
  const bool include_general_descendants_features =
      options.include_general_descendants_features.value_or(
          include_all_object_features);
  const bool include_general_inheritance_features =
      options.include_general_inheritance_features.value_or(
          include_all_object_features);
  const bool include_cobirth_features =
      options.include_cobirth_features.value_or(include_all_object_features);
  const bool include_codeath_features =
      options.include_codeath_features.value_or(include_all_object_features);
  const bool include_general_graph_features =
      include_general_interaction_features || include_general_descendants_features ||
      include_general_inheritance_features || include_cobirth_features ||
      include_codeath_features;
  if (include_general_graph_features) {
    const auto graphs = build_object_graph_families(log, event_objects);

    // Each pair stands once, the lower object first.
    const auto undirected_degrees = [&](const ObjectPairs& graph) {
      std::vector<double> result(log.objects.size(), 0.0);
      for (const auto& [left, right] : graph) {
        result[left] += 1.0;
        result[right] += 1.0;
      }
      return result;
    };
    const auto add_directed_degrees = [&](const ObjectPairs& graph,
                                          bool incoming, std::string name) {
      std::vector<double> values(log.objects.size(), 0.0);
      for (const auto& [source, target] : graph)
        values[incoming ? target : source] += 1.0;
      builder.add(std::move(name), std::move(values));
    };
    if (include_general_interaction_features)
      builder.add("@@object_general_interaction_graph",
                  undirected_degrees(graphs.interaction));
    if (include_general_descendants_features) {
      add_directed_degrees(graphs.descendants, true,
                           "@@object_general_descendants_graph_ascendants");
      add_directed_degrees(graphs.descendants, false,
                           "@@object_general_descendants_graph_descendants");
    }
    if (include_general_inheritance_features) {
      add_directed_degrees(graphs.inheritance, true,
                           "@@object_general_inheritance_graph_ascendants");
      add_directed_degrees(graphs.inheritance, false,
                           "@@object_general_inheritance_graph_descendants");
    }
    if (include_cobirth_features)
      builder.add("@@object_cobirth", undirected_degrees(graphs.cobirth));
    if (include_codeath_features)
      builder.add("@@object_codeath", undirected_degrees(graphs.codeath));
  }

  if (options.include_related_events_features ||
      options.include_related_activities_features) {
    // Build the event feature vectors once, then project them through the
    // relation stream for each object.  The source table uses the same option
    // groups as the standalone event variant, including selected attributes.
    TableBuilder event_builder(log.events.size(),
                               std::numeric_limits<std::size_t>::max());
    add_event_columns(event_builder, log, options, activities, object_types,
                      event_objects, object_events, times, [&]() {
                        std::vector<std::string> types;
                        types.reserve(log.objects.size());
                        for (const auto& object : log.objects) types.push_back(object.type);
                        return types;
                      }());
    std::vector<std::string> event_ids;
    event_ids.reserve(log.events.size());
    for (const auto& event : log.events) event_ids.push_back(event.id);
    const auto event_table = std::move(event_builder).finish(
        OcelFeatureVariant::kEvents, std::move(event_ids), {});

    if (options.include_related_events_features) {
      for (std::size_t feature = 0; feature < event_table.feature_names.size();
           ++feature) {
        std::vector<double> minimum(log.objects.size(), 0.0);
        std::vector<double> maximum(log.objects.size(), 0.0);
        for (std::size_t object = 0; object < log.objects.size(); ++object) {
          bool found = false;
          double min_value = std::numeric_limits<double>::infinity();
          double max_value = -std::numeric_limits<double>::infinity();
          for (const auto event : object_events[object]) {
            const auto value = event_table.values[event][feature];
            min_value = std::min(min_value, value);
            max_value = std::max(max_value, value);
            found = true;
          }
          if (found) {
            minimum[object] = min_value;
            maximum[object] = max_value;
          }
        }
        const auto& name = event_table.feature_names[feature];
        builder.add("@@rel_eve_min_" + name, std::move(minimum));
        builder.add("@@rel_eve_max_" + name, std::move(maximum));
      }
    }

    if (options.include_related_activities_features) {
      // object_events preserves raw relation order.  Therefore the last
      // matching event here intentionally follows relation order rather than
      // timestamp order.
      std::vector<std::string> related_activities;
      for (const auto& events : object_events)
        for (const auto event : events)
          related_activities.push_back(log.events[event].activity);
      related_activities = ordered_unique(std::move(related_activities));
      std::vector<std::vector<std::size_t>> last_by_activity(
          related_activities.size(),
          std::vector<std::size_t>(log.objects.size(), log.events.size()));
      for (std::size_t activity = 0; activity < related_activities.size(); ++activity)
        for (std::size_t object = 0; object < log.objects.size(); ++object)
          for (const auto event : object_events[object])
            if (log.events[event].activity == related_activities[activity])
              last_by_activity[activity][object] = event;
      for (std::size_t feature = 0; feature < event_table.feature_names.size();
           ++feature) {
        for (std::size_t activity = 0; activity < related_activities.size(); ++activity) {
          std::vector<double> values(log.objects.size(), 0.0);
          for (std::size_t object = 0; object < log.objects.size(); ++object)
            if (last_by_activity[activity][object] != log.events.size())
              values[object] = event_table.values[
                  last_by_activity[activity][object]][feature];
          builder.add("@@ev_act_fea_" + related_activities[activity] + "_" +
                          event_table.feature_names[feature],
                      std::move(values));
        }
      }
    }
  }

  if (options.include_obj_con_in_graph_features) {
    ObjectPairs selected_graph;
    switch (options.object_neighbor_graph) {
      case OcelObjectNeighborGraph::kInteraction:
        selected_graph = interaction_edges(
            log, event_objects,
            options.interaction_graph_source.value_or(
                OcelInteractionGraphSource::kEventCooccurrence));
        break;
      case OcelObjectNeighborGraph::kCobirth:
        selected_graph = build_object_graph_families(log, event_objects).cobirth;
        break;
      case OcelObjectNeighborGraph::kCodeath:
        selected_graph = build_object_graph_families(log, event_objects).codeath;
        break;
      default:
        throw std::invalid_argument("OCEL object_neighbor_graph is invalid");
    }
    // In ascending order: the pairs come sorted, those with a lower object first.
    std::vector<std::vector<std::size_t>> neighbors(log.objects.size());
    for (const auto& [left, right] : selected_graph) neighbors[right].push_back(left);
    for (const auto& [left, right] : selected_graph) neighbors[left].push_back(right);

    // Obtain the complete ordinary object feature set, with all derived
    // relation/neighbor controls disabled to avoid self-referential columns.
    auto base_options = complete_object_preset(options);
    TableBuilder base_builder(log.objects.size(), base_options.max_features);
    add_object_columns(base_builder, log, base_options, activities, object_types,
                       object_events, event_objects, times, lifecycles);
    std::vector<std::string> object_ids, object_types_for_rows;
    object_ids.reserve(log.objects.size());
    object_types_for_rows.reserve(log.objects.size());
    for (const auto& object : log.objects) {
      object_ids.push_back(object.id);
      object_types_for_rows.push_back(object.type);
    }
    const auto object_table = std::move(base_builder).finish(
        OcelFeatureVariant::kObjects, std::move(object_ids),
        std::move(object_types_for_rows));
    for (std::size_t feature = 0; feature < object_table.feature_names.size();
         ++feature) {
      std::vector<double> minimum(log.objects.size(), 0.0);
      std::vector<double> maximum(log.objects.size(), 0.0);
      for (std::size_t object = 0; object < log.objects.size(); ++object) {
        if (neighbors[object].empty()) continue;
        auto neighbor = neighbors[object].begin();
        double min_value = object_table.values[*neighbor][feature];
        double max_value = min_value;
        for (++neighbor; neighbor != neighbors[object].end(); ++neighbor) {
          min_value = std::min(min_value, object_table.values[*neighbor][feature]);
          max_value = std::max(max_value, object_table.values[*neighbor][feature]);
        }
        minimum[object] = min_value;
        maximum[object] = max_value;
      }
      const auto& name = object_table.feature_names[feature];
      builder.add("@@obj_graph_con_min_" + name, std::move(minimum));
      builder.add("@@obj_graph_con_max_" + name, std::move(maximum));
    }
  }
  (void)object_events;
  (void)times;
}

void add_related_object_columns(
    TableBuilder& builder, const Ocel& log, const OcelFeatureOptions& options,
    const std::vector<std::string>& activities,
    const std::vector<std::string>& object_types,
    const std::vector<std::vector<std::size_t>>& object_events,
    const std::vector<std::vector<std::size_t>>& event_objects,
    const std::vector<std::optional<double>>& times,
    const std::vector<Lifecycle>& lifecycles) {
  if (!options.include_related_objects_features) return;

  // Build the complete deterministic object schema used by the standalone
  // reference-compatible object preset. The aggregation itself is disabled
  // so the source schema cannot recurse.
  auto base_options = complete_object_preset(options);
  TableBuilder object_builder(log.objects.size(), base_options.max_features);
  add_object_columns(object_builder, log, base_options, activities, object_types,
                     object_events, event_objects, times, lifecycles);
  std::vector<std::string> object_ids, object_types_for_rows;
  object_ids.reserve(log.objects.size());
  object_types_for_rows.reserve(log.objects.size());
  for (const auto& object : log.objects) {
    object_ids.push_back(object.id);
    object_types_for_rows.push_back(object.type);
  }
  const auto object_table = std::move(object_builder).finish(
      OcelFeatureVariant::kObjects, std::move(object_ids),
      std::move(object_types_for_rows));

  for (std::size_t feature = 0; feature < object_table.feature_names.size();
       ++feature) {
    std::vector<double> minimum(log.events.size(), 0.0);
    std::vector<double> maximum(log.events.size(), 0.0);
    for (std::size_t event = 0; event < log.events.size(); ++event) {
      std::vector<std::size_t> related = event_objects[event];
      std::sort(related.begin(), related.end());
      related.erase(std::unique(related.begin(), related.end()), related.end());
      if (related.empty()) continue;
      double min_value = object_table.values[related.front()][feature];
      double max_value = min_value;
      for (std::size_t index = 1; index < related.size(); ++index) {
        const auto value = object_table.values[related[index]][feature];
        min_value = std::min(min_value, value);
        max_value = std::max(max_value, value);
      }
      minimum[event] = min_value;
      maximum[event] = max_value;
    }
    const auto& name = object_table.feature_names[feature];
    builder.add("@@rel_obj_fea_min_" + name, std::move(minimum));
    builder.add("@@rel_obj_fea_max_" + name, std::move(maximum));
  }
}

// The columns of the first `rows` relations. A relation's prefix is the
// object's events before it, so the columns count along the relations (round
// MU: each relation kept its own prefix, which for an object of 27,000
// events took all the memory there was).
void add_prefix_columns(
    TableBuilder& builder, const Ocel& log, const OcelFeatureOptions& options,
    const std::vector<std::string>& activities, const RelationRows& relations,
    std::size_t rows, const std::vector<std::optional<double>>& times) {
  const bool include_length = options.include_prefix_length_features.value_or(
      options.include_prefix_features);
  const bool include_timediff = options.include_prefix_timediff_features.value_or(
      options.include_prefix_features);
  const bool include_one_hot = options.include_prefix_one_hot_features.value_or(
      options.include_prefix_features);
  if (!include_length && !include_timediff && !include_one_hot) return;

  // Duplicate relation rows represent the same event/object identity. A
  // duplicate keeps the canonical prefix snapshot while the first row is
  // still the only row that advances the object-local history.
  std::vector<std::uint32_t> canonical(rows);
  std::vector<std::uint32_t> length(rows);
  std::vector<std::uint32_t> first_event(rows);
  {
    std::unordered_map<std::uint64_t, std::uint32_t> first_row;
    first_row.reserve(rows);
    std::vector<std::uint32_t> seen(log.objects.size(), 0), first(log.objects.size(), 0);
    for (std::size_t row = 0; row < rows; ++row) {
      const auto event = relations.event[row], object = relations.object[row];
      const auto [found, added] = first_row.try_emplace(
          (static_cast<std::uint64_t>(event) << 32) | object, static_cast<std::uint32_t>(row));
      canonical[row] = found->second;
      if (!added) {
        length[row] = length[found->second];
        first_event[row] = first_event[found->second];
        continue;
      }
      if (seen[object] == 0) first[object] = event;
      length[row] = seen[object]++;
      first_event[row] = first[object];
    }
  }

  if (include_length) builder.add("@@ev_obj_pref_length", std::vector<double>(length.begin(), length.end()));
  if (include_timediff) {
    std::vector<double> values(rows, 0.0);
    for (std::size_t row = 0; row < rows; ++row) {
      const auto& time = times[relations.event[row]];
      const auto& start = times[first_event[row]];
      if (length[row] != 0 && time && start) values[row] = *time - *start;
    }
    builder.add("@@ev_obj_pref_timediff", std::move(values));
  }
  if (include_one_hot) {
    const auto activity_of = name_places(activities, log.events.size(), [&](std::size_t event) -> const std::string& {
      return log.events[event].activity;
    });
    std::vector<std::uint32_t> seen(log.objects.size());
    for (std::size_t activity = 0; activity < activities.size(); ++activity) {
      std::fill(seen.begin(), seen.end(), 0u);
      std::vector<double> values(rows, 0.0);
      for (std::size_t row = 0; row < rows; ++row) {
        if (canonical[row] != row) {
          values[row] = values[canonical[row]];
          continue;
        }
        const auto object = relations.object[row];
        values[row] = seen[object];
        if (activity_of[relations.event[row]] == activity) ++seen[object];
      }
      builder.add("@@ev_obj_pref_act_" + activities[activity], std::move(values));
    }
  }
}

}  // namespace

const char* ocel_feature_variant_name(OcelFeatureVariant variant) {
  return variant_name(variant);
}

OcelFeatureTable extract_ocel_features(const Ocel& log,
                                       OcelFeatureVariant variant,
                                       const OcelFeatureOptions& options) {
  if (options.max_features == 0) throw std::invalid_argument("OCEL max_features must be positive");
  if (options.feature_name_style == OcelFeatureNameStyle::kCompatibility &&
      variant == OcelFeatureVariant::kEventsObjects) {
    throw std::invalid_argument(
        "OCEL compatibility feature names apply only to events or objects variants");
  }
  if (options.filter_per_type) {
    if (options.filter_per_type->empty())
      throw std::invalid_argument("OCEL filter_per_type must not be empty");
    if (variant != OcelFeatureVariant::kObjects)
      throw std::invalid_argument(
          "OCEL filter_per_type applies only to the objects variant");
  }
  // Round DV: a degenerate relations frame fails on the event id (events)
  // or the object id (objects) with the default families. Round EP: it fails
  // in the first family that reads it, in pm4py's order of families, and a
  // log whose families read no relation answers (observed black-box, probes
  // ep wip/rf.py and rf2.py: an OCEL CSV whose rows name no object).
  if (ocel_relations_frame_degenerate(log)) {
    const auto key_error = [](std::string_view column) {
      return std::invalid_argument("KeyError: '" + std::string(column) + "'");
    };
    const bool raw = ocel_raw_event_times(log);
    const bool nat_event = std::any_of(log.events.begin(), log.events.end(), [](const OcelEvent& event) {
      return event.raw_time == OcelRawTime::kNone && ocel_frame::nat_time_text(event.timestamp);
    });
    // The event families: the timestamps (a raw or NaT time raises there),
    // the relation counts, the endpoints, the new interactions.
    const auto event_families = [&](bool related_objects) {
      if (options.include_timestamp_features && raw && !log.events.empty())
        throw std::invalid_argument(std::string("AttributeError: '") + ocel_raw_time_type(log.events.front().raw_time) +
                                    "' object has no attribute 'timestamp'");
      if (options.include_timestamp_features && nat_event)
        throw std::invalid_argument(ocel_frame::nat_timestamp_error(log));
      if (options.include_event_num_rel_objs_features.value_or(options.include_relation_features) ||
          options.include_event_num_rel_objs_type_features.value_or(options.include_relation_features))
        throw key_error("ocel:eid");
      if (options.include_event_start_ot_features.value_or(options.include_endpoint_features) ||
          options.include_event_end_ot_features.value_or(options.include_endpoint_features))
        throw key_error("ocel:oid");
      if (options.include_new_interactions_features.value_or(options.include_interaction_features))
        throw key_error("ocel:eid");
      if (related_objects) throw key_error("ocel:oid");
    };
    if (variant == OcelFeatureVariant::kEvents) {
      event_families(options.include_related_objects_features);
    } else if (variant == OcelFeatureVariant::kObjects) {
      const bool lifecycle = options.include_lifecycle_features.value_or(true);
      const bool all = options.include_all_object_features.value_or(false);
      if (lifecycle && (options.include_lifecycle_length_features.value_or(true) ||
                        options.include_lifecycle_unique_activity_features.value_or(true) ||
                        options.include_lifecycle_duration_features.value_or(true)))
        throw key_error("ocel:oid");
      if (options.include_degree_centrality_features.value_or(all || options.include_interaction_features) ||
          options.include_interaction_features || options.include_general_interaction_features.value_or(all) ||
          options.include_general_descendants_features.value_or(all) ||
          options.include_general_inheritance_features.value_or(all) || options.include_cobirth_features.value_or(all) ||
          options.include_codeath_features.value_or(all))
        throw key_error("ocel:eid");
      if (lifecycle && options.include_lifecycle_activity_features.value_or(true)) throw key_error("ocel:oid");
      if (options.include_interaction_by_type_features.value_or(all)) throw key_error("ocel:eid");
      if (lifecycle && options.include_lifecycle_wip_features.value_or(false)) throw key_error("ocel:oid");
      if (options.include_related_events_features || options.include_related_activities_features)
        event_families(false);
      if ((lifecycle && options.include_lifecycle_path_features.value_or(false)) ||
          options.include_obj_con_in_graph_features)
        throw key_error("ocel:oid");
    } else {
      require_ocel_relation_column(log, "ocel:eid");
    }
  }
  // Round FD: the objects' lifecycle families sort the relations by their
  // time and group their activities (a temporary column may drop either).
  if (variant == OcelFeatureVariant::kObjects && options.include_lifecycle_features.value_or(true) &&
      (options.include_lifecycle_length_features.value_or(true) ||
       options.include_lifecycle_unique_activity_features.value_or(true) ||
       options.include_lifecycle_duration_features.value_or(true))) {
    require_ocel_relation_column_kept(log, "ocel:timestamp");
    require_ocel_relation_column_kept(log, "ocel:activity", true);
  }
  // Round DT: the reference reads the objects frame's type (events) or id
  // (objects) first.
  require_ocel_object_column(log, variant == OcelFeatureVariant::kObjects ? "ocel:oid" : "ocel:type");
  const bool related_object_event_context =
      options.include_related_objects_features &&
      variant == OcelFeatureVariant::kEvents;
  if (options.interaction_graph_source.has_value() &&
      *options.interaction_graph_source !=
          OcelInteractionGraphSource::kEventAndO2O &&
      *options.interaction_graph_source !=
          OcelInteractionGraphSource::kEventCooccurrence)
    throw std::invalid_argument("OCEL interaction_graph_source is invalid");
  if (options.interaction_graph_source.has_value() &&
      variant != OcelFeatureVariant::kObjects && !related_object_event_context)
    throw std::invalid_argument(
        "OCEL interaction_graph_source applies only to objects or related-object events");
  const bool event_control_supplied =
      options.include_event_num_rel_objs_features.has_value() ||
      options.include_event_num_rel_objs_type_features.has_value() ||
      options.include_event_start_ot_features.has_value() ||
      options.include_event_end_ot_features.has_value() ||
      options.include_new_interactions_features.has_value();
  if (event_control_supplied && variant != OcelFeatureVariant::kEvents) {
    throw std::invalid_argument(
        "OCEL independent event feature controls apply only to the events variant");
  }
  const bool object_graph_control_supplied =
      options.include_interaction_by_type_features.has_value() ||
      options.include_general_interaction_features.has_value() ||
      options.include_general_descendants_features.has_value() ||
      options.include_general_inheritance_features.has_value() ||
      options.include_cobirth_features.has_value() ||
      options.include_codeath_features.has_value();
  if (object_graph_control_supplied &&
      variant != OcelFeatureVariant::kObjects && !related_object_event_context) {
    throw std::invalid_argument(
        "OCEL object graph feature controls apply only to the objects variant");
  }
  if (options.include_degree_centrality_features.has_value() &&
      variant != OcelFeatureVariant::kObjects && !related_object_event_context) {
    throw std::invalid_argument(
        "OCEL degree centrality features apply only to the objects variant");
  }
  if (options.include_all_object_features.has_value() &&
      variant != OcelFeatureVariant::kObjects) {
    throw std::invalid_argument(
        "OCEL all-object features apply only to the objects variant");
  }
  if ((options.include_related_events_features ||
       options.include_related_activities_features ||
       options.include_obj_con_in_graph_features) &&
      variant != OcelFeatureVariant::kObjects && !related_object_event_context) {
    throw std::invalid_argument(
        "OCEL related-event and neighbor features apply only to the objects variant");
  }
  if (options.include_related_objects_features &&
      variant != OcelFeatureVariant::kEvents) {
    throw std::invalid_argument(
        "OCEL related-object features apply only to the events variant");
  }
  const bool pointwise_control_supplied =
      options.include_event_pointwise_features.has_value() ||
      options.include_object_pointwise_features.has_value();
  if (pointwise_control_supplied &&
      variant != OcelFeatureVariant::kEventsObjects) {
    throw std::invalid_argument(
        "OCEL pointwise feature controls apply only to the events_objects variant");
  }
  const bool prefix_control_disabled =
      !options.include_prefix_features ||
      options.include_prefix_length_features.has_value() ||
      options.include_prefix_timediff_features.has_value() ||
      options.include_prefix_one_hot_features.has_value();
  if (variant != OcelFeatureVariant::kEventsObjects && prefix_control_disabled)
    throw std::invalid_argument(
        "OCEL prefix features apply only to the events_objects variant");
  const bool lifecycle_object_control_disabled =
      options.include_lifecycle_features.has_value() ||
      options.include_lifecycle_length_features.has_value() ||
      options.include_lifecycle_unique_activity_features.has_value() ||
      options.include_lifecycle_duration_features.has_value() ||
      options.include_lifecycle_activity_features.has_value() ||
      options.include_lifecycle_path_features.has_value() ||
      options.include_lifecycle_wip_features.has_value();
  if (lifecycle_object_control_disabled &&
      variant != OcelFeatureVariant::kObjects && !related_object_event_context) {
    throw std::invalid_argument(
        "OCEL lifecycle metric controls apply only to the objects variant");
  }
  std::vector<std::vector<std::size_t>> event_objects, object_events;
  const auto relation_rows = event_relations(log, event_objects, object_events);
  const auto times = event_times(log);
  // Round EL: a raw time column (OcelRawTime) raises under the reference
  // names as the reference does (below).
  const bool raw_times = ocel_raw_event_times(log);
  if (options.include_timestamp_features &&
      !(raw_times && options.feature_name_style == OcelFeatureNameStyle::kCompatibility)) {
    for (std::size_t event = 0; event < log.events.size(); ++event)
      if (!log.events[event].timestamp.empty() && !times[event])
        throw std::invalid_argument("OCEL feature timestamp is invalid");
  }
  const auto activities = activity_names(log);
  const auto object_types = object_type_names(log);
  std::vector<std::string> object_types_by_index;
  object_types_by_index.reserve(log.objects.size());
  for (const auto& object : log.objects) object_types_by_index.push_back(object.type);
  const auto lifecycles = make_lifecycles(log, activities, object_events, times);

  // Round EF: under the reference names, an event or object without
  // relations (a CSV import, or a classic JSON whose objects or events frame
  // dropped its partners) fails as the reference fails (observed black-box):
  // the event relation counts look every event up (KeyError on the first
  // such event in table order), the endpoint columns every object (the first
  // such object), the object descendants, cobirth and neighbor graphs the
  // first such event, inheritance and codeath the last, in the reference's
  // order of feature families.
  if (options.feature_name_style == OcelFeatureNameStyle::kCompatibility) {
    const auto key_error = [](const std::string& id) {
      return std::invalid_argument("KeyError: " + ocel_frame::python_str_repr(id));
    };
    std::optional<std::size_t> first_event, last_event, first_object;
    for (std::size_t event = 0; event < log.events.size(); ++event)
      if (event_objects[event].empty()) {
        if (!first_event) first_event = event;
        last_event = event;
      }
    // Round EP: the endpoint columns look the objects up type by type, the
    // types sorted, each type's objects in table order (observed black-box,
    // probe ep wip/k1.py: an OCEL CSV's objects listed but not related).
    for (std::size_t object = 0; object < log.objects.size(); ++object)
      if (object_events[object].empty() &&
          (!first_object || log.objects[object].type < log.objects[*first_object].type))
        first_object = object;
    // Round EG: a NaT event time (an OCEL 2.0 SQLite '' or NULL) raises in
    // the reference's timestamp columns of the events, and in the lifecycle
    // columns of an object whose events all have one (NaT times are left out
    // of the others); both families come before the lookups below (observed
    // black-box).
    const auto nat = [&](std::size_t event) {
      return log.events[event].raw_time == OcelRawTime::kNone && ocel_frame::nat_time_text(log.events[event].timestamp);
    };
    // Round EL: a raw time column (OcelRawTime) raises where pm4py first
    // takes a value's timestamp(): the timestamp columns of the events at
    // the first event, the lifecycle durations (and work in progress) at the
    // first object's first event (observed black-box).
    const auto raw_error = [&](std::size_t event) {
      return std::invalid_argument(std::string("AttributeError: '") + ocel_raw_time_type(log.events[event].raw_time) +
                                   "' object has no attribute 'timestamp'");
    };
    std::optional<std::size_t> first_object_event;
    if (raw_times)
      for (const auto& events : object_events)
        if (!events.empty()) {
          first_object_event = events.front();
          break;
        }
    const auto nat_error = [&] { return std::invalid_argument(ocel_frame::nat_timestamp_error(log)); };
    // Round EI: the checks follow the reference's order of feature
    // families. The work-in-progress family takes the lifecycle durations,
    // the related-event and related-activity families take the event
    // features (their timestamps, relation counts and endpoints), the
    // neighbor family the default object features (durations, then the
    // graphs), and the related-object family of the events the default object
    // features too, so each raises as those do (observed black-box: they
    // answered on NaT times and events without relations).
    bool nat_object = false;
    for (const auto& events : object_events)
      if (!events.empty() && std::all_of(events.begin(), events.end(), nat)) nat_object = true;
    bool nat_event = false;
    for (std::size_t event = 0; event < log.events.size(); ++event)
      if (nat(event)) nat_event = true;
    const bool relation_counts =
        options.include_event_num_rel_objs_features.value_or(options.include_relation_features) ||
        options.include_event_num_rel_objs_type_features.value_or(options.include_relation_features);
    const bool endpoints =
        options.include_event_start_ot_features.value_or(options.include_endpoint_features) ||
        options.include_event_end_ot_features.value_or(options.include_endpoint_features);
    // Round FG: the attribute families (str, then num) come between the
    // relation counts and the endpoints of the events, between the
    // lifecycle activities and the interactions by type of the objects
    // (observed black-box: q33's ValueError before the endpoints' KeyError).
    const auto attribute_family_errors = [&](bool events) {
      (void)compatibility_str_attributes(log, events,
                                         events ? options.string_event_attributes : options.string_object_attributes);
      (void)compatibility_num_attributes(log, events,
                                         events ? options.numeric_event_attributes : options.numeric_object_attributes);
    };
    const auto event_family_errors = [&](bool attributes) {
      if (options.include_timestamp_features && raw_times && !log.events.empty()) throw raw_error(0);
      if (options.include_timestamp_features && nat_event) throw nat_error();
      if (relation_counts && first_event) throw key_error(log.events[*first_event].id);
      if (attributes) attribute_family_errors(true);
      if (endpoints && first_object) throw key_error(log.objects[*first_object].id);
    };
    const auto default_object_family_errors = [&] {
      if (first_object_event) throw raw_error(*first_object_event);
      if (nat_object) throw nat_error();
      if (first_event) throw key_error(log.events[*first_event].id);
    };
    if (variant == OcelFeatureVariant::kEvents) {
      event_family_errors(true);
      if (options.include_related_objects_features) default_object_family_errors();
    } else if (variant == OcelFeatureVariant::kObjects) {
      const bool lifecycle = options.include_lifecycle_features.value_or(true);
      if (lifecycle && options.include_lifecycle_duration_features.value_or(true) && first_object_event)
        throw raw_error(*first_object_event);
      if (lifecycle && options.include_lifecycle_duration_features.value_or(true) && nat_object) throw nat_error();
      if (first_event) {
        const bool all = options.include_all_object_features.value_or(false);
        if (options.include_general_descendants_features.value_or(all))
          throw key_error(log.events[*first_event].id);
        if (options.include_general_inheritance_features.value_or(all))
          throw key_error(log.events[*last_event].id);
        if (options.include_cobirth_features.value_or(all)) throw key_error(log.events[*first_event].id);
        if (options.include_codeath_features.value_or(all)) throw key_error(log.events[*last_event].id);
      }
      attribute_family_errors(false);
      if (lifecycle && options.include_lifecycle_wip_features.value_or(false) && first_object_event)
        throw raw_error(*first_object_event);
      if (lifecycle && options.include_lifecycle_wip_features.value_or(false) && nat_object) throw nat_error();
      // Round FH: the related events run the whole events algorithm, so its
      // attribute families (str, then num) come before the endpoints' KeyError
      // (observed black-box: q34's CSV chain results, num_ev_attr's ValueError
      // before an unrelated object's KeyError).
      if (options.include_related_events_features || options.include_related_activities_features)
        event_family_errors(true);
      if (options.include_obj_con_in_graph_features) default_object_family_errors();
    }
  }

  if (variant == OcelFeatureVariant::kEvents) {
    TableBuilder builder(log.events.size(), options.max_features);
    add_event_columns(builder, log, options, activities, object_types, event_objects,
                      object_events, times, object_types_by_index);
    add_related_object_columns(builder, log, options, activities, object_types,
                               object_events, event_objects, times, lifecycles);
    const auto shown = std::min(log.events.size(), options.row_limit.value_or(log.events.size()));
    std::vector<std::string> ids;
    ids.reserve(shown);
    for (std::size_t row = 0; row < shown; ++row) ids.push_back(log.events[row].id);
    return std::move(builder).finish(variant, std::move(ids), {}, shown);
  }
  if (variant == OcelFeatureVariant::kObjects) {
    TableBuilder builder(log.objects.size(), options.max_features);
    add_object_columns(builder, log, options, activities, object_types, object_events,
                       event_objects, times, lifecycles);
    std::vector<std::string> ids, types;
    ids.reserve(log.objects.size());
    types.reserve(log.objects.size());
    for (const auto& object : log.objects) {
      ids.push_back(object.id);
      types.push_back(object.type);
    }
    auto table = std::move(builder).finish(variant, std::move(ids), std::move(types));
    if (options.filter_per_type) {
      std::vector<std::string> filtered_ids, filtered_types;
      std::vector<std::vector<double>> filtered_values;
      filtered_ids.reserve(table.row_ids.size());
      filtered_types.reserve(table.row_types.size());
      filtered_values.reserve(table.values.size());
      for (std::size_t row = 0; row < table.row_ids.size(); ++row) {
        if (table.row_types[row] != *options.filter_per_type) continue;
        filtered_ids.push_back(table.row_ids[row]);
        filtered_types.push_back(table.row_types[row]);
        filtered_values.push_back(std::move(table.values[row]));
      }
      table.row_ids = std::move(filtered_ids);
      table.row_types = std::move(filtered_types);
      table.values = std::move(filtered_values);
      table.total_rows = table.row_ids.size();
    }
    if (options.row_limit && *options.row_limit < table.row_ids.size()) {
      table.row_ids.resize(*options.row_limit);
      table.row_types.resize(*options.row_limit);
      table.values.resize(*options.row_limit);
    }
    return table;
  }

  const auto row_count = std::min(log.relations.size(), options.row_limit.value_or(log.relations.size()));

  TableBuilder builder(row_count, options.max_features);
  const auto project = [&](const OcelFeatureTable& source, bool project_event) {
    for (std::size_t column = 0; column < source.feature_names.size(); ++column) {
      std::vector<double> values;
      values.reserve(row_count);
      const auto& rows = project_event ? relation_rows.event : relation_rows.object;
      for (std::size_t row = 0; row < row_count; ++row) values.push_back(source.values[rows[row]][column]);
      builder.add(source.feature_names[column], std::move(values));
    }
  };
  if (options.include_event_pointwise_features.value_or(true)) {
    // The standalone source is built only when its projection is selected;
    // this keeps disabled pointwise families out of feature-cap accounting.
    TableBuilder event_builder(log.events.size(), options.max_features);
    auto events_objects_options = options;
    events_objects_options.include_related_objects_features = false;
    add_event_columns(event_builder, log, events_objects_options, activities,
                      object_types, event_objects, object_events, times,
                      object_types_by_index);
    std::vector<std::string> event_ids;
    event_ids.reserve(log.events.size());
    for (const auto& event : log.events) event_ids.push_back(event.id);
    const auto event_table = std::move(event_builder).finish(
        OcelFeatureVariant::kEvents, std::move(event_ids), {});
    project(event_table, true);
  }
  if (options.include_object_pointwise_features.value_or(true)) {
    TableBuilder object_builder(log.objects.size(), options.max_features);
    add_object_columns(object_builder, log, options, activities, object_types,
                       object_events, event_objects, times, lifecycles);
    std::vector<std::string> object_ids, object_types_for_rows;
    object_ids.reserve(log.objects.size());
    object_types_for_rows.reserve(log.objects.size());
    for (const auto& object : log.objects) {
      object_ids.push_back(object.id);
      object_types_for_rows.push_back(object.type);
    }
    const auto object_table = std::move(object_builder).finish(
        OcelFeatureVariant::kObjects, std::move(object_ids),
        std::move(object_types_for_rows));
    project(object_table, false);
  }
  add_prefix_columns(builder, log, options, activities, relation_rows, row_count, times);
  std::vector<std::string> row_ids, row_types;
  row_ids.reserve(row_count);
  row_types.reserve(row_count);
  std::unordered_map<std::string, std::size_t> seen_ids;
  seen_ids.reserve(row_count);
  for (std::size_t row = 0; row < row_count; ++row) {
    const auto& relation = log.relations[row];
    auto id = relation.event_id + "::" + relation.object_id;
    const auto count = seen_ids[id]++;
    if (count != 0) id += "#" + std::to_string(count + 1);
    row_ids.push_back(std::move(id));
    row_types.push_back(log.objects[relation_rows.object[row]].type);
  }
  auto table = std::move(builder).finish(variant, std::move(row_ids), std::move(row_types));
  table.total_rows = log.relations.size();
  return table;
}

std::string serialize_ocel_features_json(const OcelFeatureTable& table) {
  (void)variant_name(table.variant);
  if (table.row_ids.size() != table.values.size() ||
      (!table.row_types.empty() && table.row_types.size() != table.row_ids.size()))
    throw std::invalid_argument("OCEL feature table row metadata is inconsistent");
  std::unordered_set<std::string_view> row_ids;
  row_ids.reserve(table.row_ids.size());
  for (const auto& row_id : table.row_ids)
    if (row_id.empty() || !row_ids.insert(row_id).second)
      throw std::invalid_argument("OCEL feature table row ids must be unique and non-empty");
  // Names may repeat: the reference-compatible event table names both the
  // start and the end endpoint blocks "@@event_start_<type>". Columns are
  // positional in this envelope.
  for (const auto& feature_name : table.feature_names)
    if (feature_name.empty())
      throw std::invalid_argument("OCEL feature table names must be non-empty");
  for (const auto& row : table.values) {
    if (row.size() != table.feature_names.size())
      throw std::invalid_argument("OCEL feature table columns are inconsistent");
    if (std::any_of(row.begin(), row.end(),
                    [](double value) { return !std::isfinite(value); }))
      throw std::invalid_argument("OCEL feature table values must be finite");
  }
  std::ostringstream out;
  out << "{\"family\":\"OCEL_FEATURES\",\"variant\":\""
      << variant_name(table.variant) << "\",\"row_count\":"
      << table.row_ids.size() << ",\"feature_count\":"
      << table.feature_names.size() << ",\"row_ids\":[";
  for (std::size_t i = 0; i < table.row_ids.size(); ++i) {
    if (i) out << ',';
    json_string(out, table.row_ids[i]);
  }
  out << "]";
  if (!table.row_types.empty()) {
    out << ",\"row_types\":[";
    for (std::size_t i = 0; i < table.row_types.size(); ++i) {
      if (i) out << ',';
      json_string(out, table.row_types[i]);
    }
    out << ']';
  }
  out << ",\"feature_names\":[";
  for (std::size_t i = 0; i < table.feature_names.size(); ++i) {
    if (i) out << ',';
    json_string(out, table.feature_names[i]);
  }
  out << "],\"values\":[";
  auto text = std::move(out).str();
  for (std::size_t row = 0; row < table.values.size(); ++row) {
    text += row ? ",[" : "[";
    for (std::size_t column = 0; column < table.values[row].size(); ++column) {
      if (column) text += ',';
      append_number(text, table.values[row][column]);
    }
    text += ']';
  }
  text += "]}";
  return text;
}

}  // namespace minera
