#include "minera/xes_event_log_importer.hpp"
#include "minera/dataframe_columns.hpp"
#include "minera/cancellation.hpp"
#include "minera/csv_untimed_rows.hpp"

#include "gzip_codec.hpp"
#include "parallel_parts.hpp"
#include "python_isoformat.hpp"
#include "xml_pull_parser.hpp"
#include "rust_xes_unicode.hpp"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <array>
#include <charconv>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <limits>
#include <map>
#include <optional>
#include <random>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_set>
#include <unordered_map>
#include <set>
#include <utility>
#include <vector>

#include "minera/timestamp.hpp"

namespace minera {
namespace {

// XML names may be namespace-qualified.  The XES vocabulary is identified by
// its local name, while the attribute values remain untouched.
std::string_view local_name(std::string_view name) {
  const auto separator = name.rfind(':');
  return separator == std::string_view::npos ? name
                                             : name.substr(separator + 1);
}

// The XES attribute element names and the kind each maps to.
std::optional<AttributeKind> attribute_kind_of(std::string_view element) {
  element = local_name(element);
  if (element == "string") return AttributeKind::kString;
  if (element == "date") return AttributeKind::kDate;
  if (element == "int") return AttributeKind::kInt;
  if (element == "float") return AttributeKind::kFloat;
  if (element == "boolean") return AttributeKind::kBoolean;
  if (element == "id") return AttributeKind::kId;
  return std::nullopt;
}

bool true_attribute(const std::vector<std::pair<std::string, std::string>>& attrs,
                   std::string_view name) {
  const auto* value = detail::attribute(attrs, name);
  if (!value) return false;
  std::string normalized = *value;
  std::transform(normalized.begin(), normalized.end(), normalized.begin(),
                 [](unsigned char c) {
                   return static_cast<char>(std::tolower(c));
                 });
  return normalized == "true" || normalized == "1" || normalized == "yes";
}

std::string native_integer_text(const NativeAttributeValue& value) {
  if (const auto* signed_value = std::get_if<std::int64_t>(&value))
    return std::to_string(*signed_value);
  if (const auto* unsigned_value = std::get_if<std::uint64_t>(&value))
    return std::to_string(*unsigned_value);
  throw std::invalid_argument("XES int attribute has no integer native value");
}

// Python's int() and float() strip str.isspace() characters (Unicode 14 for
// the pinned reference) and read any Unicode decimal digit (category Nd).
bool python_space(std::uint32_t code_point) {
  return (code_point >= 0x9 && code_point <= 0xD) ||
         (code_point >= 0x1C && code_point <= 0x20) || code_point == 0x85 ||
         code_point == 0xA0 || code_point == 0x1680 ||
         (code_point >= 0x2000 && code_point <= 0x200A) || code_point == 0x2028 ||
         code_point == 0x2029 || code_point == 0x202F || code_point == 0x205F ||
         code_point == 0x3000;
}

int python_decimal_digit(std::uint32_t code_point) {
  // The zero of every Nd block of ten (Unicode 14.0).
  static constexpr std::uint32_t kZeros[] = {
      0x30,    0x660,   0x6F0,   0x7C0,   0x966,   0x9E6,   0xA66,   0xAE6,
      0xB66,   0xBE6,   0xC66,   0xCE6,   0xD66,   0xDE6,   0xE50,   0xED0,
      0xF20,   0x1040,  0x1090,  0x17E0,  0x1810,  0x1946,  0x19D0,  0x1A80,
      0x1A90,  0x1B50,  0x1BB0,  0x1C40,  0x1C50,  0xA620,  0xA8D0,  0xA900,
      0xA9D0,  0xA9F0,  0xAA50,  0xABF0,  0xFF10,  0x104A0, 0x10D30, 0x11066,
      0x110F0, 0x11136, 0x111D0, 0x112F0, 0x11450, 0x114D0, 0x11650, 0x116C0,
      0x11730, 0x118E0, 0x11950, 0x11C50, 0x11D50, 0x11DA0, 0x16A60, 0x16AC0,
      0x16B50, 0x1D7CE, 0x1D7D8, 0x1D7E2, 0x1D7EC, 0x1D7F6, 0x1E140, 0x1E2F0,
      0x1E950, 0x1FBF0};
  const auto* after = std::upper_bound(std::begin(kZeros), std::end(kZeros), code_point);
  if (after == std::begin(kZeros)) return -1;
  const auto offset = code_point - *(after - 1);
  return offset < 10 ? static_cast<int>(offset) : -1;
}

// The ASCII spelling int()/float() actually parse: surrounding whitespace is
// removed and decimal digits are mapped to 0-9.  nullopt when another
// non-ASCII character (or malformed UTF-8) remains.
std::optional<std::string> python_numeric_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  std::size_t index = 0;
  std::size_t last_non_space = 0;
  while (index < text.size()) {
    const auto lead = static_cast<unsigned char>(text[index]);
    std::uint32_t code_point = lead;
    std::size_t length = 1;
    if (lead >= 0x80) {
      length = lead >= 0xF0 ? 4 : lead >= 0xE0 ? 3 : lead >= 0xC0 ? 2 : 0;
      if (length == 0 || index + length > text.size()) return std::nullopt;
      code_point = lead & (0x7F >> length);
      for (std::size_t k = 1; k < length; ++k) {
        const auto next = static_cast<unsigned char>(text[index + k]);
        if ((next & 0xC0) != 0x80) return std::nullopt;
        code_point = (code_point << 6) | (next & 0x3F);
      }
    }
    index += length;
    if (python_space(code_point)) {
      if (!out.empty()) out.push_back(' ');
      continue;
    }
    if (code_point < 0x80) out.push_back(static_cast<char>(code_point));
    else if (const int digit = python_decimal_digit(code_point); digit >= 0)
      out.push_back(static_cast<char>('0' + digit));
    else return std::nullopt;
    last_non_space = out.size();
  }
  out.resize(last_non_space);
  return out;
}

// Removes the underscores of a digit run, which Python allows only singly
// and between two digits.  false when the run is empty or misuses one.
bool python_digit_run(std::string_view run, std::string& out) {
  if (run.empty() || run.front() == '_' || run.back() == '_') return false;
  for (std::size_t index = 0; index < run.size(); ++index) {
    const char ch = run[index];
    if (ch == '_') {
      if (run[index + 1] == '_') return false;
      continue;
    }
    if (ch < '0' || ch > '9') return false;
    out.push_back(ch);
  }
  return true;
}

// Python int(text) for base 10, limited to what a 64-bit cell holds.
// str(int(text)) of an int past 64 bits: its sign and digits without
// leading zeros (python_int_value has checked the text).
std::string python_int_text(std::string_view text) {
  const auto ascii = python_numeric_ascii(text);
  std::string_view body = *ascii;
  bool negative = false;
  if (body.front() == '+' || body.front() == '-') {
    negative = body.front() == '-';
    body.remove_prefix(1);
  }
  std::string digits;
  python_digit_run(body, digits);
  const auto first = digits.find_first_not_of('0');
  digits = first == std::string::npos ? "0" : digits.substr(first);
  return (negative && digits != "0" ? "-" : "") + digits;
}

NativeAttributeValue python_int_value(std::string_view text) {
  const auto ascii = python_numeric_ascii(text);
  if (!ascii || ascii->empty())
    throw std::invalid_argument("XES int attribute has an invalid value: " + std::string(text));
  std::string_view body = *ascii;
  bool negative = false;
  if (body.front() == '+' || body.front() == '-') {
    negative = body.front() == '-';
    body.remove_prefix(1);
  }
  std::string digits;
  if (!python_digit_run(body, digits))
    throw std::invalid_argument("XES int attribute has an invalid value: " + std::string(text));
  std::uint64_t magnitude = 0;
  const auto parsed = std::from_chars(digits.data(), digits.data() + digits.size(), magnitude, 10);
  // Round IE (observed black-box): Python's int() reads any width, so an
  // int past 64 bits is kept as its decimal text (no native value; the
  // caller stores the text), as read_csv's object ints are (round HV).
  if (parsed.ec != std::errc{} ||
      (negative && magnitude > static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max()) + 1))
    return std::monostate{};
  if (negative)
    return magnitude == 0 ? std::int64_t{0}
                          : static_cast<std::int64_t>(-static_cast<std::int64_t>(magnitude - 1) - 1);
  if (magnitude <= static_cast<std::uint64_t>(std::numeric_limits<std::int64_t>::max()))
    return static_cast<std::int64_t>(magnitude);
  return magnitude;
}

// Python float(text): optional sign, then inf/infinity/nan in any case or a
// decimal with optional fraction and exponent; out-of-range values round to
// infinity or zero as Python does.
double python_float_value(std::string_view text, std::string* canonical) {
  const auto invalid = [&]() -> double {
    throw std::invalid_argument("XES float attribute has an invalid value: " + std::string(text));
  };
  const auto ascii = python_numeric_ascii(text);
  if (!ascii || ascii->empty()) return invalid();
  std::string_view body = *ascii;
  bool negative = false;
  if (body.front() == '+' || body.front() == '-') {
    negative = body.front() == '-';
    body.remove_prefix(1);
  }
  std::string lower(body);
  for (auto& ch : lower) ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  if (lower == "inf" || lower == "infinity") {
    if (canonical) *canonical = negative ? "-INF" : "INF";
    return negative ? -std::numeric_limits<double>::infinity()
                    : std::numeric_limits<double>::infinity();
  }
  if (lower == "nan") {
    if (canonical) *canonical = "NaN";
    return std::numeric_limits<double>::quiet_NaN();
  }
  std::string number;
  if (negative) number.push_back('-');
  const auto exponent_at = body.find_first_of("eE");
  const auto mantissa = body.substr(0, exponent_at);
  const auto dot = mantissa.find('.');
  const auto integral = mantissa.substr(0, dot);
  const auto fraction = dot == std::string_view::npos ? std::string_view{} : mantissa.substr(dot + 1);
  if (integral.empty() && fraction.empty()) return invalid();
  if (!integral.empty() && !python_digit_run(integral, number)) return invalid();
  if (dot != std::string_view::npos) {
    number.push_back('.');
    if (!fraction.empty() && !python_digit_run(fraction, number)) return invalid();
  }
  std::int64_t exponent = 0;
  if (exponent_at != std::string_view::npos) {
    auto power = body.substr(exponent_at + 1);
    number.push_back(body[exponent_at]);
    if (!power.empty() && (power.front() == '+' || power.front() == '-')) {
      if (power.front() == '-') number.push_back('-');
      power.remove_prefix(1);
    }
    const auto start = number.size();
    if (!python_digit_run(power, number)) return invalid();
    // Only the order of magnitude matters for out-of-range values.
    for (std::size_t index = start; index < number.size() && exponent < 100000; ++index)
      exponent = exponent * 10 + (number[index] - '0');
    if (number[start - 1] == '-') exponent = -exponent;
  }
  double parsed = 0.0;
  const auto result = std::from_chars(number.data(), number.data() + number.size(), parsed,
                                      std::chars_format::general);
  if (result.ptr != number.data() + number.size()) return invalid();
  if (result.ec == std::errc::result_out_of_range) {
    // Decimal exponent of the leading significant digit decides overflow
    // (infinity) versus underflow (zero).
    std::int64_t lead = 0;
    bool found = false;
    for (const char ch : integral) {
      if (ch == '_') continue;
      if (!found && ch != '0') found = true;
      if (found) ++lead;
    }
    if (!found) {
      lead = 0;
      for (const char ch : fraction) {
        if (ch == '_') continue;
        --lead;
        if (ch != '0') { found = true; break; }
      }
    }
    const bool overflow = found && lead + exponent > 0;
    parsed = overflow ? std::numeric_limits<double>::infinity() : 0.0;
    if (negative) parsed = -parsed;
    if (canonical) *canonical = overflow ? (negative ? "-INF" : "INF") : (negative ? "-0.0" : "0.0");
    return parsed;
  }
  if (result.ec != std::errc{}) return invalid();
  // A spelling only Python reads (whitespace, underscores, non-ASCII digits,
  // a leading plus) is kept as the plain decimal it denotes.
  if (canonical && (*ascii != text || body.find('_') != std::string_view::npos ||
                    ascii->front() == '+'))
    *canonical = number;
  return parsed;
}

// Round LM-C4: set while an import asked for XesImportOptions::keep_offsets.
thread_local bool g_keep_date_offsets = false;

// Round LM-C6: while the app's open asked to leave out events whose time
// cannot be read (csv_untimed_rows.hpp), the dates an iterparse reader drops
// as unreadable at the top level of the element being read (key, text).
thread_local std::vector<std::pair<std::string, std::string>>* g_unreadable_dates = nullptr;

struct KeepDateOffsetsScope {
  bool saved = g_keep_date_offsets;
  explicit KeepDateOffsetsScope(bool keep) { g_keep_date_offsets = keep; }
  ~KeepDateOffsetsScope() { g_keep_date_offsets = saved; }
  KeepDateOffsetsScope(const KeepDateOffsetsScope&) = delete;
  KeepDateOffsetsScope& operator=(const KeepDateOffsetsScope&) = delete;
};

// The text Minera keeps for a date: the wall clock with UTC attached, in
// milliseconds unless the source wrote more fraction digits (up to six).
// With keep_offsets a date written with a non-zero offset keeps it (the
// same wall clock and the same instant); an offset with seconds is kept as
// its UTC instant.
std::string python_wall_date_text(const detail::PythonIsoDateTime& value) {
  constexpr std::int64_t kMicro = 1000000;
  const bool keep = g_keep_date_offsets && value.offset_written && value.offset_seconds != 0;
  const bool keep_clock = keep && value.offset_seconds % 60 == 0;
  const auto wall = keep && !keep_clock
      ? value.wall_microseconds - static_cast<std::int64_t>(value.offset_seconds) * kMicro
      : value.wall_microseconds;
  auto seconds = wall / kMicro;
  auto fraction = wall % kMicro;
  if (fraction < 0) {
    fraction += kMicro;
    --seconds;
  }
  auto text = format_timestamp(static_cast<double>(seconds));
  const auto dot = text.find('.');
  if (dot == std::string::npos) return text;
  char digits[7];
  for (int index = 5; index >= 0; --index) {
    digits[index] = static_cast<char>('0' + fraction % 10);
    fraction /= 10;
  }
  digits[6] = '\0';
  const std::size_t kept_digits = value.fraction_digits > 3 ? std::min<std::size_t>(6, value.fraction_digits) : 3;
  auto result = text.substr(0, dot + 1) + std::string(digits, kept_digits);
  if (!keep_clock) return result + 'Z';
  const auto minutes = std::abs(value.offset_seconds) / 60;
  char zone[8];
  std::snprintf(zone, sizeof zone, "%c%02d:%02d", value.offset_seconds < 0 ? '-' : '+',
                static_cast<int>(minutes / 60), static_cast<int>(minutes % 60));
  return result + zone;
}

// Round NZ: a date already written as python_wall_date_text writes it
// ("2024-03-01T08:15:00.000+01:00", or without its fraction or with six
// digits), told by its digits alone; nothing for any other text, which
// parse_python_isoformat then reads.
std::optional<std::string> usual_date_text(std::string_view text) {
  if (text.size() < 20 || text.size() > 32) return std::nullopt;
  const auto digits = [&](std::size_t at, std::size_t count) {
    int value = 0;
    for (std::size_t index = at; index < at + count; ++index) {
      if (text[index] < '0' || text[index] > '9') return -1;
      value = value * 10 + (text[index] - '0');
    }
    return value;
  };
  if (text[4] != '-' || text[7] != '-' || text[10] != 'T' || text[13] != ':' || text[16] != ':') return std::nullopt;
  const int year = digits(0, 4), month = digits(5, 2), day = digits(8, 2);
  const int hour = digits(11, 2), minute = digits(14, 2), second = digits(17, 2);
  static constexpr int kDays[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > kDays[month - 1] || hour < 0 || hour > 23 ||
      minute < 0 || minute > 59 || second < 0 || second > 59)
    return std::nullopt;  // a leap day is left to the calendar
  const std::size_t zone_size = text.back() == 'Z' ? 1 : 6;
  if (text.size() < 19 + zone_size) return std::nullopt;
  const std::size_t at = text.size() - zone_size;
  const std::size_t fraction = at == 19 ? 0 : at - 20;
  if (at != 19 && (text[19] != '.' || (fraction != 3 && fraction != 6) || digits(20, fraction) < 0)) return std::nullopt;
  int zone_hour = 0, zone_minute = 0;
  if (zone_size == 6) {
    if ((text[at] != '+' && text[at] != '-') || text[at + 3] != ':') return std::nullopt;
    zone_hour = digits(at + 1, 2);
    zone_minute = digits(at + 4, 2);
    if (zone_hour < 0 || zone_hour > 23 || zone_minute < 0 || zone_minute > 59) return std::nullopt;
  }
  std::string out(text.substr(0, at));
  if (fraction == 0) out += ".000";
  if (g_keep_date_offsets && (zone_hour != 0 || zone_minute != 0)) out += text.substr(at);
  else out += 'Z';
  return out;
}

NativeAttributeValue parse_native_value(AttributeKind kind,
                                       std::string_view value,
                                       XesImportVariant variant,
                                       std::string* canonical = nullptr) {
  switch (kind) {
    case AttributeKind::kInt: {
      if (variant != XesImportVariant::kRustXes) {
        auto parsed = python_int_value(value);
        if (canonical) {
          auto text = std::holds_alternative<std::monostate>(parsed) ? python_int_text(value) : native_integer_text(parsed);
          if (text != value) *canonical = std::move(text);
        }
        return parsed;
      }
      if (value.empty())
        throw std::invalid_argument("XES int attribute has an empty value");
      const char* first = value.data();
      const char* last = value.data() + value.size();
      if (*first == '+') ++first;
      if (first == last)
        throw std::invalid_argument("XES int attribute has an invalid value: " +
                                    std::string(value));
      std::int64_t parsed = 0;
      const auto signed_result = std::from_chars(first, last, parsed, 10);
      if (signed_result.ec == std::errc{} && signed_result.ptr == last)
        return parsed;
      // The pinned Rust XES adapter keeps its int parser signed. A uint64
      // cell may still reach normalization through a future/native adapter,
      // so that path below handles it without assuming every XES int is
      // unsigned.
      if (variant != XesImportVariant::kRustXes) {
        std::uint64_t unsigned_parsed = 0;
        const auto unsigned_result =
            std::from_chars(first, last, unsigned_parsed, 10);
        if (unsigned_result.ec == std::errc{} && unsigned_result.ptr == last)
          return unsigned_parsed;
      }
      throw std::invalid_argument("XES int attribute has an invalid value: " +
                                  std::string(value));
    }
    case AttributeKind::kFloat: {
      if (variant != XesImportVariant::kRustXes)
        return python_float_value(value, canonical);
      if (value == "INF" || value == "+INF")
        return std::numeric_limits<double>::infinity();
      if (value == "-INF")
        return -std::numeric_limits<double>::infinity();
      if (value == "NaN") return std::numeric_limits<double>::quiet_NaN();
      double parsed = 0.0;
      const char* first = value.data();
      if (!value.empty() && *first == '+') ++first;
      const auto result = std::from_chars(
          first, value.data() + value.size(), parsed,
          std::chars_format::general);
      if (result.ec != std::errc{} || result.ptr != value.data() + value.size()) {
        throw std::invalid_argument(
            "XES float attribute has an invalid value: " +
            std::string(value));
      }
      return parsed;
    }
    case AttributeKind::kBoolean: {
      // Iterparse accepts case-insensitive true; every other lexical value
      // (including the XSD spelling 1) is false in the pinned reference.
      const bool parsed =
          variant == XesImportVariant::kLineByLine ||
                  variant == XesImportVariant::kChunkRegex ||
                  variant == XesImportVariant::kRustXes
              ? value == "true"
              : value.size() == 4 && (value[0] == 't' || value[0] == 'T') &&
                    (value[1] == 'r' || value[1] == 'R') &&
                    (value[2] == 'u' || value[2] == 'U') &&
                    (value[3] == 'e' || value[3] == 'E');
      // The reference keeps only the bool, so another spelling (TRUE, 1,
      // yes, an empty value) is kept as the text of the value it denotes;
      // the table transport accepts no other spelling (round BK).
      if (canonical && value != (parsed ? "true" : "false")) *canonical = parsed ? "true" : "false";
      return parsed;
    }
    case AttributeKind::kDate: {
      if (variant != XesImportVariant::kRustXes) {
        // The reference reads dates with fromisoformat, keeps the clock
        // fields and attaches UTC.
        if (auto usual = usual_date_text(value)) return NativeDate{std::move(*usual)};
        const auto iso = detail::parse_python_isoformat(value);
        if (!iso)
          throw std::invalid_argument("XES date attribute has an invalid value: " +
                                      std::string(value));
        return NativeDate{python_wall_date_text(*iso)};
      }
      auto parsed = parse_timestamp(value);
      if (!parsed) {
        throw std::invalid_argument("XES date attribute has an invalid value: " +
                                    std::string(value));
      }
      std::string wall_time;
      if (variant != XesImportVariant::kRustXes) {
        const auto time = value.find_first_of("Tt ");
        const auto offset = time == std::string_view::npos ? std::string_view::npos
            : value.find_first_of("+-", time + 1);
        if (offset != std::string_view::npos) {
          // These parser variations retain the clock fields and attach UTC.
          wall_time = std::string(value.substr(0, offset)) + 'Z';
          value = wall_time;
          parsed = parse_timestamp(value);
        }
      }
      if (const auto dot = value.find('.'); dot != std::string_view::npos) {
        auto end = dot + 1;
        while (end < value.size() && value[end] >= '0' && value[end] <= '9') ++end;
        if (end - dot - 1 > 3) {
          auto integral = std::string(value);
          integral.erase(dot, end - dot);
          const auto whole = parse_timestamp(integral);
          if (!whole) throw std::invalid_argument("XES date has an invalid integral instant");
          auto normalized = format_timestamp(*whole);
          normalized.resize(normalized.find('.'));
          normalized += '.';
          normalized += value.substr(dot + 1, std::min<std::size_t>(6, end - dot - 1));
          normalized += 'Z';
          return NativeDate{std::move(normalized)};
        }
      }
      return NativeDate{format_timestamp(*parsed)};
    }
    case AttributeKind::kString:
    case AttributeKind::kId:
      return std::monostate{};
  }
  return std::monostate{};
}


void skip_element(detail::XmlPullParser& parser,
                  const detail::XmlPullParser::Token& start) {
  constexpr std::size_t kMaxSkippedDepth = 256;
  if (start.self_closing) return;
  std::size_t depth = 1;
  while (depth != 0) {
    const auto token = parser.next();
    if (token.kind == detail::XmlPullParser::Kind::EndOfInput) return;
    if (token.kind == detail::XmlPullParser::Kind::StartElement &&
        !token.self_closing) {
      ++depth;
      if (depth > kMaxSkippedDepth)
        throw std::invalid_argument("XES attribute nesting exceeds the maximum depth");
    } else if (token.kind == detail::XmlPullParser::Kind::EndElement) {
      --depth;
    }
  }
}


struct RustXesNode {
  std::string key;
  std::string tag;
  std::string value;
  bool has_value = false;
  std::vector<RustXesNode> contents;
  std::vector<RustXesNode> own;
};

std::string rust_debug_string(std::string_view value) {
  std::string result = "\"";
  for (std::size_t i = 0; i < value.size();) {
    const auto begin = i;
    const auto first = static_cast<unsigned char>(value[i++]);
    std::uint32_t cp = first;
    unsigned more = 0;
    if (first >= 0xf0) { cp = first & 7; more = 3; }
    else if (first >= 0xe0) { cp = first & 15; more = 2; }
    else if (first >= 0xc0) { cp = first & 31; more = 1; }
    while (more-- && i < value.size()) cp = (cp << 6) | (static_cast<unsigned char>(value[i++]) & 63);
    if (cp == '"') result += "\\\"";
    else if (cp == '\\') result += "\\\\";
    else if (cp == '\n') result += "\\n";
    else if (cp == '\r') result += "\\r";
    else if (cp == '\t') result += "\\t";
    else if (cp == 0) result += "\\0";
    else if (detail::rust_xes_debug_escape(cp)) {
      char hex[16];
      const auto converted = std::to_chars(hex, hex + sizeof(hex), cp, 16);
      result += "\\u{" + std::string(hex, converted.ptr) + "}";
    } else result.append(value.substr(begin, i - begin));
  }
  return result + '"';
}

std::string rust_debug_float(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-inf" : "inf";
  char buffer[128];
  const auto converted = std::to_chars(buffer, buffer + sizeof(buffer), value,
                                     std::chars_format::scientific);
  std::string scientific(buffer, converted.ptr);
  const auto exponent_at = scientific.find('e');
  const auto exponent = std::stoi(scientific.substr(exponent_at + 1));
  auto mantissa = scientific.substr(0, exponent_at);
  if (exponent < -4 || exponent >= 16)
    return mantissa + 'e' + std::to_string(exponent);
  const bool negative = mantissa.starts_with('-');
  if (negative) mantissa.erase(0, 1);
  std::erase(mantissa, '.');
  const auto position = exponent + 1;
  if (position <= 0) mantissa = "0." + std::string(-position, '0') + mantissa;
  else if (static_cast<std::size_t>(position) >= mantissa.size())
    mantissa += std::string(position - mantissa.size(), '0') + ".0";
  else mantissa.insert(position, ".");
  return (negative ? "-" : "") + mantissa;
}

std::string rust_debug_date(std::string value) {
  if (value.size() < 19 || (value[10] != 'T' && value[10] != 't' && value[10] != ' '))
    throw std::invalid_argument("RUSTXES date requires a complete clock");
  const auto offset = value.find_first_of("+-", 19);
  if (offset != std::string::npos &&
      (value.size() - offset != 6 || value[offset + 3] != ':'))
    throw std::invalid_argument("RUSTXES date offset requires a colon");
  auto validation = value;
  if (validation.substr(17, 2) == "60") validation.replace(17, 2, "59");
  (void)parse_native_value(AttributeKind::kDate, validation, XesImportVariant::kRustXes);
  if (value.ends_with('Z') || value.ends_with('z')) value.replace(value.size() - 1, 1, "+00:00");
  else if (offset == std::string::npos) value += "+00:00";
  if (value.size() > 10) value[10] = 'T';
  const auto dot = value.find('.');
  if (dot != std::string::npos) {
    const auto end = value.find_first_not_of("0123456789", dot + 1);
    auto fraction = value.substr(dot + 1, end - dot - 1);
    while (!fraction.empty() && fraction.back() == '0') fraction.pop_back();
    if (fraction.empty()) value.erase(dot, end - dot);
    else {
      fraction.resize(fraction.size() <= 3 ? 3 : fraction.size() <= 6 ? 6 : 9, '0');
      value.replace(dot + 1, end - dot - 1, fraction);
    }
  }
  return value;
}

double rust_float_value(std::string_view lexical) {
  try {
    return std::get<double>(parse_native_value(AttributeKind::kFloat, lexical,
                                               XesImportVariant::kRustXes));
  } catch (const std::invalid_argument&) {}
  auto text = lexical;
  if (text.starts_with('+')) text.remove_prefix(1);
  double ignored = 0;
  const auto parsed = std::from_chars(text.data(), text.data() + text.size(), ignored);
  if (parsed.ec != std::errc::result_out_of_range || parsed.ptr != text.data() + text.size()) return 0;
  const bool negative = text.starts_with('-');
  if (negative) text.remove_prefix(1);
  const auto exponent_at = text.find_first_of("eE");
  const auto mantissa = text.substr(0, exponent_at);
  // Saturation only bounds arithmetic; range failures already establish that
  // the exact result lies outside the finite representable interval.
  std::int64_t exponent = 0;
  if (exponent_at != std::string_view::npos) {
    auto digits = text.substr(exponent_at + 1);
    const bool exponent_negative = digits.starts_with('-');
    if (digits.starts_with('-') || digits.starts_with('+')) digits.remove_prefix(1);
    for (const auto digit : digits)
      exponent = std::min<std::int64_t>(1000000000, exponent * 10 + digit - '0');
    if (exponent_negative) exponent = -exponent;
  }
  const auto dot = mantissa.find('.');
  const auto integer_digits = dot == std::string_view::npos ? mantissa.size() : dot;
  std::size_t digit_index = 0;
  for (const auto digit : mantissa) {
    if (digit == '.') continue;
    if (digit != '0') break;
    ++digit_index;
  }
  const auto magnitude = exponent + static_cast<std::int64_t>(integer_digits) -
      static_cast<std::int64_t>(digit_index) - 1;
  const auto result = magnitude >= 0 ? std::numeric_limits<double>::infinity() : 0.0;
  return negative ? -result : result;
}

// The table adapter's heterogeneous-column display is distinct from Rust
// container Debug output: short decimals survive, longer ones are rounded.
std::string rust_mixed_float(double value) {
  if (!std::isfinite(value)) return rust_debug_float(value);
  char buffer[768];
  auto converted = std::to_chars(buffer, buffer + sizeof(buffer), value,
                                 std::chars_format::fixed);
  std::string text(buffer, converted.ptr);
  const auto scientific = [&](bool rounded) {
    const auto result = rounded ?
        std::to_chars(buffer, buffer + sizeof(buffer), value, std::chars_format::scientific, 4) :
        std::to_chars(buffer, buffer + sizeof(buffer), value, std::chars_format::scientific);
    std::string out(buffer, result.ptr);
    const auto at = out.find('e');
    return out.substr(0, at + 1) + std::to_string(std::stoi(out.substr(at + 1)));
  };
  if (text.size() <= 9) {
    if (std::abs(value) >= 1e6) return scientific(false);
    if (text.find('.') == std::string::npos) text += ".0";
    return text;
  }
  if (std::abs(value) > 999999 || (value != 0 && std::abs(value) < 1e-6))
    return scientific(true);
  converted = std::to_chars(buffer, buffer + sizeof(buffer), value,
                            std::chars_format::fixed, 6);
  text.assign(buffer, converted.ptr);
  while (text.ends_with('0') && text[text.size() - 2] != '.') text.pop_back();
  return text;
}

RustXesNode parse_rust_node(detail::XmlPullParser& parser,
                            const detail::XmlPullParser::Token& start,
                            std::size_t depth);

void parse_rust_contents(detail::XmlPullParser& parser, std::string_view end_name,
                         std::vector<RustXesNode>& contents, std::size_t depth) {
  if (depth > 128) throw std::invalid_argument("XES attribute nesting exceeds the maximum depth");
  bool finished_values = false;
  while (true) {
    const auto token = parser.next();
    if (token.kind == detail::XmlPullParser::Kind::EndOfInput)
      throw std::runtime_error("RUSTXES container is not closed");
    if (token.kind == detail::XmlPullParser::Kind::EndElement && local_name(token.name) == end_name) return;
    if (token.kind != detail::XmlPullParser::Kind::StartElement) continue;
    if (finished_values) { skip_element(parser, token); continue; }
    if (local_name(token.name) == "values") {
      if (!token.self_closing) parse_rust_contents(parser, "values", contents, depth + 1);
      finished_values = true;
    } else contents.push_back(parse_rust_node(parser, token, depth + 1));
  }
}

RustXesNode parse_rust_node(detail::XmlPullParser& parser,
                            const detail::XmlPullParser::Token& start,
                            std::size_t depth) {
  if (depth > 128) throw std::invalid_argument("XES attribute nesting exceeds the maximum depth");
  RustXesNode result;
  result.tag = local_name(start.name);
  if (const auto* key = detail::attribute(start.attributes, "key")) result.key = *key;
  if (const auto* value = detail::attribute(start.attributes, "value")) {
    result.value = *value;
    result.has_value = true;
  }
  if (start.self_closing) return result;
  if (result.tag == "list" || result.tag == "container") {
    parse_rust_contents(parser, result.tag, result.contents, depth);
  } else {
    while (true) {
      const auto token = parser.next();
      if (token.kind == detail::XmlPullParser::Kind::EndOfInput)
        throw std::runtime_error("RUSTXES attribute is not closed");
      if (token.kind == detail::XmlPullParser::Kind::EndElement && local_name(token.name) == result.tag) break;
      if (token.kind == detail::XmlPullParser::Kind::StartElement)
        result.own.push_back(parse_rust_node(parser, token, depth + 1));
    }
  }
  return result;
}

std::string rust_uuid_value(const std::string& input) {
  auto id = input;
    if (id.starts_with("urn:uuid:")) id.erase(0, 9);
    else if (id.size() == 38 && id.front() == '{' && id.back() == '}')
      id = id.substr(1, 36);
    std::transform(id.begin(), id.end(), id.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    const bool layout = id.size() == 32 ||
        (id.size() == 36 && id[8] == '-' && id[13] == '-' && id[18] == '-' && id[23] == '-');
    std::erase(id, '-');
    if (layout && id.size() == 32 && std::all_of(id.begin(), id.end(),
        [](unsigned char c) { return std::isxdigit(c) != 0; })) {
      id.insert(20, "-"); id.insert(16, "-"); id.insert(12, "-"); id.insert(8, "-");
    } else id = "00000000-0000-0000-0000-000000000000";
  return id;
}

std::string rust_debug_nodes(const std::vector<RustXesNode>& nodes);
std::string rust_debug_node(const RustXesNode& node) {
  std::string value = "None";
  if (!node.has_value && node.tag != "list" && node.tag != "container") {}
  else if (node.tag == "string") value = "String(" + rust_debug_string(node.value) + ")";
  else if (node.tag == "id") {
    value = "ID(" + rust_uuid_value(node.value) + ")";
  } else if (node.tag == "date") {
    try { value = "Date(" + rust_debug_date(node.value) + ")"; }
    catch (const std::invalid_argument&) { value = "None"; }
  } else if (node.tag == "int") {
    std::string number = "0";
    try { number = native_integer_text(parse_native_value(
        AttributeKind::kInt, node.value, XesImportVariant::kRustXes)); }
    catch (const std::invalid_argument&) {}
    value = "Int(" + number + ")";
  } else if (node.tag == "float") {
    const double number = rust_float_value(node.value);
    value = "Float(" + rust_debug_float(number) + ")";
  }
  else if (node.tag == "boolean") value = node.value == "true" ? "Boolean(true)" : "Boolean(false)";
  else if (node.tag == "list" || node.tag == "container") value = (node.tag == "list" ? "List(" : "Container(") + rust_debug_nodes(node.contents) + ")";
  return "Attribute { key: " + rust_debug_string(node.key) + ", value: " + value +
      ", own_attributes: " + (node.own.empty() ? "None" : "Some(" + rust_debug_nodes(node.own) + ")") + " }";
}
std::string rust_debug_nodes(const std::vector<RustXesNode>& nodes) {
  std::string result = "[";
  for (const auto& node : nodes) {
    if (result.size() != 1) result += ", ";
    result += rust_debug_node(node);
  }
  return result + ']';
}

// The typed value of `result`, read from its text (kept in the spelling of
// the value it denotes); false where an iterparse reader drops the attribute
// for a value it cannot convert. `top` says it is no other one's child.
bool read_scalar_value(EventAttribute& result, XesImportVariant variant, bool top) {
  std::string canonical;
  try {
    result.typed_value = parse_native_value(result.kind, result.value, variant, &canonical);
  } catch (const std::invalid_argument&) {
    // The iterparse readers drop a value they cannot convert, with its
    // nested children, and keep the rest of the event.
    if (variant != XesImportVariant::kIterparse && variant != XesImportVariant::kIterparseMemoryCompressed &&
        variant != XesImportVariant::kIterparse20)
      throw;
    if (g_unreadable_dates && top && result.kind == AttributeKind::kDate)
      g_unreadable_dates->emplace_back(result.key, result.value);
    return false;
  }
  if (const auto* date = std::get_if<NativeDate>(&result.typed_value)) result.value = date->value;
  else if (!canonical.empty()) result.value = std::move(canonical);
  return true;
}

// Round NZ: `leaf` ("<string key="Team" value="Team 4"/>") read at once where
// it is written as nearly every XES element is: one of the six scalar
// elements with its key and its value, in this order, both in double quotes
// and of ASCII characters that stand for themselves. What it holds is what
// parse_attribute_node makes of it, but for `value`, which is still the text.
// Nothing for any other element, which is then read by the parser.
std::optional<EventAttribute> usual_leaf(std::string_view leaf) {
  // The strict parser's own bound, far from reached by any one of these.
  if (leaf.size() > detail::XmlPullParser::kMaxStrictValueBytes) return std::nullopt;
  std::size_t at = 1;
  const auto blanks = [&] {
    const auto from = at;
    while (leaf[at] == ' ' || leaf[at] == '\t' || leaf[at] == '\n' || leaf[at] == '\r') ++at;
    return at != from;
  };
  // `name`="…": the text between the quotes.
  const auto quoted = [&](std::string_view name) -> std::optional<std::string_view> {
    if (leaf.substr(at, name.size()) != name || leaf.substr(at + name.size(), 2) != "=\"") return std::nullopt;
    const auto from = at + name.size() + 2;
    for (at = from; at < leaf.size(); ++at) {
      const auto c = static_cast<unsigned char>(leaf[at]);
      if (c == '"') return leaf.substr(from, at++ - from);
      if (c < 0x20 || c >= 0x7f || c == '&' || c == '<') return std::nullopt;
    }
    return std::nullopt;
  };
  const auto name_end = leaf.find_first_of(" \t\r\n/", 1);
  if (name_end == std::string_view::npos || leaf[name_end] == '/') return std::nullopt;
  const auto kind = attribute_kind_of(leaf.substr(1, name_end - 1));
  if (!kind) return std::nullopt;
  at = name_end;
  blanks();
  const auto key = quoted("key");
  if (!key || !blanks()) return std::nullopt;
  const auto value = quoted("value");
  if (!value) return std::nullopt;
  blanks();
  if (leaf.substr(at) != "/>") return std::nullopt;
  EventAttribute result;
  result.key = *key;
  result.kind = *kind;
  result.value = std::string(*value);
  return result;
}

std::optional<EventAttribute> parse_attribute_node(
    detail::XmlPullParser& parser,
    const detail::XmlPullParser::Token& start,
    XesImportVariant variant,
    std::size_t depth = 0) {
  // lxml (the reference) stops at 256 nested elements in the whole document.
  constexpr std::size_t kMaxAttributeDepth = 256;
  if (depth > kMaxAttributeDepth)
    throw std::invalid_argument("XES attribute nesting exceeds the maximum depth");
  const auto element = local_name(start.name);
  const auto kind = attribute_kind_of(element);
  const bool list = element == "list";
  const bool container = element == "container";
  if (variant == XesImportVariant::kRustXes && (list || container)) {
    const auto node = parse_rust_node(parser, start, depth);
    return EventAttribute{node.key, rust_debug_nodes(node.contents), AttributeKind::kString};
  }

  if (!kind && !list && !container) {
    skip_element(parser, start);
    if (variant == XesImportVariant::kRustXes)
      if (const auto* key = detail::attribute(start.attributes, "key"))
        return EventAttribute{*key, "", AttributeKind::kString, true};
    return std::nullopt;
  }

  const std::string empty_key;
  const auto* key = detail::attribute(start.attributes, "key");
  if (!key && variant == XesImportVariant::kRustXes) key = &empty_key;
  if (!key) {
    skip_element(parser, start);
    return std::nullopt;
  }
  if (variant == XesImportVariant::kRustXes && kind) {
    const auto* raw = detail::attribute(start.attributes, "value");
    skip_element(parser, start);
    if (!raw) return EventAttribute{*key, "", *kind, true};
    EventAttribute result{*key, *raw, *kind};
    if (*kind == AttributeKind::kInt) {
      NativeAttributeValue value = std::int64_t{0};
      try {
        value = parse_native_value(*kind, *raw, variant);
        result.value = native_integer_text(value);
      } catch (const std::invalid_argument&) {
        // Preserve the existing Rust adapter's invalid-integer fallback while
        // allowing valid uint64 cells to retain their exact lexical value.
        result.value = "0";
      }
      result.typed_value = std::move(value);
    } else if (*kind == AttributeKind::kFloat) {
      const double value = rust_float_value(*raw);

      result.typed_value = value;
      result.value = rust_debug_float(value);
    } else if (*kind == AttributeKind::kDate) {
      try {
        auto date = rust_debug_date(*raw);
        if (date.substr(17, 2) == "60") {
          // Scalar table dates carry the leap second into the next instant;
          // the container debug representation deliberately retains :60.
          date.replace(17, 2, "59");
          const auto dot = date.find('.');
          std::string fraction;
          if (dot != std::string::npos) {
            const auto end = date.find_first_not_of("0123456789", dot + 1);
            fraction = date.substr(dot, end - dot);
            date.erase(dot, end - dot);
          }
          date = format_timestamp(*parse_timestamp(date) + 1);
          if (!fraction.empty()) date.replace(date.find('.'), 4, fraction);
        }
        result.typed_value = parse_native_value(*kind, date, variant);
        result.value = std::get<NativeDate>(result.typed_value).value;
      } catch (const std::invalid_argument&) { result.is_null = true; }
    } else if (*kind == AttributeKind::kId) {
      result.kind = AttributeKind::kString;
      result.value = rust_uuid_value(*raw);
    } else {
      std::string canonical;
      result.typed_value = parse_native_value(*kind, *raw, variant, &canonical);
      if (*kind == AttributeKind::kBoolean && !canonical.empty()) result.value = std::move(canonical);
    }
    return result;
  }
  // The lxml-based readers drop a <container> wherever it appears.
  if (container && (variant == XesImportVariant::kIterparse ||
                    variant == XesImportVariant::kIterparseMemoryCompressed)) {
    skip_element(parser, start);
    return std::nullopt;
  }
  const bool is_null = true_attribute(start.attributes, "null") ||
                       true_attribute(start.attributes, "is_null");
  EventAttribute result;
  result.key = *key;
  result.container = list ? AttributeContainerKind::kList
                          : container ? AttributeContainerKind::kContainer
                                      : AttributeContainerKind::kScalar;
  result.kind = kind.value_or(AttributeKind::kString);
  result.is_null = is_null;
  bool parse_value = !is_null && kind.has_value();
  if (const auto* value = detail::attribute(start.attributes, "value")) {
    result.value = *value;
  } else if (parse_value) {
    // A valueless scalar: the reference keeps a string or id as None and a
    // boolean as False; a valueless number or date (on which the reference
    // fails) is skipped like a keyless attribute.
    if (*kind == AttributeKind::kString || *kind == AttributeKind::kId) {
      result.is_null = true;
      parse_value = false;
    } else if (*kind != AttributeKind::kBoolean) {
      skip_element(parser, start);
      return std::nullopt;
    }
  }
  if (parse_value && !read_scalar_value(result, variant, depth == 0)) {
    skip_element(parser, start);
    return std::nullopt;
  }
  // The public iterparse importers never store a <container>, store a <list>
  // without child elements as None, and wrap any other <list> like a scalar
  // with children (see XesPublicShape).
  const bool public_shapes = variant == XesImportVariant::kIterparse ||
                             variant == XesImportVariant::kIterparseMemoryCompressed;
  if (public_shapes && list) result.xes_public_shape = XesPublicShape::kNone;
  const auto public_children_empty = [&] {
    return std::all_of(result.children.begin(), result.children.end(), [](const auto& child) {
      return child.xes_public_shape == XesPublicShape::kAbsent;
    });
  };
  if (start.self_closing) return result;
  if (kind && (variant == XesImportVariant::kChunkRegex ||
               variant == XesImportVariant::kRustXes)) {
    skip_element(parser, start);
    return result;
  }
  if (list && variant != XesImportVariant::kIterparse20 &&
      variant != XesImportVariant::kRustXes)
    result.container = AttributeContainerKind::kContainer;
  // Children outside <values> go to a dict in the public iterparse readers:
  // a repeated key keeps its first place and takes the last value.
  const auto add_child = [&](EventAttribute child, bool keyed) {
    if (public_shapes && keyed) {
      const auto existing = std::find_if(
          result.children.begin(), result.children.end(),
          [&](const auto& item) { return item.key == child.key; });
      if (existing != result.children.end()) {
        *existing = std::move(child);
        return;
      }
    }
    result.children.push_back(std::move(child));
  };

  while (true) {
    const auto token = parser.next();
    if (token.kind == detail::XmlPullParser::Kind::EndOfInput) {
      throw std::runtime_error("XES attribute element is not closed");
    }
    if (token.kind == detail::XmlPullParser::Kind::EndElement) {
      if (local_name(token.name) == element) return result;
      continue;
    }
    if (token.kind != detail::XmlPullParser::Kind::StartElement) continue;
    if (public_shapes && list) result.xes_public_shape = XesPublicShape::kWrapper;
    if (kind && local_name(token.name) == "values" &&
        (variant == XesImportVariant::kIterparse ||
         variant == XesImportVariant::kIterparseMemoryCompressed ||
         variant == XesImportVariant::kIterparse20)) {
      if (result.scalar_wrapper || !result.children.empty()) {
        skip_element(parser, token);
        continue;
      }
      result.scalar_wrapper = true;
      if (variant == XesImportVariant::kIterparse20) {
        skip_element(parser, token);
        continue;
      }
      result.scalar_children_list = true;
      if (token.self_closing) continue;
      while (true) {
        const auto child_token = parser.next();
        if (child_token.kind == detail::XmlPullParser::Kind::EndOfInput)
          throw std::runtime_error("XES scalar <values> element is not closed");
        if (child_token.kind == detail::XmlPullParser::Kind::EndElement &&
            local_name(child_token.name) == "values") break;
        if (child_token.kind == detail::XmlPullParser::Kind::StartElement)
          if (const auto child = parse_attribute_node(parser, child_token, variant, depth + 1))
            result.children.push_back(*child);
      }
      continue;
    }
    if (!kind) {
      // Wrapped and direct list entries have different result shapes across
      // the parser variations, even when their scalar contents are identical.
      if (list && local_name(token.name) == "values") {
        if (variant == XesImportVariant::kIterparse20) {
          skip_element(parser, token);
          continue;
        }
        // Public iterparse keeps <values> only while no child is stored yet.
        if (public_shapes && !public_children_empty()) {
          skip_element(parser, token);
          continue;
        }
        if (variant != XesImportVariant::kChunkRegex)
          result.container = AttributeContainerKind::kList;
        if (token.self_closing) continue;
        while (true) {
          const auto values_token = parser.next();
          if (values_token.kind == detail::XmlPullParser::Kind::EndOfInput)
            throw std::runtime_error("XES list <values> element is not closed");
          if (values_token.kind == detail::XmlPullParser::Kind::EndElement) {
            if (local_name(values_token.name) == "values") break;
            continue;
          }
          if (values_token.kind != detail::XmlPullParser::Kind::StartElement)
            continue;
          if (const auto child =
                  parse_attribute_node(parser, values_token, variant, depth + 1))
            result.children.push_back(*child);
        }
      } else if (auto child =
                     parse_attribute_node(parser, token, variant, depth + 1)) {
        add_child(std::move(*child), result.container != AttributeContainerKind::kList);
      }
    } else if (auto child =
                   parse_attribute_node(parser, token, variant, depth + 1)) {
      // Scalar attributes are normally self-closing, but the attribute
      // representation also permits recursive metadata children. Preserve
      // those children instead of discarding the whole nested subtree.
      add_child(std::move(*child), !result.scalar_children_list);
    }
  }
}

void replace_attribute(std::vector<EventAttribute>& attributes,
                       EventAttribute attribute, bool overwrite = true) {
  const auto existing = std::find_if(attributes.begin(), attributes.end(),
      [&](const auto& item) { return item.key == attribute.key; });
  if (existing == attributes.end()) attributes.push_back(std::move(attribute));
  else if (overwrite) *existing = std::move(attribute);
}
void replace_attribute(AttributeList& attributes, SharedCell attribute, bool overwrite = true) {
  const auto existing = attributes.find(attribute.read().key);
  if (existing == attributes.size()) attributes.push_back_cell(std::move(attribute));
  else if (overwrite) attributes.set_cell(existing, std::move(attribute));
}
const EventAttribute& read_attribute(const EventAttribute& attribute) { return attribute; }
const EventAttribute& read_attribute(const SharedCell& cell) { return cell.read(); }
void add_attribute(std::vector<EventAttribute>& attributes, EventAttribute attribute) {
  attributes.push_back(std::move(attribute));
}
void add_attribute(AttributeList& attributes, SharedCell attribute) {
  attributes.push_back_cell(std::move(attribute));
}
void set_attribute(std::vector<EventAttribute>& attributes, std::size_t index, EventAttribute attribute) {
  attributes[index] = std::move(attribute);
}
void set_attribute(AttributeList& attributes, std::size_t index, SharedCell attribute) {
  attributes.set_cell(index, std::move(attribute));
}

// Hands out one shared cell for the attributes an XES repeats (round ML): a
// table of the ones read last, by the hash of their key and text. A NaN keeps
// a cell of its own (two of them are two Python objects), and so does an
// attribute with children.
class RepeatedAttributes {
 public:
  SharedCell get(EventAttribute attribute) {
    const auto* number = std::get_if<double>(&attribute.typed_value);
    if (!attribute.children.empty() || attribute.is_null || (number && std::isnan(*number)))
      return SharedCell(std::move(attribute));
    if (cells_.empty()) cells_.resize(kSlots);
    const std::hash<std::string_view> hash;
    auto& slot = cells_[(hash(attribute.value) ^ (hash(attribute.key) * 31)) % kSlots];
    if (!slot || !(slot.read() == attribute)) slot = std::move(attribute);
    return slot;
  }

 private:
  static constexpr std::size_t kSlots = 16384;
  std::vector<SharedCell> cells_;
};

// Round NZ: the event attributes read last, by the text of their elements. Most
// of a log's elements are letter by letter one read before ("<string
// key="Team" value="Team 4"/>"): its cell is taken as it is, with how well its
// key fits each role. Times are kept apart, as they would push the others out.
class RepeatedLeaves {
 public:
  struct Leaf {
    std::string_view text;  // within the document being read
    SharedCell cell;
    std::array<int, 4> ranks{};  // activity, timestamp, resource, lifecycle
  };
  Leaf& of(std::string_view text) {
    if (leaves_.empty()) leaves_.resize(kSlots + kDateSlots);
    const auto hash = std::hash<std::string_view>{}(text);
    return leaves_[text.starts_with("<date") ? kSlots + hash % kDateSlots : hash % kSlots];
  }

 private:
  static constexpr std::size_t kSlots = 16384, kDateSlots = 1024;
  std::vector<Leaf> leaves_;
};

// Key lookup for the attributes of the element being read.  A small element
// is scanned linearly; once it holds many attributes a hash index takes over,
// so reading an element stays linear in its number of attributes.
class AttributeSlots {
 public:
  void clear() {
    index_.clear();
    indexed_ = 0;
  }

  template <class Attributes, class Attribute>
  void replace(Attributes& attributes, Attribute attribute, bool overwrite) {
    constexpr std::size_t kLinearLimit = 16;
    if (attributes.size() < kLinearLimit && index_.empty()) {
      replace_attribute(attributes, std::move(attribute), overwrite);
      return;
    }
    for (; indexed_ < attributes.size(); ++indexed_)
      index_.emplace(std::as_const(attributes)[indexed_].key, indexed_);
    const auto [found, inserted] = index_.emplace(read_attribute(attribute).key, attributes.size());
    if (inserted) {
      add_attribute(attributes, std::move(attribute));
      indexed_ = attributes.size();
    } else if (overwrite) {
      set_attribute(attributes, found->second, std::move(attribute));
    }
  }

 private:
  std::unordered_map<std::string, std::size_t> index_;
  std::size_t indexed_ = 0;
};

template <typename Emit>
void emit_imported_attribute(EventAttribute attribute, XesImportVariant variant,
                             const Emit& emit) {
  if (variant != XesImportVariant::kLineByLine) {
    emit(std::move(attribute));
    return;
  }
  auto children = std::move(attribute.children);
  attribute.children.clear();
  attribute.scalar_wrapper = false;
  attribute.scalar_children_list = false;
  if (attribute.container == AttributeContainerKind::kScalar)
    emit(std::move(attribute));
  for (auto& child : children)
    emit_imported_attribute(std::move(child), variant, emit);
}

int selector_match_rank(std::string_view key, std::string_view selector) {
  // The configured spelling is authoritative; its short/qualified alternate
  // is only a fallback when the authoritative key is absent.
  if (key == selector) return 2;
  if (selector == "activity" || selector == "concept:name")
    return key == "activity" || key == "concept:name" ? 1 : 0;
  if (selector == "resource" || selector == "org:resource")
    return key == "resource" || key == "org:resource" ? 1 : 0;
  if (selector == "timestamp" || selector == "time:timestamp")
    return key == "timestamp" || key == "time:timestamp" ? 1 : 0;
  if (selector == "lifecycle" || selector == "lifecycle:transition")
    return key == "lifecycle" || key == "lifecycle:transition" ? 1 : 0;
  return 0;
}

int case_selector_match_rank(std::string_view key, std::string_view selector) {
  if (key == selector) return 2;
  if (selector == "concept:name" || selector == "case_id" ||
      selector == "case:concept:name") {
    return key == "concept:name" || key == "case_id" ||
                   key == "case:concept:name"
               ? 1
               : 0;
  }
  return 0;
}

// Classifier keys are conventionally whitespace-separated, with single
// quotes around keys that contain whitespace.  Accept both quote styles and
// a backslash escape so classifier declarations survive a complete round
// trip even when a key itself contains a quote.
std::vector<std::string> tokenize_classifier_keys(std::string_view text) {
  std::vector<std::string> keys;
  std::size_t position = 0;
  while (position < text.size()) {
    while (position < text.size() &&
           std::isspace(static_cast<unsigned char>(text[position]))) {
      ++position;
    }
    if (position == text.size()) break;

    std::string key;
    const char quote = text[position] == '\'' || text[position] == '"'
                           ? text[position]
                           : '\0';
    if (quote != '\0') ++position;
    bool closed = quote == '\0';
    while (position < text.size()) {
      const char current = text[position++];
      if (current == '\\' && position < text.size()) {
        // Escapes are useful for quoted keys and harmless for an unquoted
        // key; retain the escaped character without its quoting backslash.
        key.push_back(text[position++]);
        continue;
      }
      if (quote != '\0' && current == quote) {
        closed = true;
        break;
      }
      if (quote == '\0' &&
          std::isspace(static_cast<unsigned char>(current))) {
        break;
      }
      key.push_back(current);
    }
    // An unterminated quote is kept as a best-effort token.  This mirrors the
    // permissive handling of other unknown XES metadata while never dropping
    // a classifier key from the imported document.
    (void)closed;
    keys.push_back(std::move(key));
  }
  return keys;
}

void validate_variant(XesImportVariant variant) {
  switch (variant) {
    case XesImportVariant::kIterparse:
    case XesImportVariant::kLineByLine:
    case XesImportVariant::kIterparseMemoryCompressed:
    case XesImportVariant::kIterparse20:
    case XesImportVariant::kChunkRegex:
    case XesImportVariant::kRustXes:
      return;
  }
  throw std::invalid_argument("XES import: unsupported parser variant");
}

// LINE_BY_LINE is a lexical reader. It considers one physical LF-delimited
// line at a time, takes the final tag spelling, and extracts two double-quoted
// fields by position. Normalize that flat stream for the shared projection code.
std::string line_by_line_xml(std::string_view source, std::size_t max_traces) {
  std::string result = "<log>";
  std::string trace, event;
  bool in_trace = false, in_event = false;
  std::size_t traces = 0;
  const auto escaped = [](std::string_view value) {
    std::string out;
    for (const auto ch : value) {
      if (ch == '&') out += "&amp;";
      else if (ch == '<') out += "&lt;";
      else if (ch == '>') out += "&gt;";
      else if (ch == '"') out += "&quot;";
      else out += ch;
    }
    return out;
  };
  while (!source.empty() && traces < max_traces) {
    const auto end = source.find('\n');
    const auto line = source.substr(0, end);
    source = end == std::string_view::npos ? std::string_view{} : source.substr(end + 1);
    const auto open = line.rfind('<');
    if (open == std::string_view::npos) continue;
    const auto tag_text = line.substr(open + 1);
    const auto tag = tag_text.substr(0, tag_text.find_first_of(" >\t\r"));
    std::array<std::size_t, 4> quotes{};
    std::size_t quote_count = 0;
    for (std::size_t i = 0; i < line.size(); ++i) {
      if (line[i] != '"') continue;
      if (quote_count == quotes.size()) { ++quote_count; break; }
      quotes[quote_count++] = i;
    }
    if (quote_count == 4) {
      if (!in_trace) continue;
      const auto scalar_open = line.rfind('<', quotes[0]);
      const auto scalar_text = line.substr(scalar_open + 1);
      const auto scalar_tag = scalar_text.substr(0, scalar_text.find_first_of(" >\t\r"));
      auto kind = attribute_kind_of(scalar_tag);
      const auto type = kind ? std::string(scalar_tag) : std::string("string");
      const auto key = line.substr(quotes[0] + 1, quotes[1] - quotes[0] - 1);
      const auto value = line.substr(quotes[2] + 1, quotes[3] - quotes[2] - 1);
      // Conversion errors occur while reading the line, even if the trace
      // is never closed and therefore never appended to the result.
      if (kind) (void)parse_native_value(*kind, std::string(value), XesImportVariant::kLineByLine);
      (in_event ? event : trace) += "<" + type + " key=\"" + escaped(key) +
          "\" value=\"" + escaped(value) + "\"/>";
      continue;
    }
    if (quote_count != 0) continue;
    if (in_event) {
      if (tag == "/event") {
        trace += "<event>" + event + "</event>";
        event.clear();
        in_event = false;
      }
    } else if (in_trace) {
      if (tag == "event" || tag == "event/") in_event = true;
      else if (tag == "/trace") {
        result += "<trace>" + trace + "</trace>";
        trace.clear();
        in_trace = false;
        ++traces;
      }
    } else if (tag == "trace" || tag == "trace/") in_trace = true;
  }
  return result + "</log>";
}

using TimestampOrderKey = std::pair<std::int64_t, std::int64_t>;

TimestampOrderKey required_timestamp(const Event& event) {
  if (event.timestamp.empty()) {
    throw std::runtime_error(
        "XES timestamp sorting requires a timestamp on every event");
  }
  const auto parsed = parse_timestamp(event.timestamp);
  if (!parsed) {
    throw std::runtime_error(
        "XES timestamp sorting encountered an invalid timestamp");
  }
  auto integral = event.timestamp;
  std::int64_t fraction = 0;
  if (const auto dot = integral.find('.'); dot != std::string::npos) {
    auto end = dot + 1;
    unsigned digits = 0;
    while (end < integral.size() && std::isdigit(static_cast<unsigned char>(integral[end]))) {
      if (digits++ < 9) fraction = fraction * 10 + integral[end] - '0';
      ++end;
    }
    while (digits++ < 9) fraction *= 10;
    integral.erase(dot, end - dot);
  }
  return {static_cast<std::int64_t>(*parse_timestamp(integral)), fraction};
}

void sort_log_by_timestamp(EventLog& log, bool reverse) {
  std::vector<std::pair<TimestampOrderKey, Trace>> timed_traces;
  timed_traces.reserve(log.traces.size());
  for (auto& trace : log.traces) {
    if (trace.events.empty()) continue;
    std::vector<std::pair<TimestampOrderKey, Event>> timed_events;
    timed_events.reserve(trace.events.size());
    for (auto& event : trace.events) {
      const auto timestamp = required_timestamp(event);
      timed_events.emplace_back(timestamp, std::move(event));
    }
    std::stable_sort(timed_events.begin(), timed_events.end(),
                     [reverse](const auto& lhs, const auto& rhs) {
                       return reverse ? lhs.first > rhs.first
                                      : lhs.first < rhs.first;
                     });
    trace.events.clear();
    trace.events.reserve(timed_events.size());
    for (auto& entry : timed_events)
      trace.events.push_back(std::move(entry.second));
    timed_traces.emplace_back(timed_events.front().first, std::move(trace));
  }
  std::stable_sort(timed_traces.begin(), timed_traces.end(),
                   [reverse](const auto& lhs, const auto& rhs) {
                     return reverse ? lhs.first > rhs.first
                                    : lhs.first < rhs.first;
                   });
  log.traces.clear();
  log.traces.reserve(timed_traces.size());
  for (auto& entry : timed_traces)
    log.traces.push_back(std::move(entry.second));
}

}  // namespace

XesImportVariant parse_xes_import_variant(std::string_view value) {
  std::string normalized(value);
  std::transform(normalized.begin(), normalized.end(), normalized.begin(),
                 [](unsigned char c) {
                   return static_cast<char>(std::tolower(c));
                 });
  if (normalized == "iterparse" || normalized == "lxml")
    return XesImportVariant::kIterparse;
  if (normalized == "line_by_line" || normalized == "nonstandard")
    return XesImportVariant::kLineByLine;
  if (normalized == "iterparse_mem_compressed")
    return XesImportVariant::kIterparseMemoryCompressed;
  if (normalized == "iterparse_20") return XesImportVariant::kIterparse20;
  if (normalized == "chunk_regex") return XesImportVariant::kChunkRegex;
  if (normalized == "rustxes" || normalized == "r4pm")
    return XesImportVariant::kRustXes;
  throw std::invalid_argument(
      "XES import variant must be iterparse, line_by_line, "
      "iterparse_mem_compressed, iterparse_20, chunk_regex, or rustxes");
}

std::string_view xes_import_variant_name(XesImportVariant variant) {
  switch (variant) {
    case XesImportVariant::kIterparse: return "iterparse";
    case XesImportVariant::kLineByLine: return "line_by_line";
    case XesImportVariant::kIterparseMemoryCompressed:
      return "iterparse_mem_compressed";
    case XesImportVariant::kIterparse20: return "iterparse_20";
    case XesImportVariant::kChunkRegex: return "chunk_regex";
    case XesImportVariant::kRustXes: return "rustxes";
  }
  throw std::invalid_argument("XES import: unsupported parser variant");
}

// Round LM-C6: removes the events without a readable time from a log in
// which some event has one, and records how many had none and how many had
// text that is not a date (csv_untimed_rows_record); a trace left without
// events goes with them. A log without any time is left as it is.
static void leave_out_untimed_events(EventLog& log, const std::unordered_set<std::size_t>& unreadable,
                                     const std::string& example) {
  const auto timed = [](const Event& event) { return event.timestamp_state == FirstClassAttributeState::kPresent; };
  bool any_timed = false, any_untimed = false;
  for (const auto& trace : log.traces)
    for (const auto& event : trace.events) (timed(event) ? any_timed : any_untimed) = true;
  if (!any_timed || !any_untimed) return;
  std::size_t missing = 0, unreadable_count = 0;
  std::string example_case;
  std::vector<bool> emptied(log.traces.size(), false);
  for (std::size_t index = 0; index < log.traces.size(); ++index) {
    auto& trace = log.traces[index];
    const auto before = trace.events.size();
    std::erase_if(trace.events.vec(), [&](const Event& event) {
      if (timed(event)) return false;
      if (unreadable.contains(event.input_order)) {
        if (unreadable_count++ == 0) example_case = trace.case_id;
      } else {
        if (missing++ == 0 && unreadable.empty()) example_case = trace.case_id;
      }
      return true;
    });
    emptied[index] = before && trace.events.empty();
  }
  std::size_t kept = 0;
  for (std::size_t index = 0; index < log.traces.size(); ++index)
    if (!emptied[index]) {
      if (kept != index) log.traces[kept] = std::move(log.traces[index]);
      ++kept;
    }
  log.traces.resize(kept);
  if (auto* record = csv_untimed_rows_record()) {
    record->events = true;
    record->missing += missing;
    record->unreadable += unreadable_count;
    if (record->example.empty() && unreadable_count) record->example = example;
    if (record->example_case.empty()) record->example_case = example_case;
  }
}

namespace {

constexpr const char* kXesImportCancelled = "XES import was cancelled";

// One XES document read by the strict or lenient XML readers: the log as
// read (before untimed events are left out, globals snapshotted or traces
// sorted) and what import_xes_impl finishes it with.
struct XesDocumentParse {
  EventLog log;
  bool saw_timestamp = false;
  // Events (by input order) whose time was unreadable, and the first such text.
  std::unordered_set<std::size_t> unreadable_events;
  std::string unreadable_example;
  // Events read (each event's input_order is its position among them).
  std::size_t events_read = 0;
  // Start elements directly under <log> other than <trace>, and whether the
  // document ended inside a trace (parse_xes_in_parts checks both).
  std::size_t log_level_elements = 0;
  bool ended_in_trace = false;
};

}  // namespace

static XesDocumentParse parse_xes_document(std::string_view xml, const XesImportOptions& options,
                                           bool drop_untimed, bool strict_xml) {
  const KeepDateOffsetsScope keep_offsets(options.keep_offsets);
  std::vector<std::pair<std::string, std::string>> unreadable_dates;
  struct UnreadableDatesScope {
    std::vector<std::pair<std::string, std::string>>* saved = g_unreadable_dates;
    explicit UnreadableDatesScope(std::vector<std::pair<std::string, std::string>>* dates) { g_unreadable_dates = dates; }
    ~UnreadableDatesScope() { g_unreadable_dates = saved; }
    UnreadableDatesScope(const UnreadableDatesScope&) = delete;
    UnreadableDatesScope& operator=(const UnreadableDatesScope&) = delete;
  } unreadable_dates_scope(drop_untimed ? &unreadable_dates : g_unreadable_dates);
  XesDocumentParse parsed;
  auto& unreadable_events = parsed.unreadable_events;
  auto& unreadable_example = parsed.unreadable_example;
  auto& saw_timestamp = parsed.saw_timestamp;
  std::unordered_set<std::string> attributes_to_read(
      options.attributes_to_read.begin(), options.attributes_to_read.end());
  detail::XmlPullParser parser(xml, false, false,
                               strict_xml ? detail::XmlStrictness::kStrict
                                          : detail::XmlStrictness::kLenient);
  auto& log = parsed.log;
  bool saw_root = false;
  AttributeSlots event_slots;
  RepeatedAttributes repeated;
  AttributeSlots trace_slots;
  AttributeSlots log_slots;
  const bool record_positions = options.variant != XesImportVariant::kRustXes;
  std::vector<std::string> stack;

  Trace current_trace;
  bool in_trace = false;
  std::size_t case_match_rank = 0;
  LogGlobal* active_global = nullptr;

  Event current_event;
  bool in_event = false;
  int activity_match_rank = 0;
  int timestamp_match_rank = 0;
  int resource_match_rank = 0;
  int lifecycle_match_rank = 0;

  std::size_t input_order = 0;
  // Strict readers: an <event> outside any trace was seen (see below).
  bool orphan_event_open = false;

  // Removes the selected cell from the generic attributes and returns the
  // index it had, or kUnknownSourcePosition when nothing was removed.
  const auto erase_selected = [](auto& attributes, std::string_view key) -> std::uint32_t {
    if (key.empty()) return Event::kUnknownSourcePosition;
    const auto& read = std::as_const(attributes);
    const auto found = std::find_if(
        read.begin(), read.end(),
        [&](const auto& attribute) { return attribute.key == key; });
    if (found == read.end() || !found->children.empty() || found->scalar_wrapper)
      return Event::kUnknownSourcePosition;
    const auto index = static_cast<std::uint32_t>(found - read.begin());
    attributes.erase(found);
    return index;
  };

  // How well a key fits each role of an event.
  const auto ranks_of = [&](std::string_view key) {
    return std::array<int, 4>{selector_match_rank(key, options.activity_attribute),
                              selector_match_rank(key, options.timestamp_attribute),
                              selector_match_rank(key, options.resource_attribute),
                              selector_match_rank(key, options.lifecycle_attribute)};
  };
  const auto apply_event_cell = [&](SharedCell cell, const std::array<int, 4>& ranks) {
    const auto& attribute = cell.read();
    const auto key = std::string_view(attribute.key);
    const auto set_first_class = [&](int rank, int& current_rank,
                                     std::string& target,
                                     FirstClassAttributeState& state,
                                     CompactString& source_key,
                                     auto& metadata) {
      if (rank == 0 || rank < current_rank ||
          (rank == current_rank && options.variant == XesImportVariant::kRustXes)) return;
      current_rank = rank;
      target = attribute.value;
      state = attribute.is_null ? FirstClassAttributeState::kNull
                                : FirstClassAttributeState::kPresent;
      source_key = attribute.key;
      metadata = cell;
    };
    const auto [activity_rank, timestamp_rank, resource_rank, lifecycle_rank] = ranks;
    const bool scalar = attribute.container == AttributeContainerKind::kScalar;
    if (scalar) {
      set_first_class(activity_rank, activity_match_rank,
                      current_event.activity, current_event.activity_state,
                      current_event.activity_source_key,
                      current_event.activity_attribute);
      set_first_class(timestamp_rank, timestamp_match_rank,
                      current_event.timestamp, current_event.timestamp_state,
                      current_event.timestamp_source_key,
                      current_event.timestamp_attribute);
      set_first_class(resource_rank, resource_match_rank,
                      current_event.resource, current_event.resource_state,
                      current_event.resource_source_key,
                      current_event.resource_attribute);
      set_first_class(lifecycle_rank, lifecycle_match_rank,
                      current_event.lifecycle, current_event.lifecycle_state,
                      current_event.lifecycle_source_key,
                      current_event.lifecycle_attribute);
      if (timestamp_rank != 0) saw_timestamp = true;
    } else if (options.variant != XesImportVariant::kRustXes) {
      // A later list under a selected key replaces that cell, as the
      // reference dict keeps the last value: the selection is dropped and
      // the list stays an ordinary attribute.
      const auto drop_selection = [&](int& current_rank, std::string& target,
                                      FirstClassAttributeState& state,
                                      CompactString& source_key,
                                      auto& metadata) {
        if (source_key != key) return;
        current_rank = 0;
        target.clear();
        state = FirstClassAttributeState::kMissing;
        source_key.clear();
        metadata.reset();
      };
      drop_selection(activity_match_rank, current_event.activity, current_event.activity_state,
                     current_event.activity_source_key, current_event.activity_attribute);
      drop_selection(timestamp_match_rank, current_event.timestamp, current_event.timestamp_state,
                     current_event.timestamp_source_key, current_event.timestamp_attribute);
      drop_selection(resource_match_rank, current_event.resource, current_event.resource_state,
                     current_event.resource_source_key, current_event.resource_attribute);
      drop_selection(lifecycle_match_rank, current_event.lifecycle, current_event.lifecycle_state,
                     current_event.lifecycle_source_key, current_event.lifecycle_attribute);
    }
    // Keep aliases and conflicting canonical keys.  The selected key is
    // removed once the complete event has been read, after selector ranking is
    // known.
    if (attributes_to_read.empty() || attributes_to_read.contains(attribute.key) ||
        activity_rank != 0 || timestamp_rank != 0 || resource_rank != 0 ||
        lifecycle_rank != 0) {
      event_slots.replace(current_event.attributes, std::move(cell),
                          options.variant != XesImportVariant::kRustXes);
    }
  };
  const auto apply_event_attribute = [&](EventAttribute read) {
    const auto ranks = ranks_of(read.key);
    apply_event_cell(options.share_cells ? repeated.get(std::move(read)) : SharedCell(std::move(read)), ranks);
  };
  // Whether the events that repeat an attribute may hold one cell of it: not
  // for a NaN (two of them are two Python objects), nor for what is no plain value.
  const auto one_cell = [](const EventAttribute& attribute) {
    const auto* number = std::get_if<double>(&attribute.typed_value);
    return attribute.container == AttributeContainerKind::kScalar && attribute.children.empty() &&
           !attribute.is_null && !attribute.scalar_wrapper && !(number && std::isnan(*number));
  };
  const auto apply_trace_attribute = [&](EventAttribute emitted) {
    const auto rank = emitted.container == AttributeContainerKind::kScalar
        ? case_selector_match_rank(emitted.key, options.case_attribute) : 0;
    if (rank != 0 && (rank > static_cast<int>(case_match_rank) ||
        (rank == static_cast<int>(case_match_rank) &&
         options.variant != XesImportVariant::kRustXes))) {
      case_match_rank = static_cast<std::size_t>(rank);
      current_trace.case_id = emitted.value;
      current_trace.case_id_state = emitted.is_null ? FirstClassAttributeState::kNull
                                                    : FirstClassAttributeState::kPresent;
      current_trace.case_id_source_key = emitted.key;
      current_trace.case_id_attribute = emitted;
    }
    if (attributes_to_read.empty() || attributes_to_read.contains(emitted.key) || rank != 0)
      trace_slots.replace(current_trace.attributes, std::move(emitted),
                          options.variant != XesImportVariant::kRustXes);
  };

  const auto finish_event = [&]() {
    // Erase in descending source order so each recorded index refers to the
    // complete attribute list.
    const CompactString* keys[4] = {&current_event.activity_source_key,
                                  &current_event.timestamp_source_key,
                                  &current_event.resource_source_key,
                                  &current_event.lifecycle_source_key};
    std::array<std::pair<std::size_t, int>, 4> order{};
    std::size_t selected = 0;
    for (int role = 0; role < 4; ++role) {
      const auto& key = *keys[role];
      if (key.empty()) continue;
      const auto found = current_event.attributes.find(key);
      if (found != current_event.attributes.size()) order[selected++] = {found, role};
    }
    std::sort(order.begin(), order.begin() + static_cast<std::ptrdiff_t>(selected),
              [](const auto& left, const auto& right) { return left.first > right.first; });
    for (std::size_t index = 0; index < selected; ++index) {
      const auto role = order[index].second;
      const auto position = erase_selected(current_event.attributes, *keys[role]);
      if (record_positions) current_event.first_class_source_positions[role] = position;
    }
    event_slots.clear();
    if (drop_untimed) {
      if (current_event.timestamp_state != FirstClassAttributeState::kPresent) {
        // An empty date is a missing time; any other text that is no date is unreadable.
        const auto found = std::find_if(unreadable_dates.begin(), unreadable_dates.end(), [&](const auto& date) {
          return selector_match_rank(date.first, options.timestamp_attribute) != 0 &&
                 date.second.find_first_not_of(" \t\r\n") != std::string::npos;
        });
        if (found != unreadable_dates.end()) {
          unreadable_events.insert(input_order);
          if (unreadable_example.empty()) unreadable_example = found->second;
        }
      }
      unreadable_dates.clear();
    }
    current_event.input_order = input_order++;
    // The selected cells were moved out above; drop the spare capacity the
    // attribute list grew while reading (round KJ: on a 97 MB log about a
    // third of the server's memory was unused vector capacity).
    current_event.attributes.shrink_to_fit();
    current_trace.events.push_back(std::move(current_event));
    current_event = Event{};
    in_event = false;
    activity_match_rank = 0;
    timestamp_match_rank = 0;
    resource_match_rank = 0;
    lifecycle_match_rank = 0;
  };

  const auto finish_trace = [&]() {
    const auto case_position =
        erase_selected(current_trace.attributes, current_trace.case_id_source_key);
    if (record_positions) current_trace.case_id_source_position = case_position;
    trace_slots.clear();
    for (auto& event : current_trace.events) {
      event.case_id = current_trace.case_id;
      event.case_id_state = current_trace.case_id_state;
      event.case_id_source_key = current_trace.case_id_source_key;
    }
    current_trace.events.shrink_to_fit();
    current_trace.attributes.shrink_to_fit();
    log.traces.push_back(std::move(current_trace));
    current_trace = Trace{};
    case_match_rank = 0;
    in_trace = false;
  };

  // The parse polls the cancel hook every few thousand XML tokens.
  CancellationCheck poll(options.cancelled, kXesImportCancelled, 4096);
  // Round NZ: the elements that say one thing of an event or a case are read
  // at once, and those of an event read before are taken as they were; only
  // where cells are shared, for the readers that keep to well-formed XML.
  const bool by_leaves = strict_xml && options.share_cells;
  RepeatedLeaves leaves;
  while (true) {
    poll();
    std::string_view leaf;
    if (by_leaves && in_trace && !stack.empty() && stack.back() == (in_event ? "event" : "trace"))
      leaf = parser.next_leaf();
    if (!leaf.empty()) {
      auto* known = in_event ? &leaves.of(leaf) : nullptr;
      if (known && known->text == leaf) {
        parser.pass(leaf);
        apply_event_cell(known->cell, known->ranks);
        continue;
      }
      if (auto attribute = usual_leaf(leaf)) {
        parser.pass(leaf);
        if (!read_scalar_value(*attribute, options.variant, true)) continue;
        if (!known) {
          apply_trace_attribute(std::move(*attribute));
          continue;
        }
        const auto ranks = ranks_of(attribute->key);
        const bool shared = one_cell(*attribute);
        SharedCell cell(std::move(*attribute));
        if (shared) *known = {leaf, cell, ranks};
        apply_event_cell(std::move(cell), ranks);
        continue;
      }
    }
    auto token = parser.next();
    if (token.kind == detail::XmlPullParser::Kind::EndOfInput) {
      break;
    }

    if (token.kind == detail::XmlPullParser::Kind::StartElement) {
      const std::string parent =
           stack.empty() ? std::string{} : std::string(local_name(stack.back()));
      const std::string element = std::string(local_name(token.name));
      if (parent == "log" && element != "trace") ++parsed.log_level_elements;
      bool consumed_by_parser = false;
      if (!saw_root) {
        saw_root = true;
        if (strict_xml && element != "log")
          throw std::runtime_error("XES document root is <" + token.name +
                                   ">, not <log>");
      }
      if (strict_xml) {
        // The iterparse readers track one open trace and one open event: a
        // <trace> while a trace is open raises, and so does an <event> while
        // an event is open. An <event> outside a trace is never closed (its
        // end only closes events of a trace), so any later <event> raises.
        if (element == "trace" && in_trace)
          throw std::runtime_error("file contains <trace> in another <trace> tag");
        if (element == "event") {
          if (in_event || orphan_event_open)
            throw std::runtime_error("file contains <event> in another <event> tag");
          if (!in_trace) orphan_event_open = true;
        }
      }

      if (element == "trace" && parent == "log") {
        if (log.traces.size() >= options.max_traces) break;
        if (options.variant == XesImportVariant::kRustXes && token.self_closing && log.traces.empty())
          throw std::invalid_argument("RUSTXES: Failed to parse XES: MissingLastTrace");
        if (in_trace) {
          throw std::runtime_error("file contains <trace> in another <trace> tag");
        }
        in_trace = true;
      } else if (element == "event" && in_trace && parent == "trace") {
        if (options.variant == XesImportVariant::kRustXes && token.self_closing)
          throw std::invalid_argument("RUSTXES: Empty event not handled?!");
        in_event = true;
        unreadable_dates.clear();
      } else if (!in_trace && parent == "log" && element == "extension") {
        // Keep declarations in document order.  Missing optional values are
        // represented as empty strings so a permissive read does not discard
        // a declaration from an otherwise usable log.
        LogExtension extension;
        const auto* name = detail::attribute(token.attributes, "name");
        const auto* prefix = detail::attribute(token.attributes, "prefix");
        const auto* uri = detail::attribute(token.attributes, "uri");
        if (name) extension.name = *name;
        if (prefix) extension.prefix = *prefix;
        if (uri) extension.uri = *uri;
        if (!strict_xml) {
          log.metadata.extensions.push_back(std::move(extension));
        } else if (name && prefix && uri) {
          // The iterparse readers key extensions by name (a repeated name
          // replaces the earlier declaration in its place) and skip one that
          // lacks a name, prefix or URI.
          auto& extensions = log.metadata.extensions;
          const auto found = std::find_if(extensions.begin(), extensions.end(),
              [&](const auto& stored) { return stored.name == extension.name; });
          if (found == extensions.end()) extensions.push_back(std::move(extension));
          else *found = std::move(extension);
        }
      } else if (!in_trace && parent == "log" && element == "classifier") {
        LogClassifier classifier;
        if (const auto* value = detail::attribute(token.attributes, "name"))
          classifier.name = *value;
        const auto* keys = detail::attribute(token.attributes, "keys");
        if (keys) classifier.keys = tokenize_classifier_keys(*keys);
        if (!strict_xml) {
          log.metadata.classifiers.push_back(std::move(classifier));
        } else if (keys) {
          // Keyed by name like extensions; a classifier without keys is
          // skipped.
          auto& classifiers = log.metadata.classifiers;
          const auto found = std::find_if(classifiers.begin(), classifiers.end(),
              [&](const auto& stored) { return stored.name == classifier.name; });
          if (found == classifiers.end()) classifiers.push_back(std::move(classifier));
          else *found = std::move(classifier);
        }
      } else if (!in_trace && parent == "log" && element == "global") {
        LogGlobal global;
        if (const auto* scope = detail::attribute(token.attributes, "scope"))
          global.scope = *scope;
        auto& globals = log.metadata.globals;
        const auto repeated = strict_xml && !global.scope.empty()
            ? std::find_if(globals.begin(), globals.end(),
                           [&](const auto& stored) { return stored.scope == global.scope; })
            : globals.end();
        if (repeated != globals.end()) {
          // The iterparse readers keep the last declaration of a scope (in
          // the place of the first).
          repeated->attributes.clear();
          if (global.scope == "trace") log.metadata.trace_globals.clear();
          if (global.scope == "event") log.metadata.event_globals.clear();
          active_global = &*repeated;
        } else {
          globals.push_back(std::move(global));
          active_global = &globals.back();
        }
      } else if (active_global && parent == "global") {
        consumed_by_parser = true;
        if (const auto attribute = parse_attribute_node(parser, token, options.variant)) {
          if (attributes_to_read.empty() ||
              attributes_to_read.contains(attribute->key)) {
            active_global->attributes.push_back(*attribute);
            if (active_global->scope == "trace")
              log.metadata.trace_globals.push_back(*attribute);
            if (active_global->scope == "event")
              log.metadata.event_globals.push_back(*attribute);
          }
        }
      } else if (in_event && parent == "event") {
        consumed_by_parser = true;
        if (auto attribute = parse_attribute_node(parser, token, options.variant)) {
          if (!leaf.empty() && parser.read_just(leaf) && one_cell(*attribute)) {
            const auto ranks = ranks_of(attribute->key);
            auto& known = leaves.of(leaf);
            known = {leaf, repeated.get(std::move(*attribute)), ranks};
            apply_event_cell(known.cell, ranks);
          } else {
            emit_imported_attribute(std::move(*attribute), options.variant, apply_event_attribute);
          }
        }
      } else if (in_trace && !in_event && parent == "trace") {
        consumed_by_parser = true;
        if (auto attribute = parse_attribute_node(parser, token, options.variant))
          emit_imported_attribute(std::move(*attribute), options.variant, apply_trace_attribute);
      } else if (!in_trace && parent == "log") {
        consumed_by_parser = true;
        if (const auto attribute = parse_attribute_node(parser, token, options.variant))
          emit_imported_attribute(*attribute, options.variant, [&](EventAttribute emitted) {
            if (attributes_to_read.empty() || attributes_to_read.contains(emitted.key))
              log_slots.replace(log.attributes, std::move(emitted),
                                options.variant != XesImportVariant::kRustXes);
          });
      }

      if (token.self_closing) {
        // A self-closing trace/event still opens and closes here.
        if (element == "event" && in_event && parent == "trace") {
          finish_event();
        } else if (element == "trace" && in_trace && parent == "log") {
          finish_trace();
        } else if (element == "global") {
          active_global = nullptr;
        }
      } else if (!consumed_by_parser) {
        stack.push_back(token.name);
      }
      continue;
    }

    // EndElement: unwind the stack to the matching open element. Tolerates
    // minor mismatches by popping until the name is found.
    while (!stack.empty() && local_name(stack.back()) != local_name(token.name)) {
      stack.pop_back();
    }
    if (!stack.empty()) {
      stack.pop_back();
    }
    const auto element = local_name(token.name);
    if (element == "global") {
      active_global = nullptr;
    }
    if (element == "event" && in_event) {
      finish_event();
    } else if (element == "trace" && in_trace) {
      finish_trace();
    }
  }
  parsed.events_read = input_order;
  parsed.ended_in_trace = in_trace;
  return parsed;
}

namespace {

// Whether a "<trace" start tag begins at `at` (its name followed by a
// blank, '>' or '/').
bool trace_tag_at(std::string_view xml, std::size_t at) {
  if (xml.substr(at, 6) != "<trace" || at + 6 >= xml.size()) return false;
  const char c = xml[at + 6];
  return c == '>' || c == '/' || c == ' ' || c == '\t' || c == '\r' || c == '\n';
}

// The position of the next "<trace" start tag at or after `from`, or npos.
std::size_t next_trace_tag(std::string_view xml, std::size_t from) {
  for (auto at = xml.find("<trace", from); at != std::string_view::npos; at = xml.find("<trace", at + 1))
    if (trace_tag_at(xml, at)) return at;
  return std::string_view::npos;
}

// Where the first trace starts: the first "<trace" tag outside the comments
// and processing instructions before it; npos when there is none, or when
// a CDATA section or declaration comes first.
std::size_t first_trace_tag(std::string_view xml) {
  std::size_t at = 0;
  while (true) {
    const auto open = xml.find('<', at);
    if (open == std::string_view::npos) return open;
    const auto rest = xml.substr(open);
    if (rest.starts_with("<!--")) {
      const auto close = xml.find("-->", open + 4);
      if (close == std::string_view::npos) return close;
      at = close + 3;
    } else if (rest.starts_with("<?")) {
      const auto close = xml.find("?>", open + 2);
      if (close == std::string_view::npos) return close;
      at = close + 2;
    } else if (rest.starts_with("<!")) {
      return std::string_view::npos;
    } else if (trace_tag_at(xml, open)) {
      return open;
    } else {
      at = open + 1;
    }
  }
}

// Whether a comment, CDATA section, declaration or processing instruction
// starts anywhere in `text`, looked for on up to four threads (round MN).
bool holds_declaration(std::string_view text) {
  std::atomic<bool> found{false};
  detail::in_parallel_parts(text.size(), std::size_t{4} << 20, [&](std::size_t begin, std::size_t end) {
    constexpr std::size_t kStep = std::size_t{1} << 20;
    for (; begin < end && !found.load(std::memory_order_relaxed); begin += kStep) {
      // One byte past the step: a '<' at its end is followed there.
      const auto step = text.substr(begin, std::min(kStep, end - begin) + 1);
      for (auto at = step.find('<'); at != std::string_view::npos && at + 1 < step.size(); at = step.find('<', at + 1))
        if (step[at + 1] == '!' || step[at + 1] == '?') {
          found = true;
          return;
        }
    }
  });
  return found;
}

// Everything left in the stream, a block at a time (byte by byte the 183 MB
// of a group of Road Traffic Fines took half a second, round MN).
std::string stream_bytes(std::istream& input) {
  std::string bytes;
  auto* buffer = input.rdbuf();
  if (!buffer) return bytes;
  std::vector<char> block(std::size_t{1} << 16);
  while (true) {
    const auto read = buffer->sgetn(block.data(), static_cast<std::streamsize>(block.size()));
    if (read <= 0) return bytes;
    bytes.append(block.data(), static_cast<std::size_t>(read));
  }
}

// The end (one past its '>') of the first start tag before `limit` that is
// not a comment or processing instruction: the root element's, with any
// '>' inside its quoted attribute values skipped. npos when there is none.
std::size_t root_tag_end(std::string_view xml, std::size_t limit) {
  std::size_t at = 0;
  while (true) {
    const auto open = xml.find('<', at);
    if (open == std::string_view::npos || open >= limit) return std::string_view::npos;
    const auto rest = xml.substr(open);
    if (rest.starts_with("<!--")) {
      const auto close = xml.find("-->", open + 4);
      if (close == std::string_view::npos) return close;
      at = close + 3;
    } else if (rest.starts_with("<?")) {
      const auto close = xml.find("?>", open + 2);
      if (close == std::string_view::npos) return close;
      at = close + 2;
    } else if (rest.starts_with("<!")) {
      return std::string_view::npos;
    } else {
      char quote = 0;
      for (std::size_t i = open + 1; i < limit; ++i) {
        const char c = xml[i];
        if (quote) {
          if (c == quote) quote = 0;
        } else if (c == '"' || c == '\'') {
          quote = c;
        } else if (c == '>') {
          return xml[i - 1] == '/' ? std::string_view::npos : i + 1;
        }
      }
      return std::string_view::npos;
    }
  }
}

}  // namespace

// Round MA: a large XES document read on up to four threads (BPIC 2017's
// applications, 121 MB: 3.4 s on one). The traces are split into parts at
// trace start tags; each part is read as a document of its own (the text up
// to and with the root's start tag, the part's traces, "</log>"; the last
// part reads the whole text before its traces and after them) and the
// parts' traces joined in order, each event's input order counted on from
// the parts before. The log's own attributes, extensions, classifiers and
// globals are the last part's, which holds the whole text around the traces
// (BPIC 2013 incidents' 1.9 MB of them read once). Only for the strict readers
// with no trace limit, and only when the text after the first trace holds no
// comment, CDATA section or processing instruction (where "<trace" could be
// text). nullopt when it does not apply or a part does not read as it would
// within the whole document (an error, a part ending inside a trace, an
// element between traces outside the last part): the caller then reads the
// document as one, with the errors it gives.
namespace {
std::atomic<std::size_t> g_xes_part_minimum{detail::XesPartSizes{}.minimum};
std::atomic<std::size_t> g_xes_part_bytes{detail::XesPartSizes{}.part};
}  // namespace

detail::XesPartSizes detail::xes_part_sizes() { return {g_xes_part_minimum.load(), g_xes_part_bytes.load()}; }
void detail::set_xes_part_sizes(XesPartSizes sizes) {
  g_xes_part_minimum = sizes.minimum;
  g_xes_part_bytes = std::max<std::size_t>(1, sizes.part);
}

static std::optional<XesDocumentParse> parse_xes_in_parts(std::string_view xml, const XesImportOptions& options,
                                                          bool drop_untimed, bool strict_xml) {
  const std::size_t minimum_bytes = g_xes_part_minimum.load();
  const std::size_t part_bytes = g_xes_part_bytes.load();
  if (!strict_xml || xml.size() < minimum_bytes || options.max_traces != std::numeric_limits<std::size_t>::max())
    return std::nullopt;
  const std::size_t hardware = std::max(1U, std::thread::hardware_concurrency());
  const std::size_t threads = std::min<std::size_t>(4, hardware);
  if (threads < 2) return std::nullopt;
  const auto first = first_trace_tag(xml);
  if (first == std::string_view::npos) return std::nullopt;
  const auto body = xml.substr(first);
  if (holds_declaration(body)) return std::nullopt;
  // Part starts: the first trace tag at or after each part_bytes step.
  std::vector<std::size_t> starts{first};
  for (std::size_t target = first + part_bytes; target < xml.size(); target += part_bytes) {
    const auto at = next_trace_tag(xml, std::max(target, starts.back() + 1));
    if (at == std::string_view::npos) break;
    if (at > starts.back()) starts.push_back(at);
    target = std::max(target, at);
  }
  if (starts.size() < 2) return std::nullopt;
  const auto root_end = root_tag_end(xml, first);
  if (root_end == std::string_view::npos) return std::nullopt;
  const auto head = xml.substr(0, first);
  const auto root = xml.substr(0, root_end);
  const std::size_t parts = starts.size();
  std::vector<std::optional<XesDocumentParse>> read(parts);
  std::atomic<bool> stop{false};
  std::atomic<std::size_t> next_part{0};
  std::mutex done_mutex;
  std::condition_variable done_signal;
  std::size_t finished = 0;
  auto part_options = options;
  // The caller's hook may be a system call on its connection: only this
  // thread polls it, and the parts stop on its word.
  part_options.cancelled = [&stop] { return stop.load(std::memory_order_relaxed); };
  const auto worker = [&] {
    while (true) {
      const auto part = next_part.fetch_add(1);
      if (part >= parts) break;
      if (!stop.load()) {
        try {
          const bool last = part + 1 == parts;
          std::string document(last ? head : root);
          const auto end = last ? xml.size() : starts[part + 1];
          document.append(xml.substr(starts[part], end - starts[part]));
          if (!last) document += "</log>";
          read[part] = parse_xes_document(document, part_options, drop_untimed, strict_xml);
        } catch (...) {
          // Read as one document instead, for its own answer or error.
          stop = true;
        }
      }
      {
        const std::lock_guard<std::mutex> lock(done_mutex);
        ++finished;
      }
      done_signal.notify_one();
    }
  };
  // Asked once before the parts start, so a short read still polls it.
  throw_if_cancelled(options.cancelled, kXesImportCancelled);
  std::vector<std::thread> workers;
  workers.reserve(threads);
  for (std::size_t t = 0; t < threads; ++t) workers.emplace_back(worker);
  {
    std::unique_lock<std::mutex> lock(done_mutex);
    while (finished < parts) {
      done_signal.wait_for(lock, std::chrono::milliseconds(50));
      if (!stop && options.cancelled) {
        lock.unlock();
        const bool cancelled = options.cancelled();
        lock.lock();
        if (cancelled) {
          stop = true;
          break;
        }
      }
    }
  }
  for (auto& thread : workers) thread.join();
  throw_if_cancelled(options.cancelled, kXesImportCancelled);
  if (stop) return std::nullopt;
  for (std::size_t part = 0; part < parts; ++part) {
    if (!read[part] || read[part]->ended_in_trace) return std::nullopt;
    // Anything but traces directly under <log> between them is read where
    // the whole document reads it only in the last part.
    if (part + 1 < parts && read[part]->log_level_elements != 0) return std::nullopt;
  }
  XesDocumentParse joined;
  std::size_t traces = 0;
  for (const auto& part : read) traces += part->log.traces.size();
  joined.log.traces.reserve(traces);
  std::size_t offset = 0;
  for (std::size_t part = 0; part < parts; ++part) {
    auto& parsed = *read[part];
    for (auto& trace : parsed.log.traces) {
      for (auto& event : trace.events) event.input_order += offset;
      joined.log.traces.push_back(std::move(trace));
    }
    for (const auto event : parsed.unreadable_events) joined.unreadable_events.insert(event + offset);
    if (joined.unreadable_example.empty()) joined.unreadable_example = std::move(parsed.unreadable_example);
    joined.saw_timestamp = joined.saw_timestamp || parsed.saw_timestamp;
    offset += parsed.events_read;
    parsed.log.traces.clear();
    parsed.log.traces.shrink_to_fit();
  }
  auto& last = *read.back();
  joined.log.attributes = std::move(last.log.attributes);
  joined.log.metadata = std::move(last.log.metadata);
  joined.events_read = offset;
  joined.log_level_elements = last.log_level_elements;
  return joined;
}

static EventLog import_xes_impl(
    std::istream& input,
    const XesImportOptions& options, XesImportResult* raw_result = nullptr) {
  validate_variant(options.variant);
  const KeepDateOffsetsScope keep_offsets(options.keep_offsets);
  // Round LM-C6: the app's open leaves out an event whose time is missing or
  // cannot be read ("unknown", "31.02.2024") when the rest of the log has
  // times, as it leaves out such CSV rows, and names them; pm4py keeps the
  // event without a time, and the timing views then fail ("the timestamp
  // column should not contain any empty value"). Only the iterparse readers,
  // which drop an unreadable date (the others refuse the file).
  const bool drop_untimed = csv_drop_unreadable_times() &&
      (options.variant == XesImportVariant::kIterparse ||
       options.variant == XesImportVariant::kIterparseMemoryCompressed ||
       options.variant == XesImportVariant::kIterparse20);
  const auto apply_extension_override = [&](EventLog& output) {
    if (!options.conversion_extensions) return;
    output.metadata.extensions.clear();
    std::unordered_map<std::string, std::size_t> indices;
    for (const auto& extension : *options.conversion_extensions) {
      const auto [at, inserted] = indices.emplace(extension.name, output.metadata.extensions.size());
      if (inserted) output.metadata.extensions.push_back(extension);
      else output.metadata.extensions[at->second] = extension;
    }
  };
  if (options.variant != XesImportVariant::RUSTXES &&
      (options.case_attribute.empty() || options.activity_attribute.empty() ||
      options.timestamp_attribute.empty() || options.resource_attribute.empty() ||
      options.lifecycle_attribute.empty())) {
    throw std::invalid_argument("XES import selectors must not be empty");
  }
  std::string owned_text;
  if (!options.input_text) owned_text = stream_bytes(input);
  std::string_view xml = options.input_text ? std::string_view(*options.input_text) : std::string_view(owned_text);
  // The bound is xes_max_decompressed_bytes (minera_export
  // --xes-max-decompressed-bytes); a minera_server request may raise it up to
  // the server's --max-xes-decompressed-bytes ceiling.
  const auto limit_hint = [&](const char* what) {
    return std::string(what) + " the XES size limit of " +
           std::to_string(options.max_decompressed_bytes) +
           " bytes; raise xes_max_decompressed_bytes (minera_server accepts up to its "
           "--max-xes-decompressed-bytes ceiling; minera_export takes "
           "--xes-max-decompressed-bytes)";
  };
  if (detail::is_gzip_data(xml)) {
    try {
      owned_text = detail::gzip_decompress(xml, options.max_decompressed_bytes);
      xml = owned_text;
    } catch (const detail::GzipOutputLimitError&) {
      throw std::runtime_error(limit_hint("gzip XES input expands past"));
    }
  } else if (xml.size() > options.max_decompressed_bytes) {
    throw std::runtime_error(limit_hint("XES input exceeds"));
  }

  // Strip a leading UTF-8 byte-order mark so the first '<' is found cleanly.
  if (xml.size() >= 3 && static_cast<unsigned char>(xml[0]) == 0xEF &&
      static_cast<unsigned char>(xml[1]) == 0xBB &&
      static_cast<unsigned char>(xml[2]) == 0xBF) {
    xml.remove_prefix(3);
  }

  if (options.variant == XesImportVariant::kLineByLine) {
    owned_text = line_by_line_xml(xml, options.max_traces);
    xml = owned_text;
  }
  // The lxml-based reference readers reject a document that is not
  // well-formed XML; the line and regex readers scan text and do not.
  const bool strict_xml = options.variant == XesImportVariant::kIterparse ||
                          options.variant == XesImportVariant::kIterparse20 ||
                          options.variant == XesImportVariant::kIterparseMemoryCompressed;
  auto parsed = parse_xes_in_parts(xml, options, drop_untimed, strict_xml);
  if (!parsed) parsed = parse_xes_document(xml, options, drop_untimed, strict_xml);
  EventLog log = std::move(parsed->log);
  const bool saw_timestamp = parsed->saw_timestamp;
  const auto& unreadable_events = parsed->unreadable_events;
  const auto& unreadable_example = parsed->unreadable_example;
  throw_if_cancelled(options.cancelled, kXesImportCancelled);
  if (drop_untimed) leave_out_untimed_events(log, unreadable_events, unreadable_example);

  if (options.require_timestamp && !saw_timestamp) {
    throw std::runtime_error(
        "XES log has no timestamps (attribute '" +
        options.timestamp_attribute + "')");
  }

  if (options.variant == XesImportVariant::kRustXes) {
    // Event columns with the table's reserved case prefix are discarded;
    // they neither supply a grouping ID nor override trace attributes.
    // Table column order is shared by auto-generated event names and trace
    // reconstruction. Include null-only columns and empty source traces.
    std::vector<std::string> table_columns;
    std::unordered_set<std::string> known_columns;
    const auto add_column = [&](const std::string& key) {
      if (known_columns.insert(key).second) table_columns.push_back(key);
    };
    for (const auto& trace : log.traces) {
      if (trace.case_id_attribute) add_column("case:" + trace.case_id_attribute->key);
      for (const auto& attribute : trace.attributes) add_column("case:" + attribute.key);
      for (const auto& event : trace.events) {
        for (const auto& attribute : event.attributes) add_column(attribute.key);
        for (const auto* selected : {&event.activity_attribute, &event.timestamp_attribute,
                                    &event.resource_attribute, &event.lifecycle_attribute})
          if (*selected) add_column((*selected)->key);
      }
    }
    // A global shuffle preserves observed cross-group correlations, while
    // backend allocation/hash probabilities remain unverified.
    static thread_local std::mt19937_64 column_order_generator(std::random_device{}());
    std::shuffle(table_columns.begin(), table_columns.end(), column_order_generator);
    std::unordered_map<std::string, std::size_t> column_rank;
    for (std::size_t i = 0; i < table_columns.size(); ++i) column_rank.emplace(table_columns[i], i);
    std::string empty_event_name;
    if (const auto empty = column_rank.find(""); empty != column_rank.end()) {
      empty_event_name = "column_" + std::to_string(empty->second);
      if (known_columns.contains(empty_event_name))
        throw std::invalid_argument("RUSTXES: duplicate column " + empty_event_name);
    }
    const auto normalize_rows = [](const std::vector<std::vector<EventAttribute*>>& rows, bool promote_missing = true) {
      std::unordered_map<std::string, std::vector<EventAttribute*>> columns;
      std::unordered_map<std::string, std::size_t> present_rows;
      for (const auto& row : rows) {
        std::unordered_set<std::string> seen;
        for (auto* cell : row) {
          columns[cell->key].push_back(cell);
          if (!cell->is_null && seen.insert(cell->key).second) ++present_rows[cell->key];
        }
      }
      for (const auto& [key, cells] : columns) {
        (void)key;
        std::set<AttributeKind> kinds;
        const auto present = present_rows[key];
        for (const auto* cell : cells) {
          if (cell->is_null) continue;
          kinds.insert(cell->kind);
        }
        const bool numeric = std::all_of(kinds.begin(), kinds.end(), [](auto kind) {
          return kind == AttributeKind::kInt || kind == AttributeKind::kFloat;
        });
        for (auto* cell : cells) {
          if (cell->is_null) continue;
          if (numeric && cell->kind == AttributeKind::kInt &&
              (kinds.contains(AttributeKind::kFloat) || (promote_missing && present < rows.size()))) {
            double value = 0.0;
            if (const auto* signed_value =
                    std::get_if<std::int64_t>(&cell->typed_value))
              value = static_cast<double>(*signed_value);
            else if (const auto* unsigned_value =
                         std::get_if<std::uint64_t>(&cell->typed_value))
              // This is the Rust adapter's documented numeric promotion
              // contract (mixed int/float columns become float). The native
              // uint64 cell remains exact until this deliberate promotion.
              value = static_cast<double>(*unsigned_value);
            else
              throw std::invalid_argument(
                  "RUSTXES: integer cell has no native integer value");
            cell->kind = AttributeKind::kFloat;
            cell->typed_value = value;
            cell->value = rust_debug_float(value);
          } else if (!numeric && kinds.size() > 1) {
            std::string text = cell->value;
            if (cell->kind == AttributeKind::kString || cell->kind == AttributeKind::kId)
              text = '"' + text + '"';
            else if (cell->kind == AttributeKind::kBoolean)
              text = std::get<bool>(cell->typed_value) ? "true" : "false";
            else if (cell->kind == AttributeKind::kFloat)
              text = rust_mixed_float(std::get<double>(cell->typed_value));
            else if (cell->kind == AttributeKind::kDate) {
              text = std::get<NativeDate>(cell->typed_value).value;
              if (text.ends_with('Z')) text.pop_back();
              if (text.size() > 10) text[10] = ' ';
              const auto dot = text.find('.');
              if (dot != std::string::npos) {
                if (text.find_first_not_of('0', dot + 1) == std::string::npos) text.erase(dot);
                else text.resize(dot + 7, '0');
              }
            }
            cell->kind = AttributeKind::kString;
            cell->value = std::move(text);
            cell->typed_value = std::monostate{};
          }
        }
      }
    };
    const bool custom_conversion = !raw_result &&
        (options.conversion_case_id_key != std::optional<std::string>{"case:concept:name"} ||
         options.conversion_case_attribute_prefix != std::optional<std::string>{"case:"});
    XesImportResult converted_result;
    auto* table_result = raw_result ? raw_result : &converted_result;
    if (raw_result || custom_conversion) {
      EventTable table;
      std::vector<std::optional<std::string>> case_projection_keys;
      table.columns = table_columns;
      for (auto& column : table.columns) if (column.empty()) column = empty_event_name;
      for (const auto& trace : log.traces) {
        for (const auto& event : trace.events) {
          EventTable::Row row(table.columns.size());
          const auto set = [&](const EventAttribute& source, bool trace_scope) {
            const std::string key = trace_scope ? "case:" + source.key : source.key.str();
            if (!trace_scope && key.starts_with("case:")) return;
            auto value = source;
            value.key = key.empty() ? empty_event_name : key;
            row[column_rank.at(key)] = std::move(value);
          };
          for (const auto& value : trace.attributes) set(value, true);
          if (trace.case_id_attribute) set(*trace.case_id_attribute, true);
          for (const auto& value : event.attributes) set(value, false);
          for (const auto* selected : {&event.activity_attribute, &event.timestamp_attribute,
                                      &event.resource_attribute, &event.lifecycle_attribute})
            if (*selected) set(**selected, false);
          table.rows.push_back(std::move(row));
          case_projection_keys.push_back(trace.case_id_attribute ? std::optional<std::string>{trace.case_id_attribute->key} : std::nullopt);
        }
      }
      std::vector<std::vector<EventAttribute*>> rows;
      for (auto& row : table.rows) {
        auto& cells = rows.emplace_back();
        for (auto& cell : row) if (cell) cells.push_back(&*cell);
      }
      const bool lazy = raw_result && options.return_pl_lazyframe;
      normalize_rows(rows, !lazy);
      for (std::size_t column = 0; column < table.columns.size(); ++column) {
        std::optional<AttributeKind> kind;
        std::size_t present = 0;
        for (const auto& row : table.rows)
          if (row[column] && !row[column]->is_null) {
            kind = row[column]->kind;
            ++present;
          }
        std::string dtype = lazy ? "Null" : "object";
        if (kind) switch (*kind) {
          case AttributeKind::kInt: dtype = lazy ? "Int64" : "int64"; break;
          case AttributeKind::kFloat: dtype = lazy ? "Float64" : "float64"; break;
          case AttributeKind::kBoolean:
            dtype = lazy ? "Boolean" : present == table.rows.size() ? "bool" : "object"; break;
          case AttributeKind::kDate:
            dtype = lazy ? "Datetime(time_unit='us', time_zone='UTC')" : "datetime64[us, UTC]"; break;
          default: dtype = lazy ? "String" : "str"; break;
        }
        // Keep the compatibility field on XesImportResult and the selected
        // table metadata synchronized. The latter must be populated before a
        // LazyEventTable is constructed or the table is moved into the result.
        table.dtypes.push_back(dtype);
        table_result->dtypes.push_back(std::move(dtype));
        for (auto& row : table.rows) {
          auto& cell = row[column];
          if (cell && !cell->is_null) continue;
          cell.reset();
          if (!lazy && (kind == AttributeKind::kFloat || kind == AttributeKind::kString || kind == AttributeKind::kId)) {
            cell = EventAttribute{table.columns[column], "NaN", AttributeKind::kFloat};
            cell->typed_value = std::numeric_limits<double>::quiet_NaN();
          } else if (!lazy && kind == AttributeKind::kDate) {
            cell = EventAttribute{table.columns[column], "NaT", AttributeKind::kDate};
            cell->typed_value = NativeDate{"NaT"};
          }
        }
      }
      if (custom_conversion) {
        const auto& glue = options.conversion_case_id_key;
        if (!glue && !table.rows.empty()) throw std::invalid_argument("RUSTXES: missing None");
        const auto& prefix = options.conversion_case_attribute_prefix;
        const auto missing = [](const std::optional<EventAttribute>& cell) {
          if (!cell || cell->is_null) return true;
          if (const auto* value = std::get_if<double>(&cell->typed_value)) return std::isnan(*value);
          if (const auto* value = std::get_if<NativeDate>(&cell->typed_value)) return value->value == "NaT";
          return false;
        };
        const auto group_column = std::find(table.columns.begin(), table.columns.end(), glue.value_or(""));
        if (group_column == table.columns.end() && !table.rows.empty())
          throw std::invalid_argument("RUSTXES: missing " + *glue);
        EventLog converted;
        converted.attributes = {{"origin", "csv"}};
        std::map<std::pair<AttributeKind, std::string>, std::size_t> groups;
        const auto project = [](auto& object, const std::string& selector, auto& value, auto& state,
                                auto& source, auto& metadata, bool case_scope = false) {
          auto selected = object.attributes.end();
          int best = 0;
          for (auto at = object.attributes.begin(); at != object.attributes.end(); ++at) {
            const int rank = case_scope ? case_selector_match_rank(at->key, selector) : selector_match_rank(at->key, selector);
            if (rank > best) { best = rank; selected = at; }
          }
          if (selected == object.attributes.end()) return;
          value = selected->value; source = selected->key; metadata = *selected;
          state = FirstClassAttributeState::kPresent;
        };
        for (const auto& row : table.rows) {
          const auto& identifier = row[group_column - table.columns.begin()];
          if (missing(identifier)) throw std::invalid_argument("RUSTXES: missing " + *glue);
          if (!prefix) throw std::invalid_argument("RUSTXES: startswith requires a string prefix");
          std::string key = identifier->value;
          if (identifier->kind == AttributeKind::kFloat) {
            const auto number = std::get<double>(identifier->typed_value);
            key = rust_debug_float(number == 0 ? 0 : number);
          } else if (identifier->kind == AttributeKind::kBoolean) {
            key = std::get<bool>(identifier->typed_value) ? "true" : "false";
          } else if (identifier->kind == AttributeKind::kDate) {
            key = std::get<NativeDate>(identifier->typed_value).value;
            if (key.find('.') != std::string::npos && key.ends_with('Z')) {
              key.pop_back();
              while (key.ends_with('0')) key.pop_back();
              if (key.ends_with('.')) key.pop_back();
              key += 'Z';
            }
          }
          const auto [position, inserted] = groups.emplace(std::pair{identifier->kind, key}, converted.traces.size());
          if (inserted) {
            Trace trace;
            for (std::size_t column = 0; column < table.columns.size(); ++column) {
              if (missing(row[column]) || !table.columns[column].starts_with(*prefix)) continue;
              auto attribute = *row[column];
              if (!prefix->empty()) {
                std::size_t at = 0;
                while ((at = attribute.key.find(*prefix, at)) != std::string::npos) attribute.key.erase(at, prefix->size());
              }
              replace_attribute(trace.attributes, std::move(attribute));
            }
            if (std::none_of(trace.attributes.begin(), trace.attributes.end(), [](const auto& value) { return value.key == "concept:name"; })) {
              auto name = *identifier; name.key = "concept:name";
              trace.attributes.push_back(std::move(name));
            }
            auto case_selector = options.case_attribute;
            bool has_case_projection = true;
            if (case_selector != "concept:name") {
              const auto& original = case_projection_keys[&row - table.rows.data()];
              has_case_projection = original.has_value();
              if (original) {
                case_selector = "case:" + *original;
                has_case_projection = case_selector.starts_with(*prefix);
                if (!prefix->empty()) {
                  std::size_t at = 0;
                  while ((at = case_selector.find(*prefix, at)) != std::string::npos) case_selector.erase(at, prefix->size());
                }
              }
            }
            if (has_case_projection)
              project(trace, case_selector, trace.case_id, trace.case_id_state,
                      trace.case_id_source_key, trace.case_id_attribute, true);
            if (trace.case_id_attribute) std::erase_if(trace.attributes, [&](const auto& attribute) {
              return attribute.key == trace.case_id_attribute->key;
            });
            converted.traces.push_back(std::move(trace));
          }
          Event event;
          event.input_order = static_cast<std::size_t>(&row - table.rows.data());
          for (std::size_t column = 0; column < table.columns.size(); ++column)
            if (!missing(row[column]) && !table.columns[column].starts_with(*prefix)) event.attributes.push_back(*row[column]);
          project(event, options.activity_attribute.empty() ? empty_event_name : options.activity_attribute, event.activity, event.activity_state, event.activity_source_key, event.activity_attribute);
          project(event, options.timestamp_attribute.empty() ? empty_event_name : options.timestamp_attribute, event.timestamp, event.timestamp_state, event.timestamp_source_key, event.timestamp_attribute);
          project(event, options.resource_attribute.empty() ? empty_event_name : options.resource_attribute, event.resource, event.resource_state, event.resource_source_key, event.resource_attribute);
          project(event, options.lifecycle_attribute.empty() ? empty_event_name : options.lifecycle_attribute, event.lifecycle, event.lifecycle_state, event.lifecycle_source_key, event.lifecycle_attribute);
          erase_if(event.attributes, [&](const auto& attribute) {
            return (event.activity_attribute && attribute.key == event.activity_attribute.read().key) ||
                   (event.timestamp_attribute && attribute.key == event.timestamp_attribute.read().key) ||
                   (event.resource_attribute && attribute.key == event.resource_attribute.read().key) ||
                   (event.lifecycle_attribute && attribute.key == event.lifecycle_attribute.read().key);
          });
          auto& trace = converted.traces[position->second];
          copy_event_case_context(trace, event);
          trace.events.push_back(std::move(event));
        }
        std::unordered_set<std::string> extension_prefixes;
        for (auto key : table_columns) {
          std::size_t at = 0;
          while ((at = key.find("case:", at)) != std::string::npos) key.erase(at, 5);
          if (const auto colon = key.find(':'); colon != std::string::npos) extension_prefixes.insert(key.substr(0, colon));
        }
        const std::pair<std::string_view, std::string_view> standards[] = {
            {"concept", "Concept"}, {"time", "Time"}, {"org", "Organizational"},
            {"lifecycle", "Lifecycle"}, {"cost", "Cost"}, {"identity", "Identity"},
            {"artifactlifecycle", "ArtifactLifecycle"}, {"micro", "Micro"},
            {"semantic", "Semantic"}, {"swcomm", "Software Communication"},
            {"swevent", "Software Event"}, {"swtelemetry", "Software Telemetry"}};
        for (const auto& [prefix, name] : standards)
          if (extension_prefixes.contains(std::string(prefix)))
            converted.metadata.extensions.push_back({std::string(name), std::string(prefix),
                "http://www.xes-standard.org/" + std::string(prefix) + ".xesext"});
        apply_extension_override(converted);
        if (options.timestamp_sort) sort_log_by_timestamp(converted, options.reverse_sort);
        return converted;
      }
      // Parsing is eager; the lazy result is a restartable scanner over the
      // immutable in-memory table, not a deferred XML parser.
      if (lazy) {
        table_result->kind = EventDataKind::kLazyEventTable;
        table_result->lazy_table = LazyEventTable::from_table(table);
      } else {
        table_result->kind = EventDataKind::kEventTable;
        table_result->table = std::move(table);
      }
      return {};
    }
    for (auto& trace : log.traces) {
      for (auto& event : trace.events) {
        erase_if(event.attributes, [](const EventAttribute& value) {
          return value.key.starts_with("case:");
        });
        for (auto* selected : {&event.activity_attribute, &event.timestamp_attribute,
                              &event.resource_attribute, &event.lifecycle_attribute})
          if (*selected && selected->read().key.starts_with("case:")) (*selected)->is_null = true;
      }
    }
    // The public adapter materializes a table before rebuilding the EventLog;
    // source declarations and log attributes are not carried through it.
    std::unordered_set<std::string> prefixes;
    for (auto key : table_columns) {
      std::size_t at = 0;
      while ((at = key.find("case:", at)) != std::string::npos) key.erase(at, 5);
      if (const auto colon = key.find(':'); colon != std::string::npos) prefixes.insert(key.substr(0, colon));
    }
    const auto add_key = [&](std::string_view key) {
      const auto colon = key.find(':');
      if (colon != std::string_view::npos) prefixes.emplace(key.substr(0, colon));
    };
    const auto add_trace_key = [&](std::string key) {
      std::size_t at = 0;
      while ((at = key.find("case:", at)) != std::string::npos) key.erase(at, 5);
      add_key(key);
    };
    for (const auto& trace : log.traces) {
      if (trace.case_id_state != FirstClassAttributeState::kMissing || !trace.case_id.empty())
        add_trace_key(trace.case_id_source_key.empty() ? "concept:name" : trace.case_id_source_key);
      for (const auto& attribute : trace.attributes) add_trace_key(attribute.key);
      for (const auto& event : trace.events) {
        for (const auto& attribute : event.attributes) add_key(attribute.key);
        if (event.activity_attribute) add_key(event.activity_attribute->key);
        if (event.timestamp_attribute) add_key(event.timestamp_attribute->key);
        if (event.resource_attribute) add_key(event.resource_attribute->key);
        if (event.lifecycle_attribute) add_key(event.lifecycle_attribute->key);
      }
    }
    std::vector<std::vector<EventAttribute*>> trace_rows, event_rows;
    for (auto& trace : log.traces) {
      if (trace.events.empty()) continue;
      auto& trace_row = trace_rows.emplace_back();
      for (auto& attribute : trace.attributes) trace_row.push_back(&attribute);
      if (trace.case_id_attribute) trace_row.push_back(&*trace.case_id_attribute);
      for (auto& event : trace.events) {
        auto& row = event_rows.emplace_back();
        for (auto& attribute : event.attributes) row.push_back(&attribute);
        for (auto* selected : {&event.activity_attribute, &event.timestamp_attribute,
                              &event.resource_attribute, &event.lifecycle_attribute})
          if (*selected) row.push_back(&**selected);
      }
    }
    normalize_rows(trace_rows);
    normalize_rows(event_rows);
    const auto omitted = [](const EventAttribute& cell) {
      const auto* value = std::get_if<double>(&cell.typed_value);
      return cell.is_null || (value && std::isnan(*value));
    };
    const auto sync_projection = [&](auto& selected, auto& value, auto& state, auto& source) {
      if (!selected) return;
      if (omitted(*selected)) {
        selected.reset(); value.clear(); source.clear();
        state = FirstClassAttributeState::kMissing;
      } else value = selected->value;
    };
    for (auto& trace : log.traces) {
      std::erase_if(trace.attributes, omitted);
      sync_projection(trace.case_id_attribute, trace.case_id, trace.case_id_state, trace.case_id_source_key);
      for (auto& event : trace.events) {
        erase_if(event.attributes, omitted);
        sync_projection(event.activity_attribute, event.activity, event.activity_state, event.activity_source_key);
        sync_projection(event.timestamp_attribute, event.timestamp, event.timestamp_state, event.timestamp_source_key);
        sync_projection(event.resource_attribute, event.resource, event.resource_state, event.resource_source_key);
        sync_projection(event.lifecycle_attribute, event.lifecycle, event.lifecycle_state, event.lifecycle_source_key);
        if (!empty_event_name.empty()) {
          event.attributes.change_where([](const EventAttribute& attribute) { return attribute.key.empty(); },
                                        [&](EventAttribute& attribute) { attribute.key = empty_event_name; });
          const auto rename_selected = [&](auto& selected, auto& source) {
            if (selected && selected->key.empty()) {
              selected->key = empty_event_name;
              source = empty_event_name;
            }
          };
          rename_selected(event.activity_attribute, event.activity_source_key);
          rename_selected(event.timestamp_attribute, event.timestamp_source_key);
          rename_selected(event.resource_attribute, event.resource_source_key);
          rename_selected(event.lifecycle_attribute, event.lifecycle_source_key);
        }
        copy_event_case_context(trace, event);
      }
    }
    std::map<std::pair<AttributeKind, std::string>, std::size_t> grouped;
    std::vector<Trace> reconstructed;
    for (auto& trace : log.traces) {
      if (trace.events.empty()) continue;
      const EventAttribute* identifier = nullptr;
      if (trace.case_id_attribute && trace.case_id_attribute->key == "concept:name")
        identifier = &*trace.case_id_attribute;
      else {
        const auto found = std::find_if(trace.attributes.begin(), trace.attributes.end(),
            [](const EventAttribute& value) { return value.key == "concept:name"; });
        if (found != trace.attributes.end()) identifier = &*found;
      }
      if (!identifier || omitted(*identifier))
        throw std::invalid_argument("RUSTXES: missing case:concept:name");
      auto key = identifier->value;
      if (identifier->kind == AttributeKind::kBoolean)
        key = std::get<bool>(identifier->typed_value) ? "true" : "false";
      else if (identifier->kind == AttributeKind::kFloat) {
        const auto value = std::get<double>(identifier->typed_value);
        key = rust_debug_float(value == 0 ? 0 : value);
      } else if (identifier->kind == AttributeKind::kDate) {
        key = std::get<NativeDate>(identifier->typed_value).value;
        const auto dot = key.find('.');
        if (dot != std::string::npos && key.ends_with('Z')) {
          key.pop_back();
          while (key.ends_with('0')) key.pop_back();
          if (key.ends_with('.')) key.pop_back();
          key += 'Z';
        }
      }
      const auto [position, inserted] = grouped.emplace(
          std::pair{identifier->kind, key}, reconstructed.size());
      if (inserted) {
        // The table reconstruction removes every occurrence of the prefix.
        // Colliding output names share the same column priority in every group.
        auto selected_key = trace.case_id_source_key;
        const auto normalize_key = [](std::string key) {
          std::size_t at = 0;
          while ((at = key.find("case:", at)) != std::string::npos) key.erase(at, 5);
          return key;
        };
        selected_key = normalize_key(selected_key);
        std::vector<const EventAttribute*> present;
        if (trace.case_id_attribute) present.push_back(&*trace.case_id_attribute);
        for (const auto& attribute : trace.attributes)
          if (!trace.case_id_attribute || attribute.key != trace.case_id_attribute->key)
            present.push_back(&attribute);
        std::sort(present.begin(), present.end(), [&](const auto* left, const auto* right) {
          return column_rank.at("case:" + left->key) < column_rank.at("case:" + right->key);
        });
        std::vector<EventAttribute> attributes;
        std::unordered_map<std::string, std::size_t> output_index;
        for (const auto* original : present) {
          auto attribute = *original;
          attribute.key = normalize_key(attribute.key);
          const auto [entry, fresh] = output_index.emplace(attribute.key, attributes.size());
          if (fresh) attributes.push_back(std::move(attribute));
          else attributes[entry->second] = std::move(attribute);
        }
        if (const auto named = output_index.find(selected_key);
            trace.case_id_attribute && named != output_index.end()) {
          const auto& selected = attributes[named->second];
          trace.case_id_attribute = selected;
          trace.case_id = selected.value;
          trace.case_id_state = FirstClassAttributeState::kPresent;
          trace.case_id_source_key = selected_key;
          attributes.erase(attributes.begin() + named->second);
        }
        trace.attributes = std::move(attributes);
        for (auto& event : trace.events) copy_event_case_context(trace, event);
        reconstructed.push_back(std::move(trace));
      }
      else {
        auto& target = reconstructed[position->second];
        for (auto& event : trace.events) {
          copy_event_case_context(target, event);
          target.events.push_back(std::move(event));
        }
      }
    }
    log.traces = std::move(reconstructed);
    log.attributes = {{"origin", "csv"}};
    log.metadata = {};
    const std::pair<std::string_view, std::string_view> extensions[] = {
        {"concept", "Concept"}, {"time", "Time"}, {"org", "Organizational"},
        {"lifecycle", "Lifecycle"}, {"cost", "Cost"}, {"identity", "Identity"},
        {"artifactlifecycle", "ArtifactLifecycle"}, {"micro", "Micro"},
        {"semantic", "Semantic"}, {"swcomm", "Software Communication"},
        {"swevent", "Software Event"}, {"swtelemetry", "Software Telemetry"}};
    for (const auto& [prefix, name] : extensions) {
      if (prefixes.contains(std::string(prefix)))
        log.metadata.extensions.push_back({std::string(name), std::string(prefix),
            "http://www.xes-standard.org/" + std::string(prefix) + ".xesext"});
    }
    apply_extension_override(log);
    std::erase_if(log.traces, [](const Trace& trace) { return trace.events.empty(); });
  }

  // Materialize the legacy projections after all arbitrary scopes have been
  // parsed. Duplicate trace/event scopes retain their document order by
  // concatenating their attributes in the compatibility vectors.

  log.metadata.compatibility_snapshot_valid = true;
  log.metadata.compatibility_globals_snapshot = log.metadata.globals;
  log.metadata.compatibility_trace_globals_snapshot =
      log.metadata.trace_globals;
  log.metadata.compatibility_event_globals_snapshot =
      log.metadata.event_globals;

  throw_if_cancelled(options.cancelled, kXesImportCancelled);
  if (options.timestamp_sort && options.variant != XesImportVariant::kChunkRegex)
    sort_log_by_timestamp(log, options.reverse_sort);

  return log;
}

EventLog import_xes_event_log(std::istream& input, const XesImportOptions& options) {
  return import_xes_impl(input, options);
}

XesImportResult import_xes_result(std::istream& input, const XesImportOptions& options) {
  XesImportResult result;
  const bool raw = options.variant == XesImportVariant::kRustXes && !options.return_legacy_log_object;
  result.log = import_xes_impl(input, options, raw ? &result : nullptr);
  return result;
}

XesImportResult import_xes_result(const std::filesystem::path& path, const XesImportOptions& options) {
  std::ifstream input(path, std::ios::binary);
  if (!input) throw std::runtime_error("Unable to open XES event log: " + path.string());
  return import_xes_result(input, options);
}

EventLog import_xes_event_log(
    const std::filesystem::path& path,
    const XesImportOptions& options) {
  std::ifstream input(path, std::ios::binary);
  if (!input) {
    throw std::runtime_error("Unable to open XES event log: " + path.string());
  }
  return import_xes_event_log(input, options);
}

EventLog import_xes_dataframe_log(std::istream& input, const XesImportOptions& options) {
  auto log = import_xes_event_log(input, options);
  merge_dataframe_cases(log);
  log.dataframe_columns = std::make_shared<DataFrameColumns>(xes_dataframe_columns(log));
  return log;
}

EventLog import_xes_dataframe_log(const std::filesystem::path& path,
                                  const XesImportOptions& options) {
  auto log = import_xes_event_log(path, options);
  merge_dataframe_cases(log);
  log.dataframe_columns = std::make_shared<DataFrameColumns>(xes_dataframe_columns(log));
  return log;
}

}  // namespace minera
