#include "minera/llm_abstractions.hpp"
#include "minera/ocdfg_edge_performance.hpp"

#include <algorithm>
#include <array>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <numeric>
#include <optional>
#include <stdexcept>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "frame_cells.hpp"
#include "frame_times.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/frame_keys.hpp"
#include "minera/log_conversion.hpp"
#include "minera/log_skeleton.hpp"
#include "minera/log_to_features.hpp"
#include "minera/temporal_profile.hpp"
#include "python_list_sort.hpp"
#include "python_scalar.hpp"
#include "minera/ocel_features.hpp"
#include "minera/timestamp.hpp"
#include "root_cause_unicode.hpp"

namespace minera {
namespace {

// ---------------------------------------------------------------------------
// Python text conventions

std::size_t code_points(std::string_view text) {
  return static_cast<std::size_t>(
      std::count_if(text.begin(), text.end(), [](unsigned char c) { return (c & 0xc0) != 0x80; }));
}

bool decode_code_point(std::string_view value, std::size_t start, char32_t& code, std::size_t& end) {
  const auto first = static_cast<unsigned char>(value[start]);
  unsigned count = 0;
  code = first;
  if (first < 0x80) {
  } else if (first >= 0xc2 && first <= 0xdf) {
    code = first & 0x1f;
    count = 1;
  } else if (first >= 0xe0 && first <= 0xef) {
    code = first & 0x0f;
    count = 2;
  } else if (first >= 0xf0 && first <= 0xf4) {
    code = first & 7;
    count = 3;
  } else {
    return false;
  }
  if (count > value.size() - start - 1) return false;
  for (unsigned i = 1; i <= count; ++i) {
    const auto next = static_cast<unsigned char>(value[start + i]);
    if ((next & 0xc0) != 0x80) return false;
    code = (code << 6) | (next & 63);
  }
  if ((count == 1 && code < 0x80) || (count == 2 && code < 0x800) || (count == 3 && code < 0x10000) ||
      code > 0x10ffff)
    return false;
  end = start + count + 1;
  return true;
}

// repr() of a Python str.
std::string py_repr(std::string_view value) {
  const char delimiter =
      value.find('\'') != std::string_view::npos && value.find('"') == std::string_view::npos ? '"' : '\'';
  std::string out(1, delimiter);
  constexpr char hex[] = "0123456789abcdef";
  for (std::size_t i = 0; i < value.size();) {
    char32_t code = 0;
    std::size_t end = i;
    if (!decode_code_point(value, i, code, end)) {
      out += value[i++];
      continue;
    }
    if (code == '\\' || code == static_cast<unsigned char>(delimiter)) {
      out += '\\';
      out += static_cast<char>(code);
    } else if (code == '\n') {
      out += "\\n";
    } else if (code == '\r') {
      out += "\\r";
    } else if (code == '\t') {
      out += "\\t";
    } else if (!root_cause_unicode_printable(code)) {
      const int digits = code <= 0xff ? 2 : code <= 0xffff ? 4 : 8;
      out += digits == 2 ? "\\x" : digits == 4 ? "\\u" : "\\U";
      for (int shift = (digits - 1) * 4; shift >= 0; shift -= 4) out += hex[(code >> shift) & 15];
    } else {
      out.append(value.substr(i, end - i));
    }
    i = end;
  }
  return out + delimiter;
}

// repr() of a Python float: the shortest round-trip digits, positional for
// decimal exponents in [-4, 16), scientific otherwise.
std::string py_float(double value) {
  if (std::isnan(value)) return "nan";
  if (std::isinf(value)) return value < 0 ? "-inf" : "inf";
  std::array<char, 64> buffer{};
  const auto result =
      std::to_chars(buffer.data(), buffer.data() + buffer.size(), value, std::chars_format::scientific);
  std::string text(buffer.data(), result.ptr);
  std::string sign;
  if (text.front() == '-') {
    sign = "-";
    text.erase(0, 1);
  }
  const auto e = text.find('e');
  const int exponent = std::stoi(text.substr(e + 1));
  std::string digits;
  for (const char c : text.substr(0, e))
    if (c != '.') digits += c;
  if (exponent < -4 || exponent >= 16) {
    std::string out = sign + digits.substr(0, 1);
    if (digits.size() > 1) out += "." + digits.substr(1);
    const int magnitude = std::abs(exponent);
    return out + (exponent < 0 ? "e-" : "e+") + (magnitude < 10 ? "0" : "") + std::to_string(magnitude);
  }
  if (exponent < 0) return sign + "0." + std::string(static_cast<std::size_t>(-exponent - 1), '0') + digits;
  const auto whole = static_cast<std::size_t>(exponent) + 1;
  if (digits.size() <= whole) return sign + digits + std::string(whole - digits.size(), '0') + ".0";
  return sign + digits.substr(0, whole) + "." + digits.substr(whole);
}

// Python "%.3f".
std::string fixed3(double value) {
  if (std::isnan(value)) return "nan";
  if (std::isinf(value)) return value < 0 ? "-inf" : "inf";
  std::array<char, 400> buffer{};
  const auto result =
      std::to_chars(buffer.data(), buffer.data() + buffer.size(), value, std::chars_format::fixed, 3);
  return {buffer.data(), result.ptr};
}

// ---------------------------------------------------------------------------
// NumPy reductions on float64 arrays

double pairwise_sum(const double* values, std::size_t count) {
  if (count < 8) {
    double total = 0.0;
    for (std::size_t i = 0; i < count; ++i) total += values[i];
    return total;
  }
  if (count <= 128) {
    std::array<double, 8> partial{};
    for (std::size_t j = 0; j < 8; ++j) partial[j] = values[j];
    std::size_t i = 8;
    for (; i < count - count % 8; i += 8)
      for (std::size_t j = 0; j < 8; ++j) partial[j] += values[i + j];
    double total = ((partial[0] + partial[1]) + (partial[2] + partial[3])) +
                   ((partial[4] + partial[5]) + (partial[6] + partial[7]));
    for (; i < count; ++i) total += values[i];
    return total;
  }
  std::size_t half = count / 2;
  half -= half % 8;
  return pairwise_sum(values, half) + pairwise_sum(values + half, count - half);
}

double numpy_mean(const std::vector<double>& values) {
  return pairwise_sum(values.data(), values.size()) / static_cast<double>(values.size());
}

double numpy_std(const std::vector<double>& values, std::size_t ddof = 0) {
  const double mean = numpy_mean(values);
  std::vector<double> squares;
  squares.reserve(values.size());
  for (const double value : values) squares.push_back((value - mean) * (value - mean));
  return std::sqrt(pairwise_sum(squares.data(), squares.size()) / static_cast<double>(values.size() - ddof));
}

// numpy.quantile(method="linear") of an already sorted array.
double numpy_quantile(const std::vector<double>& sorted, double q) {
  const double virtual_index = static_cast<double>(sorted.size() - 1) * q;
  // numpy's _get_indexes: an index at or past the last one reads the last
  // value with gamma = index + 1 (its previous index is -1), so a lone -0.0
  // stays -0.0 (round JC, fuzzed against numpy.quantile).
  if (virtual_index >= static_cast<double>(sorted.size() - 1)) {
    const double b = sorted.back(), difference = b - b, gamma = virtual_index + 1.0;
    return gamma >= 0.5 ? b - difference * (1.0 - gamma) : b + difference * gamma;
  }
  const double previous = std::floor(virtual_index);
  const auto low = static_cast<std::size_t>(previous);
  const auto high = low + 1;
  const double gamma = virtual_index - previous;
  const double a = sorted[low], b = sorted[high], difference = b - a;
  return gamma >= 0.5 ? b - difference * (1.0 - gamma) : a + difference * gamma;
}

constexpr std::array<double, 5> kQuantiles{0.0, 0.25, 0.5, 0.75, 1.0};

// numpy.quantile(method="linear") of a sorted int64 array (a date column's
// units): the neighbours' difference is taken in int64, then interpolated
// as floats (round BS: a nanosecond column's quantiles are an ulp apart
// from the float difference).
double numpy_int_quantile(const std::vector<std::int64_t>& sorted, double q) {
  const double virtual_index = static_cast<double>(sorted.size() - 1) * q;
  const double previous = std::floor(virtual_index);
  const auto low = static_cast<std::size_t>(previous);
  const auto high = std::min(low + 1, sorted.size() - 1);
  const double gamma = virtual_index - previous;
  const auto a = sorted[low], b = sorted[high];
  const double difference = static_cast<double>(b - a);
  return gamma >= 0.5 ? static_cast<double>(b) - difference * (1.0 - gamma)
                      : static_cast<double>(a) + difference * gamma;
}

template <typename Format>
std::string quantile_dict(std::vector<double> values, Format format) {
  std::sort(values.begin(), values.end());
  std::string text = "{";
  for (std::size_t i = 0; i < kQuantiles.size(); ++i) {
    if (i) text += ", ";
    text += py_float(kQuantiles[i]) + ": " + format(numpy_quantile(values, kQuantiles[i]));
  }
  return text + "}";
}

// ---------------------------------------------------------------------------
// Event table view: one row per event, event keys then case: prefixed keys.

enum class CellKind { kMissing, kString, kInt, kFloat, kBool, kDate };

struct Cell {
  CellKind kind = CellKind::kMissing;
  std::string text;      // string payload or integer digits
  double number = 0.0;   // int, float or bool value
  std::int64_t micros = 0;
  std::int32_t nanos = 0;   // a date's nanoseconds below the microsecond
  bool nano_text = false;   // a date spelled with more than six fraction digits
  bool aware = true;
  std::int32_t offset_minutes = 0;
};

// A date text with more than six fraction digits: read_csv's column of it is
// datetime64[ns] (round BO), whose Timestamps keep the nanoseconds.
bool nanosecond_text(std::string_view text) {
  const auto separator = text.find_first_of("Tt ");
  if (separator == std::string_view::npos) return false;
  const auto point = text.find('.', separator);
  if (point == std::string_view::npos) return false;
  auto end = point + 1;
  while (end < text.size() && text[end] >= '0' && text[end] <= '9') ++end;
  return end - point - 1 > 6;
}

// A date cell's instant in nanoseconds.
std::int64_t cell_nanos(const Cell& cell) { return cell.micros * 1000 + cell.nanos; }

Cell date_cell(std::string_view text) {
  Cell cell;
  const auto parsed = parse_timestamp_exact(text);
  if (!parsed) {
    cell.kind = CellKind::kString;
    cell.text = std::string(text);
    return cell;
  }
  cell.kind = CellKind::kDate;
  cell.micros = parsed->seconds * 1000000 + parsed->nanoseconds / 1000;
  cell.nanos = static_cast<std::int32_t>(parsed->nanoseconds % 1000);
  cell.nano_text = nanosecond_text(text);
  cell.aware = parsed->timezone_aware;
  cell.offset_minutes = parsed->offset_minutes;
  return cell;
}

Cell string_cell(std::string text) {
  Cell cell;
  cell.kind = CellKind::kString;
  cell.text = std::move(text);
  return cell;
}

Cell attribute_cell(const EventAttribute& attribute) {
  if (attribute.is_null) return {};
  Cell cell;
  switch (attribute.kind) {
    case AttributeKind::kInt: {
      cell.kind = CellKind::kInt;
      if (const auto* value = std::get_if<std::int64_t>(&attribute.typed_value)) {
        cell.text = std::to_string(*value);
        cell.number = static_cast<double>(*value);
      } else if (const auto* unsigned_value = std::get_if<std::uint64_t>(&attribute.typed_value)) {
        cell.text = std::to_string(*unsigned_value);
        cell.number = static_cast<double>(*unsigned_value);
      } else {
        const long long value = std::strtoll(attribute.value.c_str(), nullptr, 10);
        cell.text = std::to_string(value);
        cell.number = static_cast<double>(value);
      }
      return cell;
    }
    case AttributeKind::kFloat:
      cell.kind = CellKind::kFloat;
      if (const auto* value = std::get_if<double>(&attribute.typed_value))
        cell.number = *value;
      else
        cell.number = std::strtod(attribute.value.c_str(), nullptr);
      return cell;
    case AttributeKind::kBoolean:
      cell.kind = CellKind::kBool;
      if (const auto* value = std::get_if<bool>(&attribute.typed_value))
        cell.number = *value ? 1.0 : 0.0;
      else
        cell.number = attribute.value == "true" || attribute.value == "True" || attribute.value == "1" ? 1.0 : 0.0;
      return cell;
    case AttributeKind::kDate:
      return date_cell(attribute.value);
    default:
      return string_cell(attribute.value);
  }
}

using Row = std::vector<std::pair<std::string, Cell>>;

Cell first_class_cell(FirstClassAttributeState state, const std::string& text) {
  return state == FirstClassAttributeState::kNull ? Cell{} : string_cell(text);
}

void put(Row& row, std::string key, Cell cell) {
  for (auto& entry : row)
    if (entry.first == key) return;
  row.emplace_back(std::move(key), std::move(cell));
}

Row event_row(const Trace& trace, const Event& event) {
  Row row;
  if (event.has_activity()) put(row, "concept:name", first_class_cell(event.activity_state, event.activity));
  if (event.has_resource()) put(row, "org:resource", first_class_cell(event.resource_state, event.resource));
  if (event.has_timestamp())
    put(row, "time:timestamp",
        event.timestamp_state == FirstClassAttributeState::kNull ? Cell{} : date_cell(event.timestamp));
  if (event.has_lifecycle())
    put(row, "lifecycle:transition", first_class_cell(event.lifecycle_state, event.lifecycle));
  for (const auto& attribute : event.attributes) put(row, attribute.key, attribute_cell(attribute));
  if (trace.has_case_id())
    put(row, "case:concept:name", first_class_cell(trace.case_id_state, trace.case_id));
  for (const auto& attribute : trace.attributes)
    if (attribute.key != "concept:name") put(row, "case:" + attribute.key, attribute_cell(attribute));
  return row;
}

std::int64_t event_micros(const Event& event) {
  if (!event.has_timestamp() || event.timestamp_state == FirstClassAttributeState::kNull)
    throw std::invalid_argument("every event needs a timestamp");
  const auto cell = date_cell(event.timestamp);
  if (cell.kind != CellKind::kDate) throw std::invalid_argument("unparseable event timestamp");
  return cell.micros;
}

// The event's instant in the unit of the frame's timestamp column: a CSV
// column with a cell of more than six fraction digits is datetime64[ns]
// (round BS, observed black-box: pm4py's DFG and variant durations and the
// stream's order keep the nanoseconds there), else microseconds.
struct LogClock {
  bool nanoseconds = false;
  [[nodiscard]] std::int64_t instant(const Event& event) const {
    if (!nanoseconds) return event_micros(event);
    if (!event.has_timestamp() || event.timestamp_state == FirstClassAttributeState::kNull)
      throw std::invalid_argument("every event needs a timestamp");
    const auto cell = date_cell(event.timestamp);
    if (cell.kind != CellKind::kDate) throw std::invalid_argument("unparseable event timestamp");
    return cell_nanos(cell);
  }
  [[nodiscard]] double seconds(std::int64_t from, std::int64_t to) const {
    return static_cast<double>(to - from) / (nanoseconds ? 1e9 : 1e6);
  }
  // Timestamp.timestamp() of an instant in the clock's unit: microseconds
  // over 1e6, nanoseconds rounded to six decimals (frame_times::epoch_seconds).
  [[nodiscard]] double epoch(std::int64_t units) const {
    if (!nanoseconds) return static_cast<double>(units) / 1e6;
    ParsedExactTimestamp date;
    date.seconds = units / 1000000000;
    std::int64_t rest = units % 1000000000;
    if (rest < 0) {
      rest += 1000000000;
      --date.seconds;
    }
    date.nanoseconds = static_cast<std::uint32_t>(rest);
    return frame_times::epoch_seconds(date);
  }
};

// The frame-keyed activities of options.activity_key (frame_keys.hpp), or
// nullopt for the events' own activity. A key that names no column of the
// frame throws pandas' KeyError: the DFG selects the columns ("['x'] not in
// index"), the variants look the column up ("Column not found: x").
std::optional<FrameKeyedActivities> frame_activity_key(const EventLog& log, const LlmAbstractionOptions& options,
                                                       bool selection) {
  const auto& key = options.activity_key;
  if (key.empty() || key == "concept:name" || !log.dataframe_columns) return std::nullopt;
  auto keyed = frame_keyed_activities(log, key);
  if (!keyed)
    throw std::invalid_argument(selection ? "KeyError: \"['" + key + "'] not in index\""
                                          : "KeyError: 'Column not found: " + key + "'");
  return keyed;
}

LogClock log_clock(const EventLog& log) {
  LogClock clock;
  if (!log.dataframe_columns || !log.dataframe_columns->csv_text) return clock;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events)
      if (event.has_timestamp() && nanosecond_text(event.timestamp)) {
        clock.nanoseconds = true;
        return clock;
      }
  return clock;
}

// Civil date of a day count since 1970-01-01.
void civil(std::int64_t days, int& year, int& month, int& day) {
  days += 719468;
  const std::int64_t era = (days >= 0 ? days : days - 146096) / 146097;
  const auto doe = static_cast<unsigned>(days - era * 146097);
  const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const unsigned mp = (5 * doy + 2) / 153;
  day = static_cast<int>(doy - (153 * mp + 2) / 5 + 1);
  month = static_cast<int>(mp < 10 ? mp + 3 : mp - 9);
  year = static_cast<int>(yoe + era * 400 + (month <= 2));
}

struct Fields {
  int year, month, day, hour, minute, second, micro;
};

Fields fields(std::int64_t micros) {
  std::int64_t seconds = micros / 1000000, micro = micros % 1000000;
  if (micro < 0) {
    micro += 1000000;
    --seconds;
  }
  std::int64_t days = seconds / 86400, rest = seconds % 86400;
  if (rest < 0) {
    rest += 86400;
    --days;
  }
  Fields out{};
  civil(days, out.year, out.month, out.day);
  out.hour = static_cast<int>(rest / 3600);
  out.minute = static_cast<int>(rest / 60 % 60);
  out.second = static_cast<int>(rest % 60);
  out.micro = static_cast<int>(micro);
  return out;
}

// repr() of a pandas Timestamp: microseconds, and nine fraction digits when
// it has nanoseconds below them.
std::string timestamp_repr(std::int64_t micros, bool aware, std::int32_t nanos = 0) {
  const auto f = fields(micros);
  std::array<char, 64> text{};
  std::snprintf(text.data(), text.size(), "%04d-%02d-%02d %02d:%02d:%02d", f.year, f.month, f.day, f.hour, f.minute,
                f.second);
  std::string out = "Timestamp('" + std::string(text.data());
  if (nanos) {
    std::snprintf(text.data(), text.size(), ".%06d%03d", f.micro, static_cast<int>(nanos));
    out += text.data();
  } else if (f.micro) {
    std::snprintf(text.data(), text.size(), ".%06d", f.micro);
    out += text.data();
  }
  return out + (aware ? "+0000', tz='UTC')" : "')");
}

std::string timedelta_repr(std::int64_t seconds) {
  std::int64_t days = seconds / 86400, rest = seconds % 86400;
  if (rest < 0) {
    rest += 86400;
    --days;
  }
  std::string out = "datetime.timedelta(";
  if (days) out += "days=" + std::to_string(days);
  if (rest) out += std::string(days ? ", " : "") + "seconds=" + std::to_string(rest);
  return out + ")";
}

// repr() of a Python datetime in its own UTC offset.
std::string datetime_repr(const Cell& cell) {
  const auto f = fields(cell.micros + static_cast<std::int64_t>(cell.offset_minutes) * 60000000);
  std::string out = "datetime.datetime(" + std::to_string(f.year) + ", " + std::to_string(f.month) + ", " +
                    std::to_string(f.day) + ", " + std::to_string(f.hour) + ", " + std::to_string(f.minute);
  if (f.second || f.micro) out += ", " + std::to_string(f.second);
  if (f.micro) out += ", " + std::to_string(f.micro);
  if (cell.aware)
    out += cell.offset_minutes == 0
               ? ", tzinfo=datetime.timezone.utc"
               : ", tzinfo=datetime.timezone(" + timedelta_repr(static_cast<std::int64_t>(cell.offset_minutes) * 60) +
                     ")";
  return out + ")";
}

std::string cell_repr(const Cell& cell) {
  switch (cell.kind) {
    case CellKind::kMissing:
      return "None";
    case CellKind::kString:
      return py_repr(cell.text);
    case CellKind::kInt:
      return cell.text;
    case CellKind::kFloat:
      return py_float(cell.number);
    case CellKind::kBool:
      return cell.number != 0.0 ? "True" : "False";
    case CellKind::kDate:
      return datetime_repr(cell);
  }
  return "None";
}

// str() of a value in an object column.
std::string cell_str(const Cell& cell) {
  switch (cell.kind) {
    case CellKind::kString:
      return cell.text;
    case CellKind::kDate: {
      const auto f = fields(cell.micros + static_cast<std::int64_t>(cell.offset_minutes) * 60000000);
      std::array<char, 64> text{};
      std::snprintf(text.data(), text.size(), "%04d-%02d-%02d %02d:%02d:%02d", f.year, f.month, f.day, f.hour,
                    f.minute, f.second);
      std::string out = text.data();
      if (f.micro) {
        std::snprintf(text.data(), text.size(), ".%06d", f.micro);
        out += text.data();
      }
      if (cell.aware) {
        const int offset = std::abs(cell.offset_minutes);
        std::snprintf(text.data(), text.size(), "%c%02d:%02d", cell.offset_minutes < 0 ? '-' : '+', offset / 60,
                      offset % 60);
        out += text.data();
      }
      return out;
    }
    default:
      return cell_repr(cell);
  }
}

// ---------------------------------------------------------------------------
// Performance aggregations

std::optional<double> aggregate(const std::string& name, std::vector<double> values, bool sample_stdev) {
  if (name == "mean") return numpy_mean(values);
  if (name == "sum") return pairwise_sum(values.data(), values.size());
  if (name == "max") return *std::max_element(values.begin(), values.end());
  if (name == "min") return *std::min_element(values.begin(), values.end());
  if (name == "median") {
    std::sort(values.begin(), values.end());
    const auto middle = values.size() / 2;
    return values.size() % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2.0;
  }
  if (name == "stdev") {
    // DFG arcs use the sample deviation (NaN for one value); variants use the
    // population deviation and have none for a single case.
    if (sample_stdev) return values.size() < 2 ? NAN : numpy_std(values, 1);
    if (values.size() < 2) return std::nullopt;
    return numpy_std(values);
  }
  return std::nullopt;
}

bool known_aggregation(const std::string& name) {
  return name == "mean" || name == "sum" || name == "max" || name == "min" || name == "median" || name == "stdev";
}

// The reference describes the event table, which has no rows for an empty
// trace, so empty traces neither form a variant nor count as cases.
std::size_t nonempty_cases(const EventLog& log) {
  return static_cast<std::size_t>(std::count_if(log.traces.begin(), log.traces.end(),
                                                [](const Trace& trace) { return !trace.events.empty(); }));
}

std::string frequency_text(std::size_t count, std::size_t total, bool relative) {
  if (!relative) return std::to_string(count);
  return std::to_string(static_cast<long long>(100.0 * static_cast<double>(count) / static_cast<double>(total))) +
         "\\%";
}

std::string performance_text(const std::vector<double>& values, const LlmAbstractionOptions& options, bool dfg) {
  const auto primary = aggregate(options.primary_performance_aggregation, values, dfg);
  if (!primary) throw std::invalid_argument("primary performance aggregation has no value");
  std::string text = "  performance = " + fixed3(*primary);
  const auto& secondary = options.secondary_performance_aggregation;
  if (!secondary.empty()) {
    const auto value = aggregate(secondary, values, dfg);
    if (value && !std::isnan(*value)) text += "  " + secondary + " = " + fixed3(*value);
  }
  return text;
}

// Feature columns described by count of positive values and their quantiles,
// by descending count, coefficient of variation and description.
std::string describe_features(const std::vector<std::string>& descriptions,
                              const std::vector<std::vector<double>>& columns, std::string text,
                              std::size_t max_len, bool log_features = false) {
  struct Entry {
    std::size_t count;
    double variation;
    std::string description, line;
  };
  std::vector<Entry> entries;
  for (std::size_t column = 0; column < columns.size(); ++column) {
    std::vector<double> values;
    for (const double value : columns[column])
      if (value > 0.0) values.push_back(value);
    if (values.empty()) continue;
    // The log features rank by the sample deviation over the mean, 0 for
    // one value (round JC, observed black-box: a lone inf ranks as 0, not
    // NaN); the object-centric features by the population deviation.
    const double variation = log_features ? (values.size() < 2 ? 0.0 : numpy_std(values, 1)) / numpy_mean(values)
                                          : numpy_std(values) / numpy_mean(values);
    entries.push_back({values.size(), variation, descriptions[column],
                       descriptions[column] + ":    number of non-zero values: " + std::to_string(values.size()) +
                           " ; quantiles of the non-zero: " + quantile_dict(values, py_float) + "\n"});
  }
  // Round JC (observed black-box): sorted(reverse=True) on the tuples
  // (count, variation, description), so a NaN variation (a column of NaN
  // cells) is neither above nor below another and lands where CPython's
  // sort leaves it.
  if (log_features) {
    detail::python_list_sort(entries, [](const Entry& left, const Entry& right) {
      if (left.count != right.count) return left.count < right.count;
      if (left.variation != right.variation) return left.variation < right.variation;
      return left.description < right.description;
    }, true);
  } else {
    std::stable_sort(entries.begin(), entries.end(), [](const Entry& left, const Entry& right) {
      if (left.count != right.count) return left.count > right.count;
      if (left.variation != right.variation) return left.variation > right.variation;
      return left.description > right.description;
    });
  }
  // The features descriptions stop once the text reaches max_len, so a text
  // exactly max_len long takes no further line (round BT, observed
  // black-box; the DFG, variants and stream descriptions stop only past it).
  for (const auto& entry : entries) {
    if (code_points(text) >= max_len) break;
    text += entry.line;
  }
  return text;
}

std::vector<std::string> split_text(std::string_view text, char separator) {
  std::vector<std::string> parts;
  std::size_t start = 0;
  for (std::size_t at; (at = text.find(separator, start)) != std::string_view::npos; start = at + 1)
    parts.emplace_back(text.substr(start, at - start));
  parts.emplace_back(text.substr(start));
  return parts;
}

// Description of a log-to-features column name.
std::string log_feature_description(const std::string& name) {
  if (name.starts_with("succession:")) {
    const auto parts = split_text(std::string_view(name).substr(11), '@');
    const auto pair = split_text(parts.back(), '#');
    return "Succession '" + pair.front() + "' -> '" + pair.back() + "' for the Values of the Attribute '" +
           parts.front() + "'";
  }
  if (name.starts_with("trace:") || name.starts_with("event:")) {
    const std::string scope = name.starts_with("trace:") ? "Case" : "Event";
    const auto parts = split_text(std::string_view(name).substr(6), '@');
    return parts.size() == 1 ? "Values for " + scope + " Attribute '" + parts.front() + "'"
                             : "Value '" + parts.back() + "' for " + scope + " Attribute '" + parts.front() + "'";
  }
  return "None";
}

// Description of an object feature column; the reference swaps the two
// inheritance-graph texts and names the descendants graph in one of them.
std::string object_feature_description(const std::string& name) {
  static const std::map<std::string, std::string> fixed{
      {"@@object_lifecycle_length", "Number of events in the lifecycle of the object"},
      {"@@object_lifecycle_duration", "Duration of the lifecycle of the object"},
      {"@@object_lifecycle_start_timestamp", "Start timestamp of the lifecycle of the object"},
      {"@@object_lifecycle_end_timestamp", "Completion timestamp of the lifecycle of the object"},
      {"@@object_degree_centrality", "Degree centrality of the object in the object interaction graph"},
      {"@@object_general_interaction_graph", "Number of objects related in the object interaction graph"},
      {"@@object_general_descendants_graph_ascendants",
       "Number of objects which precede the current object in the object descendants graph"},
      {"@@object_general_descendants_graph_descendants",
       "Number of objects which follow the current object in the object descendants graph"},
      {"@@object_general_inheritance_graph_ascendants",
       "Number of objects which follow the current object in the object inheritance graph"},
      {"@@object_general_inheritance_graph_descendants",
       "Number of objects which precede the current object in the object descendants graph"},
      {"@@object_cobirth", "Number of objects starting their lifecycle together with the current object"},
      {"@@object_codeath", "Number of objects ending their lifecycle together with the current object"},
      {"@@object_lifecycle_unq_act", "Number of unique activities in the lifecycle of the object"},
  };
  if (const auto found = fixed.find(name); found != fixed.end()) return found->second;
  constexpr std::string_view activity = "@@ocel_lif_activity_", interaction = "@@object_interaction_graph_";
  if (name.starts_with(activity)) return "Number of occurrences of the activity " + name.substr(activity.size());
  constexpr std::string_view path = "@@ocel_lif_path_";
  if (name.starts_with(path)) {
    const auto pair = name.substr(path.size());
    const auto split = pair.find("##");
    if (split != std::string::npos)
      return "Frequency of the path \"" + pair.substr(0, split) + "\" -> \"" + pair.substr(split + 2) +
             "\" in the lifecycle of the object";
  }
  if (name.starts_with(interaction))
    return "Number of object of type " + name.substr(interaction.size()) +
           " related to the current object in the object interaction graph";
  return name;
}

// ---------------------------------------------------------------------------

// One column of the event table to describe: a cell per row and, for a
// DataFrame upload, the class its dtype gives it (kInfer: from the cells, as
// the reference's conversion of an EventLog types them).
enum class ColumnClass { kInfer, kSkip, kNumbers, kDates, kCounts };

struct DescribedColumn {
  std::string key;
  std::vector<Cell> cells;
  ColumnClass kind = ColumnClass::kInfer;
};

// A frame cell as Python holds it, from str() of the cell and its type name
// (frame_keys' `printed` and `types`; "" for a str).
python::Scalar typed_cell(const std::string& printed, const std::string& type) {
  if (type.empty()) return python::text(printed);
  if (type == "bool") return python::boolean(printed == "True");
  if (type == "int") {
    if (auto value = python::integer_literal(printed)) return *value;
  }
  if (type == "float") return python::real(std::strtod(printed.c_str(), nullptr));
  if (type == "Timestamp") {
    if (auto value = python::date_literal(printed)) return *value;
  }
  return python::text(printed);
}

// Python's a == b on two cells: numbers by value across int, float and bool
// (exact past 2^53; a NaN equals nothing), anything else by type and value.
bool python_cells_equal(const python::Scalar& a, const python::Scalar& b) {
  if (python::is_number(a) && python::is_number(b)) {
    if ((a.kind == python::Scalar::Kind::kFloat && std::isnan(a.real)) ||
        (b.kind == python::Scalar::Kind::kFloat && std::isnan(b.real)))
      return false;
    return python::compare_numbers(a, b) == 0;
  }
  return python::identity(a) == python::identity(b);
}

// Python's a < b on two cells, its TypeError spelled as pm4py's message.
// A typed cell beside another type sits in an object column, whose dates
// read_xes holds as datetime.datetime (round JC, observed black-box).
std::string object_column_type_error(std::string message) {
  for (std::size_t at; (at = message.find("'Timestamp'")) != std::string::npos;)
    message.replace(at, 11, "'datetime.datetime'");
  return "TypeError: " + message;
}

bool python_cells_less(const python::Scalar& a, const python::Scalar& b) {
  try {
    return python::less(a, b);
  } catch (const python::TypeError& error) {
    throw std::invalid_argument(object_column_type_error(error.what()));
  }
}

// pandas' groupby sorts each level's distinct objects (in order of first
// appearance) with safe_sort: a number beside a date raises the TypeError of
// the first comparison numpy's argsort makes (round JC, observed black-box).
void check_level_sortable(const std::vector<python::Scalar>& uniques) {
  try {
    (void)python::safe_sort_order(uniques);
  } catch (const python::TypeError& error) {
    throw std::invalid_argument(object_column_type_error(error.what()));
  }
}

// The distinct objects of `cells` in order of first appearance (equal
// numbers one object).
void add_unique(std::vector<python::Scalar>& uniques, std::set<std::string>& seen, const python::Scalar& cell) {
  if (seen.insert(python::identity(cell)).second) uniques.push_back(cell);
}

// repr() of a datetime.datetime read_xes holds in an object column (its
// UTC instant: the frame's dates are UTC).
std::string datetime_repr(const python::Scalar& value) {
  const auto text = python::str(value);  // YYYY-MM-DD HH:MM:SS[.ffffff]+00:00
  const auto number = [&](std::size_t at, std::size_t length) { return std::stoll(text.substr(at, length)); };
  std::string out = "datetime.datetime(" + std::to_string(number(0, 4)) + ", " + std::to_string(number(5, 2)) + ", " +
                    std::to_string(number(8, 2)) + ", " + std::to_string(number(11, 2)) + ", " + std::to_string(number(14, 2));
  const long long second = number(17, 2);
  const long long micro = text.size() > 19 && text[19] == '.' ? number(20, 6) : 0;
  if (second || micro) out += ", " + std::to_string(second);
  if (micro) out += ", " + std::to_string(micro);
  return out + ", tzinfo=datetime.timezone.utc)";
}

bool numeric_cell_kind(CellKind kind) {
  return kind == CellKind::kInt || kind == CellKind::kFloat || kind == CellKind::kBool;
}

// A number cell as the Python object (an int exact past 2^53).
python::Scalar number_scalar(const Cell& cell) {
  if (cell.kind == CellKind::kBool) return python::boolean(cell.number != 0.0);
  if (cell.kind == CellKind::kInt)
    if (auto value = python::integer_literal(cell.text)) return *value;
  return python::real(cell.number);
}

// The described columns, in order. With merge_numbers (a DataFrame's object
// and bool columns) value counts key numbers by value, as Python dict keys
// do (True, 1 and 1.0 are one key, named by the first one met).
std::string describe_columns(const std::vector<DescribedColumn>& columns, std::size_t max_len,
                             bool merge_numbers) {
  std::map<std::string, std::string> lines;
  std::size_t measure = 0;
  struct Piece {
    std::size_t count;
    std::string column;
    std::size_t rank;
    std::string text, head;
  };
  std::vector<Piece> pieces;
  // Round JA (observed black-box): pm4py sorts every column's value counts
  // as one list of (column, value, count) in reverse by (count, column,
  // value), so a text and a number of one column tied on count raise
  // Python's TypeError at the first comparison CPython's sort makes.
  struct Ranked {
    std::size_t count;
    std::string column;
    python::Scalar value;
  };
  std::vector<Ranked> ranked;
  std::string unorderable;
  const auto cell_scalar = [](const Cell& cell) {
    if (cell.kind == CellKind::kString) return python::text(cell.text);
    if (cell.kind == CellKind::kDate) {
      python::Scalar value;
      value.kind = python::Scalar::Kind::kDate;
      const std::int64_t nanos = cell_nanos(cell);
      value.date.seconds = nanos / 1000000000 - (nanos % 1000000000 < 0);
      value.date.nanoseconds = static_cast<std::uint32_t>(nanos - value.date.seconds * 1000000000);
      value.date.timezone_aware = cell.aware;
      return value;
    }
    return number_scalar(cell);
  };
  for (const auto& described : columns) {
    const auto& key = described.key;
    const auto& column = described.cells;
    std::size_t missing = 0;
    bool all_date = true, all_bool = true, all_int = true, all_number = true, all_string = true;
    std::vector<const Cell*> present;
    for (const auto& cell : column) {
      if (cell.kind == CellKind::kMissing) {
        ++missing;
        continue;
      }
      present.push_back(&cell);
      all_date &= cell.kind == CellKind::kDate;
      all_bool &= cell.kind == CellKind::kBool;
      all_int &= cell.kind == CellKind::kInt;
      all_number &= cell.kind == CellKind::kInt || cell.kind == CellKind::kFloat;
      all_string &= cell.kind == CellKind::kString;
    }
    auto kind = described.kind;
    if (kind == ColumnClass::kInfer)
      kind = all_date                              ? ColumnClass::kDates
             : all_number && !(all_int && missing == 0) ? ColumnClass::kNumbers
             : !all_number && !all_string        ? ColumnClass::kCounts
                                                 : ColumnClass::kSkip;
    const auto empty = std::to_string(missing);
    if (kind == ColumnClass::kDates) {
      // pandas' quantiles of a date column interpolate its int64 units as
      // floats: microseconds, or nanoseconds for a datetime64[ns] column
      // (round BS: 1577836800123456789 ns reads back ...768).
      bool aware = false, nanoseconds = false;
      for (const auto* cell : present) nanoseconds |= cell->nano_text;
      std::vector<std::int64_t> values;
      for (const auto* cell : present) {
        values.push_back(nanoseconds ? cell_nanos(*cell) : cell->micros);
        aware |= cell->aware;
      }
      if (values.empty()) continue;
      std::sort(values.begin(), values.end());
      std::string quantiles = "{";
      for (std::size_t q = 0; q < kQuantiles.size(); ++q) {
        if (q) quantiles += ", ";
        quantiles += py_float(kQuantiles[q]) + ": ";
        quantiles += [&] {
                     const auto units = static_cast<std::int64_t>(numpy_int_quantile(values, kQuantiles[q]));
                     if (!nanoseconds) return timestamp_repr(units, aware);
                     auto micros = units / 1000;
                     auto nanos = units % 1000;
                     if (nanos < 0) {
                       nanos += 1000;
                       --micros;
                     }
                     return timestamp_repr(micros, aware, static_cast<std::int32_t>(nanos));
                   }();
      }
      lines[key] = key + "  empty: " + empty + "  quantiles: " + quantiles + "}";
      measure += code_points(lines[key]);
    } else if (kind == ColumnClass::kNumbers) {
      std::vector<double> values;
      for (const auto* cell : present) values.push_back(cell->number);
      // A float column of NaN cells only has NaN quantiles.
      lines[key] = key + "  empty: " + empty + "  quantiles: " +
                   (values.empty() ? std::string("{0.0: nan, 0.25: nan, 0.5: nan, 0.75: nan, 1.0: nan}")
                                   : quantile_dict(values, py_float));
      measure += code_points(lines[key]);
    } else if (kind == ColumnClass::kCounts) {
      // Boolean and mixed columns: value counts, by count and then value.
      struct Count {
        const Cell* cell;
        std::size_t count;
      };
      const auto same = [&](const Cell& a, const Cell& b) {
        if (merge_numbers && numeric_cell_kind(a.kind) && numeric_cell_kind(b.kind))
          return python_cells_equal(number_scalar(a), number_scalar(b));
        return a.kind == b.kind && a.text == b.text && a.number == b.number && a.micros == b.micros &&
               a.nanos == b.nanos;
      };
      std::vector<Count> counts;
      for (const auto* cell : present) {
        auto found = std::find_if(counts.begin(), counts.end(), [&](const Count& entry) { return same(*entry.cell, *cell); });
        if (found == counts.end())
          counts.push_back({cell, 1});
        else
          ++found->count;
      }
      if (counts.size() <= 1) continue;
      const auto family = [](const Cell& cell) {
        return cell.kind == CellKind::kString ? 0 : cell.kind == CellKind::kDate ? 2 : 1;
      };
      for (std::size_t i = 0; i < counts.size(); ++i)
        for (std::size_t j = i + 1; j < counts.size(); ++j)
          if (unorderable.empty() && counts[i].count == counts[j].count &&
              family(*counts[i].cell) != family(*counts[j].cell))
            unorderable = key;
      // value_counts: by count, ties where first met.
      {
        auto by_count = counts;
        std::stable_sort(by_count.begin(), by_count.end(),
                         [](const Count& left, const Count& right) { return left.count > right.count; });
        for (const auto& entry : by_count) ranked.push_back({entry.count, key, cell_scalar(*entry.cell)});
      }
      std::sort(counts.begin(), counts.end(), [&](const Count& left, const Count& right) {
        if (left.count != right.count) return left.count > right.count;
        const auto& a = *left.cell;
        const auto& b = *right.cell;
        if (family(a) == 0) return a.text > b.text;
        if (family(a) == 2) return cell_nanos(a) > cell_nanos(b);
        // Python orders the numbers exactly (two ints past 2^53, an int
        // beside a float; round JA).
        return python::compare_numbers(number_scalar(a), number_scalar(b)) > 0;
      });
      for (std::size_t rank = 0; rank < counts.size(); ++rank)
        pieces.push_back({counts[rank].count, key, rank,
                          " (" + cell_str(*counts[rank].cell) + "; freq. " + std::to_string(counts[rank].count) + ")",
                          key + "  empty: " + empty + " values:"});
    }
  }
  if (!unorderable.empty()) {
    detail::python_list_sort(ranked, [](const Ranked& left, const Ranked& right) {
      if (left.count != right.count) return left.count < right.count;
      if (left.column != right.column) return left.column < right.column;
      if (python_cells_equal(left.value, right.value)) return false;
      return python_cells_less(left.value, right.value);
    }, true);
    throw std::invalid_argument("column " + unorderable + " ties values that cannot be ordered");
  }
  std::stable_sort(pieces.begin(), pieces.end(), [](const Piece& left, const Piece& right) {
    if (left.count != right.count) return left.count > right.count;
    if (left.column != right.column) return left.column > right.column;
    return left.rank < right.rank;
  });
  std::map<std::string, std::string> started;
  for (const auto& piece : pieces) {
    if (measure >= max_len) break;
    auto found = started.find(piece.column);
    if (found == started.end()) {
      found = started.emplace(piece.column, piece.head).first;
      // The reference budget charges eight more characters per started column.
      measure += code_points(piece.head) + 8;
    }
    found->second += piece.text;
    measure += code_points(piece.text);
  }
  lines.insert(started.begin(), started.end());
  std::string text;
  for (const auto& [key, line] : lines) {
    if (!text.empty()) text += '\n';
    text += line;
  }
  return text;
}

// ---------------------------------------------------------------------------
// The DataFrame of a CSV or XES upload (format_dataframe's or read_xes's
// frame), which the reference abstractions read directly there.

enum class FrameDtype { kInt64, kFloat64, kBool, kStr, kStringNA, kObject, kDate };

struct FrameView {
  std::vector<std::string> keys;
  std::vector<FrameDtype> dtypes;
  std::vector<std::vector<Cell>> rows;  // a cell per key
  std::vector<std::int64_t> micros;     // each row's time:timestamp, in nanoseconds
};

FrameDtype frame_dtype(DataFrameColumnType type) {
  switch (type) {
    case DataFrameColumnType::kInt64: return FrameDtype::kInt64;
    case DataFrameColumnType::kFloat64: return FrameDtype::kFloat64;
    case DataFrameColumnType::kBool: return FrameDtype::kBool;
    case DataFrameColumnType::kString: return FrameDtype::kStr;
    case DataFrameColumnType::kObject: return FrameDtype::kObject;
    case DataFrameColumnType::kDate: return FrameDtype::kDate;
  }
  return FrameDtype::kObject;
}

Cell scalar_cell(const python::Scalar& value) {
  using Kind = python::Scalar::Kind;
  Cell cell;
  switch (value.kind) {
    case Kind::kText:
      return string_cell(value.text);
    case Kind::kBool:
      cell.kind = CellKind::kBool;
      cell.number = value.boolean ? 1.0 : 0.0;
      return cell;
    case Kind::kInt:
      cell.kind = CellKind::kInt;
      cell.text = (value.negative ? "-" : "") + value.digits;
      cell.number = std::strtod(cell.text.c_str(), nullptr);
      return cell;
    case Kind::kFloat:
      if (std::isnan(value.real)) return {};
      cell.kind = CellKind::kFloat;
      cell.number = value.real;
      return cell;
    case Kind::kDate:
      cell.kind = CellKind::kDate;
      cell.micros = value.date.seconds * 1000000 + value.date.nanoseconds / 1000;
      cell.nanos = static_cast<std::int32_t>(value.date.nanoseconds % 1000);
      cell.nano_text = nanosecond_text(value.text) || cell.nanos != 0;
      cell.aware = value.date.timezone_aware;
      cell.offset_minutes = value.date.offset_minutes;
      return cell;
    default:
      return {};
  }
}

// An object column's cell as the frame holds the Python object: an XES
// date keeps its own UTC offset (a datetime.datetime, not a Timestamp).
std::optional<python::Scalar> object_scalar(const Trace& trace, const Event& event, const std::string& key) {
  const EventAttribute* found = nullptr;
  for (const auto& attribute : event.attributes)
    if (attribute.key == key) found = &attribute;
  if (!found && key.starts_with("case:"))
    for (const auto& attribute : trace.attributes)
      if (attribute.key == std::string_view(key).substr(5)) found = &attribute;
  if (!found) return std::nullopt;
  const auto value = python::from_attribute(*found);
  if (python::is_missing(value)) return std::nullopt;
  return value;
}

FrameView frame_view(const EventLog& log) {
  const auto& columns = *log.dataframe_columns;
  const bool csv = columns.csv_text;
  FrameView view;
  view.keys = columns.order;
  if (view.keys.empty()) {
    // read_xes's frame lists each key where its rows first have it (each
    // row's event attributes in document order, then the case: attributes),
    // the rows in file order: a case whose <trace> elements repeat its name
    // apart from each other has its rows apart too (round BG, observed
    // black-box).
    const auto stream = event_log_to_event_stream(log);
    std::vector<std::size_t> first_record;
    std::size_t records = 0;
    for (const auto& trace : log.traces) {
      first_record.push_back(records);
      records += trace.events.size();
    }
    std::set<std::string> seen;
    for (const auto& row : frame_rows(log)) {
      const auto trace = static_cast<std::size_t>(&row.trace - log.traces.data());
      const auto event = static_cast<std::size_t>(&row.event - row.trace.events.data());
      for (const auto& field : stream.events[first_record[trace] + event].fields)
        if (seen.insert(field.key).second) view.keys.push_back(field.key);
    }
  }
  std::map<std::string, FrameDtype> dtypes;
  // A CSV date column of datetime64[ns] (a cell with more than six fraction
  // digits anywhere in it, round BO): every cell is a nanosecond Timestamp,
  // whatever its own spelling (round FQ: the frame's cell texts are UTC
  // texts, which drop a nine-digit spelling of whole microseconds).
  std::set<std::string> nanosecond_keys;
  for (const auto& column : columns.columns) {
    dtypes[column.key] = frame_dtype(column.type);
    if (csv && column.nanoseconds) nanosecond_keys.insert(column.key);
  }
  for (const auto& column : columns.trace_columns) {
    dtypes["case:" + column.key] = frame_dtype(column.type);
    if (csv && column.nanoseconds) nanosecond_keys.insert("case:" + column.key);
  }
  dtypes["time:timestamp"] = FrameDtype::kDate;
  // format_dataframe's case and activity copies are of the string dtype
  // (pd.NA); read_xes's text columns are str.
  dtypes["concept:name"] = csv ? FrameDtype::kStringNA : FrameDtype::kStr;
  dtypes["case:concept:name"] = csv ? FrameDtype::kStringNA : FrameDtype::kStr;
  if (csv) {
    dtypes["@@index"] = dtypes["@@case_index"] = FrameDtype::kInt64;
    for (const auto& trace : log.traces)
      for (const auto& event : trace.events)
        if (!event.activity_source_key.empty() && event.activity_source_key != "concept:name")
          dtypes.emplace(event.activity_source_key, frame_dtype(columns.activity_type));
  }
  const EventLog frame = dataframe_frame_event_log(log);
  const auto keys = frame_keys(frame, FrameKeyScope::kDataFrame);
  std::vector<std::string> kept;
  for (const auto& key : view.keys)
    if (keys.contains(key) && std::find(kept.begin(), kept.end(), key) == kept.end()) kept.push_back(key);
  view.keys = std::move(kept);
  for (const auto& key : view.keys) {
    const auto found = dtypes.find(key);
    view.dtypes.push_back(found == dtypes.end() ? FrameDtype::kObject : found->second);
  }
  // In the frame's row order (an XES upload's file order).
  for (const auto& frame_row : frame_rows(frame)) {
    const auto& trace = frame_row.trace;
    const auto& event = frame_row.event;
    std::vector<Cell> row;
    row.reserve(view.keys.size());
    std::optional<std::int64_t> micros;
    for (std::size_t i = 0; i < view.keys.size(); ++i) {
      const auto& key = view.keys[i];
      const auto value = !csv && view.dtypes[i] == FrameDtype::kObject ? object_scalar(trace, event, key)
                                                                        : frame_row_scalar(frame, trace, event, key);
      row.push_back(value ? scalar_cell(*value) : Cell{});
      if (row.back().kind == CellKind::kDate && nanosecond_keys.contains(key)) row.back().nano_text = true;
      if (key == "time:timestamp" && row.back().kind == CellKind::kDate) micros = cell_nanos(row.back());
    }
    if (!micros) throw std::invalid_argument("every event needs a timestamp");
    view.rows.push_back(std::move(row));
    view.micros.push_back(*micros);
  }
  return view;
}

std::string frame_columns_description(const EventLog& log, std::size_t max_len) {
  const auto view = frame_view(log);
  std::vector<DescribedColumn> columns;
  for (std::size_t i = 0; i < view.keys.size(); ++i) {
    DescribedColumn column;
    column.key = view.keys[i];
    // The case id column is not described.
    if (column.key == "case:concept:name") continue;
    switch (view.dtypes[i]) {
      case FrameDtype::kFloat64: column.kind = ColumnClass::kNumbers; break;
      case FrameDtype::kDate: column.kind = ColumnClass::kDates; break;
      case FrameDtype::kBool:
      case FrameDtype::kObject:
      case FrameDtype::kStringNA: column.kind = ColumnClass::kCounts; break;
      case FrameDtype::kInt64:
      case FrameDtype::kStr: continue;
    }
    for (const auto& row : view.rows) column.cells.push_back(row[i]);
    columns.push_back(std::move(column));
  }
  return describe_columns(columns, max_len, true);
}

struct StreamItem {
  std::int64_t micros;  // the instant in nanoseconds
  std::string line;
};

// Latest first, ties in log (frame row) order; each line is put in front of
// the others while the text is at most max_len.
std::string stream_text(std::vector<StreamItem> items, const LlmAbstractionOptions& options) {
  std::stable_sort(items.begin(), items.end(),
                   [](const StreamItem& left, const StreamItem& right) { return left.micros > right.micros; });
  const std::string head =
      std::string("\n\n") + (options.response_header ? "If I have the following stream of events:\n\n" : "");
  std::vector<const std::string*> kept;
  std::size_t length = code_points(head);
  for (const auto& item : items) {
    if (length > options.max_len) break;
    kept.push_back(&item.line);
    length += code_points(item.line);
  }
  std::string text = head;
  for (auto line = kept.rbegin(); line != kept.rend(); ++line) text += **line;
  return text + "\n";
}

// The frame's rows as dicts of their present cells in column order (NaN,
// NaT and NA cells left out); a datetime column's cells are Timestamps.
// Each row's rank among the rows sorted by the cells of `key` (equal cells
// share a rank), for a stream sorted by another column (round BV, observed
// black-box): pm4py sorts the row dicts by that cell, so a row without one
// raises KeyError, and a str beside a number raises TypeError.
std::vector<std::int64_t> frame_stream_ranks(const FrameView& view, const std::string& key) {
  const auto found = std::find(view.keys.begin(), view.keys.end(), key);
  if (found == view.keys.end()) throw std::invalid_argument("KeyError: '" + key + "'");
  const auto column = static_cast<std::size_t>(found - view.keys.begin());
  std::vector<std::size_t> order;
  bool text = false, other = false;
  for (std::size_t r = 0; r < view.rows.size(); ++r) {
    const auto& cell = view.rows[r][column];
    if (cell.kind == CellKind::kMissing) throw std::invalid_argument("KeyError: '" + key + "'");
    (cell.kind == CellKind::kString ? text : other) = true;
    order.push_back(r);
  }
  if (text && other) throw std::invalid_argument("TypeError: '<' not supported between instances of 'str' and a number");
  const auto value = [&](std::size_t r) {
    const auto& cell = view.rows[r][column];
    return cell.kind == CellKind::kDate ? static_cast<double>(cell.micros) * 1000.0 + cell.nanos : cell.number;
  };
  const auto less = [&](std::size_t left, std::size_t right) {
    const auto& a = view.rows[left][column];
    const auto& b = view.rows[right][column];
    if (text) return a.text < b.text;
    if (a.kind == CellKind::kDate && b.kind == CellKind::kDate)
      return a.micros != b.micros ? a.micros < b.micros : a.nanos < b.nanos;
    return value(left) < value(right);
  };
  std::stable_sort(order.begin(), order.end(), less);
  std::vector<std::int64_t> ranks(view.rows.size());
  std::int64_t rank = 0;
  for (std::size_t i = 0; i < order.size(); ++i) {
    if (i && less(order[i - 1], order[i])) ++rank;
    ranks[order[i]] = rank;
  }
  return ranks;
}

std::string frame_event_stream_description(const EventLog& log, const LlmAbstractionOptions& options) {
  const auto view = frame_view(log);
  const auto ranks = options.timestamp_key.empty() ? std::vector<std::int64_t>{} : frame_stream_ranks(view, options.timestamp_key);
  std::vector<StreamItem> items;
  items.reserve(view.rows.size());
  for (std::size_t r = 0; r < view.rows.size(); ++r) {
    std::string line = "{";
    for (std::size_t i = 0; i < view.keys.size(); ++i) {
      const auto& cell = view.rows[r][i];
      if (cell.kind == CellKind::kMissing) continue;
      if (line.size() > 1) line += ", ";
      line += py_repr(view.keys[i]) + ": " +
              (view.dtypes[i] == FrameDtype::kDate && cell.kind == CellKind::kDate ? timestamp_repr(cell.micros, true, cell.nanos)
                                                                                    : cell_repr(cell));
    }
    items.push_back({ranks.empty() ? view.micros[r] : ranks[r], line + "}\n"});
  }
  return stream_text(std::move(items), options);
}

}  // namespace

std::string llm_log_columns_description(const EventLog& log, std::size_t max_len) {
  if (log.dataframe_columns) return frame_columns_description(log, max_len);
  std::vector<DescribedColumn> columns;
  std::map<std::string, std::size_t> index;
  std::size_t rows = 0;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) {
      for (auto& [key, cell] : event_row(trace, event)) {
        auto [found, inserted] = index.emplace(key, columns.size());
        if (inserted) columns.push_back({key, {}, ColumnClass::kInfer});
        auto& column = columns[found->second].cells;
        column.resize(rows);
        column.push_back(std::move(cell));
      }
      ++rows;
    }
  for (auto& column : columns) column.cells.resize(rows);
  return describe_columns(columns, max_len, false);
}

std::string llm_log_dfg_description(const EventLog& log, const LlmAbstractionOptions& options) {
  if (!known_aggregation(options.primary_performance_aggregation))
    throw std::invalid_argument("unknown primary performance aggregation");
  std::map<std::pair<std::string, std::string>, std::vector<double>> arcs;
  std::map<std::pair<std::string, std::string>, std::size_t> cases;
  const auto clock = log_clock(log);
  // Keyed by a frame column, an arc is a pair of pandas' DataFrame DFG: str()
  // of the typed cells, the target through shift() (an int64 column's 7 is
  // "7.0"), and a pair with a missing cell dropped (round BT).
  const auto keyed = frame_activity_key(log, options, true);
  const bool int_targets = keyed && keyed->column == DataFrameColumnType::kInt64;
  // Round JA (observed black-box): keyed by an object column (an XES key of
  // ints, floats, bools and texts), an arc is a pair of the cells
  // themselves: '1' and 1 stay apart, 1 and 1.0 meet (printed as the arc's
  // first pair in the frame's case order), and the pairs sort as Python
  // compares them.
  const bool typed_object = keyed && keyed->non_text && keyed->column == DataFrameColumnType::kObject;
  const auto arc_label = [&](std::size_t t, std::size_t e) {
    const auto& label = keyed->log.traces[t].events[e].activity;
    if (!typed_object) return label;
    const auto& type = keyed->types[t][e];
    const char tag = type.empty() ? 's' : type == "int" || type == "bool" || type == "float" ? 'n' : 'o';
    return std::string(1, tag) + label;
  };
  struct ArcCells {
    python::Scalar source, target;
    std::string source_text, target_text;
  };
  std::map<std::pair<std::string, std::string>, ArcCells> arc_cells;
  // Each trace's successive events (source, target), a missing cell's
  // pair too: its other cell still names its level's class.
  std::vector<std::vector<std::pair<std::size_t, std::size_t>>> pairs(typed_object ? log.traces.size() : 0);
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& trace = keyed ? keyed->log.traces[t] : log.traces[t];
    struct Item {
      std::int64_t instant;
      const Event* event;
      std::size_t index;
    };
    std::vector<Item> events;
    for (std::size_t e = 0; e < trace.events.size(); ++e)
      events.push_back({clock.instant(trace.events[e]), &trace.events[e], e});
    std::stable_sort(events.begin(), events.end(),
                     [](const auto& left, const auto& right) { return left.instant < right.instant; });
    std::map<std::pair<std::string, std::string>, bool> seen;
    for (std::size_t i = 1; i < events.size(); ++i) {
      if (typed_object) pairs[t].emplace_back(events[i - 1].index, events[i].index);
      if (keyed && (keyed->missing[t][events[i - 1].index] || keyed->missing[t][events[i].index])) continue;
      std::string target = typed_object ? arc_label(t, events[i].index) : events[i].event->activity;
      if (int_targets) target = python::float_repr(std::strtod(target.c_str(), nullptr));
      const std::pair<std::string, std::string> arc{
          typed_object ? arc_label(t, events[i - 1].index) : events[i - 1].event->activity, std::move(target)};
      arcs[arc].push_back(clock.seconds(events[i - 1].instant, events[i].instant));
      if (!seen[arc]) {
        seen[arc] = true;
        ++cases[arc];
      }
    }
  }
  std::vector<std::pair<std::pair<std::string, std::string>, std::size_t>> order;
  for (const auto& [arc, values] : arcs)
    order.emplace_back(arc, options.relative_frequency ? cases[arc] : values.size());
  // Arcs tied on their count sort by the pair in reverse; keyed by a number
  // column the pair holds the typed cells (an int source, the shifted float
  // target), so 9 sorts below 10 and 1e+19 above 1.8446744073709552e+19 does
  // not (round IZ, observed black-box).
  const bool numbers = keyed && keyed->column &&
                       (*keyed->column == DataFrameColumnType::kInt64 || *keyed->column == DataFrameColumnType::kFloat64 ||
                        *keyed->column == DataFrameColumnType::kBool);
  const auto real = [](const std::string& label) {
    return label == "True" ? 1.0L : label == "False" ? 0.0L : std::strtold(label.c_str(), nullptr);
  };
  // -1, 0 or 1 as Python compares two cells of the column.
  const auto compare_source = [&](const std::string& left, const std::string& right) -> int {
    if (!numbers) return left < right ? -1 : left > right ? 1 : 0;
    if (*keyed->column == DataFrameColumnType::kInt64) {
      // str() of two ints (past int64 too): compared exactly as decimals.
      const bool negative_left = left.starts_with('-'), negative_right = right.starts_with('-');
      if (negative_left != negative_right) return negative_left ? -1 : 1;
      const std::string_view a = std::string_view(left).substr(negative_left);
      const std::string_view b = std::string_view(right).substr(negative_right);
      const int magnitude = a.size() != b.size() ? (a.size() < b.size() ? -1 : 1) : a < b ? -1 : a > b ? 1 : 0;
      return negative_left ? -magnitude : magnitude;
    }
    const auto a = real(left), b = real(right);
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const auto compare_target = [&](const std::string& left, const std::string& right) -> int {
    if (!numbers) return left < right ? -1 : left > right ? 1 : 0;
    const auto a = real(left), b = real(right);
    return a < b ? -1 : a > b ? 1 : 0;
  };
  if (typed_object) {
    // pandas' groupby names each level's class of equal cells after its
    // first cell among the successive rows in the frame's order (case ids
    // sorted, then times), a row whose other cell is missing included: the
    // arc (1e+18, True) prints its source as an earlier source 10**18.
    std::vector<std::size_t> cases(log.traces.size());
    std::iota(cases.begin(), cases.end(), std::size_t{0});
    std::stable_sort(cases.begin(), cases.end(), [&](std::size_t left, std::size_t right) {
      return log.traces[left].case_id < log.traces[right].case_id;
    });
    std::map<std::string, std::pair<python::Scalar, std::string>> source_of, target_of;
    std::vector<python::Scalar> source_uniques, target_uniques;
    std::set<std::string> source_seen, target_seen;
    for (const auto t : cases)
      for (const auto& [source, sink] : pairs[t]) {
        const auto& printed = keyed->printed[t];
        if (!keyed->missing[t][source]) {
          source_of.try_emplace(arc_label(t, source), typed_cell(printed[source], keyed->types[t][source]),
                                printed[source]);
          add_unique(source_uniques, source_seen, typed_cell(printed[source], keyed->types[t][source]));
        }
        if (!keyed->missing[t][sink]) {
          target_of.try_emplace(arc_label(t, sink), typed_cell(printed[sink], keyed->types[t][sink]), printed[sink]);
          add_unique(target_uniques, target_seen, typed_cell(printed[sink], keyed->types[t][sink]));
        }
      }
    check_level_sortable(source_uniques);
    check_level_sortable(target_uniques);
    // Each level then becomes an Index of those cells, typed as pandas
    // infers it: ints with floats (no negative int beside one past int64,
    // none past uint64) become float64, so 2**53 + 1
    // prints and compares as 9007199254740992.0 (round JA, observed
    // black-box); a bool beside a number, a text or any other object keeps
    // the objects.
    const auto as_floats = [](const std::map<std::string, std::pair<python::Scalar, std::string>>& level) {
      bool floats = false, signed_int = false, wide = false;
      for (const auto& [label, cell] : level) {
        const auto& value = cell.first;
        if (value.kind == python::Scalar::Kind::kFloat) floats = true;
        else if (value.kind == python::Scalar::Kind::kInt) {
          if (value.negative) {
            signed_int = true;
            if (python::compare_digits(value.digits, "9223372036854775808") > 0) return false;
          } else if (python::compare_digits(value.digits, "9223372036854775807") > 0) {
            wide = true;
            if (python::compare_digits(value.digits, "18446744073709551615") > 0) return false;
          }
        } else {
          return false;
        }
      }
      return floats && !(signed_int && wide);
    };
    const bool float_sources = as_floats(source_of), float_targets = as_floats(target_of);
    const auto converted = [](const std::pair<python::Scalar, std::string>& cell, bool floats) {
      if (!floats || cell.first.kind != python::Scalar::Kind::kInt) return cell;
      const double value = std::strtod(((cell.first.negative ? "-" : "") + cell.first.digits).c_str(), nullptr);
      return std::pair{python::real(value), python::float_repr(value)};
    };
    std::map<std::pair<std::string, std::string>, std::pair<python::Scalar, python::Scalar>> original;
    for (const auto& [arc, values] : arcs) {
      const auto& source = source_of.at(arc.first);
      const auto& target = target_of.at(arc.second);
      original[arc] = {source.first, target.first};
      const auto source_cell = converted(source, float_sources), target_cell = converted(target, float_targets);
      arc_cells[arc] = {source_cell.first, target_cell.first, source_cell.second, target_cell.second};
    }
    // pandas' groupby lists the pairs by each level's sorted cells (numbers,
    // then texts, then other objects); pm4py's sorted(reverse=True) on
    // (count, pair) then asks Python's questions in CPython's order, so a
    // text tied with a number on count raises TypeError.
    // Round JC: dates sort with the numbers, before the texts.
    const auto rank = [](const python::Scalar& cell) { return cell.kind == python::Scalar::Kind::kText ? 1 : 0; };
    const auto level_less = [&](const python::Scalar& a, const python::Scalar& b) {
      if (rank(a) != rank(b)) return rank(a) < rank(b);
      if (python_cells_equal(a, b)) return false;
      try {
        return python::less(a, b);
      } catch (const python::TypeError&) {
        return python::type_name(a) < python::type_name(b);
      }
    };
    std::stable_sort(order.begin(), order.end(), [&](const auto& left, const auto& right) {
      const auto& a = original.at(left.first);
      const auto& b = original.at(right.first);
      if (level_less(a.first, b.first)) return true;
      if (level_less(b.first, a.first)) return false;
      return level_less(a.second, b.second);
    });
    // Two pairs equal once converted are one key of pm4py's dict: the later
    // pair's counts and times replace the earlier's, in its place.
    {
      std::map<std::string, std::size_t> kept;
      std::vector<std::pair<std::pair<std::string, std::string>, std::size_t>> unique;
      for (auto& entry : order) {
        const auto& cells = arc_cells.at(entry.first);
        const auto id = python::identity(cells.source) + "\x1d" + python::identity(cells.target);
        const auto found = kept.find(id);
        if (found == kept.end()) {
          kept.emplace(id, unique.size());
          unique.push_back(entry);
          continue;
        }
        auto& earlier = unique[found->second];
        earlier.second = entry.second;
        arcs[earlier.first] = arcs[entry.first];
      }
      order = std::move(unique);
    }
    detail::python_list_sort(order, [&](const auto& left, const auto& right) {
      if (left.second != right.second) return left.second < right.second;
      const auto& a = arc_cells.at(left.first);
      const auto& b = arc_cells.at(right.first);
      if (!python_cells_equal(a.source, b.source)) return python_cells_less(a.source, b.source);
      if (!python_cells_equal(a.target, b.target)) return python_cells_less(a.target, b.target);
      return false;
    }, true);
  } else {
    std::sort(order.begin(), order.end(), [&](const auto& left, const auto& right) {
      if (left.second != right.second) return left.second > right.second;
      if (const int c = compare_source(left.first.first, right.first.first)) return c > 0;
      return compare_target(left.first.second, right.first.second) > 0;
    });
  }
  std::string text = options.response_header ? "If I have a process with flow:\n\n" : "\n\n";
  for (const auto& [arc, count] : order) {
    if (code_points(text) > options.max_len) break;
    if (typed_object) {
      const auto& cells = arc_cells.at(arc);
      text += cells.source_text + " -> " + cells.target_text + " ( frequency = " +
              frequency_text(count, nonempty_cases(log), options.relative_frequency);
      if (options.include_performance) text += performance_text(arcs[arc], options, true);
      text += " )\n";
      continue;
    }
    text += arc.first + " -> " + arc.second + " ( frequency = " +
            frequency_text(count, nonempty_cases(log), options.relative_frequency);
    if (options.include_performance) text += performance_text(arcs[arc], options, true);
    text += " )\n";
  }
  return text + "\n\n";
}

std::string llm_log_variants_description(const EventLog& log, const LlmAbstractionOptions& options) {
  std::map<std::vector<std::string>, std::vector<double>> variants;
  // Keyed by a frame column, a variant holds the typed cells, and the
  // reference's " -> ".join raises TypeError at the first one that is no str
  // (round BT): each label's Python type, "" for a str.
  const auto keyed = frame_activity_key(log, options, false);
  std::map<std::vector<std::string>, std::vector<std::string>> types;
  const auto clock = log_clock(log);
  // Round JA: with cells that are no str, a variant's labels carry their
  // cell's family first ('1' and 1 are other variants; 1 and 1.0 one).
  const bool tagged = keyed && keyed->non_text;
  const auto variant_label = [&](std::size_t t, std::size_t e) {
    const auto& trace = keyed ? keyed->log.traces[t] : log.traces[t];
    if (!tagged) return trace.events[e].activity;
    const auto& type = keyed->types[t][e];
    const char tag = type.empty() ? 's' : type == "int" || type == "bool" || type == "float" ? 'n' : 'o';
    // Round JC (observed black-box): an XES float NaN of the event's own is
    // an object of its own (equal to none, a variant of its own); only the
    // NaN pandas fills in for an absent value is one shared object.
    if (keyed->missing[t][e] && keyed->column && *keyed->column == DataFrameColumnType::kObject &&
        !keyed->log.dataframe_columns->csv_text) {
      const auto& attributes = log.traces[t].events[e].attributes;
      if (std::any_of(attributes.begin(), attributes.end(),
                      [&](const EventAttribute& attribute) { return attribute.key == options.activity_key; }))
        return std::string(1, tag) + trace.events[e].activity + "\x1f" + std::to_string(t) + "." + std::to_string(e);
    }
    return std::string(1, tag) + trace.events[e].activity;
  };
  for (std::size_t t = 0; t < log.traces.size(); ++t) {
    const auto& trace = keyed ? keyed->log.traces[t] : log.traces[t];
    if (trace.events.empty()) continue;
    std::vector<std::string> activities;
    std::int64_t first = 0, last = 0;
    for (std::size_t i = 0; i < trace.events.size(); ++i) {
      activities.push_back(variant_label(t, i));
      const auto micros = clock.instant(trace.events[i]);
      first = i ? std::min(first, micros) : micros;
      last = i ? std::max(last, micros) : micros;
    }
    if (keyed && keyed->non_text) types.emplace(activities, keyed->types[t]);
    // A case's duration is the difference of its first and last times'
    // Timestamp.timestamp() floats (round FQ, observed black-box: two cases
    // of one exact duration at other offsets sort apart, and a nanosecond
    // case reads its times rounded to the microsecond).
    variants[activities].push_back(clock.epoch(last) - clock.epoch(first));
  }
  // The variants in the frame's case order (case ids sorted), where pm4py
  // first meets them.
  std::map<std::vector<std::string>, std::size_t> met;
  if (!types.empty()) {
    std::vector<std::size_t> cases(log.traces.size());
    std::iota(cases.begin(), cases.end(), std::size_t{0});
    std::stable_sort(cases.begin(), cases.end(), [&](std::size_t left, std::size_t right) {
      return log.traces[left].case_id < log.traces[right].case_id;
    });
    for (const auto t : cases) {
      const auto& trace = keyed->log.traces[t];
      if (trace.events.empty()) continue;
      std::vector<std::string> activities;
      for (std::size_t e = 0; e < trace.events.size(); ++e) activities.push_back(variant_label(t, e));
      met.emplace(std::move(activities), met.size());
    }
  }
  // A variant's primary aggregation can have no value (the stdev of a single
  // case): the reference then sorts it like an equal value (None == None
  // between variants of one case each) and fails only when it prints that
  // variant's performance, so a line max_len cuts off never fails.
  struct Entry {
    const std::vector<std::string>* activities;
    const std::vector<double>* durations;
    std::optional<double> performance;
  };
  std::vector<Entry> order;
  for (const auto& [activities, durations] : variants)
    order.push_back({&activities, &durations, aggregate(options.primary_performance_aggregation, durations, false)});
  if (types.empty()) {
    std::sort(order.begin(), order.end(), [](const Entry& left, const Entry& right) {
      if (left.durations->size() != right.durations->size()) return left.durations->size() > right.durations->size();
      if (left.performance.has_value() != right.performance.has_value())
        throw std::invalid_argument("primary performance aggregation has no value");
      if (left.performance && *left.performance != *right.performance) return *left.performance > *right.performance;
      return *left.activities > *right.activities;
    });
  } else {
    // Cells that are no str: pm4py sorts (count, performance, variant) in
    // reverse, so two variants tied on count and performance compare their
    // typed cells, and a str beside a NaN (or another type) raises TypeError
    // in that comparison (round BT, observed black-box). CPython's list.sort
    // asks the same questions in the same order (python_list_sort.hpp).
    std::sort(order.begin(), order.end(),
              [&](const Entry& left, const Entry& right) { return met.at(*left.activities) < met.at(*right.activities); });
    // An object column's dates are datetime.datetime (round JC).
    const bool object_column = keyed->column && *keyed->column == DataFrameColumnType::kObject;
    const auto type_of = [&](const Entry& entry, std::size_t i) {
      const auto& type = types.at(*entry.activities)[i];
      if (type == "Timestamp" && object_column) return std::string("datetime.datetime");
      return type.empty() ? std::string("str") : type;
    };
    // A number's label is str() of the first of its equal cells (1, 1.0 and
    // True are one dict key): Python compares the values exactly (two ints
    // past 2^53 apart, an int with a float).
    const auto number = [](const std::string& tagged_label) {
      const auto label = tagged_label.substr(1);
      if (label == "True" || label == "False") return python::boolean(label == "True");
      if (auto value = python::integer_literal(label)) return *value;
      return python::real(std::strtod(label.c_str(), nullptr));
    };
    const auto numeric = [](const std::string& type) { return type == "int" || type == "float" || type == "bool"; };
    const auto less = [&](const Entry& left, const Entry& right) {
      if (left.durations->size() != right.durations->size()) return left.durations->size() < right.durations->size();
      if (left.performance.has_value() != right.performance.has_value())
        throw std::invalid_argument("primary performance aggregation has no value");
      if (left.performance && *left.performance != *right.performance) return *left.performance < *right.performance;
      const auto& a = *left.activities;
      const auto& b = *right.activities;
      for (std::size_t i = 0; i < std::min(a.size(), b.size()); ++i) {
        const auto ta = type_of(left, i), tb = type_of(right, i);
        if (a[i] == b[i]) continue;  // equal cells (pandas' NaN and NaT are one object)
        if (numeric(ta) && numeric(tb)) {
          const auto x = number(a[i]), y = number(b[i]);
          if (python_cells_equal(x, y)) continue;
          return python::less(x, y);
        }
        const auto unorderable = [&] {
          return std::invalid_argument("TypeError: '<' not supported between instances of '" + ta + "' and '" + tb + "'");
        };
        if ((ta == "str") != (tb == "str")) throw unorderable();
        if (ta == "str") return a[i] < b[i];
        if (ta == "NaTType" || tb == "NaTType") return false;
        const bool da = ta == "Timestamp" || ta == "datetime.datetime", db = tb == "Timestamp" || tb == "datetime.datetime";
        if (da != db) throw unorderable();
        if (da) return python_cells_less(typed_cell(a[i].substr(1), "Timestamp"), typed_cell(b[i].substr(1), "Timestamp"));
        return python::less(number(a[i]), number(b[i]));
      }
      return a.size() < b.size();
    };
    detail::python_list_sort(order, less, true);
  }
  std::string text = options.response_header ? "If I have a process with the following process variants:\n\n" : "\n\n";
  for (const auto& entry : order) {
    if (code_points(text) > options.max_len) break;
    if (const auto found = types.find(*entry.activities); found != types.end())
      for (std::size_t i = 0; i < found->second.size(); ++i)
        if (!found->second[i].empty())
          throw std::invalid_argument(
              "TypeError: sequence item " + std::to_string(i) + ": expected str instance, " +
              (found->second[i] == "Timestamp" && keyed->column && *keyed->column == DataFrameColumnType::kObject
                   ? std::string("datetime.datetime")
                   : found->second[i]) +
              " found");
    // " -> ".join: an empty label still takes its separators.
    std::string joined;
    for (std::size_t i = 0; i < entry.activities->size(); ++i)
      joined += (i ? " -> " : "") + (tagged ? (*entry.activities)[i].substr(1) : (*entry.activities)[i]);
    text += " " + joined + " ( frequency = " +
            frequency_text(entry.durations->size(), nonempty_cases(log), options.relative_frequency);
    if (options.include_performance) text += performance_text(*entry.durations, options, false);
    text += " )\n";
  }
  return text + "\n\n";
}

std::string llm_log_features_description(const EventLog& log, const LlmAbstractionOptions& options) {
  // A CSV upload reaches the reference as format_dataframe's frame, whose
  // case, activity and timestamp copies carry the standard keys.
  LogToFeaturesOptions feature_options;
  feature_options.standard_keys = log.dataframe_columns && log.dataframe_columns->csv_text;
  if (!options.activity_key.empty() && log.dataframe_columns) feature_options.activity_key = options.activity_key;
  const auto features = trace_based_log_features(log, feature_options);
  std::vector<std::string> descriptions;
  std::vector<std::vector<double>> columns(features.feature_names.size());
  for (const auto& name : features.feature_names) descriptions.push_back(log_feature_description(name));
  for (const auto& row : features.trace_rows)
    for (std::size_t column = 0; column < columns.size(); ++column) {
      const auto* value = std::get_if<double>(&row.at(column));
      columns[column].push_back(value ? *value : 0.0);
    }
  return describe_features(descriptions, columns,
                           options.include_header ? "\n Given the following features:\n\n" : "\n", options.max_len, true);
}

std::string llm_event_stream_description(const EventLog& log, const LlmAbstractionOptions& options) {
  if (log.dataframe_columns) return frame_event_stream_description(log, options);
  std::vector<StreamItem> items;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) {
      std::string line = "{";
      for (const auto& [key, cell] : event_row(trace, event)) {
        if (line.size() > 1) line += ", ";
        line += py_repr(key) + ": " + cell_repr(cell);
      }
      items.push_back({event_micros(event) * 1000, line + "}\n"});
    }
  return stream_text(std::move(items), options);
}

std::string llm_log_skeleton_description(const EventLog& log, const LlmAbstractionOptions& options) {
  const auto model = discover_log_skeleton(log);
  std::string text = options.include_header
                         ? "\n\nThe Log Skeleton process model contains the following declarative constraints:\n- "
                           "Equivalence (if the first activity occurs, then it has the same occurrences as the "
                           "second one)\n- Always Before (if the first activity occur, then the second activity "
                           "should have been executed previously)\n- Always After (if the first activity occur, then "
                           "the second activity is executed in one of the following events)\n- Never Together (the "
                           "two activities cannot co-exist inside the same case)\n- Activity Occurrences (bounds the "
                           "number of occurrences for an activity in a case)\n- Directly-Follows Constraints (if the "
                           "first activity occurs, then the second activity shall occur immediately after)\n    "
                           "\n\nI have a Log Skeleton process model containing the following declarative "
                           "constraints:\n\n"
                         : "\n";
  const auto pairs = [&](const char* label, const std::vector<LogSkeletonPair>& entries) {
    text += std::string(label) + ": ";
    for (const auto& entry : entries) text += " (" + py_repr(entry.source) + ", " + py_repr(entry.target) + ")";
    text += "\n\n";
  };
  pairs("Equivalence", model.equivalence);
  pairs("Always Before", model.always_before);
  pairs("Always After", model.always_after);
  pairs("Never Together", model.never_together);
  // The cases in the order pm4py's log skeleton reads them: a DataFrame (a
  // CSV or XES upload) groups its rows by the sorted case id, an EventLog
  // keeps its traces' order (round BH, observed black-box).
  const bool frame = log.dataframe_columns != nullptr;
  std::vector<const Trace*> traces;
  for (const auto& trace : log.traces)
    if (!frame || !trace.events.empty()) traces.push_back(&trace);
  if (frame)
    std::stable_sort(traces.begin(), traces.end(),
                     [](const Trace* left, const Trace* right) { return left->case_id < right->case_id; });
  // activ_freq lists the first case's activities in its row order, then the
  // others in the order of the log's activity list: value_counts on a frame
  // (descending count, equal counts in row order), first appearance over the
  // traces in an EventLog.
  std::vector<std::string> activities;
  const auto add = [&](const std::string& activity) {
    if (std::find(activities.begin(), activities.end(), activity) == activities.end())
      activities.push_back(activity);
  };
  if (frame) {
    std::vector<std::pair<std::string, std::size_t>> counts;
    std::map<std::string, std::size_t> position;
    for (const auto& row : frame_rows(log)) {
      if (!traces.empty() && &row.trace == traces.front()) add(row.event.activity);
      const auto [it, added] = position.emplace(row.event.activity, counts.size());
      if (added) counts.push_back({row.event.activity, 0});
      ++counts[it->second].second;
    }
    std::stable_sort(counts.begin(), counts.end(),
                     [](const auto& left, const auto& right) { return left.second > right.second; });
    for (const auto& entry : counts) add(entry.first);
  } else {
    for (const auto* trace : traces)
      for (const auto& event : trace->events) add(event.activity);
  }
  text += "Activity Occurrences: ";
  for (const auto& activity : activities) {
    const auto found = model.activ_freq.find(activity);
    if (found == model.activ_freq.end()) continue;
    // pm4py prints a count set sorted as text: 17 before 2 (round BH,
    // observed black-box).
    std::vector<std::string> counts;
    for (const auto count : found->second) counts.push_back(std::to_string(count));
    std::sort(counts.begin(), counts.end());
    text += " " + activity + ":";
    for (std::size_t i = 0; i < counts.size(); ++i) text += (i ? ", " : " ") + counts[i];
    text += ";";
  }
  text += "\n\n";
  pairs("Directly-Follows Constraints", model.directly_follows);
  return text;
}

namespace {

// repr() of a typed cell (a str quoted, a number as str()).
std::string scalar_repr(const python::Scalar& value) {
  if (value.kind == python::Scalar::Kind::kDate) return datetime_repr(value);
  return value.kind == python::Scalar::Kind::kText ? py_repr(value.text) : python::str(value);
}

// Each event's object of a frame keyed by an object column, its class (the
// Python objects equal to it) and the traces of the frame's groupby (case
// ids sorted, events in row order, empty traces left out).
struct TypedFrameEvents {
  std::vector<std::vector<python::Scalar>> cells;
  std::vector<std::vector<std::string>> classes;
  std::vector<std::size_t> grouped;
};

TypedFrameEvents typed_frame_events(const FrameKeyedActivities& keyed) {
  TypedFrameEvents out;
  const auto& traces = keyed.log.traces;
  out.cells.resize(traces.size());
  out.classes.resize(traces.size());
  for (std::size_t t = 0; t < traces.size(); ++t)
    for (std::size_t e = 0; e < traces[t].events.size(); ++e) {
      out.cells[t].push_back(typed_cell(keyed.printed[t][e], keyed.types[t][e]));
      out.classes[t].push_back(python::identity(out.cells[t].back()));
    }
  for (std::size_t t = 0; t < traces.size(); ++t)
    if (!traces[t].events.empty()) out.grouped.push_back(t);
  std::stable_sort(out.grouped.begin(), out.grouped.end(),
                   [&](std::size_t left, std::size_t right) { return traces[left].case_id < traces[right].case_id; });
  return out;
}

}  // namespace

// Round JB (observed black-box): pm4py's log skeleton on a frame keyed by an
// object column holds the column's objects (1, '1', True, 1.0): equal ones
// are one activity ('1' and 1 two), and each relation is the pair of objects
// first inserted into its Counter: from the first variant (cases by sorted
// id) holding it, the variant's own objects (equivalence: each activity's
// first object there), never together from value_counts' objects (the first
// row of each), activ_freq named by the first case's object else
// value_counts'. Pairs print repr() of each object, activ_freq str().
std::string llm_typed_log_skeleton_description(const FrameKeyedActivities& keyed,
                                               const LlmAbstractionOptions& options) {
  const auto events = typed_frame_events(keyed);
  EventLog classed = keyed.log;
  for (std::size_t t = 0; t < classed.traces.size(); ++t)
    for (std::size_t e = 0; e < classed.traces[t].events.size(); ++e)
      classed.traces[t].events[e].activity = events.classes[t][e];
  const auto model = discover_log_skeleton(classed);
  using Key = std::pair<std::string, std::string>;
  using Objects = std::pair<python::Scalar, python::Scalar>;
  std::map<Key, Objects> equivalent, after, before, follows;
  // value_counts: each activity's first object in row order, the counts.
  std::map<std::string, python::Scalar> counted;
  std::vector<std::pair<std::string, std::size_t>> counts;
  std::map<std::string, std::size_t> position;
  for (std::size_t t = 0; t < classed.traces.size(); ++t)
    for (std::size_t e = 0; e < classed.traces[t].events.size(); ++e) {
      const auto& label = events.classes[t][e];
      counted.try_emplace(label, events.cells[t][e]);
      const auto [it, added] = position.emplace(label, counts.size());
      if (added) counts.push_back({label, 0});
      ++counts[it->second].second;
    }
  std::set<std::vector<std::string>> variants;
  for (const auto t : events.grouped) {
    const auto& labels = events.classes[t];
    const auto& cells = events.cells[t];
    if (!variants.insert(labels).second) continue;
    std::vector<std::size_t> first;
    std::map<std::string, std::size_t> occurrences;
    for (std::size_t i = 0; i < labels.size(); ++i)
      if (occurrences[labels[i]]++ == 0) first.push_back(i);
    for (const auto x : first)
      for (const auto y : first)
        if (labels[x] != labels[y] && occurrences[labels[x]] == occurrences[labels[y]])
          equivalent.try_emplace({labels[x], labels[y]}, cells[x], cells[y]);
    for (std::size_t i = 0; i < labels.size(); ++i) {
      for (std::size_t j = i + 1; j < labels.size(); ++j) after.try_emplace({labels[i], labels[j]}, cells[i], cells[j]);
      for (std::size_t j = 0; j < i; ++j) before.try_emplace({labels[i], labels[j]}, cells[i], cells[j]);
      if (i + 1 < labels.size()) follows.try_emplace({labels[i], labels[i + 1]}, cells[i], cells[i + 1]);
    }
  }
  std::string text = llm_log_skeleton_description(EventLog{}, options);
  text.resize(text.find("Equivalence: "));
  const auto pairs = [&](const char* label, const std::vector<LogSkeletonPair>& entries,
                         const std::map<Key, Objects>* reps) {
    text += std::string(label) + ": ";
    for (const auto& entry : entries) {
      const Key key{entry.source, entry.target};
      python::Scalar a = counted.at(entry.source), b = counted.at(entry.target);
      if (reps)
        if (const auto found = reps->find(key); found != reps->end()) std::tie(a, b) = found->second;
      text += " (" + scalar_repr(a) + ", " + scalar_repr(b) + ")";
    }
    text += "\n\n";
  };
  pairs("Equivalence", model.equivalence, &equivalent);
  pairs("Always Before", model.always_before, &before);
  pairs("Always After", model.always_after, &after);
  pairs("Never Together", model.never_together, nullptr);
  std::vector<std::string> activities;
  std::map<std::string, python::Scalar> named;
  const auto add = [&](const std::string& label, const python::Scalar& cell) {
    if (named.try_emplace(label, cell).second) activities.push_back(label);
  };
  if (!events.grouped.empty()) {
    const auto t = events.grouped.front();
    for (std::size_t e = 0; e < events.classes[t].size(); ++e) add(events.classes[t][e], events.cells[t][e]);
  }
  std::stable_sort(counts.begin(), counts.end(),
                   [](const auto& left, const auto& right) { return left.second > right.second; });
  for (const auto& entry : counts) add(entry.first, counted.at(entry.first));
  text += "Activity Occurrences: ";
  for (const auto& activity : activities) {
    const auto found = model.activ_freq.find(activity);
    if (found == model.activ_freq.end()) continue;
    std::vector<std::string> numbers;
    for (const auto count : found->second) numbers.push_back(std::to_string(count));
    std::sort(numbers.begin(), numbers.end());
    text += " " + python::str(named.at(activity)) + ":";
    for (std::size_t i = 0; i < numbers.size(); ++i) text += (i ? ", " : " ") + numbers[i];
    text += ";";
  }
  text += "\n\n";
  pairs("Directly-Follows Constraints", model.directly_follows, &follows);
  return text;
}

// Round JB (observed black-box): pm4py's DataFrame temporal profile keyed by
// an object column pairs each case's rows (cases by sorted id, rows by
// time) with the later ones and groups the pairs by both objects as pandas
// does (each level's class of equal objects named by its first object
// there, a level of ints and floats typed float64, the groups by the
// levels' sorted objects: numbers, then texts), then keys a dict by them, so
// two groups equal once typed are one entry (the later's times in the
// earlier's place). str() of each object.
TemporalProfile llm_typed_temporal_profile(const FrameKeyedActivities& keyed) {
  const auto events = typed_frame_events(keyed);
  const auto clock = log_clock(keyed.log);
  struct Sums {
    std::uint64_t count = 0;
    double sum = 0.0, compensation = 0.0, mean = 0.0, squares = 0.0;
  };
  std::map<std::pair<std::string, std::string>, Sums> groups;
  std::map<std::string, python::Scalar> source_of, target_of;
  std::vector<python::Scalar> source_uniques, target_uniques;
  std::set<std::string> source_seen, target_seen;
  for (const auto t : events.grouped) {
    const auto& trace = keyed.log.traces[t];
    std::vector<std::pair<std::int64_t, std::size_t>> rows;
    for (std::size_t e = 0; e < trace.events.size(); ++e) rows.push_back({clock.instant(trace.events[e]), e});
    std::stable_sort(rows.begin(), rows.end(), [](const auto& left, const auto& right) { return left.first < right.first; });
    for (std::size_t i = 0; i < rows.size(); ++i)
      for (std::size_t j = i + 1; j < rows.size(); ++j) {
        const auto a = rows[i].second, b = rows[j].second;
        source_of.try_emplace(events.classes[t][a], events.cells[t][a]);
        target_of.try_emplace(events.classes[t][b], events.cells[t][b]);
        add_unique(source_uniques, source_seen, events.cells[t][a]);
        add_unique(target_uniques, target_seen, events.cells[t][b]);
        const std::int64_t gap = rows[j].first - rows[i].first;
        const std::int64_t unit = clock.nanoseconds ? 1000000000 : 1000000;
        const double value = static_cast<double>(gap / unit) +
                             (clock.nanoseconds ? static_cast<double>((gap % unit) / 1000) * 1e-6 +
                                                      static_cast<double>(gap % 1000) * 1e-9
                                                : static_cast<double>(gap % unit) * 1e-6);
        auto& sums = groups[{events.classes[t][a], events.classes[t][b]}];
        ++sums.count;
        const double y = value - sums.compensation;
        const double total = sums.sum + y;
        sums.compensation = total - sums.sum - y;
        sums.sum = total;
        const double previous = sums.mean;
        sums.mean += (value - previous) / static_cast<double>(sums.count);
        sums.squares += (value - sums.mean) * (value - previous);
      }
  }
  const auto as_floats = [](const std::map<std::string, python::Scalar>& level) {
    bool floats = false, signed_int = false, wide = false;
    for (const auto& [label, value] : level) {
      if (value.kind == python::Scalar::Kind::kFloat) floats = true;
      else if (value.kind == python::Scalar::Kind::kInt) {
        if (value.negative) {
          signed_int = true;
          if (python::compare_digits(value.digits, "9223372036854775808") > 0) return false;
        } else if (python::compare_digits(value.digits, "9223372036854775807") > 0) {
          wide = true;
          if (python::compare_digits(value.digits, "18446744073709551615") > 0) return false;
        }
      } else {
        return false;
      }
    }
    return floats && !(signed_int && wide);
  };
  check_level_sortable(source_uniques);
  check_level_sortable(target_uniques);
  const bool float_sources = as_floats(source_of), float_targets = as_floats(target_of);
  const auto converted = [](const python::Scalar& cell, bool floats) {
    if (!floats || cell.kind != python::Scalar::Kind::kInt) return cell;
    return python::real(std::strtod(((cell.negative ? "-" : "") + cell.digits).c_str(), nullptr));
  };
  // Round JC: dates sort with the numbers, before the texts.
  const auto rank = [](const python::Scalar& cell) { return cell.kind == python::Scalar::Kind::kText ? 1 : 0; };
  const auto level_less = [&](const python::Scalar& a, const python::Scalar& b) {
    if (rank(a) != rank(b)) return rank(a) < rank(b);
    if (python_cells_equal(a, b)) return false;
    try {
      return python::less(a, b);
    } catch (const python::TypeError&) {
      return python::type_name(a) < python::type_name(b);
    }
  };
  std::vector<std::pair<std::string, std::string>> order;
  for (const auto& [key, sums] : groups) order.push_back(key);
  std::stable_sort(order.begin(), order.end(), [&](const auto& left, const auto& right) {
    const auto& a = source_of.at(left.first);
    const auto& b = source_of.at(right.first);
    if (level_less(a, b)) return true;
    if (level_less(b, a)) return false;
    return level_less(target_of.at(left.second), target_of.at(right.second));
  });
  TemporalProfile profile;
  std::map<std::string, std::size_t> kept;
  for (const auto& key : order) {
    const auto source = converted(source_of.at(key.first), float_sources);
    const auto target = converted(target_of.at(key.second), float_targets);
    const auto& sums = groups.at(key);
    TemporalProfileEntry entry;
    entry.source = python::str(source);
    entry.target = python::str(target);
    entry.count = sums.count;
    entry.mean_seconds = sums.sum / static_cast<double>(sums.count);
    entry.standard_deviation_seconds =
        sums.count > 1 ? std::sqrt(sums.squares / static_cast<double>(sums.count - 1)) : 0.0;
    const auto id = python::identity(source) + "\x1d" + python::identity(target);
    if (const auto found = kept.find(id); found != kept.end()) {
      auto& earlier = profile.entries[found->second];
      entry.source = earlier.source;
      entry.target = earlier.target;
      earlier = std::move(entry);
      continue;
    }
    kept.emplace(id, profile.entries.size());
    profile.entries.push_back(std::move(entry));
  }
  return profile;
}

std::string llm_ocel_ocdfg_description(const Ocel& log, const LlmAbstractionOptions& options) {
  // Round EI: pm4py discovers the OC-DFG (with its edge performance) before
  // it looks at include_header, so a log whose performance fails (a time
  // column of None) raises without the header too, and the error carries
  // its Python type (observed black-box: native answered "\n\n" and printed
  // the bare message).
  const auto graph = [&] {
    try {
      return discover_ocdfg_classic(log, options.compute_edges_performance);
    } catch (const OcdfgPerformanceError& error) {
      throw std::invalid_argument(error.type + ": " + error.what());
    }
  }();
  if (!options.include_header) return "\n\n";
  struct Edge {
    std::size_t events, objects;
    double duration;
    const std::string* type;
    const std::pair<std::string, std::string>* arc;
  };
  std::vector<Edge> edges;
  for (const auto& [type, arcs] : graph.edges)
    for (const auto& [arc, metric] : arcs) {
      if (!options.compute_edges_performance)
        throw std::invalid_argument("the OCDFG description needs edge performance");
      const auto& samples = metric.performance_event_couples.empty() ? metric.performance
                                                                     : metric.performance_event_couples;
      edges.push_back({metric.event_couples.size(), metric.unique_objects.size(),
                       samples.empty() ? NAN : numpy_mean(samples), &type, &arc});
    }
  std::sort(edges.begin(), edges.end(), [](const Edge& left, const Edge& right) {
    if (left.events != right.events) return left.events > right.events;
    if (left.duration != right.duration) return left.duration > right.duration;
    if (*left.type != *right.type) return *left.type > *right.type;
    return *left.arc > *right.arc;
  });
  std::vector<std::pair<std::string, std::string>> kept;  // object type, lines
  std::size_t measure = 0;
  for (const auto& edge : edges) {
    if (measure > options.max_len) break;
    std::string line = "  \"" + edge.arc->first + "\" -> \"" + edge.arc->second +
                       "\" (frequency (number of events) = " + std::to_string(edge.events) +
                       ", frequency (number of objects) = " + std::to_string(edge.objects);
    if (options.include_performance) {
      std::array<char, 400> buffer{};
      const auto result =
          std::to_chars(buffer.data(), buffer.data() + buffer.size(), edge.duration, std::chars_format::fixed, 2);
      line += ", duration = " + (std::isnan(edge.duration) ? std::string("nan") : std::string(buffer.data(), result.ptr));
    }
    line += ")\n";
    measure += code_points(line);
    auto group = std::find_if(kept.begin(), kept.end(), [&](const auto& entry) { return entry.first == *edge.type; });
    if (group == kept.end()) {
      kept.emplace_back(*edge.type, "");
      group = std::prev(kept.end());
    }
    group->second += line;
  }
  std::string text =
      "\nIf I have an object-centric event log with the following directly follows graph (split between the "
      "different object types):\n\n";
  for (const auto& [type, lines] : kept) text += "Object type: " + type + "\n" + lines + "\n";
  return text;
}

std::string llm_ocel_features_description(const Ocel& log, const std::string& object_type,
                                          const LlmAbstractionOptions& options) {
  OcelFeatureOptions feature_options;
  feature_options.feature_name_style = OcelFeatureNameStyle::kCompatibility;
  feature_options.filter_per_type = object_type;
  feature_options.include_all_object_features = true;
  // With enable_object_lifecycle_paths (pm4py.llm's default) each
  // directly-follows path of the objects' lifecycles is described too
  // (round BU).
  feature_options.include_lifecycle_path_features = options.ocel_lifecycle_paths;
  // The reference graph families look up every event's objects and raise
  // KeyError for an event without any; extract_ocel_features raises as
  // pm4py.extract_ocel_features does under the reference names, in its order
  // of feature families (round EI: a NaT lifecycle raises first, and the
  // message is pm4py's KeyError, where this description refused every event
  // without relations up front with its own message, observed black-box).
  const auto table = extract_ocel_features(log, OcelFeatureVariant::kObjects, feature_options);
  // The reference default has no object-type indicators or attribute counts.
  std::vector<std::string> descriptions;
  std::vector<std::vector<double>> columns;
  for (std::size_t column = 0; column < table.feature_names.size(); ++column) {
    const auto& name = table.feature_names[column];
    if (name.starts_with("@@object_type_") || name == "@@object_num_attributes") continue;
    descriptions.push_back(object_feature_description(name));
    auto& values = columns.emplace_back();
    for (const auto& row : table.values) values.push_back(row.at(column));
  }
  const std::string header =
      "\n Beforehand, a bit of notions. Given an object-centric event log, the object interaction graph connects "
      "objects that are related in at least an event. The object descendants graph connects objects related in at "
      "least an event, when the lifecycle of the second object starts after the lifecycle of the first. The object "
      "inheritance graph connects objects when there an event that ends the lifecycle of the first object and "
      "starts the lifecycle of the second one. \n\n Given the following features:\n\n";
  return describe_features(descriptions, columns, options.include_header ? header : "\n", options.max_len);
}

}  // namespace minera
