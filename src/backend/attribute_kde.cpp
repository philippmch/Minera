#include "minera/activity_alias.hpp"
#include "minera/attribute_kde.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <numeric>
#include <stdexcept>
#include <string_view>

#include "minera/dataframe_columns.hpp"
#include "minera/filtering_common.hpp"
#include "minera/timestamp.hpp"
#include "frame_cells.hpp"
#include "ocel_frame_types.hpp"
#include "frame_times.hpp"
#include "xes_frame_route_stats.hpp"
#include "xes_stream_cases.hpp"
#include "numpy_object_sort.hpp"
#include "xes_stream_statistics.hpp"
#include <optional>

namespace minera {
namespace {

const std::string* event_value(const Event& event, std::string_view key) {
  if (activity_alias_key(key) || key == "concept:name") return &event.activity;
  if (key == "timestamp" || key == "time:timestamp") return &event.timestamp;
  if (key == "resource" || key == "org:resource") return &event.resource;
  if (key == "lifecycle" || key == "lifecycle:transition")
    return &event.lifecycle;
  return event.attribute(key);
}

double parse_number(std::string_view value, std::string_view key) {
  std::string copy(value);
  char* end = nullptr;
  const double parsed = std::strtod(copy.c_str(), &end);
  if (end == copy.c_str() || end != copy.c_str() + copy.size() ||
      !std::isfinite(parsed)) {
    throw std::invalid_argument("attribute KDE: invalid numeric value for '" +
                                std::string(key) + "'");
  }
  return parsed;
}

// Timestamp.timestamp(): the instant's whole microseconds divided by 1e6,
// rounded once (summing seconds and a fraction can land one ulp away, which
// moves a narrow density in its ninth digit).
double parse_date(std::string_view value, std::string_view key) {
  const auto parsed = parse_timestamp_microseconds(value);
  if (!parsed) {
    throw std::invalid_argument("attribute KDE: invalid date value for '" +
                                std::string(key) + "'");
  }
  return static_cast<double>(*parsed) / 1e6;
}

// pm4py.statistics.attributes.pandas.get.get_kde_numeric_attribute and
// get_kde_date_attribute, the DataFrame path CSV and XES inputs take: the
// column's values go to the common estimators sorted (the numeric one sorts
// them anyway; the date one picks its points_to_sample positions from the
// sorted list). Densities are scipy's gaussian_kde with Scott's factor.
AttributeKdeResult make_result(const AttributeKdeOptions& options,
                               std::vector<double> values) {
  AttributeKdeResult result;
  result.variant = options.variant;
  result.attribute_key = options.attribute_key;
  // An empty numeric column gives empty axes; the date estimator indexes the
  // first value and fails (IndexError).
  if (values.empty() && options.variant == AttributeKdeVariant::kNumeric)
    return result;
  if (values.empty())
    throw std::invalid_argument("attribute KDE: no date values for '" +
                                options.attribute_key + "'");
  std::sort(values.begin(), values.end());
  const auto graph_points = static_cast<std::int64_t>(options.graph_points);
  if (options.variant == AttributeKdeVariant::kDate) {
    const auto kde = get_kde_date_attribute_seconds(
        values, graph_points,
        static_cast<std::int64_t>(options.points_to_sample));
    result.x.reserve(kde.x_ns.size());
    for (const auto ns : kde.x_ns)
      result.x.push_back(static_cast<double>(ns) / 1e9);
    result.y = kde.y;
  } else {
    auto kde = get_kde_numeric_attribute(values, graph_points);
    result.x = std::move(kde.x);
    result.y = std::move(kde.y);
  }
  return result;
}

// A Python number as float() gives it.
double python_float(const python::Scalar& value) {
  switch (value.kind) {
    case python::Scalar::Kind::kBool: return value.boolean ? 1.0 : 0.0;
    case python::Scalar::Kind::kFloat: return value.real;
    default: break;
  }
  const double magnitude = std::strtod(value.digits.c_str(), nullptr);
  return value.negative ? -magnitude : magnitude;
}

// A frame Timestamp's .timestamp() (UTC; replace(tzinfo=None) keeps the
// wall clock, which a frame's datetime column holds as UTC): pandas'
// round(value / 1e9, 6) of its nanoseconds, so a nanosecond part rounds to
// the microsecond (round IL, observed black-box on hfA).
double frame_timestamp_seconds(const python::Scalar& value) {
  // Outside datetime64[ns] (a microsecond column, years before 1677 or
  // after 2262) the microseconds are exact.
  const auto whole = static_cast<std::int64_t>(value.date.seconds);
  if (whole > 9223372035 || whole < -9223372035)
    return static_cast<double>(value.date.seconds * 1000000 + value.date.nanoseconds / 1000) / 1e6;
  const auto nanos = whole * 1000000000 + static_cast<std::int64_t>(value.date.nanoseconds);
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.6f", static_cast<double>(nanos) / 1e9);
  return std::strtod(buffer, nullptr);
}

// Whether a Python int lies outside numpy's int64 and uint64 ranges (numpy
// then holds it as an object).
bool beyond_numpy_ints(const python::Scalar& cell) {
  if (cell.kind != python::Scalar::Kind::kInt) return false;
  const std::string limit = cell.negative ? "9223372036854775808" : "18446744073709551615";
  if (cell.digits.size() != limit.size()) return cell.digits.size() > limit.size();
  return cell.digits > limit;
}

// numpy's array of several distinct sorted numbers as pm4py's common
// get_kde_numeric_attribute takes it (round IL, observed black-box against
// numpy 2.4 and scipy 1.17): ints (and bools) within int64 or uint64 make an
// integer array, whose np.unique counts them exactly, so distinct ints that
// are one double make gaussian_kde's covariance singular; an int beyond both
// ranges makes an object array, which gaussian_kde reads as doubles (one
// double: singular) and np.linspace(min, max) then refuses (its subtract's
// input 0 the max, else input 1 the min).
template <typename Fail>
void integer_array_errors(const std::vector<python::Scalar>& cells, const std::vector<double>& values,
                          const Fail& fail) {
  static const std::string singular =
      "LinAlgError: The data appears to lie in a lower-dimensional subspace of the space in which it is "
      "expressed. This has resulted in a singular data covariance matrix, which cannot be treated using the "
      "algorithms implemented in `gaussian_kde`. Consider performing principal component analysis / "
      "dimensionality reduction and using `gaussian_kde` with the transformed data.";
  bool all_ints = true, any_bool = false, object = false, negative = false, unsigned_range = false;
  for (const auto& cell : cells) {
    if (cell.kind == python::Scalar::Kind::kBool) any_bool = true;
    else if (cell.kind != python::Scalar::Kind::kInt) all_ints = false;
    if (beyond_numpy_ints(cell)) object = true;
    if (cell.kind == python::Scalar::Kind::kInt && cell.negative && cell.digits != "0") negative = true;
    if (cell.kind == python::Scalar::Kind::kInt && !cell.negative &&
        (cell.digits.size() > 19 || (cell.digits.size() == 19 && cell.digits > "9223372036854775807")))
      unsigned_range = true;
  }
  const bool one_double = std::all_of(values.begin(), values.end(), [&](double v) { return v == values.front(); });
  if (object) {
    if (one_double) fail(singular);
    if (any_bool) return;  // bools beside such ints: not modelled
    const auto out = beyond_numpy_ints(cells.back()) ? "0" : "1";
    fail(std::string("UFuncTypeError: Cannot cast ufunc 'subtract' input ") + out +
         " from dtype('O') to dtype('float64') with casting rule 'same_kind'");
  }
  // An int64 and a uint64 int together make a float64 array.
  if (!all_ints || (negative && unsigned_range)) return;
  if (one_double) fail(singular);
  // An int64 array below zero: the geometric grid takes abs(min), which
  // wraps for -2**63 and leaves NaN points, refused by the density's check.
  const auto& low = cells.front();
  const auto& high = cells.back();
  if (low.kind == python::Scalar::Kind::kInt && low.negative && low.digits == "9223372036854775808" &&
      high.kind == python::Scalar::Kind::kInt && high.negative && high.digits != "0")
    fail("ValueError: array must not contain infs or NaNs");
}

[[noreturn]] void frame_kde_error(const std::string& message, std::optional<DataFrameColumnType> type) {
  throw std::invalid_argument(column_type_error(message, type));
}

// pm4py's DataFrame statistics on an uploaded log (CSV or XES frame): the
// column's cells without the missing ones (dropna, a key that is no column
// a KeyError of the list [key]), sorted by Python's sorted() (its TypeError
// for cells that do not order). The numeric estimator takes one distinct
// value through float() (a text cell as numpy's str_, a date raising),
// several distinct numbers (bools as 0 and 1) as floats, and fails on
// several texts or dates; the date estimator calls replace(tzinfo=None) on
// each cell, so the first sorted cell that is no date raises (round BE,
// observed black-box and modelled against pm4py on 6,000 columns).
AttributeKdeResult cells_attribute_kde(std::vector<python::Scalar> cells, std::optional<DataFrameColumnType> type,
                                       const AttributeKdeOptions& options) {
  const auto& key = options.attribute_key;
  const auto fail = [&](const std::string& message) { frame_kde_error(message, type); };
  try {
    python::sort(cells, [](const python::Scalar& a, const python::Scalar& b) { return python::less(a, b); });
  } catch (const python::TypeError& error) {
    fail(std::string("TypeError: ") + error.what());
  }
  AttributeKdeResult result;
  result.variant = options.variant;
  result.attribute_key = key;
  const auto graph_points = static_cast<std::int64_t>(options.graph_points);
  const auto is_date = [](const python::Scalar& cell) { return cell.kind == python::Scalar::Kind::kDate; };
  if (options.variant == AttributeKdeVariant::kNumeric) {
    if (cells.empty()) return result;
    bool single = true;
    for (const auto& cell : cells) single = single && python::identity(cell) == python::identity(cells.front());
    std::vector<double> values;
    if (single) {
      const auto& cell = cells.front();
      if (is_date(cell))
        fail("TypeError: float() argument must be a string or a real number, not 'Timestamp'");
      if (cell.kind == python::Scalar::Kind::kNone)
        fail("TypeError: float() argument must be a string or a real number, not 'NoneType'");
      if (cell.kind == python::Scalar::Kind::kText) {
        const auto parsed = detail::parse_python_float_text(cell.text);
        if (!parsed)
          frame_kde_error("ValueError: could not convert string to float: np.str_(" +
                              ocel_frame::python_str_repr(cell.text) + ")",
                          type);
        values.push_back(*parsed);
      } else {
        values.push_back(python_float(cell));
      }
    } else {
      if (cells.front().kind == python::Scalar::Kind::kText)
        fail("TypeError: The `dtype` and `signature` arguments to ufuncs only select the general DType and not "
             "details such as the byte order or time unit. You can avoid this error by using the scalar types "
             "`np.float64` or the dtype string notation.");
      if (is_date(cells.front())) fail("TypeError: unsupported operand type(s) for *: 'Timestamp' and 'float'");
      for (const auto& cell : cells) values.push_back(python_float(cell));
      integer_array_errors(cells, values, fail);
    }
    try {
      auto kde = get_kde_numeric_attribute(values, graph_points);
      result.x = std::move(kde.x);
      result.y = std::move(kde.y);
    } catch (const FilteringCommonError& error) {
      fail(error.type + ": " + error.message);
    }
    return result;
  }
  if (cells.empty()) fail("IndexError: list index out of range");
  const auto& first = cells.front();
  if (first.kind == python::Scalar::Kind::kText) fail("TypeError: str.replace() takes no keyword arguments");
  if (!is_date(first)) fail("AttributeError: '" + python::type_name(first) + "' object has no attribute 'replace'");
  std::vector<double> seconds;
  seconds.reserve(cells.size());
  for (const auto& cell : cells) seconds.push_back(frame_timestamp_seconds(cell));
  try {
    const auto kde = get_kde_date_attribute_seconds(seconds, graph_points,
                                                    static_cast<std::int64_t>(options.points_to_sample));
    result.x.reserve(kde.x_ns.size());
    for (const auto ns : kde.x_ns) result.x.push_back(static_cast<double>(ns) / 1e9);
    result.y = kde.y;
  } catch (const FilteringCommonError& error) {
    fail(error.type + ": " + error.message);
  }
  return result;
}

AttributeKdeResult frame_attribute_kde(const EventLog& input, const AttributeKdeOptions& options) {
  const auto& key = options.attribute_key;
  // Only the key's column is framed (round LV).
  const auto frame = dataframe_frame_event_log(input, std::set<std::string>{key});
  auto type = frame_column_type(frame, key);
  if (!type) throw std::invalid_argument("KeyError: [" + ocel_frame::python_str_repr(key) + "]");
  std::vector<python::Scalar> cells;
  if (detail::xes_upload_frame(input)) {
    // An XES upload's column as read_xes types it (round IL, observed
    // black-box): ints beside a gap are floats, dates beside valueless keys
    // a datetime64 column's Timestamps; an object column's dates are
    // datetime.datetime.
    const frame_times::Frame view(input, {key});
    auto column = detail::xes_frame_route_column(view, key);
    type = column.dtype == detail::FrameKeyDtype::kObject ? DataFrameColumnType::kObject : DataFrameColumnType::kDate;
    for (std::size_t at = 0; at < column.cells.size(); ++at)
      if (!python::is_missing(column.cells[at])) cells.push_back(std::move(column.cells[at]));
  } else {
    // In the frame's row order (an XES upload's file order, round BF).
    for (const auto& row : frame_rows(frame))
      if (auto cell = frame_row_scalar(frame, row.trace, row.event, key)) cells.push_back(std::move(*cell));
  }
  return cells_attribute_kde(std::move(cells), type, options);
}

// pm4py's attributes.log KDE on an XES upload's EventStream (round IM,
// observed black-box): it reads the stream's events as they are, in file
// order, without gluing them (a case: key reads the trace's attribute, an
// unnamed trace is no error); an event without the key is skipped, None and
// NaN are kept. The date variant calls replace(tzinfo=None) on every value
// in that order before it sorts (the first value that is no date raises);
// then both estimate as on the frame, with datetime.datetime names.
std::optional<AttributeKdeResult> stream_attribute_kde(const EventLog& log, const AttributeKdeOptions& options) {
  if (!detail::xes_upload_frame(log)) return std::nullopt;
  std::vector<python::Scalar> cells;
  for (const auto& row : frame_rows(log)) {
    auto cell = detail::xes_batch_legacy_cell(row, options.attribute_key);
    if (cell.state == LegacyDeclareCell::State::kAbsent) continue;
    if (cell.state != LegacyDeclareCell::State::kValue) return std::nullopt;
    if (options.variant == AttributeKdeVariant::kDate && cell.value.kind != python::Scalar::Kind::kDate) {
      if (cell.value.kind == python::Scalar::Kind::kText)
        throw std::invalid_argument("TypeError: str.replace() takes no keyword arguments");
      throw std::invalid_argument("AttributeError: '" + cell.type + "' object has no attribute 'replace'");
    }
    cells.push_back(std::move(cell.value));
  }
  if (options.variant == AttributeKdeVariant::kDate && !cells.empty()) {
    // The values reach the estimator in stream order (pandas' variant sorts
    // them first), so the sampled positions pick other values.
    std::vector<double> seconds;
    seconds.reserve(cells.size());
    for (const auto& cell : cells) seconds.push_back(frame_timestamp_seconds(cell));
    AttributeKdeResult result;
    result.variant = options.variant;
    result.attribute_key = options.attribute_key;
    try {
      const auto kde = get_kde_date_attribute_seconds(seconds, static_cast<std::int64_t>(options.graph_points),
                                                      static_cast<std::int64_t>(options.points_to_sample));
      result.x.reserve(kde.x_ns.size());
      for (const auto ns : kde.x_ns) result.x.push_back(static_cast<double>(ns) / 1e9);
      result.y = kde.y;
    } catch (const FilteringCommonError& error) {
      frame_kde_error(error.type + ": " + error.message, DataFrameColumnType::kObject);
    }
    return result;
  }
  if (options.variant == AttributeKdeVariant::kNumeric && !cells.empty()) {
    // The numeric variant sorts np.array(values) (round IM, observed
    // black-box): texts beside numbers make a str array (each value as
    // str() spells it), None or dates beside anything else an object array
    // sorted by numpy's introsort, whose first comparison Python cannot make
    // raises; NaN or inf values then fail the density's finite check.
    bool text = false, none = false, date = false, other = false, non_finite = false;
    for (const auto& cell : cells) {
      if (cell.kind == python::Scalar::Kind::kText) text = true;
      else if (cell.kind == python::Scalar::Kind::kNone) none = true;
      else if (cell.kind == python::Scalar::Kind::kDate) date = true;
      else other = true;
      if (cell.kind == python::Scalar::Kind::kFloat && !std::isfinite(cell.real)) non_finite = true;
    }
    const auto fail = [](const std::string& message) { frame_kde_error(message, DataFrameColumnType::kObject); };
    if (text && !none && !date) {
      for (auto& cell : cells)
        if (cell.kind != python::Scalar::Kind::kText) cell = python::text(python::str(cell));
    }
    bool single = true;
    for (const auto& cell : cells) single = single && python::identity(cell) == python::identity(cells.front());
    // One distinct value goes through float() unsorted.
    if (single) return cells_attribute_kde(std::move(cells), DataFrameColumnType::kObject, options);
    if (text && !none && !date) {
    } else if (none || date) {
      std::vector<std::size_t> order;
      try {
        order = detail::numpy_object_quick_argsort(cells.size(), [&](std::size_t a, std::size_t b) {
          return python::less(cells[a], cells[b]) ? -1 : (python::less(cells[b], cells[a]) ? 1 : 0);
        });
      } catch (const python::TypeError& error) {
        fail(std::string("TypeError: ") + error.what());
      }
      std::vector<python::Scalar> sorted;
      sorted.reserve(cells.size());
      for (const auto at : order) sorted.push_back(std::move(cells[at]));
      cells = std::move(sorted);
    }
    (void)other;
    if (non_finite && !text) fail("ValueError: array must not contain infs or NaNs");
  }
  return cells_attribute_kde(std::move(cells), DataFrameColumnType::kObject, options);
}

}  // namespace

const char* attribute_kde_variant_name(AttributeKdeVariant variant) {
  switch (variant) {
    case AttributeKdeVariant::kNumeric: return "NUMERIC";
    case AttributeKdeVariant::kDate: return "DATE";
  }
  throw std::invalid_argument("attribute KDE: unknown variant");
}

std::optional<AttributeKdeResult> discover_attribute_kde_xes_stream(const EventLog& log,
                                                                   const AttributeKdeOptions& options) {
  if (options.attribute_key.empty() || options.graph_points == 0 || options.points_to_sample == 0) return std::nullopt;
  return stream_attribute_kde(log, options);
}

AttributeKdeResult discover_attribute_kde(const EventLog& log,
                                           const AttributeKdeOptions& options) {
  if (options.attribute_key.empty())
    throw std::invalid_argument("attribute KDE: attribute key is required");
  if (options.graph_points == 0)
    throw std::invalid_argument("attribute KDE: graph_points must be positive");
  if (options.points_to_sample == 0)
    throw std::invalid_argument(
        "attribute KDE: points_to_sample must be positive");
  if (log.dataframe_columns) return frame_attribute_kde(log, options);
  std::vector<double> values;
  bool present = false;
  for (const auto& trace : log.traces) {
    for (const auto& event : trace.events) {
      const auto* text = event_value(event, options.attribute_key);
      if (text) present = true;
      if (!text || text->empty()) continue;
      values.push_back(options.variant == AttributeKdeVariant::kDate
                           ? parse_date(*text, options.attribute_key)
                           : parse_number(*text, options.attribute_key));
    }
  }
  // The reference selects a DataFrame column: a key no event carries is a
  // KeyError there. First-class fields are always columns.
  const auto& key = options.attribute_key;
  const bool first_class = activity_alias_key(key) || key == "concept:name" ||
                           key == "timestamp" || key == "time:timestamp" ||
                           key == "resource" || key == "org:resource" ||
                           key == "lifecycle" || key == "lifecycle:transition";
  if (!present && !first_class)
    throw std::invalid_argument("attribute KDE: no event has the attribute '" +
                                key + "'");
  return make_result(options, std::move(values));
}

}  // namespace minera
